import { describe, expect, it } from 'vitest';
import { ACTIVE_CONTENT_MEDIA_TYPES, isActiveContentType, looksLikeActiveContent } from './index.ts';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('active content denylist', () => {
  it.each([
    'image/svg+xml',
    'text/html',
    'text/javascript',
    'text/ecmascript',
    'text/xml',
    'text/xsl',
    'application/xhtml+xml',
    'application/xml',
    'application/atom+xml',
    'image/vnd.example+xml',
  ])('treats %s as active content', (type) => {
    expect(isActiveContentType(type)).toBe(true);
  });

  it.each(['image/png', 'text/plain', 'text/csv', 'video/mp4', 'audio/mpeg', 'application/pdf'])('does not list %s', (type) => {
    expect(isActiveContentType(type)).toBe(false);
  });

  it('is one frozen list', () => {
    expect(Object.isFrozen(ACTIVE_CONTENT_MEDIA_TYPES)).toBe(true);
    expect(ACTIVE_CONTENT_MEDIA_TYPES).toEqual(expect.arrayContaining(['image/svg+xml', 'text/html', 'text/xsl']));
  });
});

describe('looksLikeActiveContent', () => {
  it.each([
    '<?xml version="1.0"?><svg/>',
    '<svg xmlns="http://www.w3.org/2000/svg"/>',
    '<!DOCTYPE html><html>',
    '<HTML>',
    '  \n\t<svg/>',
    '<script>alert(1)</script>',
  ])('flags %j', (text) => {
    expect(looksLikeActiveContent(bytes(text))).toBe(true);
  });

  it('sees through a UTF-8 BOM and UTF-16 BOMs', () => {
    expect(looksLikeActiveContent(new Uint8Array([0xef, 0xbb, 0xbf, ...bytes('  <svg/>')]))).toBe(true);
    const le = [0xff, 0xfe, ...[...'<svg/>'].flatMap((c) => [c.charCodeAt(0), 0])];
    const be = [0xfe, 0xff, ...[...'<svg/>'].flatMap((c) => [0, c.charCodeAt(0)])];
    expect(looksLikeActiveContent(new Uint8Array(le))).toBe(true);
    expect(looksLikeActiveContent(new Uint8Array(be))).toBe(true);
  });

  it('leaves ordinary content alone', () => {
    expect(looksLikeActiveContent(bytes('hello <svg/> later'))).toBe(false);
    expect(looksLikeActiveContent(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
    expect(looksLikeActiveContent(new Uint8Array())).toBe(false);
  });
});
