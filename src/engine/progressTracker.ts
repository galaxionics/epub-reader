export interface ProgressSnapshot {
  bookId: string;
  cfi: string;
  progress: number;
  sectionIndex: number;
}

export type SaveProgressFn = (bookId: string, cfi: string, progress: number) => Promise<void>;

/**
 * Debounced reading progress persistence controller.
 * - Debounces intra-section scroll updates (default 500ms).
 * - Immediately flushes when crossing into a new section or when `flush()` is called
 *   (e.g. closing book, returning to bookshelf, or window unload).
 * - Skips redundant writes when (bookId, cfi, rounded progress) has not changed.
 */
export class ProgressTracker {
  private readonly saveFn: SaveProgressFn;
  private readonly debounceMs: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending: ProgressSnapshot | null = null;
  private lastSavedKey: string | null = null;
  private lastSectionIndex: number | null = null;
  private enabled = false;

  constructor(saveFn: SaveProgressFn, debounceMs = 500) {
    this.saveFn = saveFn;
    this.debounceMs = debounceMs;
  }

  /** Enable or pause persistence (paused during initial open/CFI restoration). */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clearTimer();
      this.pending = null;
    }
  }

  /** Reset state when switching to a different book. */
  reset(): void {
    this.clearTimer();
    this.pending = null;
    this.lastSavedKey = null;
    this.lastSectionIndex = null;
    this.enabled = false;
  }

  record(snapshot: ProgressSnapshot): void {
    if (!this.enabled) return;
    const cfi = snapshot.cfi.trim();
    if (!cfi) return;

    const clampedProgress = Number.isFinite(snapshot.progress)
      ? Math.max(0, Math.min(1, snapshot.progress))
      : 0;

    const normalized: ProgressSnapshot = {
      bookId: snapshot.bookId,
      cfi,
      progress: clampedProgress,
      sectionIndex: snapshot.sectionIndex,
    };

    const sectionChanged =
      this.lastSectionIndex !== null && this.lastSectionIndex !== normalized.sectionIndex;
    this.lastSectionIndex = normalized.sectionIndex;
    this.pending = normalized;

    if (sectionChanged) {
      void this.flush();
      return;
    }

    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.debounceMs);
  }

  async flush(): Promise<void> {
    this.clearTimer();
    const snapshot = this.pending;
    if (!snapshot) return;
    this.pending = null;

    const key = `${snapshot.bookId}|${snapshot.cfi}|${snapshot.progress.toFixed(5)}`;
    if (key === this.lastSavedKey) return;

    this.lastSavedKey = key;
    try {
      await this.saveFn(snapshot.bookId, snapshot.cfi, snapshot.progress);
    } catch (err) {
      // Allow retry if a transient save failed
      this.lastSavedKey = null;
      console.error('[ProgressTracker] Failed to save reading progress:', err);
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
