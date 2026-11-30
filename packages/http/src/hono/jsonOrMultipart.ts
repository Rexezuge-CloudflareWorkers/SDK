/**
 * The `json-or-multipart` body: one route, two request forms, one validation.
 *
 * `application/json` goes straight to chanfana, which validates it with the endpoint's `json` schema. A
 * `multipart/form-data` request is read here (`multipart.ts`: unknown and repeated parts `400`, size `413`, media type
 * `415`), its `jsonField` part becomes the request body chanfana sees (re-issued as `application/json`), so the
 * **same schema** validates both forms and the handler gets `{ json, files }` either way. Any other `Content-Type` is
 * `415`; the content-type guard admits exactly these two on the route as well.
 */
import type { MiddlewareHandler } from 'hono';
import { UnsupportedMediaTypeError } from '@rexezuge/errors';
import type { JsonOrMultipartBody } from '@rexezuge/contracts';
import { answerRejection } from './errorHandler.ts';
import { baseType, readJsonPart } from './multipart.ts';

/**
The context key under which the checked files of a multipart request travel to the route's handler.
*/
const FILES_KEY = 'rexezuge.multipartFiles';

type CheckedFiles = Record<string, File | File[] | undefined>;

/**
 * The middleware that precedes a `json-or-multipart` route. It never throws: a failure is answered through the error
 * boundary, like every guard, and the body it did not read is released.
 */
function jsonOrMultipartPrelude(body: JsonOrMultipartBody): MiddlewareHandler {
  return async (c, next): Promise<Response | void> => {
    const request = c.req.raw;
    const type = baseType(request.headers.get('content-type') ?? '');
    if (type === 'application/json') {
      await next();
      return;
    }
    try {
      if (type !== 'multipart/form-data') {
        throw new UnsupportedMediaTypeError('This endpoint takes application/json or multipart/form-data.');
      }
      const { jsonText, files } = await readJsonPart(request, body);
      const headers = new Headers(request.headers);
      headers.delete('content-length');
      headers.set('content-type', 'application/json');
      c.set(FILES_KEY as never, files as never);
      c.req.raw = new Request(request.url, { method: request.method, headers, body: jsonText });
    } catch (error: unknown) {
      request.body?.cancel().catch(() => {});
      return answerRejection(c, error);
    }
    await next();
  };
}

export { FILES_KEY, jsonOrMultipartPrelude };
export type { CheckedFiles };
