import { describe, expect, it } from 'vitest';
import {
  BASE_READER_CSS,
  computeMaxImageHeightPx,
  computeScaledPx,
} from '../styleInjector';
import { classifyFigureMedia, shouldWrapTable } from '../techBookGuards';
import {
  contrastRatio,
  hslToRgb,
  isDarkBackground,
  parseCssColor,
  relativeLuminance,
  rescueTextContrastForDarkMode,
  resolveThemePalette,
  rgbToHsl,
  softenBorderForDarkMode,
  softenLightSurfaceForDarkMode,
} from '../darkModeAdapter';
import { useSettingsStore } from '../../stores/useSettingsStore';
import type { ReaderSettings } from '../../types/reader';

function makeSettings(overrides: Partial<ReaderSettings> = {}): ReaderSettings {
  return {
    scope: 'global',
    theme: 'default',
    customBgColor: '#FAF8F5',
    fontScale: 100,
    maxWidthPx: 720,
    widthMode: 'fit-width',
    epubWidthMode: 'fixed',
    pdfWidthMode: 'fit-width',
    lineHeight: 1.65,
    paragraphSpacingEm: 0.45,
    pdfTrimMargins: false,
    pdfDarkStyle: 'soft',
    epubFlowMode: 'scrolled',
    epubColumnMode: 'auto',
    tocDocked: false,
    aiDocked: false,
    libraryViewMode: 'grid',
    dailyGoalMinutes: 30,
    updatedAt: 0,
    ...overrides,
  };
}

describe('styleInjector invariants, editorial baseline & proportional scaling', () => {
  it('never contains destructive CSS overrides or image inversion filters', () => {
    expect(BASE_READER_CSS).not.toMatch(/font-family\s*:/i);
    expect(BASE_READER_CSS).not.toMatch(/line-height\s*:[^;]*!important/i);
    expect(BASE_READER_CSS).not.toMatch(/white-space\s*:\s*pre-wrap/i);
    expect(BASE_READER_CSS).not.toMatch(/invert\s*\(/i);

    // Non-destructive editorial baseline & tech-book safety
    expect(BASE_READER_CSS).toMatch(/line-height\s*:\s*var\(--reader-line-height,\s*1\.65\)/i);
    expect(BASE_READER_CSS).toMatch(/sup,\s*sub\s*\{[^}]*line-height\s*:\s*0\s*;/i);
    expect(BASE_READER_CSS).toMatch(/white-space\s*:\s*pre\s*;/i);
    expect(BASE_READER_CSS).toMatch(/overflow-x\s*:\s*auto\s*;/i);

    // Figure proportion governance & light-tint melt-into-paper
    expect(BASE_READER_CSS).toMatch(
      /max-height\s*:\s*var\(--reader-max-image-height,\s*min\(65vh,\s*580px\)\)\s*!important/i,
    );
    expect(BASE_READER_CSS).toMatch(
      /html\[data-reader-theme-mode="light-tint"\]\s+img[\s\S]*mix-blend-mode\s*:\s*multiply/i,
    );
    expect(BASE_READER_CSS).toMatch(
      /html\[data-reader-theme-mode="dark"\]\s+img\[data-reader-figure="block"\][\s\S]*brightness\(0\.88\)/i,
    );
  });

  it('computes viewport-aware max image height within min(65vh, 580px)', () => {
    expect(computeMaxImageHeightPx(1080)).toBe(580);
    expect(computeMaxImageHeightPx(800)).toBe(520);
    expect(computeMaxImageHeightPx(640)).toBe(416);
    expect(computeMaxImageHeightPx(300)).toBe(240);
    expect(computeMaxImageHeightPx(0)).toBe(580);
  });

  it('preserves exact relative proportions across h1, body, code, and footnote when scaling', () => {
    const base = { h1: 28, body: 16, code: 13.5, footnote: 12 };
    const origH1Ratio = base.h1 / base.body;
    const origCodeRatio = base.code / base.body;
    const origFootnoteRatio = base.footnote / base.body;

    for (const scale of [75, 90, 125, 150, 200]) {
      const scaledH1 = computeScaledPx(base.h1, scale);
      const scaledBody = computeScaledPx(base.body, scale);
      const scaledCode = computeScaledPx(base.code, scale);
      const scaledFootnote = computeScaledPx(base.footnote, scale);

      expect(Math.abs(scaledH1 / scaledBody - origH1Ratio) / origH1Ratio).toBeLessThan(0.005);
      expect(Math.abs(scaledCode / scaledBody - origCodeRatio) / origCodeRatio).toBeLessThan(0.005);
      expect(
        Math.abs(scaledFootnote / scaledBody - origFootnoteRatio) / origFootnoteRatio,
      ).toBeLessThan(0.005);
    }
  });

  it('clamps out-of-bounds scale percentages into 50..200', () => {
    expect(computeScaledPx(16, 20)).toBe(8); // 50%
    expect(computeScaledPx(16, 50)).toBe(8);
    expect(computeScaledPx(16, 75)).toBe(12);
    expect(computeScaledPx(16, 400)).toBe(32); // 200%
  });
});

describe('techBookGuards wide table predicate & figure classification', () => {
  it('wraps only when table exceeds container width beyond tolerance', () => {
    expect(shouldWrapTable(920, 760)).toBe(true);
    expect(shouldWrapTable(761, 760)).toBe(false);
    expect(shouldWrapTable(762, 760)).toBe(true);
    expect(shouldWrapTable(600, 760)).toBe(false);
    expect(shouldWrapTable(600, 0)).toBe(false);
  });

  it('constrains standalone charts (like img.w100 inside figure) while exempting inline icons', () => {
    // Atomic Habits pattern: <figure><div class="w100"><img class="w100"/></div></figure>
    expect(
      classifyFigureMedia({
        tagName: 'IMG',
        className: 'w100',
        inFigure: true,
        hasInlineSiblingText: false,
        isSoleBlockContent: true,
        computedDisplay: 'inline',
        computedFontSizePx: 16,
        renderedHeightPx: 900,
        renderedWidthPx: 1200,
        naturalWidthPx: 1200,
        naturalHeightPx: 900,
      }),
    ).toBe('block');

    // Publisher inline ornament class `img.h1em` must always remain exempt
    expect(
      classifyFigureMedia({
        tagName: 'IMG',
        className: 'h1em',
        inFigure: false,
        hasInlineSiblingText: false,
        isSoleBlockContent: true,
        computedDisplay: 'inline',
        computedFontSizePx: 16,
        renderedHeightPx: 16,
        renderedWidthPx: 16,
        naturalWidthPx: 32,
        naturalHeightPx: 32,
      }),
    ).toBe('inline');

    // Inline math / icon mixed with text inside a paragraph
    expect(
      classifyFigureMedia({
        tagName: 'IMG',
        className: '',
        inFigure: false,
        hasInlineSiblingText: true,
        isSoleBlockContent: false,
        computedDisplay: 'inline',
        computedFontSizePx: 16,
        renderedHeightPx: 18,
        renderedWidthPx: 42,
        naturalWidthPx: 42,
        naturalHeightPx: 18,
      }),
    ).toBe('inline');

    // Standalone diagram inside div without <figure>
    expect(
      classifyFigureMedia({
        tagName: 'SVG',
        className: '',
        inFigure: false,
        hasInlineSiblingText: false,
        isSoleBlockContent: true,
        computedDisplay: 'inline',
        computedFontSizePx: 16,
        renderedHeightPx: 420,
        renderedWidthPx: 640,
        naturalWidthPx: 640,
        naturalHeightPx: 420,
      }),
    ).toBe('block');
  });
});

describe('useSettingsStore format-aware width & typography defaults', () => {
  it('isolates EPUB and PDF width modes and clamps editorial typography settings', async () => {
    const store = useSettingsStore.getState();
    await store.resetToPublisherDefault();

    expect(useSettingsStore.getState().settings.epubWidthMode).toBe('fixed');
    expect(useSettingsStore.getState().settings.pdfWidthMode).toBe('auto');
    expect(useSettingsStore.getState().settings.maxWidthPx).toBe(720);
    expect(useSettingsStore.getState().settings.lineHeight).toBe(1.65);
    expect(useSettingsStore.getState().settings.paragraphSpacingEm).toBe(0.45);

    // Toggling EPUB width must NOT affect PDF width
    await useSettingsStore.getState().toggleWidthModeForFormat('epub');
    expect(useSettingsStore.getState().settings.epubWidthMode).toBe('fit-width');
    expect(useSettingsStore.getState().settings.pdfWidthMode).toBe('auto');

    // Toggling PDF width cycles auto -> fit-width -> fixed -> auto without affecting EPUB
    await useSettingsStore.getState().toggleWidthModeForFormat('pdf');
    expect(useSettingsStore.getState().settings.pdfWidthMode).toBe('fit-width');
    expect(useSettingsStore.getState().settings.epubWidthMode).toBe('fit-width');
    await useSettingsStore.getState().toggleWidthModeForFormat('pdf');
    expect(useSettingsStore.getState().settings.pdfWidthMode).toBe('fixed');
    await useSettingsStore.getState().toggleWidthModeForFormat('pdf');
    expect(useSettingsStore.getState().settings.pdfWidthMode).toBe('auto');

    // Clamps line height & paragraph spacing safely
    await useSettingsStore.getState().setLineHeight(9.9);
    expect(useSettingsStore.getState().settings.lineHeight).toBe(2.1);
    await useSettingsStore.getState().setParagraphSpacingEm(-2);
    expect(useSettingsStore.getState().settings.paragraphSpacingEm).toBe(0);

    // Reset restores both format defaults and editorial typography baseline
    await useSettingsStore.getState().resetToPublisherDefault();
    expect(useSettingsStore.getState().settings.epubWidthMode).toBe('fixed');
    expect(useSettingsStore.getState().settings.pdfWidthMode).toBe('auto');
    expect(useSettingsStore.getState().settings.lineHeight).toBe(1.65);
    expect(useSettingsStore.getState().settings.paragraphSpacingEm).toBe(0.45);
  });
});

describe('darkModeAdapter WCAG 2.1 & Gentle Fidelity color science', () => {
  it('parses hex, rgb, rgba, CSS4 rgb, and transparent accurately', () => {
    expect(parseCssColor('#1C1E24')).toEqual({ r: 28, g: 30, b: 36, a: 1 });
    expect(parseCssColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseCssColor('rgb(10, 20, 30)')).toEqual({ r: 10, g: 20, b: 30, a: 1 });
    expect(parseCssColor('rgba(255, 0, 128, 0.5)')).toEqual({ r: 255, g: 0, b: 128, a: 0.5 });
    expect(parseCssColor('rgb(12 34 56 / 50%)')).toEqual({ r: 12, g: 34, b: 56, a: 0.5 });
    expect(parseCssColor('transparent')).toEqual({ r: 0, g: 0, b: 0, a: 0 });
  });

  it('computes exact WCAG 2.1 contrast ratios', () => {
    const white = { r: 255, g: 255, b: 255 };
    const black = { r: 0, g: 0, b: 0 };
    expect(contrastRatio(white, black)).toBeCloseTo(21, 2);
    expect(contrastRatio(white, white)).toBeCloseTo(1, 2);
    expect(relativeLuminance(black)).toBeCloseTo(0, 5);
    expect(relativeLuminance(white)).toBeCloseTo(1, 5);
  });

  it('softens glaring light surfaces into 14%–22% HSL lightness while preserving semantic hue', () => {
    const white = parseCssColor('#FFFFFF')!;
    const softWhite = softenLightSurfaceForDarkMode(white)!;
    const softWhiteHsl = rgbToHsl(softWhite.r, softWhite.g, softWhite.b);
    expect(softWhiteHsl.l).toBeGreaterThanOrEqual(0.14);
    expect(softWhiteHsl.l).toBeLessThanOrEqual(0.22);

    // Warm yellow warning callout (#FFF8DC) preserves warm amber hue (~48 deg)
    const warningBg = parseCssColor('#FFF8DC')!;
    const softWarning = softenLightSurfaceForDarkMode(warningBg)!;
    const origHsl = rgbToHsl(warningBg.r, warningBg.g, warningBg.b);
    const softHsl = rgbToHsl(softWarning.r, softWarning.g, softWarning.b);
    expect(Math.abs(softHsl.h - origHsl.h)).toBeLessThan(12);
    expect(softHsl.l).toBeGreaterThanOrEqual(0.14);
    expect(softHsl.l).toBeLessThanOrEqual(0.22);

    // Already dark surface is left untouched
    expect(softenLightSurfaceForDarkMode(parseCssColor('#262B36')!)).toBeNull();

    // Bright border gets softened
    const brightBorder = softenBorderForDarkMode(parseCssColor('#E5E7EB')!)!;
    expect(relativeLuminance(brightBorder)).toBeLessThan(0.15);
  });

  it('rescues low-contrast dark text while preserving syntax-highlighting hues and avoiding harsh #FFFFFF', () => {
    const darkCanvas = parseCssColor('#1C1E24')!;

    // Plain black body text -> soft off-white (not glaring #FFFFFF), WCAG >= 4.8
    const blackRescued = rescueTextContrastForDarkMode(parseCssColor('#000000')!, darkCanvas)!;
    expect(contrastRatio(blackRescued, darkCanvas)).toBeGreaterThanOrEqual(4.8);
    expect(blackRescued.r).toBeLessThan(240);

    // Dark blue code keyword (#000080) -> keeps blue hue, WCAG >= 4.8
    const darkBlue = parseCssColor('#000080')!;
    const rescuedBlue = rescueTextContrastForDarkMode(darkBlue, darkCanvas)!;
    expect(contrastRatio(rescuedBlue, darkCanvas)).toBeGreaterThanOrEqual(4.8);
    expect(rescuedBlue.b).toBeGreaterThan(rescuedBlue.r);
    expect(rescuedBlue.b).toBeGreaterThan(rescuedBlue.g);

    // Dark green string (#006400) -> keeps green hue, WCAG >= 4.8
    const darkGreen = parseCssColor('#006400')!;
    const rescuedGreen = rescueTextContrastForDarkMode(darkGreen, darkCanvas)!;
    expect(contrastRatio(rescuedGreen, darkCanvas)).toBeGreaterThanOrEqual(4.8);
    expect(rescuedGreen.g).toBeGreaterThan(rescuedGreen.r);
    expect(rescuedGreen.g).toBeGreaterThan(rescuedGreen.b);

    // Already readable bright syntax orange (#FFA040) -> untouched (null)
    expect(rescueTextContrastForDarkMode(parseCssColor('#FFA040')!, darkCanvas)).toBeNull();
  });

  it('resolves all 4 theme presets and auto-detects dark vs light custom backgrounds', () => {
    expect(resolveThemePalette(makeSettings({ theme: 'default' })).isDefault).toBe(true);
    expect(resolveThemePalette(makeSettings({ theme: 'sepia' })).readerBg).toBe('#F4ECD8');
    expect(resolveThemePalette(makeSettings({ theme: 'soft-gray' })).readerBg).toBe('#E8EAED');
    expect(resolveThemePalette(makeSettings({ theme: 'dark' })).isDark).toBe(true);

    const darkCustom = resolveThemePalette(
      makeSettings({ theme: 'custom', customBgColor: '#101820' }),
    );
    expect(darkCustom.isDark).toBe(true);
    expect(darkCustom.readerFg).toBe('#D8DCE3');

    const lightCustom = resolveThemePalette(
      makeSettings({ theme: 'custom', customBgColor: '#F6FBF4' }),
    );
    expect(lightCustom.isDark).toBe(false);
    expect(lightCustom.readerFg).toBe('#1F2328');

    expect(isDarkBackground('#1C1E24')).toBe(true);
    expect(isDarkBackground('#F4ECD8')).toBe(false);

    // Sanity round-trip on RGB <-> HSL
    const roundTrip = hslToRgb(210, 0.5, 0.6);
    expect(roundTrip.b).toBeGreaterThan(roundTrip.r);
  });
});
