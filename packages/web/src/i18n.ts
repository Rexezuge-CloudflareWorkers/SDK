/**
 * `@rexezuge/web/i18n`: the SPA's i18next bootstrap.
 *
 * ## Provenance
 *
 * `apps/web/src/i18n.ts` in **Agent-Router**, **AWS-AccessBridge**,
 * **ChordDHT-Tracker**, **Durable-DAV**, **Durable-DAV-Router**, **Edge-Git**,
 * **Edge-Sonic**, **Mail-Meow**, **Mail-Otter** and **Pigeongram**. Ten copies of
 * the same 100 lines, each with its own tag canonicalizer. Three of them collapsed
 * a Traditional Chinese browser onto Simplified, and Mail-Meow alone had fixed it.
 * What they shared, and what is now one function:
 *
 * - `SUPPORTED_LANGUAGES` / `normalizeLanguage` / `detectInitialLanguage`. These
 *   are the kit's `resolveLanguageTag` over `@rexezuge/shared`'s
 *   `canonicalizeLanguageTag`, with the same precedence as `useSpaLanguage`
 *   (stored > browser > fallback). The canonicalizer is not re-implemented here.
 * - The bundle strategies. Pigeongram loads all bundles **eagerly**
 *   (`import.meta.glob(..., { eager: true })`) and Mail-Meow loads them **lazily**
 *   (`import.meta.glob(...)`). The first goes in `resources`, the second in
 *   `loaders`, and both can be mixed.
 * - `loadLanguage`, as `load(tag)`: fetch the bundle once (concurrent calls share
 *   one request), add it, switch.
 * - The init options every copy used: `fallbackLng`, `supportedLngs`,
 *   `defaultNS: 'translation'`, `escapeValue: false` (React escapes) and
 *   `returnEmptyString: false`.
 *
 * ## Why a subpath
 *
 * `i18next` and `react-i18next` are **optional peers**, imported by this module
 * and nowhere else in the package, and the root barrel does not re-export it.
 * Components still take every label as a prop (glyph in, string out). This is the
 * app's catalogue bootstrap, not a component dependency.
 *
 * ## Closed / open
 *
 * Closed: a supported language without a catalogue (no resource, no loader), or a
 * fallback that is not supported or not eager, throws at creation. Pigeongram's
 * `validate:locales` enforced this at CI time, so a language can never be offered
 * empty. Tag resolution is the kit's. A loader failure rejects `load` and is never
 * logged here.
 *
 * Open: `resources`/`loaders`, `storageKey`, `namespace`, your own `instance`,
 * and `initOptions` for any other i18next option. The returned object satisfies
 * `useSpaLanguage`'s `LanguageRuntime` port: pass it as `runtime`.
 */
import i18next from 'i18next';
import type { i18n as I18nInstance, InitOptions, TFunction } from 'i18next';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { initReactI18next, useTranslation } from 'react-i18next';
import { CurrentUserGate } from './CurrentUserGate.tsx';
import type { CurrentUserGateLabels, CurrentUserGateProps } from './CurrentUserGate.tsx';
import { CURRENT_USER_GATE_STRINGS, currentUserGateLabels } from './currentUserGateStrings.ts';
import type { GateLocale } from './currentUserGateStrings.ts';
import type { LanguageTag } from '@rexezuge/shared';
import { detectLanguage, resolveLanguageTag } from './language.ts';

/**
One language's strings, as the JSON catalogue file holds them.
*/
type TranslationBundle = Record<string, unknown>;

/**
A lazy bundle: what `import.meta.glob` hands back (a module) or a plain bundle.
*/
type BundleLoader = () => Promise<TranslationBundle | { default: TranslationBundle }>;

interface CreateSpaI18nOptions<T extends LanguageTag> {
  /**
  The tags the app offers, in selector order.
  */
  supported: readonly T[];
  /**
  The language of last resort. Must be supported and present in `resources`.
  */
  fallback: T;
  /**
  Bundles available at startup, by tag (a bundle, or an eager glob module). Must include `fallback`.
  */
  resources: Partial<Record<T, TranslationBundle | { default: TranslationBundle }>>;
  /**
  Bundles fetched on first use, by tag. A tag in both uses the eager bundle.
  */
  loaders?: Partial<Record<T, BundleLoader>>;
  /**
  The `localStorage` key the choice is read from. Use the same key in `useSpaLanguage`.
  */
  storageKey?: string;
  /**
  The i18next namespace. Defaults to `translation`.
  */
  namespace?: string;
  /**
  Your own i18next instance. Defaults to a fresh `i18next.createInstance()`.
  */
  instance?: I18nInstance;
  /**
  Any other i18next option. The language, fallback, supported list and resources are the kit's.
  */
  initOptions?: Omit<InitOptions, 'resources' | 'lng' | 'fallbackLng' | 'supportedLngs'>;
}

interface SpaI18n<T extends LanguageTag> {
  /**
  The initialized instance, also registered with react-i18next for `useTranslation`.
  */
  i18n: I18nInstance;
  /**
  `t` bound to the instance, for modules that translate outside React.
  */
  t: TFunction;
  supported: readonly T[];
  fallback: T;
  storageKey: string;
  /**
  Resolves once init is done and the initial language's bundle is in (or failed).
  */
  ready: Promise<void>;
  /**
  A tag resolved onto a supported language (`zh-Hant-TW` → `zh-TW`, `ja` → fallback).
  */
  normalize(tag: string | null | undefined): T;
  /**
  The language to start in: `preferred`, then stored, then the browser's, then the fallback.
  */
  detect(preferred?: string | null): T;
  /**
  Load `tag`'s bundle if needed and switch to it. Rejects if the loader fails.
  */
  load(tag: LanguageTag): Promise<void>;
  /**
  Calls `listener` on every language change. Returns the unsubscribe.
  */
  subscribe(listener: (tag: string) => void): () => void;
}

const DEFAULT_NAMESPACE = 'translation';
const DEFAULT_STORAGE_KEY = 'language';

function unwrap(loaded: TranslationBundle | { default: TranslationBundle }): TranslationBundle {
  const module = loaded as { default?: unknown };
  return typeof module.default === 'object' && module.default !== null ? (module.default as TranslationBundle) : loaded;
}

/**
 * Re-keys an `import.meta.glob` result by tag. A file named `fileName`
 * (`translation.json`) takes its directory's name (`./locales/de/translation.json`
 * becomes `de`). Any other `.json` file takes its own stem (`./locales/de.json`
 * becomes `de`). Works for both an eager glob (modules) and a lazy one (loaders).
 */
function bundlesByTag<V>(modules: Readonly<Record<string, V>>, fileName = 'translation.json'): Record<string, V> {
  const byTag: Record<string, V> = {};
  for (const [path, value] of Object.entries(modules)) {
    const segments = path.split('/');
    const file = segments.at(-1) ?? '';
    const tag = file === fileName ? (segments.at(-2) ?? '') : file.replace(/\.json$/, '');
    if (tag !== '' && tag !== '.') byTag[tag] = value;
  }
  return byTag;
}

function validate<T extends LanguageTag>(options: CreateSpaI18nOptions<T>): void {
  if (!options.supported.includes(options.fallback)) {
    throw new TypeError(`createSpaI18n: fallback "${options.fallback}" is not in supported`);
  }
  if (options.resources[options.fallback] === undefined) {
    throw new TypeError(`createSpaI18n: the fallback "${options.fallback}" bundle must be in resources`);
  }
  const empty = options.supported.filter((tag) => options.resources[tag] === undefined && options.loaders?.[tag] === undefined);
  if (empty.length > 0) {
    throw new TypeError(`createSpaI18n: no catalogue (resource or loader) for ${empty.join(', ')}`);
  }
}

/**
 * Create and initialize the SPA's i18n instance. Call it once, at module level:
 *
 * ```ts
 * // apps/web/src/i18n.ts
 * import { createSpaI18n } from '@rexezuge/web/i18n';
 * import en from './locales/en/translation.json';
 *
 * export const spaI18n = createSpaI18n({
 *   supported: ['en', 'de', 'zh-CN', 'zh-TW'],
 *   fallback: 'en',
 *   resources: { en },
 *   loaders: bundlesByTag(import.meta.glob<{ default: Record<string, unknown> }>('./locales/*\/translation.json')),
 *   storageKey: 'my-app-lng',
 * });
 * export const { t } = spaI18n;
 * ```
 */
function createSpaI18n<const T extends LanguageTag>(options: CreateSpaI18nOptions<T>): SpaI18n<T> {
  validate(options);
  const namespace = options.namespace ?? DEFAULT_NAMESPACE;
  const storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
  const supported = Object.freeze([...options.supported]);
  const fallback = options.fallback;
  const instance = options.instance ?? i18next.createInstance();
  const inFlight = new Map<string, Promise<void>>();

  const normalize = (tag: string | null | undefined): T => resolveLanguageTag(tag, supported, fallback) as T;
  const detect = (preferred?: string | null): T => detectLanguage({ preferred, supported, fallback, storageKey }) as T;

  const resources: Record<string, Record<string, TranslationBundle>> = {};
  for (const tag of supported) {
    const bundle = options.resources[tag];
    if (bundle !== undefined) resources[tag] = { [namespace]: unwrap(bundle) };
  }

  async function ensureBundle(tag: T): Promise<void> {
    if (instance.hasResourceBundle(tag, namespace)) return;
    const existing = inFlight.get(tag);
    if (existing !== undefined) return existing;
    const loader = options.loaders?.[tag] as BundleLoader;
    const loading = loader().then((loaded) => {
      instance.addResourceBundle(tag, namespace, unwrap(loaded), true, true);
    });
    inFlight.set(tag, loading);
    try {
      await loading;
    } finally {
      inFlight.delete(tag);
    }
  }

  async function load(tag: LanguageTag): Promise<void> {
    const resolved = normalize(tag);
    await ensureBundle(resolved);
    await instance.changeLanguage(resolved);
  }

  const initial = detect();
  instance.use(initReactI18next);
  const ready = instance
    .init({
      defaultNS: namespace,
      ns: [namespace],
      interpolation: { escapeValue: false },
      returnEmptyString: false,
      ...options.initOptions,
      resources,
      lng: initial,
      fallbackLng: fallback,
      supportedLngs: [...supported],
    })
    .then(() => load(initial))
    // A failed initial bundle leaves the fallback rendering; `useSpaLanguage`
    // retries it and reports `status: 'error'` if it fails again.
    .catch(() => {});

  return {
    i18n: instance,
    t: instance.t.bind(instance),
    supported,
    fallback,
    storageKey,
    ready,
    normalize,
    detect,
    load,
    subscribe(listener) {
      instance.on('languageChanged', listener);
      return () => {
        instance.off('languageChanged', listener);
      };
    },
  };
}

/**
 * The gate's kit-owned labels in the language i18next is currently using; re-renders on a language change. An app
 * that already runs `createSpaI18n` adds no locale keys for the session gate.
 */
function useCurrentUserGateLabels(): Readonly<CurrentUserGateLabels> {
  const { i18n } = useTranslation();
  return currentUserGateLabels(i18n.resolvedLanguage ?? i18n.language);
}

/**
 * `CurrentUserGate` with the kit's own localized labels:
 *
 * ```tsx
 * const me = useCurrentUser<Me>(client);
 * return <LocalizedCurrentUserGate state={me}>{(user) => <Shell user={user} />}</LocalizedCurrentUserGate>;
 * ```
 *
 * `labels` may override any subset (an app that rewords the retry button); the rest stay the kit's.
 */
function LocalizedCurrentUserGate<TUser>({
  labels,
  ...props
}: Omit<CurrentUserGateProps<TUser>, 'labels'> & { labels?: Partial<CurrentUserGateLabels> }): ReactElement {
  const kit = useCurrentUserGateLabels();
  return createElement(CurrentUserGate<TUser>, { ...props, labels: { ...kit, ...labels } });
}

export {
  bundlesByTag,
  createSpaI18n,
  CURRENT_USER_GATE_STRINGS,
  currentUserGateLabels,
  LocalizedCurrentUserGate,
  useCurrentUserGateLabels,
};
export type { BundleLoader, CreateSpaI18nOptions, GateLocale, SpaI18n, TranslationBundle };
