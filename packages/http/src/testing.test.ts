import { describe, expect, it } from 'vitest';
import * as barrel from './index.ts';
import * as testing from './testing.ts';

describe('@rexezuge/http/testing', () => {
  it('exports exactly the test seams', () => {
    expect(new Set(Object.keys(testing))).toEqual(new Set(['getRateLimitBucketCountForTests', 'resetRateLimitForTests']));
  });

  it('is not re-exported from the production barrel', () => {
    expect(barrel).not.toHaveProperty('resetRateLimitForTests');
    expect(barrel).not.toHaveProperty('getRateLimitBucketCountForTests');
  });
});
