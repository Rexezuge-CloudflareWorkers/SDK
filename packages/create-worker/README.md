# `@rexezuge/create-worker`

Scaffold a Rexezuge-CloudflareWorkers repo: the canonical tree from RFC 0001 ("Canonical consumer repo"), wired to the kit, passing `rexezuge doctor` at 100%.

```bash
pnpm create @rexezuge/worker my-service --features d1,web,background,backup-d1
cd my-service
pnpm install
pnpm run checks
```

`pnpm create @rexezuge/worker` resolves to this package (`@rexezuge/create-worker`, bin `create-worker`). Flags only; there are no prompts.

| Flag                | Meaning                                                                             |
| ------------------- | ----------------------------------------------------------------------------------- |
| `--features <list>` | Comma-separated: `d1`, `web`, `background`, `backup-d1` (needs `d1`). Default none. |
| `--name <name>`     | Package name; defaults to the directory's name (lower-case letters, digits, `-`).   |
| `--scope <@scope>`  | npm scope of the workspace packages; defaults to `@<name>`.                         |
| `--author <text>`   | Copyright holder for the `LICENSE`; defaults to `The <Title> Authors`.              |
| `--no-doctor`       | Skip the conformance check after writing.                                           |

New family repos are created only this way (see [`docs/conventions.md`](../../docs/conventions.md#new-repos)). The test suite scaffolds all 12 supported feature combinations into a temporary directory and runs the doctor checks programmatically (no install); each must score 100 with no errors or warnings.

The target directory must not exist or must be empty. Exit 0 means the repo was written and doctor scored it 100; 1 otherwise.

## What you get

```
.rexezuge.jsonc                 manifest: features, layers, coverage floor (a ratchet: raise it as tests grow)
pnpm-workspace.yaml             catalog for every @rexezuge/* and toolchain dependency; no overrides
eslint.config.mjs  vitest.config.mts  tsconfig.json  package.json "prettier"     all presets
apps/api/                       createApiApp + accessAuth + registerContract(userContract), GET /user/me; wrangler.template.jsonc
apps/background/                CronTasksDurableObject + TaskRegistry                          (background)
apps/web/                       React 19 + Vite + Tailwind 4: createSpaI18n, useCurrentUser, createContractClient   (web)
functions/[[path]].ts           export { onRequest } from '@rexezuge/tooling/pages-proxy'      (web)
packages/contracts/             the endpoint definition both sides share
packages/domain/                services and DAOs
migrations/ + migrations.lock.json    the @rexezuge/identity migration, locked                   (d1)
test/unit, test/web             @rexezuge/testing: forged Access tokens, in-memory D1; contract client through jsdom
.github/workflows/*.yml         thin callers of the SDK reusable workflows (@v1)                (backup-d1 adds backup-d1.yml)
AGENTS.md, CLAUDE.md -> AGENTS.md    links the SDK conventions
LICENSE  .editorconfig  .nvmrc  .gitignore  .prettierignore
```

Identity is the family's `UserIdentityService` when `d1` is on (the verified address resolves to a stable `usr_` account key); without D1 the lower-cased address is the key.
The Workers types come from `@cloudflare/workers-types` and a hand-written `Env` in `apps/api/src/env.d.ts`, so the repo typechecks before `pnpm run typegen`.

## Templates

`templates/` ships with the package (`files`). Each file is rendered by token replacement only (no template engine):

- `{{name}}`, `{{scope}}`, `{{Title}}`, `{{year}}`, `{{author}}`. Any other `{{token}}` (the SPA's i18next `{{email}}`) is left as written.
- `{{#d1}} ... {{/d1}}` keeps its body when the feature is on, `{{^d1}} ... {{/d1}}` when off. Features: `d1`, `web`, `background`, `backup`. Tags alone on a line take the line with them.
- A trailing `.tpl` is stripped from the output name, so dotfiles and `.ts` sources are not linted, formatted or published as real files.

`templates/base` is always written; `web` and `background` are added with their feature. Generated files (`.rexezuge.jsonc`, the package.json files, `pnpm-workspace.yaml`, tsconfigs, the wrangler template, the migration and its lock, the workflow callers)
come from `src/configs.ts` and `@rexezuge/cli`, formatted the way Prettier would, so a fresh repo passes `format:check`.

## Extending

The generated repo is yours: it holds no reference to this package after the scaffold. To change what new repos start with, edit the templates here and keep the integration test
(`src/create-worker.test.ts`: scaffold into a temp dir, run `rexezuge doctor`) green for every feature combination.

## Verifying this package

```bash
pnpm --filter @rexezuge/create-worker build
pnpm --filter @rexezuge/create-worker typecheck
pnpm --filter @rexezuge/create-worker test:coverage
```
