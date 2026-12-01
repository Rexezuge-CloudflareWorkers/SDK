import { describe, expect, it } from 'vitest';
import {
  MethodGuardError,
  checkContentLength,
  checkContentType,
  checkMethod,
  checkOrigin,
  isMutatingMethod,
  isWebSocketUpgrade,
  requestOrigin,
} from './requestGuards.ts';

const URL_BASE = 'https://app.example.com/user/things';

function request(method: string, headers: Record<string, string> = {}): Request {
  return new Request(URL_BASE, { method, headers });
}

describe('checkOrigin', () => {
  it('lets a safe method through untouched', () => {
    expect(checkOrigin(request('GET', { origin: 'https://evil.example' }))).toBeNull();
  });

  it('admits a same-origin mutation', () => {
    expect(checkOrigin(request('POST', { origin: 'https://app.example.com', 'sec-fetch-site': 'same-origin' }))).toBeNull();
  });

  it('refuses a mutation the browser declares cross-site, even with a matching Origin', () => {
    expect(checkOrigin(request('POST', { origin: 'https://app.example.com', 'sec-fetch-site': 'cross-site' }))?.status).toBe(403);
  });

  it('refuses same-site: a sibling subdomain is the attacker this exists for', () => {
    expect(checkOrigin(request('POST', { origin: 'https://app.example.com', 'sec-fetch-site': 'same-site' }))?.status).toBe(403);
  });

  it('refuses a foreign Origin and falls back to the Referer', () => {
    expect(checkOrigin(request('POST', { origin: 'https://evil.example' }))?.status).toBe(403);
    expect(checkOrigin(request('POST', { referer: 'https://app.example.com/user/' }))).toBeNull();
  });

  it('refuses a mutation with neither header unless the surface opts in', () => {
    expect(checkOrigin(request('DELETE'))?.status).toBe(403);
    expect(checkOrigin(request('DELETE'), { allowMissingOrigin: true })).toBeNull();
  });

  it('admits a configured origin and drops an unparseable entry', () => {
    const options = { allowedOrigins: ['https://pages.example.dev/', 'not a url'] };
    expect(checkOrigin(request('PUT', { origin: 'https://pages.example.dev' }), options)).toBeNull();
    expect(checkOrigin(request('PUT', { origin: 'not a url' }), options)?.status).toBe(403);
  });
});

describe('checkOrigin on a WebSocket upgrade', () => {
  const upgrade = (headers: Record<string, string> = {}, method = 'GET'): Request =>
    request(method, { upgrade: 'websocket', connection: 'Upgrade', ...headers });

  it('recognises the upgrade token case-insensitively, among others, and nothing else', () => {
    expect(isWebSocketUpgrade(upgrade())).toBe(true);
    expect(isWebSocketUpgrade(request('GET', { upgrade: 'h2c, WebSocket' }))).toBe(true);
    expect(isWebSocketUpgrade(request('GET', { upgrade: 'h2c' }))).toBe(false);
    expect(isWebSocketUpgrade(request('GET'))).toBe(false);
  });

  it('applies the origin rules to the upgrade: same origin passes, a foreign origin is refused', () => {
    expect(checkOrigin(upgrade({ origin: 'https://app.example.com', 'sec-fetch-site': 'same-origin' }))).toBeNull();
    expect(checkOrigin(upgrade({ origin: 'https://evil.example' }))?.status).toBe(403);
    expect(checkOrigin(upgrade({ origin: 'https://app.example.com', 'sec-fetch-site': 'cross-site' }))?.status).toBe(403);
  });

  it('fails closed with no Origin or Referer, unless the surface opts in', () => {
    expect(checkOrigin(upgrade())?.status).toBe(403);
    expect(checkOrigin(upgrade(), { allowMissingOrigin: true })).toBeNull();
  });

  it('admits a configured origin', () => {
    expect(checkOrigin(upgrade({ origin: 'https://pages.example.dev' }), { allowedOrigins: ['https://pages.example.dev'] })).toBeNull();
  });

  it('leaves a plain GET without Upgrade untouched', () => {
    expect(checkOrigin(request('GET', { origin: 'https://evil.example' }))).toBeNull();
  });
});

describe('the other guards', () => {
  it('classifies methods', () => {
    expect(isMutatingMethod('options')).toBe(false);
    expect(isMutatingMethod('patch')).toBe(true);
    expect(checkMethod('get')).toBeNull();
    expect(checkMethod('PROPFIND')?.status).toBe(405);
    expect(checkMethod('PROPFIND', ['PROPFIND'])).toBeNull();
    expect((checkMethod('POST', ['get', 'GET', 'HEAD']) as MethodGuardError).allow).toBe('GET, HEAD');
  });

  it('requires JSON on a mutation with a body, and only there', () => {
    expect(checkContentType(request('POST', { 'content-type': 'text/plain' }))?.status).toBe(415);
    expect(checkContentType(request('POST', { 'content-type': 'application/json; charset=utf-8' }))).toBeNull();
    expect(checkContentType(request('POST', { 'content-length': '0' }))).toBeNull();
    expect(checkContentType(request('GET'))).toBeNull();
    expect(checkContentType(request('DELETE'))).toBeNull();
    expect(checkContentType(request('PUT', { 'content-type': 'multipart/form-data; boundary=x' }), ['multipart/form-data'])).toBeNull();
  });

  it('refuses a declared length over the ceiling', () => {
    expect(checkContentLength(request('POST', { 'content-length': '11' }), 10)?.status).toBe(413);
    expect(checkContentLength(request('POST', { 'content-length': '10' }), 10)).toBeNull();
    expect(checkContentLength(request('POST'))).toBeNull();
  });

  it('reads the claimed origin', () => {
    expect(requestOrigin(request('POST', { origin: ' https://a.example/path ' }))).toBe('https://a.example');
    expect(requestOrigin(request('POST', { origin: '::', referer: 'nope' }))).toBeNull();
  });
});
