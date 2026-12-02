import type { BookFormat } from '../../types/library';
import styles from './DefaultCover.module.css';

const BOOKCLOTH_PALETTE = [
  '#2C3E50', // Slate Navy
  '#2E473B', // Deep Forest
  '#4E2E35', // Muted Burgundy
  '#5A4634', // Warm Umber
  '#353A44', // Charcoal Cloth
  '#363856', // Classic Indigo
];

function pickCoverColor(title: string): string {
  let hash = 0;
  for (let i = 0; i < title.length; i++) {
    hash = (hash * 31 + title.charCodeAt(i)) >>> 0;
  }
  return BOOKCLOTH_PALETTE[hash % BOOKCLOTH_PALETTE.length];
}

interface DefaultCoverProps {
  title: string;
  author: string;
  format?: BookFormat;
}

export function DefaultCover({ title, author, format }: DefaultCoverProps) {
  const backgroundColor = pickCoverColor(title || 'BOOK');

  return (
    <div className={styles.cover} style={{ backgroundColor }}>
      <span className={styles.spine} aria-hidden="true" />
      <div>
        <div className={styles.headerRow}>
          <div className={styles.headerRule} aria-hidden="true" />
          {format === 'pdf' && <span className={styles.formatTag}>PDF</span>}
        </div>
        <p className={styles.title}>{title}</p>
      </div>
      {author && <p className={styles.author}>{author}</p>}
    </div>
  );
}
