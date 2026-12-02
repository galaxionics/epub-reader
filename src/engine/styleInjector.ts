import type { ReaderSettings } from '../types/reader';

export const BASE_STYLE_ID = 'reader-base-style';

const ABSOLUTE_FONT_SIZE_RE = /^-?\d*\.?\d+(px|pt|pc|mm|cm|in|q)$/i;

const CANDIDATE_FONT_SELECTOR =
  'body, p, h1, h2, h3, h4, h5, h6, pre, code, kbd, samp, blockquote, table, thead, tbody, tr, td, th, caption, ul, ol, li, dl, dt, dd, span, div, section, article, aside, header, footer, figure, figcaption, small, sub, sup, a, em, strong, b, i, cite, q';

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

/**
 * Compute target scaled pixel size for a baseline pixel value and integer percentage scale (75..200).
 */
export function computeScaledPx(basePx: number, fontScalePercent: number): number {
  const clampedScale = Math.max(75, Math.min(200, fontScalePercent));
  return Number(((basePx * clampedScale) / 100).toFixed(3));
}

/**
 * Low-specificity, non-destructive base stylesheet strictly adhering to
 * docs/03-RENDERING-SPEC.md §1.2.
 * - NEVER overrides font-family, line-height, paragraph indent, or wraps <pre> lines.
 * - NEVER applies filter: invert() to media.
 * - Theme background/foreground only apply when `data-reader-theme-active="true"` so
 *   `default` theme leaves publisher colors 100% untouched.
 */
export const BASE_READER_CSS = `
html {
  box-sizing: border-box;
  scroll-behavior: smooth;
}

body {
  margin-left: auto !important;
  margin-right: auto !important;
  max-width: var(--reader-max-width, 760px);
  padding-left: 24px;
  padding-right: 24px;
}

html[data-reader-theme-active="true"] {
  background-color: var(--reader-bg, transparent);
}

html[data-reader-theme-active="true"] body {
  background-color: var(--reader-bg, transparent);
  color: var(--reader-fg, inherit);
}

img, svg, video, canvas {
  max-width: 100%;
  height: auto;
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
`.trim();

/**
 * Ensure the non-destructive base stylesheet is mounted in the chapter document
 * and update `--reader-max-width`.
 */
export function injectBaseStyles(doc: Document, settings: ReaderSettings | null): void {
  const head = doc.head || doc.documentElement;
  if (!head) return;

  let styleEl = doc.getElementById(BASE_STYLE_ID) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = doc.createElement('style');
    styleEl.id = BASE_STYLE_ID;
    styleEl.textContent = BASE_READER_CSS;
    head.appendChild(styleEl);
  }

  const maxWidth = settings?.maxWidthPx ?? 760;
  doc.documentElement.style.setProperty('--reader-max-width', `${maxWidth}px`);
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
    if (sheet.ownerNode instanceof Element && sheet.ownerNode.id === BASE_STYLE_ID) {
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

/**
 * Apply proportional font scaling (75%..200%) while preserving exact publisher
 * hierarchy ratios (h1 / body / pre / code / footnote).
 * When `fontScale === 100`, removes ALL runtime-injected inline font sizes cleanly.
 */
export function applyFontScale(doc: Document, fontScale: number): void {
  const clamped = Math.max(75, Math.min(200, Math.round(fontScale)));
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
