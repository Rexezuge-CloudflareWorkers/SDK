import { createApiClient, createContractClient } from '@rexezuge/web';
import { userContract } from '{{scope}}/contracts';

/**
 * One transport (credentials, error decoding, D1 bookmarks) shared by the contract client and the kit hooks.
 */
export const apiClient = createApiClient((input, init) => fetch(input, init));
export const api = createContractClient(userContract, { apiClient });
