/**
 * `@rexezuge/contracts`: endpoint definitions shared by a family API and its SPA.
 *
 * Framework-free and runtime-dependency-free. The two adapters live where their
 * frameworks already are: the chanfana route in `@rexezuge/http/hono`
 * (`routeFromEndpoint`, `registerContract`) and the typed client in
 * `@rexezuge/web` (`createContractClient`). Both depend on this package, and
 * it depends on neither, so the layer order stays
 * `errors`/`shared` → `contracts` → `http` → `web`.
 */
export { defineContract } from './contract.ts';
export type { Contract, ContractEndpoints } from './contract.ts';

export { defineEndpoint, isEndpoint, isTextResponse, textMediaType } from './endpoint.ts';
export { isMultipartBody } from './multipart.ts';
export type { MultipartBody, MultipartFile, MultipartInput } from './multipart.ts';
export type {
  AuthSurface,
  Endpoint,
  EndpointDefinition,
  EndpointError,
  EndpointErrors,
  EndpointInput,
  EndpointOutput,
  EndpointResult,
  EndpointServerInput,
  HttpMethod,
  SuccessStatus,
  TextResponse,
} from './endpoint.ts';

export { buildPath, honoPath, pathParamNames, wildcardParamName } from './path.ts';
export type { PathParamNames, PathValue } from './path.ts';
