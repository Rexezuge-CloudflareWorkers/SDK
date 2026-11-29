// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { DEFAULT_LANGUAGE_STORAGE_KEY, useSpaLanguage } from './useSpaLanguage.ts';
import type { LanguageRuntime } from './useSpaLanguage.ts';
import { detectLanguage } from './language.ts';

const SUPPORTED = ['en', 'de', 'fr'] as const;

/**
A runtime whose loads can be made to fail, and that records what it loaded.
*/
function fakeRuntime(failing: ReadonlySet<string> = new Set()): LanguageRuntime & {
  loaded: string[];
  emit: (tag: string) => void;
} {
  const listeners = new Set<(tag: string) => void>();
  const loaded: string[] = [];
  return {
    loaded,
    load: vi.fn(async (tag: string) => {
      if (failing.has(tag)) throw new Error('bundle 404');
      loaded.push(tag);
    }),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit(tag) {
      for (const listener of listeners) listener(tag);
    },
  };
}

beforeEach(() => {
  globalThis.localStorage?.clear();
});

afterEach(cleanup);

describe('useSpaLanguage with a runtime', () => {
  it('loads the detected language and reports ready', async () => {
    globalThis.localStorage?.setItem(DEFAULT_LANGUAGE_STORAGE_KEY, 'de');
    const runtime = fakeRuntime();
    const { result } = renderHook(() => useSpaLanguage({ supported: SUPPORTED, runtime }));
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(runtime.loaded).toEqual(['de']);
  });

  it('reports error when the initial bundle fails', async () => {
    const runtime = fakeRuntime(new Set(['en']));
    const { result } = renderHook(() => useSpaLanguage({ supported: SUPPORTED, runtime }));
    await waitFor(() => expect(result.current.status).toBe('error'));
  });

  it('changeLanguage loads, persists, commits and stores, with pending in between', async () => {
    const runtime = fakeRuntime();
    let release: () => void = () => {};
    const persist = vi.fn(
      async () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const { result } = renderHook(() => useSpaLanguage({ supported: SUPPORTED, runtime, persist }));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    let outcome: Promise<boolean> = Promise.resolve(false);
    act(() => {
      outcome = result.current.changeLanguage('fr-CA');
    });
    await waitFor(() => expect(persist).toHaveBeenCalledWith('fr'));
    expect(result.current.pending).toBe(true);
    // A second change while one is in flight is refused, not queued.
    await expect(result.current.changeLanguage('de')).resolves.toBe(false);

    await act(async () => {
      release();
      await outcome;
    });
    await expect(outcome).resolves.toBe(true);
    expect(result.current.language).toBe('fr');
    expect(result.current.status).toBe('ready');
    expect(result.current.pending).toBe(false);
    expect(globalThis.localStorage?.getItem(DEFAULT_LANGUAGE_STORAGE_KEY)).toBe('fr');
    expect(document.documentElement.lang).toBe('fr');
    // The load effect did not load `fr` a second time.
    expect(runtime.loaded).toEqual(['en', 'fr']);
  });

  it('keeps the previous language and restores its bundle when persisting fails', async () => {
    const runtime = fakeRuntime();
    const persist = vi.fn(async () => {
      throw new Error('PUT /user/me failed');
    });
    const { result } = renderHook(() => useSpaLanguage({ supported: SUPPORTED, runtime, persist }));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    let outcome = true;
    await act(async () => {
      outcome = await result.current.changeLanguage('de');
    });
    expect(outcome).toBe(false);
    expect(result.current.language).toBe('en');
    expect(result.current.status).toBe('ready');
    expect(runtime.loaded).toEqual(['en', 'de', 'en']);
    expect(globalThis.localStorage?.getItem(DEFAULT_LANGUAGE_STORAGE_KEY)).toBeNull();
  });

  it('reports error when neither the new bundle nor a restore works', async () => {
    const runtime = fakeRuntime(new Set(['de']));
    const { result } = renderHook(() => useSpaLanguage({ supported: SUPPORTED, runtime }));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    let outcome = true;
    await act(async () => {
      outcome = await result.current.changeLanguage('de');
    });
    expect(outcome).toBe(false);
    expect(result.current.language).toBe('en');
    // The restore was not needed (the runtime never switched), so the old one stands.
    expect(result.current.status).toBe('ready');

    const broken = fakeRuntime(new Set(['de']));
    const failingRestore = {
      ...broken,
      load: vi.fn(async (tag: string) => (tag === 'en' && broken.loaded.length > 0 ? Promise.reject(new Error('x')) : broken.load(tag))),
    };
    const persist = vi.fn(async () => {
      throw new Error('save failed');
    });
    const second = renderHook(() => useSpaLanguage({ supported: SUPPORTED, runtime: failingRestore, persist }));
    await waitFor(() => expect(second.result.current.status).toBe('ready'));
    await act(async () => {
      await second.result.current.changeLanguage('fr');
    });
    expect(second.result.current.status).toBe('error');
  });

  it('follows a change made outside the hook through subscribe', async () => {
    const runtime = fakeRuntime();
    const { result } = renderHook(() => useSpaLanguage({ supported: SUPPORTED, runtime }));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    act(() => {
      runtime.emit('de-AT');
    });
    expect(result.current.language).toBe('de');
    expect(result.current.status).toBe('ready');
  });

  it('loads the backend preference when it arrives, and setLanguage loads too', async () => {
    const runtime = fakeRuntime();
    const { result, rerender } = renderHook(
      ({ preferred }: { preferred: string | null }) => useSpaLanguage({ supported: SUPPORTED, runtime, preferred }),
      {
        initialProps: { preferred: null as string | null },
      },
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));
    rerender({ preferred: 'fr' });
    await waitFor(() => expect(runtime.loaded).toContain('fr'));
    act(() => {
      result.current.setLanguage('de');
    });
    await waitFor(() => expect(runtime.loaded).toContain('de'));
    // `loaded` is pushed when `load` is called, before its promise resolves and React commits `ready`:
    // asserting the status straight after that signal raced the commit under CPU load.
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.language).toBe('de');
  });

  it('without a runtime, changeLanguage persists and is always ready', async () => {
    const persist = vi.fn(async () => {});
    const { result } = renderHook(() => useSpaLanguage({ supported: SUPPORTED, persist }));
    expect(result.current.status).toBe('ready');
    await act(async () => {
      await result.current.changeLanguage('de');
    });
    expect(persist).toHaveBeenCalledWith('de');
    expect(result.current.language).toBe('de');
  });
});

describe('detectLanguage', () => {
  it('takes the first present source: preferred, stored, then the browser', () => {
    expect(detectLanguage({ preferred: 'fr', supported: SUPPORTED, fallback: 'en', storageKey: 'k' })).toBe('fr');
    globalThis.localStorage?.setItem('k', 'ja');
    // A stored value nothing supports falls to the fallback, not to the browser.
    expect(detectLanguage({ supported: SUPPORTED, fallback: 'de', storageKey: 'k' })).toBe('de');
    // A blank preference is not present; jsdom's browser reports `en-US`.
    expect(detectLanguage({ preferred: '  ', supported: SUPPORTED, fallback: 'de', storageKey: 'other' })).toBe('en');
  });
});
