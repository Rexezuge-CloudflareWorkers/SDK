import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { defineEndpoint, isFilePattern, isJsonOrMultipartBody, patternPrefix, WILDCARD_FAMILIES } from './index.ts';
import type { EndpointInput, EndpointServerInput } from './index.ts';

const base = { method: 'POST', path: '/u', auth: 'public', response: null } as const;
const bad =
  (body: unknown): (() => unknown) =>
  (): unknown =>
    defineEndpoint({ ...base, body } as never);
const files = (spec: Record<string, unknown>): { kind: 'multipart'; files: Record<string, unknown> } => ({
  kind: 'multipart',
  files: spec,
});

describe('wildcard media types', () => {
  it.each(['image/*', 'video/*', 'audio/*', 'text/*'])('accepts %s next to exact types', (family) => {
    const endpoint = defineEndpoint({ ...base, body: files({ a: { maxBytes: 1, mediaTypes: [family, 'application/pdf'] } }) } as never);
    expect(Object.isFrozen((endpoint as { body: unknown }).body)).toBe(true);
    expect(WILDCARD_FAMILIES).toContain(family.slice(0, -2));
  });

  it('refuses a bare */*, any other family and a partial wildcard at definition time', () => {
    expect(bad(files({ a: { maxBytes: 1, mediaTypes: ['*/*'] } }))).toThrow(/bare any-type wildcard/);
    expect(bad(files({ a: { maxBytes: 1, mediaTypes: ['application/*'] } }))).toThrow(/wildcard family/);
    expect(bad(files({ a: { maxBytes: 1, mediaTypes: ['*/png'] } }))).toThrow(/exact/);
    expect(bad(files({ a: { maxBytes: 1, mediaTypes: ['image/*;q=1'] } }))).toThrow(/exact/);
    expect(bad(files({ a: { maxBytes: 1, mediaTypes: ['IMAGE/*'] } }))).toThrow();
  });
});

describe('indexed file patterns', () => {
  const ok = { pattern: 'files[n]', maxCount: 10, maxBytes: 100, mediaTypes: ['image/*'] } as const;

  it('defines a pattern, freezes it and types the handler files as File[]', () => {
    const endpoint = defineEndpoint({
      ...base,
      body: { kind: 'multipart', files: { files: { ...ok, optional: true }, cover: { maxBytes: 5, mediaTypes: ['image/png'] } } },
    });
    expect(isFilePattern(endpoint.body.files.files)).toBe(true);
    expect(isFilePattern(endpoint.body.files.cover)).toBe(false);
    expect(patternPrefix('files[n]')).toBe('files');
    expect(Object.isFrozen(endpoint.body.files.files)).toBe(true);
    expectTypeOf<EndpointServerInput<typeof endpoint>['body']['files']['files']>().toEqualTypeOf<File[]>();
    expectTypeOf<EndpointServerInput<typeof endpoint>['body']['files']['cover']>().toEqualTypeOf<File>();
  });

  it.each([
    ['no [n]', { ...ok, pattern: 'files' }, /pattern/],
    ['an inline index', { ...ok, pattern: 'files[0]' }, /pattern/],
    ['no name', { ...ok, pattern: '[n]' }, /pattern/],
    ['a bad name', { ...ok, pattern: 'fi les[n]' }, /pattern/],
    ['maxCount 0', { ...ok, maxCount: 0 }, /maxCount/],
    ['maxCount 101', { ...ok, maxCount: 101 }, /maxCount/],
    ['a fractional maxCount', { ...ok, maxCount: 1.5 }, /maxCount/],
    ['no maxCount', { pattern: 'files[n]', maxBytes: 1, mediaTypes: ['image/*'] }, /maxCount/],
    ['maxBytes 0', { ...ok, maxBytes: 0 }, /maxBytes/],
    ['maxTotalBytes 0', { ...ok, maxTotalBytes: 0 }, /maxTotalBytes/],
    ['maxTotalBytes above the product', { ...ok, maxTotalBytes: 1001 }, /exceeds/],
    ['a bare wildcard', { ...ok, mediaTypes: ['*/*'] }, /bare any-type wildcard/],
  ])('refuses %s', (_label, spec, message) => {
    expect(bad(files({ files: spec }))).toThrow(message);
  });

  it('accepts a maxTotalBytes at or below the product', () => {
    expect(bad(files({ files: { ...ok, maxTotalBytes: 1000 } }))).not.toThrow();
    expect(bad(files({ files: { ...ok, maxTotalBytes: 1 } }))).not.toThrow();
  });

  it('refuses a pattern whose prefix clashes with another file, a pattern or a field', () => {
    expect(bad(files({ files: ok, other: { ...ok, pattern: 'files[n]' } }))).toThrow(/declared twice/);
    expect(bad(files({ files: ok, file: { maxBytes: 1, mediaTypes: ['a/b'] }, x: { ...ok, pattern: 'file[n]' } }))).toThrow(
      /declared twice/,
    );
    expect(bad({ kind: 'multipart', fields: z.object({ files: z.string() }), files: { x: { ...ok, pattern: 'files[n]' } } })).toThrow(
      /both a field and a file/,
    );
  });
});

describe('json-or-multipart bodies', () => {
  const json = z.object({ content: z.string() });
  const endpoint = defineEndpoint({
    method: 'POST',
    path: '/webhooks/:id',
    auth: 'public',
    params: z.object({ id: z.string() }),
    body: {
      kind: 'json-or-multipart',
      json,
      multipart: {
        jsonField: 'payload_json',
        files: { files: { pattern: 'files[n]', maxCount: 3, maxBytes: 10, mediaTypes: ['image/*'], optional: true } },
      },
    },
    response: null,
  });

  it('is frozen, branded, and implies 400, 413 and 415', () => {
    expect(isJsonOrMultipartBody(endpoint.body)).toBe(true);
    expect(isJsonOrMultipartBody(json)).toBe(false);
    expect(Object.isFrozen(endpoint.body)).toBe(true);
    expect(Object.isFrozen(endpoint.body.multipart)).toBe(true);
    expect(Object.isFrozen(endpoint.body.multipart.files.files)).toBe(true);
    expect(endpoint.errorResponses.map((entry) => entry.status)).toEqual([400, 413, 415, 500]);
  });

  it('types the client input as the JSON input or FormData, and the handler input as { json, files }', () => {
    expectTypeOf<EndpointInput<typeof endpoint>['body']>().toEqualTypeOf<FormData | { content: string }>();
    expectTypeOf<EndpointServerInput<typeof endpoint>['body']['json']>().toEqualTypeOf<{ content: string }>();
    expectTypeOf<EndpointServerInput<typeof endpoint>['body']['files']['files']>().toEqualTypeOf<File[]>();
  });

  const multipart = { jsonField: 'payload_json', files: { f: { maxBytes: 1, mediaTypes: ['image/png'], optional: true } } };
  it('refuses a malformed declaration', () => {
    const kind = 'json-or-multipart';
    expect(bad({ kind, multipart })).toThrow(/json zod schema/);
    expect(bad({ kind, json: {}, multipart })).toThrow(/json zod schema/);
    expect(bad({ kind, json })).toThrow(/multipart declaration/);
    expect(bad({ kind, json, multipart: { ...multipart, jsonField: '' } })).toThrow(/jsonField/);
    expect(bad({ kind, json, multipart: { ...multipart, jsonField: 'a b' } })).toThrow(/jsonField/);
    expect(bad({ kind, json, multipart: { ...multipart, jsonField: '__proto__' } })).toThrow(/jsonField/);
    expect(bad({ kind, json, multipart: { jsonField: 'payload_json', files: {} } })).toThrow(/at least one file/);
    expect(bad({ kind, json, multipart: { jsonField: 'f', files: multipart.files } })).toThrow(/both the jsonField and a file/);
    expect(bad({ kind, json, multipart: { jsonField: 'p', files: { f: { maxBytes: 1, mediaTypes: ['image/png'] } } } })).toThrow(
      /must be optional/,
    );
    expect(bad({ kind, json, multipart: { jsonField: 'p', files: { f: { maxBytes: 1, mediaTypes: ['*/*'], optional: true } } } })).toThrow(
      /bare any-type wildcard/,
    );
    expect(bad({ kind, json, multipart })).not.toThrow();
  });

  it('refuses an own __proto__ key as a part name, however the object was built', () => {
    const files = JSON.parse('{"__proto__":{"maxBytes":1,"mediaTypes":["a/b"]}}') as Record<string, unknown>;
    expect(bad({ kind: 'multipart', files })).toThrow(/part name/);
    const fields = z.object({ ['__proto__']: z.string() });
    expect(bad({ kind: 'multipart', fields, files: { a: { maxBytes: 1, mediaTypes: ['a/b'] } } })).toThrow(/part name/);
  });

  it('refuses a GET', () => {
    expect(() =>
      defineEndpoint({
        method: 'GET',
        path: '/u',
        auth: 'public',
        response: null,
        body: { kind: 'json-or-multipart', json, multipart },
      } as never),
    ).toThrow(/GET endpoint cannot declare a body/);
  });
});
