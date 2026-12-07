import type { BookRecord } from '../../types/library';

export type BookshelfFormatFilter = 'all' | 'epub' | 'pdf';
export type BookshelfSort = 'recent' | 'added' | 'title';
export type ShelfFilter = 'all' | 'uncategorized' | (string & {});

export const BOOKCLOTH_PALETTE = [
  '#2A3A4A', // Archival Slate Navy
  '#2A4237', // Deep Pine Cloth
  '#4F2D36', // Muted Oxblood
  '#594533', // Warm Umber
  '#323742', // Obsidian Charcoal
  '#353857', // Classic Indigo
] as const;

export const SHELF_COLOR_PALETTE = [
  '#64748B', // Slate
  '#2563EB', // Cobalt
  '#059669', // Sage
  '#D97706', // Amber
  '#DC2626', // Crimson
  '#7C3AED', // Violet
] as const;

export function pickBookClothColor(title: string): string {
  const input = title || 'BOOK';
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  }
  return BOOKCLOTH_PALETTE[hash % BOOKCLOTH_PALETTE.length];
}

export function matchesShelfFilter(book: BookRecord, shelfFilter: ShelfFilter = 'all'): boolean {
  if (!shelfFilter || shelfFilter === 'all') return true;
  if (shelfFilter === 'uncategorized') return !book.shelfId;
  return book.shelfId === shelfFilter;
}

/**
 * Selects the single most recently opened available book for the
 * compact "Continue Reading" hero strip.
 */
export function pickContinueReadingBook(
  books: BookRecord[],
  shelfFilter: ShelfFilter = 'all',
): BookRecord | null {
  let best: BookRecord | null = null;
  for (const book of books) {
    if (book.status === 'missing') continue;
    if (!matchesShelfFilter(book, shelfFilter)) continue;
    const hasActivity = book.lastOpenedAt !== null || book.progress > 0 || Boolean(book.lastCfi);
    if (!hasActivity) continue;
    if (!best) {
      best = book;
      continue;
    }
    const bookTs = book.lastOpenedAt ?? 0;
    const bestTs = best.lastOpenedAt ?? 0;
    if (bookTs > bestTs || (bookTs === bestTs && book.progress > best.progress)) {
      best = book;
    }
  }
  return best;
}

/**
 * Pure search, shelf-filter, format-filter, and deterministic sort for the bookshelf grid.
 */
export function filterAndSortBooks(
  books: BookRecord[],
  query: string,
  format: BookshelfFormatFilter,
  sort: BookshelfSort,
  shelfFilter: ShelfFilter = 'all',
): BookRecord[] {
  const normalizedQuery = query.trim().toLowerCase();

  const filtered = books.filter((book) => {
    if (!matchesShelfFilter(book, shelfFilter)) {
      return false;
    }
    if (format !== 'all' && book.format !== format) {
      return false;
    }
    if (!normalizedQuery) return true;
    const titleMatch = book.title.toLowerCase().includes(normalizedQuery);
    const authorMatch = (book.author || '').toLowerCase().includes(normalizedQuery);
    return titleMatch || authorMatch;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (sort === 'title') {
      return a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });
    }
    if (sort === 'added') {
      return b.addedAt - a.addedAt || a.title.localeCompare(b.title);
    }
    // 'recent': recently opened first, then recently added
    const aOpened = a.lastOpenedAt ?? 0;
    const bOpened = b.lastOpenedAt ?? 0;
    if (bOpened !== aOpened) return bOpened - aOpened;
    return b.addedAt - a.addedAt;
  });

  return sorted;
}
