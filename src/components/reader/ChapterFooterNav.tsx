import { ChevronLeft, ChevronRight } from 'lucide-react';
import styles from './ChapterFooterNav.module.css';

interface ChapterFooterNavProps {
  visible: boolean;
  sectionIndex: number;
  totalSections: number;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}

export function ChapterFooterNav({
  visible,
  sectionIndex,
  totalSections,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
}: ChapterFooterNavProps) {
  if (totalSections <= 1) return null;

  return (
    <nav
      className={`${styles.navWrap} ${visible ? styles.visible : ''}`}
      aria-label="Chapter Navigation"
      aria-hidden={!visible}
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

      <span className={styles.counter}>
        {sectionIndex + 1} / {totalSections}
      </span>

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
    </nav>
  );
}
