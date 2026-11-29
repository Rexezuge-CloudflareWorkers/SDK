import { describe, expect, it } from 'vitest';
import * as barrel from './index.ts';
import * as testing from './testing.ts';

describe('@rexezuge/http/testing', () => {
  it('exports exactly the test seams', () => {
    expect(new Set(Object.keys(testing))).toEqual(new Set(['getRateLimitBucketCountForTests', 'resetRateLimitForTests']));
  });

  it('keeps the deprecated root-barrel aliases (removed in 2.0) pointing at the same functions', () => {
    expect(barrel.resetRateLimitForTests).toBe(testing.resetRateLimitForTests);
    expect(barrel.getRateLimitBucketCountForTests).toBe(testing.getRateLimitBucketCountForTests);
  });
});
