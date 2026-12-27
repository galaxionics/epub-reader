import { AnimatePresence, m } from 'motion/react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { SPRING_SMOOTH, TWEEN_EXIT } from '../../styles/motion';
import styles from './ChapterFooterNav.module.css';

interface ChapterFooterNavProps {
  visible: boolean;
  sectionIndex: number;
  totalSections: number;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onCounterClick?: () => void;
  counterTitle?: string;
}

export function ChapterFooterNav({
  visible,
  sectionIndex,
  totalSections,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onCounterClick,
  counterTitle = 'Go to Page (Ctrl+G)',
}: ChapterFooterNavProps) {
  if (totalSections <= 1) return null;

  return (
    <AnimatePresence>
      {visible && (
        <m.nav
          className={styles.navWrap}
          aria-label="Chapter Navigation"
          initial={{ opacity: 0, x: '-50%', y: 14, scale: 0.96 }}
          animate={{ opacity: 1, x: '-50%', y: 0, scale: 1, transition: SPRING_SMOOTH }}
          exit={{ opacity: 0, x: '-50%', y: 10, scale: 0.96, transition: TWEEN_EXIT }}
        >
          <button
            type="button"
            className={styles.navBtn}
            disabled={!hasPrev}
            onClick={onPrev}
            title="Previous Chapter ([ or Left Arrow)"
          >
            <ChevronLeft size={14} />
            <span>Previous</span>
          </button>

          {onCounterClick ? (
            <button
              type="button"
              className={`${styles.counter} ${styles.counterBtn}`}
              onClick={onCounterClick}
              title={counterTitle}
            >
              {sectionIndex + 1} / {totalSections}
            </button>
          ) : (
            <span className={styles.counter}>
              {sectionIndex + 1} / {totalSections}
            </span>
          )}

          <button
            type="button"
            className={styles.navBtn}
            disabled={!hasNext}
            onClick={onNext}
            title="Next Chapter (] or Right Arrow)"
          >
            <span>Next</span>
            <ChevronRight size={14} />
          </button>
        </m.nav>
      )}
    </AnimatePresence>
  );
}
