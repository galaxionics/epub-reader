import { describe, expect, it } from 'vitest';
import { computePdfPageWidth, encodePdfAnchor, parsePdfAnchor } from '../PdfReaderEngine';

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

describe('computePdfPageWidth (Fit Width + Scheme A zoom)', () => {
  it('fills full viewport width minus minimal gutter at 100% scale', () => {
    expect(
      computePdfPageWidth({
        widthMode: 'fit-width',
        maxWidthPx: 760,
        fontScale: 100,
        viewportWidth: 1920,
      }),
    ).toBe(1896);
  });

  it('scales proportionally relative to full viewport width under Scheme A', () => {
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
        fontScale: 80,
        viewportWidth: 1224,
      }),
    ).toBe(960);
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
        fontScale: 75,
        viewportWidth: 360,
      }),
    ).toBe(320);
  });
});
