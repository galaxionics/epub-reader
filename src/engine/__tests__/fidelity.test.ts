import { describe, expect, it } from 'vitest';
import {
  BASE_READER_CSS,
  computeScaledPx,
} from '../styleInjector';
import { shouldWrapTable } from '../techBookGuards';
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
import type { ReaderSettings } from '../../types/reader';

function makeSettings(overrides: Partial<ReaderSettings> = {}): ReaderSettings {
  return {
    scope: 'global',
    theme: 'default',
    customBgColor: '#FAF8F5',
    fontScale: 100,
    maxWidthPx: 760,
    updatedAt: 0,
    ...overrides,
  };
}

describe('styleInjector invariants & proportional scaling', () => {
  it('never contains destructive CSS overrides or image inversion filters', () => {
    expect(BASE_READER_CSS).not.toMatch(/font-family\s*:/i);
    expect(BASE_READER_CSS).not.toMatch(/line-height\s*:/i);
    expect(BASE_READER_CSS).not.toMatch(/white-space\s*:\s*pre-wrap/i);
    expect(BASE_READER_CSS).not.toMatch(/invert\s*\(/i);
    expect(BASE_READER_CSS).toMatch(/white-space\s*:\s*pre\s*;/i);
    expect(BASE_READER_CSS).toMatch(/overflow-x\s*:\s*auto\s*;/i);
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

  it('clamps out-of-bounds scale percentages into 75..200', () => {
    expect(computeScaledPx(16, 20)).toBe(12); // 75%
    expect(computeScaledPx(16, 400)).toBe(32); // 200%
  });
});

describe('techBookGuards wide table predicate', () => {
  it('wraps only when table exceeds container width beyond tolerance', () => {
    expect(shouldWrapTable(920, 760)).toBe(true);
    expect(shouldWrapTable(761, 760)).toBe(false);
    expect(shouldWrapTable(762, 760)).toBe(true);
    expect(shouldWrapTable(600, 760)).toBe(false);
    expect(shouldWrapTable(600, 0)).toBe(false);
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
