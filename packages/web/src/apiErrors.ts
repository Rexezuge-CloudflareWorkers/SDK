/**
 * Decoding a failed response into the `ServiceError` the API client throws: the three error dialects, the catalog's
 * status and type tables, and `HttpStatusError` for a status the catalog has no class for. Split from `api.ts` to keep
 * both under the god-file limit; `api.ts` re-exports everything public here.
 */
import {
  BadGatewayError,
  BadRequestError,
  ConflictError,
  DatabaseError,
  ForbiddenError,
  InternalServerError,
  MethodNotAllowedError,
  NotFoundError,
  NotImplementedError,
  PayloadTooLargeError,
  PreconditionFailedError,
  RateLimitedError,
  INTERNAL_ERROR_TYPE,
  ServiceError,
  ServiceUnavailableError,
  UnauthorizedError,
  UnsupportedMediaTypeError,
  UpgradeRequiredError,
} from '@rexezuge/errors';

/**
Default truncation for a server-provided message.
*/
const MAX_ERROR_MESSAGE_LENGTH = 500;

type ErrorClass = new (message?: string) => ServiceError;

/**
 * Statuses the family taxonomy has a class for, mapped to it. The fallback when the server's `Type` is
 * missing or not one the catalog knows: the status is the fact that survives a rolling deploy.
 */
const HTTP_ERROR_CLASSES: Readonly<Record<number, ErrorClass>> = {
  400: BadRequestError,
  401: UnauthorizedError,
  403: ForbiddenError,
  404: NotFoundError,
  405: MethodNotAllowedError,
  409: ConflictError,
  412: PreconditionFailedError,
  413: PayloadTooLargeError,
  415: UnsupportedMediaTypeError,
  426: UpgradeRequiredError,
  429: RateLimitedError,
  500: InternalServerError,
  501: NotImplementedError,
  502: BadGatewayError,
  503: ServiceUnavailableError,
};

/**
 * The server's `Exception.Type` values the catalog has a class for. `InternalError` is the wire type of an
 * untyped throw (`ServiceError.from`) and decodes to the same 500 class as `InternalServerError`.
 */
const TYPE_ERROR_CLASSES: Readonly<Record<string, ErrorClass>> = {
  BadRequest: BadRequestError,
  Unauthorized: UnauthorizedError,
  Forbidden: ForbiddenError,
  NotFound: NotFoundError,
  MethodNotAllowed: MethodNotAllowedError,
  Conflict: ConflictError,
  PreconditionFailed: PreconditionFailedError,
  PayloadTooLarge: PayloadTooLargeError,
  UnsupportedMediaType: UnsupportedMediaTypeError,
  UpgradeRequired: UpgradeRequiredError,
  RateLimited: RateLimitedError,
  InternalServerError,
  [INTERNAL_ERROR_TYPE]: InternalServerError,
  NotImplemented: NotImplementedError,
  BadGateway: BadGatewayError,
  ServiceUnavailable: ServiceUnavailableError,
  DatabaseError,
};

/**
 * A failure whose only fact is its HTTP status: a status the catalog has no
 * class for (451, 418, a proxy's own 5xx), or a 2xx body that is not JSON.
 *
 * It exists so the thrown value is *always* a `ServiceError` — a caller
 * branching on `instanceof ServiceError` does not have to know which statuses
 * the catalog happens to cover.
 */
class HttpStatusError extends ServiceError {
  constructor(status: number, message: string, type: string | null) {
    super(status, type ?? `HttpStatus${status}`, message);
  }
}

interface DecodedErrorBody {
  /**
  What the server said, or `null` when it said nothing usable.
  */
  message: string | null;
  /**
  The server's machine-readable code, when it sent one.
  */
  type: string | null;
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength)}…` : value;
}

/**
Rejects control characters: that is what separates text from a binary or a document.
*/
// eslint-disable-next-line no-control-regex -- rejecting control characters IS the test
const CONTROL_CHARACTER = /[\u0000-\u001F\u007F]/;

/**
 * Whether a non-JSON error body is text worth showing rather than markup or a
 * blob. Deliberately conservative: the cost of wrongly refusing is the generic
 * status sentence, and the cost of wrongly accepting is an HTML page in a
 * notice bar.
 */
function isProbablyProse(raw: string, maxLength: number): boolean {
  if (raw.length === 0 || raw.length > maxLength || raw.includes('<')) {
    return false;
  }
  return !CONTROL_CHARACTER.test(raw);
}

function decodeJsonError(payload: unknown, status: number, maxLength: number): DecodedErrorBody {
  if (typeof payload === 'string') {
    const message = payload.trim();
    return { message: message === '' ? null : truncate(message, maxLength), type: null };
  }
  if (typeof payload !== 'object' || payload === null) {
    return { message: null, type: null };
  }
  // Three dialects, newest first: the AWS envelope, the unified `{error:
  // {code,message}}` object, and the legacy flat `{error, message}`.
  const envelope = payload as {
    Exception?: { Type?: unknown; Message?: unknown };
    error?: unknown;
    message?: unknown;
    code?: unknown;
  };
  const nestedError =
    typeof envelope.error === 'object' && envelope.error !== null ? (envelope.error as { message?: unknown; code?: unknown }) : null;
  const type =
    readString(envelope.Exception?.Type) ??
    (typeof envelope.error === 'string' ? readString(envelope.error) : null) ??
    readString(nestedError?.code) ??
    readString(envelope.code) ??
    null;
  const message =
    readString(envelope.Exception?.Message) ??
    readString(envelope.message) ??
    (typeof envelope.error === 'string' ? readString(envelope.error) : null) ??
    readString(nestedError?.message) ??
    null;
  if (message !== null) {
    return { message: truncate(message, maxLength), type };
  }
  if (type !== null) {
    // The server named the failure but gave no sentence for it.
    return { message: `${type} (HTTP ${status})`, type };
  }
  return { message: null, type: null };
}

function decodeErrorBody(text: string, status: number, maxLength: number): DecodedErrorBody {
  const trimmed = text.trim();
  if (trimmed === '') {
    return { message: null, type: null };
  }
  try {
    return decodeJsonError(JSON.parse(trimmed) as unknown, status, maxLength);
  } catch {
    return { message: isProbablyProse(trimmed, maxLength) ? truncate(trimmed, maxLength) : null, type: null };
  }
}

interface ServiceErrorFromResponseOptions {
  /**
  Truncation limit for a server-provided message. Defaults to 500.
  */
  maxErrorMessageLength?: number;
}

/**
 * A failed response as the `ServiceError` {@link createApiClient} throws, for planes the client cannot read
 * itself (an XML WebDAV multistatus, a download). Reads the body once, in any of the three dialects.
 *
 * The server's `Exception.Type` is kept on `error.type` verbatim. The class is chosen by that `Type` when the
 * catalog knows it (so a `DatabaseError` stays a `DatabaseError`), else by status; `error.status` is always
 * the response's. A `DatabaseError` answered with 503 is the server's "transient, retry" verdict, so it
 * comes back `retryable`.
 */
async function serviceErrorFromResponse(response: Response, options: ServiceErrorFromResponseOptions = {}): Promise<ServiceError> {
  let text = '';
  try {
    text = await response.text();
  } catch {
    // The body could not be read at all — a reset after the headers. The
    // status is still the one true thing about the request, and the catalog
    // default message says more than anything this could invent.
  }
  const decoded = decodeErrorBody(text, response.status, options.maxErrorMessageLength ?? MAX_ERROR_MESSAGE_LENGTH);
  const { status } = response;
  const byType = decoded.type !== null && Object.hasOwn(TYPE_ERROR_CLASSES, decoded.type) ? TYPE_ERROR_CLASSES[decoded.type] : undefined;
  const ErrorClass = byType ?? (Object.hasOwn(HTTP_ERROR_CLASSES, status) ? HTTP_ERROR_CLASSES[status] : undefined);
  if (ErrorClass === undefined) {
    return new HttpStatusError(status, decoded.message ?? `Request failed with status ${status}.`, decoded.type);
  }
  // A `null` message leaves the catalog's default in place, which is a
  // better sentence than anything the client could invent.
  const error = new ErrorClass(decoded.message ?? undefined);
  error.status = status;
  if (decoded.type !== null) error.type = decoded.type;
  if (error instanceof DatabaseError && status === 503) error.retryable = true;
  return error;
}

export { HttpStatusError, MAX_ERROR_MESSAGE_LENGTH, serviceErrorFromResponse };
export type { ServiceErrorFromResponseOptions };
