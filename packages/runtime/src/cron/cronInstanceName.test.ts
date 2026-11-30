import { afterEach, describe, expect, it, vi } from 'vitest';
import { AbstractEntrypointWorker } from '../base/AbstractEntrypointWorker.ts';
import type { WorkerExecutionContext } from '../base/AbstractEntrypointWorker.ts';
import { assertCronInstanceName, CRON_TASKS_INSTANCE_NAME, MAX_CRON_INSTANCE_NAME_LENGTH } from './cronContract.ts';
import type { CronRunRequestBody } from './cronContract.ts';
import { dispatchCronToDurableObject } from './dispatchCronToDurableObject.ts';
import type { DurableObjectNamespaceLike } from './dispatchCronToDurableObject.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

function namespace(): DurableObjectNamespaceLike<string> & { names: string[] } {
  const names: string[] = [];
  return {
    names,
    idFromName: (name: string) => {
      names.push(name);
      return `id:${name}`;
    },
    get: () => ({ fetch: () => Promise.resolve(Response.json({ status: 'completed' })) }),
  };
}

function worker(ns: DurableObjectNamespaceLike<string>, name?: (tick: CronRunRequestBody) => string): AbstractEntrypointWorker {
  class Cron extends AbstractEntrypointWorker {
    protected async onRequest(): Promise<Response> {
      return new Response('ok');
    }
    protected override cronTasksNamespace(): DurableObjectNamespaceLike<string> {
      return ns;
    }
    protected override cronInstanceName(tick: CronRunRequestBody): string {
      return name === undefined ? super.cronInstanceName(tick) : name(tick);
    }
  }
  return new Cron();
}

async function tick(target: AbstractEntrypointWorker, cron: string): Promise<number> {
  const pending: Promise<unknown>[] = [];
  const ctx: WorkerExecutionContext = { waitUntil: (promise) => void pending.push(promise), passThroughOnException: vi.fn() };
  await target.scheduled({ cron, scheduledTime: 1, noRetry: (): void => {} }, {}, ctx);
  await Promise.all(pending);
  return pending.length;
}

describe('cronInstanceName', () => {
  it('defaults to the global instance, exactly as before', async () => {
    const ns = namespace();
    expect(await tick(worker(ns), '*/10 * * * *')).toBe(1);
    expect(ns.names).toEqual([CRON_TASKS_INSTANCE_NAME]);
  });

  it('lets a consumer pick one instance per schedule', async () => {
    const ns = namespace();
    const target = worker(ns, (t) => `cron:${t.cron}`);
    await tick(target, '*/5 * * * *');
    await tick(target, '0 3 * * *');
    expect(ns.names).toEqual(['cron:*/5 * * * *', 'cron:0 3 * * *']);
  });

  it.each([
    ['empty', ''],
    ['too long', 'x'.repeat(MAX_CRON_INSTANCE_NAME_LENGTH + 1)],
    ['control character', 'a\nb'],
    ['non-ASCII', 'cron:é'],
    ['NUL', 'a\0b'],
  ])('refuses a %s name: nothing is dispatched and the failure is reported, not thrown', async (_label, bad) => {
    const ns = namespace();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(
      await tick(
        worker(ns, () => bad),
        '* * * * *',
      ),
    ).toBe(0);
    expect(ns.names).toEqual([]);
    expect(error).toHaveBeenCalled();
  });

  it('refuses a name that is not a string', async () => {
    const ns = namespace();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(
      await tick(
        worker(ns, () => 5 as unknown as string),
        '* * * * *',
      ),
    ).toBe(0);
    expect(ns.names).toEqual([]);
  });
});

describe('assertCronInstanceName', () => {
  it('accepts 1 to 128 printable characters', () => {
    expect(assertCronInstanceName('a')).toBe('a');
    expect(assertCronInstanceName('x'.repeat(128))).toHaveLength(128);
    expect(assertCronInstanceName('cron:*/5 * * * *')).toBe('cron:*/5 * * * *');
  });

  it('throws a static TypeError otherwise', () => {
    expect(() => assertCronInstanceName('')).toThrow(TypeError);
    expect(() => assertCronInstanceName('x'.repeat(129))).toThrow('1 to 128 printable ASCII');
    expect(() => assertCronInstanceName('\u007F')).toThrow(TypeError);
  });
});

describe('dispatchCronToDurableObject with an invalid instanceName', () => {
  it('reports and answers failed without rejecting or reaching the namespace', async () => {
    const ns = namespace();
    const errors: string[] = [];
    const logger = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (m: string): void => void errors.push(m) };
    const result = await dispatchCronToDurableObject(ns, { cron: '* * * * *', scheduledTime: 1 }, { instanceName: '', logger });
    expect(result).toEqual({ outcome: 'failed', httpStatus: null });
    expect(ns.names).toEqual([]);
    expect(errors).toEqual(['The cron Durable Object instance name is invalid']);
  });
});
