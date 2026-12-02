export type BookStatus = 'ok' | 'missing';
export type BookFormat = 'epub' | 'pdf';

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
