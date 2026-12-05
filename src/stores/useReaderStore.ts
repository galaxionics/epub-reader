import { create } from 'zustand';
import type { BookRecord } from '../types/library';
import type { ReadingLocation, TocItem } from '../types/reader';
import type { SectionNavigationState } from '../engine/ReaderEngine';

export interface ReaderState {
  currentBook: BookRecord | null;
  loading: boolean;
  error: string | null;
  toc: TocItem[];
  location: ReadingLocation | null;
  nav: SectionNavigationState;
  tocOpen: boolean;
  appearanceOpen: boolean;
  topBarVisible: boolean;

  startOpeningBook: (book: BookRecord) => void;
  setBookReady: (toc: TocItem[], totalSections: number) => void;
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
  loading: false,
  error: null,
  toc: [],
  location: null,
  nav: INITIAL_NAV,
  tocOpen: false,
  appearanceOpen: false,
  topBarVisible: false,

  startOpeningBook: (book) =>
    set({
      currentBook: book,
      loading: true,
      error: null,
      toc: [],
      location: null,
      nav: INITIAL_NAV,
      tocOpen: false,
      appearanceOpen: false,
    }),

  setBookReady: (toc, totalSections) =>
    set((state) => ({
      loading: false,
      error: null,
      toc,
      nav: { ...state.nav, totalSections },
    })),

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
      const sameLocationUi =
        prevLoc !== null &&
        samePercent &&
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
      loading: false,
      error: null,
      toc: [],
      location: null,
      nav: INITIAL_NAV,
      tocOpen: false,
      appearanceOpen: false,
      topBarVisible: false,
    }),
}));
