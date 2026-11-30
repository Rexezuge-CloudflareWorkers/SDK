# @rexezuge/contracts

One endpoint definition shared by a family API and its SPA. The backend registers it
as a chanfana route, and the SPA calls it as a typed function. There is no code
generation.

## Why this package exists

Twelve repos hand-copied their API's shapes into `apps/web/src/types.ts`. A copy
compiles on both sides when a field is renamed on one, and fails only in a browser.
A contract is the single source: the same zod schemas validate the request on the
Worker, document it at `/docs`, and type the call in the SPA.

```bash
pnpm add @rexezuge/contracts zod
```

`zod` 4 is a peer (`^4.4.3`, so your one copy is the one the kit uses; `@rexezuge/http` and `@rexezuge/web` peer on it the same way), the same major chanfana 3 uses. It is optional because this
package imports nothing from zod at runtime, but you need it to write a schema.
The package has no runtime dependencies and is framework-free.

## Usage

A repo's `packages/contracts` (imported by both `apps/api` and `apps/web`):

```ts
import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { z } from 'zod';

const Item = z.object({ id: z.string(), name: z.string() });

export const itemsContract = defineContract({
  getItem: defineEndpoint({
    method: 'GET',
    path: '/user/items/:id',
    summary: 'Read one item',
    tags: ['items'],
    auth: 'access',
    params: z.object({ id: z.string() }),
    response: Item,
    errors: { 404: 'No such item' },
  }),
  renameItem: defineEndpoint({
    method: 'PUT',
    path: '/user/items/:id',
    auth: 'access',
    params: z.object({ id: z.string() }),
    body: z.object({ name: z.string().min(1) }),
    response: null, // 204 No Content; the client resolves null
  }),
});
```

Backend (`@rexezuge/http/hono`):

```ts
createApiApp<Env>({
  auth: { '/user/*': accessAuth({ ... }) },
  routes: (app) =>
    registerContract(app, itemsContract, {
      getItem: async ({ params }, c) => new ItemDAO(c.env.DB).get(c.get('AuthenticatedUserId'), params.id),
      renameItem: async ({ params, body }, c) => (await rename(c, params.id, body.name), null),
    }),
});
```

SPA (`@rexezuge/web`):

```ts
const api = createContractClient(itemsContract, { baseUrl: '' });
const item = await api.getItem({ params: { id } }); // typed { id, name }
```

## Bundle size: where zod comes from

The kit adds no zod to the SPA bundle: this package reads `.shape` and imports zod as types only, and `createContractClient` imports no zod either
(`packages/web/src/contractBundle.test.ts` bundles the client with esbuild and asserts it). What does reach the bundle is **your contract module**: `z.object(...)`
and friends are module-level calls, side effects a bundler must keep, so a SPA that imports the contract object imports zod with it, whether or not
`validateResponses` is on. Making the contract schemas lazy would change `defineEndpoint`'s shape for every repo, and a bundler still keeps what a retained thunk
calls, so it is not worth a breaking change.

If the SPA's size matters: keep `validateResponses` off, and consider writing the contract's schemas with `zod/mini` (a smaller, tree-shakeable zod API, a few KB
instead of the classic API's ~tens). Know the cost first: `zod/mini` schemas are not assignable to this package's `z.ZodType` / `z.ZodObject` slots (the classic
types), and chanfana's OpenAPI generation expects classic schemas on the Worker, so a single shared contract cannot switch without a type-level change here. Until
that lands, the supported shape is the classic zod, shared by both ends.

## Where the adapters live, and why

| Adapter                                 | Package               | Reason                                                                                        |
| --------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------- |
| `registerContract`, `routeFromEndpoint` | `@rexezuge/http/hono` | chanfana may be imported only under `http/src/hono`; `http` depends on `contracts`            |
| `createContractClient`                  | `@rexezuge/web`       | it is `createApiClient` with types: same errors, credentials, envelope decoding, D1 bookmarks |

The direction is `errors`/`shared` → `contracts` → `http` → `web`. `contracts`
imports neither adapter, so the graph stays acyclic and the definitions load in
both a Worker and a browser.

## Closed

- **Validated at definition.** These throw a `TypeError` when the module loads: a
  path not starting with `/`, Hono's regex or optional `:param` syntax, a `:param`
  without a `params` entry (also a type error), `params` keys that differ from the
  path's, a `GET` with a body, an error status outside 400–599, an unknown method
  or auth surface, and a missing `response`.
- **Trailing wildcard, nothing else.** A final `/:path*` (or bare `/*`, shorthand for `:path*`) captures the rest
  of the path, slashes included, as a typed param (`params: z.object({ path: z.string() })`; the bare form names
  it `path`). `registerContract` registers it as Hono's `:path{.+}`, so the remainder is never empty, and
  `buildPath` encodes each sub-segment and refuses `.`/`..`. `*` anywhere else is a `TypeError`. The OpenAPI path
  of a wildcard reads `/{path}{.+}`: valid for routing, rough in Swagger.
- **Frozen and branded.** Only `defineEndpoint` makes an endpoint (`isEndpoint`),
  and `defineContract` refuses a spread copy, non-identifier names, and two
  endpoints with the same method and path.
- **Implied errors.** `400` when the endpoint validates input, `401`/`403` on an
  authenticated surface, and `500` always. `errors` only adds to that list.
- **Fail-closed auth on the backend.** An `access`/`apiKey` endpoint answers `401`
  when no auth middleware ran on its path.
- **OpenAPI security.** `auth` is the only auth fact a contract carries; the backend adapter turns it into the
  document's `security` and `securitySchemes` (`@rexezuge/http/hono`: defaults and the `docs.security` override).

## Extending

| You want                                              | Door                                                                                                                                                                                                            |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Your shapes                                           | any zod 4 schema for `params` / `query` / `body` / `response`                                                                                                                                                   |
| Extra documented errors, your own wording             | `errors: [409]` or `errors: { 404: 'No such item' }`                                                                                                                                                            |
| A 204 endpoint                                        | `response: null`                                                                                                                                                                                                |
| A 201 / 202 / 203 success                             | `status: 201` (default `200`; `204` only with `response: null`, which is body-less). `registerContract` answers it, OpenAPI documents it, the client accepts any 2xx and exposes it as `endpoint.successStatus` |
| A text body (`text/plain`, any `text/*`)              | `response: { kind: 'text' }` / `{ kind: 'text', mediaType: 'text/markdown' }`: the handler returns a string, OpenAPI documents `string` under that media type, the client resolves the unparsed string          |
| Docs grouping                                         | `summary`, `description`, `tags`                                                                                                                                                                                |
| Compose contracts                                     | `defineContract({ ...a, ...b })`                                                                                                                                                                                |
| A hand-written route (errorMapping, a raw `Response`) | `schemaFromEndpoint(endpoint)` in your own `FamilyRoute` subclass                                                                                                                                               |
| Types elsewhere                                       | `EndpointInput`, `EndpointOutput`, `EndpointServerInput`, `EndpointResult`                                                                                                                                      |
| Build a URL yourself                                  | `buildPath(endpoint.path, params)`                                                                                                                                                                              |

## Multipart bodies (uploads)

`body` may declare `multipart/form-data` instead of a zod schema:

```ts
const uploadImage = defineEndpoint({
  method: 'POST',
  path: '/user/images',
  auth: 'access',
  body: {
    kind: 'multipart',
    fields: z.object({ title: z.string().min(1) }), // text parts (strings in, so use z.coerce for numbers)
    files: { image: { maxBytes: 5 * 1024 ** 2, mediaTypes: ['image/png', 'image/jpeg', 'image/webp'] } }, // optional: true to allow absence
  },
  response: z.object({ id: z.string() }),
});
```

The handler receives `body: { fields, files }` (`files.image` is a `File`), and the client takes `{ body: FormData }`. Closed, on the server (`registerContract`): an unknown or repeated part is `400`; a file over `maxBytes` is `413` (on top of the app's body cap, which you size for the route); a declared media type outside `mediaTypes` is `415` (see wildcard families below), and for PNG, JPEG, GIF, WebP, AVIF and PDF the leading bytes must match the declared type (any other type is checked by declaration only). The route is admitted by the content-type guard for its own method and path only, accepting `multipart/form-data` and nothing else, so no `contentType.exclude` is needed. `defineEndpoint` throws on a `GET`, no files, a non-positive `maxBytes`, a bare `*/*`, a wildcard outside `image/*`, `video/*`, `audio/*`, `text/*`, a capitalised media type, or a part name that is not a plain identifier. `400`, `413` and `415` are implied errors, and OpenAPI documents the body as `multipart/form-data`.

### Wildcard media types

A file's `mediaTypes` may name a family: `image/*`, `video/*`, `audio/*` or `text/*`, next to exact types. Exact types keep their magic-byte sniffing. Under a wildcard a declared type the kit can sniff (PNG, JPEG, GIF, WebP, AVIF, PDF) must still match its bytes, and a type outside the family (or an empty or malformed one) is `415`. **A wildcard never admits active content.** Under a family the server refuses with `415` any declared type a browser can execute or render as a document: `image/svg+xml`, `text/html`, `text/javascript`, `text/ecmascript`, `text/xml`, `text/xsl`, `application/xhtml+xml`, anything ending in `+xml`, and the rest of `ACTIVE_CONTENT_MEDIA_TYPES` (exported, with `isActiveContentType`). It also refuses a part whose bytes sniff as SVG, HTML or XML (after a BOM and whitespace: `<?xml`, `<svg`, `<!doctype html`, `<html`, ...) whatever it declares. A contract accepts such a type only by listing it exactly (`mediaTypes: ['image/svg+xml']`), never through a wildcard. Other types inside the family are checked by declaration only, which the client controls. A bare `*/*` and any other family throw at definition time.

### Indexed files (`files[n]`)

```ts
files: {
  attachments: { pattern: 'files[n]', maxCount: 10, maxBytes: 8_000_000, maxTotalBytes: 20_000_000, mediaTypes: ['image/*'], optional: true },
}
```

matches `files[0]` to `files[maxCount - 1]` (`maxCount` is 1 to 100) and the handler gets `files.attachments: File[]` in index order (empty only when `optional`). It is strictly bounded: an index is decimal with no leading zero and below `maxCount`, a repeated index or any other part name is `400`, a file over `maxBytes` or the files together over `maxTotalBytes` (default `maxBytes * maxCount`, and it may only lower it) is `413`, and every file is checked against `mediaTypes` (`415`). The pattern's name (`files`) may not clash with another file or a field.

### JSON or multipart (the Discord webhook shape)

```ts
body: {
  kind: 'json-or-multipart',
  json: z.object({ content: z.string().max(2000) }),
  multipart: { jsonField: 'payload_json', files: { files: { pattern: 'files[n]', maxCount: 10, maxBytes: 8_000_000, mediaTypes: ['image/*'], optional: true } } },
}
```

One route takes `application/json` or `multipart/form-data`. The multipart form carries the same JSON document in its `jsonField` part, and the **same zod schema** validates both, so the handler gets `body: { json, files }` either way (`files` are `[]` / `undefined` in the JSON form, which is why every file must be `optional`). The content-type guard admits exactly `application/json` and `multipart/form-data` on that route (`415` for anything else), OpenAPI documents both, and the client takes `{ body: input | FormData }`: a `FormData` is sent as is, anything else as JSON. A missing, repeated or non-JSON `jsonField` part is `400`. There are no extra text fields next to `jsonField`: put them in the JSON.

## Types

| Type                     | Is                                                                                           |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| `EndpointInput<E>`       | what the client passes: `params`, `query`, `body` (zod input), as declared                   |
| `EndpointOutput<E>`      | what the client resolves: the response's zod output, `string` for a text response, or `null` |
| `EndpointServerInput<E>` | what the handler receives: validated zod output                                              |
| `EndpointResult<E>`      | what the handler returns: the response's zod input, `string` for a text response, or `null`  |
| `PathParamNames<P>`      | `'id' \| 'sub'` for `'/a/:id/b/:sub'`                                                        |

A slot whose input accepts `{}` or `undefined` (an all-optional query) is optional
in `EndpointInput`. Keep response schemas JSON-safe: the client receives JSON, so a
transform that produces a `Date` is a lie unless `validateResponses` is on.

## Null and undefined

`null` means absent: `response: null` is "no body", and the client resolves it to
`null`. An omitted slot (`query?`) means not supplied. See the kit's `AGENTS.md`.
