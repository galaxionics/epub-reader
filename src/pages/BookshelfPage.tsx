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
import { FolderManagerModal } from '../components/bookshelf/FolderManagerModal';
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

const FORMAT_TABS: Array<{ id: BookshelfFormatFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'epub', label: 'EPUB' },
  { id: 'pdf', label: 'PDF' },
];

export function BookshelfPage({ onOpenBook }: BookshelfPageProps) {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

  const books = useLibraryStore((s) => s.books);
  const folders = useLibraryStore((s) => s.folders);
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
  const removeBook = useLibraryStore((s) => s.removeBook);
  const relocateBook = useLibraryStore((s) => s.relocateBook);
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
  const [shellToast, setShellToast] = useState<string | null>(null);

  const pageRef = useRef<HTMLDivElement | null>(null);
  const scrollSentinelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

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
    if (!shellToast) return;
    const timer = setTimeout(() => setShellToast(null), 4000);
    return () => clearTimeout(timer);
  }, [shellToast]);

  const handleToggleShellIntegration = useCallback(async () => {
    if (!isTauri || shellBusy) return;
    setShellBusy(true);
    try {
      const currentlyActive = Boolean(
        shellStatus?.registered && shellStatus?.pointsToCurrentExe,
      );
      const next = await ipc.setShellIntegration(!currentlyActive);
      setShellStatus(next);
      setShellToast(
        next.registered
          ? 'Windows right-click menu enabled for PDF & EPUB'
          : 'Windows right-click menu removed',
      );
    } catch (err) {
      setShellToast(`Failed to update Windows right-click menu: ${String(err)}`);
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

  // Keyboard shortcuts: `/` or `Ctrl+F` focuses library search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (folderModalOpen) return;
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
  }, [folderModalOpen]);

  // Native Tauri window drag-and-drop: receives real local file paths (zero-copy)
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
          const bookPaths = payload.paths.filter((p) => {
            const lower = p.toLowerCase();
            return lower.endsWith('.epub') || lower.endsWith('.pdf');
          });
          if (bookPaths.length > 0) {
            void importBookFiles(bookPaths);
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
  }, [isTauri, importBookFiles]);

  const handleAddBooks = useCallback(async () => {
    const selected = await openDialog({
      multiple: true,
      title: 'Import Books (EPUB / PDF)',
      filters: [{ name: 'Books (EPUB, PDF)', extensions: ['epub', 'pdf'] }],
    });
    if (!selected) return;
    const paths = Array.isArray(selected) ? selected : [selected];
    if (paths.length > 0) {
      await importBookFiles(paths);
    }
  }, [importBookFiles]);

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

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const continueBook = useMemo(() => pickContinueReadingBook(books), [books]);
  const visibleBooks = useMemo(
    () => filterAndSortBooks(books, deferredSearchQuery, formatFilter, sortBy),
    [books, deferredSearchQuery, formatFilter, sortBy],
  );

  const isFiltered = deferredSearchQuery.trim().length > 0 || formatFilter !== 'all';
  const showContinueHero = Boolean(continueBook) && !isFiltered;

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
              Drop <code>.epub</code> or <code>.pdf</code> files anywhere in this window, pick
              individual books, or link local folders. Books are copied verbatim into app library
              storage so deleting original files will not affect reading.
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
            {showContinueHero && continueBook && (
              <ContinueReadingCard book={continueBook} onOpen={onOpenBook} />
            )}

            {visibleBooks.length === 0 ? (
              <section className={styles.emptyState}>
                <Search size={30} strokeWidth={1.4} className={styles.emptyIcon} />
                <h2 className={styles.emptyTitle}>No matching books</h2>
                <p className={styles.emptyDesc}>
                  Try another keyword or reset the format filter to view all {books.length} books.
                </p>
                <div className={styles.emptyActions}>
                  <button
                    type="button"
                    className={styles.toolbarBtn}
                    onClick={() => {
                      setSearchQuery('');
                      setFormatFilter('all');
                    }}
                  >
                    Clear Filters
                  </button>
                </div>
              </section>
            ) : (
              <>
                {showContinueHero && (
                  <div className={styles.sectionHeader}>
                    <h2 className={styles.sectionTitle}>All Books</h2>
                  </div>
                )}
                <section className={styles.grid} aria-label="Bookshelf">
                  {visibleBooks.map((book) => (
                    <BookCard
                      key={book.id}
                      book={book}
                      onOpen={onOpenBook}
                      onRelocate={handleRelocateBook}
                      onRemove={handleRemove}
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

          {shellToast && (
            <m.div
              key="shell-integration-toast"
              className={styles.toast}
              role="status"
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SMOOTH }}
              exit={{ opacity: 0, y: 8, scale: 0.96, transition: TWEEN_EXIT }}
            >
              <span>{shellToast}</span>
              <button
                type="button"
                className={styles.dismissBtn}
                onClick={() => setShellToast(null)}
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
              <p className={styles.dropTitle}>Drop EPUB or PDF files to add to library</p>
              <p className={styles.dropSub}>Copied into private library storage — safe to delete originals</p>
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
