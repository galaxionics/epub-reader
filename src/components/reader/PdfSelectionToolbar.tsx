import { AnimatePresence, m } from 'motion/react';
import { Check, Copy, Languages, MessageSquarePlus, Sparkles, WrapText } from 'lucide-react';
import { HIGHLIGHT_COLORS, type HighlightColor } from '../../engine/annotations';
import type { PdfTextSelection } from '../../engine/PdfReaderEngine';
import { SPRING_SNAPPY, TWEEN_EXIT } from '../../styles/motion';
import styles from './PdfSelectionToolbar.module.css';

export interface ToolbarRectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface ToolbarPosition {
  left: number;
  top: number;
  visible: boolean;
}

const VIEWPORT_MARGIN_PX = 12;
const TOP_SAFE_CLEARANCE_PX = 64;
const GAP_FROM_SELECTION_PX = 10;

/**
 * Pure viewport-clamped positioning for the floating PDF copy toolbar.
 * Prefers placing the pill centered above the selection, flipping below when
 * near the top edge, and hiding cleanly if the selection scrolls off-screen.
 */
export function computeSelectionToolbarPosition(
  rect: ToolbarRectLike,
  viewportWidth: number,
  viewportHeight: number,
  toolbarWidth: number,
  toolbarHeight = 36,
): ToolbarPosition {
  if (
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    rect.bottom <= VIEWPORT_MARGIN_PX ||
    rect.top >= viewportHeight - VIEWPORT_MARGIN_PX ||
    rect.right <= 0 ||
    rect.left >= viewportWidth
  ) {
    return { left: 0, top: 0, visible: false };
  }

  const centerX = rect.left + rect.width / 2;
  const maxLeft = Math.max(VIEWPORT_MARGIN_PX, viewportWidth - toolbarWidth - VIEWPORT_MARGIN_PX);
  const left = Math.max(VIEWPORT_MARGIN_PX, Math.min(maxLeft, Math.round(centerX - toolbarWidth / 2)));

  const aboveTop = Math.round(rect.top - toolbarHeight - GAP_FROM_SELECTION_PX);
  const belowTop = Math.round(rect.bottom + GAP_FROM_SELECTION_PX);
  const maxTop = Math.max(VIEWPORT_MARGIN_PX, viewportHeight - toolbarHeight - VIEWPORT_MARGIN_PX);

  let top: number;
  if (aboveTop >= TOP_SAFE_CLEARANCE_PX) {
    top = Math.min(maxTop, aboveTop);
  } else if (belowTop <= maxTop) {
    top = Math.max(TOP_SAFE_CLEARANCE_PX, belowTop);
  } else {
    // Tall multi-screen selection covering viewport: pin cleanly below top bar
    top = Math.min(maxTop, TOP_SAFE_CLEARANCE_PX);
  }

  return { left, top, visible: true };
}

interface PdfSelectionToolbarProps {
  selection: PdfTextSelection | null;
  copiedMode: 'standard' | 'unwrap' | null;
  showJoinLines?: boolean;
  onCopy: (mode: 'standard' | 'unwrap') => void;
  onHighlight?: (color: HighlightColor) => void;
  onHighlightNote?: () => void;
  onTranslate?: () => void;
  onAskAi?: () => void;
}

export function PdfSelectionToolbar({
  selection,
  copiedMode,
  showJoinLines = true,
  onCopy,
  onHighlight,
  onHighlightNote,
  onTranslate,
  onAskAi,
}: PdfSelectionToolbarProps) {
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 0;

  const hasJoin = Boolean(showJoinLines && selection?.hasLineBreaks);
  const estimatedWidth =
    84 +
    (hasJoin ? 96 : 0) +
    (onHighlight ? 88 : 0) +
    (onHighlightNote ? 68 : 0) +
    (onTranslate ? 96 : 0) +
    (onAskAi ? 80 : 0);
  const pos = selection
    ? computeSelectionToolbarPosition(
        selection.rect,
        viewportWidth,
        viewportHeight,
        estimatedWidth,
        38,
      )
    : { left: 0, top: 0, visible: false };

  const showBar = Boolean(selection && pos.visible);
  const showToast = !showBar && Boolean(copiedMode);

  return (
    <AnimatePresence>
      {showBar && selection && (
        <m.div
          key="reader-selection-toolbar"
          className={styles.toolbar}
          style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
          role="toolbar"
          aria-label="Text selection actions"
          initial={{ opacity: 0, y: 6, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SNAPPY }}
          exit={{ opacity: 0, y: 4, scale: 0.95, transition: TWEEN_EXIT }}
          onMouseDown={(e) => e.preventDefault()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className={`${styles.actionBtn} ${
              copiedMode === 'standard' ? styles.actionBtnSuccess : ''
            }`}
            onClick={() => onCopy('standard')}
            title="Copy selected text (Ctrl+C)"
          >
            {copiedMode === 'standard' ? <Check size={13} /> : <Copy size={13} />}
            <span>{copiedMode === 'standard' ? 'Copied' : 'Copy'}</span>
          </button>

          {hasJoin && (
            <>
              <span className={styles.divider} aria-hidden="true" />
              <button
                type="button"
                className={`${styles.actionBtn} ${
                  copiedMode === 'unwrap' ? styles.actionBtnSuccess : ''
                }`}
                onClick={() => onCopy('unwrap')}
                title="Copy with PDF line breaks merged (Ctrl+Shift+C)"
              >
                {copiedMode === 'unwrap' ? <Check size={13} /> : <WrapText size={13} />}
                <span>{copiedMode === 'unwrap' ? 'Copied' : 'Join Lines'}</span>
              </button>
            </>
          )}

          {onHighlight && (
            <>
              <span className={styles.divider} aria-hidden="true" />
              <div className={styles.colorGroup} role="group" aria-label="Highlight colors">
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={styles.colorDotBtn}
                    style={{ backgroundColor: c.swatch }}
                    onClick={() => onHighlight(c.id)}
                    title={`Highlight (${c.label})`}
                    aria-label={`Highlight ${c.label}`}
                  />
                ))}
              </div>
            </>
          )}

          {onHighlightNote && (
            <button
              type="button"
              className={styles.actionBtn}
              onClick={onHighlightNote}
              title="Highlight & Add Note"
            >
              <MessageSquarePlus size={13} />
              <span>Note</span>
            </button>
          )}

          {onTranslate && (
            <>
              <span className={styles.divider} aria-hidden="true" />
              <button
                type="button"
                data-ai-trigger="true"
                className={styles.actionBtn}
                onClick={onTranslate}
                title="Context-aware AI translation (Alt+T)"
              >
                <Languages size={13} />
                <span>Translate</span>
              </button>
            </>
          )}

          {onAskAi && (
            <>
              <span className={styles.divider} aria-hidden="true" />
              <button
                type="button"
                data-ai-trigger="true"
                className={styles.actionBtn}
                onClick={onAskAi}
                title="Explain & ask follow-up with book context (Alt+A)"
              >
                <Sparkles size={13} />
                <span>Ask AI</span>
              </button>
            </>
          )}
        </m.div>
      )}

      {showToast && (
        <m.div
          key="pdf-copy-toast"
          className={styles.toast}
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, x: '-50%', y: 10, scale: 0.94 }}
          animate={{ opacity: 1, x: '-50%', y: 0, scale: 1, transition: SPRING_SNAPPY }}
          exit={{ opacity: 0, x: '-50%', y: 6, scale: 0.95, transition: TWEEN_EXIT }}
        >
          <Check size={13} className={styles.toastIcon} />
          <span>{copiedMode === 'unwrap' ? 'Copied (lines joined)' : 'Copied'}</span>
        </m.div>
      )}
    </AnimatePresence>
  );
}
