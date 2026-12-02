import { create } from 'zustand';
import { ipc, isIpcError } from '../types/ipc';
import type { ReaderSettings, ReaderSettingsPatch, ThemePreset } from '../types/reader';

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  scope: 'global',
  theme: 'default',
  customBgColor: '#FAF8F5',
  fontScale: 100,
  maxWidthPx: 760,
  updatedAt: 0,
};

export const MIN_FONT_SCALE = 75;
export const MAX_FONT_SCALE = 200;
export const MIN_MAX_WIDTH_PX = 560;
export const MAX_MAX_WIDTH_PX = 1000;

function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function clampFontScale(value: number): number {
  return Math.max(MIN_FONT_SCALE, Math.min(MAX_FONT_SCALE, Math.round(value)));
}

function clampMaxWidth(value: number): number {
  return Math.max(MIN_MAX_WIDTH_PX, Math.min(MAX_MAX_WIDTH_PX, Math.round(value)));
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
      const settings = await ipc.getSettings('global');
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
    const optimistic: ReaderSettings = {
      ...prev,
      theme: patch.theme ?? prev.theme,
      customBgColor: patch.customBgColor ? patch.customBgColor.toUpperCase() : prev.customBgColor,
      fontScale:
        patch.fontScale !== undefined ? clampFontScale(patch.fontScale) : prev.fontScale,
      maxWidthPx:
        patch.maxWidthPx !== undefined ? clampMaxWidth(patch.maxWidthPx) : prev.maxWidthPx,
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
        fontScale: patch.fontScale !== undefined ? clampFontScale(patch.fontScale) : undefined,
        maxWidthPx: patch.maxWidthPx !== undefined ? clampMaxWidth(patch.maxWidthPx) : undefined,
      });
      set({ settings: persisted, error: null });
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
      set({ settings: reset, error: null });
      return reset;
    } catch (err) {
      const msg = isIpcError(err) ? `${err.code}: ${err.message}` : String(err);
      set({ error: msg });
      return get().settings;
    }
  },
}));
