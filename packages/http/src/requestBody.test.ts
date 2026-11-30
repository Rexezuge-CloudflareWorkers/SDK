import { describe, expect, it } from 'vitest';
import { BadRequestError, PayloadTooLargeError, UnsupportedMediaTypeError } from '@rexezuge/errors';
import { readRequestBody, requestBodyStream } from './requestBody.ts';

interface ProcessLike {
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
  off(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
}
const process = (globalThis as unknown as { process: ProcessLike }).process;

async function gzip(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function request(body: BodyInit | Uint8Array | null, encoding?: string): Request {
  return new Request('http://localhost/x', {
    method: 'POST',
    body: body as BodyInit | null,
    headers: encoding === undefined ? {} : { 'Content-Encoding': encoding },
    duplex: 'half',
  } as RequestInit);
}

function chunks(parts: Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller): void {
      const part = parts[index++];
      if (part === undefined) controller.close();
      else controller.enqueue(part);
    },
  });
}

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const encoder = new TextEncoder();

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return null;
}

describe('readRequestBody', () => {
  it('returns identity bodies as they are, with or without the header', async () => {
    expect(text(await readRequestBody(request('hello'), { maxBytes: 100 }))).toBe('hello');
    expect(text(await readRequestBody(request('hello', 'Identity'), { maxBytes: 100 }))).toBe('hello');
    expect((await readRequestBody(request(null), { maxBytes: 100 })).byteLength).toBe(0);
  });

  it('inflates gzip and x-gzip, case-insensitively, across chunk boundaries', async () => {
    const packed = await gzip(encoder.encode('pkt-line payload '.repeat(50)));
    for (const coding of ['gzip', 'X-GZIP', ' gzip ']) {
      const body = chunks([packed.slice(0, 1), packed.slice(1, 7), packed.slice(7)]);
      expect(text(await readRequestBody(request(body, coding), { maxBytes: 10_000 }))).toBe('pkt-line payload '.repeat(50));
    }
    expect((await readRequestBody(request(null, 'gzip'), { maxBytes: 10 })).byteLength).toBe(0);
    expect((await readRequestBody(request(new Uint8Array(0), 'gzip'), { maxBytes: 10 })).byteLength).toBe(0);
  });

  it('answers 415 for an unknown, stacked or disallowed coding', async () => {
    for (const coding of ['br', 'deflate', 'gzip, gzip', 'gzip, identity', '*']) {
      expect(await rejection(readRequestBody(request('x', coding), { maxBytes: 100 }))).toBeInstanceOf(UnsupportedMediaTypeError);
    }
    const packed = await gzip(encoder.encode('x'));
    expect(await rejection(readRequestBody(request(packed, 'gzip'), { maxBytes: 100, encodings: [] }))).toBeInstanceOf(
      UnsupportedMediaTypeError,
    );
    expect(text(await readRequestBody(request('x', 'identity'), { maxBytes: 100, encodings: [] }))).toBe('x');
  });

  it('rejects a body that is not gzip, before any inflater runs', async () => {
    expect(await rejection(readRequestBody(request('plain text, not gzip', 'gzip'), { maxBytes: 100 }))).toBeInstanceOf(BadRequestError);
    expect(await rejection(readRequestBody(request(new Uint8Array([0x1f]), 'gzip'), { maxBytes: 100 }))).toBeInstanceOf(BadRequestError);
    expect(await rejection(readRequestBody(request(new Uint8Array([0x1f, 0x8c, 0, 0]), 'gzip'), { maxBytes: 100 }))).toBeInstanceOf(
      BadRequestError,
    );
  });

  it('rejects a truncated or corrupt gzip stream with a 400 and nothing unhandled', async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown): void => void unhandled.push(reason);
    process.on('unhandledRejection', record);
    const packed = await gzip(encoder.encode('some reasonably long content '.repeat(40)));
    const truncated = packed.slice(0, packed.byteLength - 12);
    expect(await rejection(readRequestBody(request(truncated, 'gzip'), { maxBytes: 100_000 }))).toBeInstanceOf(BadRequestError);
    const corrupt = packed.slice();
    for (let i = 12; i < 24; i++) corrupt[i] = (corrupt[i] ?? 0) ^ 0xff;
    expect(await rejection(readRequestBody(request(corrupt, 'gzip'), { maxBytes: 100_000 }))).toBeInstanceOf(BadRequestError);
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off('unhandledRejection', record);
    expect(unhandled).toEqual([]);
  });

  it('caps the inflated size: a gzip bomb is a 413 and never accumulates past the cap', async () => {
    const bomb = await gzip(new Uint8Array(64 * 1024 * 1024)); // ~64 KiB compressed, 64 MiB inflated
    expect(bomb.byteLength).toBeLessThan(200 * 1024);
    const unhandled: unknown[] = [];
    const record = (reason: unknown): void => void unhandled.push(reason);
    process.on('unhandledRejection', record);
    expect(await rejection(readRequestBody(request(bomb, 'gzip'), { maxBytes: 1024 * 1024 }))).toBeInstanceOf(PayloadTooLargeError);
    // The stream variant hands over at most maxBytes before it errors.
    const reader = (await requestBodyStream(request(bomb, 'gzip'), { maxBytes: 1024 * 1024 })).getReader();
    let delivered = 0;
    let failure: unknown = null;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        delivered += value.byteLength;
      }
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(PayloadTooLargeError);
    expect(delivered).toBeLessThanOrEqual(1024 * 1024);
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off('unhandledRejection', record);
    expect(unhandled).toEqual([]);
  });

  it('accepts exactly maxBytes and caps an identity body as well', async () => {
    const packed = await gzip(new Uint8Array(1000));
    expect((await readRequestBody(request(packed, 'gzip'), { maxBytes: 1000 })).byteLength).toBe(1000);
    expect(await rejection(readRequestBody(request(packed, 'gzip'), { maxBytes: 999 }))).toBeInstanceOf(PayloadTooLargeError);
    expect(await rejection(readRequestBody(request(chunks([new Uint8Array(60), new Uint8Array(60)])), { maxBytes: 100 }))).toBeInstanceOf(
      PayloadTooLargeError,
    );
  });

  it('passes a kit error carried by the source stream through unchanged', async () => {
    const failing = new ReadableStream<Uint8Array>({
      pull(controller): void {
        controller.error(new PayloadTooLargeError());
      },
    });
    expect(await rejection(readRequestBody(request(failing), { maxBytes: 100 }))).toBeInstanceOf(PayloadTooLargeError);
    const packed = await gzip(encoder.encode('abc'.repeat(100)));
    const failingGzip = new ReadableStream<Uint8Array>({
      start(controller): void {
        controller.enqueue(packed.slice(0, 20));
      },
      pull(controller): void {
        controller.error(new PayloadTooLargeError());
      },
    });
    expect(await rejection(readRequestBody(request(failingGzip, 'gzip'), { maxBytes: 100_000 }))).toBeInstanceOf(PayloadTooLargeError);
  });

  it('streams without reading the whole body first, and cancelling releases the source', async () => {
    let pulls = 0;
    let cancelled = false;
    const source = new ReadableStream<Uint8Array>(
      {
        pull(controller): void {
          pulls += 1;
          controller.enqueue(new Uint8Array(1024));
        },
        cancel(): void {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const stream = await requestBodyStream(request(source), { maxBytes: 1024 * 1024 });
    const reader = stream.getReader();
    await reader.read();
    expect(pulls).toBeLessThan(5);
    await reader.cancel();
    expect(cancelled).toBe(true);
  });

  it.each([0, -1, 1.5, Number.NaN, '5'])('refuses maxBytes %s', async (maxBytes) => {
    expect(await rejection(readRequestBody(request('x'), { maxBytes: maxBytes as number }))).toBeInstanceOf(TypeError);
  });

  it('releases the source when a gzip stream is cancelled mid-way', async () => {
    const noise = new Uint8Array(256 * 1024);
    for (let offset = 0; offset < noise.length; offset += 65_536) crypto.getRandomValues(noise.subarray(offset, offset + 65_536));
    const packed = await gzip(noise); // incompressible, so the source is still being read when we cancel
    let cancelled = false;
    let index = 0;
    const source = new ReadableStream<Uint8Array>(
      {
        pull(controller): void {
          const part = packed.slice(index, index + 1024);
          index += 1024;
          if (part.byteLength === 0) controller.close();
          else controller.enqueue(part);
        },
        cancel(): void {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const reader = (await requestBodyStream(request(source, 'gzip'), { maxBytes: 10 * 1024 * 1024 })).getReader();
    await reader.read();
    await reader.cancel();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(cancelled).toBe(true);
  });

  it('passes a plain source failure of an identity body through', async () => {
    const failing = new ReadableStream<Uint8Array>({
      pull(controller): void {
        controller.error(new TypeError('network reset'));
      },
    });
    expect(await rejection(readRequestBody(request(failing), { maxBytes: 100 }))).toBeInstanceOf(TypeError);
  });
});
