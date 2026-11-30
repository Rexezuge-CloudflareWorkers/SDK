/**
 * Query-string building for the API client. Split from `api.ts`; `api.ts` re-exports everything public here.
 */

/**
A query-string value. `null`/`undefined`/`''` are omitted, as in every copy.
*/
type QueryValue = string | number | boolean | null | undefined;

type QueryParams = Record<string, QueryValue | readonly QueryValue[]>;

function isQueryList(value: QueryValue | readonly QueryValue[]): value is readonly QueryValue[] {
  return Array.isArray(value);
}

/**
 * Builds a query string, with the leading `?` and without it when empty.
 *
 * `null`, `undefined` and `''` are dropped rather than sent as empty
 * parameters, and an array value repeats the key — both as in the copies this
 * replaces.
 */
function buildQuery(params: QueryParams): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    if (isQueryList(value)) {
      for (const entry of value) {
        if (entry !== undefined && entry !== null && entry !== '') {
          search.append(name, String(entry));
        }
      }
      continue;
    }
    search.set(name, String(value));
  }
  const encoded = search.toString();
  return encoded === '' ? '' : `?${encoded}`;
}

export { buildQuery };
export type { QueryParams, QueryValue };
