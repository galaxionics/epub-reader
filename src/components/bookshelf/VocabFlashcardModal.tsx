import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { ArrowUpRight, CheckCircle2, Layers, X } from 'lucide-react';
import type { GlobalAiLookupItem, VocabSrsRating } from '../../types/library';
import { SPRING_SMOOTH, TWEEN_EXIT } from '../../styles/motion';
import styles from './VocabFlashcardModal.module.css';

interface VocabFlashcardModalProps {
  open: boolean;
  cards: GlobalAiLookupItem[];
  onRate: (cacheKey: string, rating: VocabSrsRating) => Promise<void>;
  onJumpToBook?: (item: GlobalAiLookupItem) => void;
  onClose: () => void;
}

function renderHighlightedContext(context: string, target: string): ReactNode {
  const cleanTarget = target.trim();
  if (!cleanTarget || !context) return context;
  const idx = context.toLowerCase().indexOf(cleanTarget.toLowerCase());
  if (idx === -1) return context;
  return (
    <>
      {context.slice(0, idx)}
      <mark className={styles.mark}>{context.slice(idx, idx + cleanTarget.length)}</mark>
      {context.slice(idx + cleanTarget.length)}
    </>
  );
}

export function VocabFlashcardModal({
  open,
  cards,
  onRate,
  onJumpToBook,
  onClose,
}: VocabFlashcardModalProps) {
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setIndex(0);
      setFlipped(false);
      setReviewedCount(0);
      setBusy(false);
    }
  }, [open]);

  const currentCard = index < cards.length ? cards[index] : null;
  const isComplete = cards.length === 0 || index >= cards.length;

  const submitRating = useCallback(
    async (rating: VocabSrsRating) => {
      if (!currentCard || busy) return;
      setBusy(true);
      try {
        await onRate(currentCard.cacheKey, rating);
        setReviewedCount((c) => c + 1);
        setFlipped(false);
        setIndex((i) => i + 1);
      } finally {
        setBusy(false);
      }
    },
    [busy, currentCard, onRate],
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (!currentCard) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped) {
        if (e.key === '1') {
          e.preventDefault();
          void submitRating('again');
        } else if (e.key === '2') {
          e.preventDefault();
          void submitRating('good');
        } else if (e.key === '3') {
          e.preventDefault();
          void submitRating('easy');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, currentCard, flipped, onClose, submitRating]);

  return (
    <AnimatePresence>
      {open && (
        <m.div
          className={styles.overlay}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: 0.14 } }}
          exit={{ opacity: 0, transition: { duration: 0.12 } }}
          onClick={onClose}
        >
          <m.div
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-label="Vocabulary SRS Flashcards"
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SMOOTH }}
            exit={{ opacity: 0, y: 8, scale: 0.97, transition: TWEEN_EXIT }}
            onClick={(e) => e.stopPropagation()}
          >
            <header className={styles.header}>
              <div className={styles.titleGroup}>
                <Layers size={15} />
                <span>Flashcard Review (0 Token)</span>
                {!isComplete && (
                  <span className={styles.progressBadge}>
                    {index + 1} / {cards.length}
                  </span>
                )}
              </div>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={onClose}
                aria-label="Close Flashcards"
              >
                <X size={16} />
              </button>
            </header>

            {isComplete ? (
              <div className={styles.doneState}>
                <CheckCircle2 size={38} style={{ color: '#10b981' }} />
                <h3 style={{ margin: 0, fontSize: 18 }}>All caught up!</h3>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--chrome-fg-muted)' }}>
                  {reviewedCount > 0
                    ? `You reviewed ${reviewedCount} ${reviewedCount === 1 ? 'card' : 'cards'} using local spaced repetition.`
                    : 'No flashcards due in this selection right now.'}
                </p>
                <button
                  type="button"
                  className={styles.flipBtn}
                  style={{ width: 160, marginTop: 10 }}
                  onClick={onClose}
                >
                  Done
                </button>
              </div>
            ) : currentCard ? (
              <>
                <div className={styles.cardArea} onClick={() => setFlipped((f) => !f)}>
                  <h3 className={styles.term}>{currentCard.selectedText}</h3>
                  {currentCard.contextText && (
                    <p className={styles.contextQuote}>
                      {renderHighlightedContext(
                        currentCard.contextText,
                        currentCard.selectedText,
                      )}
                    </p>
                  )}
                  <div className={styles.meta}>
                    {currentCard.bookTitle}
                    {currentCard.chapterLabel ? ` · ${currentCard.chapterLabel}` : ''}
                  </div>

                  {flipped ? (
                    <div
                      className={styles.answerBox}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {currentCard.responseText}
                      {onJumpToBook && currentCard.anchor && (
                        <div style={{ marginTop: 10 }}>
                          <button
                            type="button"
                            className={styles.jumpLink}
                            onClick={() => {
                              onJumpToBook(currentCard);
                              onClose();
                            }}
                          >
                            Jump to Book Context <ArrowUpRight size={13} />
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <span className={styles.meta} style={{ opacity: 0.72 }}>
                      Click card or press Space to reveal meaning
                    </span>
                  )}
                </div>

                <footer className={styles.footer}>
                  {!flipped ? (
                    <button
                      type="button"
                      className={styles.flipBtn}
                      onClick={() => setFlipped(true)}
                    >
                      Show Answer (Space)
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={`${styles.rateBtn} ${styles.againBtn}`}
                        disabled={busy}
                        onClick={() => void submitRating('again')}
                      >
                        <span>1 · Again</span>
                        <span className={styles.rateHint}>10 min</span>
                      </button>
                      <button
                        type="button"
                        className={`${styles.rateBtn} ${styles.goodBtn}`}
                        disabled={busy}
                        onClick={() => void submitRating('good')}
                      >
                        <span>2 · Good</span>
                        <span className={styles.rateHint}>
                          {(currentCard.srsRepetitions ?? 0) === 0
                            ? '1 day'
                            : (currentCard.srsRepetitions ?? 0) === 1
                              ? '3 days'
                              : `${Math.round(Math.max(3, currentCard.srsIntervalDays ?? 3) * (currentCard.srsEaseFactor ?? 2.5))}d`}
                        </span>
                      </button>
                      <button
                        type="button"
                        className={`${styles.rateBtn} ${styles.easyBtn}`}
                        disabled={busy}
                        onClick={() => void submitRating('easy')}
                      >
                        <span>3 · Easy</span>
                        <span className={styles.rateHint}>
                          {(currentCard.srsRepetitions ?? 0) === 0
                            ? '4 days'
                            : (currentCard.srsRepetitions ?? 0) === 1
                              ? '7 days'
                              : 'Longer'}
                        </span>
                      </button>
                    </>
                  )}
                </footer>
              </>
            ) : null}
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
}
