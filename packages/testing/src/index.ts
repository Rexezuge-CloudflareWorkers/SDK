/**
 * `@rexezuge/testing`: the family's test doubles, in one dev-only package.
 *
 * | Export                                | What it replaces in a consumer                                 |
 * | ------------------------------------- | -------------------------------------------------------------- |
 * | `DurableObject`, `RpcTarget`, `WorkflowEntrypoint` | `test/mocks/cloudflare-workers.ts` (13 copies)    |
 * | `createMemoryD1`                      | the hand-rolled `{ prepare: vi.fn() … }` D1 object             |
 * | `createMemoryKv`                      | hand-rolled `KVNamespace` maps                                 |
 * | `FixedClock`, `FixedIdGenerator`      | local clocks and id queues                                     |
 * | `forgeAccessJwt`, `accessJwksFetch`   | `jose` `SignJWT` + a stubbed JWKS `fetch` in auth tests        |
 * | `createTestApp`, `requestJson`        | `app.fetch(new Request(…), env, ctx)` boilerplate              |
 * | `resetAllForTests`                    | the three `reset*ForTests` seams, called together              |
 *
 * The `/testing` seams of `@rexezuge/http` and `@rexezuge/runtime` are
 * re-exported, so a suite has one import for every reset.
 */

export { DurableObject, RpcTarget, WorkflowEntrypoint } from './cloudflare-workers.ts';
export type { DurableObjectState, ExecutionContext } from './cloudflare-workers.ts';

export { createMemoryD1, MemoryD1, MemoryD1Statement } from './d1.ts';
export type { D1Answer, D1Call, D1Matcher, D1Meta, D1Method, D1Param, D1ResultLike } from './d1.ts';

export { createMemoryKv, MemoryKv } from './kv.ts';
export type { MemoryKvOptions, MemoryKvPutOptions } from './kv.ts';

export { FixedClock, FixedIdGenerator } from './clock.ts';

export { ACCESS_JWT_HEADER, ACCESS_TEST_KID, accessJwks, accessJwksFetch, forgeAccessJwt, forgeAccessRequest } from './access.ts';
export type { AccessJwks, ForgeAccessJwtOptions } from './access.ts';

export { createTestApp, requestJson } from './app.ts';
export type { FetchableApp, JsonRequestOptions, JsonResponse, TestApp, TestAppOptions, TestExecutionContext } from './app.ts';

export { resetAllForTests } from './reset.ts';
export { getRateLimitBucketCountForTests, resetRateLimitForTests } from '@rexezuge/http/testing';
export { resetBreakerForTests, resetLogLevelForTests } from '@rexezuge/runtime/testing';
