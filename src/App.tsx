import { useCallback, useEffect } from 'react';
import { flushSync } from 'react-dom';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { domMax, LazyMotion, MotionConfig } from 'motion/react';
import type { BookRecord } from './types/library';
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
import { runViewTransition } from './styles/motion';
import { BookshelfPage } from './pages/BookshelfPage';
import { ReaderPage } from './pages/ReaderPage';
import { AiSettingsModal } from './components/chrome/AiSettingsModal';

declare global {
  interface Window {
    __epubIpc?: typeof ipc;
  }
}

export default function App() {
  const settings = useSettingsStore((s) => s.settings);
  const loadSettings = useSettingsStore((s) => s.loadSettings);
  const currentBook = useReaderStore((s) => s.currentBook);
  const startOpeningBook = useReaderStore((s) => s.startOpeningBook);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);
  const loadAiConfig = useAiStore((s) => s.loadAiConfig);

  useEffect(() => {
    if (import.meta.env.DEV) {
      window.__epubIpc = ipc;
    }
    void loadSettings();
    void loadAiConfig();
  }, [loadSettings, loadAiConfig]);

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
    const palette = resolveThemePalette(settings);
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

    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      void getCurrentWindow()
        .setTheme(palette.isDark ? 'dark' : 'light')
        .catch((err) => {
          console.warn('[App] Failed to sync window titlebar theme:', err);
        });
    }
  }, [settings]);

  const handleExitReader = useCallback(() => {
    runViewTransition(() => {
      flushSync(() => {
        useReaderStore.getState().closeBookSession();
      });
    });
    void loadLibrary();
  }, [loadLibrary]);

  const handleOpenBook = useCallback(
    (book: BookRecord) => {
      runViewTransition(() => {
        flushSync(() => {
          startOpeningBook(book);
        });
      });
    },
    [startOpeningBook],
  );

  return (
    <LazyMotion features={domMax} strict>
      <MotionConfig reducedMotion="user">
        {currentBook ? (
          <ReaderPage key={currentBook.id} book={currentBook} onExit={handleExitReader} />
        ) : (
          <BookshelfPage onOpenBook={handleOpenBook} />
        )}
        <AiSettingsModal />
      </MotionConfig>
    </LazyMotion>
  );
}
