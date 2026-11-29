import { describe, expect, it } from 'vitest';
import { DurableObject, RpcTarget, WorkflowEntrypoint } from './cloudflare-workers.ts';

describe('cloudflare:workers mock', () => {
  it('stores ctx and env on a Durable Object so a lifecycle can be driven by hand', () => {
    class Counter extends DurableObject<{ n: number }> {
      read(): { id: string; n: number } {
        return { id: this.ctx.id.toString(), n: this.env.n };
      }
    }
    expect(new Counter({ id: { toString: () => 'do-1' } }, { n: 3 }).read()).toEqual({ id: 'do-1', n: 3 });
  });

  it('provides an empty RpcTarget so `class extends RpcTarget` evaluates', () => {
    class Fs extends RpcTarget {}
    expect(new Fs()).toBeInstanceOf(RpcTarget);
  });

  it('gives WorkflowEntrypoint ctx, env and a no-op run', async () => {
    const waited: Promise<unknown>[] = [];
    class Flow extends WorkflowEntrypoint<{ k: string }> {
      key(): string {
        this.ctx.waitUntil(Promise.resolve());
        return this.env.k;
      }
    }
    const flow = new Flow({ waitUntil: (promise) => waited.push(promise) }, { k: 'v' });
    expect(flow.key()).toBe('v');
    expect(waited).toHaveLength(1);
    await expect(flow.run({}, {})).resolves.toBeUndefined();
  });
});
