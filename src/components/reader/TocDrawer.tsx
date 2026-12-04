import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { Search, X } from 'lucide-react';
import type { BookFormat } from '../../types/library';
import type { TocItem } from '../../types/reader';
import { SPRING_SMOOTH, SPRING_SNAPPY, TWEEN_EXIT, TWEEN_FADE } from '../../styles/motion';
import { PdfThumbnailGrid, type ThumbnailRenderFn } from './PdfThumbnailGrid';
import styles from './TocDrawer.module.css';

type DrawerTab = 'contents' | 'thumbnails';

interface TocDrawerProps {
  open: boolean;
  bookFormat?: BookFormat;
  items: TocItem[];
  activeHref: string | null;
  totalPages?: number;
  currentPage?: number;
  pageLabels?: string[] | null;
  onRenderThumbnail?: ThumbnailRenderFn;
  onSelect: (href: string) => void;
  onSelectPage?: (pageNumber: number) => void;
  onClose: () => void;
}

function stripFragment(href: string): string {
  return href.split('#')[0];
}

function isHrefActive(itemHref: string, activeHref: string | null): boolean {
  if (!itemHref || !activeHref) return false;
  if (itemHref === activeHref) return true;
  return !itemHref.includes('#') && stripFragment(itemHref) === stripFragment(activeHref);
}

/**
 * Pure recursive TOC search filter that retains matching items and their ancestor branches.
 */
export function filterTocTree(items: TocItem[], query: string): TocItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;

  const result: TocItem[] = [];
  for (const item of items) {
    const labelMatches = item.label.toLowerCase().includes(q);
    const filteredChildren = filterTocTree(item.subitems, q);
    if (labelMatches || filteredChildren.length > 0) {
      result.push({
        ...item,
        subitems: labelMatches && filteredChildren.length === 0 ? item.subitems : filteredChildren,
      });
    }
  }
  return result;
}

function TocBranch({
  items,
  activeHref,
  depth,
  onSelect,
}: {
  items: TocItem[];
  activeHref: string | null;
  depth: number;
  onSelect: (href: string) => void;
}) {
  return (
    <ul className={styles.list}>
      {items.map((item) => {
        const active = isHrefActive(item.href, activeHref);
        return (
          <li key={item.id}>
            <button
              type="button"
              className={`${styles.itemBtn} ${active ? styles.itemActive : ''}`}
              data-toc-active={active ? 'true' : undefined}
              style={{ paddingLeft: `${14 + Math.min(depth, 4) * 16}px` }}
              disabled={!item.href}
              onClick={() => item.href && onSelect(item.href)}
            >
              {item.label}
            </button>
            {item.subitems.length > 0 && (
              <TocBranch
                items={item.subitems}
                activeHref={activeHref}
                depth={depth + 1}
                onSelect={onSelect}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function TocDrawer({
  open,
  bookFormat = 'epub',
  items,
  activeHref,
  totalPages = 0,
  currentPage = 1,
  pageLabels = null,
  onRenderThumbnail,
  onSelect,
  onSelectPage,
  onClose,
}: TocDrawerProps) {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState<DrawerTab>('contents');

  const supportsThumbnails =
    bookFormat === 'pdf' && totalPages > 0 && Boolean(onRenderThumbnail && onSelectPage);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    if (supportsThumbnails && items.length === 0) {
      setActiveTab('thumbnails');
    } else if (!supportsThumbnails) {
      setActiveTab('contents');
    }
  }, [open, supportsThumbnails, items.length]);

  const filteredItems = useMemo(() => filterTocTree(items, query), [items, query]);

  useEffect(() => {
    if (!open || activeTab !== 'contents' || query || !bodyRef.current) return;
    const raf = requestAnimationFrame(() => {
      const activeEl = bodyRef.current?.querySelector<HTMLElement>('[data-toc-active="true"]');
      activeEl?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(raf);
  }, [open, activeTab, activeHref, query]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <m.div
            key="toc-backdrop"
            className={styles.backdrop}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: TWEEN_FADE }}
            exit={{ opacity: 0, transition: TWEEN_EXIT }}
            onClick={onClose}
            aria-hidden="true"
          />
          <m.aside
            key="toc-drawer"
            className={styles.drawer}
            role="dialog"
            aria-label={activeTab === 'thumbnails' ? 'Page Thumbnails' : 'Table of Contents'}
            initial={{ opacity: 0, x: -24, scale: 0.985 }}
            animate={{ opacity: 1, x: 0, scale: 1, transition: SPRING_SMOOTH }}
            exit={{ opacity: 0, x: -18, scale: 0.985, transition: TWEEN_EXIT }}
          >
            <div className={styles.header}>
              <h2 className={styles.heading}>
                {activeTab === 'thumbnails' ? 'Pages' : 'Contents'}
              </h2>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={onClose}
                aria-label="Close Table of Contents"
              >
                <X size={15} />
              </button>
            </div>

            {supportsThumbnails && (
              <div className={styles.tabSwitchWrap}>
                <div className={styles.tabTrack} role="tablist" aria-label="Sidebar view">
                  {(['contents', 'thumbnails'] as const).map((tab) => {
                    const active = activeTab === tab;
                    return (
                      <button
                        key={tab}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={`${styles.tabBtn} ${active ? styles.tabBtnActive : ''}`}
                        onClick={() => setActiveTab(tab)}
                      >
                        {active && (
                          <m.span
                            layoutId="toc-mode-pill"
                            className={styles.tabPill}
                            transition={SPRING_SNAPPY}
                          />
                        )}
                        <span className={styles.tabLabel}>
                          {tab === 'contents' ? 'Contents' : 'Thumbnails'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {activeTab === 'contents' && items.length > 0 && (
              <div className={styles.searchBar}>
                <Search size={13} className={styles.searchIcon} aria-hidden="true" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && query) {
                      e.preventDefault();
                      e.stopPropagation();
                      setQuery('');
                    }
                  }}
                  placeholder="Filter chapters..."
                  aria-label="Filter table of contents"
                  className={styles.searchInput}
                />
                {query && (
                  <button
                    type="button"
                    className={styles.searchClear}
                    onClick={() => setQuery('')}
                    aria-label="Clear filter"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            )}

            <div className={styles.divider} aria-hidden="true" />

            <div ref={bodyRef} className={styles.body}>
              {activeTab === 'thumbnails' &&
              supportsThumbnails &&
              onRenderThumbnail &&
              onSelectPage ? (
                <PdfThumbnailGrid
                  totalPages={totalPages}
                  currentPage={currentPage}
                  pageLabels={pageLabels}
                  onRenderThumbnail={onRenderThumbnail}
                  onSelectPage={onSelectPage}
                />
              ) : items.length === 0 ? (
                <p className={styles.empty}>This book has no table of contents entries.</p>
              ) : filteredItems.length === 0 ? (
                <p className={styles.empty}>No chapters match &ldquo;{query}&rdquo;.</p>
              ) : (
                <TocBranch
                  items={filteredItems}
                  activeHref={activeHref}
                  depth={0}
                  onSelect={onSelect}
                />
              )}
            </div>
          </m.aside>
        </>
      )}
    </AnimatePresence>
  );
}
