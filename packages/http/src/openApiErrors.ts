/**
 * OpenAPI descriptions of the `{Exception:{Type,Message}}` envelope, for a
 * chanfana route's `responses:`.
 *
 * Converged from AWS-AccessBridge's `packages/shared/src/schema/exceptionResponses.ts`,
 * which replaced 170 hand-copied literals across 46 endpoint files. Plain JSON
 * Schema objects, so this module stays framework-free and the root barrel can
 * carry it.
 *
 * Two changes from the source:
 *
 * - The example `Type` is the **catalog** name the server actually emits
 *   (`BadRequest`, not `BadRequestError`). AWS's examples named the class, so
 *   `/docs` documented a value no response ever carried.
 * - A 5xx example is always the masked message — the only one a 5xx carries.
 *
 * Both are `type` aliases rather than interfaces, deliberately: chanfana's
 * `SchemaObject` carries an `[x-<string>]` index signature, and only a type
 * alias is assignable to one.
 */
import { CATALOG } from '@rexezuge/errors';
import type { HttpErrorType } from '@rexezuge/errors';
import { INTERNAL_SERVER_MESSAGE } from './ErrorMapper.ts';

type ExceptionSchema = {
  type: 'object';
  properties: {
    Exception: {
      type: 'object';
      properties: {
        Type: { type: 'string'; description: string; example: string };
        Message: { type: 'string'; description: string; example: string };
      };
    };
  };
};

type ExceptionResponse = {
  description: string;
  content: { 'application/json': { schema: ExceptionSchema } };
};

interface ExceptionSchemaOptions {
  /**
  The `Type` example. Defaults to the catalog name for the status.
  */
  type?: string;
  /**
  The `Message` example. Should say what actually goes wrong on this route.
  */
  message?: string;
}

/**
One `responses` entry for the envelope.
*/
function exceptionResponse(description: string, options: ExceptionSchemaOptions = {}): ExceptionResponse {
  return {
    description,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          properties: {
            Exception: {
              type: 'object',
              properties: {
                Type: { type: 'string', description: 'Stable machine-readable error type.', example: options.type ?? 'BadRequest' },
                Message: {
                  type: 'string',
                  description: 'Human-readable detail about the error.',
                  example: options.message ?? CATALOG.BadRequest.defaultMessage,
                },
              },
            },
          },
        },
      },
    },
  };
}

/**
The catalog entry for a status, so a caller names a number and gets its type.
*/
function catalogEntry(status: number): { type: HttpErrorType; defaultMessage: string; expose: boolean } | null {
  for (const [type, definition] of Object.entries(CATALOG) as [HttpErrorType, (typeof CATALOG)[HttpErrorType]][]) {
    if (definition.status === status) return { type, defaultMessage: definition.defaultMessage, expose: definition.expose };
  }
  return null;
}

/**
 * A `responses` map for several statuses at once:
 *
 * ```ts
 * schema = {
 *   responses: {
 *     '200': { description: 'The volume', ...contentJson(Volume) },
 *     ...errorResponses({ 400: 'Invalid name', 404: 'No such volume' }),
 *     ...errorResponses([401, 500]),
 *   },
 * };
 * ```
 *
 * A list uses each catalog default as the description; a record names it. An
 * uncatalogued status is described as `InternalServerError`, because that is
 * what the mapper emits for one.
 */
function errorResponses(statuses: readonly number[] | Readonly<Record<number, string>>): Record<string, ExceptionResponse> {
  const entries: [number, string | null][] = Array.isArray(statuses)
    ? (statuses as readonly number[]).map((status) => [status, null])
    : Object.entries(statuses as Readonly<Record<number, string>>).map(([status, description]) => [Number(status), description]);
  const responses: Record<string, ExceptionResponse> = {};
  for (const [status, description] of entries) {
    const entry = catalogEntry(status);
    const type = entry?.type ?? 'InternalServerError';
    const masked = status >= 500 || entry?.expose === false;
    const message = masked ? INTERNAL_SERVER_MESSAGE : (entry?.defaultMessage ?? INTERNAL_SERVER_MESSAGE);
    responses[String(status)] = exceptionResponse(description ?? message, { type, message });
  }
  return responses;
}

export { errorResponses, exceptionResponse };
export type { ExceptionResponse, ExceptionSchema, ExceptionSchemaOptions };
