import { useCallback, useEffect, useRef, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { ArrowLeft, FolderSearch } from 'lucide-react';
import { ipc, isIpcError } from '../types/ipc';
import type { BookRecord } from '../types/library';
import { ReaderEngine, type ReaderEngineOptions } from '../engine/ReaderEngine';
import { PdfReaderEngine } from '../engine/PdfReaderEngine';
import type { ForwardedKeyEvent } from '../engine/eventBridge';
import { useReaderStore } from '../stores/useReaderStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useLibraryStore } from '../stores/useLibraryStore';
import { TopBar } from '../components/reader/TopBar';
import { TocDrawer } from '../components/reader/TocDrawer';
import { AppearancePopover } from '../components/reader/AppearancePopover';
import { ChapterFooterNav } from '../components/reader/ChapterFooterNav';
import styles from './ReaderPage.module.css';

function getFileName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || 'book.epub';
}

interface ReaderPageProps {
  book: BookRecord;
  onExit: () => void;
}

export function ReaderPage({ book, onExit }: ReaderPageProps) {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

  const settings = useSettingsStore((s) => s.settings);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const setCustomBgColor = useSettingsStore((s) => s.setCustomBgColor);
  const setFontScale = useSettingsStore((s) => s.setFontScale);
  const stepFontScale = useSettingsStore((s) => s.stepFontScale);
  const setMaxWidthPx = useSettingsStore((s) => s.setMaxWidthPx);
  const resetToPublisherDefault = useSettingsStore((s) => s.resetToPublisherDefault);

  const loading = useReaderStore((s) => s.loading);
  const readerError = useReaderStore((s) => s.error);
  const toc = useReaderStore((s) => s.toc);
  const location = useReaderStore((s) => s.location);
  const nav = useReaderStore((s) => s.nav);
  const tocOpen = useReaderStore((s) => s.tocOpen);
  const appearanceOpen = useReaderStore((s) => s.appearanceOpen);
  const topBarVisible = useReaderStore((s) => s.topBarVisible);

  const [isFileMissingError, setIsFileMissingError] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ReaderEngine | PdfReaderEngine | null>(null);
  const hideBarTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoveringTopBarRef = useRef(false);

  const clearHideTimer = useCallback(() => {
    if (hideBarTimerRef.current) {
      clearTimeout(hideBarTimerRef.current);
      hideBarTimerRef.current = null;
    }
  }, []);

  const scheduleHideTopBar = useCallback(() => {
    clearHideTimer();
    hideBarTimerRef.current = setTimeout(() => {
      hideBarTimerRef.current = null;
      const state = useReaderStore.getState();
      if (!hoveringTopBarRef.current && !state.tocOpen && !state.appearanceOpen) {
        state.setTopBarVisible(false);
      }
    }, 650);
  }, [clearHideTimer]);

  const handleExit = useCallback(async () => {
    clearHideTimer();
    if (engineRef.current) {
      await engineRef.current.closeBook();
    }
    useReaderStore.getState().closeBookSession();
    onExit();
  }, [clearHideTimer, onExit]);

  const handlePointerY = useCallback(
    (clientY: number) => {
      const store = useReaderStore.getState();
      if (clientY <= 48) {
        clearHideTimer();
        if (!store.topBarVisible) {
          store.setTopBarVisible(true);
        }
      } else if (
        store.topBarVisible &&
        !hoveringTopBarRef.current &&
        !store.tocOpen &&
        !store.appearanceOpen &&
        !hideBarTimerRef.current
      ) {
        scheduleHideTopBar();
      }
    },
    [clearHideTimer, scheduleHideTopBar],
  );

  // Unified PRD §4 keyboard shortcut handler (host window + chapter iframe bridge)
  const handleShortcut = useCallback(
    (e: ForwardedKeyEvent) => {
      const store = useReaderStore.getState();
      const engine = engineRef.current;

      if (e.key === 'Escape') {
        e.preventDefault();
        if (store.appearanceOpen) {
          store.setAppearanceOpen(false);
        } else if (store.tocOpen) {
          store.setTocOpen(false);
        } else {
          void handleExit();
        }
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          void useSettingsStore.getState().stepFontScale(10);
          return;
        }
        if (e.key === '-') {
          e.preventDefault();
          void useSettingsStore.getState().stepFontScale(-10);
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          void useSettingsStore.getState().resetFontScale();
          return;
        }
        return;
      }

      if (e.altKey) return;

      if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        store.toggleToc();
        return;
      }

      if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        store.toggleAppearance();
        return;
      }

      if (!engine) return;

      if (e.key === ']' || (e.key === 'ArrowRight' && !e.hasTextSelection && !e.shiftKey)) {
        e.preventDefault();
        void engine.nextSection();
        return;
      }

      if (e.key === '[' || (e.key === 'ArrowLeft' && !e.hasTextSelection && !e.shiftKey)) {
        e.preventDefault();
        void engine.prevSection();
        return;
      }

      if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) {
        e.preventDefault();
        void engine.scrollPageDown();
        return;
      }

      if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) {
        e.preventDefault();
        void engine.scrollPageUp();
        return;
      }

      if (e.key === 'Home') {
        e.preventDefault();
        void engine.scrollToSectionTop();
        return;
      }

      if (e.key === 'End') {
        e.preventDefault();
        void engine.scrollToSectionBottom();
      }
    },
    [handleExit],
  );

  // Live in-place application of theme/font-scale/width without reloading the book
  useEffect(() => {
    engineRef.current?.applySettings(settings);
  }, [settings]);

  // Host window keyboard + top-edge pointer listeners
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        if (e.key !== 'Escape') return;
      }
      const sel = window.getSelection();
      handleShortcut({
        key: e.key,
        code: e.code,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        repeat: e.repeat,
        hasTextSelection: Boolean(sel && !sel.isCollapsed && sel.toString().length > 0),
        preventDefault: () => e.preventDefault(),
      });
    };

    const onMouseMove = (e: MouseEvent) => handlePointerY(e.clientY);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousemove', onMouseMove);
      clearHideTimer();
    };
  }, [clearHideTimer, handlePointerY, handleShortcut]);

  // Mount ReaderEngine and open the active book via zero-copy binary IPC
  useEffect(() => {
    if (!viewportRef.current) return;

    let cancelled = false;
    setIsFileMissingError(false);

    const engineOptions: ReaderEngineOptions = {
      initialSettings: useSettingsStore.getState().settings,
      onTocLoaded: (items) => {
        if (!cancelled) {
          useReaderStore.getState().setBookReady(items, useReaderStore.getState().nav.totalSections);
        }
      },
      onRelocate: (loc, sectionNav) => {
        if (!cancelled) {
          useReaderStore.getState().setLocation(loc, sectionNav);
        }
      },
      onScrollStateChange: ({ scrolledDown, nearSectionEnd }) => {
        if (cancelled) return;
        const store = useReaderStore.getState();
        store.setNearSectionEnd(nearSectionEnd);
        if (scrolledDown && !store.tocOpen && !store.appearanceOpen && !hoveringTopBarRef.current) {
          clearHideTimer();
          if (store.topBarVisible) {
            store.setTopBarVisible(false);
          }
        }
      },
      onKeyDown: handleShortcut,
      onMouseMove: (pos) => handlePointerY(pos.clientY),
      onSaveProgress: async (bookId, cfi, progress) => {
        if (isTauri) {
          await ipc.saveReadingProgress(bookId, cfi, progress);
        }
      },
    };

    const isPdf =
      book.format === 'pdf' || book.filePath.toLowerCase().endsWith('.pdf');
    const engine: ReaderEngine | PdfReaderEngine = isPdf
      ? new PdfReaderEngine(viewportRef.current, engineOptions)
      : new ReaderEngine(viewportRef.current, engineOptions);
    engineRef.current = engine;

    void (async () => {
      try {
        const bytes = await ipc.readBookBytes(book.id);
        if (cancelled) return;
        const result = await engine.openBook(
          bytes,
          getFileName(book.filePath),
          book.lastCfi,
          book.id,
        );
        if (!cancelled) {
          useReaderStore.getState().setBookReady(result.toc, result.totalSections);
        }
      } catch (err) {
        if (!cancelled) {
          if (isIpcError(err) && err.code === 'FILE_NOT_FOUND') {
            setIsFileMissingError(true);
            useReaderStore
              .getState()
              .setBookError('Original book file could not be found at its indexed location.');
          } else {
            const msg = isIpcError(err)
              ? `${err.code}: ${err.message}`
              : err instanceof Error
                ? err.message
                : String(err);
            useReaderStore.getState().setBookError(msg);
          }
        }
      }
    })();

    return () => {
      cancelled = true;
      engineRef.current = null;
      void engine.destroy();
    };
  }, [
    book.id,
    book.format,
    book.filePath,
    book.lastCfi,
    isTauri,
    clearHideTimer,
    handlePointerY,
    handleShortcut,
  ]);

  const handleRelocateFromError = async () => {
    const selected = await openDialog({
      multiple: false,
      title: `Relocate "${book.title}"`,
      filters: [{ name: 'Books (EPUB, PDF)', extensions: ['epub', 'pdf'] }],
    });
    if (typeof selected === 'string' && selected.trim()) {
      const updated = await useLibraryStore.getState().relocateBook(book.id, selected);
      if (updated) {
        useReaderStore.getState().startOpeningBook(updated);
      }
    }
  };

  const showTopBar = topBarVisible || tocOpen || appearanceOpen || Boolean(readerError);
  const showFooterNav =
    !loading && !readerError && !tocOpen && !appearanceOpen && (nav.nearSectionEnd || topBarVisible);
  const progressPercent = Math.round(
    Math.max(0, Math.min(1, location?.fraction ?? book.progress ?? 0)) * 100,
  );

  return (
    <div className={styles.root}>
      <div ref={viewportRef} className={styles.viewport} />

      <TopBar
        visible={showTopBar}
        bookTitle={book.title}
        chapterTitle={location?.tocLabel ?? null}
        progressPercent={progressPercent}
        tocOpen={tocOpen}
        appearanceOpen={appearanceOpen}
        onBack={() => void handleExit()}
        onToggleToc={() => useReaderStore.getState().toggleToc()}
        onToggleAppearance={() => useReaderStore.getState().toggleAppearance()}
        onMouseEnter={() => {
          hoveringTopBarRef.current = true;
          clearHideTimer();
        }}
        onMouseLeave={() => {
          hoveringTopBarRef.current = false;
          scheduleHideTopBar();
        }}
      />

      <TocDrawer
        open={tocOpen}
        items={toc}
        activeHref={location?.tocHref ?? null}
        onSelect={(href) => {
          void engineRef.current?.goTo(href);
          useReaderStore.getState().setTocOpen(false);
        }}
        onClose={() => useReaderStore.getState().setTocOpen(false)}
      />

      {appearanceOpen && (
        <div
          className={styles.popoverBackdrop}
          onClick={() => useReaderStore.getState().setAppearanceOpen(false)}
          aria-hidden="true"
        />
      )}

      <AppearancePopover
        open={appearanceOpen}
        settings={settings}
        onSelectTheme={(theme) => void setTheme(theme)}
        onSelectCustomBg={(hex) => void setCustomBgColor(hex)}
        onSetFontScale={(scale) => void setFontScale(scale)}
        onStepFontScale={(delta) => void stepFontScale(delta)}
        onSetMaxWidth={(px) => void setMaxWidthPx(px)}
        onReset={() => void resetToPublisherDefault()}
      />

      <ChapterFooterNav
        visible={showFooterNav}
        sectionIndex={nav.sectionIndex}
        totalSections={nav.totalSections}
        hasPrev={nav.hasPrevSection}
        hasNext={nav.hasNextSection}
        onPrev={() => void engineRef.current?.prevSection()}
        onNext={() => void engineRef.current?.nextSection()}
      />

      {loading && (
        <div className={styles.centerOverlay} role="status">
          <span className={styles.loadingText}>Opening &ldquo;{book.title}&rdquo;...</span>
        </div>
      )}

      {readerError && (
        <div className={styles.centerOverlay} role="alert">
          <div className={styles.errorCard}>
            <h2 className={styles.errorTitle}>
              {isFileMissingError ? 'File Moved or Missing' : 'Unable to Open Book'}
            </h2>
            <p className={styles.errorMessage}>{readerError}</p>
            <div className={styles.errorActions}>
              {isFileMissingError && (
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  onClick={() => void handleRelocateFromError()}
                >
                  <FolderSearch size={15} /> Relocate File
                </button>
              )}
              <button type="button" className={styles.btn} onClick={() => void handleExit()}>
                <ArrowLeft size={15} /> Back to Library
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
