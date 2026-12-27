import type { ReaderSettings } from '../types/reader';

export const BASE_STYLE_ID = 'reader-base-style';
export const PROSE_PREFS_STYLE_ID = 'reader-prose-prefs-style';
export const DEFAULT_EPUB_MAX_WIDTH_PX = 720;
export const DEFAULT_BASELINE_LINE_HEIGHT = 1.65;
export const DEFAULT_PARAGRAPH_GAP_EM = 0.45;
export const MAX_FIGURE_HEIGHT_PX = 580;
export const MIN_FIGURE_HEIGHT_PX = 240;

const ABSOLUTE_FONT_SIZE_RE = /^-?\d*\.?\d+(px|pt|pc|mm|cm|in|q)$/i;

const CANDIDATE_FONT_SELECTOR =
  'body, p, h1, h2, h3, h4, h5, h6, pre, code, kbd, samp, blockquote, table, thead, tbody, tr, td, th, caption, ul, ol, li, dl, dt, dd, div, section, article, aside, header, footer, figure, figcaption, small, sub, sup, font';

interface SavedFontEntry {
  el: HTMLElement;
  basePx: number;
  origValue: string;
  origPriority: string;
}

interface FontBaseline {
  htmlBasePx: number;
  htmlOrigValue: string;
  htmlOrigPriority: string;
  fixedElements: SavedFontEntry[];
}

const baselineCache = new WeakMap<Document, FontBaseline>();
const paragraphGapScannedDocs = new WeakSet<Document>();

/**
 * Compute target scaled pixel size for a baseline pixel value and integer percentage scale (50..200).
 */
export function computeScaledPx(basePx: number, fontScalePercent: number): number {
  const clampedScale = Math.max(50, Math.min(200, fontScalePercent));
  return Number(((basePx * clampedScale) / 100).toFixed(3));
}

/**
 * Compute maximum standalone figure height (`min(65vh, 580px)`) using the real host
 * viewport height so scrolled iframes (whose own height expands to the full chapter)
 * still constrain diagrams to at most 65% of the visible screen height.
 */
export function computeMaxImageHeightPx(viewportHeightPx: number): number {
  if (!Number.isFinite(viewportHeightPx) || viewportHeightPx <= 0) {
    return MAX_FIGURE_HEIGHT_PX;
  }
  return Math.max(
    MIN_FIGURE_HEIGHT_PX,
    Math.min(Math.round(viewportHeightPx * 0.65), MAX_FIGURE_HEIGHT_PX),
  );
}

/**
 * Low-specificity, non-destructive editorial base stylesheet strictly adhering to
 * docs/03-RENDERING-SPEC.md §1.2 and docs/06-V1.2-TYPOGRAPHY-AND-UX-PRD.md M6–M7.
 * - NEVER overrides font-family, NEVER uses `!important` on line-height, NEVER wraps <pre>.
 * - NEVER applies `filter: invert()` to media.
 * - Provides an editorial reading baseline (line-height 1.65, gentle paragraph gap,
 *   superscript/subscript line-box protection, figure proportion governance, and
 *   warm-paper `mix-blend-mode: multiply` melt-in on light tinted themes).
 */
export const BASE_READER_CSS = `
html {
  box-sizing: border-box;
  scroll-behavior: smooth;
}

body {
  margin-left: auto !important;
  margin-right: auto !important;
  max-width: var(--reader-max-width, 720px);
  padding-top: 32px;
  padding-bottom: 72px;
  padding-left: 24px;
  padding-right: 24px;
  line-height: var(--reader-line-height, 1.65);
  text-rendering: optimizeLegibility;
  font-kerning: normal;
  -webkit-font-smoothing: antialiased;
}

html[data-reader-flow="paginated"] body {
  padding-top: 0;
  padding-bottom: 0;
  padding-left: 0;
  padding-right: 0;
  max-width: none;
}

html[data-reader-flow="paginated"] pre,
html[data-reader-flow="paginated"] figure,
html[data-reader-flow="paginated"] table,
html[data-reader-flow="paginated"] .reader-table-scroll,
html[data-reader-flow="paginated"] img,
html[data-reader-flow="paginated"] svg {
  break-inside: avoid;
  page-break-inside: avoid;
}

html[data-reader-flow="paginated"] pre {
  max-height: calc(100vh - 120px);
  overflow-y: auto;
}

/* User-adjusted line-height: gently applied to prose while exempting <pre>, headings, drop-caps, sup/sub */
html[data-reader-custom-lh="true"] body p,
html[data-reader-custom-lh="true"] body li,
html[data-reader-custom-lh="true"] body dd,
html[data-reader-custom-lh="true"] body blockquote {
  line-height: var(--reader-line-height, 1.65);
}

/* Gentle paragraph breathing room for consecutive prose paragraphs without shrinking scene breaks */
html[data-reader-paragraph-gap="true"] :is(body, div, section, article, main, blockquote) > p + p:not([data-reader-preserve-gap="true"]) {
  margin-top: var(--reader-paragraph-gap, 0.45em);
}

/* Micro-typography: protect line-box uniformity against footnote markers & exponents */
sup, sub {
  line-height: 0;
  position: relative;
  vertical-align: baseline;
}

sup {
  top: -0.38em;
}

sub {
  bottom: -0.2em;
}

html[lang^="en"] :where(p, li, dd, blockquote) {
  hyphens: auto;
  -webkit-hyphens: auto;
  hyphenate-limit-chars: 6 3 3;
}

pre, code, kbd, samp, h1, h2, h3, h4, h5, h6 {
  hyphens: none;
  -webkit-hyphens: none;
}

a {
  text-underline-offset: 0.16em;
  text-decoration-thickness: 1px;
}

html[data-reader-theme-active="true"] {
  background-color: var(--reader-bg, transparent);
}

html[data-reader-theme-active="true"] body {
  background-color: var(--reader-bg, transparent);
  color: var(--reader-fg, inherit);
}

/* Media baseline safety: never stretch or overflow reading column */
img, svg, video, canvas {
  max-width: 100%;
  height: auto;
}

/* Standalone figures & diagrams: balanced editorial proportions within viewport */
figure {
  margin: 1.75em auto;
  max-width: 100%;
  text-align: center;
}

figcaption {
  margin-top: 0.65em;
  font-size: 0.88em;
  opacity: 0.78;
  text-align: center;
}

img[data-reader-figure="block"],
svg[data-reader-figure="block"] {
  width: auto !important;
  height: auto !important;
  max-width: 100% !important;
  max-height: var(--reader-max-image-height, min(65vh, 580px)) !important;
  object-fit: contain !important;
  display: block !important;
  margin: 1.5em auto !important;
  cursor: zoom-in;
}

/* Light tinted themes (sepia / soft-gray / light custom): melt white diagram plates into paper */
html[data-reader-theme-mode="light-tint"] img,
html[data-reader-theme-mode="light-tint"] svg {
  mix-blend-mode: multiply;
}

/* Dark themes: NEVER invert media; gently soften bright plates with rounded edges */
html[data-reader-theme-mode="dark"] img[data-reader-figure="block"],
html[data-reader-theme-mode="dark"] svg[data-reader-figure="block"] {
  border-radius: 6px;
  filter: brightness(0.88) contrast(0.96);
}

:not(pre) > code, kbd, samp, :not(pre) a {
  overflow-wrap: break-word;
}

pre {
  max-width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  box-sizing: border-box;
  white-space: pre;
  tab-size: 4;
}

.reader-table-scroll {
  width: 100%;
  max-width: 100%;
  overflow-x: auto;
  box-sizing: border-box;
  margin: 0.5em 0;
}

pre::-webkit-scrollbar,
.reader-table-scroll::-webkit-scrollbar {
  height: 6px;
  width: 6px;
}

pre::-webkit-scrollbar-track,
.reader-table-scroll::-webkit-scrollbar-track {
  background: transparent;
}

pre::-webkit-scrollbar-thumb,
.reader-table-scroll::-webkit-scrollbar-thumb {
  background: rgba(128, 134, 145, 0.34);
  border-radius: 999px;
}

pre::-webkit-scrollbar-thumb:hover,
.reader-table-scroll::-webkit-scrollbar-thumb:hover {
  background: rgba(128, 134, 145, 0.56);
}

pre[data-reader-code-copy="1"] {
  position: relative;
}

.reader-code-copy-btn {
  position: absolute;
  top: 7px;
  right: 8px;
  z-index: 2;
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid rgba(128, 134, 145, 0.28);
  background: rgba(246, 245, 242, 0.86);
  color: #2b2e33;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  letter-spacing: 0.01em;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.16s ease, background-color 0.16s ease, color 0.16s ease;
  user-select: none;
  -webkit-user-select: none;
}

html[data-reader-theme-mode="dark"] .reader-code-copy-btn {
  background: rgba(34, 37, 42, 0.86);
  color: #e4e6ea;
  border-color: rgba(255, 255, 255, 0.16);
}

pre[data-reader-code-copy="1"]:hover .reader-code-copy-btn,
.reader-code-copy-btn:focus-visible,
.reader-code-copy-btn[data-copied="1"] {
  opacity: 1;
}

.reader-code-copy-btn:hover {
  background: rgba(59, 130, 246, 0.14);
  border-color: rgba(59, 130, 246, 0.42);
}

.reader-code-copy-btn[data-copied="1"] {
  background: rgba(22, 163, 74, 0.16);
  border-color: rgba(22, 163, 74, 0.44);
  color: #15803d;
}

html[data-reader-theme-mode="dark"] .reader-code-copy-btn[data-copied="1"] {
  color: #86efac;
}
`.trim();

/**
 * Scan consecutive `<p>` elements once before paragraph-gap styling is applied so
 * publisher scene breaks (with explicit large `margin-top`, e.g. `1.2em+`) are
 * never shrunk by the gentle paragraph-gap rule.
 */
function markPreservedParagraphGaps(doc: Document): void {
  if (paragraphGapScannedDocs.has(doc)) return;
  paragraphGapScannedDocs.add(doc);

  const win = doc.defaultView;
  if (!win || !doc.body) return;

  const paragraphs = doc.body.querySelectorAll('p + p');
  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i];
    const computed = win.getComputedStyle(p);
    const marginTop = parseFloat(computed.marginTop);
    const fontSize = parseFloat(computed.fontSize) || 16;
    if (Number.isFinite(marginTop) && marginTop > fontSize * 0.85) {
      p.setAttribute('data-reader-preserve-gap', 'true');
    }
  }
}

/**
 * Update `--reader-max-image-height` on a chapter document to reflect the real
 * host viewport height (`min(65vh, 580px)`).
 */
export function updateViewportImageBound(doc: Document, viewportHeightPx?: number): void {
  const html = doc.documentElement;
  if (!html) return;
  if (viewportHeightPx !== undefined && Number.isFinite(viewportHeightPx) && viewportHeightPx > 0) {
    html.style.setProperty(
      '--reader-max-image-height',
      `${computeMaxImageHeightPx(viewportHeightPx)}px`,
    );
  } else {
    html.style.removeProperty('--reader-max-image-height');
  }
}

/**
 * Ensure the non-destructive base stylesheet is mounted in the chapter document
 * and synchronize EPUB width, baseline line-height, paragraph spacing, and viewport image cap.
 */
export function injectBaseStyles(
  doc: Document,
  settings: ReaderSettings | null,
  viewportHeightPx?: number,
): void {
  const head = doc.head || doc.documentElement;
  if (!head) return;

  let styleEl = doc.getElementById(BASE_STYLE_ID) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = doc.createElement('style');
    styleEl.id = BASE_STYLE_ID;
    styleEl.textContent = BASE_READER_CSS;
    head.appendChild(styleEl);
  }

  const html = doc.documentElement;

  // Preserve publisher scene-break margins before enabling gentle paragraph spacing
  markPreservedParagraphGaps(doc);

  // Format-aware EPUB reading column width & flow mode
  const isPaginated = (settings?.epubFlowMode ?? 'scrolled') === 'paginated';
  if (isPaginated) {
    html.setAttribute('data-reader-flow', 'paginated');
  } else {
    html.removeAttribute('data-reader-flow');
  }

  const isFitWidth = (settings?.epubWidthMode ?? 'fixed') === 'fit-width';
  const maxWidthValue = isFitWidth
    ? 'none'
    : `${settings?.maxWidthPx ?? DEFAULT_EPUB_MAX_WIDTH_PX}px`;
  html.style.setProperty('--reader-max-width', maxWidthValue);

  // Editorial baseline line-height (default 1.65; custom override gently targets prose only)
  const rawLineHeight = settings?.lineHeight ?? DEFAULT_BASELINE_LINE_HEIGHT;
  const lineHeight = Number.isFinite(rawLineHeight)
    ? Math.max(1.35, Math.min(2.1, rawLineHeight))
    : DEFAULT_BASELINE_LINE_HEIGHT;
  html.style.setProperty('--reader-line-height', String(Number(lineHeight.toFixed(2))));
  if (Math.abs(lineHeight - DEFAULT_BASELINE_LINE_HEIGHT) >= 0.005) {
    html.setAttribute('data-reader-custom-lh', 'true');
  } else {
    html.removeAttribute('data-reader-custom-lh');
  }

  // Gentle paragraph spacing (0em = 100% publisher tight spacing; default 0.45em)
  const rawGap = settings?.paragraphSpacingEm ?? DEFAULT_PARAGRAPH_GAP_EM;
  const paragraphGap = Number.isFinite(rawGap)
    ? Math.max(0, Math.min(1.2, rawGap))
    : DEFAULT_PARAGRAPH_GAP_EM;
  html.style.setProperty('--reader-paragraph-gap', `${Number(paragraphGap.toFixed(2))}em`);
  if (paragraphGap > 0.001) {
    html.setAttribute('data-reader-paragraph-gap', 'true');
  } else {
    html.removeAttribute('data-reader-paragraph-gap');
  }

  // Viewport-bounded figure height (`min(65vh, 580px)` using real host viewport height)
  updateViewportImageBound(doc, viewportHeightPx);

  // Opt-in gentle prose overrides (mounted ONLY when user moves away from Publisher Original)
  const prefsCss = buildOptInProsePrefsCss(settings);
  let prefsEl = doc.getElementById(PROSE_PREFS_STYLE_ID) as HTMLStyleElement | null;
  if (prefsCss) {
    if (!prefsEl) {
      prefsEl = doc.createElement('style');
      prefsEl.id = PROSE_PREFS_STYLE_ID;
      head.appendChild(prefsEl);
    }
    if (prefsEl.textContent !== prefsCss) {
      prefsEl.textContent = prefsCss;
    }
  } else if (prefsEl) {
    prefsEl.remove();
  }
}

export function buildOptInProsePrefsCss(settings: ReaderSettings | null): string {
  if (!settings) return '';
  const rules: string[] = [];

  const fontPref = settings.proseFontFamily ?? 'original';
  const stackMap: Record<string, string> = {
    serif: '"Sitka Text", "Charter", "Georgia", "Times New Roman", serif',
    sans: '"Segoe UI", "Inter", system-ui, -apple-system, sans-serif',
    humanist: '"Palatino Linotype", "Book Antiqua", "Palatino", Georgia, serif',
  };
  if (fontPref !== 'original' && stackMap[fontPref]) {
    // Low-specificity rule strictly on prose blocks; NEVER overrides <pre>/<code>/<kbd>/<samp>/headings
    rules.push(`
:where(body) > :where(p, li, dd, blockquote),
:where(section, article, main, div) > :where(p, li, dd, blockquote) {
  font-family: ${stackMap[fontPref]};
}`.trim());
  }

  const boost = settings.fontWeightBoost ?? 0;
  if (boost >= 100) {
    const strokePx = boost >= 200 ? '0.3px' : '0.16px';
    const targetWeight = boost >= 200 ? 500 : 450;
    rules.push(`
:where(p, li, dd, blockquote) {
  font-weight: ${targetWeight};
  -webkit-text-stroke: ${strokePx} currentColor;
}
:where(pre, code, kbd, samp, h1, h2, h3, h4, h5, h6, strong, b) {
  -webkit-text-stroke: 0;
}`.trim());
  }

  const align = settings.proseAlign ?? 'original';
  if (align === 'justify') {
    rules.push(`
:where(p, li, dd, blockquote) {
  text-align: justify;
  hyphens: auto;
  -webkit-hyphens: auto;
}`.trim());
  } else if (align === 'left') {
    rules.push(`
:where(p, li, dd, blockquote) {
  text-align: left;
}`.trim());
  }

  return rules.join('\n\n');
}

function collectRuleMatchedAbsoluteElements(doc: Document): Set<HTMLElement> {
  const matched = new Set<HTMLElement>();

  const walkRules = (rules: CSSRuleList | null | undefined) => {
    if (!rules) return;
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if ('cssRules' in rule && (rule as CSSGroupingRule).cssRules) {
        walkRules((rule as CSSGroupingRule).cssRules);
      }
      if ('selectorText' in rule && 'style' in rule) {
        const styleRule = rule as CSSStyleRule;
        const fontSize = styleRule.style?.fontSize?.trim();
        if (fontSize && ABSOLUTE_FONT_SIZE_RE.test(fontSize)) {
          try {
            const els = doc.querySelectorAll<HTMLElement>(styleRule.selectorText);
            for (let j = 0; j < els.length; j++) {
              const el = els[j];
              if (el !== doc.documentElement) {
                matched.add(el);
              }
            }
          } catch {
            // Ignore pseudo-element or unsupported selectors safely
          }
        }
      }
    }
  };

  for (let i = 0; i < doc.styleSheets.length; i++) {
    const sheet = doc.styleSheets[i];
    const ownerNode = sheet.ownerNode as { id?: string } | null;
    if (ownerNode?.id === BASE_STYLE_ID) {
      continue;
    }
    try {
      walkRules(sheet.cssRules);
    } catch {
      // Skip cross-origin or unreadable stylesheets safely
    }
  }

  // Also include inline style="font-size: 16px" / "11pt" elements
  if (doc.body) {
    const inlineCandidates = doc.body.querySelectorAll<HTMLElement>('[style]');
    if (doc.body.style.fontSize && ABSOLUTE_FONT_SIZE_RE.test(doc.body.style.fontSize.trim())) {
      matched.add(doc.body);
    }
    for (let i = 0; i < inlineCandidates.length; i++) {
      const el = inlineCandidates[i];
      const inlineFs = el.style.fontSize?.trim();
      if (inlineFs && ABSOLUTE_FONT_SIZE_RE.test(inlineFs)) {
        matched.add(el);
      }
    }
  }

  return matched;
}

/**
 * Capture 100% baseline font sizes once per chapter document before any scaling is applied.
 * Uses a two-stage strategy:
 *   1. Inspect stylesheets & inline styles for explicit absolute font-size units (px/pt/...).
 *   2. Run a synchronous, zero-flicker 2x probe on `html` + stage-1 elements to catch any
 *      remaining fixed-size elements (such as UA monospace `pre`/`code` defaults or `<font>`).
 */
export function captureFontBaseline(doc: Document): FontBaseline {
  const cached = baselineCache.get(doc);
  if (cached) return cached;

  const win = doc.defaultView;
  const htmlEl = doc.documentElement;
  const htmlOrigValue = htmlEl.style.getPropertyValue('font-size');
  const htmlOrigPriority = htmlEl.style.getPropertyPriority('font-size');
  const htmlBasePx = win ? parseFloat(win.getComputedStyle(htmlEl).fontSize) || 16 : 16;

  const fixedEntries: SavedFontEntry[] = [];
  const fixedSet = new Set<HTMLElement>();

  if (win && doc.body) {
    // Stage 1: CSS rules & inline styles with absolute units
    const ruleMatched = collectRuleMatchedAbsoluteElements(doc);
    for (const el of ruleMatched) {
      const basePx = parseFloat(win.getComputedStyle(el).fontSize);
      if (Number.isFinite(basePx) && basePx > 0) {
        fixedSet.add(el);
        fixedEntries.push({
          el,
          basePx,
          origValue: el.style.getPropertyValue('font-size'),
          origPriority: el.style.getPropertyPriority('font-size'),
        });
      }
    }

    // Stage 2: Measure all candidate elements at 100%, then probe at 200% synchronously
    const candidates = Array.from(doc.querySelectorAll<HTMLElement>(CANDIDATE_FONT_SELECTOR));
    const baseSizes = new Map<HTMLElement, number>();
    for (const el of candidates) {
      if (fixedSet.has(el)) continue;
      const px = parseFloat(win.getComputedStyle(el).fontSize);
      if (Number.isFinite(px) && px > 0) {
        baseSizes.set(el, px);
      }
    }

    // Temporarily apply 2x scale in the same synchronous frame (no paint occurs)
    htmlEl.style.setProperty('font-size', `${htmlBasePx * 2}px`, 'important');
    for (const entry of fixedEntries) {
      entry.el.style.setProperty('font-size', `${entry.basePx * 2}px`, 'important');
    }

    const newlyFixed: SavedFontEntry[] = [];
    for (const [el, origPx] of baseSizes) {
      const probedPx = parseFloat(win.getComputedStyle(el).fontSize);
      // If an element did NOT scale with its ancestors (e.g. UA monospace 13px on <pre>/<code>),
      // capture it if its parent already scaled (so we only pin roots of fixed subtrees).
      if (Number.isFinite(probedPx) && probedPx / origPx < 1.35) {
        const parent = el.parentElement;
        const parentOrigPx = parent ? baseSizes.get(parent) : undefined;
        const parentAlsoFailed =
          parent &&
          parentOrigPx !== undefined &&
          !fixedSet.has(parent) &&
          parseFloat(win.getComputedStyle(parent).fontSize) / parentOrigPx < 1.35;

        if (!parentAlsoFailed) {
          fixedSet.add(el);
          newlyFixed.push({
            el,
            basePx: origPx,
            origValue: el.style.getPropertyValue('font-size'),
            origPriority: el.style.getPropertyPriority('font-size'),
          });
        }
      }
    }

    // Immediately restore original inline styles before returning
    restoreInlineFontSize(htmlEl, htmlOrigValue, htmlOrigPriority);
    for (const entry of fixedEntries) {
      restoreInlineFontSize(entry.el, entry.origValue, entry.origPriority);
    }

    fixedEntries.push(...newlyFixed);
  }

  const baseline: FontBaseline = {
    htmlBasePx,
    htmlOrigValue,
    htmlOrigPriority,
    fixedElements: fixedEntries,
  };
  baselineCache.set(doc, baseline);
  return baseline;
}

function restoreInlineFontSize(el: HTMLElement, value: string, priority: string): void {
  if (value) {
    el.style.setProperty('font-size', value, priority);
  } else {
    el.style.removeProperty('font-size');
  }
}

export function hasCapturedFontBaseline(doc: Document): boolean {
  return baselineCache.has(doc);
}

/**
 * Apply proportional font scaling (50%..200%) while preserving exact publisher
 * hierarchy ratios (h1 / body / pre / code / footnote).
 * - At default `100%` before any scaling has occurred, skips synchronous 2x probing completely.
 * - When returning to `fontScale === 100`, removes ALL runtime-injected inline font sizes cleanly.
 */
export function applyFontScale(doc: Document, fontScale: number): void {
  const clamped = Math.max(50, Math.min(200, Math.round(fontScale)));
  if (clamped === 100 && !baselineCache.has(doc)) {
    return;
  }
  const baseline = captureFontBaseline(doc);
  const htmlEl = doc.documentElement;

  if (clamped === 100) {
    restoreInlineFontSize(htmlEl, baseline.htmlOrigValue, baseline.htmlOrigPriority);
    for (const entry of baseline.fixedElements) {
      restoreInlineFontSize(entry.el, entry.origValue, entry.origPriority);
    }
    return;
  }

  const scaledHtml = computeScaledPx(baseline.htmlBasePx, clamped);
  htmlEl.style.setProperty('font-size', `${scaledHtml}px`, 'important');

  for (const entry of baseline.fixedElements) {
    const scaledEl = computeScaledPx(entry.basePx, clamped);
    entry.el.style.setProperty('font-size', `${scaledEl}px`, 'important');
  }
}
