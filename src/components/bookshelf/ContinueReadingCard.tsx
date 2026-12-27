import type { CSSProperties } from 'react';
import { memo, useEffect, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { ArrowRight } from 'lucide-react';
import type { BookRecord } from '../../types/library';
import { DefaultCover } from './DefaultCover';
import { pickBookClothColor } from './bookshelfUtils';
import styles from './ContinueReadingCard.module.css';

interface ContinueReadingCardProps {
  book: BookRecord;
  coverTransitionName?: string;
  onOpen: (book: BookRecord) => void;
}

export const ContinueReadingCard = memo(function ContinueReadingCard({
  book,
  coverTransitionName,
  onOpen,
}: ContinueReadingCardProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [book.coverPath]);

  const pct = Math.round(Math.max(0, Math.min(1, book.progress)) * 100);
  const coverSrc =
    book.coverPath && !imgFailed && typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
      ? convertFileSrc(book.coverPath)
      : null;
  const accentCloth = pickBookClothColor(book.title);

  return (
    <section
      className={styles.hero}
      aria-label="Continue Reading"
      onClick={() => onOpen(book)}
    >
      <div
        className={styles.ambientGlow}
        style={{
          background: `radial-gradient(620px circle at 12% 50%, ${accentCloth}, transparent 72%)`,
        }}
        aria-hidden="true"
      />

      <div
        className={styles.coverWrap}
        style={
          coverTransitionName
            ? ({ viewTransitionName: coverTransitionName } as CSSProperties)
            : undefined
        }
      >
        {coverSrc ? (
          <img
            src={coverSrc}
            alt={book.title}
            className={styles.coverImg}
            decoding="async"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <DefaultCover title={book.title} author={book.author} format={book.format} />
        )}
      </div>

      <div className={styles.info}>
        <div className={styles.kickerRow}>
          <span className={styles.kicker}>Continue Reading</span>
          <span className={styles.formatPill}>{book.format.toUpperCase()}</span>
        </div>
        <h2 className={styles.title} title={book.title}>
          {book.title}
        </h2>
        <p className={styles.author} title={book.author || 'Unknown Author'}>
          {book.author || 'Unknown Author'}
        </p>
        <div className={styles.progressRow}>
          <div className={styles.progressTrack} aria-hidden="true">
            <div className={styles.progressFill} style={{ width: `${Math.max(2, pct)}%` }} />
          </div>
          <span className={styles.progressPct}>{pct}%</span>
        </div>
      </div>

      <button
        type="button"
        className={styles.ctaBtn}
        onClick={(e) => {
          e.stopPropagation();
          onOpen(book);
        }}
      >
        <span className={styles.ctaLabel}>Resume</span>
        <ArrowRight size={14} />
      </button>
    </section>
  );
});
