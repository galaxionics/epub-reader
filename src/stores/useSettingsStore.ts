import { create } from 'zustand';
import { ipc, isIpcError } from '../types/ipc';
import type { BookFormat } from '../types/library';
import type { ReaderSettings, ReaderSettingsPatch, ThemePreset, WidthMode } from '../types/reader';

export const DEFAULT_MAX_WIDTH_PX = 720;
export const DEFAULT_LINE_HEIGHT = 1.65;
export const DEFAULT_PARAGRAPH_SPACING_EM = 0.45;

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  scope: 'global',
  theme: 'default',
  customBgColor: '#FAF8F5',
  fontScale: 100,
  maxWidthPx: DEFAULT_MAX_WIDTH_PX,
  widthMode: 'fit-width',
  epubWidthMode: 'fixed',
  pdfWidthMode: 'fit-width',
  lineHeight: DEFAULT_LINE_HEIGHT,
  paragraphSpacingEm: DEFAULT_PARAGRAPH_SPACING_EM,
  updatedAt: 0,
};

export const MIN_FONT_SCALE = 75;
export const MAX_FONT_SCALE = 200;
export const MIN_MAX_WIDTH_PX = 560;
export const MAX_MAX_WIDTH_PX = 960;
export const MIN_LINE_HEIGHT = 1.35;
export const MAX_LINE_HEIGHT = 2.1;
export const MIN_PARAGRAPH_SPACING_EM = 0.0;
export const MAX_PARAGRAPH_SPACING_EM = 1.2;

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

export interface SettingsState {
  settings: ReaderSettings;
  loaded: boolean;
  error: string | null;

  loadSettings: () => Promise<ReaderSettings>;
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
  resetToPublisherDefault: () => Promise<ReaderSettings>;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: DEFAULT_READER_SETTINGS,
  loaded: false,
  error: null,

  loadSettings: async () => {
    if (!isTauriEnv()) {
      set({ loaded: true, error: null });
      return get().settings;
    }
    try {
      const raw = await ipc.getSettings('global');
      const settings: ReaderSettings = {
        ...DEFAULT_READER_SETTINGS,
        ...raw,
      };
      set({ settings, loaded: true, error: null });
      return settings;
    } catch (err) {
      const msg = isIpcError(err) ? `${err.code}: ${err.message}` : String(err);
      set({ loaded: true, error: msg });
      return get().settings;
    }
  },

  updateSettings: async (patch) => {
    const prev = get().settings;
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

    const optimistic: ReaderSettings = {
      ...prev,
      theme: patch.theme ?? prev.theme,
      customBgColor: patch.customBgColor ? patch.customBgColor.toUpperCase() : prev.customBgColor,
      fontScale: nextFontScale,
      maxWidthPx: nextMaxWidthPx,
      widthMode: patch.widthMode ?? prev.widthMode,
      epubWidthMode: patch.epubWidthMode ?? prev.epubWidthMode,
      pdfWidthMode: patch.pdfWidthMode ?? prev.pdfWidthMode,
      lineHeight: nextLineHeight,
      paragraphSpacingEm: nextParagraphSpacing,
      updatedAt: Date.now(),
    };

    set({ settings: optimistic, error: null });

    if (!isTauriEnv()) {
      return optimistic;
    }

    try {
      const persisted = await ipc.updateSettings({
        scope: 'global',
        theme: patch.theme,
        customBgColor: patch.customBgColor,
        fontScale: patch.fontScale !== undefined ? nextFontScale : undefined,
        maxWidthPx: patch.maxWidthPx !== undefined ? nextMaxWidthPx : undefined,
        widthMode: patch.widthMode,
        epubWidthMode: patch.epubWidthMode,
        pdfWidthMode: patch.pdfWidthMode,
        lineHeight: patch.lineHeight !== undefined ? nextLineHeight : undefined,
        paragraphSpacingEm:
          patch.paragraphSpacingEm !== undefined ? nextParagraphSpacing : undefined,
      });
      set({ settings: { ...DEFAULT_READER_SETTINGS, ...persisted }, error: null });
      return persisted;
    } catch (err) {
      const msg = isIpcError(err) ? `${err.code}: ${err.message}` : String(err);
      set({ settings: prev, error: msg });
      return prev;
    }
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
    const next: WidthMode = current === 'fit-width' ? 'fixed' : 'fit-width';
    return get().setWidthModeForFormat(format, next);
  },

  resetToPublisherDefault: async () => {
    const fallback: ReaderSettings = {
      ...DEFAULT_READER_SETTINGS,
      updatedAt: Date.now(),
    };
    set({ settings: fallback, error: null });

    if (!isTauriEnv()) {
      return fallback;
    }

    try {
      const reset = await ipc.resetSettings('global');
      const merged: ReaderSettings = { ...DEFAULT_READER_SETTINGS, ...reset };
      set({ settings: merged, error: null });
      return merged;
    } catch (err) {
      const msg = isIpcError(err) ? `${err.code}: ${err.message}` : String(err);
      set({ error: msg });
      return get().settings;
    }
  },
}));
