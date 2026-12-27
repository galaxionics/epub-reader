import type { GlobalAiLookupItem } from '../types/library';

function formatLocalYmd(timestampMs: number): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '';
  const d = new Date(timestampMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatKindLabel(item: Pick<GlobalAiLookupItem, 'mode' | 'selectionKind'>): string {
  if (item.mode === 'summary' || item.selectionKind === 'summary') return 'Section Guide';
  if (item.mode === 'explain') return 'AI Insight';
  if (item.selectionKind === 'word') return 'Word';
  if (item.selectionKind === 'phrase') return 'Phrase';
  return 'Sentence';
}

/**
 * RFC 4180 CSV field escaping.
 */
export function escapeCsvField(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, '\n');
  if (
    /[",\n]/.test(normalized) ||
    normalized.startsWith(' ') ||
    normalized.endsWith(' ')
  ) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

/**
 * Exports vocabulary & AI lookup entries as an Excel & Anki-ready CSV file
 * (prepended with UTF-8 BOM `\uFEFF` by default so CJK & phonetics open cleanly on Windows).
 */
export function formatVocabToCsv(
  items: readonly GlobalAiLookupItem[],
  includeUtf8Bom = true,
): string {
  const header = [
    'Term / Excerpt',
    'Contextual Meaning',
    'Context Sentence',
    'Book',
    'Author',
    'Chapter / Page',
    'Kind',
    'Lookup Count',
    'Starred',
    'Last Reviewed',
  ]
    .map(escapeCsvField)
    .join(',');

  const rows = items.map((item) => {
    const cleanMeaning = item.responseText.replace(/\r\n?/g, '\n').trim();
    const cleanContext = item.contextText.replace(/\s+/g, ' ').trim();
    const fields = [
      item.selectedText.trim(),
      cleanMeaning,
      cleanContext !== item.selectedText.trim() ? cleanContext : '',
      item.bookTitle || 'Untitled Book',
      item.bookAuthor || '',
      item.chapterLabel || (item.pageNumber !== null ? `Page ${item.pageNumber}` : ''),
      formatKindLabel(item),
      String(Math.max(1, item.lookupCount)),
      item.starred ? '★' : '',
      formatLocalYmd(item.lastAccessedAt || item.createdAt),
    ];
    return fields.map(escapeCsvField).join(',');
  });

  const body = [header, ...rows].join('\r\n') + '\r\n';
  return includeUtf8Bom ? `\uFEFF${body}` : body;
}

/**
 * Exports vocabulary & AI lookup entries as a structured Markdown study notebook
 * grouped by book.
 */
export function formatVocabToMarkdown(items: readonly GlobalAiLookupItem[]): string {
  const byBook = new Map<string, GlobalAiLookupItem[]>();
  for (const item of items) {
    const key = item.bookId || item.bookTitle || 'general';
    const arr = byBook.get(key);
    if (arr) arr.push(item);
    else byBook.set(key, [item]);
  }

  const lines: string[] = [
    '# Vocabulary & AI Reading Notebook',
    '',
    `> Exported ${items.length} ${items.length === 1 ? 'entry' : 'entries'} across ${byBook.size} ${byBook.size === 1 ? 'book' : 'books'}.`,
    '',
  ];

  for (const [, bookItems] of byBook) {
    const first = bookItems[0];
    const authorSuffix = first.bookAuthor ? ` — *${first.bookAuthor}*` : '';
    lines.push('---', '', `## ${first.bookTitle || 'Untitled Book'}${authorSuffix}`, '');

    for (const item of bookItems) {
      const starPrefix = item.starred ? '★ ' : '';
      const metaParts: string[] = [formatKindLabel(item)];
      if (item.lookupCount > 1) metaParts.push(`${item.lookupCount}× lookups`);
      if (item.chapterLabel) metaParts.push(item.chapterLabel);
      const reviewed = formatLocalYmd(item.lastAccessedAt || item.createdAt);
      if (reviewed) metaParts.push(reviewed);

      lines.push(`### ${starPrefix}${item.selectedText.replace(/\s+/g, ' ').trim()}`);
      lines.push(`*${metaParts.join(' · ')}*`, '');

      const cleanContext = item.contextText.replace(/\s+/g, ' ').trim();
      if (
        cleanContext &&
        cleanContext !== item.selectedText.replace(/\s+/g, ' ').trim() &&
        item.selectionKind !== 'summary'
      ) {
        lines.push(`> ${cleanContext}`, '');
      }

      lines.push(item.responseText.replace(/\r\n?/g, '\n').trim(), '');
    }
  }

  return lines.join('\n').trim() + '\n';
}
