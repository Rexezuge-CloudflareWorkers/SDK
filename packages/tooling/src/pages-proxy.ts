/**
 * The whole `functions/[[path]].ts` of a Pages project that proxies to `API_WORKER`, as a re-export:
 *
 * ```ts
 * export { onRequest } from '@rexezuge/tooling/pages-proxy';
 * ```
 *
 * The default `createPagesProxy()`. A repo that needs an option (`forwardClientIp: false`) keeps
 * the two-line `createPagesProxy({ ... })` form from `@rexezuge/tooling/functions/pages-proxy`.
 */
import { createPagesProxy } from './functions/pages-proxy.ts';

export const onRequest = createPagesProxy();
