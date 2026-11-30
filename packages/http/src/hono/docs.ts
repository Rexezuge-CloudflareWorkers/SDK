/**
 * The Content-Security-Policy for the Swagger UI page `createApiApp` serves.
 *
 * chanfana's `/docs` page is an HTML shell that loads Swagger UI's script and
 * stylesheet from jsDelivr. The kit's strict HTML policy
 * (`CONTENT_SECURITY_POLICY`, `script-src 'self'`) blocks both, so the page
 * rendered blank: the boundary was doing its job on a page the kit itself served.
 *
 * The fix is a **second, narrower** policy, applied by `createApiApp` to the docs
 * path and nothing else:
 *
 * - The only extra source is the exact Swagger UI asset directory chanfana
 *   references (`swagger-ui-dist@<version>/`), a CSP path source, not the whole
 *   CDN. A different package on the same CDN is still refused.
 * - It is **closed**. There is no option to pass a policy, and the public
 *   `securityHeaders` middleware is unchanged. A consumer cannot loosen the CSP
 *   for its own pages through this door. The docs page is the kit's page, so the
 *   policy for it is the kit's too.
 *
 * The suite parses chanfana's own `getSwaggerUI` output and asserts every
 * external asset is covered, so a chanfana bump that moves the Swagger UI
 * version fails the test rather than blanking `/docs` again.
 */

/**
The Swagger UI asset directory chanfana 3.4's `getSwaggerUI` loads from.
*/
const SWAGGER_UI_ASSET_SOURCE = 'https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/';

/**
 * The docs page policy: the strict one, plus the Swagger UI directory for scripts and styles, plus the
 * `'sha256-…'` of each inline script the page itself carries (chanfana boots Swagger UI from one). Hashing
 * the page the kit is about to send means `script-src` never needs `'unsafe-inline'`, here either.
 */
function docsContentSecurityPolicy(scriptHashes: readonly string[]): string {
  return [
    "default-src 'self'",
    "img-src 'self' data:",
    `style-src 'self' 'unsafe-inline' ${SWAGGER_UI_ASSET_SOURCE}`,
    `script-src 'self' ${[...scriptHashes, SWAGGER_UI_ASSET_SOURCE].join(' ')}`,
    "object-src 'none'",
    "form-action 'self'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
}

/**
 * The pre-1.19 docs policy, kept as a constant for anyone who imported it. **`createApiApp` no longer sends
 * it**: it carried `script-src 'unsafe-inline'`; the page now gets {@link docsContentSecurityPolicy}.
 *
 * @deprecated Use the header `createApiApp` sets. Removed in 2.0.
 */
const DOCS_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "img-src 'self' data:",
  `style-src 'self' 'unsafe-inline' ${SWAGGER_UI_ASSET_SOURCE}`,
  `script-src 'self' 'unsafe-inline' ${SWAGGER_UI_ASSET_SOURCE}`,
  "object-src 'none'",
  "form-action 'self'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  'upgrade-insecure-requests',
].join('; ');

/**
 * Whether `pathname` is the docs page. An exact match, with or without one
 * trailing slash: the policy must not reach a route that merely starts with
 * `/docs`.
 */
function isDocsPath(pathname: string, docsUrl: string): boolean {
  const normalize = (path: string): string => (path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path);
  return normalize(pathname) === normalize(docsUrl);
}

export { DOCS_CONTENT_SECURITY_POLICY, docsContentSecurityPolicy, isDocsPath, SWAGGER_UI_ASSET_SOURCE };
