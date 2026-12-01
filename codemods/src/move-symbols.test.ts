import { describe, expect, it } from 'vitest';
import { moveSymbols } from './move-symbols';

describe('moveSymbols', () => {
  it('splits a seam out of a production-barrel import into the /testing subpath', () => {
    const source = "import { rateLimit, resetRateLimitForTests, clientIp } from '@rexezuge/http';";
    const result = moveSymbols(source);
    expect(result.output).toBe(
      ["import { rateLimit, clientIp } from '@rexezuge/http';", "import { resetRateLimitForTests } from '@rexezuge/http/testing';"].join(
        '\n',
      ),
    );
    expect(result.changes).toBe(1);
  });

  it('drops the original clause when every name moved, and groups names by target', () => {
    const source = 'import { resetBreakerForTests, resetLogLevelForTests } from "@rexezuge/runtime";\nuse();';
    expect(moveSymbols(source).output).toBe(
      'import { resetBreakerForTests, resetLogLevelForTests } from "@rexezuge/runtime/testing";\nuse();',
    );
  });

  it('keeps aliases, `export ... from` re-exports and semicolon-less style', () => {
    const source = [
      "import { resetRateLimitForTests as reset } from '@rexezuge/http'",
      "export { COOLDOWN_MS, resetBreakerForTests } from '@rexezuge/runtime';",
    ].join('\n');
    expect(moveSymbols(source).output).toBe(
      [
        "import { resetRateLimitForTests as reset } from '@rexezuge/http/testing'",
        "export { COOLDOWN_MS } from '@rexezuge/runtime';",
        "export { resetBreakerForTests } from '@rexezuge/runtime/testing';",
      ].join('\n'),
    );
  });

  it('leaves the same names from any other module, and imports that are already on the subpath', () => {
    const source = [
      "import { resetRateLimitForTests } from '@rexezuge/http/testing';",
      "import { resetRateLimitForTests } from '@rexezuge/testing';",
      "import { resetRateLimitForTests } from './local';",
    ].join('\n');
    expect(moveSymbols(source)).toEqual({ output: source, changes: 0 });
  });

  it('rewrites the removed tooling cloudflare:workers shim specifier', () => {
    const source = "export * from '@rexezuge/tooling/test/mocks/cloudflare-workers';";
    expect(moveSymbols(source).output).toBe("export * from '@rexezuge/testing/cloudflare-workers';");
  });
});
