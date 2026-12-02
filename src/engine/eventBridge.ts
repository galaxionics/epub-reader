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

export interface EventBridgeCallbacks {
  onKeyDown?: (event: ForwardedKeyEvent) => void;
  onMouseMove?: (pos: ForwardedPointerPosition) => void;
}

export interface HostCoordContext {
  getHostOrigin: () => { top: number; left: number };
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

/**
 * Attach keyboard and mousemove forwarding listeners to a loaded chapter iframe Document.
 * Returns a cleanup function to detach listeners.
 */
export function attachIframeEventBridge(
  doc: Document,
  ctx: HostCoordContext,
  callbacks: EventBridgeCallbacks,
): () => void {
  const handleKeyDown = (e: KeyboardEvent) => {
    if (isEditableTarget(e.target)) return;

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

    const pos = translateIframePointerToHost(doc, e.clientX, e.clientY, ctx);
    callbacks.onMouseMove?.(pos);
  };

  doc.addEventListener('keydown', handleKeyDown);
  doc.addEventListener('mousemove', handleMouseMove, { passive: true });

  return () => {
    doc.removeEventListener('keydown', handleKeyDown);
    doc.removeEventListener('mousemove', handleMouseMove);
  };
}
