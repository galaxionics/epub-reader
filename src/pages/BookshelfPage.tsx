import { useEffect, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { BookOpen, FolderOpen, Plus, RefreshCw, Upload, X } from 'lucide-react';
import type { BookRecord } from '../types/library';
import { useLibraryStore } from '../stores/useLibraryStore';
import { BookCard } from '../components/bookshelf/BookCard';
import { FolderManagerModal } from '../components/bookshelf/FolderManagerModal';
import styles from './BookshelfPage.module.css';

interface BookshelfPageProps {
  onOpenBook: (book: BookRecord) => void;
}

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

  const [draggingOver, setDraggingOver] = useState(false);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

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

  const handleAddBooks = async () => {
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
  };

  const handleRelocate = async (book: BookRecord) => {
    const selected = await openDialog({
      multiple: false,
      title: `Relocate "${book.title}"`,
      filters: [{ name: 'Books (EPUB, PDF)', extensions: ['epub', 'pdf'] }],
    });
    if (typeof selected === 'string' && selected.trim()) {
      await relocateBook(book.id, selected);
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <h1 className={styles.brandTitle}>
            <BookOpen size={19} strokeWidth={1.75} />
            Library
          </h1>
          <span className={styles.bookCount}>
            {books.length} {books.length === 1 ? 'book' : 'books'}
          </span>
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className={`${styles.toolbarBtn} ${styles.primaryToolbarBtn}`}
            disabled={!isTauri || scanning}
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
            <FolderOpen size={15} />
            Folders
            {folders.length > 0 && <span className={styles.badgeCount}>{folders.length}</span>}
          </button>

          <button
            type="button"
            className={styles.toolbarBtn}
            disabled={!isTauri || scanning}
            onClick={() => void refreshLibrary()}
            title="Scan watched folders and verify book paths"
          >
            <RefreshCw size={14} className={scanning ? styles.spin : undefined} />
            Refresh
          </button>
        </div>
      </header>

      <main className={styles.content}>
        {error && (
          <div className={`${styles.banner} ${styles.bannerError}`} role="alert">
            <span>{error}</span>
            <button type="button" className={styles.dismissBtn} onClick={clearError} aria-label="Dismiss">
              <X size={15} />
            </button>
          </div>
        )}

        {lastScanSummary && (
          <div className={styles.banner}>
            <span>
              Library refreshed · {lastScanSummary.added} added · {lastScanSummary.updated} updated
              {lastScanSummary.markedMissing > 0 ? ` · ${lastScanSummary.markedMissing} missing` : ''}
            </span>
            <button
              type="button"
              className={styles.dismissBtn}
              onClick={clearScanSummary}
              aria-label="Dismiss"
            >
              <X size={15} />
            </button>
          </div>
        )}

        {books.length === 0 && !loading ? (
          <section className={styles.emptyState}>
            <BookOpen size={36} strokeWidth={1.3} className={styles.emptyIcon} />
            <h2 className={styles.emptyTitle}>Your bookshelf is empty</h2>
            <p className={styles.emptyDesc}>
              Drop <code>.epub</code> or <code>.pdf</code> files anywhere in this window, pick
              individual books, or link local folders. Original files are never copied or modified.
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
          <section className={styles.grid} aria-label="Bookshelf">
            {books.map((book) => (
              <BookCard
                key={book.id}
                book={book}
                onOpen={onOpenBook}
                onRelocate={(b) => void handleRelocate(b)}
                onRemove={(b) => void removeBook(b.id)}
              />
            ))}
          </section>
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

      {draggingOver && (
        <div className={styles.dropOverlay} aria-hidden="true">
          <div className={styles.dropCard}>
            <Upload size={28} strokeWidth={1.6} />
            <p className={styles.dropTitle}>Drop EPUB or PDF files to add to library</p>
            <p className={styles.dropSub}>Indexed in place — zero copy, non-destructive</p>
          </div>
        </div>
      )}
    </div>
  );
}
