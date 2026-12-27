import { useEffect, useMemo, useRef, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { AnimatePresence, m } from 'motion/react';
import {
  Bookmark,
  Check,
  Columns2,
  Copy,
  Crop,
  Download,
  Highlighter,
  Languages,
  PanelLeft,
  PanelLeftClose,
  Pencil,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { ipc } from '../../types/ipc';
import type { BookFormat, GlobalAiLookupItem } from '../../types/library';
import type { TocItem } from '../../types/reader';
import { getHighlightColorSpec, type AnnotationRecord } from '../../engine/annotations';
import { useAiStore } from '../../stores/useAiStore';
import { SPRING_SMOOTH, SPRING_SNAPPY, TWEEN_EXIT, TWEEN_FADE } from '../../styles/motion';
import { PdfThumbnailGrid, type ThumbnailRenderFn } from './PdfThumbnailGrid';
import styles from './TocDrawer.module.css';

type DrawerTab = 'contents' | 'thumbnails' | 'notes' | 'vocab';
type NotesFilter = 'all' | 'highlight' | 'bookmark';
type DrawerVocabFilter = 'vocab' | 'all' | 'starred';

interface TocDrawerProps {
  open: boolean;
  docked?: boolean;
  canDock?: boolean;
  bookId?: string;
  bookFormat?: BookFormat;
  items: TocItem[];
  activeHref: string | null;
  totalPages?: number;
  currentPage?: number;
  pageLabels?: string[] | null;
  annotations?: AnnotationRecord[];
  onRenderThumbnail?: ThumbnailRenderFn;
  onSelect: (href: string) => void;
  onOpenInSplit?: (href: string) => void;
  onPreviewSnapshot?: (src: string, caption: string) => void;
  onSelectPage?: (pageNumber: number) => void;
  onSelectAnnotation?: (annotation: AnnotationRecord) => void;
  onSelectLookup?: (lookup: GlobalAiLookupItem) => void;
  onEditAnnotation?: (annotation: AnnotationRecord, rect: DOMRect) => void;
  onDeleteAnnotation?: (id: string) => void;
  onCopyAnnotationsMd?: () => Promise<boolean>;
  onExportAnnotationsMd?: () => Promise<void>;
  onToggleDocked?: () => void;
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
  onOpenInSplit,
}: {
  items: TocItem[];
  activeHref: string | null;
  depth: number;
  onSelect: (href: string) => void;
  onOpenInSplit?: (href: string) => void;
}) {
  return (
    <ul className={styles.list}>
      {items.map((item) => {
        const active = isHrefActive(item.href, activeHref);
        return (
          <li key={item.id}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <button
                type="button"
                className={`${styles.itemBtn} ${active ? styles.itemActive : ''}`}
                data-toc-active={active ? 'true' : undefined}
                style={{ paddingLeft: `${14 + Math.min(depth, 4) * 16}px`, flex: 1, minWidth: 0 }}
                disabled={!item.href}
                onClick={() => item.href && onSelect(item.href)}
              >
                {item.label}
              </button>
              {item.href && onOpenInSplit && (
                <button
                  type="button"
                  className={styles.noteActionBtn}
                  style={{ flexShrink: 0, marginRight: 6 }}
                  title="Open chapter in Split Reference Pane"
                  aria-label={`Open ${item.label} in Split Pane`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenInSplit(item.href);
                  }}
                >
                  <Columns2 size={12} />
                </button>
              )}
            </div>
            {item.subitems.length > 0 && (
              <TocBranch
                items={item.subitems}
                activeHref={activeHref}
                depth={depth + 1}
                onSelect={onSelect}
                onOpenInSplit={onOpenInSplit}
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
  docked = false,
  canDock = true,
  bookId,
  bookFormat = 'epub',
  items,
  activeHref,
  totalPages = 0,
  currentPage = 1,
  pageLabels = null,
  annotations = [],
  onRenderThumbnail,
  onSelect,
  onOpenInSplit,
  onPreviewSnapshot,
  onSelectPage,
  onSelectAnnotation,
  onSelectLookup,
  onEditAnnotation,
  onDeleteAnnotation,
  onCopyAnnotationsMd,
  onExportAnnotationsMd,
  onToggleDocked,
  onClose,
}: TocDrawerProps) {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const lookupRevision = useAiStore((s) => s.lookupRevision);
  const bumpLookupRevision = useAiStore((s) => s.bumpLookupRevision);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState<DrawerTab>('contents');
  const [notesFilter, setNotesFilter] = useState<NotesFilter>('all');
  const [vocabFilter, setVocabFilter] = useState<DrawerVocabFilter>('vocab');
  const [vocabQuery, setVocabQuery] = useState('');
  const [bookLookups, setBookLookups] = useState<GlobalAiLookupItem[]>([]);
  const [copiedMd, setCopiedMd] = useState(false);
  const loadedVocabKeyRef = useRef<string>('');

  const supportsThumbnails =
    bookFormat === 'pdf' && totalPages > 0 && Boolean(onRenderThumbnail && onSelectPage);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setVocabQuery('');
      setCopiedMd(false);
      return;
    }
    if (activeTab === 'thumbnails' && !supportsThumbnails) {
      setActiveTab('contents');
    } else if (supportsThumbnails && items.length === 0 && activeTab === 'contents') {
      setActiveTab('thumbnails');
    }
  }, [open, supportsThumbnails, items.length, activeTab]);

  useEffect(() => {
    loadedVocabKeyRef.current = '';
    setBookLookups([]);
  }, [bookId]);

  useEffect(() => {
    if (!open || activeTab !== 'vocab' || !bookId || !isTauri) return;
    const cacheTag = `${bookId}:${lookupRevision}`;
    if (loadedVocabKeyRef.current === cacheTag) return;
    let cancelled = false;
    void ipc
      .listAiLookups({ bookId, limit: 400 })
      .then((rows) => {
        if (!cancelled) {
          loadedVocabKeyRef.current = cacheTag;
          setBookLookups(rows);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, activeTab, bookId, isTauri, lookupRevision]);

  const filteredItems = useMemo(() => filterTocTree(items, query), [items, query]);
  const filteredAnnotations = useMemo(() => {
    if (notesFilter === 'all') return annotations;
    if (notesFilter === 'highlight') {
      return annotations.filter((a) => a.kind === 'highlight' || a.kind === 'snapshot');
    }
    return annotations.filter((a) => a.kind === notesFilter);
  }, [annotations, notesFilter]);
  const filteredLookups = useMemo(() => {
    const q = vocabQuery.trim().toLowerCase();
    return bookLookups.filter((item) => {
      if (vocabFilter === 'starred' && !item.starred) return false;
      if (
        vocabFilter === 'vocab' &&
        !(item.mode === 'translate' && (item.selectionKind === 'word' || item.selectionKind === 'phrase'))
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.selectedText.toLowerCase().includes(q) ||
        item.responseText.toLowerCase().includes(q) ||
        item.chapterLabel.toLowerCase().includes(q)
      );
    });
  }, [bookLookups, vocabFilter, vocabQuery]);

  const handleToggleLookupStar = async (item: GlobalAiLookupItem) => {
    if (!isTauri) return;
    const next = !item.starred;
    setBookLookups((cur) =>
      cur.map((r) => (r.cacheKey === item.cacheKey ? { ...r, starred: next } : r)),
    );
    try {
      await ipc.setAiLookupStarred(item.cacheKey, next);
      bumpLookupRevision();
    } catch {
      // Ignore
    }
  };

  const handleDeleteLookup = async (cacheKey: string) => {
    if (!isTauri) return;
    setBookLookups((cur) => cur.filter((r) => r.cacheKey !== cacheKey));
    try {
      await ipc.deleteAiLookup(cacheKey);
      bumpLookupRevision();
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    if (!open || activeTab !== 'contents' || query || !bodyRef.current) return;
    const raf = requestAnimationFrame(() => {
      const activeEl = bodyRef.current?.querySelector<HTMLElement>('[data-toc-active="true"]');
      activeEl?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(raf);
  }, [open, activeTab, activeHref, query]);

  const vocabCount = useMemo(
    () =>
      bookLookups.filter(
        (i) => i.mode === 'translate' && (i.selectionKind === 'word' || i.selectionKind === 'phrase'),
      ).length,
    [bookLookups],
  );
  const vocabTabLabel = vocabCount > 0 ? `Vocab (${vocabCount})` : 'Vocab';

  const tabs: Array<{ id: DrawerTab; label: string }> = supportsThumbnails
    ? [
        { id: 'contents', label: 'Contents' },
        { id: 'thumbnails', label: 'Pages' },
        { id: 'notes', label: annotations.length > 0 ? `Notes (${annotations.length})` : 'Notes' },
        { id: 'vocab', label: vocabTabLabel },
      ]
    : [
        { id: 'contents', label: 'Contents' },
        { id: 'notes', label: annotations.length > 0 ? `Notes (${annotations.length})` : 'Notes' },
        { id: 'vocab', label: vocabTabLabel },
      ];

  const headingTitle =
    activeTab === 'thumbnails'
      ? 'Pages'
      : activeTab === 'notes'
        ? 'Bookmarks & Notes'
        : activeTab === 'vocab'
          ? 'Book Vocabulary & AI'
          : 'Contents';

  const isDockedActive = docked && canDock;

  return (
    <AnimatePresence>
      {open && (
        <>
          {!isDockedActive && (
            <m.div
              key="toc-backdrop"
              className={styles.backdrop}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: TWEEN_FADE }}
              exit={{ opacity: 0, transition: TWEEN_EXIT }}
              onClick={onClose}
              aria-hidden="true"
            />
          )}
          <m.aside
            key={isDockedActive ? 'toc-docked' : 'toc-drawer'}
            className={`${styles.drawer} ${isDockedActive ? styles.drawerDocked : ''}`}
            role="dialog"
            aria-label={headingTitle}
            initial={
              isDockedActive ? { opacity: 0, x: -16 } : { opacity: 0, x: -24, scale: 0.985 }
            }
            animate={{ opacity: 1, x: 0, scale: 1, transition: SPRING_SMOOTH }}
            exit={
              isDockedActive
                ? { opacity: 0, x: -14, transition: TWEEN_EXIT }
                : { opacity: 0, x: -18, scale: 0.985, transition: TWEEN_EXIT }
            }
          >
            <div className={styles.header}>
              <h2 className={styles.heading}>{headingTitle}</h2>
              <div className={styles.headerActions}>
                {canDock && onToggleDocked && (
                  <button
                    type="button"
                    className={`${styles.closeBtn} ${isDockedActive ? styles.pinBtnActive : ''}`}
                    onClick={onToggleDocked}
                    title={isDockedActive ? 'Undock to floating drawer' : 'Dock sidebar beside text'}
                    aria-label={isDockedActive ? 'Undock sidebar' : 'Dock sidebar'}
                    aria-pressed={isDockedActive}
                  >
                    {isDockedActive ? <PanelLeftClose size={15} /> : <PanelLeft size={15} />}
                  </button>
                )}
                <button
                  type="button"
                  className={styles.closeBtn}
                  onClick={onClose}
                  aria-label="Close Table of Contents"
                >
                  <X size={15} />
                </button>
              </div>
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

            {activeTab === 'vocab' && (
              <div className={styles.notesToolbar}>
                <div className={styles.notesFilterRow} role="tablist" aria-label="Filter vocabulary">
                  {(
                    [
                      { id: 'vocab', label: 'Words' },
                      { id: 'all', label: 'All AI' },
                      { id: 'starred', label: '★ Starred' },
                    ] as Array<{ id: DrawerVocabFilter; label: string }>
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      role="tab"
                      aria-selected={vocabFilter === f.id}
                      className={`${styles.filterPill} ${
                        vocabFilter === f.id ? styles.filterPillActive : ''
                      }`}
                      onClick={() => setVocabFilter(f.id)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                {bookLookups.length > 0 && (
                  <div className={styles.vocabSearchRow}>
                    <Search size={12} className={styles.searchIcon} aria-hidden="true" />
                    <input
                      type="text"
                      value={vocabQuery}
                      onChange={(e) => setVocabQuery(e.target.value)}
                      placeholder="Filter terms..."
                      aria-label="Filter book vocabulary"
                      className={styles.searchInput}
                    />
                    {vocabQuery && (
                      <button
                        type="button"
                        className={styles.searchClear}
                        onClick={() => setVocabQuery('')}
                        aria-label="Clear term filter"
                      >
                        <X size={11} />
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
              ) : activeTab === 'vocab' ? (
                filteredLookups.length === 0 ? (
                  <p className={styles.empty}>
                    {bookLookups.length === 0
                      ? 'Words and passages you translate in this book appear here automatically at 0 extra tokens.'
                      : 'No matching terms in this filter.'}
                  </p>
                ) : (
                  <div className={styles.notesList}>
                    {filteredLookups.map((item) => {
                      const canJump = Boolean(item.anchor && onSelectLookup);
                      const locText =
                        item.chapterLabel ||
                        (item.pageNumber !== null ? `Page ${item.pageNumber}` : 'AI Lookup');
                      return (
                        <div
                          key={item.cacheKey}
                          className={styles.noteCard}
                          style={{
                            borderLeftColor: item.starred
                              ? '#f59e0b'
                              : 'var(--chrome-accent)',
                            cursor: canJump ? 'pointer' : 'default',
                          }}
                          onClick={() => {
                            if (canJump) onSelectLookup?.(item);
                          }}
                          role={canJump ? 'button' : undefined}
                          tabIndex={canJump ? 0 : undefined}
                          onKeyDown={(e) => {
                            if (canJump && (e.key === 'Enter' || e.key === ' ')) {
                              e.preventDefault();
                              onSelectLookup?.(item);
                            }
                          }}
                        >
                          <div className={styles.noteCardTop}>
                            <span className={styles.noteLoc} title={locText}>
                              <Languages size={11} />
                              <span>{locText}</span>
                              {item.lookupCount >= 2 && (
                                <span className={styles.vocabFreqPill}>{item.lookupCount}×</span>
                              )}
                            </span>
                            <div className={styles.noteActions}>
                              <button
                                type="button"
                                className={`${styles.noteActionBtn} ${
                                  item.starred ? styles.vocabStarActive : ''
                                }`}
                                title={item.starred ? 'Unstar' : 'Star'}
                                aria-label={item.starred ? 'Unstar' : 'Star'}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleToggleLookupStar(item);
                                }}
                              >
                                <Star size={11} fill={item.starred ? 'currentColor' : 'none'} />
                              </button>
                              <button
                                type="button"
                                className={styles.noteActionBtn}
                                title="Delete"
                                aria-label="Delete"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleDeleteLookup(item.cacheKey);
                                }}
                              >
                                <Trash2 size={11} />
                              </button>
                            </div>
                          </div>
                          <p className={styles.vocabTerm}>{item.selectedText}</p>
                          <p className={styles.noteText}>{item.responseText}</p>
                        </div>
                      );
                    })}
                  </div>
                )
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
                              ) : ann.kind === 'snapshot' ? (
                                <Crop size={11} style={{ color: colorSpec.accentBorder }} />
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

                          {ann.kind === 'snapshot' && ann.imagePath && isTauri && (
                            <img
                              src={convertFileSrc(ann.imagePath)}
                              alt={ann.chapterLabel || 'PDF snapshot'}
                              style={{
                                width: '100%',
                                maxHeight: 120,
                                objectFit: 'contain',
                                borderRadius: 5,
                                marginTop: 4,
                                background: 'var(--chrome-hover)',
                                cursor: 'zoom-in',
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                onPreviewSnapshot?.(
                                  convertFileSrc(ann.imagePath!),
                                  ann.note || ann.chapterLabel || 'PDF Snapshot',
                                );
                              }}
                            />
                          )}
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
                  onOpenInSplit={onOpenInSplit}
                />
              )}
            </div>
          </m.aside>
        </>
      )}
    </AnimatePresence>
  );
}
