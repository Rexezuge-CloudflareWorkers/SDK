import { useCallback, useEffect, useRef, useState } from 'react';
import type { DependencyList } from 'react';
import { ServiceError } from '@rexezuge/errors';

/**
 * `useResource` / `useMutation`: the two data hooks every SPA rebuilt.
 *
 * ## Provenance
 *
 * Mail-Meow's `hooks/useAsyncResource.ts`, written after two of its three data
 * hooks lost their failures: `useProcessing` swallowed the error and rendered
 * "no task runs yet", and the shell read a transient list failure as signed-out.
 * Every other repo still hand-rolls `useEffect` + `useState` + a `cancelled`
 * flag per view. What changed in the kit version:
 *
 * - **Aborted, not just ignored.** The loader gets an `AbortSignal`, aborted when
 *   the deps change, on `reload`, and on unmount, so a superseded request stops
 *   costing a Worker invocation. Hand it to `createApiClient`'s `signal` or to a
 *   contract call's options.
 * - **Stale-response guard.** Only the latest run may set state, so a slow first
 *   response cannot overwrite a fast second one. Mail-Meow's per-run `cancelled`
 *   flag did this, and the kit keeps it.
 * - **A typed error.** `error` is an `Error` (`createApiClient` rejects with a
 *   `ServiceError`, so `error.status` is there to narrow on). A non-`Error` throw
 *   is normalized through `ServiceError.from`, never stored raw as `unknown`.
 * - **`null`, not `undefined`, for absent** (the kit's null rule): `data` and
 *   `error` are `null` until there is one.
 * - Data is kept across a reload, so a refresh does not blank the view, and is
 *   cleared on an error only if you ask (`keepDataOnError: false`).
 *
 * Deliberately thin: no cache, no dedup across components, no retries. The RFC
 * keeps react-query out until a repo proves it needs it.
 */

type ResourceStatus = 'idle' | 'loading' | 'ready' | 'error';

interface ResourceState<T> {
  /**
  The last loaded value, or `null` before the first success.
  */
  data: T | null;
  /**
  The last failure, or `null`. Cleared by the next success.
  */
  error: Error | null;
  status: ResourceStatus;
  isLoading: boolean;
  /**
  Run the loader again (aborting a run in flight).
  */
  reload: () => void;
}

interface UseResourceOptions {
  /**
  Skip loading while `false` (a dependency not known yet). Defaults to `true`.
  */
  enabled?: boolean;
  /**
  Keep the last `data` when a later run fails. Defaults to `true`.
  */
  keepDataOnError?: boolean;
}

function toError(reason: unknown): Error {
  return reason instanceof Error ? reason : ServiceError.from(reason);
}

function isAbort(reason: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (reason instanceof Error && reason.name === 'AbortError');
}

/**
 * Load data for a view:
 *
 * ```ts
 * const items = useResource((signal) => api.listItems({ query: { cursor } }, { signal }), [cursor]);
 * ```
 *
 * `deps` works like an effect's: the loader re-runs when one changes. The loader
 * itself is read from the latest render, so it may close over anything.
 */
function useResource<T>(
  loader: (signal: AbortSignal) => Promise<T>,
  deps: DependencyList,
  { enabled = true, keepDataOnError = true }: Readonly<UseResourceOptions> = {},
): ResourceState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [status, setStatus] = useState<ResourceStatus>('idle');
  const [nonce, setNonce] = useState(0);
  const loaderRef = useRef(loader);
  const keepRef = useRef(keepDataOnError);
  useEffect(() => {
    loaderRef.current = loader;
    keepRef.current = keepDataOnError;
  });

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    // Set from a microtask, not synchronously in the effect body (an extra
    // render before the request even starts), exactly as Mail-Meow did.
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      setStatus('loading');
    });
    loaderRef
      .current(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(() => result);
        setError(null);
        setStatus('ready');
      })
      .catch((reason: unknown) => {
        // Superseded or unmounted: the newer run, or nobody, owns the state.
        if (isAbort(reason, controller.signal)) return;
        setError(toError(reason));
        if (!keepRef.current) setData(null);
        setStatus('error');
      });
    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `deps` is the caller's dependency list, by design
  }, [...deps, enabled, nonce]);

  const reload = useCallback(() => {
    setNonce((current) => current + 1);
  }, []);

  return { data, error, status, isLoading: status === 'loading', reload };
}

type MutationStatus = 'idle' | 'pending' | 'success' | 'error';

interface MutationState<I, R> {
  /**
  Run it, and reject with the failure. For a caller that awaits the result.
  */
  mutateAsync: (input: I) => Promise<R>;
  /**
  Run it, fire-and-forget: the failure goes to `error`, never to an unhandled rejection.
  */
  mutate: (input: I) => void;
  /**
  The latest run's result, or `null`.
  */
  data: R | null;
  error: Error | null;
  status: MutationStatus;
  isPending: boolean;
  /**
  Back to `idle`, aborting a run in flight.
  */
  reset: () => void;
}

/**
 * A write from an event handler:
 *
 * ```ts
 * const rename = useMutation((input: { id: string; name: string }, signal) =>
 *   api.renameItem({ params: { id: input.id }, body: { name: input.name } }, { signal }),
 * );
 * <Button loading={rename.isPending} onClick={() => rename.mutate({ id, name })}>Save</Button>
 * ```
 *
 * The latest call owns the state, and an earlier one still resolves its own
 * promise. Unmounting aborts the call in flight and stops every state update.
 */
function useMutation<I, R>(fn: (input: I, signal: AbortSignal) => Promise<R>): MutationState<I, R> {
  const [data, setData] = useState<R | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [status, setStatus] = useState<MutationStatus>('idle');
  const fnRef = useRef(fn);
  const currentRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    fnRef.current = fn;
  });
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      currentRef.current?.abort();
    };
  }, []);

  const mutateAsync = useCallback(async (input: I): Promise<R> => {
    const controller = new AbortController();
    currentRef.current = controller;
    const owns = (): boolean => mountedRef.current && currentRef.current === controller;
    setStatus('pending');
    setError(null);
    try {
      const result = await fnRef.current(input, controller.signal);
      if (owns()) {
        setData(() => result);
        setStatus('success');
      }
      return result;
    } catch (reason: unknown) {
      const failure = toError(reason);
      if (owns()) {
        setError(failure);
        setStatus('error');
      }
      throw failure;
    }
  }, []);

  const mutate = useCallback(
    (input: I): void => {
      mutateAsync(input).catch(() => {
        // Recorded in `error` by mutateAsync; nothing to rethrow to.
      });
    },
    [mutateAsync],
  );

  const reset = useCallback(() => {
    currentRef.current?.abort();
    currentRef.current = null;
    setData(null);
    setError(null);
    setStatus('idle');
  }, []);

  return { mutateAsync, mutate, data, error, status, isPending: status === 'pending', reset };
}

export { useMutation, useResource };
export type { MutationState, MutationStatus, ResourceState, ResourceStatus, UseResourceOptions };
