/**
 * Helpers for driving a `createApiApp` app (or any `{ fetch }`) in a unit test,
 * without a server and without importing Hono: the app is taken structurally.
 *
 * ```ts
 * const app = createApiApp<Env>({ routes: (app) => registerContract(app, itemsContract, handlers) });
 * const api = createTestApp(app, { env: { DB: db.asD1() }, headers: { [ACCESS_JWT_HEADER]: token } });
 *
 * const { status, body } = await api.json<{ id: string }>('/user/items/1');
 * ```
 */

/**
The structural shape of a Hono / chanfana app.
*/
export interface FetchableApp<E = unknown> {
  fetch(request: Request, env?: E, executionContext?: TestExecutionContext): Response | Promise<Response>;
}

/**
The slice of `ExecutionContext` a worker touches.
*/
export interface TestExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export interface TestAppOptions<E> {
  /**
  The Worker `env` handed to every request.
  */
  readonly env?: E;
  /**
  Origin the relative paths resolve against. Default `https://app.example.com`.
  */
  readonly baseUrl?: string;
  /**
  Headers added to every request (a per-call header of the same name wins).
  */
  readonly headers?: HeadersInit;
}

export interface JsonRequestOptions {
  readonly method?: string;
  /**
  Serialised as JSON; sets `content-type: application/json` unless given.
  */
  readonly body?: unknown;
  readonly headers?: HeadersInit;
}

export interface JsonResponse<T> {
  readonly status: number;
  readonly headers: Headers;
  /**
  The parsed JSON body, or `null` for an empty one (204).
  */
  readonly body: T;
  readonly response: Response;
}

export interface TestApp {
  /**
  A raw request; `path` may be absolute or relative to `baseUrl`.
  */
  request(path: string, init?: RequestInit): Promise<Response>;
  /**
  A JSON round trip.
  */
  json<T = unknown>(path: string, options?: JsonRequestOptions): Promise<JsonResponse<T>>;
  /**
  Resolves when every `waitUntil` promise the app registered has settled.
  */
  settled(): Promise<void>;
}

/**
Wrap an app for requests. Each call gets a fresh execution context.
*/
export function createTestApp<E = unknown>(app: FetchableApp<E>, options: TestAppOptions<E> = {}): TestApp {
  const baseUrl = options.baseUrl ?? 'https://app.example.com';
  const pending: Promise<unknown>[] = [];
  const executionContext: TestExecutionContext = {
    waitUntil: (promise) => {
      pending.push(promise);
    },
    passThroughOnException: () => {},
  };

  const request = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(options.headers);
    for (const [name, value] of new Headers(init.headers)) headers.set(name, value);
    return app.fetch(new Request(new URL(path, baseUrl), { ...init, headers }), options.env, executionContext);
  };

  return {
    request,
    async json<T = unknown>(path: string, jsonOptions: JsonRequestOptions = {}): Promise<JsonResponse<T>> {
      const headers = new Headers(jsonOptions.headers);
      const hasBody = jsonOptions.body !== undefined;
      if (hasBody && !headers.has('content-type')) headers.set('content-type', 'application/json');
      const response = await request(path, {
        method: jsonOptions.method ?? (hasBody ? 'POST' : 'GET'),
        headers,
        ...(hasBody && { body: JSON.stringify(jsonOptions.body) }),
      });
      const text = await response.text();
      return { status: response.status, headers: response.headers, body: (text === '' ? null : JSON.parse(text)) as T, response };
    },
    async settled(): Promise<void> {
      await Promise.allSettled(pending.splice(0));
    },
  };
}

/**
One-shot {@link TestApp.json}: `requestJson(app, '/user/me', { env })`.
*/
export function requestJson<T = unknown, E = unknown>(
  app: FetchableApp<E>,
  path: string,
  options: JsonRequestOptions & TestAppOptions<E> = {},
): Promise<JsonResponse<T>> {
  return createTestApp(app, options).json<T>(path, options);
}
