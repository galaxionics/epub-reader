import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { AnimatePresence, m } from 'motion/react';
import {
  ArrowUpDown,
  BookOpen,
  FileCheck2,
  FilePlus2,
  FolderOpen,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { ipc, type ShellIntegrationStatus } from '../types/ipc';
import type { BookRecord } from '../types/library';
import { useLibraryStore } from '../stores/useLibraryStore';
import { useAiStore } from '../stores/useAiStore';
import { SPRING_SMOOTH, SPRING_SNAPPY, TWEEN_EXIT, TWEEN_FADE } from '../styles/motion';
import { WindowControls, startWindowDragIfEligible } from '../components/chrome/WindowControls';
import { BookCard } from '../components/bookshelf/BookCard';
import { ContinueReadingCard } from '../components/bookshelf/ContinueReadingCard';
import { EditBookModal } from '../components/bookshelf/EditBookModal';
import { FolderManagerModal } from '../components/bookshelf/FolderManagerModal';
import { ShelfBar } from '../components/bookshelf/ShelfBar';
import {
  type BookshelfFormatFilter,
  type BookshelfSort,
  filterAndSortBooks,
  pickContinueReadingBook,
} from '../components/bookshelf/bookshelfUtils';
import styles from './BookshelfPage.module.css';

interface BookshelfPageProps {
  onOpenBook: (book: BookRecord) => void;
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

export function BookshelfPage({ onOpenBook }: BookshelfPageProps) {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

  const books = useLibraryStore((s) => s.books);
  const folders = useLibraryStore((s) => s.folders);
  const shelves = useLibraryStore((s) => s.shelves);
  const activeShelfFilter = useLibraryStore((s) => s.activeShelfFilter);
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
  const relocateBook = useLibraryStore((s) => s.relocateBook);
  const updateBookInfo = useLibraryStore((s) => s.updateBookInfo);
  const setBookCoverFromFile = useLibraryStore((s) => s.setBookCoverFromFile);
  const clearBookCover = useLibraryStore((s) => s.clearBookCover);
  const setActiveShelfFilter = useLibraryStore((s) => s.setActiveShelfFilter);
  const createShelf = useLibraryStore((s) => s.createShelf);
  const renameShelf = useLibraryStore((s) => s.renameShelf);
  const deleteShelf = useLibraryStore((s) => s.deleteShelf);
  const moveBooksToShelf = useLibraryStore((s) => s.moveBooksToShelf);
  const setFolderModalOpen = useLibraryStore((s) => s.setFolderModalOpen);
  const clearError = useLibraryStore((s) => s.clearError);
  const clearScanSummary = useLibraryStore((s) => s.clearScanSummary);
  const setAiSettingsOpen = useAiStore((s) => s.setSettingsOpen);

  const [draggingOver, setDraggingOver] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<BookshelfFormatFilter>('all');
  const [sortBy, setSortBy] = useState<BookshelfSort>('recent');
  const [shellStatus, setShellStatus] = useState<ShellIntegrationStatus | null>(null);
  const [shellBusy, setShellBusy] = useState(false);
  const [infoToast, setInfoToast] = useState<string | null>(null);
  const [editingBookId, setEditingBookId] = useState<string | null>(null);
  const [pointerDrag, setPointerDrag] = useState<PointerDragState | null>(null);
  const [dragHoverShelfId, setDragHoverShelfId] = useState<string | null>(null);

  const pageRef = useRef<HTMLDivElement | null>(null);
  const scrollSentinelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const suppressOpenUntilRef = useRef<number>(0);
  const activeShelfFilterRef = useRef(activeShelfFilter);
  activeShelfFilterRef.current = activeShelfFilter;

  const editingBook = useMemo(
    () => (editingBookId ? books.find((b) => b.id === editingBookId) ?? null : null),
    [books, editingBookId],
  );

  // Offload sticky header shadow detection from per-frame onScroll to IntersectionObserver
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

  // Auto-dismiss non-error scan summary toast cleanly after 4.5s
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

  // Keyboard shortcuts: `/` or `Ctrl+F` focuses library search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (folderModalOpen || editingBookId) return;
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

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
  }, [folderModalOpen, editingBookId]);

  // Native Tauri window drag-and-drop: receives real local file & directory paths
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
      onOpenBook(book);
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
      filterAndSortBooks(books, deferredSearchQuery, formatFilter, sortBy, activeShelfFilter),
    [books, deferredSearchQuery, formatFilter, sortBy, activeShelfFilter],
  );

  const isFiltered =
    deferredSearchQuery.trim().length > 0 || formatFilter !== 'all' || activeShelfFilter !== 'all';
  const showContinueHero = Boolean(continueBook) && deferredSearchQuery.trim().length === 0 && formatFilter === 'all';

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
          <span className={styles.bookCount}>
            {books.length} {books.length === 1 ? 'book' : 'books'}
          </span>
        </div>

        {books.length > 0 && (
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
              </select>
            </div>
          </div>
        )}

        <div className={styles.actions}>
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
                  ? { color: 'var(--accent)' }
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
        {books.length === 0 && !loading ? (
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

            {showContinueHero && continueBook && (
              <ContinueReadingCard book={continueBook} onOpen={onOpenBook} />
            )}

            {visibleBooks.length === 0 ? (
              <section className={styles.emptyState}>
                <Search size={30} strokeWidth={1.4} className={styles.emptyIcon} />
                <h2 className={styles.emptyTitle}>
                  {isFiltered ? 'No matching books' : 'This folder is empty'}
                </h2>
                <p className={styles.emptyDesc}>
                  {deferredSearchQuery.trim() || formatFilter !== 'all'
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
                        setActiveShelfFilter('all');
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
                  </div>
                )}
                <section className={styles.grid} aria-label="Bookshelf">
                  {visibleBooks.map((book) => (
                    <BookCard
                      key={book.id}
                      book={book}
                      shelves={shelves}
                      isDragging={Boolean(pointerDrag?.active && pointerDrag.book.id === book.id)}
                      onOpen={handleOpenBookCard}
                      onEditInfo={handleEditInfo}
                      onMoveToShelf={handleMoveToShelf}
                      onRelocate={handleRelocateBook}
                      onRemove={handleRemove}
                      onDragStartCandidate={handleDragStartCandidate}
                    />
                  ))}
                </section>
              </>
            )}
          </>
        )}
      </main>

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
