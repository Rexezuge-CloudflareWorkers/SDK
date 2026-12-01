import { describe, expect, it, vi } from 'vitest';
import { AbstractDurableObjectWorker } from './AbstractDurableObjectWorker.ts';
import { AbstractEntrypointWorker } from './AbstractEntrypointWorker.ts';
import { AbstractQueueWorker } from './AbstractQueueWorker.ts';
import { AbstractWorkflowWorker } from './AbstractWorkflowWorker.ts';
import { AbstractScheduledTask } from '../scheduled/index.ts';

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

/**
Constructor arguments the platform would pass; the mock ignores them.
*/
const platformArgs = [{}, {}] as never as [never, never];

describe('@final entries of the 1.x bases are refused at construction', () => {
  it('AbstractEntrypointWorker: fetch and scheduled', () => {
    class Fetches extends AbstractEntrypointWorker {
      protected onRequest(): Promise<Response> {
        return Promise.resolve(new Response('ok'));
      }
      public override fetch(): Promise<Response> {
        return Promise.resolve(new Response('mine'));
      }
    }
    class Schedules extends AbstractEntrypointWorker {
      protected onRequest(): Promise<Response> {
        return Promise.resolve(new Response('ok'));
      }
      public override scheduled(): Promise<void> {
        return Promise.resolve();
      }
    }
    expect(() => new Fetches()).toThrow('Fetches overrides fetch(), which AbstractEntrypointWorker owns (@final)');
    expect(() => new Schedules()).toThrow('Schedules overrides scheduled(), which AbstractEntrypointWorker owns (@final)');
  });

  it('AbstractDurableObjectWorker: fetch', () => {
    class Fetches extends AbstractDurableObjectWorker {
      protected onRequest(): Promise<Response> {
        return Promise.resolve(new Response('ok'));
      }
      public override fetch(): Promise<Response> {
        return Promise.resolve(new Response('mine'));
      }
    }
    expect(() => new Fetches(...platformArgs)).toThrow('Fetches overrides fetch(), which AbstractDurableObjectWorker owns (@final)');
  });

  it('AbstractQueueWorker: queue', () => {
    class Queues extends AbstractQueueWorker {
      protected onQueue(): Promise<void> {
        return Promise.resolve();
      }
      public override queue(): Promise<void> {
        return Promise.resolve();
      }
    }
    expect(() => new Queues()).toThrow('Queues overrides queue(), which AbstractQueueWorker owns (@final)');
  });

  it('AbstractWorkflowWorker: run', () => {
    class Runs extends AbstractWorkflowWorker {
      protected onWorkflow(): Promise<unknown> {
        return Promise.resolve(null);
      }
      public override run(): Promise<unknown> {
        return Promise.resolve(null);
      }
    }
    expect(() => new Runs(...platformArgs)).toThrow('Runs overrides run(), which AbstractWorkflowWorker owns (@final)');
  });

  it('AbstractScheduledTask: handle, even from a grandchild', () => {
    class Task extends AbstractScheduledTask {
      protected handleScheduledTask(): Promise<undefined> {
        return Promise.resolve(undefined);
      }
    }
    class Handles extends Task {
      public override handle(): Promise<void> {
        return Promise.resolve();
      }
    }
    expect(() => new Task()).not.toThrow();
    expect(() => new Handles()).toThrow('Handles overrides handle(), which AbstractScheduledTask owns (@final)');
  });

  it('still accepts a subclass that only implements the hooks', () => {
    class Worker extends AbstractEntrypointWorker {
      protected onRequest(): Promise<Response> {
        return Promise.resolve(new Response('ok'));
      }
    }
    class Queue extends AbstractQueueWorker {
      protected onQueue(): Promise<void> {
        return Promise.resolve();
      }
    }
    expect(() => new Worker()).not.toThrow();
    expect(() => new Queue()).not.toThrow();
  });
});
