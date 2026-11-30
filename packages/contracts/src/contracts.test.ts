import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  buildPath,
  defineContract,
  defineEndpoint,
  honoPath,
  isEndpoint,
  isMultipartBody,
  isTextResponse,
  pathParamNames,
  textMediaType,
} from './index.ts';
import type { EndpointInput, EndpointOutput, EndpointResult, EndpointServerInput, PathParamNames } from './index.ts';

const Item = z.object({ id: z.string(), name: z.string(), createdAt: z.string() });

const getItem = defineEndpoint({
  method: 'GET',
  path: '/user/items/:id',
  summary: 'Read one item',
  tags: ['items'],
  auth: 'access',
  params: z.object({ id: z.string() }),
  response: Item,
  errors: { 404: 'No such item' },
});

const listItems = defineEndpoint({
  method: 'GET',
  path: '/user/items',
  auth: 'access',
  query: z.object({ cursor: z.string().optional(), limit: z.coerce.number().int().optional() }),
  response: z.object({ items: z.array(Item), nextCursor: z.string().nullable() }),
});

const renameItem = defineEndpoint({
  method: 'PUT',
  path: '/user/items/:id',
  auth: 'access',
  params: z.object({ id: z.string() }),
  body: z.object({ name: z.string().min(1) }),
  response: null,
  errors: [409],
});

const health = defineEndpoint({ method: 'GET', path: '/health', auth: 'public', response: z.object({ ok: z.boolean() }) });

describe('pathParamNames / buildPath', () => {
  it('reads names in order and builds encoded paths', () => {
    expect(pathParamNames('/a/:id/b/:sub')).toEqual(['id', 'sub']);
    expect(pathParamNames('/plain')).toEqual([]);
    expect(buildPath('/a/:id/b/:sub', { id: 'x/y', sub: 7 })).toBe('/a/x%2Fy/b/7');
    expect(buildPath('/plain')).toBe('/plain');
  });

  it('refuses templates the client could not build', () => {
    expect(() => pathParamNames('items')).toThrow(TypeError);
    expect(() => pathParamNames('/a/:id{[0-9]+}')).toThrow(/plain ":name"/);
    expect(() => pathParamNames('/a/:id?')).toThrow(/plain ":name"/);
    expect(() => pathParamNames('/a/:id/b/:id')).toThrow(/repeats/);
  });

  it('refuses a missing or empty value instead of building a wrong URL', () => {
    expect(() => buildPath('/a/:id', {})).toThrow(/Missing path parameter "id"/);
    expect(() => buildPath('/a/:id', { id: '' })).toThrow(TypeError);
  });

  it('types the names from the template', () => {
    expectTypeOf<PathParamNames<'/a/:id/b/:sub'>>().toEqualTypeOf<'id' | 'sub'>();
    expectTypeOf<PathParamNames<'/a'>>().toEqualTypeOf<never>();
  });
});

describe('defineEndpoint', () => {
  it('freezes the endpoint and derives its facts', () => {
    expect(Object.isFrozen(getItem)).toBe(true);
    expect(Object.isFrozen(getItem.tags)).toBe(true);
    expect(getItem.pathParams).toEqual(['id']);
    expect(isEndpoint(getItem)).toBe(true);
    expect(isEndpoint({ ...getItem })).toBe(false);
    expect(isEndpoint(null)).toBe(false);
  });

  it('implies 400 for validated input, 401/403 when authenticated and 500 always', () => {
    expect(getItem.errorResponses).toEqual([
      { status: 400, description: null },
      { status: 401, description: null },
      { status: 403, description: null },
      { status: 404, description: 'No such item' },
      { status: 500, description: null },
    ]);
    expect(health.errorResponses.map((entry) => entry.status)).toEqual([500]);
    expect(renameItem.errorResponses.map((entry) => entry.status)).toEqual([400, 401, 403, 409, 500]);
  });

  it('lets your wording replace an implied status', () => {
    const endpoint = defineEndpoint({ method: 'GET', path: '/x', auth: 'public', response: null, errors: { 500: 'Upstream down' } });
    expect(endpoint.errorResponses).toEqual([{ status: 500, description: 'Upstream down' }]);
  });

  it('refuses a malformed definition at load time', () => {
    const base = { method: 'GET', path: '/x', auth: 'public', response: null } as const;
    expect(() => defineEndpoint({ ...base, method: 'TRACE' as 'GET' })).toThrow(/method must be/);
    expect(() => defineEndpoint({ ...base, auth: 'cookie' as 'public' })).toThrow(/auth must be/);
    expect(() => defineEndpoint({ ...base, response: undefined as unknown as null })).toThrow(/response is required/);
    expect(() => defineEndpoint({ ...base, body: z.object({}) })).toThrow(/GET endpoint cannot declare a body/);
    expect(() => defineEndpoint({ ...base, path: 'x' })).toThrow(/must start with "\/"/);
    expect(() => defineEndpoint({ ...base, errors: [302] })).toThrow(/not 400–599/);
    // @ts-expect-error — `:id` requires a params schema, and the type says so too.
    expect(() => defineEndpoint({ ...base, path: '/x/:id' })).toThrow(/no params schema/);
    expect(() => defineEndpoint({ ...base, path: '/x/:id', params: z.object({ other: z.string() }) as never })).toThrow(
      /must match the path's \[id\]/,
    );
    expect(() => defineEndpoint({ ...base, params: z.string() as unknown as z.ZodObject })).toThrow(/zod object/);
  });

  it('types the client input, the handler input and both outputs', () => {
    expectTypeOf<EndpointInput<typeof getItem>>().toEqualTypeOf<{ params: { id: string } }>();
    expectTypeOf<EndpointInput<typeof health>>().toEqualTypeOf<Record<never, never>>();
    expectTypeOf<EndpointInput<typeof renameItem>>().toEqualTypeOf<{ params: { id: string }; body: { name: string } }>();
    expectTypeOf<EndpointInput<typeof listItems>>().toEqualTypeOf<{ query?: { cursor?: string; limit?: unknown } }>();
    expectTypeOf<EndpointServerInput<typeof listItems>>().toEqualTypeOf<{ query: { cursor?: string; limit?: number } }>();
    expectTypeOf<EndpointOutput<typeof getItem>>().toEqualTypeOf<{ id: string; name: string; createdAt: string }>();
    expectTypeOf<EndpointOutput<typeof renameItem>>().toEqualTypeOf<null>();
    expectTypeOf<EndpointResult<typeof renameItem>>().toEqualTypeOf<null>();
  });
});

describe('defineContract', () => {
  it('groups endpoints by name, frozen', () => {
    const contract = defineContract({ getItem, listItems, renameItem, health });
    expect(Object.isFrozen(contract)).toBe(true);
    expect(Object.keys(contract)).toEqual(['getItem', 'listItems', 'renameItem', 'health']);
    expect(
      defineContract({ ...contract, other: defineEndpoint({ method: 'POST', path: '/o', auth: 'public', response: null }) }).other.method,
    ).toBe('POST');
  });

  it('refuses non-identifier names, hand-built endpoints and duplicate routes', () => {
    expect(() => defineContract({ 'get-item': getItem })).toThrow(/identifier/);
    expect(() => defineContract({ fake: { ...getItem } as typeof getItem })).toThrow(/not made by defineEndpoint/);
    const twin = defineEndpoint({ method: 'GET', path: '/health', auth: 'public', response: null });
    expect(() => defineContract({ health, twin })).toThrow(/"health" and "twin" both declare GET \/health/);
  });
});

describe('trailing wildcard paths', () => {
  it('captures the rest of the path as a typed param', () => {
    expect(pathParamNames('/files/:path*')).toEqual(['path']);
    expect(pathParamNames('/*')).toEqual(['path']);
    expect(pathParamNames('/u/:id/rest/:tail*')).toEqual(['id', 'tail']);
    expectTypeOf<PathParamNames<'/files/:path*'>>().toEqualTypeOf<'path'>();
    expectTypeOf<PathParamNames<'/*'>>().toEqualTypeOf<'path'>();
    expectTypeOf<PathParamNames<'/u/:id/*'>>().toEqualTypeOf<'id' | 'path'>();
  });

  it('builds the URL per sub-segment, never from an empty remainder', () => {
    expect(buildPath('/files/:path*', { path: 'a/b c' })).toBe('/files/a/b%20c');
    expect(() => buildPath('/*', { path: '' })).toThrow(/Missing path parameter/);
    expect(() => buildPath('/*', { path: 'a/../b' })).toThrow(/"\.\."/);
    expect(() => buildPath('/*')).toThrow(/Missing path parameter "path"/);
  });

  it('maps to a Hono path and refuses a wildcard anywhere but last', () => {
    expect(honoPath('/files/:path*')).toBe('/files/:path{.+}');
    expect(honoPath('/*')).toBe('/:path{.+}');
    expect(honoPath('/a/:id')).toBe('/a/:id');
    expect(() => pathParamNames('/a/*/b')).toThrow(/last segment/);
    expect(() => pathParamNames('/a/:x*/b')).toThrow(/last segment/);
  });

  it('requires the params schema to name the captured param', () => {
    expect(() => defineEndpoint({ method: 'GET', path: '/*', auth: 'public', response: { kind: 'text' } } as never)).toThrow(
      /no params schema/,
    );
    const catchAll = defineEndpoint({
      method: 'GET',
      path: '/*',
      auth: 'public',
      params: z.object({ path: z.string() }),
      response: { kind: 'text' },
    });
    expect(catchAll.pathParams).toEqual(['path']);
    expectTypeOf<EndpointInput<typeof catchAll>>().toEqualTypeOf<{ params: { path: string } }>();
  });
});

describe('text responses', () => {
  const robots = defineEndpoint({ method: 'GET', path: '/robots.txt', auth: 'public', response: { kind: 'text' } });

  it('types the result and output as string', () => {
    expectTypeOf<EndpointOutput<typeof robots>>().toEqualTypeOf<string>();
    expectTypeOf<EndpointResult<typeof robots>>().toEqualTypeOf<string>();
    expect(isTextResponse(robots.response)).toBe(true);
    expect(isTextResponse(health.response)).toBe(false);
    expect(textMediaType({ kind: 'text' })).toBe('text/plain');
  });

  it('refuses a non-text media type', () => {
    expect(() =>
      defineEndpoint({ method: 'GET', path: '/x', auth: 'public', response: { kind: 'text', mediaType: 'image/png' } } as never),
    ).toThrow(/text\/\*/);
  });
});

describe('success status', () => {
  it('defaults to 200, or 204 for a null response', () => {
    expect(getItem.successStatus).toBe(200);
    expect(defineEndpoint({ method: 'POST', path: '/ping', auth: 'public', response: null }).successStatus).toBe(204);
  });

  it.each([201, 202, 203] as const)('declares %i with a body', (status) => {
    const endpoint = defineEndpoint({
      method: 'POST',
      path: '/items',
      auth: 'access',
      body: z.object({ n: z.string() }),
      response: Item,
      status,
    });
    expect(endpoint.successStatus).toBe(status);
    expectTypeOf<EndpointOutput<typeof endpoint>>().toEqualTypeOf<z.output<typeof Item>>();
  });

  it('accepts an explicit 204 only with a null response', () => {
    expect(defineEndpoint({ method: 'DELETE', path: '/x', auth: 'public', response: null, status: 204 }).successStatus).toBe(204);
    expect(() => defineEndpoint({ method: 'GET', path: '/x', auth: 'public', response: Item, status: 204 })).toThrow(/no body/);
  });

  it('refuses a null response with a body status and any status outside the list', () => {
    expect(() => defineEndpoint({ method: 'POST', path: '/x', auth: 'public', response: null, status: 202 })).toThrow(/204 No Content/);
    for (const status of [205, 206, 301, 404, 0, 200.5]) {
      expect(() => defineEndpoint({ method: 'POST', path: '/x', auth: 'public', response: Item, status } as never)).toThrow(
        /status must be/,
      );
    }
  });
});

describe('multipart bodies', () => {
  const upload = defineEndpoint({
    method: 'POST',
    path: '/user/images',
    auth: 'access',
    body: {
      kind: 'multipart',
      fields: z.object({ title: z.string() }),
      files: { image: { maxBytes: 1024, mediaTypes: ['image/png'] }, thumb: { maxBytes: 10, mediaTypes: ['image/png'], optional: true } },
    },
    response: z.object({ id: z.string() }),
  });

  it('is frozen, brands the endpoint and implies 413 and 415', () => {
    expect(isEndpoint(upload)).toBe(true);
    expect(Object.isFrozen(upload.body)).toBe(true);
    expect(upload.errorResponses.map((entry) => entry.status)).toEqual([400, 401, 403, 413, 415, 500]);
    expect(isMultipartBody(upload.body)).toBe(true);
    expect(isMultipartBody(z.object({}))).toBe(false);
  });

  it('types the client input as FormData and the handler input as fields plus files', () => {
    expectTypeOf<EndpointInput<typeof upload>>().toEqualTypeOf<{ body: FormData }>();
    expectTypeOf<EndpointServerInput<typeof upload>['body']['fields']>().toEqualTypeOf<{ title: string }>();
    expectTypeOf<EndpointServerInput<typeof upload>['body']['files']['image']>().toEqualTypeOf<File>();
    expectTypeOf<EndpointServerInput<typeof upload>['body']['files']['thumb']>().toEqualTypeOf<File | undefined>();
  });

  const base = { method: 'POST', path: '/u', auth: 'public', response: null } as const;
  const bad =
    (body: unknown, method: 'POST' | 'GET' = 'POST'): unknown =>
    (): unknown =>
      defineEndpoint({ ...base, method, body } as never);

  it('refuses a malformed declaration', () => {
    expect(bad({ kind: 'multipart' })).toThrow(/files map/);
    expect(bad({ kind: 'multipart', files: null })).toThrow(/files map/);
    expect(bad({ kind: 'multipart', files: {} })).toThrow(/at least one file/);
    expect(bad({ kind: 'multipart', files: { a: { maxBytes: 0, mediaTypes: ['image/png'] } } })).toThrow(/maxBytes/);
    expect(bad({ kind: 'multipart', files: { a: { maxBytes: 1.5, mediaTypes: ['image/png'] } } })).toThrow(/maxBytes/);
    expect(bad({ kind: 'multipart', files: { a: { maxBytes: 1, mediaTypes: [] } } })).toThrow(/mediaTypes/);
    expect(bad({ kind: 'multipart', files: { a: { maxBytes: 1, mediaTypes: ['*/*'] } } })).toThrow(/bare any-type wildcard/);
    expect(bad({ kind: 'multipart', files: { a: { maxBytes: 1, mediaTypes: ['application/*'] } } })).toThrow(/wildcard family/);
    expect(bad({ kind: 'multipart', files: { a: { maxBytes: 1, mediaTypes: ['image/p*'] } } })).toThrow(/exact/);
    expect(bad({ kind: 'multipart', files: { a: { maxBytes: 1, mediaTypes: ['Image/PNG'] } } })).toThrow(/exact/);
    expect(bad({ kind: 'multipart', files: { __proto__: { maxBytes: 1, mediaTypes: ['a/b'] } } })).toThrow();
    expect(bad({ kind: 'multipart', files: { 'a b': { maxBytes: 1, mediaTypes: ['a/b'] } } })).toThrow(/part name/);
    expect(bad({ kind: 'multipart', fields: z.object({ a: z.string() }), files: { a: { maxBytes: 1, mediaTypes: ['a/b'] } } })).toThrow(
      /both a field and a file/,
    );
    expect(bad({ kind: 'multipart', fields: {}, files: { a: { maxBytes: 1, mediaTypes: ['a/b'] } } })).toThrow(/zod object/);
    expect(bad({ kind: 'multipart', files: { a: { maxBytes: 1, mediaTypes: ['a/b'] } } }, 'GET')).toThrow(
      /GET endpoint cannot declare a body/,
    );
  });
});
