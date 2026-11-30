import { describe, expect, it } from 'vitest';
import {
  applySecurityHeaders,
  buildContentSecurityPolicy,
  CONTENT_SECURITY_POLICY,
  inlineScriptHashes,
  securityHeaders,
  sensitivePaths,
} from './securityHeaders.ts';
import type { HeaderContext } from './securityHeaders.ts';

interface TestContext extends HeaderContext {
  applied: Record<string, string>;
}

function context(url: string, contentType: string): TestContext {
  const applied: Record<string, string> = {};
  return {
    applied,
    header: (name, value) => {
      applied[name] = value;
    },
    res: { headers: new Headers({ 'content-type': contentType }) },
    req: { url },
  };
}

describe('sensitivePaths', () => {
  it('matches only the prefixes it is given', () => {
    const isSensitive = sensitivePaths('/user');
    expect(isSensitive('/user/me')).toBe(true);
    expect(isSensitive('/repos/example')).toBe(false);
  });

  it('does not match a sibling that merely shares the prefix text', () => {
    // A substring check would make `/users` private because `/user` is private.
    const isSensitive = sensitivePaths('/user');
    expect(isSensitive('/users')).toBe(false);
  });

  it('accepts a prefix with or without a trailing slash', () => {
    expect(sensitivePaths('/user/')('/user/me')).toBe(true);
    expect(sensitivePaths('/user')('/user/me')).toBe(true);
  });

  it('protects nothing when given no prefixes', () => {
    // An honest empty answer. The failure to avoid is a predicate that looks
    // like it protected something and protects nothing.
    expect(sensitivePaths()('/user/me')).toBe(false);
  });

  it('composes, so a second private surface can be added', () => {
    const base = sensitivePaths('/user');
    const extended = (pathname: string): boolean => base(pathname) || pathname.startsWith('/internal/');
    expect(extended('/internal/metrics')).toBe(true);
    expect(extended('/user/me')).toBe(true);
  });
});

describe('applySecurityHeaders', () => {
  it('sets the baseline headers on every response', () => {
    const c = context('https://api.example.com/user/me', 'application/json');
    applySecurityHeaders(c, sensitivePaths('/user'));

    expect(c.applied['X-Content-Type-Options']).toBe('nosniff');
    expect(c.applied['X-Frame-Options']).toBe('DENY');
    expect(c.applied['Referrer-Policy']).toBe('same-origin');
    expect(c.applied['Origin-Agent-Cluster']).toBe('?1');
  });

  it('sends CSP for the HTML shell only', () => {
    const html = context('https://example.com/', 'text/html');
    applySecurityHeaders(html, sensitivePaths('/user'));
    expect(html.applied['Content-Security-Policy']).toContain("frame-ancestors 'none'");

    const json = context('https://example.com/user/me', 'application/json');
    applySecurityHeaders(json, sensitivePaths('/user'));
    expect(json.applied['Content-Security-Policy']).toBeUndefined();
  });

  it('sends no-store only where the caller said data is private', () => {
    const priv = context('https://example.com/user/me', 'application/json');
    applySecurityHeaders(priv, sensitivePaths('/user'));
    expect(priv.applied['Cache-Control']).toBe('no-store');

    const pub = context('https://example.com/repos/example', 'application/json');
    applySecurityHeaders(pub, sensitivePaths('/user'));
    expect(pub.applied['Cache-Control']).toBeUndefined();
  });

  it('sends HSTS over HTTPS only', () => {
    const secure = context('https://example.com/', 'text/html');
    applySecurityHeaders(secure, sensitivePaths('/user'));
    expect(secure.applied['Strict-Transport-Security']).toContain('max-age=31536000');

    const plain = context('http://localhost:8787/', 'text/html');
    applySecurityHeaders(plain, sensitivePaths('/user'));
    expect(plain.applied['Strict-Transport-Security']).toBeUndefined();
  });

  it('skips the no-store step rather than failing on an unparseable URL', () => {
    const c = context('not a url', 'application/json');
    expect(() => applySecurityHeaders(c, sensitivePaths('/user'))).not.toThrow();
    // The other headers still landed — one bad URL must not cost them.
    expect(c.applied['X-Frame-Options']).toBe('DENY');
  });
});

describe('securityHeaders middleware', () => {
  it('applies headers after the handler runs', async () => {
    const c = context('https://example.com/user/me', 'application/json');
    await securityHeaders(sensitivePaths('/user'))(c, async () => {
      expect(c.applied['X-Frame-Options']).toBeUndefined();
    });
    // After `next`, so a handler that sets its own header is not overwritten.
    expect(c.applied['X-Frame-Options']).toBe('DENY');
  });

  it('never fails a request when applying headers throws', async () => {
    const broken = {
      header: () => {
        throw new Error('context is gone');
      },
      res: { headers: new Headers() },
      req: { url: 'https://example.com/' },
    } as unknown as HeaderContext;

    await expect(securityHeaders(sensitivePaths('/user'))(broken, async () => {})).resolves.toBeUndefined();
  });
});

describe('content security policy', () => {
  const HASH = "'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='";

  it('defaults to script-src self with no inline script', () => {
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self';");
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(CONTENT_SECURITY_POLICY).toContain("style-src 'self' 'unsafe-inline'");
  });

  it('adds validated hashes (quotes optional) and a nonce, nothing else', () => {
    const policy = buildContentSecurityPolicy({ scriptHashes: [HASH, HASH.slice(1, -1)] }, 'abc==');
    expect(policy).toContain(`script-src 'self' ${HASH} ${HASH} 'nonce-abc==';`);
  });

  it.each(["'unsafe-inline'", "'unsafe-eval'", 'https://cdn.example.com', "'strict-dynamic'", "'sha1-abc'", ''])(
    'refuses %s as a script source',
    (source) => {
      expect(() => buildContentSecurityPolicy({ scriptHashes: [source] })).toThrow(TypeError);
      expect(() => securityHeaders(sensitivePaths('/user'), { scriptHashes: [source] })).toThrow(TypeError);
    },
  );

  it('strictStyles drops unsafe-inline from style-src', () => {
    expect(buildContentSecurityPolicy({ strictStyles: true })).toContain("style-src 'self';");
  });

  it('hashes every inline script and skips external and empty ones', async () => {
    const hashes = await inlineScriptHashes(
      `<script src="/a.js"></script><script></script><script type="module">alert(1)</script><script>alert(1)</script><SCRIPT >b()</SCRIPT>`,
    );
    expect(hashes).toHaveLength(2);
    expect(hashes[0]).toMatch(/^'sha256-[A-Za-z0-9+/]+=*'$/);
    expect(await inlineScriptHashes('<p>none</p>')).toEqual([]);
  });

  it('recognises end tags the browser accepts, including attributes and whitespace', async () => {
    const plain = await inlineScriptHashes('<script>a()</script>');
    expect(await inlineScriptHashes('<script>a()</script\t\n bar>')).toEqual(plain);
    expect(await inlineScriptHashes('<script>a()</script >')).toEqual(plain);
  });

  it('the middleware mints a fresh nonce per request, publishes it and applies it to HTML only', async () => {
    const middleware = securityHeaders(sensitivePaths('/user'), { scriptNonce: true });
    const run = async (contentType: string): Promise<{ csp: string | undefined; nonce: unknown }> => {
      const c = context('https://x.test/', contentType);
      const published: Record<string, unknown> = {};
      c.set = (key, value) => void (published[key] = value);
      await middleware(c, async () => {});
      return { csp: c.applied['Content-Security-Policy'], nonce: published['cspNonce'] };
    };
    const a = await run('text/html');
    const b = await run('text/html');
    expect(a.csp).toContain(`'nonce-${String(a.nonce)}'`);
    expect(a.nonce).not.toBe(b.nonce);
    expect((await run('application/json')).csp).toBeUndefined();
  });
});
