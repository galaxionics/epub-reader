import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  BookOpenText,
  Check,
  Copy,
  GripHorizontal,
  Highlighter,
  Languages,
  PanelRight,
  PanelRightClose,
  RefreshCw,
  Send,
  Settings2,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { AiActionMode } from '../../engine/aiPrompts';
import { writeTextToClipboard } from '../../engine/pdfTextCopy';
import { useAiStore, type AiTurn } from '../../stores/useAiStore';
import { SPRING_SMOOTH, SPRING_SNAPPY, TWEEN_EXIT } from '../../styles/motion';
import {
  clampDraggedFloatingPosition,
  computeAiFloatingPosition,
  FLOATING_CARD_DEFAULT_HEIGHT_PX,
  FLOATING_CARD_MAX_WIDTH_PX,
} from './aiFloatingPosition';
import styles from './AiTranslatePopover.module.css';

function renderInlineMarkdown(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={`b-${key++}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={`c-${key++}`} className={styles.inlineCode}>
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(<em key={`i-${key++}`}>{token.slice(1, -1)}</em>);
    }
    lastIdx = match.index + token.length;
  }
  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }
  return nodes;
}

const FormattedAiText = memo(function FormattedAiText({ text }: { text: string }) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];
  let key = 0;

  const flushList = () => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`ul-${key++}`} className={styles.mdList}>
        {listItems.map((item, idx) => (
          <li key={idx}>{renderInlineMarkdown(item)}</li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }
    const headingMatch = /^#{1,4}\s+(.*)$/.exec(line);
    if (headingMatch) {
      flushList();
      blocks.push(
        <p key={`h-${key++}`} className={styles.mdHeading}>
          {renderInlineMarkdown(headingMatch[1])}
        </p>,
      );
      continue;
    }
    const bulletMatch = /^[-*•]\s+(.*)$/.exec(line);
    if (bulletMatch) {
      listItems.push(bulletMatch[1]);
      continue;
    }
    flushList();
    blocks.push(
      <p key={`p-${key++}`} className={styles.mdParagraph}>
        {renderInlineMarkdown(line)}
      </p>,
    );
  }
  flushList();

  return <div className={styles.mdBody}>{blocks}</div>;
});

interface AiTurnItemProps {
  turn: AiTurn;
  mode: AiActionMode;
  isStreamingThisTurn: boolean;
  copied: boolean;
  savingNote: boolean;
  onCopy: (turn: AiTurn) => void;
  onSaveToNote?: (turn: AiTurn) => void;
}

const AiTurnItem = memo(function AiTurnItem({
  turn,
  mode,
  isStreamingThisTurn,
  copied,
  savingNote,
  onCopy,
  onSaveToNote,
}: AiTurnItemProps) {
  if (turn.role === 'user') {
    return <div className={styles.userBubble}>{turn.content}</div>;
  }
  const meta = formatTurnMeta(turn);
  const isEmptyStreaming = isStreamingThisTurn && !turn.content;
  const isSaved = Boolean(turn.savedAnnotationId);

  return (
    <div className={styles.assistantTurn}>
      {isEmptyStreaming ? (
        <div className={styles.thinkingDots} aria-live="polite">
          <span />
          <span />
          <span />
          <span className={styles.thinkingLabel}>
            {mode === 'summary' ? 'Distilling section guide…' : 'Thinking in context…'}
          </span>
        </div>
      ) : (
        <FormattedAiText text={turn.content} />
      )}

      {!isStreamingThisTurn && turn.content.trim().length > 0 && (
        <div className={styles.turnFooter}>
          <span className={styles.turnMeta}>{meta ?? ''}</span>
          <div className={styles.turnActions}>
            {onSaveToNote && (
              <button
                type="button"
                className={`${styles.copyTurnBtn} ${isSaved ? styles.savedTurnBtn : ''}`}
                disabled={savingNote || isSaved}
                onClick={() => onSaveToNote(turn)}
                title={
                  isSaved
                    ? 'Already saved to book notes'
                    : mode === 'summary'
                      ? 'Save summary as bookmark note'
                      : 'Highlight passage (Sky) & save AI note silently'
                }
              >
                {isSaved ? <Check size={12} /> : <Highlighter size={12} />}
                <span>{isSaved ? 'Saved' : 'Save to Note'}</span>
              </button>
            )}
            <button
              type="button"
              className={styles.copyTurnBtn}
              onClick={() => onCopy(turn)}
              title="Copy answer"
            >
              {copied ? <Check size={12} /> : <Copy size={12} />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
});

function formatTurnMeta(turn: AiTurn): string | null {
  if (turn.fromCache) return 'Local Cache · ¥0';
  if (!turn.usage) return null;
  const parts: string[] = [];
  if (turn.usage.promptTokens > 0 && turn.usage.promptCacheHitTokens > 0) {
    const pct = Math.round((turn.usage.promptCacheHitTokens / turn.usage.promptTokens) * 100);
    if (pct > 0) parts.push(`Cache ${pct}%`);
  }
  if (turn.usage.estimatedCostCny > 0) {
    parts.push(`≈¥${turn.usage.estimatedCostCny.toFixed(4)}`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

const SELECTION_FOLLOW_UPS = ['解释一下上下文逻辑', '举个直观例子', '拆解关键术语'];
const SUMMARY_FOLLOW_UPS = ['本章有哪些容易忽略的细节？', '用直观例子串讲核心概念', '出 3 道本章自测题'];

export interface AiTranslatePopoverProps {
  dockedInSplit?: boolean;
  onDockedChange?: (docked: boolean) => void;
  onSaveTurnToNote?: (turn: AiTurn, mode: AiActionMode) => Promise<void> | void;
  onRequestChapterSummary?: () => void;
}

export function AiTranslatePopover({
  dockedInSplit = false,
  onDockedChange,
  onSaveTurnToNote,
  onRequestChapterSummary,
}: AiTranslatePopoverProps = {}) {
  const open = useAiStore((s) => s.panelOpen);
  const pinnedDrawer = useAiStore((s) => s.pinnedDrawer);
  const mode = useAiStore((s) => s.mode);
  const selection = useAiStore((s) => s.selection);
  const chapterSummaryPayload = useAiStore((s) => s.chapterSummaryPayload);
  const selectionSeq = useAiStore((s) => s.selectionSeq);
  const turns = useAiStore((s) => s.turns);
  const streaming = useAiStore((s) => s.streaming);
  const error = useAiStore((s) => s.error);
  const errorCode = useAiStore((s) => s.errorCode);
  const modelName = useAiStore((s) => s.config.model);
  const visionModelName = useAiStore((s) => s.config.visionModel ?? '');

  const switchMode = useAiStore((s) => s.switchMode);
  const regenerateCurrent = useAiStore((s) => s.regenerateCurrent);
  const sendFollowUp = useAiStore((s) => s.sendFollowUp);
  const stopStream = useAiStore((s) => s.stopStream);
  const closePanel = useAiStore((s) => s.closePanel);
  const togglePinnedDrawer = useAiStore((s) => s.togglePinnedDrawer);
  const setSettingsOpen = useAiStore((s) => s.setSettingsOpen);

  const [followUpInput, setFollowUpInput] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savingTurnId, setSavingTurnId] = useState<string | null>(null);
  const [dragPos, setDragPos] = useState<{ left: number; top: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [cardSize, setCardSize] = useState<{ width: number; height: number }>({
    width: FLOATING_CARD_MAX_WIDTH_PX,
    height: FLOATING_CARD_DEFAULT_HEIGHT_PX,
  });
  const [viewport, setViewport] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1200,
    height: typeof window !== 'undefined' ? window.innerHeight : 820,
  }));

  const panelRef = useRef<HTMLElement | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const autoScrollRafRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragSessionRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originLeft: number;
    originTop: number;
  } | null>(null);

  // Reset custom drag offset whenever a brand-new selection or chapter summary is triggered
  useEffect(() => {
    setDragPos(null);
  }, [selectionSeq]);

  useEffect(() => {
    if (!open || pinnedDrawer) return;
    const onResize = () => {
      const nextVp = { width: window.innerWidth, height: window.innerHeight };
      setViewport(nextVp);
      setDragPos((cur) =>
        cur
          ? clampDraggedFloatingPosition(
              cur.left,
              cur.top,
              cardSize.width,
              cardSize.height,
              nextVp.width,
              nextVp.height,
            )
          : null,
      );
    };
    onResize();
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, [open, pinnedDrawer, cardSize.width, cardSize.height]);

  useLayoutEffect(() => {
    if (!open || pinnedDrawer || !panelRef.current) return;
    const rect = panelRef.current.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setCardSize((prev) =>
        Math.abs(prev.width - rect.width) > 4 || Math.abs(prev.height - rect.height) > 8
          ? { width: Math.round(rect.width), height: Math.round(rect.height) }
          : prev,
      );
    }
  }, [open, pinnedDrawer, turns.length, error]);

  useEffect(() => {
    const el = scrollBodyRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
    if (!nearBottom) return;
    if (autoScrollRafRef.current !== null) return;
    autoScrollRafRef.current = requestAnimationFrame(() => {
      autoScrollRafRef.current = null;
      if (scrollBodyRef.current) {
        scrollBodyRef.current.scrollTop = scrollBodyRef.current.scrollHeight;
      }
    });
  }, [turns, streaming, error]);

  useEffect(() => {
    return () => {
      if (autoScrollRafRef.current !== null) {
        cancelAnimationFrame(autoScrollRafRef.current);
      }
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const handleCopyTurn = useCallback((turn: AiTurn) => {
    if (!turn.content.trim()) return;
    void writeTextToClipboard(turn.content).then((ok) => {
      if (ok) {
        if (copiedTimerRef.current !== null) {
          clearTimeout(copiedTimerRef.current);
        }
        setCopiedId(turn.id);
        copiedTimerRef.current = setTimeout(() => {
          copiedTimerRef.current = null;
          setCopiedId((cur) => (cur === turn.id ? null : cur));
        }, 1300);
      }
    });
  }, []);

  const handleSaveTurn = useCallback(
    (turn: AiTurn) => {
      if (!onSaveTurnToNote || !turn.content.trim() || turn.savedAnnotationId) return;
      setSavingTurnId(turn.id);
      Promise.resolve(onSaveTurnToNote(turn, mode))
        .catch((err) => {
          console.warn('[AiTranslatePopover] Failed saving AI note:', err);
        })
        .finally(() => {
          setSavingTurnId((cur) => (cur === turn.id ? null : cur));
        });
    },
    [mode, onSaveTurnToNote],
  );

  const handleSubmitFollowUp = () => {
    const q = followUpInput.trim();
    if (!q || streaming) return;
    setFollowUpInput('');
    void sendFollowUp(q);
  };

  const handleTabClick = (tabMode: AiActionMode) => {
    if (tabMode === 'summary') {
      if (mode === 'summary' && !error) return;
      if (onRequestChapterSummary) {
        onRequestChapterSummary();
      } else {
        void switchMode('summary');
      }
      return;
    }
    if (selection?.isSummaryOnly) return;
    void switchMode(tabMode);
  };

  const computedFloatingPos =
    !pinnedDrawer && open && selection
      ? dragPos ??
        computeAiFloatingPosition({
          anchorRect: mode === 'summary' ? null : selection.anchorRect,
          viewportWidth: viewport.width,
          viewportHeight: viewport.height,
          cardWidth: Math.min(FLOATING_CARD_MAX_WIDTH_PX, viewport.width - 32),
          cardHeight: cardSize.height,
        })
      : null;

  const handleHeaderPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pinnedDrawer || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, textarea, select, a, [role="tab"]')) {
      return;
    }
    const panelEl = panelRef.current;
    const rect = panelEl?.getBoundingClientRect();
    const originLeft = rect ? rect.left : (computedFloatingPos?.left ?? 24);
    const originTop = rect ? rect.top : (computedFloatingPos?.top ?? 64);

    dragSessionRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originLeft,
      originTop,
    };
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic test events may not support pointer capture
    }
  };

  const handleHeaderPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    const nextLeft = session.originLeft + (e.clientX - session.startClientX);
    const nextTop = session.originTop + (e.clientY - session.startClientY);
    const panelRect = panelRef.current?.getBoundingClientRect();
    setDragPos(
      clampDraggedFloatingPosition(
        nextLeft,
        nextTop,
        panelRect?.width ?? cardSize.width,
        panelRect?.height ?? cardSize.height,
        window.innerWidth || viewport.width,
        window.innerHeight || viewport.height,
      ),
    );
  };

  const handleHeaderPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    dragSessionRef.current = null;
    setIsDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
  };

  const showQuickChips =
    !streaming && !error && turns.length === 1 && turns[0].content.trim().length > 0;
  const quickChips = mode === 'summary' ? SUMMARY_FOLLOW_UPS : SELECTION_FOLLOW_UPS;
  const needsSettingsAction =
    errorCode === 'MISSING_API_KEY' ||
    errorCode === 'AUTH_FAILED' ||
    errorCode === 'INSUFFICIENT_BALANCE';

  const isSplitDocked = pinnedDrawer && dockedInSplit;
  const floatingInlineStyle: CSSProperties | undefined =
    !pinnedDrawer && computedFloatingPos
      ? {
          left: `${computedFloatingPos.left}px`,
          top: `${computedFloatingPos.top}px`,
          right: 'auto',
          bottom: 'auto',
        }
      : undefined;

  const summaryScopeText =
    chapterSummaryPayload?.scopeLabel ||
    selection?.chapterTitle ||
    selection?.selectedText ||
    'Current Section';
  const effectiveModelName =
    mode === 'explain' && selection?.imageDataUrl && visionModelName.trim()
      ? visionModelName.trim()
      : modelName;

  return (
    <AnimatePresence>
      {open && selection && (
        <m.aside
          ref={panelRef}
          key={isSplitDocked ? 'ai-split' : pinnedDrawer ? 'ai-drawer' : 'ai-floating'}
          data-ai-popover="true"
          className={`${styles.panel} ${
            isSplitDocked
              ? styles.panelSplitDocked
              : pinnedDrawer
                ? styles.panelDrawer
                : styles.panelFloating
          } ${isDragging ? styles.panelDragging : ''}`}
          style={floatingInlineStyle}
          role="dialog"
          aria-label="AI Reading Companion"
          initial={
            pinnedDrawer
              ? { opacity: 0, x: 28 }
              : { opacity: 0, y: 10, scale: 0.965 }
          }
          animate={
            pinnedDrawer
              ? { opacity: 1, x: 0, transition: SPRING_SMOOTH }
              : { opacity: 1, y: 0, scale: 1, transition: SPRING_SNAPPY }
          }
          exit={
            pinnedDrawer
              ? { opacity: 0, x: 24, transition: TWEEN_EXIT }
              : { opacity: 0, y: 8, scale: 0.965, transition: TWEEN_EXIT }
          }
        >
          <div
            className={`${styles.header} ${!pinnedDrawer ? styles.headerDraggable : ''}`}
            onPointerDown={handleHeaderPointerDown}
            onPointerMove={handleHeaderPointerMove}
            onPointerUp={handleHeaderPointerEnd}
            onPointerCancel={handleHeaderPointerEnd}
          >
            <div className={styles.headerLeft}>
              {!pinnedDrawer && (
                <span
                  className={styles.dragGrip}
                  title="Drag to move · Click outside card to dismiss"
                  aria-hidden="true"
                >
                  <GripHorizontal size={13} />
                </span>
              )}
              <div className={styles.modeTabs} role="tablist" aria-label="AI reading mode">
                {(['translate', 'explain', 'summary'] as AiActionMode[]).map((tabMode) => {
                  const active = mode === tabMode;
                  const disabled = tabMode !== 'summary' && Boolean(selection.isSummaryOnly);
                  return (
                    <button
                      key={tabMode}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      disabled={disabled}
                      className={`${styles.modeTab} ${active ? styles.modeTabActive : ''}`}
                      title={
                        disabled
                          ? 'Select text in the book first to translate or explain'
                          : tabMode === 'summary'
                            ? 'Summarize current chapter or page (Alt+S)'
                            : undefined
                      }
                      onClick={() => handleTabClick(tabMode)}
                    >
                      {tabMode === 'translate' ? (
                        <>
                          <Languages size={13} />
                          <span>Translate</span>
                        </>
                      ) : tabMode === 'explain' ? (
                        <>
                          <Sparkles size={13} />
                          <span>Ask AI</span>
                        </>
                      ) : (
                        <>
                          <BookOpenText size={13} />
                          <span>Summary</span>
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className={styles.headerActions}>
              <button
                type="button"
                className={styles.iconBtn}
                disabled={streaming}
                onClick={() => void regenerateCurrent()}
                title="Regenerate (bypass cache)"
                aria-label="Regenerate response"
              >
                <RefreshCw size={13} />
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => {
                  const next = !pinnedDrawer;
                  togglePinnedDrawer();
                  onDockedChange?.(next);
                }}
                title={
                  pinnedDrawer
                    ? 'Switch to Floating Card (click outside to dismiss)'
                    : 'Dock to Right Side (stays pinned while reading)'
                }
                aria-label={pinnedDrawer ? 'Switch to Floating Card' : 'Dock to Right Side'}
              >
                {pinnedDrawer ? <PanelRightClose size={14} /> : <PanelRight size={14} />}
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => setSettingsOpen(true)}
                title={`AI Settings & DeepSeek Balance (Active: ${effectiveModelName})`}
                aria-label="AI Settings"
              >
                <Settings2 size={14} />
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={closePanel}
                title="Close (Esc or click outside)"
                aria-label="Close AI panel"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          <div className={styles.excerptBox}>
            <div className={styles.excerptMain}>
              {mode === 'summary' ? (
                <span className={styles.summaryScopeLabel}>
                  <BookOpenText size={12} aria-hidden="true" />
                  <span>Section Guide · {summaryScopeText}</span>
                </span>
              ) : (
                <span className={styles.excerptText}>“{selection.selectedText}”</span>
              )}
            </div>
            <button
              type="button"
              className={styles.modelBadge}
              onClick={() => setSettingsOpen(true)}
              title={`Active model: ${effectiveModelName} · Click to configure AI Settings`}
            >
              {effectiveModelName}
            </button>
          </div>

          <div ref={scrollBodyRef} className={styles.body}>
            {turns.map((turn, idx) => (
              <AiTurnItem
                key={turn.id}
                turn={turn}
                mode={mode}
                isStreamingThisTurn={streaming && idx === turns.length - 1}
                copied={copiedId === turn.id}
                savingNote={savingTurnId === turn.id}
                onCopy={handleCopyTurn}
                onSaveToNote={onSaveTurnToNote ? handleSaveTurn : undefined}
              />
            ))}

            {error && (
              <div className={styles.errorBox} role="alert">
                <p className={styles.errorMsg}>{error}</p>
                {needsSettingsAction && (
                  <button
                    type="button"
                    className={styles.errorSettingsBtn}
                    onClick={() => setSettingsOpen(true)}
                  >
                    <Settings2 size={13} />
                    <span>Open AI Settings</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {showQuickChips && (
            <div className={styles.quickChips}>
              {quickChips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  className={styles.quickChip}
                  onClick={() => void sendFollowUp(chip)}
                >
                  {chip}
                </button>
              ))}
            </div>
          )}

          <div className={styles.footer}>
            <input
              type="text"
              className={styles.followUpInput}
              value={followUpInput}
              onChange={(e) => setFollowUpInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmitFollowUp();
                } else if (e.key === 'Escape') {
                  e.stopPropagation();
                  closePanel();
                }
              }}
              placeholder={
                mode === 'summary'
                  ? 'Ask a follow-up about this chapter…'
                  : 'Ask a follow-up about this passage…'
              }
              aria-label="Ask a follow-up question"
              disabled={streaming}
            />
            {streaming ? (
              <button
                type="button"
                className={`${styles.sendBtn} ${styles.stopBtn}`}
                onClick={() => void stopStream()}
                title="Stop generating"
                aria-label="Stop generating"
              >
                <Square size={12} />
              </button>
            ) : (
              <button
                type="button"
                className={styles.sendBtn}
                disabled={!followUpInput.trim()}
                onClick={handleSubmitFollowUp}
                title="Send follow-up (Enter)"
                aria-label="Send follow-up"
              >
                <Send size={13} />
              </button>
            )}
          </div>
        </m.aside>
      )}
    </AnimatePresence>
  );
}
