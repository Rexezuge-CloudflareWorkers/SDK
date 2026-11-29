/**
 * `defineContract`: a repo's endpoints, by name.
 *
 * The name is the client's method (`client.getItem(input)`) and the key of the
 * backend's handler map (`registerContract(app, contract, { getItem })`), so the
 * map type-checks complete against the contract.
 *
 * Closed: the contract is frozen, every value must come from `defineEndpoint`,
 * names must be identifiers, and two endpoints may not share a method and path.
 * Hono would register both and silently serve the first.
 */
import { isEndpoint } from './endpoint.ts';
import type { Endpoint } from './endpoint.ts';

type ContractEndpoints = Readonly<Record<string, Endpoint>>;

/**
A defined contract: your endpoint record, frozen.
*/
type Contract<C extends ContractEndpoints = ContractEndpoints> = Readonly<C>;

const IDENTIFIER = /^[a-z_$][\w$]*$/i;

/**
 * Group endpoints. Spread one contract into another to compose them:
 * `defineContract({ ...itemsContract, ...settingsContract })`.
 */
function defineContract<const C extends ContractEndpoints>(endpoints: C): Contract<C> {
  const routes = new Map<string, string>();
  for (const [name, endpoint] of Object.entries(endpoints)) {
    if (!IDENTIFIER.test(name)) throw new TypeError(`Contract endpoint name must be an identifier: ${name}`);
    if (!isEndpoint(endpoint)) throw new TypeError(`Contract endpoint "${name}" was not made by defineEndpoint`);
    const route = `${endpoint.method} ${endpoint.path}`;
    const existing = routes.get(route);
    if (existing !== undefined) throw new TypeError(`Contract endpoints "${existing}" and "${name}" both declare ${route}`);
    routes.set(route, name);
  }
  return Object.freeze({ ...endpoints });
}

export { defineContract };
export type { Contract, ContractEndpoints };
