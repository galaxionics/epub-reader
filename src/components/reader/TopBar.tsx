import { AnimatePresence, m } from 'motion/react';
import { ArrowLeft, List, Maximize2, Minimize2, SlidersHorizontal } from 'lucide-react';
import type { WidthMode } from '../../types/reader';
import { SPRING_SMOOTH, TWEEN_EXIT } from '../../styles/motion';
import { WindowControls, startWindowDragIfEligible } from '../chrome/WindowControls';
import styles from './TopBar.module.css';

interface TopBarProps {
  visible: boolean;
  bookTitle: string;
  chapterTitle: string | null;
  progressPercent: number;
  tocOpen: boolean;
  appearanceOpen: boolean;
  widthMode: WidthMode;
  onBack: () => void;
  onToggleToc: () => void;
  onToggleAppearance: () => void;
  onToggleWidthMode: () => void;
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
  widthMode,
  onBack,
  onToggleToc,
  onToggleAppearance,
  onToggleWidthMode,
  onMouseEnter,
  onMouseLeave,
}: TopBarProps) {
  const isFitWidth = widthMode === 'fit-width';

  return (
    <AnimatePresence>
      {visible && (
        <m.header
          className={styles.bar}
          initial={{ opacity: 0, y: -18, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SMOOTH }}
          exit={{ opacity: 0, y: -14, scale: 0.985, transition: TWEEN_EXIT }}
          onMouseEnter={onMouseEnter}
          onMouseLeave={onMouseLeave}
          onMouseDown={startWindowDragIfEligible}
        >
          <div className={styles.group}>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={onBack}
              title="Back to Library (Esc)"
            >
              <ArrowLeft size={15} />
              <span className={styles.btnLabel}>Library</span>
            </button>

            <button
              type="button"
              className={`${styles.iconBtn} ${tocOpen ? styles.iconBtnActive : ''}`}
              onClick={onToggleToc}
              title="Table of Contents (T)"
              aria-expanded={tocOpen}
            >
              <List size={15} />
              <span className={styles.btnLabel}>Contents</span>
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
              className={`${styles.iconBtn} ${isFitWidth ? styles.iconBtnActive : ''}`}
              onClick={onToggleWidthMode}
              title={isFitWidth ? 'Switch to Fixed Width (W)' : 'Fit to Screen Width (W)'}
              aria-pressed={isFitWidth}
            >
              {isFitWidth ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              <span className={styles.btnLabel}>{isFitWidth ? 'Fit' : 'Fixed'}</span>
            </button>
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
            <WindowControls />
          </div>
        </m.header>
      )}
    </AnimatePresence>
  );
}
