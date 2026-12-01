/**
 * Baseline response security headers.
 *
 * Converged from `apps/api/src/middleware/securityHeaders.ts` in Durable-DAV,
 * Durable-DAV-Router, Edge-Git and Edge-Sonic, where the four copies are
 * byte-identical apart from one predicate — which is exactly why it is a
 * parameter here rather than a constant.
 *
 * ## Why `isSensitive` is a required argument
 *
 * The copies each shipped a `startsWith('/user/')` predicate, inherited from a
 * reference project. In one repo that worker serves **no `/user/` route**, so the
 * predicate could never return `true` and `Cache-Control: no-store` was never
 * applied to anything: the operator's own address and every user's address
 * shipped with no `Cache-Control` at all.
 *
 * A predicate copied from another router's route table is not a conservative
 * default; it is an unconditional no-op. So a caller states its own private
 * prefixes, and the compiler asks for them rather than letting them be omitted.
 */

import { assertCorpPathsAreNotSensitive, relaxResourcePolicy } from './corp.ts';
import type { CrossOriginResourcePolicyOptions } from './corp.ts';
import { applyPathRules, assertSecurityHeaderPathRules } from './pathHeaders.ts';
import type { SecurityHeaderPathRule } from './pathHeaders.ts';

/**
The slice of a Hono context this middleware reads.
*/
interface HeaderContext {
  header(name: string, value: string): void;
  /**
  Optional: where the per-request CSP nonce is published (`cspNonce`). Hono's `Context` has it.
  */
  set?(key: string, value: unknown): void;
  res: { headers: Headers; status?: number };
  req: { url: string; method?: string };
}

/**
 * Baseline headers for API JSON responses and the SPA shell. The HTML policy is
 * built by {@link buildContentSecurityPolicy}.
 */
const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Origin-Agent-Cluster': '?1',
} as const;

/**
 * The CSP source expressions an app may add to `script-src` for its own inline scripts.
 *
 * Strict by construction: a hash source (`'sha256-…'`, 256/384/512) is the only form accepted. There is no
 * option that adds `'unsafe-inline'`, `'unsafe-eval'`, `'strict-dynamic'`, a host or a scheme to `script-src`,
 * because each of those turns one injected string into script execution. A nonce is not listed here: it is
 * minted per request by the kit (see {@link SecurityHeadersOptions.scriptNonce}), never supplied.
 */
const SCRIPT_HASH_SOURCE = /^'?(sha(?:256|384|512)-[A-Za-z0-9+/]+={0,2})'?$/;

interface SecurityHeadersOptions {
  /**
   * Relax `Cross-Origin-Resource-Policy` on specific public paths, e.g. a share link used by a cross-site
   * `<img src>`: `{ paths: [{ match: '/i/*', policy: 'cross-origin' }] }`. See {@link CrossOriginResourcePolicyOptions}.
   */
  crossOriginResourcePolicy?: CrossOriginResourcePolicyOptions;
  /**
   * Hashes of the inline `<script>` bodies the HTML shell carries, as `'sha256-…'` (quotes optional) from
   * {@link inlineScriptHashes}. Added to `script-src`. Anything that is not a sha256/384/512 hash throws at
   * construction, so a typo cannot silently become a looser policy.
   */
  scriptHashes?: readonly string[];
  /**
   * Mint a per-request nonce and add `'nonce-…'` to `script-src` of an HTML response. The nonce is published
   * on the context as `cspNonce` before the handler runs, for the handler to stamp onto its `<script nonce>`.
   * Off by default. It is 128 bits from `crypto.getRandomValues`, fresh for every request.
   */
  scriptNonce?: boolean;
  /**
   * Tighten `style-src` to `'self'`, dropping `'unsafe-inline'`. Off by default, because a CSS-in-JS or
   * component library that injects `<style>` elements breaks without it. Turn it on once the SPA is known to
   * ship its CSS as files.
   */
  strictStyles?: boolean;
  /**
   * Narrow-only per-path rules, applied after the defaults: `[{ match: '/s/*', contentSecurityPolicy: "default-src 'none'; ...",
   * referrerPolicy: 'no-referrer' }]`. The CSP is validated at construction and a sensitive path is never weakened. See
   * {@link SecurityHeaderPathRule}.
   */
  paths?: readonly SecurityHeaderPathRule[];
}

/**
 * The validated hash sources, quoted for the header. Throws on anything that is not a hash.
 */
function normalizeScriptHashes(hashes: readonly string[] | undefined): string[] {
  return (hashes ?? []).map((hash) => {
    const match = SCRIPT_HASH_SOURCE.exec(hash.trim());
    if (match?.[1] === undefined) {
      throw new TypeError(
        "scriptHashes accepts only 'sha256-…' / 'sha384-…' / 'sha512-…' sources; script-src never admits anything looser.",
      );
    }
    return `'${match[1]}'`;
  });
}

/**
 * Build the CSP for an HTML response.
 *
 * `script-src` is `'self'` plus the validated hashes and the request's nonce. **Never `'unsafe-inline'`**, and
 * no option can add it. `style-src` keeps `'unsafe-inline'` unless `strictStyles`: inline *style* cannot run
 * code, and the SPA stack (Tailwind runtime classes, React/Radix-style libraries that inject `<style>`) breaks
 * without it; what a style-only injection can do is bounded by `default-src 'self'`, `img-src 'self' data:` and
 * `form-action 'self'`, which leave no channel to carry data out.
 */
function buildContentSecurityPolicy(options: SecurityHeadersOptions = {}, nonce?: string): string {
  const scripts = ["'self'", ...normalizeScriptHashes(options.scriptHashes), ...(nonce === undefined ? [] : [`'nonce-${nonce}'`])];
  return [
    "default-src 'self'",
    "img-src 'self' data:",
    options.strictStyles === true ? "style-src 'self'" : "style-src 'self' 'unsafe-inline'",
    `script-src ${scripts.join(' ')}`,
    "object-src 'none'",
    "form-action 'self'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
}

/**
 * The default CSP for the HTML shell: `script-src 'self'`, no inline script.
 *
 * Separate from {@link SECURITY_HEADERS} because it applies only to an HTML
 * response — sending it on JSON is noise at best and a source of confusing
 * violation reports at worst.
 */
const CONTENT_SECURITY_POLICY = buildContentSecurityPolicy();

/**
 * `'sha256-…'` sources for every inline `<script>` body in `html` (a `<script src>` is skipped). Feed it the
 * built SPA shell once, at module load, and pass the result as `scriptHashes`:
 * `securityHeaders: { scriptHashes: await inlineScriptHashes(SPA_HTML) }`.
 */
async function inlineScriptHashes(html: string): Promise<string[]> {
  const hashes = new Set<string>();
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)) {
    const attributes = match[1] ?? '';
    const body = match[2] ?? '';
    if (/\bsrc\s*=/i.test(attributes) || body.length === 0) continue;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)));
    hashes.add(`'sha256-${btoa(String.fromCodePoint(...digest))}'`);
  }
  return [...hashes];
}

/**
 * A fresh CSP nonce: 128 random bits, base64.
 */
function mintNonce(): string {
  return btoa(String.fromCodePoint(...crypto.getRandomValues(new Uint8Array(16))));
}

/**
HSTS. Only sent over HTTPS — sending it over plain HTTP risks local pinning.
*/
const STRICT_TRANSPORT_SECURITY = 'max-age=31536000; includeSubDomains';

/**
 * Apply the headers to a context.
 *
 * Each step is independently guarded: a header must never fail a request, and
 * one unparseable URL should not cost the other headers.
 */
function applySecurityHeaders(
  c: HeaderContext,
  isSensitive: (pathname: string) => boolean,
  options: SecurityHeadersOptions = {},
  nonce?: string,
): void {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    c.header(key, value);
  }
  relaxResourcePolicy(c, isSensitive, options.crossOriginResourcePolicy, matcherFor);

  const contentType = c.res.headers.get('content-type') ?? '';
  if (contentType.includes('text/html')) {
    c.header('Content-Security-Policy', buildContentSecurityPolicy(options, nonce));
  }

  let pathname: string | undefined;
  try {
    pathname = new URL(c.req.url).pathname;
  } catch {
    // URL parsing must never fail the request; the `no-store` step is skipped.
  }
  if (pathname !== undefined && isSensitive(pathname)) {
    c.header('Cache-Control', 'no-store');
  }
  if (pathname !== undefined) applyPathRules(c, pathname, isSensitive, options.paths, matcherFor, buildContentSecurityPolicy(options));

  try {
    if (new URL(c.req.url).protocol === 'https:') {
      c.header('Strict-Transport-Security', STRICT_TRANSPORT_SECURITY);
    }
  } catch {
    // URL parsing must never fail the request.
  }
}

/**
 * The middleware.
 *
 * `isSensitive` is **required**, and its parameter is required, so a caller
 * cannot accidentally ship a predicate that returns `true` for everything
 * (caching a credential response) or `false` for everything (the no-op above).
 */
function securityHeaders(
  isSensitive: (pathname: string) => boolean,
  options: SecurityHeadersOptions = {},
): (c: HeaderContext, next: () => Promise<void>) => Promise<void> {
  normalizeScriptHashes(options.scriptHashes); // fail at construction, not on the first HTML response
  assertCorpPathsAreNotSensitive(options.crossOriginResourcePolicy, []);
  if (options.paths !== undefined) assertSecurityHeaderPathRules(options.paths, buildContentSecurityPolicy(options));
  return async (c: HeaderContext, next: () => Promise<void>): Promise<void> => {
    let nonce: string | undefined;
    if (options.scriptNonce === true) {
      nonce = mintNonce();
      c.set?.('cspNonce', nonce);
    }
    await next();
    try {
      applySecurityHeaders(c, isSensitive, options, nonce);
    } catch {
      // Headers must never fail the request.
    }
  };
}

/**
 * Build a predicate from this app's private path prefixes.
 *
 * A convenience over `securityHeaders`, not a default: it matches **exactly**
 * these prefixes, so a caller still has to name its own paths. The returned
 * function composes, so a repo with a second private surface can add its own
 * test without editing this one.
 */
function sensitivePaths(...prefixes: readonly string[]): (pathname: string) => boolean {
  if (prefixes.length === 0) {
    // Not a throw: a repo with nothing private is a legitimate state, and the
    // failure mode to avoid is silently caching a credential, which an empty
    // list cannot do. What it must not do is *look* like it protected something.
    return () => false;
  }
  const normalized = prefixes.map((prefix) => (prefix.endsWith('/') ? prefix : `${prefix}/`));
  return (pathname: string): boolean => normalized.some((prefix) => pathname.startsWith(prefix));
}

/**
 * One private-path entry: a string, a `RegExp` tested against the pathname, or a predicate.
 *
 * - `'/generate-totp'` matches that path **exactly** (and its one-trailing-slash form), nothing under it.
 * - `'/user/'` (ends with `/`) and `'/user/*'` match the **prefix**: everything under `/user/`
 *   (`'/user/*'` also matches `/user` itself). A string ending in `/` was a prefix before exact
 *   matching existed, and stays one.
 * - a `RegExp` or `(path) => boolean` decides for itself.
 */
type PathMatcher = string | RegExp | ((pathname: string) => boolean);

/**
The same type under the name `sensitivePaths` has always used.
*/
type SensitivePath = PathMatcher;

function matcherFor(entry: PathMatcher): (pathname: string) => boolean {
  if (typeof entry === 'function') return entry;
  if (entry instanceof RegExp) {
    // `test` on a global/sticky regex is stateful (`lastIndex`); a fresh clone per call keeps it pure.
    return (pathname) => new RegExp(entry.source, entry.flags.replaceAll(/[gy]/g, '')).test(pathname);
  }
  if (entry.endsWith('/*')) {
    const prefix = entry.slice(0, -1);
    return (pathname) => pathname.startsWith(prefix) || pathname === prefix.slice(0, -1);
  }
  if (entry.endsWith('/')) return (pathname) => pathname.startsWith(entry);
  return (pathname) => pathname === entry || pathname === `${entry}/`;
}

/**
 * Build the no-store predicate from {@link SensitivePath} entries (what `createApiApp({ sensitivePaths })` takes).
 * Empty means nothing is private, and says so rather than guessing.
 */
function sensitivePathMatcher(...entries: readonly PathMatcher[]): (pathname: string) => boolean {
  const matchers = entries.map((entry) => matcherFor(entry));
  return (pathname) => matchers.some((matches) => matches(pathname));
}

export {
  applySecurityHeaders,
  buildContentSecurityPolicy,
  inlineScriptHashes,
  securityHeaders,
  sensitivePaths,
  sensitivePathMatcher,
  sensitivePathMatcher as pathMatcher,
  CONTENT_SECURITY_POLICY,
  SECURITY_HEADERS,
  STRICT_TRANSPORT_SECURITY,
};
export type { HeaderContext, PathMatcher, SecurityHeadersOptions, SensitivePath };
