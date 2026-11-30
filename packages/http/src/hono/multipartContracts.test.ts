import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { createApiApp } from './createApiApp.ts';
import { matchesSignature, MultipartRegistry } from './multipart.ts';
import { schemaFromEndpoint } from './contracts.ts';

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0];

const contract = defineContract({
  upload: defineEndpoint({
    method: 'POST',
    path: '/user/images',
    auth: 'public',
    summary: 'Upload an image',
    body: {
      kind: 'multipart',
      fields: z.object({ title: z.string().min(1), tag: z.string().optional() }),
      files: {
        image: { maxBytes: 64, mediaTypes: ['image/png', 'image/jpeg'] },
        note: { maxBytes: 64, mediaTypes: ['text/plain'], optional: true },
      },
    },
    response: z.object({ title: z.string(), size: z.number(), hasNote: z.boolean() }),
  }),
  replace: defineEndpoint({
    method: 'PUT',
    path: '/user/images/:id',
    auth: 'public',
    params: z.object({ id: z.string() }),
    body: { kind: 'multipart', files: { image: { maxBytes: 64, mediaTypes: ['image/png'] } } },
    response: null,
  }),
  search: defineEndpoint({
    method: 'GET',
    path: '/user/search',
    auth: 'public',
    query: z.object({ q: z.string(), tags: z.array(z.string()).optional() }),
    response: z.object({ q: z.string(), tags: z.array(z.string()).nullable() }),
  }),
  json: defineEndpoint({
    method: 'POST',
    path: '/user/json',
    auth: 'public',
    body: z.object({ a: z.string() }),
    response: z.object({ a: z.string() }),
  }),
});

function app(extra: Parameters<typeof createApiApp>[0] = {}): ReturnType<typeof createApiApp> {
  return createApiApp({
    logger: () => silent,
    docs: { url: '/docs', openapiUrl: '/openapi.json' },
    hardening: { origin: { allowMissingOrigin: true }, maxBodyBytes: 4096 },
    routes: (a, { registerContract }) =>
      registerContract(contract, {
        upload: ({ body }) => ({ title: body.fields.title, size: body.files.image.size, hasNote: body.files.note !== undefined }),
        replace: () => null,
        search: ({ query }) => ({ q: query.q, tags: query.tags ?? null }),
        json: ({ body }) => body,
      }),
    ...extra,
  });
}

const png = (bytes: number[] = PNG): File => new File([new Uint8Array(bytes)], 'a.png', { type: 'image/png' });

function form(parts: Record<string, string | File>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(parts)) data.append(name, value);
  return data;
}

const send = async (path: string, body: FormData | string, init: RequestInit = {}): Promise<Response> =>
  app().request(path, { method: 'POST', body, ...init });

describe('multipart contract endpoints', () => {
  it('parses fields and files, and admits multipart on its route without any exclude', async () => {
    const response = await send('/user/images', form({ title: 'cat', image: png() }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ title: 'cat', size: PNG.length, hasNote: false });
    const withNote = await send(
      '/user/images',
      form({ title: 'cat', image: png(), note: new File(['hi'], 'n.txt', { type: 'text/plain' }) }),
    );
    expect(((await withNote.json()) as { hasNote: boolean }).hasNote).toBe(true);
  });

  it('is admitted for its own method and path only: another route still wants JSON', async () => {
    const other = await send('/user/json', form({ a: 'x' }));
    expect(other.status).toBe(415);
    const wrongMethod = await app().request('/user/images', { method: 'PATCH', body: form({ title: 'x' }) });
    expect(wrongMethod.status).not.toBe(200);
    // and a JSON body on the multipart route is refused by the guard
    const json = await send('/user/images', '{"title":"x"}', { headers: { 'content-type': 'application/json' } });
    expect(json.status).toBe(415);
  });

  it('matches template paths segment by segment', async () => {
    expect((await app().request('/user/images/abc', { method: 'PUT', body: form({ image: png() }) })).status).toBe(204);
    expect((await app().request('/user/images/', { method: 'PUT', body: form({ image: png() }) })).status).not.toBe(204);
    const registry = new MultipartRegistry();
    registry.add('POST', '/files/:path*');
    expect(registry.admits('post', '/files/a/b')).toBe(true);
    expect(registry.admits('POST', '/files')).toBe(false);
    expect(registry.admits('POST', '/other/a')).toBe(false);
  });

  it('rejects unknown, repeated and mistyped parts with 400', async () => {
    expect((await send('/user/images', form({ title: 'x', image: png(), extra: 'y' }))).status).toBe(400);
    const repeated = form({ title: 'x', image: png() });
    repeated.append('title', 'again');
    expect((await send('/user/images', repeated)).status).toBe(400);
    expect((await send('/user/images', form({ title: png(), image: png() }))).status).toBe(400);
    expect((await send('/user/images', form({ title: 'x', image: 'not a file' }))).status).toBe(400);
    expect((await send('/user/images', form({ image: png() }))).status).toBe(400);
    expect((await send('/user/images', form({ title: 'x' }))).status).toBe(400);
    const echoed = await send('/user/images', form({ title: 'x', image: png(), 'secret-part-name': 'v' }));
    expect(await echoed.text()).not.toContain('secret-part-name');
  });

  it('rejects a body that is not parseable multipart with 400', async () => {
    const response = await send('/user/images', 'garbage', { headers: { 'content-type': 'multipart/form-data; boundary=xyz' } });
    expect(response.status).toBe(400);
  });

  it('enforces the per-file size with 413', async () => {
    const big = new File([new Uint8Array(65)], 'a.png', { type: 'image/png' });
    expect((await send('/user/images', form({ title: 'x', image: big }))).status).toBe(413);
  });

  it('checks the declared media type and the magic bytes', async () => {
    const gif = new File([new Uint8Array(PNG)], 'a.gif', { type: 'image/gif' });
    expect((await send('/user/images', form({ title: 'x', image: gif }))).status).toBe(415);
    const script = new File(['<script>alert(1)</script>'], 'a.png', { type: 'image/png' });
    expect((await send('/user/images', form({ title: 'x', image: script }))).status).toBe(415);
    const jpegAsPng = new File([new Uint8Array(JPEG)], 'a.png', { type: 'image/png' });
    expect((await send('/user/images', form({ title: 'x', image: jpegAsPng }))).status).toBe(415);
    const jpeg = new File([new Uint8Array(JPEG)], 'a.jpg', { type: 'image/jpeg; charset=x' });
    expect((await send('/user/images', form({ title: 'x', image: jpeg }))).status).toBe(200);
    const note = new File(['x'], 'n.txt', { type: 'text/html' });
    expect((await send('/user/images', form({ title: 'x', image: png(), note }))).status).toBe(415);
  });

  it('reports invalid text fields by name, without their values', async () => {
    const response = await send('/user/images', form({ title: '', image: png() }));
    expect(response.status).toBe(400);
    const text = await response.text();
    expect(text).toContain('title');
  });

  it('is still capped by the body limit', async () => {
    const big = form({ title: 'x', image: new File([new Uint8Array(5000)], 'a.png', { type: 'image/png' }) });
    expect((await send('/user/images', big)).status).toBe(413);
  });

  it('documents multipart/form-data in OpenAPI', async () => {
    const spec = (await (await app().request('/openapi.json')).json()) as {
      paths: Record<
        string,
        Record<
          string,
          {
            requestBody?: { content: Record<string, { schema: { properties: Record<string, { format?: string }>; required?: string[] } }> };
          }
        >
      >;
    };
    const content = spec.paths['/user/images']?.post?.requestBody?.content;
    expect(Object.keys(content ?? {})).toEqual(['multipart/form-data']);
    const schema = content?.['multipart/form-data']?.schema;
    expect(schema?.properties.image?.format).toBe('binary');
    expect(schema?.properties.title).toBeDefined();
    expect(schema?.required).toEqual(expect.arrayContaining(['title', 'image']));
    expect(schema?.required).not.toContain('note');
  });

  it('derives the schema without a JSON body', () => {
    const schema = schemaFromEndpoint(contract.upload);
    expect(Object.keys(schema.request?.body?.content ?? {})).toEqual(['multipart/form-data']);
  });

  it('knows the signatures it checks', () => {
    expect(matchesSignature('image/webp', new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe(true);
    expect(matchesSignature('image/avif', new TextEncoder().encode('\0\0\0\u0018ftypavif'))).toBe(true);
    expect(matchesSignature('image/gif', new TextEncoder().encode('GIF89a'))).toBe(true);
    expect(matchesSignature('application/pdf', new TextEncoder().encode('%PDF-1.7'))).toBe(true);
    expect(matchesSignature('image/png', new Uint8Array([1, 2]))).toBe(false);
    expect(matchesSignature('text/csv', new Uint8Array())).toBeNull();
    expect(matchesSignature('constructor', new Uint8Array())).toBeNull();
  });
});

describe('contract query parsing', () => {
  const get = async (query: string): Promise<Response> => app().request(`/user/search${query}`);

  it('keeps an empty value as an empty string instead of null', async () => {
    const response = await get('?q=');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ q: '', tags: null });
  });

  it('keeps empty entries of a repeated parameter and leaves other values alone', async () => {
    const response = await get('?q=a&tags=&tags=x');
    expect(await response.json()).toEqual({ q: 'a', tags: ['', 'x'] });
    expect(await (await get('?q=a%20b')).json()).toEqual({ q: 'a b', tags: null });
  });

  it('still rejects a missing value', async () => {
    expect((await get('')).status).toBe(400);
  });
});
