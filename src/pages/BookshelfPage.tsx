import type { CSSProperties } from 'react';
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { AnimatePresence, m } from 'motion/react';
import {
  ArchiveRestore,
  ArrowUpDown,
  BarChart3,
  BookOpen,
  Check,
  CheckSquare,
  Command,
  FileCheck2,
  FilePlus2,
  FolderOpen,
  Languages,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  StickyNote,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ipc, type ShellIntegrationStatus } from '../types/ipc';
import type {
  BookRecord,
  GlobalAiLookupItem,
  GlobalAnnotationItem,
  ReadingStatus,
} from '../types/library';
import type { LibraryWorkspaceTab } from '../types/reader';
import { useLibraryStore } from '../stores/useLibraryStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useAiStore } from '../stores/useAiStore';
import { formatReadingDuration } from '../engine/useReadingTimer';
import {
  ACTIVE_COVER_VT_NAME,
  getActiveCoverTransition,
  SPRING_SMOOTH,
  SPRING_SNAPPY,
  subscribeCoverTransition,
  TWEEN_EXIT,
  TWEEN_FADE,
  type CoverTransitionOrigin,
} from '../styles/motion';
import { WindowControls, startWindowDragIfEligible } from '../components/chrome/WindowControls';
import { BookCard } from '../components/bookshelf/BookCard';
import { ContinueReadingCard } from '../components/bookshelf/ContinueReadingCard';
import { DefaultCover } from '../components/bookshelf/DefaultCover';
import { EditBookModal } from '../components/bookshelf/EditBookModal';
import { FolderManagerModal } from '../components/bookshelf/FolderManagerModal';
import { ShelfBar } from '../components/bookshelf/ShelfBar';
import { GlobalNotesView } from '../components/bookshelf/GlobalNotesView';
import { GlobalVocabView } from '../components/bookshelf/GlobalVocabView';
import { ReadingStatsView } from '../components/bookshelf/ReadingStatsView';
import { TagFilterBar } from '../components/bookshelf/TagFilterBar';
import { BackupRestoreModal } from '../components/bookshelf/BackupRestoreModal';
import {
  type BookshelfFormatFilter,
  type BookshelfSort,
  type BookshelfStatusFilter,
  filterAndSortBooks,
  pickContinueReadingBook,
} from '../components/bookshelf/bookshelfUtils';
import styles from './BookshelfPage.module.css';

interface BookshelfPageProps {
  onOpenBook: (book: BookRecord, origin?: CoverTransitionOrigin) => void;
  onOpenBookAtAnnotation: (book: BookRecord, annotation: GlobalAnnotationItem) => void;
  onOpenBookAtLookup?: (book: BookRecord, item: GlobalAiLookupItem) => void;
  onOpenCommandPalette: () => void;
}

interface PointerDragState {
  book: BookRecord;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
}

const FORMAT_TABS: Array<{ id: BookshelfFormatFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'epub', label: 'EPUB' },
  { id: 'pdf', label: 'PDF' },
];

const STATUS_TABS: Array<{ id: BookshelfStatusFilter; label: string }> = [
  { id: 'all', label: 'All Status' },
  { id: 'reading', label: 'Reading' },
  { id: 'unread', label: 'Unread' },
  { id: 'finished', label: 'Finished' },
];

const WORKSPACE_TABS: Array<{ id: LibraryWorkspaceTab; label: string }> = [
  { id: 'books', label: 'Books' },
  { id: 'notes', label: 'Notes' },
  { id: 'vocab', label: 'Vocab' },
  { id: 'stats', label: 'Activity' },
];

function findDropShelfIdAt(x: number, y: number): string | null {
  if (typeof document === 'undefined' || typeof document.elementsFromPoint !== 'function') {
    return null;
  }
  const elements = document.elementsFromPoint(x, y);
  for (const el of elements) {
    const target = (el as HTMLElement).closest?.('[data-shelf-drop-id]') as HTMLElement | null;
    if (target?.dataset.shelfDropId) {
      return target.dataset.shelfDropId;
    }
  }
  return null;
}

export function BookshelfPage({
  onOpenBook,
  onOpenBookAtAnnotation,
  onOpenBookAtLookup,
  onOpenCommandPalette,
}: BookshelfPageProps) {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

  const books = useLibraryStore((s) => s.books);
  const folders = useLibraryStore((s) => s.folders);
  const shelves = useLibraryStore((s) => s.shelves);
  const tags = useLibraryStore((s) => s.tags);
  const activeTagIds = useLibraryStore((s) => s.activeTagIds);
  const activeShelfFilter = useLibraryStore((s) => s.activeShelfFilter);
  const activeWorkspaceTab = useLibraryStore((s) => s.activeWorkspaceTab);
  const loading = useLibraryStore((s) => s.loading);
  const scanning = useLibraryStore((s) => s.scanning);
  const folderModalOpen = useLibraryStore((s) => s.folderModalOpen);
  const lastScanSummary = useLibraryStore((s) => s.lastScanSummary);
  const error = useLibraryStore((s) => s.error);

  const loadLibrary = useLibraryStore((s) => s.loadLibrary);
  const refreshLibrary = useLibraryStore((s) => s.refreshLibrary);
  const addWatchedFolder = useLibraryStore((s) => s.addWatchedFolder);
  const removeWatchedFolder = useLibraryStore((s) => s.removeWatchedFolder);
  const importBookFiles = useLibraryStore((s) => s.importBookFiles);
  const importDroppedPaths = useLibraryStore((s) => s.importDroppedPaths);
  const removeBook = useLibraryStore((s) => s.removeBook);
  const batchRemoveBooks = useLibraryStore((s) => s.batchRemoveBooks);
  const batchUpdateReadingStatus = useLibraryStore((s) => s.batchUpdateReadingStatus);
  const relocateBook = useLibraryStore((s) => s.relocateBook);
  const updateBookInfo = useLibraryStore((s) => s.updateBookInfo);
  const setBookCoverFromFile = useLibraryStore((s) => s.setBookCoverFromFile);
  const clearBookCover = useLibraryStore((s) => s.clearBookCover);
  const setActiveShelfFilter = useLibraryStore((s) => s.setActiveShelfFilter);
  const setActiveWorkspaceTab = useLibraryStore((s) => s.setActiveWorkspaceTab);
  const createShelf = useLibraryStore((s) => s.createShelf);
  const renameShelf = useLibraryStore((s) => s.renameShelf);
  const deleteShelf = useLibraryStore((s) => s.deleteShelf);
  const moveBooksToShelf = useLibraryStore((s) => s.moveBooksToShelf);
  const createTag = useLibraryStore((s) => s.createTag);
  const updateTag = useLibraryStore((s) => s.updateTag);
  const deleteTag = useLibraryStore((s) => s.deleteTag);
  const setBookTags = useLibraryStore((s) => s.setBookTags);
  const batchAddTagToBooks = useLibraryStore((s) => s.batchAddTagToBooks);
  const toggleActiveTagId = useLibraryStore((s) => s.toggleActiveTagId);
  const clearActiveTagIds = useLibraryStore((s) => s.clearActiveTagIds);
  const setFolderModalOpen = useLibraryStore((s) => s.setFolderModalOpen);
  const clearError = useLibraryStore((s) => s.clearError);
  const clearScanSummary = useLibraryStore((s) => s.clearScanSummary);
  const setAiSettingsOpen = useAiStore((s) => s.setSettingsOpen);

  const libraryViewMode = useSettingsStore((s) => s.settings.libraryViewMode);
  const dailyGoalMinutes = useSettingsStore((s) => s.settings.dailyGoalMinutes);
  const setLibraryViewMode = useSettingsStore((s) => s.setLibraryViewMode);
  const setDailyGoalMinutes = useSettingsStore((s) => s.setDailyGoalMinutes);

  const activeCoverTransition = useSyncExternalStore(
    subscribeCoverTransition,
    getActiveCoverTransition,
    () => null,
  );

  const [draggingOver, setDraggingOver] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<BookshelfFormatFilter>('all');
  const [statusFilter, setStatusFilter] = useState<BookshelfStatusFilter>('all');
  const [sortBy, setSortBy] = useState<BookshelfSort>('recent');
  const [shellStatus, setShellStatus] = useState<ShellIntegrationStatus | null>(null);
  const [shellBusy, setShellBusy] = useState(false);
  const [infoToast, setInfoToast] = useState<string | null>(null);
  const [editingBookId, setEditingBookId] = useState<string | null>(null);
  const [pointerDrag, setPointerDrag] = useState<PointerDragState | null>(null);
  const [dragHoverShelfId, setDragHoverShelfId] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmBatchRemove, setConfirmBatchRemove] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const lastSelectedIdRef = useRef<string | null>(null);

  const pageRef = useRef<HTMLDivElement | null>(null);
  const scrollSentinelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const suppressOpenUntilRef = useRef<number>(0);
  const activeShelfFilterRef = useRef(activeShelfFilter);
  activeShelfFilterRef.current = activeShelfFilter;

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const shelfById = useMemo(() => new Map(shelves.map((s) => [s.id, s])), [shelves]);
  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of books) {
      for (const t of b.tags ?? []) {
        counts.set(t.id, (counts.get(t.id) ?? 0) + 1);
      }
    }
    return counts;
  }, [books]);

  const editingBook = useMemo(
    () => (editingBookId ? books.find((b) => b.id === editingBookId) ?? null : null),
    [books, editingBookId],
  );

  useEffect(() => {
    const root = pageRef.current;
    const sentinel = scrollSentinelRef.current;
    if (!root || !sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setScrolled(!entry.isIntersecting);
      },
      { root, threshold: 0 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  useEffect(() => {
    if (!isTauri) return;
    void ipc
      .getShellIntegrationStatus()
      .then((status) => setShellStatus(status))
      .catch(() => {});
  }, [isTauri]);

  useEffect(() => {
    if (!infoToast) return;
    const timer = setTimeout(() => setInfoToast(null), 4000);
    return () => clearTimeout(timer);
  }, [infoToast]);

  useEffect(() => {
    if (!selectionMode) {
      setSelectedIds([]);
      setConfirmBatchRemove(false);
      lastSelectedIdRef.current = null;
    }
  }, [selectionMode]);

  const handleToggleShellIntegration = useCallback(async () => {
    if (!isTauri || shellBusy) return;
    setShellBusy(true);
    try {
      const currentlyActive = Boolean(
        shellStatus?.registered && shellStatus?.pointsToCurrentExe,
      );
      const next = await ipc.setShellIntegration(!currentlyActive);
      setShellStatus(next);
      setInfoToast(
        next.registered
          ? 'Windows right-click menu enabled for PDF & EPUB'
          : 'Windows right-click menu removed',
      );
    } catch (err) {
      setInfoToast(`Failed to update Windows right-click menu: ${String(err)}`);
    } finally {
      setShellBusy(false);
    }
  }, [isTauri, shellBusy, shellStatus]);

  useEffect(() => {
    if (!lastScanSummary) return;
    const timer = setTimeout(() => {
      clearScanSummary();
    }, 4500);
    return () => clearTimeout(timer);
  }, [lastScanSummary, clearScanSummary]);

  // Pointer-based drag-to-folder so we never conflict with Tauri native file drop
  useEffect(() => {
    if (!pointerDrag) return;

    const onPointerMove = (e: PointerEvent) => {
      const dx = e.clientX - pointerDrag.startX;
      const dy = e.clientY - pointerDrag.startY;
      const isNowActive = pointerDrag.active || Math.hypot(dx, dy) >= 8;
      if (isNowActive) {
        const hoverId = findDropShelfIdAt(e.clientX, e.clientY);
        setDragHoverShelfId(hoverId);
      }
      setPointerDrag((cur) =>
        cur
          ? {
              ...cur,
              x: e.clientX,
              y: e.clientY,
              active: isNowActive,
            }
          : null,
      );
    };

    const finishDrag = (clientX: number, clientY: number, cancelled: boolean) => {
      if (pointerDrag.active) {
        suppressOpenUntilRef.current = Date.now() + 260;
        if (!cancelled) {
          const dropId = findDropShelfIdAt(clientX, clientY);
          if (dropId) {
            const targetShelfId = dropId === 'uncategorized' ? null : dropId;
            if ((pointerDrag.book.shelfId ?? null) !== targetShelfId) {
              void moveBooksToShelf([pointerDrag.book.id], targetShelfId);
              const targetName =
                targetShelfId === null
                  ? 'Uncategorized'
                  : shelves.find((s) => s.id === targetShelfId)?.name ?? 'Folder';
              setInfoToast(`Moved "${pointerDrag.book.title}" to ${targetName}`);
            }
          }
        }
      }
      setPointerDrag(null);
      setDragHoverShelfId(null);
    };

    const onPointerUp = (e: PointerEvent) => finishDrag(e.clientX, e.clientY, false);
    const onPointerCancel = (e: PointerEvent) => finishDrag(e.clientX, e.clientY, true);

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
    };
  }, [pointerDrag, moveBooksToShelf, shelves]);

  // Keyboard shortcuts: `/` or `Ctrl+F` focuses library search; `Escape` exits selection mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (folderModalOpen || editingBookId || backupModalOpen || useAiStore.getState().settingsOpen) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if (e.key === 'Escape' && selectionMode) {
        setSelectionMode(false);
        return;
      }

      if (activeWorkspaceTab !== 'books') return;

      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (!isEditing && e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [folderModalOpen, editingBookId, selectionMode, activeWorkspaceTab]);

  // Native Tauri window drag-and-drop
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | null = null;
    let disposed = false;

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (disposed) return;
        const payload = event.payload;
        if (payload.type === 'enter' || payload.type === 'over') {
          setDraggingOver(true);
        } else if (payload.type === 'leave') {
          setDraggingOver(false);
        } else if (payload.type === 'drop') {
          setDraggingOver(false);
          if (payload.paths.length > 0) {
            void importDroppedPaths(payload.paths, activeShelfFilterRef.current).then((summary) => {
              if (!summary || disposed) return;
              if (summary.books.length === 0) {
                setInfoToast('No supported .epub or .pdf files found in dropped items');
              } else if (summary.importedCount > 0) {
                setInfoToast(
                  `Imported ${summary.importedCount} ${
                    summary.importedCount === 1 ? 'book' : 'books'
                  }`,
                );
              } else {
                setInfoToast('Dropped books are already in your library');
              }
            });
          }
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch((err) => {
        console.warn('[BookshelfPage] Failed to attach drag-drop listener:', err);
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [isTauri, importDroppedPaths]);

  const handleAddBooks = useCallback(async () => {
    const selected = await openDialog({
      multiple: true,
      title: 'Import Books (EPUB / PDF)',
      filters: [{ name: 'Books (EPUB, PDF)', extensions: ['epub', 'pdf'] }],
    });
    if (!selected) return;
    const paths = Array.isArray(selected) ? selected : [selected];
    if (paths.length > 0) {
      await importBookFiles(paths, activeShelfFilter);
    }
  }, [importBookFiles, activeShelfFilter]);

  const handleOpenBookCard = useCallback(
    (book: BookRecord) => {
      if (Date.now() < suppressOpenUntilRef.current) return;
      onOpenBook(book, 'card');
    },
    [onOpenBook],
  );

  const handleRelocate = useCallback(
    async (book: BookRecord) => {
      const selected = await openDialog({
        multiple: false,
        title: `Relocate "${book.title}"`,
        filters: [{ name: 'Books (EPUB, PDF)', extensions: ['epub', 'pdf'] }],
      });
      if (typeof selected === 'string' && selected.trim()) {
        await relocateBook(book.id, selected);
      }
    },
    [relocateBook],
  );

  const handleRelocateBook = useCallback(
    (book: BookRecord) => {
      void handleRelocate(book);
    },
    [handleRelocate],
  );

  const handleRemove = useCallback(
    (book: BookRecord) => {
      void removeBook(book.id);
    },
    [removeBook],
  );

  const handleEditInfo = useCallback((book: BookRecord) => {
    setEditingBookId(book.id);
  }, []);

  const handleMoveToShelf = useCallback(
    (book: BookRecord, targetShelfId: string | null) => {
      if ((book.shelfId ?? null) === targetShelfId) return;
      void moveBooksToShelf([book.id], targetShelfId);
    },
    [moveBooksToShelf],
  );

  const handleDragStartCandidate = useCallback(
    (book: BookRecord, startX: number, startY: number) => {
      setPointerDrag({
        book,
        startX,
        startY,
        x: startX,
        y: startY,
        active: false,
      });
    },
    [],
  );

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const continueBook = useMemo(
    () => pickContinueReadingBook(books, activeShelfFilter),
    [books, activeShelfFilter],
  );
  const visibleBooks = useMemo(
    () =>
      filterAndSortBooks(
        books,
        deferredSearchQuery,
        formatFilter,
        sortBy,
        activeShelfFilter,
        statusFilter,
        activeTagIds,
      ),
    [books, deferredSearchQuery, formatFilter, sortBy, activeShelfFilter, statusFilter, activeTagIds],
  );

  const handleToggleSelectBook = useCallback(
    (book: BookRecord, shiftKey: boolean) => {
      if (!selectionMode) setSelectionMode(true);
      setConfirmBatchRemove(false);
      setSelectedIds((prev) => {
        if (shiftKey && lastSelectedIdRef.current) {
          const idxA = visibleBooks.findIndex((b) => b.id === lastSelectedIdRef.current);
          const idxB = visibleBooks.findIndex((b) => b.id === book.id);
          if (idxA !== -1 && idxB !== -1) {
            const [lo, hi] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
            const nextSet = new Set(prev);
            for (let i = lo; i <= hi; i++) {
              nextSet.add(visibleBooks[i].id);
            }
            return Array.from(nextSet);
          }
        }
        lastSelectedIdRef.current = book.id;
        return prev.includes(book.id) ? prev.filter((id) => id !== book.id) : [...prev, book.id];
      });
    },
    [selectionMode, visibleBooks],
  );

  const handleBatchMove = async (target: string) => {
    if (selectedIds.length === 0 || !target) return;
    const shelfId = target === '__uncategorized__' ? null : target;
    await moveBooksToShelf(selectedIds, shelfId);
    const label =
      shelfId === null ? 'Uncategorized' : shelfById.get(shelfId)?.name ?? 'Folder';
    setInfoToast(`Moved ${selectedIds.length} books to ${label}`);
    setSelectionMode(false);
  };

  const handleBatchStatus = async (status: ReadingStatus) => {
    if (selectedIds.length === 0) return;
    const count = await batchUpdateReadingStatus(selectedIds, status);
    setInfoToast(`Marked ${count} books as ${status}`);
    setSelectionMode(false);
  };

  const handleBatchRemove = async () => {
    if (selectedIds.length === 0) return;
    const count = await batchRemoveBooks(selectedIds);
    setInfoToast(`Removed ${count} books from library`);
    setSelectionMode(false);
  };

  const isFiltered =
    deferredSearchQuery.trim().length > 0 ||
    formatFilter !== 'all' ||
    statusFilter !== 'all' ||
    activeShelfFilter !== 'all' ||
    activeTagIds.length > 0;
  const showContinueHero =
    Boolean(continueBook) &&
    !selectionMode &&
    deferredSearchQuery.trim().length === 0 &&
    formatFilter === 'all' &&
    statusFilter === 'all' &&
    activeTagIds.length === 0;
  const enableLayoutAnim = visibleBooks.length <= 120;

  return (
    <div ref={pageRef} className={styles.page}>
      <div
        ref={scrollSentinelRef}
        aria-hidden="true"
        style={{ position: 'absolute', top: 0, left: 0, width: 1, height: 8, pointerEvents: 'none' }}
      />
      <header
        className={`${styles.header} ${scrolled ? styles.headerScrolled : ''}`}
        onMouseDown={startWindowDragIfEligible}
      >
        <div className={styles.brand}>
          <h1 className={styles.brandTitle}>
            <BookOpen size={18} strokeWidth={1.8} />
            Library
          </h1>
          <div className={styles.workspaceNav} role="tablist" aria-label="Library workspace views">
            {WORKSPACE_TABS.map((tab) => {
              const active = activeWorkspaceTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`${styles.workspaceBtn} ${active ? styles.workspaceBtnActive : ''}`}
                  onClick={() => setActiveWorkspaceTab(tab.id)}
                >
                  {active && (
                    <m.span
                      layoutId="library-workspace-pill"
                      className={styles.segmentPill}
                      transition={SPRING_SNAPPY}
                    />
                  )}
                  <span className={styles.segmentLabel} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    {tab.id === 'books' ? (
                      <BookOpen size={12} />
                    ) : tab.id === 'notes' ? (
                      <StickyNote size={12} />
                    ) : tab.id === 'vocab' ? (
                      <Languages size={12} />
                    ) : (
                      <BarChart3 size={12} />
                    )}
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {activeWorkspaceTab === 'books' && books.length > 0 && (
          <div className={styles.centerControls}>
            <div className={styles.searchWrap}>
              <Search size={13} className={styles.searchIcon} aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && searchQuery) {
                    e.stopPropagation();
                    setSearchQuery('');
                  }
                }}
                placeholder="Search title or author..."
                aria-label="Search library"
                className={styles.searchInput}
              />
              {searchQuery && (
                <button
                  type="button"
                  className={styles.searchClear}
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <div className={styles.segmented} role="tablist" aria-label="Filter by format">
              {FORMAT_TABS.map((tab) => {
                const active = formatFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`${styles.segmentBtn} ${active ? styles.segmentBtnActive : ''}`}
                    onClick={() => setFormatFilter(tab.id)}
                  >
                    {active && (
                      <m.span
                        layoutId="bookshelf-format-pill"
                        className={styles.segmentPill}
                        transition={SPRING_SNAPPY}
                      />
                    )}
                    <span className={styles.segmentLabel}>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <div className={styles.sortSelectWrap}>
              <ArrowUpDown size={12} className={styles.sortIcon} aria-hidden="true" />
              <select
                className={styles.sortSelect}
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as BookshelfSort)}
                aria-label="Sort books"
              >
                <option value="recent">Recent</option>
                <option value="added">Added</option>
                <option value="title">Title</option>
                <option value="progress">Progress</option>
                <option value="readingTime">Time Read</option>
              </select>
            </div>
          </div>
        )}

        <div className={styles.actions}>
          <button
            type="button"
            className={`${styles.toolbarBtn} ${styles.iconOnlyBtn}`}
            onClick={onOpenCommandPalette}
            title="Command Palette (Ctrl+K)"
            aria-label="Open Command Palette"
          >
            <Command size={14} />
          </button>

          <button
            type="button"
            className={`${styles.toolbarBtn} ${styles.primaryToolbarBtn}`}
            disabled={!isTauri || scanning}
            onClick={() => void handleAddBooks()}
            title="Import EPUB or PDF books"
          >
            <Plus size={14} />
            <span className={styles.btnLabel}>Add</span>
          </button>

          <button
            type="button"
            className={styles.toolbarBtn}
            disabled={!isTauri}
            onClick={() => setFolderModalOpen(true)}
            title="Manage watched library folders"
          >
            <FolderOpen size={14} />
            <span className={styles.btnLabel}>Folders</span>
            {folders.length > 0 && <span className={styles.badgeCount}>{folders.length}</span>}
          </button>

          <button
            type="button"
            className={`${styles.toolbarBtn} ${styles.iconOnlyBtn}`}
            disabled={!isTauri || scanning}
            onClick={() => void refreshLibrary()}
            title="Scan watched folders and verify book paths"
            aria-label="Refresh library"
          >
            <RefreshCw size={14} className={scanning ? styles.spin : undefined} />
          </button>

          {shellStatus?.supported && (
            <button
              type="button"
              className={`${styles.toolbarBtn} ${styles.iconOnlyBtn}`}
              disabled={shellBusy}
              onClick={() => void handleToggleShellIntegration()}
              title={
                shellStatus.registered && shellStatus.pointsToCurrentExe
                  ? 'Windows right-click "Open with EPUB Reader" enabled for PDF & EPUB (click to remove)'
                  : 'Add "Open with EPUB Reader" to Windows right-click menu for PDF & EPUB'
              }
              aria-label="Toggle Windows right-click menu for PDF and EPUB"
              style={
                shellStatus.registered && shellStatus.pointsToCurrentExe
                  ? { color: 'var(--chrome-accent)' }
                  : undefined
              }
            >
              {shellStatus.registered && shellStatus.pointsToCurrentExe ? (
                <FileCheck2 size={14} />
              ) : (
                <FilePlus2 size={14} />
              )}
            </button>
          )}

          <button
            type="button"
            className={`${styles.toolbarBtn} ${styles.iconOnlyBtn}`}
            onClick={() => setBackupModalOpen(true)}
            title="Backup & Restore Library (.zip)"
            aria-label="Backup and Restore Library"
          >
            <ArchiveRestore size={14} />
          </button>

          <button
            type="button"
            className={`${styles.toolbarBtn} ${styles.iconOnlyBtn}`}
            onClick={() => setAiSettingsOpen(true)}
            title="AI Translation Settings & DeepSeek Balance"
            aria-label="AI Translation Settings"
          >
            <Sparkles size={14} />
          </button>

          <WindowControls />
        </div>
      </header>

      <main className={styles.content}>
        {activeWorkspaceTab === 'notes' ? (
          <GlobalNotesView
            books={books}
            shelves={shelves}
            onOpenAnnotation={onOpenBookAtAnnotation}
            onNotify={(msg) => setInfoToast(msg)}
          />
        ) : activeWorkspaceTab === 'vocab' ? (
          <GlobalVocabView
            books={books}
            shelves={shelves}
            onOpenLookupInBook={(book, item) => {
              if (onOpenBookAtLookup) {
                onOpenBookAtLookup(book, item);
              } else {
                onOpenBook(book, 'card');
              }
            }}
            onNotify={(msg) => setInfoToast(msg)}
          />
        ) : activeWorkspaceTab === 'stats' ? (
          <ReadingStatsView
            books={books}
            dailyGoalMinutes={dailyGoalMinutes}
            onChangeDailyGoal={(m) => void setDailyGoalMinutes(m)}
            onOpenBook={(book) => onOpenBook(book, 'card')}
          />
        ) : books.length === 0 && !loading ? (
          <section className={styles.emptyState}>
            <BookOpen size={36} strokeWidth={1.3} className={styles.emptyIcon} />
            <h2 className={styles.emptyTitle}>Your bookshelf is empty</h2>
            <p className={styles.emptyDesc}>
              Drop <code>.epub</code> or <code>.pdf</code> files (or folders) anywhere in this
              window, pick individual books, or link local folders. Books are copied verbatim into
              app library storage so deleting original files will not affect reading.
            </p>
            <div className={styles.emptyActions}>
              <button
                type="button"
                className={`${styles.toolbarBtn} ${styles.primaryToolbarBtn}`}
                disabled={!isTauri}
                onClick={() => void handleAddBooks()}
              >
                <Plus size={15} /> Add Book
              </button>
              <button
                type="button"
                className={styles.toolbarBtn}
                disabled={!isTauri}
                onClick={() => setFolderModalOpen(true)}
              >
                <FolderOpen size={15} /> Add Library Folder
              </button>
            </div>
          </section>
        ) : (
          <>
            {(books.length > 0 || shelves.length > 0) && (
              <ShelfBar
                shelves={shelves}
                books={books}
                activeFilter={activeShelfFilter}
                dragHoverShelfId={dragHoverShelfId}
                onSelectFilter={setActiveShelfFilter}
                onCreateShelf={createShelf}
                onRenameShelf={renameShelf}
                onDeleteShelf={deleteShelf}
              />
            )}

            <TagFilterBar
              tags={tags}
              activeTagIds={activeTagIds}
              tagCounts={tagCounts}
              onToggleTag={toggleActiveTagId}
              onClear={clearActiveTagIds}
              onUpdateTag={updateTag}
              onDeleteTag={deleteTag}
            />

            <div className={styles.subControlRow}>
              <div className={styles.statusPills} role="tablist" aria-label="Filter by reading status">
                {STATUS_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={statusFilter === tab.id}
                    className={`${styles.statusPill} ${
                      statusFilter === tab.id ? styles.statusPillActive : ''
                    }`}
                    onClick={() => setStatusFilter(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className={styles.viewActions}>
                <button
                  type="button"
                  className={`${styles.toolbarBtn} ${selectionMode ? styles.activeModeBtn : ''}`}
                  onClick={() => setSelectionMode((prev) => !prev)}
                  title="Select multiple books for batch actions"
                >
                  <CheckSquare size={13} />
                  <span>{selectionMode ? 'Done' : 'Select'}</span>
                </button>

                <div className={styles.segmented} role="group" aria-label="Bookshelf view mode">
                  <button
                    type="button"
                    className={`${styles.segmentBtn} ${
                      libraryViewMode === 'grid' ? styles.segmentBtnActive : ''
                    }`}
                    onClick={() => void setLibraryViewMode('grid')}
                    title="Cover Grid View"
                    aria-label="Cover Grid View"
                  >
                    {libraryViewMode === 'grid' && (
                      <m.span
                        layoutId="bookshelf-view-pill"
                        className={styles.segmentPill}
                        transition={SPRING_SNAPPY}
                      />
                    )}
                    <span className={styles.segmentLabel}>
                      <LayoutGrid size={13} />
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.segmentBtn} ${
                      libraryViewMode === 'list' ? styles.segmentBtnActive : ''
                    }`}
                    onClick={() => void setLibraryViewMode('list')}
                    title="Compact List View"
                    aria-label="Compact List View"
                  >
                    {libraryViewMode === 'list' && (
                      <m.span
                        layoutId="bookshelf-view-pill"
                        className={styles.segmentPill}
                        transition={SPRING_SNAPPY}
                      />
                    )}
                    <span className={styles.segmentLabel}>
                      <List size={13} />
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {showContinueHero && continueBook && (
              <ContinueReadingCard
                book={continueBook}
                coverTransitionName={
                  activeCoverTransition?.origin === 'hero' &&
                  activeCoverTransition.bookId === continueBook.id
                    ? ACTIVE_COVER_VT_NAME
                    : undefined
                }
                onOpen={(book) => onOpenBook(book, 'hero')}
              />
            )}

            {visibleBooks.length === 0 ? (
              <section className={styles.emptyState}>
                <Search size={30} strokeWidth={1.4} className={styles.emptyIcon} />
                <h2 className={styles.emptyTitle}>
                  {isFiltered ? 'No matching books' : 'This folder is empty'}
                </h2>
                <p className={styles.emptyDesc}>
                  {deferredSearchQuery.trim() ||
                  formatFilter !== 'all' ||
                  statusFilter !== 'all' ||
                  activeTagIds.length > 0
                    ? `Try another keyword or reset the filters to view all ${books.length} books.`
                    : 'Drag any book onto this folder pill, or drop new files here to add them.'}
                </p>
                {isFiltered && (
                  <div className={styles.emptyActions}>
                    <button
                      type="button"
                      className={styles.toolbarBtn}
                      onClick={() => {
                        setSearchQuery('');
                        setFormatFilter('all');
                        setStatusFilter('all');
                        setActiveShelfFilter('all');
                        clearActiveTagIds();
                      }}
                    >
                      Show All Books
                    </button>
                  </div>
                )}
              </section>
            ) : (
              <>
                {showContinueHero && (
                  <div className={styles.sectionHeader}>
                    <h2 className={styles.sectionTitle}>
                      {activeShelfFilter === 'all'
                        ? 'All Books'
                        : activeShelfFilter === 'uncategorized'
                          ? 'Uncategorized'
                          : shelves.find((s) => s.id === activeShelfFilter)?.name ?? 'Folder'}
                    </h2>
                    <span className={styles.bookCount}>
                      {visibleBooks.length} {visibleBooks.length === 1 ? 'book' : 'books'}
                    </span>
                  </div>
                )}

                {libraryViewMode === 'grid' ? (
                  <section className={styles.grid} aria-label="Bookshelf">
                    {visibleBooks.map((book) => (
                      <BookCard
                        key={book.id}
                        book={book}
                        shelves={shelves}
                        isDragging={Boolean(pointerDrag?.active && pointerDrag.book.id === book.id)}
                        selectionMode={selectionMode}
                        selected={selectedSet.has(book.id)}
                        enableLayoutAnim={enableLayoutAnim}
                        coverTransitionName={
                          activeCoverTransition?.origin === 'card' &&
                          activeCoverTransition.bookId === book.id
                            ? ACTIVE_COVER_VT_NAME
                            : undefined
                        }
                        onOpen={handleOpenBookCard}
                        onToggleSelect={handleToggleSelectBook}
                        onEditInfo={handleEditInfo}
                        onMoveToShelf={handleMoveToShelf}
                        onRelocate={handleRelocateBook}
                        onRemove={handleRemove}
                        onDragStartCandidate={handleDragStartCandidate}
                      />
                    ))}
                  </section>
                ) : (
                  <section className={styles.listTable} aria-label="Bookshelf list view">
                    {visibleBooks.map((book) => {
                      const shelf = book.shelfId ? shelfById.get(book.shelfId) : null;
                      const pct = Math.round(Math.max(0, Math.min(1, book.progress)) * 100);
                      const isMissing = book.status === 'missing';
                      const selected = selectedSet.has(book.id);
                      const coverSrc =
                        book.coverPath && isTauri ? convertFileSrc(book.coverPath) : null;
                      const vtStyle =
                        activeCoverTransition?.origin === 'list' &&
                        activeCoverTransition.bookId === book.id
                          ? ({ viewTransitionName: ACTIVE_COVER_VT_NAME } as CSSProperties)
                          : undefined;

                      return (
                        <div
                          key={book.id}
                          className={`${styles.listRow} ${
                            selected ? styles.listRowSelected : ''
                          } ${isMissing ? styles.listRowMissing : ''}`}
                          onClick={(e) => {
                            if (selectionMode || e.ctrlKey || e.metaKey) {
                              handleToggleSelectBook(book, e.shiftKey);
                            } else if (!isMissing) {
                              onOpenBook(book, 'list');
                            }
                          }}
                        >
                          <div className={styles.listCoverWrap} style={vtStyle}>
                            {selectionMode ? (
                              <div
                                style={{
                                  width: '100%',
                                  height: '100%',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  background: selected
                                    ? 'var(--chrome-accent)'
                                    : 'var(--chrome-hover)',
                                  color: selected ? '#fff' : 'var(--chrome-fg-muted)',
                                }}
                              >
                                {selected && <Check size={14} strokeWidth={2.5} />}
                              </div>
                            ) : coverSrc ? (
                              <img src={coverSrc} alt="" className={styles.listCoverImg} />
                            ) : (
                              <DefaultCover
                                title={book.title}
                                author={book.author}
                                format={book.format}
                              />
                            )}
                          </div>

                          <div className={styles.listTitleCol}>
                            <span className={styles.listTitle} title={book.title}>
                              {book.title}
                            </span>
                            <span className={styles.listAuthor}>
                              {book.author || 'Unknown Author'}
                            </span>
                          </div>

                          <div className={styles.listShelfCol}>
                            {shelf ? (
                              <>
                                <span
                                  className={styles.listShelfDot}
                                  style={{ backgroundColor: shelf.color }}
                                />
                                <span className={styles.listShelfName}>{shelf.name}</span>
                              </>
                            ) : (
                              <span className={styles.listShelfName}>Uncategorized</span>
                            )}
                          </div>

                          <span className={styles.listFormatBadge}>
                            {book.format.toUpperCase()}
                          </span>

                          <div className={styles.listProgressCol}>
                            <div className={styles.listProgressTrack}>
                              <div
                                className={styles.listProgressFill}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className={styles.listProgressText}>
                              {book.readingStatus === 'finished' ? 'Done' : `${pct}%`}
                            </span>
                          </div>

                          <span className={styles.listTimeCol}>
                            {book.totalReadingSeconds > 0
                              ? formatReadingDuration(book.totalReadingSeconds)
                              : '—'}
                          </span>

                          <div
                            className={styles.listRowActions}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className={styles.listActionBtn}
                              onClick={() => handleEditInfo(book)}
                              title="Edit Info"
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              className={styles.listActionBtn}
                              onClick={() => handleRemove(book)}
                              title="Remove from library"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </section>
                )}
              </>
            )}
          </>
        )}
      </main>

      <AnimatePresence>
        {selectionMode && selectedIds.length > 0 && activeWorkspaceTab === 'books' && (
          <m.div
            key="bookshelf-batch-bar"
            className={styles.batchBar}
            role="toolbar"
            aria-label="Batch book actions"
            initial={{ opacity: 0, x: '-50%', y: 20, scale: 0.96 }}
            animate={{ opacity: 1, x: '-50%', y: 0, scale: 1, transition: SPRING_SMOOTH }}
            exit={{ opacity: 0, x: '-50%', y: 16, scale: 0.96, transition: TWEEN_EXIT }}
          >
            <span className={styles.batchCount}>{selectedIds.length} selected</span>

            <select
              className={styles.batchSelect}
              defaultValue=""
              aria-label="Move selected books to folder"
              onChange={(e) => {
                const val = e.target.value;
                e.target.value = '';
                void handleBatchMove(val);
              }}
            >
              <option value="" disabled>
                Move to folder...
              </option>
              <option value="__uncategorized__">Uncategorized</option>
              {shelves.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            {tags.length > 0 && (
              <select
                className={styles.batchSelect}
                defaultValue=""
                aria-label="Add tag to selected books"
                onChange={(e) => {
                  const tagId = e.target.value;
                  e.target.value = '';
                  if (!tagId) return;
                  void batchAddTagToBooks(selectedIds, tagId).then((count) => {
                    const tagName = tags.find((t) => t.id === tagId)?.name ?? 'tag';
                    setInfoToast(`Added #${tagName} to ${count} book(s)`);
                    setSelectionMode(false);
                  });
                }}
              >
                <option value="" disabled>
                  Add tag...
                </option>
                {tags.map((t) => (
                  <option key={t.id} value={t.id}>
                    #{t.name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              className={styles.batchBtn}
              onClick={() => void handleBatchStatus('reading')}
            >
              Reading
            </button>
            <button
              type="button"
              className={styles.batchBtn}
              onClick={() => void handleBatchStatus('finished')}
            >
              Finished
            </button>
            <button
              type="button"
              className={styles.batchBtn}
              onClick={() => void handleBatchStatus('unread')}
            >
              Unread
            </button>

            {!confirmBatchRemove ? (
              <button
                type="button"
                className={`${styles.batchBtn} ${styles.batchDangerBtn}`}
                onClick={() => setConfirmBatchRemove(true)}
              >
                <Trash2 size={12} /> Remove
              </button>
            ) : (
              <button
                type="button"
                className={`${styles.batchBtn} ${styles.batchDangerBtn}`}
                onClick={() => void handleBatchRemove()}
              >
                Confirm Remove ({selectedIds.length})
              </button>
            )}

            <button
              type="button"
              className={styles.batchBtn}
              onClick={() => setSelectedIds(visibleBooks.map((b) => b.id))}
            >
              All
            </button>
            <button
              type="button"
              className={styles.batchBtn}
              onClick={() => setSelectionMode(false)}
              aria-label="Cancel selection"
            >
              <X size={13} />
            </button>
          </m.div>
        )}
      </AnimatePresence>

      <FolderManagerModal
        open={folderModalOpen}
        folders={folders}
        scanning={scanning}
        onAddFolder={async (path) => {
          await addWatchedFolder(path);
        }}
        onRemoveFolder={async (id) => {
          await removeWatchedFolder(id);
        }}
        onClose={() => setFolderModalOpen(false)}
      />

      <EditBookModal
        book={editingBook}
        shelves={shelves}
        tags={tags}
        onCreateTag={createTag}
        onSetBookTags={setBookTags}
        onSaveInfo={updateBookInfo}
        onReplaceCover={setBookCoverFromFile}
        onClearCover={clearBookCover}
        onClose={() => setEditingBookId(null)}
      />

      {pointerDrag?.active && (
        <div
          className={styles.dragGhost}
          style={{ left: `${pointerDrag.x}px`, top: `${pointerDrag.y}px` }}
          aria-hidden="true"
        >
          <BookOpen size={13} />
          <span className={styles.dragGhostTitle}>{pointerDrag.book.title}</span>
        </div>
      )}

      <div className={styles.toastStack}>
        <AnimatePresence>
          {error && (
            <m.div
              key="library-error"
              className={`${styles.toast} ${styles.toastError}`}
              role="alert"
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SMOOTH }}
              exit={{ opacity: 0, y: 8, scale: 0.96, transition: TWEEN_EXIT }}
            >
              <span>{error}</span>
              <button
                type="button"
                className={styles.dismissBtn}
                onClick={clearError}
                aria-label="Dismiss"
              >
                <X size={14} />
              </button>
            </m.div>
          )}

          {infoToast && (
            <m.div
              key="library-info-toast"
              className={styles.toast}
              role="status"
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SMOOTH }}
              exit={{ opacity: 0, y: 8, scale: 0.96, transition: TWEEN_EXIT }}
            >
              <span>{infoToast}</span>
              <button
                type="button"
                className={styles.dismissBtn}
                onClick={() => setInfoToast(null)}
                aria-label="Dismiss"
              >
                <X size={14} />
              </button>
            </m.div>
          )}

          {lastScanSummary && (
            <m.div
              key="library-scan-summary"
              className={styles.toast}
              role="status"
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SMOOTH }}
              exit={{ opacity: 0, y: 8, scale: 0.96, transition: TWEEN_EXIT }}
            >
              <span>
                Library refreshed · {lastScanSummary.added} added · {lastScanSummary.updated}{' '}
                updated
                {lastScanSummary.markedMissing > 0
                  ? ` · ${lastScanSummary.markedMissing} missing`
                  : ''}
              </span>
              <button
                type="button"
                className={styles.dismissBtn}
                onClick={clearScanSummary}
                aria-label="Dismiss"
              >
                <X size={14} />
              </button>
            </m.div>
          )}
        </AnimatePresence>
      </div>

      <BackupRestoreModal
        open={backupModalOpen}
        onRestored={async () => {
          await loadLibrary();
        }}
        onClose={() => setBackupModalOpen(false)}
      />

      <AnimatePresence>
        {draggingOver && (
          <m.div
            className={styles.dropOverlay}
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: TWEEN_FADE }}
            exit={{ opacity: 0, transition: TWEEN_EXIT }}
          >
            <m.div
              className={styles.dropCard}
              initial={{ opacity: 0, scale: 0.94, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_SMOOTH }}
              exit={{ opacity: 0, scale: 0.96, y: 6, transition: TWEEN_EXIT }}
            >
              <Upload size={28} strokeWidth={1.6} />
              <p className={styles.dropTitle}>Drop EPUB, PDF, or folders to add to library</p>
              <p className={styles.dropSub}>Copied into private library storage — safe to delete originals</p>
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
