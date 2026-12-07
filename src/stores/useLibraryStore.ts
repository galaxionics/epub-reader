import { create } from 'zustand';
import { ipc, isIpcError } from '../types/ipc';
import type {
  BookInfoPatch,
  BookRecord,
  ImportDroppedSummary,
  ScanSummary,
  ShelfRecord,
  WatchedFolder,
} from '../types/library';
import type { ShelfFilter } from '../components/bookshelf/bookshelfUtils';

function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function formatError(err: unknown): string {
  if (isIpcError(err)) return `${err.code}: ${err.message}`;
  if (err instanceof Error) return err.message;
  return String(err);
}

function mergeBooksInPlace(existing: BookRecord[], upserted: BookRecord[]): BookRecord[] {
  if (upserted.length === 0) return existing;
  const byId = new Map(upserted.map((b) => [b.id, b]));
  const updatedList = existing.map((b) => byId.get(b.id) ?? b);
  const existingIds = new Set(existing.map((b) => b.id));
  const newlyAdded = upserted.filter((b) => !existingIds.has(b.id));
  return newlyAdded.length > 0 ? [...newlyAdded, ...updatedList] : updatedList;
}

export interface LibraryState {
  books: BookRecord[];
  folders: WatchedFolder[];
  shelves: ShelfRecord[];
  activeShelfFilter: ShelfFilter;
  loading: boolean;
  scanning: boolean;
  folderModalOpen: boolean;
  lastScanSummary: ScanSummary | null;
  error: string | null;

  loadLibrary: () => Promise<void>;
  refreshLibrary: () => Promise<ScanSummary | null>;
  addWatchedFolder: (path: string) => Promise<WatchedFolder | null>;
  removeWatchedFolder: (id: string) => Promise<void>;
  importBookFiles: (paths: string[], shelfId?: string | null) => Promise<BookRecord[]>;
  importDroppedPaths: (
    paths: string[],
    shelfId?: string | null,
  ) => Promise<ImportDroppedSummary | null>;
  removeBook: (bookId: string) => Promise<void>;
  relocateBook: (bookId: string, newPath: string) => Promise<BookRecord | null>;
  updateBookInfo: (bookId: string, patch: BookInfoPatch) => Promise<BookRecord | null>;
  setBookCoverFromFile: (bookId: string, imagePath: string) => Promise<BookRecord | null>;
  clearBookCover: (bookId: string) => Promise<BookRecord | null>;
  setActiveShelfFilter: (filter: ShelfFilter) => void;
  createShelf: (name: string, color?: string) => Promise<ShelfRecord | null>;
  renameShelf: (id: string, name: string, color?: string) => Promise<ShelfRecord | null>;
  deleteShelf: (id: string) => Promise<void>;
  moveBooksToShelf: (bookIds: string[], shelfId: string | null) => Promise<void>;
  setBookCoverPath: (bookId: string, coverPath: string) => void;
  setFolderModalOpen: (open: boolean) => void;
  clearError: () => void;
  clearScanSummary: () => void;
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  books: [],
  folders: [],
  shelves: [],
  activeShelfFilter: 'all',
  loading: false,
  scanning: false,
  folderModalOpen: false,
  lastScanSummary: null,
  error: null,

  loadLibrary: async () => {
    if (!isTauriEnv()) return;
    set({ loading: true, error: null });
    try {
      const [books, folders, shelves] = await Promise.all([
        ipc.listBooks(),
        ipc.listWatchedFolders(),
        ipc.listShelves(),
      ]);
      const currentFilter = get().activeShelfFilter;
      const filterStillValid =
        currentFilter === 'all' ||
        currentFilter === 'uncategorized' ||
        shelves.some((s) => s.id === currentFilter);
      set({
        books,
        folders,
        shelves,
        activeShelfFilter: filterStillValid ? currentFilter : 'all',
        loading: false,
      });
    } catch (err) {
      set({ loading: false, error: formatError(err) });
    }
  },

  refreshLibrary: async () => {
    if (!isTauriEnv()) return null;
    set({ scanning: true, error: null });
    try {
      const summary = await ipc.scanLibrary();
      const [books, folders, shelves] = await Promise.all([
        ipc.listBooks(),
        ipc.listWatchedFolders(),
        ipc.listShelves(),
      ]);
      set({ books, folders, shelves, scanning: false, lastScanSummary: summary });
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

  importBookFiles: async (paths, shelfId = null) => {
    if (!isTauriEnv() || paths.length === 0) return [];
    set({ scanning: true, error: null });
    try {
      const targetShelf =
        shelfId && shelfId !== 'all' && shelfId !== 'uncategorized' ? shelfId : null;
      const summary = await ipc.importDroppedPaths(paths, targetShelf);
      set({
        books: mergeBooksInPlace(get().books, summary.books),
        scanning: false,
      });
      return summary.books;
    } catch (err) {
      set({ scanning: false, error: formatError(err) });
      return [];
    }
  },

  importDroppedPaths: async (paths, shelfId = null) => {
    if (!isTauriEnv() || paths.length === 0) return null;
    set({ scanning: true, error: null });
    try {
      const targetShelf =
        shelfId && shelfId !== 'all' && shelfId !== 'uncategorized' ? shelfId : null;
      const summary = await ipc.importDroppedPaths(paths, targetShelf);
      set({
        books: mergeBooksInPlace(get().books, summary.books),
        scanning: false,
      });
      return summary;
    } catch (err) {
      set({ scanning: false, error: formatError(err) });
      return null;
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
      set({
        books: get().books.map((b) => (b.id === updated.id ? updated : b)),
      });
      return updated;
    } catch (err) {
      set({ error: formatError(err) });
      return null;
    }
  },

  updateBookInfo: async (bookId, patch) => {
    if (!isTauriEnv()) return null;
    set({ error: null });
    try {
      const updated = await ipc.updateBookInfo(bookId, patch);
      set({
        books: get().books.map((b) => (b.id === updated.id ? updated : b)),
      });
      return updated;
    } catch (err) {
      set({ error: formatError(err) });
      return null;
    }
  },

  setBookCoverFromFile: async (bookId, imagePath) => {
    if (!isTauriEnv()) return null;
    set({ error: null });
    try {
      const updated = await ipc.setBookCoverFromFile(bookId, imagePath);
      set({
        books: get().books.map((b) => (b.id === updated.id ? updated : b)),
      });
      return updated;
    } catch (err) {
      set({ error: formatError(err) });
      return null;
    }
  },

  clearBookCover: async (bookId) => {
    if (!isTauriEnv()) return null;
    set({ error: null });
    try {
      const updated = await ipc.clearBookCover(bookId);
      set({
        books: get().books.map((b) => (b.id === updated.id ? updated : b)),
      });
      return updated;
    } catch (err) {
      set({ error: formatError(err) });
      return null;
    }
  },

  setActiveShelfFilter: (filter) => set({ activeShelfFilter: filter }),

  createShelf: async (name, color) => {
    if (!isTauriEnv()) return null;
    set({ error: null });
    try {
      const created = await ipc.createShelf(name, color);
      set({ shelves: [...get().shelves, created] });
      return created;
    } catch (err) {
      set({ error: formatError(err) });
      return null;
    }
  },

  renameShelf: async (id, name, color) => {
    if (!isTauriEnv()) return null;
    set({ error: null });
    try {
      const updated = await ipc.renameShelf(id, name, color);
      set({
        shelves: get().shelves.map((s) => (s.id === updated.id ? updated : s)),
      });
      return updated;
    } catch (err) {
      set({ error: formatError(err) });
      return null;
    }
  },

  deleteShelf: async (id) => {
    if (!isTauriEnv()) return;
    set({ error: null });
    try {
      await ipc.deleteShelf(id);
      set((state) => ({
        shelves: state.shelves.filter((s) => s.id !== id),
        books: state.books.map((b) => (b.shelfId === id ? { ...b, shelfId: null } : b)),
        activeShelfFilter: state.activeShelfFilter === id ? 'all' : state.activeShelfFilter,
      }));
    } catch (err) {
      set({ error: formatError(err) });
    }
  },

  moveBooksToShelf: async (bookIds, shelfId) => {
    if (!isTauriEnv() || bookIds.length === 0) return;
    const prevBooks = get().books;
    const idSet = new Set(bookIds);
    set({
      books: prevBooks.map((b) => (idSet.has(b.id) ? { ...b, shelfId } : b)),
      error: null,
    });
    try {
      await ipc.moveBooksToShelf(bookIds, shelfId);
    } catch (err) {
      set({ books: prevBooks, error: formatError(err) });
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
