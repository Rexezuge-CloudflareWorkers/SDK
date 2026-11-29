import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

/**
 * The SPA's bundle: what does `createContractClient` pull in at runtime?
 *
 * Neither `@rexezuge/contracts` nor the client imports zod as a value (the contracts package reads `.shape` and
 * nothing else), so the kit adds none. A contract module that *writes* its schemas does import zod, and
 * `z.object(...)` calls are module side effects a bundler must keep, so zod reaches the bundle through the app's
 * own contract file. The second case pins that trade-off so it stays documented rather than rediscovered.
 */
async function bundledInputs(source: string): Promise<string[]> {
  const result = await build({
    stdin: { contents: source, resolveDir: fileURLToPath(new URL('.', import.meta.url)), loader: 'ts' },
    bundle: true,
    write: false,
    metafile: true,
    format: 'esm',
    platform: 'browser',
    minify: true,
    logLevel: 'silent',
  });
  return Object.keys(result.metafile.inputs);
}

describe('contract client bundle', () => {
  it('carries no zod when the contract is not authored with zod', async () => {
    const inputs = await bundledInputs(`
      import { defineContract, defineEndpoint } from '@rexezuge/contracts';
      import { createContractClient } from './contractClient.ts';
      const schema = {} as never; // stands in for a schema: the client only reads method, path and the 204 flag
      const contract = defineContract({
        getItem: defineEndpoint({ method: 'GET', path: '/items/:id', auth: 'public', params: { shape: { id: schema } } as never, response: schema }),
      });
      console.log(createContractClient(contract, { validateResponses: false }));
    `);
    expect(inputs.some((input) => input.includes('contractClient.ts'))).toBe(true);
    expect(inputs.filter((input) => /[/\\]zod[/\\]/.test(input))).toEqual([]);
  });

  it('carries zod when the app writes its schemas with it (the trade-off the docs name)', async () => {
    const inputs = await bundledInputs(`
      import { z } from 'zod';
      import { defineContract, defineEndpoint } from '@rexezuge/contracts';
      import { createContractClient } from './contractClient.ts';
      const contract = defineContract({ health: defineEndpoint({ method: 'GET', path: '/health', auth: 'public', response: z.object({ ok: z.boolean() }) }) });
      console.log(createContractClient(contract));
    `);
    expect(inputs.some((input) => /[/\\]zod[/\\]/.test(input))).toBe(true);
  });
});
