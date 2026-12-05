import { create } from 'zustand';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import {
  ipc,
  isIpcError,
  type AiBalanceResult,
  type AiChatMessage,
  type AiConfig,
  type AiConfigPatch,
  type AiStreamEventPayload,
  type AiUsageDelta,
  type AiUsageStats,
} from '../types/ipc';
import {
  appendFollowUpMessage,
  buildAiCacheKey,
  buildInitialAiMessages,
  type AiActionMode,
  type SelectionContextInput,
} from '../engine/aiPrompts';

export const DEFAULT_AI_CONFIG: AiConfig = {
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
  model: 'deepseek-flash',
  targetLang: 'zh-CN',
  thinkingMode: false,
  autoTranslate: false,
  updatedAt: 0,
};

export const DEFAULT_AI_USAGE: AiUsageStats = {
  requestCount: 0,
  cacheHitCount: 0,
  promptTokens: 0,
  promptCacheHitTokens: 0,
  completionTokens: 0,
  estimatedCostCny: 0,
  cachedEntries: 0,
  updatedAt: 0,
};

export interface AiTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isInitial?: boolean;
  fromCache?: boolean;
  usage?: AiUsageDelta | null;
}

function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function makeRequestId(): string {
  return `ai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

let streamUnlistenPromise: Promise<UnlistenFn> | null = null;
let pendingDeltaReqId: string | null = null;
let pendingDeltaChunk = '';
let pendingDeltaRaf: number | null = null;

function clearPendingDeltaBuffer(): void {
  if (pendingDeltaRaf !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(pendingDeltaRaf);
  }
  pendingDeltaRaf = null;
  pendingDeltaReqId = null;
  pendingDeltaChunk = '';
}

function flushPendingDeltaBuffer(): void {
  const reqId = pendingDeltaReqId;
  const chunk = pendingDeltaChunk;
  pendingDeltaRaf = null;
  pendingDeltaReqId = null;
  pendingDeltaChunk = '';
  if (!reqId || !chunk) return;
  useAiStore.setState((cur) => {
    if (cur.activeRequestId !== reqId) return cur;
    const turns = [...cur.turns];
    const last = turns[turns.length - 1];
    if (!last || last.role !== 'assistant') return cur;
    turns[turns.length - 1] = {
      ...last,
      content: last.content + chunk,
    };
    return { turns };
  });
}

function ensureAiStreamListener(): Promise<UnlistenFn | null> {
  if (!isTauriEnv()) return Promise.resolve(null);
  if (!streamUnlistenPromise) {
    streamUnlistenPromise = listen<AiStreamEventPayload>('ai-stream-event', (event) => {
      useAiStore.getState().handleStreamEvent(event.payload);
    });
  }
  return streamUnlistenPromise;
}

export interface AiState {
  config: AiConfig;
  configLoaded: boolean;
  usage: AiUsageStats;
  balance: AiBalanceResult | null;
  checkingBalance: boolean;
  settingsOpen: boolean;

  // Active reader AI panel state
  panelOpen: boolean;
  pinnedDrawer: boolean;
  mode: AiActionMode;
  selection: SelectionContextInput | null;
  chatMessages: AiChatMessage[];
  turns: AiTurn[];
  streaming: boolean;
  activeRequestId: string | null;
  error: string | null;
  errorCode: string | null;

  loadAiConfig: () => Promise<AiConfig>;
  updateAiConfig: (patch: AiConfigPatch) => Promise<AiConfig>;
  loadAiUsage: () => Promise<AiUsageStats>;
  resetAiUsage: () => Promise<AiUsageStats>;
  clearAiCache: () => Promise<number>;
  checkBalance: () => Promise<AiBalanceResult | null>;
  setSettingsOpen: (open: boolean) => void;

  startSelectionAction: (
    input: SelectionContextInput,
    mode: AiActionMode,
    bypassCache?: boolean,
  ) => Promise<void>;
  switchMode: (mode: AiActionMode) => Promise<void>;
  regenerateCurrent: () => Promise<void>;
  sendFollowUp: (question: string) => Promise<void>;
  stopStream: () => Promise<void>;
  closePanel: () => void;
  togglePinnedDrawer: () => void;
  handleStreamEvent: (payload: AiStreamEventPayload) => void;
}

export const useAiStore = create<AiState>((set, get) => ({
  config: DEFAULT_AI_CONFIG,
  configLoaded: false,
  usage: DEFAULT_AI_USAGE,
  balance: null,
  checkingBalance: false,
  settingsOpen: false,

  panelOpen: false,
  pinnedDrawer: false,
  mode: 'translate',
  selection: null,
  chatMessages: [],
  turns: [],
  streaming: false,
  activeRequestId: null,
  error: null,
  errorCode: null,

  loadAiConfig: async () => {
    if (!isTauriEnv()) {
      set({ configLoaded: true });
      return get().config;
    }
    try {
      const cfg = await ipc.getAiConfig();
      set({ config: cfg, configLoaded: true });
      return cfg;
    } catch {
      set({ configLoaded: true });
      return get().config;
    }
  },

  updateAiConfig: async (patch) => {
    const optimistic: AiConfig = {
      ...get().config,
      ...patch,
      updatedAt: Date.now(),
    };
    set({ config: optimistic });
    if (!isTauriEnv()) return optimistic;
    try {
      const saved = await ipc.updateAiConfig(patch);
      set({ config: saved });
      return saved;
    } catch (err) {
      console.warn('[useAiStore] Failed saving AI config:', err);
      return optimistic;
    }
  },

  loadAiUsage: async () => {
    if (!isTauriEnv()) return get().usage;
    try {
      const usage = await ipc.getAiUsage();
      set({ usage });
      return usage;
    } catch {
      return get().usage;
    }
  },

  resetAiUsage: async () => {
    if (!isTauriEnv()) {
      set({ usage: DEFAULT_AI_USAGE });
      return DEFAULT_AI_USAGE;
    }
    const usage = await ipc.resetAiUsage();
    set({ usage });
    return usage;
  },

  clearAiCache: async () => {
    if (!isTauriEnv()) return 0;
    const count = await ipc.clearAiCache();
    await get().loadAiUsage();
    return count;
  },

  checkBalance: async () => {
    if (!isTauriEnv()) return null;
    set({ checkingBalance: true });
    try {
      const res = await ipc.aiCheckBalance();
      set({ balance: res, checkingBalance: false });
      return res;
    } catch (err) {
      const msg = isIpcError(err) ? err.message : String(err);
      const fallback: AiBalanceResult = {
        ok: false,
        providerKind: 'deepseek',
        message: msg,
      };
      set({ balance: fallback, checkingBalance: false });
      return fallback;
    }
  },

  setSettingsOpen: (open) => {
    set({ settingsOpen: open });
    if (open) {
      void get().loadAiConfig();
      void get().loadAiUsage();
    }
  },

  startSelectionAction: async (input, mode, bypassCache = false) => {
    const prevReq = get().activeRequestId;
    if (prevReq && isTauriEnv()) {
      void ipc.aiCancelStream(prevReq).catch(() => {});
    }

    if (!get().configLoaded) {
      await get().loadAiConfig();
    }
    await ensureAiStreamListener();

    const cfg = get().config;
    const enrichedInput: SelectionContextInput = {
      ...input,
      targetLang: cfg.targetLang || 'zh-CN',
    };
    const { messages, maxTokens, temperature } = buildInitialAiMessages(enrichedInput, mode);
    const cacheKey = buildAiCacheKey({
      bookId: enrichedInput.bookId,
      mode,
      model: cfg.model,
      targetLang: cfg.targetLang || 'zh-CN',
      selectedText: enrichedInput.selectedText,
      context: enrichedInput.context,
    });
    const requestId = makeRequestId();

    set({
      panelOpen: true,
      mode,
      selection: enrichedInput,
      chatMessages: messages,
      turns: [
        {
          id: `${requestId}-a`,
          role: 'assistant',
          content: '',
          isInitial: true,
        },
      ],
      streaming: true,
      activeRequestId: requestId,
      error: null,
      errorCode: null,
    });

    if (!isTauriEnv()) {
      set({
        streaming: false,
        activeRequestId: null,
        error: 'AI streaming requires the desktop Tauri runtime.',
        errorCode: 'NO_RUNTIME',
      });
      return;
    }

    try {
      await ipc.aiStreamChat({
        requestId,
        messages,
        temperature,
        maxTokens,
        cacheKey,
        bookId: enrichedInput.bookId,
        mode,
        selectedText: enrichedInput.selectedText,
        bypassCache,
      });
    } catch (err) {
      const msg = isIpcError(err) ? err.message : String(err);
      set({
        streaming: false,
        activeRequestId: null,
        error: msg,
        errorCode: isIpcError(err) ? err.code : 'IPC_ERROR',
      });
    }
  },

  switchMode: async (nextMode) => {
    const sel = get().selection;
    if (!sel) return;
    if (get().mode === nextMode && !get().error) return;
    await get().startSelectionAction(sel, nextMode, false);
  },

  regenerateCurrent: async () => {
    const sel = get().selection;
    if (!sel) return;
    await get().startSelectionAction(sel, get().mode, true);
  },

  sendFollowUp: async (question) => {
    const trimmed = question.trim();
    const sel = get().selection;
    if (!trimmed || !sel || get().streaming) return;

    await ensureAiStreamListener();

    const { messages, maxTokens, temperature } = appendFollowUpMessage(
      get().chatMessages,
      trimmed,
    );
    const requestId = makeRequestId();

    set((state) => ({
      chatMessages: messages,
      turns: [
        ...state.turns,
        { id: `${requestId}-u`, role: 'user', content: trimmed },
        { id: `${requestId}-a`, role: 'assistant', content: '' },
      ],
      streaming: true,
      activeRequestId: requestId,
      error: null,
      errorCode: null,
    }));

    if (!isTauriEnv()) return;

    try {
      await ipc.aiStreamChat({
        requestId,
        messages,
        temperature,
        maxTokens,
        bookId: sel.bookId,
        mode: 'followup',
        selectedText: sel.selectedText,
        bypassCache: true,
      });
    } catch (err) {
      const msg = isIpcError(err) ? err.message : String(err);
      set({
        streaming: false,
        activeRequestId: null,
        error: msg,
        errorCode: isIpcError(err) ? err.code : 'IPC_ERROR',
      });
    }
  },

  stopStream: async () => {
    flushPendingDeltaBuffer();
    const reqId = get().activeRequestId;
    set({ streaming: false, activeRequestId: null });
    if (reqId && isTauriEnv()) {
      await ipc.aiCancelStream(reqId).catch(() => {});
    }
  },

  closePanel: () => {
    clearPendingDeltaBuffer();
    const reqId = get().activeRequestId;
    if (reqId && isTauriEnv()) {
      void ipc.aiCancelStream(reqId).catch(() => {});
    }
    set({
      panelOpen: false,
      streaming: false,
      activeRequestId: null,
      error: null,
      errorCode: null,
    });
  },

  togglePinnedDrawer: () => {
    set((s) => ({ pinnedDrawer: !s.pinnedDrawer }));
  },

  handleStreamEvent: (payload) => {
    const state = get();
    if (!state.activeRequestId || payload.requestId !== state.activeRequestId) {
      return;
    }

    if (payload.kind === 'delta' && payload.delta) {
      if (typeof requestAnimationFrame === 'function') {
        if (pendingDeltaReqId && pendingDeltaReqId !== payload.requestId) {
          clearPendingDeltaBuffer();
        }
        pendingDeltaReqId = payload.requestId;
        pendingDeltaChunk += payload.delta;
        if (pendingDeltaRaf === null) {
          pendingDeltaRaf = requestAnimationFrame(flushPendingDeltaBuffer);
        }
      } else {
        set((cur) => {
          const turns = [...cur.turns];
          const last = turns[turns.length - 1];
          if (last && last.role === 'assistant') {
            turns[turns.length - 1] = {
              ...last,
              content: last.content + payload.delta,
            };
          }
          return { turns };
        });
      }
      return;
    }

    if (payload.kind === 'done') {
      flushPendingDeltaBuffer();
      const finalContent = payload.fullText ?? '';
      set((cur) => {
        const turns = [...cur.turns];
        const last = turns[turns.length - 1];
        const resolvedText = finalContent || last?.content || '';
        if (last && last.role === 'assistant') {
          turns[turns.length - 1] = {
            ...last,
            content: resolvedText,
            fromCache: payload.fromCache,
            usage: payload.usage ?? null,
          };
        }
        const nextHistory: AiChatMessage[] = resolvedText
          ? [...cur.chatMessages, { role: 'assistant', content: resolvedText }]
          : cur.chatMessages;
        return {
          turns,
          chatMessages: nextHistory,
          streaming: false,
          activeRequestId: null,
          error: null,
          errorCode: null,
        };
      });
      void get().loadAiUsage();
      return;
    }

    if (payload.kind === 'error') {
      flushPendingDeltaBuffer();
      set({
        streaming: false,
        activeRequestId: null,
        error: payload.message || 'AI request failed',
        errorCode: payload.code || 'ERROR',
      });
    }
  },
}));
