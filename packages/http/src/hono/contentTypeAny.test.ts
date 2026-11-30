import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { createApiApp } from './createApiApp.ts';
import type { ApiAppOptions } from './createApiApp.ts';

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };

function app(
  contentType: NonNullable<ApiAppOptions<object>['hardening']>['contentType'],
  maxBodyBytes = 64,
): ReturnType<typeof createApiApp<object>> {
  return createApiApp<object>({
    logger: () => silent,
    docs: false,
    hardening: { maxBodyBytes, contentType: { paths: ['/dav/*', '/api/*'], ...contentType }, origin: { allowMissingOrigin: true } },
    routes: (a) => {
      a.put('/dav/file.bin', (c) => c.text('stored'));
      a.post('/api/x', (c) => c.text('json'));
    },
  });
}

const rules = [{ match: '/dav/*', allow: 'any' as const }];
const put = async (a: ReturnType<typeof app>, path: string, type: string | null, body: string): Promise<Response> =>
  await a.request(path, { method: path.startsWith('/api') ? 'POST' : 'PUT', body, headers: type === null ? {} : { 'Content-Type': type } });

describe("hardening.contentType.allowByPath: allow 'any'", () => {
  it('admits any content type, or none, on the matching path only', async () => {
    const a = app({ allowByPath: rules });
    for (const type of ['application/octet-stream', 'video/mp4', 'text/plain', null]) {
      expect((await put(a, '/dav/file.bin', type, 'x')).status).toBe(200);
    }
    // Everywhere else the global list still applies.
    expect((await put(a, '/api/x', 'text/plain', 'x')).status).toBe(415);
    expect((await put(a, '/api/x', 'application/json', 'x')).status).toBe(200);
  });

  it('still caps the body on that path, declared and chunked', async () => {
    const a = app({ allowByPath: rules }, 8);
    expect((await put(a, '/dav/file.bin', 'application/octet-stream', 'x'.repeat(100))).status).toBe(413);
    const stream = new ReadableStream<Uint8Array>({
      start(controller): void {
        controller.enqueue(new Uint8Array(100));
        controller.close();
      },
    });
    const chunked = await a.request('/dav/file.bin', { method: 'PUT', body: stream, duplex: 'half' } as RequestInit);
    expect(chunked.status).toBe(413);
  });

  it('is exactly the literal; wildcards and look-alikes stay forbidden', () => {
    for (const allow of ['ANY', '*/*', 'application/*', '*', ['any'], ['*/*']]) {
      expect(() => app({ allowByPath: [{ match: '/dav/*', allow: allow as 'any' }] })).toThrow(TypeError);
    }
  });

  it('lets a registered multipart contract route win over an any rule', async () => {
    const contract = defineContract({
      upload: defineEndpoint({
        method: 'POST',
        path: '/dav/upload',
        auth: 'public',
        summary: 'Upload',
        body: { kind: 'multipart', files: { f: { maxBytes: 64, mediaTypes: ['text/plain'] } } },
        response: z.object({ ok: z.boolean() }),
      }),
    });
    const a = createApiApp<object>({
      logger: () => silent,
      docs: false,
      hardening: { contentType: { allowByPath: rules }, origin: { allowMissingOrigin: true } },
      routes: (_a, { registerContract }) => registerContract(contract, { upload: () => ({ ok: true }) }),
    });
    const data = new FormData();
    data.append('f', new File(['hi'], 'f.txt', { type: 'text/plain' }));
    expect((await a.request('/dav/upload', { method: 'POST', body: data })).status).toBe(200);
    expect((await a.request('/dav/upload', { method: 'POST', body: 'x', headers: { 'Content-Type': 'video/mp4' } })).status).toBe(415);
  });
});
