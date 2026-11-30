/**
 * Per-path `Cross-Origin-Resource-Policy`. Imports only types from `securityHeaders.ts` (which imports this), so
 * there is no runtime cycle; the matcher compiler is passed in.
 */
import type { HeaderContext, PathMatcher } from './securityHeaders.ts';

/**
 * A response policy a path may relax `Cross-Origin-Resource-Policy` to. `same-origin` is the default and is not
 * listed: it is never a relaxation.
 */
type CrossOriginResourcePolicyValue = 'same-site' | 'cross-origin';

/**
 * Per-path `Cross-Origin-Resource-Policy`. The default is `same-origin` on every response and cannot be changed:
 * `default` only accepts the literal `'same-origin'`. A matching path is relaxed only for a `GET`/`HEAD` that
 * answered 2xx or 304 (an error envelope, a 429 or a mutation stays `same-origin`), and **never** for a
 * `sensitivePaths` match: an overlap that can be decided from the entries throws at construction, and any other
 * overlap (a `RegExp` or a predicate) is refused per request.
 */
interface CrossOriginResourcePolicyOptions {
  default?: 'same-origin';
  paths: readonly { match: PathMatcher; policy: CrossOriginResourcePolicyValue }[];
}

/**
 * Relax CORP for a matching public GET/HEAD success. Fails closed: anything unexpected leaves `same-origin`.
 */
function relaxResourcePolicy(
  c: HeaderContext,
  isSensitive: (pathname: string) => boolean,
  options: CrossOriginResourcePolicyOptions | undefined,
  matcherFor: (entry: PathMatcher) => (pathname: string) => boolean,
): void {
  if (options === undefined || options.paths.length === 0) return;
  const method = c.req.method?.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return;
  const status = c.res.status;
  if (status === undefined || !((status >= 200 && status < 300) || status === 304)) return;
  let pathname: string;
  try {
    pathname = new URL(c.req.url).pathname;
  } catch {
    return;
  }
  if (isSensitive(pathname)) return; // the per-request half of "never on a sensitive path"
  const rule = options.paths.find((entry) => matcherFor(entry.match)(pathname));
  if (rule !== undefined) c.header('Cross-Origin-Resource-Policy', rule.policy);
}

/**
 * The shape of a string matcher, for deciding overlap without a request: an exact path, or a prefix (a `/*` entry
 * is the prefix plus the bare directory path).
 */
function stringShape(entry: string): { prefix: boolean; value: string; alsoExact?: string } {
  if (entry.endsWith('/*')) return { prefix: true, value: entry.slice(0, -1), alsoExact: entry.slice(0, -2) };
  if (entry.endsWith('/')) return { prefix: true, value: entry };
  return { prefix: false, value: entry, alsoExact: `${entry}/` };
}

/**
 * True when two string matchers can match the same pathname. Only strings are decidable; the caller handles the rest.
 */
function stringMatchersOverlap(a: string, b: string): boolean {
  const left = stringShape(a);
  const right = stringShape(b);
  const covers = (prefix: { value: string; alsoExact?: string }, other: { value: string; alsoExact?: string }): boolean =>
    other.value.startsWith(prefix.value) || (other.alsoExact?.startsWith(prefix.value) ?? false) || other.value === prefix.alsoExact;
  if (left.prefix && right.prefix) return covers(left, right) || covers(right, left);
  if (left.prefix) return covers(left, right);
  if (right.prefix) return covers(right, left);
  return left.value === right.value || left.alsoExact === right.value || right.alsoExact === left.value;
}

/**
 * Refuse, at construction, a relaxed CORP path that overlaps a sensitive entry where both are strings (decidable).
 * A `RegExp` / predicate on either side cannot be decided here and is enforced per request instead.
 */
function assertCorpPathsAreNotSensitive(options: CrossOriginResourcePolicyOptions | undefined, sensitive: readonly PathMatcher[]): void {
  if (options === undefined) return;
  if ((options.default as string | undefined) !== undefined && options.default !== 'same-origin') {
    throw new TypeError("crossOriginResourcePolicy.default can only be 'same-origin'.");
  }
  for (const rule of options.paths) {
    if (rule.policy !== 'cross-origin' && rule.policy !== 'same-site') {
      throw new TypeError("crossOriginResourcePolicy.paths[].policy must be 'cross-origin' or 'same-site'.");
    }
    if (typeof rule.match !== 'string') continue;
    if (!rule.match.startsWith('/')) throw new TypeError('crossOriginResourcePolicy.paths[].match strings must start with "/".');
    for (const entry of sensitive) {
      if (typeof entry === 'string' && stringMatchersOverlap(rule.match, entry)) {
        throw new TypeError(
          `crossOriginResourcePolicy cannot relax '${rule.match}': it overlaps the sensitive path '${entry}', which stays same-origin.`,
        );
      }
    }
  }
}

export { assertCorpPathsAreNotSensitive, relaxResourcePolicy, stringMatchersOverlap };
export type { CrossOriginResourcePolicyOptions, CrossOriginResourcePolicyValue };
