/**
 * Language-tag resolution and the persisted choice: the framework-free half of
 * `useSpaLanguage`, shared with `createSpaI18n` (`@rexezuge/web/i18n`) so the
 * hook and the i18n bootstrap can never disagree about which bundle a tag means.
 *
 * Canonicalization is `@rexezuge/shared`'s `canonicalizeLanguageTag`. There is no
 * local canonicalizer: the ten `i18n.ts` copies each carried one.
 */
import { canonicalizeLanguageTag } from '@rexezuge/shared';
import type { LanguageTag } from '@rexezuge/shared';

/**
 * The script a region implies when a tag names no script. Only the regions
 * whose script decides between two shipped bundles are listed: Traditional for
 * Taiwan, Hong Kong and Macau, Simplified for mainland China and Singapore.
 */
const IMPLIED_SCRIPT: Readonly<Record<string, string>> = { TW: 'hant', HK: 'hant', MO: 'hant', CN: 'hans', SG: 'hans' };

interface DescribedTag {
  tag: LanguageTag;
  key: string;
  primary: string;
  region: string | null;
  script: string | null;
}

function describeTag(tag: LanguageTag): DescribedTag {
  const key = canonicalizeLanguageTag(tag);
  const [primary = key, ...subtags] = key.split('-');
  const region = subtags.find((part) => part.length === 2 || /^\d{3}$/.test(part))?.toUpperCase() ?? null;
  const explicitScript = subtags.find((part) => part.length === 4)?.toLowerCase() ?? null;
  return { tag, key, primary, region, script: explicitScript ?? (region === null ? null : (IMPLIED_SCRIPT[region] ?? null)) };
}

/**
 * Resolves a tag against the supported list: an exact match wins, then the
 * same-language entry that shares the tag's region, then the one that shares
 * its script (stated, or implied by the region), then the first same-language
 * entry, then the fallback.
 *
 * The prefix step is why a browser reporting `en-US` does not defeat an
 * English-only app. The region and script steps are why `zh-Hant-TW` and
 * `zh-HK` land on a supported `zh-TW` instead of on whichever Chinese bundle is
 * listed first. Mail-Meow fixed that bug locally, and the kit had it too.
 */
function resolveLanguageTag(value: string | null | undefined, supported: readonly LanguageTag[], fallback: LanguageTag): LanguageTag {
  if (typeof value !== 'string' || value.trim() === '') {
    return fallback;
  }
  // The shared canonicalizer maps a degenerate tag to `en`, so the empty check
  // above has to happen first. Otherwise an empty stored value would silently
  // resolve to `en` instead of the caller's fallback.
  const wanted = describeTag(value);
  let best: LanguageTag | null = null;
  let bestScore = 0;
  for (const tag of supported) {
    const entry = describeTag(tag);
    if (entry.key === wanted.key) return entry.tag;
    if (entry.primary !== wanted.primary) continue;
    let score = 1;
    if (wanted.script !== null && entry.script === wanted.script) score = 2;
    if (wanted.region !== null && entry.region === wanted.region) score = 3;
    if (score <= bestScore) continue;
    best = entry.tag;
    bestScore = score;
  }
  return best ?? fallback;
}

function readStoredLanguage(storageKey: string): string | null {
  try {
    return globalThis.localStorage?.getItem(storageKey) ?? null;
  } catch {
    // Private-mode Safari and a blocked-storage context both throw. Detection
    // carries on without the stored value; the language still works.
    return null;
  }
}

function writeStoredLanguage(storageKey: string, language: LanguageTag): void {
  try {
    globalThis.localStorage?.setItem(storageKey, language);
  } catch {
    // Non-fatal: the selection still applies to this session, it just does not
    // survive a reload.
  }
}

function readNavigatorLanguage(): string | null {
  try {
    return globalThis.navigator?.language ?? null;
  } catch {
    return null;
  }
}

/**
 * The language to start in: `preferred` (the backend's), then the stored choice,
 * then the browser's, then the fallback. The first **present** source wins, so an
 * unsupported stored value falls to the fallback rather than to the browser. The
 * stored value is the reader's own choice.
 */
function detectLanguage(options: {
  supported: readonly LanguageTag[];
  fallback: LanguageTag;
  storageKey: string;
  preferred?: string | null;
}): LanguageTag {
  const source = [options.preferred, readStoredLanguage(options.storageKey), readNavigatorLanguage()].find(
    (value) => typeof value === 'string' && value.trim() !== '',
  );
  return resolveLanguageTag(source, options.supported, options.fallback);
}

export { detectLanguage, readNavigatorLanguage, readStoredLanguage, resolveLanguageTag, writeStoredLanguage };
