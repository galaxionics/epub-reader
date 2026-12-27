import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { save as saveDialog } from '@tauri-apps/plugin-dialog';
import {
  ArrowUpRight,
  BookOpen,
  BookOpenText,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  Languages,
  Layers,
  Repeat,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { ipc } from '../../types/ipc';
import type {
  AiLookupKindGroup,
  AiLookupSortBy,
  BookRecord,
  GlobalAiLookupItem,
  ShelfRecord,
  VocabSrsRating,
} from '../../types/library';
import { formatVocabToCsv, formatVocabToMarkdown } from '../../engine/vocabExport';
import { writeTextToClipboard } from '../../engine/pdfTextCopy';
import { useAiStore } from '../../stores/useAiStore';
import { VocabFlashcardModal } from './VocabFlashcardModal';
import styles from './GlobalVocabView.module.css';

interface GlobalVocabViewProps {
  books: BookRecord[];
  shelves: ShelfRecord[];
  onOpenLookupInBook: (book: BookRecord, item: GlobalAiLookupItem) => void;
  onNotify: (message: string) => void;
}

const KIND_TABS: Array<{ id: AiLookupKindGroup; label: string }> = [
  { id: 'vocab', label: 'Words & Phrases' },
  { id: 'all', label: 'All' },
  { id: 'sentence', label: 'Sentences' },
  { id: 'explain', label: 'Ask AI' },
  { id: 'summary', label: 'Summaries' },
];
const VOCAB_RENDER_BATCH = 80;

function formatKindBadge(item: GlobalAiLookupItem): string {
  if (item.mode === 'summary' || item.selectionKind === 'summary') return 'Guide';
  if (item.mode === 'explain') return 'Ask AI';
  if (item.selectionKind === 'word') return 'Word';
  if (item.selectionKind === 'phrase') return 'Phrase';
  return 'Sentence';
}

export function GlobalVocabView({
  books,
  shelves,
  onOpenLookupInBook,
  onNotify,
}: GlobalVocabViewProps) {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const lookupRevision = useAiStore((s) => s.lookupRevision);
  const usage = useAiStore((s) => s.usage);
  const loadAiUsage = useAiStore((s) => s.loadAiUsage);
  const bumpLookupRevision = useAiStore((s) => s.bumpLookupRevision);

  const [items, setItems] = useState<GlobalAiLookupItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [kindGroup, setKindGroup] = useState<AiLookupKindGroup>('vocab');
  const [starredOnly, setStarredOnly] = useState(false);
  const [bookFilter, setBookFilter] = useState('all');
  const [shelfFilter, setShelfFilter] = useState('all');
  const [sortBy, setSortBy] = useState<AiLookupSortBy>('recent');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAllMd, setCopiedAllMd] = useState(false);
  const [flashcardsOpen, setFlashcardsOpen] = useState(false);
  const [flashcardQueue, setFlashcardQueue] = useState<GlobalAiLookupItem[]>([]);
  const [renderLimit, setRenderLimit] = useState(VOCAB_RENDER_BATCH);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const bookById = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);

  const loadLookups = useCallback(async () => {
    if (!isTauri) return;
    setLoading(true);
    try {
      const rows = await ipc.listAiLookups({
        query: deferredQuery.trim() || undefined,
        bookId: bookFilter !== 'all' ? bookFilter : undefined,
        shelfId: shelfFilter !== 'all' ? shelfFilter : undefined,
        kindGroup,
        starredOnly,
        sortBy,
        limit: 1200,
      });
      setItems(rows);
    } catch (err) {
      console.warn('[GlobalVocabView] Failed loading AI lookups:', err);
    } finally {
      setLoading(false);
    }
  }, [isTauri, deferredQuery, bookFilter, shelfFilter, kindGroup, starredOnly, sortBy]);

  useEffect(() => {
    void loadLookups();
    void loadAiUsage();
  }, [loadLookups, loadAiUsage, lookupRevision]);

  useEffect(() => {
    setRenderLimit(VOCAB_RENDER_BATCH);
  }, [deferredQuery, bookFilter, shelfFilter, kindGroup, starredOnly, sortBy]);

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || renderLimit >= items.length || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setRenderLimit((cur) => Math.min(items.length, cur + VOCAB_RENDER_BATCH));
        }
      },
      { rootMargin: '280px 0px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [renderLimit, items.length]);

  const visibleItems = useMemo(
    () => (items.length > renderLimit ? items.slice(0, renderLimit) : items),
    [items, renderLimit],
  );

  const stats = useMemo(() => {
    let starred = 0;
    let frequent = 0;
    for (const item of items) {
      if (item.starred) starred += 1;
      if (item.lookupCount >= 2) frequent += 1;
    }
    return {
      shownCount: items.length,
      starredCount: Math.max(starred, usage.starredEntries ?? 0),
      frequentCount: frequent,
      zeroTokenHits: usage.cacheHitCount,
    };
  }, [items, usage.cacheHitCount, usage.starredEntries]);

  const handleToggleStar = async (item: GlobalAiLookupItem) => {
    if (!isTauri) return;
    const next = !item.starred;
    setItems((cur) =>
      cur
        .map((row) => (row.cacheKey === item.cacheKey ? { ...row, starred: next } : row))
        .filter((row) => (!starredOnly ? true : row.starred)),
    );
    try {
      await ipc.setAiLookupStarred(item.cacheKey, next);
      bumpLookupRevision();
      void loadAiUsage();
    } catch (err) {
      console.warn('[GlobalVocabView] Failed updating starred flag:', err);
      void loadLookups();
    }
  };

  const handleDelete = async (cacheKey: string) => {
    if (!isTauri) return;
    setItems((cur) => cur.filter((row) => row.cacheKey !== cacheKey));
    try {
      await ipc.deleteAiLookup(cacheKey);
      bumpLookupRevision();
      void loadAiUsage();
      onNotify('Entry removed from Vocabulary');
    } catch (err) {
      console.warn('[GlobalVocabView] Failed deleting lookup:', err);
      void loadLookups();
    }
  };

  const handleCopyItem = async (item: GlobalAiLookupItem) => {
    const text = `${item.selectedText}\n${item.responseText.trim()}`;
    const ok = await writeTextToClipboard(text);
    if (ok) {
      setCopiedId(item.cacheKey);
      setTimeout(() => setCopiedId((cur) => (cur === item.cacheKey ? null : cur)), 1300);
    }
  };

  const handleCopyAllMarkdown = async () => {
    if (items.length === 0) return;
    const md = formatVocabToMarkdown(items);
    const ok = await writeTextToClipboard(md);
    if (ok) {
      setCopiedAllMd(true);
      setTimeout(() => setCopiedAllMd(false), 1500);
      onNotify(`Copied ${items.length} entries as Markdown`);
    }
  };

  const handleExportMarkdown = async () => {
    if (!isTauri || items.length === 0) return;
    const targetPath = await saveDialog({
      title: 'Export Vocabulary & Lookups as Markdown',
      defaultPath: 'epub-reader-vocabulary.md',
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (!targetPath) return;
    await ipc.exportTextFile(targetPath, formatVocabToMarkdown(items));
    onNotify(`Exported ${items.length} entries to Markdown`);
  };

  const handleExportCsv = async () => {
    if (!isTauri || items.length === 0) return;
    const targetPath = await saveDialog({
      title: 'Export Vocabulary to CSV (Excel / Anki)',
      defaultPath: 'epub-reader-vocabulary.csv',
      filters: [{ name: 'CSV (UTF-8)', extensions: ['csv'] }],
    });
    if (!targetPath) return;
    await ipc.exportTextFile(targetPath, formatVocabToCsv(items, true));
    onNotify(`Exported ${items.length} entries to Anki/Excel CSV`);
  };

  const dueCount = useMemo(() => {
    const now = Date.now();
    return items.filter(
      (i) =>
        (i.selectionKind === 'word' || i.selectionKind === 'phrase') &&
        (i.srsDueAt ?? 0) <= now,
    ).length;
  }, [items]);

  const handleOpenFlashcards = () => {
    const now = Date.now();
    const candidates = items.filter((i) => i.mode === 'translate' || i.mode === 'explain');
    const due = candidates.filter((i) => (i.srsDueAt ?? 0) <= now);
    setFlashcardQueue(due.length > 0 ? due : candidates.slice(0, 30));
    setFlashcardsOpen(true);
  };

  const handleRateCard = async (cacheKey: string, rating: VocabSrsRating) => {
    if (!isTauri) return;
    try {
      const updated = await ipc.reviewVocabCard(cacheKey, rating);
      setItems((cur) =>
        cur.map((r) =>
          r.cacheKey === cacheKey
            ? {
                ...r,
                srsRepetitions: updated.srsRepetitions,
                srsIntervalDays: updated.srsIntervalDays,
                srsEaseFactor: updated.srsEaseFactor,
                srsDueAt: updated.srsDueAt,
                srsLastReviewedAt: updated.srsLastReviewedAt,
              }
            : r,
        ),
      );
    } catch (err) {
      onNotify(`Failed saving review: ${String(err)}`);
    }
  };

  const hasActiveFilters =
    query.trim().length > 0 ||
    kindGroup !== 'vocab' ||
    starredOnly ||
    bookFilter !== 'all' ||
    shelfFilter !== 'all';

  return (
    <section className={styles.wrap} aria-label="Vocabulary and AI Lookups Hub">
      <div className={styles.kpiGrid}>
        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon}>
            <Languages size={15} />
          </div>
          <div>
            <div className={styles.kpiValue}>{stats.shownCount}</div>
            <div className={styles.kpiLabel}>
              {kindGroup === 'vocab' ? 'Words & Phrases' : 'Matching Entries'}
            </div>
          </div>
        </div>

        <div className={styles.kpiCard}>
          <div className={`${styles.kpiIcon} ${styles.kpiIconGold}`}>
            <Star size={15} />
          </div>
          <div>
            <div className={styles.kpiValue}>{stats.starredCount}</div>
            <div className={styles.kpiLabel}>Starred Terms</div>
          </div>
        </div>

        <div className={styles.kpiCard}>
          <div className={styles.kpiIcon}>
            <Repeat size={15} />
          </div>
          <div>
            <div className={styles.kpiValue}>{stats.frequentCount}</div>
            <div className={styles.kpiLabel}>Reviewed 2×+</div>
          </div>
        </div>

        <div className={styles.kpiCard}>
          <div className={`${styles.kpiIcon} ${styles.kpiIconTeal}`}>
            <Zap size={15} />
          </div>
          <div>
            <div className={styles.kpiValue}>{stats.zeroTokenHits}</div>
            <div className={styles.kpiLabel}>0-Token Cache Hits</div>
          </div>
        </div>
      </div>

      <div className={styles.toolbar}>
        <div className={styles.searchWrap}>
          <Search size={13} className={styles.searchIcon} aria-hidden="true" />
          <input
            type="text"
            className={styles.searchInput}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.stopPropagation();
                setQuery('');
              }
            }}
            placeholder="Search terms, translations, context sentences, or books..."
            aria-label="Search vocabulary and AI lookups"
          />
          {query && (
            <button
              type="button"
              className={styles.clearBtn}
              onClick={() => setQuery('')}
              aria-label="Clear search"
            >
              <X size={12} />
            </button>
          )}
        </div>

        <div className={styles.filters}>
          <div className={styles.pillGroup} role="tablist" aria-label="Filter lookup kind">
            {KIND_TABS.map((tab) => {
              const active = kindGroup === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`${styles.pillBtn} ${active ? styles.pillBtnActive : ''}`}
                  onClick={() => setKindGroup(tab.id)}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className={`${styles.starFilterBtn} ${dueCount > 0 ? styles.starFilterBtnActive : ''}`}
            disabled={items.length === 0}
            onClick={handleOpenFlashcards}
            title="Practice 0-token spaced-repetition flashcards"
          >
            <Layers size={12} />
            <span>{dueCount > 0 ? `Review Due (${dueCount})` : 'Flashcards'}</span>
          </button>

          <button
            type="button"
            className={`${styles.starFilterBtn} ${starredOnly ? styles.starFilterBtnActive : ''}`}
            aria-pressed={starredOnly}
            onClick={() => setStarredOnly((v) => !v)}
            title="Show only starred vocabulary"
          >
            <Star size={12} fill={starredOnly ? 'currentColor' : 'none'} />
            <span>Starred</span>
          </button>

          {books.length > 0 && (
            <select
              className={styles.select}
              value={bookFilter}
              onChange={(e) => setBookFilter(e.target.value)}
              aria-label="Filter by book"
            >
              <option value="all">All Books</option>
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </select>
          )}

          {shelves.length > 0 && (
            <select
              className={styles.select}
              value={shelfFilter}
              onChange={(e) => setShelfFilter(e.target.value)}
              aria-label="Filter by folder"
            >
              <option value="all">All Folders</option>
              <option value="__uncategorized__">Uncategorized</option>
              {shelves.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}

          <select
            className={styles.select}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as AiLookupSortBy)}
            aria-label="Sort vocabulary"
          >
            <option value="recent">Sort: Recent</option>
            <option value="frequent">Sort: Most Looked Up</option>
            <option value="alpha">Sort: A – Z</option>
          </select>
        </div>

        <div className={styles.exportRow}>
          <button
            type="button"
            className={styles.exportBtn}
            disabled={items.length === 0}
            onClick={() => void handleCopyAllMarkdown()}
            title="Copy visible entries as Markdown"
          >
            {copiedAllMd ? <Check size={13} /> : <Copy size={13} />}
            <span>{copiedAllMd ? 'Copied' : 'Copy MD'}</span>
          </button>
          <button
            type="button"
            className={styles.exportBtn}
            disabled={!isTauri || items.length === 0}
            onClick={() => void handleExportMarkdown()}
            title="Export visible entries as a Markdown notebook"
          >
            <Download size={13} />
            <span>Export .md</span>
          </button>
          <button
            type="button"
            className={styles.exportBtn}
            disabled={!isTauri || items.length === 0}
            onClick={() => void handleExportCsv()}
            title="Export UTF-8 CSV for Anki flashcards or Excel"
          >
            <FileSpreadsheet size={13} />
            <span>Export .csv (Anki)</span>
          </button>
        </div>
      </div>

      {items.length === 0 && !loading ? (
        <div className={styles.emptyState}>
          <Languages size={32} strokeWidth={1.35} className={styles.emptyIcon} />
          <h3 className={styles.emptyTitle}>
            {hasActiveFilters ? 'No matching vocabulary entries' : 'Your local Vocabulary Hub is ready'}
          </h3>
          <p className={styles.emptyDesc}>
            {hasActiveFilters
              ? 'Try switching to "All" or clearing the search filters to see all cached AI translations and insights.'
              : 'Every word, technical term, or passage you translate while reading is cached locally at 0 extra tokens and collected here automatically.'}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              className={styles.exportBtn}
              onClick={() => {
                setQuery('');
                setKindGroup('all');
                setStarredOnly(false);
                setBookFilter('all');
                setShelfFilter('all');
              }}
            >
              Show All Cached Lookups
            </button>
          )}
        </div>
      ) : (
        <>
          <div className={styles.cardsGrid}>
            {visibleItems.map((item) => {
            const targetBook = bookById.get(item.bookId) ?? null;
            const kindBadge = formatKindBadge(item);
            const isSummary = item.mode === 'summary' || item.selectionKind === 'summary';
            const isExplain = item.mode === 'explain';
            const cleanTerm = item.selectedText.replace(/\s+/g, ' ').trim();
            const cleanContext = item.contextText.replace(/\s+/g, ' ').trim();
            const showContext =
              Boolean(cleanContext) && cleanContext !== cleanTerm && !isSummary;

            return (
              <article key={item.cacheKey} className={styles.card}>
                <div className={styles.cardTop}>
                  <div className={styles.badgeRow}>
                    <span
                      className={`${styles.kindBadge} ${
                        isSummary
                          ? styles.kindSummary
                          : isExplain
                            ? styles.kindExplain
                            : styles.kindVocab
                      }`}
                    >
                      {isSummary ? (
                        <BookOpenText size={11} />
                      ) : isExplain ? (
                        <Sparkles size={11} />
                      ) : (
                        <Languages size={11} />
                      )}
                      <span>{kindBadge}</span>
                    </span>

                    {item.lookupCount >= 2 && (
                      <span
                        className={styles.freqBadge}
                        title={`Looked up ${item.lookupCount} times`}
                      >
                        {item.lookupCount}×
                      </span>
                    )}
                  </div>

                  <div className={styles.cardActions}>
                    <button
                      type="button"
                      className={`${styles.iconBtn} ${item.starred ? styles.starActive : ''}`}
                      onClick={() => void handleToggleStar(item)}
                      title={item.starred ? 'Unstar term (protected from Clear Cache)' : 'Star term'}
                      aria-label={item.starred ? 'Unstar term' : 'Star term'}
                    >
                      <Star size={13} fill={item.starred ? 'currentColor' : 'none'} />
                    </button>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      onClick={() => void handleCopyItem(item)}
                      title="Copy term and meaning"
                      aria-label="Copy term and meaning"
                    >
                      {copiedId === item.cacheKey ? <Check size={13} /> : <Copy size={13} />}
                    </button>
                    <button
                      type="button"
                      className={`${styles.iconBtn} ${styles.dangerBtn}`}
                      onClick={() => void handleDelete(item.cacheKey)}
                      title="Delete entry"
                      aria-label="Delete entry"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                <h4 className={styles.termTitle}>{cleanTerm}</h4>

                <div className={styles.meaningBody}>{item.responseText.trim()}</div>

                {showContext && <p className={styles.contextQuote}>{cleanContext}</p>}

                <div className={styles.cardFooter}>
                  <div className={styles.bookMeta} title={item.bookTitle}>
                    <BookOpen size={12} className={styles.bookIcon} />
                    <span className={styles.bookName}>{item.bookTitle || 'Untitled Book'}</span>
                    {item.chapterLabel && (
                      <span className={styles.chapterMeta}>· {item.chapterLabel}</span>
                    )}
                  </div>

                  {targetBook && (
                    <button
                      type="button"
                      className={styles.jumpBtn}
                      onClick={() => onOpenLookupInBook(targetBook, item)}
                      title={
                        item.anchor
                          ? 'Jump to passage in book (reading progress is protected)'
                          : 'Open book'
                      }
                    >
                      <span>{item.anchor ? 'Context' : 'Open'}</span>
                      <ArrowUpRight size={12} />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
          </div>

          {items.length > renderLimit && (
            <div ref={loadMoreRef} className={styles.loadMoreRow}>
              <button
                type="button"
                className={styles.exportBtn}
                onClick={() =>
                  setRenderLimit((cur) => Math.min(items.length, cur + VOCAB_RENDER_BATCH))
                }
              >
                Showing {visibleItems.length} of {items.length} · Load more
              </button>
            </div>
          )}
        </>
      )}

      <VocabFlashcardModal
        open={flashcardsOpen}
        cards={flashcardQueue}
        onRate={handleRateCard}
        onJumpToBook={(item) => {
          const b = bookById.get(item.bookId);
          if (b) onOpenLookupInBook(b, item);
        }}
        onClose={() => setFlashcardsOpen(false)}
      />
    </section>
  );
}
