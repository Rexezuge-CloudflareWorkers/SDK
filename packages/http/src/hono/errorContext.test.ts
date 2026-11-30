import { describe, expect, it } from 'vitest';
import { InternalServerError } from '@rexezuge/errors';
import { createApiApp } from './createApiApp.ts';
import { errorDocument } from '../errorDocument.ts';
import { errorRequestContext, localeFromAcceptLanguage } from './errorContext.ts';
import type { ErrorRequestContext } from './errorContext.ts';

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };

function build(
  toBody: (error: { message: string }, request: ErrorRequestContext) => unknown,
  locale?: (request: ErrorRequestContext) => string | undefined,
): ReturnType<typeof createApiApp> {
  return createApiApp({
    logger: () => silent,
    docs: false,
    errors: { shapes: [{ match: '/rest/*', toBody }], ...(locale !== undefined && { locale }) },
    hardening: { maxBodyBytes: 4 },
    routes: (app) => {
      app.get('/rest/ping', () => {
        throw new InternalServerError('secret');
      });
      app.post('/rest/up', (c) => c.json({ ok: true }));
    },
  });
}

describe('errors.shapes request context', () => {
  it('lets a shape choose JSON or XML from the query, as Subsonic does', async () => {
    const app = build((error, request) =>
      request.url.searchParams.get('f') === 'json'
        ? { 'subsonic-response': { status: 'failed', message: error.message } }
        : errorDocument(`<subsonic-response status="failed"/>`, 'application/xml'),
    );
    const json = await app.request('/rest/ping?f=json');
    expect(json.status).toBe(500);
    expect(((await json.json()) as Record<string, unknown>)['subsonic-response']).toBeDefined();
    const xml = await app.request('/rest/ping');
    expect(xml.headers.get('content-type')).toContain('application/xml');
    // A guard rejection is shaped with the context too.
    const tooBig = await app.request('/rest/up?f=json', {
      method: 'POST',
      body: 'xxxxxxxx',
      headers: { 'content-type': 'application/json' },
    });
    expect(tooBig.status).toBe(413);
    expect(await tooBig.json()).toHaveProperty('subsonic-response');
  });

  it('exposes method, url, locale and a read-only, credential-free headers view', async () => {
    let seen: ErrorRequestContext | undefined;
    const app = build((_error, request) => {
      seen = request;
      return { ok: true };
    });
    await app.request('/rest/ping?x=1', {
      headers: { 'Accept-Language': 'de-CH,de;q=0.9', Authorization: 'Bearer t', Cookie: 'a=b', 'X-Custom': 'v' },
    });
    expect(seen?.method).toBe('GET');
    expect(seen?.url.pathname).toBe('/rest/ping');
    expect(seen?.url.search).toBe('?x=1');
    expect(seen?.locale).toBe('de-CH');
    expect(seen?.headers.get('x-custom')).toBe('v');
    expect(seen?.headers.has('authorization')).toBe(false);
    expect(seen?.headers.get('cookie')).toBeNull();
    expect([...(seen?.headers.keys() ?? [])]).not.toContain('authorization');
    expect(() => seen?.headers.set('x', 'y')).toThrow(TypeError);
    expect(() => seen?.headers.append('x', 'y')).toThrow(TypeError);
    expect(() => seen?.headers.delete('x-custom')).toThrow(TypeError);
    expect(seen?.headers).not.toHaveProperty('body');
    expect(seen).not.toHaveProperty('body');
  });

  it('leaves a one-argument toBody working', async () => {
    const res = await build((error) => ({ message: error.message })).request('/rest/ping');
    expect(res.status).toBe(500);
    expect(((await res.json()) as { message: string }).message).not.toContain('secret');
  });

  it('takes the locale from errors.locale when given, and drops a malformed or throwing one', async () => {
    const locales: Array<string | undefined> = [];
    const record = (_e: unknown, request: ErrorRequestContext): unknown => {
      locales.push(request.locale);
      return {};
    };
    await build(record, () => 'fr').request('/rest/ping');
    await build(record, () => '<script>').request('/rest/ping', { headers: { 'Accept-Language': 'en' } });
    await build(record, () => {
      throw new Error('x');
    }).request('/rest/ping', { headers: { 'Accept-Language': 'en' } });
    expect(locales).toEqual(['fr', undefined, undefined]);
  });

  it('derives locales only from well-formed tags', () => {
    expect(localeFromAcceptLanguage(null)).toBeUndefined();
    expect(localeFromAcceptLanguage('*')).toBeUndefined();
    expect(localeFromAcceptLanguage('en-US,en;q=0.8')).toBe('en-US');
    expect(localeFromAcceptLanguage('zh-Hant-TW;q=0.5')).toBe('zh-Hant-TW');
    expect(errorRequestContext(new Request('http://x/y')).locale).toBeUndefined();
  });
});
