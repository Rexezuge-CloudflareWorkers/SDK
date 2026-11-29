import { describe, expect, it, vi } from 'vitest';
import type { Logger } from '../logger.ts';
import { AbstractScheduledTask, TaskRegistry } from '../scheduled/index.ts';
import type { TaskRunSummary } from '../scheduled/index.ts';
import { AbstractEntrypointWorker } from '../base/AbstractEntrypointWorker.ts';
import type { WorkerExecutionContext } from '../base/AbstractEntrypointWorker.ts';
import { CronRunError, CronTasksDurableObject } from './CronTasksDurableObject.ts';
import type { CronRunContext } from './cronContract.ts';
import { CRON_TASKS_RUN_URL, DEFAULT_MAX_RUN_AGE_MS } from './cronContract.ts';
import { dispatchCronToDurableObject } from './dispatchCronToDurableObject.ts';
import type { DurableObjectNamespaceLike } from './dispatchCronToDurableObject.ts';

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

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
}

function deferred(): Deferred {
  let resolve: () => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<void>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function spyLogger(): Logger & { lines: string[] } {
  const lines: string[] = [];
  const push =
    (level: string) =>
    (...args: unknown[]): void => {
      lines.push(`${level}:${String(args[0])}`);
    };
  return { lines, debug: push('debug'), info: push('info'), warn: push('warn'), error: push('error') };
}

class StubTask extends AbstractScheduledTask {
  public calls = 0;
  public constructor(private readonly work: () => Promise<void>) {
    super();
  }
  protected async handleScheduledTask(): Promise<TaskRunSummary | void> {
    this.calls += 1;
    await this.work();
  }
}

interface Harness {
  object: TestCron;
  waitUntil: ReturnType<typeof vi.fn>;
}

class TestCron extends CronTasksDurableObject<{ NAME: string }> {
  public clock = 1000;
  public readonly log = spyLogger();
  public readonly seen: string[] = [];
  public registry: TaskRegistry = new TaskRegistry();
  public failErrorHook = false;

  protected createRegistry(env: { NAME: string }, run: CronRunContext): TaskRegistry {
    this.seen.push(`registry:${env.NAME}:${run.cron}:${run.scheduledTime}`);
    return this.registry;
  }
  protected override onRunStart(run: CronRunContext): void {
    this.seen.push(`start:${run.cron}`);
  }
  protected override onRunComplete(run: CronRunContext): void {
    this.seen.push(`complete:${run.cron}`);
  }
  protected override async onRunError(run: CronRunContext, error: unknown): Promise<void> {
    this.seen.push(`error:${run.cron}:${error instanceof CronRunError ? error.failures.length : 'other'}`);
    if (this.failErrorHook) throw new Error('hook broke');
    await super.onRunError(run, error);
  }
  protected override now(): number {
    return this.clock;
  }
  protected override logger(): Logger {
    return this.log;
  }
}

function harness(): Harness {
  const waitUntil = vi.fn();
  const ctx = { id: { toString: () => 'id' }, waitUntil, blockConcurrencyWhile: async <T>(fn: () => Promise<T>) => fn() };
  return { object: new TestCron(ctx as never, { NAME: 'env' }), waitUntil };
}

const DEFAULT_BODY = { cron: '*/10 * * * *', scheduledTime: 42 };

function post(body: unknown = DEFAULT_BODY): Request {
  return new Request(CRON_TASKS_RUN_URL, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });
}

describe('CronTasksDurableObject — the /run contract', () => {
  it('answers 404 off-path and 405 for a non-POST', async () => {
    const { object } = harness();
    const missing = await object.fetch(new Request('https://cron-tasks.invalid/other', { method: 'POST' }));
    expect(missing.status).toBe(404);
    const wrongMethod = await object.fetch(new Request(CRON_TASKS_RUN_URL));
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get('Allow')).toBe('POST');
  });

  it('runs phases in ascending order and answers 200 completed', async () => {
    const { object } = harness();
    const order: string[] = [];
    object.registry
      .register(2, new StubTask(async () => void order.push('p2')))
      .register(1, new StubTask(async () => void order.push('p1a')))
      .register(1, new StubTask(async () => void order.push('p1b')));
    const response = await object.fetch(post());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'completed' });
    expect(order).toEqual(['p1a', 'p1b', 'p2']);
    expect(object.seen).toEqual(['start:*/10 * * * *', 'registry:env:*/10 * * * *:42', 'complete:*/10 * * * *']);
  });

  it('keeps running later phases after a failure, then answers 500 failed', async () => {
    const { object } = harness();
    const later = new StubTask(async () => {});
    object.registry.register(1, new StubTask(() => Promise.reject(new Error('secret-token')))).register(2, later);
    const response = await object.fetch(post());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ status: 'failed' });
    expect(later.calls).toBe(1);
    expect(object.seen).toContain('error:*/10 * * * *:1');
    // The caught value never reaches a log line.
    expect(object.log.lines.join('\n')).not.toContain('secret-token');
  });

  it('swallows a rejecting onRunError hook so the original verdict stands', async () => {
    const { object } = harness();
    object.failErrorHook = true;
    object.registry.register(1, new StubTask(() => Promise.reject(new Error('x'))));
    expect((await object.fetch(post())).status).toBe(500);
    expect(object.log.lines).toContain('warn:Cron onRunError hook rejected');
  });

  it('falls back to defaults on a malformed body, and logs it', async () => {
    const { object } = harness();
    const response = await object.fetch(post('not json'));
    expect(response.status).toBe(200);
    expect(object.seen).toContain('registry:env::1000');
    expect(object.log.lines).toContain('warn:Cron trigger body was not valid JSON; falling back to defaults');
    await object.fetch(post('null'));
    expect(object.seen).toContain('registry:env::1000');
  });

  it('answers 202 while a run is live, then expires a wedged run with an identity-safe finally', async () => {
    const { object } = harness();
    const first = deferred();
    const second = deferred();
    const gates = [first, second];
    const task = new StubTask(() => (gates.shift() ?? deferred()).promise);
    object.registry.register(1, task);

    const run1 = object.fetch(post());
    await vi.waitFor(() => expect(task.calls).toBe(1));
    expect((await object.fetch(post())).status).toBe(202);

    object.clock += DEFAULT_MAX_RUN_AGE_MS;
    const run2 = object.fetch(post());
    await vi.waitFor(() => expect(task.calls).toBe(2));
    expect(object.log.lines.some((line) => line.startsWith('warn:Expiring a cron run'))).toBe(true);

    // The abandoned run settles late: its `finally` must not clear run 2's guard.
    first.resolve();
    expect((await run1).status).toBe(200);
    expect((await object.fetch(post())).status).toBe(202);

    second.resolve();
    expect((await run2).status).toBe(200);
  });

  it('honours an overridden maxRunAgeMs', async () => {
    class ShortLived extends TestCron {
      protected override maxRunAgeMs(): number {
        return 10;
      }
    }
    const object = new ShortLived({ waitUntil: vi.fn() } as never, { NAME: 'env' });
    const gate = deferred();
    object.registry.register(1, new StubTask(() => gate.promise));
    void object.fetch(post());
    await Promise.resolve();
    object.clock += 10;
    object.registry = new TaskRegistry();
    expect((await object.fetch(post())).status).toBe(200);
    gate.resolve();
  });

  it('refuses a subclass that overrides a @final entry', () => {
    class Hijack extends TestCron {
      protected override async onRequest(): Promise<Response> {
        return new Response('mine');
      }
    }
    expect(() => new Hijack({} as never, { NAME: 'env' })).toThrow(/overrides onRequest\(\), which CronTasksDurableObject owns/);
  });

  it('uses the default logger and hooks when not overridden', async () => {
    class Plain extends CronTasksDurableObject {
      protected createRegistry(): TaskRegistry {
        return new TaskRegistry().register(1, new StubTask(() => Promise.reject(new Error('boom'))));
      }
    }
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await new Plain({ waitUntil: vi.fn() } as never, {}).fetch(post());
    expect(response.status).toBe(500);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

function namespace(answer: () => Promise<Response>): DurableObjectNamespaceLike<string> & { names: string[]; requests: Request[] } {
  const names: string[] = [];
  const requests: Request[] = [];
  return {
    names,
    requests,
    idFromName: (name: string) => {
      names.push(name);
      return `id:${name}`;
    },
    get: () => ({
      fetch: (request: Request) => {
        requests.push(request);
        return answer();
      },
    }),
  };
}

describe('dispatchCronToDurableObject', () => {
  it('posts { cron, scheduledTime } to the global instance', async () => {
    const ns = namespace(async () => Response.json({ status: 'completed' }));
    const result = await dispatchCronToDurableObject(ns, { cron: '0 * * * *', scheduledTime: 7 }, { logger: spyLogger() });
    expect(result).toEqual({ outcome: 'completed', httpStatus: 200 });
    expect(ns.names).toEqual(['global']);
    expect(ns.requests[0]?.method).toBe('POST');
    expect(ns.requests[0]?.url).toBe(CRON_TASKS_RUN_URL);
    expect(await ns.requests[0]?.json()).toEqual({ cron: '0 * * * *', scheduledTime: 7 });
  });

  it('reports 202, error answers and a rejecting stub without throwing', async () => {
    const log = spyLogger();
    const skipped = await dispatchCronToDurableObject(
      namespace(async () => new Response(null, { status: 202 })),
      { cron: '', scheduledTime: 0 },
      { logger: log },
    );
    expect(skipped.outcome).toBe('already_running');
    const failed = await dispatchCronToDurableObject(
      namespace(async () => new Response('x', { status: 500 })),
      { cron: '', scheduledTime: 0 },
      { logger: log },
    );
    expect(failed).toEqual({ outcome: 'failed', httpStatus: 500 });
    const down = await dispatchCronToDurableObject(
      namespace(() => Promise.reject(new Error('down'))),
      { cron: '', scheduledTime: 0 },
      { logger: log, instanceName: 'other', url: 'https://x.invalid/run' },
    );
    expect(down).toEqual({ outcome: 'unreachable', httpStatus: null });
    expect(log.lines).toEqual([
      'warn:Cron Durable Object skipped this tick (already running)',
      'error:Cron Durable Object returned an error response',
      'error:Failed to invoke the cron Durable Object',
    ]);
  });

  it('defaults to the runtime logger', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await dispatchCronToDurableObject(
      namespace(async () => new Response(null, { status: 202 })),
      { cron: '', scheduledTime: 0 },
    );
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('AbstractEntrypointWorker — optional onScheduled', () => {
  const controller = { cron: '*/10 * * * *', scheduledTime: 5, noRetry: (): void => undefined };

  it('is a no-op when no cron namespace is configured', async () => {
    class NoCron extends AbstractEntrypointWorker {
      protected async onRequest(): Promise<Response> {
        return new Response('ok');
      }
    }
    const ctx: WorkerExecutionContext = { waitUntil: vi.fn(), passThroughOnException: vi.fn() };
    await new NoCron().scheduled(controller, {}, ctx);
    expect(ctx.waitUntil).not.toHaveBeenCalled();
  });

  it('forwards the tick to the configured namespace inside waitUntil', async () => {
    const ns = namespace(async () => Response.json({ status: 'completed' }));
    class WithCron extends AbstractEntrypointWorker {
      protected async onRequest(): Promise<Response> {
        return new Response('ok');
      }
      protected override cronTasksNamespace(): DurableObjectNamespaceLike<string> {
        return ns;
      }
    }
    const pending: Promise<unknown>[] = [];
    const ctx: WorkerExecutionContext = { waitUntil: (promise) => void pending.push(promise), passThroughOnException: vi.fn() };
    await new WithCron().scheduled(controller, {}, ctx);
    expect(pending).toHaveLength(1);
    await Promise.all(pending);
    expect(await ns.requests[0]?.json()).toEqual({ cron: '*/10 * * * *', scheduledTime: 5 });
  });
});
