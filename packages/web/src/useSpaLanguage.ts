import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LanguageTag } from '@rexezuge/shared';
import { detectLanguage, resolveLanguageTag, writeStoredLanguage } from './language.ts';

/**
 * The language the SPA is rendering, and the setter that changes it.
 *
 * ## Provenance
 *
 * `hooks/useSpaLanguage.ts` in **Agent-Router**, **AWS-AccessBridge**,
 * **Durable-DAV**, **Durable-DAV-Router**, **Edge-Git**, **Edge-Sonic**,
 * **Mail-Meow** and **Mail-Otter**. The eight copies agree on the detection
 * precedence (backend `preferredLanguage` > `localStorage` > `navigator.language`
 * > fallback, first *present* source wins) and on `<html lang>` sync.
 *
 * ## The adoption gap this closes
 *
 * The first kit version left bundle loading, the backend write and the
 * `languageStatus`/`languagePending` pair to the app, to keep i18next out of the
 * hook. That is why none of the eight adopted it: those three things are most of
 * every copy, so adopting the kit hook meant keeping the copy *and* the hook.
 * They come in now through two structural ports. The hook still imports no i18n
 * library:
 *
 * - **`runtime`** ({@link LanguageRuntime}): `load(tag)` loads the bundle and
 *   switches the i18n instance, and the optional `subscribe(listener)` reports a
 *   language change made elsewhere (i18next's `languageChanged`). `createSpaI18n`
 *   from `@rexezuge/web/i18n` returns an object that satisfies it.
 * - **`persist`**: the authoritative save (`PUT /user/me`), awaited after the
 *   bundle loaded.
 *
 * With them the hook reports `status` (`loading` until the bundle for the
 * current tag is in, `error` if it failed) and `pending` (a change is in
 * flight), and `changeLanguage` is the one-call manual flow every copy
 * hand-rolled. Strings stay the app's: a failure is a `false` from
 * `changeLanguage` and `status: 'error'`, never a notice text.
 *
 * Without a runtime the hook behaves exactly as before: `status` is always
 * `ready`, and `setLanguage` is synchronous.
 */

/**
The tags offered when a caller does not say. English-only is the safe default.
*/
const DEFAULT_SUPPORTED_LANGUAGES: readonly LanguageTag[] = ['en'];

/**
The tag used when nothing supported can be resolved.
*/
const DEFAULT_FALLBACK_LANGUAGE: LanguageTag = 'en';

/**
The `localStorage` key used when a caller does not say.
*/
const DEFAULT_LANGUAGE_STORAGE_KEY = 'language';

/**
 * The port to the app's i18n instance. Structural: `createSpaI18n` satisfies it,
 * and so does any object with these members.
 */
interface LanguageRuntime {
  /**
  Make `tag` the rendered language, loading its bundle first if needed.
  */
  load(tag: LanguageTag): Promise<void>;
  /**
  Report a language change made outside the hook. Returns the unsubscribe.
  */
  subscribe?(listener: (tag: string) => void): () => void;
}

/**
`loading` until the current tag's bundle is in; `error` when loading or saving failed.
*/
type LanguageStatus = 'loading' | 'ready' | 'error';

interface UseSpaLanguageOptions {
  /**
   * The backend-authoritative preference (a user's `preferredLanguage`), or
   * `null`/`undefined` while the profile is not known. Adopted when it changes.
   */
  preferred?: string | null;
  /**
  The tags the app ships bundles for. Memoize it: it is a dependency.
  */
  supported?: readonly LanguageTag[];
  /**
  The `localStorage` key the choice is persisted under.
  */
  storageKey?: string;
  /**
  The tag used when nothing supported resolves. Defaults to `en`.
  */
  fallbackLanguage?: LanguageTag;
  /**
  Loads bundles and switches the i18n instance. Keep it stable (a module constant).
  */
  runtime?: LanguageRuntime;
  /**
  Saves an explicit choice to the backend. Awaited by `changeLanguage`.
  */
  persist?: (tag: LanguageTag) => Promise<void>;
}

interface UseSpaLanguageResult {
  /**
  The tag currently in effect — a member of `supported`.
  */
  language: LanguageTag;
  /**
   * Switches the language immediately: resolves the tag, persists it locally, and
   * syncs `<html lang>`. An unsupported tag resolves to the fallback rather than
   * being ignored, so a mistake is visible instead of silent. With a `runtime`,
   * the bundle loads afterwards and `status` follows it. It never calls `persist`.
   */
  setLanguage: (tag: string) => void;
  /**
   * The manual-change flow: load the bundle, `persist`, then commit the tag and
   * store it locally. Resolves `true` on success and `false` on failure (or when
   * a change is already in flight). On failure the previous language is kept and
   * reloaded. Show your own notice on `false`.
   */
  changeLanguage: (tag: string) => Promise<boolean>;
  /**
  The tags offered, as resolved — render this list in a selector.
  */
  supported: readonly LanguageTag[];
  status: LanguageStatus;
  /**
  A `changeLanguage` call is in flight. Disable the selector on it.
  */
  pending: boolean;
}

function useSpaLanguage({
  preferred,
  supported = DEFAULT_SUPPORTED_LANGUAGES,
  storageKey = DEFAULT_LANGUAGE_STORAGE_KEY,
  fallbackLanguage = DEFAULT_FALLBACK_LANGUAGE,
  runtime,
  persist,
}: Readonly<UseSpaLanguageOptions> = {}): UseSpaLanguageResult {
  // Serialized so an inline `supported` array literal does not change identity
  // on every render and re-run the effects below. Tags never contain spaces.
  const supportedKey = supported.join(' ');
  const supportedLanguages = useMemo<readonly LanguageTag[]>(() => (supportedKey === '' ? [] : supportedKey.split(' ')), [supportedKey]);

  const [language, setLanguageState] = useState<LanguageTag>(() =>
    // The backend value is undefined on a first paint and arrives later, which
    // is what the adoption below is for.
    detectLanguage({ preferred, supported: supportedLanguages, fallback: fallbackLanguage, storageKey }),
  );
  const [status, setStatus] = useState<LanguageStatus>(runtime === undefined ? 'ready' : 'loading');
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  // The tag whose bundle the runtime last loaded, so the load effect does not
  // re-load what `changeLanguage` already did.
  const loadedRef = useRef<LanguageTag | null>(null);

  // Adopt the backend preference once it is known. `preferred` is the
  // authoritative source, so it overrides a value detection picked earlier —
  // which is also what makes a returning user land on the language they chose
  // on another device. Adjusted during render (React's derive-from-props
  // pattern), so it adopts in the render the value arrives in. A change in
  // flight wins over a profile that arrives while it runs.
  const [prevPreferred, setPrevPreferred] = useState<string | null | undefined>(preferred);
  if (preferred !== prevPreferred) {
    setPrevPreferred(preferred);
    if (!pending && preferred !== undefined && preferred !== null && preferred.trim() !== '') {
      const next = resolveLanguageTag(preferred, supportedLanguages, fallbackLanguage);
      if (next !== language) {
        setLanguageState(next);
      }
    }
  }

  // Load the bundle for whatever the current tag is, however it got there.
  useEffect(() => {
    if (runtime === undefined || pendingRef.current || loadedRef.current === language) return;
    let cancelled = false;
    setStatus('loading');
    runtime
      .load(language)
      .then(() => {
        if (cancelled) return;
        loadedRef.current = language;
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [runtime, language]);

  // Follow a change made outside the hook (another component, i18next itself).
  useEffect(() => {
    if (runtime?.subscribe === undefined) return;
    return runtime.subscribe((tag) => {
      const next = resolveLanguageTag(tag, supportedLanguages, fallbackLanguage);
      loadedRef.current = next;
      setLanguageState(next);
      setStatus('ready');
    });
  }, [runtime, supportedLanguages, fallbackLanguage]);

  // `<html lang>` drives hyphenation, font choice and screen-reader
  // pronunciation, so it has to follow the tag even when the change came from
  // detection rather than from `setLanguage`.
  useEffect(() => {
    try {
      document.documentElement.lang = language;
    } catch {
      // No DOM: server rendering, or a worker-ish test environment.
    }
  }, [language]);

  const setLanguage = useCallback(
    (tag: string) => {
      const next = resolveLanguageTag(tag, supportedLanguages, fallbackLanguage);
      setLanguageState((current) => (current === next ? current : next));
      // Persisted only on an explicit choice. Writing on mount would turn "the
      // browser happened to report `de`" into a stored preference, which is a
      // different claim.
      writeStoredLanguage(storageKey, next);
    },
    [supportedLanguages, fallbackLanguage, storageKey],
  );

  const changeLanguage = useCallback(
    async (tag: string): Promise<boolean> => {
      if (pendingRef.current) return false;
      const next = resolveLanguageTag(tag, supportedLanguages, fallbackLanguage);
      const previous = language;
      pendingRef.current = true;
      setPending(true);
      setStatus('loading');
      try {
        if (runtime !== undefined) {
          await runtime.load(next);
          loadedRef.current = next;
        }
        await persist?.(next);
        writeStoredLanguage(storageKey, next);
        setLanguageState(next);
        setStatus('ready');
        return true;
      } catch {
        // Keep the language the reader still has, and put its bundle back if the
        // runtime already switched. `error` only sticks when that fails too:
        // otherwise the reader has a working language and an enabled selector.
        let restored = true;
        if (runtime !== undefined && loadedRef.current !== previous) {
          loadedRef.current = previous;
          restored = await runtime
            .load(previous)
            .then(() => true)
            .catch(() => false);
        }
        setStatus(restored ? 'ready' : 'error');
        return false;
      } finally {
        pendingRef.current = false;
        setPending(false);
      }
    },
    [supportedLanguages, fallbackLanguage, storageKey, language, runtime, persist],
  );

  return { language, setLanguage, changeLanguage, supported: supportedLanguages, status, pending };
}

export { DEFAULT_FALLBACK_LANGUAGE, DEFAULT_LANGUAGE_STORAGE_KEY, DEFAULT_SUPPORTED_LANGUAGES, useSpaLanguage };
export { resolveLanguageTag } from './language.ts';
export type { LanguageRuntime, LanguageStatus, UseSpaLanguageOptions, UseSpaLanguageResult };

export { canonicalizeLanguageTag, type LanguageTag } from '@rexezuge/shared';
