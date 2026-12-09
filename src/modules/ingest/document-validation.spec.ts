import { describe, expect, it } from 'vitest';

import {
  assertDocumentSize,
  assertPageLimit,
  computeContentMd5,
  DocumentValidationError,
  MAX_DOCUMENT_PAGES,
  MAX_DOCUMENT_SIZE_BYTES,
  parsePageCount,
} from './document-validation';

describe('document validation', () => {
  it('pins the SPEC O7 limits', () => {
    expect(MAX_DOCUMENT_SIZE_BYTES).toBe(50 * 1024 * 1024);
    expect(MAX_DOCUMENT_PAGES).toBe(300);
  });

  it('computes a stable md5 hex digest', () => {
    expect(computeContentMd5(Buffer.from('hello'))).toBe('5d41402abc4b2a76b9719d911017c592');
  });

  it('accepts documents up to 50MB and rejects larger ones', () => {
    expect(() => assertDocumentSize(50 * 1024 * 1024)).not.toThrow();
    expect(() => assertDocumentSize(50 * 1024 * 1024 + 1)).toThrowError(DocumentValidationError);

    try {
      assertDocumentSize(50 * 1024 * 1024 + 1);
    } catch (error) {
      expect((error as DocumentValidationError).code).toBe('TOO_LARGE');
    }
  });

  it('parses a page count from parser metadata', () => {
    expect(parsePageCount({ page_count: '12' })).toBe(12);
    expect(parsePageCount({ page_count: '0' })).toBeNull();
    expect(parsePageCount({ page_count: 'many' })).toBeNull();
    expect(parsePageCount({})).toBeNull();
  });

  it('accepts up to 300 pages and rejects more', () => {
    expect(() => assertPageLimit(300)).not.toThrow();
    expect(() => assertPageLimit(null)).not.toThrow();
    expect(() => assertPageLimit(301)).toThrowError(DocumentValidationError);

    try {
      assertPageLimit(301);
    } catch (error) {
      expect((error as DocumentValidationError).code).toBe('TOO_MANY_PAGES');
    }
  });
});
