# @rexezuge/web

React UI primitives, hooks, and API client for the family SPAs.

Depends on `@rexezuge/errors` (every rejection is a `ServiceError`), `@rexezuge/shared` and `@rexezuge/contracts` (for `createContractClient`). Peer-depends on `react` + `react-dom` 19 — the kit stays version-agnostic and the app owns the renderer — optionally on `zod` `^4.4.3` (so the app's one copy validates contracts on both ends), and on `lucide-react` `^1.49`, which three of the converged components use for their glyphs.

**Glyphs in, strings out.** No component in this package calls `useTranslation`: every label is a prop, because the app rendering a dialog knows what it says. Icons are the exception — vendoring a glyph's path data freezes it at whatever version was current when it was copied, so `lucide-react` is a peer and the icons come from the app's own copy. `Button` deliberately keeps using this package's own `Spinner` rather than lucide's `Loader2`; chrome is cheap to draw, iconography is not.

```bash
pnpm add @rexezuge/web
```

---

## 1. Components

Class-based primitives over the `--color-*` tokens (`--color-accent`, `--color-surface-*`, `--color-text-*`, `--color-{success,error,warning,info,neutral}-{bg,text}`). **Tailwind class helpers are the single styling API.** Import the token sheet once and override only what your palette changes:

```css
@import 'tailwindcss';
@import '@rexezuge/web/styles.css'; /* token defaults, the three kit animations, and the @source scan of this package */
@theme {
  --color-accent: #7aa2f7;
}
```

`styles.css` declares the tokens as Tailwind theme **defaults**, so your own `@theme` or `:root` values win whatever the import order. It carries its own `@source` for this package's `dist`, which replaces the line every repo had to add (and that, when forgotten, rendered the kit's markup unstyled with a green build). Its defaults are the warm-dark palette seven of the ten `globals.css` copies shared.

| Export                                                     | Notes                                                                                                       |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `Button` / `LoadingButton`                                 | variants + sizes via `buttonClass`; loading state with spinner                                              |
| `Badge`                                                    | `badgeClass` / `badgeVariantClass` status pills                                                             |
| `Card`, `CardHeader`, `CardTitle`                          | layout shells                                                                                               |
| `Input`, `Label`, `Select`, `Textarea`, `FocusInput`       | form controls, `fieldClass` shared styling                                                                  |
| `Pagination` (+ `pageWindow`, `pageCountFor`, `clampPage`) | windowed page navigation                                                                                    |
| `Spinner`                                                  | standalone busy indicator                                                                                   |
| `AppPage`                                                  | `wide` / `narrow` / `hero` page container                                                                   |
| `PageHeaderCard`                                           | the standard page-title header                                                                              |
| `ContextBar`                                               | sticky sub-page bar; `home` is a node, so no router is imposed                                              |
| `Unauthorized`                                             | the "not signed in" page                                                                                    |
| `NoticeBar`                                                | renders `useNotice`'s own `Notice`; errors assert, successes are polite                                     |
| `LanguageSelector`                                         | the 12-locale picker, off `LocaleUtil`'s shared table                                                       |
| `ModalShell`                                               | portal dialog frame; a click inside never reaches the backdrop                                              |
| `ConfirmDeleteModal`                                       | an always-armed destructive confirmation                                                                    |
| `TypeToConfirmModal`                                       | arms only on an exact name match; an optional `cost` (any node) renders above the input to say what is lost |
| `RefreshButton`                                            | refresh control, `loading` blocks activation                                                                |
| `ReadOnlyField`                                            | read-only value with an optional copy button                                                                |
| `EmptyState` / `LoadingSpinner`                            | the shared page states                                                                                      |
| `theme` (+ `buttonColors`, `inputStyle`, …)                | **`@deprecated`, removed in 2.0**; use the class helpers                                                    |
| `cn`, `configureClassMerge`                                | conditional class join; register `twMerge` for full merging (it then replaces the kit's subset entirely)    |

```tsx
import { Button, Card, CardHeader, CardTitle, useNotice } from '@rexezuge/web';

function Panel() {
  const { notices, showNotice } = useNotice();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Tokens</CardTitle>
      </CardHeader>
      <Button onClick={() => showNotice('Saved', { kind: 'success' })}>Save</Button>
    </Card>
  );
}
```

## 2. Hooks

- **`useNotice`** — one transient message, `{ notice, showNotice, dismissNotice }`. `notice` is `null` when there is nothing to say, which is what `NoticeBar` takes. A new notice replaces the old one's pending dismissal rather than stacking a second timer.
- **`useCopyToClipboard`** — `{ copied, copy }`, where `copied` becomes true **only** after a write that actually resolved. A denied permission or a plain-HTTP deployment leaves it `false`, which is the answer that matters: there is nothing to undo. Every value the family copies is a credential or an identifier, so a false success sends the operator away believing they have something they do not.
- **`useSpaLanguage`** — `localStorage`-persisted language with `Accept-Language` default (`DEFAULT_SUPPORTED_LANGUAGES`, `resolveLanguageTag`, `canonicalizeLanguageTag`). Hand the resolved tag to `LanguageSelector`. With a `runtime` (the `createSpaI18n` result) and a `persist` (your `PUT /user/me`) it also loads bundles, reports `status` (`loading` / `ready` / `error`) and `pending`, and `changeLanguage(tag)` runs the load → save → commit flow every local copy hand-rolled, resolving `false` on failure so you show your own notice. `resolveLanguageTag` prefers the region, then the stated or implied script: `zh-HK` and `zh-Hant-TW` resolve to a supported `zh-TW` (they used to land on `zh-CN`).
- **`useResource(loader, deps, { enabled?, keepDataOnError? })`** — `{ data, error, status, isLoading, reload }`. The loader gets an `AbortSignal` that is aborted on a deps change, `reload` and unmount; only the latest run may set state; `error` is an `Error` (a `ServiceError` from the API client, with `status`); `data` and `error` are `null` when absent.
- **`useMutation(fn)`** — `{ mutate, mutateAsync, data, error, status, isPending, reset }` for writes. `mutate` never produces an unhandled rejection; `mutateAsync` rethrows. The latest call owns the state; unmount aborts and stops updates.
- **`CurrentUserGate`** — the shell's session gate over `useCurrentUser` (see below).
- **`useCurrentUser`** — fetches `CURRENT_USER_PATH` (`/user/me`, the family's profile route; override with `{ path }`), with loading/error states for shell gating.

## 3. API client

```ts
import { createApiClient } from '@rexezuge/web';

const api = createApiClient({ baseUrl: '', fetchFn: fetch });
const me = await api.get('/user'); // typed JSON; 204/empty bodies resolve to undefined
```

Every rejection is a `ServiceError` with `status` / `type` / `retryable`, decoded from the family `{ Exception: { Type, Message } }` envelope first, then the legacy `{ error, message }` shape; `type` is the server's `Exception.Type`, verbatim, and the class is chosen by it when the catalog knows it (a `DatabaseError` stays one; `InternalError` and `InternalServerError` both decode to `InternalServerError`), else by status; markup bodies are treated as absent and messages truncate at `MAX_ERROR_MESSAGE_LENGTH` (500). `serviceErrorFromResponse(response, { maxErrorMessageLength })` is the same decoder for a plane the client cannot read (an XML WebDAV multistatus), so one error shape reaches the UI. `buildQuery` encodes `QueryParams`. Deliberately excluded: the authed-first public fallback, WebDAV `207` handling, and per-app `SUPPORTED_LANGUAGES` — each had exactly one consumer, so each stays with it.

**D1 session bookmarks** (`x-d1-bookmark`, converged from the CalDAV-Bridge / Mail-Meow / Mail-Otter `apiFetch` copies) are **on by default**, which is safe: the client only echoes a value the server sent, so against a Worker without D1 sessions nothing is ever sent. The store belongs to the client (no module state, no `resetD1Bookmark()` test seam), keeps the **newest** bookmark so a slow response cannot move the session backwards, and is read from error responses too. `bookmarks: false` turns it off; `createBookmarkStore()` passed to several clients shares one session.

### Contract client

```ts
import { createContractClient } from '@rexezuge/web';
import { itemsContract } from '@my-repo/contracts';

export const api = createContractClient(itemsContract, { validateResponses: import.meta.env.DEV });
const item = await api.getItem({ params: { id } }); // typed from the endpoint; a 204 endpoint resolves null, and a declared 201/202 resolves its body
```

A typed layer over `createApiClient` (same errors, credentials, envelope decoding and bookmarks). Pass `fetchFn` and any `createApiClient` option, or an existing `apiClient` to share its transport (combining both throws). Each call takes `{ signal, headers }` as a second argument, so `useResource((signal) => api.listItems({}, { signal }), [])` aborts correctly. `validateResponses` (off by default) parses through the response schema and fails as `BadGatewayError` without quoting the body.

A `FormData` body (a contract endpoint with a `multipart` or `json-or-multipart` body, or `api.post(path, formData)`) is sent as is: not JSON-encoded, and any `Content-Type` header is dropped so the runtime writes the boundary itself. A `json-or-multipart` endpoint takes either: a `FormData` goes as multipart, anything else as JSON.

## 4. i18n bootstrap: `@rexezuge/web/i18n`

```ts
// apps/web/src/i18n.ts
import { bundlesByTag, createSpaI18n } from '@rexezuge/web/i18n';
import en from './locales/en/translation.json';

export const spaI18n = createSpaI18n({
  supported: ['en', 'de', 'fr', 'ja', 'zh-CN', 'zh-TW'],
  fallback: 'en',
  resources: { en }, // or bundlesByTag(import.meta.glob(..., { eager: true }))
  loaders: bundlesByTag(import.meta.glob('./locales/*/translation.json')),
  storageKey: 'my-app-lng',
});
export const { t } = spaI18n;

// SpaApp.tsx
const { language, changeLanguage, status, pending } = useSpaLanguage({
  supported: spaI18n.supported,
  storageKey: spaI18n.storageKey,
  preferred: user?.preferredLanguage,
  runtime: spaI18n,
  persist: (tag) => updatePreferredLanguage(tag),
});
```

**`createSpaI18n` initializes asynchronously.** It returns at once, but i18next init and the initial language's bundle load run in the background; `spaI18n.ready` is a `Promise<void>` that resolves when both are done (it never rejects: a failed initial bundle leaves the fallback rendering and `useSpaLanguage` retries it). Until it resolves, `t(...)` can answer the fallback language or the key. An app should `await spaI18n.ready` before the first paint, and a test before its first assertion:

```ts
// main.tsx
await spaI18n.ready;
createRoot(document.getElementById('root')!).render(<SpaApp />);

// a test
beforeAll(async () => {
  await spaI18n.ready;
});
```

Replaces the ten `apps/web/src/i18n.ts` copies. `i18next` and `react-i18next` are **optional peers**, imported only by this subpath; the root barrel never touches them, and the components still take every label as a prop (glyph in, string out). Tag resolution is the kit's `resolveLanguageTag` over `@rexezuge/shared`'s canonicalizer. A supported language with no resource and no loader, or a fallback that is not eager, throws at creation.

### `CurrentUserGate`

```tsx
import { useCurrentUser } from '@rexezuge/web';
import { LocalizedCurrentUserGate } from '@rexezuge/web/i18n';

function SpaApp() {
  const me = useCurrentUser<Me>(client);
  return <LocalizedCurrentUserGate state={me}>{(user) => <Shell user={user} />}</LocalizedCurrentUserGate>;
}
```

The decision table is closed: loading renders the loading state; **only a 401 or 403** renders the sign-in screen (`Unauthorized`); any other error (503, a dropped connection) renders a retry screen whose button calls `reload`; otherwise the children (nodes, or a function of the user). No prop makes a 5xx show the sign-in screen. Open: `renderLoading`, `renderUnauthorized(error)` and `renderError({ error, retry })` slots, and `onAuthenticate`.

The root `CurrentUserGate` takes its `labels` as a prop like every component. `@rexezuge/web/i18n` ships the kit's own labels for all twelve supported locales (`CURRENT_USER_GATE_STRINGS`, `currentUserGateLabels(tag)`, the `useCurrentUserGateLabels()` hook), and `LocalizedCurrentUserGate` is the gate wired to them and to the active i18next language, so an app adds **no locale keys**. Pass `labels={{ retry: '…' }}` to reword part of it.

## Extending

| You want                                     | Door                                                               |
| -------------------------------------------- | ------------------------------------------------------------------ |
| Your palette                                 | override `--color-*` in your `@theme` / `:root` after `styles.css` |
| Full tailwind-merge semantics in kit classes | `configureClassMerge(twMerge)` once at startup                     |
| Your busy glyph on `Button`                  | `loadingIcon={<Loader2 className="h-3.5 w-3.5 animate-spin" />}`   |
| A link styled as a button                    | `className={buttonClass({ variant: 'primary', size: 'sm' })}`      |
| The compact sidebar language picker          | `<LanguageSelector compact icon={<Globe aria-hidden />} … />`      |
| A URL-seeded notice                          | `useNotice({ initial: () => noticeFromUrl() })` (called once)      |
| Bundles, the backend save                    | `useSpaLanguage({ runtime, persist })`                             |
| Your i18next instance / options              | `createSpaI18n({ instance, initOptions, namespace })`              |
| Share a D1 session across clients            | `bookmarks: createBookmarkStore()`, or your own `BookmarkStore`    |
| Typed calls for your API                     | `createContractClient(contract, options)`                          |

Closed: component behaviour and accessibility, the error decoding, `useCurrentUser`'s failure-is-`error` contract, tag resolution, the bookmark ordering, the abort and stale-response guards of the data hooks.

### Adoption gaps closed in this release

The local `Button` / `Card` / `LanguageSelector` / `useNotice` copies (CalDAV-Bridge, Edge-Git, Mail-Otter, Agent-Router, …) matched the kit on variants and sizes. What kept them was: their `cn` was `twMerge(clsx(…))`, so a colour in `className` replaced the variant's (`configureClassMerge`); their spinner was lucide's `Loader2` (`loadingIcon`); the language picker's `compact` + globe row and `className` (`compact`, `icon`, `className`); and a URL-seeded notice re-read on every render (lazy `initial`). `Card` was already drop-in. No copy had `asChild`, so none was added; `buttonClass()` covers a link. The `{ type, text }` → `{ kind, message }` notice rename is kept (Mail-Otter adopted it): it is what lets `useNotice` feed `NoticeBar` directly.

---

## Verifying this package

```bash
pnpm --filter @rexezuge/web exec tsc -p tsconfig.json
pnpm --filter @rexezuge/web typecheck
pnpm --filter @rexezuge/web test
```
