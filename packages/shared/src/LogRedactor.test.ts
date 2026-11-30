import { describe, expect, it } from 'vitest';
import { createLogRedactor, REDACTED, REDACTED_OBJECT, UNLOGGABLE } from './LogRedactor.ts';
import type { LogRedactorOptions } from './LogRedactor.ts';

const { redactString } = createLogRedactor();
const one = (value: unknown): unknown => createLogRedactor().redactArgs([value])[0];
const redact = (value: unknown, options?: LogRedactorOptions): unknown => createLogRedactor(options).redactArgs([value])[0];
const capture = (
  options?: LogRedactorOptions,
): { sink: (level: string, message: string, args: readonly unknown[]) => void; calls: { message: string; args: readonly unknown[] }[] } => {
  const redactor = createLogRedactor(options);
  const calls: { message: string; args: readonly unknown[] }[] = [];
  return {
    sink: (_level, message, args) => void calls.push({ message: redactor.redactString(message), args: redactor.redactArgs(args) }),
    calls,
  };
};

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJl';
const AWS = 'AKIAABCDEFGHIJKLMNOP';

describe('log redactor: keys', () => {
  it.each([
    'Authorization',
    'cookie',
    'Set-Cookie',
    'password',
    'client_secret',
    'accessToken',
    'x-api-key',
    'apiKey',
    'access_key_id',
    'privateKey',
    'sessionId',
    'credentials',
    'X-Signature',
  ])('redacts the value under %s', (key) => {
    expect(redact({ [key]: 'v', keep: 'ok' })).toEqual({ [key]: REDACTED, keep: 'ok' });
  });

  it('redacts a whole sensitive subtree regardless of its type', () => {
    expect(redact({ token: { nested: 1 }, session: [1, 2] })).toEqual({ token: REDACTED, session: REDACTED });
  });

  it('applies at any depth, in arrays, Maps and Headers', () => {
    const headers = new Headers({ Authorization: 'Bearer abc', 'x-ok': '1' });
    const out = redact({
      a: [
        {
          b: new Map([
            ['Cookie', 'c=1'],
            ['k', 'v'],
          ]),
        },
      ],
      headers,
    }) as Record<string, unknown>;
    expect(out).toEqual({ a: [{ b: { Cookie: REDACTED, k: 'v' } }], headers: { authorization: REDACTED, 'x-ok': '1' } });
  });

  it('redacts Error properties and the cause chain, and never forwards the Error itself', () => {
    const error = Object.assign(new Error(`failed with Bearer abc.def`, { cause: new Error(`token=zzz ${AWS}`) }), {
      apiKey: 'k',
      status: 502,
    });
    const out = redact(error) as Record<string, unknown>;
    expect(out).not.toBeInstanceOf(Error);
    expect(out['message']).toBe('failed with Bearer [REDACTED]');
    expect(out['apiKey']).toBe(REDACTED);
    expect(out['status']).toBe(502);
    expect(JSON.stringify(out)).not.toMatch(/zzz|AKIA|abc\.def/);
    expect(typeof out['stack']).toBe('string');
  });

  it('adds consumer keys and regexes on top of the defaults', () => {
    const out = redact({ ticket: 't', Pin: 'p', otp1: 'o', token: 'x', keep: 'k' }, { keys: ['TICKET', /^pin$/i, /otp\d/] });
    expect(out).toEqual({ ticket: REDACTED, Pin: REDACTED, otp1: REDACTED, token: REDACTED, keep: 'k' });
  });

  it('a stateful global key regex does not skip matches', () => {
    const { sink, calls } = capture({ keys: [/pin/g] });
    sink('info', 'm', [{ pin: 1 }, { pin: 2 }]);
    expect(calls[0]?.args).toEqual([{ pin: REDACTED }, { pin: REDACTED }]);
  });
});

describe('log redactor: value patterns', () => {
  it.each([
    ['Bearer abc.def-ghi', 'Bearer [REDACTED]'],
    ['bearer lowercase', 'bearer [REDACTED]'],
    [`jwt ${JWT} end`, `jwt ${REDACTED} end`],
    [`id ${AWS} end`, `id ${REDACTED} end`],
    ['id ASIAABCDEFGHIJKLMNOP.', `id ${REDACTED}.`],
    ['key sk-abcdefghijklmnop1234 x', `key ${REDACTED} x`],
    ['key sk-ant-api03-abcdefghijklmnop1234 x', `key ${REDACTED} x`],
    ['GET /x?api_key=abc&y=1', `GET /x?api_key=${REDACTED}&y=1`],
    ['password: hunter2', `password: ${REDACTED}`],
  ])('redacts %s', (input, expected) => {
    expect(redact(input)).toBe(expected);
  });

  it('leaves benign text alone', () => {
    expect(redact('Request failed with status 500 for user 42')).toBe('Request failed with status 500 for user 42');
  });

  it('redactString redacts a message', () => {
    expect(createLogRedactor().redactString(`[repo] Bearer abc ${AWS}`)).toBe(`[repo] Bearer [REDACTED] ${REDACTED}`);
  });

  it('adds consumer patterns, forcing the global flag, on top of the defaults', () => {
    const out = redact('ticket TCK-123 and TCK-456 and Bearer z', { patterns: [/TCK-\d+/] });
    expect(out).toBe('ticket [REDACTED] and [REDACTED] and Bearer [REDACTED]');
  });

  it('redacts patterns in keys of logged objects and in URLs', () => {
    const out = redact({ [`Bearer abc`]: 1, url: new URL('https://x.test/?token=abc') }) as Record<string, unknown>;
    expect(Object.keys(out)).toContain('Bearer [REDACTED]');
    expect(out['url']).toBe(`https://x.test/?token=${REDACTED}`);
  });
});

describe('log redactor: safety', () => {
  it('cuts cycles without mutating the caller object', () => {
    const a: Record<string, unknown> = { name: 'a', token: 't' };
    a['self'] = a;
    a['list'] = [a];
    const out = redact(a) as Record<string, unknown>;
    expect(out['self']).toBe('[Circular]');
    expect(out['list']).toEqual(['[Circular]']);
    expect(a['token']).toBe('t');
    expect(a['self']).toBe(a);
  });

  it('logs a shared non-cyclic reference in full each time', () => {
    const shared = { v: 1 };
    expect(redact({ a: shared, b: shared })).toEqual({ a: { v: 1 }, b: { v: 1 } });
  });

  it('caps depth, which a consumer can only lower', () => {
    let deep: unknown = 'leaf';
    for (let i = 0; i < 20; i += 1) deep = { n: deep };
    expect(JSON.stringify(redact(deep))).toContain('[MaxDepth]');
    expect(JSON.stringify(redact({ a: { b: { c: 1 } } }, { maxDepth: 2 }))).toContain('[MaxDepth]');
    expect(JSON.stringify(redact(deep, { maxDepth: 1000 }))).toContain('[MaxDepth]');
  });

  it('caps entries, string length and total nodes', () => {
    const big = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`k${i}`, i]));
    expect(Object.keys(redact(big) as object)).toHaveLength(101);
    expect(redact(Array.from({ length: 300 }, (_, i) => i)) as unknown[]).toHaveLength(101);
    expect(redact('x'.repeat(20_000)) as string).toMatch(/truncated 11808/);
    expect(redact('x'.repeat(50), { maxStringLength: 10 })).toMatch(/^x{10}…\[truncated 40\]$/);
    expect(redact({ a: [1, 2, 3, 4, 5] }, { maxEntries: 2 })).toEqual({ a: [1, 2, '[3 more truncated]'] });
    const wide = Array.from({ length: 100 }, () => Array.from({ length: 100 }, (_, i) => i));
    expect(JSON.stringify(redact(wide))).toContain('[truncated]');
  });

  it('never throws on hostile values and falls back to [unloggable]', () => {
    const hostile = {
      get boom(): never {
        throw new Error('getter');
      },
    };
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const { sink, calls } = capture();
    expect(() => sink('error', 'm', [hostile, revoked.proxy, 1])).not.toThrow();
    expect(calls[0]?.args).toEqual([UNLOGGABLE, UNLOGGABLE, 1]);
  });

  it('renders primitives, dates, binaries and sets', () => {
    expect(
      redact([1n, Symbol('s'), () => 1, null, undefined, true, new Date(0), new Date('x'), new Uint8Array(3), new Set([1]), /a/]),
    ).toEqual([
      '1',
      'Symbol(s)',
      '[Function]',
      null,
      void 0,
      true,
      '1970-01-01T00:00:00.000Z',
      '[Invalid Date]',
      '[Binary 3 bytes]',
      [1],
      '/a/',
    ]);
  });

  it('does not mutate Headers, Maps or arrays it was given', () => {
    const headers = new Headers({ Authorization: 'Bearer abc' });
    const map = new Map([['token', 'x']]);
    redact({ headers, map });
    expect(headers.get('authorization')).toBe('Bearer abc');
    expect(map.get('token')).toBe('x');
  });
});

describe('createLogRedactor', () => {
  it('redacts by key at any depth, in Headers and Map, without mutating', () => {
    const input = { a: [{ Authorization: 'x', ok: 1 }], h: new Headers({ cookie: 'c=1' }), m: new Map([['apiKey', 'k']]) };
    expect(one(input)).toEqual({ a: [{ Authorization: REDACTED, ok: 1 }], h: { cookie: REDACTED }, m: { apiKey: REDACTED } });
    expect(input.a[0]?.Authorization).toBe('x');
  });

  it('redacts value patterns in strings and in Error messages', () => {
    expect(redactString('Bearer abc and AKIAABCDEFGHIJKLMNOP and sk-ant-abcdefghijklmnop1234')).toBe(
      `Bearer ${REDACTED} and ${REDACTED} and ${REDACTED}`,
    );
    expect(JSON.stringify(one(new Error('token=zzz')))).not.toContain('zzz');
  });

  it('cuts cycles, caps size, and never throws', () => {
    const loop: Record<string, unknown> = {};
    loop['self'] = loop;
    expect(one(loop)).toEqual({ self: '[Circular]' });
    expect(redactString('x'.repeat(9000))).toContain('truncated');
    const hostile = {
      get boom(): never {
        throw new Error('no');
      },
    };
    expect(one(hostile)).toBe(UNLOGGABLE);
  });

  it('adds keys and patterns, never removes defaults', () => {
    const extra = createLogRedactor({ keys: ['ticket'], patterns: [/TCK-\d+/] });
    expect(extra.redactArgs([{ ticket: 1, token: 2 }, 'TCK-9'])).toEqual([{ ticket: REDACTED, token: REDACTED }, REDACTED]);
  });
});

describe('log redactor: strict mode', () => {
  const strict = (value: unknown): unknown => createLogRedactor({ mode: 'strict' }).redactArgs([value])[0];

  it('turns every non-primitive into a marker, whatever it holds', () => {
    expect(strict({ note: 'user typed this', nested: { deep: 1 } })).toBe(REDACTED_OBJECT);
    expect(strict(['a', 'b'])).toBe(REDACTED_OBJECT);
    expect(strict(new Map([['k', 'v']]))).toBe(REDACTED_OBJECT);
    expect(strict(new Headers({ 'x-a': 'b' }))).toBe(REDACTED_OBJECT);
    expect(strict(new Date())).toBe(REDACTED_OBJECT);
    expect(strict(() => 1)).toBe(REDACTED_OBJECT);
    expect(strict(Symbol('s'))).toBe(REDACTED_OBJECT);
    expect(strict(new Uint8Array(2))).toBe(REDACTED_OBJECT);
  });

  it('keeps primitives, with strings still pattern-redacted', () => {
    const { redactArgs, redactString } = createLogRedactor({ mode: 'strict' });
    expect(redactArgs([1, true, undefined, null, 10n, 'Bearer abc.def', `jwt ${JWT}`])).toEqual([
      1,
      true,
      undefined,
      null,
      '10',
      `Bearer ${REDACTED}`,
      `jwt ${REDACTED}`,
    ]);
    expect(redactString('password=hunter2')).toBe(`password=${REDACTED}`);
  });

  it('reduces an Error to its name, never its message, stack, cause or props', () => {
    const error = Object.assign(new TypeError('user said secret=abc'), { detail: 'x' });
    expect(strict(error)).toBe('[TypeError]');
    class Custom extends Error {
      override name = 'not a safe name\nwith injected line';
    }
    expect(strict(new Custom('m'))).toBe('[Error]');
  });

  it('answers a marker rather than throwing for a hostile value', () => {
    const hostile = new Proxy(
      {},
      {
        getPrototypeOf(): never {
          throw new Error('no');
        },
      },
    );
    expect(strict(hostile)).toBe(REDACTED_OBJECT);
  });

  it('keeps extra keys and patterns working on strings', () => {
    const extra = createLogRedactor({ mode: 'strict', patterns: [/TCK-\d+/] });
    expect(extra.redactArgs(['TCK-9'])).toEqual([REDACTED]);
  });

  it('refuses a combination that implies walking objects, and an unknown mode', () => {
    expect(() => createLogRedactor({ mode: 'strict', maxDepth: 3 })).toThrow(TypeError);
    expect(() => createLogRedactor({ mode: 'strict', maxEntries: 3 })).toThrow(TypeError);
    expect(() => createLogRedactor({ mode: 'Strict' as 'strict' })).toThrow(TypeError);
  });

  it('leaves the default mode walking objects', () => {
    expect(createLogRedactor({ mode: 'default' }).redactArgs([{ a: 1 }])).toEqual([{ a: 1 }]);
  });
});
