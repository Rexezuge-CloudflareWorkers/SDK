import { describe, expect, it, vi } from 'vitest';

// The root barrel re-exports the Durable Object and Workflow bases, which
// extend runtime classes only workerd provides.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {}, WorkflowEntrypoint: class {} }));

import * as barrel from './index.ts';
import * as testing from './testing.ts';

describe('@rexezuge/runtime/testing', () => {
  it('exports exactly the test seams', () => {
    expect(new Set(Object.keys(testing))).toEqual(new Set(['resetBreakerForTests', 'resetLogLevelForTests']));
  });

  it('keeps the deprecated root-barrel aliases (removed in 2.0) pointing at the same functions', () => {
    expect(barrel.resetBreakerForTests).toBe(testing.resetBreakerForTests);
    expect(barrel.resetLogLevelForTests).toBe(testing.resetLogLevelForTests);
  });
});
