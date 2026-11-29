# {{name}}

A Cloudflare Workers service on the Rexezuge family stack, scaffolded with `pnpm create @rexezuge/worker`.

```bash
pnpm install
pnpm run checks
pnpm exec rexezuge doctor
```

Endpoints are defined once in `packages/contracts` and served by `apps/api`. See `AGENTS.md` for the layout and rules.
