import { describe, expect, it } from 'vitest';
import { onRequest } from './pages-proxy.ts';

describe('pages-proxy re-export', () => {
  it('is the default proxy handler', () => {
    expect(typeof onRequest).toBe('function');
  });
});
