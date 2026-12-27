import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { BookRecord } from '../../types/library';
import type { ReaderSettings, TocItem } from '../../types/reader';
import { resolveOpticalTokens, resolveThemePalette } from '../darkModeAdapter';
import {
  filterAndSortBooks,
  pickBookClothColor,
  pickContinueReadingBook,
} from '../../components/bookshelf/bookshelfUtils';
import { filterTocTree } from '../../components/reader/TocDrawer';
import { runViewTransition } from '../../styles/motion';

function makeSettings(overrides: Partial<ReaderSettings> = {}): ReaderSettings {
  return {
    scope: 'global',
    theme: 'default',
    customBgColor: '#FAF8F5',
    fontScale: 100,
    lineHeight: 1.65,
    paragraphSpacingEm: 0.45,
    maxWidthPx: 720,
    widthMode: 'fixed',
    epubWidthMode: 'fixed',
    pdfWidthMode: 'fit-width',
    pdfTrimMargins: false,
    pdfDarkStyle: 'soft',
    epubFlowMode: 'scrolled',
    epubColumnMode: 'auto',
    tocDocked: false,
    aiDocked: false,
    libraryViewMode: 'grid',
    dailyGoalMinutes: 30,
    updatedAt: 0,
    ...overrides,
  };
}

function makeBook(overrides: Partial<BookRecord>): BookRecord {
  return {
    id: 'b1',
    format: 'epub',
    filePath: 'C:/books/sample.epub',
    title: 'Sample Book',
    author: 'Author Name',
    coverPath: null,
    status: 'ok',
    lastCfi: null,
    progress: 0,
    addedAt: 1000,
    lastOpenedAt: null,
    shelfId: null,
    metadataEdited: false,
    readingStatus: 'unread',
    totalReadingSeconds: 0,
    ...overrides,
  };
}

describe('v2.0 Optical Glass Token Derivation (M10)', () => {
  it('produces OKLCH soft glass tokens tailored to default, sepia, soft-gray, and dark themes', () => {
    const def = resolveOpticalTokens(resolveThemePalette(makeSettings({ theme: 'default' })));
    const sepia = resolveOpticalTokens(resolveThemePalette(makeSettings({ theme: 'sepia' })));
    const dark = resolveOpticalTokens(resolveThemePalette(makeSettings({ theme: 'dark' })));

    expect(def.glassBg).toContain('color-mix(in oklch,');
    expect(sepia.glassShadowMd).toContain('54, 40, 22'); // Warm shadow tint for sepia
    expect(dark.glassBorder).toContain('255, 255, 255'); // Specular edge in dark mode
    expect(dark.glassShadowLg).toContain('inset 0 1px 0');
  });

  it('adapts custom light and custom dark backgrounds accurately', () => {
    const customLight = resolveOpticalTokens(
      resolveThemePalette(makeSettings({ theme: 'custom', customBgColor: '#FAF4E8' })),
    );
    const customDark = resolveOpticalTokens(
      resolveThemePalette(makeSettings({ theme: 'custom', customBgColor: '#12151C' })),
    );

    expect(customLight.glassRimTop).toContain('0.78');
    expect(customDark.glassRimTop).toContain('0.14');
  });
});

describe('v2.0 Bookshelf Utilities (M12)', () => {
  const sampleBooks: BookRecord[] = [
    makeBook({
      id: '1',
      title: 'Atomic Habits',
      author: 'James Clear',
      format: 'epub',
      addedAt: 100,
      lastOpenedAt: 500,
      progress: 0.35,
    }),
    makeBook({
      id: '2',
      title: 'Deep Learning',
      author: 'Ian Goodfellow',
      format: 'pdf',
      addedAt: 300,
      lastOpenedAt: 900,
      progress: 0.12,
    }),
    makeBook({
      id: '3',
      title: 'Missing Classic',
      author: 'Anon',
      format: 'epub',
      status: 'missing',
      addedAt: 200,
      lastOpenedAt: 9999,
      progress: 0.8,
    }),
    makeBook({
      id: '4',
      title: 'Building Compilers',
      author: 'Jane Doe',
      format: 'pdf',
      addedAt: 400,
      lastOpenedAt: null,
      progress: 0,
    }),
  ];

  it('picks the most recently opened non-missing book for Continue Reading', () => {
    const hero = pickContinueReadingBook(sampleBooks);
    expect(hero?.id).toBe('2');
  });

  it('returns null for Continue Reading when no book has been opened', () => {
    expect(pickContinueReadingBook([sampleBooks[3]])).toBeNull();
  });

  it('filters by search query (title or author) and format, and sorts deterministically', () => {
    expect(filterAndSortBooks(sampleBooks, 'clear', 'all', 'recent').map((b) => b.id)).toEqual([
      '1',
    ]);
    expect(filterAndSortBooks(sampleBooks, '', 'pdf', 'added').map((b) => b.id)).toEqual([
      '4',
      '2',
    ]);
    expect(filterAndSortBooks(sampleBooks, '', 'all', 'title').map((b) => b.title)).toEqual([
      'Atomic Habits',
      'Building Compilers',
      'Deep Learning',
      'Missing Classic',
    ]);
  });

  it('derives deterministic cloth palette color for DefaultCover', () => {
    expect(pickBookClothColor('Atomic Habits')).toBe(pickBookClothColor('Atomic Habits'));
    expect(pickBookClothColor('')).toMatch(/^#[0-9A-F]{6}$/i);
  });
});

describe('v2.0 Recursive TOC Search Filter (M13)', () => {
  const toc: TocItem[] = [
    {
      id: 'c1',
      label: 'Chapter 1: Foundations',
      href: 'ch1.xhtml',
      subitems: [
        { id: 'c1-1', label: '1.1 Attention Mechanism', href: 'ch1.xhtml#s1', subitems: [] },
        { id: 'c1-2', label: '1.2 Residual Connections', href: 'ch1.xhtml#s2', subitems: [] },
      ],
    },
    {
      id: 'c2',
      label: 'Chapter 2: Optimization',
      href: 'ch2.xhtml',
      subitems: [],
    },
  ];

  it('retains ancestor branch when a nested subitem matches', () => {
    const res = filterTocTree(toc, 'attention');
    expect(res).toHaveLength(1);
    expect(res[0].id).toBe('c1');
    expect(res[0].subitems).toHaveLength(1);
    expect(res[0].subitems[0].id).toBe('c1-1');
  });

  it('returns empty array when no entry matches', () => {
    expect(filterTocTree(toc, 'nonexistent-topic')).toEqual([]);
  });
});

describe('v2.0 Motion, View Transition & Architecture Contracts (M11 / M14 / M15)', () => {
  it('runViewTransition executes update cleanly when View Transitions API is unavailable', () => {
    const fn = vi.fn();
    runViewTransition(fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('enforces OKLCH optical tokens, reduced-motion, content-visibility, and borderless Tauri window config', () => {
    const tokensCss = readFileSync(resolve(__dirname, '../../styles/tokens.css'), 'utf8');
    const globalCss = readFileSync(resolve(__dirname, '../../styles/global.css'), 'utf8');
    const cardCss = readFileSync(
      resolve(__dirname, '../../components/bookshelf/BookCard.module.css'),
      'utf8',
    );
    const tauriConf = JSON.parse(
      readFileSync(resolve(__dirname, '../../../src-tauri/tauri.conf.json'), 'utf8'),
    );
    const caps = JSON.parse(
      readFileSync(resolve(__dirname, '../../../src-tauri/capabilities/default.json'), 'utf8'),
    );

    expect(tokensCss).toContain('@property --chrome-bg');
    expect(tokensCss).toContain('--glass-bg:');
    expect(tokensCss).toContain('color-mix(in oklch,');
    expect(globalCss).toContain('::view-transition-old(root)');
    expect(globalCss).toContain('prefers-reduced-motion: reduce');
    expect(cardCss).toContain('content-visibility: auto');
    expect(cardCss).toContain('overflow-clip-margin');

    expect(tauriConf.app.windows[0].decorations).toBe(false);
    expect(tauriConf.app.windows[0].shadow).toBe(true);
    expect(caps.permissions).toContain('core:window:allow-minimize');
    expect(caps.permissions).toContain('core:window:allow-toggle-maximize');
    expect(caps.permissions).toContain('core:window:allow-close');
    expect(caps.permissions).toContain('core:window:allow-start-dragging');
    expect(caps.permissions).toContain('core:window:allow-is-maximized');
  });
});
