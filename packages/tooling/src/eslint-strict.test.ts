import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
import { strictConfigs } from './eslint-strict.ts';
import { defineRepoLintConfig } from './eslint.ts';

const linter = new Linter({ configType: 'flat' });
const config = strictConfigs({ httpDirs: ['packages/http'], browserDirs: ['apps/web'] }) as Linter.Config[];

/**
Messages for `code` linted as `filename` under the strict blocks only.
*/
function lint(code: string, filename: string): string[] {
  return linter.verify(code, config, { filename }).map((message) => `${message.ruleId ?? 'parse'}: ${message.message}`);
}

describe('strict: console', () => {
  const code = "console.log('x');";
  it('is refused in worker code, with the logger named', () => {
    const [message] = lint(code, 'apps/api/src/a.ts');
    expect(message).toContain('no-restricted-globals');
    expect(message).toContain('createLogger from @rexezuge/runtime');
  });
  it('is allowed in apps/web, scripts and tests', () => {
    expect(lint(code, 'apps/web/src/a.ts')).toEqual([]);
    expect(lint(code, 'packages/x/scripts/a.ts')).toEqual([]);
    expect(lint(code, 'test/a.test.ts')).toEqual([]);
    expect(lint(code, 'packages/x/src/a.test.ts')).toEqual([]);
  });
});

describe('strict: restricted imports', () => {
  it.each([
    "import { Hono } from 'hono';",
    "import { cors } from 'hono/cors';",
    "export * from 'chanfana';",
    "const x = await import('hono');",
    "const y = require('chanfana');",
  ])('refuses the framework outside the http layer: %s', (code) => {
    expect(lint(code, 'packages/backend-services/src/a.ts')[0]).toContain('rexezuge/restricted-import');
    expect(lint(code, 'packages/backend-services/src/a.ts')[0]).toContain('createApiApp');
  });
  it('allows the framework in apps/api and declared http dirs', () => {
    expect(lint("import { Hono } from 'hono';", 'apps/api/src/a.ts')).toEqual([]);
    expect(lint("import { Hono } from 'hono';", 'packages/http/src/a.ts')).toEqual([]);
  });
  it('still refuses the framework in tests', () => {
    expect(lint("import { Hono } from 'hono';", 'test/a.test.ts')).toHaveLength(1);
  });
  it('sends jose and uuid to the kit, outside tests and the http layer', () => {
    expect(lint("import { jwtVerify } from 'jose';", 'apps/api/src/a.ts')[0]).toContain('accessAuth from @rexezuge/http');
    expect(lint("import { v4 } from 'uuid';", 'packages/shared/src/a.ts')[0]).toContain('UUIDUtil');
    expect(lint("import { jwtVerify } from 'jose';", 'test/a.test.ts')).toEqual([]);
    expect(lint("import { jwtVerify } from 'jose';", 'packages/http/src/a.ts')).toEqual([]);
  });
  it('does not match lookalike specifiers or non-literal imports', () => {
    expect(lint("import x from 'honor'; import y from 'jose-extra'; import(name); require(name); require();", 'apps/api/src/a.ts')).toEqual(
      [],
    );
  });
});

describe('strict: hand-built envelope', () => {
  it.each(["new Response(JSON.stringify({ Exception: { Type: 'X', Message: 'm' } }));", "c.json({ 'Exception': { Type: 'X' } });"])(
    'is refused: %s',
    (code) => {
      expect(lint(code, 'packages/backend-services/src/a.ts')[0]).toContain('@rexezuge/errors');
    },
  );
  it('allows other Exception-shaped data, tests and the http layer', () => {
    expect(lint('x({ Exception: 1 }); y({ Exception: { Name: 1 } }); z({ [k]: { Type: 1 } });', 'apps/api/src/a.ts')).toEqual([]);
    expect(lint("x({ Exception: { Type: 'X' } });", 'test/a.test.ts')).toEqual([]);
    expect(lint("x({ Exception: { Type: 'X' } });", 'packages/http/src/a.ts')).toEqual([]);
    expect(lint("x({ Exception: { Type: 'X' } });", 'apps/api/src/a.ts')).toHaveLength(1);
  });
});

describe('defineRepoLintConfig integration', () => {
  const FLAT = defineRepoLintConfig({ scope: '@x', manifest: false });
  const ruleNames = JSON.stringify(FLAT.map((entry) => Object.keys(entry.rules ?? {})));

  it('carries the strict rules by default', () => {
    expect(ruleNames).toContain('rexezuge/no-hand-built-envelope');
    expect(ruleNames).toContain('no-restricted-globals');
  });

  it('takes the scope from a manifest and its layers replace the canonical table', () => {
    const manifest = {
      name: 'x',
      scope: '@x',
      layers: [{ name: 'core', dir: 'packages/core', mayImport: [] }],
    };
    const flat = defineRepoLintConfig({ manifest });
    const files = flat.flatMap((entry) => entry.files ?? []).map(String);
    expect(files).toContain('packages/core/**/*.{ts,js,mts,cts,mjs,cjs}');
    expect(files).not.toContain('packages/shared/**/*.{ts,js,mts,cts,mjs,cjs}');
  });

  it('keeps the legacy canonical table when no manifest declares layers', () => {
    const flat = defineRepoLintConfig({ scope: '@x', manifest: { name: 'x', scope: '@x' } });
    expect(flat.flatMap((entry) => entry.files ?? []).map(String)).toContain('packages/shared/**/*.{ts,js,mts,cts,mjs,cjs}');
  });

  it('fails loudly without a scope', () => {
    expect(() => defineRepoLintConfig({ manifest: false })).toThrow(/scope/);
  });
});

describe('strict: task markers', () => {
  const lintTodo = (code: string): string[] => lint(code, 'apps/api/src/a.ts');
  it.each([
    '// TODO(sdk): replace this with the kit helper',
    '// FIXME(totp-generator): the proxy drops the header',
    '/**\n * TODO(pilot.1): a block comment\n */',
    '// the TODO list is kept in the README',
    '// TODOS are tracked elsewhere',
  ])('allows %s', (code) => {
    expect(lintTodo(code)).toEqual([]);
  });
  it.each(['// TODO', '// TODO: later', '// FIXME fix it', '// TODO(sdk)', '// TODO(sdk):', '/*\n * some text\n * TODO( ): x\n */'])(
    'refuses %s',
    (code) => {
      expect(lintTodo(code)[0]).toContain('rexezuge/todo-format');
    },
  );
  it('names the tag and the form in the message, and also lints scripts', () => {
    expect(lintTodo('// FIXME')[0]).toContain('FIXME(<scope>): <what is to be done>');
    expect(lint('// TODO', 'scripts/a.mjs')[0]).toContain('rexezuge/todo-format');
  });
  it('turns the stock sonarjs tags off in the repo config', () => {
    const rules = Object.assign({}, ...(defineRepoLintConfig({ scope: '@x' }) as Array<{ rules?: object }>).map((entry) => entry.rules));
    expect((rules as Record<string, unknown>)['sonarjs/todo-tag']).toBe('off');
    expect((rules as Record<string, unknown>)['sonarjs/fixme-tag']).toBe('off');
    expect((rules as Record<string, unknown>)['rexezuge/todo-format']).toBe('error');
  });
});
