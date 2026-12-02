import { describe, expect, it } from 'vitest';
import { encodePdfAnchor, parsePdfAnchor } from '../PdfReaderEngine';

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
