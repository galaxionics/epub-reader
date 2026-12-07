import { create } from 'zustand';
import { ipc, isIpcError } from '../types/ipc';
import type { BookFormat } from '../types/library';
import type {
  PdfDarkStyle,
  ReaderSettings,
  ReaderSettingsPatch,
  ThemePreset,
  WidthMode,
} from '../types/reader';

export const DEFAULT_MAX_WIDTH_PX = 720;
export const DEFAULT_LINE_HEIGHT = 1.65;
export const DEFAULT_PARAGRAPH_SPACING_EM = 0.45;
export const DEFAULT_PDF_TRIM_MARGINS = false;
export const DEFAULT_PDF_DARK_STYLE: PdfDarkStyle = 'soft';

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  scope: 'global',
  theme: 'default',
  customBgColor: '#FAF8F5',
  fontScale: 100,
  maxWidthPx: DEFAULT_MAX_WIDTH_PX,
  widthMode: 'fit-width',
  epubWidthMode: 'fixed',
  pdfWidthMode: 'auto',
  lineHeight: DEFAULT_LINE_HEIGHT,
  paragraphSpacingEm: DEFAULT_PARAGRAPH_SPACING_EM,
  pdfTrimMargins: DEFAULT_PDF_TRIM_MARGINS,
  pdfDarkStyle: DEFAULT_PDF_DARK_STYLE,
  updatedAt: 0,
};

export const MIN_FONT_SCALE = 50;
export const MAX_FONT_SCALE = 200;
export const MIN_MAX_WIDTH_PX = 560;
export const MAX_MAX_WIDTH_PX = 1400;
export const MIN_LINE_HEIGHT = 1.35;
export const MAX_LINE_HEIGHT = 2.1;
export const MIN_PARAGRAPH_SPACING_EM = 0.0;
export const MAX_PARAGRAPH_SPACING_EM = 1.2;

export function makeBookSettingsScope(bookId: string): string {
  return `book:${bookId}`;
}

function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function clampFontScale(value: number): number {
  return Math.max(MIN_FONT_SCALE, Math.min(MAX_FONT_SCALE, Math.round(value)));
}

function clampMaxWidth(value: number): number {
  return Math.max(MIN_MAX_WIDTH_PX, Math.min(MAX_MAX_WIDTH_PX, Math.round(value)));
}

function clampLineHeight(value: number): number {
  const safe = Number.isFinite(value) ? value : DEFAULT_LINE_HEIGHT;
  return Number(Math.max(MIN_LINE_HEIGHT, Math.min(MAX_LINE_HEIGHT, safe)).toFixed(2));
}

function clampParagraphSpacing(value: number): number {
  const safe = Number.isFinite(value) ? value : DEFAULT_PARAGRAPH_SPACING_EM;
  return Number(
    Math.max(MIN_PARAGRAPH_SPACING_EM, Math.min(MAX_PARAGRAPH_SPACING_EM, safe)).toFixed(2),
  );
}

const SLIDER_DEBOUNCE_MS = 160;
const CONTINUOUS_PATCH_KEYS = new Set<keyof ReaderSettingsPatch>([
  'fontScale',
  'maxWidthPx',
  'lineHeight',
  'paragraphSpacingEm',
]);

function isContinuousOnlyPatch(patch: ReaderSettingsPatch): boolean {
  const keys = Object.keys(patch).filter(
    (k) => patch[k as keyof ReaderSettingsPatch] !== undefined,
  );
  return keys.length > 0 && keys.every((k) => CONTINUOUS_PATCH_KEYS.has(k as keyof ReaderSettingsPatch));
}

let persistSeq = 0;
let persistDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPersist: {
  scope: string;
  patch: ReaderSettingsPatch;
  waiters: Array<(s: ReaderSettings) => void>;
} | null = null;

/**
 * Combines global appearance theme/EPUB defaults with a PDF book's per-book view overrides.
 */
function mergeGlobalAndPdfBookSettings(
  globalSettings: ReaderSettings,
  bookRow: ReaderSettings,
  bookScope: string,
): ReaderSettings {
  return {
    ...globalSettings,
    scope: bookScope,
    fontScale: bookRow.fontScale,
    maxWidthPx: bookRow.maxWidthPx,
    pdfWidthMode: bookRow.pdfWidthMode,
    pdfTrimMargins: bookRow.pdfTrimMargins,
    pdfDarkStyle: bookRow.pdfDarkStyle,
    updatedAt: Math.max(globalSettings.updatedAt, bookRow.updatedAt),
  };
}

export interface SettingsState {
  settings: ReaderSettings;
  globalSettings: ReaderSettings;
  activeScope: string;
  loaded: boolean;
  error: string | null;

  loadSettings: () => Promise<ReaderSettings>;
  loadBookPdfSettings: (bookId: string) => Promise<ReaderSettings>;
  restoreGlobalSettings: () => void;
  flushPendingSettings: () => Promise<void>;
  updateSettings: (patch: ReaderSettingsPatch) => Promise<ReaderSettings>;
  setTheme: (theme: ThemePreset) => Promise<ReaderSettings>;
  setCustomBgColor: (hex: string) => Promise<ReaderSettings>;
  setFontScale: (scale: number) => Promise<ReaderSettings>;
  stepFontScale: (delta: number) => Promise<ReaderSettings>;
  resetFontScale: () => Promise<ReaderSettings>;
  setMaxWidthPx: (maxWidthPx: number) => Promise<ReaderSettings>;
  setLineHeight: (lineHeight: number) => Promise<ReaderSettings>;
  setParagraphSpacingEm: (spacingEm: number) => Promise<ReaderSettings>;
  setWidthMode: (widthMode: WidthMode) => Promise<ReaderSettings>;
  setWidthModeForFormat: (format: BookFormat, widthMode: WidthMode) => Promise<ReaderSettings>;
  toggleWidthMode: () => Promise<ReaderSettings>;
  toggleWidthModeForFormat: (format: BookFormat) => Promise<ReaderSettings>;
  setPdfTrimMargins: (enabled: boolean) => Promise<ReaderSettings>;
  setPdfDarkStyle: (style: PdfDarkStyle) => Promise<ReaderSettings>;
  resetToPublisherDefault: () => Promise<ReaderSettings>;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: DEFAULT_READER_SETTINGS,
  globalSettings: DEFAULT_READER_SETTINGS,
  activeScope: 'global',
  loaded: false,
  error: null,

  loadSettings: async () => {
    if (!isTauriEnv()) {
      set({ loaded: true, error: null });
      return get().settings;
    }
    try {
      const raw = await ipc.getSettings('global');
      const globalSettings: ReaderSettings = {
        ...DEFAULT_READER_SETTINGS,
        ...raw,
        scope: 'global',
      };
      const isGlobalActive = get().activeScope === 'global';
      set({
        globalSettings,
        settings: isGlobalActive
          ? globalSettings
          : {
              ...get().settings,
              theme: globalSettings.theme,
              customBgColor: globalSettings.customBgColor,
            },
        loaded: true,
        error: null,
      });
      return globalSettings;
    } catch (err) {
      const msg = isIpcError(err) ? `${err.code}: ${err.message}` : String(err);
      set({ loaded: true, error: msg });
      return get().settings;
    }
  },

  loadBookPdfSettings: async (bookId: string) => {
    const scope = makeBookSettingsScope(bookId);
    const globalSettings = get().globalSettings;
    if (!isTauriEnv()) {
      const merged: ReaderSettings = { ...globalSettings, scope };
      set({ activeScope: scope, settings: merged, error: null });
      return merged;
    }
    try {
      const raw = await ipc.getSettings(scope);
      const bookRow: ReaderSettings = { ...DEFAULT_READER_SETTINGS, ...raw };
      const merged = mergeGlobalAndPdfBookSettings(globalSettings, bookRow, scope);
      set({ activeScope: scope, settings: merged, error: null });
      return merged;
    } catch (err) {
      const msg = isIpcError(err) ? `${err.code}: ${err.message}` : String(err);
      const fallback: ReaderSettings = { ...globalSettings, scope };
      set({ activeScope: scope, settings: fallback, error: msg });
      return fallback;
    }
  },

  restoreGlobalSettings: () => {
    const globalSettings = get().globalSettings;
    set({ activeScope: 'global', settings: globalSettings });
  },

  flushPendingSettings: async () => {
    if (persistDebounceTimer !== null) {
      clearTimeout(persistDebounceTimer);
      persistDebounceTimer = null;
    }
    const pending = pendingPersist;
    pendingPersist = null;
    if (!pending) return;

    const { scope, patch, waiters } = pending;
    const isBookScope = scope.startsWith('book:');
    const reqSeq = persistSeq;
    const currentSettings = get().settings;
    const currentGlobal = get().globalSettings;

    if (!isTauriEnv()) {
      for (const resolve of waiters) resolve(currentSettings);
      return;
    }

    const hasGlobalField =
      patch.theme !== undefined ||
      patch.customBgColor !== undefined ||
      patch.epubWidthMode !== undefined ||
      patch.lineHeight !== undefined ||
      patch.paragraphSpacingEm !== undefined ||
      !isBookScope;

    const hasBookPdfField =
      isBookScope &&
      (patch.fontScale !== undefined ||
        patch.maxWidthPx !== undefined ||
        patch.pdfWidthMode !== undefined ||
        patch.pdfTrimMargins !== undefined ||
        patch.pdfDarkStyle !== undefined ||
        patch.widthMode !== undefined);

    try {
      let persistedGlobal = currentGlobal;
      if (hasGlobalField) {
        const gRaw = await ipc.updateSettings({
          scope: 'global',
          theme: patch.theme,
          customBgColor: patch.customBgColor,
          epubWidthMode: patch.epubWidthMode,
          lineHeight: patch.lineHeight,
          paragraphSpacingEm: patch.paragraphSpacingEm,
          ...(isBookScope
            ? {}
            : {
                fontScale: patch.fontScale,
                maxWidthPx: patch.maxWidthPx,
                widthMode: patch.widthMode,
                pdfWidthMode: patch.pdfWidthMode,
                pdfTrimMargins: patch.pdfTrimMargins,
                pdfDarkStyle: patch.pdfDarkStyle,
              }),
        });
        persistedGlobal = { ...DEFAULT_READER_SETTINGS, ...gRaw, scope: 'global' };
      }

      if (hasBookPdfField) {
        const bRaw = await ipc.updateSettings({
          scope,
          fontScale: patch.fontScale,
          maxWidthPx: patch.maxWidthPx,
          widthMode: patch.widthMode,
          pdfWidthMode: patch.pdfWidthMode,
          pdfTrimMargins: patch.pdfTrimMargins,
          pdfDarkStyle: patch.pdfDarkStyle,
        });
        const merged = mergeGlobalAndPdfBookSettings(
          persistedGlobal,
          { ...DEFAULT_READER_SETTINGS, ...bRaw },
          scope,
        );
        // Drop stale IPC response if a newer slider/setting update was issued in-flight
        if (reqSeq === persistSeq && get().activeScope === scope) {
          set({ settings: merged, globalSettings: persistedGlobal, error: null });
        }
        for (const resolve of waiters) resolve(merged);
        return;
      }

      const finalSettings = isBookScope
        ? mergeGlobalAndPdfBookSettings(persistedGlobal, currentSettings, scope)
        : persistedGlobal;
      if (reqSeq === persistSeq) {
        set({
          settings: get().activeScope === scope ? finalSettings : get().settings,
          globalSettings: persistedGlobal,
          error: null,
        });
      }
      for (const resolve of waiters) resolve(finalSettings);
    } catch (err) {
      const msg = isIpcError(err) ? `${err.code}: ${err.message}` : String(err);
      if (reqSeq === persistSeq) {
        set({ error: msg });
      }
      for (const resolve of waiters) resolve(get().settings);
    }
  },

  updateSettings: async (patch) => {
    const prev = get().settings;
    const prevGlobal = get().globalSettings;
    const activeScope = get().activeScope;
    const isBookScope = activeScope.startsWith('book:');

    const nextFontScale =
      patch.fontScale !== undefined ? clampFontScale(patch.fontScale) : prev.fontScale;
    const nextMaxWidthPx =
      patch.maxWidthPx !== undefined ? clampMaxWidth(patch.maxWidthPx) : prev.maxWidthPx;
    const nextLineHeight =
      patch.lineHeight !== undefined ? clampLineHeight(patch.lineHeight) : prev.lineHeight;
    const nextParagraphSpacing =
      patch.paragraphSpacingEm !== undefined
        ? clampParagraphSpacing(patch.paragraphSpacingEm)
        : prev.paragraphSpacingEm;

    const normalizedPatch: ReaderSettingsPatch = {
      ...patch,
      ...(patch.customBgColor ? { customBgColor: patch.customBgColor.toUpperCase() } : {}),
      ...(patch.fontScale !== undefined ? { fontScale: nextFontScale } : {}),
      ...(patch.maxWidthPx !== undefined ? { maxWidthPx: nextMaxWidthPx } : {}),
      ...(patch.lineHeight !== undefined ? { lineHeight: nextLineHeight } : {}),
      ...(patch.paragraphSpacingEm !== undefined
        ? { paragraphSpacingEm: nextParagraphSpacing }
        : {}),
    };

    const optimistic: ReaderSettings = {
      ...prev,
      theme: normalizedPatch.theme ?? prev.theme,
      customBgColor: normalizedPatch.customBgColor ?? prev.customBgColor,
      fontScale: nextFontScale,
      maxWidthPx: nextMaxWidthPx,
      widthMode: normalizedPatch.widthMode ?? prev.widthMode,
      epubWidthMode: normalizedPatch.epubWidthMode ?? prev.epubWidthMode,
      pdfWidthMode: normalizedPatch.pdfWidthMode ?? prev.pdfWidthMode,
      lineHeight: nextLineHeight,
      paragraphSpacingEm: nextParagraphSpacing,
      pdfTrimMargins: normalizedPatch.pdfTrimMargins ?? prev.pdfTrimMargins,
      pdfDarkStyle: normalizedPatch.pdfDarkStyle ?? prev.pdfDarkStyle,
      updatedAt: Date.now(),
    };

    const hasGlobalField =
      normalizedPatch.theme !== undefined ||
      normalizedPatch.customBgColor !== undefined ||
      normalizedPatch.epubWidthMode !== undefined ||
      normalizedPatch.lineHeight !== undefined ||
      normalizedPatch.paragraphSpacingEm !== undefined ||
      !isBookScope;

    const nextGlobal: ReaderSettings = hasGlobalField
      ? {
          ...prevGlobal,
          theme: normalizedPatch.theme ?? prevGlobal.theme,
          customBgColor: normalizedPatch.customBgColor ?? prevGlobal.customBgColor,
          epubWidthMode: normalizedPatch.epubWidthMode ?? prevGlobal.epubWidthMode,
          lineHeight:
            normalizedPatch.lineHeight !== undefined ? nextLineHeight : prevGlobal.lineHeight,
          paragraphSpacingEm:
            normalizedPatch.paragraphSpacingEm !== undefined
              ? nextParagraphSpacing
              : prevGlobal.paragraphSpacingEm,
          ...(isBookScope
            ? {}
            : {
                fontScale: nextFontScale,
                maxWidthPx: nextMaxWidthPx,
                widthMode: normalizedPatch.widthMode ?? prevGlobal.widthMode,
                pdfWidthMode: normalizedPatch.pdfWidthMode ?? prevGlobal.pdfWidthMode,
                pdfTrimMargins: normalizedPatch.pdfTrimMargins ?? prevGlobal.pdfTrimMargins,
                pdfDarkStyle: normalizedPatch.pdfDarkStyle ?? prevGlobal.pdfDarkStyle,
              }),
          updatedAt: Date.now(),
        }
      : prevGlobal;

    persistSeq += 1;
    set({ settings: optimistic, globalSettings: nextGlobal, error: null });

    if (!isTauriEnv()) {
      return optimistic;
    }

    if (pendingPersist && pendingPersist.scope !== activeScope) {
      await get().flushPendingSettings();
    }

    return new Promise<ReaderSettings>((resolve) => {
      if (pendingPersist) {
        pendingPersist.patch = { ...pendingPersist.patch, ...normalizedPatch };
        pendingPersist.waiters.push(resolve);
      } else {
        pendingPersist = {
          scope: activeScope,
          patch: { ...normalizedPatch },
          waiters: [resolve],
        };
      }

      if (persistDebounceTimer !== null) {
        clearTimeout(persistDebounceTimer);
        persistDebounceTimer = null;
      }

      if (isContinuousOnlyPatch(normalizedPatch)) {
        persistDebounceTimer = setTimeout(() => {
          persistDebounceTimer = null;
          void get().flushPendingSettings();
        }, SLIDER_DEBOUNCE_MS);
      } else {
        void get().flushPendingSettings();
      }
    });
  },

  setTheme: (theme) => get().updateSettings({ theme }),

  setCustomBgColor: (hex) =>
    get().updateSettings({ theme: 'custom', customBgColor: hex.toUpperCase() }),

  setFontScale: (scale) => get().updateSettings({ fontScale: clampFontScale(scale) }),

  stepFontScale: (delta) => {
    const next = clampFontScale(get().settings.fontScale + delta);
    return get().updateSettings({ fontScale: next });
  },

  resetFontScale: () => get().updateSettings({ fontScale: 100 }),

  setMaxWidthPx: (maxWidthPx) => get().updateSettings({ maxWidthPx: clampMaxWidth(maxWidthPx) }),

  setLineHeight: (lineHeight) => get().updateSettings({ lineHeight: clampLineHeight(lineHeight) }),

  setParagraphSpacingEm: (spacingEm) =>
    get().updateSettings({ paragraphSpacingEm: clampParagraphSpacing(spacingEm) }),

  setWidthMode: (widthMode) => get().updateSettings({ widthMode }),

  setWidthModeForFormat: (format, widthMode) =>
    format === 'pdf'
      ? get().updateSettings({ pdfWidthMode: widthMode })
      : get().updateSettings({ epubWidthMode: widthMode }),

  toggleWidthMode: () => {
    const next: WidthMode = get().settings.widthMode === 'fit-width' ? 'fixed' : 'fit-width';
    return get().updateSettings({ widthMode: next });
  },

  toggleWidthModeForFormat: (format) => {
    const current =
      format === 'pdf' ? get().settings.pdfWidthMode : get().settings.epubWidthMode;
    let next: WidthMode;
    if (format === 'pdf') {
      next = current === 'auto' ? 'fit-width' : current === 'fit-width' ? 'fixed' : 'auto';
    } else {
      next = current === 'fit-width' ? 'fixed' : 'fit-width';
    }
    return get().setWidthModeForFormat(format, next);
  },

  setPdfTrimMargins: (enabled) => get().updateSettings({ pdfTrimMargins: enabled }),

  setPdfDarkStyle: (style) => get().updateSettings({ pdfDarkStyle: style }),

  resetToPublisherDefault: async () => {
    if (persistDebounceTimer !== null) {
      clearTimeout(persistDebounceTimer);
      persistDebounceTimer = null;
    }
    if (pendingPersist) {
      for (const resolve of pendingPersist.waiters) resolve(get().settings);
      pendingPersist = null;
    }
    persistSeq += 1;

    const activeScope = get().activeScope;
    const isBookScope = activeScope.startsWith('book:');
    const fallbackGlobal: ReaderSettings = {
      ...DEFAULT_READER_SETTINGS,
      updatedAt: Date.now(),
    };
    const fallback: ReaderSettings = { ...fallbackGlobal, scope: activeScope };
    set({ settings: fallback, globalSettings: fallbackGlobal, error: null });

    if (!isTauriEnv()) {
      return fallback;
    }

    try {
      const resetGlobal = await ipc.resetSettings('global');
      const mergedGlobal: ReaderSettings = {
        ...DEFAULT_READER_SETTINGS,
        ...resetGlobal,
        scope: 'global',
      };
      if (isBookScope) {
        const resetBook = await ipc.resetSettings(activeScope);
        const merged = mergeGlobalAndPdfBookSettings(
          mergedGlobal,
          { ...DEFAULT_READER_SETTINGS, ...resetBook },
          activeScope,
        );
        set({ settings: merged, globalSettings: mergedGlobal, error: null });
        return merged;
      }
      set({ settings: mergedGlobal, globalSettings: mergedGlobal, error: null });
      return mergedGlobal;
    } catch (err) {
      const msg = isIpcError(err) ? `${err.code}: ${err.message}` : String(err);
      set({ error: msg });
      return get().settings;
    }
  },
}));
