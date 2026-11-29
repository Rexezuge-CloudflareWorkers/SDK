// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18next from 'i18next';
import { bundlesByTag, createSpaI18n } from './i18n.ts';

const en = { greeting: 'Hello', only: 'English only' };
const de = { greeting: 'Hallo' };
const zhTW = { greeting: '你好' };

beforeEach(() => {
  globalThis.localStorage?.clear();
});

describe('createSpaI18n', () => {
  it('initializes on the detected language with the kit defaults', async () => {
    globalThis.localStorage?.setItem('app-lng', 'de-AT');
    const spa = createSpaI18n({ supported: ['en', 'de'], fallback: 'en', resources: { en, de }, storageKey: 'app-lng' });
    await spa.ready;
    expect(spa.i18n.language).toBe('de');
    expect(spa.t('greeting')).toBe('Hallo');
    // Missing in `de`: the fallback answers.
    expect(spa.t('only')).toBe('English only');
    expect(spa.i18n.options.interpolation?.escapeValue).toBe(false);
    expect(spa.storageKey).toBe('app-lng');
    expect(Object.isFrozen(spa.supported)).toBe(true);
  });

  it('loads a lazy bundle once, even when asked twice at the same time', async () => {
    const loader = vi.fn(async () => ({ default: zhTW }));
    const spa = createSpaI18n({
      supported: ['en', 'zh-CN', 'zh-TW'],
      fallback: 'en',
      resources: { en, 'zh-CN': { greeting: '你好 (简)' } },
      loaders: { 'zh-TW': loader },
    });
    await spa.ready;
    await Promise.all([spa.load('zh-Hant-HK'), spa.load('zh-TW')]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(spa.i18n.language).toBe('zh-TW');
    expect(spa.t('greeting')).toBe('你好');
    await spa.load('zh-TW');
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('accepts a loader that resolves a plain bundle', async () => {
    const spa = createSpaI18n({ supported: ['en', 'de'], fallback: 'en', resources: { en }, loaders: { de: async () => de } });
    await spa.load('de');
    expect(spa.t('greeting')).toBe('Hallo');
  });

  it('starts loading a lazy initial language and survives its failure', async () => {
    globalThis.localStorage?.setItem('language', 'de');
    const failing = createSpaI18n({
      supported: ['en', 'de'],
      fallback: 'en',
      resources: { en },
      loaders: {
        de: async () => {
          throw new Error('404');
        },
      },
    });
    await expect(failing.ready).resolves.toBeUndefined();
    expect(failing.t('greeting')).toBe('Hello');
    await expect(failing.load('de')).rejects.toThrow('404');

    const working = createSpaI18n({
      supported: ['en', 'de'],
      fallback: 'en',
      resources: { en },
      loaders: { de: async () => ({ default: de }) },
    });
    await working.ready;
    expect(working.i18n.language).toBe('de');
  });

  it('normalizes and detects with the kit resolver', () => {
    const spa = createSpaI18n({ supported: ['en', 'zh-CN', 'zh-TW'], fallback: 'en', resources: { en, 'zh-CN': {}, 'zh-TW': zhTW } });
    expect(spa.normalize('zh-HK')).toBe('zh-TW');
    expect(spa.normalize('ja')).toBe('en');
    expect(spa.normalize(null)).toBe('en');
    expect(spa.detect('zh-Hans')).toBe('zh-CN');
  });

  it('reports language changes to subscribers until they unsubscribe', async () => {
    const spa = createSpaI18n({ supported: ['en', 'de'], fallback: 'en', resources: { en, de } });
    await spa.ready;
    const listener = vi.fn();
    const unsubscribe = spa.subscribe(listener);
    await spa.load('de');
    expect(listener).toHaveBeenCalledWith('de');
    unsubscribe();
    await spa.load('en');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('uses your instance, namespace and extra init options', async () => {
    const instance = i18next.createInstance();
    const spa = createSpaI18n({
      supported: ['en'],
      fallback: 'en',
      resources: { en: { default: { hi: 'Hi {{name}}' } } },
      namespace: 'app',
      instance,
      initOptions: { interpolation: { escapeValue: true } },
    });
    await spa.ready;
    expect(spa.i18n).toBe(instance);
    expect(spa.t('hi', { name: '<b>' })).toBe('Hi &lt;b&gt;');
  });

  it('refuses a language with no catalogue and a fallback that is not usable', () => {
    expect(() => createSpaI18n({ supported: ['en', 'de'], fallback: 'en', resources: { en } })).toThrow(/no catalogue .* for de/);
    expect(() => createSpaI18n({ supported: ['de'], fallback: 'en' as 'de', resources: { de } })).toThrow(/not in supported/);
    expect(() => createSpaI18n({ supported: ['en', 'de'], fallback: 'en', resources: { de }, loaders: { en: async () => en } })).toThrow(
      /must be in resources/,
    );
  });
});

describe('bundlesByTag', () => {
  it('keys an import.meta.glob result by tag', () => {
    const glob = {
      './locales/en/translation.json': 1,
      './locales/zh-TW/translation.json': 2,
      './locales/de.json': 3,
      'translation.json': 4,
    };
    expect(bundlesByTag(glob)).toEqual({ en: 1, 'zh-TW': 2, de: 3 });
    expect(bundlesByTag({ './locales/fr/common.json': 5 }, 'common.json')).toEqual({ fr: 5 });
  });
});
