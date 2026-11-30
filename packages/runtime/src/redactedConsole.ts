/**
 * `writeRedactedConsole` — the redacted console write for the kit's non-`Logger` defaults.
 *
 * `createLogger` redacts through `redactingSink`; the few defaults that are not a `Logger` (the scheduled task's
 * `TaskLogger`, the worker bases' `reportUnhandled`) write one message and an optional field object straight to the console.
 * They go through the same shared redactor in its default mode, so no default logging path in this package can put a
 * token, cookie or credential in the log tail. A consumer can only make it stricter, by overriding the port.
 */
import { createLogRedactor } from '@rexezuge/shared';

const redactor = createLogRedactor();

/**
 * Write to `console.warn` or `console.error` with the message and every extra argument redacted. Never throws on
 * unloggable input (the redactor replaces what it cannot walk).
 */
function writeRedactedConsole(level: 'warn' | 'error', message: string, ...args: unknown[]): void {
  console[level](redactor.redactString(message), ...redactor.redactArgs(args));
}

export { writeRedactedConsole };
