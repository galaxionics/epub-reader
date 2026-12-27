import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { domMax, LazyMotion, MotionConfig } from 'motion/react';
import type {
  BookRecord,
  GlobalAiLookupItem,
  GlobalAnnotationItem,
} from './types/library';
import type { LibraryWorkspaceTab, ReaderSettings } from './types/reader';
import { ipc } from './types/ipc';
import {
  parseCssColor,
  resolveOpticalTokens,
  resolveThemePalette,
} from './engine/darkModeAdapter';
import { useSettingsStore } from './stores/useSettingsStore';
import { useReaderStore } from './stores/useReaderStore';
import { useLibraryStore } from './stores/useLibraryStore';
import { useAiStore } from './stores/useAiStore';
import {
  runViewTransition,
  setActiveCoverTransition,
  type CoverTransitionOrigin,
} from './styles/motion';
import { BookshelfPage } from './pages/BookshelfPage';
import type { ReaderCommandBridge } from './pages/ReaderPage';
import { AiSettingsModal } from './components/chrome/AiSettingsModal';
import { CommandPalette } from './components/chrome/CommandPalette';

const LazyReaderPage = lazy(() =>
  import('./pages/ReaderPage').then((mod) => ({ default: mod.ReaderPage })),
);

declare global {
  interface Window {
    __epubIpc?: typeof ipc;
  }
}

export default function App() {
  const theme = useSettingsStore((s) => s.settings.theme);
  const customBgColor = useSettingsStore((s) => s.settings.customBgColor);
  const epubFlowMode = useSettingsStore((s) => s.settings.epubFlowMode);
  const tocDocked = useSettingsStore((s) => s.settings.tocDocked);
  const loadSettings = useSettingsStore((s) => s.loadSettings);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const setEpubFlowMode = useSettingsStore((s) => s.setEpubFlowMode);
  const setTocDocked = useSettingsStore((s) => s.setTocDocked);

  const currentBook = useReaderStore((s) => s.currentBook);
  const currentToc = useReaderStore((s) => s.toc);
  const startOpeningBook = useReaderStore((s) => s.startOpeningBook);

  const books = useLibraryStore((s) => s.books);
  const shelves = useLibraryStore((s) => s.shelves);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);
  const refreshLibrary = useLibraryStore((s) => s.refreshLibrary);
  const setActiveWorkspaceTab = useLibraryStore((s) => s.setActiveWorkspaceTab);

  const loadAiConfig = useAiStore((s) => s.loadAiConfig);
  const setAiSettingsOpen = useAiStore((s) => s.setSettingsOpen);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const readerBridgeRef = useRef<ReaderCommandBridge | null>(null);
  const lastCoverOriginRef = useRef<CoverTransitionOrigin>('card');
  const lastNativeDarkRef = useRef<boolean | null>(null);

  const registerReaderBridge = useCallback((bridge: ReaderCommandBridge | null) => {
    readerBridgeRef.current = bridge;
  }, []);

  useEffect(() => {
    if (import.meta.env.DEV) {
      window.__epubIpc = ipc;
    }
    void loadSettings();
    void loadAiConfig();

    // Idle pre-warm ReaderPage chunk so the first book click opens with zero chunk-load delay
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(() => {
        void import('./pages/ReaderPage');
      }, { timeout: 1800 });
      return () => w.cancelIdleCallback?.(id);
    }
    const timer = setTimeout(() => {
      void import('./pages/ReaderPage');
    }, 450);
    return () => clearTimeout(timer);
  }, [loadSettings, loadAiConfig]);

  // Global Ctrl+K shortcut for Command Palette across Library & Reader
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Open PDF/EPUB files launched via Windows right-click / "Open with" (cold launch & single-instance)
  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
      return;
    }
    let disposed = false;

    const drainPendingExternalFiles = async () => {
      try {
        const pendingPaths = await ipc.takePendingOpenFiles();
        if (disposed || pendingPaths.length === 0) return;
        const importedBooks = await ipc.openExternalFiles(pendingPaths);
        if (disposed) return;
        void loadLibrary();
        const firstBook = importedBooks[0];
        if (!firstBook) return;
        const activeId = useReaderStore.getState().currentBook?.id;
        if (activeId !== firstBook.id) {
          startOpeningBook(firstBook);
        }
      } catch (err) {
        console.warn('[App] Failed to open external book files:', err);
      }
    };

    void drainPendingExternalFiles();

    const unlistenPromise = listen('external-files-opened', () => {
      void drainPendingExternalFiles();
    });

    return () => {
      disposed = true;
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [loadLibrary, startOpeningBook]);

  // Keep host UI chrome palette, optical glass tokens, scrollbars, and native window theme synced
  useEffect(() => {
    const palette = resolveThemePalette({ theme, customBgColor } as ReaderSettings);
    const optical = resolveOpticalTokens(palette);
    const root = document.documentElement;

    root.style.setProperty('--chrome-bg', palette.chromeBg);
    root.style.setProperty('--chrome-surface', palette.chromeSurface);
    root.style.setProperty('--chrome-border', palette.chromeBorder);
    root.style.setProperty('--chrome-fg', palette.chromeFg);
    root.style.setProperty('--chrome-fg-muted', palette.chromeFgMuted);
    root.style.setProperty('--reader-bg', palette.readerBg);
    root.style.setProperty('color-scheme', palette.isDark ? 'dark' : 'light');
    root.style.setProperty(
      '--chrome-overlay',
      palette.isDark ? 'rgba(0, 0, 0, 0.54)' : 'rgba(15, 18, 24, 0.28)',
    );

    // Layer 2: Tinted Soft Glass optical variables
    root.style.setProperty('--glass-bg', optical.glassBg);
    root.style.setProperty('--glass-bg-strong', optical.glassBgStrong);
    root.style.setProperty('--glass-bg-subtle', optical.glassBgSubtle);
    root.style.setProperty('--glass-border', optical.glassBorder);
    root.style.setProperty('--glass-rim-top', optical.glassRimTop);
    root.style.setProperty('--glass-shadow-sm', optical.glassShadowSm);
    root.style.setProperty('--glass-shadow-md', optical.glassShadowMd);
    root.style.setProperty('--glass-shadow-lg', optical.glassShadowLg);
    root.style.setProperty('--chrome-hover', optical.hoverSurface);
    root.style.setProperty('--chrome-active', optical.activeSurface);
    root.style.setProperty('--chrome-accent-soft', optical.accentSoft);
    root.style.setProperty('--chrome-focus-ring', optical.accentRing);

    const mutedRgb = parseCssColor(palette.chromeFgMuted) ?? { r: 120, g: 126, b: 136, a: 1 };
    const thumbAlpha = palette.isDark ? 0.3 : 0.26;
    const thumbHoverAlpha = palette.isDark ? 0.5 : 0.46;
    root.style.setProperty(
      '--chrome-scrollbar-thumb',
      `rgba(${mutedRgb.r}, ${mutedRgb.g}, ${mutedRgb.b}, ${thumbAlpha})`,
    );
    root.style.setProperty(
      '--chrome-scrollbar-thumb-hover',
      `rgba(${mutedRgb.r}, ${mutedRgb.g}, ${mutedRgb.b}, ${thumbHoverAlpha})`,
    );

    if (
      typeof window !== 'undefined' &&
      '__TAURI_INTERNALS__' in window &&
      lastNativeDarkRef.current !== palette.isDark
    ) {
      lastNativeDarkRef.current = palette.isDark;
      void getCurrentWindow()
        .setTheme(palette.isDark ? 'dark' : 'light')
        .catch((err) => {
          console.warn('[App] Failed to sync window titlebar theme:', err);
        });
    }
  }, [theme, customBgColor]);

  const handleExitReader = useCallback(() => {
    const exitingBook = useReaderStore.getState().currentBook;
    if (exitingBook) {
      flushSync(() => {
        setActiveCoverTransition({
          bookId: exitingBook.id,
          origin: lastCoverOriginRef.current,
        });
      });
    }
    runViewTransition(
      () => {
        flushSync(() => {
          useReaderStore.getState().closeBookSession();
        });
      },
      () => setActiveCoverTransition(null),
    );
    void loadLibrary();
  }, [loadLibrary]);

  const handleOpenBook = useCallback(
    (book: BookRecord, origin: CoverTransitionOrigin = 'card') => {
      lastCoverOriginRef.current = origin;
      flushSync(() => {
        setActiveCoverTransition({ bookId: book.id, origin });
      });
      runViewTransition(
        () => {
          flushSync(() => {
            startOpeningBook(book, null);
          });
        },
        () => setActiveCoverTransition(null),
      );
    },
    [startOpeningBook],
  );

  const handleOpenBookAtAnnotation = useCallback(
    (book: BookRecord, annotation: GlobalAnnotationItem) => {
      const current = useReaderStore.getState().currentBook;
      if (current && current.id === book.id && readerBridgeRef.current) {
        readerBridgeRef.current.goToAnchor(annotation.anchor);
        return;
      }
      runViewTransition(() => {
        flushSync(() => {
          startOpeningBook(book, {
            anchor: annotation.anchor,
            preserveLastCfi: book.lastCfi,
            preservedFraction: book.progress,
            label: annotation.chapterLabel || undefined,
          });
        });
      });
    },
    [startOpeningBook],
  );

  const handleOpenBookAtLookup = useCallback(
    (book: BookRecord, item: GlobalAiLookupItem) => {
      if (!item.anchor) {
        handleOpenBook(book, 'card');
        return;
      }
      const current = useReaderStore.getState().currentBook;
      if (current && current.id === book.id && readerBridgeRef.current) {
        readerBridgeRef.current.goToAnchor(item.anchor);
        return;
      }
      runViewTransition(() => {
        flushSync(() => {
          startOpeningBook(book, {
            anchor: item.anchor,
            preserveLastCfi: book.lastCfi,
            preservedFraction: book.progress,
            label: item.chapterLabel || undefined,
          });
        });
      });
    },
    [handleOpenBook, startOpeningBook],
  );

  const handleNavigateLibraryTab = useCallback(
    (tab: LibraryWorkspaceTab) => {
      setActiveWorkspaceTab(tab);
      if (useReaderStore.getState().currentBook) {
        handleExitReader();
      }
    },
    [setActiveWorkspaceTab, handleExitReader],
  );

  return (
    <LazyMotion features={domMax} strict>
      <MotionConfig reducedMotion="user">
        {currentBook ? (
          <Suspense fallback={<div style={{ width: '100%', height: '100%', background: 'var(--reader-bg)' }} />}>
            <LazyReaderPage
              key={currentBook.id}
              book={currentBook}
              onExit={handleExitReader}
              onOpenCommandPalette={() => setPaletteOpen(true)}
              onRegisterCommandBridge={registerReaderBridge}
            />
          </Suspense>
        ) : (
          <BookshelfPage
            onOpenBook={handleOpenBook}
            onOpenBookAtAnnotation={handleOpenBookAtAnnotation}
            onOpenBookAtLookup={handleOpenBookAtLookup}
            onOpenCommandPalette={() => setPaletteOpen(true)}
          />
        )}

        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          books={books}
          shelves={shelves}
          currentBook={currentBook}
          currentToc={currentToc}
          currentTheme={theme}
          currentEpubFlow={epubFlowMode}
          tocDocked={tocDocked}
          onOpenBook={(book) => handleOpenBook(book, 'card')}
          onOpenBookAtAnnotation={handleOpenBookAtAnnotation}
          onOpenBookAtLookup={handleOpenBookAtLookup}
          onSummarizeSection={
            currentBook ? () => readerBridgeRef.current?.summarizeSection() : undefined
          }
          onJumpToHref={(href) => readerBridgeRef.current?.goToHref(href)}
          onJumpToPage={(page) => readerBridgeRef.current?.goToPage(page)}
          onSelectTheme={(nextTheme) => void setTheme(nextTheme)}
          onToggleEpubFlow={
            currentBook?.format === 'epub'
              ? () =>
                  void setEpubFlowMode(
                    epubFlowMode === 'paginated' ? 'scrolled' : 'paginated',
                  )
              : undefined
          }
          onToggleTocDocked={
            currentBook
              ? () => {
                  const next = !tocDocked;
                  void setTocDocked(next);
                  if (next) useReaderStore.getState().setTocOpen(true);
                }
              : undefined
          }
          onNavigateLibraryTab={handleNavigateLibraryTab}
          onRefreshLibrary={() => void refreshLibrary()}
          onOpenAiSettings={() => setAiSettingsOpen(true)}
          onToggleReaderSearch={
            currentBook ? () => readerBridgeRef.current?.toggleSearch() : undefined
          }
          onToggleBookmark={
            currentBook ? () => readerBridgeRef.current?.toggleBookmark() : undefined
          }
          onToggleShortcuts={
            currentBook ? () => readerBridgeRef.current?.toggleShortcuts() : undefined
          }
          onExportCurrentNotes={
            currentBook ? () => readerBridgeRef.current?.exportNotes() : undefined
          }
        />

        <AiSettingsModal />
      </MotionConfig>
    </LazyMotion>
  );
}
