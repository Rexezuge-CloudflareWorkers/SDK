/**
 * Recognise the thrown values a Hono/chanfana app produces that are not
 * `ServiceError`s, and translate each into the taxonomy — structurally, so the
 * framework-free barrel never imports `zod` or `chanfana`.
 *
 * Converged from the boundary mappers in Edge-Git, Edge-Sonic and
 * Durable-DAV-Router (`backend-services/src/errors/ErrorMapper.ts`), Mail-Meow's
 * `apps/api/src/errors/errorResponse.ts` and the `validateRequestInput` →
 * `BadRequestError` step every `IBaseRoute` copy performs by hand. Each copy
 * handled a different subset; the union is here:
 *
 * | Thrown value                                   | Becomes                                  |
 * | ---------------------------------------------- | ---------------------------------------- |
 * | `ServiceError`                                 | itself                                   |
 * | `ZodError` (`name === 'ZodError'`, `issues[]`) | `400 BadRequest`, first issue named      |
 * | chanfana `ApiException` / `MultiException`     | its status; a 400 names the first issue  |
 * | Hono `HTTPException` (`status`, `getResponse`) | its status, catalog type                 |
 * | an `Error` whose message starts `D1_`          | `500 DatabaseError`, masked              |
 * | anything else                                  | `500 InternalError`, masked              |
 */
import { CATALOG, ServiceError } from '@rexezuge/errors';

/**
A catalog-typed error built from a status the caller already decided.
*/
class MappedServiceError extends ServiceError {
  public constructor(status: number, type: string, message: string, options?: { cause?: unknown; expose?: boolean }) {
    super(status, type, message, options);
  }
}

interface ValidationIssueLike {
  path?: readonly (string | number)[] | null;
  message?: string;
}

/**
The catalog name for a status, or `InternalServerError` for one it does not list.
*/
function catalogTypeFor(status: number): string {
  for (const [type, definition] of Object.entries(CATALOG)) {
    if (definition.status === status) return type;
  }
  return status < 500 ? 'BadRequest' : 'InternalServerError';
}

function catalogMessageFor(type: string): string {
  return (
    (CATALOG as Record<string, { defaultMessage: string } | undefined>)[type]?.defaultMessage ?? CATALOG.InternalServerError.defaultMessage
  );
}

/**
 * `Invalid request: body.name: Required`. The first issue only: a list of every
 * failure is a diagnostics dump, and the SPA renders one sentence.
 */
function describeIssue(issue: ValidationIssueLike | undefined): string {
  if (!issue) return 'Invalid request.';
  const path = Array.isArray(issue.path) && issue.path.length > 0 ? `${issue.path.map(String).join('.')}: ` : '';
  const message = typeof issue.message === 'string' && issue.message !== '' ? issue.message : 'Invalid value';
  return `Invalid request: ${path}${message}`;
}

function zodIssues(error: unknown): readonly ValidationIssueLike[] | null {
  if (!(error instanceof Error) || error.name !== 'ZodError') return null;
  const issues = (error as unknown as { issues?: unknown }).issues;
  return Array.isArray(issues) ? (issues as ValidationIssueLike[]) : null;
}

/**
 * chanfana's exception family: an `Error` with a numeric `status` and a
 * `buildResponse()` method. `MultiException` carries `errors[]`.
 */
function chanfanaException(
  error: unknown,
): { status: number; visible: boolean; issues: readonly ValidationIssueLike[]; message: string } | null {
  if (!(error instanceof Error)) return null;
  const candidate = error as unknown as Record<string, unknown>;
  if (typeof candidate['buildResponse'] !== 'function' || typeof candidate['status'] !== 'number') return null;
  const nested = Array.isArray(candidate['errors']) ? (candidate['errors'] as ValidationIssueLike[]) : [];
  const issues = nested.length > 0 ? nested : [{ path: candidate['path'] as ValidationIssueLike['path'], message: error.message }];
  return { status: candidate['status'], visible: candidate['isVisible'] !== false, issues, message: error.message };
}

/**
 * Normalize an unknown catch value into the taxonomy.
 *
 * Re-wrapping a `ServiceError` would bury its context, so it passes through
 * untouched and the caller can rely on `instanceof` downstream.
 */
function toServiceError(error: unknown): ServiceError {
  if (error instanceof ServiceError) return error;

  const issues = zodIssues(error);
  if (issues !== null) return new MappedServiceError(400, 'BadRequest', describeIssue(issues[0]), { cause: error });

  const chanfana = chanfanaException(error);
  if (chanfana !== null) {
    const type = catalogTypeFor(chanfana.status);
    const message = chanfana.status === 400 ? describeIssue(chanfana.issues[0]) : chanfana.message || catalogMessageFor(type);
    return new MappedServiceError(chanfana.status, type, chanfana.visible ? message : catalogMessageFor(type), { cause: error });
  }

  if (error instanceof Error && typeof (error as unknown as Record<string, unknown>)['getResponse'] === 'function') {
    const status = (error as unknown as { status?: unknown }).status;
    if (typeof status === 'number' && status >= 400 && status < 600) {
      const type = catalogTypeFor(status);
      return new MappedServiceError(status, type, error.message || catalogMessageFor(type), { cause: error });
    }
  }

  // A raw D1 failure that never went through a DAO's retry wrapper. Its message
  // names tables and columns, so it is typed (operators can find it) and masked.
  if (error instanceof Error && error.message.startsWith('D1_')) {
    return new MappedServiceError(500, 'DatabaseError', error.message, { cause: error });
  }

  return ServiceError.from(error);
}

export { catalogMessageFor, catalogTypeFor, MappedServiceError, toServiceError };
