/**
 * The read-only request context an {@link ErrorShape} `toBody` receives as its second argument.
 *
 * A shape may need the request to choose its dialect (Subsonic answers JSON for `f=json` and XML otherwise) or its
 * language (a masked message in the caller's locale). It gets exactly that and nothing that could change the answer
 * or leak a secret:
 *
 * - `url` is a fresh `URL` (mutating it changes nothing), `method` is the verb.
 * - `headers` is a **read-only view**: `get`, `has`, `forEach`, `entries`, `keys`, `values` work; `set`, `append`
 *   and `delete` throw a `TypeError`. Credential headers (`Authorization`, `Proxy-Authorization`, `Cookie`,
 *   `Cf-Access-Jwt-Assertion`, `X-Api-Key`) are not in the view, so a shape cannot echo a secret into an error body.
 * - `locale` is the first language tag of `Accept-Language` (`en-US`), or absent when there is none or it is not a
 *   well-formed tag. `errors.locale` replaces that derivation for an app that keeps the locale elsewhere.
 * - The body is not exposed, ever.
 */

interface ErrorRequestContext {
  readonly url: URL;
  readonly method: string;
  /**
  A read-only `Headers`; credential headers are omitted.
  */
  readonly headers: Headers;
  /**
  The caller's preferred locale tag (BCP 47), when known.
  */
  readonly locale?: string;
}

/**
Headers a shape never sees.
*/
const HIDDEN_HEADERS: ReadonlySet<string> = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'cf-access-jwt-assertion',
  'x-api-key',
]);

const LOCALE_TAG = /^[A-Z]{2,3}(?:-[A-Z0-9]{2,8}){0,3}$/i;

/**
A `Headers` whose mutators throw, over a copy without the credential headers.
*/
function readonlyHeaders(source: Headers): Headers {
  const copy = new Headers();
  source.forEach((value, name) => {
    if (!HIDDEN_HEADERS.has(name.toLowerCase())) copy.append(name, value);
  });
  const refuse = (): never => {
    throw new TypeError('The headers of an error context are read-only.');
  };
  return new Proxy(copy, {
    get(target, property): unknown {
      if (property === 'set' || property === 'append' || property === 'delete') return refuse;
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/**
The first well-formed language tag of an `Accept-Language` header.
*/
function localeFromAcceptLanguage(header: string | null): string | undefined {
  const first = header?.split(',', 1)[0]?.split(';', 1)[0]?.trim();
  return first !== undefined && LOCALE_TAG.test(first) ? first : undefined;
}

/**
 * Build the context for one request. `resolveLocale` (the app's `errors.locale`) wins over `Accept-Language`; a
 * resolver that throws or answers something that is not a well-formed tag leaves `locale` absent.
 */
function errorRequestContext(request: Request, resolveLocale?: (request: ErrorRequestContext) => string | undefined): ErrorRequestContext {
  const base = { url: new URL(request.url), method: request.method, headers: readonlyHeaders(request.headers) };
  let locale = localeFromAcceptLanguage(request.headers.get('accept-language'));
  if (resolveLocale !== undefined) {
    try {
      const resolved = resolveLocale(base);
      locale = typeof resolved === 'string' && LOCALE_TAG.test(resolved) ? resolved : undefined;
    } catch {
      locale = undefined;
    }
  }
  return locale === undefined ? base : { ...base, locale };
}

export { errorRequestContext, localeFromAcceptLanguage };
export type { ErrorRequestContext };
