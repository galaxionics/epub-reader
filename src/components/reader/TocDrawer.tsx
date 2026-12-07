import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  Bookmark,
  Check,
  Copy,
  Download,
  Highlighter,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { BookFormat } from '../../types/library';
import type { TocItem } from '../../types/reader';
import { getHighlightColorSpec, type AnnotationRecord } from '../../engine/annotations';
import { SPRING_SMOOTH, SPRING_SNAPPY, TWEEN_EXIT, TWEEN_FADE } from '../../styles/motion';
import { PdfThumbnailGrid, type ThumbnailRenderFn } from './PdfThumbnailGrid';
import styles from './TocDrawer.module.css';

type DrawerTab = 'contents' | 'thumbnails' | 'notes';
type NotesFilter = 'all' | 'highlight' | 'bookmark';

interface TocDrawerProps {
  open: boolean;
  bookFormat?: BookFormat;
  items: TocItem[];
  activeHref: string | null;
  totalPages?: number;
  currentPage?: number;
  pageLabels?: string[] | null;
  annotations?: AnnotationRecord[];
  onRenderThumbnail?: ThumbnailRenderFn;
  onSelect: (href: string) => void;
  onSelectPage?: (pageNumber: number) => void;
  onSelectAnnotation?: (annotation: AnnotationRecord) => void;
  onEditAnnotation?: (annotation: AnnotationRecord, rect: DOMRect) => void;
  onDeleteAnnotation?: (id: string) => void;
  onCopyAnnotationsMd?: () => Promise<boolean>;
  onExportAnnotationsMd?: () => Promise<void>;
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
  annotations = [],
  onRenderThumbnail,
  onSelect,
  onSelectPage,
  onSelectAnnotation,
  onEditAnnotation,
  onDeleteAnnotation,
  onCopyAnnotationsMd,
  onExportAnnotationsMd,
  onClose,
}: TocDrawerProps) {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState<DrawerTab>('contents');
  const [notesFilter, setNotesFilter] = useState<NotesFilter>('all');
  const [copiedMd, setCopiedMd] = useState(false);

  const supportsThumbnails =
    bookFormat === 'pdf' && totalPages > 0 && Boolean(onRenderThumbnail && onSelectPage);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setCopiedMd(false);
      return;
    }
    if (activeTab === 'thumbnails' && !supportsThumbnails) {
      setActiveTab('contents');
    } else if (supportsThumbnails && items.length === 0 && activeTab === 'contents') {
      setActiveTab('thumbnails');
    }
  }, [open, supportsThumbnails, items.length, activeTab]);

  const filteredItems = useMemo(() => filterTocTree(items, query), [items, query]);
  const filteredAnnotations = useMemo(() => {
    if (notesFilter === 'all') return annotations;
    return annotations.filter((a) => a.kind === notesFilter);
  }, [annotations, notesFilter]);

  useEffect(() => {
    if (!open || activeTab !== 'contents' || query || !bodyRef.current) return;
    const raf = requestAnimationFrame(() => {
      const activeEl = bodyRef.current?.querySelector<HTMLElement>('[data-toc-active="true"]');
      activeEl?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(raf);
  }, [open, activeTab, activeHref, query]);

  const tabs: Array<{ id: DrawerTab; label: string }> = supportsThumbnails
    ? [
        { id: 'contents', label: 'Contents' },
        { id: 'thumbnails', label: 'Pages' },
        { id: 'notes', label: annotations.length > 0 ? `Notes (${annotations.length})` : 'Notes' },
      ]
    : [
        { id: 'contents', label: 'Contents' },
        { id: 'notes', label: annotations.length > 0 ? `Notes (${annotations.length})` : 'Notes' },
      ];

  const headingTitle =
    activeTab === 'thumbnails'
      ? 'Pages'
      : activeTab === 'notes'
        ? 'Bookmarks & Notes'
        : 'Contents';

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
            aria-label={headingTitle}
            initial={{ opacity: 0, x: -24, scale: 0.985 }}
            animate={{ opacity: 1, x: 0, scale: 1, transition: SPRING_SMOOTH }}
            exit={{ opacity: 0, x: -18, scale: 0.985, transition: TWEEN_EXIT }}
          >
            <div className={styles.header}>
              <h2 className={styles.heading}>{headingTitle}</h2>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={onClose}
                aria-label="Close Table of Contents"
              >
                <X size={15} />
              </button>
            </div>

            <div className={styles.tabSwitchWrap}>
              <div className={styles.tabTrack} role="tablist" aria-label="Sidebar view">
                {tabs.map((tab) => {
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`${styles.tabBtn} ${active ? styles.tabBtnActive : ''}`}
                      onClick={() => setActiveTab(tab.id)}
                    >
                      {active && (
                        <m.span
                          layoutId="toc-mode-pill"
                          className={styles.tabPill}
                          transition={SPRING_SNAPPY}
                        />
                      )}
                      <span className={styles.tabLabel}>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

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

            {activeTab === 'notes' && (
              <div className={styles.notesToolbar}>
                <div className={styles.notesFilterRow} role="tablist" aria-label="Filter notes">
                  {(['all', 'highlight', 'bookmark'] as NotesFilter[]).map((f) => (
                    <button
                      key={f}
                      type="button"
                      role="tab"
                      aria-selected={notesFilter === f}
                      className={`${styles.filterPill} ${
                        notesFilter === f ? styles.filterPillActive : ''
                      }`}
                      onClick={() => setNotesFilter(f)}
                    >
                      {f === 'all' ? 'All' : f === 'highlight' ? 'Highlights' : 'Bookmarks'}
                    </button>
                  ))}
                </div>

                {annotations.length > 0 && (onCopyAnnotationsMd || onExportAnnotationsMd) && (
                  <div className={styles.exportRow}>
                    {onCopyAnnotationsMd && (
                      <button
                        type="button"
                        className={styles.exportBtn}
                        onClick={() => {
                          void onCopyAnnotationsMd().then((ok) => {
                            if (ok) {
                              setCopiedMd(true);
                              setTimeout(() => setCopiedMd(false), 1400);
                            }
                          });
                        }}
                      >
                        {copiedMd ? <Check size={12} /> : <Copy size={12} />}
                        <span>{copiedMd ? 'Copied MD' : 'Copy MD'}</span>
                      </button>
                    )}
                    {onExportAnnotationsMd && (
                      <button
                        type="button"
                        className={styles.exportBtn}
                        onClick={() => void onExportAnnotationsMd()}
                      >
                        <Download size={12} />
                        <span>Export .md</span>
                      </button>
                    )}
                  </div>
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
              ) : activeTab === 'notes' ? (
                filteredAnnotations.length === 0 ? (
                  <p className={styles.empty}>
                    {annotations.length === 0
                      ? 'Select text to highlight or press Ctrl+D to add a bookmark.'
                      : 'No matching bookmarks or highlights.'}
                  </p>
                ) : (
                  <div className={styles.notesList}>
                    {filteredAnnotations.map((ann) => {
                      const isBookmark = ann.kind === 'bookmark';
                      const colorSpec = getHighlightColorSpec(ann.color);
                      const locText =
                        ann.chapterLabel ||
                        (bookFormat === 'pdf' && ann.pageNumber
                          ? `Page ${ann.pageNumber}`
                          : ann.pageNumber !== null
                            ? `Section ${ann.pageNumber + 1}`
                            : 'Bookmark');

                      return (
                        <div
                          key={ann.id}
                          className={styles.noteCard}
                          style={{
                            borderLeftColor: isBookmark
                              ? 'var(--chrome-accent)'
                              : colorSpec.accentBorder,
                          }}
                          onClick={() => onSelectAnnotation?.(ann)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onSelectAnnotation?.(ann);
                            }
                          }}
                        >
                          <div className={styles.noteCardTop}>
                            <span className={styles.noteLoc} title={locText}>
                              {isBookmark ? (
                                <Bookmark size={11} />
                              ) : (
                                <Highlighter size={11} style={{ color: colorSpec.accentBorder }} />
                              )}
                              <span>{locText}</span>
                            </span>
                            <div className={styles.noteActions}>
                              {!isBookmark && onEditAnnotation && (
                                <button
                                  type="button"
                                  className={styles.noteActionBtn}
                                  title="Edit note"
                                  aria-label="Edit note"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onEditAnnotation(
                                      ann,
                                      (e.currentTarget as HTMLElement).getBoundingClientRect(),
                                    );
                                  }}
                                >
                                  <Pencil size={11} />
                                </button>
                              )}
                              {onDeleteAnnotation && (
                                <button
                                  type="button"
                                  className={styles.noteActionBtn}
                                  title="Delete"
                                  aria-label="Delete"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeleteAnnotation(ann.id);
                                  }}
                                >
                                  <Trash2 size={11} />
                                </button>
                              )}
                            </div>
                          </div>

                          {ann.quote && <p className={styles.noteQuote}>{ann.quote}</p>}
                          {ann.note && <p className={styles.noteText}>{ann.note}</p>}
                        </div>
                      );
                    })}
                  </div>
                )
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
