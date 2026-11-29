import type { UserProfile } from '{{scope}}/contracts';

/**
 * The profile the API reports for an authenticated account. Domain code lives here, not in the entry worker.
 */
export function toUserProfile(id: string, email: string): UserProfile {
  return { id, email: email.trim().toLowerCase() };
}
