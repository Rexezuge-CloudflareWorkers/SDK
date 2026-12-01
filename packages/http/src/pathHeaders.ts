/**
 * Per-path security header narrowing: `securityHeaders.paths`.
 *
 * A public page may need a stricter policy than the app default (a share page that loads nothing and may not be
 * framed: `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, plus
 * `Referrer-Policy: no-referrer`). A rule states that for the paths it matches, applied **after** the defaults.
 *
 * ## Closed: narrow only
 *
 * - `referrerPolicy` is one of `no-referrer`, `same-origin`, `strict-origin`, `strict-origin-when-cross-origin`.
 * - `contentSecurityPolicy` is validated at construction. It must carry `default-src` and `frame-ancestors`, each
 *   directive at most once, and it must not carry `'unsafe-eval'`, a bare `*`, an `http:` source anywhere, or
 *   `'unsafe-inline'`, `data:`, `blob:` or a wildcard host in the directive that governs scripts (`script-src`,
 *   `script-src-elem`, `script-src-attr`, or `default-src` where `script-src` is absent). No comma (a second
 *   policy), no control character. A violation throws a `TypeError` at construction.
 * - By default it applies to an **HTML** response (like the default CSP), a `Referrer-Policy` to any response on the path.
 * - A `sensitivePaths` match is never weakened: an overlap decidable from string entries throws at construction
 *   (like `crossOriginResourcePolicy`), and per request a sensitive path takes only a referrer value at least as
 *   strict as the default (`no-referrer`, `same-origin`); its CSP is never replaced.
 * - `appliesTo: 'any'` is the one narrow door through both limits: the CSP then applies to every content type (a 404
 *   `text/plain`, a binary stream) and on a sensitive path, **because** the policy is also checked against the app's
 *   own default and may allow nothing more than it does (see `cspNarrowing.ts`). Equal or stricter is accepted;
 *   anything looser throws at construction. It is never a way to relax the default.
 * - The first matching rule wins.
 */
import { stringMatchersOverlap } from './corp.ts';
import { assertNoLooserThanDefault } from './cspNarrowing.ts';
import type { HeaderContext, PathMatcher } from './securityHeaders.ts';

type NarrowReferrerPolicy = 'no-referrer' | 'same-origin' | 'strict-origin' | 'strict-origin-when-cross-origin';

interface SecurityHeaderPathRule {
  /**
  Which paths the rule covers (a string with a trailing `*`, a `RegExp`, or a predicate: the `sensitivePaths` matchers).
  */
  match: PathMatcher;
  /**
  Replaces the default CSP on an HTML response there. Validated: see the module header.
  */
  contentSecurityPolicy?: string;
  /**
   * Which responses `contentSecurityPolicy` is sent on. `'html'` (the default) is an HTML response off a sensitive
   * path. `'any'` is every content type and a sensitive path too, and then the policy must be no looser than the
   * app's default CSP, directive by directive (it throws at construction otherwise). Requires `contentSecurityPolicy`.
   */
  appliesTo?: 'html' | 'any';
  referrerPolicy?: NarrowReferrerPolicy;
}

const REFERRER_POLICIES: readonly string[] = ['no-referrer', 'same-origin', 'strict-origin', 'strict-origin-when-cross-origin'];
/**
The referrer values no weaker than the default `same-origin`: the only ones a sensitive path may take.
*/
const STRICT_REFERRER_POLICIES: ReadonlySet<string> = new Set(['no-referrer', 'same-origin']);
const BASELINE_POLICY =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; form-action 'self'; base-uri 'self'; frame-ancestors 'none'";
const SCRIPT_DIRECTIVES = ['script-src', 'script-src-elem', 'script-src-attr'];

function fail(message: string): never {
  throw new TypeError(`securityHeaders.paths: ${message}`);
}

/**
 * Throw unless `policy` is a CSP a path may take. Exported for the tests and for a consumer that builds the string.
 */
function assertNarrowContentSecurityPolicy(policy: unknown): asserts policy is string {
  if (typeof policy !== 'string' || policy.trim() === '') fail('`contentSecurityPolicy` must be a non-empty string.');
  // eslint-disable-next-line no-control-regex -- header injection: no CR, LF or other control characters
  if (policy.includes(',') || /[\u0000-\u001F\u007F]/.test(policy))
    fail('`contentSecurityPolicy` must be one policy with no control characters.');
  const directives = new Map<string, string[]>();
  for (const part of policy.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    const name = tokens.shift()?.toLowerCase();
    if (name === undefined) continue;
    if (directives.has(name)) fail(`\`contentSecurityPolicy\` repeats the '${name}' directive.`);
    directives.set(
      name,
      tokens.map((token) => token.toLowerCase()),
    );
  }
  if (!directives.has('default-src')) fail("`contentSecurityPolicy` must contain 'default-src'.");
  if (!directives.has('frame-ancestors')) fail("`contentSecurityPolicy` must contain 'frame-ancestors'.");
  for (const [name, sources] of directives) {
    if (sources.includes("'unsafe-eval'")) fail(`\`contentSecurityPolicy\` must not allow 'unsafe-eval' (${name}).`);
    if (sources.includes('*')) fail(`\`contentSecurityPolicy\` must not use a bare '*' source (${name}).`);
    if (sources.includes('http:')) fail(`\`contentSecurityPolicy\` must not allow http: sources (${name}).`);
  }
  const governing = SCRIPT_DIRECTIVES.filter((name) => directives.has(name));
  if (!directives.has('script-src')) governing.push('default-src');
  for (const name of governing) {
    for (const source of directives.get(name) ?? []) {
      if (source === "'unsafe-inline'" || source === 'data:' || source === 'blob:' || source.startsWith('*')) {
        fail(`\`contentSecurityPolicy\` must not allow ${source} for scripts (${name}).`);
      }
    }
  }
}

function describe(rule: SecurityHeaderPathRule): string {
  return typeof rule.match === 'function' ? '[predicate]' : String(rule.match);
}

/**
 * Throw unless every rule is well formed and narrowing. Construction time, so a typo fails at startup.
 */
function assertSecurityHeaderPathRules(rules: readonly SecurityHeaderPathRule[], defaultPolicy?: string): void {
  if (!Array.isArray(rules)) fail('must be an array of { match, contentSecurityPolicy?, referrerPolicy? } rules.');
  for (const rule of rules as readonly Partial<SecurityHeaderPathRule>[]) {
    const match: unknown = rule?.match;
    if (typeof match !== 'string' && typeof match !== 'function' && !(match instanceof RegExp)) {
      fail('every rule needs a `match` (string, RegExp or predicate).');
    }
    if (typeof match === 'string' && !match.startsWith('/')) fail('`match` strings must start with "/".');
    if (rule.contentSecurityPolicy === undefined && rule.referrerPolicy === undefined) {
      fail('every rule needs a `contentSecurityPolicy` or a `referrerPolicy`.');
    }
    if (rule.contentSecurityPolicy !== undefined) assertNarrowContentSecurityPolicy(rule.contentSecurityPolicy);
    if (rule.appliesTo !== undefined && rule.appliesTo !== 'html' && rule.appliesTo !== 'any') fail("`appliesTo` must be 'html' or 'any'.");
    if (rule.appliesTo === 'any') {
      if (rule.contentSecurityPolicy === undefined) fail("`appliesTo: 'any'` needs a `contentSecurityPolicy`.");
      // Without the app's default (a direct call) the rule is checked against the kit's baseline policy.
      assertNoLooserThanDefault(rule.contentSecurityPolicy, defaultPolicy ?? BASELINE_POLICY);
    }
    if (rule.referrerPolicy !== undefined && !REFERRER_POLICIES.includes(rule.referrerPolicy)) {
      fail(`\`referrerPolicy\` must be one of ${REFERRER_POLICIES.join(', ')}.`);
    }
  }
}

/**
 * Refuse, at construction, a rule that could weaken a sensitive path: one with a CSP, or a referrer value weaker than
 * the default, whose string matcher overlaps a string `sensitivePaths` entry. A `RegExp` or predicate on either side
 * cannot be decided here and is enforced per request instead.
 */
function assertPathRulesAreNotSensitive(rules: readonly SecurityHeaderPathRule[] | undefined, sensitive: readonly PathMatcher[]): void {
  for (const rule of rules ?? []) {
    if (rule.appliesTo === 'any') continue; // checked no looser than the default, so it cannot weaken a sensitive path
    const weakens =
      rule.contentSecurityPolicy !== undefined || (rule.referrerPolicy !== undefined && !STRICT_REFERRER_POLICIES.has(rule.referrerPolicy));
    if (!weakens || typeof rule.match !== 'string') continue;
    for (const entry of sensitive) {
      if (typeof entry === 'string' && stringMatchersOverlap(rule.match, entry)) {
        throw new TypeError(
          `securityHeaders.paths cannot change '${describe(rule)}': it overlaps the sensitive path '${entry}', whose headers stay strict.`,
        );
      }
    }
  }
}

const VALIDATED = new WeakSet<readonly SecurityHeaderPathRule[]>();

/**
 * Apply the first matching rule after the defaults. Fails closed: a rule set that does not validate (an unvalidated
 * array handed straight to `applySecurityHeaders`) changes nothing, so the defaults stand.
 */
function applyPathRules(
  c: HeaderContext,
  pathname: string,
  isSensitive: (pathname: string) => boolean,
  rules: readonly SecurityHeaderPathRule[] | undefined,
  matcherFor: (entry: PathMatcher) => (pathname: string) => boolean,
  defaultPolicy?: string,
): void {
  if (rules === undefined || rules.length === 0) return;
  if (!VALIDATED.has(rules)) {
    try {
      assertSecurityHeaderPathRules(rules, defaultPolicy);
    } catch {
      return;
    }
    VALIDATED.add(rules);
  }
  const rule = rules.find((entry) => matcherFor(entry.match)(pathname));
  if (rule === undefined) return;
  const sensitive = isSensitive(pathname);
  if (rule.referrerPolicy !== undefined && (!sensitive || STRICT_REFERRER_POLICIES.has(rule.referrerPolicy))) {
    c.header('Referrer-Policy', rule.referrerPolicy);
  }
  const html = (c.res.headers.get('content-type') ?? '').includes('text/html');
  if (rule.contentSecurityPolicy !== undefined && (rule.appliesTo === 'any' || (html && !sensitive))) {
    c.header('Content-Security-Policy', rule.contentSecurityPolicy);
  }
}

export { applyPathRules, assertNarrowContentSecurityPolicy, assertPathRulesAreNotSensitive, assertSecurityHeaderPathRules };
export type { NarrowReferrerPolicy, SecurityHeaderPathRule };
