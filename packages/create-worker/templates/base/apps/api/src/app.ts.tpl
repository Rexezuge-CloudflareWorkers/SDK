import { createLogger } from '@rexezuge/runtime';
{{#d1}}
import { isD1DailyLimitError, openSession, readBookmark, withBookmark } from '@rexezuge/d1';
{{/d1}}
import { accessAuth, createApiApp, registerContract } from '@rexezuge/http/hono';
import type { ApiApp } from '@rexezuge/http/hono';
import { userContract } from '{{scope}}/contracts';
import { toUserProfile } from '{{scope}}/domain';

/**
 * Maps a verified sign-in address to the stable account key. The worker injects the real one; a test injects a stub.
 */
export type ResolveUserId = (email: string, env: Env) => Promise<string>;

export function createApp(resolveUserId: ResolveUserId): ApiApp<Env> {
  return createApiApp<Env>({
    logger: (env) => createLogger('api', '{{name}}', env),
{{#d1}}
    d1: { binding: 'DB', bookmarks: { openSession, readBookmark, withBookmark } },
    errors: { dailyLimit: isD1DailyLimitError },
{{/d1}}
    auth: {
      '/user/*': accessAuth<Env>({
        teamDomain: (env) => env.TEAM_DOMAIN,
        policyAud: (env) => env.POLICY_AUD,
        devBypass: (env) => ({ allowed: env.DEV_AUTH_EMAIL !== undefined, email: env.DEV_AUTH_EMAIL }),
        resolveUserId: (email, c) => resolveUserId(email, c.env),
      }),
    },
    routes: (app) =>
      registerContract(app, userContract, {
        getMe: (_input, c) => Promise.resolve(toUserProfile(c.get('AuthenticatedUserId'), c.get('AuthenticatedUserEmailAddress'))),
      }),
  });
}
