import { normalizePdfText } from './pdfTextCopy';

export interface PdfSearchCharPos {
  itemIndex: number;
  charOffset: number;
}

export interface PdfPageSearchIndex {
  pageNumber: number;
  items: string[];
  normalized: string;
  normalizedLower: string;
  charMap: PdfSearchCharPos[];
}

export interface PdfSearchMatch {
  id: string;
  pageNumber: number;
  matchIndex: number;
  startItem: number;
  startChar: number;
  endItem: number;
  endChar: number;
  snippetBefore: string;
  snippetMatch: string;
  snippetAfter: string;
}

export interface PdfHighlightRect {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
}

const CJK_CHAR_RE =
  /[\u2e80-\u2eff\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
const WHITESPACE_RE = /\s/;
const LATIN_WORD_CHAR_RE = /[A-Za-z0-9]/;

/**
 * Builds a character-level searchable index for a single PDF page that seamlessly
 * handles cross-line CJK phrases (joining CJK line breaks with no artificial space)
 * while preserving spaces between wrapped Latin words.
 */
export function buildPdfPageSearchIndex(
  pageNumber: number,
  rawItems: string[],
): PdfPageSearchIndex {
  const chars: string[] = [];
  const charMap: PdfSearchCharPos[] = [];

  for (let itemIndex = 0; itemIndex < rawItems.length; itemIndex++) {
    const rawStr = rawItems[itemIndex];
    if (!rawStr) continue;

    // Insert a virtual space between two adjacent Latin/numeric runs split across line wraps
    if (chars.length > 0) {
      const prevChar = chars[chars.length - 1];
      const nextFirst = rawStr[0];
      if (
        !WHITESPACE_RE.test(prevChar) &&
        !WHITESPACE_RE.test(nextFirst) &&
        LATIN_WORD_CHAR_RE.test(prevChar) &&
        LATIN_WORD_CHAR_RE.test(nextFirst)
      ) {
        chars.push(' ');
        charMap.push({ itemIndex, charOffset: 0 });
      }
    }

    for (let offset = 0; offset < rawStr.length; offset++) {
      const ch = rawStr[offset];
      if (ch === '\x00' || ch === '\u00ad' || ch === '\r' || ch === '\n') {
        continue;
      }

      const norm = normalizePdfText(ch);
      if (!norm) continue;

      for (const normCh of norm) {
        // Collapse repeated whitespace to a single space for resilient multi-word matching
        if (WHITESPACE_RE.test(normCh)) {
          if (chars.length === 0 || chars[chars.length - 1] === ' ') continue;
          // Do not keep stray spaces between two CJK characters across wrapped spans
          if (
            CJK_CHAR_RE.test(chars[chars.length - 1]) &&
            offset + 1 < rawStr.length &&
            CJK_CHAR_RE.test(rawStr[offset + 1])
          ) {
            continue;
          }
          chars.push(' ');
          charMap.push({ itemIndex, charOffset: offset });
        } else {
          chars.push(normCh);
          charMap.push({ itemIndex, charOffset: offset });
        }
      }
    }
  }

  const normalized = chars.join('');
  return {
    pageNumber,
    items: rawItems,
    normalized,
    normalizedLower: normalized.toLowerCase(),
    charMap,
  };
}

/**
 * Finds all case-insensitive occurrences of `query` inside a single page's search index.
 */
export function searchPdfPageIndex(
  index: PdfPageSearchIndex,
  rawQuery: string,
): Array<Omit<PdfSearchMatch, 'id' | 'matchIndex'>> {
  const query = normalizePdfText(rawQuery).replace(/\s+/g, ' ').trim().toLowerCase();
  if (!query || !index.normalizedLower) return [];

  const matches: Array<Omit<PdfSearchMatch, 'id' | 'matchIndex'>> = [];
  let cursor = 0;

  while (cursor <= index.normalizedLower.length - query.length) {
    const foundAt = index.normalizedLower.indexOf(query, cursor);
    if (foundAt === -1) break;

    const endIdx = foundAt + query.length - 1;
    const startPos = index.charMap[foundAt];
    const endPos = index.charMap[endIdx];

    if (startPos && endPos) {
      const snippetStart = Math.max(0, foundAt - 22);
      const snippetEnd = Math.min(index.normalized.length, foundAt + query.length + 28);
      matches.push({
        pageNumber: index.pageNumber,
        startItem: startPos.itemIndex,
        startChar: startPos.charOffset,
        endItem: endPos.itemIndex,
        endChar: endPos.charOffset + 1,
        snippetBefore:
          (snippetStart > 0 ? '…' : '') + index.normalized.slice(snippetStart, foundAt),
        snippetMatch: index.normalized.slice(foundAt, foundAt + query.length),
        snippetAfter:
          index.normalized.slice(foundAt + query.length, snippetEnd) +
          (snippetEnd < index.normalized.length ? '…' : ''),
      });
    }

    cursor = foundAt + Math.max(1, query.length);
  }

  return matches;
}

function findFirstTextNode(el: HTMLElement | undefined): Text | null {
  if (!el) return null;
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      return child as Text;
    }
  }
  return null;
}

/**
 * Computes percentage highlight boxes relative to `stageEl` using read-only DOM Range
 * geometry — never mutating TextLayer spans so text selection and copy remain intact.
 */
export function computeMatchHighlightRects(
  stageEl: HTMLElement,
  textDivs: HTMLElement[],
  match: PdfSearchMatch,
): PdfHighlightRect[] {
  const stageRect = stageEl.getBoundingClientRect();
  if (stageRect.width <= 0 || stageRect.height <= 0) return [];

  const startEl = textDivs[match.startItem];
  const endEl = textDivs[match.endItem];
  const startNode = findFirstTextNode(startEl);
  const endNode = findFirstTextNode(endEl);
  if (!startNode || !endNode) return [];

  const safeStart = Math.max(0, Math.min(startNode.length, match.startChar));
  const safeEnd = Math.max(0, Math.min(endNode.length, match.endChar));
  if (startNode === endNode && safeEnd <= safeStart) return [];

  try {
    const range = document.createRange();
    range.setStart(startNode, safeStart);
    range.setEnd(endNode, safeEnd);
    const rects = Array.from(range.getClientRects());
    const out: PdfHighlightRect[] = [];

    for (const r of rects) {
      if (r.width < 1 || r.height < 1) continue;
      const leftPct = Math.max(0, Math.min(100, ((r.left - stageRect.left) / stageRect.width) * 100));
      const topPct = Math.max(0, Math.min(100, ((r.top - stageRect.top) / stageRect.height) * 100));
      const widthPct = Math.max(
        0.2,
        Math.min(100 - leftPct, (r.width / stageRect.width) * 100),
      );
      const heightPct = Math.max(
        0.2,
        Math.min(100 - topPct, (r.height / stageRect.height) * 100),
      );
      out.push({ leftPct, topPct, widthPct, heightPct });
    }
    return out;
  } catch {
    return [];
  }
}
