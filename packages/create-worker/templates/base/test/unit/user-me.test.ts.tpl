import { accessJwksFetch, {{#d1}}createMemoryD1, {{/d1}}createTestApp, forgeAccessRequest } from '@rexezuge/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../apps/api/src/app';

const TEAM = 'https://team.example.com';
const AUD = 'aud-123';
const env = {
  TEAM_DOMAIN: TEAM,
  POLICY_AUD: AUD,
{{#d1}}
  DB: createMemoryD1().asD1<D1Database>(),
{{/d1}}
} as Env;
const app = createApp(() => Promise.resolve('usr_1'));

describe('GET /user/me', () => {
  beforeEach(() => vi.stubGlobal('fetch', accessJwksFetch(TEAM)));
  afterEach(() => vi.unstubAllGlobals());

  it('answers 401 without an Access token', async () => {
    const api = createTestApp(app, { env });
    const { status, body } = await api.json<{ Exception: { Type: string } }>('/user/me');
    expect(status).toBe(401);
    expect(body.Exception.Type).toBeDefined();
  });

  it('answers the signed-in account with a valid token', async () => {
    const request = await forgeAccessRequest('https://app.example.com/user/me', { email: 'Alice@Example.com', aud: AUD, teamDomain: TEAM });
    const api = createTestApp(app, { env, headers: request.headers });
    const { status, body } = await api.json<{ id: string; email: string }>('/user/me');
    expect(status).toBe(200);
    expect(body).toEqual({ id: 'usr_1', email: 'alice@example.com' });
  });
});
