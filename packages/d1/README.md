# @rexezuge/d1

D1 retry engine, error classifier, `BaseDAO` (+ `EncryptedDAO`, `BackgroundTaskRunDAO`), D1 Sessions bookmarks, SQL splitter, and AES-GCM envelope.

Depends on `@rexezuge/errors` (failures surface as `DatabaseError` with the classifier's verdict in `retryable`) and `@rexezuge/shared` (base64 for the crypto envelope).

```bash
pnpm add @rexezuge/d1
```

---

## 1. Retry engine

One engine, one schedule — the seven consumer repos each spelled this differently, and divergent schedules were the drift:

```ts
import { D1_RETRY_DEFAULTS, executeWithRetry } from '@rexezuge/d1';

const row = await executeWithRetry((db) => db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first(), {
  maxRetries: D1_RETRY_DEFAULTS.maxRetries, // 3, exponential backoff from 100ms via backoffMs()
});
```

Both D1 failure shapes are handled: a resolved `success: false` result and a thrown transport error are classified from the message the same way (`isD1ErrorRetryable` / `RETRYABLE_PATTERNS` / `NON_RETRYABLE_PATTERNS`). `BaseDAO` is the intended caller; call it directly only for statements outside a DAO.

## 2. `BaseDAO` and types

```ts
import { BaseDAO, assertSqlIdentifier } from '@rexezuge/d1';

class UserDAO extends BaseDAO {
  public getById(id: string) {
    return this.first('SELECT * FROM users WHERE id = ?', [id]);
  }
}
```

Generic helpers every DAO inherits: `findRowById<T>(table, id, { idColumn?, columns? })` (metered, `T | null`) and `deleteRowsOlderThan(table, timeColumn, cutoff, limit, { idColumn?, extraCondition? })` — one bounded `DELETE … WHERE id IN (SELECT … LIMIT ?)` batch, which is also a runtime `PruningTarget` in one line. The static `BaseDAO.deleteOlderThan(db, …)` stays for callers outside a DAO.

`BaseDAO` wraps every statement in the retry engine. `D1Queryable` / `D1PreparedStatement` / `D1Result` are structural types, so fakes, Miniflare, and real D1 bindings all satisfy them. `assertSqlIdentifier` guards the one thing bindings cannot parameterize — table/column names.

## 3. SQL splitting and schema errors

```ts
import { executableStatements, isMissingSchemaError, splitSql } from '@rexezuge/d1';

const statements = executableStatements(migrationSql); // trigger-aware; comments/stripped, one batch per file
try {
  await dao.get(normalized);
} catch (error: unknown) {
  if (isMissingSchemaError(error)) return null; // migration hasn't run — the only safe fall-through
  throw error; // every other failure is an outage, never a silent null
}
```

`splitSql` / `isExecutable` power both migrations and `@rexezuge/tooling`'s integration-migration test helper, so a kit migration and a test suite can never disagree about where one statement ends.

## 4. AES-GCM secrets

```ts
import { decryptSecret, encryptSecret } from '@rexezuge/d1';

const { ciphertext, iv } = await encryptSecret(clientSecret, env.BACKUP_ENCRYPTION_KEY); // store the pair
const cleartext = await decryptSecret({ ciphertext, iv }, env.BACKUP_ENCRYPTION_KEY);
```

Key material is base64 of exactly 32 bytes; a missing or wrong-sized key throws `AesGcmKeyError` rather than storing the secret in the clear. The IV is random per call — reusing one under a key destroys GCM's guarantees, which is why it is returned alongside the ciphertext instead of being internal.

### Salted HKDF variant

```ts
import { decryptSecretSalted, encryptSecretSalted } from '@rexezuge/d1';

const INFO = 'mail-otter-email-action-v1'; // part of the stored format; name the purpose
const { ciphertext, iv, salt } = await encryptSecretSalted(payload, env.AES_ENCRYPTION_KEY_SECRET, { info: INFO }); // store the triple
const cleartext = await decryptSecretSalted({ ciphertext, iv, salt }, env.AES_ENCRYPTION_KEY_SECRET, { info: INFO });
```

For columns that keep a per-row salt (`payload_salt`): the key is HKDF-SHA-256 over the 32-byte master key, the row's random 16-byte salt and your `info` string, then AES-256-GCM with a random 12-byte IV. It is byte-compatible with Mail-Bee's and Mail-Otter's `EmailActionDAO` envelope (`mail-otter-email-action-v1`), pinned by a fixture those repos' code produced, so their stored rows open unchanged and their local `aes-gcm.ts` can be deleted. `info` is required and non-empty (domain separation between columns under one master key); the salt and IV cannot be supplied. It fails closed with `AesGcmKeyError` on a missing, non-base64 or non-32-byte key, a wrong key or `info`, tampered ciphertext, or a malformed salt/IV; the messages are fixed strings and never echo key, salt, IV, `info` or ciphertext.

## 5. `EncryptedDAO`

A DAO whose rows hold AES-GCM envelopes. The key is a constructor **port** — one base64 key, or keys in preference order for rotation — resolved by the composition root, never read from `env` inside the DAO:

```ts
class ConnectedApplicationDAO extends EncryptedDAO {
  public async save(id: string, credentials: Credentials) {
    const { ciphertext, iv } = await this.sealJson(credentials); // always under keys[0]
    await this.run('UPDATE apps SET encrypted_credentials = ?, credentials_iv = ? WHERE id = ?', [ciphertext, iv, id]);
  }
  public async load(row: Row) {
    return this.openJson<Credentials>({ ciphertext: row.encrypted_credentials, iv: row.credentials_iv }); // tries each key, fails closed
  }
}
new ConnectedApplicationDAO(env.DB, [env.MASTER_KEY, env.PREVIOUS_MASTER_KEY], meter);
```

`this.masterKey` (the write key) stays readable for subclasses that call `encryptSecret` themselves. An empty key list throws `AesGcmKeyError` at construction.

### A key that is only available asynchronously (a Secrets Store binding)

Pass a function instead of the keys. It may return a key, a list, or a promise of either (`EncryptionKeyProvider`):

```ts
new ConnectedApplicationDAO(env.DB, async () => [await env.MASTER_KEY.get(), await env.PREVIOUS_MASTER_KEY.get()], meter);
```

It is called lazily (nothing runs at construction), **once per instance**: the first `seal`/`open` resolves it, concurrent first callers share the one call, and the result is cached. An empty list, a non-string key, or a provider that throws fails that call closed with an `AesGcmKeyError` (a static message, never the provider's text) and is **not** cached, so the next call asks again. The sync form works exactly as before. `this.masterKey` / `this.encryptionKeys` are plain getters and throw until a provider has resolved: a subclass that needs them early should `await this.resolveKeys()`.

### Without extending it: `createColumnCipher`

A DAO that cannot extend `EncryptedDAO` (its own base class, a plain service) uses the same cipher by composition. `EncryptedDAO` is built on it, so the stored format is identical:

```ts
import { createColumnCipher } from '@rexezuge/d1';

const cipher = createColumnCipher({ keys: async () => [await env.MASTER_KEY.get(), await env.PREVIOUS_MASTER_KEY.get()] });
const { ciphertext, iv } = await cipher.seal('secret'); // under keys[0]; also sealJson
const plain = await cipher.open({ ciphertext, iv }); // tries each key, fails closed; also openJson
```

`keys` takes exactly what `EncryptedDAO` takes (a key, a list, or a sync/async provider resolved once, a failure not cached). `info` is optional: absent gives the plain `{ ciphertext, iv }` envelope; a non-empty `info` gives the salted HKDF envelope `{ ciphertext, iv, salt }` (Mail-Bee / Mail-Otter), domain-separated by that string. `cipher.resolveKeys()` and `cipher.keys` mirror `resolveKeys()` / `encryptionKeys`.

## 6. `BackgroundTaskRunDAO`

The `background_task_runs` table, implementing `@rexezuge/runtime`'s `TaskRunRecorder` (`startRun` / `succeedRun` / `failRun` / `skipRun`) and `PruningTarget` (`deleteOlderThan`) **structurally** — `d1` does not depend on `runtime`:

```ts
const runs = new BackgroundTaskRunDAO(env.DB, meter, { clock, ids }); // Clock / IdGenerator ports from @rexezuge/shared
class RefreshTask extends AbstractScheduledTask<Env> {
  protected createRunRecorder() {
    return runs;
  }
}
await runs.listRuns({ taskType: 'refresh', limit: 25, cursor }); // keyset-paginated, newest first
```

`partial_success` is derived from `itemsFailed > 0`; a skip reason is a summary; the prune never deletes a `running` row. Ship the table with `BACKGROUND_TASK_RUNS_SCHEMA` (idempotent DDL; `BACKGROUND_TASK_RUNS_MIGRATION` is the `{ name, sql }` form). A table that predates `application_id` applies `BACKGROUND_TASK_RUNS_ADD_APPLICATION_ID` once.

## 7. D1 Sessions bookmarks

Framework-free primitives for the `x-d1-bookmark` round-trip (`@rexezuge/http` owns the middleware form):

```ts
import { openSession, readBookmark, withBookmark } from '@rexezuge/d1';

const session = openSession(env.DB, readBookmark(request)); // bookmark, else 'first-primary'
const response = await app.fetch(request, { ...env, DB: session }, ctx);
return withBookmark(response, session); // stamps the header + Access-Control-Expose-Headers; copies immutable responses
```

## Extending

| Owned by the kit                                                                       | Yours                                                                                               |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Retry schedule, error normalisation, per-statement metering, identifier allow-listing  | Your SQL in `BaseDAO` subclasses; the `billedRowsForTable` port                                     |
| Cipher, IV policy, write-under-first-key, fail-closed decrypt (`EncryptedDAO`)         | Where the keys come from (the constructor port), which columns hold envelopes                       |
| Run status derivation, `running`-row retention, keyset paging (`BackgroundTaskRunDAO`) | Ownership-scoped queries in a subclass (reuse `toRun` / `RUN_COLUMNS_SQL`); `Clock` / `IdGenerator` |
| Header name, constraint default, immutable-response handling (bookmarks)               | Which requests get a session, and which binding                                                     |

See [`docs/design-charter.md`](../../docs/design-charter.md).

---

## Verifying this package

```bash
pnpm --filter @rexezuge/d1 exec tsc -p tsconfig.json
pnpm --filter @rexezuge/d1 typecheck
pnpm --filter @rexezuge/d1 test
```
