import { invoke } from '@tauri-apps/api/core';
import type { BookRecord, ScanSummary, WatchedFolder } from './library';
import type { ReaderSettings, ReaderSettingsPatch } from './reader';

export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  targetLang: string;
  thinkingMode: boolean;
  autoTranslate: boolean;
  updatedAt: number;
}

export interface AiConfigPatch {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  targetLang?: string;
  thinkingMode?: boolean;
  autoTranslate?: boolean;
}

export interface AiUsageStats {
  requestCount: number;
  cacheHitCount: number;
  promptTokens: number;
  promptCacheHitTokens: number;
  completionTokens: number;
  estimatedCostCny: number;
  cachedEntries: number;
  updatedAt: number;
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiStreamRequest {
  requestId: string;
  messages: AiChatMessage[];
  temperature?: number;
  maxTokens?: number;
  cacheKey?: string;
  bookId?: string;
  mode?: 'translate' | 'explain' | 'followup';
  selectedText?: string;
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

  clearAiCache(): Promise<number> {
    return invoke<number>('clear_ai_cache');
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
};
