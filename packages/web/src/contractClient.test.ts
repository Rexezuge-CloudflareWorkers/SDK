import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod';
import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { BadGatewayError, NotFoundError } from '@rexezuge/errors';
import { createApiClient } from './api.ts';
import type { FetchFn } from './api.ts';
import { createContractClient } from './contractClient.ts';

const Item = z.object({ id: z.string(), name: z.string() });

const contract = defineContract({
  getItem: defineEndpoint({ method: 'GET', path: '/user/items/:id', auth: 'access', params: z.object({ id: z.string() }), response: Item }),
  listItems: defineEndpoint({
    method: 'GET',
    path: '/user/items',
    auth: 'access',
    query: z.object({ cursor: z.string().optional(), tags: z.array(z.string()).optional() }),
    response: z.object({ items: z.array(Item) }),
  }),
  renameItem: defineEndpoint({
    method: 'PUT',
    path: '/user/items/:id',
    auth: 'access',
    params: z.object({ id: z.string() }),
    body: z.object({ name: z.string() }),
    response: null,
  }),
  health: defineEndpoint({ method: 'GET', path: '/health', auth: 'public', response: z.object({ ok: z.boolean() }) }),
});

function fetchReturning(body: unknown, status = 200): ReturnType<typeof vi.fn<FetchFn>> {
  return vi.fn<FetchFn>(async () =>
    status === 204 ? new Response(null, { status }) : Response.json(body, { status, headers: { 'Content-Type': 'application/json' } }),
  );
}

describe('createContractClient', () => {
  it('builds the URL, method and body from the endpoint and resolves the typed body', async () => {
    const fetchFn = fetchReturning({ id: 'a/b', name: 'A' });
    const api = createContractClient(contract, { fetchFn, baseUrl: '/api' });
    const item = await api.getItem({ params: { id: 'a/b' } });
    expectTypeOf(item).toEqualTypeOf<{ id: string; name: string }>();
    expect(item).toEqual({ id: 'a/b', name: 'A' });
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe('/api/user/items/a%2Fb');
    expect(init?.method).toBe('GET');
  });

  it('encodes the query, and allows omitting an all-optional input', async () => {
    const fetchFn = fetchReturning({ items: [] });
    const api = createContractClient(contract, { fetchFn });
    await api.listItems({ query: { cursor: 'c1', tags: ['x', 'y'] } });
    await api.listItems();
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual(['/user/items?cursor=c1&tags=x&tags=y', '/user/items']);
  });

  it('sends the JSON body and resolves a 204 endpoint to null', async () => {
    const fetchFn = fetchReturning(null, 204);
    const api = createContractClient(contract, { fetchFn });
    await expect(api.renameItem({ params: { id: 'a' }, body: { name: 'B' } })).resolves.toBeNull();
    const [, init] = fetchFn.mock.calls[0] ?? [];
    expect(init?.method).toBe('PUT');
    expect(init?.body).toBe('{"name":"B"}');
  });

  it('accepts a declared 201 / 202 success and still validates the body', async () => {
    const created = defineContract({
      create: defineEndpoint({
        method: 'POST',
        path: '/user/items',
        auth: 'access',
        body: z.object({ name: z.string() }),
        response: Item,
        status: 201,
      }),
      enqueue: defineEndpoint({ method: 'POST', path: '/user/jobs', auth: 'access', response: z.object({ id: z.string() }), status: 202 }),
    });
    const item = await createContractClient(created, {
      fetchFn: fetchReturning({ id: 'a', name: 'A' }, 201),
      validateResponses: true,
    }).create({
      body: { name: 'A' },
    });
    expect(item).toEqual({ id: 'a', name: 'A' });
    expectTypeOf(item).toEqualTypeOf<{ id: string; name: string }>();
    await expect(createContractClient(created, { fetchFn: fetchReturning({ id: 'j' }, 202) }).enqueue()).resolves.toEqual({ id: 'j' });
    await expect(
      createContractClient(created, { fetchFn: fetchReturning({ nope: 1 }, 201), validateResponses: true }).create({ body: { name: 'A' } }),
    ).rejects.toBeInstanceOf(BadGatewayError);
  });

  it('fails exactly as createApiClient does', async () => {
    const api = createContractClient(contract, {
      fetchFn: fetchReturning({ Exception: { Type: 'NotFound', Message: 'No such item' } }, 404),
    });
    const failure = api.getItem({ params: { id: 'x' } });
    await expect(failure).rejects.toBeInstanceOf(NotFoundError);
    await expect(failure).rejects.toThrow('No such item');
  });

  it('passes the signal and per-call headers through', async () => {
    const fetchFn = fetchReturning({ ok: true });
    const api = createContractClient(contract, { fetchFn });
    const controller = new AbortController();
    await api.health({}, { signal: controller.signal, headers: { 'x-trace': '1' } });
    const [, init] = fetchFn.mock.calls[0] ?? [];
    expect(init?.signal).toBe(controller.signal);
    expect(new Headers(init?.headers).get('x-trace')).toBe('1');
  });

  it('validates responses only when asked, and never quotes the body', async () => {
    const wrong = { id: 1, secret: 'token-123' };
    const loose = createContractClient(contract, { fetchFn: fetchReturning(wrong) });
    await expect(loose.getItem({ params: { id: 'a' } })).resolves.toEqual(wrong);

    const strict = createContractClient(contract, { fetchFn: fetchReturning(wrong), validateResponses: true });
    const failure = strict.getItem({ params: { id: 'a' } });
    await expect(failure).rejects.toBeInstanceOf(BadGatewayError);
    await expect(failure).rejects.toThrow('Response did not match the contract: GET /user/items/:id');
    await expect(failure).rejects.not.toThrow(/token-123/);

    const transforming = defineContract({
      at: defineEndpoint({ method: 'GET', path: '/at', auth: 'public', response: z.object({ n: z.coerce.number() }) }),
    });
    const parsed = createContractClient(transforming, { fetchFn: fetchReturning({ n: '5' }), validateResponses: true });
    await expect(parsed.at()).resolves.toEqual({ n: 5 });
  });

  it('shares an existing apiClient and refuses transport options next to it', async () => {
    const fetchFn = fetchReturning({ ok: true });
    const apiClient = createApiClient(fetchFn, { baseUrl: '/v1' });
    await createContractClient(contract, { apiClient }).health();
    expect(fetchFn.mock.calls[0]?.[0]).toBe('/v1/health');
    expect(() => createContractClient(contract, { apiClient, baseUrl: '/x' } as never)).toThrow(
      /baseUrl cannot be combined with apiClient/,
    );
  });

  it('defaults to the global fetch, and is frozen', async () => {
    const fetchFn = fetchReturning({ ok: true });
    vi.stubGlobal('fetch', fetchFn);
    try {
      const api = createContractClient(contract);
      await expect(api.health()).resolves.toEqual({ ok: true });
      expect(Object.isFrozen(api)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('text responses and wildcard paths', () => {
  const textContract = defineContract({
    record: defineEndpoint({
      method: 'GET',
      path: '/*',
      auth: 'public',
      params: z.object({ path: z.string() }),
      response: { kind: 'text' },
    }),
  });

  it('resolves the body as an unparsed string, even when it looks like JSON', async () => {
    const fetchFn = vi.fn<FetchFn>(async () => new Response('{"not":"parsed"}', { headers: { 'Content-Type': 'text/plain' } }));
    const api = createContractClient(textContract, { fetchFn, validateResponses: true });
    const body = await api.record({ params: { path: 'a/b c' } });
    expectTypeOf(body).toEqualTypeOf<string>();
    expect(body).toBe('{"not":"parsed"}');
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe('/a/b%20c');
    expect(new Headers(init?.headers).get('Accept')).toBe('text/*');
  });

  it('still decodes a failure from the error envelope', async () => {
    const fetchFn = fetchReturning({ Exception: { Type: 'NotFound', Message: 'No record' } }, 404);
    await expect(createContractClient(textContract, { fetchFn }).record({ params: { path: 'x' } })).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('createContractClient multipart', () => {
  const uploads = defineContract({
    upload: defineEndpoint({
      method: 'POST',
      path: '/user/images',
      auth: 'access',
      body: { kind: 'multipart', fields: z.object({ title: z.string() }), files: { image: { maxBytes: 10, mediaTypes: ['image/png'] } } },
      response: z.object({ id: z.string() }),
    }),
  });

  it('sends the FormData as is, without a Content-Type', async () => {
    const fetchFn = fetchReturning({ id: 'a' });
    const api = createContractClient(uploads, { fetchFn });
    const form = new FormData();
    form.append('title', 'cat');
    form.append('image', new File(['x'], 'a.png', { type: 'image/png' }));

    expect(await api.upload({ body: form })).toEqual({ id: 'a' });

    const init = fetchFn.mock.calls[0]?.[1];
    expect(init?.body).toBe(form);
    expect(new Headers(init?.headers).has('Content-Type')).toBe(false);
  });
});

describe('createContractClient json-or-multipart', () => {
  const hooks = defineContract({
    post: defineEndpoint({
      method: 'POST',
      path: '/hooks/:id',
      auth: 'public',
      params: z.object({ id: z.string() }),
      body: {
        kind: 'json-or-multipart',
        json: z.object({ content: z.string() }),
        multipart: {
          jsonField: 'payload_json',
          files: { files: { pattern: 'files[n]', maxCount: 3, maxBytes: 10, mediaTypes: ['image/*'], optional: true } },
        },
      },
      response: z.object({ id: z.string() }),
    }),
  });

  it('sends a JSON object as JSON with a JSON Content-Type', async () => {
    const fetchFn = fetchReturning({ id: 'a' });
    const api = createContractClient(hooks, { fetchFn });
    expect(await api.post({ params: { id: '1' }, body: { content: 'hi' } })).toEqual({ id: 'a' });
    const init = fetchFn.mock.calls[0]?.[1];
    expect(init?.body).toBe('{"content":"hi"}');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
  });

  it('sends FormData as is, with no Content-Type of its own', async () => {
    const fetchFn = fetchReturning({ id: 'a' });
    const api = createContractClient(hooks, { fetchFn });
    const form = new FormData();
    form.append('payload_json', '{"content":"hi"}');
    form.append('files[0]', new File(['x'], 'a.png', { type: 'image/png' }));
    await api.post({ params: { id: '1' }, body: form });
    const init = fetchFn.mock.calls[0]?.[1];
    expect(init?.body).toBe(form);
    expect(new Headers(init?.headers).has('Content-Type')).toBe(false);
  });

  it('types the body as the JSON input or FormData', () => {
    expectTypeOf<Parameters<ReturnType<typeof createContractClient<typeof hooks>>['post']>[0]['body']>().toEqualTypeOf<
      FormData | { content: string }
    >();
  });
});
