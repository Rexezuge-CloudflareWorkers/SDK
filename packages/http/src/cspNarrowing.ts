/**
 * The "no looser than the default" check behind `securityHeaders.paths[].appliesTo: 'any'`.
 *
 * A path rule that applies to every content type, including a `sensitivePaths` match, is only safe if it cannot
 * widen what the app's own CSP allows. So on top of the structural checks (`assertNarrowContentSecurityPolicy`) it is
 * compared with the app's actual default policy, directive by directive:
 *
 * - every source a fetch directive (`script-src`, `img-src`, ...) lists must already be allowed by the default for that
 *   directive (its own sources, else `default-src`'s), or the directive must be exactly `'none'`;
 * - `form-action`, `base-uri` and `frame-ancestors` (which do not fall back to `default-src`) must be present and
 *   no looser than the default's;
 * - the only directives a rule may add that the default does not carry are tightening flags (`sandbox`,
 *   `upgrade-insecure-requests`, `block-all-mixed-content`);
 * - an unknown directive, or a reporting directive (`report-uri`, `report-to`), is refused.
 *
 * A violation throws a `TypeError` at construction.
 */

const FETCH_DIRECTIVES = new Set([
  'default-src',
  'script-src',
  'script-src-elem',
  'script-src-attr',
  'style-src',
  'style-src-elem',
  'style-src-attr',
  'img-src',
  'font-src',
  'connect-src',
  'media-src',
  'object-src',
  'frame-src',
  'child-src',
  'worker-src',
  'manifest-src',
  'prefetch-src',
]);
const NAVIGATION_DIRECTIVES = ['form-action', 'base-uri', 'frame-ancestors'];
const TIGHTENING_FLAGS = new Set(['sandbox', 'upgrade-insecure-requests', 'block-all-mixed-content']);
const NONE = "'none'";

function parseDirectives(policy: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const part of policy.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    const name = tokens.shift()?.toLowerCase();
    if (name !== undefined) {
      directives.set(
        name,
        tokens.map((token) => token.toLowerCase()),
      );
    }
  }
  return directives;
}

function fail(message: string): never {
  throw new TypeError(`securityHeaders.paths: ${message}`);
}

/**
 * Whether `sources` allows nothing beyond `allowed`. `'none'` allows nothing, so it is within anything; an empty list
 * (the directive is absent) is the caller's concern.
 */
function withinSources(sources: readonly string[], allowed: readonly string[]): boolean {
  if (sources.length === 1 && sources[0] === NONE) return true;
  if (allowed.length === 1 && allowed[0] === NONE) return false;
  return sources.every((source) => allowed.includes(source));
}

/**
 * Throw unless `rulePolicy` allows nothing `defaultPolicy` does not. Both are CSP strings; the rule is assumed to have
 * passed `assertNarrowContentSecurityPolicy` already.
 */
function assertNoLooserThanDefault(rulePolicy: string, defaultPolicy: string): void {
  const rule = parseDirectives(rulePolicy);
  const base = parseDirectives(defaultPolicy);
  const effective = (name: string): readonly string[] => base.get(name) ?? base.get('default-src') ?? [];

  for (const [name, sources] of rule) {
    if (FETCH_DIRECTIVES.has(name)) {
      if (!withinSources(sources, effective(name))) {
        fail(`with \`appliesTo: 'any'\`, the '${name}' directive must not allow more than the default policy does.`);
      }
    } else if (NAVIGATION_DIRECTIVES.includes(name)) {
      if (!withinSources(sources, base.get(name) ?? [NONE])) {
        fail(`with \`appliesTo: 'any'\`, the '${name}' directive must not allow more than the default policy does.`);
      }
    } else if (!TIGHTENING_FLAGS.has(name)) {
      fail(`with \`appliesTo: 'any'\`, the '${name}' directive is not allowed (only fetch, navigation and tightening directives).`);
    }
  }
  for (const name of NAVIGATION_DIRECTIVES) {
    if (base.has(name) && !rule.has(name)) {
      fail(`with \`appliesTo: 'any'\`, the policy must restate '${name}' (it does not fall back to default-src).`);
    }
  }
}

export { assertNoLooserThanDefault };
