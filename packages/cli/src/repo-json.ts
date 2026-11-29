import type { Repo } from './repo.ts';

/**
 * The root package.json `scripts` block (empty when absent or unreadable).
 */
export function rootScripts(repo: Repo): Record<string, string | undefined> {
  const json = repo.packages.find((pkg) => pkg.path === 'package.json')?.json;
  const scripts = json?.['scripts'];
  return typeof scripts === 'object' && scripts !== null ? (scripts as Record<string, string | undefined>) : {};
}
