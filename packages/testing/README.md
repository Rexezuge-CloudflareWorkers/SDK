# @rexezuge/testing

Test doubles for the Rexezuge-CloudflareWorkers family, in one **dev-only** package. Thirteen repos copied the
same `cloudflare:workers` mock, a dozen hand-rolled `{ prepare: vi.fn().mockReturnValue(stmt) }` D1 objects, and
each wrote its own Access-token signing for auth tests. This package is the one definition.

```bash
pnpm add -D @rexezuge/testing
```

Production code never imports it. `@rexezuge/http`, `@rexezuge/runtime` and `@rexezuge/shared` are its dependencies
(it re-exports their `/testing` seams and the `Clock` / `IdGenerator` doubles).

| Export                                                                                                                           | Replaces                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `DurableObject`, `RpcTarget`, `WorkflowEntrypoint`                                                                               | `test/mocks/cloudflare-workers.ts` (13 copies; also `/cloudflare-workers`) |
| `createMemoryD1()`                                                                                                               | the hand-rolled fake D1                                                    |
| `createMemoryKv({ now? })`                                                                                                       | hand-rolled `KVNamespace` maps                                             |
| `FixedClock`, `FixedIdGenerator`                                                                                                 | local clocks and id queues (re-exported from `@rexezuge/shared`)           |
| `forgeAccessJwt`, `accessJwksFetch`, `forgeAccessRequest`, `accessJwks`                                                          | `jose` `SignJWT` + a stubbed JWKS `fetch`                                  |
| `createTestApp(app, { env, headers })`, `requestJson`                                                                            | `app.fetch(new Request(...), env, ctx)` boilerplate                        |
| `resetAllForTests`, `resetRateLimitForTests`, `getRateLimitBucketCountForTests`, `resetBreakerForTests`, `resetLogLevelForTests` | the `/testing` seams of `http` and `runtime`                               |

## The `cloudflare:workers` mock

A superset of every family copy: `DurableObject` and `WorkflowEntrypoint` store `ctx` and `env` (so a real subclass can be
constructed and driven without Miniflare), `RpcTarget` is empty (a missing base is a module-load failure, not a test failure), and
`WorkflowEntrypoint#run` is a no-op. **Delete your `test/mocks/cloudflare-workers.ts`**: `defineUnitVitestConfig` and
`defineRepoVitestConfig` from `@rexezuge/tooling` alias `cloudflare:workers` to this module when the repo has no copy of its own.
A repo that wants to keep the path re-exports it: `export * from '@rexezuge/testing/cloudflare-workers';`.

## `createMemoryD1()`: a recording fake, not a SQL engine

No SQLite is available to the family's unit pool (no repo depends on `better-sqlite3`, `sql.js` or Miniflare in unit tests), and the unit
suites do not need one: they assert on the SQL a DAO prepares and feed it canned rows. `createMemoryD1` is that object, written once.
A test that needs **real SQL semantics** (constraints, joins, migrations) belongs in the integration pool, where `createMigrationHelper`
from `@rexezuge/tooling` runs the real migrations on workerd's D1.

```ts
const db = createMemoryD1();
db.when(/FROM users WHERE id = \?/, { rows: [{ id: 'u1', email: 'a@example.com' }] });
db.when(/^DELETE FROM sessions/, { changes: 3 });
db.when('INSERT INTO audit', { error: 'constraint failed' }); // resolves { success: false }, as D1 does
db.when('FROM flaky', { throws: new Error('D1_ERROR'), once: true }); // rejects once

const dao = new UserDAO(db.asD1<D1Database>());
await dao.find('u1');
expect(db.calls[0]).toEqual({ sql: expect.stringContaining('FROM users'), params: ['u1'], method: 'first' });
```

- `when(matcher, answer)`: `matcher` is a substring, a `RegExp` or `(call) => boolean`; the **latest** matching rule wins. `answer` is
  `{ rows, first, changes, lastRowId, error, throws, once }`; `rows` and `first` may be functions of the call.
- Unmatched statements answer an empty database: no rows, `changes: 0`, `success: true`.
- `calls` records every statement in order (`sql`, `params`, `method`); `batches` records each `batch()`; `callsMatching(matcher)`, `reset()`.
- `batch`, `exec` and `withSession(bookmark?)` (with `getBookmark()`) are provided for `createApiApp({ d1: { bookmarks } })` tests.

## `createMemoryKv({ now? })`

`get` (text / json / arrayBuffer), `getWithMetadata`, `put` with `expirationTtl` / `expiration` / `metadata`, `delete`, and a cursor-paged `list({ prefix })`.
It satisfies `KvCache`'s namespace port structurally (`new KvCache(createMemoryKv())`). Pass `now: () => clock.now()` and advance a `FixedClock`
to expire entries; there is no sleeping in a TTL test.

## Cloudflare Access tokens

```ts
const TEAM = 'https://team.example.com';
beforeEach(() => vi.stubGlobal('fetch', accessJwksFetch(TEAM)));
afterEach(() => vi.unstubAllGlobals());

const request = await forgeAccessRequest('https://app.example.com/user/me', {
  email: 'alice@example.com',
  aud: 'aud-123',
  teamDomain: TEAM,
});
await expect(authenticateAccess(request, undefined, { teamDomain: TEAM, policyAud: 'aud-123' })).resolves.toBe('alice@example.com');
```

Tokens are really RS256-signed (WebCrypto, one key pair per module instance) and the JWKS really travels through `fetch`, so the production
verifier runs end to end. Options: `emailVerified` (omitted from the token when unset, as Access does), `claims` (override anything),
`expiresInSeconds` (negative mints an expired token), `now`. No `jose` import is needed in the repo's tests; the strict lint rule that bans it
outside the http layer exempts tests anyway.

## `createTestApp` / `requestJson`

```ts
const app = createApiApp<Env>({ routes: (app) => registerContract(app, itemsContract, handlers) });
const api = createTestApp(app, { env: { DB: db.asD1() }, headers: { 'cf-access-jwt-assertion': token } });

const { status, body } = await api.json<{ id: string }>('/user/items/1');
const created = await api.json('/user/items', { body: { name: 'x' } }); // a body defaults the method to POST
await api.settled(); // every waitUntil promise the app registered
```

The app is taken structurally (`{ fetch(request, env, ctx) }`), so the package imports neither `hono` nor `chanfana`. `body` is the parsed JSON,
or `null` for an empty response; `response` is the raw `Response`.

## Extending

The doubles are open where a test varies and closed where fidelity matters (see the [design charter](../../docs/design-charter.md)).

- **Open:** D1 answer rules (`when`), the KV clock (`now`), the app `env` / `headers` / `baseUrl`, claim overrides on a forged token,
  `accessJwksFetch(team, fallback)` for other URLs, any `{ fetch }` object as an app.
- **Closed:** a forged token is always really signed, the D1 double never answers `success: true` for a rule that says `error`, a programmed
  `throws` always rejects the promise (D1 never throws synchronously), and KV expiry is always checked against the injected clock.
