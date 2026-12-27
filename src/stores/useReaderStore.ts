import { create } from 'zustand';
import type { BookRecord } from '../types/library';
import type { ChapterTick, ReadingLocation, TocItem } from '../types/reader';
import type { SectionNavigationState } from '../engine/ReaderEngine';

export interface PendingOpenTarget {
  anchor: string;
  preserveLastCfi: string | null;
  preservedFraction: number;
  label?: string;
}

export interface ReaderState {
  currentBook: BookRecord | null;
  pendingOpenTarget: PendingOpenTarget | null;
  loading: boolean;
  error: string | null;
  toc: TocItem[];
  chapterTicks: ChapterTick[];
  location: ReadingLocation | null;
  nav: SectionNavigationState;
  tocOpen: boolean;
  appearanceOpen: boolean;
  topBarVisible: boolean;

  startOpeningBook: (book: BookRecord, target?: PendingOpenTarget | null) => void;
  clearPendingOpenTarget: () => void;
  setBookReady: (toc: TocItem[], totalSections: number, chapterTicks?: ChapterTick[]) => void;
  setChapterTicks: (ticks: ChapterTick[]) => void;
  setBookError: (message: string) => void;
  setLocation: (location: ReadingLocation, nav: SectionNavigationState) => void;
  setNearSectionEnd: (nearEnd: boolean) => void;
  setTocOpen: (open: boolean) => void;
  toggleToc: () => void;
  setAppearanceOpen: (open: boolean) => void;
  toggleAppearance: () => void;
  setTopBarVisible: (visible: boolean) => void;
  closeBookSession: () => void;
}

const INITIAL_NAV: SectionNavigationState = {
  sectionIndex: 0,
  totalSections: 0,
  hasPrevSection: false,
  hasNextSection: false,
  nearSectionEnd: false,
};

export const useReaderStore = create<ReaderState>((set) => ({
  currentBook: null,
  pendingOpenTarget: null,
  loading: false,
  error: null,
  toc: [],
  chapterTicks: [],
  location: null,
  nav: INITIAL_NAV,
  tocOpen: false,
  appearanceOpen: false,
  topBarVisible: false,

  startOpeningBook: (book, target = null) =>
    set({
      currentBook: book,
      pendingOpenTarget: target,
      loading: true,
      error: null,
      toc: [],
      chapterTicks: [],
      location: null,
      nav: INITIAL_NAV,
      tocOpen: false,
      appearanceOpen: false,
    }),

  clearPendingOpenTarget: () => set({ pendingOpenTarget: null }),

  setBookReady: (toc, totalSections, chapterTicks = []) =>
    set((state) => ({
      loading: false,
      error: null,
      toc,
      chapterTicks,
      nav: { ...state.nav, totalSections },
    })),

  setChapterTicks: (chapterTicks) => set({ chapterTicks }),

  setBookError: (message) =>
    set({
      loading: false,
      error: message,
    }),

  setLocation: (location, nav) =>
    set((state) => {
      const prevLoc = state.location;
      const prevNav = state.nav;
      const samePercent =
        prevLoc !== null &&
        Math.round(prevLoc.fraction * 100) === Math.round(location.fraction * 100);
      const sameTimeLeft =
        prevLoc !== null &&
        Math.round(prevLoc.sectionTimeLeftMin ?? -1) ===
          Math.round(location.sectionTimeLeftMin ?? -1) &&
        prevLoc.pageInSection === location.pageInSection &&
        prevLoc.pagesInSection === location.pagesInSection;
      const sameLocationUi =
        prevLoc !== null &&
        samePercent &&
        sameTimeLeft &&
        prevLoc.sectionIndex === location.sectionIndex &&
        prevLoc.tocLabel === location.tocLabel &&
        prevLoc.tocHref === location.tocHref;
      const sameNav =
        prevNav.sectionIndex === nav.sectionIndex &&
        prevNav.totalSections === nav.totalSections &&
        prevNav.hasPrevSection === nav.hasPrevSection &&
        prevNav.hasNextSection === nav.hasNextSection &&
        prevNav.nearSectionEnd === nav.nearSectionEnd;

      // Avoid 60fps full ReaderPage React re-renders during continuous scrolling when no UI badge changes
      if (sameLocationUi && sameNav) {
        return state;
      }
      return {
        location,
        nav,
      };
    }),

  setNearSectionEnd: (nearEnd) =>
    set((state) =>
      state.nav.nearSectionEnd === nearEnd
        ? state
        : { nav: { ...state.nav, nearSectionEnd: nearEnd } },
    ),

  setTocOpen: (open) =>
    set((state) => ({
      tocOpen: open,
      appearanceOpen: open ? false : state.appearanceOpen,
    })),

  toggleToc: () =>
    set((state) => ({
      tocOpen: !state.tocOpen,
      appearanceOpen: !state.tocOpen ? false : state.appearanceOpen,
    })),

  setAppearanceOpen: (open) =>
    set((state) => ({
      appearanceOpen: open,
      tocOpen: open ? false : state.tocOpen,
    })),

  toggleAppearance: () =>
    set((state) => ({
      appearanceOpen: !state.appearanceOpen,
      tocOpen: !state.appearanceOpen ? false : state.tocOpen,
    })),

  setTopBarVisible: (visible) => set({ topBarVisible: visible }),

  closeBookSession: () =>
    set({
      currentBook: null,
      pendingOpenTarget: null,
      loading: false,
      error: null,
      toc: [],
      chapterTicks: [],
      location: null,
      nav: INITIAL_NAV,
      tocOpen: false,
      appearanceOpen: false,
      topBarVisible: false,
    }),
}));
