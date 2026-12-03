import type { BookFormat } from '../../types/library';
import { pickBookClothColor } from './bookshelfUtils';
import styles from './DefaultCover.module.css';

interface DefaultCoverProps {
  title: string;
  author: string;
  format?: BookFormat;
}

export function DefaultCover({ title, author, format }: DefaultCoverProps) {
  const backgroundColor = pickBookClothColor(title);

  return (
    <div className={styles.cover} style={{ backgroundColor }}>
      <span className={styles.clothSheen} aria-hidden="true" />
      <span className={styles.spine} aria-hidden="true" />
      <div className={styles.topSection}>
        <div className={styles.headerRow}>
          <div className={styles.headerRule} aria-hidden="true" />
          {format && <span className={styles.formatTag}>{format.toUpperCase()}</span>}
        </div>
        <p className={styles.title}>{title}</p>
      </div>
      {author && <p className={styles.author}>{author}</p>}
    </div>
  );
}
