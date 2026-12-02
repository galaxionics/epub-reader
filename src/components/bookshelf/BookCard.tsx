import { useEffect, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { AlertTriangle, FolderSearch, Trash2 } from 'lucide-react';
import type { BookRecord } from '../../types/library';
import { DefaultCover } from './DefaultCover';
import styles from './BookCard.module.css';

interface BookCardProps {
  book: BookRecord;
  onOpen: (book: BookRecord) => void;
  onRelocate: (book: BookRecord) => void;
  onRemove: (book: BookRecord) => void;
}

export function BookCard({ book, onOpen, onRelocate, onRemove }: BookCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [book.coverPath]);

  const isMissing = book.status === 'missing';
  const pct = Math.round(Math.max(0, Math.min(1, book.progress)) * 100);
  const progressText = book.lastCfi || pct > 0 ? `${pct}%` : 'New';

  const coverSrc =
    book.coverPath && !imgFailed && typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
      ? convertFileSrc(book.coverPath)
      : null;

  return (
    <article className={styles.card}>
      <div style={{ position: 'relative' }}>
        <button
          type="button"
          className={styles.coverButton}
          disabled={isMissing}
          onClick={() => onOpen(book)}
          title={isMissing ? `Missing file: ${book.filePath}` : `Read "${book.title}"`}
        >
          <div className={isMissing ? styles.missingDim : undefined} style={{ width: '100%', height: '100%' }}>
            {coverSrc ? (
              <img
                src={coverSrc}
                alt={book.title}
                className={styles.coverImage}
                loading="lazy"
                onError={() => setImgFailed(true)}
              />
            ) : (
              <DefaultCover title={book.title} author={book.author} format={book.format} />
            )}
          </div>

          {isMissing && (
            <span className={styles.missingBadge}>
              <AlertTriangle size={12} /> Missing
            </span>
          )}

          {pct > 0 && (
            <div className={styles.progressTrack} aria-hidden="true">
              <div className={styles.progressFill} style={{ width: `${pct}%` }} />
            </div>
          )}
        </button>

        {!isMissing && !confirmRemove && (
          <button
            type="button"
            className={styles.quickRemoveBtn}
            onClick={(e) => {
              e.stopPropagation();
              setConfirmRemove(true);
            }}
            title="Remove from bookshelf (keeps original file)"
            aria-label={`Remove ${book.title} from bookshelf`}
          >
            <Trash2 size={13} />
          </button>
        )}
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

      {isMissing && (
        <div className={styles.missingActions}>
          <p className={styles.missingHint}>File moved or missing. Reading progress preserved.</p>
          <div className={styles.actionRow}>
            <button
              type="button"
              className={`${styles.actionBtn} ${styles.primaryBtn}`}
              onClick={() => onRelocate(book)}
            >
              <FolderSearch size={12} /> Relocate
            </button>
            <button
              type="button"
              className={`${styles.actionBtn} ${styles.dangerBtn}`}
              onClick={() => onRemove(book)}
            >
              Remove
            </button>
          </div>
        </div>
      )}

      {!isMissing && confirmRemove && (
        <div className={styles.confirmBox}>
          <p className={styles.confirmHint}>Remove from bookshelf? Original file stays on disk.</p>
          <div className={styles.actionRow}>
            <button
              type="button"
              className={styles.actionBtn}
              onClick={() => setConfirmRemove(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className={`${styles.actionBtn} ${styles.dangerBtn}`}
              onClick={() => {
                setConfirmRemove(false);
                onRemove(book);
              }}
            >
              Remove
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
