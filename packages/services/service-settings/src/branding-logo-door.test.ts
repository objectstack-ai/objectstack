// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The branding logo door, `GET /api/v1/branding/logo` (ruling D on the
 * logo-upload card): it serves the set logo anonymously, only the set logo,
 * with a sandbox CSP; it redirects to an external logo without fetching it;
 * and its write predicate refuses a stored logo it would not serve.
 */

import { describe, it, expect, vi } from 'vitest';
import type { IHttpRequest, IHttpResponse, RouteHandler } from '@objectstack/spec/contracts';
import {
  BRANDING_LOGO_CSP,
  BRANDING_LOGO_DOOR_PATH,
  brandingLogoPublicAddress,
  brandingLogoWritePredicate,
  registerBrandingLogoDoor,
  storedLogoFileId,
  type BrandingLogoImageReader,
} from './branding-logo-door.js';

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1]);
const SVG_BYTES = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');

type Image = { contentType: string; bytes: Uint8Array; organizationId: string | null; ownerId: string | null };

/** A storage reader over a fixed set of files; a file id it does not hold is refused `not_found`. */
function readerOver(files: Record<string, Image | string>) {
  const read = vi.fn(async (fileId: string) => {
    const f = files[fileId];
    if (f === undefined) return { ok: false as const, refusal: 'not_found' };
    if (typeof f === 'string') return { ok: false as const, refusal: f };
    return { ok: true as const, image: f };
  });
  return { read } satisfies BrandingLogoImageReader;
}

function mount(state: { logo?: string }, reader: BrandingLogoImageReader | undefined) {
  let handler: RouteHandler | undefined;
  const http: any = { get: vi.fn((path: string, h: RouteHandler) => { if (path === BRANDING_LOGO_DOOR_PATH) handler = h; }) };
  registerBrandingLogoDoor(http, { readLogoUrl: async () => state.logo, reader: () => reader, logger: { warn: vi.fn() } });
  return async (query: Record<string, string> = {}) => {
    const res: any = {
      _status: 200, _headers: {} as Record<string, string>, _body: undefined as unknown,
      json(d: unknown) { res._body = d; }, send(d: unknown) { res._body = d; },
      status(c: number) { res._status = c; return res; },
      header(n: string, v: string) { res._headers[n] = v; return res; },
    };
    // No identity anywhere on the request: the door is anonymous.
    await handler!({ params: {}, query, headers: {}, method: 'GET', path: BRANDING_LOGO_DOOR_PATH } as IHttpRequest, res as IHttpResponse);
    return res;
  };
}

const image = (contentType: string, bytes: Uint8Array): Image => ({ contentType, bytes, organizationId: 'org_1', ownerId: 'u_admin' });

describe('GET /api/v1/branding/logo', () => {
  it('serves the set logo to an anonymous caller, with nosniff, a sandbox CSP and a short cache', async () => {
    const reader = readerOver({ f_png: image('image/png', PNG_BYTES) });
    const get = mount({ logo: '/api/v1/storage/files/f_png' }, reader);
    const res = await get({ v: 'abc' });
    expect(res._status).toBe(200);
    expect(res._body).toBe(PNG_BYTES);
    expect(res._headers['Content-Type']).toBe('image/png');
    expect(res._headers['X-Content-Type-Options']).toBe('nosniff');
    expect(res._headers['Content-Security-Policy']).toBe(BRANDING_LOGO_CSP);
    expect(res._headers['Cache-Control']).toBe('public, max-age=60');
    expect(reader.read).toHaveBeenCalledWith('f_png');
  });

  it('an SVG logo is answered with the sandbox CSP and no script source', async () => {
    const get = mount({ logo: '/api/v1/storage/files/f_svg' }, readerOver({ f_svg: image('image/svg+xml', SVG_BYTES) }));
    const res = await get();
    expect(res._status).toBe(200);
    expect(res._headers['Content-Type']).toBe('image/svg+xml');
    const csp = res._headers['Content-Security-Policy'];
    expect(csp).toMatch(/(^|;\s*)sandbox(\s*;|$)/);
    expect(csp).toMatch(/default-src 'none'/);
    expect(csp).not.toMatch(/script-src/);
  });

  it('after the logo is replaced, the old file is not served through the door', async () => {
    const state = { logo: '/api/v1/storage/files/f_old' };
    const reader = readerOver({ f_old: image('image/png', PNG_BYTES), f_new: image('image/svg+xml', SVG_BYTES) });
    const get = mount(state, reader);
    expect((await get())._body).toBe(PNG_BYTES);
    state.logo = '/api/v1/storage/files/f_new';
    reader.read.mockClear();
    const res = await get();
    expect(res._body).toBe(SVG_BYTES);
    expect(reader.read.mock.calls).toEqual([['f_new']]);
  });

  it('no request input reaches another file: the id comes from the setting alone', async () => {
    const reader = readerOver({ f_logo: image('image/png', PNG_BYTES) });
    const get = mount({ logo: '/api/v1/storage/files/f_logo' }, reader);
    expect((await get({ v: 'f_secret' }))._body).toBe(PNG_BYTES);
    expect(reader.read.mock.calls).toEqual([['f_logo']]);
  });

  it('refuses an unknown query parameter before reading anything', async () => {
    const reader = readerOver({ f_logo: image('image/png', PNG_BYTES) });
    const get = mount({ logo: '/api/v1/storage/files/f_logo' }, reader);
    const res = await get({ fileId: 'f_secret' });
    expect(res._status).toBe(400);
    expect(res._body.error.code).toBe('VALIDATION_ERROR');
    expect(reader.read).not.toHaveBeenCalled();
  });

  it('no logo set answers 404', async () => {
    const res = await mount({}, readerOver({}))();
    expect(res._status).toBe(404);
    expect(res._body.error.code).toBe('RESOURCE_NOT_FOUND');
  });

  it('a stored logo the reader refuses (wrong type, oversize, a record file) answers 404', async () => {
    for (const refusal of ['not_an_image', 'too_large', 'record_owned']) {
      const res = await mount({ logo: '/api/v1/storage/files/f_bad' }, readerOver({ f_bad: refusal }))();
      expect(res._status).toBe(404);
      expect(res._body.error.code).toBe('RESOURCE_NOT_FOUND');
    }
  });

  it('an external logo is a client redirect; the server never reads it', async () => {
    const reader = readerOver({});
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const res = await mount({ logo: 'https://cdn.example.com/logo.svg' }, reader)();
    expect(res._status).toBe(302);
    expect(res._headers.Location).toBe('https://cdn.example.com/logo.svg');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(reader.read).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('path tricks and non-http values are neither read nor redirected to', async () => {
    for (const logo of [
      '/api/v1/storage/files/f_logo/../f_secret',
      '/api/v1/storage/files/f_logo?x=1',
      '/api/v1/storage/files/f%2Fsecret',
      '/api/v1/storage/files/f_logo/url',
      'javascript://alert(1)',
      'data:image/svg+xml;base64,PHN2Zy8+',
      '/brand/logo.svg',
    ]) {
      const reader = readerOver({ f_logo: image('image/png', PNG_BYTES) });
      const res = await mount({ logo }, reader)();
      expect(res._status, logo).toBe(404);
      expect(reader.read, logo).not.toHaveBeenCalled();
    }
  });
});

describe('the address anonymous readers are handed', () => {
  it('a stored logo becomes the door, absolute, keyed on the value', () => {
    const a = brandingLogoPublicAddress('/api/v1/storage/files/f_old', 'https://acme.test');
    const b = brandingLogoPublicAddress('/api/v1/storage/files/f_new', 'https://acme.test');
    expect(a).toMatch(/^https:\/\/acme\.test\/api\/v1\/branding\/logo\?v=[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain('f_old');
  });

  it('any other value is not rewritten', () => {
    expect(brandingLogoPublicAddress('https://cdn.example.com/l.png', 'https://acme.test')).toBeUndefined();
    expect(storedLogoFileId('/api/v1/storage/files/a/b')).toBeUndefined();
  });
});

describe('the branding.logo_url write predicate', () => {
  const ask = (reader: BrandingLogoImageReader | undefined, next: unknown, userId = 'u_admin', organizationId: string | null = 'org_1') =>
    brandingLogoWritePredicate(() => reader)({
      namespace: 'branding', key: 'logo_url', next, current: null, organizationId, ctx: { userId, enforced: true },
    });

  it('admits the uploader\'s own image in the same organization', async () => {
    expect(await ask(readerOver({ f: image('image/png', PNG_BYTES) }), '/api/v1/storage/files/f')).toBeUndefined();
  });

  it('refuses a wrong-type or oversize upload, naming the reason', async () => {
    const wrong = await ask(readerOver({ f: 'not_an_image' }), '/api/v1/storage/files/f');
    expect(wrong).toMatchObject({ constraint: { reason: 'not_an_image' } });
    const big = await ask(readerOver({ f: 'too_large' }), '/api/v1/storage/files/f');
    expect(big).toMatchObject({ constraint: { reason: 'too_large' } });
  });

  it('refuses someone else\'s upload, and another organization\'s file reads as missing', async () => {
    expect(await ask(readerOver({ f: image('image/png', PNG_BYTES) }), '/api/v1/storage/files/f', 'u_other'))
      .toMatchObject({ constraint: { reason: 'not_yours' } });
    expect(await ask(readerOver({ f: image('image/png', PNG_BYTES) }), '/api/v1/storage/files/f', 'u_admin', 'org_2'))
      .toMatchObject({ constraint: { reason: 'not_found' } });
  });

  it('a stored-file logo is saved only by the person who uploaded it: a write with no acting person is refused it', async () => {
    const system = (next: unknown) => brandingLogoWritePredicate(() => readerOver({ f: image('image/png', PNG_BYTES) }))({
      namespace: 'branding', key: 'logo_url', next, current: null, organizationId: 'org_1', ctx: { enforced: false },
    });
    expect(await system('/api/v1/storage/files/f')).toMatchObject({ constraint: { reason: 'not_yours' } });
    expect(await system('https://cdn.example.com/l.png')).toBeUndefined();
  });

  it('leaves a value that is not a stored logo to the url grammar', async () => {
    expect(await ask(undefined, 'https://cdn.example.com/l.png')).toBeUndefined();
    expect(await ask(undefined, null)).toBeUndefined();
    expect(await ask(undefined, '/api/v1/storage/files/f')).toMatchObject({ constraint: { reason: 'no_storage' } });
  });
});
