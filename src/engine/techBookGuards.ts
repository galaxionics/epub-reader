export const TABLE_SCROLL_WRAPPER_CLASS = 'reader-table-scroll';

export interface TechBookGuardReport {
  wrappedTables: number;
  guardedPreBlocks: number;
}

/**
 * Pure predicate deciding whether a table needs a horizontal scroll wrapper.
 */
export function shouldWrapTable(
  tableScrollWidth: number,
  containerClientWidth: number,
  tolerancePx = 1,
): boolean {
  if (!Number.isFinite(tableScrollWidth) || !Number.isFinite(containerClientWidth)) {
    return false;
  }
  if (containerClientWidth <= 0) return false;
  return tableScrollWidth > containerClientWidth + tolerancePx;
}

function isNestedTable(table: HTMLTableElement): boolean {
  let parent = table.parentElement;
  while (parent) {
    if (parent.tagName.toUpperCase() === 'TABLE') return true;
    parent = parent.parentElement;
  }
  return false;
}

/**
 * Runtime DOM layout safety guards for English technical books:
 * 1. `<pre>` code blocks preserve indentation (`white-space: pre`, NEVER forced wrap)
 *    and gain local `overflow-x: auto` when publisher CSS overrides it to `visible`.
 * 2. Wide top-level `<table>` elements that overflow the reading column are wrapped at
 *    runtime inside `<div class="reader-table-scroll">`, preventing whole-page horizontal
 *    overflow without mutating the on-disk `.epub` file.
 *
 * Safe to re-run idempotently on chapter load, font-scale changes, or window resize.
 */
export function applyTechBookGuards(doc: Document): TechBookGuardReport {
  if (!doc.body) {
    return { wrappedTables: 0, guardedPreBlocks: 0 };
  }

  const win = doc.defaultView;
  let guardedPreBlocks = 0;
  let wrappedTables = 0;

  // 1. Protect <pre> blocks against page-breaking overflow without wrapping lines
  const preBlocks = doc.body.querySelectorAll<HTMLPreElement>('pre');
  for (let i = 0; i < preBlocks.length; i++) {
    const pre = preBlocks[i];
    if (win) {
      const computed = win.getComputedStyle(pre);
      // Enforce local horizontal scrolling if publisher CSS declared overflow-x: visible
      if (computed.overflowX === 'visible') {
        pre.style.setProperty('overflow-x', 'auto', 'important');
        guardedPreBlocks++;
      }
      // Guard against fixed-width <pre> overflowing the reading column
      if (computed.maxWidth === 'none' || pre.scrollWidth > doc.body.clientWidth + 1) {
        pre.style.setProperty('max-width', '100%', 'important');
      }
    }
  }

  // 2. Wrap overflowing top-level <table> elements in `.reader-table-scroll`
  const tables = Array.from(doc.body.querySelectorAll<HTMLTableElement>('table'));
  for (const table of tables) {
    const parent = table.parentElement;
    if (!parent) continue;
    if (parent.classList.contains(TABLE_SCROLL_WRAPPER_CLASS)) continue;
    if (isNestedTable(table)) continue;

    const availableWidth = parent.clientWidth || doc.body.clientWidth;
    const tableWidth = Math.max(table.scrollWidth, table.offsetWidth);

    if (shouldWrapTable(tableWidth, availableWidth)) {
      const wrapper = doc.createElement('div');
      wrapper.className = TABLE_SCROLL_WRAPPER_CLASS;
      parent.insertBefore(wrapper, table);
      wrapper.appendChild(table);
      wrappedTables++;
    }
  }

  return { wrappedTables, guardedPreBlocks };
}
