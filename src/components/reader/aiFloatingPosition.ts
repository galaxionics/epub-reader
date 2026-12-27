import type { SelectionAnchorRectSnapshot } from '../../engine/aiPrompts';

export const FLOATING_CARD_MAX_WIDTH_PX = 436;
export const FLOATING_CARD_DEFAULT_HEIGHT_PX = 336;
export const FLOATING_VIEWPORT_MARGIN_PX = 16;
export const FLOATING_TOP_SAFE_PX = 58;
export const FLOATING_GAP_BELOW_SELECTION_PX = 14;
// Leaves room for the 38px floating selection toolbar + 10px gap above the selected text
export const FLOATING_GAP_ABOVE_WITH_TOOLBAR_PX = 54;
export const FLOATING_GAP_ABOVE_TIGHT_PX = 14;

export interface AiFloatingPositionInput {
  anchorRect: SelectionAnchorRectSnapshot | null | undefined;
  viewportWidth: number;
  viewportHeight: number;
  cardWidth?: number;
  cardHeight?: number;
}

export interface AiFloatingPositionResult {
  left: number;
  top: number;
  placement: 'below' | 'above' | 'corner';
}

/**
 * Computes a non-occluding viewport-clamped position for the floating AI card:
 * - Prefers sitting cleanly below the selected passage (`bottom + 14px`), leaving the
 *   selected text visible and avoiding `PdfSelectionToolbar` (which sits above the selection).
 * - Flips above the selection (`top - height - 54px`) when near the bottom of the window.
 * - Falls back to a calm top-right / bottom-right reading margin when there is no selection
 *   (e.g. Chapter Guide summary) or when a multi-paragraph selection spans the whole screen.
 */
export function computeAiFloatingPosition({
  anchorRect,
  viewportWidth,
  viewportHeight,
  cardWidth = FLOATING_CARD_MAX_WIDTH_PX,
  cardHeight = FLOATING_CARD_DEFAULT_HEIGHT_PX,
}: AiFloatingPositionInput): AiFloatingPositionResult {
  const vw = Math.max(320, viewportWidth || 1024);
  const vh = Math.max(320, viewportHeight || 768);
  const effectiveWidth = Math.min(cardWidth, Math.max(260, vw - FLOATING_VIEWPORT_MARGIN_PX * 2));
  const effectiveHeight = Math.min(
    Math.max(180, cardHeight),
    Math.max(180, vh - FLOATING_TOP_SAFE_PX - FLOATING_VIEWPORT_MARGIN_PX),
  );

  const cornerLeft = Math.max(
    FLOATING_VIEWPORT_MARGIN_PX,
    vw - effectiveWidth - 20,
  );

  if (
    !anchorRect ||
    (anchorRect.width <= 0 && anchorRect.height <= 0) ||
    anchorRect.bottom <= 0 ||
    anchorRect.top >= vh ||
    anchorRect.right <= 0 ||
    anchorRect.left >= vw
  ) {
    return {
      left: cornerLeft,
      top: Math.max(FLOATING_TOP_SAFE_PX, 64),
      placement: 'corner',
    };
  }

  const centerX = anchorRect.left + anchorRect.width / 2;
  const maxLeft = Math.max(
    FLOATING_VIEWPORT_MARGIN_PX,
    vw - effectiveWidth - FLOATING_VIEWPORT_MARGIN_PX,
  );
  const centeredLeft = Math.max(
    FLOATING_VIEWPORT_MARGIN_PX,
    Math.min(maxLeft, Math.round(centerX - effectiveWidth / 2)),
  );

  const maxTop = Math.max(
    FLOATING_TOP_SAFE_PX,
    vh - effectiveHeight - FLOATING_VIEWPORT_MARGIN_PX,
  );
  const belowTop = Math.round(anchorRect.bottom + FLOATING_GAP_BELOW_SELECTION_PX);
  if (belowTop <= maxTop) {
    return {
      left: centeredLeft,
      top: Math.max(FLOATING_TOP_SAFE_PX, belowTop),
      placement: 'below',
    };
  }

  const aboveWithToolbarTop = Math.round(
    anchorRect.top - effectiveHeight - FLOATING_GAP_ABOVE_WITH_TOOLBAR_PX,
  );
  if (aboveWithToolbarTop >= FLOATING_TOP_SAFE_PX) {
    return {
      left: centeredLeft,
      top: Math.min(maxTop, aboveWithToolbarTop),
      placement: 'above',
    };
  }

  const tightAboveTop = Math.round(
    anchorRect.top - effectiveHeight - FLOATING_GAP_ABOVE_TIGHT_PX,
  );
  if (tightAboveTop >= FLOATING_TOP_SAFE_PX) {
    return {
      left: centeredLeft,
      top: Math.min(maxTop, tightAboveTop),
      placement: 'above',
    };
  }

  // Tall selection spans both upper and lower halves: park neatly in bottom-right corner
  return {
    left: cornerLeft,
    top: maxTop,
    placement: 'corner',
  };
}

/**
 * Clamps user-dragged floating card coordinates so the card header always remains
 * reachable inside the window.
 */
export function clampDraggedFloatingPosition(
  left: number,
  top: number,
  cardWidth: number,
  cardHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): { left: number; top: number } {
  const vw = Math.max(320, viewportWidth || 1024);
  const vh = Math.max(320, viewportHeight || 768);
  const minMargin = 10;
  const effectiveW = Math.min(cardWidth, Math.max(240, vw - minMargin * 2));
  const minVisibleHeight = Math.min(Math.max(96, cardHeight), vh - 60);

  const maxLeft = Math.max(minMargin, vw - effectiveW - minMargin);
  const maxTop = Math.max(44, vh - minVisibleHeight - minMargin);

  return {
    left: Math.round(Math.max(minMargin, Math.min(maxLeft, left))),
    top: Math.round(Math.max(44, Math.min(maxTop, top))),
  };
}
