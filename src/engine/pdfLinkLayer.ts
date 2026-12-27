import { isTauri } from '@tauri-apps/api/core';
import type { PDFPageProxy } from 'pdfjs-dist/types/src/display/api';
import type { PageViewport } from 'pdfjs-dist/types/src/display/page_viewport';
import { ipc } from '../types/ipc';

export interface NormalizedLinkBox {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
}

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/**
 * Strictly validates external PDF link URLs, allowing only http, https, and mailto.
 */
export function sanitizeExternalPdfUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Safely opens an external `http:` / `https:` / `mailto:` URL.
 * Uses the native Rust `open_external_url` command (`ShellExecuteW` on Windows) in Tauri
 * because Edge WebView2 silently blocks `window.open(..., '_blank')`, and falls back to
 * `window.open` in browser preview mode.
 */
export async function openSafeExternalUrl(raw: unknown): Promise<boolean> {
  const safe = sanitizeExternalPdfUrl(raw);
  if (!safe) return false;
  if (isTauri()) {
    try {
      await ipc.openExternalUrl(safe);
      return true;
    } catch (err) {
      console.warn('[externalLink] Failed to open URL via native shell:', err);
      return false;
    }
  }
  try {
    window.open(safe, '_blank', 'noopener,noreferrer');
    return true;
  } catch {
    return false;
  }
}

/**
 * Maps a PDF annotation rectangle `[x1, y1, x2, y2]` into normalized percentage
 * coordinates (`0..100`) relative to the full page viewport stage.
 */
export function normalizePdfLinkRect(
  rect: unknown,
  viewport: Pick<PageViewport, 'width' | 'height' | 'convertToViewportPoint'>,
): NormalizedLinkBox | null {
  if (!Array.isArray(rect) || rect.length < 4) return null;
  const nums = rect.slice(0, 4).map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return null;
  if (viewport.width <= 0 || viewport.height <= 0) return null;

  const p1 = viewport.convertToViewportPoint(nums[0], nums[1]);
  const p2 = viewport.convertToViewportPoint(nums[2], nums[3]);
  const x1 = Math.min(Number(p1[0]), Number(p2[0]));
  const x2 = Math.max(Number(p1[0]), Number(p2[0]));
  const y1 = Math.min(Number(p1[1]), Number(p2[1]));
  const y2 = Math.max(Number(p1[1]), Number(p2[1]));

  const width = x2 - x1;
  const height = y2 - y1;
  if (width < 2 || height < 2) return null;

  const leftPct = Math.max(0, Math.min(100, (x1 / viewport.width) * 100));
  const topPct = Math.max(0, Math.min(100, (y1 / viewport.height) * 100));
  const widthPct = Math.max(0, Math.min(100 - leftPct, (width / viewport.width) * 100));
  const heightPct = Math.max(0, Math.min(100 - topPct, (height / viewport.height) * 100));

  return { leftPct, topPct, widthPct, heightPct };
}

export interface PdfLinkRenderCallbacks {
  onInternalDest: (dest: string | unknown[]) => void;
  onExternalUrl: (url: string) => void;
  onHoverUrl: (url: string | null) => void;
}

interface RawLinkAnnotation {
  subtype?: string;
  rect?: number[];
  dest?: string | unknown[] | null;
  url?: string | null;
  unsafeUrl?: string | null;
}

/**
 * Renders lightweight, selection-safe link hotspots for a PDF page into `container`.
 * Short clicks trigger navigation; dragging > 4px falls through cleanly to text selection.
 */
export async function renderPdfLinkAnnotations(
  page: PDFPageProxy,
  viewport: PageViewport,
  container: HTMLDivElement,
  callbacks: PdfLinkRenderCallbacks,
  isStale: () => boolean,
): Promise<void> {
  container.replaceChildren();
  const annotations = (await page.getAnnotations({ intent: 'display' })) as RawLinkAnnotation[];
  if (isStale() || !Array.isArray(annotations) || annotations.length === 0) return;

  const fragment = document.createDocumentFragment();

  for (const annot of annotations) {
    if (annot.subtype !== 'Link') continue;
    const box = normalizePdfLinkRect(annot.rect, viewport);
    if (!box) continue;

    const internalDest = annot.dest ?? null;
    const externalUrl = internalDest
      ? null
      : sanitizeExternalPdfUrl(annot.url ?? annot.unsafeUrl ?? null);

    if (!internalDest && !externalUrl) continue;

    const anchor = document.createElement('a');
    anchor.className = 'pdf-link-hotspot';
    anchor.style.left = `${box.leftPct.toFixed(3)}%`;
    anchor.style.top = `${box.topPct.toFixed(3)}%`;
    anchor.style.width = `${box.widthPct.toFixed(3)}%`;
    anchor.style.height = `${box.heightPct.toFixed(3)}%`;
    anchor.href = externalUrl ?? '#';
    if (externalUrl) {
      anchor.rel = 'noopener noreferrer';
      anchor.dataset.linkKind = 'external';
      anchor.setAttribute('aria-label', `Open external link ${externalUrl}`);
    } else {
      anchor.dataset.linkKind = 'internal';
      anchor.setAttribute('aria-label', 'Jump to internal PDF reference');
    }

    let downX = 0;
    let downY = 0;
    anchor.addEventListener('pointerdown', (e) => {
      downX = e.clientX;
      downY = e.clientY;
    });

    anchor.addEventListener('click', (e) => {
      e.preventDefault();
      const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
      const sel = document.getSelection();
      if (moved > 4 || (sel && !sel.isCollapsed && sel.toString().trim().length > 0)) {
        return;
      }
      if (internalDest) {
        callbacks.onInternalDest(internalDest);
      } else if (externalUrl) {
        callbacks.onExternalUrl(externalUrl);
      }
    });

    if (externalUrl) {
      anchor.addEventListener('mouseenter', () => callbacks.onHoverUrl(externalUrl));
      anchor.addEventListener('mouseleave', () => callbacks.onHoverUrl(null));
      anchor.addEventListener('focus', () => callbacks.onHoverUrl(externalUrl));
      anchor.addEventListener('blur', () => callbacks.onHoverUrl(null));
    }

    fragment.appendChild(anchor);
  }

  if (!isStale()) {
    container.appendChild(fragment);
  }
}
