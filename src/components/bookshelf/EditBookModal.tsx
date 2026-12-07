import { useEffect, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { AnimatePresence, m } from 'motion/react';
import { ImagePlus, RotateCcw, Trash2, X } from 'lucide-react';
import type { BookInfoPatch, BookRecord, ReadingStatus, ShelfRecord } from '../../types/library';
import { SPRING_SMOOTH, TWEEN_EXIT, TWEEN_FADE } from '../../styles/motion';
import { DefaultCover } from './DefaultCover';
import styles from './EditBookModal.module.css';

interface EditBookModalProps {
  book: BookRecord | null;
  shelves: ShelfRecord[];
  onSaveInfo: (bookId: string, patch: BookInfoPatch) => Promise<BookRecord | null>;
  onReplaceCover: (bookId: string, imagePath: string) => Promise<BookRecord | null>;
  onClearCover: (bookId: string) => Promise<BookRecord | null>;
  onClose: () => void;
}

const STATUS_OPTIONS: Array<{ id: ReadingStatus; label: string }> = [
  { id: 'unread', label: 'Unread' },
  { id: 'reading', label: 'Reading' },
  { id: 'finished', label: 'Finished' },
];

export function EditBookModal({
  book,
  shelves,
  onSaveInfo,
  onReplaceCover,
  onClearCover,
  onClose,
}: EditBookModalProps) {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [shelfId, setShelfId] = useState('');
  const [readingStatus, setReadingStatus] = useState<ReadingStatus>('unread');
  const [confirmReset, setConfirmReset] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!book) return;
    setTitle(book.title);
    setAuthor(book.author);
    setShelfId(book.shelfId ?? '');
    setReadingStatus(book.readingStatus ?? 'unread');
    setConfirmReset(false);
    setImgFailed(false);
  }, [book?.id]);

  useEffect(() => {
    setImgFailed(false);
  }, [book?.coverPath]);

  useEffect(() => {
    if (!book) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [book, onClose]);

  const coverSrc =
    book?.coverPath &&
    !imgFailed &&
    typeof window !== 'undefined' &&
    '__TAURI_INTERNALS__' in window
      ? convertFileSrc(book.coverPath)
      : null;

  const handlePickCover = async () => {
    if (!book || busy) return;
    const selected = await openDialog({
      multiple: false,
      title: `Select Cover for "${book.title}"`,
      filters: [{ name: 'Images (JPG, PNG, WebP)', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
    });
    if (typeof selected !== 'string' || !selected.trim()) return;
    setBusy(true);
    try {
      await onReplaceCover(book.id, selected);
    } finally {
      setBusy(false);
    }
  };

  const handleClearCover = async () => {
    if (!book || busy) return;
    setBusy(true);
    try {
      await onClearCover(book.id);
    } finally {
      setBusy(false);
    }
  };

  const handleResetProgress = async () => {
    if (!book || busy) return;
    setBusy(true);
    try {
      const updated = await onSaveInfo(book.id, { resetProgress: true });
      if (updated) {
        setReadingStatus('unread');
        setConfirmReset(false);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    if (!book || busy || !title.trim()) return;
    setBusy(true);
    try {
      const updated = await onSaveInfo(book.id, {
        title: title.trim(),
        author: author.trim(),
        shelfId: shelfId || null,
        readingStatus,
      });
      if (updated) {
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const pct = book ? Math.round(Math.max(0, Math.min(1, book.progress)) * 100) : 0;

  return (
    <AnimatePresence>
      {book && (
        <m.div
          className={styles.backdrop}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: TWEEN_FADE }}
          exit={{ opacity: 0, transition: TWEEN_EXIT }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-book-title"
        >
          <m.div
            className={styles.modal}
            initial={{ opacity: 0, scale: 0.95, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_SMOOTH }}
            exit={{ opacity: 0, scale: 0.96, y: 6, transition: TWEEN_EXIT }}
          >
            <header className={styles.header}>
              <h2 id="edit-book-title" className={styles.title}>
                Edit Book Info
              </h2>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={onClose}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </header>

            <div className={styles.body}>
              <div className={styles.coverCol}>
                <div className={styles.coverPreview}>
                  {coverSrc ? (
                    <img
                      src={coverSrc}
                      alt={title || book.title}
                      className={styles.coverImg}
                      onError={() => setImgFailed(true)}
                    />
                  ) : (
                    <DefaultCover
                      title={title || book.title}
                      author={author}
                      format={book.format}
                    />
                  )}
                </div>
                <button
                  type="button"
                  className={styles.coverBtn}
                  disabled={busy}
                  onClick={() => void handlePickCover()}
                >
                  <ImagePlus size={13} />
                  <span>Replace Cover</span>
                </button>
                {book.coverPath && (
                  <button
                    type="button"
                    className={`${styles.coverBtn} ${styles.coverBtnDanger}`}
                    disabled={busy}
                    onClick={() => void handleClearCover()}
                  >
                    <Trash2 size={13} />
                    <span>Remove Cover</span>
                  </button>
                )}
              </div>

              <div className={styles.formCol}>
                <label className={styles.field}>
                  <span className={styles.label}>Title</span>
                  <input
                    type="text"
                    className={styles.input}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSave();
                      }
                    }}
                  />
                </label>

                <label className={styles.field}>
                  <span className={styles.label}>Author</span>
                  <input
                    type="text"
                    className={styles.input}
                    value={author}
                    placeholder="Unknown Author"
                    onChange={(e) => setAuthor(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSave();
                      }
                    }}
                  />
                </label>

                <label className={styles.field}>
                  <span className={styles.label}>Folder</span>
                  <select
                    className={styles.select}
                    value={shelfId}
                    onChange={(e) => setShelfId(e.target.value)}
                  >
                    <option value="">Uncategorized</option>
                    {shelves.map((shelf) => (
                      <option key={shelf.id} value={shelf.id}>
                        {shelf.name}
                      </option>
                    ))}
                  </select>
                </label>

                <div className={styles.field}>
                  <span className={styles.label}>Reading Status</span>
                  <div className={styles.statusRow} role="radiogroup" aria-label="Reading status">
                    {STATUS_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={readingStatus === opt.id}
                        className={`${styles.statusBtn} ${
                          readingStatus === opt.id ? styles.statusBtnActive : ''
                        }`}
                        onClick={() => setReadingStatus(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className={styles.resetRow}>
                  <span className={styles.progressHint}>Current progress: {pct}%</span>
                  {!confirmReset ? (
                    <button
                      type="button"
                      className={styles.resetBtn}
                      disabled={busy || (pct === 0 && !book.lastCfi)}
                      onClick={() => setConfirmReset(true)}
                    >
                      <RotateCcw size={12} />
                      <span>Reset Progress</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={styles.resetBtn}
                      disabled={busy}
                      onClick={() => void handleResetProgress()}
                    >
                      Confirm Reset?
                    </button>
                  )}
                </div>
              </div>
            </div>

            <footer className={styles.footer}>
              <p className={styles.footnote}>
                Changes are stored in the library index only — original book files stay untouched.
              </p>
              <div className={styles.footerActions}>
                <button type="button" className={styles.cancelBtn} onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.saveBtn}
                  disabled={busy || !title.trim()}
                  onClick={() => void handleSave()}
                >
                  Save
                </button>
              </div>
            </footer>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
}
