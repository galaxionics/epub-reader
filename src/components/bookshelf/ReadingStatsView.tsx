import { useCallback, useEffect, useMemo, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { Award, BookCheck, Clock, Flame, Target } from 'lucide-react';
import { ipc } from '../../types/ipc';
import type { BookRecord, ReadingStatsSummary } from '../../types/library';
import { formatLocalDateKey, formatReadingDuration } from '../../engine/useReadingTimer';
import { DefaultCover } from './DefaultCover';
import styles from './ReadingStatsView.module.css';

const GOAL_PRESETS_MIN = [15, 30, 45, 60, 90] as const;

interface ReadingStatsViewProps {
  books: BookRecord[];
  dailyGoalMinutes: number;
  onChangeDailyGoal: (minutes: number) => void;
  onOpenBook: (book: BookRecord) => void;
}

interface HeatmapCell {
  date: string;
  seconds: number;
  level: 0 | 1 | 2 | 3 | 4;
  col: number;
  row: number;
}

function buildHeatmapCells(
  dailyMap: Map<string, number>,
  goalSeconds: number,
  today = new Date(),
): HeatmapCell[] {
  const cells: HeatmapCell[] = [];
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  // Align 52-week grid so column 51 ends on today's week
  const totalDays = 52 * 7 + end.getDay() + 1;
  const start = new Date(end);
  start.setDate(end.getDate() - (totalDays - 1));

  for (let i = 0; i < totalDays; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const key = formatLocalDateKey(d);
    const sec = dailyMap.get(key) ?? 0;
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (sec > 0) {
      const ratio = goalSeconds > 0 ? sec / goalSeconds : sec / 1800;
      if (ratio >= 1.25) level = 4;
      else if (ratio >= 0.8) level = 3;
      else if (ratio >= 0.35) level = 2;
      else level = 1;
    }
    cells.push({
      date: key,
      seconds: sec,
      level,
      col: Math.floor(i / 7),
      row: i % 7,
    });
  }
  return cells;
}

export function ReadingStatsView({
  books,
  dailyGoalMinutes,
  onChangeDailyGoal,
  onOpenBook,
}: ReadingStatsViewProps) {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const [stats, setStats] = useState<ReadingStatsSummary | null>(null);
  const [hoveredCell, setHoveredCell] = useState<HeatmapCell | null>(null);

  const loadStats = useCallback(async () => {
    if (!isTauri) return;
    try {
      const summary = await ipc.getReadingStats(formatLocalDateKey());
      setStats(summary);
    } catch (err) {
      console.warn('[ReadingStatsView] Failed to load reading stats:', err);
    }
  }, [isTauri]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const bookById = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);
  const dailyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of stats?.dailyPoints ?? []) {
      map.set(p.date, p.secondsRead);
    }
    return map;
  }, [stats]);

  const goalSec = Math.max(300, dailyGoalMinutes * 60);
  const todaySec = stats?.todaySeconds ?? 0;
  const goalPct = Math.min(100, Math.round((todaySec / goalSec) * 100));
  const ringCircumference = 2 * Math.PI * 22;
  const ringOffset = ringCircumference * (1 - goalPct / 100);

  const heatmapCells = useMemo(() => buildHeatmapCells(dailyMap, goalSec), [dailyMap, goalSec]);
  const numCols = useMemo(
    () => (heatmapCells.length > 0 ? heatmapCells[heatmapCells.length - 1].col + 1 : 53),
    [heatmapCells],
  );

  const last14Days = useMemo(() => {
    const out: Array<{ date: string; shortLabel: string; seconds: number }> = [];
    const today = new Date();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
      const key = formatLocalDateKey(d);
      out.push({
        date: key,
        shortLabel: `${d.getMonth() + 1}/${d.getDate()}`,
        seconds: dailyMap.get(key) ?? 0,
      });
    }
    return out;
  }, [dailyMap]);

  const maxBarSec = Math.max(goalSec, ...last14Days.map((d) => d.seconds), 60);

  return (
    <section className={styles.wrap} aria-label="Reading Activity & Statistics">
      {/* Top 4 KPI Cards */}
      <div className={styles.kpiGrid}>
        <div className={styles.kpiCard}>
          <div className={styles.ringWrap}>
            <svg width="54" height="54" viewBox="0 0 54 54" aria-hidden="true">
              <circle
                cx="27"
                cy="27"
                r="22"
                fill="none"
                stroke="var(--chrome-hover)"
                strokeWidth="5"
              />
              <circle
                cx="27"
                cy="27"
                r="22"
                fill="none"
                stroke="var(--chrome-accent)"
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                transform="rotate(-90 27 27)"
                className={styles.ringProgress}
              />
            </svg>
            <span className={styles.ringPct}>{goalPct}%</span>
          </div>
          <div className={styles.kpiBody}>
            <span className={styles.kpiLabel}>
              <Target size={12} /> Today&apos;s Goal
            </span>
            <strong className={styles.kpiValue}>{formatReadingDuration(todaySec)}</strong>
            <div className={styles.goalChips}>
              {GOAL_PRESETS_MIN.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`${styles.goalChip} ${
                    dailyGoalMinutes === m ? styles.goalChipActive : ''
                  }`}
                  onClick={() => onChangeDailyGoal(m)}
                >
                  {m}m
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className={styles.kpiCard}>
          <div className={styles.kpiIconBox}>
            <Flame size={20} />
          </div>
          <div className={styles.kpiBody}>
            <span className={styles.kpiLabel}>Reading Streak</span>
            <strong className={styles.kpiValue}>
              {stats?.currentStreakDays ?? 0}{' '}
              <span className={styles.kpiUnit}>
                {(stats?.currentStreakDays ?? 0) === 1 ? 'day' : 'days'}
              </span>
            </strong>
            <span className={styles.kpiSub}>
              <Award size={11} /> Best: {stats?.longestStreakDays ?? 0} days
            </span>
          </div>
        </div>

        <div className={styles.kpiCard}>
          <div className={styles.kpiIconBox}>
            <Clock size={20} />
          </div>
          <div className={styles.kpiBody}>
            <span className={styles.kpiLabel}>Total Focus Time</span>
            <strong className={styles.kpiValue}>
              {formatReadingDuration(stats?.totalSeconds ?? 0)}
            </strong>
            <span className={styles.kpiSub}>
              Across {stats?.activeDaysCount ?? 0} active reading days
            </span>
          </div>
        </div>

        <div className={styles.kpiCard}>
          <div className={styles.kpiIconBox}>
            <BookCheck size={20} />
          </div>
          <div className={styles.kpiBody}>
            <span className={styles.kpiLabel}>Books Finished</span>
            <strong className={styles.kpiValue}>
              {stats?.finishedBooksCount ?? 0}
              <span className={styles.kpiUnit}> / {stats?.totalBooksCount ?? books.length}</span>
            </strong>
            <span className={styles.kpiSub}>100% local SQLite tracking</span>
          </div>
        </div>
      </div>

      {/* 52-Week SVG Activity Heatmap */}
      <div className={styles.panel}>
        <div className={styles.panelHeader}>
          <div>
            <h3 className={styles.panelTitle}>52-Week Reading Activity</h3>
            <p className={styles.panelSub}>
              {hoveredCell
                ? `${hoveredCell.date} · ${formatReadingDuration(hoveredCell.seconds)}`
                : 'Hover any day to inspect focused reading time (idle time auto-paused after 2 min)'}
            </p>
          </div>
          <div className={styles.legend}>
            <span>Less</span>
            {([0, 1, 2, 3, 4] as const).map((lvl) => (
              <span key={lvl} className={`${styles.legendCell} ${styles[`level${lvl}`]}`} />
            ))}
            <span>More</span>
          </div>
        </div>

        <div className={styles.heatmapScroll}>
          <svg
            className={styles.heatmapSvg}
            viewBox={`0 0 ${numCols * 15} ${7 * 15}`}
            role="img"
            aria-label="52-week reading heatmap"
          >
            {heatmapCells.map((cell) => (
              <rect
                key={cell.date}
                x={cell.col * 15}
                y={cell.row * 15}
                width="11.5"
                height="11.5"
                rx="2.6"
                className={`${styles.heatRect} ${styles[`level${cell.level}`]}`}
                onMouseEnter={() => setHoveredCell(cell)}
                onMouseLeave={() => setHoveredCell(null)}
              />
            ))}
          </svg>
        </div>
      </div>

      {/* Bottom 2-Column Row: Last 14 Days + Top Books Leaderboard */}
      <div className={styles.bottomGrid}>
        <div className={styles.panel}>
          <div className={styles.panelHeader}>
            <div>
              <h3 className={styles.panelTitle}>Last 14 Days</h3>
              <p className={styles.panelSub}>Daily focus minutes vs {dailyGoalMinutes}m goal</p>
            </div>
          </div>
          <div className={styles.barChart}>
            {last14Days.map((day) => {
              const heightPct = Math.max(4, Math.round((day.seconds / maxBarSec) * 100));
              const metGoal = day.seconds >= goalSec;
              return (
                <div
                  key={day.date}
                  className={styles.barCol}
                  title={`${day.date}: ${formatReadingDuration(day.seconds)}`}
                >
                  <div className={styles.barTrack}>
                    <div
                      className={`${styles.barFill} ${metGoal ? styles.barFillGoal : ''}`}
                      style={{ height: day.seconds > 0 ? `${heightPct}%` : '2px' }}
                    />
                  </div>
                  <span className={styles.barLabel}>{day.shortLabel}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className={styles.panel}>
          <div className={styles.panelHeader}>
            <div>
              <h3 className={styles.panelTitle}>Most Read Books</h3>
              <p className={styles.panelSub}>Click any book to resume right where you left off</p>
            </div>
          </div>
          {!stats || stats.topBooks.length === 0 ? (
            <div className={styles.emptyRank}>
              Open any book and read for a minute to start building your local reading timeline.
            </div>
          ) : (
            <div className={styles.rankList}>
              {stats.topBooks.map((item, idx) => {
                const fullBook = bookById.get(item.bookId);
                const coverSrc =
                  item.coverPath && isTauri ? convertFileSrc(item.coverPath) : null;
                const pct = Math.round(Math.max(0, Math.min(1, item.progress)) * 100);
                return (
                  <button
                    key={item.bookId}
                    type="button"
                    className={styles.rankRow}
                    disabled={!fullBook || fullBook.status === 'missing'}
                    onClick={() => fullBook && onOpenBook(fullBook)}
                  >
                    <span className={styles.rankNum}>{idx + 1}</span>
                    <div className={styles.rankCover}>
                      {coverSrc ? (
                        <img src={coverSrc} alt="" className={styles.rankCoverImg} />
                      ) : (
                        <DefaultCover
                          title={item.title}
                          author={item.author}
                          format={item.format}
                        />
                      )}
                    </div>
                    <div className={styles.rankInfo}>
                      <span className={styles.rankTitle}>{item.title}</span>
                      <span className={styles.rankMeta}>
                        {item.author || 'Unknown Author'} · {pct}%
                      </span>
                    </div>
                    <span className={styles.rankTime}>
                      {formatReadingDuration(item.totalReadingSeconds)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
