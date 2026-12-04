import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  appendFollowUpMessage,
  buildAiCacheKey,
  buildInitialAiMessages,
  classifySelectionKind,
  extractContextWindow,
} from '../aiPrompts';
import { useAiStore } from '../../stores/useAiStore';

describe('v2.3 AI Prompt Builder, Context Window & Cache Key', () => {
  it('classifies single words, short phrases, and full sentences accurately', () => {
    expect(classifySelectionKind('closure')).toBe('word');
    expect(classifySelectionKind('amortized constant time')).toBe('word');
    expect(classifySelectionKind('lock-free ring buffer implementation details')).toBe('phrase');
    expect(
      classifySelectionKind('A closure captures variables from its enclosing lexical scope.'),
    ).toBe('sentence');
  });

  it('extracts a clean word-boundary context window around the highlighted selection', () => {
    const paragraph =
      'In modern systems programming languages, a closure captures references from its surrounding lexical environment so callbacks can safely outlive the stack frame that created them without leaking memory.';
    const ctx = extractContextWindow(paragraph, 'environment', 35, 40);
    expect(ctx).toContain('environment');
    expect(ctx.length).toBeLessThan(paragraph.length);
    expect(ctx.startsWith('…')).toBe(true);
    expect(ctx.endsWith('…')).toBe(true);
  });

  it('builds deterministic cache keys sensitive to mode, context, model, and target language', () => {
    const base = {
      bookId: 'book-1',
      mode: 'translate' as const,
      model: 'deepseek-flash',
      targetLang: 'zh-CN',
      selectedText: 'yield',
      context: 'The coroutine calls yield to suspend execution.',
    };
    const k1 = buildAiCacheKey(base);
    const k2 = buildAiCacheKey({ ...base });
    const kDiffCtx = buildAiCacheKey({
      ...base,
      context: 'The bond yield rose sharply in Q4.',
    });
    const kDiffMode = buildAiCacheKey({ ...base, mode: 'explain' });

    expect(k1).toBe(k2);
    expect(k1).not.toBe(kDiffCtx);
    expect(k1).not.toBe(kDiffMode);
  });

  it('keeps stable system prompt prefixes for DeepSeek Cache Hits and tight token caps for words', () => {
    const wordReq = buildInitialAiMessages(
      {
        bookId: 'b1',
        bookTitle: 'Designing Data-Intensive Applications',
        chapterTitle: 'Chapter 7: Transactions',
        selectedText: 'write skew',
        context: 'Write skew can occur when two transactions read the same objects and update different ones.',
        targetLang: 'zh-CN',
      },
      'translate',
    );
    const sentenceReq = buildInitialAiMessages(
      {
        bookId: 'b1',
        bookTitle: 'Designing Data-Intensive Applications',
        chapterTitle: 'Chapter 7: Transactions',
        selectedText:
          'Write skew can occur when two transactions read the same objects and then update different ones.',
        context:
          'Write skew can occur when two transactions read the same objects and then update different ones.',
        targetLang: 'zh-CN',
      },
      'translate',
    );

    // Identical system prefix guarantees DeepSeek disk prefix cache hits
    expect(wordReq.messages[0].role).toBe('system');
    expect(wordReq.messages[0].content).toBe(sentenceReq.messages[0].content);
    expect(wordReq.maxTokens).toBeLessThan(sentenceReq.maxTokens);
    expect(wordReq.messages[1].content).toContain('Designing Data-Intensive Applications');
    expect(wordReq.messages[1].content).toContain('Chapter 7: Transactions');

    const followUp = appendFollowUpMessage(
      [...wordReq.messages, { role: 'assistant', content: '写偏斜...' }],
      '和脏写有什么区别？',
    );
    expect(followUp.messages).toHaveLength(4);
    expect(followUp.messages[3]).toEqual({ role: 'user', content: '和脏写有什么区别？' });
  });
});

describe('v2.3 AI Store Stream State Machine & Integration Contracts', () => {
  it('concatenates streaming deltas, ignores stale request IDs, and records completion cleanly', () => {
    useAiStore.setState({
      panelOpen: true,
      mode: 'translate',
      streaming: true,
      activeRequestId: 'req-42',
      chatMessages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'user' },
      ],
      turns: [{ id: 't1', role: 'assistant', content: '', isInitial: true }],
      error: null,
      errorCode: null,
    });

    // Stale event from another request must be ignored
    useAiStore.getState().handleStreamEvent({
      requestId: 'req-old',
      kind: 'delta',
      delta: 'WRONG',
      fromCache: false,
    });
    expect(useAiStore.getState().turns[0].content).toBe('');

    // Active stream deltas accumulate cleanly
    useAiStore.getState().handleStreamEvent({
      requestId: 'req-42',
      kind: 'delta',
      delta: '写偏斜',
      fromCache: false,
    });
    useAiStore.getState().handleStreamEvent({
      requestId: 'req-42',
      kind: 'delta',
      delta: '（Write Skew）',
      fromCache: false,
    });
    expect(useAiStore.getState().turns[0].content).toBe('写偏斜（Write Skew）');

    useAiStore.getState().handleStreamEvent({
      requestId: 'req-42',
      kind: 'done',
      fullText: '写偏斜（Write Skew）',
      fromCache: false,
      usage: {
        promptTokens: 320,
        promptCacheHitTokens: 180,
        promptCacheMissTokens: 140,
        completionTokens: 45,
        estimatedCostCny: 0.0003236,
      },
    });

    const finalState = useAiStore.getState();
    expect(finalState.streaming).toBe(false);
    expect(finalState.activeRequestId).toBeNull();
    expect(finalState.turns[0].usage?.promptCacheHitTokens).toBe(180);
    expect(finalState.chatMessages[finalState.chatMessages.length - 1]).toEqual({
      role: 'assistant',
      content: '写偏斜（Write Skew）',
    });
  });

  it('wires AI popover, selection actions, and global settings modal cleanly', () => {
    const readerSrc = readFileSync(resolve(__dirname, '../../pages/ReaderPage.tsx'), 'utf8');
    expect(readerSrc).toContain('<AiTranslatePopover />');
    expect(readerSrc).toContain('onTranslate=');
    expect(readerSrc).toContain('onAskAi=');

    const appSrc = readFileSync(resolve(__dirname, '../../App.tsx'), 'utf8');
    expect(appSrc).toContain('<AiSettingsModal />');
  });
});
