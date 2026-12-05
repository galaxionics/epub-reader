import type { ReactNode } from 'react';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  Check,
  Copy,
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
  isStreamingThisTurn: boolean;
  copied: boolean;
  onCopy: (turn: AiTurn) => void;
}

const AiTurnItem = memo(function AiTurnItem({
  turn,
  isStreamingThisTurn,
  copied,
  onCopy,
}: AiTurnItemProps) {
  if (turn.role === 'user') {
    return <div className={styles.userBubble}>{turn.content}</div>;
  }
  const meta = formatTurnMeta(turn);
  const isEmptyStreaming = isStreamingThisTurn && !turn.content;
  return (
    <div className={styles.assistantTurn}>
      {isEmptyStreaming ? (
        <div className={styles.thinkingDots} aria-live="polite">
          <span />
          <span />
          <span />
          <span className={styles.thinkingLabel}>Thinking in context…</span>
        </div>
      ) : (
        <FormattedAiText text={turn.content} />
      )}

      {!isStreamingThisTurn && turn.content.trim().length > 0 && (
        <div className={styles.turnFooter}>
          <span className={styles.turnMeta}>{meta ?? ''}</span>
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

const QUICK_FOLLOW_UPS = ['解释一下上下文逻辑', '举个直观例子', '拆解关键术语'];

export function AiTranslatePopover() {
  const open = useAiStore((s) => s.panelOpen);
  const pinnedDrawer = useAiStore((s) => s.pinnedDrawer);
  const mode = useAiStore((s) => s.mode);
  const selection = useAiStore((s) => s.selection);
  const turns = useAiStore((s) => s.turns);
  const streaming = useAiStore((s) => s.streaming);
  const error = useAiStore((s) => s.error);
  const errorCode = useAiStore((s) => s.errorCode);
  const modelName = useAiStore((s) => s.config.model);

  const switchMode = useAiStore((s) => s.switchMode);
  const regenerateCurrent = useAiStore((s) => s.regenerateCurrent);
  const sendFollowUp = useAiStore((s) => s.sendFollowUp);
  const stopStream = useAiStore((s) => s.stopStream);
  const closePanel = useAiStore((s) => s.closePanel);
  const togglePinnedDrawer = useAiStore((s) => s.togglePinnedDrawer);
  const setSettingsOpen = useAiStore((s) => s.setSettingsOpen);

  const [followUpInput, setFollowUpInput] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const autoScrollRafRef = useRef<number | null>(null);

  useEffect(() => {
    const el = scrollBodyRef.current;
    if (!el) return;
    // Only follow bottom when user hasn't manually scrolled up to read earlier context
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
    };
  }, []);

  const handleCopyTurn = useCallback((turn: AiTurn) => {
    if (!turn.content.trim()) return;
    void writeTextToClipboard(turn.content).then((ok) => {
      if (ok) {
        setCopiedId(turn.id);
        setTimeout(() => setCopiedId((cur) => (cur === turn.id ? null : cur)), 1300);
      }
    });
  }, []);

  const handleSubmitFollowUp = () => {
    const q = followUpInput.trim();
    if (!q || streaming) return;
    setFollowUpInput('');
    void sendFollowUp(q);
  };

  const showQuickChips =
    !streaming && !error && turns.length === 1 && turns[0].content.trim().length > 0;
  const needsSettingsAction =
    errorCode === 'MISSING_API_KEY' ||
    errorCode === 'AUTH_FAILED' ||
    errorCode === 'INSUFFICIENT_BALANCE';

  return (
    <AnimatePresence>
      {open && selection && (
        <m.aside
          key={pinnedDrawer ? 'ai-drawer' : 'ai-floating'}
          className={`${styles.panel} ${pinnedDrawer ? styles.panelDrawer : styles.panelFloating}`}
          role="dialog"
          aria-label="AI Context Translation and Ask Book"
          initial={
            pinnedDrawer
              ? { opacity: 0, x: 28 }
              : { opacity: 0, y: 16, scale: 0.96 }
          }
          animate={
            pinnedDrawer
              ? { opacity: 1, x: 0, transition: SPRING_SMOOTH }
              : { opacity: 1, y: 0, scale: 1, transition: SPRING_SNAPPY }
          }
          exit={
            pinnedDrawer
              ? { opacity: 0, x: 24, transition: TWEEN_EXIT }
              : { opacity: 0, y: 10, scale: 0.96, transition: TWEEN_EXIT }
          }
        >
          <div className={styles.header}>
            <div className={styles.modeTabs} role="tablist" aria-label="AI reading mode">
              {(['translate', 'explain'] as AiActionMode[]).map((tabMode) => {
                const active = mode === tabMode;
                return (
                  <button
                    key={tabMode}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`${styles.modeTab} ${active ? styles.modeTabActive : ''}`}
                    onClick={() => void switchMode(tabMode)}
                  >
                    {tabMode === 'translate' ? (
                      <>
                        <Languages size={13} />
                        <span>Translate</span>
                      </>
                    ) : (
                      <>
                        <Sparkles size={13} />
                        <span>Ask AI</span>
                      </>
                    )}
                  </button>
                );
              })}
            </div>

            <div className={styles.headerActions}>
              <span className={styles.modelBadge} title={`Model: ${modelName}`}>
                {modelName}
              </span>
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
                onClick={togglePinnedDrawer}
                title={pinnedDrawer ? 'Switch to Floating Card' : 'Dock to Right Side'}
                aria-label={pinnedDrawer ? 'Switch to Floating Card' : 'Dock to Right Side'}
              >
                {pinnedDrawer ? <PanelRightClose size={14} /> : <PanelRight size={14} />}
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => setSettingsOpen(true)}
                title="AI Settings & DeepSeek Balance"
                aria-label="AI Settings"
              >
                <Settings2 size={14} />
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={closePanel}
                title="Close (Esc)"
                aria-label="Close AI panel"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          <div className={styles.excerptBox}>
            <span className={styles.excerptText}>“{selection.selectedText}”</span>
          </div>

          <div ref={scrollBodyRef} className={styles.body}>
            {turns.map((turn, idx) => (
              <AiTurnItem
                key={turn.id}
                turn={turn}
                isStreamingThisTurn={streaming && idx === turns.length - 1}
                copied={copiedId === turn.id}
                onCopy={handleCopyTurn}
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
              {QUICK_FOLLOW_UPS.map((chip) => (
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
              placeholder="Ask a follow-up about this passage…"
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
