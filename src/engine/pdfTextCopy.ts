/**
 * Pure PDF text normalization, smart line-break joining (CJK & Latin),
 * selection extraction, and resilient clipboard writing for Tauri WebView2.
 */

// Matches the same Unicode presentation/space/ligature ranges as pdfjs-dist `normalizeUnicode`
const PDF_UNICODE_NORMALIZE_RE =
  /([\u00a0\u00b5\u037e\u0eb3\u2000-\u200a\u202f\u2126\ufb00-\ufb04\ufb06\ufb20-\ufb36\ufb38-\ufb3c\ufb3e\ufb40\ufb41\ufb43\ufb44\ufb46-\ufba1\ufba4-\ufba9\ufbae-\ufbb1\ufbd3-\ufbdc\ufbde-\ufbe7\ufbea-\ufbf8\ufbfc\ufbfd\ufc00-\ufc5d\ufc64-\ufcf1\ufcf5-\ufd3d\ufd88\ufdf4\ufdfa\ufdfb\ufe71\ufe77\ufe79\ufe7b\ufe7d]+)|(\ufb05+)/gu;

// Control characters excluding \t (0x09) and \n (0x0A)
const STRAY_CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

// CJK ideographs, CJK symbols/punctuation, fullwidth forms, Kana, Hangul
const CJK_OR_FULLWIDTH_RE =
  /[\u2e80-\u2eff\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;

// Lines that intentionally start a new list item, section, or indented block
const LIST_OR_BLOCK_START_RE =
  /^(?:[-*•·▪▸◦–—]\s+|\d+[.)、]\s+|[（(](?:\d+|[一二三四五六七八九十]+|[a-zA-Z])[)）]\s*|[a-zA-Z][.)]\s+)/;

const ENGLISH_HYPHEN_BREAK_RE = /[A-Za-z]-$/;
const LOWERCASE_LATIN_START_RE = /^[a-z]/;

/**
 * Lossless normalization of PDF text copied from a TextLayer:
 * - Normalizes PDF ligatures (fi, fl, ffi, etc.) and exotic Unicode spaces (NBSP, thin space)
 * - Strips null bytes and stray control characters
 * - Normalizes CRLF/CR to LF and strips soft hyphens (\u00ad)
 * - Removes trailing horizontal whitespace per line while keeping intentional layout
 */
export function normalizePdfText(raw: string): string {
  if (!raw) return '';

  const normalized = raw.replace(PDF_UNICODE_NORMALIZE_RE, (_, group1?: string, group2?: string) => {
    if (group1) {
      return group1.normalize('NFKC');
    }
    return group2 ? 'st'.repeat(group2.length) : '';
  });

  return normalized
    .replace(/\r\n?/g, '\n')
    .replace(/\u00ad/g, '')
    .replace(STRAY_CONTROL_RE, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

/**
 * Joins hard PDF line wraps into clean, readable prose while preserving:
 * - Explicit paragraph breaks (blank lines)
 * - Bullet/numbered list items and indented code blocks
 * - CJK no-space boundaries (`深度\n学习` -> `深度学习`)
 * - Latin space boundaries (`deep\nlearning` -> `deep learning`)
 * - English end-of-line hyphenation (`transfor-\nmer` -> `transformer`)
 */
export function unwrapPdfLineBreaks(raw: string): string {
  const cleaned = normalizePdfText(raw).trim();
  if (!cleaned || !cleaned.includes('\n')) {
    return cleaned;
  }

  const paragraphs = cleaned.split(/\n{2,}/);
  const joinedParagraphs = paragraphs.map((block) => {
    const lines = block.split('\n');
    if (lines.length <= 1) return block;

    const out: string[] = [];
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;

      if (out.length === 0) {
        out.push(trimmed);
        continue;
      }

      const prev = out[out.length - 1];
      const isIndentedCode = /^[ \t]{2,}/.test(rawLine) && !CJK_OR_FULLWIDTH_RE.test(trimmed[0]);
      if (LIST_OR_BLOCK_START_RE.test(trimmed) || isIndentedCode) {
        out.push(trimmed);
        continue;
      }

      if (ENGLISH_HYPHEN_BREAK_RE.test(prev) && LOWERCASE_LATIN_START_RE.test(trimmed)) {
        out[out.length - 1] = prev.slice(0, -1) + trimmed;
        continue;
      }

      const lastChar = prev[prev.length - 1];
      const firstChar = trimmed[0];
      const needsSpace = !CJK_OR_FULLWIDTH_RE.test(lastChar) && !CJK_OR_FULLWIDTH_RE.test(firstChar);
      out[out.length - 1] = needsSpace ? `${prev} ${trimmed}` : `${prev}${trimmed}`;
    }

    return out.join('\n');
  });

  return joinedParagraphs.join('\n\n');
}

/**
 * Returns true if the selection is non-collapsed and at least one range intersects `container`.
 */
export function isSelectionInsideContainer(
  selection: Selection | null,
  container: HTMLElement | null,
): boolean {
  if (!selection || !container || selection.rangeCount === 0 || selection.isCollapsed) {
    return false;
  }
  for (let i = 0; i < selection.rangeCount; i++) {
    try {
      const range = selection.getRangeAt(i);
      if (range.collapsed) continue;
      if (range.intersectsNode(container)) {
        return true;
      }
    } catch {
      // Ignore detached range errors during rapid DOM updates
    }
  }
  return false;
}

/**
 * Computes the union viewport bounding box of a selection intersecting `container`,
 * or null if there is no visible selection rect.
 */
export function getSelectionBoundingRect(
  selection: Selection | null,
  container: HTMLElement | null,
): DOMRect | null {
  if (!isSelectionInsideContainer(selection, container) || !selection) {
    return null;
  }

  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;

  for (let i = 0; i < selection.rangeCount; i++) {
    try {
      const range = selection.getRangeAt(i);
      if (range.collapsed) continue;
      const rects = range.getClientRects();
      if (rects.length > 0) {
        for (const rect of Array.from(rects)) {
          if (rect.width === 0 && rect.height === 0) continue;
          if (rect.left < left) left = rect.left;
          if (rect.top < top) top = rect.top;
          if (rect.right > right) right = rect.right;
          if (rect.bottom > bottom) bottom = rect.bottom;
        }
      } else {
        const rect = range.getBoundingClientRect();
        if (rect.width > 0 || rect.height > 0) {
          if (rect.left < left) left = rect.left;
          if (rect.top < top) top = rect.top;
          if (rect.right > right) right = rect.right;
          if (rect.bottom > bottom) bottom = rect.bottom;
        }
      }
    } catch {
      // Ignore detached range
    }
  }

  if (!Number.isFinite(left) || !Number.isFinite(top) || right <= left || bottom <= top) {
    return null;
  }

  return new DOMRect(left, top, right - left, bottom - top);
}

/**
 * Writes plain text to the system clipboard using the modern Clipboard API,
 * falling back to an off-screen textarea + `execCommand('copy')` while
 * preserving the user's current DOM selection.
 */
export async function writeTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to execCommand below (handles WebView2 scheme restrictions)
    }
  }

  if (typeof document === 'undefined' || !document.body) {
    return false;
  }

  const selection = document.getSelection();
  const savedRanges: Range[] = [];
  if (selection) {
    for (let i = 0; i < selection.rangeCount; i++) {
      try {
        savedRanges.push(selection.getRangeAt(i).cloneRange());
      } catch {
        // Ignore
      }
    }
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.cssText =
    'position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;';
  document.body.appendChild(textarea);

  let ok = false;
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    textarea.remove();
    if (selection && savedRanges.length > 0) {
      try {
        selection.removeAllRanges();
        for (const range of savedRanges) {
          selection.addRange(range);
        }
      } catch {
        // Ignore selection restoration failure
      }
    }
  }

  return ok;
}
