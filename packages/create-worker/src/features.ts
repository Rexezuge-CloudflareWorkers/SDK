import type { FeatureFlags } from './render.ts';

export const KNOWN_FEATURES = ['d1', 'web', 'background', 'backup-d1'] as const;

/**
 * Parse `--features d1,web,background,backup-d1`. An unknown name is an error (a typo must not scaffold a
 * smaller repo than asked for), and `backup-d1` needs `d1`.
 */
export function parseFeatures(list: string | undefined): FeatureFlags {
  const names = (list ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  const unknown = names.filter((entry) => !(KNOWN_FEATURES as readonly string[]).includes(entry));
  if (unknown.length > 0) throw new Error(`unknown feature(s): ${unknown.join(', ')} (known: ${KNOWN_FEATURES.join(', ')})`);
  const on = new Set(names);
  if (on.has('backup-d1') && !on.has('d1')) throw new Error('feature backup-d1 needs d1');
  return { d1: on.has('d1'), web: on.has('web'), background: on.has('background'), backup: on.has('backup-d1') };
}
