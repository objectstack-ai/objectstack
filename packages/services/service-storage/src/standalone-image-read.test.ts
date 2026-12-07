// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The standalone-image reader behind the branding logo door: what it serves,
 * what it refuses, and that serving a file through it leaves the storage
 * download door's answer to an anonymous caller unchanged (`401`).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { IHttpRequest, IHttpResponse, RouteHandler } from '@objectstack/spec/contracts';
import { LocalStorageAdapter } from './local-storage-adapter.js';
import { StorageMetadataStore, type FileRecord } from './metadata-store.js';
import { registerStorageRoutes } from './storage-routes.js';
import {
  STANDALONE_IMAGE_MAX_BYTES,
  createStandaloneImageReader,
  inspectStandaloneImage,
  readStandaloneImage,
  sniffImageType,
} from './standalone-image-read.js';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const SVG = new TextEncoder().encode('<?xml version="1.0"?>\n<!-- logo -->\n<svg xmlns="http://www.w3.org/2000/svg"></svg>');
const HTML = new TextEncoder().encode('<html><script>alert(1)</script></html>');

describe('sniffImageType — the type is judged from the bytes', () => {
  it('recognises the four served types', () => {
    expect(sniffImageType(PNG)).toBe('image/png');
    expect(sniffImageType(JPEG)).toBe('image/jpeg');
    expect(sniffImageType(WEBP)).toBe('image/webp');
    expect(sniffImageType(SVG)).toBe('image/svg+xml');
  });

  it('answers null for anything else', () => {
    expect(sniffImageType(HTML)).toBeNull();
    expect(sniffImageType(new TextEncoder().encode('GIF89a'))).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });
});

describe('readStandaloneImage', () => {
  let rootDir: string;
  let adapter: LocalStorageAdapter;
  let store: StorageMetadataStore;

  const put = async (rec: Partial<FileRecord> & { id: string; name: string }, bytes: Uint8Array) => {
    const key = `uploads/${rec.id}`;
    await adapter.upload(key, Buffer.from(bytes));
    await store.createFile({
      key, status: 'committed', acl: 'private', scope: 'user', size: bytes.byteLength,
      owner_id: 'u_admin', organization_id: 'org_1', ...rec,
    } as FileRecord);
  };

  beforeEach(async () => {
    rootDir = join(tmpdir(), `os-standalone-image-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await fs.mkdir(rootDir, { recursive: true });
    adapter = new LocalStorageAdapter({ rootDir, signingSecret: 'test-secret' });
    store = new StorageMetadataStore(null);
  });

  afterEach(async () => {
    await fs.rm(rootDir, { recursive: true, force: true });
  });

  it('serves a committed, record-free image with the sniffed type and its owner', async () => {
    await put({ id: 'f_svg', name: 'logo.svg', mime_type: 'text/html' }, SVG);
    const read = await readStandaloneImage(store, adapter, 'f_svg');
    expect(read).toMatchObject({ ok: true, image: { contentType: 'image/svg+xml', ownerId: 'u_admin', organizationId: 'org_1' } });
    if (read.ok) expect(Buffer.from(read.image.bytes).equals(Buffer.from(SVG))).toBe(true);
  });

  it('refuses an id that is not one path segment, without a lookup', async () => {
    const spy = vi.spyOn(store, 'getFile');
    for (const id of ['../x', 'a/b', 'a?b', '', 'a%2Fb']) {
      expect(await readStandaloneImage(store, adapter, id)).toEqual({ ok: false, refusal: 'not_found' });
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuses a missing, pending or tombstoned file', async () => {
    await put({ id: 'f_pending', name: 'a.png', status: 'pending' }, PNG);
    await put({ id: 'f_gone', name: 'a.png', deleted_at: '2026-01-01T00:00:00Z' }, PNG);
    expect(await readStandaloneImage(store, adapter, 'f_none')).toEqual({ ok: false, refusal: 'not_found' });
    expect(await readStandaloneImage(store, adapter, 'f_pending')).toEqual({ ok: false, refusal: 'not_committed' });
    expect(await readStandaloneImage(store, adapter, 'f_gone')).toEqual({ ok: false, refusal: 'not_committed' });
  });

  it('refuses a file a record owns or last owned', async () => {
    await put({ id: 'f_att', name: 'a.png', scope: 'attachments' }, PNG);
    await put({ id: 'f_ref', name: 'a.png', ref_object: 'contact', ref_id: 'c1', ref_field: 'photo' }, PNG);
    await put({ id: 'f_rel', name: 'a.png', released_ref_object: 'contact', released_ref_id: 'c1' }, PNG);
    for (const id of ['f_att', 'f_ref', 'f_rel']) {
      expect(await readStandaloneImage(store, adapter, id)).toEqual({ ok: false, refusal: 'record_owned' });
    }
  });

  it('refuses a wrong-type file: a non-image extension, or content that is not the type its name says', async () => {
    await put({ id: 'f_html_svg', name: 'logo.svg' }, HTML);
    await put({ id: 'f_svg_png', name: 'logo.png' }, SVG);
    await put({ id: 'f_pdf', name: 'logo.pdf' }, PNG);
    for (const id of ['f_html_svg', 'f_svg_png', 'f_pdf']) {
      expect(await readStandaloneImage(store, adapter, id)).toEqual({ ok: false, refusal: 'not_an_image' });
    }
  });

  it('refuses an oversize file, by its row before any download and by the bytes read', async () => {
    const big = new Uint8Array(STANDALONE_IMAGE_MAX_BYTES + 1);
    big.set(PNG);
    await put({ id: 'f_big', name: 'a.png' }, big);
    const download = vi.spyOn(adapter, 'download');
    expect(await readStandaloneImage(store, adapter, 'f_big')).toEqual({ ok: false, refusal: 'too_large' });
    expect(download).not.toHaveBeenCalled();
    // A row that understates its size is caught on the bytes.
    await put({ id: 'f_liar', name: 'a.png', size: 10 }, big);
    expect(await readStandaloneImage(store, adapter, 'f_liar')).toEqual({ ok: false, refusal: 'too_large' });
  });

  it('inspect judges the same row rule as read, and downloads no byte', async () => {
    const big = new Uint8Array(STANDALONE_IMAGE_MAX_BYTES + 1);
    await put({ id: 'f_ok', name: 'logo.png' }, PNG);
    await put({ id: 'f_pending', name: 'a.png', status: 'pending' }, PNG);
    await put({ id: 'f_att', name: 'a.png', scope: 'attachments' }, PNG);
    await put({ id: 'f_rel', name: 'a.png', released_ref_object: 'contact', released_ref_id: 'c1' }, PNG);
    await put({ id: 'f_big', name: 'a.png' }, big);
    await put({ id: 'f_pdf', name: 'logo.pdf' }, PNG);
    const download = vi.spyOn(adapter, 'download').mockRejectedValue(new Error('inspect read the bytes'));
    expect(await inspectStandaloneImage(store, 'f_ok')).toEqual({
      ok: true, file: { fileId: 'f_ok', declaredType: 'image/png', ownerId: 'u_admin', organizationId: 'org_1' },
    });
    const refused: Array<[string, string]> = [
      ['f_none', 'not_found'], ['../x', 'not_found'], ['f_pending', 'not_committed'], ['f_att', 'record_owned'],
      ['f_rel', 'record_owned'], ['f_big', 'too_large'], ['f_pdf', 'not_an_image'],
    ];
    for (const [id, refusal] of refused) {
      expect(await inspectStandaloneImage(store, id), id).toEqual({ ok: false, refusal });
    }
    expect(download).not.toHaveBeenCalled();
    // The registered reader offers the same verb.
    expect(typeof createStandaloneImageReader(() => null, () => adapter).inspect).toBe('function');
  });
});

describe('the storage download door is unchanged for the same file', () => {
  function createMockHttpServer() {
    const routes = new Map<string, RouteHandler>();
    return {
      get: vi.fn((path: string, handler: RouteHandler) => { routes.set(`GET:${path}`, handler); }),
      post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
      listen: vi.fn(), close: vi.fn(),
      handler: (path: string) => routes.get(`GET:${path}`)!,
    };
  }

  it('an anonymous caller is refused 401 at /files/:fileId while the reader serves the logo', async () => {
    const rootDir = join(tmpdir(), `os-standalone-door-${Date.now()}`);
    await fs.mkdir(rootDir, { recursive: true });
    try {
      const adapter = new LocalStorageAdapter({ rootDir, signingSecret: 'test-secret' });
      const store = new StorageMetadataStore(null);
      await adapter.upload('uploads/f_logo', Buffer.from(PNG));
      await store.createFile({
        id: 'f_logo', key: 'uploads/f_logo', name: 'logo.png', status: 'committed', acl: 'private',
        scope: 'user', size: PNG.byteLength, owner_id: 'u_admin',
      });
      const http = createMockHttpServer();
      registerStorageRoutes(http as any, adapter, store, {
        basePath: '/api/v1/storage',
        resolveSession: async () => null,
      });
      const req = { params: { fileId: 'f_logo' }, query: {}, headers: {}, method: 'GET', path: '/api/v1/storage/files/f_logo' } as unknown as IHttpRequest;
      const res: any = {
        _status: 200, _json: null, _headers: {},
        json(d: any) { res._json = d; }, send(d: any) { res._sent = d; },
        status(c: number) { res._status = c; return res; },
        header(n: string, v: string) { res._headers[n] = v; return res; },
      };
      await http.handler('/api/v1/storage/files/:fileId')(req, res as IHttpResponse);
      expect(res._status).toBe(401);
      expect(res._headers.Location).toBeUndefined();
      expect((await store.getFile('f_logo'))?.acl).toBe('private');
      expect((await readStandaloneImage(store, adapter, 'f_logo')).ok).toBe(true);
    } finally {
      await fs.rm(rootDir, { recursive: true, force: true });
    }
  });
});
