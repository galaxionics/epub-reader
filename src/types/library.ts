export type BookStatus = 'ok' | 'missing';
export type BookFormat = 'epub' | 'pdf';
export type ReadingStatus = 'unread' | 'reading' | 'finished';

export interface TagRecord {
  id: string;
  name: string;
  color: string;
  createdAt: number;
  updatedAt: number;
}

export interface BookRecord {
  id: string;
  format: BookFormat;
  filePath: string;
  title: string;
  author: string;
  coverPath: string | null;
  status: BookStatus;
  lastCfi: string | null;
  progress: number;
  addedAt: number;
  lastOpenedAt: number | null;
  shelfId: string | null;
  metadataEdited: boolean;
  readingStatus: ReadingStatus;
  totalReadingSeconds: number;
  tags?: TagRecord[];
}

export interface GlobalAnnotationFilter {
  query?: string;
  bookId?: string;
  shelfId?: string;
  tagId?: string;
  kind?: 'bookmark' | 'highlight' | 'snapshot';
  color?: 'amber' | 'sage' | 'sky' | 'rose';
  limit?: number;
}

export interface GlobalAnnotationItem {
  id: string;
  bookId: string;
  kind: 'bookmark' | 'highlight' | 'snapshot';
  anchor: string;
  pageNumber: number | null;
  chapterLabel: string;
  quote: string;
  note: string;
  color: 'amber' | 'sage' | 'sky' | 'rose';
  rectsJson: string | null;
  imagePath?: string | null;
  createdAt: number;
  updatedAt: number;
  bookTitle: string;
  bookAuthor: string;
  bookFormat: BookFormat;
  bookCoverPath: string | null;
  bookShelfId: string | null;
}

export type AiLookupSelectionKind = 'word' | 'phrase' | 'sentence' | 'summary';
export type AiLookupKindGroup = 'vocab' | 'sentence' | 'explain' | 'summary' | 'all';
export type AiLookupSortBy = 'recent' | 'frequent' | 'alpha' | 'due';
export type VocabSrsRating = 'again' | 'good' | 'easy';

export interface AiLookupFilter {
  query?: string;
  bookId?: string;
  shelfId?: string;
  tagId?: string;
  kindGroup?: AiLookupKindGroup;
  starredOnly?: boolean;
  dueOnly?: boolean;
  sortBy?: AiLookupSortBy;
  limit?: number;
}

export interface GlobalAiLookupItem {
  cacheKey: string;
  bookId: string;
  mode: string;
  selectionKind: AiLookupSelectionKind;
  selectedText: string;
  responseText: string;
  contextText: string;
  anchor: string;
  pageNumber: number | null;
  chapterLabel: string;
  lookupCount: number;
  starred: boolean;
  createdAt: number;
  lastAccessedAt: number;
  srsRepetitions?: number;
  srsIntervalDays?: number;
  srsEaseFactor?: number;
  srsDueAt?: number;
  srsLastReviewedAt?: number;
  bookTitle: string;
  bookAuthor: string;
  bookFormat: BookFormat;
  bookCoverPath: string | null;
  bookShelfId: string | null;
}

export interface VocabReviewResult {
  cacheKey: string;
  srsRepetitions: number;
  srsIntervalDays: number;
  srsEaseFactor: number;
  srsDueAt: number;
  srsLastReviewedAt: number;
}

export interface BackupManifest {
  formatVersion: number;
  appVersion: string;
  tier: 'lightweight' | 'full';
  createdAt: number;
  includesApiKeys: boolean;
  booksCount: number;
  annotationsCount: number;
  vocabCount: number;
  tagsCount: number;
  shelvesCount: number;
  hasLibraryFiles: boolean;
  coversCount: number;
  snippetsCount: number;
}

export interface RestoreSummary {
  mode: 'merge' | 'replace';
  booksRestored: number;
  annotationsRestored: number;
  vocabRestored: number;
  tagsRestored: number;
  shelvesRestored: number;
  filesCopied: number;
  backupDbPath: string | null;
}

export interface ReadingDailyPoint {
  date: string;
  secondsRead: number;
  sessionsCount: number;
}

export interface BookReadingRankItem {
  bookId: string;
  title: string;
  author: string;
  format: BookFormat;
  coverPath: string | null;
  progress: number;
  readingStatus: ReadingStatus;
  totalReadingSeconds: number;
  lastOpenedAt: number | null;
}

export interface ReadingStatsSummary {
  totalSeconds: number;
  todaySeconds: number;
  currentStreakDays: number;
  longestStreakDays: number;
  activeDaysCount: number;
  finishedBooksCount: number;
  totalBooksCount: number;
  dailyGoalMinutes: number;
  dailyPoints: ReadingDailyPoint[];
  topBooks: BookReadingRankItem[];
}

export interface MarkdownBundleEntry {
  fileName: string;
  content: string;
}

export interface ShelfRecord {
  id: string;
  name: string;
  color: string;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface BookInfoPatch {
  title?: string;
  author?: string;
  shelfId?: string | null;
  readingStatus?: ReadingStatus;
  resetProgress?: boolean;
}

export interface WatchedFolder {
  id: string;
  path: string;
  addedAt: number;
  lastScannedAt: number | null;
}

export interface ScanSummary {
  added: number;
  updated: number;
  markedMissing: number;
  total: number;
}

export interface ImportDroppedSummary {
  books: BookRecord[];
  importedCount: number;
  skippedCount: number;
}
