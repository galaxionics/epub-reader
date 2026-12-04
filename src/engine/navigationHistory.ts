/**
 * Bounded browser-style reading jump history stack (Alt+Left / Alt+Right & mouse side buttons).
 * Deduplicates consecutive nearby entries so micro-scrolls never pollute jump history.
 */
export class NavigationHistory<T> {
  private backStack: T[] = [];
  private forwardStack: T[] = [];
  private readonly maxEntries: number;
  private readonly isSame: (a: T, b: T) => boolean;

  constructor(isSame: (a: T, b: T) => boolean, maxEntries = 50) {
    this.isSame = isSame;
    this.maxEntries = Math.max(1, maxEntries);
  }

  get canGoBack(): boolean {
    return this.backStack.length > 0;
  }

  get canGoForward(): boolean {
    return this.forwardStack.length > 0;
  }

  get backCount(): number {
    return this.backStack.length;
  }

  get forwardCount(): number {
    return this.forwardStack.length;
  }

  peekBack(): T | null {
    return this.backStack.length > 0 ? this.backStack[this.backStack.length - 1] : null;
  }

  /**
   * Record the origin location before executing a jump to a new destination.
   */
  push(origin: T): void {
    const top = this.peekBack();
    if (top !== null && this.isSame(top, origin)) {
      return;
    }
    this.backStack.push(origin);
    if (this.backStack.length > this.maxEntries) {
      this.backStack.shift();
    }
    this.forwardStack = [];
  }

  /**
   * Navigate one step back, pushing `current` onto the forward stack.
   */
  goBack(current: T): T | null {
    const target = this.backStack.pop();
    if (target === undefined) return null;
    const fwdTop =
      this.forwardStack.length > 0 ? this.forwardStack[this.forwardStack.length - 1] : null;
    if (fwdTop === null || !this.isSame(fwdTop, current)) {
      this.forwardStack.push(current);
      if (this.forwardStack.length > this.maxEntries) {
        this.forwardStack.shift();
      }
    }
    return target;
  }

  /**
   * Navigate one step forward, pushing `current` onto the back stack.
   */
  goForward(current: T): T | null {
    const target = this.forwardStack.pop();
    if (target === undefined) return null;
    const backTop = this.peekBack();
    if (backTop === null || !this.isSame(backTop, current)) {
      this.backStack.push(current);
      if (this.backStack.length > this.maxEntries) {
        this.backStack.shift();
      }
    }
    return target;
  }

  clear(): void {
    this.backStack = [];
    this.forwardStack = [];
  }
}

export interface PdfHistoryEntry {
  page: number;
  yRatio: number;
}

export function isSamePdfHistoryEntry(a: PdfHistoryEntry, b: PdfHistoryEntry): boolean {
  return a.page === b.page && Math.abs(a.yRatio - b.yRatio) < 0.08;
}

/**
 * Resolves a user-typed page input against both PDF printed page labels (e.g. `iv`, `1`)
 * and 1-based physical page numbers (`1..numPages`).
 */
export function resolvePdfPageInput(
  rawInput: string,
  numPages: number,
  pageLabels: string[] | null = null,
): number | null {
  const trimmed = rawInput.trim();
  if (!trimmed || numPages < 1) return null;

  // 1. Exact match against printed page labels if available (case-insensitive)
  if (pageLabels && pageLabels.length === numPages) {
    const lower = trimmed.toLowerCase();
    const labelIndex = pageLabels.findIndex((lbl) => lbl.trim().toLowerCase() === lower);
    if (labelIndex !== -1) {
      return labelIndex + 1;
    }
  }

  // 2. Fallback to 1-based physical page number
  if (/^\d+$/.test(trimmed)) {
    const n = Number.parseInt(trimmed, 10);
    if (n >= 1 && n <= numPages) {
      return n;
    }
  }

  return null;
}
