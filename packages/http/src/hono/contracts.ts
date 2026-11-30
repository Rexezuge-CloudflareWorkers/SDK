/**
 * The backend half of `@rexezuge/contracts`: an endpoint becomes a chanfana
 * route on the family app.
 *
 * ## Why here, and why `http` depends on `contracts`
 *
 * The adapter needs chanfana (`contentJson`, `OpenAPIRoute`), and the kit's rule
 * is that `hono`/`chanfana` are imported under `packages/http/src/hono/` and
 * nowhere else. So the adapter lives in `/hono`, and `http` takes a dependency on
 * `contracts`, a framework-free package that depends on neither `http` nor
 * `web`. The graph stays acyclic: `errors`/`shared` → `contracts` → `http` →
 * `web`. The other direction (a `/hono` subpath inside `contracts`) would have
 * put a second framework package in the kit.
 *
 * ## Closed
 *
 * - The route's chanfana `schema` is **derived** from the endpoint: request
 *   `params`/`query`/`body`, the success response (`200` + the response schema,
 *   or `204`), and every documented error as the kit's `{Exception}` envelope
 *   (`errorResponses`). There is no second hand-written schema to drift.
 * - The route is a `FamilyRoute`, so validation, result shaping and error
 *   mapping are the kit's `@final` `handle()`.
 * - **Fail-closed auth.** An `access`/`apiKey` endpoint answers `401` when no
 *   auth middleware set `AuthenticatedUserId` (an `apiKey` endpoint is also
 *   satisfied by a key principal's `AuthenticatedKeyId`), so forgetting to mount
 *   `accessAuth` on a path does not publish an authenticated route.
 * - A trailing wildcard (`/:path*`, `/*`) registers as Hono's `:path{.+}` and arrives in `params`; a `{ kind: 'text' }`
 *   response documents `text/plain` (or its `mediaType`) and sends the handler's string with that content type.
 * - `registerContract` refuses a missing or an unknown handler at startup.
 *
 * ## Open
 *
 * The handler, the app (`E`, `V`), and `schemaFromEndpoint` for a hand-written
 * `FamilyRoute` subclass that needs `errorMapping()` or a raw `Response`.
 */
import { contentJson } from 'chanfana';
import type { OpenAPIRoute, OpenAPIRouteSchema, ResponseConfig, ValidatedData } from 'chanfana';
import { UnauthorizedError } from '@rexezuge/errors';
import { honoPath, isJsonOrMultipartBody, isMultipartBody, isTextResponse, textMediaType } from '@rexezuge/contracts';
import type { Contract, ContractEndpoints, Endpoint, EndpointResult, EndpointServerInput } from '@rexezuge/contracts';
import { DEFAULT_SECURITY_NAMES, securityNamesFor, securityRequirements } from './securitySchemes.ts';
import type { SecurityNames } from './securitySchemes.ts';
import { errorResponses } from '../openApiErrors.ts';
import type { ApiApp } from './createApiApp.ts';
import { FamilyRoute } from './FamilyRoute.ts';
import { FILES_KEY, jsonOrMultipartPrelude } from './jsonOrMultipart.ts';
import type { CheckedFiles } from './jsonOrMultipart.ts';
import { readMultipart, REGISTRIES } from './multipart.ts';
import { jsonOrMultipartDocSchema, multipartDocSchema } from './multipartDocs.ts';
import { noFiles } from './multipartFiles.ts';
import type { MaybePromise, RouteResult } from './FamilyRoute.ts';
import type { FamilyContext } from './types.ts';

/**
 * Your implementation of one endpoint. `input` is the validated request (zod
 * output), and the return value (or a promise of it: a handler need not be `async`) is the response schema's input,
 * `null` for a `204` endpoint, or a `Response` you built yourself.
 */
type EndpointHandler<EP extends Endpoint, E extends object = object, V extends object = object> = (
  input: EndpointServerInput<EP>,
  c: FamilyContext<E, V>,
) => MaybePromise<RouteResult<EndpointResult<EP>>>;

/**
One handler per contract endpoint, by name. A missing key is a compile error.
*/
type ContractHandlers<C extends ContractEndpoints, E extends object = object, V extends object = object> = {
  [K in keyof C]: EndpointHandler<C[K], E, V>;
};

/**
 * A route class, in the type chanfana's `app.get(path, Route)` accepts. It is
 * constructed once, at registration.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- chanfana's own registration parameter type
type EndpointRoute = typeof OpenAPIRoute<any>;

/**
 * The chanfana schema for an endpoint: request, success and error responses, and `security` for an `access` or
 * `apiKey` endpoint (the scheme names `createApiApp` registered; the defaults without it). `public` has none.
 */
function schemaFromEndpoint(endpoint: Endpoint, security: SecurityNames = DEFAULT_SECURITY_NAMES): OpenAPIRouteSchema {
  const request: NonNullable<OpenAPIRouteSchema['request']> = {};
  if (endpoint.params !== undefined) request.params = endpoint.params;
  if (endpoint.query !== undefined) request.query = endpoint.query;
  if (isMultipartBody(endpoint.body)) {
    request.body = { required: true, content: { 'multipart/form-data': { schema: multipartDocSchema(endpoint.body) } } };
  } else if (isJsonOrMultipartBody(endpoint.body)) {
    // Both forms are documented. chanfana validates the JSON one; the multipart form reaches it as that same JSON
    // (see `jsonOrMultipart.ts`), so one schema covers both.
    request.body = {
      required: true,
      content: {
        ...contentJson(endpoint.body.json).content,
        'multipart/form-data': { schema: jsonOrMultipartDocSchema(endpoint.body) },
      },
    };
  } else if (endpoint.body !== undefined) request.body = contentJson(endpoint.body);

  const description = endpoint.summary ?? 'OK';
  const code = String(endpoint.successStatus);
  let success: Record<string, ResponseConfig>;
  if (endpoint.response === null) success = { [code]: { description: 'No Content' } };
  else if (isTextResponse(endpoint.response)) {
    success = { [code]: { description, content: { [textMediaType(endpoint.response)]: { schema: { type: 'string' } } } } };
  } else success = { [code]: { description, ...contentJson(endpoint.response) } };
  const errors = Object.assign(
    {},
    ...endpoint.errorResponses.map(({ status, description }) =>
      errorResponses(description === null ? [status] : { [status]: description }),
    ),
  ) as ReturnType<typeof errorResponses>;

  const requirements = securityRequirements(endpoint.auth, security);
  return {
    ...(endpoint.summary !== undefined && { summary: endpoint.summary }),
    ...(endpoint.description !== undefined && { description: endpoint.description }),
    ...(endpoint.tags !== undefined && { tags: [...endpoint.tags] }),
    ...(requirements !== undefined && { security: requirements }),
    request,
    responses: { ...success, ...errors },
  };
}

/**
 * One endpoint as a route class: `app.get(endpoint.path, routeFromEndpoint(endpoint, handler))`.
 * Prefer `registerContract`, which also checks the method and path for you.
 */
function routeFromEndpoint<EP extends Endpoint, E extends object = object, V extends object = object>(
  endpoint: EP,
  handler: EndpointHandler<EP, E, V>,
  security: SecurityNames = DEFAULT_SECURITY_NAMES,
): EndpointRoute {
  const schema = schemaFromEndpoint(endpoint, security);
  const authenticated = endpoint.auth !== 'public';

  class ContractRoute extends FamilyRoute<OpenAPIRouteSchema, E, V> {
    public override schema = schema;
    private queryRestored = false;

    /**
     * chanfana turns an empty query value (`?q=`) into `null`, which a string schema rejects. A contract keeps it as
     * `''`: `null` only ever comes from an empty value here, since a present key always has a string.
     */
    public override async getUnvalidatedData(): ReturnType<FamilyRoute<OpenAPIRouteSchema, E, V>['getUnvalidatedData']> {
      const data = await super.getUnvalidatedData();
      const query = (data as { query?: unknown }).query;
      if (!this.queryRestored && typeof query === 'object' && query !== null) {
        this.queryRestored = true;
        (data as { query: unknown }).query = Object.fromEntries(Object.entries(query).map(([key, value]) => [key, restoreEmpty(value)]));
      }
      return data;
    }

    protected async handleRequest(input: ValidatedData<OpenAPIRouteSchema>, c: FamilyContext<E, V>): Promise<RouteResult<unknown>> {
      // Read loosely on purpose: the variable is typed as always present, and
      // this is the check that it really is.
      // An `apiKey` endpoint is also satisfied by a verified key with no user behind it (`AuthenticatedKeyId`, set only
      // by `apiKeyAuth` after `verify` succeeded); an `access` endpoint always needs the user.
      const principal =
        (c.get('AuthenticatedUserId') as string | undefined) || (endpoint.auth === 'apiKey' ? c.get('AuthenticatedKeyId') : undefined);
      if (authenticated && !principal) throw new UnauthorizedError();
      const validated = input as { params?: unknown; query?: unknown; body?: unknown };
      const slots: Record<string, unknown> = {};
      if (endpoint.params !== undefined) slots.params = validated.params;
      if (endpoint.query !== undefined) slots.query = validated.query;
      if (isMultipartBody(endpoint.body)) slots.body = await readMultipart(c.req.raw, endpoint.body);
      else if (isJsonOrMultipartBody(endpoint.body)) {
        const checked = c.get(FILES_KEY as never) as CheckedFiles | undefined;
        slots.body = { json: validated.body, files: checked ?? noFiles(endpoint.body.multipart.files) };
      } else if (endpoint.body !== undefined) slots.body = validated.body;
      const result = await handler(slots as EndpointServerInput<EP>, c);
      // A 204 endpoint answers 204 whatever the handler returned, unless it
      // built its own Response.
      if (endpoint.response === null && !(result instanceof Response)) return null;
      // A text endpoint sends the string as its media type, not as a JSON string.
      if (isTextResponse(endpoint.response) && typeof result === 'string') {
        return new Response(result, {
          status: endpoint.successStatus,
          headers: { 'Content-Type': `${textMediaType(endpoint.response)}; charset=UTF-8` },
        });
      }
      // `FamilyRoute` answers a JSON body with 200; a declared 201/202/203 is the contract's to apply.
      if (endpoint.successStatus !== 200 && result !== null && !(result instanceof Response) && !isTextResponse(endpoint.response)) {
        return Response.json(result, { status: endpoint.successStatus });
      }
      return result;
    }
  }
  Object.defineProperty(ContractRoute, 'name', { value: `${endpoint.method} ${endpoint.path}` });
  return ContractRoute;
}

/**
`null` (what chanfana makes of an empty query value) is `''`, in a repeated parameter's list too.
*/
function restoreEmpty(value: unknown): unknown {
  if (value === null) return '';
  return Array.isArray(value) ? value.map(restoreEmpty) : value;
}

type Register = (path: string, ...handlers: unknown[]) => unknown;

/**
 * Register every endpoint of a contract. `handlers` must name exactly the
 * contract's endpoints: the type requires every key, and a missing or an extra
 * key also throws a `TypeError` here, at startup.
 *
 * ```ts
 * createApiApp<Env>({ routes: (app) => registerContract(app, itemsContract, { getItem, listItems, renameItem }) });
 * ```
 */
function registerContract<E extends object, V extends object, C extends ContractEndpoints>(
  app: ApiApp<E, V>,
  contract: Contract<C>,
  handlers: ContractHandlers<C, E, V>,
): void {
  const names = Object.keys(contract);
  const missing = names.filter((name) => typeof (handlers as Record<string, unknown>)[name] !== 'function');
  if (missing.length > 0) throw new TypeError(`registerContract: no handler for ${missing.join(', ')}`);
  const unknown = Object.keys(handlers).filter((name) => !Object.hasOwn(contract, name));
  if (unknown.length > 0) throw new TypeError(`registerContract: ${unknown.join(', ')} is not in the contract`);

  const router = app as unknown as Record<string, Register>;
  const security = securityNamesFor(app);
  for (const name of names) {
    const endpoint = contract[name] as Endpoint;
    const handler = (handlers as Record<string, EndpointHandler<Endpoint, E, V>>)[name];
    if (isMultipartBody(endpoint.body)) REGISTRIES.get(app)?.add(endpoint.method, endpoint.path);
    const route = routeFromEndpoint(endpoint, handler, security);
    if (isJsonOrMultipartBody(endpoint.body)) {
      REGISTRIES.get(app)?.add(endpoint.method, endpoint.path, ['application/json', 'multipart/form-data']);
      router[endpoint.method.toLowerCase()]?.call(app, honoPath(endpoint.path), jsonOrMultipartPrelude(endpoint.body), route);
    } else router[endpoint.method.toLowerCase()]?.call(app, honoPath(endpoint.path), route);
  }
}

export { registerContract, routeFromEndpoint, schemaFromEndpoint };
export type { ContractHandlers, EndpointHandler, EndpointRoute };
