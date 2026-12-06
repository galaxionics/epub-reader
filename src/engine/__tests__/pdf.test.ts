import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computePdfPageWidth, encodePdfAnchor, parsePdfAnchor } from '../PdfReaderEngine';
import { normalizePdfText, unwrapPdfLineBreaks } from '../pdfTextCopy';
import { computeSelectionToolbarPosition } from '../../components/reader/PdfSelectionToolbar';

describe('PdfReaderEngine anchor codec', () => {
  it('encodes and parses valid page and scroll offset anchors', () => {
    const encoded = encodePdfAnchor(42, 0.3756);
    expect(encoded).toBe('pdf:p=42&y=0.3756');
    expect(parsePdfAnchor(encoded)).toEqual({ page: 42, yRatio: 0.3756 });
  });

  it('clamps out-of-range page and scroll offsets safely', () => {
    expect(encodePdfAnchor(0, -0.5)).toBe('pdf:p=1&y=0.0000');
    expect(encodePdfAnchor(12.9, 1.8)).toBe('pdf:p=12&y=1.0000');
    expect(parsePdfAnchor('pdf:p=10&y=2.5')).toEqual({ page: 10, yRatio: 1 });
  });

  it('returns null for non-PDF anchors (such as EPUB CFIs) or invalid strings', () => {
    expect(parsePdfAnchor('epubcfi(/6/4!/4/2)')).toBeNull();
    expect(parsePdfAnchor('pdf:p=0&y=0.1')).toBeNull();
    expect(parsePdfAnchor('pdf:p=abc&y=0.1')).toBeNull();
    expect(parsePdfAnchor(null)).toBeNull();
    expect(parsePdfAnchor('')).toBeNull();
  });
});

describe('computePdfPageWidth (Auto, Fit Width & Fixed zoom)', () => {
  it('caps auto mode at comfortable 900px baseline on wide viewports and shrinks on narrow viewports', () => {
    expect(
      computePdfPageWidth({
        widthMode: 'auto',
        maxWidthPx: 760,
        fontScale: 100,
        viewportWidth: 1920,
      }),
    ).toBe(900);

    expect(
      computePdfPageWidth({
        widthMode: 'auto',
        maxWidthPx: 760,
        fontScale: 100,
        viewportWidth: 1200,
      }),
    ).toBe(900);

    // Narrow viewport (800 - 48 = 752 < 900) adapts cleanly to available width
    expect(
      computePdfPageWidth({
        widthMode: 'auto',
        maxWidthPx: 760,
        fontScale: 100,
        viewportWidth: 800,
      }),
    ).toBe(752);

    // Supports zooming down to 50%
    expect(
      computePdfPageWidth({
        widthMode: 'auto',
        maxWidthPx: 760,
        fontScale: 50,
        viewportWidth: 1920,
      }),
    ).toBe(450);
  });

  it('fills full viewport width minus minimal gutter at 100% scale in fit-width mode', () => {
    expect(
      computePdfPageWidth({
        widthMode: 'fit-width',
        maxWidthPx: 760,
        fontScale: 100,
        viewportWidth: 1920,
      }),
    ).toBe(1896);
  });

  it('scales proportionally relative to full viewport width under fit-width', () => {
    // Base width on 1224px viewport = 1200px
    expect(
      computePdfPageWidth({
        widthMode: 'fit-width',
        maxWidthPx: 760,
        fontScale: 125,
        viewportWidth: 1224,
      }),
    ).toBe(1500);

    expect(
      computePdfPageWidth({
        widthMode: 'fit-width',
        maxWidthPx: 760,
        fontScale: 50,
        viewportWidth: 1224,
      }),
    ).toBe(600);
  });

  it('uses maxWidthPx in fixed mode and respects minimum width clamp', () => {
    expect(
      computePdfPageWidth({
        widthMode: 'fixed',
        maxWidthPx: 760,
        fontScale: 100,
        viewportWidth: 1920,
      }),
    ).toBe(760);

    expect(
      computePdfPageWidth({
        widthMode: 'fit-width',
        maxWidthPx: 760,
        fontScale: 50,
        viewportWidth: 360,
      }),
    ).toBe(320);
  });
});

describe('PDF text copy normalization and line-break joining', () => {
  it('normalizes PDF ligatures, NBSP, null bytes, soft hyphens, and line endings', () => {
    const raw = 'ef\ufb01cient\u00a0work\ufb02ow\x00\u00ad  \r\n\tindented\x07line\r\n\r\n\r\nnext';
    expect(normalizePdfText(raw)).toBe('efficient workflow\n\tindentedline\n\nnext');
  });

  it('joins wrapped Chinese and mixed CJK/English PDF paragraphs cleanly without stray spaces', () => {
    const raw =
      '与此同时，这一领域的知识体系也发生了显著变化。一方面，深度学习在模\n' +
      '型结构、训练方法和应用范式上不断突破，注意力机制、Transformer、预训练模\n' +
      '型、扩散模型、大语言模型等技术快速发展。';
    expect(unwrapPdfLineBreaks(raw)).toBe(
      '与此同时，这一领域的知识体系也发生了显著变化。一方面，深度学习在模型结构、训练方法和应用范式上不断突破，注意力机制、Transformer、预训练模型、扩散模型、大语言模型等技术快速发展。',
    );
  });

  it('joins wrapped English lines with spaces and merges hyphenated word breaks', () => {
    const raw = 'Neural networks learn represen-\ntations through back-\npropagation across layers.';
    expect(unwrapPdfLineBreaks(raw)).toBe(
      'Neural networks learn representations through backpropagation across layers.',
    );
  });

  it('preserves explicit paragraph breaks, list items, and indented code lines', () => {
    const raw =
      'Intro line one\nline two.\n\n1. First item\n2. Second item\n  const x = 1;';
    expect(unwrapPdfLineBreaks(raw)).toBe(
      'Intro line one line two.\n\n1. First item\n2. Second item\nconst x = 1;',
    );
  });
});

describe('computeSelectionToolbarPosition', () => {
  it('positions centered above normal selections', () => {
    const pos = computeSelectionToolbarPosition(
      { left: 400, top: 300, right: 600, bottom: 330, width: 200, height: 30 },
      1200,
      800,
      180,
      36,
    );
    expect(pos).toEqual({ left: 410, top: 254, visible: true });
  });

  it('flips below the selection when near the top edge and clamps horizontally', () => {
    const pos = computeSelectionToolbarPosition(
      { left: 4, top: 20, right: 80, bottom: 48, width: 76, height: 28 },
      1200,
      800,
      180,
      36,
    );
    expect(pos).toEqual({ left: 12, top: 64, visible: true });
  });

  it('hides cleanly when selection scrolls outside the viewport', () => {
    const offscreen = computeSelectionToolbarPosition(
      { left: 200, top: -80, right: 500, bottom: -10, width: 300, height: 70 },
      1200,
      800,
      180,
      36,
    );
    expect(offscreen.visible).toBe(false);
  });
});

describe('pdfReader.css pdfjs-dist v6 TextLayer contract', () => {
  it('defines all required v6 scale, font-height, transform, rotation, and endOfContent rules', () => {
    const css = readFileSync(resolve(__dirname, '../pdfReader.css'), 'utf8');
    expect(css).toContain('--total-scale-factor');
    expect(css).toContain('--text-scale-factor');
    expect(css).toContain('--min-font-size-inv');
    expect(css).toContain('font-size: calc(var(--text-scale-factor) * var(--font-height))');
    expect(css).toContain('scaleX(var(--scale-x))');
    expect(css).toContain('display: contents');
    expect(css).toContain("[data-main-rotation='90']");
    expect(css).toContain('.pdf-text-layer.selecting .endOfContent');
    expect(css).toContain('br::selection');
  });
});
