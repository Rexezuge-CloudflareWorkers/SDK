import { describe, expect, it } from 'vitest';
import { createApiApp } from './createApiApp.ts';
import { assertCorpPathsAreNotSensitive } from '../corp.ts';
import { applySecurityHeaders, securityHeaders, sensitivePathMatcher } from '../securityHeaders.ts';
import type { HeaderContext, SecurityHeadersOptions } from '../securityHeaders.ts';

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };
const corpOptions: SecurityHeadersOptions = { crossOriginResourcePolicy: { paths: [{ match: '/i/*', policy: 'cross-origin' }] } };

function build(options: SecurityHeadersOptions = corpOptions, sensitivePaths?: string[]): ReturnType<typeof createApiApp> {
  return createApiApp({
    logger: () => silent,
    docs: false,
    securityHeaders: options,
    ...(sensitivePaths && { sensitivePaths }),
    routes: (app) => {
      app.get('/i/:slug', (c) => (c.req.param('slug') === 'gone' ? c.json({ no: 1 }, 404) : c.body('img', 200)));
      app.post('/i/:slug', (c) => c.json({ ok: true }));
      app.get('/user/me', (c) => c.json({ ok: true }));
      app.get('/other', (c) => c.json({ ok: true }));
    },
  });
}

const corp = (response: Response): string | null => response.headers.get('Cross-Origin-Resource-Policy');

describe('crossOriginResourcePolicy', () => {
  it('keeps same-origin by default and everywhere not listed', async () => {
    const app = build();
    expect(corp(await app.request('/other'))).toBe('same-origin');
    expect(corp(await build({}).request('/i/abc'))).toBe('same-origin');
  });

  it('relaxes a matching GET and HEAD success', async () => {
    const app = build();
    expect(corp(await app.request('/i/abc'))).toBe('cross-origin');
    expect(corp(await app.request('/i/abc', { method: 'HEAD' }))).toBe('cross-origin');
  });

  it('never relaxes a mutation, an error or an unmatched path', async () => {
    const app = build();
    const post = await app.request('/i/abc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(corp(post)).toBe('same-origin');
    expect(corp(await app.request('/i/gone'))).toBe('same-origin');
    expect(corp(await app.request('/nope'))).toBe('same-origin');
  });

  it('supports same-site', async () => {
    const app = build({ crossOriginResourcePolicy: { paths: [{ match: '/i/', policy: 'same-site' }] } });
    expect(corp(await app.request('/i/abc'))).toBe('same-site');
  });

  it('refuses at construction a relaxed string path that overlaps a sensitive prefix', () => {
    const relax = (match: string): SecurityHeadersOptions => ({
      crossOriginResourcePolicy: { paths: [{ match, policy: 'cross-origin' }] },
    });
    expect(() => build(relax('/user/avatars/'))).toThrow(/sensitive/);
    expect(() => build(relax('/user/me'))).toThrow(/sensitive/);
    expect(() => build(relax('/'))).toThrow(/sensitive/);
    expect(() => build(relax('/user'))).toThrow(/sensitive/);
    expect(() => build(relax('/i/*'), ['/i/'])).toThrow(/sensitive/);
    expect(() => build(relax('/i/x'), ['/i/*'])).toThrow(/sensitive/);
    expect(() => build(relax('/i/x'), ['/i/y'])).not.toThrow();
    expect(() => build(relax('/users'))).not.toThrow();
  });

  it('refuses a malformed rule', () => {
    expect(() => assertCorpPathsAreNotSensitive({ paths: [{ match: 'i/', policy: 'cross-origin' }] }, [])).toThrow(/start with/);
    expect(() => assertCorpPathsAreNotSensitive({ paths: [{ match: '/i/', policy: 'none' as 'same-site' }] }, [])).toThrow(/policy/);
    expect(() => assertCorpPathsAreNotSensitive({ default: 'cross-origin' as 'same-origin', paths: [] }, [])).toThrow(/same-origin/);
    expect(() =>
      securityHeaders(() => false, { crossOriginResourcePolicy: { paths: [{ match: '/i/', policy: 'x' as 'same-site' }] } }),
    ).toThrow();
  });

  it('enforces per request when the overlap is not decidable (RegExp / predicate)', async () => {
    const app = createApiApp({
      logger: () => silent,
      docs: false,
      sensitivePaths: [(path) => path.startsWith('/i/private')],
      securityHeaders: { crossOriginResourcePolicy: { paths: [{ match: /^\/i\//, policy: 'cross-origin' }] } },
      routes: (a) => {
        a.get('/i/:slug', (c) => c.body('x'));
        a.get('/i/private', (c) => c.body('x'));
      },
    });
    expect(corp(await app.request('/i/abc'))).toBe('cross-origin');
    expect(corp(await app.request('/i/private'))).toBe('same-origin');
  });

  it('fails closed on a context without a method, a status or a parseable url', () => {
    const applied: Record<string, string> = {};
    const base = { header: (k: string, v: string): void => void (applied[k] = v) };
    const options = corpOptions;
    const isSensitive = sensitivePathMatcher();
    const run = (ctx: Partial<HeaderContext>): string | undefined => {
      for (const k of Object.keys(applied)) delete applied[k];
      applySecurityHeaders(
        { ...base, res: { headers: new Headers(), status: 200 }, req: { url: 'http://x/i/a', method: 'GET' }, ...ctx },
        isSensitive,
        options,
      );
      return applied['Cross-Origin-Resource-Policy'];
    };
    expect(run({})).toBe('cross-origin');
    expect(run({ req: { url: 'http://x/i/a' } })).toBe('same-origin');
    expect(run({ res: { headers: new Headers() } })).toBe('same-origin');
    expect(run({ req: { url: 'not a url', method: 'GET' } })).toBe('same-origin');
  });
});
