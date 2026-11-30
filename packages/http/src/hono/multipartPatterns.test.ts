import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { createApiApp } from './createApiApp.ts';
import { mediaTypeAllowed } from './multipartFiles.ts';

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0];

const Payload = z.object({ content: z.string().min(1).max(20), n: z.number().optional() });

const contract = defineContract({
  media: defineEndpoint({
    method: 'POST',
    path: '/user/media',
    auth: 'public',
    body: {
      kind: 'multipart',
      files: {
        any: { maxBytes: 64, mediaTypes: ['image/*', 'application/pdf'] },
        txt: { maxBytes: 64, mediaTypes: ['text/*'], optional: true },
      },
    },
    response: z.object({ type: z.string() }),
  }),
  gallery: defineEndpoint({
    method: 'POST',
    path: '/user/gallery',
    auth: 'public',
    body: {
      kind: 'multipart',
      fields: z.object({ title: z.string() }),
      files: { files: { pattern: 'files[n]', maxCount: 3, maxBytes: 40, maxTotalBytes: 60, mediaTypes: ['image/png', 'image/jpeg'] } },
    },
    response: z.object({ names: z.array(z.string()), sizes: z.array(z.number()), title: z.string() }),
  }),
  hook: defineEndpoint({
    method: 'POST',
    path: '/user/hook/:id',
    auth: 'public',
    params: z.object({ id: z.string() }),
    body: {
      kind: 'json-or-multipart',
      json: Payload,
      multipart: {
        jsonField: 'payload_json',
        files: {
          files: { pattern: 'files[n]', maxCount: 3, maxBytes: 40, mediaTypes: ['image/png'], optional: true },
          thumb: { maxBytes: 40, mediaTypes: ['image/png'], optional: true },
        },
      },
    },
    response: z.object({ content: z.string(), count: z.number(), thumb: z.boolean() }),
  }),
});

function app(): ReturnType<typeof createApiApp> {
  return createApiApp({
    logger: () => silent,
    docs: { url: '/docs', openapiUrl: '/openapi.json' },
    hardening: { origin: { allowMissingOrigin: true }, maxBodyBytes: 4096 },
    routes: (_a, { registerContract }) =>
      registerContract(contract, {
        media: ({ body }) => ({ type: body.files.any.type }),
        gallery: ({ body }) => ({
          names: body.files.files.map((file) => file.name),
          sizes: body.files.files.map((file) => file.size),
          title: body.fields.title,
        }),
        hook: ({ body }) => ({ content: body.json.content, count: body.files.files.length, thumb: body.files.thumb !== undefined }),
      }),
  });
}

const file = (bytes: number[], type: string, name = 'f'): File => new File([new Uint8Array(bytes)], name, { type });
const png = (name = 'a.png', extra = 0): File => file([...PNG, ...Array.from({ length: extra }, () => 0)], 'image/png', name);
const send = async (path: string, body: FormData | string, headers: Record<string, string> = {}): Promise<Response> =>
  await app().request(path, { method: 'POST', body, headers });
function form(parts: [string, string | File][]): FormData {
  const data = new FormData();
  for (const [name, value] of parts) data.append(name, value);
  return data;
}

describe('wildcard media types', () => {
  it('admits a family member and keeps magic-byte sniffing under the wildcard', async () => {
    expect((await send('/user/media', form([['any', png()]]))).status).toBe(200);
    expect((await send('/user/media', form([['any', file(JPEG, 'image/jpeg')]]))).status).toBe(200);
    // Unsniffable but inside the family: declaration only.
    expect((await send('/user/media', form([['any', file([1, 2, 3], 'image/heic')]]))).status).toBe(200);
    expect((await send('/user/media', form([['any', file(JPEG, 'image/png')]]))).status).toBe(415);
    expect(
      (
        await send(
          '/user/media',
          form([
            [
              'any',
              file(
                [...'<script>'].map((c) => c.charCodeAt(0)),
                'image/gif',
              ),
            ],
          ]),
        )
      ).status,
    ).toBe(415);
  });

  it('refuses a type outside the family, and a malformed or empty type, with 415', async () => {
    expect((await send('/user/media', form([['any', file([1], 'video/mp4')]]))).status).toBe(415);
    expect((await send('/user/media', form([['any', file([1], 'text/html')]]))).status).toBe(415);
    expect((await send('/user/media', form([['any', file([1], '')]]))).status).toBe(415);
    expect((await send('/user/media', form([['any', file([1], 'image/')]]))).status).toBe(415);
    expect((await send('/user/media', form([['any', file([1], 'image/*')]]))).status).toBe(415);
  });

  it('keeps exact types exact next to a wildcard, and sniffs an exact pdf', async () => {
    expect((await send('/user/media', form([['any', file([0x25, 0x50, 0x44, 0x46, 0x2d], 'application/pdf')]]))).status).toBe(200);
    expect((await send('/user/media', form([['any', file([1, 2], 'application/pdf')]]))).status).toBe(415);
    expect(
      (
        await send(
          '/user/media',
          form([
            ['any', png()],
            ['txt', file([104], 'text/markdown')],
          ]),
        )
      ).status,
    ).toBe(200);
  });

  it('matches families only', () => {
    expect(mediaTypeAllowed('image/png', ['image/*'])).toBe(true);
    expect(mediaTypeAllowed('video/mp4', ['image/*'])).toBe(false);
    expect(mediaTypeAllowed('imagex/png', ['image/*'])).toBe(false);
    expect(mediaTypeAllowed('image/png', ['image/png'])).toBe(true);
    expect(mediaTypeAllowed('image/jpeg', ['image/png'])).toBe(false);
  });
});

describe('indexed file parts', () => {
  const gallery = async (parts: [string, string | File][]): Promise<Response> =>
    await send('/user/gallery', form([['title', 't'], ...parts]));

  it('collects files[0]..files[maxCount-1] in index order', async () => {
    const response = await gallery([
      ['files[2]', png('c.png')],
      ['files[0]', png('a.png')],
    ]);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ names: ['a.png', 'c.png'], sizes: [PNG.length, PNG.length], title: 't' });
  });

  it('refuses an unknown name, a bad index, a repeated index and a plain name with 400', async () => {
    for (const name of [
      'files[3]',
      'files[00]',
      'files[01]',
      'files[-1]',
      'files[1.5]',
      'files[a]',
      'files[]',
      'files',
      'files[0',
      'xfiles[0]',
      'files[0]x',
      'files[ 0]',
      'files[1e0]',
      'files[9999]',
    ]) {
      expect(
        (
          await gallery([
            ['files[0]', png()],
            [name, png()],
          ])
        ).status,
        name,
      ).toBe(400);
    }
    expect(
      (
        await gallery([
          ['files[0]', png()],
          ['files[0]', png()],
        ])
      ).status,
    ).toBe(400);
  });

  it('requires at least one file unless optional, and refuses a field where a file belongs', async () => {
    expect((await gallery([])).status).toBe(400);
    expect((await gallery([['files[0]', 'text']])).status).toBe(400);
  });

  it('caps each file with 413, and all of them together with 413', async () => {
    expect((await gallery([['files[0]', png('a.png', 40)]])).status).toBe(413);
    // 20 + 20 + 21 bytes: each under maxBytes 40, together over maxTotalBytes 60.
    const parts: [string, File][] = [
      ['files[0]', png('a.png', 8)],
      ['files[1]', png('b.png', 8)],
      ['files[2]', png('c.png', 9)],
    ];
    expect((await gallery(parts.slice(0, 2))).status).toBe(200);
    expect((await gallery(parts)).status).toBe(413);
  });

  it('checks every file against the media types and the sniffed bytes', async () => {
    expect(
      (
        await gallery([
          ['files[0]', png()],
          ['files[1]', file(JPEG, 'image/png')],
        ])
      ).status,
    ).toBe(415);
    expect((await gallery([['files[0]', file([1], 'text/plain')]])).status).toBe(415);
  });

  it('documents the pattern in OpenAPI', async () => {
    const spec = (await (await app().request('/openapi.json')).json()) as {
      paths: Record<
        string,
        Record<string, { requestBody?: { content: Record<string, { schema: { properties: Record<string, { description?: string }> } }> } }>
      >;
    };
    const properties = spec.paths['/user/gallery']?.post?.requestBody?.content['multipart/form-data']?.schema.properties;
    expect(properties?.['files[n]']?.description).toContain('files[0] to files[2]');
    expect(properties?.['files[n]']?.description).toContain('60 bytes together');
  });
});

describe('json-or-multipart bodies', () => {
  const hook = async (body: FormData | string, type?: string): Promise<Response> =>
    await send('/user/hook/7', body, type === undefined ? {} : { 'content-type': type });
  const json = (value: unknown): Promise<Response> => hook(JSON.stringify(value), 'application/json');
  const multipart = (parts: [string, string | File][]): Promise<Response> => hook(form(parts));

  it('hands the handler { json, files } from the JSON form', async () => {
    const response = await json({ content: 'hi' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ content: 'hi', count: 0, thumb: false });
  });

  it('hands the handler the same { json, files } from the multipart form', async () => {
    const response = await multipart([
      ['payload_json', JSON.stringify({ content: 'hi', n: 2 })],
      ['files[0]', png()],
      ['files[1]', png('b.png')],
      ['thumb', png('t.png')],
    ]);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ content: 'hi', count: 2, thumb: true });
    expect(await (await multipart([['payload_json', '{"content":"x"}']])).json()).toEqual({ content: 'x', count: 0, thumb: false });
  });

  it('validates both forms with the same schema', async () => {
    expect((await json({ content: '' })).status).toBe(400);
    expect((await json({ content: 'x'.repeat(21) })).status).toBe(400);
    expect((await multipart([['payload_json', JSON.stringify({ content: '' })]])).status).toBe(400);
    expect((await multipart([['payload_json', JSON.stringify({ content: 'x'.repeat(21) })]])).status).toBe(400);
    expect((await multipart([['payload_json', JSON.stringify({ content: 'x', extra: 1 })]])).status).toBe(200);
  });

  it('refuses a missing, repeated, malformed or file-typed JSON part, and unknown parts, with 400', async () => {
    expect((await multipart([['files[0]', png()]])).status).toBe(400);
    expect((await multipart([['payload_json', 'not json']])).status).toBe(400);
    expect((await multipart([['payload_json', file([123, 125], 'application/json')]])).status).toBe(400);
    expect(
      (
        await multipart([
          ['payload_json', '{"content":"a"}'],
          ['payload_json', '{"content":"b"}'],
        ])
      ).status,
    ).toBe(400);
    expect(
      (
        await multipart([
          ['payload_json', '{"content":"a"}'],
          ['other', 'x'],
        ])
      ).status,
    ).toBe(400);
    expect(
      (
        await multipart([
          ['payload_json', '{"content":"a"}'],
          ['files[3]', png()],
        ])
      ).status,
    ).toBe(400);
    expect(
      (
        await multipart([
          ['payload_json', '{"content":"a"}'],
          ['thumb', 'text'],
        ])
      ).status,
    ).toBe(400);
  });

  it('enforces file limits and types in the multipart form', async () => {
    expect(
      (
        await multipart([
          ['payload_json', '{"content":"a"}'],
          ['files[0]', png('a.png', 40)],
        ])
      ).status,
    ).toBe(413);
    expect(
      (
        await multipart([
          ['payload_json', '{"content":"a"}'],
          ['thumb', file(JPEG, 'image/png')],
        ])
      ).status,
    ).toBe(415);
    expect(
      (
        await multipart([
          ['payload_json', '{"content":"a"}'],
          ['thumb', file([1], 'image/gif')],
        ])
      ).status,
    ).toBe(415);
  });

  it('admits exactly application/json and multipart/form-data', async () => {
    for (const type of ['text/plain', 'application/xml', 'application/x-www-form-urlencoded', 'application/jsonp']) {
      expect((await hook('x', type)).status, type).toBe(415);
    }
    expect((await hook('{"content":"a"}', 'Application/JSON; charset=utf-8')).status).toBe(200);
    expect((await hook('garbage', 'multipart/form-data; boundary=xyz')).status).toBe(400);
  });

  it('documents both forms in OpenAPI', async () => {
    const spec = (await (await app().request('/openapi.json')).json()) as {
      paths: Record<
        string,
        Record<
          string,
          { requestBody?: { content: Record<string, { schema: { properties: Record<string, unknown>; required?: string[] } }> } }
        >
      >;
    };
    const content = spec.paths['/user/hook/{id}']?.post?.requestBody?.content ?? {};
    expect(Object.keys(content).sort()).toEqual(['application/json', 'multipart/form-data']);
    expect(Object.keys(content['application/json']?.schema.properties ?? {})).toEqual(['content', 'n']);
    const multipartProps = Object.keys(content['multipart/form-data']?.schema.properties ?? {});
    expect(multipartProps).toEqual(expect.arrayContaining(['payload_json', 'files[n]', 'thumb']));
    expect(content['multipart/form-data']?.schema.required).toEqual(['payload_json']);
  });
});
