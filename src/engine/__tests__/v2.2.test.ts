import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  computeSafeCanvasDpr,
  createPdfRangeTransport,
  MAX_PDF_CANVAS_PIXELS,
  PDF_STREAMING_THRESHOLD_BYTES,
} from '../pdfRangeTransport';
import {
  attachCodeBlockCopyButtons,
  CODE_COPY_BTN_CLASS,
  extractAndSanitizeFootnote,
  extractPreCodeText,
  isFootnoteLinkElement,
  isSameEpubHistoryEntry,
  type EpubHistoryEntry,
} from '../epubFeatures';
import { NavigationHistory } from '../navigationHistory';

interface MockNode {
  nodeType: number;
  tagName?: string;
  textContent: string;
  className?: string;
  attrs?: Record<string, string>;
  childNodes: MockNode[];
  parentElement: MockNode | null;
  nextElementSibling?: MockNode | null;
  getAttribute?: (name: string) => string | null;
  getAttributeNS?: (_ns: string, name: string) => string | null;
  setAttribute?: (name: string, val: string) => void;
  removeAttribute?: (name: string) => void;
  querySelector?: (sel: string) => MockNode | null;
  querySelectorAll?: (sel: string) => MockNode[];
  appendChild?: (child: MockNode) => MockNode;
  remove?: () => void;
  cloneNode?: (deep?: boolean) => MockNode;
  addEventListener?: () => void;
}

function makeText(text: string): MockNode {
  return {
    nodeType: 3,
    textContent: text,
    childNodes: [],
    parentElement: null,
  };
}

function makeEl(
  tag: string,
  attrs: Record<string, string> = {},
  children: MockNode[] = [],
): MockNode {
  const el: MockNode = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    attrs: { ...attrs },
    className: attrs.class ?? '',
    childNodes: [],
    parentElement: null,
    nextElementSibling: null,
    get textContent() {
      return this.childNodes.map((c) => c.textContent).join('');
    },
    set textContent(v: string) {
      this.childNodes = [makeText(v)];
    },
    getAttribute(name: string) {
      if (name === 'class' && this.className) return this.className;
      return this.attrs?.[name] ?? null;
    },
    getAttributeNS(_ns: string, name: string) {
      return this.attrs?.[`epub:${name}`] ?? null;
    },
    setAttribute(name: string, val: string) {
      this.attrs![name] = val;
      if (name === 'class') this.className = val;
    },
    removeAttribute(name: string) {
      delete this.attrs![name];
    },
    appendChild(child: MockNode) {
      child.parentElement = this;
      this.childNodes.push(child);
      return child;
    },
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.childNodes.indexOf(this);
      if (idx >= 0) this.parentElement.childNodes.splice(idx, 1);
      this.parentElement = null;
    },
    querySelector(sel: string) {
      const list = this.querySelectorAll!(sel);
      return list[0] ?? null;
    },
    querySelectorAll(sel: string) {
      const out: MockNode[] = [];
      const walk = (n: MockNode) => {
        for (const c of n.childNodes) {
          if (c.nodeType === 1) {
            if (sel.startsWith('.')) {
              const cls = (c.getAttribute?.('class') ?? '').split(/\s+/);
              if (cls.includes(sel.slice(1))) out.push(c);
            } else if (c.tagName === sel.toUpperCase()) {
              out.push(c);
            }
            walk(c);
          }
        }
      };
      walk(this);
      return out;
    },
    cloneNode(deep = false) {
      const clonedChildren = deep
        ? this.childNodes.map((c) => (c.nodeType === 1 ? c.cloneNode!(true) : makeText(c.textContent)))
        : [];
      return makeEl(this.tagName!, { ...(this.attrs ?? {}), ...(this.className ? { class: this.className } : {}) }, clonedChildren);
    },
    addEventListener() {},
  };

  for (const child of children) {
    el.appendChild!(child);
  }
  return el;
}

describe('v2.2 PDF RangeTransport & Canvas Pixel Budget', () => {
  it('caps DPR smoothly when page dimensions would exceed MAX_PDF_CANVAS_PIXELS', () => {
    expect(computeSafeCanvasDpr(900, 1200, 2)).toBe(2);

    // 200% zoomed page on 2.5x display caps DPR smoothly inside the 12M pixel budget
    const capped = computeSafeCanvasDpr(2200, 3100, 2.5);
    expect(capped).toBeLessThan(2.5);
    expect(capped).toBeGreaterThan(1);
    expect(2200 * 3100 * capped * capped).toBeLessThanOrEqual(MAX_PDF_CANVAS_PIXELS + 100);

    // Extremely huge CSS canvas never drops below 1x DPR
    expect(computeSafeCanvasDpr(3000, 4200, 2.5)).toBe(1);
  });

  it('streams requested byte ranges via PDFDataRangeTransport and ignores late chunks after abort', async () => {
    const received: Array<{ begin: number; bytes: number[] }> = [];

    class FakeBaseTransport {
      length: number;
      initialData: Uint8Array | null;
      constructor(length: number, initialData: Uint8Array | null) {
        this.length = length;
        this.initialData = initialData;
      }
      onDataRange(begin: number, chunk: Uint8Array | null) {
        received.push({ begin, bytes: chunk ? Array.from(chunk) : [] });
      }
      requestDataRange(_begin: number, _end: number) {}
      abort() {}
    }

    let resolveLate!: (chunk: Uint8Array) => void;
    const readRange = vi
      .fn<(offset: number, length: number) => Promise<Uint8Array>>()
      .mockResolvedValueOnce(new Uint8Array([10, 20, 30, 40]))
      .mockImplementationOnce(
        () =>
          new Promise<Uint8Array>((resolve) => {
            resolveLate = resolve;
          }),
      );

    const transport = createPdfRangeTransport(
      { PDFDataRangeTransport: FakeBaseTransport } as unknown as typeof import('pdfjs-dist'),
      { fileSize: 1024, readRange },
      new Uint8Array([1, 2, 3]),
    );

    transport.requestDataRange(100, 104);
    await Promise.resolve();
    await Promise.resolve();
    expect(readRange).toHaveBeenCalledWith(100, 4);
    expect(received).toEqual([{ begin: 100, bytes: [10, 20, 30, 40] }]);

    transport.requestDataRange(200, 204);
    transport.abort();
    resolveLate(new Uint8Array([99, 98, 97, 96]));
    await Promise.resolve();
    await Promise.resolve();
    expect(received).toHaveLength(1);
    expect(PDF_STREAMING_THRESHOLD_BYTES).toBe(4 * 1024 * 1024);
  });
});

describe('v2.2 EPUB Footnote Detection & Sanitization', () => {
  it('classifies epub:type noteref, ARIA doc-noteref, and superscript numeric refs accurately', () => {
    const a1 = makeEl('a', { 'epub:type': 'noteref', href: '#fn1' }, [makeText('1')]);
    const a2 = makeEl('a', { role: 'doc-noteref', href: '#fn2' }, [makeText('[2]')]);
    const supWrap = makeEl('sup');
    const a3 = makeEl('a', { href: '#fn3' }, [makeText('3')]);
    supWrap.appendChild!(a3);
    const a4 = makeEl('a', { role: 'doc-backlink', href: '#ref1' }, [makeText('↩')]);
    const a5 = makeEl('a', { href: 'ch2.xhtml' }, [makeText('Chapter 2')]);

    expect(isFootnoteLinkElement(a1 as unknown as Element)).toBe(true);
    expect(isFootnoteLinkElement(a2 as unknown as Element)).toBe(true);
    expect(isFootnoteLinkElement(a3 as unknown as Element)).toBe(true);
    expect(isFootnoteLinkElement(a4 as unknown as Element)).toBe(false);
    expect(isFootnoteLinkElement(a5 as unknown as Element)).toBe(false);
  });

  it('extracts footnote HTML, strips scripts and backlinks, and rejects full-body anchors', () => {
    const aside = makeEl('aside', { id: 'fn1', role: 'doc-footnote' }, [
      makeEl('p', {}, [
        makeText('See '),
        makeEl('em', {}, [makeText('Knuth')]),
        makeText(', '),
        makeEl('code', {}, [makeText('TAOCP')]),
        makeText(' Vol. 3.'),
        makeEl('script', {}, [makeText('alert(1)')]),
        makeEl('a', { role: 'doc-backlink', href: '#ref1' }, [makeText('↩')]),
      ]),
    ]);
    const body = makeEl('body', {}, [aside]);
    const doc = { body, documentElement: makeEl('html', {}, [body]) } as unknown as Document;

    const preview = extractAndSanitizeFootnote(doc, aside as unknown as Element, 'notes.xhtml#fn1');
    expect(preview).not.toBeNull();
    expect(preview!.title).toBe('Footnote');
    expect(preview!.html).toContain('<em>Knuth</em>');
    expect(preview!.html).toContain('<code>TAOCP</code>');
    expect(preview!.html).not.toContain('<script>');
    expect(preview!.html).not.toContain('alert(1)');
    expect(preview!.html).not.toContain('↩');

    expect(extractAndSanitizeFootnote(doc, body as unknown as Element, 'ch2.xhtml')).toBeNull();
  });
});

describe('v2.2 EPUB Code-Block Copy & History Stack', () => {
  it('attaches copy buttons idempotently and excludes button text from copied code', () => {
    const pre1 = makeEl('pre', { id: 'p1' }, [
      makeEl('code', {}, [makeText('fn main() {\n    println!("hello");\n}')]),
    ]);
    const pre2 = makeEl('pre', { id: 'p2' }, [makeText('x=1')]);
    const body = makeEl('body', {}, [pre1, pre2]);
    const fakeDoc = {
      querySelectorAll: (sel: string) => body.querySelectorAll!(sel),
      createElement: (tag: string) => makeEl(tag),
    } as unknown as Document;

    expect(attachCodeBlockCopyButtons(fakeDoc)).toBe(1);
    expect(attachCodeBlockCopyButtons(fakeDoc)).toBe(0); // Idempotent

    expect(pre1.querySelectorAll!(`.${CODE_COPY_BTN_CLASS}`)).toHaveLength(1);
    expect(extractPreCodeText(pre1 as unknown as Element)).toBe(
      'fn main() {\n    println!("hello");\n}',
    );
    expect(extractPreCodeText(pre1 as unknown as Element)).not.toContain('Copy');
  });

  it('tracks EPUB CFI jump history cleanly with deduplication', () => {
    const history = new NavigationHistory<EpubHistoryEntry>(isSameEpubHistoryEntry, 20);
    history.push({ cfi: 'epubcfi(/6/4!/4/2)', label: 'Chapter 1' });
    history.push({ cfi: 'epubcfi(/6/4!/4/2)', label: 'Chapter 1' });
    expect(history.backCount).toBe(1);

    const prev = history.goBack({ cfi: 'epubcfi(/6/12!/4/8)', label: 'Chapter 5' });
    expect(prev?.cfi).toBe('epubcfi(/6/4!/4/2)');
    expect(history.canGoForward).toBe(true);
  });

  it('preserves v2.2 unified reader integration contracts', () => {
    const readerSrc = readFileSync(resolve(__dirname, '../../pages/ReaderPage.tsx'), 'utf8');
    expect(readerSrc).toContain('PDF_STREAMING_THRESHOLD_BYTES');
    expect(readerSrc).toContain('openBookFromRange');
    expect(readerSrc).toContain('exportFirstPageCover');
    expect(readerSrc).toContain('<FootnotePopover');
    expect(readerSrc).toContain('<ShortcutsModal');
  });
});
