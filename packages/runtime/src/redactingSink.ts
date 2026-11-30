/**
 * `redactingSink` — the log sink that makes redaction a property of the logger, not of each call site.
 *
 * The redaction itself (key names, value patterns, cycles, caps, never throwing, never mutating) is the shared core,
 * `createLogRedactor` from `@rexezuge/shared`, so every logger in the kit redacts identically. This file only adapts it to
 * a {@link LogSink}: the message and each argument are redacted, and a throwing inner sink is swallowed.
 */
import { createLogRedactor } from '@rexezuge/shared';
import type { LogRedactorOptions } from '@rexezuge/shared';
import type { LogLevel, LogSink } from './logger.ts';

type RedactingSinkOptions = LogRedactorOptions;

/**
 * Build the sink. The returned sink forwards `(level, message, redactedArgs)` to `inner` and never throws.
 */
function redactingSink(inner: LogSink, options: RedactingSinkOptions = {}): LogSink {
  const { redactString, redactArgs } = createLogRedactor(options);
  return (level: LogLevel, message: string, args: readonly unknown[]): void => {
    try {
      inner(level, redactString(message), redactArgs(args));
    } catch {
      // A sink that throws must not turn a log call into a failure; there is nowhere safer to report it.
    }
  };
}

export { redactingSink };
export type { RedactingSinkOptions };

export { REDACTED, UNLOGGABLE } from '@rexezuge/shared';
