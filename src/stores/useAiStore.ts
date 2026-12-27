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
  buildAiChapterCacheKey,
  buildChapterSummaryMessages,
  buildInitialAiMessages,
  classifySelectionKind,
  isLikelyVisionModelClient,
  type AiActionMode,
  type ChapterSummaryPayloadInput,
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
  starredEntries: 0,
  updatedAt: 0,
};

export interface AiTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isInitial?: boolean;
  fromCache?: boolean;
  usage?: AiUsageDelta | null;
  savedAnnotationId?: string | null;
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
  chapterSummaryPayload: ChapterSummaryPayloadInput | null;
  selectionSeq: number;
  lookupRevision: number;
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
  clearAiCache: (keepStarred?: boolean) => Promise<number>;
  bumpLookupRevision: () => void;
  checkBalance: () => Promise<AiBalanceResult | null>;
  setSettingsOpen: (open: boolean) => void;

  startSelectionAction: (
    input: SelectionContextInput,
    mode: AiActionMode,
    bypassCache?: boolean,
    keepPosition?: boolean,
  ) => Promise<void>;
  startChapterSummary: (
    params: {
      bookId: string;
      bookTitle: string;
      payload: ChapterSummaryPayloadInput;
    },
    bypassCache?: boolean,
    keepPosition?: boolean,
  ) => Promise<void>;
  startSnapshotExplain: (
    params: {
      bookId: string;
      bookTitle: string;
      chapterTitle: string;
      pageNumber: number;
      anchor: string;
      extractedText: string;
      contextText: string;
      imageDataUrl: string;
      rectsJson: string;
    },
    bypassCache?: boolean,
    keepPosition?: boolean,
  ) => Promise<void>;
  switchMode: (mode: AiActionMode) => Promise<void>;
  regenerateCurrent: () => Promise<void>;
  sendFollowUp: (question: string) => Promise<void>;
  markTurnSavedToNote: (turnId: string, annotationId: string) => void;
  stopStream: () => Promise<void>;
  closePanel: () => void;
  togglePinnedDrawer: () => void;
  setPinnedDrawer: (pinned: boolean) => void;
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
  chapterSummaryPayload: null,
  selectionSeq: 0,
  lookupRevision: 0,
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

  clearAiCache: async (keepStarred = true) => {
    if (!isTauriEnv()) return 0;
    const count = await ipc.clearAiCache(keepStarred);
    set((s) => ({ lookupRevision: s.lookupRevision + 1 }));
    await get().loadAiUsage();
    return count;
  },

  bumpLookupRevision: () => {
    set((s) => ({ lookupRevision: s.lookupRevision + 1 }));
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

  startSelectionAction: async (
    input,
    mode,
    bypassCache = false,
    keepPosition = false,
  ) => {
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
      isSummaryOnly: false,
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
    const selectionKind = classifySelectionKind(enrichedInput.selectedText);
    const requestId = makeRequestId();

    set((s) => ({
      panelOpen: true,
      mode,
      selection: enrichedInput,
      selectionSeq: keepPosition ? s.selectionSeq : s.selectionSeq + 1,
      chatMessages: messages,
      turns: [
        {
          id: `${requestId}-a`,
          role: 'assistant',
          content: '',
          isInitial: true,
          savedAnnotationId: null,
        },
      ],
      streaming: true,
      activeRequestId: requestId,
      error: null,
      errorCode: null,
    }));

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
        selectionKind,
        contextText: enrichedInput.context,
        anchor: enrichedInput.highlightDraft?.anchor ?? '',
        pageNumber: enrichedInput.highlightDraft?.pageNumber ?? null,
        chapterLabel:
          enrichedInput.chapterTitle ?? enrichedInput.highlightDraft?.chapterLabel ?? '',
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

  startChapterSummary: async (params, bypassCache = false, keepPosition = false) => {
    const prevReq = get().activeRequestId;
    if (prevReq && isTauriEnv()) {
      void ipc.aiCancelStream(prevReq).catch(() => {});
    }

    if (!get().configLoaded) {
      await get().loadAiConfig();
    }
    await ensureAiStreamListener();

    const cfg = get().config;
    const targetLang = cfg.targetLang || 'zh-CN';
    const { messages, sampledText, maxTokens, temperature } = buildChapterSummaryMessages({
      bookTitle: params.bookTitle,
      scopeLabel: params.payload.scopeLabel,
      rawText: params.payload.text,
      targetLang,
    });
    const cacheKey = buildAiChapterCacheKey({
      bookId: params.bookId,
      model: cfg.model,
      targetLang,
      scopeKey: params.payload.scopeKey,
      sampledText,
    });
    const requestId = makeRequestId();
    const prevSelection = get().selection;
    const keepUnderlyingPassage =
      prevSelection &&
      prevSelection.bookId === params.bookId &&
      !prevSelection.isSummaryOnly;

    const summarySelection: SelectionContextInput = keepUnderlyingPassage
      ? {
          ...prevSelection,
          targetLang,
        }
      : {
          bookId: params.bookId,
          bookTitle: params.bookTitle,
          chapterTitle: params.payload.scopeLabel,
          selectedText: params.payload.scopeLabel,
          context: sampledText.slice(0, 320),
          targetLang,
          anchorRect: null,
          highlightDraft: null,
          isSummaryOnly: true,
        };

    set((s) => ({
      panelOpen: true,
      mode: 'summary',
      selection: summarySelection,
      chapterSummaryPayload: params.payload,
      selectionSeq: keepPosition ? s.selectionSeq : s.selectionSeq + 1,
      chatMessages: messages,
      turns: [
        {
          id: `${requestId}-a`,
          role: 'assistant',
          content: '',
          isInitial: true,
          savedAnnotationId: null,
        },
      ],
      streaming: true,
      activeRequestId: requestId,
      error: null,
      errorCode: null,
    }));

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
        bookId: params.bookId,
        mode: 'summary',
        selectedText: params.payload.scopeLabel,
        selectionKind: 'summary',
        contextText: sampledText.slice(0, 320),
        anchor: params.payload.anchor,
        pageNumber: params.payload.pageNumber,
        chapterLabel: params.payload.scopeLabel,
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

  startSnapshotExplain: async (params, bypassCache = true, keepPosition = false) => {
    const prevReq = get().activeRequestId;
    if (prevReq && isTauriEnv()) {
      void ipc.aiCancelStream(prevReq).catch(() => {});
    }

    if (!get().configLoaded) {
      await get().loadAiConfig();
    }
    await ensureAiStreamListener();

    const cfg = get().config;
    const targetLang = cfg.targetLang || 'zh-CN';
    const hasVisionModel =
      Boolean(cfg.visionModel?.trim()) || isLikelyVisionModelClient(cfg.model);
    const labelText = params.extractedText.trim()
      ? params.extractedText.trim().slice(0, 600)
      : `[PDF Snapshot · Page ${params.pageNumber}]`;
    const userPrompt = hasVisionModel
      ? `请结合截图图像与页面上下文，详细解读这段图表、公式或架构内容（使用${targetLang}输出）。` +
        (params.extractedText.trim()
          ? `\n\n框选区域识别文本：\n${params.extractedText.trim()}`
          : '') +
        (params.contextText.trim()
          ? `\n\n页面上下文：\n${params.contextText.trim().slice(0, 900)}`
          : '')
      : `当前为纯文本模型（可在 AI Settings 配置可选视觉模型以解锁位图直读）。请根据以下 PDF 框选区域提取的文本与页面上下文，推断并清晰解读该公式/图表/段落（使用${targetLang}输出）：\n\n框选文本：\n${params.extractedText.trim() || '(框内为纯图片，未提取到可选文字)'}\n\n页面上下文：\n${params.contextText.trim().slice(0, 1200)}`;

    const messages: AiChatMessage[] = [
      {
        role: 'system',
        content: `你是《${params.bookTitle}》的伴读专家。请结构化、准确、简洁地解读读者框选的图表、公式或核心段落。`,
      },
      {
        role: 'user',
        content: userPrompt,
        imageDataUrl: hasVisionModel ? params.imageDataUrl : null,
      },
    ];

    const requestId = makeRequestId();
    set((s) => ({
      panelOpen: true,
      mode: 'explain',
      selection: {
        bookId: params.bookId,
        bookTitle: params.bookTitle,
        chapterTitle: params.chapterTitle,
        selectedText: labelText,
        context: params.contextText || labelText,
        targetLang,
        imageDataUrl: params.imageDataUrl,
        snapshotMeta: {
          pageNumber: params.pageNumber,
          anchor: params.anchor,
          extractedText: params.extractedText,
          contextText: params.contextText,
          rectsJson: params.rectsJson,
        },
        highlightDraft: {
          anchor: params.anchor,
          pageNumber: params.pageNumber,
          chapterLabel: params.chapterTitle,
          quote: params.extractedText.trim(),
          rectsJson: params.rectsJson,
        },
      },
      selectionSeq: keepPosition ? s.selectionSeq : s.selectionSeq + 1,
      chatMessages: messages,
      turns: [
        {
          id: `${requestId}-a`,
          role: 'assistant',
          content: '',
          isInitial: true,
          savedAnnotationId: null,
        },
      ],
      streaming: true,
      activeRequestId: requestId,
      error: null,
      errorCode: null,
    }));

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
        temperature: 0.35,
        maxTokens: 1100,
        bookId: params.bookId,
        mode: 'explain',
        selectedText: labelText,
        selectionKind: 'sentence',
        contextText: params.contextText,
        anchor: params.anchor,
        pageNumber: params.pageNumber,
        chapterLabel: params.chapterTitle,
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
    if (nextMode === 'summary') {
      const summaryPayload = get().chapterSummaryPayload;
      if (summaryPayload) {
        await get().startChapterSummary(
          {
            bookId: sel.bookId,
            bookTitle: sel.bookTitle,
            payload: summaryPayload,
          },
          false,
          true,
        );
      }
      return;
    }
    if (sel.isSummaryOnly) return;
    await get().startSelectionAction(sel, nextMode, false, true);
  },

  regenerateCurrent: async () => {
    const sel = get().selection;
    if (!sel) return;
    if (get().mode === 'summary') {
      const summaryPayload = get().chapterSummaryPayload;
      if (summaryPayload) {
        await get().startChapterSummary(
          {
            bookId: sel.bookId,
            bookTitle: sel.bookTitle,
            payload: summaryPayload,
          },
          true,
          true,
        );
      }
      return;
    }
    if (get().mode === 'explain' && sel.imageDataUrl && sel.snapshotMeta) {
      await get().startSnapshotExplain(
        {
          bookId: sel.bookId,
          bookTitle: sel.bookTitle,
          chapterTitle: sel.chapterTitle ?? `Page ${sel.snapshotMeta.pageNumber}`,
          pageNumber: sel.snapshotMeta.pageNumber,
          anchor: sel.snapshotMeta.anchor,
          extractedText: sel.snapshotMeta.extractedText,
          contextText: sel.snapshotMeta.contextText,
          imageDataUrl: sel.imageDataUrl,
          rectsJson: sel.snapshotMeta.rectsJson,
        },
        true,
        true,
      );
      return;
    }
    await get().startSelectionAction(sel, get().mode, true, true);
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

  markTurnSavedToNote: (turnId, annotationId) => {
    set((s) => ({
      turns: s.turns.map((t) =>
        t.id === turnId ? { ...t, savedAnnotationId: annotationId } : t,
      ),
    }));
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

  setPinnedDrawer: (pinned) => {
    set({ pinnedDrawer: pinned });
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
          lookupRevision: cur.lookupRevision + 1,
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
