import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { z } from 'zod';

export const userProfileSchema = z.object({ id: z.string(), email: z.string() });
export type UserProfile = z.infer<typeof userProfileSchema>;

/**
 * One definition, two consumers: `apps/api` registers it as a route (`registerContract`), `apps/web` calls it
 * as a typed function (`createContractClient`).
 */
export const userContract = defineContract({
  getMe: defineEndpoint({
    method: 'GET',
    path: '/user/me',
    summary: 'The signed-in account',
    tags: ['user'],
    auth: 'access',
    response: userProfileSchema,
  }),
});
