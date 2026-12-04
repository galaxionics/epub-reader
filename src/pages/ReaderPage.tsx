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
  type PdfHistoryState,
  type PdfReaderEngineOptions,
  type PdfSearchState,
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
import { PdfPageJumpPopover } from '../components/reader/PdfPageJumpPopover';
import { PdfSearchBar } from '../components/reader/PdfSearchBar';
import { SPRING_SNAPPY } from '../styles/motion';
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
  const setPdfTrimMargins = useSettingsStore((s) => s.setPdfTrimMargins);
  const setPdfDarkStyle = useSettingsStore((s) => s.setPdfDarkStyle);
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
  const [pdfHistory, setPdfHistory] = useState<PdfHistoryState>({
    canGoBack: false,
    canGoForward: false,
    backPage: null,
  });
  const [pdfPageLabels, setPdfPageLabels] = useState<string[] | null>(null);
  const [pageJumpOpen, setPageJumpOpen] = useState(false);
  const [zoomHudScale, setZoomHudScale] = useState<number | null>(null);
  const [pdfSearchOpen, setPdfSearchOpen] = useState(false);
  const [pdfSearchQuery, setPdfSearchQuery] = useState('');
  const [pdfSearchState, setPdfSearchState] = useState<PdfSearchState>({
    query: '',
    searching: false,
    indexProgress: 0,
    matches: [],
    activeIndex: -1,
  });
  const [hoverExternalUrl, setHoverExternalUrl] = useState<string | null>(null);
  const [jumpBackFromPage, setJumpBackFromPage] = useState<number | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ReaderEngine | PdfReaderEngine | null>(null);
  const hideBarTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const zoomHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpBackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoveringTopBarRef = useRef(false);
  const lightboxImageRef = useRef<ForwardedImageClick | null>(null);
  const pageJumpOpenRef = useRef(false);
  const pdfSearchOpenRef = useRef(false);
  const bottomHoverRef = useRef(false);

  // Latest-callback refs so book-opening effect never tears down on UI/settings updates
  const handleShortcutRef = useRef<(e: ForwardedKeyEvent) => void>(() => {});
  const handlePointerYRef = useRef<(clientY: number) => void>(() => {});
  const clearHideTimerRef = useRef<() => void>(() => {});
  const showPdfCopyFeedbackRef = useRef<(mode: 'standard' | 'unwrap') => void>(() => {});
  const pulseScrollHairlineRef = useRef<() => void>(() => {});
  const flashZoomHudRef = useRef<(nextScale: number) => void>(() => {});
  const flashJumpBackPillRef = useRef<(fromPage: number) => void>(() => {});

  lightboxImageRef.current = lightboxImage;
  pageJumpOpenRef.current = pageJumpOpen;
  pdfSearchOpenRef.current = pdfSearchOpen;

  const flashJumpBackPill = useCallback((fromPage: number) => {
    setJumpBackFromPage(fromPage);
    if (jumpBackTimerRef.current) {
      clearTimeout(jumpBackTimerRef.current);
    }
    jumpBackTimerRef.current = setTimeout(() => {
      jumpBackTimerRef.current = null;
      setJumpBackFromPage(null);
    }, 4500);
  }, []);

  const handleClosePdfSearch = useCallback(() => {
    setPdfSearchOpen(false);
    setPdfSearchQuery('');
    if (searchDebounceTimerRef.current) {
      clearTimeout(searchDebounceTimerRef.current);
      searchDebounceTimerRef.current = null;
    }
    if (engineRef.current instanceof PdfReaderEngine) {
      engineRef.current.clearSearch();
    }
  }, []);

  const handlePdfSearchQueryChange = useCallback((nextQuery: string) => {
    setPdfSearchQuery(nextQuery);
    if (searchDebounceTimerRef.current) {
      clearTimeout(searchDebounceTimerRef.current);
    }
    searchDebounceTimerRef.current = setTimeout(() => {
      searchDebounceTimerRef.current = null;
      if (engineRef.current instanceof PdfReaderEngine) {
        void engineRef.current.search(nextQuery);
      }
    }, 180);
  }, []);

  const flashZoomHud = useCallback((nextScale: number) => {
    setZoomHudScale(nextScale);
    if (zoomHudTimerRef.current) {
      clearTimeout(zoomHudTimerRef.current);
    }
    zoomHudTimerRef.current = setTimeout(() => {
      zoomHudTimerRef.current = null;
      setZoomHudScale(null);
    }, 900);
  }, []);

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

  const handleRenderPdfThumbnail = useCallback(
    async (
      pageNumber: number,
      canvas: HTMLCanvasElement,
      targetWidthPx: number,
      signal: AbortSignal,
    ) => {
      const engine = engineRef.current;
      if (engine instanceof PdfReaderEngine) {
        return engine.renderThumbnailToCanvas(pageNumber, canvas, targetWidthPx, signal);
      }
      return false;
    },
    [],
  );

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
        if (pdfSearchOpenRef.current) {
          handleClosePdfSearch();
        } else if (pageJumpOpenRef.current) {
          setPageJumpOpen(false);
        } else if (lightboxImageRef.current) {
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
        if ((e.key === 'f' || e.key === 'F') && bookFormat === 'pdf') {
          e.preventDefault();
          setPageJumpOpen(false);
          setPdfSearchOpen(true);
          return;
        }
        if ((e.key === 'g' || e.key === 'G') && bookFormat === 'pdf') {
          e.preventDefault();
          setPdfSearchOpen(false);
          setPageJumpOpen((prev) => !prev);
          return;
        }
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          void useSettingsStore
            .getState()
            .stepFontScale(10)
            .then((next) => {
              if (bookFormat === 'pdf') flashZoomHud(next.fontScale);
            });
          return;
        }
        if (e.key === '-') {
          e.preventDefault();
          void useSettingsStore
            .getState()
            .stepFontScale(-10)
            .then((next) => {
              if (bookFormat === 'pdf') flashZoomHud(next.fontScale);
            });
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          void useSettingsStore
            .getState()
            .resetFontScale()
            .then((next) => {
              if (bookFormat === 'pdf') flashZoomHud(next.fontScale);
            });
          return;
        }
        return;
      }

      if (e.altKey) {
        if (engine instanceof PdfReaderEngine) {
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            void engine.goBack();
            return;
          }
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            void engine.goForward();
            return;
          }
        }
        return;
      }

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

      // Do not hijack scroll/navigation keys while TOC drawer, Appearance, or Page Jump is open
      if (store.tocOpen || store.appearanceOpen || pageJumpOpenRef.current) return;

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
    [bookFormat, handleExit, flashZoomHud, handleClosePdfSearch],
  );

  handleShortcutRef.current = handleShortcut;
  handlePointerYRef.current = handlePointerY;
  clearHideTimerRef.current = clearHideTimer;
  showPdfCopyFeedbackRef.current = showPdfCopyFeedback;
  pulseScrollHairlineRef.current = pulseScrollHairline;
  flashZoomHudRef.current = flashZoomHud;
  flashJumpBackPillRef.current = flashJumpBackPill;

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

    // Windows mouse Back/Forward side buttons (buttons 3 & 4) navigate PDF jump history
    const onMouseUp = (e: MouseEvent) => {
      const engine = engineRef.current;
      if (!(engine instanceof PdfReaderEngine)) return;
      if (e.button === 3) {
        e.preventDefault();
        void engine.goBack();
      } else if (e.button === 4) {
        e.preventDefault();
        void engine.goForward();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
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
        pulseScrollHairlineRef.current();
        const store = useReaderStore.getState();
        store.setNearSectionEnd(nearSectionEnd);
        if (scrolledDown && !store.tocOpen && !store.appearanceOpen && !hoveringTopBarRef.current) {
          clearHideTimerRef.current();
          if (store.topBarVisible) {
            store.setTopBarVisible(false);
          }
        }
      },
      onKeyDown: (ev) => handleShortcutRef.current(ev),
      onMouseMove: (pos) => handlePointerYRef.current(pos.clientY),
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
          showPdfCopyFeedbackRef.current(mode);
        }
      },
      onHistoryChange: (state) => {
        if (!cancelled) {
          setPdfHistory(state);
        }
      },
      onPageLabelsLoaded: (labels) => {
        if (!cancelled) {
          setPdfPageLabels(labels);
        }
      },
      onRequestZoomDelta: (delta) => {
        if (!cancelled) {
          void useSettingsStore
            .getState()
            .stepFontScale(delta)
            .then((next) => {
              if (!cancelled) flashZoomHudRef.current(next.fontScale);
            });
        }
      },
      onLinkHoverUrl: (url) => {
        if (!cancelled) {
          setHoverExternalUrl(url);
        }
      },
      onInternalJump: (fromPage, toPage) => {
        if (!cancelled && fromPage !== toPage) {
          flashJumpBackPillRef.current(fromPage);
        }
      },
      onSearchStateChange: (state) => {
        if (!cancelled) {
          setPdfSearchState(state);
        }
      },
    };
    const engine: ReaderEngine | PdfReaderEngine = isPdf
      ? new PdfReaderEngine(viewportRef.current, pdfOptions)
      : new ReaderEngine(viewportRef.current, engineOptions);
    engineRef.current = engine;

    void (async () => {
      try {
        if (isPdf) {
          const bookSettings = await useSettingsStore.getState().loadBookPdfSettings(book.id);
          if (cancelled) return;
          engine.applySettings(bookSettings);
        } else {
          useSettingsStore.getState().restoreGlobalSettings();
        }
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
      if (zoomHudTimerRef.current) {
        clearTimeout(zoomHudTimerRef.current);
        zoomHudTimerRef.current = null;
      }
      if (jumpBackTimerRef.current) {
        clearTimeout(jumpBackTimerRef.current);
        jumpBackTimerRef.current = null;
      }
      if (searchDebounceTimerRef.current) {
        clearTimeout(searchDebounceTimerRef.current);
        searchDebounceTimerRef.current = null;
      }
      setPdfCopiedMode(null);
      setScrollActive(false);
      setZoomHudScale(null);
      setPageJumpOpen(false);
      setPdfSearchOpen(false);
      setPdfSearchQuery('');
      setHoverExternalUrl(null);
      setJumpBackFromPage(null);
      setPdfPageLabels(null);
      setPdfHistory({ canGoBack: false, canGoForward: false, backPage: null });
      useSettingsStore.getState().restoreGlobalSettings();
      void engine.destroy();
    };
  }, [book.id, book.format, book.filePath, book.lastCfi, isTauri]);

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
        pageBadgeText={
          bookFormat === 'pdf' && nav.totalSections > 0
            ? `${nav.sectionIndex + 1} / ${nav.totalSections}`
            : null
        }
        tocOpen={tocOpen}
        appearanceOpen={appearanceOpen}
        searchOpen={pdfSearchOpen}
        widthMode={activeWidthMode}
        canGoBack={bookFormat === 'pdf' ? pdfHistory.canGoBack : false}
        canGoForward={bookFormat === 'pdf' ? pdfHistory.canGoForward : false}
        onBack={() => void handleExit()}
        onHistoryBack={
          bookFormat === 'pdf'
            ? () => {
                if (engineRef.current instanceof PdfReaderEngine) {
                  setJumpBackFromPage(null);
                  void engineRef.current.goBack();
                }
              }
            : undefined
        }
        onHistoryForward={
          bookFormat === 'pdf'
            ? () => {
                if (engineRef.current instanceof PdfReaderEngine) {
                  void engineRef.current.goForward();
                }
              }
            : undefined
        }
        onToggleToc={() => useReaderStore.getState().toggleToc()}
        onToggleSearch={
          bookFormat === 'pdf'
            ? () => {
                if (pdfSearchOpen) {
                  handleClosePdfSearch();
                } else {
                  setPageJumpOpen(false);
                  setPdfSearchOpen(true);
                }
              }
            : undefined
        }
        onOpenPageJump={
          bookFormat === 'pdf' && nav.totalSections > 1
            ? () => {
                setPdfSearchOpen(false);
                setPageJumpOpen((prev) => !prev);
              }
            : undefined
        }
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
        bookFormat={bookFormat}
        items={toc}
        activeHref={location?.tocHref ?? null}
        totalPages={bookFormat === 'pdf' ? nav.totalSections : 0}
        currentPage={nav.sectionIndex + 1}
        pageLabels={pdfPageLabels}
        onRenderThumbnail={bookFormat === 'pdf' ? handleRenderPdfThumbnail : undefined}
        onSelect={(href) => {
          void engineRef.current?.goTo(href);
          useReaderStore.getState().setTocOpen(false);
        }}
        onSelectPage={(pageNum) => {
          if (engineRef.current instanceof PdfReaderEngine) {
            void engineRef.current.jumpToPage(pageNum, 0, true);
          }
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
        onSetPdfTrimMargins={(enabled) => void setPdfTrimMargins(enabled)}
        onSetPdfDarkStyle={(style) => void setPdfDarkStyle(style)}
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
        onCounterClick={
          bookFormat === 'pdf' && nav.totalSections > 1
            ? () => setPageJumpOpen(true)
            : undefined
        }
      />

      {bookFormat === 'pdf' && (
        <PdfPageJumpPopover
          open={pageJumpOpen}
          currentPage={nav.sectionIndex + 1}
          totalPages={nav.totalSections}
          pageLabels={pdfPageLabels}
          onJump={(pageNum) => {
            if (engineRef.current instanceof PdfReaderEngine) {
              void engineRef.current.jumpToPage(pageNum, 0, true);
            }
          }}
          onClose={() => setPageJumpOpen(false)}
        />
      )}

      {bookFormat === 'pdf' && (
        <PdfSearchBar
          open={pdfSearchOpen}
          query={pdfSearchQuery}
          searching={pdfSearchState.searching}
          indexProgress={pdfSearchState.indexProgress}
          matches={pdfSearchState.matches}
          activeIndex={pdfSearchState.activeIndex}
          onQueryChange={handlePdfSearchQueryChange}
          onNext={() => {
            if (engineRef.current instanceof PdfReaderEngine) {
              void engineRef.current.nextSearchMatch();
            }
          }}
          onPrev={() => {
            if (engineRef.current instanceof PdfReaderEngine) {
              void engineRef.current.prevSearchMatch();
            }
          }}
          onSelectMatch={(idx) => {
            if (engineRef.current instanceof PdfReaderEngine) {
              void engineRef.current.goToSearchMatch(idx, true);
            }
          }}
          onClose={handleClosePdfSearch}
        />
      )}

      <AnimatePresence>
        {zoomHudScale !== null && (
          <m.div
            key="pdf-zoom-hud"
            className={styles.zoomHud}
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, x: '-50%', y: 8, scale: 0.92 }}
            animate={{ opacity: 1, x: '-50%', y: 0, scale: 1, transition: SPRING_SNAPPY }}
            exit={{ opacity: 0, x: '-50%', y: 4, scale: 0.94, transition: TWEEN_EXIT }}
          >
            {zoomHudScale}%
          </m.div>
        )}

        {zoomHudScale === null && jumpBackFromPage !== null && pdfHistory.canGoBack && (
          <m.button
            key="pdf-jump-back-pill"
            type="button"
            className={styles.jumpBackPill}
            initial={{ opacity: 0, x: '-50%', y: 10, scale: 0.94 }}
            animate={{ opacity: 1, x: '-50%', y: 0, scale: 1, transition: SPRING_SNAPPY }}
            exit={{ opacity: 0, x: '-50%', y: 6, scale: 0.95, transition: TWEEN_EXIT }}
            onClick={() => {
              setJumpBackFromPage(null);
              if (engineRef.current instanceof PdfReaderEngine) {
                void engineRef.current.goBack();
              }
            }}
          >
            <ArrowLeft size={13} />
            <span>Back to Page {jumpBackFromPage}</span>
            <span className={styles.jumpBackHint}>Alt+←</span>
          </m.button>
        )}

        {hoverExternalUrl && (
          <m.div
            key="pdf-url-preview"
            className={styles.urlPreviewPill}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0, transition: TWEEN_FADE }}
            exit={{ opacity: 0, y: 2, transition: TWEEN_EXIT }}
          >
            {hoverExternalUrl}
          </m.div>
        )}
      </AnimatePresence>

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
