import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { createApiApp } from './createApiApp.ts';
import type { ApiAppOptions } from './createApiApp.ts';

interface Env {
  DB?: unknown;
}

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };
const GIT = 'application/x-git-upload-pack-request';

function app(
  contentType: NonNullable<ApiAppOptions<Env>['hardening']>['contentType'],
  extra: ApiAppOptions<Env> = {},
): ReturnType<typeof createApiApp<Env>> {
  return createApiApp<Env>({
    logger: () => silent,
    docs: false,
    hardening: { contentType: { paths: ['/api/*', '/git/*'], ...contentType }, origin: { allowMissingOrigin: true } },
    routes: (a) => {
      a.post('/git/repo.git/git-upload-pack', (c) => c.text('git'));
      a.post('/api/x', (c) => c.text('json'));
      a.post('/other', (c) => c.text('other'));
    },
    ...extra,
  });
}

const post = async (a: ReturnType<typeof app>, path: string, type: string | null): Promise<Response> =>
  await a.request(path, { method: 'POST', body: 'x', headers: type === null ? {} : { 'Content-Type': type } });

describe('hardening.contentType.allowByPath', () => {
  const rules = [{ match: '/git/*', allow: [GIT] }];

  it('accepts exactly the rule types on a matching path, not the global list', async () => {
    const a = app({ allowByPath: rules });
    expect((await post(a, '/git/repo.git/git-upload-pack', GIT)).status).toBe(200);
    expect((await post(a, '/git/repo.git/git-upload-pack', `${GIT.toUpperCase()}; charset=x`)).status).toBe(200);
    expect((await post(a, '/git/repo.git/git-upload-pack', 'application/json')).status).toBe(415);
    expect((await post(a, '/git/repo.git/git-upload-pack', 'text/plain')).status).toBe(415);
    expect((await post(a, '/git/repo.git/git-upload-pack', null)).status).toBe(415);
  });

  it('leaves every other path on the global list', async () => {
    const a = app({ allowByPath: rules });
    expect((await post(a, '/api/x', 'application/json')).status).toBe(200);
    expect((await post(a, '/api/x', GIT)).status).toBe(415);
  });

  it('guards a rule path outside the global paths too', async () => {
    const a = app({ paths: ['/api/*'], allowByPath: [{ match: '/other', allow: ['application/xml'] }] });
    expect((await post(a, '/other', 'application/xml')).status).toBe(200);
    expect((await post(a, '/other', 'application/json')).status).toBe(415);
  });

  it('takes a RegExp or predicate matcher and the first matching rule wins', async () => {
    const a = app({
      allowByPath: [
        { match: /^\/git\/special\//, allow: ['application/xml'] },
        { match: (path) => path.startsWith('/git/'), allow: [GIT] },
      ],
    });
    expect((await post(a, '/git/special/x', 'application/xml')).status).toBe(404);
    expect((await post(a, '/git/special/x', GIT)).status).toBe(415);
    expect((await post(a, '/git/repo.git/git-upload-pack', GIT)).status).toBe(200);
  });

  it('keeps exclude working, and a rule still guards a path that is also excluded', async () => {
    const excluded = app({ exclude: ['/git/*'] });
    expect((await post(excluded, '/git/repo.git/git-upload-pack', 'text/plain')).status).toBe(200);
    const both = app({ exclude: ['/git/*'], allowByPath: rules });
    expect((await post(both, '/git/repo.git/git-upload-pack', 'text/plain')).status).toBe(415);
    expect((await post(both, '/git/repo.git/git-upload-pack', GIT)).status).toBe(200);
  });

  it('announces the rules once at startup', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    app({ allowByPath: rules });
    expect(warn.mock.calls.some((call) => String(call[1]).includes('hardening.contentType.allowByPath'))).toBe(true);
    warn.mockRestore();
  });

  it.each([
    ['a wildcard subtype', ['application/*']],
    ['a full wildcard', ['*/*']],
    ['an empty list', []],
    ['a parameter', ['application/json; charset=utf-8']],
    ['a bare word', ['json']],
    ['a non-string', [5 as unknown as string]],
  ])('refuses %s at construction', (_label, allow) => {
    expect(() => app({ allowByPath: [{ match: '/git/*', allow }] })).toThrow(TypeError);
  });

  it('refuses a rule with no usable matcher', () => {
    expect(() => app({ allowByPath: [{ match: 5 as unknown as string, allow: [GIT] }] })).toThrow(TypeError);
    expect(() => app({ allowByPath: {} as unknown as [] })).toThrow(TypeError);
  });

  it('lets a registered multipart contract route win over an overlapping rule', async () => {
    const contract = defineContract({
      upload: defineEndpoint({
        method: 'POST',
        path: '/git/upload',
        auth: 'public',
        summary: 'Upload',
        body: { kind: 'multipart', files: { f: { maxBytes: 64, mediaTypes: ['text/plain'] } } },
        response: z.object({ ok: z.boolean() }),
      }),
    });
    const a = createApiApp<Env>({
      logger: () => silent,
      docs: false,
      hardening: { contentType: { allowByPath: rules }, origin: { allowMissingOrigin: true } },
      routes: (_a, { registerContract }) => registerContract(contract, { upload: () => ({ ok: true }) }),
    });
    const data = new FormData();
    data.append('f', new File(['hi'], 'f.txt', { type: 'text/plain' }));
    expect((await a.request('/git/upload', { method: 'POST', body: data })).status).toBe(200);
    // The rule's own type is refused on the contract's route: the contract decides there.
    expect((await a.request('/git/upload', { method: 'POST', body: 'x', headers: { 'Content-Type': GIT } })).status).toBe(415);
  });
});
