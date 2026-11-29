/**
 * Path templates: `/user/items/:id`, the Hono/chanfana spelling, so one string
 * is both the route the backend registers and the URL the client builds.
 *
 * Only plain `:name` segments are accepted. Hono's regex (`:id{[0-9]+}`) and
 * optional (`:id?`) forms are refused at definition: the client would have to
 * re-implement Hono's matcher to build those URLs, and a contract whose two
 * ends disagree about a URL is the bug this package exists to remove.
 */

/**
 * The parameter names in a template, as a union: `PathParamNames<'/a/:id/b/:sub'>`
 * is `'id' | 'sub'`, and `never` for a template with none.
 */
type PathParamNames<P extends string> = P extends `${string}:${infer Rest}`
  ? Rest extends `${infer Name}/${infer Tail}`
    ? Name | PathParamNames<`/${Tail}`>
    : Rest
  : never;

/**
A value a path segment may be built from. Encoded with `encodeURIComponent`.
*/
type PathValue = string | number;

const PARAM_NAME = /^[a-z_]\w*$/i;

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
  for (const segment of template.split('/')) {
    if (!segment.startsWith(':')) continue;
    const name = segment.slice(1);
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
 */
function buildPath(template: string, params: Readonly<Record<string, PathValue>> = {}): string {
  return template
    .split('/')
    .map((segment) => {
      if (!segment.startsWith(':')) return segment;
      const name = segment.slice(1);
      const value = Object.hasOwn(params, name) ? params[name] : undefined;
      if (value === undefined || value === null || String(value) === '') {
        throw new TypeError(`Missing path parameter "${name}" for ${template}`);
      }
      return encodeURIComponent(String(value));
    })
    .join('/');
}

export { buildPath, pathParamNames };
export type { PathParamNames, PathValue };
