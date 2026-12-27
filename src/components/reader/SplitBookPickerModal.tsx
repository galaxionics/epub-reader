import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { Search, X } from 'lucide-react';
import type { BookRecord } from '../../types/library';
import { SPRING_SMOOTH, TWEEN_EXIT } from '../../styles/motion';
import styles from './SplitBookPickerModal.module.css';

interface SplitBookPickerModalProps {
  open: boolean;
  books: BookRecord[];
  primaryBookId: string;
  currentSecondaryBookId: string | null;
  onSelect: (book: BookRecord) => void;
  onClose: () => void;
}

export function SplitBookPickerModal({
  open,
  books,
  primaryBookId,
  currentSecondaryBookId,
  onSelect,
  onClose,
}: SplitBookPickerModalProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = books.filter((b) => {
      if (b.status === 'missing') return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q) ||
        b.format.toLowerCase().includes(q)
      );
    });
    // Float primary book (Same-Book Reference) to top
    return [...list].sort((a, b) => {
      if (a.id === primaryBookId) return -1;
      if (b.id === primaryBookId) return 1;
      return 0;
    });
  }, [books, primaryBookId, query]);

  return (
    <AnimatePresence>
      {open && (
        <m.div
          className={styles.overlay}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: 0.14 } }}
          exit={{ opacity: 0, transition: { duration: 0.12 } }}
          onClick={onClose}
        >
          <m.div
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-label="Choose book for split reference pane"
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_SMOOTH }}
            exit={{ opacity: 0, scale: 0.97, y: 6, transition: TWEEN_EXIT }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.header}>
              <h2 className={styles.title}>Open in Split Reference Pane</h2>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={onClose}
                aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>

            <div className={styles.searchWrap}>
              <Search size={13} style={{ opacity: 0.55 }} />
              <input
                ref={inputRef}
                type="text"
                className={styles.searchInput}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search title, author, or EPUB/PDF..."
              />
            </div>

            <div className={styles.list}>
              {filtered.length === 0 ? (
                <div className={styles.empty}>No matching books found.</div>
              ) : (
                filtered.map((book) => {
                  const isPrimary = book.id === primaryBookId;
                  const isSelected = book.id === currentSecondaryBookId;
                  return (
                    <button
                      key={book.id}
                      type="button"
                      className={`${styles.item} ${isSelected ? styles.itemActive : ''}`}
                      onClick={() => {
                        onSelect(book);
                        onClose();
                      }}
                    >
                      <div className={styles.itemMeta}>
                        <span className={styles.itemTitle}>
                          {book.title}
                          {isPrimary ? ' (Same book)' : ''}
                        </span>
                        <span className={styles.itemAuthor}>
                          {book.author || 'Unknown Author'}
                        </span>
                      </div>
                      <span className={styles.badge}>
                        {isPrimary ? 'REF' : book.format}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
}
