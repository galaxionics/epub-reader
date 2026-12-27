import { memo } from 'react';
import type { RunningChromeMode } from '../../types/reader';
import { formatTimeLeftLabel } from './ReadingScrubber';
import styles from './RunningHeaderFooter.module.css';

interface RunningHeaderFooterProps {
  mode: RunningChromeMode;
  visible: boolean;
  bookTitle: string;
  chapterTitle: string | null;
  pageLabel: string | null;
  progressPercent: number;
  sectionTimeLeftMin?: number | null;
}

/**
 * Quiet, print-inspired running header & footer visible when `mode === 'book'`.
 * Sits softly in the top/bottom margins without ever overlapping reading text.
 */
export const RunningHeaderFooter = memo(function RunningHeaderFooter({
  mode,
  visible,
  bookTitle,
  chapterTitle,
  pageLabel,
  progressPercent,
  sectionTimeLeftMin,
}: RunningHeaderFooterProps) {
  if (!visible || mode !== 'book') return null;
  const timeText = formatTimeLeftLabel(sectionTimeLeftMin);
  const rightFooter = pageLabel ? `${pageLabel} · ${progressPercent}%` : `${progressPercent}%`;

  return (
    <>
      <div className={styles.header} aria-hidden="true">
        <span className={styles.left}>{bookTitle}</span>
        <span className={styles.right}>{chapterTitle || ''}</span>
      </div>
      <div className={styles.footer} aria-hidden="true">
        <span className={styles.left}>{timeText || chapterTitle || ''}</span>
        <span className={styles.right}>{rightFooter}</span>
      </div>
    </>
  );
});
