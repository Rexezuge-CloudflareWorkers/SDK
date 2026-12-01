import { afterEach, describe, expect, it, vi } from 'vitest';
import { AbstractEntrypointWorker } from './base/AbstractEntrypointWorker.ts';
import { CronTasksDurableObject } from './cron/CronTasksDurableObject.ts';
import { EmailEventsDispatcher } from './email/EmailEventsDispatcher.ts';
import { createLogger } from './logger.ts';
import type { LogSink } from './logger.ts';
import { AbstractScheduledTask, TaskRegistry } from './scheduled/index.ts';
import type { ScheduledTaskEnv, TaskLogger } from './scheduled/index.ts';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    protected ctx: unknown;
    protected env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
  WorkflowEntrypoint: class {},
}));

const BEARER = 'Bearer abc.def.ghi';
const SK = 'sk-abcdefghijklmnopqrstuvwxyz0123';

function spyConsole(): { calls: string; restore: () => void } {
  const spies = (['debug', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
  return {
    get calls(): string {
      return JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    },
    restore: () => spies.forEach((spy) => spy.mockRestore()),
  };
}

function expectRedacted(calls: string): void {
  expect(calls).not.toContain('abc.def.ghi');
  expect(calls).not.toContain(SK);
  expect(calls).toContain('[REDACTED]');
}

afterEach(() => vi.restoreAllMocks());

describe('default logging ports redact', () => {
  it('the scheduled task default TaskLogger', () => {
    class Task extends AbstractScheduledTask {
      protected async handleScheduledTask(): Promise<void> {}
      public port(): TaskLogger {
        return this.logger();
      }
    }
    const spy = spyConsole();
    const port = new Task().port();
    port('warn', `failed with ${BEARER}`);
    port('error', `failed with ${SK}`);
    expectRedacted(spy.calls);
    spy.restore();
  });

  it('the worker bases default reportUnhandled (message and fields)', async () => {
    class Worker extends AbstractEntrypointWorker {
      protected async onRequest(): Promise<Response> {
        return new Response();
      }
      public report(message: string, error: unknown): void {
        this.reportUnhandled(message, error);
      }
    }
    const spy = spyConsole();
    const error = Object.assign(new Error(BEARER), { code: 'E_X' });
    new Worker().report(`unhandled ${BEARER} ${SK}`, error);
    expectRedacted(spy.calls);
    expect(spy.calls).toContain('E_X');
    spy.restore();
  });

  it('the EmailEventsDispatcher logger() and reportUnhandled', () => {
    class Dispatcher extends EmailEventsDispatcher<unknown> {
      protected workflowFor(): never {
        throw new Error('unused');
      }
      protected paramsFor(): never {
        throw new Error('unused');
      }
      public port(): ReturnType<EmailEventsDispatcher<unknown>['logger']> {
        return this.logger();
      }
      public report(message: string): void {
        this.reportUnhandled(message, new Error(BEARER));
      }
    }
    const spy = spyConsole();
    const dispatcher = new Dispatcher();
    dispatcher.port().error(`bad ${BEARER}`, { token: SK });
    dispatcher.report(`bad ${SK}`);
    expectRedacted(spy.calls);
    spy.restore();
  });

  it('the CronTasksDurableObject logger()', () => {
    class Cron extends CronTasksDurableObject {
      protected createRegistry(): TaskRegistry {
        return new TaskRegistry();
      }
      public port(): ReturnType<CronTasksDurableObject['logger']> {
        return this.logger();
      }
    }
    const spy = spyConsole();
    new Cron({ waitUntil: vi.fn() } as never, {}).port().warn(`x ${BEARER}`, { authorization: BEARER, key: SK });
    expectRedacted(spy.calls);
    spy.restore();
  });
});

describe('the scheduled task default TaskLogger honours LOG_LEVEL', () => {
  class FailingRecorderTask extends AbstractScheduledTask<ScheduledTaskEnv & { LOG_LEVEL?: string }> {
    protected override getTaskType(): string {
      return 'demo';
    }
    protected override createRunRecorder(): never {
      return {
        startRun: () => Promise.reject(new Error('db down')),
        succeedRun: () => Promise.resolve(),
        failRun: () => Promise.resolve(),
        skipRun: () => Promise.resolve(),
      } as never;
    }
    protected async handleScheduledTask(): Promise<void> {}
  }
  const event = { cron: '* * * * *', scheduledTime: 0 } as never;
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as never;

  it('drops the warn line under LOG_LEVEL=error and keeps it at the default floor', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await new FailingRecorderTask().handle(event, { LOG_LEVEL: 'error' }, ctx);
    expect(warn).not.toHaveBeenCalled();
    await new FailingRecorderTask().handle(event, {}, ctx);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('still emits an error line under LOG_LEVEL=error', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    class Boom extends FailingRecorderTask {
      protected override async handleScheduledTask(): Promise<void> {
        throw new Error('boom');
      }
      protected override swallowErrors(): boolean {
        return true;
      }
    }
    await new Boom().handle(event, { LOG_LEVEL: 'error' }, ctx);
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe('createLogger honours LOG_LEVEL in every form', () => {
  const forms: [string, (env: unknown, sink: LogSink) => ReturnType<typeof createLogger>][] = [
    ['bare sink', (env, sink) => createLogger('ns', 'repo', env, sink)],
    ['options form', (env, sink) => createLogger('ns', 'repo', env, { sink })],
    ['options form with strict redaction', (env, sink) => createLogger('ns', 'repo', env, { sink, redaction: { mode: 'strict' } })],
  ];

  function levels(make: (env: unknown, sink: LogSink) => ReturnType<typeof createLogger>, env: unknown): string[] {
    const seen: string[] = [];
    const logger = make(env, (level) => void seen.push(level));
    logger.debug('a');
    logger.info('b');
    logger.warn('c');
    logger.error('d');
    return seen;
  }

  it.each(forms)('%s: level floor, default info, unknown falls back to info', (_name, make) => {
    expect(levels(make, { LOG_LEVEL: 'error' })).toEqual(['error']);
    expect(levels(make, { LOG_LEVEL: 'warn' })).toEqual(['warn', 'error']);
    expect(levels(make, { LOG_LEVEL: 'debug' })).toEqual(['debug', 'info', 'warn', 'error']);
    expect(levels(make, {})).toEqual(['info', 'warn', 'error']);
    expect(levels(make, undefined)).toEqual(['info', 'warn', 'error']);
    expect(levels(make, { LOG_LEVEL: 'verbose' })).toEqual(['info', 'warn', 'error']);
  });

  it('the options form default console sink is level-filtered and redacted', () => {
    const spy = spyConsole();
    const logger = createLogger('ns', undefined, { LOG_LEVEL: 'warn' }, { redaction: {} });
    logger.info(BEARER);
    expect(spy.calls).toBe('[]');
    logger.warn(BEARER, SK);
    expectRedacted(spy.calls);
    spy.restore();
  });
});
