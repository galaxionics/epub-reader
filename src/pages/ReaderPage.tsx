import type { CSSProperties } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { AnimatePresence, m } from 'motion/react';
import { ArrowLeft, BookOpen, FolderSearch } from 'lucide-react';
import { ipc, isIpcError } from '../types/ipc';
import type { BookFormat, BookRecord } from '../types/library';
import type { WidthMode } from '../types/reader';
import { SPRING_SMOOTH, TWEEN_EXIT, TWEEN_FADE } from '../styles/motion';
import { ReaderEngine, type ReaderEngineOptions } from '../engine/ReaderEngine';
import {
  PdfReaderEngine,
  type PdfReaderEngineOptions,
  type PdfTextSelection,
} from '../engine/PdfReaderEngine';
import type { ForwardedImageClick, ForwardedKeyEvent } from '../engine/eventBridge';
import { useReaderStore } from '../stores/useReaderStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useLibraryStore } from '../stores/useLibraryStore';
import { TopBar } from '../components/reader/TopBar';
import { TocDrawer } from '../components/reader/TocDrawer';
import { AppearancePopover } from '../components/reader/AppearancePopover';
import { ChapterFooterNav } from '../components/reader/ChapterFooterNav';
import { ImageLightbox } from '../components/reader/ImageLightbox';
import { PdfSelectionToolbar } from '../components/reader/PdfSelectionToolbar';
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
  const bookFormat: BookFormat =
    book.format === 'pdf' || book.filePath.toLowerCase().endsWith('.pdf') ? 'pdf' : 'epub';

  const settings = useSettingsStore((s) => s.settings);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const setCustomBgColor = useSettingsStore((s) => s.setCustomBgColor);
  const setFontScale = useSettingsStore((s) => s.setFontScale);
  const stepFontScale = useSettingsStore((s) => s.stepFontScale);
  const setLineHeight = useSettingsStore((s) => s.setLineHeight);
  const setParagraphSpacingEm = useSettingsStore((s) => s.setParagraphSpacingEm);
  const setMaxWidthPx = useSettingsStore((s) => s.setMaxWidthPx);
  const setWidthModeForFormat = useSettingsStore((s) => s.setWidthModeForFormat);
  const toggleWidthModeForFormat = useSettingsStore((s) => s.toggleWidthModeForFormat);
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
  const [lightboxImage, setLightboxImage] = useState<ForwardedImageClick | null>(null);
  const [bottomHover, setBottomHover] = useState(false);
  const [pdfSelection, setPdfSelection] = useState<PdfTextSelection | null>(null);
  const [pdfCopiedMode, setPdfCopiedMode] = useState<'standard' | 'unwrap' | null>(null);
  const [scrollActive, setScrollActive] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ReaderEngine | PdfReaderEngine | null>(null);
  const hideBarTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoveringTopBarRef = useRef(false);
  const lightboxImageRef = useRef<ForwardedImageClick | null>(null);
  const bottomHoverRef = useRef(false);

  lightboxImageRef.current = lightboxImage;

  const pulseScrollHairline = useCallback(() => {
    setScrollActive(true);
    if (scrollPulseTimerRef.current) {
      clearTimeout(scrollPulseTimerRef.current);
    }
    scrollPulseTimerRef.current = setTimeout(() => {
      scrollPulseTimerRef.current = null;
      setScrollActive(false);
    }, 1500);
  }, []);

  const showPdfCopyFeedback = useCallback((mode: 'standard' | 'unwrap') => {
    if (copyFeedbackTimerRef.current) {
      clearTimeout(copyFeedbackTimerRef.current);
    }
    setPdfCopiedMode(mode);
    copyFeedbackTimerRef.current = setTimeout(() => {
      copyFeedbackTimerRef.current = null;
      setPdfCopiedMode(null);
    }, 1300);
  }, []);

  const handlePdfCopy = useCallback((mode: 'standard' | 'unwrap') => {
    const engine = engineRef.current;
    if (engine instanceof PdfReaderEngine) {
      void engine.copySelection(mode);
    }
  }, []);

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
    onExit();
  }, [clearHideTimer, onExit]);

  const handlePointerY = useCallback(
    (clientY: number) => {
      const store = useReaderStore.getState();
      if (clientY <= 52) {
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

      const isNearBottom =
        typeof window !== 'undefined' && clientY >= window.innerHeight - 54;
      if (isNearBottom !== bottomHoverRef.current) {
        bottomHoverRef.current = isNearBottom;
        setBottomHover(isNearBottom);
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
        if (lightboxImageRef.current) {
          setLightboxImage(null);
        } else if (store.appearanceOpen) {
          store.setAppearanceOpen(false);
        } else if (store.tocOpen) {
          store.setTocOpen(false);
        } else if (engine instanceof PdfReaderEngine && engine.clearSelection()) {
          setPdfSelection(null);
        } else {
          void handleExit();
        }
        return;
      }

      if (lightboxImageRef.current) return;

      if (e.ctrlKey || e.metaKey) {
        if (
          e.shiftKey &&
          (e.key === 'c' || e.key === 'C') &&
          engine instanceof PdfReaderEngine &&
          engine.hasActiveSelection()
        ) {
          e.preventDefault();
          void engine.copySelection('unwrap');
          return;
        }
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

      if (e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        void useSettingsStore.getState().toggleWidthModeForFormat(bookFormat);
        return;
      }

      if (!engine) return;

      // Do not hijack scroll/navigation keys while TOC drawer or Appearance popover is open
      if (store.tocOpen || store.appearanceOpen) return;

      if (e.key === 'ArrowDown' && !e.shiftKey) {
        e.preventDefault();
        void engine.scrollLineDown(undefined, !e.repeat);
        return;
      }

      if (e.key === 'ArrowUp' && !e.shiftKey) {
        e.preventDefault();
        void engine.scrollLineUp(undefined, !e.repeat);
        return;
      }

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
    [bookFormat, handleExit],
  );

  // Live in-place application of theme/font-scale/width without reloading the book
  useEffect(() => {
    engineRef.current?.applySettings(settings);
  }, [settings]);

  // Host window keyboard + top-edge pointer listeners
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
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
        pulseScrollHairline();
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
      onImageClick: (img) => {
        if (!cancelled) {
          setLightboxImage(img);
        }
      },
      onSaveProgress: async (bookId, cfi, progress) => {
        if (isTauri) {
          await ipc.saveReadingProgress(bookId, cfi, progress);
        }
      },
    };

    const isPdf =
      book.format === 'pdf' || book.filePath.toLowerCase().endsWith('.pdf');
    const pdfOptions: PdfReaderEngineOptions = {
      ...engineOptions,
      onTextSelectionChange: (sel) => {
        if (!cancelled) {
          setPdfSelection(sel);
        }
      },
      onTextCopied: (mode) => {
        if (!cancelled) {
          showPdfCopyFeedback(mode);
        }
      },
    };
    const engine: ReaderEngine | PdfReaderEngine = isPdf
      ? new PdfReaderEngine(viewportRef.current, pdfOptions)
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
      setPdfSelection(null);
      if (copyFeedbackTimerRef.current) {
        clearTimeout(copyFeedbackTimerRef.current);
        copyFeedbackTimerRef.current = null;
      }
      if (scrollPulseTimerRef.current) {
        clearTimeout(scrollPulseTimerRef.current);
        scrollPulseTimerRef.current = null;
      }
      setPdfCopiedMode(null);
      setScrollActive(false);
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
    showPdfCopyFeedback,
    pulseScrollHairline,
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

  const showTopBar =
    !lightboxImage && (topBarVisible || tocOpen || appearanceOpen || Boolean(readerError));
  const showFooterNav =
    !loading &&
    !readerError &&
    !tocOpen &&
    !appearanceOpen &&
    !lightboxImage &&
    (nav.nearSectionEnd || topBarVisible || bottomHover);
  const showProgressBadge =
    !loading &&
    !readerError &&
    !tocOpen &&
    !appearanceOpen &&
    !lightboxImage &&
    !showFooterNav;
  const progressFraction = Math.max(0, Math.min(1, location?.fraction ?? book.progress ?? 0));
  const progressPercent = Math.round(progressFraction * 100);
  const showProgressHairline =
    !loading && !readerError && !showTopBar && !lightboxImage && progressFraction > 0.002;
  const activeWidthMode: WidthMode =
    bookFormat === 'pdf' ? settings.pdfWidthMode : settings.epubWidthMode;
  const topFadeStyle = {
    '--viewport-fade-bg':
      bookFormat === 'pdf' && settings.theme === 'default' ? '#F2F3F5' : 'var(--reader-bg)',
  } as CSSProperties;
  const progressBadgeText = location?.tocLabel
    ? `${location.tocLabel} · ${progressPercent}%`
    : nav.totalSections > 1
      ? `${bookFormat === 'pdf' ? 'Page' : 'Chapter'} ${nav.sectionIndex + 1} / ${nav.totalSections} · ${progressPercent}%`
      : `${progressPercent}%`;

  return (
    <div className={styles.root}>
      <div ref={viewportRef} className={styles.viewport} />
      <div className={styles.topFadeMask} style={topFadeStyle} aria-hidden="true" />
      <div
        className={`${styles.progressHairlineTrack} ${
          showProgressHairline
            ? scrollActive
              ? styles.progressHairlineActive
              : styles.progressHairlineIdle
            : ''
        }`}
        aria-hidden="true"
      >
        <div
          className={styles.progressHairlineFill}
          style={{ transform: `scaleX(${progressFraction.toFixed(4)})` }}
        />
      </div>

      <TopBar
        visible={showTopBar}
        bookTitle={book.title}
        chapterTitle={location?.tocLabel ?? null}
        progressPercent={progressPercent}
        tocOpen={tocOpen}
        appearanceOpen={appearanceOpen}
        widthMode={activeWidthMode}
        onBack={() => void handleExit()}
        onToggleToc={() => useReaderStore.getState().toggleToc()}
        onToggleAppearance={() => useReaderStore.getState().toggleAppearance()}
        onToggleWidthMode={() => void toggleWidthModeForFormat(bookFormat)}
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
        bookFormat={bookFormat}
        settings={settings}
        onSelectTheme={(theme) => void setTheme(theme)}
        onSelectCustomBg={(hex) => void setCustomBgColor(hex)}
        onSetFontScale={(scale) => void setFontScale(scale)}
        onStepFontScale={(delta) => void stepFontScale(delta)}
        onSetLineHeight={(lh) => void setLineHeight(lh)}
        onSetParagraphSpacing={(gap) => void setParagraphSpacingEm(gap)}
        onSetMaxWidth={(px) => void setMaxWidthPx(px)}
        onSetWidthMode={(mode) => void setWidthModeForFormat(bookFormat, mode)}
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

      <div
        className={`${styles.progressMicroBadge} ${
          showProgressBadge ? styles.progressMicroBadgeVisible : ''
        }`}
        aria-hidden={!showProgressBadge}
      >
        {progressBadgeText}
      </div>

      <ImageLightbox image={lightboxImage} onClose={() => setLightboxImage(null)} />

      {bookFormat === 'pdf' &&
        !loading &&
        !readerError &&
        !tocOpen &&
        !appearanceOpen &&
        !lightboxImage && (
          <PdfSelectionToolbar
            selection={pdfSelection}
            copiedMode={pdfCopiedMode}
            onCopy={handlePdfCopy}
          />
        )}

      <AnimatePresence>
        {loading && (
          <m.div
            key="reader-loading"
            className={styles.centerOverlay}
            role="status"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: TWEEN_FADE }}
            exit={{ opacity: 0, transition: TWEEN_EXIT }}
          >
            <div className={styles.loadingCard}>
              <div className={styles.loadingBookEmblem} aria-hidden="true">
                <BookOpen size={20} strokeWidth={1.6} />
              </div>
              <p className={styles.loadingTitle}>{book.title}</p>
              <p className={styles.loadingSub}>Preparing pages...</p>
            </div>
          </m.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {readerError && (
          <m.div
            key="reader-error"
            className={styles.centerOverlay}
            role="alert"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: TWEEN_FADE }}
            exit={{ opacity: 0, transition: TWEEN_EXIT }}
          >
            <m.div
              className={styles.errorCard}
              initial={{ opacity: 0, scale: 0.95, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_SMOOTH }}
              exit={{ opacity: 0, scale: 0.96, transition: TWEEN_EXIT }}
            >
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
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
