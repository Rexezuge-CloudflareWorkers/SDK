# AGENTS.md

`{{name}}` is a Rexezuge-CloudflareWorkers family repo (pnpm workspace, Node 24). It owns its domain code; everything else
comes from `@rexezuge/*`. The conventions every family repo follows (commits, branches, god-file limits, `null` vs
`undefined`, UI copy casing) are in
[`docs/conventions.md` of the SDK](https://github.com/Rexezuge-CloudflareWorkers/SDK/blob/main/docs/conventions.md); the
design rules behind the kit are in its [design charter](https://github.com/Rexezuge-CloudflareWorkers/SDK/blob/main/docs/design-charter.md).

## Commands

- `pnpm install`, then `pnpm run checks` (typecheck, lint, test, format).
- `pnpm exec rexezuge doctor` scores this repo against the family conventions and must stay at 100%;
  `pnpm exec rexezuge sync --write` repairs what it can.
- `pnpm run lint` and `pnpm run format` repair in place; `lint:check` and `format:check` are the gates.
- `pnpm run typegen` regenerates the Workers types from the wrangler template.

## Layout

- `.rexezuge.jsonc` is the manifest: features, import layers, coverage floor. The lint, test and CI tooling read it.
- `apps/api` is the entry worker: `createApiApp` plus routes registered from `packages/contracts`. Entry and routes only.
{{#background}}
- `apps/background` holds the Durable Objects: `CronTasksDurableObject` plus a `TaskRegistry`.
{{/background}}
{{#web}}
- `apps/web` is the React SPA (`@rexezuge/web`); `functions/[[path]].ts` is the Pages proxy to the API worker.
{{/web}}
- `packages/contracts` is the endpoint definitions both sides share. `packages/domain` is the services and data access.
{{#d1}}
- `migrations/` plus `migrations.lock.json`: `pnpm exec rexezuge migrations verify` is the gate, `migrations lock` records new files.
{{/d1}}

## Rules

- No vendored copies of kit code: import it. Config files stay presets (`defineRepoLintConfig`, the Vitest factories, the tsconfig and Prettier presets).
- `@rexezuge/*` versions live in the pnpm `catalog:` only; no `overrides` pins.
- No `console` outside `apps/web`: use `createLogger`. No `hono`/`chanfana` outside the API layer.
- Workflows are callers of the SDK's reusable workflows; do not copy pipelines into this repo.
