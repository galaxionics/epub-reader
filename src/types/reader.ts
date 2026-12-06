export type ThemePreset = 'default' | 'sepia' | 'soft-gray' | 'dark' | 'custom';
export type WidthMode = 'auto' | 'fixed' | 'fit-width';
export type PdfDarkStyle = 'soft' | 'ink';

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
  >
>;

export interface TocItem {
  id: string;
  label: string;
  href: string;
  subitems: TocItem[];
}

export interface ReadingLocation {
  cfi: string;
  fraction: number;
  sectionIndex: number;
  tocLabel: string | null;
  tocHref: string | null;
}
