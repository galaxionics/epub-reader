export type ThemePreset =
  | 'default'
  | 'sepia'
  | 'solarized-light'
  | 'soft-gray'
  | 'forest'
  | 'dark'
  | 'nord'
  | 'solarized-dark'
  | 'oled'
  | 'custom';
export type WidthMode = 'auto' | 'fixed' | 'fit-width';
export type PdfDarkStyle = 'soft' | 'ink';
export type EpubFlowMode = 'scrolled' | 'paginated';
export type EpubColumnMode = 'auto' | 'single' | 'double';
export type LibraryViewMode = 'grid' | 'list';
export type LibraryWorkspaceTab = 'books' | 'notes' | 'vocab' | 'stats';
export type ProseFontFamily = 'original' | 'serif' | 'sans' | 'humanist';
export type FontWeightBoost = 0 | 100 | 200;
export type ProseAlign = 'original' | 'justify' | 'left';
export type RunningChromeMode = 'off' | 'minimal' | 'book';
export type PdfViewMode =
  | 'scroll-single'
  | 'scroll-spread'
  | 'paginated-single'
  | 'paginated-spread';

export interface ReaderSettings {
  scope: string;
  theme: ThemePreset;
  customBgColor: string;
  fontScale: number;
  maxWidthPx: number;
  widthMode: WidthMode;
  epubWidthMode: WidthMode;
  pdfWidthMode: WidthMode;
  lineHeight: number;
  paragraphSpacingEm: number;
  pdfTrimMargins: boolean;
  pdfDarkStyle: PdfDarkStyle;
  epubFlowMode: EpubFlowMode;
  epubColumnMode: EpubColumnMode;
  tocDocked: boolean;
  aiDocked: boolean;
  libraryViewMode: LibraryViewMode;
  dailyGoalMinutes: number;
  proseFontFamily?: ProseFontFamily;
  fontWeightBoost?: FontWeightBoost;
  proseAlign?: ProseAlign;
  runningChromeMode?: RunningChromeMode;
  pdfViewMode?: PdfViewMode;
  pdfCoverAlone?: boolean;
  pdfRotationDeg?: number;
  pdfPageRotations?: string;
  updatedAt: number;
}

export type ReaderSettingsPatch = Partial<
  Pick<
    ReaderSettings,
    | 'scope'
    | 'theme'
    | 'customBgColor'
    | 'fontScale'
    | 'maxWidthPx'
    | 'widthMode'
    | 'epubWidthMode'
    | 'pdfWidthMode'
    | 'lineHeight'
    | 'paragraphSpacingEm'
    | 'pdfTrimMargins'
    | 'pdfDarkStyle'
    | 'epubFlowMode'
    | 'epubColumnMode'
    | 'tocDocked'
    | 'aiDocked'
    | 'libraryViewMode'
    | 'dailyGoalMinutes'
    | 'proseFontFamily'
    | 'fontWeightBoost'
    | 'proseAlign'
    | 'runningChromeMode'
    | 'pdfViewMode'
    | 'pdfCoverAlone'
    | 'pdfRotationDeg'
    | 'pdfPageRotations'
  >
>;

export interface TocItem {
  id: string;
  label: string;
  href: string;
  subitems: TocItem[];
}

export interface ChapterTick {
  fraction: number;
  label: string;
  href?: string;
  pageNumber?: number;
}

export interface ReadingLocation {
  cfi: string;
  fraction: number;
  sectionIndex: number;
  tocLabel: string | null;
  tocHref: string | null;
  sectionTimeLeftMin?: number | null;
  bookTimeLeftMin?: number | null;
  pageInSection?: number | null;
  pagesInSection?: number | null;
}
