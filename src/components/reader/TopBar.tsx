import { memo, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  ArrowLeft,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Crop,
  List,
  MoreHorizontal,
  Search,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type { WidthMode } from '../../types/reader';
import { SPRING_SMOOTH, TWEEN_EXIT } from '../../styles/motion';
import { WindowControls, startWindowDragIfEligible } from '../chrome/WindowControls';
import { ReaderMoreMenu } from './ReaderMoreMenu';
import menuStyles from './ReaderMoreMenu.module.css';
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
  isPdf?: boolean;
  isFullscreen?: boolean;
  splitOpen?: boolean;
  snapshotMode?: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onBack: () => void;
  onHistoryBack?: () => void;
  onHistoryForward?: () => void;
  onToggleToc: () => void;
  onToggleBookmark?: () => void;
  onToggleSearch?: () => void;
  onOpenCommandPalette?: () => void;
  onToggleSplit?: () => void;
  onToggleSnapshotMode?: () => void;
  onToggleFullscreen?: () => void;
  onRotatePage?: () => void;
  onExportNotes?: () => void;
  onToggleShortcuts?: () => void;
  onSummarizeSection?: () => void;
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
  isBookmarked = false,
  annotationsCount = 0,
  widthMode,
  isPdf = false,
  isFullscreen = false,
  splitOpen = false,
  snapshotMode = false,
  canGoBack = false,
  canGoForward = false,
  onBack,
  onHistoryBack,
  onHistoryForward,
  onToggleToc,
  onToggleBookmark,
  onToggleSearch,
  onOpenCommandPalette,
  onToggleSplit,
  onToggleSnapshotMode,
  onToggleFullscreen,
  onRotatePage,
  onExportNotes,
  onToggleShortcuts,
  onSummarizeSection,
  onOpenAiSettings,
  onOpenPageJump,
  onToggleAppearance,
  onToggleWidthMode,
  onMouseEnter,
  onMouseLeave,
}: TopBarProps) {
  const [moreOpen, setMoreOpen] = useState(false);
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
          onMouseLeave={() => {
            if (!moreOpen) onMouseLeave();
          }}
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
              <span className={styles.progressPill}>{pageBadgeText ?? `${progressPercent}%`}</span>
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

            {onToggleSplit && (
              <button
                type="button"
                className={`${styles.iconBtn} ${splitOpen ? styles.iconBtnActive : ''}`}
                onClick={onToggleSplit}
                title="Split Reference View (Alt+V)"
                aria-pressed={splitOpen}
                aria-label="Toggle Split View"
              >
                <Columns2 size={14} />
              </button>
            )}

            {isPdf && onToggleSnapshotMode && (
              <button
                type="button"
                className={`${styles.iconBtn} ${snapshotMode ? styles.iconBtnActive : ''}`}
                onClick={onToggleSnapshotMode}
                title="Area Snapshot to Note / AI (Alt+X)"
                aria-pressed={snapshotMode}
                aria-label="Area Snapshot"
              >
                <Crop size={14} />
              </button>
            )}

            {onToggleBookmark && (
              <m.button
                type="button"
                className={`${styles.iconBtn} ${isBookmarked ? styles.iconBtnActive : ''}`}
                onClick={onToggleBookmark}
                title={isBookmarked ? 'Remove Bookmark (Ctrl+D)' : 'Add Bookmark (Ctrl+D)'}
                aria-pressed={isBookmarked}
                aria-label={isBookmarked ? 'Remove Bookmark' : 'Add Bookmark'}
                whileTap={{ scale: 0.9 }}
              >
                <m.span
                  key={isBookmarked ? 'bm-on' : 'bm-off'}
                  initial={isBookmarked ? { y: -4, scaleY: 0.72 } : { scale: 0.9 }}
                  animate={{ y: 0, scaleY: 1, scale: 1 }}
                  transition={SPRING_SMOOTH}
                  style={{ display: 'inline-flex', alignItems: 'center' }}
                >
                  <Bookmark size={14} fill={isBookmarked ? 'currentColor' : 'none'} />
                </m.span>
              </m.button>
            )}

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

            {(onSummarizeSection || onOpenAiSettings) && (
              <button
                type="button"
                data-ai-trigger="true"
                className={styles.iconBtn}
                onClick={onSummarizeSection ?? onOpenAiSettings}
                title={
                  onSummarizeSection
                    ? 'AI Chapter / Page Guide (Alt+S)'
                    : 'AI Translation Settings & Balance'
                }
                aria-label={
                  onSummarizeSection ? 'AI Chapter Guide' : 'AI Translation Settings'
                }
              >
                <Sparkles size={14} />
              </button>
            )}

            <div className={menuStyles.anchor}>
              <button
                type="button"
                className={`${styles.iconBtn} ${moreOpen ? styles.iconBtnActive : ''}`}
                onClick={() => setMoreOpen((prev) => !prev)}
                title="More reader options (Fullscreen, AI Settings, Export, Shortcuts)"
                aria-haspopup="menu"
                aria-expanded={moreOpen}
                aria-label="More reader options"
              >
                <MoreHorizontal size={15} />
              </button>
              <ReaderMoreMenu
                open={moreOpen}
                isFullscreen={isFullscreen}
                widthMode={widthMode}
                isPdf={isPdf}
                onClose={() => setMoreOpen(false)}
                onOpenCommandPalette={onOpenCommandPalette}
                onToggleFullscreen={onToggleFullscreen ?? (() => {})}
                onToggleWidthMode={onToggleWidthMode}
                onRotatePage={onRotatePage}
                onExportNotes={onExportNotes}
                onOpenAiSettings={onOpenAiSettings}
                onToggleShortcuts={onToggleShortcuts}
              />
            </div>

            <WindowControls />
          </div>
        </m.header>
      )}
    </AnimatePresence>
  );
});
