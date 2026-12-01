import { describe, expect, it } from 'vitest';
import { createApiApp } from './createApiApp.ts';
import type { ApiAppOptions } from './createApiApp.ts';
import type { SecurityHeaderPathRule } from '../pathHeaders.ts';

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };
const SHARE_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function app(
  paths: readonly SecurityHeaderPathRule[],
  extra: ApiAppOptions<object> = {},
  headers: ApiAppOptions<object>['securityHeaders'] = {},
): ReturnType<typeof createApiApp<object>> {
  return createApiApp<object>({
    logger: () => silent,
    docs: false,
    sensitivePaths: ['/share/'],
    securityHeaders: { ...headers, paths },
    routes: (a) => {
      a.get('/share/stream', () => new Response('audio', { headers: { 'content-type': 'audio/mpeg' } }));
      a.get('/share/page', (c) => c.html('<p>shared</p>'));
      a.get('/home', (c) => c.html('<p>home</p>'));
    },
    ...extra,
  });
}

const share: SecurityHeaderPathRule = {
  match: '/share/*',
  contentSecurityPolicy: SHARE_CSP,
  referrerPolicy: 'no-referrer',
  appliesTo: 'any',
};

describe("securityHeaders.paths appliesTo: 'any'", () => {
  it('sends the narrowing policy on a non-HTML response and an unmatched-route 404 of a sensitive path', async () => {
    const a = app([share]);
    const stream = await a.request('/share/stream');
    expect(stream.headers.get('content-security-policy')).toBe(SHARE_CSP);
    expect(stream.headers.get('referrer-policy')).toBe('no-referrer');
    expect(stream.headers.get('cache-control')).toBe('no-store');
    const missing = await a.request('/share/nope');
    expect(missing.status).toBe(404);
    expect(missing.headers.get('content-security-policy')).toBe(SHARE_CSP);
    expect((await a.request('/share/page')).headers.get('content-security-policy')).toBe(SHARE_CSP);
  });

  it('leaves other paths on the defaults', async () => {
    const home = await app([share]).request('/home');
    expect(home.headers.get('content-security-policy')).toContain("default-src 'self'");
  });

  it('accepts a policy equal to the default, and a hash the app itself already allows', () => {
    const equal =
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; form-action 'self'; base-uri 'self'; frame-ancestors 'none'";
    expect(() => app([{ match: '/x', contentSecurityPolicy: equal, appliesTo: 'any' }])).not.toThrow();
    const hash = "'sha256-AAAA'";
    expect(() =>
      app(
        [
          {
            match: '/x',
            contentSecurityPolicy: `default-src 'none'; script-src 'self' ${hash}; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`,
            appliesTo: 'any',
          },
        ],
        {},
        { scriptHashes: [hash] },
      ),
    ).not.toThrow();
  });

  it.each([
    [
      'an image host the default does not allow',
      "default-src 'none'; img-src https://cdn.example; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
    ],
    [
      'default-src looser than the default',
      "default-src 'self' https://cdn.example; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
    ],
    [
      'a script hash the app never declared',
      "default-src 'none'; script-src 'self' 'sha256-BBBB'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
    ],
    ['a missing form-action', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'"],
    ['a looser form-action', "default-src 'none'; form-action 'self' https://x.example; base-uri 'none'; frame-ancestors 'none'"],
    ['frame-ancestors the default does not allow', "default-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'"],
    [
      'a reporting directive',
      "default-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; report-uri https://x.example",
    ],
  ])('refuses %s at construction', (_name, csp) => {
    expect(() => app([{ match: '/x', contentSecurityPolicy: csp, appliesTo: 'any' }])).toThrow(TypeError);
  });

  it("compares with the app's own default: strictStyles makes 'unsafe-inline' styles looser", () => {
    const csp = "default-src 'none'; style-src 'self' 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
    const rule: SecurityHeaderPathRule = { match: '/x', contentSecurityPolicy: csp, appliesTo: 'any' };
    expect(() => app([rule])).not.toThrow();
    expect(() => app([rule], {}, { strictStyles: true })).toThrow(/style-src/);
  });

  it('needs a contentSecurityPolicy, and refuses an unknown appliesTo', () => {
    expect(() => app([{ match: '/x', referrerPolicy: 'no-referrer', appliesTo: 'any' }])).toThrow(/contentSecurityPolicy/);
    expect(() => app([{ match: '/x', contentSecurityPolicy: SHARE_CSP, appliesTo: 'all' as 'any' }])).toThrow(/appliesTo/);
  });

  it('still refuses a loosening rule on a sensitive path when appliesTo is not any', () => {
    expect(() => app([{ match: '/share/*', contentSecurityPolicy: SHARE_CSP }])).toThrow(/sensitive/);
  });

  it('compares omitted directives through their fallback, so a wide default-src cannot loosen script-src', () => {
    // The app default is `default-src 'self'; ... script-src 'self'`. A rule that only widens default-src would, by
    // omitting script-src, let scripts load from the extra host through the fallback.
    const widened = "default-src 'self' https://cdn.example; form-action 'self'; base-uri 'self'; frame-ancestors 'none'";
    expect(() => app([{ match: '/x', contentSecurityPolicy: widened, appliesTo: 'any' }])).toThrow(/default-src|script-src/);
    // object-src 'none' in the default: a rule whose default-src is 'self' would allow plugins again.
    const plugins =
      "default-src 'self'; img-src 'self' data:; script-src 'self'; form-action 'self'; base-uri 'self'; frame-ancestors 'none'";
    expect(() => app([{ match: '/x', contentSecurityPolicy: plugins, appliesTo: 'any' }])).toThrow(/object-src/);
  });
});
