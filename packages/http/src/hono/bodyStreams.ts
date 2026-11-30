/**
 * Request-body stream plumbing for the hardening guards: releasing a body nobody will read, and the streaming byte
 * cap.
 *
 * ## The cap streams
 *
 * A request that declares no `Content-Length` (or declares one next to `Transfer-Encoding`) is **counted, never
 * buffered**. {@link capBody} hands the handler a pass-through stream: every chunk is forwarded as it is pulled and
 * only a running byte total is kept, so a 5 GiB chunked WebDAV upload under a 5 GiB cap costs the isolate one chunk
 * of memory, not 5 GiB. The only bytes ever held back are the lookahead below.
 *
 * - **Declared length** over the cap is refused at once (the caller's fast path), before any read.
 * - **Lookahead.** Before the handler starts, up to {@link CAP_LOOKAHEAD_BYTES} of the body are read ahead and replayed.
 *   A body that ends inside that window, or overflows the cap inside it, is decided up front: the handler never runs
 *   and the answer is `413`, even for a handler that would never have read the body. This is a constant, not a
 *   buffer that grows with the upload.
 * - **Mid-stream overflow.** Past the window the stream errors with a `PayloadTooLargeError` the moment the total
 *   exceeds the cap, and cancels the source. A handler reading the body (`request.json()`, a stream copy, a
 *   downstream `fetch`) sees that error. The guard also remembers the trip: whatever the handler then answers, if it
 *   is not already a `413`, the guard replaces it with the `413` envelope, so a handler that caught the stream error
 *   and answered `500` (or a proxy whose `fetch` failed) still reports the truth where the kit owns the response.
 *   A response that has already started streaming to the client cannot be replaced; there the connection is cut.
 */
import { PayloadTooLargeError } from '@rexezuge/errors';

/**
 * Bytes read ahead of the handler so that a small or clearly oversized body is decided before the handler starts.
 */
const CAP_LOOKAHEAD_BYTES = 64 * 1024;

/**
 * Release a request body the guard is not going to read. A rejected request leaves its body stream unconsumed (or,
 * for the streaming cap, half-read behind a locked reader); under workerd that dangling stream is torn down after the
 * response is sent and its teardown surfaces as an unhandled rejection, although the right envelope was already
 * answered. Cancelling it ourselves, and swallowing the cancel's own rejection, settles the promise on our side.
 */
function discardBody(request: Request): void {
  const body = request.body;
  if (body === null || body.locked) return;
  // `cancel()` rejects on an already-closed or errored stream (never throws synchronously): nothing is left to release.
  body.cancel().catch(() => {});
}

/**
 * Cancel a reader the guard has already read from, tolerating a stream that is closed, errored or detached.
 *
 * It yields one timer tick first. Under Node's undici a `FormData` body is produced by a `pull()` that is still
 * awaiting its next part when the guard stops reading; cancelling at that instant closes the stream under it, and
 * its `enqueue` then throws "ReadableStream is already closed" as an unhandled rejection that no caller can catch.
 * One tick lets the pending pull land first. workerd is unaffected and pays a sub-millisecond on a rejection only.
 */
async function releaseReader(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  try {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await reader.cancel();
  } catch {
    // Already closed, errored or released: the stream is as released as it will get.
  }
}

/**
 * What {@link capBody} decided: the request to keep using, whether the body already overflowed, and a probe for a
 * mid-stream overflow that happens later.
 */
interface CappedBody {
  /**
  `true` when the body was seen to exceed the cap during the lookahead (the source is already released).
  */
  readonly overflow: boolean;
  /**
  The request whose body is the counting pass-through stream (the original when `overflow`).
  */
  readonly request: Request;
  /**
  `true` once the pass-through stream has errored because the cap was exceeded.
  */
  tripped(): boolean;
}

/**
 * Wrap a request's body in the counting pass-through stream (see the header). Reads ahead at most
 * {@link CAP_LOOKAHEAD_BYTES}; everything beyond is pulled on demand by whoever reads the new body.
 */
async function capBody(request: Request, maxBytes: number): Promise<CappedBody> {
  const source = request.body as ReadableStream<Uint8Array>;
  const reader = source.getReader();
  const ahead: Uint8Array[] = [];
  let size = 0;
  let ended = false;
  let tripped = false;
  while (size < CAP_LOOKAHEAD_BYTES) {
    const { done, value } = await reader.read();
    if (done) {
      ended = true;
      break;
    }
    size += value.byteLength;
    if (size > maxBytes) {
      await releaseReader(reader);
      return { overflow: true, request, tripped: (): boolean => false };
    }
    ahead.push(value);
  }
  const body = new ReadableStream<Uint8Array>({
    async pull(controller): Promise<void> {
      const replay = ahead.shift();
      if (replay !== undefined) {
        controller.enqueue(replay);
        return;
      }
      if (ended) {
        controller.close();
        return;
      }
      const next = await reader.read();
      if (next.done) {
        controller.close();
        return;
      }
      size += next.value.byteLength;
      if (size > maxBytes) {
        tripped = true;
        controller.error(new PayloadTooLargeError());
        await releaseReader(reader);
        return;
      }
      controller.enqueue(next.value);
    },
    cancel: (reason): Promise<void> => reader.cancel(reason).catch(() => {}),
  });
  return { overflow: false, request: new Request(request, { body, duplex: 'half' } as RequestInit), tripped: (): boolean => tripped };
}

export { capBody, CAP_LOOKAHEAD_BYTES, discardBody, releaseReader };
export type { CappedBody };
