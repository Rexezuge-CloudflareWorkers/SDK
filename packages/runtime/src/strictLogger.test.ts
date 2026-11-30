import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from './logger.ts';
import type { LogSink } from './logger.ts';
import { redactingSink } from './redactingSink.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('strict log redaction', () => {
  it('redactingSink in strict mode forwards primitives and markers only', () => {
    const calls: { message: string; args: readonly unknown[] }[] = [];
    const sink = redactingSink((_level, message, args) => void calls.push({ message, args }), { mode: 'strict' });
    sink('info', 'relayed token=abc', [{ body: 'user text' }, new RangeError('user text'), 'Bearer abc', 3]);
    expect(calls).toEqual([{ message: 'relayed token=[REDACTED]', args: ['[redacted object]', '[RangeError]', 'Bearer [REDACTED]', 3] }]);
  });

  it('createLogger({ redaction: strict }) reaches the console with no object content', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    createLogger('Relay', 'o/r', { LOG_LEVEL: 'info' }, { redaction: { mode: 'strict' } }).info(
      'forwarded',
      { text: 'hello' },
      new Error('hello'),
    );
    expect(info).toHaveBeenCalledWith('[INFO] [o/r] [Relay]', 'forwarded', '[redacted object]', '[Error]');
  });

  it('the options form wraps a custom sink, which only sees redacted arguments', () => {
    const received: unknown[][] = [];
    const sink: LogSink = (_level, _message, args) => void received.push([...args]);
    createLogger('Relay', undefined, { LOG_LEVEL: 'info' }, { sink, redaction: { mode: 'strict' } }).warn({ a: 1 }, 'ok');
    expect(received).toEqual([['[redacted object]', 'ok']]);
  });

  it('the options form redacts by default even with no redaction options', () => {
    const received: unknown[][] = [];
    const sink: LogSink = (_level, _message, args) => void received.push([...args]);
    createLogger('Relay', undefined, { LOG_LEVEL: 'info' }, { sink }).error({ token: 'abc', n: 1 });
    expect(received).toEqual([[{ token: '[REDACTED]', n: 1 }]]);
  });

  it('refuses strict combined with an object-walking option, at construction', () => {
    expect(() => createLogger('Relay', undefined, undefined, { redaction: { mode: 'strict', maxDepth: 2 } })).toThrow(TypeError);
  });
});
