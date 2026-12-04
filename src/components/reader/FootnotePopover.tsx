import { AnimatePresence, m } from 'motion/react';
import { ArrowUpRight, BookOpenText, X } from 'lucide-react';
import type { EpubFootnotePreview } from '../../engine/epubFeatures';
import { SPRING_SNAPPY, TWEEN_EXIT } from '../../styles/motion';
import styles from './FootnotePopover.module.css';

interface FootnotePopoverProps {
  footnote: EpubFootnotePreview | null;
  onJumpToNote: (href: string) => void;
  onClose: () => void;
}

export function FootnotePopover({ footnote, onJumpToNote, onClose }: FootnotePopoverProps) {
  return (
    <AnimatePresence>
      {footnote && (
        <>
          <m.div
            className={styles.backdrop}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.14 } }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
            onClick={onClose}
            aria-hidden="true"
          />
          <m.aside
            className={styles.card}
            role="dialog"
            aria-label={footnote.title}
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SNAPPY }}
            exit={{ opacity: 0, y: 12, scale: 0.97, transition: TWEEN_EXIT }}
          >
            <div className={styles.header}>
              <span className={styles.badge}>
                <BookOpenText size={13} aria-hidden="true" />
                {footnote.title}
              </span>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.jumpBtn}
                  onClick={() => onJumpToNote(footnote.href)}
                  title="Jump to footnote location in book"
                >
                  <span>Jump to note</span>
                  <ArrowUpRight size={13} />
                </button>
                <button
                  type="button"
                  className={styles.closeBtn}
                  onClick={onClose}
                  title="Close (Esc)"
                  aria-label="Close footnote preview"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
            <div
              className={styles.body}
              // HTML is strictly sanitized via allowlist in extractAndSanitizeFootnote()
              dangerouslySetInnerHTML={{ __html: footnote.html }}
            />
          </m.aside>
        </>
      )}
    </AnimatePresence>
  );
}
