import { useCallback, useEffect, useRef } from 'react';
import { ipc } from '../types/ipc';
import { useLibraryStore } from '../stores/useLibraryStore';

export const READING_IDLE_TIMEOUT_MS = 120_000; // Pause counting after 2 min without interaction
export const READING_FLUSH_INTERVAL_SEC = 30;

/**
 * Formats a Date into local `YYYY-MM-DD` for timezone-accurate daily reading logs.
 */
export function formatLocalDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface ReadingTimerTickInput {
  nowMs: number;
  lastActivityMs: number;
  isVisible: boolean;
  isFocused: boolean;
  idleTimeoutMs?: number;
}

/**
 * Pure predicate deciding whether the current 1-second tick represents active reading.
 */
export function shouldCountReadingTick(input: ReadingTimerTickInput): boolean {
  if (!input.isVisible || !input.isFocused) return false;
  const timeout = input.idleTimeoutMs ?? READING_IDLE_TIMEOUT_MS;
  return input.nowMs - input.lastActivityMs <= timeout;
}

/**
 * Formats accumulated seconds into concise human-readable duration (e.g. `42m`, `2h 15m`).
 */
export function formatReadingDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  if (safe < 60) return safe > 0 ? '<1m' : '0m';
  const totalMin = Math.floor(safe / 60);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours <= 0) return `${totalMin}m`;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

/**
 * Idle-aware reading session timer for `ReaderPage`.
 * Only accumulates active reading time when the app is visible, focused, and the reader has
 * interacted within `120s`, flushing deltas to SQLite every `30s` and on blur/unmount.
 */
export function useReadingTimer(bookId: string, enabled: boolean): { markActivity: () => void } {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const updateBookReadingSeconds = useLibraryStore((s) => s.updateBookReadingSeconds);

  const pendingSecondsRef = useRef(0);
  const pendingDateRef = useRef(formatLocalDateKey());
  const sessionCountedRef = useRef(false);
  const lastActivityMsRef = useRef(Date.now());
  const bookIdRef = useRef(bookId);
  bookIdRef.current = bookId;

  const markActivity = useCallback(() => {
    lastActivityMsRef.current = Date.now();
  }, []);

  const flush = useCallback(() => {
    const delta = pendingSecondsRef.current;
    if (delta <= 0) return;
    const dateKey = pendingDateRef.current;
    const countSession = !sessionCountedRef.current;
    pendingSecondsRef.current = 0;
    sessionCountedRef.current = true;

    if (!isTauri) return;
    const targetBookId = bookIdRef.current;
    void ipc
      .recordReadingTime(targetBookId, dateKey, delta, countSession)
      .then((newTotal) => {
        updateBookReadingSeconds(targetBookId, newTotal);
      })
      .catch((err) => {
        // Put unsaved seconds back if DB write transiently failed
        pendingSecondsRef.current += delta;
        console.warn('[ReadingTimer] Failed to record reading time:', err);
      });
  }, [isTauri, updateBookReadingSeconds]);

  useEffect(() => {
    pendingSecondsRef.current = 0;
    pendingDateRef.current = formatLocalDateKey();
    sessionCountedRef.current = false;
    lastActivityMsRef.current = Date.now();
  }, [bookId]);

  useEffect(() => {
    if (!enabled) return;

    const onActivity = () => {
      lastActivityMsRef.current = Date.now();
    };
    const onBlur = () => {
      flush();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flush();
      } else {
        lastActivityMsRef.current = Date.now();
      }
    };

    window.addEventListener('keydown', onActivity, { passive: true });
    window.addEventListener('wheel', onActivity, { passive: true });
    window.addEventListener('pointerdown', onActivity, { passive: true });
    window.addEventListener('mousemove', onActivity, { passive: true });
    window.addEventListener('blur', onBlur);
    window.addEventListener('beforeunload', onBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);

    const interval = setInterval(() => {
      const now = Date.now();
      const active = shouldCountReadingTick({
        nowMs: now,
        lastActivityMs: lastActivityMsRef.current,
        isVisible: document.visibilityState === 'visible',
        isFocused: document.hasFocus(),
      });
      if (!active) return;

      const todayKey = formatLocalDateKey(new Date(now));
      if (todayKey !== pendingDateRef.current && pendingSecondsRef.current > 0) {
        flush();
      }
      pendingDateRef.current = todayKey;
      pendingSecondsRef.current += 1;

      if (pendingSecondsRef.current >= READING_FLUSH_INTERVAL_SEC) {
        flush();
      }
    }, 1000);

    return () => {
      clearInterval(interval);
      window.removeEventListener('keydown', onActivity);
      window.removeEventListener('wheel', onActivity);
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('mousemove', onActivity);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('beforeunload', onBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      flush();
    };
  }, [enabled, flush]);

  return { markActivity };
}
