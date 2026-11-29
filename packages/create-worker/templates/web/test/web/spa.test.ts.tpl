import { createApiClient, createContractClient } from '@rexezuge/web';
import { describe, expect, it, vi } from 'vitest';
import { userContract } from '{{scope}}/contracts';
import { t } from '../../apps/web/src/i18n';

describe('the SPA data layer', () => {
  it('calls GET /user/me through the shared contract', async () => {
    const profile = JSON.stringify({ id: 'usr_1', email: 'alice@example.com' });
    const fetchFn = vi.fn(() => Promise.resolve(new Response(profile, { headers: { 'content-type': 'application/json' } })));
    const api = createContractClient(userContract, { apiClient: createApiClient(fetchFn) });
    await expect(api.getMe({})).resolves.toEqual({ id: 'usr_1', email: 'alice@example.com' });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('resolves UI copy through createSpaI18n', () => {
    expect(t('unauthorized.title')).toBe('Sign In Required');
  });
});
