import { memo, useEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { ChevronDown, ChevronUp, ListFilter, Search, X } from 'lucide-react';
import { SPRING_SNAPPY, TWEEN_EXIT } from '../../styles/motion';
import styles from './PdfSearchBar.module.css';

export interface SearchBarMatchItem {
  id: string;
  pageNumber?: number;
  locationLabel?: string;
  snippetBefore: string;
  snippetMatch: string;
  snippetAfter: string;
}

interface PdfSearchBarProps {
  open: boolean;
  query: string;
  searching: boolean;
  indexProgress: number; // 0..1
  matches: SearchBarMatchItem[];
  activeIndex: number;
  placeholder?: string;
  onQueryChange: (query: string) => void;
  onNext: () => void;
  onPrev: () => void;
  onSelectMatch: (index: number) => void;
  onClose: () => void;
}

export const PdfSearchBar = memo(function PdfSearchBar({
  open,
  query,
  searching,
  indexProgress,
  matches,
  activeIndex,
  placeholder = 'Find in book...',
  onQueryChange,
  onNext,
  onPrev,
  onSelectMatch,
  onClose,
}: PdfSearchBarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [listExpanded, setListExpanded] = useState(false);

  useEffect(() => {
    if (!open) {
      setListExpanded(false);
      return;
    }
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(raf);
  }, [open]);

  const hasQuery = query.trim().length > 0;
  const countLabel = !hasQuery
    ? ''
    : searching && matches.length === 0
      ? 'Scanning…'
      : matches.length === 0
        ? '0 / 0'
        : `${activeIndex + 1} / ${matches.length}`;

  return (
    <AnimatePresence>
      {open && (
        <m.div
          className={styles.container}
          role="search"
          aria-label="Search inside PDF"
          initial={{ opacity: 0, y: -10, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SNAPPY }}
          exit={{ opacity: 0, y: -8, scale: 0.96, transition: TWEEN_EXIT }}
        >
          <div className={styles.barRow}>
            <div className={styles.inputWrap}>
              <Search size={13} className={styles.searchIcon} aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                className={styles.input}
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    onClose();
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    if (e.shiftKey) {
                      onPrev();
                    } else {
                      onNext();
                    }
                  }
                }}
                placeholder={placeholder}
                aria-label={placeholder}
              />
              {query && (
                <button
                  type="button"
                  className={styles.clearBtn}
                  onClick={() => onQueryChange('')}
                  aria-label="Clear search query"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {countLabel && <span className={styles.countText}>{countLabel}</span>}

            <button
              type="button"
              className={styles.navBtn}
              disabled={matches.length === 0}
              onClick={onPrev}
              title="Previous Match (Shift+Enter)"
              aria-label="Previous Match"
            >
              <ChevronUp size={15} />
            </button>
            <button
              type="button"
              className={styles.navBtn}
              disabled={matches.length === 0}
              onClick={onNext}
              title="Next Match (Enter)"
              aria-label="Next Match"
            >
              <ChevronDown size={15} />
            </button>
            <button
              type="button"
              className={`${styles.navBtn} ${listExpanded ? styles.navBtnActive : ''}`}
              disabled={matches.length === 0}
              onClick={() => setListExpanded((v) => !v)}
              title="Toggle Match List"
              aria-label="Toggle Match List"
              aria-expanded={listExpanded}
            >
              <ListFilter size={14} />
            </button>
            <button
              type="button"
              className={styles.navBtn}
              onClick={onClose}
              title="Close Search (Esc)"
              aria-label="Close Search"
            >
              <X size={15} />
            </button>
          </div>

          {searching && indexProgress < 1 && (
            <div className={styles.progressTrack} aria-hidden="true">
              <div
                className={styles.progressFill}
                style={{ transform: `scaleX(${Math.max(0.05, indexProgress).toFixed(3)})` }}
              />
            </div>
          )}

          {listExpanded && matches.length > 0 && (
            <div className={styles.resultsList} role="listbox" aria-label="Search matches">
              {matches.slice(0, 200).map((match, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={match.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    className={`${styles.resultItem} ${isActive ? styles.resultItemActive : ''}`}
                    onClick={() => onSelectMatch(idx)}
                  >
                    <span className={styles.resultPage}>
                      {match.locationLabel ?? `Page ${match.pageNumber ?? ''}`}
                    </span>
                    <span className={styles.resultSnippet}>
                      {match.snippetBefore}
                      <mark className={styles.resultHighlight}>{match.snippetMatch}</mark>
                      {match.snippetAfter}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </m.div>
      )}
    </AnimatePresence>
  );
});
