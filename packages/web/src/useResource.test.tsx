// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { NotFoundError, ServiceError } from '@rexezuge/errors';
import { useMutation, useResource } from './useResource.ts';

afterEach(cleanup);

/**
A promise you settle by hand.
*/
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void } {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useResource', () => {
  it('loads, reports loading, then ready with the data', async () => {
    const { result } = renderHook(() => useResource(async () => ['a'], []));
    expect(result.current.data).toBeNull();
    expect(result.current.error).toBeNull();
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.data).toEqual(['a']);
    expect(result.current.isLoading).toBe(false);
  });

  it('records a typed error instead of swallowing it, and normalizes a non-Error throw', async () => {
    const failing = renderHook(() =>
      useResource(async () => {
        throw new NotFoundError('gone');
      }, []),
    );
    await waitFor(() => expect(failing.result.current.status).toBe('error'));
    expect(failing.result.current.error).toBeInstanceOf(NotFoundError);
    expect((failing.result.current.error as ServiceError).status).toBe(404);

    const odd = renderHook(() =>
      useResource(async () => {
        // A non-Error throw, on purpose: the hook must normalize it.
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- the case under test
        throw 'a string';
      }, []),
    );
    await waitFor(() => expect(odd.result.current.status).toBe('error'));
    expect(odd.result.current.error).toBeInstanceOf(ServiceError);
  });

  it('aborts the previous run when deps change, and a stale response never lands', async () => {
    const runs: { signal: AbortSignal; gate: ReturnType<typeof deferred<string>> }[] = [];
    const { result, rerender } = renderHook(
      ({ id }: { id: string }) =>
        useResource(
          (signal) => {
            const gate = deferred<string>();
            runs.push({ signal, gate });
            return gate.promise;
          },
          [id],
        ),
      { initialProps: { id: 'one' } },
    );
    rerender({ id: 'two' });
    expect(runs).toHaveLength(2);
    expect(runs[0]?.signal.aborted).toBe(true);

    await act(async () => {
      runs[1]?.gate.resolve('second');
      runs[0]?.gate.resolve('first (stale)');
    });
    await waitFor(() => expect(result.current.data).toBe('second'));
    expect(result.current.status).toBe('ready');
  });

  it('ignores an abort rejection rather than reporting it', async () => {
    const { result, rerender } = renderHook(
      ({ id }: { id: number }) =>
        useResource(
          (signal) =>
            new Promise<number>((resolve, reject) => {
              signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
              if (id === 2) resolve(2);
            }),
          [id],
        ),
      { initialProps: { id: 1 } },
    );
    rerender({ id: 2 });
    await waitFor(() => expect(result.current.data).toBe(2));
    expect(result.current.error).toBeNull();
  });

  it('aborts on unmount', () => {
    let captured: AbortSignal | null = null;
    const { unmount } = renderHook(() =>
      useResource((signal) => {
        captured = signal;
        return new Promise<never>(() => {});
      }, []),
    );
    unmount();
    expect((captured as AbortSignal | null)?.aborted).toBe(true);
  });

  it('reloads, keeping the data meanwhile; clears it on error only when asked', async () => {
    let value = 1;
    let fail = false;
    const { result } = renderHook(() =>
      useResource(
        async () => {
          if (fail) throw new Error('boom');
          return value;
        },
        [],
        { keepDataOnError: true },
      ),
    );
    await waitFor(() => expect(result.current.data).toBe(1));
    value = 2;
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.data).toBe(2));
    fail = true;
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.data).toBe(2);

    const clearing = renderHook(() =>
      useResource(
        async () => {
          if (fail) throw new Error('boom');
          return 'x';
        },
        [],
        { keepDataOnError: false },
      ),
    );
    await waitFor(() => expect(clearing.result.current.status).toBe('error'));
    expect(clearing.result.current.data).toBeNull();
  });

  it('waits while disabled', async () => {
    const loader = vi.fn(async () => 'x');
    const { result, rerender } = renderHook(({ enabled }: { enabled: boolean }) => useResource(loader, [], { enabled }), {
      initialProps: { enabled: false },
    });
    expect(loader).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
    rerender({ enabled: true });
    await waitFor(() => expect(result.current.data).toBe('x'));
  });
});

describe('useMutation', () => {
  it('runs, tracks pending and success, and resolves the result', async () => {
    const gate = deferred<string>();
    const { result } = renderHook(() => useMutation(async (name: string) => gate.promise.then((v) => `${v}:${name}`)));
    let outcome: Promise<string> = Promise.resolve('');
    act(() => {
      outcome = result.current.mutateAsync('b');
    });
    expect(result.current.isPending).toBe(true);
    await act(async () => {
      gate.resolve('ok');
      await outcome;
    });
    await expect(outcome).resolves.toBe('ok:b');
    expect(result.current.status).toBe('success');
    expect(result.current.data).toBe('ok:b');
  });

  it('mutate records the failure without an unhandled rejection; mutateAsync rethrows it', async () => {
    const { result } = renderHook(() =>
      useMutation(async () => {
        throw new NotFoundError('gone');
      }),
    );
    act(() => result.current.mutate(undefined));
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.error).toBeInstanceOf(NotFoundError);
    await act(async () => {
      await expect(result.current.mutateAsync(undefined)).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  it('lets only the latest call own the state', async () => {
    const gates = [deferred<number>(), deferred<number>()];
    let call = 0;
    const { result } = renderHook(() => useMutation(async () => (gates[call++] as ReturnType<typeof deferred<number>>).promise));
    let first: Promise<number> = Promise.resolve(0);
    let second: Promise<number> = Promise.resolve(0);
    act(() => {
      first = result.current.mutateAsync(undefined);
      second = result.current.mutateAsync(undefined);
    });
    await act(async () => {
      gates[1]?.resolve(2);
      await second;
      gates[0]?.resolve(1);
      await first;
    });
    await expect(first).resolves.toBe(1);
    expect(result.current.data).toBe(2);
  });

  it('aborts on unmount and on reset, and reset returns to idle', async () => {
    const signals: AbortSignal[] = [];
    const { result, unmount } = renderHook(() =>
      useMutation((_input: undefined, signal) => {
        signals.push(signal);
        return new Promise<never>(() => {});
      }),
    );
    act(() => result.current.mutate(undefined));
    act(() => result.current.reset());
    expect(signals[0]?.aborted).toBe(true);
    expect(result.current.status).toBe('idle');
    act(() => result.current.mutate(undefined));
    unmount();
    expect(signals[1]?.aborted).toBe(true);
  });

  it('does not set state after unmount', async () => {
    const gate = deferred<string>();
    const { result, unmount } = renderHook(() => useMutation(async () => gate.promise));
    let outcome: Promise<string> = Promise.resolve('');
    act(() => {
      outcome = result.current.mutateAsync(undefined);
    });
    unmount();
    gate.resolve('late');
    await expect(outcome).resolves.toBe('late');
  });
});
