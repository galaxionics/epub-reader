import { invoke } from '@tauri-apps/api/core';
import type { BookRecord, ScanSummary, WatchedFolder } from './library';
import type { ReaderSettings, ReaderSettingsPatch } from './reader';

export interface IpcError {
  code: string;
  message: string;
}

export function isIpcError(err: unknown): err is IpcError {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    'message' in err &&
    typeof (err as IpcError).code === 'string' &&
    typeof (err as IpcError).message === 'string'
  );
}

export const ipc = {
  listBooks(): Promise<BookRecord[]> {
    return invoke<BookRecord[]>('list_books');
  },

  addWatchedFolder(path: string): Promise<WatchedFolder> {
    return invoke<WatchedFolder>('add_watched_folder', { path });
  },

  removeWatchedFolder(id: string): Promise<void> {
    return invoke<void>('remove_watched_folder', { id });
  },

  listWatchedFolders(): Promise<WatchedFolder[]> {
    return invoke<WatchedFolder[]>('list_watched_folders');
  },

  scanLibrary(): Promise<ScanSummary> {
    return invoke<ScanSummary>('scan_library');
  },

  addBookFiles(paths: string[]): Promise<BookRecord[]> {
    return invoke<BookRecord[]>('add_book_files', { paths });
  },

  removeBook(bookId: string): Promise<void> {
    return invoke<void>('remove_book', { bookId });
  },

  relocateBook(bookId: string, newPath: string): Promise<BookRecord> {
    return invoke<BookRecord>('relocate_book', { bookId, newPath });
  },

  readEpubBytes(bookId: string): Promise<ArrayBuffer> {
    return invoke<ArrayBuffer>('read_epub_bytes', { bookId });
  },

  readBookBytes(bookId: string): Promise<ArrayBuffer> {
    return invoke<ArrayBuffer>('read_book_bytes', { bookId });
  },

  getBookFileSize(bookId: string): Promise<number> {
    return invoke<number>('get_book_file_size', { bookId });
  },

  readBookRange(bookId: string, offset: number, length: number): Promise<ArrayBuffer> {
    return invoke<ArrayBuffer>('read_book_range', { bookId, offset, length });
  },

  saveBookCover(bookId: string, bytes: Uint8Array, ext = 'jpg'): Promise<string> {
    return invoke<string>('save_book_cover', {
      bookId,
      bytes: Array.from(bytes),
      ext,
    });
  },

  saveReadingProgress(bookId: string, cfi: string, progress: number): Promise<void> {
    return invoke<void>('save_reading_progress', { bookId, cfi, progress });
  },

  getSettings(scope?: string): Promise<ReaderSettings> {
    return invoke<ReaderSettings>('get_settings', { scope });
  },

  updateSettings(patch: ReaderSettingsPatch): Promise<ReaderSettings> {
    return invoke<ReaderSettings>('update_settings', { patch });
  },

  resetSettings(scope?: string): Promise<ReaderSettings> {
    return invoke<ReaderSettings>('reset_settings', { scope });
  },
};
