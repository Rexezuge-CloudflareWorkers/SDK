/**
 * OpenAPI `security` for contract endpoints.
 *
 * A contract's `auth` is one of three surfaces (`access`, `apiKey`, `public`). The kit maps each authenticated
 * surface to the security scheme(s) the generated document declares, so a documented endpoint says how to call it
 * and Swagger UI's Authorize button works:
 *
 * - `access` (default scheme `CloudflareAccess`): an `apiKey` in the `Cf-Access-Jwt-Assertion` header, which is
 *   exactly what `accessAuth` reads.
 * - `apiKey` (default scheme `ApiKey`): an HTTP bearer token. Keys are app-specific (`apiKeyAuth`'s verifier is a
 *   port), so the app overrides it with `docs.security.apiKey` to say where its key travels.
 * - `public`: no `security` at all.
 *
 * Declaring the scheme is documentation, not enforcement: the fail-closed `401` in `registerContract` and the
 * auth middleware remain the only gate, and no option here can switch them off.
 *
 * OpenAPI's `apiKey` scheme can sit in a `header`, a `query` or a `cookie`, but not a path segment. A key carried in
 * the path (`/api/:api_key/...`) is documented as the path parameter itself plus a scheme whose description says so;
 * see the README.
 */
import type { DocsOptions } from './createApiApp.ts';

/**
The one member of an app this module touches: chanfana's OpenAPI registry.
*/
interface RegistryHolder {
  registry: { registerComponent(type: 'securitySchemes', name: string, scheme: SecurityScheme): unknown };
}

/**
One OpenAPI security scheme, the three shapes a family API uses.
*/
type SecurityScheme =
  | { type: 'apiKey'; in: 'header' | 'query' | 'cookie'; name: string; description?: string }
  | { type: 'http'; scheme: string; bearerFormat?: string; description?: string }
  | { type: 'openIdConnect'; openIdConnectUrl: string; description?: string };

/**
The schemes a surface accepts, by name. Alternatives: a request satisfies the endpoint with any one of them.
*/
type SurfaceSchemes = Readonly<Record<string, SecurityScheme>>;

/**
`docs.security`: replace the default scheme(s) of a surface.
*/
interface DocsSecurity {
  access?: SurfaceSchemes;
  apiKey?: SurfaceSchemes;
}

/**
The scheme names a contract endpoint references, per authenticated surface.
*/
interface SecurityNames {
  readonly access: readonly string[];
  readonly apiKey: readonly string[];
}

const DEFAULT_SECURITY_SCHEMES: Readonly<Required<DocsSecurity>> = {
  access: {
    CloudflareAccess: {
      type: 'apiKey',
      in: 'header',
      name: 'Cf-Access-Jwt-Assertion',
      description: 'The Cloudflare Access JWT. Access adds it to every request that passes the Access application in front of the worker.',
    },
  },
  apiKey: {
    ApiKey: { type: 'http', scheme: 'bearer', description: 'An API key or token issued by the application.' },
  },
};

const DEFAULT_SECURITY_NAMES: SecurityNames = { access: ['CloudflareAccess'], apiKey: ['ApiKey'] };

const SCHEME_NAME = /^[A-Za-z0-9._-]+$/;

const namesByApp = new WeakMap<object, SecurityNames>();

function checkSurface(surface: string, schemes: SurfaceSchemes): void {
  const names = Object.keys(schemes);
  if (names.length === 0)
    throw new TypeError(`docs.security.${surface} must declare at least one scheme (an authenticated surface cannot be undocumented)`);
  for (const name of names) {
    if (!SCHEME_NAME.test(name))
      throw new TypeError(`docs.security.${surface}: scheme name ${JSON.stringify(name)} must match ${SCHEME_NAME.source}`);
  }
}

/**
 * Register the security schemes on an app's OpenAPI registry and remember which names its contract endpoints
 * reference. Called by `createApiApp`; a hand-written route can reference the same names in its own `security`.
 */
function registerSecuritySchemes(app: RegistryHolder, docs: DocsOptions | false | undefined): void {
  if (docs === false) return;
  const access = docs?.security?.access ?? DEFAULT_SECURITY_SCHEMES.access;
  const apiKey = docs?.security?.apiKey ?? DEFAULT_SECURITY_SCHEMES.apiKey;
  checkSurface('access', access);
  checkSurface('apiKey', apiKey);
  const seen = new Map<string, string>();
  for (const [name, scheme] of [...Object.entries(access), ...Object.entries(apiKey)]) {
    const serialized = JSON.stringify(scheme);
    // One name, two meanings, would make the document say the opposite of what one of the surfaces does.
    if (seen.has(name) && seen.get(name) !== serialized) {
      throw new TypeError(`docs.security: scheme name ${JSON.stringify(name)} is declared twice with different definitions`);
    }
    seen.set(name, serialized);
    app.registry.registerComponent('securitySchemes', name, scheme);
  }
  namesByApp.set(app, { access: Object.keys(access), apiKey: Object.keys(apiKey) });
}

/**
The names a contract endpoint's `security` references on this app (the defaults for an app not built by `createApiApp`).
*/
function securityNamesFor(app: object): SecurityNames {
  return namesByApp.get(app) ?? DEFAULT_SECURITY_NAMES;
}

/**
The `security` requirement list for an endpoint's `auth`, or `undefined` for `public`.
*/
function securityRequirements(auth: 'access' | 'apiKey' | 'public', names: SecurityNames): Array<Record<string, string[]>> | undefined {
  if (auth === 'public') return undefined;
  return names[auth].map((name) => ({ [name]: [] }));
}

export { DEFAULT_SECURITY_NAMES, DEFAULT_SECURITY_SCHEMES, registerSecuritySchemes, securityNamesFor, securityRequirements };
export type { DocsSecurity, SecurityNames, SecurityScheme, SurfaceSchemes };
