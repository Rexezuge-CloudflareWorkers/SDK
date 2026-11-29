import { describe, expect, it } from 'vitest';
import { D1_BOOKMARK_HEADER, openSession, readBookmark, withBookmark } from './D1Session.ts';
import type { D1SessionLike } from './D1Session.ts';

function session(bookmark: string | null): D1SessionLike {
  return { getBookmark: () => bookmark };
}

describe('D1 session bookmarks', () => {
  it('reads a trimmed bookmark and treats an empty header as none', () => {
    expect(D1_BOOKMARK_HEADER).toBe('x-d1-bookmark');
    expect(readBookmark(new Request('https://x.invalid', { headers: { [D1_BOOKMARK_HEADER]: '  bm-1 ' } }))).toBe('bm-1');
    expect(readBookmark(new Request('https://x.invalid', { headers: { [D1_BOOKMARK_HEADER]: ' '.repeat(3) } }))).toBeNull();
    expect(readBookmark(new Request('https://x.invalid'))).toBeNull();
  });

  it('opens a session from the bookmark, else from the constraint', () => {
    const opened: string[] = [];
    const db = {
      withSession: (target?: string): D1SessionLike => {
        opened.push(target ?? '');
        return session(null);
      },
    };
    openSession(db, 'bm-1');
    openSession(db, null);
    openSession(db, null, 'first-unconstrained');
    expect(opened).toEqual(['bm-1', 'first-primary', 'first-unconstrained']);
  });

  it('stamps the bookmark and appends to the exposed headers once', () => {
    const response = new Response('ok', { headers: { 'Access-Control-Expose-Headers': 'ETag' } });
    const stamped = withBookmark(withBookmark(response, session('bm-2')), session('bm-3'));
    expect(stamped).toBe(response);
    expect(stamped.headers.get(D1_BOOKMARK_HEADER)).toBe('bm-3');
    expect(stamped.headers.get('Access-Control-Expose-Headers')).toBe('ETag, x-d1-bookmark');
  });

  it('leaves the bookmark unset when the session has none, but still exposes it', () => {
    const stamped = withBookmark(new Response('ok'), session(null));
    expect(stamped.headers.has(D1_BOOKMARK_HEADER)).toBe(false);
    expect(stamped.headers.get('Access-Control-Expose-Headers')).toBe('x-d1-bookmark');
  });

  it('copies a response whose headers are immutable instead of throwing', async () => {
    const immutable = Response.redirect('https://x.invalid/next', 302);
    const stamped = withBookmark(immutable, session('bm-4'));
    expect(stamped).not.toBe(immutable);
    expect(stamped.status).toBe(302);
    expect(stamped.headers.get('Location')).toBe('https://x.invalid/next');
    expect(stamped.headers.get(D1_BOOKMARK_HEADER)).toBe('bm-4');
  });
});
