import { describe, expect, it, vi } from 'vitest';
import type { Logger } from '../logger.ts';
import { EmailEventsDispatcher, WORKFLOW_INSTANCE_ID_MAX_LENGTH } from './EmailEventsDispatcher.ts';
import type { QueueMessageLike, WorkflowBindingLike, WorkflowCreateOptionsLike } from './EmailEventsDispatcher.ts';

interface Body {
  to: string;
}

type TrackedMessage = QueueMessageLike<Body> & { acked: number; retried: number };

function message(id: string): TrackedMessage {
  const tracked: TrackedMessage = {
    id,
    body: { to: `${id}@example.com` },
    acked: 0,
    retried: 0,
    ack: () => void (tracked.acked += 1),
    retry: () => void (tracked.retried += 1),
  };
  return tracked;
}

function batch(...ids: string[]): { queue: string; messages: TrackedMessage[] } {
  return { queue: 'email-events', messages: ids.map(message) };
}

const ctx = { waitUntil: (): void => undefined, passThroughOnException: (): void => undefined };

function silent(): Logger & { lines: string[] } {
  const lines: string[] = [];
  const push = (...args: unknown[]): void => void lines.push(String(args[0]));
  return { lines, debug: push, info: push, warn: push, error: push };
}

class Dispatcher extends EmailEventsDispatcher<Body> {
  public readonly log = silent();
  public constructor(private readonly binding: WorkflowBindingLike<Body>) {
    super();
  }
  protected workflowFor(): WorkflowBindingLike<Body> {
    return this.binding;
  }
  protected override logger(): Logger {
    return this.log;
  }
}

describe('EmailEventsDispatcher', () => {
  it('creates one batch with deterministic, bounded instance ids and acks every message', async () => {
    const created: WorkflowCreateOptionsLike<Body>[][] = [];
    const binding: WorkflowBindingLike<Body> = {
      create: vi.fn(),
      createBatch: async (inputs) => void created.push(inputs),
    };
    const input = batch('m1', 'm2');
    await new Dispatcher(binding).queue(input, {}, ctx);
    const [first] = created;
    expect(first).toHaveLength(2);
    expect(first?.[0]?.params).toEqual({ to: 'm1@example.com' });
    expect(first?.[0]?.id).toMatch(/^emw_[0-9a-f]{60}$/);
    expect(first?.[0]?.id).toHaveLength(WORKFLOW_INSTANCE_ID_MAX_LENGTH);
    expect(input.messages.map((m) => m.acked)).toEqual([1, 1]);

    // Same queue + message id → same instance id, so a redelivery cannot double-start.
    const again: WorkflowCreateOptionsLike<Body>[][] = [];
    await new Dispatcher({ create: vi.fn(), createBatch: async (inputs) => void again.push(inputs) }).queue(batch('m1'), {}, ctx);
    expect(again[0]?.[0]?.id).toBe(first?.[0]?.id);
  });

  it('falls back per message: acks created and duplicate instances, retries the rest', async () => {
    const binding: WorkflowBindingLike<Body> = {
      createBatch: () => Promise.reject(new Error('batch down')),
      create: async (options) => {
        const to = options?.params?.to ?? '';
        if (to.startsWith('dup')) throw new Error('Workflow instance emw_x already exists');
        if (to.startsWith('missing')) throw new Error('queue does not exist');
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- a non-Error rejection is the case under test
        if (to.startsWith('odd')) throw 'string failure';
      },
    };
    const input = batch('ok', 'dup', 'missing', 'odd');
    const dispatcher = new Dispatcher(binding);
    await dispatcher.queue(input, {}, ctx);
    expect(input.messages.map((m) => [m.acked, m.retried])).toEqual([
      [1, 0],
      [1, 0],
      [0, 1],
      [0, 1],
    ]);
    expect(dispatcher.log.lines).toContain('Batch workflow dispatch failed; falling back to per-message dispatch');
    expect(dispatcher.log.lines.join('\n')).not.toContain('does not exist');
  });

  it('uses per-message create when the binding has no createBatch', async () => {
    const create = vi.fn(async () => {});
    const input = batch('a');
    await new Dispatcher({ create }).queue(input, {}, ctx);
    expect(create).toHaveBeenCalledTimes(1);
    expect(input.messages[0]?.acked).toBe(1);
  });

  it('honours a custom prefix and params mapping', async () => {
    class Custom extends Dispatcher {
      protected override instanceIdPrefix(): string {
        return 'mail-';
      }
      protected override paramsFor(m: QueueMessageLike<Body>): Body {
        return { to: m.body.to.toUpperCase() };
      }
    }
    const create = vi.fn(async (_options?: WorkflowCreateOptionsLike<Body>) => {});
    await new Custom({ create }).queue(batch('a'), {}, ctx);
    const options = create.mock.calls[0]?.[0];
    expect(options?.id).toMatch(/^mail-[0-9a-f]{59}$/);
    expect(options?.params).toEqual({ to: 'A@EXAMPLE.COM' });
  });

  it('rethrows an unhandled failure and reports only the static message', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    class Broken extends EmailEventsDispatcher<Body> {
      protected workflowFor(): WorkflowBindingLike<Body> {
        throw new Error('secret binding detail');
      }
    }
    await expect(new Broken().queue(batch('a'), {}, ctx)).rejects.toThrow('secret binding detail');
    expect(error).toHaveBeenCalledWith('Unhandled error in queue():');
    error.mockRestore();
  });

  it('defaults to the runtime logger', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    class Plain extends EmailEventsDispatcher<Body> {
      protected workflowFor(): WorkflowBindingLike<Body> {
        return { create: async () => {}, createBatch: () => Promise.reject(new Error('x')) };
      }
    }
    await new Plain().queue(batch('a'), {}, ctx);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('refuses a subclass that overrides the @final dispatch', () => {
    class Hijack extends Dispatcher {
      protected override async onQueue(): Promise<void> {}
    }
    expect(() => new Hijack({ create: vi.fn() })).toThrow(/overrides onQueue\(\)/);
  });
});
