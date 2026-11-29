import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessAuthError, authenticateAccess } from '@rexezuge/http';
import { ACCESS_JWT_HEADER, accessJwks, accessJwksFetch, forgeAccessJwt, forgeAccessRequest } from './access.ts';

const TEAM = 'https://team.example.com';
const AUD = 'aud-123';

afterEach(() => vi.unstubAllGlobals());

describe('forgeAccessJwt', () => {
  it('mints a token the production Access verifier accepts, through the stubbed JWKS fetch', async () => {
    vi.stubGlobal('fetch', accessJwksFetch(TEAM));
    const request = await forgeAccessRequest('https://app.example.com/user/me', {
      email: 'Alice@Example.com',
      aud: AUD,
      teamDomain: `${TEAM}/`,
    });
    expect(request.headers.get(ACCESS_JWT_HEADER)).toBeTruthy();
    await expect(authenticateAccess(request, undefined, { teamDomain: TEAM, policyAud: AUD })).resolves.toBe('alice@example.com');
  });

  it('is refused for another audience, once expired, and when email_verified is false', async () => {
    vi.stubGlobal('fetch', accessJwksFetch(TEAM));
    const refused = async (options: Partial<Parameters<typeof forgeAccessJwt>[0]>, policyAud = AUD): Promise<void> => {
      const token = await forgeAccessJwt({ email: 'a@example.com', aud: AUD, teamDomain: TEAM, ...options });
      const request = new Request('https://app.example.com/', { headers: { [ACCESS_JWT_HEADER]: token } });
      await expect(authenticateAccess(request, undefined, { teamDomain: TEAM, policyAud })).rejects.toBeInstanceOf(AccessAuthError);
    };
    await refused({}, 'other-aud');
    await refused({ expiresInSeconds: -60 });
    await refused({ emailVerified: false });
    await refused({ teamDomain: 'https://impostor.example.com' });
  });

  it('puts the claims where Access does and lets a caller override them', async () => {
    const decode = (token: string): Record<string, unknown> =>
      JSON.parse(atob((token.split('.', 2)[1] ?? '').replaceAll('-', '+').replaceAll('_', '/'))) as Record<string, unknown>;
    const plain = decode(await forgeAccessJwt({ email: 'a@example.com', aud: AUD, teamDomain: `${TEAM}/`, now: 1_000_000 }));
    expect(plain).toEqual({ email: 'a@example.com', iss: TEAM, aud: [AUD], iat: 1000, exp: 1300 });
    const custom = decode(
      await forgeAccessJwt({ email: 'a@example.com', aud: AUD, teamDomain: TEAM, emailVerified: true, claims: { sub: 's', exp: 5 } }),
    );
    expect(custom).toMatchObject({ email_verified: true, sub: 's', exp: 5 });
  });
});

describe('accessJwksFetch', () => {
  it('serves the certs URL, 404s elsewhere, and delegates to a fallback', async () => {
    const stub = accessJwksFetch(TEAM);
    expect(await (await stub(`${TEAM}/cdn-cgi/access/certs`)).json()).toEqual(await accessJwks());
    expect((await stub(new Request(`${TEAM}/cdn-cgi/access/certs`))).status).toBe(200);
    expect((await stub('https://other.example.com/x')).status).toBe(404);
    const fallback = vi.fn().mockResolvedValue(new Response('fb')) as unknown as typeof fetch;
    expect(await (await accessJwksFetch(TEAM, fallback)('https://other.example.com/x')).text()).toBe('fb');
  });
});
