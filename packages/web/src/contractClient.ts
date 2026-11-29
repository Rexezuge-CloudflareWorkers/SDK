/**
 * `createContractClient`: the SPA half of `@rexezuge/contracts`.
 *
 * `client.getItem({ params: { id } })` is typed from the endpoint the backend
 * registered, so the hand-copied `apps/web/src/types.ts` (twelve repos) and its
 * hand-built URL strings go away together.
 *
 * ## Why in `web`, on `createApiClient`
 *
 * A contract call is an API call. It has to fail the way every other call fails
 * (a `ServiceError` decoded from the `{Exception}` envelope, `HttpStatusError`
 * for an uncatalogued status), send the same credentials, and carry the same D1
 * session bookmark. So it is a thin typed layer over `createApiClient`, and lives
 * beside it. `web` depends on `contracts` (framework-free), never the reverse.
 *
 * ## Closed / open
 *
 * Closed: the URL is built from the endpoint (`buildPath`, every segment
 * encoded), the method is the endpoint's, a `204` endpoint resolves `null`, a `{ kind: 'text' }` endpoint resolves the body string, and
 * a failure is always a `ServiceError`. Response validation, when on, fails as
 * `BadGatewayError` (the server answered something the contract does not allow)
 * and never quotes the body.
 *
 * Open: the transport (`fetchFn`, or a whole `apiClient` shared with
 * non-contract calls), every `createApiClient` option, per-call `signal` and
 * `headers`, and `validateResponses`.
 */
import { buildPath, isTextResponse } from '@rexezuge/contracts';
import type { Contract, ContractEndpoints, Endpoint, EndpointInput, EndpointOutput } from '@rexezuge/contracts';
import { BadGatewayError } from '@rexezuge/errors';
import { buildQuery, createApiClient } from './api.ts';
import type { ApiClient, CreateApiClientOptions, FetchFn, QueryParams } from './api.ts';

interface ContractCallOptions {
  /**
  Cancels the request: `useResource` passes its own.
  */
  signal?: AbortSignal;
  /**
  Extra headers for this call only.
  */
  headers?: HeadersInit;
}

/**
One endpoint as a function. `input` may be omitted when nothing in it is required.
*/
type ContractCall<E extends Endpoint> =
  Record<never, never> extends EndpointInput<E>
    ? (input?: EndpointInput<E>, options?: ContractCallOptions) => Promise<EndpointOutput<E>>
    : (input: EndpointInput<E>, options?: ContractCallOptions) => Promise<EndpointOutput<E>>;

/**
The client: one call per contract endpoint, by name.
*/
type ContractClient<C extends ContractEndpoints> = { readonly [K in keyof C]: ContractCall<C[K]> };

interface ValidationOption {
  /**
   * Parse every response through the endpoint's schema. Off by default: the
   * server already serializes what its schema allows, and a parse per call costs
   * a production bundle for no new fact. Turn it on in development and tests
   * (`validateResponses: import.meta.env.DEV`), where it catches a backend that
   * drifted from the contract.
   */
  validateResponses?: boolean;
}

/**
 * Either the `createApiClient` options (and the `fetch` to use, the global one
 * by default), or an existing `apiClient`, whose transport options then apply.
 */
type CreateContractClientOptions =
  | (CreateApiClientOptions & ValidationOption & { fetchFn?: FetchFn; apiClient?: undefined })
  | (ValidationOption & { apiClient: ApiClient });

const TRANSPORT_OPTIONS = ['baseUrl', 'headers', 'credentials', 'maxErrorMessageLength', 'bookmarks', 'fetchFn'] as const;

function clientFor(options: CreateContractClientOptions): ApiClient {
  if (options.apiClient !== undefined) {
    const conflicting = TRANSPORT_OPTIONS.filter((key) => (options as unknown as Record<string, unknown>)[key] !== undefined);
    if (conflicting.length > 0) {
      throw new TypeError(
        `createContractClient: ${conflicting.join(', ')} cannot be combined with apiClient; configure that client instead`,
      );
    }
    return options.apiClient;
  }
  const { fetchFn, ...rest } = options;
  // Only the transport options reach createApiClient; `validateResponses` is ours.
  const apiOptions = Object.fromEntries(
    Object.entries(rest).filter(([key]) => key !== 'validateResponses' && key !== 'apiClient'),
  ) as CreateApiClientOptions;
  return createApiClient(fetchFn ?? ((input, init) => fetch(input, init)), apiOptions);
}

/**
 * Build a typed client for a contract. Memoize it (a module constant): it holds
 * the D1 bookmark store.
 *
 * ```ts
 * export const api = createContractClient(itemsContract, { validateResponses: import.meta.env.DEV });
 * const item = await api.getItem({ params: { id } });
 * ```
 */
function createContractClient<C extends ContractEndpoints>(
  contract: Contract<C>,
  options: CreateContractClientOptions = {},
): ContractClient<C> {
  const api = clientFor(options);
  const validate = options.validateResponses === true;
  const client: Record<string, ContractCall<Endpoint>> = {};

  for (const [name, endpoint] of Object.entries(contract) as [string, Endpoint][]) {
    const call = async (input: unknown = {}, callOptions: ContractCallOptions = {}): Promise<unknown> => {
      const slots = input as { params?: Record<string, string | number>; query?: QueryParams; body?: unknown };
      const path = `${buildPath(endpoint.path, slots.params)}${slots.query === undefined ? '' : buildQuery(slots.query)}`;
      const result = await api.request<unknown>(path, {
        method: endpoint.method,
        ...(isTextResponse(endpoint.response) && { responseType: 'text' as const }),
        ...(slots.body !== undefined && { body: slots.body }),
        ...(callOptions.signal !== undefined && { signal: callOptions.signal }),
        ...(callOptions.headers !== undefined && { headers: callOptions.headers }),
      });
      if (endpoint.response === null) return null;
      // A text response is a string as sent: there is no schema to parse it with.
      if (isTextResponse(endpoint.response) || !validate) return result;
      const parsed = endpoint.response.safeParse(result);
      if (!parsed.success) {
        // The method and path only: a body that broke the contract may carry
        // anything, and an error message is not the place to quote it.
        throw new BadGatewayError(`Response did not match the contract: ${endpoint.method} ${endpoint.path}`);
      }
      return parsed.data;
    };
    client[name] = call as ContractCall<Endpoint>;
  }
  return Object.freeze(client) as unknown as ContractClient<C>;
}

export { createContractClient };
export type { ContractCall, ContractCallOptions, ContractClient, CreateContractClientOptions };
