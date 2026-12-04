import { writeTextToClipboard } from './pdfTextCopy';

export interface EpubFootnotePreview {
  title: string;
  html: string;
  text: string;
  href: string;
}

export interface EpubHistoryEntry {
  cfi: string;
  label: string;
}

export function isSameEpubHistoryEntry(a: EpubHistoryEntry, b: EpubHistoryEntry): boolean {
  return a.cfi === b.cfi;
}

const EPUB_OPS_NS = 'http://www.idpf.org/2007/ops';
const REF_TYPES = new Set(['noteref', 'biblioref', 'glossref']);
const REF_ROLES = new Set(['doc-noteref', 'doc-biblioref', 'doc-glossref']);
const FOOTNOTE_LABEL_RE = /^(?:\[\d{1,3}\]|\(\d{1,3}\)|\d{1,3}|[*†‡§]+)$/;
const INLINE_TAGS = new Set([
  'A',
  'SPAN',
  'SUP',
  'SUB',
  'EM',
  'STRONG',
  'I',
  'B',
  'SMALL',
  'BIG',
]);

const ALLOWED_FOOTNOTE_TAGS = new Set([
  'P',
  'DIV',
  'SPAN',
  'EM',
  'I',
  'STRONG',
  'B',
  'CODE',
  'PRE',
  'SUP',
  'SUB',
  'SMALL',
  'BR',
  'UL',
  'OL',
  'LI',
  'BLOCKQUOTE',
  'CITE',
  'ABBR',
]);

function getEpubTypes(el: Element | null): Set<string> {
  if (!el) return new Set();
  const nsVal = el.getAttributeNS?.(EPUB_OPS_NS, 'type') ?? '';
  const attrVal = el.getAttribute?.('epub:type') ?? '';
  return new Set(
    `${nsVal} ${attrVal}`
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean),
  );
}

function getAriaRoles(el: Element | null): Set<string> {
  if (!el) return new Set();
  return new Set(
    (el.getAttribute?.('role') ?? '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean),
  );
}

function isSuperscriptVisual(el: Element): boolean {
  const tag = el.tagName.toUpperCase();
  if (tag === 'SUP') return true;
  if (el.querySelector('sup')) return true;
  if (el.parentElement?.tagName.toUpperCase() === 'SUP') return true;
  try {
    const win = el.ownerDocument?.defaultView;
    if (win) {
      const va = win.getComputedStyle(el).verticalAlign;
      if (va === 'super' || va === 'top' || va === 'text-top') return true;
    }
  } catch {
    // Ignore detached DOM
  }
  return false;
}

/**
 * Classifies whether an EPUB `<a href>` is a footnote / endnote / bibliography reference.
 */
export function isFootnoteLinkElement(a: Element): boolean {
  const types = getEpubTypes(a);
  const roles = getAriaRoles(a);
  if (types.has('backlink') || roles.has('doc-backlink')) return false;

  for (const t of REF_TYPES) {
    if (types.has(t)) return true;
  }
  for (const r of REF_ROLES) {
    if (roles.has(r)) return true;
  }

  const cls = (a.getAttribute('class') ?? '').toLowerCase();
  if (/\b(noteref|footnote-?ref|endnote-?ref|fnref|fnote)\b/.test(cls)) {
    return true;
  }

  const label = (a.textContent ?? '').trim();
  if (label && FOOTNOTE_LABEL_RE.test(label) && isSuperscriptVisual(a)) {
    return true;
  }

  return false;
}

function resolveFootnoteTitle(el: Element | null): string {
  const types = getEpubTypes(el);
  const roles = getAriaRoles(el);
  if (roles.has('doc-biblioentry') || types.has('biblioentry')) return 'Reference';
  if (roles.has('definition') || types.has('glossdef')) return 'Definition';
  if (roles.has('doc-endnote') || types.has('endnote') || types.has('rearnote')) return 'Endnote';
  if (roles.has('doc-footnote') || types.has('footnote')) return 'Footnote';
  return 'Note';
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function serializeSanitizedNode(node: Node): string {
  if (node.nodeType === 3 /* TEXT_NODE */) {
    return escapeHtml(node.textContent ?? '');
  }
  if (node.nodeType !== 1 /* ELEMENT_NODE */) {
    return '';
  }
  const el = node as Element;
  const tag = el.tagName.toUpperCase();

  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'IFRAME' || tag === 'OBJECT' || tag === 'EMBED') {
    return '';
  }

  // Strip footnote return backlinks (e.g. `↩`, `↑`, `role="doc-backlink"`)
  const types = getEpubTypes(el);
  const roles = getAriaRoles(el);
  if (types.has('backlink') || roles.has('doc-backlink')) {
    return '';
  }
  if (tag === 'A') {
    const trimmed = (el.textContent ?? '').trim();
    if (/^[↩↵↑^◀←]+$/.test(trimmed)) {
      return '';
    }
  }

  if (tag === 'BR') return '<br />';

  let inner = '';
  for (const child of Array.from(el.childNodes)) {
    inner += serializeSanitizedNode(child);
  }

  if (ALLOWED_FOOTNOTE_TAGS.has(tag)) {
    const lower = tag.toLowerCase();
    return `<${lower}>${inner}</${lower}>`;
  }
  return inner;
}

/**
 * Extracts and sanitizes a footnote element from a resolved EPUB section document.
 * Returns `null` if the anchor points to a full chapter/body or yields empty text.
 */
export function extractAndSanitizeFootnote(
  doc: Document,
  anchorTarget: Element | Range | null,
  href: string,
): EpubFootnotePreview | null {
  if (!anchorTarget) return null;

  let el: Element | null = null;
  if ('startContainer' in anchorTarget) {
    const start = anchorTarget.startContainer;
    el = start.nodeType === 1 ? (start as Element) : start.parentElement;
  } else {
    el = anchorTarget;
  }
  if (!el) return null;

  const original = el;
  while (el && INLINE_TAGS.has(el.tagName.toUpperCase())) {
    if (!el.parentElement) break;
    el = el.parentElement;
  }

  if (!el || el === doc.body || el === doc.documentElement) {
    const next = original.nextElementSibling;
    if (next && !INLINE_TAGS.has(next.tagName.toUpperCase())) {
      el = next;
    } else {
      return null;
    }
  }

  // Guard against accidentally extracting a whole chapter <section>
  const rawText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (!rawText || rawText.length > 3500) {
    return null;
  }

  const title = resolveFootnoteTitle(el);
  let html = '';
  if (el.tagName.toUpperCase() === 'LI' || el.tagName.toUpperCase() === 'ASIDE') {
    for (const child of Array.from(el.childNodes)) {
      html += serializeSanitizedNode(child);
    }
  } else {
    html = serializeSanitizedNode(el);
  }

  const cleanedText = rawText.replace(/[↩↵↑]+/g, '').trim();
  if (!cleanedText || !html.trim()) return null;

  return {
    title,
    html: html.trim(),
    text: cleanedText,
    href,
  };
}

export const CODE_COPY_BTN_CLASS = 'reader-code-copy-btn';
export const CODE_COPY_HOST_ATTR = 'data-reader-code-copy';

/**
 * Extracts clean code text from a `<pre>` block while strictly excluding any injected
 * reader copy button UI so "Copy" / "Copied" is never pasted into the user's clipboard.
 */
export function extractPreCodeText(pre: Element): string {
  const clone = pre.cloneNode(true) as Element;
  for (const btn of Array.from(clone.querySelectorAll(`.${CODE_COPY_BTN_CLASS}`))) {
    btn.remove();
  }
  return (clone.textContent ?? '').replace(/\n+$/, '');
}

/**
 * Non-destructively attaches subtle hover-only Copy buttons to `<pre>` code blocks
 * in loaded EPUB chapters (technical book workflow polish).
 */
export function attachCodeBlockCopyButtons(
  doc: Document,
  onCopied?: () => void,
): number {
  let attached = 0;
  const preBlocks = Array.from(doc.querySelectorAll('pre'));
  for (const pre of preBlocks) {
    if (pre.getAttribute(CODE_COPY_HOST_ATTR) === '1') continue;
    const text = extractPreCodeText(pre).trim();
    if (text.length < 8) continue;

    pre.setAttribute(CODE_COPY_HOST_ATTR, '1');
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = CODE_COPY_BTN_CLASS;
    btn.setAttribute('contenteditable', 'false');
    btn.setAttribute('aria-label', 'Copy code block');
    btn.textContent = 'Copy';

    let resetTimer: ReturnType<typeof setTimeout> | null = null;
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const code = extractPreCodeText(pre);
      if (!code.trim()) return;
      void writeTextToClipboard(code).then((ok) => {
        if (!ok) return;
        btn.textContent = 'Copied';
        btn.setAttribute('data-copied', '1');
        onCopied?.();
        if (resetTimer) clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          btn.textContent = 'Copy';
          btn.removeAttribute('data-copied');
          resetTimer = null;
        }, 1500);
      });
    });

    pre.appendChild(btn);
    attached += 1;
  }
  return attached;
}
