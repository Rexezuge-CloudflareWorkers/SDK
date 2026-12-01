/**
 * `createJsonSink` — the structured sink for Workers Logs: one JSON object per line.
 *
 * Workers Logs indexes a console line that is a single JSON object, so a repo that wants queryable fields
 * (`level`, `message`, request ids) has no need to hand-write a sink with its own `eslint-disable`. This is that
 * sink, with redaction a property of it: **every value is run through the shared redactor before it is
 * serialised** (`redactingSink`), in the default mode or in `{ mode: 'strict' }`, so passing it as
 * `createLogger(ns, repo, env, { sink: createJsonSink(), redaction })` or bare cannot put a token in the tail.
 * The only way to skip redaction stays passing a raw `LogSink` yourself.
 *
 * The line is `{ level, message, timestamp, scope?, fields? }`:
 * - `message` is the first argument when it is a string (otherwise `''`);
 * - `scope` is the logger's `[repo] [namespace]` prefix, omitted when there is none;
 * - `fields` merges the own keys of every plain-object argument (a later one wins), and any other remaining
 *   argument (a primitive, an array, a strict-mode marker) is collected under `fields.args`, omitted when empty.
 */
import type { LogLevel, LogSink } from './logger.ts';
import { redactingSink } from './redactingSink.ts';
import type { RedactingSinkOptions } from './redactingSink.ts';

interface JsonSinkOptions {
  /**
   * Receives each finished line. Defaults to the matching `console` method, which Workers Logs maps to the level.
   */
  write?: (line: string, level: LogLevel) => void;
  /**
   * Extra redaction keys and patterns, or `{ mode: 'strict' }`. Redaction itself cannot be switched off.
   */
  redaction?: RedactingSinkOptions;
  /**
   * The clock for `timestamp`, as an ISO-8601 string. Defaults to `new Date().toISOString()`.
   */
  now?: () => string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function consoleWrite(line: string, level: LogLevel): void {
  switch (level) {
    case 'debug': {
      console.debug(line);
      break;
    }
    case 'error': {
      console.error(line);
      break;
    }
    case 'warn': {
      console.warn(line);
      break;
    }
    default: {
      console.info(line);
    }
  }
}

function buildEntry(level: LogLevel, scope: string, args: readonly unknown[], timestamp: string): Record<string, unknown> {
  const [first, ...rest] = args;
  const message = typeof first === 'string' ? first : '';
  const remaining = typeof first === 'string' ? rest : args;
  const fields: Record<string, unknown> = {};
  const loose: unknown[] = [];
  for (const argument of remaining) {
    if (isPlainObject(argument)) Object.assign(fields, argument);
    else loose.push(argument);
  }
  if (loose.length > 0) fields['args'] = loose;
  const entry: Record<string, unknown> = { level, message, timestamp };
  if (scope !== '') entry['scope'] = scope;
  if (Object.keys(fields).length > 0) entry['fields'] = fields;
  return entry;
}

/**
 * Build the JSON sink. Redacts first, serialises second, and never throws (a value JSON cannot carry degrades to
 * a fixed one-line fallback, not a failed log call).
 */
function createJsonSink(options: JsonSinkOptions = {}): LogSink {
  const write = options.write ?? consoleWrite;
  const now = options.now ?? ((): string => new Date().toISOString());
  const emit: LogSink = (level, scope, args) => {
    let line: string;
    try {
      line = JSON.stringify(buildEntry(level, scope, args, now()));
    } catch {
      line = JSON.stringify({ level, message: '[unloggable]', timestamp: new Date().toISOString() });
    }
    write(line, level);
  };
  return redactingSink(emit, options.redaction);
}

export { createJsonSink };
export type { JsonSinkOptions };
