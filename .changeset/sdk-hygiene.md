---
'@rexezuge/http': minor
'@rexezuge/runtime': minor
'@rexezuge/tooling': patch
'@rexezuge/d1': patch
'@rexezuge/errors': patch
'@rexezuge/i18n': patch
'@rexezuge/identity': patch
'@rexezuge/shared': patch
'@rexezuge/web': patch
---

SDK hygiene (RFC 0001, Phase 0).

**`@rexezuge/http` and `@rexezuge/runtime`: a `/testing` subpath.** The test seams
`resetRateLimitForTests` and `getRateLimitBucketCountForTests` (http), and
`resetBreakerForTests` and `resetLogLevelForTests` (runtime), are exported from
`@rexezuge/http/testing` and `@rexezuge/runtime/testing`. The root-barrel names
still work, but they are `@deprecated` and will be **removed in 2.0**. To migrate:

```ts
import { resetRateLimitForTests } from '@rexezuge/http/testing';
import { resetBreakerForTests, resetLogLevelForTests } from '@rexezuge/runtime/testing';
```

**`@rexezuge/http`: `hono` and `chanfana` are optional peer dependencies.** The
package never imported either, because its context types are structural. It
used to list both as hard dependencies, so every consumer got a second, pinned
copy. Now the app supplies its own. `jose` is the only third-party runtime
dependency.

**`@rexezuge/tooling`: the `backup-main.yml` template is complete again.** It
had been truncated after the secrets check. The Azure DevOps and GitLab mirror
jobs are restored and hardened:

- `if`/`else` instead of `A && B || C`
- secrets passed through `env`, never interpolated into the script
- the SSH key written with `printf '%s\n'` into a file `install -m 600` creates
- `StrictHostKeyChecking accept-new` instead of `no`

The README now lists `upstream-sync.yml` and no longer mentions a nonexistent
`backup/retention.ts`.

**Every package: coverage floors.** Each package has a `vitest.config.mts` and a
`test:coverage` script. Its thresholds are the coverage measured today, rounded
down. Nothing in the published `dist` changes for d1, errors, i18n, identity,
shared or web.
