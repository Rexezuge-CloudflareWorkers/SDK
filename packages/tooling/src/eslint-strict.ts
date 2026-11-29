import type { Rule } from 'eslint';
import type tseslint from 'typescript-eslint';

/**
 * The family's **strict side** of the lint config: rules a repo cannot switch
 * off wholesale, only waive per file with an `eslint-disable` comment.
 *
 * Every rule here exists because a family repo once re-implemented something the
 * kit now owns; each message names the kit API to use instead. They use two
 * kit-local rules (`rexezuge/restricted-import`, `rexezuge/no-hand-built-envelope`, `rexezuge/todo-format`)
 * and `no-restricted-globals` rather than `no-restricted-imports` /
 * `no-restricted-syntax`: flat config replaces a rule's options per file instead
 * of merging them, so a strict entry in those two would silently erase the layer
 * boundaries (or be erased by them) wherever the globs overlap.
 */

type ConfigInput = Parameters<typeof tseslint.config>[number];

interface ImportBan {
  readonly names: readonly string[];
  readonly message: string;
}

interface Node {
  readonly type: string;
  readonly [key: string]: unknown;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

function keyName(property: Record<string, unknown>): string | null {
  const key = asRecord(property.key);
  if (key === null) return null;
  if (key.type === 'Identifier' && typeof key.name === 'string') return key.name;
  return key.type === 'Literal' && typeof key.value === 'string' ? key.value : null;
}

/**
 * Flags a module specifier (static, re-export, dynamic `import()` or `require`)
 * that equals, or is a subpath of, a banned name. Type-only imports are flagged
 * too: a framework type leaking across a layer is the failure being prevented.
 */
const restrictedImport: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [{ type: 'object', properties: { bans: { type: 'array' } }, additionalProperties: false }],
    messages: { banned: '`{{specifier}}` is not allowed here. {{message}}' },
  },
  create(context) {
    const bans = ((context.options[0] as { bans?: ImportBan[] } | undefined)?.bans ?? []) as readonly ImportBan[];
    const check = (node: Rule.Node, specifier: unknown): void => {
      if (typeof specifier !== 'string') return;
      const hit = bans.find((ban) => ban.names.some((name) => specifier === name || specifier.startsWith(`${name}/`)));
      if (hit) context.report({ node, messageId: 'banned', data: { specifier, message: hit.message } });
    };
    const literal = (source: unknown): unknown => asRecord(source)?.value;
    return {
      ImportDeclaration: (node) => check(node, literal(node.source)),
      ExportAllDeclaration: (node) => check(node, literal(node.source)),
      ExportNamedDeclaration: (node) => check(node, literal(node.source)),
      ImportExpression: (node) => check(node, literal(node.source)),
      CallExpression: (node) => {
        const callee = asRecord(node.callee);
        if (callee?.type === 'Identifier' && callee.name === 'require') check(node, literal(node.arguments[0]));
      },
    };
  },
};

/**
 * Flags an object literal shaped `{ Exception: { Type, … } }`: the family error
 * envelope, built by hand. The envelope is produced by the kit's error mapper
 * from a thrown typed error, so a hand-built one skips redaction and the
 * status/type mapping.
 */
const noHandBuiltEnvelope: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      handBuilt:
        'Do not hand-build the `{ Exception: { Type, Message } }` envelope. Throw a typed error from @rexezuge/errors and let the @rexezuge/http error mapper (createErrorHandler / ErrorMapper) produce it.',
    },
  },
  create(context) {
    return {
      Property(node) {
        const property = node as unknown as Record<string, unknown>;
        const value = asRecord(property.value);
        if (keyName(property) !== 'Exception' || value?.type !== 'ObjectExpression') return;
        const inner = Array.isArray(value.properties) ? (value.properties as Node[]) : [];
        if (inner.some((entry) => entry.type === 'Property' && keyName(entry) === 'Type')) context.report({ node, messageId: 'handBuilt' });
      },
    };
  },
};

/**
 * A task marker is `TODO(<scope>): <text>` (or `FIXME(...)`): who or what it waits on, and what is to be done.
 * A bare `TODO`, `TODO:` or `TODO(sdk)` with no text is a note nobody can act on, so it is an error.
 * Only a marker that starts a comment line is a marker, so prose that mentions the word is left alone.
 * This replaces `sonarjs/todo-tag` and `sonarjs/fixme-tag`, which flagged the scoped form too.
 */
const TODO_MARKER = /^[\s*/]*(TODO|FIXME)\b(.*)$/;
const TODO_FORMAT = /^\([^()\s]+\):\s*\S/;

const todoFormat: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { bare: '`{{tag}}` needs a scope and a description: `{{tag}}(<scope>): <what is to be done>`.' },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          for (const line of comment.value.split('\n')) {
            const match = TODO_MARKER.exec(line);
            if (match === null || TODO_FORMAT.test(match[2] ?? '')) continue;
            context.report({ loc: comment.loc ?? { line: 1, column: 0 }, messageId: 'bare', data: { tag: match[1] ?? 'TODO' } });
          }
        }
      },
    };
  },
};

export const REXEZUGE_PLUGIN = {
  rules: { 'restricted-import': restrictedImport, 'no-hand-built-envelope': noHandBuiltEnvelope, 'todo-format': todoFormat },
};

const TS_FILES = ['**/*.{ts,mts,cts,tsx}'];
const SOURCE_FILES = ['**/*.{js,mjs,cjs,ts,mts,cts,tsx,jsx}'];
/**
Tests, mocks and fixtures: they may spy on `console`, sign tokens, assert the envelope.
*/
const TEST_GLOBS = ['test/**', '**/test/**', '**/*.test.*', '**/*.spec.*'];

const under = (dirs: readonly string[]): string[] => dirs.map((dir) => `${dir}/**`);

export const STRICT_IMPORT_BANS: readonly ImportBan[] = [
  {
    names: ['jose'],
    message: 'Verify Cloudflare Access tokens with accessAuth from @rexezuge/http (and forgeAccessJwt from @rexezuge/testing in tests).',
  },
  {
    names: ['uuid', 'nanoid'],
    message: 'Use UUIDUtil / CryptoIdGenerator from @rexezuge/shared (inject an IdGenerator so tests can fix it).',
  },
];

export const FRAMEWORK_BAN: ImportBan = {
  names: ['hono', 'chanfana'],
  message:
    'The server framework lives in @rexezuge/http/hono and apps/api. Build the app with createApiApp; keep framework types out of other layers.',
};

export interface StrictOptions {
  /**
   * Directories that are the http layer: they may import hono/chanfana, jose and build envelopes
   * themselves. `apps/api` may import the framework too, but never the rest: it uses the kit.
   */
  readonly httpDirs: readonly string[];
  /**
  Directories where `console` is allowed.
  */
  readonly browserDirs: readonly string[];
}

/**
 * The strict rule blocks. Appended after the layer rules; a consumer's own later
 * blocks (and per-file `eslint-disable` comments) are the only way to waive them.
 */
export function strictConfigs(options: StrictOptions): ConfigInput[] {
  const http = ['apps/api', ...options.httpDirs];
  return [
    {
      files: SOURCE_FILES,
      ignores: [...under(options.browserDirs), ...TEST_GLOBS, '**/scripts/**'],
      rules: {
        'no-restricted-globals': [
          'error',
          {
            name: 'console',
            message:
              'Log through createLogger from @rexezuge/runtime: it redacts, levels and correlates. console.* is for apps/web and scripts only.',
          },
        ],
      },
    },
    {
      files: SOURCE_FILES,
      plugins: { rexezuge: REXEZUGE_PLUGIN },
      rules: { 'rexezuge/todo-format': 'error' },
    },
    // Rules of one name replace each other per file, so each region states its
    // whole ban list: framework + kit outside the http layer and apps/api (the
    // framework is allowed there), kit only inside apps/api, framework only in
    // tests.
    {
      files: TS_FILES,
      ignores: under(http),
      rules: { 'rexezuge/restricted-import': ['error', { bans: [FRAMEWORK_BAN] }] },
    },
    {
      files: TS_FILES,
      ignores: [...under(http), ...TEST_GLOBS],
      rules: {
        'rexezuge/restricted-import': ['error', { bans: [FRAMEWORK_BAN, ...STRICT_IMPORT_BANS] }],
        'rexezuge/no-hand-built-envelope': 'error',
      },
    },
    {
      files: ['apps/api/**/*.{ts,mts,cts,tsx}'],
      ignores: [...under(options.httpDirs), ...TEST_GLOBS],
      rules: {
        'rexezuge/restricted-import': ['error', { bans: STRICT_IMPORT_BANS }],
        'rexezuge/no-hand-built-envelope': 'error',
      },
    },
  ];
}
