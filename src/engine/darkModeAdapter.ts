import type { ReaderSettings, ThemePreset } from '../types/reader';

export interface RgbaColor {
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
  a: number; // 0..1
}

export interface HslColor {
  h: number; // 0..360
  s: number; // 0..1
  l: number; // 0..1
}

export interface ThemePalette {
  theme: ThemePreset;
  isDefault: boolean;
  isDark: boolean;
  chromeBg: string;
  chromeSurface: string;
  chromeBorder: string;
  chromeFg: string;
  chromeFgMuted: string;
  readerBg: string;
  readerFg: string;
}

export interface OpticalTokens {
  glassBg: string;
  glassBgStrong: string;
  glassBgSubtle: string;
  glassBorder: string;
  glassRimTop: string;
  glassShadowSm: string;
  glassShadowMd: string;
  glassShadowLg: string;
  hoverSurface: string;
  activeSurface: string;
  accentSoft: string;
  accentRing: string;
}

type TrackedCssProp =
  | 'color'
  | 'background-color'
  | 'border-top-color'
  | 'border-right-color'
  | 'border-bottom-color'
  | 'border-left-color';

type SavedInlineMap = Partial<Record<TrackedCssProp, { value: string; priority: string }>>;

const savedStylesByDoc = new WeakMap<Document, Map<HTMLElement, SavedInlineMap>>();

const SURFACE_SELECTOR =
  'body, div, section, article, aside, blockquote, pre, table, thead, tbody, tfoot, tr, th, td, figure, figcaption, nav, header, footer, details, summary, dl, dt, dd';

const EXEMPT_MEDIA_TAGS = new Set([
  'IMG',
  'SVG',
  'VIDEO',
  'CANVAS',
  'PICTURE',
  'AUDIO',
  'OBJECT',
  'EMBED',
  'IFRAME',
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
]);

// =============================================================================
// Pure Color Science Utilities (WCAG 2.1 + HSL)
// =============================================================================

export function parseCssColor(input: string | null | undefined): RgbaColor | null {
  if (!input) return null;
  const s = input.trim().toLowerCase();
  if (!s || s === 'none' || s === 'initial' || s === 'inherit' || s === 'currentcolor') {
    return null;
  }
  if (s === 'transparent') {
    return { r: 0, g: 0, b: 0, a: 0 };
  }

  // Hex: #RGB, #RGBA, #RRGGBB, #RRGGBBAA
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
      if ([r, g, b, a].some(Number.isNaN)) return null;
      return { r, g, b, a };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if ([r, g, b, a].some(Number.isNaN)) return null;
      return { r, g, b, a };
    }
    return null;
  }

  // rgb(r, g, b), rgba(r, g, b, a), rgb(r g b / a)
  const fnMatch = /^rgba?\(\s*([^)]+)\s*\)$/.exec(s);
  if (fnMatch) {
    const body = fnMatch[1].replace(/\s*\/\s*/, ' , ');
    const parts = body.split(/[\s,]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const parseChannel = (token: string): number => {
      if (token.endsWith('%')) {
        return Math.round((parseFloat(token) / 100) * 255);
      }
      return Math.round(parseFloat(token));
    };
    const r = Math.max(0, Math.min(255, parseChannel(parts[0])));
    const g = Math.max(0, Math.min(255, parseChannel(parts[1])));
    const b = Math.max(0, Math.min(255, parseChannel(parts[2])));
    let a = 1;
    if (parts[3] !== undefined) {
      a = parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
      a = Math.max(0, Math.min(1, a));
    }
    if ([r, g, b, a].some(Number.isNaN)) return null;
    return { r, g, b, a };
  }

  return null;
}

export function formatRgb(color: RgbaColor): string {
  const r = Math.max(0, Math.min(255, Math.round(color.r)));
  const g = Math.max(0, Math.min(255, Math.round(color.g)));
  const b = Math.max(0, Math.min(255, Math.round(color.b)));
  if (color.a >= 0.999) {
    return `rgb(${r}, ${g}, ${b})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${Number(color.a.toFixed(3))})`;
}

export function formatHex(color: Pick<RgbaColor, 'r' | 'g' | 'b'>): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toHex(color.r)}${toHex(color.g)}${toHex(color.b)}`;
}

function linearizeChannel(channel255: number): number {
  const c = Math.max(0, Math.min(1, channel255 / 255));
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** WCAG 2.1 relative luminance (0.0 for black .. 1.0 for white). */
export function relativeLuminance(color: Pick<RgbaColor, 'r' | 'g' | 'b'>): number {
  return (
    0.2126 * linearizeChannel(color.r) +
    0.7152 * linearizeChannel(color.g) +
    0.0722 * linearizeChannel(color.b)
  );
}

/** Alpha-composite foreground over an opaque background. */
export function blendOver(fg: RgbaColor, bg: Pick<RgbaColor, 'r' | 'g' | 'b'>): RgbaColor {
  const a = Math.max(0, Math.min(1, fg.a));
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
}

/** WCAG 2.1 contrast ratio (1.0 .. 21.0). */
export function contrastRatio(
  c1: Pick<RgbaColor, 'r' | 'g' | 'b'>,
  c2: Pick<RgbaColor, 'r' | 'g' | 'b'>,
): number {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function rgbToHsl(r255: number, g255: number, b255: number): HslColor {
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;

  if (d === 0) {
    return { h: 0, s: 0, l };
  }

  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  switch (max) {
    case r:
      h = (g - b) / d + (g < b ? 6 : 0);
      break;
    case g:
      h = (b - r) / d + 2;
      break;
    case b:
      h = (r - g) / d + 4;
      break;
  }
  return { h: h * 60, s, l };
}

export function hslToRgb(hDeg: number, s: number, l: number): RgbaColor {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v, a: 1 };
  }
  const hue2rgb = (p: number, q: number, tInput: number) => {
    let t = tInput;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, h) * 255),
    b: Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
    a: 1,
  };
}

export function isDarkBackground(colorCss: string): boolean {
  const parsed = parseCssColor(colorCss);
  if (!parsed) return false;
  return relativeLuminance(parsed) < 0.2;
}

/**
 * Resolve host & reader color tokens for all 9 curated presets + custom background color.
 * Every dark preset runs through reversible WCAG contrast adaptation and NEVER inverts media.
 */
export function resolveThemePalette(settings: ReaderSettings | null): ThemePalette {
  const theme: ThemePreset = settings?.theme ?? 'default';

  switch (theme) {
    case 'default':
      return {
        theme: 'default',
        isDefault: true,
        isDark: false,
        chromeBg: '#F7F7F7',
        chromeSurface: '#FFFFFF',
        chromeBorder: '#E4E6EA',
        chromeFg: '#1F2328',
        chromeFgMuted: '#59636E',
        readerBg: '#FFFFFF',
        readerFg: 'inherit',
      };
    case 'sepia':
      return {
        theme: 'sepia',
        isDefault: false,
        isDark: false,
        chromeBg: '#EFE6D5',
        chromeSurface: '#F8F2E4',
        chromeBorder: '#DFD2BC',
        chromeFg: '#3B3126',
        chromeFgMuted: '#736452',
        readerBg: '#F4ECD8',
        readerFg: '#3B3126',
      };
    case 'solarized-light':
      return {
        theme: 'solarized-light',
        isDefault: false,
        isDark: false,
        chromeBg: '#F4EEDB',
        chromeSurface: '#FFFDF4',
        chromeBorder: '#E1D9C2',
        chromeFg: '#3D4E55',
        chromeFgMuted: '#6D7E84',
        readerBg: '#FDF6E3',
        readerFg: '#3D4E55',
      };
    case 'soft-gray':
      return {
        theme: 'soft-gray',
        isDefault: false,
        isDark: false,
        chromeBg: '#DFE2E5',
        chromeSurface: '#ECEEF0',
        chromeBorder: '#CDD2D7',
        chromeFg: '#24292E',
        chromeFgMuted: '#57606A',
        readerBg: '#E8EAED',
        readerFg: '#24292E',
      };
    case 'forest':
      return {
        theme: 'forest',
        isDefault: false,
        isDark: false,
        chromeBg: '#E2ECE5',
        chromeSurface: '#F3F8F4',
        chromeBorder: '#CADACA',
        chromeFg: '#223127',
        chromeFgMuted: '#51695A',
        readerBg: '#ECF3EE',
        readerFg: '#223127',
      };
    case 'dark':
      return {
        theme: 'dark',
        isDefault: false,
        isDark: true,
        chromeBg: '#16181D',
        chromeSurface: '#22252E',
        chromeBorder: '#323744',
        chromeFg: '#D8DCE3',
        chromeFgMuted: '#949CAE',
        readerBg: '#1C1E24',
        readerFg: '#D8DCE3',
      };
    case 'nord':
      return {
        theme: 'nord',
        isDefault: false,
        isDark: true,
        chromeBg: '#1E222A',
        chromeSurface: '#2B313E',
        chromeBorder: '#3B4252',
        chromeFg: '#D8DEE9',
        chromeFgMuted: '#9AA5B8',
        readerBg: '#242933',
        readerFg: '#D8DEE9',
      };
    case 'solarized-dark':
      return {
        theme: 'solarized-dark',
        isDefault: false,
        isDark: true,
        chromeBg: '#00212B',
        chromeSurface: '#073642',
        chromeBorder: '#154A59',
        chromeFg: '#A8B8B9',
        chromeFgMuted: '#789298',
        readerBg: '#002B36',
        readerFg: '#A8B8B9',
      };
    case 'oled':
      return {
        theme: 'oled',
        isDefault: false,
        isDark: true,
        chromeBg: '#040507',
        chromeSurface: '#12141A',
        chromeBorder: '#242833',
        chromeFg: '#D4D7DD',
        chromeFgMuted: '#8B92A0',
        readerBg: '#090A0D',
        readerFg: '#D4D7DD',
      };
    case 'custom': {
      const customBg = settings?.customBgColor || '#FAF8F5';
      const parsed = parseCssColor(customBg) ?? { r: 250, g: 248, b: 245, a: 1 };
      const dark = relativeLuminance(parsed) < 0.2;
      const hsl = rgbToHsl(parsed.r, parsed.g, parsed.b);

      const chromeBgRgb = hslToRgb(
        hsl.h,
        Math.min(hsl.s, 0.35),
        dark ? Math.max(0.06, hsl.l - 0.03) : Math.max(0.08, hsl.l - 0.04),
      );
      const chromeSurfaceRgb = hslToRgb(
        hsl.h,
        Math.min(hsl.s, 0.35),
        dark ? Math.min(0.26, hsl.l + 0.04) : Math.min(0.99, hsl.l + 0.03),
      );
      const chromeBorderRgb = hslToRgb(
        hsl.h,
        Math.min(hsl.s, 0.3),
        dark ? Math.min(0.36, hsl.l + 0.12) : Math.max(0.15, hsl.l - 0.12),
      );

      return {
        theme: 'custom',
        isDefault: false,
        isDark: dark,
        chromeBg: formatHex(chromeBgRgb),
        chromeSurface: formatHex(chromeSurfaceRgb),
        chromeBorder: formatHex(chromeBorderRgb),
        chromeFg: dark ? '#D8DCE3' : '#1F2328',
        chromeFgMuted: dark ? '#949CAE' : '#59636E',
        readerBg: formatHex(parsed),
        readerFg: dark ? '#D8DCE3' : '#1F2328',
      };
    }
  }
}

/**
 * Derives theme-temperature-matched optical glass material tokens (Tinted Soft Glass).
 * Keeps light/sepia surfaces luminous & warm and dark surfaces deep & crisp with specular rims.
 */
export function resolveOpticalTokens(palette: ThemePalette): OpticalTokens {
  if (palette.isDark) {
    return {
      glassBg: `color-mix(in oklch, ${palette.chromeSurface} 76%, transparent)`,
      glassBgStrong: `color-mix(in oklch, ${palette.chromeSurface} 88%, transparent)`,
      glassBgSubtle: `color-mix(in oklch, ${palette.chromeSurface} 58%, transparent)`,
      glassBorder: 'rgba(255, 255, 255, 0.10)',
      glassRimTop: 'rgba(255, 255, 255, 0.14)',
      glassShadowSm:
        '0 1px 2px rgba(0, 0, 0, 0.28), 0 4px 12px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.10)',
      glassShadowMd:
        '0 2px 6px rgba(0, 0, 0, 0.34), 0 14px 36px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.12)',
      glassShadowLg:
        '0 4px 12px rgba(0, 0, 0, 0.40), 0 24px 60px rgba(0, 0, 0, 0.56), inset 0 1px 0 rgba(255, 255, 255, 0.14)',
      hoverSurface: 'rgba(255, 255, 255, 0.075)',
      activeSurface: 'rgba(255, 255, 255, 0.12)',
      accentSoft: 'color-mix(in oklch, var(--chrome-accent) 22%, transparent)',
      accentRing: 'color-mix(in oklch, var(--chrome-accent) 42%, transparent)',
    };
  }

  const isWarm = palette.theme === 'sepia';
  const shadowRgb = isWarm ? '54, 40, 22' : '15, 23, 42';

  return {
    glassBg: `color-mix(in oklch, ${palette.chromeSurface} 80%, transparent)`,
    glassBgStrong: `color-mix(in oklch, ${palette.chromeSurface} 91%, transparent)`,
    glassBgSubtle: `color-mix(in oklch, ${palette.chromeSurface} 64%, transparent)`,
    glassBorder: isWarm ? 'rgba(92, 72, 44, 0.15)' : 'rgba(15, 23, 42, 0.10)',
    glassRimTop: 'rgba(255, 255, 255, 0.78)',
    glassShadowSm: `0 1px 2px rgba(${shadowRgb}, 0.05), 0 4px 12px rgba(${shadowRgb}, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.72)`,
    glassShadowMd: `0 2px 6px rgba(${shadowRgb}, 0.07), 0 14px 34px rgba(${shadowRgb}, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.78)`,
    glassShadowLg: `0 4px 14px rgba(${shadowRgb}, 0.09), 0 24px 56px rgba(${shadowRgb}, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.84)`,
    hoverSurface: `rgba(${shadowRgb}, 0.055)`,
    activeSurface: `rgba(${shadowRgb}, 0.095)`,
    accentSoft: 'color-mix(in oklch, var(--chrome-accent) 13%, transparent)',
    accentRing: 'color-mix(in oklch, var(--chrome-accent) 30%, transparent)',
  };
}

/**
 * Surface Softening for dark mode (docs/03-RENDERING-SPEC.md §4.3.2):
 * Compresses glaring light block backgrounds (L > 0.55) into a calm 14%–22% HSL
 * lightness range while preserving original hue & gentle semantic tint.
 */
export function softenLightSurfaceForDarkMode(bg: RgbaColor): RgbaColor | null {
  if (bg.a <= 0.05) return null;
  if (relativeLuminance(bg) <= 0.55) return null;

  const hsl = rgbToHsl(bg.r, bg.g, bg.b);
  // Map lightness [0.55 .. 1.0] -> [0.22 .. 0.15] (brighter original = slightly deeper card)
  const t = Math.max(0, Math.min(1, (1 - hsl.l) / 0.45));
  const targetL = 0.15 + t * 0.07; // strictly within 14%..22%
  const targetS = hsl.s < 0.06 ? hsl.s : Math.min(hsl.s * 0.65, 0.35);
  const softened = hslToRgb(hsl.h, targetS, targetL);
  return { ...softened, a: bg.a };
}

/**
 * Soften glaring light borders in dark mode while keeping hue subtly intact.
 */
export function softenBorderForDarkMode(border: RgbaColor): RgbaColor | null {
  if (border.a <= 0.05) return null;
  if (relativeLuminance(border) <= 0.55) return null;
  const hsl = rgbToHsl(border.r, border.g, border.b);
  const softened = hslToRgb(hsl.h, Math.min(hsl.s * 0.6, 0.32), 0.3);
  return { ...softened, a: border.a };
}

/**
 * Contrast Rescue for dark mode (docs/03-RENDERING-SPEC.md §4.3.3):
 * - If WCAG contrast ratio is already >= 4.5, returns null (preserves publisher color).
 * - For achromatic dark text (black/charcoal prose), lifts to soft off-white (#D2D6DE range)
 *   to avoid harsh #FFFFFF glare while maintaining effortless readability.
 * - For chromatic colors (e.g. code syntax keywords/strings/types), preserves Hue and
 *   lifts HSL lightness until WCAG contrast reaches >= targetRatio (default 4.8).
 */
export function rescueTextContrastForDarkMode(
  fg: RgbaColor,
  effectiveBg: Pick<RgbaColor, 'r' | 'g' | 'b'>,
  targetRatio = 4.8,
): RgbaColor | null {
  if (fg.a <= 0.05) return null;

  const compositedFg = fg.a < 0.999 ? blendOver(fg, effectiveBg) : fg;
  const currentRatio = contrastRatio(compositedFg, effectiveBg);
  if (currentRatio >= 4.5) {
    return null;
  }

  const hsl = rgbToHsl(compositedFg.r, compositedFg.g, compositedFg.b);

  // Neutral / achromatic text (body prose, headings, muted captions)
  if (hsl.s < 0.1) {
    // Pure black & dark charcoal -> soft off-white (#D2D6DF range), never stark #FFFFFF
    if (hsl.l < 0.35) {
      const softProse: RgbaColor = { r: 214, g: 218, b: 226, a: fg.a };
      if (contrastRatio(softProse, effectiveBg) >= targetRatio) {
        return softProse;
      }
    }
    // Medium/muted dark gray -> keep visually lighter hierarchy while exceeding WCAG AA
    let lo = Math.max(hsl.l, 0.5);
    let hi = 0.88;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      const cand = hslToRgb(hsl.h, hsl.s, mid);
      if (contrastRatio(cand, effectiveBg) >= Math.max(targetRatio, 5.8)) {
        hi = mid;
      } else {
        lo = mid;
      }
    }
    const rescued = hslToRgb(hsl.h, hsl.s, hi);
    return { ...rescued, a: fg.a };
  }

  // Chromatic text (syntax highlighting, links, callout titles): preserve Hue!
  const preservedS = Math.max(0.28, Math.min(hsl.s, 0.85));
  let lo = hsl.l;
  let hi = 0.88;
  let best = hslToRgb(hsl.h, preservedS, hi);

  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    const cand = hslToRgb(hsl.h, preservedS, mid);
    if (contrastRatio(cand, effectiveBg) >= targetRatio) {
      best = cand;
      hi = mid;
    } else {
      lo = mid;
    }
  }

  return { ...best, a: fg.a };
}

// =============================================================================
// Reversible DOM Style Cache & Document Theme Application
// =============================================================================

function isMediaOrInsideSvg(el: Element): boolean {
  if (EXEMPT_MEDIA_TAGS.has(el.tagName.toUpperCase())) return true;
  if (el.namespaceURI === 'http://www.w3.org/2000/svg') return true;
  return false;
}

function setReversibleStyle(
  docCache: Map<HTMLElement, SavedInlineMap>,
  el: HTMLElement,
  prop: TrackedCssProp,
  newValue: string,
  priority: '' | 'important' = 'important',
): void {
  let saved = docCache.get(el);
  if (!saved) {
    saved = {};
    docCache.set(el, saved);
  }
  if (!(prop in saved)) {
    saved[prop] = {
      value: el.style.getPropertyValue(prop),
      priority: el.style.getPropertyPriority(prop),
    };
  }
  el.style.setProperty(prop, newValue, priority);
}

/**
 * Losslessly restore every inline style previously modified by the theme adapter
 * without reloading the chapter iframe.
 */
export function restorePublisherStyles(doc: Document): void {
  const docCache = savedStylesByDoc.get(doc);
  if (docCache) {
    for (const [el, props] of docCache.entries()) {
      for (const [prop, orig] of Object.entries(props) as Array<
        [TrackedCssProp, { value: string; priority: string }]
      >) {
        if (orig.value) {
          el.style.setProperty(prop, orig.value, orig.priority);
        } else {
          el.style.removeProperty(prop);
        }
      }
    }
    docCache.clear();
  }

  const html = doc.documentElement;
  if (html) {
    html.removeAttribute('data-reader-theme-active');
    html.removeAttribute('data-reader-theme-mode');
    html.style.removeProperty('--reader-bg');
    html.style.removeProperty('--reader-fg');
    html.style.removeProperty('color-scheme');
  }
}

function hasDirectNonWhitespaceText(el: HTMLElement): boolean {
  for (let node = el.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 3 && node.nodeValue && node.nodeValue.trim().length > 0) {
      return true;
    }
  }
  return false;
}

function isPlainWhiteProseContainer(el: HTMLElement, computed: CSSStyleDeclaration): boolean {
  const tag = el.tagName.toUpperCase();
  if (
    tag !== 'BODY' &&
    tag !== 'DIV' &&
    tag !== 'SECTION' &&
    tag !== 'ARTICLE' &&
    tag !== 'MAIN' &&
    tag !== 'FIGURE'
  ) {
    return false;
  }
  const bg = parseCssColor(computed.backgroundColor);
  if (!bg || bg.a < 0.95) return false;
  // Only pure/near-pure white backgrounds (#FAFAFA..#FFFFFF)
  if (bg.r < 248 || bg.g < 248 || bg.b < 248) return false;

  // Keep callouts / boxed cards intact (any visible border or box-shadow)
  const hasBorder =
    parseFloat(computed.borderTopWidth) > 0 ||
    parseFloat(computed.borderRightWidth) > 0 ||
    parseFloat(computed.borderBottomWidth) > 0 ||
    parseFloat(computed.borderLeftWidth) > 0;
  const hasShadow = computed.boxShadow && computed.boxShadow !== 'none';
  return !hasBorder && !hasShadow;
}

/**
 * Apply the Gentle Fidelity theme system (docs/03-RENDERING-SPEC.md §4) to a chapter document:
 * - Always calls `restorePublisherStyles(doc)` first so theme switches never compound.
 * - `default`: 100% publisher original CSS, zero injected colors.
 * - `sepia` / `soft-gray` / light `custom`: sets canvas & fallback text color, enables warm-paper
 *   `mix-blend-mode: multiply` for white-backed diagrams via `data-reader-theme-mode="light-tint"`,
 *   and gently makes hardcoded pure-white plain prose/figure wrappers transparent while preserving
 *   Callouts & `<pre>`.
 * - `dark` / dark `custom`: softens glaring light surfaces (`L > 0.55` -> 14%–22%), rescues
 *   low-contrast text (`WCAG < 4.5` -> `>= 4.8` preserving hue), and strictly exempts all
 *   images, SVGs, videos, and canvases (NEVER `filter: invert`).
 */
export function applyThemeToDocument(doc: Document, settings: ReaderSettings | null): void {
  restorePublisherStyles(doc);

  const palette = resolveThemePalette(settings);
  if (palette.isDefault) {
    return;
  }

  const html = doc.documentElement;
  const body = doc.body;
  const win = doc.defaultView;
  if (!html || !body) return;

  html.setAttribute('data-reader-theme-active', 'true');
  html.setAttribute('data-reader-theme-mode', palette.isDark ? 'dark' : 'light-tint');
  html.style.setProperty('--reader-bg', palette.readerBg);
  html.style.setProperty('--reader-fg', palette.readerFg);
  html.style.setProperty('color-scheme', palette.isDark ? 'dark' : 'light');

  if (!win) return;

  let docCache = savedStylesByDoc.get(doc);
  if (!docCache) {
    docCache = new Map();
    savedStylesByDoc.set(doc, docCache);
  }

  // Per-pass color parse cache (95%+ hit rate on chapters with uniform typography)
  const colorCache = new Map<string, RgbaColor | null>();
  const parseCached = (raw: string | null | undefined): RgbaColor | null => {
    if (!raw) return null;
    if (colorCache.has(raw)) return colorCache.get(raw) ?? null;
    const parsed = parseCssColor(raw);
    colorCache.set(raw, parsed);
    return parsed;
  };

  type StyleWrite = [HTMLElement, TrackedCssProp, string];
  const pendingWrites: StyleWrite[] = [];

  // Light themes (sepia / soft-gray / light custom): strict Read-Batch -> Write-Batch
  if (!palette.isDark) {
    const wrappers = body.querySelectorAll<HTMLElement>('div, section, article, main, figure');
    if (isPlainWhiteProseContainer(body, win.getComputedStyle(body))) {
      pendingWrites.push([body, 'background-color', palette.readerBg]);
    }
    for (let i = 0; i < wrappers.length; i++) {
      const el = wrappers[i];
      if (isMediaOrInsideSvg(el)) continue;
      const computed = win.getComputedStyle(el);
      if (isPlainWhiteProseContainer(el, computed)) {
        pendingWrites.push([el, 'background-color', 'transparent']);
      }
    }
    for (let i = 0; i < pendingWrites.length; i++) {
      const [el, prop, value] = pendingWrites[i];
      setReversibleStyle(docCache, el, prop, value);
    }
    return;
  }

  // Dark theme (dark / dark custom): strict Read-Batch -> Write-Batch (zero Layout Thrashing!)
  const canvasBg = parseCached(palette.readerBg) ?? { r: 28, g: 30, b: 36, a: 1 };
  const effectiveBgMap = new Map<Element, RgbaColor>();
  effectiveBgMap.set(html, canvasBg);
  effectiveBgMap.set(body, canvasBg);

  pendingWrites.push([body, 'background-color', palette.readerBg]);

  const borderProps: Array<[TrackedCssProp, keyof CSSStyleDeclaration, keyof CSSStyleDeclaration]> = [
    ['border-top-color', 'borderTopWidth', 'borderTopColor'],
    ['border-right-color', 'borderRightWidth', 'borderRightColor'],
    ['border-bottom-color', 'borderBottomWidth', 'borderBottomColor'],
    ['border-left-color', 'borderLeftWidth', 'borderLeftColor'],
  ];

  // Read Pass 1: Measure glaring light container backgrounds and bright borders without writing DOM
  const surfaces = doc.querySelectorAll<HTMLElement>(SURFACE_SELECTOR);
  for (let i = 0; i < surfaces.length; i++) {
    const el = surfaces[i];
    if (el === body || isMediaOrInsideSvg(el)) continue;

    const computed = win.getComputedStyle(el);
    const bg = parseCached(computed.backgroundColor);
    if (bg && bg.a > 0.05) {
      const parentBg = resolveEffectiveBg(el.parentElement, effectiveBgMap, canvasBg);
      const blendedBg = bg.a < 0.999 ? blendOver(bg, parentBg) : bg;
      const softened = softenLightSurfaceForDarkMode(blendedBg);
      if (softened) {
        const finalSurface = { ...softened, a: bg.a };
        pendingWrites.push([el, 'background-color', formatRgb(finalSurface)]);
        effectiveBgMap.set(el, blendOver(finalSurface, parentBg));
      } else {
        effectiveBgMap.set(el, blendedBg);
      }
    }

    for (let j = 0; j < borderProps.length; j++) {
      const [cssProp, widthKey, colorKey] = borderProps[j];
      const widthVal = String(computed[widthKey]);
      if (widthVal && widthVal !== '0px' && parseFloat(widthVal) > 0) {
        const borderColor = parseCached(String(computed[colorKey]));
        if (borderColor) {
          const softenedBorder = softenBorderForDarkMode(borderColor);
          if (softenedBorder) {
            pendingWrites.push([el, cssProp, formatRgb(softenedBorder)]);
          }
        }
      }
    }
  }

  // Read Pass 2: Measure text elements and compute WCAG contrast rescue with memoization
  const rescueMemo = new Map<string, string | null>();
  const allElements = body.querySelectorAll<HTMLElement>('*');
  const readTextElement = (el: HTMLElement) => {
    if (isMediaOrInsideSvg(el)) return;
    if (el !== body && !hasDirectNonWhitespaceText(el)) return;

    const fgRaw = win.getComputedStyle(el).color;
    if (!fgRaw) return;
    const bg = resolveEffectiveBg(el, effectiveBgMap, canvasBg);
    const memoKey = `${fgRaw}|${bg.r},${bg.g},${bg.b}`;

    if (rescueMemo.has(memoKey)) {
      const cached = rescueMemo.get(memoKey);
      if (cached) pendingWrites.push([el, 'color', cached]);
      return;
    }

    const fg = parseCached(fgRaw);
    if (!fg) {
      rescueMemo.set(memoKey, null);
      return;
    }

    const rescued = rescueTextContrastForDarkMode(fg, bg);
    const formatted = rescued ? formatRgb(rescued) : null;
    rescueMemo.set(memoKey, formatted);
    if (formatted) {
      pendingWrites.push([el, 'color', formatted]);
    }
  };

  readTextElement(body);
  for (let i = 0; i < allElements.length; i++) {
    readTextElement(allElements[i]);
  }

  // Single Write Batch: apply all reversible inline styles at once (zero interleaved reflows)
  for (let i = 0; i < pendingWrites.length; i++) {
    const [el, prop, value] = pendingWrites[i];
    setReversibleStyle(docCache, el, prop, value);
  }
}

function resolveEffectiveBg(
  start: Element | null,
  bgMap: Map<Element, RgbaColor>,
  fallback: RgbaColor,
): RgbaColor {
  let cur: Element | null = start;
  while (cur) {
    const found = bgMap.get(cur);
    if (found) return found;
    cur = cur.parentElement;
  }
  return fallback;
}
