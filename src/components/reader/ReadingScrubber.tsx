import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { ChevronLeft, ChevronRight, Clock, RotateCcw } from 'lucide-react';
import type { ChapterTick } from '../../types/reader';
import { SPRING_SMOOTH, SPRING_SNAPPY, TWEEN_EXIT } from '../../styles/motion';
import styles from './ReadingScrubber.module.css';

interface ReadingScrubberProps {
  visible: boolean;
  fraction: number;
  chapterTitle: string | null;
  pageLabel?: string | null;
  sectionTimeLeftMin?: number | null;
  bookTimeLeftMin?: number | null;
  ticks: ChapterTick[];
  canReturnFromScrub?: boolean;
  returnFraction?: number | null;
  hasPrev?: boolean;
  hasNext?: boolean;
  prevTitle?: string;
  nextTitle?: string;
  onPrev?: () => void;
  onNext?: () => void;
  onScrubCommit: (fraction: number) => void;
  onReturnFromScrub?: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

export function resolveChapterLabelAtFraction(
  ticks: readonly ChapterTick[],
  fraction: number,
  fallbackLabel: string | null,
): string {
  const clamped = Math.max(0, Math.min(1, fraction));
  if (ticks.length === 0) {
    return fallbackLabel || `${Math.round(clamped * 100)}%`;
  }
  let best = ticks[0];
  for (let i = 0; i < ticks.length; i++) {
    if (ticks[i].fraction <= clamped + 0.002) {
      best = ticks[i];
    } else {
      break;
    }
  }
  return best.label || fallbackLabel || `${Math.round(clamped * 100)}%`;
}

export function formatTimeLeftLabel(minutes: number | null | undefined): string | null {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return null;
  if (minutes < 0.6) return '<1 min left';
  const rounded = Math.round(minutes);
  if (rounded < 60) return `~${rounded} min left`;
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return m > 0 ? `~${h}h ${m}m left` : `~${h}h left`;
}

export const ReadingScrubber = memo(function ReadingScrubber({
  visible,
  fraction,
  chapterTitle,
  pageLabel,
  sectionTimeLeftMin,
  bookTimeLeftMin,
  ticks,
  canReturnFromScrub = false,
  returnFraction = null,
  hasPrev = false,
  hasNext = false,
  prevTitle = 'Previous',
  nextTitle = 'Next',
  onPrev,
  onNext,
  onScrubCommit,
  onReturnFromScrub,
  onMouseEnter,
  onMouseLeave,
}: ReadingScrubberProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const pointerInsideRef = useRef(false);
  const [draggingFraction, setDraggingFraction] = useState<number | null>(null);
  const [hoverFraction, setHoverFraction] = useState<number | null>(null);

  const clampedFraction = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  const displayFraction = draggingFraction ?? clampedFraction;
  const previewFraction = draggingFraction ?? hoverFraction;

  // Cap rendered tick marks to keep dense 200-section books crisp and uncluttered
  const visibleTicks = useMemo(() => {
    if (ticks.length <= 48) return ticks;
    const step = Math.ceil(ticks.length / 48);
    return ticks.filter((_, idx) => idx % step === 0);
  }, [ticks]);

  const computeFractionFromClientX = useCallback((clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const next = computeFractionFromClientX(e.clientX);
      setDraggingFraction(next);
    },
    [computeFractionFromClientX],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const frac = computeFractionFromClientX(e.clientX);
      if (draggingFraction !== null) {
        setDraggingFraction(frac);
      } else {
        setHoverFraction(frac);
      }
    },
    [computeFractionFromClientX, draggingFraction],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (draggingFraction === null) return;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      const committed = computeFractionFromClientX(e.clientX);
      setDraggingFraction(null);
      onScrubCommit(committed);
      if (!pointerInsideRef.current) {
        setHoverFraction(null);
        onMouseLeave();
      }
    },
    [computeFractionFromClientX, draggingFraction, onMouseLeave, onScrubCommit],
  );

  const timeLabel = formatTimeLeftLabel(sectionTimeLeftMin);
  const bookTimeLabel = formatTimeLeftLabel(bookTimeLeftMin);
  const previewLabel =
    previewFraction !== null
      ? resolveChapterLabelAtFraction(ticks, previewFraction, chapterTitle)
      : null;

  return (
    <AnimatePresence>
      {visible && (
        <m.div
          key="reading-scrubber"
          className={styles.scrubber}
          initial={{ opacity: 0, x: '-50%', y: 18, scale: 0.97 }}
          animate={{ opacity: 1, x: '-50%', y: 0, scale: 1, transition: SPRING_SMOOTH }}
          exit={{ opacity: 0, x: '-50%', y: 14, scale: 0.97, transition: TWEEN_EXIT }}
          onMouseEnter={() => {
            pointerInsideRef.current = true;
            onMouseEnter();
          }}
          onMouseLeave={() => {
            pointerInsideRef.current = false;
            if (draggingFraction === null) {
              setHoverFraction(null);
              onMouseLeave();
            }
          }}
        >
          <div className={styles.metaRow}>
            <span className={styles.chapterName} title={chapterTitle ?? undefined}>
              {chapterTitle || 'Reading Progress'}
            </span>
            <div className={styles.metaRight}>
              {timeLabel && (
                <span
                  className={styles.timeBadge}
                  title={bookTimeLabel ? `Whole book: ${bookTimeLabel}` : undefined}
                >
                  <Clock size={11} />
                  <span>{timeLabel}</span>
                </span>
              )}
              <span className={styles.pctBadge}>
                {pageLabel ? `${pageLabel} · ` : ''}
                {Math.round(displayFraction * 100)}%
              </span>
              {canReturnFromScrub && onReturnFromScrub && (
                <button
                  type="button"
                  className={styles.returnBtn}
                  onClick={onReturnFromScrub}
                  title="Return to position before scrubbing"
                >
                  <RotateCcw size={11} />
                  <span>
                    Back
                    {returnFraction !== null ? ` (${Math.round(returnFraction * 100)}%)` : ''}
                  </span>
                </button>
              )}
            </div>
          </div>

          <div className={styles.controlsRow}>
            {onPrev && (
              <button
                type="button"
                className={styles.stepBtn}
                disabled={!hasPrev}
                onClick={onPrev}
                title={prevTitle}
                aria-label={prevTitle}
              >
                <ChevronLeft size={15} />
              </button>
            )}

            <div
              ref={trackRef}
              className={styles.trackArea}
              role="slider"
              tabIndex={0}
              aria-label="Reading progress scrubber"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(displayFraction * 100)}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={() => {
                setDraggingFraction(null);
                if (!pointerInsideRef.current) {
                  setHoverFraction(null);
                  onMouseLeave();
                }
              }}
              onPointerLeave={() => {
                if (draggingFraction === null) setHoverFraction(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  onScrubCommit(Math.min(1, clampedFraction + 0.02));
                } else if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  onScrubCommit(Math.max(0, clampedFraction - 0.02));
                }
              }}
            >
              <AnimatePresence>
                {previewFraction !== null && previewLabel && (
                  <m.div
                    key="scrubber-tooltip"
                    className={styles.previewTooltip}
                    style={{
                      left: `${Math.max(8, Math.min(92, previewFraction * 100))}%`,
                    }}
                    initial={{ opacity: 0, x: '-50%', y: 4, scale: 0.94 }}
                    animate={{ opacity: 1, x: '-50%', y: 0, scale: 1, transition: SPRING_SNAPPY }}
                    exit={{ opacity: 0, x: '-50%', y: 3, scale: 0.96, transition: TWEEN_EXIT }}
                  >
                    <span className={styles.previewTitle}>{previewLabel}</span>
                    <span className={styles.previewPct}>{Math.round(previewFraction * 100)}%</span>
                  </m.div>
                )}
              </AnimatePresence>

              <div className={styles.rail}>
                <div
                  className={styles.railFill}
                  style={{ width: `${(displayFraction * 100).toFixed(2)}%` }}
                />
                {visibleTicks.map((tick, idx) => {
                  if (tick.fraction <= 0.005 || tick.fraction >= 0.995) return null;
                  return (
                    <span
                      key={`${idx}-${tick.fraction.toFixed(4)}`}
                      className={styles.tick}
                      style={{ left: `${(tick.fraction * 100).toFixed(2)}%` }}
                      aria-hidden="true"
                    />
                  );
                })}
              </div>

              <div
                className={`${styles.thumb} ${draggingFraction !== null ? styles.thumbDragging : ''}`}
                style={{ left: `${(displayFraction * 100).toFixed(2)}%` }}
              />
            </div>

            {onNext && (
              <button
                type="button"
                className={styles.stepBtn}
                disabled={!hasNext}
                onClick={onNext}
                title={nextTitle}
                aria-label={nextTitle}
              >
                <ChevronRight size={15} />
              </button>
            )}
          </div>
        </m.div>
      )}
    </AnimatePresence>
  );
});
