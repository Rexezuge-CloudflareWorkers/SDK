import { readFileSync } from 'node:fs';

/**
 * This CLI's own version, which is the SDK version it knows (the packages release in lockstep).
 * Read from the package's `package.json` beside `dist/` (or `src/`), so it is offline and cannot drift.
 */
export const CLI_VERSION: string = (() => {
  const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
  return (JSON.parse(raw) as { version: string }).version;
})();

/**
 * `[major, minor, patch]` of the first semver in a range or version (`^1.12.0` is `[1, 12, 0]`), or null.
 */
export function parseVersion(spec: string): [number, number, number] | null {
  const match = /(\d{1,9})\.(\d{1,9})\.(\d{1,9})/.exec(spec);
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])];
}

/**
 * Whether `a` is at least `b` on major.minor (patch releases never matter to "is the repo current").
 */
export function atLeastMinor(a: readonly number[], b: readonly number[]): boolean {
  return a[0] === b[0] ? (a[1] ?? 0) >= (b[1] ?? 0) : (a[0] ?? 0) > (b[0] ?? 0);
}

/**
 * The packages this SDK publishes, which is what `sync` may write a catalog entry for: it knows their version
 * (the CLI's own, since they release in lockstep). Any other `@rexezuge/*` name is unknown here and left alone.
 */
export const KIT_PACKAGES: ReadonlySet<string> = new Set(
  [
    'errors',
    'runtime',
    'shared',
    'i18n',
    'd1',
    'identity',
    'web',
    'http',
    'contracts',
    'tooling',
    'testing',
    'cli',
    'create-worker',
  ].map((name) => `@rexezuge/${name}`),
);
