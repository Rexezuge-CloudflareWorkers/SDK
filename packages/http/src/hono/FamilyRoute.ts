/**
 * The converged chanfana route base.
 *
 * Converged from the seven `apps/api/src/endpoints/IBaseRoute.ts` copies
 * (ChordDHT-Tracker, Durable-DAV, Durable-DAV-Router, Edge-Git, Mail-Bee,
 * Mail-Meow, Mail-Otter), and the answer to the "unconverged" note in
 * `../routeBase.ts`. Every copy did the same four things by hand and each got a
 * different one wrong:
 *
 * 1. **Parse and validate.** The Mail-* copies parsed the body themselves and
 *    validated against a path-keyed registry (`validateRequestInput`) that failed
 *    *open* for a route nobody registered. Here the route's own chanfana `schema`
 *    validates — the same object that documents it — so there is no second
 *    registry to forget.
 * 2. **Run the handler** — the only open step: {@link FamilyRoute.handleRequest}.
 * 3. **Shape the response.** A `Response` passes through; a value is JSON; `null`
 *    is `204`.
 * 4. **Map the failure** through the kit mapper (`respondWithError`), never a
 *    hand-built envelope: two copies shipped a 5xx's raw message.
 *
 * Steps 1, 3 and 4 are closed. `handle` and chanfana's `execute` are `@final`
 * and **refused at construction** (`assertFinalMembers`) — chanfana constructs a
 * route once at registration, so an override fails the app at startup.
 */
import { OpenAPIRoute } from 'chanfana';
import type { OpenAPIRouteSchema, RouteOptions, ValidatedData } from 'chanfana';
import type { Context } from 'hono';
import { assertFinalMembers } from '@rexezuge/shared';
import type { ErrorMapperOptions } from '../ErrorMapper.ts';
import { ERROR_OPTIONS_KEY, respondWithError } from './errorHandler.ts';
import type { ErrorBoundaryOptions } from './errorHandler.ts';
import type { FamilyEnv } from './types.ts';

/**
 * Open: what the route returns. A `Response` is sent as-is (redirects, streams,
 * a non-JSON body); `null` is `204 No Content`; anything else is JSON with 200.
 */
type RouteResult<T> = T | Response | null;

/**
A value or a promise of it: a handler with nothing to await need not be `async`.
*/
type MaybePromise<T> = T | Promise<T>;

abstract class FamilyRoute<
  S extends OpenAPIRouteSchema = OpenAPIRouteSchema,
  E extends object = object,
  V extends object = object,
  TOutput = unknown,
> extends OpenAPIRoute<[Context<FamilyEnv<E, V>>]> {
  public constructor(params: RouteOptions) {
    super(params);
    assertFinalMembers(this, FamilyRoute, ['handle', 'execute']);
  }

  /**
   * @final Validate → `handleRequest` → shape, with every failure mapped to the
   * family envelope. Extend through {@link handleRequest} and {@link errorMapping}.
   */
  public async handle(c: Context<FamilyEnv<E, V>>): Promise<Response> {
    try {
      const input = await this.getValidatedData<S>();
      const result = await this.handleRequest(input, c);
      if (result instanceof Response) return result;
      if (result === null) return c.body(null, 204);
      return c.json(result as object);
    } catch (error: unknown) {
      const appOptions = c.get(ERROR_OPTIONS_KEY as never) as ErrorBoundaryOptions | undefined;
      return respondWithError(c, error, { ...appOptions, ...this.errorMapping() });
    }
  }

  /**
   * The route's domain work. `input` is chanfana's validated `{ params, query,
   * headers, body }` for this route's `schema`; `c` is the typed family context
   * (bindings, `AuthenticatedUserId`, `logger`, …).
   */
  protected abstract handleRequest(input: ValidatedData<S>, c: Context<FamilyEnv<E, V>>): MaybePromise<RouteResult<TOutput>>;

  /**
   * Open: per-route mapper options, merged over the app's. The hook for a
   * protocol surface with its own dialect (`toResponse`) or extra headers.
   */
  protected errorMapping(): ErrorMapperOptions {
    return {};
  }
}

export { FamilyRoute };
export type { MaybePromise, RouteResult };
