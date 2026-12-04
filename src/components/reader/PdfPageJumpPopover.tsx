import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { resolvePdfPageInput } from '../../engine/navigationHistory';
import { SPRING_SNAPPY, TWEEN_EXIT } from '../../styles/motion';
import styles from './PdfPageJumpPopover.module.css';

interface PdfPageJumpPopoverProps {
  open: boolean;
  currentPage: number;
  totalPages: number;
  pageLabels: string[] | null;
  onJump: (pageNumber: number) => void;
  onClose: () => void;
}

export function PdfPageJumpPopover({
  open,
  currentPage,
  totalPages,
  pageLabels,
  onJump,
  onClose,
}: PdfPageJumpPopoverProps) {
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const currentLabel =
      pageLabels && pageLabels[currentPage - 1] ? pageLabels[currentPage - 1] : String(currentPage);
    setDraft(currentLabel);
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(raf);
  }, [open, currentPage, pageLabels]);

  const resolvedPage = resolvePdfPageInput(draft, totalPages, pageLabels);
  const hasDraft = draft.trim().length > 0;
  const isInvalid = hasDraft && resolvedPage === null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (resolvedPage !== null) {
      onJump(resolvedPage);
      onClose();
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <div className={styles.backdrop} onClick={onClose} aria-hidden="true" />
          <m.div
            className={styles.popover}
            role="dialog"
            aria-label="Go to Page"
            initial={{ opacity: 0, x: '-50%', y: -10, scale: 0.96 }}
            animate={{ opacity: 1, x: '-50%', y: 0, scale: 1, transition: SPRING_SNAPPY }}
            exit={{ opacity: 0, x: '-50%', y: -8, scale: 0.96, transition: TWEEN_EXIT }}
          >
            <div className={styles.headerRow}>
              <span>Go to Page</span>
              <span className={styles.rangeText}>1 – {totalPages}</span>
            </div>

            <form className={styles.form} onSubmit={handleSubmit}>
              <input
                ref={inputRef}
                type="text"
                className={`${styles.input} ${isInvalid ? styles.inputInvalid : ''}`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    onClose();
                  }
                }}
                placeholder={`Page (1–${totalPages})`}
                aria-label="Page number or printed label"
              />
              <button
                type="submit"
                className={styles.submitBtn}
                disabled={resolvedPage === null}
              >
                Go
              </button>
            </form>

            <p className={`${styles.hint} ${isInvalid ? styles.hintError : ''}`}>
              {isInvalid
                ? `Enter a page between 1 and ${totalPages}${pageLabels ? ' or a printed label' : ''}.`
                : resolvedPage !== null && pageLabels && pageLabels[resolvedPage - 1]
                  ? `Will jump to physical page ${resolvedPage} (${pageLabels[resolvedPage - 1]})`
                  : 'Press Enter to jump · Alt+← to return'}
            </p>
          </m.div>
        </>
      )}
    </AnimatePresence>
  );
}
