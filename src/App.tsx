import { useEffect } from 'react';
import { ipc } from './types/ipc';
import { resolveThemePalette } from './engine/darkModeAdapter';
import { useSettingsStore } from './stores/useSettingsStore';
import { useReaderStore } from './stores/useReaderStore';
import { useLibraryStore } from './stores/useLibraryStore';
import { BookshelfPage } from './pages/BookshelfPage';
import { ReaderPage } from './pages/ReaderPage';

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

  useEffect(() => {
    if (import.meta.env.DEV) {
      window.__epubIpc = ipc;
    }
    void loadSettings();
  }, [loadSettings]);

  // Keep host UI chrome palette synchronized with active global theme
  useEffect(() => {
    const palette = resolveThemePalette(settings);
    const root = document.documentElement;
    root.style.setProperty('--chrome-bg', palette.chromeBg);
    root.style.setProperty('--chrome-surface', palette.chromeSurface);
    root.style.setProperty('--chrome-border', palette.chromeBorder);
    root.style.setProperty('--chrome-fg', palette.chromeFg);
    root.style.setProperty('--chrome-fg-muted', palette.chromeFgMuted);
    root.style.setProperty('--reader-bg', palette.readerBg);
    root.style.setProperty(
      '--chrome-overlay',
      palette.isDark ? 'rgba(0, 0, 0, 0.56)' : 'rgba(15, 18, 24, 0.34)',
    );
  }, [settings]);

  if (currentBook) {
    return (
      <ReaderPage
        book={currentBook}
        onExit={() => {
          void loadLibrary();
        }}
      />
    );
  }

  return <BookshelfPage onOpenBook={(book) => startOpeningBook(book)} />;
}
