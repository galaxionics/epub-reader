import { useEffect, useRef } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  Command,
  Download,
  Keyboard,
  Maximize,
  Maximize2,
  Minimize,
  Minimize2,
  RotateCw,
  Settings2,
} from 'lucide-react';
import type { WidthMode } from '../../types/reader';
import { SPRING_SNAPPY, TWEEN_EXIT } from '../../styles/motion';
import styles from './ReaderMoreMenu.module.css';

interface ReaderMoreMenuProps {
  open: boolean;
  isFullscreen: boolean;
  widthMode: WidthMode;
  isPdf: boolean;
  onClose: () => void;
  onOpenCommandPalette?: () => void;
  onToggleFullscreen: () => void;
  onToggleWidthMode: () => void;
  onRotatePage?: () => void;
  onExportNotes?: () => void;
  onOpenAiSettings?: () => void;
  onToggleShortcuts?: () => void;
}

export function ReaderMoreMenu({
  open,
  isFullscreen,
  widthMode,
  isPdf,
  onClose,
  onOpenCommandPalette,
  onToggleFullscreen,
  onToggleWidthMode,
  onRotatePage,
  onExportNotes,
  onOpenAiSettings,
  onToggleShortcuts,
}: ReaderMoreMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, onClose]);

  const widthLabel =
    widthMode === 'auto'
      ? 'Width: Auto (900px)'
      : widthMode === 'fit-width'
        ? 'Width: Fit Screen'
        : 'Width: Fixed Column';

  return (
    <AnimatePresence>
      {open && (
        <m.div
          ref={menuRef}
          className={styles.menu}
          role="menu"
          aria-label="More reader actions"
          initial={{ opacity: 0, y: -6, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SNAPPY }}
          exit={{ opacity: 0, y: -5, scale: 0.96, transition: TWEEN_EXIT }}
        >
          {onOpenCommandPalette && (
            <button
              type="button"
              className={styles.item}
              role="menuitem"
              onClick={() => {
                onClose();
                onOpenCommandPalette();
              }}
            >
              <span className={styles.itemIcon}>
                <Command size={14} />
              </span>
              <span className={styles.itemLabel}>Command Palette</span>
              <span className={styles.itemHint}>Ctrl+K</span>
            </button>
          )}

          <button
            type="button"
            className={styles.item}
            role="menuitem"
            onClick={() => {
              onClose();
              onToggleFullscreen();
            }}
          >
            <span className={styles.itemIcon}>
              {isFullscreen ? <Minimize size={14} /> : <Maximize size={14} />}
            </span>
            <span className={styles.itemLabel}>
              {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Mode'}
            </span>
            <span className={styles.itemHint}>F11</span>
          </button>

          <button
            type="button"
            className={styles.item}
            role="menuitem"
            onClick={() => {
              onClose();
              onToggleWidthMode();
            }}
          >
            <span className={styles.itemIcon}>
              {widthMode === 'fit-width' ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </span>
            <span className={styles.itemLabel}>{widthLabel}</span>
            <span className={styles.itemHint}>W</span>
          </button>

          {isPdf && onRotatePage && (
            <button
              type="button"
              className={styles.item}
              role="menuitem"
              onClick={() => {
                onClose();
                onRotatePage();
              }}
            >
              <span className={styles.itemIcon}>
                <RotateCw size={14} />
              </span>
              <span className={styles.itemLabel}>Rotate Current Page 90°</span>
              <span className={styles.itemHint}>R</span>
            </button>
          )}

          <div className={styles.sep} role="separator" />

          {onExportNotes && (
            <button
              type="button"
              className={styles.item}
              role="menuitem"
              onClick={() => {
                onClose();
                onExportNotes();
              }}
            >
              <span className={styles.itemIcon}>
                <Download size={14} />
              </span>
              <span className={styles.itemLabel}>Export Notes (.md)</span>
            </button>
          )}

          {onOpenAiSettings && (
            <button
              type="button"
              data-ai-trigger="true"
              className={styles.item}
              role="menuitem"
              onClick={() => {
                onClose();
                onOpenAiSettings();
              }}
            >
              <span className={styles.itemIcon}>
                <Settings2 size={14} />
              </span>
              <span className={styles.itemLabel}>AI Settings & Vision Model</span>
            </button>
          )}

          {onToggleShortcuts && (
            <button
              type="button"
              className={styles.item}
              role="menuitem"
              onClick={() => {
                onClose();
                onToggleShortcuts();
              }}
            >
              <span className={styles.itemIcon}>
                <Keyboard size={14} />
              </span>
              <span className={styles.itemLabel}>Keyboard Shortcuts</span>
              <span className={styles.itemHint}>?</span>
            </button>
          )}
        </m.div>
      )}
    </AnimatePresence>
  );
}
