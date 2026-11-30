/**
 * Per-path content-type allow-lists: `hardening.contentType.allowByPath`.
 *
 * A non-JSON endpoint (git smart-HTTP's `application/x-git-upload-pack-request`, a WebDAV `application/xml` plane) used
 * to be excluded from the content-type guard, which left it with no guard at all. A rule keeps the guard on that path
 * and swaps the list: on a matching path **exactly** the rule's `allow` types are accepted, and not the global list.
 *
 * ## Closed
 *
 * - `allow: 'any'` is the explicit, greppable "any type, body still capped" rule. Wildcards inside type strings stay
 *   forbidden; a multipart contract route still wins over an `'any'` rule.
 * - No wildcards: every `allow` entry is one concrete `type/subtype` (a `*` is a definition-time error), and the
 *   list cannot be empty, so a rule can narrow what a path takes but never open it to anything.
 * - The first matching rule wins. A rule applies on any path it matches, inside the global `paths` or not, and a path
 *   in both a rule and `exclude` is still guarded by the rule (the stricter of the two).
 * - A registered multipart contract route wins over a rule: on that method + path the guard takes the types the
 *   contract declared (`multipart/form-data`, or JSON as well for a `json-or-multipart` body) and ignores `allow`.
 */
import type { MiddlewareHandler } from 'hono';
import { sensitivePathMatcher } from '../securityHeaders.ts';
import type { PathMatcher } from '../securityHeaders.ts';
import { contentTypeGuard } from './hardening.ts';
import type { MultipartRegistry } from './multipart.ts';

interface ContentTypePathRule {
  /**
  Which paths the rule covers. Same matcher semantics as `sensitivePaths` (string with a trailing `*`, `RegExp`, predicate).
  */
  match: PathMatcher;
  /**
   * The only media types accepted there, e.g. `['application/x-git-upload-pack-request']`. No wildcards.
   *
   * `'any'` is the one deliberate opt-in to "any content type, or none" (an arbitrary-type upload plane such as a
   * WebDAV `PUT`): the content-type check is skipped on that path, and **only** that check. The body cap, the method
   * guard and the origin guard still apply. It is a literal, greppable string, never a wildcard inside a type.
   */
  allow: readonly string[] | 'any';
}

/**
The `allow` value that admits any content type (or none) on a path; the body cap still applies.
*/
const ANY_CONTENT_TYPE = 'any';

/**
A media type without parameters or wildcards: `application/x-git-upload-pack-request`.
*/
const CONCRETE_MEDIA_TYPE = /^[a-z\d][\w!#$&^.+-]*\/[a-z\d][\w!#$&^.+-]*$/i;

/**
 * Throw unless every rule has a matcher and a non-empty list of concrete media types. Construction-time, so a wildcard
 * or a typo fails the app at startup rather than silently admitting (or refusing) a path.
 */
function assertContentTypePathRules(rules: readonly ContentTypePathRule[]): void {
  if (!Array.isArray(rules)) throw new TypeError('hardening.contentType.allowByPath must be an array of { match, allow } rules.');
  for (const rule of rules as readonly Partial<ContentTypePathRule>[]) {
    const match: unknown = rule?.match;
    if (typeof match !== 'string' && typeof match !== 'function' && !(match instanceof RegExp)) {
      throw new TypeError('hardening.contentType.allowByPath: every rule needs a `match` (string, RegExp or predicate).');
    }
    const allow: unknown = rule.allow;
    if (allow === ANY_CONTENT_TYPE) continue;
    if (!Array.isArray(allow) || allow.length === 0) {
      throw new TypeError('hardening.contentType.allowByPath: every rule needs a non-empty `allow` list or \'any\'.');
    }
    for (const type of allow as unknown[]) {
      if (typeof type !== 'string' || !CONCRETE_MEDIA_TYPE.test(type)) {
        throw new TypeError(
          'hardening.contentType.allowByPath: `allow` takes concrete type/subtype media types; wildcards are not allowed.',
        );
      }
    }
  }
}

/**
 * The rule that covers `pathname`, or `null`. The first match wins.
 */
function ruleMatcher(rules: readonly ContentTypePathRule[]): (pathname: string) => ContentTypePathRule | null {
  const compiled = rules.map((rule) => ({ rule, matches: sensitivePathMatcher(rule.match) }));
  return (pathname) => compiled.find((entry) => entry.matches(pathname))?.rule ?? null;
}

/**
 * The middleware for the rules: on a path a rule covers, the content-type guard runs with exactly that rule's `allow`
 * list (a registered multipart route keeps its own types, see the header); everywhere else it passes. Mounted on `*`.
 */
function perPathContentTypeGuard(
  rules: readonly ContentTypePathRule[],
  allowEmptyBody: readonly PathMatcher[] | undefined,
  multipart: MultipartRegistry,
): MiddlewareHandler {
  assertContentTypePathRules(rules);
  const covering = ruleMatcher(rules);
  const guards = new Map(rules.map((rule) => [rule, contentTypeGuard(rule.allow, allowEmptyBody, multipart)] as const));
  return async (c, next): Promise<Response | void> => {
    const rule = covering(c.req.path);
    const guard = rule === null ? undefined : guards.get(rule);
    return guard === undefined ? await next() : await guard(c, next);
  };
}

export { ANY_CONTENT_TYPE, assertContentTypePathRules, perPathContentTypeGuard, ruleMatcher };
export type { ContentTypePathRule };
