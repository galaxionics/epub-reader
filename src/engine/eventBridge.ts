import { extractContextWindow } from './aiPrompts';
import { CODE_COPY_BTN_CLASS } from './epubFeatures';
import { sanitizeExternalPdfUrl } from './pdfLinkLayer';

export interface ForwardedKeyEvent {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  repeat: boolean;
  hasTextSelection: boolean;
  preventDefault: () => void;
}

export interface ForwardedPointerPosition {
  clientX: number;
  clientY: number;
}

export interface ForwardedImageClick {
  src: string;
  alt: string;
  caption: string | null;
  naturalWidth: number;
  naturalHeight: number;
}

export interface ForwardedTextSelection {
  text: string;
  context: string;
  hasLineBreaks: boolean;
  rect: DOMRect;
}

export interface EventBridgeCallbacks {
  onKeyDown?: (event: ForwardedKeyEvent) => void;
  onMouseMove?: (pos: ForwardedPointerPosition) => void;
  onPointerDown?: (pos: ForwardedPointerPosition) => void;
  onImageClick?: (image: ForwardedImageClick) => void;
  onTextSelectionChange?: (selection: ForwardedTextSelection | null) => void;
  onUserActivity?: () => void;
  onWheel?: (deltaY: number, deltaX: number, insideScrollable: boolean) => boolean;
  onEdgeTap?: (side: 'left' | 'right') => void;
  onLinkHoverUrl?: (url: string | null) => void;
}

export interface HostCoordContext {
  getHostOrigin: () => { top: number; left: number };
  getHostWidth?: () => number;
  getScrollOffset: () => number;
  getTopMargin: () => number;
}

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  if (el.isContentEditable) return true;
  if (typeof el.tagName === 'string' && EDITABLE_TAGS.has(el.tagName.toUpperCase())) {
    return true;
  }
  return false;
}

interface ElementLike {
  nodeType?: number;
  tagName?: string;
  parentElement?: ElementLike | null;
  getAttribute?: (name: string) => string | null;
  querySelector?: (selector: string) => ElementLike | null;
  textContent?: string | null;
  currentSrc?: string;
  src?: string;
  naturalWidth?: number;
  naturalHeight?: number;
}

function findAncestorByTag(start: ElementLike | null, upperTag: string): ElementLike | null {
  let cur = start?.parentElement ?? null;
  while (cur) {
    if (typeof cur.tagName === 'string' && cur.tagName.toUpperCase() === upperTag) {
      return cur;
    }
    cur = cur.parentElement ?? null;
  }
  return null;
}

function isInsideActiveLink(el: ElementLike): boolean {
  const anchor = findAncestorByTag(el, 'A');
  if (!anchor) return false;
  const href = anchor.getAttribute?.('href')?.trim() ?? '';
  return href.length > 0;
}

function findFigureCaption(el: ElementLike): string | null {
  const figure = findAncestorByTag(el, 'FIGURE');
  if (!figure || typeof figure.querySelector !== 'function') return null;
  const captionEl = figure.querySelector('figcaption');
  const text = captionEl?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  return text || null;
}

function resolveSvgLightboxSrc(svgEl: ElementLike): string | null {
  // Common EPUB cover/illustration pattern: <svg><image href="blob:..." /></svg>
  if (typeof svgEl.querySelector === 'function') {
    const innerImg = svgEl.querySelector('image');
    if (innerImg) {
      const href =
        innerImg.getAttribute?.('href')?.trim() ||
        innerImg.getAttribute?.('xlink:href')?.trim() ||
        '';
      if (href) return href;
    }
  }
  if (typeof XMLSerializer === 'undefined') return null;
  try {
    let serialized = new XMLSerializer().serializeToString(svgEl as unknown as Node);
    if (!serialized.includes('xmlns="http://www.w3.org/2000/svg"')) {
      serialized = serialized.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
  } catch {
    return null;
  }
}

/**
 * Cross-iframe-realm safe extractor for clicks on standalone block figures
 * (`data-reader-figure="block"`). Returns null for inline icons, text, or linked images.
 */
export function extractClickedBlockFigure(target: EventTarget | null): ForwardedImageClick | null {
  if (!target || typeof target !== 'object') return null;

  let cur: ElementLike | null = target as ElementLike;
  let figureMedia: ElementLike | null = null;
  let steps = 0;

  while (cur && steps < 8) {
    steps++;
    if (cur.nodeType === 1 && typeof cur.tagName === 'string') {
      const tag = cur.tagName.toUpperCase();
      if (
        (tag === 'IMG' || tag === 'SVG') &&
        cur.getAttribute?.('data-reader-figure') === 'block'
      ) {
        figureMedia = cur;
        break;
      }
    }
    cur = cur.parentElement ?? null;
  }

  if (!figureMedia) return null;
  if (isInsideActiveLink(figureMedia)) return null;

  const tag = figureMedia.tagName!.toUpperCase();
  const caption = findFigureCaption(figureMedia);

  if (tag === 'IMG') {
    const src =
      (typeof figureMedia.currentSrc === 'string' && figureMedia.currentSrc.trim()) ||
      (typeof figureMedia.src === 'string' && figureMedia.src.trim()) ||
      figureMedia.getAttribute?.('src')?.trim() ||
      '';
    if (!src) return null;
    const alt = (figureMedia.getAttribute?.('alt') ?? '').replace(/\s+/g, ' ').trim();
    return {
      src,
      alt,
      caption,
      naturalWidth: Number(figureMedia.naturalWidth) || 0,
      naturalHeight: Number(figureMedia.naturalHeight) || 0,
    };
  }

  const svgSrc = resolveSvgLightboxSrc(figureMedia);
  if (!svgSrc) return null;
  const ariaLabel = (figureMedia.getAttribute?.('aria-label') ?? '').replace(/\s+/g, ' ').trim();
  return {
    src: svgSrc,
    alt: ariaLabel,
    caption,
    naturalWidth: 0,
    naturalHeight: 0,
  };
}

/**
 * Translate an iframe-local MouseEvent (clientX/clientY) into host-window coordinates.
 * Works both when `frameElement` is exposed and when the iframe lives inside a closed
 * shadow root (as in foliate-js `foliate-paginator`).
 */
export function translateIframePointerToHost(
  doc: Document,
  clientX: number,
  clientY: number,
  ctx: HostCoordContext,
): ForwardedPointerPosition {
  const frameEl = doc.defaultView?.frameElement;
  if (frameEl) {
    const rect = frameEl.getBoundingClientRect();
    return {
      clientX: rect.left + clientX,
      clientY: rect.top + clientY,
    };
  }

  const origin = ctx.getHostOrigin();
  const scrollOffset = ctx.getScrollOffset();
  const topMargin = ctx.getTopMargin();
  return {
    clientX: origin.left + clientX,
    clientY: origin.top + topMargin - scrollOffset + clientY,
  };
}

const BLOCK_CONTEXT_TAGS = new Set([
  'P',
  'LI',
  'BLOCKQUOTE',
  'DD',
  'DT',
  'TD',
  'TH',
  'FIGCAPTION',
  'DIV',
  'SECTION',
  'ARTICLE',
]);

function readCleanBlockText(el: Element | null): string {
  if (!el) return '';
  const clone = el.cloneNode(true) as Element;
  for (const btn of Array.from(clone.querySelectorAll(`.${CODE_COPY_BTN_CLASS}`))) {
    btn.remove();
  }
  return (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function extractEpubSelectionContext(range: Range, selectedText: string): string {
  let node: Node | null = range.commonAncestorContainer;
  if (node.nodeType === 3) {
    node = node.parentElement;
  }
  let blockEl = node instanceof Element ? node : null;
  while (blockEl && !BLOCK_CONTEXT_TAGS.has(blockEl.tagName.toUpperCase())) {
    if (!blockEl.parentElement || blockEl.parentElement.tagName.toUpperCase() === 'BODY') {
      break;
    }
    blockEl = blockEl.parentElement;
  }
  if (!blockEl) return selectedText;

  const parts: string[] = [];
  const prevText = readCleanBlockText(blockEl.previousElementSibling);
  const curText = readCleanBlockText(blockEl);
  const nextText = readCleanBlockText(blockEl.nextElementSibling);
  if (prevText) parts.push(prevText);
  if (curText) parts.push(curText);
  if (nextText) parts.push(nextText);

  const combined = parts.join(' ');
  return extractContextWindow(combined, selectedText, 280, 280);
}

export function computeTightSelectionRect(range: Range): DOMRect | null {
  if (typeof range.getClientRects === 'function') {
    const rects = Array.from(range.getClientRects()).filter(
      (r) => r.width >= 0.5 && r.height >= 0.5,
    );
    if (rects.length > 0) {
      // In 2-column paginated mode a cross-column selection produces rects far apart horizontally.
      // Anchor the floating toolbar neatly on the first column fragment so it never floats over the gutter.
      const anchor = rects[0];
      let minL = anchor.left;
      let minT = anchor.top;
      let maxR = anchor.right;
      let maxB = anchor.bottom;
      for (let i = 1; i < rects.length; i++) {
        const r = rects[i];
        // Stop merging if rect jumps horizontally into a distant column (>240px away vertically resetting)
        if (Math.abs(r.left - minL) > 220 && r.top < minT - 20) {
          break;
        }
        minL = Math.min(minL, r.left);
        minT = Math.min(minT, r.top);
        maxR = Math.max(maxR, r.right);
        maxB = Math.max(maxB, r.bottom);
      }
      return new DOMRect(minL, minT, Math.max(1, maxR - minL), Math.max(1, maxB - minT));
    }
  }
  const fallback = range.getBoundingClientRect();
  if (!fallback || (fallback.width === 0 && fallback.height === 0)) return null;
  return fallback;
}

export type IframeEventBridgeHandle = (() => void) & {
  refreshSelection: () => void;
};

/**
 * Attach keyboard, mousemove, figure-click, and text-selection forwarding listeners
 * to a loaded chapter iframe Document. Returns a cleanup function (with `.refreshSelection()`).
 */
export function attachIframeEventBridge(
  doc: Document,
  ctx: HostCoordContext,
  callbacks: EventBridgeCallbacks,
): IframeEventBridgeHandle {
  let isPointerDown = false;
  let selectionTimer: ReturnType<typeof setTimeout> | null = null;

  const emitSelection = () => {
    if (!callbacks.onTextSelectionChange || isPointerDown) return;
    const sel = doc.defaultView?.getSelection?.();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      callbacks.onTextSelectionChange(null);
      return;
    }
    const rawText = sel.toString();
    const cleaned = rawText.replace(/\r\n?/g, '\n').trim();
    if (!cleaned) {
      callbacks.onTextSelectionChange(null);
      return;
    }

    try {
      const range = sel.getRangeAt(0);
      const localRect = computeTightSelectionRect(range);
      if (!localRect) {
        callbacks.onTextSelectionChange(null);
        return;
      }
      const tl = translateIframePointerToHost(doc, localRect.left, localRect.top, ctx);
      const br = translateIframePointerToHost(doc, localRect.right, localRect.bottom, ctx);
      const hostRect = new DOMRect(
        tl.clientX,
        tl.clientY,
        Math.max(1, br.clientX - tl.clientX),
        Math.max(1, br.clientY - tl.clientY),
      );
      const context = extractEpubSelectionContext(range, cleaned);
      callbacks.onTextSelectionChange({
        text: cleaned,
        context,
        hasLineBreaks: cleaned.includes('\n'),
        rect: hostRect,
      });
    } catch {
      callbacks.onTextSelectionChange(null);
    }
  };

  const scheduleEmitSelection = (delayMs: number) => {
    if (selectionTimer !== null) {
      clearTimeout(selectionTimer);
      selectionTimer = null;
    }
    selectionTimer = setTimeout(() => {
      selectionTimer = null;
      emitSelection();
    }, delayMs);
  };

  let lastActivityTs = 0;
  const emitActivity = () => {
    if (!callbacks.onUserActivity) return;
    const now = performance.now();
    if (now - lastActivityTs < 800) return;
    lastActivityTs = now;
    callbacks.onUserActivity();
  };

  const handleMouseDown = (e: MouseEvent) => {
    isPointerDown = true;
    emitActivity();
    if (callbacks.onPointerDown) {
      const pos = translateIframePointerToHost(doc, e.clientX, e.clientY, ctx);
      callbacks.onPointerDown(pos);
    }
    callbacks.onTextSelectionChange?.(null);
  };

  const handleMouseUp = () => {
    isPointerDown = false;
    scheduleEmitSelection(20);
  };

  const handleSelectionChange = () => {
    if (!isPointerDown) {
      scheduleEmitSelection(90);
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (isEditableTarget(e.target)) return;
    emitActivity();

    const sel = doc.defaultView?.getSelection?.();
    const hasTextSelection = Boolean(sel && !sel.isCollapsed && sel.toString().length > 0);

    callbacks.onKeyDown?.({
      key: e.key,
      code: e.code,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      repeat: e.repeat,
      hasTextSelection,
      preventDefault: () => e.preventDefault(),
    });
  };

  let lastMoveTs = 0;
  const handleMouseMove = (e: MouseEvent) => {
    const now = performance.now();
    // Light throttle (~30fps) so mouse movement inside long chapters stays zero-jank
    if (now - lastMoveTs < 32) return;
    lastMoveTs = now;
    emitActivity();

    const pos = translateIframePointerToHost(doc, e.clientX, e.clientY, ctx);
    callbacks.onMouseMove?.(pos);
  };

  const isInsideInteractiveOrCode = (target: EventTarget | null): boolean => {
    let cur = target as ElementLike | null;
    let steps = 0;
    while (cur && steps < 10) {
      steps++;
      if (cur.nodeType === 1 && typeof cur.tagName === 'string') {
        const tag = cur.tagName.toUpperCase();
        if (
          tag === 'A' ||
          tag === 'BUTTON' ||
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          tag === 'PRE' ||
          tag === 'TABLE' ||
          tag === 'SUMMARY'
        ) {
          return true;
        }
      }
      cur = cur.parentElement ?? null;
    }
    return false;
  };

  const handleWheel = (e: WheelEvent) => {
    emitActivity();
    if (!callbacks.onWheel) return;
    const insideScrollable = isInsideInteractiveOrCode(e.target);
    const consumed = callbacks.onWheel(e.deltaY, e.deltaX, insideScrollable);
    if (consumed) {
      e.preventDefault();
    }
  };

  const handleClick = (e: MouseEvent) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    emitActivity();
    const sel = doc.defaultView?.getSelection?.();
    if (sel && !sel.isCollapsed && sel.toString().length > 0) return;

    const image = extractClickedBlockFigure(e.target);
    if (image) {
      e.preventDefault();
      e.stopPropagation();
      callbacks.onImageClick?.(image);
      return;
    }

    if (callbacks.onEdgeTap && !isInsideInteractiveOrCode(e.target)) {
      const hostPos = translateIframePointerToHost(doc, e.clientX, e.clientY, ctx);
      const origin = ctx.getHostOrigin();
      const width = ctx.getHostWidth?.() ?? window.innerWidth;
      if (width > 240) {
        const relX = hostPos.clientX - origin.left;
        const edgeBand = Math.max(48, Math.min(110, width * 0.09));
        if (relX <= edgeBand) {
          callbacks.onEdgeTap('left');
        } else if (relX >= width - edgeBand) {
          callbacks.onEdgeTap('right');
        }
      }
    }
  };

  let lastHoveredExternalUrl: string | null = null;
  const emitHoveredExternalUrl = (nextUrl: string | null) => {
    if (!callbacks.onLinkHoverUrl || nextUrl === lastHoveredExternalUrl) return;
    lastHoveredExternalUrl = nextUrl;
    callbacks.onLinkHoverUrl(nextUrl);
  };

  const resolveExternalHrefFromTarget = (target: EventTarget | null): string | null => {
    let cur = target as ElementLike | null;
    let steps = 0;
    while (cur && steps < 10) {
      steps++;
      if (cur.nodeType === 1 && typeof cur.tagName === 'string' && cur.tagName.toUpperCase() === 'A') {
        return sanitizeExternalPdfUrl(cur.getAttribute?.('href') ?? null);
      }
      cur = cur.parentElement ?? null;
    }
    return null;
  };

  const handleMouseOver = (e: MouseEvent) => {
    if (!callbacks.onLinkHoverUrl) return;
    emitHoveredExternalUrl(resolveExternalHrefFromTarget(e.target));
  };

  const handleMouseLeave = () => {
    emitHoveredExternalUrl(null);
  };

  doc.addEventListener('keydown', handleKeyDown);
  doc.addEventListener('mousemove', handleMouseMove, { passive: true });
  doc.addEventListener('mouseover', handleMouseOver, { passive: true });
  doc.addEventListener('mouseleave', handleMouseLeave, { passive: true });
  doc.addEventListener('click', handleClick);
  doc.addEventListener('mousedown', handleMouseDown);
  doc.addEventListener('mouseup', handleMouseUp);
  doc.addEventListener('selectionchange', handleSelectionChange);
  doc.addEventListener('wheel', handleWheel, { passive: false });

  const detach = (() => {
    if (selectionTimer !== null) {
      clearTimeout(selectionTimer);
      selectionTimer = null;
    }
    emitHoveredExternalUrl(null);
    doc.removeEventListener('keydown', handleKeyDown);
    doc.removeEventListener('mousemove', handleMouseMove);
    doc.removeEventListener('mouseover', handleMouseOver);
    doc.removeEventListener('mouseleave', handleMouseLeave);
    doc.removeEventListener('click', handleClick);
    doc.removeEventListener('mousedown', handleMouseDown);
    doc.removeEventListener('mouseup', handleMouseUp);
    doc.removeEventListener('selectionchange', handleSelectionChange);
    doc.removeEventListener('wheel', handleWheel);
  }) as IframeEventBridgeHandle;

  detach.refreshSelection = () => {
    if (!isPointerDown) {
      emitSelection();
    }
  };

  return detach;
}
