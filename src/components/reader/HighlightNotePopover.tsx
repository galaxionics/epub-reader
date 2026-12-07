import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { Check, Copy, Trash2, X } from 'lucide-react';
import {
  HIGHLIGHT_COLORS,
  getHighlightColorSpec,
  type AnnotationRecord,
  type HighlightColor,
} from '../../engine/annotations';
import { writeTextToClipboard } from '../../engine/pdfTextCopy';
import { SPRING_SNAPPY, TWEEN_EXIT } from '../../styles/motion';
import styles from './HighlightNotePopover.module.css';

interface HighlightNotePopoverProps {
  annotation: AnnotationRecord | null;
  anchorRect: DOMRect | null;
  onUpdate: (id: string, patch: { note?: string; color?: HighlightColor }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
}

function computePopoverCoords(rect: DOMRect | null): { left: number; top: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const cardW = Math.min(320, vw - 24);
  const cardH = 235;
  if (!rect) {
    return {
      left: Math.max(12, Math.round((vw - cardW) / 2)),
      top: Math.max(64, Math.round((vh - cardH) / 3)),
    };
  }
  const centerX = rect.left + rect.width / 2;
  const left = Math.max(12, Math.min(vw - cardW - 12, Math.round(centerX - cardW / 2)));
  const below = Math.round(rect.bottom + 10);
  const above = Math.round(rect.top - cardH - 10);
  const top =
    below + cardH <= vh - 12
      ? Math.max(62, below)
      : above >= 62
        ? above
        : Math.max(62, Math.min(vh - cardH - 12, below));
  return { left, top };
}

export function HighlightNotePopover({
  annotation,
  anchorRect,
  onUpdate,
  onDelete,
  onClose,
}: HighlightNotePopoverProps) {
  const [noteDraft, setNoteDraft] = useState('');
  const [copied, setCopied] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!annotation) return;
    setNoteDraft(annotation.note ?? '');
    setCopied(false);
    const raf = requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [annotation?.id]);

  const coords = computePopoverCoords(anchorRect);
  const colorSpec = getHighlightColorSpec(annotation?.color);

  const handleSaveAndClose = async () => {
    if (!annotation) return;
    const trimmed = noteDraft.trim();
    if (trimmed !== annotation.note.trim()) {
      await onUpdate(annotation.id, { note: trimmed });
    }
    onClose();
  };

  return (
    <AnimatePresence>
      {annotation && (
        <>
          <div
            className={styles.backdrop}
            onClick={() => void handleSaveAndClose()}
            aria-hidden="true"
          />
          <m.aside
            key={annotation.id}
            className={styles.popover}
            style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
            role="dialog"
            aria-label="Highlight Note"
            initial={{ opacity: 0, y: 6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SNAPPY }}
            exit={{ opacity: 0, y: 4, scale: 0.96, transition: TWEEN_EXIT }}
          >
            <div className={styles.header}>
              <div className={styles.colors} role="radiogroup" aria-label="Highlight color">
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={annotation.color === c.id}
                    className={`${styles.colorBtn} ${
                      annotation.color === c.id ? styles.colorSelected : ''
                    }`}
                    style={{ backgroundColor: c.swatch }}
                    title={c.label}
                    aria-label={c.label}
                    onClick={() => void onUpdate(annotation.id, { color: c.id })}
                  />
                ))}
              </div>

              <div className={styles.headerActions}>
                {annotation.quote && (
                  <button
                    type="button"
                    className={styles.iconBtn}
                    title="Copy highlighted text"
                    aria-label="Copy highlighted text"
                    onClick={() => {
                      void writeTextToClipboard(annotation.quote).then((ok) => {
                        if (ok) {
                          setCopied(true);
                          setTimeout(() => setCopied(false), 1200);
                        }
                      });
                    }}
                  >
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                  </button>
                )}
                <button
                  type="button"
                  className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                  title="Delete highlight"
                  aria-label="Delete highlight"
                  onClick={() => {
                    void onDelete(annotation.id).then(() => onClose());
                  }}
                >
                  <Trash2 size={13} />
                </button>
                <button
                  type="button"
                  className={styles.iconBtn}
                  title="Close (Esc)"
                  aria-label="Close"
                  onClick={() => void handleSaveAndClose()}
                >
                  <X size={13} />
                </button>
              </div>
            </div>

            {annotation.quote && (
              <p className={styles.quote} style={{ borderLeftColor: colorSpec.accentBorder }}>
                {annotation.quote}
              </p>
            )}

            <textarea
              ref={textareaRef}
              className={styles.textarea}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleSaveAndClose();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  onClose();
                }
              }}
              placeholder="Write a note about this passage..."
              aria-label="Highlight note"
            />

            <div className={styles.footer}>
              <span className={styles.hint}>Ctrl+Enter to save</span>
              <button
                type="button"
                className={styles.saveBtn}
                onClick={() => void handleSaveAndClose()}
              >
                Done
              </button>
            </div>
          </m.aside>
        </>
      )}
    </AnimatePresence>
  );
}
