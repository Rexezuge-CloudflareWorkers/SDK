import { afterEach, describe, expect, it, vi } from 'vitest';
import { createJsonSink } from './jsonSink.ts';
import { createLogger } from './logger.ts';
import type { LogSink } from './logger.ts';
import type { RedactingSinkOptions } from './redactingSink.ts';

const AT = '2026-01-02T03:04:05.000Z';

function capture(redaction?: RedactingSinkOptions): { lines: { line: string; level: string }[]; sink: LogSink } {
  const lines: { line: string; level: string }[] = [];
  const sink = createJsonSink({
    write: (line, level) => void lines.push({ line, level }),
    now: () => AT,
    ...(redaction ? { redaction } : {}),
  });
  return { lines, sink };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createJsonSink', () => {
  it('writes one JSON object per line with level, message, timestamp, scope and fields', () => {
    const { lines, sink } = capture();
    createLogger('Cron', 'o/r', { LOG_LEVEL: 'debug' }, sink).info('task done', { taskId: 7 }, { status: 200 }, 'extra', 3);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.line).not.toContain('\n');
    expect(JSON.parse(lines[0]?.line ?? '')).toEqual({
      level: 'info',
      message: 'task done',
      timestamp: AT,
      scope: '[o/r] [Cron]',
      fields: { taskId: 7, status: 200, args: ['extra', 3] },
    });
  });

  it('omits scope and fields when there are none, and takes a non-string first argument as a field source', () => {
    const { lines, sink } = capture();
    const log = createLogger(undefined, undefined, { LOG_LEVEL: 'debug' }, sink);
    log.warn('bare');
    log.error({ code: 'E1' });
    expect(JSON.parse(lines[0]?.line ?? '')).toEqual({ level: 'warn', message: 'bare', timestamp: AT });
    expect(JSON.parse(lines[1]?.line ?? '')).toEqual({ level: 'error', message: '', timestamp: AT, fields: { code: 'E1' } });
  });

  it('runs every value through the redactor, key names and value patterns alike', () => {
    const { lines, sink } = capture();
    createLogger('X', undefined, { LOG_LEVEL: 'info' }, sink).info('login token=abc123', {
      password: 'hunter2',
      nested: { authorization: 'Bearer zzz' },
    });
    const out = lines[0]?.line ?? '';
    expect(out).not.toContain('abc123');
    expect(out).not.toContain('hunter2');
    expect(out).not.toContain('zzz');
    expect(out).toContain('[REDACTED]');
  });

  it('works with strict mode: objects become one marker, primitives survive', () => {
    const { lines, sink } = capture({ mode: 'strict' });
    createLogger('X', undefined, { LOG_LEVEL: 'info' }, sink).info('rejected', { body: 'user text' }, 403, new RangeError('user text'));
    expect(JSON.parse(lines[0]?.line ?? '').fields).toEqual({ args: ['[redacted object]', 403, '[RangeError]'] });
    expect(lines[0]?.line).not.toContain('user text');
  });

  it('works through the createLogger options form too, and writes to the console method for the level', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    createLogger('X', undefined, { LOG_LEVEL: 'info' }, { sink: createJsonSink({ now: () => AT }), redaction: { mode: 'strict' } }).warn(
      'careful',
      5,
    );
    expect(JSON.parse(String(warn.mock.calls[0]?.[0]))).toMatchObject({ level: 'warn', message: 'careful', fields: { args: [5] } });
  });

  it('never throws, even when the writer does or the value cannot be serialised', () => {
    const throwing = createJsonSink({
      write: () => {
        throw new Error('sink down');
      },
    });
    expect(() => throwing('info', '', ['x'])).not.toThrow();
    const { lines, sink } = capture();
    expect(() => sink('info', '', ['x', { big: 1n }])).not.toThrow();
    expect(lines).toHaveLength(1);
  });
});
