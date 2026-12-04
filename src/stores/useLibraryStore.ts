import { create } from 'zustand';
import { ipc, isIpcError } from '../types/ipc';
import type { BookRecord, ScanSummary, WatchedFolder } from '../types/library';

function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function formatError(err: unknown): string {
  if (isIpcError(err)) return `${err.code}: ${err.message}`;
  if (err instanceof Error) return err.message;
  return String(err);
}

export interface LibraryState {
  books: BookRecord[];
  folders: WatchedFolder[];
  loading: boolean;
  scanning: boolean;
  folderModalOpen: boolean;
  lastScanSummary: ScanSummary | null;
  error: string | null;

  loadLibrary: () => Promise<void>;
  refreshLibrary: () => Promise<ScanSummary | null>;
  addWatchedFolder: (path: string) => Promise<WatchedFolder | null>;
  removeWatchedFolder: (id: string) => Promise<void>;
  importBookFiles: (paths: string[]) => Promise<BookRecord[]>;
  removeBook: (bookId: string) => Promise<void>;
  relocateBook: (bookId: string, newPath: string) => Promise<BookRecord | null>;
  setBookCoverPath: (bookId: string, coverPath: string) => void;
  setFolderModalOpen: (open: boolean) => void;
  clearError: () => void;
  clearScanSummary: () => void;
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  books: [],
  folders: [],
  loading: false,
  scanning: false,
  folderModalOpen: false,
  lastScanSummary: null,
  error: null,

  loadLibrary: async () => {
    if (!isTauriEnv()) return;
    set({ loading: true, error: null });
    try {
      const [books, folders] = await Promise.all([
        ipc.listBooks(),
        ipc.listWatchedFolders(),
      ]);
      set({ books, folders, loading: false });
    } catch (err) {
      set({ loading: false, error: formatError(err) });
    }
  },

  refreshLibrary: async () => {
    if (!isTauriEnv()) return null;
    set({ scanning: true, error: null });
    try {
      const summary = await ipc.scanLibrary();
      const [books, folders] = await Promise.all([
        ipc.listBooks(),
        ipc.listWatchedFolders(),
      ]);
      set({ books, folders, scanning: false, lastScanSummary: summary });
      return summary;
    } catch (err) {
      set({ scanning: false, error: formatError(err) });
      return null;
    }
  },

  addWatchedFolder: async (path) => {
    if (!isTauriEnv()) return null;
    set({ scanning: true, error: null });
    try {
      const folder = await ipc.addWatchedFolder(path);
      const [books, folders] = await Promise.all([
        ipc.listBooks(),
        ipc.listWatchedFolders(),
      ]);
      set({ books, folders, scanning: false });
      return folder;
    } catch (err) {
      set({ scanning: false, error: formatError(err) });
      return null;
    }
  },

  removeWatchedFolder: async (id) => {
    if (!isTauriEnv()) return;
    set({ error: null });
    try {
      await ipc.removeWatchedFolder(id);
      const folders = await ipc.listWatchedFolders();
      set({ folders });
    } catch (err) {
      set({ error: formatError(err) });
    }
  },

  importBookFiles: async (paths) => {
    if (!isTauriEnv() || paths.length === 0) return [];
    set({ scanning: true, error: null });
    try {
      const imported = await ipc.addBookFiles(paths);
      const books = await ipc.listBooks();
      set({ books, scanning: false });
      return imported;
    } catch (err) {
      set({ scanning: false, error: formatError(err) });
      return [];
    }
  },

  removeBook: async (bookId) => {
    if (!isTauriEnv()) return;
    set({ error: null });
    try {
      await ipc.removeBook(bookId);
      set({ books: get().books.filter((b) => b.id !== bookId) });
    } catch (err) {
      set({ error: formatError(err) });
    }
  },

  relocateBook: async (bookId, newPath) => {
    if (!isTauriEnv()) return null;
    set({ error: null });
    try {
      const updated = await ipc.relocateBook(bookId, newPath);
      const books = await ipc.listBooks();
      set({ books });
      return updated;
    } catch (err) {
      set({ error: formatError(err) });
      return null;
    }
  },

  setBookCoverPath: (bookId, coverPath) => {
    set({
      books: get().books.map((b) => (b.id === bookId ? { ...b, coverPath } : b)),
    });
  },
  setFolderModalOpen: (open) => set({ folderModalOpen: open }),
  clearError: () => set({ error: null }),
  clearScanSummary: () => set({ lastScanSummary: null }),
}));
