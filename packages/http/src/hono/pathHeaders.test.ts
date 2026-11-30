import { describe, expect, it } from 'vitest';
import { createApiApp } from './createApiApp.ts';
import type { ApiAppOptions } from './createApiApp.ts';
import { assertNarrowContentSecurityPolicy } from '../pathHeaders.ts';
import type { SecurityHeaderPathRule } from '../pathHeaders.ts';

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };
const SHARE_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function app(paths: readonly SecurityHeaderPathRule[], extra: ApiAppOptions<object> = {}): ReturnType<typeof createApiApp<object>> {
  return createApiApp<object>({
    logger: () => silent,
    docs: false,
    securityHeaders: { paths },
    routes: (a) => {
      a.get('/share/abc', (c) => c.html('<p>shared</p>'));
      a.get('/share/data', (c) => c.json({ ok: true }));
      a.get('/home', (c) => c.html('<p>home</p>'));
      a.get('/user/page', (c) => c.html('<p>user</p>'));
    },
    ...extra,
  });
}

describe('securityHeaders.paths', () => {
  const share: SecurityHeaderPathRule = { match: '/share/*', contentSecurityPolicy: SHARE_CSP, referrerPolicy: 'no-referrer' };

  it("expresses Edge-Sonic's share page exactly", async () => {
    const res = await app([share]).request('/share/abc');
    expect(res.headers.get('content-security-policy')).toBe(SHARE_CSP);
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    // The other defaults stand.
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('leaves every other path, and a non-HTML response CSP, on the defaults', async () => {
    const a = app([share]);
    const home = await a.request('/home');
    expect(home.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(home.headers.get('referrer-policy')).toBe('same-origin');
    const json = await a.request('/share/data');
    expect(json.headers.get('content-security-policy')).toBeNull();
    expect(json.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('never weakens a sensitive path: refused at construction when decidable, skipped per request otherwise', async () => {
    expect(() => app([{ match: '/user/*', contentSecurityPolicy: SHARE_CSP }])).toThrow(/sensitive/);
    expect(() => app([{ match: '/user/*', referrerPolicy: 'strict-origin' }])).toThrow(/sensitive/);
    expect(() => app([{ match: '/user/*', referrerPolicy: 'no-referrer' }])).not.toThrow();
    const a = app([{ match: /^\/user\//, contentSecurityPolicy: SHARE_CSP, referrerPolicy: 'strict-origin' }]);
    const res = await a.request('/user/page');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(res.headers.get('referrer-policy')).toBe('same-origin');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('takes the first matching rule', async () => {
    const res = await app([
      { match: '/share/abc', referrerPolicy: 'strict-origin' },
      { match: '/share/*', referrerPolicy: 'no-referrer' },
    ]).request('/share/abc');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin');
  });

  it.each(['no-referrer', 'same-origin', 'strict-origin', 'strict-origin-when-cross-origin'] as const)(
    'accepts referrer %s',
    (referrerPolicy) => {
      expect(() => app([{ match: '/share/*', referrerPolicy }])).not.toThrow();
    },
  );

  it.each([
    ['unsafe-url', { referrerPolicy: 'unsafe-url' }],
    ['origin', { referrerPolicy: 'origin' }],
    ['an empty rule', {}],
    ['a rule with no usable matcher', { match: 5 }],
    ['a relative match', { match: 'share', referrerPolicy: 'no-referrer' }],
    ['a non-string CSP', { contentSecurityPolicy: 5 }],
  ])('refuses %s', (_label, rule) => {
    expect(() => app([{ match: '/share/*', ...rule } as unknown as SecurityHeaderPathRule])).toThrow(TypeError);
    expect(() => app({} as unknown as [])).toThrow(TypeError);
  });

  it.each([
    ['no default-src', "script-src 'self'; frame-ancestors 'none'"],
    ['no frame-ancestors', "default-src 'none'"],
    ['unsafe-inline script', "default-src 'none'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'"],
    ['unsafe-inline via default-src', "default-src 'self' 'unsafe-inline'; frame-ancestors 'none'"],
    ['unsafe-eval', "default-src 'none'; script-src 'unsafe-eval'; frame-ancestors 'none'"],
    ['a bare star', "default-src 'none'; img-src *; frame-ancestors 'none'"],
    ['a wildcard script host', "default-src 'none'; script-src *.example.com; frame-ancestors 'none'"],
    ['data: scripts', "default-src 'none'; script-src data:; frame-ancestors 'none'"],
    ['blob: scripts', "default-src 'none'; script-src-elem blob:; frame-ancestors 'none'"],
    ['http:', "default-src 'none'; img-src http:; frame-ancestors 'none'"],
    ['a repeated directive', "default-src 'none'; default-src 'self'; frame-ancestors 'none'"],
    ['a second policy', "default-src 'none'; frame-ancestors 'none', default-src *"],
    ['a newline', "default-src 'none'\nX-Evil: 1; frame-ancestors 'none'"],
    ['an empty string', ''],
  ])('refuses a CSP with %s', (_label, csp) => {
    expect(() => assertNarrowContentSecurityPolicy(csp)).toThrow(TypeError);
    expect(() => app([{ match: '/share/*', contentSecurityPolicy: csp }])).toThrow(TypeError);
  });

  it('accepts data: images and inline styles, which are not script sources', () => {
    expect(() =>
      assertNarrowContentSecurityPolicy(
        "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'",
      ),
    ).not.toThrow();
  });
});
