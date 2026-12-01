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
const NAVIGATION_DIRECTIVES = new Set(['form-action', 'base-uri', 'frame-ancestors']);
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
/**
 * CSP Level 3 fallback chains: the directive a browser consults when a fetch directive is absent.
 */
const FALLBACKS: Readonly<Record<string, readonly string[]>> = {
  'script-src-elem': ['script-src', 'default-src'],
  'script-src-attr': ['script-src', 'default-src'],
  'style-src-elem': ['style-src', 'default-src'],
  'style-src-attr': ['style-src', 'default-src'],
  'frame-src': ['child-src', 'default-src'],
  'worker-src': ['child-src', 'script-src', 'default-src'],
};

/**
 * The sources a policy enforces for `name`, after fallbacks; `undefined` when nothing restricts it.
 */
function effectiveSources(policy: ReadonlyMap<string, string[]>, name: string): readonly string[] | undefined {
  for (const candidate of [name, ...(FALLBACKS[name] ?? ['default-src'])]) {
    const sources = policy.get(candidate);
    if (sources !== undefined) return sources;
  }
  return undefined;
}

function assertNoLooserThanDefault(rulePolicy: string, defaultPolicy: string): void {
  const rule = parseDirectives(rulePolicy);
  const base = parseDirectives(defaultPolicy);
  // Compare what the browser would actually enforce for every fetch directive, following each policy's own fallback
  // chain. Comparing only the directives the rule spells out would miss an omitted one that falls back to a wider
  // `default-src` than the default policy's specific directive (e.g. default `script-src 'self'`, rule only
  // `default-src 'self' https://cdn.example`).
  for (const name of FETCH_DIRECTIVES) {
    const ruleSources = effectiveSources(rule, name);
    const baseSources = effectiveSources(base, name);
    if (baseSources === undefined) continue;
    if (ruleSources === undefined || !withinSources(ruleSources, baseSources)) {
      fail(`with \`appliesTo: 'any'\`, the '${name}' directive must not allow more than the default policy does.`);
    }
  }
  for (const [name, sources] of rule) {
    if (FETCH_DIRECTIVES.has(name)) {
      continue;
    }
    if (NAVIGATION_DIRECTIVES.has(name)) {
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
