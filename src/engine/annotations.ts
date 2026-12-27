import type { BookRecord } from '../types/library';

export type AnnotationKind = 'bookmark' | 'highlight' | 'snapshot';
export type HighlightColor = 'amber' | 'sage' | 'sky' | 'rose';

export interface PdfHighlightRectPct {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
}

export interface AnnotationRecord {
  id: string;
  bookId: string;
  kind: AnnotationKind;
  anchor: string;
  pageNumber: number | null;
  chapterLabel: string;
  quote: string;
  note: string;
  color: HighlightColor;
  rectsJson: string | null;
  imagePath?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface NewAnnotationInput {
  bookId: string;
  kind: AnnotationKind;
  anchor: string;
  pageNumber?: number | null;
  chapterLabel?: string;
  quote?: string;
  note?: string;
  color?: HighlightColor;
  rectsJson?: string | null;
  imagePath?: string | null;
}

export interface AnnotationPatch {
  note?: string;
  color?: HighlightColor;
}

export interface HighlightColorSpec {
  id: HighlightColor;
  label: string;
  swatch: string;
  epubColor: string;
  pdfLightBg: string;
  pdfDarkBg: string;
  accentBorder: string;
}

export const HIGHLIGHT_COLORS: readonly HighlightColorSpec[] = [
  {
    id: 'amber',
    label: 'Amber',
    swatch: '#F59E0B',
    epubColor: 'rgba(245, 158, 11, 0.34)',
    pdfLightBg: 'rgba(245, 158, 11, 0.28)',
    pdfDarkBg: 'rgba(251, 191, 36, 0.34)',
    accentBorder: '#D97706',
  },
  {
    id: 'sage',
    label: 'Sage',
    swatch: '#10B981',
    epubColor: 'rgba(16, 185, 129, 0.30)',
    pdfLightBg: 'rgba(16, 185, 129, 0.24)',
    pdfDarkBg: 'rgba(52, 211, 153, 0.30)',
    accentBorder: '#059669',
  },
  {
    id: 'sky',
    label: 'Sky',
    swatch: '#3B82F6',
    epubColor: 'rgba(59, 130, 246, 0.30)',
    pdfLightBg: 'rgba(59, 130, 246, 0.24)',
    pdfDarkBg: 'rgba(96, 165, 250, 0.32)',
    accentBorder: '#2563EB',
  },
  {
    id: 'rose',
    label: 'Rose',
    swatch: '#F43F5E',
    epubColor: 'rgba(244, 63, 94, 0.28)',
    pdfLightBg: 'rgba(244, 63, 94, 0.23)',
    pdfDarkBg: 'rgba(251, 113, 133, 0.30)',
    accentBorder: '#E11D48',
  },
] as const;

export function getHighlightColorSpec(color: string | null | undefined): HighlightColorSpec {
  return HIGHLIGHT_COLORS.find((c) => c.id === color) ?? HIGHLIGHT_COLORS[0];
}

export interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/**
 * Converts client rects into clamped percentage boxes relative to `stageRect`,
 * merging adjacent same-line spans so PDF TextLayer fragments render as clean highlight bands.
 */
export function normalizeClientRectsToStagePct(
  clientRects: readonly RectLike[],
  stageRect: RectLike,
): PdfHighlightRectPct[] {
  if (stageRect.width <= 0 || stageRect.height <= 0 || clientRects.length === 0) {
    return [];
  }

  const raw: PdfHighlightRectPct[] = [];
  for (const r of clientRects) {
    if (r.width < 1 || r.height < 1) continue;
    if (
      r.right <= stageRect.left ||
      r.left >= stageRect.right ||
      r.bottom <= stageRect.top ||
      r.top >= stageRect.bottom
    ) {
      continue;
    }

    const clampedLeft = Math.max(stageRect.left, r.left);
    const clampedRight = Math.min(stageRect.right, r.right);
    const clampedTop = Math.max(stageRect.top, r.top);
    const clampedBottom = Math.min(stageRect.bottom, r.bottom);
    if (clampedRight <= clampedLeft || clampedBottom <= clampedTop) continue;

    const leftPct = Math.max(0, Math.min(100, ((clampedLeft - stageRect.left) / stageRect.width) * 100));
    const topPct = Math.max(0, Math.min(100, ((clampedTop - stageRect.top) / stageRect.height) * 100));
    const widthPct = Math.max(
      0.2,
      Math.min(100 - leftPct, ((clampedRight - clampedLeft) / stageRect.width) * 100),
    );
    const heightPct = Math.max(
      0.2,
      Math.min(100 - topPct, ((clampedBottom - clampedTop) / stageRect.height) * 100),
    );
    raw.push({
      leftPct: Number(leftPct.toFixed(3)),
      topPct: Number(topPct.toFixed(3)),
      widthPct: Number(widthPct.toFixed(3)),
      heightPct: Number(heightPct.toFixed(3)),
    });
  }

  if (raw.length <= 1) return raw;

  raw.sort((a, b) => (Math.abs(a.topPct - b.topPct) > 0.5 ? a.topPct - b.topPct : a.leftPct - b.leftPct));

  const merged: PdfHighlightRectPct[] = [];
  for (const rect of raw) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.topPct - rect.topPct) <= 0.65 &&
      Math.abs(prev.heightPct - rect.heightPct) <= 0.9 &&
      rect.leftPct <= prev.leftPct + prev.widthPct + 0.9
    ) {
      const nextRight = Math.max(prev.leftPct + prev.widthPct, rect.leftPct + rect.widthPct);
      const nextTop = Math.min(prev.topPct, rect.topPct);
      const nextBottom = Math.max(prev.topPct + prev.heightPct, rect.topPct + rect.heightPct);
      prev.leftPct = Math.min(prev.leftPct, rect.leftPct);
      prev.topPct = nextTop;
      prev.widthPct = Number((nextRight - prev.leftPct).toFixed(3));
      prev.heightPct = Number((nextBottom - nextTop).toFixed(3));
    } else {
      merged.push({ ...rect });
    }
  }

  return merged;
}

export function computeSelectionStageRects(range: Range, stageEl: HTMLElement): PdfHighlightRectPct[] {
  const stageRect = stageEl.getBoundingClientRect();
  return normalizeClientRectsToStagePct(Array.from(range.getClientRects()), stageRect);
}

export function parseAnnotationRects(rectsJson: string | null | undefined): PdfHighlightRectPct[] {
  if (!rectsJson) return [];
  try {
    const parsed: unknown = JSON.parse(rectsJson);
    if (!Array.isArray(parsed)) return [];
    const out: PdfHighlightRectPct[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const leftPct = Number(r.leftPct);
      const topPct = Number(r.topPct);
      const widthPct = Number(r.widthPct);
      const heightPct = Number(r.heightPct);
      if (
        Number.isFinite(leftPct) &&
        Number.isFinite(topPct) &&
        Number.isFinite(widthPct) &&
        Number.isFinite(heightPct) &&
        widthPct > 0 &&
        heightPct > 0
      ) {
        out.push({
          leftPct: Math.max(0, Math.min(100, leftPct)),
          topPct: Math.max(0, Math.min(100, topPct)),
          widthPct: Math.max(0.1, Math.min(100, widthPct)),
          heightPct: Math.max(0.1, Math.min(100, heightPct)),
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function formatBlockquote(text: string): string {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd());
  return lines.map((line) => `> ${line}`).join('\n');
}

function formatDateTag(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  try {
    return new Date(ms).toISOString().slice(0, 10);
  } catch {
    return '';
  }
}

function describeLocation(item: AnnotationRecord, format: BookRecord['format']): string {
  const label = item.chapterLabel.trim();
  if (format === 'pdf' && item.pageNumber && item.pageNumber > 0) {
    return label && label !== `Page ${item.pageNumber}`
      ? `${label} (Page ${item.pageNumber})`
      : `Page ${item.pageNumber}`;
  }
  if (label) return label;
  if (item.pageNumber !== null && item.pageNumber >= 0) {
    return format === 'pdf' ? `Page ${item.pageNumber}` : `Section ${item.pageNumber + 1}`;
  }
  return 'Location';
}

export interface SnapshotAssetRef {
  sourcePath: string;
  targetName: string;
}

function getPathBasename(rawPath: string): string {
  const parts = rawPath.split(/[\\/]/);
  return parts[parts.length - 1] || 'snapshot.png';
}

export function collectSnapshotAssets(annotations: readonly AnnotationRecord[]): SnapshotAssetRef[] {
  const out: SnapshotAssetRef[] = [];
  const seen = new Set<string>();
  for (const a of annotations) {
    if (a.kind !== 'snapshot' || !a.imagePath) continue;
    const base = getPathBasename(a.imagePath);
    if (!seen.has(base)) {
      seen.add(base);
      out.push({ sourcePath: a.imagePath, targetName: base });
    }
  }
  return out;
}

export function formatAnnotationsToMarkdown(
  book: Pick<BookRecord, 'title' | 'author' | 'format'>,
  annotations: readonly AnnotationRecord[],
  exportedAtMs = Date.now(),
): string {
  const bookmarks = annotations
    .filter((a) => a.kind === 'bookmark')
    .sort((a, b) => (a.pageNumber ?? 0) - (b.pageNumber ?? 0) || a.createdAt - b.createdAt);

  const highlights = annotations
    .filter((a) => a.kind === 'highlight' || a.kind === 'snapshot')
    .sort((a, b) => (a.pageNumber ?? 0) - (b.pageNumber ?? 0) || a.createdAt - b.createdAt);

  const snapshotCount = highlights.filter((a) => a.kind === 'snapshot').length;
  const highlightCount = highlights.length - snapshotCount;

  const lines: string[] = [];
  lines.push(`# ${book.title.trim() || 'Untitled Book'}`);
  if (book.author.trim()) {
    lines.push(`*by ${book.author.trim()}*`);
  }
  lines.push('');
  lines.push(
    `> Format: ${book.format.toUpperCase()} · Exported: ${formatDateTag(exportedAtMs)} · ${highlightCount} highlight${highlightCount === 1 ? '' : 's'}${snapshotCount > 0 ? `, ${snapshotCount} snapshot${snapshotCount === 1 ? '' : 's'}` : ''}, ${bookmarks.length} bookmark${bookmarks.length === 1 ? '' : 's'}`,
  );

  if (bookmarks.length > 0) {
    lines.push('');
    lines.push('## Bookmarks');
    lines.push('');
    for (const bm of bookmarks) {
      const loc = describeLocation(bm, book.format);
      const excerpt = bm.quote.trim() ? ` — ${bm.quote.trim()}` : '';
      const note = bm.note.trim() ? ` *(Note: ${bm.note.trim()})*` : '';
      lines.push(`- **${loc}**${excerpt}${note}`);
    }
  }

  if (highlights.length > 0) {
    lines.push('');
    lines.push('## Highlights & Notes');

    const grouped = new Map<string, AnnotationRecord[]>();
    for (const hl of highlights) {
      const groupKey = describeLocation(hl, book.format);
      const bucket = grouped.get(groupKey);
      if (bucket) {
        bucket.push(hl);
      } else {
        grouped.set(groupKey, [hl]);
      }
    }

    for (const [groupTitle, items] of grouped.entries()) {
      lines.push('');
      lines.push(`### ${groupTitle}`);
      for (const item of items) {
        lines.push('');
        if (item.kind === 'snapshot' && item.imagePath) {
          const fname = getPathBasename(item.imagePath);
          lines.push(`![Snapshot (${groupTitle})](./assets/${fname})`);
          lines.push('');
        }
        const quote = item.quote.trim();
        if (quote) {
          lines.push(formatBlockquote(quote));
        }
        const note = item.note.trim();
        if (note) {
          lines.push('');
          lines.push(`**Note:** ${note}`);
        }
        const colorSpec = getHighlightColorSpec(item.color);
        const dateTag = formatDateTag(item.createdAt);
        lines.push('');
        lines.push(`*${item.kind === 'snapshot' ? 'Snapshot · ' : ''}${colorSpec.label}${dateTag ? ` · ${dateTag}` : ''}*`);
      }
    }
  }

  if (bookmarks.length === 0 && highlights.length === 0) {
    lines.push('');
    lines.push('*No bookmarks or highlights recorded yet.*');
  }

  lines.push('');
  return lines.join('\n');
}
