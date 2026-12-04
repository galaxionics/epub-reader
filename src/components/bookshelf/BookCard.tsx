import { memo, useEffect, useRef, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { AnimatePresence, m } from 'motion/react';
import { AlertTriangle, BookOpen, FolderSearch, MoreHorizontal, Trash2 } from 'lucide-react';
import type { BookRecord } from '../../types/library';
import { SPRING_SNAPPY, TWEEN_EXIT } from '../../styles/motion';
import { DefaultCover } from './DefaultCover';
import styles from './BookCard.module.css';

interface BookCardProps {
  book: BookRecord;
  onOpen: (book: BookRecord) => void;
  onRelocate: (book: BookRecord) => void;
  onRemove: (book: BookRecord) => void;
}

export const BookCard = memo(function BookCard({
  book,
  onOpen,
  onRelocate,
  onRemove,
}: BookCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setImgFailed(false);
    setImgLoaded(false);
  }, [book.coverPath]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setConfirmRemove(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setConfirmRemove(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const isMissing = book.status === 'missing';
  const pct = Math.round(Math.max(0, Math.min(1, book.progress)) * 100);
  const progressText = book.lastCfi || pct > 0 ? `${pct}%` : 'New';

  const coverSrc =
    book.coverPath && !imgFailed && typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
      ? convertFileSrc(book.coverPath)
      : null;

  return (
    <article className={`${styles.card} ${menuOpen ? styles.cardMenuOpen : ''}`}>
      <div className={styles.coverStage} ref={menuRef}>
        <button
          type="button"
          className={styles.coverButton}
          disabled={isMissing}
          onClick={() => onOpen(book)}
          title={isMissing ? `Missing file: ${book.filePath}` : `Read "${book.title}"`}
        >
          <div className={`${styles.coverMedia} ${isMissing ? styles.missingDim : ''}`}>
            {coverSrc ? (
              <img
                src={coverSrc}
                alt={book.title}
                className={`${styles.coverImage} ${imgLoaded ? styles.coverImageLoaded : ''}`}
                loading="lazy"
                decoding="async"
                onLoad={() => setImgLoaded(true)}
                onError={() => setImgFailed(true)}
              />
            ) : (
              <DefaultCover title={book.title} author={book.author} format={book.format} />
            )}
          </div>

          {isMissing && (
            <span className={styles.missingBadge}>
              <AlertTriangle size={11} /> Missing
            </span>
          )}

          {pct > 0 && !isMissing && (
            <div className={styles.progressTrack} aria-hidden="true">
              <div className={styles.progressFill} style={{ width: `${pct}%` }} />
            </div>
          )}
        </button>

        <button
          type="button"
          className={`${styles.menuTrigger} ${menuOpen || isMissing ? styles.menuTriggerOpen : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen((prev) => {
              const next = !prev;
              if (!next) setConfirmRemove(false);
              return next;
            });
          }}
          title="Book options"
          aria-label={`Options for ${book.title}`}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
        >
          <MoreHorizontal size={15} />
        </button>

        <AnimatePresence>
          {menuOpen && (
            <m.div
              className={styles.popoverMenu}
              role="menu"
              initial={{ opacity: 0, scale: 0.94, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_SNAPPY }}
              exit={{ opacity: 0, scale: 0.95, y: -3, transition: TWEEN_EXIT }}
              onClick={(e) => e.stopPropagation()}
            >
              {!confirmRemove ? (
                <>
                  {!isMissing && (
                    <button
                      type="button"
                      className={styles.menuItem}
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpen(book);
                      }}
                    >
                      <BookOpen size={13} /> Open Book
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.menuItem}
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onRelocate(book);
                    }}
                  >
                    <FolderSearch size={13} /> Relocate File
                  </button>
                  <button
                    type="button"
                    className={`${styles.menuItem} ${styles.menuItemDanger}`}
                    role="menuitem"
                    onClick={() => setConfirmRemove(true)}
                  >
                    <Trash2 size={13} /> Remove
                  </button>
                </>
              ) : (
                <div className={styles.menuConfirmWrap}>
                  <p className={styles.menuConfirmText}>
                    Remove from library? Deletes the app copy only; original file is untouched.
                  </p>
                  <div className={styles.menuConfirmActions}>
                    <button
                      type="button"
                      className={styles.confirmBtn}
                      onClick={() => setConfirmRemove(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className={`${styles.confirmBtn} ${styles.confirmBtnDanger}`}
                      onClick={() => {
                        setMenuOpen(false);
                        setConfirmRemove(false);
                        onRemove(book);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )}
            </m.div>
          )}
        </AnimatePresence>
      </div>

      <div className={styles.meta}>
        <h3 className={styles.title} title={book.title}>
          {book.title}
        </h3>
        <div className={styles.authorRow}>
          <span className={styles.author} title={book.author || 'Unknown Author'}>
            {book.author || 'Unknown Author'}
          </span>
          <span className={styles.progressLabel}>{progressText}</span>
        </div>
      </div>
    </article>
  );
});
