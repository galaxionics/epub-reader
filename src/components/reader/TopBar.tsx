import { ArrowLeft, List, SlidersHorizontal } from 'lucide-react';
import styles from './TopBar.module.css';

interface TopBarProps {
  visible: boolean;
  bookTitle: string;
  chapterTitle: string | null;
  progressPercent: number;
  tocOpen: boolean;
  appearanceOpen: boolean;
  onBack: () => void;
  onToggleToc: () => void;
  onToggleAppearance: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

export function TopBar({
  visible,
  bookTitle,
  chapterTitle,
  progressPercent,
  tocOpen,
  appearanceOpen,
  onBack,
  onToggleToc,
  onToggleAppearance,
  onMouseEnter,
  onMouseLeave,
}: TopBarProps) {
  return (
    <header
      className={`${styles.bar} ${visible ? styles.visible : ''}`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      aria-hidden={!visible}
    >
      <div className={styles.group}>
        <button
          type="button"
          className={styles.iconBtn}
          onClick={onBack}
          title="Back to Library (Esc)"
        >
          <ArrowLeft size={15} />
          <span>Library</span>
        </button>

        <button
          type="button"
          className={`${styles.iconBtn} ${tocOpen ? styles.iconBtnActive : ''}`}
          onClick={onToggleToc}
          title="Table of Contents (T)"
          aria-expanded={tocOpen}
        >
          <List size={15} />
          <span>Contents</span>
        </button>
      </div>

      <div className={styles.center}>
        <span className={styles.bookTitle} title={bookTitle}>
          {bookTitle}
        </span>
        {chapterTitle && (
          <>
            <span className={styles.divider} aria-hidden="true">
              /
            </span>
            <span className={styles.chapterTitle} title={chapterTitle}>
              {chapterTitle}
            </span>
          </>
        )}
      </div>

      <div className={styles.group}>
        <span className={styles.progressPill}>{progressPercent}%</span>
        <button
          type="button"
          className={`${styles.iconBtn} ${appearanceOpen ? styles.iconBtnActive : ''}`}
          onClick={onToggleAppearance}
          title="Appearance Settings (S)"
          aria-expanded={appearanceOpen}
        >
          <SlidersHorizontal size={15} />
          <span>Aa</span>
        </button>
      </div>
    </header>
  );
}
