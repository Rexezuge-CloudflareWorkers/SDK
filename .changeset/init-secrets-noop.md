---
'@rexezuge/tooling': patch
---

`init-secrets` treats a `wrangler.jsonc` that declares no `secrets_store_secrets` entries as a no-op instead of failing. A repo without Secrets Store bindings — including a fresh `create-worker` scaffold — can now finish `worker-cd.yml`, which runs the step unconditionally. Missing or malformed configs, bindings without a store or secret name, and unknown secret generators still fail.
