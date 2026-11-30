import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ACTIVE_CONTENT_MEDIA_TYPES, defineContract, defineEndpoint } from '@rexezuge/contracts';
import { createApiApp } from './createApiApp.ts';

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };

const contract = defineContract({
  wild: defineEndpoint({
    method: 'POST',
    path: '/user/wild',
    auth: 'public',
    body: { kind: 'multipart', files: { f: { maxBytes: 200, mediaTypes: ['image/*', 'text/*', 'video/*', 'audio/*'] } } },
    response: z.object({ type: z.string() }),
  }),
  exact: defineEndpoint({
    method: 'POST',
    path: '/user/exact',
    auth: 'public',
    body: { kind: 'multipart', files: { f: { maxBytes: 200, mediaTypes: ['image/svg+xml', 'text/html', 'text/plain'] } } },
    response: z.object({ type: z.string() }),
  }),
});

const app = createApiApp({
  logger: () => silent,
  docs: false,
  hardening: { origin: { allowMissingOrigin: true }, maxBodyBytes: 4096 },
  routes: (_a, { registerContract }) =>
    registerContract(contract, { wild: ({ body }) => ({ type: body.files.f.type }), exact: ({ body }) => ({ type: body.files.f.type }) }),
});

const post = async (path: string, content: string, type: string): Promise<number> => {
  const form = new FormData();
  form.append('f', new File([content], 'f', { type }));
  return (await app.request(path, { method: 'POST', body: form })).status;
};

describe('a wildcard family never admits active content', () => {
  it.each(
    [...ACTIVE_CONTENT_MEDIA_TYPES, 'application/rss+xml', 'image/x-custom+xml'].filter(
      (type) => /^(?:image|text)\//.test(type) || type.endsWith('+xml'),
    ),
  )('refuses a declared %s with 415', async (type) => {
    expect(await post('/user/wild', 'plain', type)).toBe(415);
  });

  it('refuses the families themselves declared as a type, with parameters stripped', async () => {
    expect(await post('/user/wild', 'x', 'TEXT/HTML; charset=utf-8')).toBe(415);
    expect(await post('/user/wild', 'x', 'image/SVG+XML')).toBe(415);
  });

  it.each([
    ['<?xml version="1.0"?><svg/>', 'text/plain'],
    ['<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/png'],
    ['﻿  \n<!DOCTYPE html><html>', 'text/plain'],
    ['<html><script>1</script>', 'text/csv'],
    ['<HTML>', 'video/mp4'],
  ])('refuses bytes that sniff as SVG, HTML or XML (%j declared %s)', async (content, type) => {
    expect(await post('/user/wild', content, type)).toBe(415);
  });

  it('still admits ordinary family members', async () => {
    expect(await post('/user/wild', 'a,b\n1,2', 'text/csv')).toBe(200);
    expect(await post('/user/wild', 'hello <svg> in prose', 'text/plain')).toBe(200);
    expect(await post('/user/wild', 'x', 'video/mp4')).toBe(200);
  });
});

describe('listing the type exactly is the only way in', () => {
  it('admits an exactly listed active type, sniffing aside', async () => {
    expect(await post('/user/exact', '<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/svg+xml')).toBe(200);
    expect(await post('/user/exact', '<!doctype html><html>', 'text/html')).toBe(200);
    expect(await post('/user/exact', '<svg/>', 'text/plain')).toBe(200);
  });

  it('still refuses a type that is not listed', async () => {
    expect(await post('/user/exact', '<svg/>', 'text/xml')).toBe(415);
  });
});
