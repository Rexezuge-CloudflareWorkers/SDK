import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from './createApiApp.ts';
import { consoleLogger } from './requestContext.ts';

interface Env {
  LOG_LEVEL?: string;
}

afterEach(() => {
  vi.restoreAllMocks();
});

type Logger = ReturnType<typeof consoleLogger>;

function emitted(env: unknown): string[] {
  const seen: string[] = [];
  for (const level of ['debug', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => void seen.push(level));
  const logger: Logger = consoleLogger('r', {}, env);
  logger.debug('a');
  logger.info('b');
  logger.warn('c');
  logger.error('d');
  vi.restoreAllMocks();
  return seen;
}

describe('the default request logger honours LOG_LEVEL like createLogger', () => {
  it('floors at env.LOG_LEVEL, defaults to info, and treats an unknown value as info', () => {
    expect(emitted({ LOG_LEVEL: 'error' })).toEqual(['error']);
    expect(emitted({ LOG_LEVEL: 'warn' })).toEqual(['warn', 'error']);
    expect(emitted({ LOG_LEVEL: 'debug' })).toEqual(['debug', 'info', 'warn', 'error']);
    expect(emitted({})).toEqual(['info', 'warn', 'error']);
    expect(emitted(undefined)).toEqual(['info', 'warn', 'error']);
    expect(emitted({ LOG_LEVEL: 'verbose' })).toEqual(['info', 'warn', 'error']);
    expect(emitted({ LOG_LEVEL: 'toString' })).toEqual(['info', 'warn', 'error']);
  });

  it('createApiApp({ logger: { redaction } }) applies the request env LOG_LEVEL, built once without env', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = createApiApp<Env>({
      docs: false,
      requestId: () => 'req-1',
      logger: { redaction: { keys: ['ticket'] } },
      routes: (a) =>
        a.get('/x', (c) => {
          c.get('logger').info('Bearer abc.def.ghi');
          c.get('logger').error('boom');
          return c.json({});
        }),
    });
    await app.request('/x', undefined, { LOG_LEVEL: 'error' });
    expect(info).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith('[req-1]', 'boom');
    await app.request('/x', undefined, { LOG_LEVEL: 'info' });
    expect(info).toHaveBeenCalledWith('[req-1]', 'Bearer [REDACTED]');
  });
});
