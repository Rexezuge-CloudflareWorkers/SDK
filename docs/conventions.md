# Family Conventions

The conventions every Rexezuge-CloudflareWorkers repo follows: the SDK itself, every consumer and every scaffolded repo.
They are short on purpose. Where a rule can be enforced it is (lint, the manifest, `rexezuge doctor`); this page records the ones
that are not, and the reason for the ones that are. A repo's `AGENTS.md` links here instead of restating them.

## New repos

A new family repo is created **only** with the scaffolder: `pnpm create @rexezuge/worker <dir> --features d1,web,background,backup-d1`. It writes the
canonical tree (manifest, catalog, presets, thin workflow callers, `AGENTS.md`) and its test suite proves the result: every supported feature combination
is scaffolded into a temporary directory and `rexezuge doctor` must score it 100, with no install. Do not start a repo by copying another one: a copy carries
that repo's drift, and the doctor score is the only thing that tells you. A feature the scaffolder does not offer is added to the scaffolder first (a template
and a row in the matrix test), then to repos.

## Commits

```
TYPE(scope): Title Case Description
```

- **TYPE** is one of `FEAT`, `FIX`, `REFACTOR`, `CHORE`, `DOCS`, `TEST`, `CI`, `STYLE`, `PERF`, in capitals.
- **scope** is optional and lower-case: the package or area (`tooling`, `cli`, `web`). Omit it for a change that spans the repo.
- The description is imperative and Title Case, with no trailing period: `FEAT(cli): Add Doctor And Sync Commands`.
- A **breaking change** adds `!` before the colon (`REFACTOR(http)!: Rename ToErrorResponse`) and a `BREAKING CHANGE:` paragraph in the body that says what to do instead.
  Breaking means a major version: see [Releasing](../AGENTS.md#releasing) and the compatibility rules in `AGENTS.md`.
- The body is optional. When present it is separated by a blank line and explains _why_; the diff already says _what_.
- One logical change per commit. A formatting-only change is its own `STYLE` commit, never folded into a feature.

## Branches

```
type/scope/short-desc
```

Lower-case, hyphenated, the type in the same vocabulary as commits but lower-case: `feat/cli/doctor-command`, `fix/web/current-user-5xx`,
`docs/conventions`. One branch per task. Work that builds on an unmerged branch is stacked on it rather than waiting for it.

Nobody pushes to `main`; it moves by pull request. A pull request that touches `packages/*` carries a changeset (see `AGENTS.md`).

## God files

A source file past **300 lines** is reported; past **400** it is critical. Split by responsibility (a rule module and its entrypoint, a
table and the code that reads it), not by arbitrary line count. `rexezuge god-files` runs the check; it is warn-only until a repo opts in
with `--fail-on-hard`.

- A repo may set `quality.godFiles` in `.rexezuge.jsonc` to **lower** the limits. The manifest validator refuses higher ones.
- Known offenders go in `scripts/god-files.allowlist.json` (a path or a `dir/` prefix) so the report names only what is new. The list shrinks; it does not grow: an entry may record the file's size (`{ "file", "lines" }`), a listed file that grows past it fails the check, and `rexezuge god-files --ratchet` only ever lowers the records.
- Generated files, test files, barrels and type-only modules are exempt, because they carry no logic to split.

## `null` and `undefined`

`null` means **absent**. `undefined` means **not supplied**. One convention, no exceptions.

| Position                                 | Convention                                                     |
| ---------------------------------------- | -------------------------------------------------------------- |
| Service, DAO and KV results              | `T \| null` for "no answer"                                    |
| Optional argument                        | `arg?: T`                                                      |
| Optional property on a _returned_ object | `prop?: T`, omitted rather than set to `undefined`             |
| **Never**                                | `T \| null \| undefined`, or `?:` combined with `\| undefined` |

Never compare a result against `undefined` to decide whether a row exists: `null` does not equal it, so the check silently reads as "always present".
Use truthiness or `== null`. The full rationale and the two documented exceptions are in [`AGENTS.md`](../AGENTS.md#null-and-undefined-load-bearing).

## UI copy

User-facing text lives in the app's locale catalogue, never inline in a component (`@rexezuge/web` components take labels as props).

- **Title Case** for anything that names a thing or an action: headings, page and dialog titles, buttons, menu items, tabs, table headers, form labels.
  `Sign In`, `Create Token`, `Connected Applications`. Short function words (`a`, `an`, `the`, `and`, `or`, `of`, `to`, `in`, `on`, `for`) stay lower-case unless first or last.
- **Sentence case** for anything that reads as a sentence: descriptions, helper and empty-state text, toasts, validation and error messages.
  `Sign in with Cloudflare Access to continue.` A sentence ends with a period; a label never does.
- Placeholders keep their `{{name}}` form identical across every locale; `rexezuge locales validate` checks key, placeholder and empty-value parity.
- Error messages say what happened and what to do next, and never quote a caught value.

## Where the rules live

| Rule                                            | Enforced by                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------ |
| Layers, `console`, `hono`/`chanfana`/`jose` use | `defineRepoLintConfig` and the manifest's `layers`                 |
| Presets, catalog, no vendored copies, workflows | `rexezuge doctor` (and `rexezuge sync --write` repairs most of it) |
| God-file limits, locale parity, migrations lock | `rexezuge god-files`, `locales validate`, `migrations verify`      |
| Commits, branches, `null`/`undefined`, UI copy  | review, and this page                                              |
