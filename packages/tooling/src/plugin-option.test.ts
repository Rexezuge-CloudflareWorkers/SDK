import { describe, expect, it } from 'vitest';
import { asVitePlugins } from './plugin-option.ts';
import type { PluginOption } from './plugin-option.ts';

describe('asVitePlugins', () => {
  it('passes plugins, nested arrays and falsy placeholders through in order, as a copy', () => {
    const plugin = { name: 'p' };
    const input: PluginOption[] = [plugin, [{ name: 'q' }], false, null, undefined];
    const output = asVitePlugins(input);
    expect(output).toEqual(input);
    expect(output).not.toBe(input);
  });
});
