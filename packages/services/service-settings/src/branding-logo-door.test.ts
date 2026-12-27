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
  createBrandingLogoAddressService,
  registerBrandingLogoDoor,
  storedLogoFileId,
  STANDALONE_IMAGE_SERVICE_NAME,
  BRANDING_LOGO_ADDRESS_SERVICE,
  type BrandingLogoAddressService,
  type BrandingLogoDoorOptions,
  type BrandingLogoImageReader,
  type SavedBrandingLogo,
} from './branding-logo-door.js';
import { brandingLogoDoorOptions, offerBrandingLogo } from './branding-logo-mount.js';
import * as packageRoot from './index.js';
import { SettingsService } from './settings-service.js';
import { brandingSettingsManifest } from './manifests/branding.manifest.js';

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1]);
const SVG_BYTES = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');

type Image = { contentType: string; bytes: Uint8Array; organizationId: string | null; ownerId: string | null };

/**
 * A storage reader over a fixed set of files; a file id it does not hold is
 * refused `not_found`. `inspect` answers the same verdict from the "row" with
 * no bytes; `bytes: 'forbidden'` makes any byte read fail the test.
 */
function readerOver(files: Record<string, Image | string>, opts: { bytes?: 'forbidden' } = {}) {
  const read = vi.fn(async (fileId: string) => {
    if (opts.bytes === 'forbidden') throw new Error(`the bytes of ${fileId} were read`);
    const f = files[fileId];
    if (f === undefined) return { ok: false as const, refusal: 'not_found' };
    if (typeof f === 'string') return { ok: false as const, refusal: f };
    return { ok: true as const, image: f };
  });
  const inspect = vi.fn(async (fileId: string) => {
    const f = files[fileId];
    if (f === undefined) return { ok: false as const, refusal: 'not_found' };
    if (typeof f === 'string') return { ok: false as const, refusal: f };
    return { ok: true as const, file: { organizationId: f.organizationId, ownerId: f.ownerId } };
  });
  return { read, inspect } satisfies BrandingLogoImageReader;
}

/** The saved setting the door reads: written by `u_admin` in `org_1` unless the state says otherwise. */
type LogoState = { logo?: string; savedBy?: string | null; organizationId?: string | null };

function mount(state: LogoState, reader: BrandingLogoImageReader | undefined, logger = { warn: vi.fn() }) {
  const readLogo = async (): Promise<SavedBrandingLogo | undefined> => state.logo === undefined ? undefined : {
    value: state.logo,
    savedBy: state.savedBy === undefined ? 'u_admin' : state.savedBy,
    organizationId: state.organizationId === undefined ? 'org_1' : state.organizationId,
  };
  return mountDoor({ readLogo, reader: () => reader, logger });
}

function mountDoor(opts: BrandingLogoDoorOptions) {
  let handler: RouteHandler | undefined;
  const http: any = { get: vi.fn((path: string, h: RouteHandler) => { if (path === BRANDING_LOGO_DOOR_PATH) handler = h; }) };
  registerBrandingLogoDoor(http, opts);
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

describe('the logo door serves a stored file only when the person who saved the setting uploaded it', () => {
  const STORED = '/api/v1/storage/files/f_logo';
  /** `f_logo`, uploaded by `u_admin` in `org_1`. */
  const files = () => readerOver({ f_logo: image('image/png', PNG_BYTES) });

  /** The settings service, the door and its address service, composed as the settings plugin composes them. */
  function composed(reader: BrandingLogoImageReader, env: Record<string, string> = {}) {
    const svc = new SettingsService({ env });
    svc.registerManifest(brandingSettingsManifest);
    const services: Record<string, unknown> = { [STANDALONE_IMAGE_SERVICE_NAME]: reader };
    const logger = { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const ctx: any = {
      logger,
      getService: (name: string) => { if (name in services) return services[name]; throw new Error(`no ${name}`); },
      registerService: (name: string, impl: unknown) => { services[name] = impl; },
    };
    offerBrandingLogo(ctx, svc);
    const get = mountDoor(brandingLogoDoorOptions(ctx, svc));
    const address = services[BRANDING_LOGO_ADDRESS_SERVICE] as BrandingLogoAddressService;
    /** A row put in the store directly, as a row written before the save checked the uploader would be. */
    const seed = (value: string, updatedBy: string | null) => (svc as any).memory.push({
      namespace: 'branding', key: 'logo_url', scope: 'tenant', user_id: null, organization_id: null,
      value, value_enc: null, encrypted: false, updated_by: updatedBy,
    });
    return { svc, get, address, logger, seed };
  }

  it('a stored row naming a file another person uploaded is not served, and is warned about once', async () => {
    const { get, address, logger, seed } = composed(files());
    seed(STORED, 'u_other');
    const first = await get();
    expect(first._status).toBe(404);
    expect(first._body.error.code).toBe('RESOURCE_NOT_FOUND');
    expect(first._headers['Cache-Control']).toBe('no-store');
    expect((await get())._status).toBe(404);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(await address.publicAddress(STORED, 'https://acme.test')).toBeNull();
  });

  it('the uploader\'s own saved logo is served, and its address is handed out', async () => {
    const { svc, get, address } = composed(files());
    await svc.set('branding', 'logo_url', STORED, { userId: 'u_admin' });
    const res = await get();
    expect(res._status).toBe(200);
    expect(res._body).toBe(PNG_BYTES);
    expect(await address.publicAddress(STORED, 'https://acme.test')).toMatch(/^https:\/\/acme\.test\/api\/v1\/branding\/logo\?v=/);
  });

  it('re-saving the logo value makes the saver its writer; the door then serves it only if that person uploaded it', async () => {
    const { svc, get, address } = composed(files());
    await svc.set('branding', 'logo_url', STORED, { userId: 'u_admin' });
    expect((await get())._status).toBe(200);
    // Another administrator saves the namespace with the logo sent back as it
    // stands and another field changed: the logo's row is written again, by them.
    await svc.setMany('branding', { logo_url: STORED, workspace_name: 'Acme' }, { userId: 'u_other' });
    expect((await svc.getWithRow('branding', 'logo_url', {})).row?.updatedBy).toBe('u_other');
    const res = await get();
    expect(res._status).toBe(404);
    expect(res._body.error.code).toBe('RESOURCE_NOT_FOUND');
    expect(await address.publicAddress(STORED, 'https://acme.test')).toBeNull();
  });

  it('a stored file set by an environment override has no person who saved it and is not served', async () => {
    const { get, address } = composed(files(), { OS_BRANDING_LOGO_URL: STORED });
    const res = await get();
    expect(res._status).toBe(404);
    expect(res._body.error.code).toBe('RESOURCE_NOT_FOUND');
    expect(await address.publicAddress(STORED, 'https://acme.test')).toBeNull();
  });

  it('a row that names no writer is not served', async () => {
    const { get, seed } = composed(files());
    seed(STORED, null);
    expect((await get())._status).toBe(404);
  });

  it('a file of an organization other than the setting row\'s is not served', async () => {
    const res = await mount({ logo: STORED, savedBy: 'u_admin', organizationId: 'org_2' }, files())();
    expect(res._status).toBe(404);
    expect(res._body.error.code).toBe('RESOURCE_NOT_FOUND');
    expect(res._headers['Cache-Control']).toBe('no-store');
  });

  it('an external logo still redirects, whoever saved it', async () => {
    const { get, address, seed } = composed(files());
    seed('https://cdn.example.com/logo.svg', null);
    const res = await get();
    expect(res._status).toBe(302);
    expect(res._headers.Location).toBe('https://cdn.example.com/logo.svg');
    expect(await address.publicAddress('https://cdn.example.com/logo.svg', 'https://acme.test')).toBeUndefined();
  });

  it('the address service hands out nothing for a stored value the door does not read', async () => {
    const reader = files();
    const service = createBrandingLogoAddressService({
      readLogo: async () => ({ value: '/api/v1/storage/files/f_other', savedBy: 'u_admin', organizationId: 'org_1' }),
      reader: () => reader,
    });
    expect(await service.publicAddress(STORED, 'https://acme.test')).toBeNull();
  });
});

describe('a host mounts the door once per environment, from the package root', () => {
  it('each mount serves the logo saved on the kernel it was given, needing only that kernel\'s services', async () => {
    const kernel = async (fileId: string, bytes: Uint8Array) => {
      const settings = new SettingsService({ env: {} });
      settings.registerManifest(brandingSettingsManifest);
      await settings.set('branding', 'logo_url', `/api/v1/storage/files/${fileId}`, { userId: 'u_admin' });
      const reader = readerOver({ [fileId]: image('image/png', bytes) });
      // `getService` alone: a host may hand over a kernel with no logger of its own.
      const getService = <T>(name: string): T => {
        if (name === STANDALONE_IMAGE_SERVICE_NAME) return reader as T;
        throw new Error(`no ${name}`);
      };
      return mountDoor(packageRoot.brandingLogoDoorOptions({ getService }, settings));
    };
    const other = Uint8Array.from([...PNG_BYTES, 2]);
    const [acme, globex] = [await kernel('f_acme', PNG_BYTES), await kernel('f_globex', other)];
    const [a, g] = await Promise.all([acme(), globex()]);
    expect([a._status, a._body]).toEqual([200, PNG_BYTES]);
    expect([g._status, g._body]).toEqual([200, other]);
  });
});

describe('the address runtime config hands out is judged from the file row, with no byte read', () => {
  const STORED = '/api/v1/storage/files/f_logo';
  const ORIGIN = 'https://acme.test';
  /** `f_logo`, uploaded by `u_admin` in `org_1`; any byte read fails the test. */
  const rowOnly = (files: Record<string, Image | string> = { f_logo: image('image/png', PNG_BYTES) }) =>
    readerOver(files, { bytes: 'forbidden' });
  const serviceOver = (reader: ReturnType<typeof readerOver>, saved: Partial<SavedBrandingLogo> = {}) =>
    createBrandingLogoAddressService({
      readLogo: async () => ({ value: STORED, savedBy: 'u_admin', organizationId: 'org_1', ...saved }),
      reader: () => reader,
    });

  it('the uploader\'s own saved logo gets the door\'s address, from the row alone', async () => {
    const reader = rowOnly();
    expect(await serviceOver(reader).publicAddress(STORED, ORIGIN)).toBe(brandingLogoPublicAddress(STORED, ORIGIN));
    expect(reader.inspect).toHaveBeenCalledWith('f_logo');
    expect(reader.read).not.toHaveBeenCalled();
  });

  it('each value the door refuses by its rows gets no address, and no byte is read', async () => {
    const cases: Array<[string, ReturnType<typeof readerOver>, Partial<SavedBrandingLogo>]> = [
      ['another person uploaded it', rowOnly(), { savedBy: 'u_other' }],
      ['no row names a writer', rowOnly(), { savedBy: null }],
      ['an override or a default: no row', rowOnly(), { savedBy: null, organizationId: null }],
      ['the file is another organization\'s', rowOnly(), { organizationId: 'org_2' }],
      ['the saved value is another file', rowOnly(), { value: '/api/v1/storage/files/f_other' }],
      ...(['not_found', 'not_committed', 'record_owned', 'too_large', 'not_an_image'] as const).map(
        (refusal): [string, ReturnType<typeof readerOver>, Partial<SavedBrandingLogo>] => [`the row is refused: ${refusal}`, rowOnly({ f_logo: refusal }), {}],
      ),
    ];
    for (const [why, reader, saved] of cases) {
      expect(await serviceOver(reader, saved).publicAddress(STORED, ORIGIN), why).toBeNull();
      expect(reader.read, why).not.toHaveBeenCalled();
    }
  });

  it('composed by the settings plugin, the address reads no byte, and the door still reads the bytes', async () => {
    const reader = rowOnly();
    const svc = new SettingsService({ env: {} });
    svc.registerManifest(brandingSettingsManifest);
    const services: Record<string, unknown> = { [STANDALONE_IMAGE_SERVICE_NAME]: reader };
    const ctx: any = {
      logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
      getService: (name: string) => { if (name in services) return services[name]; throw new Error(`no ${name}`); },
      registerService: (name: string, impl: unknown) => { services[name] = impl; },
    };
    offerBrandingLogo(ctx, svc);
    (svc as any).memory.push({
      namespace: 'branding', key: 'logo_url', scope: 'tenant', user_id: null, organization_id: null,
      value: STORED, value_enc: null, encrypted: false, updated_by: 'u_admin',
    });
    const address = services[BRANDING_LOGO_ADDRESS_SERVICE] as BrandingLogoAddressService;
    expect(await address.publicAddress(STORED, ORIGIN)).toBe(brandingLogoPublicAddress(STORED, ORIGIN));
    expect(reader.read).not.toHaveBeenCalled();
    // The door is where the bytes are read: with the bytes unreadable it answers 500, not the image.
    expect((await mountDoor(brandingLogoDoorOptions(ctx, svc))())._status).toBe(500);
    expect(reader.read).toHaveBeenCalledWith('f_logo');
  });
});

describe('SettingsService.getWithRow over a real settings service', () => {
  const fresh = (env: Record<string, string> = {}) => {
    const svc = new SettingsService({ env });
    svc.registerManifest(brandingSettingsManifest);
    return svc;
  };
  const push = (svc: SettingsService, row: { scope: 'global' | 'tenant'; value: unknown; updated_by: string | null; organization_id?: string | null }) =>
    (svc as any).memory.push({
      namespace: 'branding', key: 'workspace_name', user_id: null, organization_id: null,
      value_enc: null, encrypted: false, ...row,
    });

  it('a stored tenant row answers its writer and its organization', async () => {
    const svc = fresh();
    await svc.set('branding', 'workspace_name', 'Acme', { userId: 'u_admin', tenantId: 'org_1' });
    const { resolved, row } = await svc.getWithRow('branding', 'workspace_name', { tenantId: 'org_1' });
    expect(resolved).toMatchObject({ value: 'Acme', source: 'tenant' });
    expect(row).toEqual({ updatedBy: 'u_admin', organizationId: 'org_1' });
  });

  it('with a global and a tenant row, it answers the row of the rung that is effective', async () => {
    const svc = fresh();
    push(svc, { scope: 'tenant', value: 'Tenant name', updated_by: 'u_tenant' });
    push(svc, { scope: 'global', value: 'Global name', updated_by: 'u_global' });
    const both = await svc.getWithRow('branding', 'workspace_name', {});
    expect(both.resolved).toMatchObject({ value: 'Global name', source: 'global' });
    expect(both.row?.updatedBy).toBe('u_global');

    // A global row with no value is a rung below which the tenant row answers.
    const svc2 = fresh();
    push(svc2, { scope: 'global', value: null, updated_by: 'u_global' });
    push(svc2, { scope: 'tenant', value: 'Tenant name', updated_by: 'u_tenant' });
    const fallen = await svc2.getWithRow('branding', 'workspace_name', {});
    expect(fallen.resolved).toMatchObject({ value: 'Tenant name', source: 'tenant' });
    expect(fallen.row?.updatedBy).toBe('u_tenant');
  });

  it('the declared default answers no row', async () => {
    const { resolved, row } = await fresh().getWithRow('branding', 'workspace_name', {});
    expect(resolved.source).toBe('default');
    expect(row).toBeUndefined();
  });

  it('an environment override answers no row, even over a stored one', async () => {
    const svc = fresh({ OS_BRANDING_WORKSPACE_NAME: 'From env' });
    push(svc, { scope: 'tenant', value: 'Stored name', updated_by: 'u_admin' });
    const { resolved, row } = await svc.getWithRow('branding', 'workspace_name', {});
    expect(resolved.value).toBe('From env');
    expect(row).toBeUndefined();
  });
});
