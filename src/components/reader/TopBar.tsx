import { memo } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  ArrowLeft,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Keyboard,
  List,
  Maximize2,
  Minimize2,
  Search,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type { WidthMode } from '../../types/reader';
import { SPRING_SMOOTH, TWEEN_EXIT } from '../../styles/motion';
import { WindowControls, startWindowDragIfEligible } from '../chrome/WindowControls';
import styles from './TopBar.module.css';

interface TopBarProps {
  visible: boolean;
  bookTitle: string;
  chapterTitle: string | null;
  progressPercent: number;
  pageBadgeText?: string | null;
  tocOpen: boolean;
  appearanceOpen: boolean;
  searchOpen?: boolean;
  shortcutsOpen?: boolean;
  isBookmarked?: boolean;
  annotationsCount?: number;
  widthMode: WidthMode;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onBack: () => void;
  onHistoryBack?: () => void;
  onHistoryForward?: () => void;
  onToggleToc: () => void;
  onToggleBookmark?: () => void;
  onToggleSearch?: () => void;
  onToggleShortcuts?: () => void;
  onOpenAiSettings?: () => void;
  onOpenPageJump?: () => void;
  onToggleAppearance: () => void;
  onToggleWidthMode: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

export const TopBar = memo(function TopBar({
  visible,
  bookTitle,
  chapterTitle,
  progressPercent,
  pageBadgeText,
  tocOpen,
  appearanceOpen,
  searchOpen = false,
  shortcutsOpen = false,
  isBookmarked = false,
  annotationsCount = 0,
  widthMode,
  canGoBack = false,
  canGoForward = false,
  onBack,
  onHistoryBack,
  onHistoryForward,
  onToggleToc,
  onToggleBookmark,
  onToggleSearch,
  onToggleShortcuts,
  onOpenAiSettings,
  onOpenPageJump,
  onToggleAppearance,
  onToggleWidthMode,
  onMouseEnter,
  onMouseLeave,
}: TopBarProps) {
  const isFitWidth = widthMode === 'fit-width';
  const widthModeLabel =
    widthMode === 'auto' ? 'Auto' : widthMode === 'fit-width' ? 'Fit' : 'Fixed';
  const widthModeTitle =
    widthMode === 'auto'
      ? 'Auto Comfortable Width — click for Fit Width (W)'
      : widthMode === 'fit-width'
        ? 'Fit to Screen Width — click for Fixed Width (W)'
        : 'Fixed Width — click to switch width mode (W)';
  const showHistory = Boolean((canGoBack || canGoForward) && (onHistoryBack || onHistoryForward));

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
              title={
                annotationsCount > 0
                  ? `Contents & Notes (${annotationsCount}) (T)`
                  : 'Table of Contents (T)'
              }
              aria-expanded={tocOpen}
            >
              <List size={15} />
              <span className={styles.btnLabel}>Contents</span>
            </button>

            {showHistory && (
              <div className={styles.historyGroup} aria-label="Reading jump history">
                <button
                  type="button"
                  className={styles.historyBtn}
                  disabled={!canGoBack}
                  onClick={onHistoryBack}
                  title="Jump Back (Alt+Left)"
                  aria-label="Jump Back"
                >
                  <ChevronLeft size={15} />
                </button>
                <button
                  type="button"
                  className={styles.historyBtn}
                  disabled={!canGoForward}
                  onClick={onHistoryForward}
                  title="Jump Forward (Alt+Right)"
                  aria-label="Jump Forward"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            )}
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
            {onOpenPageJump ? (
              <button
                type="button"
                className={`${styles.progressPill} ${styles.progressPillClickable}`}
                onClick={onOpenPageJump}
                title="Go to Page (Ctrl+G)"
              >
                {pageBadgeText ?? `${progressPercent}%`}
              </button>
            ) : (
              <span className={styles.progressPill}>{progressPercent}%</span>
            )}

            {onToggleBookmark && (
              <button
                type="button"
                className={`${styles.iconBtn} ${isBookmarked ? styles.iconBtnActive : ''}`}
                onClick={onToggleBookmark}
                title={isBookmarked ? 'Remove Bookmark (Ctrl+D)' : 'Add Bookmark (Ctrl+D)'}
                aria-pressed={isBookmarked}
                aria-label={isBookmarked ? 'Remove Bookmark' : 'Add Bookmark'}
              >
                <Bookmark
                  size={14}
                  fill={isBookmarked ? 'currentColor' : 'none'}
                />
              </button>
            )}

            {onToggleSearch && (
              <button
                type="button"
                className={`${styles.iconBtn} ${searchOpen ? styles.iconBtnActive : ''}`}
                onClick={onToggleSearch}
                title="Find in Document (Ctrl+F)"
                aria-expanded={searchOpen}
                aria-label="Find in Document"
              >
                <Search size={14} />
              </button>
            )}

            <button
              type="button"
              className={`${styles.iconBtn} ${isFitWidth ? styles.iconBtnActive : ''}`}
              onClick={onToggleWidthMode}
              title={widthModeTitle}
              aria-pressed={isFitWidth}
            >
              {isFitWidth ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              <span className={styles.btnLabel}>{widthModeLabel}</span>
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
            {onOpenAiSettings && (
              <button
                type="button"
                className={styles.iconBtn}
                onClick={onOpenAiSettings}
                title="AI Translation Settings & Balance"
                aria-label="AI Translation Settings"
              >
                <Sparkles size={14} />
              </button>
            )}
            {onToggleShortcuts && (
              <button
                type="button"
                className={`${styles.iconBtn} ${shortcutsOpen ? styles.iconBtnActive : ''}`}
                onClick={onToggleShortcuts}
                title="Keyboard Shortcuts (?)"
                aria-expanded={shortcutsOpen}
                aria-label="Keyboard Shortcuts"
              >
                <Keyboard size={14} />
              </button>
            )}
            <WindowControls />
          </div>
        </m.header>
      )}
    </AnimatePresence>
  );
});
