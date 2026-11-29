/**
 * @deprecated Moved to `@rexezuge/testing/cloudflare-workers`. This module stays
 * as a re-export so `@rexezuge/tooling/test/mocks/cloudflare-workers` (the shim
 * path consumers copied) keeps resolving; delete the shim and let the Vitest
 * factories alias the kit's mock instead.
 */
export { DurableObject, RpcTarget, WorkflowEntrypoint } from '@rexezuge/testing/cloudflare-workers';
export type { DurableObjectState, ExecutionContext } from '@rexezuge/testing/cloudflare-workers';
