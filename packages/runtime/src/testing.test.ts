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

  it('keeps the seams off the production barrel', () => {
    expect(barrel).not.toHaveProperty('resetBreakerForTests');
    expect(barrel).not.toHaveProperty('resetLogLevelForTests');
  });
});
