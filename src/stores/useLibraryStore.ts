import { create } from 'zustand';
import { ipc, isIpcError } from '../types/ipc';
import type {
  BookInfoPatch,
  BookRecord,
  ImportDroppedSummary,
  ReadingStatus,
  ScanSummary,
  ShelfRecord,
  TagRecord,
  WatchedFolder,
} from '../types/library';
import type { LibraryWorkspaceTab } from '../types/reader';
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
  tags: TagRecord[];
  activeShelfFilter: ShelfFilter;
  activeTagIds: string[];
  activeWorkspaceTab: LibraryWorkspaceTab;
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
  batchRemoveBooks: (bookIds: string[]) => Promise<number>;
  batchUpdateReadingStatus: (bookIds: string[], status: ReadingStatus) => Promise<number>;
  relocateBook: (bookId: string, newPath: string) => Promise<BookRecord | null>;
  updateBookInfo: (bookId: string, patch: BookInfoPatch) => Promise<BookRecord | null>;
  setBookCoverFromFile: (bookId: string, imagePath: string) => Promise<BookRecord | null>;
  clearBookCover: (bookId: string) => Promise<BookRecord | null>;
  setActiveShelfFilter: (filter: ShelfFilter) => void;
  setActiveWorkspaceTab: (tab: LibraryWorkspaceTab) => void;
  updateBookReadingSeconds: (bookId: string, totalReadingSeconds: number) => void;
  createShelf: (name: string, color?: string) => Promise<ShelfRecord | null>;
  renameShelf: (id: string, name: string, color?: string) => Promise<ShelfRecord | null>;
  deleteShelf: (id: string) => Promise<void>;
  moveBooksToShelf: (bookIds: string[], shelfId: string | null) => Promise<void>;
  createTag: (name: string, color?: string) => Promise<TagRecord | null>;
  updateTag: (id: string, name: string, color?: string) => Promise<TagRecord | null>;
  deleteTag: (id: string) => Promise<void>;
  setBookTags: (bookId: string, tagIds: string[]) => Promise<TagRecord[]>;
  batchAddTagToBooks: (bookIds: string[], tagId: string) => Promise<number>;
  toggleActiveTagId: (tagId: string) => void;
  clearActiveTagIds: () => void;
  setBookCoverPath: (bookId: string, coverPath: string) => void;
  setFolderModalOpen: (open: boolean) => void;
  clearError: () => void;
  clearScanSummary: () => void;
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  books: [],
  folders: [],
  shelves: [],
  tags: [],
  activeShelfFilter: 'all',
  activeTagIds: [],
  activeWorkspaceTab: 'books',
  loading: false,
  scanning: false,
  folderModalOpen: false,
  lastScanSummary: null,
  error: null,

  loadLibrary: async () => {
    if (!isTauriEnv()) return;
    set({ loading: true, error: null });
    try {
      const [books, folders, shelves, tags] = await Promise.all([
        ipc.listBooks(),
        ipc.listWatchedFolders(),
        ipc.listShelves(),
        ipc.listTags(),
      ]);
      const currentFilter = get().activeShelfFilter;
      const filterStillValid =
        currentFilter === 'all' ||
        currentFilter === 'uncategorized' ||
        shelves.some((s) => s.id === currentFilter);
      const validTags = get().activeTagIds.filter((tid) => tags.some((t) => t.id === tid));
      set({
        books,
        folders,
        shelves,
        tags,
        activeTagIds: validTags,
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

  batchRemoveBooks: async (bookIds) => {
    if (!isTauriEnv() || bookIds.length === 0) return 0;
    set({ error: null });
    try {
      const removed = await ipc.batchRemoveBooks(bookIds);
      const idSet = new Set(bookIds);
      set({ books: get().books.filter((b) => !idSet.has(b.id)) });
      return removed;
    } catch (err) {
      set({ error: formatError(err) });
      return 0;
    }
  },

  batchUpdateReadingStatus: async (bookIds, readingStatus) => {
    if (!isTauriEnv() || bookIds.length === 0) return 0;
    const prevBooks = get().books;
    const idSet = new Set(bookIds);
    set({
      books: prevBooks.map((b) => {
        if (!idSet.has(b.id)) return b;
        return {
          ...b,
          readingStatus,
          progress:
            readingStatus === 'finished' && b.progress < 1
              ? 1
              : readingStatus === 'unread'
                ? 0
                : b.progress,
          lastCfi: readingStatus === 'unread' ? null : b.lastCfi,
        };
      }),
      error: null,
    });
    try {
      return await ipc.batchUpdateReadingStatus(bookIds, readingStatus);
    } catch (err) {
      set({ books: prevBooks, error: formatError(err) });
      return 0;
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
  setActiveWorkspaceTab: (tab) => set({ activeWorkspaceTab: tab }),
  updateBookReadingSeconds: (bookId, totalReadingSeconds) => {
    set({
      books: get().books.map((b) =>
        b.id === bookId ? { ...b, totalReadingSeconds } : b,
      ),
    });
  },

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

  createTag: async (name, color) => {
    if (!isTauriEnv()) return null;
    try {
      const created = await ipc.createTag(name, color);
      const exists = get().tags.some((t) => t.id === created.id);
      if (!exists) {
        set({
          tags: [...get().tags, created].sort((a, b) => a.name.localeCompare(b.name)),
        });
      }
      return created;
    } catch (err) {
      set({ error: formatError(err) });
      return null;
    }
  },

  updateTag: async (id, name, color) => {
    if (!isTauriEnv()) return null;
    try {
      const updated = await ipc.updateTag(id, name, color);
      set({
        tags: get()
          .tags.map((t) => (t.id === updated.id ? updated : t))
          .sort((a, b) => a.name.localeCompare(b.name)),
        books: get().books.map((b) => {
          const cur = b.tags ?? [];
          if (!cur.some((t) => t.id === updated.id)) return b;
          return {
            ...b,
            tags: cur
              .map((t) => (t.id === updated.id ? updated : t))
              .sort((a, b2) => a.name.localeCompare(b2.name)),
          };
        }),
        error: null,
      });
      return updated;
    } catch (err) {
      set({ error: formatError(err) });
      return null;
    }
  },

  deleteTag: async (id) => {
    if (!isTauriEnv()) return;
    try {
      await ipc.deleteTag(id);
      set({
        tags: get().tags.filter((t) => t.id !== id),
        activeTagIds: get().activeTagIds.filter((tid) => tid !== id),
        books: get().books.map((b) => ({
          ...b,
          tags: (b.tags ?? []).filter((t) => t.id !== id),
        })),
      });
    } catch (err) {
      set({ error: formatError(err) });
    }
  },

  setBookTags: async (bookId, tagIds) => {
    if (!isTauriEnv()) return [];
    try {
      const updatedTags = await ipc.setBookTags(bookId, tagIds);
      set({
        books: get().books.map((b) => (b.id === bookId ? { ...b, tags: updatedTags } : b)),
      });
      return updatedTags;
    } catch (err) {
      set({ error: formatError(err) });
      return [];
    }
  },

  batchAddTagToBooks: async (bookIds, tagId) => {
    if (!isTauriEnv() || bookIds.length === 0) return 0;
    try {
      const count = await ipc.batchAddTagToBooks(bookIds, tagId);
      const tag = get().tags.find((t) => t.id === tagId);
      if (tag) {
        const idSet = new Set(bookIds);
        set({
          books: get().books.map((b) => {
            if (!idSet.has(b.id)) return b;
            const existing = b.tags ?? [];
            if (existing.some((t) => t.id === tagId)) return b;
            return { ...b, tags: [...existing, tag].sort((a, b2) => a.name.localeCompare(b2.name)) };
          }),
        });
      }
      return count;
    } catch (err) {
      set({ error: formatError(err) });
      return 0;
    }
  },

  toggleActiveTagId: (tagId) => {
    const cur = get().activeTagIds;
    set({
      activeTagIds: cur.includes(tagId) ? cur.filter((id) => id !== tagId) : [...cur, tagId],
    });
  },

  clearActiveTagIds: () => set({ activeTagIds: [] }),
  setFolderModalOpen: (open) => set({ folderModalOpen: open }),
  clearError: () => set({ error: null }),
  clearScanSummary: () => set({ lastScanSummary: null }),
}));
