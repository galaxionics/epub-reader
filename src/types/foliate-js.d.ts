// Pinned foliate-js Git Submodule commit: 78914aef4466eb960965702401634c2cb348e9b1
declare module '*vendor/foliate-js/view.js' {
  export interface FoliateRawTocItem {
    label?: string;
    href?: string;
    id?: string | number;
    subitems?: FoliateRawTocItem[] | null;
  }

  export interface FoliateSection {
    id: string;
    cfi?: string;
    linear?: string;
    load?: () => Promise<string>;
    unload?: () => void;
    createDocument?: () => Promise<Document>;
    resolveHref?: (href: string) => string;
  }

  export interface FoliateResolvedTarget {
    index: number;
    anchor?: (doc: Document) => Element | Range | null;
  }

  export interface FoliateBook {
    toc?: FoliateRawTocItem[] | null;
    sections: FoliateSection[];
    dir?: string;
    metadata?: {
      title?: string;
      language?: string | string[];
      [key: string]: unknown;
    };
    resolveHref?: (href: string) => FoliateResolvedTarget | null;
    isExternal?: (href: string) => boolean;
    destroy?: () => void;
  }

  export interface FoliateSearchSubitem {
    cfi: string;
    excerpt?: {
      pre?: string;
      match?: string;
      post?: string;
    };
  }

  export type FoliateSearchYield =
    | 'done'
    | { progress: number }
    | { label?: string; subitems?: FoliateSearchSubitem[] }
    | { cfi?: string; excerpt?: { pre?: string; match?: string; post?: string } };

  export interface FoliateRelocateDetail {
    fraction?: number;
    section?: { current: number; total: number };
    location?: { current: number; next: number; total: number };
    tocItem?: { label?: string; href?: string; id?: string | number } | null;
    cfi?: string;
    range?: Range;
  }

  export interface FoliateLoadDetail {
    doc: Document;
    index: number;
  }

  export interface FoliateRenderer extends HTMLElement {
    start?: number;
    end?: number;
    size?: number;
    viewSize?: number;
    atStart?: boolean;
    atEnd?: boolean;
    setAttribute(name: string, value: string): void;
    getAttribute(name: string): string | null;
    getContents(): Array<{ doc: Document; index: number; overlayer?: unknown }>;
    setStyles(styles: string | [string, string]): void;
    prev(distance?: number): Promise<void>;
    next(distance?: number): Promise<void>;
    prevSection(): Promise<void>;
    nextSection(): Promise<void>;
    firstSection(): Promise<void>;
    lastSection(): Promise<void>;
    scrollToAnchor(anchor: number | Range | Element, select?: boolean): Promise<void>;
    focusView(): void;
    render(): void;
    destroy(): void;
  }

  export class View extends HTMLElement {
    renderer: FoliateRenderer;
    book: FoliateBook;
    isFixedLayout: boolean;
    lastLocation: FoliateRelocateDetail | null;
    open(file: File | string | FoliateBook): Promise<void>;
    init(opts: { lastLocation?: string; showTextStart?: boolean }): Promise<void>;
    close(): void;
    goTo(target: string | number | { fraction: number }): Promise<unknown>;
    goToTextStart(): Promise<unknown>;
    goToFraction(frac: number): Promise<void>;
    prev(distance?: number): Promise<void>;
    next(distance?: number): Promise<void>;
    deselect(): void;
    search(opts: {
      query: string;
      index?: number;
      wholeWords?: boolean;
      matchCase?: boolean;
      matchDiacritics?: boolean;
      draw?: unknown;
      drawOptions?: Record<string, unknown>;
    }): AsyncGenerator<FoliateSearchYield, void, unknown>;
    clearSearch(): void;
    getCFI(index: number, range?: Range | null): string;
    addAnnotation(
      annotation: { value: string; [key: string]: unknown },
      remove?: boolean,
    ): Promise<{ index: number; label: string } | undefined>;
    deleteAnnotation(annotation: { value: string; [key: string]: unknown }): Promise<unknown>;
  }

  export const makeBook: (file: File | string | unknown) => Promise<FoliateBook>;
}

declare module '*vendor/foliate-js/overlayer.js' {
  export class Overlayer {
    static highlight(rects: DOMRectList | DOMRect[], options?: { color?: string }): SVGElement;
    static outline(rects: DOMRectList | DOMRect[], options?: { color?: string }): SVGElement;
    static underline(rects: DOMRectList | DOMRect[], options?: { color?: string }): SVGElement;
  }
}
