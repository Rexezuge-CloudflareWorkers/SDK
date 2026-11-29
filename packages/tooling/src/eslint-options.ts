import type { LayerBan } from './eslint-boundaries.ts';
import type { FamilyManifest } from './manifest.ts';

/**
 * What `defineRepoLintConfig` accepts.
 */
export interface RepoLintConfigOptions {
  /**
   * The consuming repo's npm scope, e.g. `'@myapp'`. Every `no-restricted-imports`
   * pattern in the boundary rules is derived from it, so the same factory serves
   * all nine repos.
   */
  readonly scope?: string;
  /**
   * The family manifest. Omitted: `<tsconfigRootDir or cwd>/.rexezuge.jsonc` is
   * loaded when it exists. Pass `false` to ignore the file. A manifest supplies
   * `scope` (unless given here), replaces the canonical layer table with its own
   * `layers` (when it declares any), and names the http and browser directories
   * the strict rules exempt.
   */
  readonly manifest?: FamilyManifest | false;
  /**
   * Extra http-layer directories (may import `hono`/`chanfana`, hand-build the
   * error envelope), beside `apps/api` and the manifest's `http: true` layers.
   */
  readonly httpDirs?: readonly string[];
  /**
   * The workspace directories the legacy canonical layer table is scoped to, as
   * repo-relative globs. Only used when no manifest declares `layers`.
   *
   * @deprecated Declare `layers` in `.rexezuge.jsonc` instead: the canonical
   * table encodes consumer package names.
   */
  readonly projectDirs?: readonly string[];
  /**
   * Extra ignore globs, merged with the canonical set.
   */
  readonly extraIgnores?: readonly string[];
  /**
   * Where `projectService` resolves the tsconfig from. Defaults to the directory
   * ESLint is invoked in, which is the repo root in every CI job.
   */
  readonly tsconfigRootDir?: string;
  /**
   * Extra boundary layers, appended to the canonical table.
   *
   * The escape valve for a repo whose layout has a boundary the canonical table
   * does not name — AWS-AccessBridge's `apps/api/src/endpoints/**` rule ("route
   * classes must not import DAOs directly") and its `aws4fetch` ban are the shape.
   * Same {@link LayerBan} form, so `extraLayers` flows through the
   * `no-restricted-imports` and the `no-restricted-syntax` guard alike.
   */
  readonly extraLayers?: readonly LayerBan[];
}
