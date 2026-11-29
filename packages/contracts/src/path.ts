/**
 * Path templates: `/user/items/:id`, the Hono/chanfana spelling, so one string
 * is both the route the backend registers and the URL the client builds.
 *
 * Only plain `:name` segments are accepted. Hono's regex (`:id{[0-9]+}`) and
 * optional (`:id?`) forms are refused at definition: the client would have to
 * re-implement Hono's matcher to build those URLs, and a contract whose two
 * ends disagree about a URL is the bug this package exists to remove.
 *
 * One extension, because a catch-all is a real route shape: a **trailing
 * wildcard** segment, `/files/:path*` (or the bare `/files/*`, shorthand for
 * `:path*`). It captures the rest of the path, slashes included, as the param
 * `path` (or the name you chose). The client builds it by encoding each
 * sub-segment, so `a/b c` becomes `a/b%20c`. A `*` anywhere else is refused.
 */

/**
 * The parameter names in a template, as a union: `PathParamNames<'/a/:id/b/:sub'>`
 * is `'id' | 'sub'`, and `never` for a template with none.
 */
type PathParamNames<P extends string> = P extends `${string}:${infer Rest}`
  ? Rest extends `${infer Name}/${infer Tail}`
    ? Name | PathParamNames<`/${Tail}`>
    : Rest extends `${infer Name}*`
      ? Name
      : Rest
  : P extends `${string}/*`
    ? 'path'
    : never;

/**
A value a path segment may be built from. Encoded with `encodeURIComponent`.
*/
type PathValue = string | number;

const PARAM_NAME = /^[a-z_]\w*$/i;

/**
The param a bare trailing `*` captures.
*/
const WILDCARD_DEFAULT_NAME = 'path';

/**
 * The name of the trailing wildcard param (`/files/:path*` gives `path`, bare `/files/*` gives `path`),
 * or `null` when the template has none.
 */
function wildcardParamName(template: string): string | null {
  const last = template.slice(template.lastIndexOf('/') + 1);
  if (last === '*') return WILDCARD_DEFAULT_NAME;
  return last.startsWith(':') && last.endsWith('*') ? last.slice(1, -1) : null;
}

/**
 * The template as Hono spells it: a trailing wildcard becomes `:name{.+}`, so the remainder is never empty
 * (`/files` alone is a miss; declare it as its own endpoint if it should answer). A template without one is returned unchanged.
 */
function honoPath(template: string): string {
  const name = wildcardParamName(template);
  if (name === null) return template;
  return `${template.slice(0, template.lastIndexOf('/') + 1)}:${name}{.+}`;
}

/**
 * The parameter names of a template, in order. Throws a `TypeError` for a
 * template the client could not build: not starting with `/`, a malformed or
 * repeated name, or Hono's regex/optional syntax.
 */
function pathParamNames(template: string): string[] {
  if (!template.startsWith('/')) {
    throw new TypeError(`Contract path must start with "/": ${template}`);
  }
  const names: string[] = [];
  const wildcard = wildcardParamName(template);
  const segments = template.split('/');
  for (const [index, segment] of segments.entries()) {
    const terminal = wildcard !== null && index === segments.length - 1;
    if (!terminal && segment.includes('*')) {
      throw new TypeError(`Contract path may use "*" only as the last segment ("*" or ":name*"): ${template}`);
    }
    if (!terminal && !segment.startsWith(':')) continue;
    const name = terminal ? wildcard : segment.slice(1);
    if (!PARAM_NAME.test(name)) {
      throw new TypeError(`Contract path parameter must be a plain ":name" segment: ${template}`);
    }
    if (names.includes(name)) {
      throw new TypeError(`Contract path repeats parameter "${name}": ${template}`);
    }
    names.push(name);
  }
  return names;
}

/**
 * Fills a template. Every value is `encodeURIComponent`-encoded, so an id with
 * a `/` or `?` stays one segment. A missing or empty value throws rather than
 * producing `/user/items/` or `/user/items/undefined`.
 *
 * The trailing wildcard is the exception on encoding only: its value is encoded per sub-segment, so
 * `a/b` stays two segments (a `.` or `..` sub-segment throws). It may not be empty.
 */
function buildPath(template: string, params: Readonly<Record<string, PathValue>> = {}): string {
  const wildcard = wildcardParamName(template);
  const segments = template.split('/');
  return segments
    .map((segment, index) => {
      const terminal = wildcard !== null && index === segments.length - 1;
      if (!terminal && !segment.startsWith(':')) return segment;
      const name = terminal ? wildcard : segment.slice(1);
      const value = Object.hasOwn(params, name) ? params[name] : undefined;
      if (value === undefined || value === null || String(value) === '') {
        throw new TypeError(`Missing path parameter "${name}" for ${template}`);
      }
      return terminal
        ? String(value)
            .split('/')
            .map((part) => {
              if (part === '.' || part === '..') throw new TypeError(`Path parameter "${name}" may not contain "." or ".." segments`);
              return encodeURIComponent(part);
            })
            .join('/')
        : encodeURIComponent(String(value));
    })
    .join('/');
}

export { buildPath, honoPath, pathParamNames, wildcardParamName };
export type { PathParamNames, PathValue };
