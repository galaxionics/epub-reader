import { create } from 'zustand';
import { ipc, isIpcError } from '../types/ipc';
import type { BookFormat } from '../types/library';
import type {
  EpubColumnMode,
  EpubFlowMode,
  FontWeightBoost,
  LibraryViewMode,
  PdfDarkStyle,
  PdfViewMode,
  ProseAlign,
  ProseFontFamily,
  ReaderSettings,
  ReaderSettingsPatch,
  RunningChromeMode,
  ThemePreset,
  WidthMode,
} from '../types/reader';

export const DEFAULT_MAX_WIDTH_PX = 720;
export const DEFAULT_LINE_HEIGHT = 1.65;
export const DEFAULT_PARAGRAPH_SPACING_EM = 0.45;
export const DEFAULT_PDF_TRIM_MARGINS = false;
export const DEFAULT_PDF_DARK_STYLE: PdfDarkStyle = 'soft';
export const DEFAULT_EPUB_FLOW_MODE: EpubFlowMode = 'scrolled';
export const DEFAULT_EPUB_COLUMN_MODE: EpubColumnMode = 'auto';
export const DEFAULT_TOC_DOCKED = false;
export const DEFAULT_AI_DOCKED = false;
export const DEFAULT_LIBRARY_VIEW_MODE: LibraryViewMode = 'grid';
export const DEFAULT_DAILY_GOAL_MINUTES = 30;
export const DEFAULT_PROSE_FONT_FAMILY: ProseFontFamily = 'original';
export const DEFAULT_FONT_WEIGHT_BOOST: FontWeightBoost = 0;
export const DEFAULT_PROSE_ALIGN: ProseAlign = 'original';
export const DEFAULT_RUNNING_CHROME_MODE: RunningChromeMode = 'minimal';
export const DEFAULT_PDF_VIEW_MODE: PdfViewMode = 'scroll-single';
export const DEFAULT_PDF_COVER_ALONE = true;
export const DEFAULT_PDF_ROTATION_DEG = 0;
export const DEFAULT_PDF_PAGE_ROTATIONS = '{}';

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
  epubFlowMode: DEFAULT_EPUB_FLOW_MODE,
  epubColumnMode: DEFAULT_EPUB_COLUMN_MODE,
  tocDocked: DEFAULT_TOC_DOCKED,
  aiDocked: DEFAULT_AI_DOCKED,
  libraryViewMode: DEFAULT_LIBRARY_VIEW_MODE,
  dailyGoalMinutes: DEFAULT_DAILY_GOAL_MINUTES,
  proseFontFamily: DEFAULT_PROSE_FONT_FAMILY,
  fontWeightBoost: DEFAULT_FONT_WEIGHT_BOOST,
  proseAlign: DEFAULT_PROSE_ALIGN,
  runningChromeMode: DEFAULT_RUNNING_CHROME_MODE,
  pdfViewMode: DEFAULT_PDF_VIEW_MODE,
  pdfCoverAlone: DEFAULT_PDF_COVER_ALONE,
  pdfRotationDeg: DEFAULT_PDF_ROTATION_DEG,
  pdfPageRotations: DEFAULT_PDF_PAGE_ROTATIONS,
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
export const MIN_DAILY_GOAL_MINUTES = 5;
export const MAX_DAILY_GOAL_MINUTES = 480;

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

function clampDailyGoal(value: number): number {
  const safe = Number.isFinite(value) ? Math.round(value) : DEFAULT_DAILY_GOAL_MINUTES;
  return Math.max(MIN_DAILY_GOAL_MINUTES, Math.min(MAX_DAILY_GOAL_MINUTES, safe));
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
  format: BookFormat | null;
  patch: ReaderSettingsPatch;
  waiters: Array<(s: ReaderSettings) => void>;
} | null = null;

/**
 * Combines global appearance/workspace settings with per-book layout overrides
 * for either PDF or EPUB books.
 */
export function mergeGlobalAndBookSettings(
  globalSettings: ReaderSettings,
  bookRow: ReaderSettings,
  bookScope: string,
  format: BookFormat,
): ReaderSettings {
  if (format === 'pdf') {
    return {
      ...globalSettings,
      scope: bookScope,
      fontScale: bookRow.fontScale,
      maxWidthPx: bookRow.maxWidthPx,
      pdfWidthMode: bookRow.pdfWidthMode,
      pdfTrimMargins: bookRow.pdfTrimMargins,
      pdfDarkStyle: bookRow.pdfDarkStyle,
      pdfViewMode: bookRow.pdfViewMode ?? DEFAULT_PDF_VIEW_MODE,
      pdfCoverAlone: bookRow.pdfCoverAlone ?? DEFAULT_PDF_COVER_ALONE,
      pdfRotationDeg: bookRow.pdfRotationDeg ?? DEFAULT_PDF_ROTATION_DEG,
      pdfPageRotations: bookRow.pdfPageRotations ?? DEFAULT_PDF_PAGE_ROTATIONS,
      updatedAt: Math.max(globalSettings.updatedAt, bookRow.updatedAt),
    };
  }

  return {
    ...globalSettings,
    scope: bookScope,
    fontScale: bookRow.fontScale,
    maxWidthPx: bookRow.maxWidthPx,
    epubWidthMode: bookRow.epubWidthMode,
    epubFlowMode: bookRow.epubFlowMode,
    epubColumnMode: bookRow.epubColumnMode,
    lineHeight: bookRow.lineHeight,
    paragraphSpacingEm: bookRow.paragraphSpacingEm,
    proseFontFamily: bookRow.proseFontFamily ?? DEFAULT_PROSE_FONT_FAMILY,
    fontWeightBoost: bookRow.fontWeightBoost ?? DEFAULT_FONT_WEIGHT_BOOST,
    proseAlign: bookRow.proseAlign ?? DEFAULT_PROSE_ALIGN,
    updatedAt: Math.max(globalSettings.updatedAt, bookRow.updatedAt),
  };
}

export interface SettingsState {
  settings: ReaderSettings;
  globalSettings: ReaderSettings;
  activeScope: string;
  activeBookFormat: BookFormat | null;
  loaded: boolean;
  error: string | null;

  loadSettings: () => Promise<ReaderSettings>;
  loadBookSettings: (bookId: string, format: BookFormat) => Promise<ReaderSettings>;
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
  setEpubFlowMode: (mode: EpubFlowMode) => Promise<ReaderSettings>;
  setEpubColumnMode: (mode: EpubColumnMode) => Promise<ReaderSettings>;
  setTocDocked: (docked: boolean) => Promise<ReaderSettings>;
  setAiDocked: (docked: boolean) => Promise<ReaderSettings>;
  setLibraryViewMode: (mode: LibraryViewMode) => Promise<ReaderSettings>;
  setDailyGoalMinutes: (minutes: number) => Promise<ReaderSettings>;
  setProseFontFamily: (family: ProseFontFamily) => Promise<ReaderSettings>;
  setFontWeightBoost: (boost: FontWeightBoost) => Promise<ReaderSettings>;
  setProseAlign: (align: ProseAlign) => Promise<ReaderSettings>;
  setRunningChromeMode: (mode: RunningChromeMode) => Promise<ReaderSettings>;
  setPdfViewMode: (mode: PdfViewMode) => Promise<ReaderSettings>;
  setPdfCoverAlone: (alone: boolean) => Promise<ReaderSettings>;
  setPdfRotationDeg: (deg: number) => Promise<ReaderSettings>;
  setPdfPageRotations: (rotationsJson: string) => Promise<ReaderSettings>;
  resetToPublisherDefault: () => Promise<ReaderSettings>;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: DEFAULT_READER_SETTINGS,
  globalSettings: DEFAULT_READER_SETTINGS,
  activeScope: 'global',
  activeBookFormat: null,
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
      const { activeScope, activeBookFormat } = get();
      const isGlobalActive = activeScope === 'global' || !activeBookFormat;
      set({
        globalSettings,
        settings: isGlobalActive
          ? globalSettings
          : {
              ...get().settings,
              theme: globalSettings.theme,
              customBgColor: globalSettings.customBgColor,
              tocDocked: globalSettings.tocDocked,
              aiDocked: globalSettings.aiDocked,
              libraryViewMode: globalSettings.libraryViewMode,
              dailyGoalMinutes: globalSettings.dailyGoalMinutes,
              runningChromeMode: globalSettings.runningChromeMode,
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

  loadBookSettings: async (bookId: string, format: BookFormat) => {
    const scope = makeBookSettingsScope(bookId);
    const globalSettings = get().globalSettings;
    const defaultBookRow: ReaderSettings =
      format === 'pdf'
        ? {
            ...DEFAULT_READER_SETTINGS,
            pdfDarkStyle: globalSettings.pdfDarkStyle,
          }
        : {
            ...DEFAULT_READER_SETTINGS,
            fontScale: globalSettings.fontScale,
            maxWidthPx: globalSettings.maxWidthPx,
            epubWidthMode: globalSettings.epubWidthMode,
            epubFlowMode: globalSettings.epubFlowMode,
            epubColumnMode: globalSettings.epubColumnMode,
            lineHeight: globalSettings.lineHeight,
            paragraphSpacingEm: globalSettings.paragraphSpacingEm,
          };

    if (!isTauriEnv()) {
      const merged = mergeGlobalAndBookSettings(globalSettings, defaultBookRow, scope, format);
      set({ activeScope: scope, activeBookFormat: format, settings: merged, error: null });
      return merged;
    }

    try {
      const raw = await ipc.getSettings(scope);
      const hasDedicatedBookRow = raw.scope === scope;
      const bookRow: ReaderSettings = hasDedicatedBookRow
        ? { ...DEFAULT_READER_SETTINGS, ...raw }
        : {
            ...defaultBookRow,
            ...(format === 'pdf'
              ? { pdfDarkStyle: raw.pdfDarkStyle ?? globalSettings.pdfDarkStyle }
              : {}),
          };
      const merged = mergeGlobalAndBookSettings(globalSettings, bookRow, scope, format);
      set({ activeScope: scope, activeBookFormat: format, settings: merged, error: null });
      return merged;
    } catch (err) {
      const msg = isIpcError(err) ? `${err.code}: ${err.message}` : String(err);
      const fallback = mergeGlobalAndBookSettings(globalSettings, defaultBookRow, scope, format);
      set({ activeScope: scope, activeBookFormat: format, settings: fallback, error: msg });
      return fallback;
    }
  },

  loadBookPdfSettings: (bookId: string) => get().loadBookSettings(bookId, 'pdf'),

  restoreGlobalSettings: () => {
    const globalSettings = get().globalSettings;
    set({ activeScope: 'global', activeBookFormat: null, settings: globalSettings });
  },

  flushPendingSettings: async () => {
    if (persistDebounceTimer !== null) {
      clearTimeout(persistDebounceTimer);
      persistDebounceTimer = null;
    }
    const pending = pendingPersist;
    pendingPersist = null;
    if (!pending) return;

    const { scope, format, patch, waiters } = pending;
    const isBookScope = scope.startsWith('book:') && format !== null;
    const reqSeq = persistSeq;
    const currentSettings = get().settings;
    const currentGlobal = get().globalSettings;

    if (!isTauriEnv()) {
      for (const resolve of waiters) resolve(currentSettings);
      return;
    }

    const hasGlobalField =
      !isBookScope ||
      patch.theme !== undefined ||
      patch.customBgColor !== undefined ||
      patch.tocDocked !== undefined ||
      patch.aiDocked !== undefined ||
      patch.libraryViewMode !== undefined ||
      patch.dailyGoalMinutes !== undefined ||
      patch.runningChromeMode !== undefined;

    const hasBookField =
      isBookScope &&
      (format === 'pdf'
        ? patch.fontScale !== undefined ||
          patch.maxWidthPx !== undefined ||
          patch.pdfWidthMode !== undefined ||
          patch.pdfTrimMargins !== undefined ||
          patch.pdfDarkStyle !== undefined ||
          patch.pdfViewMode !== undefined ||
          patch.pdfCoverAlone !== undefined ||
          patch.pdfRotationDeg !== undefined ||
          patch.pdfPageRotations !== undefined ||
          patch.widthMode !== undefined
        : patch.fontScale !== undefined ||
          patch.maxWidthPx !== undefined ||
          patch.epubWidthMode !== undefined ||
          patch.epubFlowMode !== undefined ||
          patch.epubColumnMode !== undefined ||
          patch.lineHeight !== undefined ||
          patch.paragraphSpacingEm !== undefined ||
          patch.proseFontFamily !== undefined ||
          patch.fontWeightBoost !== undefined ||
          patch.proseAlign !== undefined ||
          patch.widthMode !== undefined);

    try {
      let persistedGlobal = currentGlobal;
      if (hasGlobalField) {
        const gRaw = await ipc.updateSettings({
          scope: 'global',
          theme: patch.theme,
          customBgColor: patch.customBgColor,
          tocDocked: patch.tocDocked,
          aiDocked: patch.aiDocked,
          libraryViewMode: patch.libraryViewMode,
          dailyGoalMinutes: patch.dailyGoalMinutes,
          runningChromeMode: patch.runningChromeMode,
          ...(isBookScope
            ? {}
            : {
                fontScale: patch.fontScale,
                maxWidthPx: patch.maxWidthPx,
                widthMode: patch.widthMode,
                epubWidthMode: patch.epubWidthMode,
                pdfWidthMode: patch.pdfWidthMode,
                lineHeight: patch.lineHeight,
                paragraphSpacingEm: patch.paragraphSpacingEm,
                pdfTrimMargins: patch.pdfTrimMargins,
                pdfDarkStyle: patch.pdfDarkStyle,
                epubFlowMode: patch.epubFlowMode,
                epubColumnMode: patch.epubColumnMode,
                proseFontFamily: patch.proseFontFamily,
                fontWeightBoost: patch.fontWeightBoost,
                proseAlign: patch.proseAlign,
                pdfViewMode: patch.pdfViewMode,
                pdfCoverAlone: patch.pdfCoverAlone,
                pdfRotationDeg: patch.pdfRotationDeg,
                pdfPageRotations: patch.pdfPageRotations,
              }),
        });
        persistedGlobal = { ...DEFAULT_READER_SETTINGS, ...gRaw, scope: 'global' };
      }

      if (hasBookField && format) {
        const bRaw = await ipc.updateSettings(
          format === 'pdf'
            ? {
                scope,
                fontScale: patch.fontScale,
                maxWidthPx: patch.maxWidthPx,
                widthMode: patch.widthMode,
                pdfWidthMode: patch.pdfWidthMode,
                pdfTrimMargins: patch.pdfTrimMargins,
                pdfDarkStyle: patch.pdfDarkStyle,
                pdfViewMode: patch.pdfViewMode,
                pdfCoverAlone: patch.pdfCoverAlone,
                pdfRotationDeg: patch.pdfRotationDeg,
                pdfPageRotations: patch.pdfPageRotations,
              }
            : {
                scope,
                fontScale: patch.fontScale,
                maxWidthPx: patch.maxWidthPx,
                widthMode: patch.widthMode,
                epubWidthMode: patch.epubWidthMode,
                epubFlowMode: patch.epubFlowMode,
                epubColumnMode: patch.epubColumnMode,
                lineHeight: patch.lineHeight,
                paragraphSpacingEm: patch.paragraphSpacingEm,
                proseFontFamily: patch.proseFontFamily,
                fontWeightBoost: patch.fontWeightBoost,
                proseAlign: patch.proseAlign,
              },
        );
        const merged = mergeGlobalAndBookSettings(
          persistedGlobal,
          { ...DEFAULT_READER_SETTINGS, ...bRaw },
          scope,
          format,
        );
        if (reqSeq === persistSeq && get().activeScope === scope) {
          set({ settings: merged, globalSettings: persistedGlobal, error: null });
        }
        for (const resolve of waiters) resolve(merged);
        return;
      }

      const finalSettings =
        isBookScope && format
          ? mergeGlobalAndBookSettings(persistedGlobal, currentSettings, scope, format)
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
    const activeBookFormat = get().activeBookFormat;
    const isBookScope = activeScope.startsWith('book:') && activeBookFormat !== null;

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
    const nextDailyGoal =
      patch.dailyGoalMinutes !== undefined
        ? clampDailyGoal(patch.dailyGoalMinutes)
        : prev.dailyGoalMinutes;

    const normalizedPatch: ReaderSettingsPatch = {
      ...patch,
      ...(patch.customBgColor ? { customBgColor: patch.customBgColor.toUpperCase() } : {}),
      ...(patch.fontScale !== undefined ? { fontScale: nextFontScale } : {}),
      ...(patch.maxWidthPx !== undefined ? { maxWidthPx: nextMaxWidthPx } : {}),
      ...(patch.lineHeight !== undefined ? { lineHeight: nextLineHeight } : {}),
      ...(patch.paragraphSpacingEm !== undefined
        ? { paragraphSpacingEm: nextParagraphSpacing }
        : {}),
      ...(patch.dailyGoalMinutes !== undefined ? { dailyGoalMinutes: nextDailyGoal } : {}),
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
      epubFlowMode: normalizedPatch.epubFlowMode ?? prev.epubFlowMode,
      epubColumnMode: normalizedPatch.epubColumnMode ?? prev.epubColumnMode,
      tocDocked: normalizedPatch.tocDocked ?? prev.tocDocked,
      aiDocked: normalizedPatch.aiDocked ?? prev.aiDocked,
      libraryViewMode: normalizedPatch.libraryViewMode ?? prev.libraryViewMode,
      dailyGoalMinutes: nextDailyGoal,
      proseFontFamily: normalizedPatch.proseFontFamily ?? prev.proseFontFamily,
      fontWeightBoost: normalizedPatch.fontWeightBoost ?? prev.fontWeightBoost,
      proseAlign: normalizedPatch.proseAlign ?? prev.proseAlign,
      runningChromeMode: normalizedPatch.runningChromeMode ?? prev.runningChromeMode,
      pdfViewMode: normalizedPatch.pdfViewMode ?? prev.pdfViewMode,
      pdfCoverAlone: normalizedPatch.pdfCoverAlone ?? prev.pdfCoverAlone,
      pdfRotationDeg: normalizedPatch.pdfRotationDeg ?? prev.pdfRotationDeg,
      pdfPageRotations: normalizedPatch.pdfPageRotations ?? prev.pdfPageRotations,
      updatedAt: Date.now(),
    };

    const hasGlobalField =
      !isBookScope ||
      normalizedPatch.theme !== undefined ||
      normalizedPatch.customBgColor !== undefined ||
      normalizedPatch.tocDocked !== undefined ||
      normalizedPatch.aiDocked !== undefined ||
      normalizedPatch.libraryViewMode !== undefined ||
      normalizedPatch.dailyGoalMinutes !== undefined ||
      normalizedPatch.runningChromeMode !== undefined;

    const nextGlobal: ReaderSettings = hasGlobalField
      ? {
          ...prevGlobal,
          theme: normalizedPatch.theme ?? prevGlobal.theme,
          customBgColor: normalizedPatch.customBgColor ?? prevGlobal.customBgColor,
          tocDocked: normalizedPatch.tocDocked ?? prevGlobal.tocDocked,
          aiDocked: normalizedPatch.aiDocked ?? prevGlobal.aiDocked,
          libraryViewMode: normalizedPatch.libraryViewMode ?? prevGlobal.libraryViewMode,
          runningChromeMode: normalizedPatch.runningChromeMode ?? prevGlobal.runningChromeMode,
          dailyGoalMinutes:
            normalizedPatch.dailyGoalMinutes !== undefined
              ? nextDailyGoal
              : prevGlobal.dailyGoalMinutes,
          ...(isBookScope
            ? {}
            : {
                fontScale: nextFontScale,
                maxWidthPx: nextMaxWidthPx,
                widthMode: normalizedPatch.widthMode ?? prevGlobal.widthMode,
                epubWidthMode: normalizedPatch.epubWidthMode ?? prevGlobal.epubWidthMode,
                pdfWidthMode: normalizedPatch.pdfWidthMode ?? prevGlobal.pdfWidthMode,
                lineHeight: nextLineHeight,
                paragraphSpacingEm: nextParagraphSpacing,
                pdfTrimMargins: normalizedPatch.pdfTrimMargins ?? prevGlobal.pdfTrimMargins,
                pdfDarkStyle: normalizedPatch.pdfDarkStyle ?? prevGlobal.pdfDarkStyle,
                epubFlowMode: normalizedPatch.epubFlowMode ?? prevGlobal.epubFlowMode,
                epubColumnMode: normalizedPatch.epubColumnMode ?? prevGlobal.epubColumnMode,
                proseFontFamily: normalizedPatch.proseFontFamily ?? prevGlobal.proseFontFamily,
                fontWeightBoost: normalizedPatch.fontWeightBoost ?? prevGlobal.fontWeightBoost,
                proseAlign: normalizedPatch.proseAlign ?? prevGlobal.proseAlign,
                pdfViewMode: normalizedPatch.pdfViewMode ?? prevGlobal.pdfViewMode,
                pdfCoverAlone: normalizedPatch.pdfCoverAlone ?? prevGlobal.pdfCoverAlone,
                pdfRotationDeg: normalizedPatch.pdfRotationDeg ?? prevGlobal.pdfRotationDeg,
                pdfPageRotations: normalizedPatch.pdfPageRotations ?? prevGlobal.pdfPageRotations,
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
          format: activeBookFormat,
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
      ? get().updateSettings({ pdfWidthMode: widthMode, fontScale: 100 })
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

  setEpubFlowMode: (mode) => get().updateSettings({ epubFlowMode: mode }),

  setEpubColumnMode: (mode) => get().updateSettings({ epubColumnMode: mode }),

  setTocDocked: (docked) => get().updateSettings({ tocDocked: docked }),

  setAiDocked: (docked) => get().updateSettings({ aiDocked: docked }),

  setLibraryViewMode: (mode) => get().updateSettings({ libraryViewMode: mode }),

  setDailyGoalMinutes: (minutes) =>
    get().updateSettings({ dailyGoalMinutes: clampDailyGoal(minutes) }),

  setProseFontFamily: (family) => get().updateSettings({ proseFontFamily: family }),

  setFontWeightBoost: (boost) => get().updateSettings({ fontWeightBoost: boost }),

  setProseAlign: (align) => get().updateSettings({ proseAlign: align }),

  setRunningChromeMode: (mode) => get().updateSettings({ runningChromeMode: mode }),

  setPdfViewMode: (mode) => get().updateSettings({ pdfViewMode: mode }),

  setPdfCoverAlone: (alone) => get().updateSettings({ pdfCoverAlone: alone }),

  setPdfRotationDeg: (deg) => {
    const norm = (((Math.round(deg) % 360) + 360) % 360);
    return get().updateSettings({ pdfRotationDeg: Math.round(norm / 90) * 90 % 360 });
  },

  setPdfPageRotations: (rotationsJson) =>
    get().updateSettings({ pdfPageRotations: rotationsJson }),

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
    const activeBookFormat = get().activeBookFormat;
    const isBookScope = activeScope.startsWith('book:') && activeBookFormat !== null;
    const prevGlobal = get().globalSettings;

    if (isBookScope && activeBookFormat) {
      const resetBook = mergeGlobalAndBookSettings(
        prevGlobal,
        {
          ...DEFAULT_READER_SETTINGS,
          pdfDarkStyle: prevGlobal.pdfDarkStyle,
        },
        activeScope,
        activeBookFormat,
      );
      set({ settings: resetBook, error: null });
      if (!isTauriEnv()) return resetBook;
      try {
        const raw = await ipc.resetSettings(activeScope);
        const merged = mergeGlobalAndBookSettings(
          prevGlobal,
          { ...DEFAULT_READER_SETTINGS, ...raw },
          activeScope,
          activeBookFormat,
        );
        set({ settings: merged, error: null });
        return merged;
      } catch (err) {
        const msg = isIpcError(err) ? `${err.code}: ${err.message}` : String(err);
        set({ error: msg });
        return get().settings;
      }
    }

    const fallbackGlobal: ReaderSettings = {
      ...DEFAULT_READER_SETTINGS,
      tocDocked: prevGlobal.tocDocked,
      aiDocked: prevGlobal.aiDocked,
      libraryViewMode: prevGlobal.libraryViewMode,
      dailyGoalMinutes: prevGlobal.dailyGoalMinutes,
      updatedAt: Date.now(),
    };
    set({ settings: fallbackGlobal, globalSettings: fallbackGlobal, error: null });

    if (!isTauriEnv()) {
      return fallbackGlobal;
    }

    try {
      const resetGlobal = await ipc.resetSettings('global');
      const mergedGlobal: ReaderSettings = {
        ...DEFAULT_READER_SETTINGS,
        ...resetGlobal,
        scope: 'global',
      };
      set({ settings: mergedGlobal, globalSettings: mergedGlobal, error: null });
      return mergedGlobal;
    } catch (err) {
      const msg = isIpcError(err) ? `${err.code}: ${err.message}` : String(err);
      set({ error: msg });
      return get().settings;
    }
  },
}));
