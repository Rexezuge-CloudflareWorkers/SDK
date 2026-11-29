import type { ViteUserConfig } from 'vitest/config';

/**
 * What a `plugins` option accepts: whatever a Vite `plugins` array does (a plugin, a nested array of them as
 * `@vitejs/plugin-react` and `@tailwindcss/vite` return, a promise, a falsy placeholder).
 *
 * Deliberately structural rather than Vite's own `PluginOption`: the app's `vite` and the `vite` that
 * `vitest` brings are separate installs more often than not, and their `Plugin` types are not assignable to
 * each other even at the same version ("Excessive stack depth comparing types"). The kit never inspects a plugin.
 */
export type PluginOption = object | false | null | undefined;

/**
 * Hand the plugins to Vite. One assertion, here, for the reason above.
 */
export function asVitePlugins(plugins: readonly PluginOption[]): NonNullable<ViteUserConfig['plugins']> {
  return [...plugins] as NonNullable<ViteUserConfig['plugins']>;
}
