/**
 * The log redaction core: a pure function pair shared by `@rexezuge/runtime`'s `redactingSink` and `@rexezuge/http`'s default logger.
 *
 * Ported from Agent-Router's local sink, whose good ideas are kept (never mutate, an `Error` is never
 * forwarded verbatim, an unknown object never throws) and whose blunt instrument is replaced: that sink
 * turned every object into a marker, which also hid the diagnostic fields an operator needs. This one walks
 * the value and redacts by two independent rules, so a secret has to defeat both to reach the tail:
 *
 * 1. **By key.** A value whose key name looks sensitive (see {@link SENSITIVE_KEY}) is replaced whole, at any
 *    depth, in plain objects, arrays, `Error` own properties, `Headers` and `Map`. Matching is a
 *    case-insensitive substring test, so `x-api-key`, `clientSecret` and `Set-Cookie` all match. The cost is a
 *    false positive on a count named `tokens`; an over-redacted diagnostic is fixable, a leaked secret is not.
 * 2. **By value pattern.** Inside every string, `Bearer <x>`, JWTs, AWS access key ids, `sk-` / `sk-ant-`
 *    style API keys and `name=value` pairs with a sensitive name are replaced, wherever the string sits
 *    (including the message of an `Error` and its stack).
 *
 * A repo that relays user content can opt into **strict** mode (`{ mode: 'strict' }`), an allowlist: only
 * primitives are logged (strings still through the pattern rules), an `Error` becomes `[Name]`, and every other
 * non-primitive becomes `[redacted object]`. Nothing is walked, so nothing a user typed can sit under a key
 * the key rules do not know. The default mode is unchanged.
 *
 * A consumer can add key names and patterns; it can never remove a default. Depth, breadth, string length
 * and total node count are capped, cycles are cut, and any failure falls back to `[unloggable]`: the sink
 * never throws, because a logging call that can throw turns an observability path into an outage.
 */
const REDACTED = '[REDACTED]';
const UNLOGGABLE = '[unloggable]';
const REDACTED_OBJECT = '[redacted object]';
const SAFE_ERROR_NAME = /^[a-z_$][\w$]{0,63}$/i;

/**
 * Key names (substring, case-insensitive) whose value is never logged. Frozen in code: options extend it.
 */
const KEY_NAMES = 'authorization|cookie|passw|passphrase|secret|token|api.?key|access.?key|private.?key|session|credential|signature';
const SENSITIVE_KEY = new RegExp(KEY_NAMES, 'i');

/**
 * Value shapes redacted inside any string, regardless of the key they sit under. Each replacer keeps any
 * leading context (`Bearer `, `token=`) and swaps the secret for the marker.
 */
const SENSITIVE_VALUE_PATTERNS: readonly (readonly [RegExp, (...match: string[]) => string])[] = [
  [/\b(Bearer|Basic)\s+[\w.~+/=-]+/gi, (_all, scheme = '') => `${scheme} ${REDACTED}`],
  // A JWS header is JSON, so its base64url always starts `eyJ`; payload and signature are any base64url.
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, () => REDACTED],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, () => REDACTED],
  [/\bsk-[\w-]{16,}/g, () => REDACTED],
  // `token=abc`, `password: abc`, `api_key=abc` inside a URL, a query string or a message.
  [new RegExp(String.raw`\b([\w-]*(?:${KEY_NAMES})[\w-]*\s*[:=]\s*)[^\s&;,"']+`, 'gi'), (_all, head = '') => `${head}${REDACTED}`],
];

const DEFAULT_MAX_DEPTH = 6;
const DEFAULT_MAX_ENTRIES = 100;
const DEFAULT_MAX_STRING = 8192;
const DEFAULT_MAX_NODES = 1000;

interface LogRedactor {
  /**
  One string with every sensitive value pattern replaced and the length capped.
  */
  readonly redactString: (value: string) => string;
  /**
  An argument list as redacted plain data; an argument that cannot be walked becomes `[unloggable]`.
  */
  readonly redactArgs: (args: readonly unknown[]) => unknown[];
}

interface LogRedactorOptions {
  /**
   * `'default'` walks and redacts objects by key and pattern. `'strict'` is an allowlist for repos that relay user
   * content: every non-primitive argument becomes `[redacted object]`, an `Error` becomes `[Name]`, and strings
   * (the message included) still go through the pattern rules. It cannot be combined with `maxDepth` or
   * `maxEntries` (they only exist to walk objects), and an unknown mode throws.
   */
  mode?: 'default' | 'strict';
  /**
   * Extra sensitive key names, added to the defaults. A string matches as a case-insensitive substring; a
   * `RegExp` is tested against the key as given. The defaults cannot be removed.
   */
  keys?: readonly (string | RegExp)[];
  /**
   * Extra value patterns, replaced with `[REDACTED]`, added to the defaults. The global flag is forced.
   */
  patterns?: readonly RegExp[];
  /**
   * Nesting cap. Can only lower the default ({@link DEFAULT_MAX_DEPTH}).
   */
  maxDepth?: number;
  /**
   * Cap on the entries kept per container. Can only lower the default.
   */
  maxEntries?: number;
  /**
   * Cap on a string's length before truncation. Can only lower the default.
   */
  maxStringLength?: number;
}

function lowered(requested: number | undefined, ceiling: number): number {
  return typeof requested === 'number' && Number.isSafeInteger(requested) && requested >= 0 ? Math.min(requested, ceiling) : ceiling;
}

function asGlobal(pattern: RegExp): RegExp {
  return new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
}

/**
 * Build a log redactor: `redactString` for a message, `redactArgs` for an argument list. Neither throws, neither
 * mutates its input, and what they return is plain data safe to hand to any sink.
 */
function createLogRedactor(options: LogRedactorOptions = {}): LogRedactor {
  const strict = resolveStrict(options);
  const extraKeys = (options.keys ?? []).map((key) => (typeof key === 'string' ? key.toLowerCase() : key));
  const extraPatterns = (options.patterns ?? []).map((pattern) => asGlobal(pattern));
  const maxDepth = lowered(options.maxDepth, DEFAULT_MAX_DEPTH);
  const maxEntries = lowered(options.maxEntries, DEFAULT_MAX_ENTRIES);
  const maxString = lowered(options.maxStringLength, DEFAULT_MAX_STRING);

  const isSensitiveKey = (key: string): boolean =>
    SENSITIVE_KEY.test(key) ||
    extraKeys.some((extra) => (typeof extra === 'string' ? key.toLowerCase().includes(extra) : asGlobalReset(extra).test(key)));

  const redactString = (value: string): string => {
    let text = value.length > maxString ? `${value.slice(0, maxString)}…[truncated ${value.length - maxString}]` : value;
    for (const [pattern, replace] of SENSITIVE_VALUE_PATTERNS) text = text.replace(pattern, (...match: string[]) => replace(...match));
    for (const pattern of extraPatterns) text = text.replace(pattern, () => REDACTED);
    return text;
  };

  const strictArgument = (value: unknown): unknown => {
    switch (typeof value) {
      case 'string': {
        return redactString(value);
      }
      case 'number':
      case 'boolean':
      case 'undefined': {
        return value;
      }
      case 'bigint': {
        return value.toString();
      }
      default: {
        break;
      }
    }
    if (value === null) return null;
    if (typeof value === 'object' && value instanceof Error) return `[${SAFE_ERROR_NAME.test(value.name) ? value.name : 'Error'}]`;
    return REDACTED_OBJECT;
  };

  const redactArgs = (args: readonly unknown[]): unknown[] => {
    if (strict) {
      return args.map((argument) => {
        try {
          return strictArgument(argument);
        } catch {
          return REDACTED_OBJECT;
        }
      });
    }
    const state = { nodes: 0 };
    return args.map((argument) => {
      try {
        return walk(argument, 0, new Set<object>(), state);
      } catch {
        return UNLOGGABLE;
      }
    });
  };

  const walkEntries = (entries: Iterable<[unknown, unknown]>, depth: number, seen: Set<object>, state: { nodes: number }): unknown => {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [rawKey, value] of entries) {
      if (count >= maxEntries) {
        out['…'] = '[truncated]';
        break;
      }
      count += 1;
      const key = typeof rawKey === 'string' ? rawKey : String(rawKey);
      out[redactString(key)] = isSensitiveKey(key) ? REDACTED : walk(value, depth + 1, seen, state);
    }
    return out;
  };

  const walk = (value: unknown, depth: number, seen: Set<object>, state: { nodes: number }): unknown => {
    state.nodes += 1;
    if (state.nodes > DEFAULT_MAX_NODES) return '[truncated]';
    switch (typeof value) {
      case 'string': {
        return redactString(value);
      }
      case 'number':
      case 'boolean':
      case 'undefined': {
        return value;
      }
      case 'bigint': {
        return value.toString();
      }
      case 'symbol': {
        return redactString(value.toString());
      }
      case 'function': {
        return '[Function]';
      }
      default: {
        break;
      }
    }
    if (value === null) return null;
    const object = value as object;
    if (seen.has(object)) return '[Circular]';
    if (depth >= maxDepth) return '[MaxDepth]';
    seen.add(object);
    try {
      return walkObject(object, depth, seen, state);
    } finally {
      // Ancestors only: a shared (non-cyclic) reference is logged in full each time it appears.
      seen.delete(object);
    }
  };

  const walkObject = (object: object, depth: number, seen: Set<object>, state: { nodes: number }): unknown => {
    if (object instanceof Error) {
      const fields: Record<string, unknown> = { name: redactString(object.name), message: redactString(object.message) };
      if (typeof object.stack === 'string') fields['stack'] = redactString(object.stack);
      if ('cause' in object) fields['cause'] = walk(object.cause, depth + 1, seen, state);
      const own = Object.entries(object).filter(([key]) => !(key in fields));
      return { ...fields, ...(walkEntries(own, depth, seen, state) as Record<string, unknown>) };
    }
    if (typeof Headers !== 'undefined' && object instanceof Headers) return walkEntries(object.entries(), depth, seen, state);
    if (object instanceof Map) return walkEntries(object.entries() as Iterable<[unknown, unknown]>, depth, seen, state);
    if (object instanceof Set) return walkArray([...object], depth, seen, state);
    if (Array.isArray(object)) return walkArray(object, depth, seen, state);
    if (object instanceof Date) return Number.isNaN(object.getTime()) ? '[Invalid Date]' : object.toISOString();
    if (object instanceof URL) return redactString(object.toString());
    if (object instanceof ArrayBuffer || ArrayBuffer.isView(object)) return `[Binary ${(object as ArrayBufferLike).byteLength} bytes]`;
    if (object instanceof RegExp) return redactString(object.toString());
    return walkEntries(Object.entries(object), depth, seen, state);
  };

  const walkArray = (items: readonly unknown[], depth: number, seen: Set<object>, state: { nodes: number }): unknown[] => {
    const out = items.slice(0, maxEntries).map((item) => walk(item, depth + 1, seen, state));
    if (items.length > maxEntries) out.push(`[${items.length - maxEntries} more truncated]`);
    return out;
  };

  return { redactString, redactArgs };
}

/**
 * Whether the options select strict mode. An unknown mode, or strict combined with an object-walking option, throws:
 * a typo must not silently fall back to the mode that logs objects.
 */
function resolveStrict(options: LogRedactorOptions): boolean {
  const mode: unknown = options.mode ?? 'default';
  if (mode !== 'default' && mode !== 'strict') {
    throw new TypeError("LogRedactorOptions.mode must be 'default' or 'strict'.");
  }
  if (mode === 'strict' && (options.maxDepth !== undefined || options.maxEntries !== undefined)) {
    throw new TypeError("LogRedactorOptions: mode 'strict' never walks objects, so it cannot be combined with maxDepth or maxEntries.");
  }
  return mode === 'strict';
}

/**
 * Test a user `RegExp` key with a clean `lastIndex`, so a stateful `g`/`y` flag cannot skip a match.
 */
function asGlobalReset(pattern: RegExp): RegExp {
  pattern.lastIndex = 0;
  return pattern;
}

export { createLogRedactor, REDACTED, REDACTED_OBJECT, UNLOGGABLE };
export type { LogRedactor, LogRedactorOptions };
