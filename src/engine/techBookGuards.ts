export const TABLE_SCROLL_WRAPPER_CLASS = 'reader-table-scroll';
export const FIGURE_ROLE_ATTR = 'data-reader-figure';

export type FigureRole = 'block' | 'inline';

export interface FigureClassificationInput {
  tagName: string;
  className: string;
  inFigure: boolean;
  hasInlineSiblingText: boolean;
  isSoleBlockContent: boolean;
  computedDisplay: string;
  computedFontSizePx: number;
  renderedHeightPx: number;
  renderedWidthPx: number;
  naturalWidthPx: number;
  naturalHeightPx: number;
}

export interface TechBookGuardReport {
  wrappedTables: number;
  guardedPreBlocks: number;
  classifiedBlockFigures: number;
  classifiedInlineMedia: number;
}

const INLINE_MEDIA_CLASS_RE =
  /(?:^|[\s_-])(h[12]em|inline|icon|emoji|symbol|glyph|dropcap|ornament|dingbat|math-inline|inline-math)(?:$|[\s_-])/i;

const BLOCK_MEDIA_CLASS_RE =
  /(?:^|[\s_-])(w100|w9\d|w8\d|full-?width|figure|diagram|chart|illustration|cover)(?:$|[\s_-])/i;

const BLOCK_CONTAINER_TAGS = new Set([
  'BODY',
  'DIV',
  'P',
  'FIGURE',
  'SECTION',
  'ARTICLE',
  'ASIDE',
  'MAIN',
  'CENTER',
  'BLOCKQUOTE',
]);

const INLINE_TEXT_WRAPPER_TAGS = new Set([
  'SPAN',
  'EM',
  'STRONG',
  'B',
  'I',
  'U',
  'S',
  'CODE',
  'KBD',
  'SAMP',
  'SUP',
  'SUB',
  'SMALL',
  'CITE',
  'Q',
  'MARK',
  'ABBR',
  'A',
]);

/**
 * Pure classifier distinguishing standalone editorial figures/diagrams (`block`)
 * from inline small icons/equations/ornaments (`inline`) so inline symbols keep
 * their natural size while standalone charts respect viewport height bounds.
 */
export function classifyFigureMedia(input: FigureClassificationInput): FigureRole {
  const cls = input.className || '';

  // 1. Explicit publisher inline icon / height-in-em classes (e.g. `img.h1em`) are always exempt
  if (INLINE_MEDIA_CLASS_RE.test(cls)) {
    return 'inline';
  }

  // 2. Mixed inline with text inside a paragraph/cell outside <figure>
  if (input.hasInlineSiblingText && !input.inFigure) {
    return 'inline';
  }

  // 3. Tiny natural or rendered icons (<= 2em height) outside <figure>
  if (!input.inFigure) {
    if (
      input.naturalHeightPx > 0 &&
      input.naturalHeightPx <= 44 &&
      input.naturalWidthPx > 0 &&
      input.naturalWidthPx <= 120
    ) {
      return 'inline';
    }
    if (
      input.renderedHeightPx > 0 &&
      input.computedFontSizePx > 0 &&
      input.renderedHeightPx <= input.computedFontSizePx * 2 &&
      (input.renderedWidthPx === 0 || input.renderedWidthPx <= 160)
    ) {
      return 'inline';
    }
  }

  // 4. Clear standalone block figure signals
  if (
    input.inFigure ||
    BLOCK_MEDIA_CLASS_RE.test(cls) ||
    input.isSoleBlockContent ||
    input.computedDisplay === 'block'
  ) {
    return 'block';
  }

  // 5. Large standalone media fallback
  if (
    input.naturalHeightPx > 64 ||
    input.naturalWidthPx > 180 ||
    input.renderedHeightPx > 64 ||
    input.renderedWidthPx > 180
  ) {
    return 'block';
  }

  return 'inline';
}

/**
 * Pure predicate deciding whether a table needs a horizontal scroll wrapper.
 */
export function shouldWrapTable(
  tableScrollWidth: number,
  containerClientWidth: number,
  tolerancePx = 1,
): boolean {
  if (!Number.isFinite(tableScrollWidth) || !Number.isFinite(containerClientWidth)) {
    return false;
  }
  if (containerClientWidth <= 0) return false;
  return tableScrollWidth > containerClientWidth + tolerancePx;
}

function isNestedTable(table: HTMLTableElement): boolean {
  let parent = table.parentElement;
  while (parent) {
    if (parent.tagName.toUpperCase() === 'TABLE') return true;
    parent = parent.parentElement;
  }
  return false;
}

function isInsideTag(el: Element, upperTag: string): boolean {
  let cur = el.parentElement;
  while (cur) {
    if (cur.tagName.toUpperCase() === upperTag) return true;
    cur = cur.parentElement;
  }
  return false;
}

function containerHasTextOutside(container: Element, mediaEl: Element): boolean {
  for (let node = container.firstChild; node; node = node.nextSibling) {
    if (node === mediaEl) continue;
    if (node.nodeType === 3) {
      if ((node.nodeValue ?? '').trim().length > 0) return true;
    } else if (node.nodeType === 1) {
      const childEl = node as Element;
      const tag = childEl.tagName.toUpperCase();
      if (tag === 'FIGCAPTION') continue;
      if (childEl.contains(mediaEl)) {
        if (containerHasTextOutside(childEl, mediaEl)) return true;
        continue;
      }
      if (INLINE_TEXT_WRAPPER_TAGS.has(tag) && (childEl.textContent ?? '').trim().length > 0) {
        return true;
      }
    }
  }
  return false;
}

function inspectMediaContext(el: Element): {
  inFigure: boolean;
  hasInlineSiblingText: boolean;
  isSoleBlockContent: boolean;
} {
  const inFigure = isInsideTag(el, 'FIGURE');
  let host: Element | null = el.parentElement;

  // Unwrap transparent link wrapper like `<p><a href="..."><img/></a></p>`
  if (host && host.tagName.toUpperCase() === 'A') {
    if (containerHasTextOutside(host, el)) {
      return { inFigure, hasInlineSiblingText: true, isSoleBlockContent: false };
    }
    host = host.parentElement;
  }

  if (!host) {
    return { inFigure, hasInlineSiblingText: false, isSoleBlockContent: false };
  }

  const hostTag = host.tagName.toUpperCase();
  const hasSiblingText = containerHasTextOutside(host, el);

  if (hasSiblingText) {
    return { inFigure, hasInlineSiblingText: true, isSoleBlockContent: false };
  }

  const isSoleBlock = BLOCK_CONTAINER_TAGS.has(hostTag);
  return { inFigure, hasInlineSiblingText: false, isSoleBlockContent: isSoleBlock };
}

function readNumericDimension(el: Element, attr: 'width' | 'height'): number {
  const raw = el.getAttribute(attr);
  if (!raw) return 0;
  const parsed = parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Classify `<img>` and top-level `<svg>` elements in a chapter document into
 * `data-reader-figure="block"` (constrained to viewport height & centered) vs
 * `data-reader-figure="inline"` (exempt inline icons/symbols).
 * Cross-iframe realm safe: never uses host `instanceof Element` checks.
 */
export function classifyFigureElements(doc: Document): {
  blockCount: number;
  inlineCount: number;
} {
  if (!doc.body) return { blockCount: 0, inlineCount: 0 };

  const win = doc.defaultView;
  let blockCount = 0;
  let inlineCount = 0;

  const mediaNodes = doc.body.querySelectorAll('img, svg');
  for (let i = 0; i < mediaNodes.length; i++) {
    const el = mediaNodes[i];
    const tag = el.tagName.toUpperCase();

    // Skip nested <svg> inside another <svg>
    if (tag === 'SVG' && el.parentElement?.namespaceURI === 'http://www.w3.org/2000/svg') {
      continue;
    }

    const ctx = inspectMediaContext(el);
    const className = el.getAttribute('class') ?? '';

    let computedDisplay = '';
    let computedFontSizePx = 16;
    if (win) {
      const computed = win.getComputedStyle(el);
      computedDisplay = computed.display || '';
      const fs = parseFloat(computed.fontSize);
      if (Number.isFinite(fs) && fs > 0) {
        computedFontSizePx = fs;
      }
    }

    const rect =
      typeof el.getBoundingClientRect === 'function'
        ? el.getBoundingClientRect()
        : { width: 0, height: 0 };

    const naturalWidthPx =
      tag === 'IMG'
        ? Number((el as HTMLImageElement).naturalWidth) || readNumericDimension(el, 'width')
        : readNumericDimension(el, 'width');
    const naturalHeightPx =
      tag === 'IMG'
        ? Number((el as HTMLImageElement).naturalHeight) || readNumericDimension(el, 'height')
        : readNumericDimension(el, 'height');

    const role = classifyFigureMedia({
      tagName: tag,
      className,
      inFigure: ctx.inFigure,
      hasInlineSiblingText: ctx.hasInlineSiblingText,
      isSoleBlockContent: ctx.isSoleBlockContent,
      computedDisplay,
      computedFontSizePx,
      renderedHeightPx: rect.height || 0,
      renderedWidthPx: rect.width || 0,
      naturalWidthPx,
      naturalHeightPx,
    });

    el.setAttribute(FIGURE_ROLE_ATTR, role);
    if (role === 'block') {
      blockCount++;
    } else {
      inlineCount++;
    }
  }

  return { blockCount, inlineCount };
}

/**
 * Runtime DOM layout safety guards for English technical books & editorial EPUBs:
 * 1. `<pre>` code blocks preserve indentation (`white-space: pre`, NEVER forced wrap)
 *    and gain local `overflow-x: auto` when publisher CSS overrides it to `visible`.
 * 2. Wide top-level `<table>` elements that overflow the reading column are wrapped at
 *    runtime inside `<div class="reader-table-scroll">`, preventing whole-page horizontal
 *    overflow without mutating the on-disk `.epub` file.
 * 3. Standalone figures/diagrams are tagged `data-reader-figure="block"` while inline
 *    icons/symbols (`img.h1em`, `<= 2em`, text-mixed icons) are tagged `inline` and exempt.
 *
 * Safe to re-run idempotently on chapter load, font-scale changes, or window resize.
 */
export function applyTechBookGuards(doc: Document): TechBookGuardReport {
  if (!doc.body) {
    return {
      wrappedTables: 0,
      guardedPreBlocks: 0,
      classifiedBlockFigures: 0,
      classifiedInlineMedia: 0,
    };
  }

  const win = doc.defaultView;
  let guardedPreBlocks = 0;
  let wrappedTables = 0;

  // 1. Protect <pre> blocks against page-breaking overflow without wrapping lines
  const preBlocks = doc.body.querySelectorAll<HTMLPreElement>('pre');
  for (let i = 0; i < preBlocks.length; i++) {
    const pre = preBlocks[i];
    if (win) {
      const computed = win.getComputedStyle(pre);
      // Enforce local horizontal scrolling if publisher CSS declared overflow-x: visible
      if (computed.overflowX === 'visible') {
        pre.style.setProperty('overflow-x', 'auto', 'important');
        guardedPreBlocks++;
      }
      // Guard against fixed-width <pre> overflowing the reading column
      if (computed.maxWidth === 'none' || pre.scrollWidth > doc.body.clientWidth + 1) {
        pre.style.setProperty('max-width', '100%', 'important');
      }
    }
  }

  // 2. Wrap overflowing top-level <table> elements in `.reader-table-scroll`
  const tables = Array.from(doc.body.querySelectorAll<HTMLTableElement>('table'));
  for (const table of tables) {
    const parent = table.parentElement;
    if (!parent) continue;
    if (parent.classList.contains(TABLE_SCROLL_WRAPPER_CLASS)) continue;
    if (isNestedTable(table)) continue;

    const availableWidth = parent.clientWidth || doc.body.clientWidth;
    const tableWidth = Math.max(table.scrollWidth, table.offsetWidth);

    if (shouldWrapTable(tableWidth, availableWidth)) {
      const wrapper = doc.createElement('div');
      wrapper.className = TABLE_SCROLL_WRAPPER_CLASS;
      parent.insertBefore(wrapper, table);
      wrapper.appendChild(table);
      wrappedTables++;
    }
  }

  // 3. Classify standalone block figures vs inline icons/ornaments
  const { blockCount, inlineCount } = classifyFigureElements(doc);

  return {
    wrappedTables,
    guardedPreBlocks,
    classifiedBlockFigures: blockCount,
    classifiedInlineMedia: inlineCount,
  };
}
