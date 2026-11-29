import { describe, expect, it, vi } from 'vitest';
import type { WorkflowEvent, WorkflowStep } from 'cloudflare:workers';
import { AbstractDurableObjectWorker } from './AbstractDurableObjectWorker.ts';
import { AbstractQueueWorker } from './AbstractQueueWorker.ts';
import { AbstractWorkflowWorker } from './AbstractWorkflowWorker.ts';
import { BASE_WORKER_MESSAGES } from './baseWorkerError.ts';
import { assertFinalMembers } from './finalMembers.ts';

vi.mock('cloudflare:workers', () => {
  class PlatformBase {
    protected ctx: unknown;
    protected env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  }
  return { DurableObject: PlatformBase, WorkflowEntrypoint: PlatformBase };
});

const workerCtx = { waitUntil: (): void => undefined, passThroughOnException: (): void => undefined };

describe('AbstractDurableObjectWorker', () => {
  class Echo extends AbstractDurableObjectWorker<{ GREETING: string }> {
    public fail = false;
    protected async onRequest(request: Request): Promise<Response> {
      if (this.fail) throw new Error('handler blew up');
      return new Response(`${this.env.GREETING} ${new URL(request.url).pathname}`);
    }
    public context(): ExecutionContext {
      return this.createExecutionContext();
    }
  }

  function make(): { object: Echo; waitUntil: ReturnType<typeof vi.fn> } {
    const waitUntil = vi.fn();
    return { object: new Echo({ waitUntil } as never, { GREETING: 'hi' }), waitUntil };
  }

  it('forwards to onRequest with this.env bound', async () => {
    const response = await make().object.fetch(new Request('https://do.invalid/path'));
    expect(await response.text()).toBe('hi /path');
  });

  it('contains a rejection as a JSON 500 and reports the static message', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { object } = make();
    object.fail = true;
    const response = await object.fetch(new Request('https://do.invalid/'));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Internal Error' });
    expect(error).toHaveBeenCalledWith(BASE_WORKER_MESSAGES.durableObjectFetch, { errorName: 'Error' });
    error.mockRestore();
  });

  it('builds an ExecutionContext that forwards waitUntil to the DO state', () => {
    const { object, waitUntil } = make();
    const context = object.context();
    const pending = Promise.resolve();
    context.waitUntil(pending);
    expect(waitUntil).toHaveBeenCalledWith(pending);
    expect(context.passThroughOnException()).toBeUndefined();
  });
});

describe('AbstractQueueWorker', () => {
  class Consumer extends AbstractQueueWorker<{ messages: string[] }> {
    public seen: string[] = [];
    public reported: string[] = [];
    protected async onQueue(batch: { messages: string[] }): Promise<void> {
      if (batch.messages.includes('poison')) throw new Error('poison');
      this.seen.push(...batch.messages);
    }
    protected override reportUnhandled(message: string): void {
      this.reported.push(message);
    }
  }

  it('forwards the batch untouched', async () => {
    const consumer = new Consumer();
    await consumer.queue({ messages: ['a', 'b'] }, {}, workerCtx);
    expect(consumer.seen).toEqual(['a', 'b']);
  });

  it('reports and rethrows so the platform retries', async () => {
    const consumer = new Consumer();
    await expect(consumer.queue({ messages: ['poison'] }, {}, workerCtx)).rejects.toThrow('poison');
    expect(consumer.reported).toEqual([BASE_WORKER_MESSAGES.queue]);
  });

  it('defaults to a redacted console.error (name only)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    class Plain extends AbstractQueueWorker {
      protected onQueue(): Promise<void> {
        return Promise.reject(new Error('x'));
      }
    }
    await expect(new Plain().queue(undefined, {}, workerCtx)).rejects.toThrow('x');
    expect(error).toHaveBeenCalledWith(BASE_WORKER_MESSAGES.queue, { errorName: 'Error' });
    error.mockRestore();
  });
});

describe('AbstractWorkflowWorker', () => {
  class Flow extends AbstractWorkflowWorker<{ n: number }, number, { FACTOR: number }> {
    protected async onWorkflow(event: Readonly<WorkflowEvent<{ n: number }>>, step: WorkflowStep): Promise<number> {
      return step.do('multiply', { retries: { limit: 2, delay: '1 second' } }, async () => {
        if (event.payload.n < 0) throw new Error('negative');
        return event.payload.n * this.env.FACTOR;
      });
    }
  }

  const step = {
    do: async <T>(_name: string, configOrCallback: unknown, maybeCallback?: () => Promise<T>): Promise<T> => {
      const callback = (maybeCallback ?? configOrCallback) as () => Promise<T>;
      return callback();
    },
    sleep: async (): Promise<void> => undefined,
    sleepUntil: async (): Promise<void> => undefined,
  } as unknown as WorkflowStep;

  function event(n: number): WorkflowEvent<{ n: number }> {
    return { payload: { n }, timestamp: new Date(0), instanceId: 'i', workflowName: 'w' };
  }

  it('returns the handler result with this.env bound and the three-argument step.do', async () => {
    const flow = new Flow({} as never, { FACTOR: 3 });
    expect(await flow.run(event(4), step)).toBe(12);
  });

  it('reports and rethrows so the platform retries the instance', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const flow = new Flow({} as never, { FACTOR: 3 });
    await expect(flow.run(event(-1), step)).rejects.toThrow('negative');
    expect(error).toHaveBeenCalledWith(BASE_WORKER_MESSAGES.workflow, { errorName: 'Error' });
    error.mockRestore();
  });
});

describe('assertFinalMembers', () => {
  class Owner {
    public constructor() {
      assertFinalMembers(this, Owner, ['entry']);
    }
    public entry(): string {
      return 'owner';
    }
  }

  it('accepts a subclass that only adds hooks, at any depth', () => {
    class Child extends Owner {
      public hook(): string {
        return 'hook';
      }
    }
    class Grandchild extends Child {}
    expect(new Grandchild().entry()).toBe('owner');
  });

  it('refuses a redeclared final member anywhere below the owner', () => {
    class Child extends Owner {}
    class Grandchild extends Child {
      public override entry(): string {
        return 'mine';
      }
    }
    expect(() => new Grandchild()).toThrow('Grandchild overrides entry(), which Owner owns (@final)');
  });
});
