import { invoke } from '@tauri-apps/api/core';
import type {
  AiLookupFilter,
  BackupManifest,
  BookInfoPatch,
  BookRecord,
  GlobalAiLookupItem,
  GlobalAnnotationFilter,
  GlobalAnnotationItem,
  ImportDroppedSummary,
  MarkdownBundleEntry,
  ReadingStatus,
  ReadingStatsSummary,
  RestoreSummary,
  ScanSummary,
  ShelfRecord,
  TagRecord,
  VocabReviewResult,
  VocabSrsRating,
  WatchedFolder,
} from './library';
import type {
  AnnotationPatch,
  AnnotationRecord,
  NewAnnotationInput,
} from '../engine/annotations';
import type { ReaderSettings, ReaderSettingsPatch } from './reader';

export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  targetLang: string;
  thinkingMode: boolean;
  autoTranslate: boolean;
  visionBaseUrl?: string;
  visionApiKey?: string;
  visionModel?: string;
  updatedAt: number;
}

export interface AiConfigPatch {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  targetLang?: string;
  thinkingMode?: boolean;
  autoTranslate?: boolean;
  visionBaseUrl?: string;
  visionApiKey?: string;
  visionModel?: string;
}

export interface AiUsageStats {
  requestCount: number;
  cacheHitCount: number;
  promptTokens: number;
  promptCacheHitTokens: number;
  completionTokens: number;
  estimatedCostCny: number;
  cachedEntries: number;
  starredEntries?: number;
  updatedAt: number;
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  imageDataUrl?: string | null;
}

export interface AiStreamRequest {
  requestId: string;
  messages: AiChatMessage[];
  temperature?: number;
  maxTokens?: number;
  cacheKey?: string;
  bookId?: string;
  mode?: 'translate' | 'explain' | 'summary' | 'followup';
  selectedText?: string;
  selectionKind?: 'word' | 'phrase' | 'sentence' | 'summary';
  contextText?: string;
  anchor?: string;
  pageNumber?: number | null;
  chapterLabel?: string | null;
  bypassCache?: boolean;
}

export interface AiUsageDelta {
  promptTokens: number;
  promptCacheHitTokens: number;
  promptCacheMissTokens: number;
  completionTokens: number;
  estimatedCostCny: number;
}

export interface AiStreamEventPayload {
  requestId: string;
  kind: 'delta' | 'done' | 'error';
  delta?: string | null;
  fullText?: string | null;
  fromCache: boolean;
  usage?: AiUsageDelta | null;
  code?: string | null;
  message?: string | null;
}

export interface AiBalanceResult {
  ok: boolean;
  providerKind: string;
  isAvailable?: boolean | null;
  currency?: string | null;
  totalBalance?: string | null;
  grantedBalance?: string | null;
  toppedUpBalance?: string | null;
  message: string;
}

export interface ShellIntegrationStatus {
  supported: boolean;
  registered: boolean;
  pointsToCurrentExe: boolean;
  currentExePath: string;
  registeredCommand?: string | null;
}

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

export interface SnapshotAnnotationInput {
  bookId: string;
  anchor: string;
  pageNumber?: number | null;
  chapterLabel?: string;
  quote?: string;
  note?: string;
  color?: 'amber' | 'sage' | 'sky' | 'rose';
  rectsJson?: string | null;
  pngBytes: number[];
}

export interface MarkdownAssetCopy {
  sourcePath: string;
  targetName: string;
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

  importDroppedPaths(paths: string[], shelfId?: string | null): Promise<ImportDroppedSummary> {
    return invoke<ImportDroppedSummary>('import_dropped_paths', {
      paths,
      shelfId: shelfId ?? null,
    });
  },

  removeBook(bookId: string): Promise<void> {
    return invoke<void>('remove_book', { bookId });
  },

  batchRemoveBooks(bookIds: string[]): Promise<number> {
    return invoke<number>('batch_remove_books', { bookIds });
  },

  batchUpdateReadingStatus(bookIds: string[], readingStatus: ReadingStatus): Promise<number> {
    return invoke<number>('batch_update_reading_status', { bookIds, readingStatus });
  },

  relocateBook(bookId: string, newPath: string): Promise<BookRecord> {
    return invoke<BookRecord>('relocate_book', { bookId, newPath });
  },

  updateBookInfo(bookId: string, patch: BookInfoPatch): Promise<BookRecord> {
    return invoke<BookRecord>('update_book_info', { bookId, patch });
  },

  setBookCoverFromFile(bookId: string, imagePath: string): Promise<BookRecord> {
    return invoke<BookRecord>('set_book_cover_from_file', { bookId, imagePath });
  },

  clearBookCover(bookId: string): Promise<BookRecord> {
    return invoke<BookRecord>('clear_book_cover', { bookId });
  },

  listShelves(): Promise<ShelfRecord[]> {
    return invoke<ShelfRecord[]>('list_shelves');
  },

  createShelf(name: string, color?: string): Promise<ShelfRecord> {
    return invoke<ShelfRecord>('create_shelf', { name, color });
  },

  renameShelf(id: string, name: string, color?: string): Promise<ShelfRecord> {
    return invoke<ShelfRecord>('rename_shelf', { id, name, color });
  },

  deleteShelf(id: string): Promise<void> {
    return invoke<void>('delete_shelf', { id });
  },

  moveBooksToShelf(bookIds: string[], shelfId: string | null): Promise<number> {
    return invoke<number>('move_books_to_shelf', { bookIds, shelfId });
  },

  listAnnotations(bookId: string): Promise<AnnotationRecord[]> {
    return invoke<AnnotationRecord[]>('list_annotations', { bookId });
  },

  listAllAnnotations(filter?: GlobalAnnotationFilter): Promise<GlobalAnnotationItem[]> {
    return invoke<GlobalAnnotationItem[]>('list_all_annotations', { filter: filter ?? null });
  },

  recordReadingTime(
    bookId: string,
    localDate: string,
    deltaSeconds: number,
    countSession = false,
  ): Promise<number> {
    return invoke<number>('record_reading_time', {
      bookId,
      localDate,
      deltaSeconds,
      countSession,
    });
  },

  getReadingStats(todayLocalDate: string): Promise<ReadingStatsSummary> {
    return invoke<ReadingStatsSummary>('get_reading_stats', { todayLocalDate });
  },

  createAnnotation(input: NewAnnotationInput): Promise<AnnotationRecord> {
    return invoke<AnnotationRecord>('create_annotation', { input });
  },

  updateAnnotation(id: string, patch: AnnotationPatch): Promise<AnnotationRecord> {
    return invoke<AnnotationRecord>('update_annotation', { id, patch });
  },

  deleteAnnotation(id: string): Promise<void> {
    return invoke<void>('delete_annotation', { id });
  },

  exportMarkdownFile(targetPath: string, content: string): Promise<void> {
    return invoke<void>('export_markdown_file', { targetPath, content });
  },

  exportTextFile(targetPath: string, content: string): Promise<void> {
    return invoke<void>('export_text_file', { targetPath, content });
  },

  exportMarkdownBundle(
    dirPath: string,
    files: MarkdownBundleEntry[],
    assets?: MarkdownAssetCopy[],
  ): Promise<number> {
    return invoke<number>('export_markdown_bundle', {
      dirPath,
      files,
      assets: assets ?? null,
    });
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

  getAiConfig(): Promise<AiConfig> {
    return invoke<AiConfig>('get_ai_config');
  },

  updateAiConfig(patch: AiConfigPatch): Promise<AiConfig> {
    return invoke<AiConfig>('update_ai_config', { patch });
  },

  getAiUsage(): Promise<AiUsageStats> {
    return invoke<AiUsageStats>('get_ai_usage');
  },

  resetAiUsage(): Promise<AiUsageStats> {
    return invoke<AiUsageStats>('reset_ai_usage');
  },

  clearAiCache(keepStarred = true): Promise<number> {
    return invoke<number>('clear_ai_cache', { keepStarred });
  },

  listAiLookups(filter?: AiLookupFilter): Promise<GlobalAiLookupItem[]> {
    return invoke<GlobalAiLookupItem[]>('list_ai_lookups', { filter: filter ?? null });
  },

  setAiLookupStarred(cacheKey: string, starred: boolean): Promise<boolean> {
    return invoke<boolean>('set_ai_lookup_starred', { cacheKey, starred });
  },

  deleteAiLookup(cacheKey: string): Promise<void> {
    return invoke<void>('delete_ai_lookup', { cacheKey });
  },

  aiCheckBalance(): Promise<AiBalanceResult> {
    return invoke<AiBalanceResult>('ai_check_balance');
  },

  aiStreamChat(request: AiStreamRequest): Promise<void> {
    return invoke<void>('ai_stream_chat', { request });
  },

  aiCancelStream(requestId: string): Promise<boolean> {
    return invoke<boolean>('ai_cancel_stream', { requestId });
  },

  takePendingOpenFiles(): Promise<string[]> {
    return invoke<string[]>('take_pending_open_files');
  },

  openExternalFiles(paths: string[]): Promise<BookRecord[]> {
    return invoke<BookRecord[]>('open_external_files', { paths });
  },

  getShellIntegrationStatus(): Promise<ShellIntegrationStatus> {
    return invoke<ShellIntegrationStatus>('get_shell_integration_status');
  },

  setShellIntegration(enabled: boolean): Promise<ShellIntegrationStatus> {
    return invoke<ShellIntegrationStatus>('set_shell_integration', { enabled });
  },

  openExternalUrl(url: string): Promise<void> {
    return invoke<void>('open_external_url', { url });
  },

  listTags(): Promise<TagRecord[]> {
    return invoke<TagRecord[]>('list_tags');
  },

  createTag(name: string, color?: string): Promise<TagRecord> {
    return invoke<TagRecord>('create_tag', { name, color });
  },

  updateTag(id: string, name: string, color?: string): Promise<TagRecord> {
    return invoke<TagRecord>('update_tag', { id, name, color });
  },

  deleteTag(id: string): Promise<void> {
    return invoke<void>('delete_tag', { id });
  },

  setBookTags(bookId: string, tagIds: string[]): Promise<TagRecord[]> {
    return invoke<TagRecord[]>('set_book_tags', { bookId, tagIds });
  },

  batchAddTagToBooks(bookIds: string[], tagId: string): Promise<number> {
    return invoke<number>('batch_add_tag_to_books', { bookIds, tagId });
  },

  savePdfSnapshotAnnotation(input: SnapshotAnnotationInput): Promise<AnnotationRecord> {
    return invoke<AnnotationRecord>('save_pdf_snapshot_annotation', { input });
  },

  exportMarkdownWithAssets(
    targetPath: string,
    content: string,
    assets: MarkdownAssetCopy[],
  ): Promise<void> {
    return invoke<void>('export_markdown_with_assets', { targetPath, content, assets });
  },

  reviewVocabCard(cacheKey: string, rating: VocabSrsRating): Promise<VocabReviewResult> {
    return invoke<VocabReviewResult>('review_vocab_card', { cacheKey, rating });
  },

  createLibraryBackup(
    targetPath: string,
    tier: 'lightweight' | 'full',
    includeApiKeys = false,
  ): Promise<BackupManifest> {
    return invoke<BackupManifest>('create_library_backup', {
      targetPath,
      tier,
      includeApiKeys,
    });
  },

  inspectLibraryBackup(zipPath: string): Promise<BackupManifest> {
    return invoke<BackupManifest>('inspect_library_backup', { zipPath });
  },

  restoreLibraryBackup(zipPath: string, mode: 'merge' | 'replace'): Promise<RestoreSummary> {
    return invoke<RestoreSummary>('restore_library_backup', { zipPath, mode });
  },
};
