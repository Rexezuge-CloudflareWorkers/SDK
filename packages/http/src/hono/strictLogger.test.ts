import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from './createApiApp.ts';
import { consoleLogger } from './requestContext.ts';

interface Env {
  DB?: unknown;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('strict default request logger', () => {
  it('createApiApp({ logger: { redaction: { mode: strict } } }) logs no object content', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const app = createApiApp<Env>({
      docs: false,
      requestId: () => 'req-1',
      logger: { redaction: { mode: 'strict' } },
      routes: (a) =>
        a.get('/x', (c) => {
          c.get('logger').info('relay token=abc', { body: 'user text' }, new TypeError('user text'), 7);
          return c.json({});
        }),
    });
    expect((await app.request('/x')).status).toBe(200);
    expect(info).toHaveBeenCalledWith('[req-1]', 'relay token=[REDACTED]', '[redacted object]', '[TypeError]', 7);
  });

  it('keeps the default walking redactor when only extra keys are given', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    consoleLogger('r', { redaction: { keys: ['ticket'] } }).info({ ticket: 1, n: 2 });
    expect(info).toHaveBeenCalledWith('[r]', { ticket: '[REDACTED]', n: 2 });
  });

  it('a factory logger is still used as given', async () => {
    const seen: string[] = [];
    const logger = { debug: () => {}, info: (m: string) => void seen.push(m), warn: () => {}, error: () => {} };
    const app = createApiApp<Env>({
      docs: false,
      logger: () => logger,
      routes: (a) => a.get('/x', (c) => (c.get('logger').info('hi'), c.json({}))),
    });
    await app.request('/x');
    expect(seen).toEqual(['hi']);
  });

  it('refuses strict combined with an object-walking option when the app is built', () => {
    expect(() => createApiApp<Env>({ docs: false, logger: { redaction: { mode: 'strict', maxDepth: 2 } } })).toThrow(TypeError);
  });
});

describe("strict redaction keeps the kit's own rejection lines readable", () => {
  const build = (): ReturnType<typeof createApiApp<Env>> =>
    createApiApp<Env>({
      docs: false,
      requestId: () => 'req-9',
      logger: { redaction: { mode: 'strict' } },
      routes: (a) => a.post('/user/things', (c) => c.json({})).get('/boom', () => Promise.reject(new Error('token=abc'))),
    });

  it('a guard rejection logs its status, type, method, route and request id as primitives', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = await build().request('https://app.example.com/user/things?secret=1', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: '{}',
    });
    expect(response.status).toBe(403);
    expect(warn).toHaveBeenCalledWith(
      '[req-9]',
      'Request rejected',
      'type=Forbidden',
      'status=403',
      'requestId=req-9',
      'method=POST',
      'route=/user/*',
      'errorName=ForbiddenError',
      'errorCode=FORBIDDEN',
    );
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain('redacted object');
    expect(logged).not.toContain('secret=1');
  });

  it('a 5xx logs type and status and nothing of the caught value', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await build().request('/boom')).status).toBe(500);
    const logged = JSON.stringify(error.mock.calls);
    expect(logged).toContain('status=500');
    expect(logged).toContain('type=InternalError');
    expect(logged).not.toContain('redacted object');
    expect(logged).not.toContain('token=abc');
  });
});
