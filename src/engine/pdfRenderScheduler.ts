/**
 * Priority-based bounded-concurrency render scheduler for PDF pages.
 * - Limits simultaneous pdf.js page renders to `maxConcurrent` (default 2) so fast
 *   scrolling never saturates the Web Worker or main thread.
 * - Always picks the queued page closest to the user's current viewport center (`currentPage`).
 * - Drops queued pages that scrolled back out of the active viewport neighborhood before
 *   their render even starts.
 */
export class PdfRenderScheduler {
  private readonly maxConcurrent: number;
  private readonly pending = new Map<number, boolean>(); // pageNumber -> force
  private readonly inFlight = new Set<number>();
  private currentPage = 1;
  private runner: ((pageNumber: number, force: boolean) => Promise<void>) | null = null;
  private destroyed = false;

  constructor(maxConcurrent = 2) {
    this.maxConcurrent = Math.max(1, maxConcurrent);
  }

  setRunner(fn: (pageNumber: number, force: boolean) => Promise<void>): void {
    this.runner = fn;
  }

  setCurrentPage(pageNumber: number): void {
    this.currentPage = Math.max(1, pageNumber);
  }

  enqueue(pageNumber: number, force = false): void {
    if (this.destroyed) return;
    if (this.inFlight.has(pageNumber) && !force) return;
    const prevForce = this.pending.get(pageNumber) ?? false;
    this.pending.set(pageNumber, prevForce || force);
    this.pump();
  }

  /**
   * Removes pages that left the visible viewport neighborhood before their render started.
   */
  pruneNotIn(visiblePages: ReadonlySet<number>): void {
    for (const pageNumber of Array.from(this.pending.keys())) {
      if (!visiblePages.has(pageNumber) && pageNumber !== this.currentPage) {
        this.pending.delete(pageNumber);
      }
    }
  }

  clear(): void {
    this.pending.clear();
  }

  destroy(): void {
    this.destroyed = true;
    this.pending.clear();
    this.inFlight.clear();
    this.runner = null;
  }

  get activeCount(): number {
    return this.inFlight.size;
  }

  get queuedCount(): number {
    return this.pending.size;
  }

  private pickNextPage(): [number, boolean] | null {
    let bestPage: number | null = null;
    let bestDist = Infinity;
    for (const page of this.pending.keys()) {
      if (this.inFlight.has(page)) continue;
      const dist = Math.abs(page - this.currentPage);
      if (dist < bestDist || (dist === bestDist && (bestPage === null || page < bestPage))) {
        bestDist = dist;
        bestPage = page;
      }
    }
    if (bestPage === null) return null;
    const force = this.pending.get(bestPage) ?? false;
    this.pending.delete(bestPage);
    return [bestPage, force];
  }

  private pump(): void {
    if (this.destroyed || !this.runner) return;
    while (this.inFlight.size < this.maxConcurrent) {
      const next = this.pickNextPage();
      if (!next) break;
      const [pageNumber, force] = next;
      this.inFlight.add(pageNumber);
      const run = this.runner;
      void run(pageNumber, force).finally(() => {
        this.inFlight.delete(pageNumber);
        if (!this.destroyed) {
          this.pump();
        }
      });
    }
  }
}
