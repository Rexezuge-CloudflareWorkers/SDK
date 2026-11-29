/**
 * Cloudflare Access test tokens: really signed, really fetched.
 *
 * `accessAuth` (and the verifier behind it) checks a signature against the
 * team's JWKS, so a stub that skips verification tests nothing. This module
 * mints RS256 tokens with WebCrypto and serves the matching JWKS from a `fetch`
 * stub, so a test runs the production verifier end to end:
 *
 * ```ts
 * const TEAM = 'https://team.example.com';
 * beforeEach(() => vi.stubGlobal('fetch', accessJwksFetch(TEAM)));
 * afterEach(() => vi.unstubAllGlobals());
 *
 * const token = await forgeAccessJwt({ email: 'alice@example.com', aud: 'aud-123', teamDomain: TEAM });
 * const request = new Request('https://app.example.com/user/me', { headers: { [ACCESS_JWT_HEADER]: token } });
 * ```
 *
 * It converges the helper AWS-AccessBridge wrote around `jose` (`SignJWT` +
 * `generateKeyPair` + a stubbed `fetch`) so no repo needs `jose` in its tests.
 * One key pair is generated per module instance (RSA keygen costs ~100 ms) and
 * reused, which also matches how the verifier caches a JWKS per team domain.
 */

/**
The header Access puts the token in.
*/
export const ACCESS_JWT_HEADER = 'cf-access-jwt-assertion';

/**
The `kid` of the shared test key.
*/
export const ACCESS_TEST_KID = 'rexezuge-test-key';

export interface ForgeAccessJwtOptions {
  readonly email: string;
  /**
  The Access application's audience tag (`POLICY_AUD`).
  */
  readonly aud: string;
  /**
  The team domain, e.g. `https://team.example.com` (a trailing slash is ignored).
  */
  readonly teamDomain: string;
  /**
  Omitted from the token when `undefined`, which is what Access does for most IdPs.
  */
  readonly emailVerified?: boolean;
  /**
  Extra or overriding claims (`sub`, `iss`, `exp`, …), applied last.
  */
  readonly claims?: Readonly<Record<string, unknown>>;
  /**
  Lifetime in seconds from `now`; default 300. Negative mints an expired token.
  */
  readonly expiresInSeconds?: number;
  /**
  Epoch milliseconds for `iat`; default `Date.now()`.
  */
  readonly now?: number;
}

export interface AccessJwks {
  readonly keys: readonly JsonWebKey[];
}

interface KeyMaterial {
  readonly privateKey: CryptoKey;
  readonly jwks: AccessJwks;
}

let keyMaterial: Promise<KeyMaterial> | undefined;

function keys(): Promise<KeyMaterial> {
  keyMaterial ??= (async () => {
    const pair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    );
    const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    return { privateKey: pair.privateKey, jwks: { keys: [{ ...publicJwk, kid: ACCESS_TEST_KID, alg: 'RS256', use: 'sig' }] } };
  })();
  return keyMaterial;
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCodePoint(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

const encodeJson = (value: unknown): string => base64Url(new TextEncoder().encode(JSON.stringify(value)));

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') end -= 1;
  return value.slice(0, end);
}

/**
The JWKS the forged tokens verify against.
*/
export async function accessJwks(): Promise<AccessJwks> {
  return (await keys()).jwks;
}

/**
Mint an Access-shaped RS256 JWT.
*/
export async function forgeAccessJwt(options: ForgeAccessJwtOptions): Promise<string> {
  const { privateKey } = await keys();
  const issuedAt = Math.floor((options.now ?? Date.now()) / 1000);
  const header = { alg: 'RS256', kid: ACCESS_TEST_KID, typ: 'JWT' };
  const payload = {
    email: options.email,
    ...(options.emailVerified !== undefined && { email_verified: options.emailVerified }),
    iss: trimTrailingSlashes(options.teamDomain.trim().toLowerCase()),
    aud: [options.aud],
    iat: issuedAt,
    exp: issuedAt + (options.expiresInSeconds ?? 300),
    ...options.claims,
  };
  const signingInput = `${encodeJson(header)}.${encodeJson(payload)}`;
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(signingInput));
  return `${signingInput}.${base64Url(new Uint8Array(signature))}`;
}

/**
 * A `fetch` that serves `<teamDomain>/cdn-cgi/access/certs` and answers 404 for
 * anything else (or delegates to `fallback`). Install with `vi.stubGlobal('fetch', …)`.
 */
export function accessJwksFetch(teamDomain: string, fallback?: typeof fetch): typeof fetch {
  const certs = `${trimTrailingSlashes(teamDomain.trim().toLowerCase())}/cdn-cgi/access/certs`;
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === certs) return Response.json(await accessJwks());
    if (fallback) return fallback(input, init);
    return new Response('not found', { status: 404 });
  };
}

/**
A request carrying a forged token, for the common "authenticated call" case.
*/
export async function forgeAccessRequest(url: string, options: ForgeAccessJwtOptions, init: RequestInit = {}): Promise<Request> {
  const headers = new Headers(init.headers);
  headers.set(ACCESS_JWT_HEADER, await forgeAccessJwt(options));
  return new Request(url, { ...init, headers });
}
