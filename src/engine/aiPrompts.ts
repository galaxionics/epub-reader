import type { AiChatMessage } from '../types/ipc';

export type SelectionKind = 'word' | 'phrase' | 'sentence';
export type AiActionMode = 'translate' | 'explain' | 'summary';

export interface SelectionAnchorRectSnapshot {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface SelectionHighlightSnapshot {
  anchor: string;
  pageNumber: number | null;
  chapterLabel: string;
  quote: string;
  rectsJson?: string | null;
}

export interface ChapterSummaryPayloadInput {
  chapterTitle: string;
  scopeLabel: string;
  scopeKey: string;
  text: string;
  anchor: string;
  pageNumber: number | null;
}

export function isLikelyVisionModelClient(model: string): boolean {
  const m = (model || '').toLowerCase();
  return [
    'gpt-4o',
    'gpt-4.1',
    'gpt-5',
    'gemini',
    'claude-3',
    'claude-4',
    'claude-sonnet',
    'claude-opus',
    'vl',
    'vision',
    'llava',
    'pixtral',
    'minicpm-v',
    'internvl',
    'glm-4v',
    'moondream',
  ].some((h) => m.includes(h));
}

export interface SnapshotContextMeta {
  pageNumber: number;
  anchor: string;
  extractedText: string;
  contextText: string;
  rectsJson: string;
}

export interface SelectionContextInput {
  bookId: string;
  bookTitle: string;
  chapterTitle?: string | null;
  selectedText: string;
  context: string;
  targetLang?: string;
  anchorRect?: SelectionAnchorRectSnapshot | null;
  highlightDraft?: SelectionHighlightSnapshot | null;
  isSummaryOnly?: boolean;
  imageDataUrl?: string | null;
  snapshotMeta?: SnapshotContextMeta | null;
}

/**
 * Classifies whether the highlighted text is a single word/short technical term,
 * a short phrase, or a full sentence/paragraph so we tailor output length and structure.
 */
export function classifySelectionKind(rawText: string): SelectionKind {
  const text = rawText.replace(/\s+/g, ' ').trim();
  if (!text) return 'word';
  const hasSentencePunct = /[.!?。！？;；\n]/.test(text);
  const words = text.split(/\s+/).filter(Boolean);
  if (!hasSentencePunct && words.length <= 3 && text.length <= 42) {
    return 'word';
  }
  if (!hasSentencePunct && words.length <= 8 && text.length <= 90) {
    return 'phrase';
  }
  return 'sentence';
}

/**
 * Extracts a readable surrounding context window around a selected excerpt inside a larger
 * block of text (paragraph / PDF page text), snapping cleanly to whitespace boundaries.
 */
export function extractContextWindow(
  fullText: string,
  selectedText: string,
  maxBefore = 260,
  maxAfter = 260,
): string {
  const cleanFull = fullText.replace(/\s+/g, ' ').trim();
  const cleanSel = selectedText.replace(/\s+/g, ' ').trim();
  if (!cleanFull) return cleanSel;
  if (!cleanSel) return cleanFull.slice(0, maxBefore + maxAfter);

  let idx = cleanFull.indexOf(cleanSel);
  if (idx < 0) {
    idx = cleanFull.toLowerCase().indexOf(cleanSel.toLowerCase());
  }
  if (idx < 0) {
    // Fallback: match first 24 chars if PDF whitespace slightly differed
    const probe = cleanSel.slice(0, 24).toLowerCase();
    idx = cleanFull.toLowerCase().indexOf(probe);
  }
  if (idx < 0) {
    return cleanFull.slice(0, maxBefore + maxAfter);
  }

  let start = Math.max(0, idx - maxBefore);
  let end = Math.min(cleanFull.length, idx + cleanSel.length + maxAfter);

  if (start > 0) {
    const nextSpace = cleanFull.indexOf(' ', start);
    if (nextSpace > start && nextSpace < idx) {
      start = nextSpace + 1;
    }
  }
  if (end < cleanFull.length) {
    const prevSpace = cleanFull.lastIndexOf(' ', end);
    if (prevSpace > idx + cleanSel.length) {
      end = prevSpace;
    }
  }

  const prefix = start > 0 ? '…' : '';
  const suffix = end < cleanFull.length ? '…' : '';
  return `${prefix}${cleanFull.slice(start, end).trim()}${suffix}`;
}

/**
 * Deterministic 64-bit FNV-1a hash used for zero-dependency synchronous SQLite cache keys.
 */
function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function buildAiCacheKey(params: {
  bookId: string;
  mode: AiActionMode;
  model: string;
  targetLang: string;
  selectedText: string;
  context: string;
}): string {
  const normSel = params.selectedText.replace(/\s+/g, ' ').trim();
  const normCtx = params.context.replace(/\s+/g, ' ').trim().slice(0, 320);
  const raw = [
    params.bookId,
    params.mode,
    params.model.trim(),
    params.targetLang.trim(),
    normSel,
    normCtx,
  ].join('\u001f');
  return `v1:${params.mode}:${fnv1aHex(raw)}`;
}

/**
 * Deterministic token-budget sampler for long EPUB chapters / multi-page PDF sections.
 * Preserves the full text when <= `maxChars`, or extracts an opening + 3 evenly spaced
 * interior slices + closing summary without splitting words abruptly.
 */
export function sampleChapterTextForSummary(rawText: string, maxChars = 14000): string {
  const normalized = rawText
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (normalized.length <= maxChars) {
    return normalized;
  }

  const sep = '\n\n[…]\n\n';
  const available = Math.max(1200, maxChars - sep.length * 4);
  const headBudget = Math.floor(available * 0.36);
  const tailBudget = Math.floor(available * 0.25);
  const midSliceBudget = Math.floor((available - headBudget - tailBudget) / 3);

  const snapSlice = (start: number, length: number): string => {
    let s = Math.max(0, Math.min(normalized.length, start));
    let e = Math.max(s, Math.min(normalized.length, s + length));
    if (s > 0) {
      const nextBreak = normalized.indexOf(' ', s);
      if (nextBreak > s && nextBreak - s < 48) s = nextBreak + 1;
    }
    if (e < normalized.length) {
      const prevBreak = normalized.lastIndexOf(' ', e);
      if (prevBreak > s && e - prevBreak < 48) e = prevBreak;
    }
    return normalized.slice(s, e).trim();
  };

  const head = snapSlice(0, headBudget);
  const tail = snapSlice(normalized.length - tailBudget, tailBudget);
  const middleSpanStart = headBudget;
  const middleSpanLen = Math.max(0, normalized.length - headBudget - tailBudget);

  const midSlices: string[] = [];
  if (middleSpanLen > midSliceBudget) {
    for (let i = 0; i < 3; i++) {
      const ratio = (i + 0.5) / 3;
      const center = middleSpanStart + Math.floor(middleSpanLen * ratio);
      const sliceStart = Math.max(
        middleSpanStart,
        Math.min(
          normalized.length - tailBudget - midSliceBudget,
          center - Math.floor(midSliceBudget / 2),
        ),
      );
      const piece = snapSlice(sliceStart, midSliceBudget);
      if (piece) midSlices.push(piece);
    }
  }

  const combined = [head, ...midSlices, tail].filter(Boolean).join(sep);
  return combined.length <= maxChars ? combined : combined.slice(0, maxChars).trimEnd();
}

export function buildAiChapterCacheKey(params: {
  bookId: string;
  model: string;
  targetLang: string;
  scopeKey: string;
  sampledText: string;
}): string {
  const cleanText = params.sampledText.replace(/\s+/g, ' ').trim();
  const fingerprint = `${cleanText.length}:${cleanText.slice(0, 240)}:${cleanText.slice(-240)}`;
  const raw = [
    params.bookId,
    'summary',
    params.model.trim(),
    params.targetLang.trim(),
    params.scopeKey.trim(),
    fingerprint,
  ].join('\u001f');
  return `v1:summary:${fnv1aHex(raw)}`;
}

// Stable, fixed System Prompts placed first to maximize DeepSeek Context Cache hits (¥0.02–0.04/1M)
const SYSTEM_PROMPT_TRANSLATE = `你是嵌入在本地电子书阅读器中的精准语境翻译助手，擅长英文计算机技术书、学术论文、社科与文学著作。
严格要求：
1. 必须结合书名、章节和上下文语境给出最贴切的译文，绝不生搬硬套字面义；计算机/专业术语优先采用中文业界标准译法，必要时在括号内保留英文原词。
2. 严禁寒暄、客套或重复用户指令，直接输出精炼、易读的结果以节省阅读空间。
3. 回答格式：
- 若选中内容是【单词或短术语】：
  第 1 行：**语境释义**（精准中文含义；若是英文单词附简洁词性/音标）
  第 2 行：**本句理解**：一句话点明它在这段上下文里的具体指代或作用。
- 若选中内容是【句子或段落】：
  先直接给出流畅自然的中文译文；若含关键专业术语或容易误解的隐含结构，再附 1-3 条极简「关键词点拨」，否则不附加多余说明。`;

const SYSTEM_PROMPT_EXPLAIN = `你是嵌入在本地电子书阅读器中的「AI 问书」伴读专家，擅长深入浅出地解析计算机技术书、学术论文、社科与文学文本。
严格要求：
1. 紧密结合当前书名、章节与上下文语境进行精讲，先用 1-2 句话讲清核心意思，再拆解关键概念、因果逻辑或技术背景；合适时给一个极简直观例子。
2. 回答精炼有信息密度，优先控制在 250 字以内，使用清晰的 Markdown 排版（短段落或要点列表）。
3. 严禁空泛套话；若用户继续追问，延续当前书籍上下文直接作答。`;

const SYSTEM_PROMPT_SUMMARY = `你是嵌入在本地电子书阅读器中的高信息密度「AI 章节导读」专家，擅长提炼计算机技术书、学术论文、社科与文学章节脉络。
严格要求：
1. 直接输出结构清晰、极度凝练的 Markdown 导读，绝不寒暄或复述指令，总篇幅控制在 320 字以内：
- **核心主旨**：1-2 句话点透本章/本节解决的核心问题或核心论点。
- **脉络要点**：3-5 条要点列表，提炼关键机制、论证递进或工程取舍。
- **关键概念**：列出 2-4 个核心术语（专业术语保留英文原词）并一句话点明作用。
2. 若用户继续追问，紧扣该章节内容深入解答。`;

function formatContextUserPrompt(
  input: SelectionContextInput,
  mode: AiActionMode,
): { userPrompt: string; maxTokens: number; temperature: number } {
  const selected = input.selectedText.replace(/\s+/g, ' ').trim();
  const context = input.context.replace(/\s+/g, ' ').trim();
  const kind = classifySelectionKind(selected);
  const targetLangLabel =
    input.targetLang === 'en' ? 'English' : input.targetLang === 'ja' ? '日本語' : '简体中文';

  const metaLines = [`《${input.bookTitle}》`];
  if (input.chapterTitle?.trim()) {
    metaLines.push(`章节：${input.chapterTitle.trim()}`);
  }

  const contextSection =
    context && context !== selected ? `\n上下文：\n"""\n${context}\n"""` : '';

  if (mode === 'translate') {
    const kindHint = kind === 'word' ? '单词/术语' : kind === 'phrase' ? '短语' : '句子/段落';
    const userPrompt = `书籍：${metaLines.join(' · ')}
目标语言：${targetLangLabel}
选区类型：${kindHint}
选中内容：
"""
${selected}
"""${contextSection}`;
    return {
      userPrompt,
      maxTokens: kind === 'word' ? 280 : kind === 'phrase' ? 380 : 620,
      temperature: 0.35,
    };
  }

  const userPrompt = `书籍：${metaLines.join(' · ')}
回答语言：${targetLangLabel}
请结合上下文精讲以下选中内容：
"""
${selected}
"""${contextSection}`;
  return {
    userPrompt,
    maxTokens: 760,
    temperature: 0.55,
  };
}

export function buildInitialAiMessages(
  input: SelectionContextInput,
  mode: AiActionMode,
): { messages: AiChatMessage[]; maxTokens: number; temperature: number } {
  if (mode === 'summary') {
    return buildChapterSummaryMessages({
      bookTitle: input.bookTitle,
      scopeLabel: input.chapterTitle || input.selectedText || 'Current Section',
      rawText: input.context || input.selectedText,
      targetLang: input.targetLang,
    });
  }
  const systemContent = mode === 'translate' ? SYSTEM_PROMPT_TRANSLATE : SYSTEM_PROMPT_EXPLAIN;
  const { userPrompt, maxTokens, temperature } = formatContextUserPrompt(input, mode);
  return {
    messages: [
      { role: 'system', content: systemContent },
      { role: 'user', content: userPrompt },
    ],
    maxTokens,
    temperature,
  };
}

export function buildChapterSummaryMessages(params: {
  bookTitle: string;
  scopeLabel: string;
  rawText: string;
  targetLang?: string;
}): {
  messages: AiChatMessage[];
  sampledText: string;
  maxTokens: number;
  temperature: number;
} {
  const sampledText = sampleChapterTextForSummary(params.rawText, 14000);
  const targetLangLabel =
    params.targetLang === 'en'
      ? 'English'
      : params.targetLang === 'ja'
        ? '日本語'
        : '简体中文';
  const userPrompt = `书籍：《${params.bookTitle}》
范围：${params.scopeLabel}
输出语言：${targetLangLabel}
章节正文内容：
"""
${sampledText}
"""`;
  return {
    messages: [
      { role: 'system', content: SYSTEM_PROMPT_SUMMARY },
      { role: 'user', content: userPrompt },
    ],
    sampledText,
    maxTokens: 960,
    temperature: 0.38,
  };
}

export function appendFollowUpMessage(
  history: AiChatMessage[],
  question: string,
): { messages: AiChatMessage[]; maxTokens: number; temperature: number } {
  const cleaned = question.trim();
  return {
    messages: [...history, { role: 'user', content: cleaned }],
    maxTokens: 820,
    temperature: 0.55,
  };
}
