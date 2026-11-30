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
