/**
 * Reading a request body with `Content-Encoding` honoured and the **inflated** size capped.
 *
 * Generalised from Edge-Git's `readGitRequestBody`: `git` gzips a fetch request over 1 KiB and neither the platform
 * nor the kit inflates a request body, so a pkt-line parser (or any consumer) would see gzip bytes. {@link readRequestBody}
 * (whole body) and {@link requestBodyStream} (a stream) answer the encoding once, the same way everywhere.
 *
 * ## Closed
 *
 * - `identity` (or no header) and `gzip` / `x-gzip` are the only codings; anything else, and a stacked coding list
 *   (`gzip, gzip`), is `UnsupportedMediaTypeError` (415). `encodings` can only narrow that set, never widen it.
 * - The gzip magic number (`1f 8b`) is checked on the first bytes **before** an inflater starts, so a body that is
 *   not gzip at all is a `BadRequestError` (400) and never reaches `DecompressionStream`, whose failure some
 *   runtimes report as an unhandled rejection. A truncated or corrupt stream is the same 400.
 * - `maxBytes` caps what the caller receives, **after** inflation (and an identity body too). The stream errors with a
 *   `PayloadTooLargeError` (413) as soon as the total passes it, before that chunk is handed over, so a gzip bomb never
 *   holds more than `maxBytes` plus the one chunk being inflated. The compressed bytes are bounded by the app's own
 *   body ceiling (`hardening.maxBodyBytes`), which still runs first.
 * - A kit error already carried by the source stream (the body cap's 413) passes through unchanged.
 */
import { BadRequestError, PayloadTooLargeError, ServiceError, UnsupportedMediaTypeError } from '@rexezuge/errors';
import { releaseReader } from './bodyStreams.ts';

/**
The content codings a request body can be inflated from. `identity` is always accepted.
*/
type RequestBodyEncoding = 'gzip';

interface ReadRequestBodyOptions {
  /**
  The ceiling on the body the caller receives (after inflation), a positive safe integer.
  */
  maxBytes: number;
  /**
  The codings to accept besides `identity`. Defaults to `['gzip']` (which includes the `x-gzip` alias); `[]` accepts
  only `identity`.
  */
  encodings?: readonly RequestBodyEncoding[];
}

const NOT_GZIP = 'The request body is not valid gzip.';

function assertMaxBytes(maxBytes: unknown): asserts maxBytes is number {
  if (typeof maxBytes !== 'number' || !Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new TypeError('readRequestBody: maxBytes must be a positive safe integer.');
  }
}

/**
 * `'identity'` or `'gzip'` for the request's `Content-Encoding`; throws a 415 for anything else or anything not allowed.
 */
function codingOf(request: Request, encodings: readonly RequestBodyEncoding[]): 'identity' | 'gzip' {
  const header = (request.headers.get('content-encoding') ?? '').trim().toLowerCase();
  if (header === '' || header === 'identity') return 'identity';
  if ((header === 'gzip' || header === 'x-gzip') && encodings.includes('gzip')) return 'gzip';
  throw new UnsupportedMediaTypeError(`Unsupported Content-Encoding: ${header.slice(0, 32).replaceAll(/[^\w,.\- ]/g, '?')}`);
}

function emptyStream(): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller): void {
      controller.close();
    },
  });
}

/**
 * Forward `source` chunk by chunk, erroring with a 413 once more than `maxBytes` has passed. `mapError` turns a
 * failure of the source (the inflater) into a kit error; a kit error is never remapped.
 */
function limited(source: ReadableStream<Uint8Array>, maxBytes: number, mapError: (error: unknown) => Error): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  let total = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller): Promise<void> {
      try {
        const { done, value } = await reader.read();
        if (done) return controller.close();
        total += value.byteLength;
        if (total > maxBytes) {
          controller.error(new PayloadTooLargeError());
          await releaseReader(reader);
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        controller.error(error instanceof ServiceError ? error : mapError(error));
      }
    },
    cancel: (reason): Promise<void> => reader.cancel(reason).catch(() => {}),
  });
}

/**
 * Read ahead until two bytes are known and check the gzip magic. Returns the stream to keep using (the peeked bytes
 * replayed), or `null` for an empty body.
 */
async function checkedGzipSource(body: ReadableStream<Uint8Array>): Promise<ReadableStream<Uint8Array> | null> {
  const reader = body.getReader();
  const head: Uint8Array[] = [];
  let size = 0;
  let ended = false;
  while (size < 2) {
    const { done, value } = await reader.read();
    if (done) {
      ended = true;
      break;
    }
    head.push(value);
    size += value.byteLength;
  }
  if (size === 0) return null;
  const first = head[0] as Uint8Array;
  const bytes = size >= 2 ? [first[0], first[1] ?? head[1]?.[0]] : [];
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    await releaseReader(reader);
    throw new BadRequestError(NOT_GZIP);
  }
  return new ReadableStream<Uint8Array>({
    async pull(controller): Promise<void> {
      const replay = head.shift();
      if (replay !== undefined) return controller.enqueue(replay);
      if (ended) return controller.close();
      const next = await reader.read();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    cancel: (reason): Promise<void> => reader.cancel(reason).catch(() => {}),
  });
}

/**
 * The request body as a stream of (inflated) bytes, capped at `maxBytes`. Rejects up front with a 415 (coding) or a
 * 400 (not gzip); a truncated or corrupt stream, and an overflow, error the stream itself (400 / 413 `ServiceError`s).
 * Nothing is buffered beyond the chunk being processed.
 */
async function requestBodyStream(request: Request, options: ReadRequestBodyOptions): Promise<ReadableStream<Uint8Array>> {
  assertMaxBytes(options.maxBytes);
  const coding = codingOf(request, options.encodings ?? ['gzip']);
  const body = request.body;
  if (body === null) return emptyStream();
  if (coding === 'identity') return limited(body, options.maxBytes, (error) => (error instanceof Error ? error : new Error('Body read failed.')));
  const checked = await checkedGzipSource(body);
  if (checked === null) return emptyStream();
  const inflater = new DecompressionStream('gzip');
  // Settled here so a corrupt or cancelled pipe is never an unhandled rejection; the reader side reports the failure.
  checked.pipeTo(inflater.writable as WritableStream<Uint8Array>).catch(() => {});
  return limited(inflater.readable as ReadableStream<Uint8Array>, options.maxBytes, () => new BadRequestError(NOT_GZIP));
}

/**
 * The whole request body as bytes: inflated if `Content-Encoding` says gzip, never more than `maxBytes` (413 past it).
 * See the module header for the closed rules.
 *
 * @example
 * const pkt = await readRequestBody(c.req.raw, { maxBytes: 50 * 1024 * 1024 });
 */
async function readRequestBody(request: Request, options: ReadRequestBodyOptions): Promise<Uint8Array> {
  const reader = (await requestBodyStream(request, options)).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export { readRequestBody, requestBodyStream };
export type { ReadRequestBodyOptions, RequestBodyEncoding };
