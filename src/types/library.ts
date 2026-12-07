export type BookStatus = 'ok' | 'missing';
export type BookFormat = 'epub' | 'pdf';
export type ReadingStatus = 'unread' | 'reading' | 'finished';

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
