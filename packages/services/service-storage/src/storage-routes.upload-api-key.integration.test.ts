// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The upload routes take an API key as its owner.
 *
 * An integration holding a key could create a record on the data API and was
 * refused `401` when it asked to upload the record's file. Each step of an
 * upload now answers the key as it answers its owner's session: start, bytes,
 * commit, attach, and the record write that names the file.
 *
 * ## What is pinned
 *
 *  - both upload shapes end to end under every spelling of the key, the rows
 *    stamped with the key's owner and organization;
 *  - a key is worth what its owner is worth: another person's upload, and an
 *    attach the owner may not make, are refused as the owner's session is;
 *  - on EVERY upload route, a key the shared admission refuses is refused, and
 *    nothing is stored;
 *  - a request whose session names somebody keeps that identity, and an upload
 *    link still takes a session alone.
 *
 * One real `ObjectQL` engine over sqlite `:memory:` and the booted plugin. The
 * key, its owner and the memberships are canned rows, because their objects
 * belong to packages this one does not load.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { hashApiKey } from '@objectstack/core';
import type { RouteHandler } from '@objectstack/spec/contracts';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { StorageServicePlugin } from './storage-service-plugin.js';
import { DEFAULT_ORGANIZATION_ID as ORG, installDefaultOrganization } from './default-organization.testkit.js';

const BASE = '/api/v1/storage';
const SYS = { isSystem: true };
const FUTURE = '2999-01-01T00:00:00.000Z';
const OWNER = 'u_owner';
const OTHER = 'u_other';
const NO_ATTACH = 'u_no_attach';

type Row = Record<string, unknown>;
const key = (name: string, user: string, over: Row = {}): Row => ({
  id: `key_${name}`, key: hashApiKey(`osk_${name}`), prefix: `osk_${name}`, user_id: user,
  active_organization_id: ORG, revoked: false, expires_at: FUTURE, last_used_at: new Date().toISOString(), ...over,
});

const CANNED: Record<string, Row[]> = {
  sys_api_key: [
    key('live', OWNER),
    key('other', OTHER),
    key('no_attach', NO_ATTACH),
    // A permission set named on the key adds to its owner's; it is not the admin it names here.
    key('scoped', OTHER, { scopes: '["admin_full_access"]' }),
    key('revoked', OWNER, { revoked: true }),
    key('expired', OWNER, { expires_at: '2000-01-01T00:00:00.000Z' }),
    key('idle', OWNER, { last_used_at: '2001-01-01T00:00:00.000Z' }),
    key('banned', 'u_banned'),
    key('absent', 'u_absent'),
    key('exmember', 'u_exmember'),
    key('orgless', OWNER, { active_organization_id: null }),
  ],
  sys_user: [OWNER, OTHER, NO_ATTACH, 'u_exmember'].map((id) => ({ id }) as Row).concat({ id: 'u_banned', banned: true }),
  sys_member: [OWNER, OTHER, NO_ATTACH, 'u_banned'].map((user_id) => ({ user_id, organization_id: ORG, role: 'member' })),
};

/** Equality and `$in`, the shapes the key admission issues; any other is refused loudly. */
function matches(row: Row, where: unknown): boolean {
  return Object.entries((where ?? {}) as Row).every(([field, cond]) => {
    if (field.startsWith('$')) throw new Error(`fixture: unsupported combinator ${field}`);
    if (cond === null || typeof cond !== 'object') return (row[field] ?? null) === (cond ?? null);
    const list = (cond as { $in?: unknown[] }).$in;
    if (!Array.isArray(list)) throw new Error(`fixture: unsupported operator on ${field}`);
    return list.includes(row[field]);
  });
}

const quiet = () => ({
  info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn(),
  trace: vi.fn(), fatal: vi.fn(), child() { return this; },
});

/** Every spelling of a key the data API reads. */
const SPELLINGS: Array<[string, (raw: string) => Record<string, string>]> = [
  ['x-api-key', (raw) => ({ 'x-api-key': raw })],
  ['Authorization: Bearer', (raw) => ({ authorization: `Bearer ${raw}` })],
  ['Authorization: ApiKey', (raw) => ({ authorization: `ApiKey ${raw}` })],
];
const withKey = (name: string) => ({ 'x-api-key': `osk_${name}` });

describe('the upload routes take an API key as its owner', () => {
  let rootDir: string;
  let engine: ObjectQL;
  const routes = new Map<string, RouteHandler>();
  /** What the deployment answers, moved by a case. */
  const world = { posture: 'single' as 'single' | 'isolated', keyStoreDown: false };

  beforeAll(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    rootDir = join(tmpdir(), `os-upload-key-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await fs.mkdir(rootDir, { recursive: true });
    engine = new ObjectQL({ logger: quiet() } as any);
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }) as any, true);
    await engine.init();

    const dataEngine = new Proxy(engine, {
      get(target, prop) {
        if (prop === 'find') {
          return async (object: string, query?: EngineQueryOptions) => {
            if (object === 'sys_api_key' && world.keyStoreDown) throw new Error('connection lost');
            if (target.getSchema(object)) return target.find(object, query);
            return (CANNED[object] ?? []).filter((row) => matches(row, query?.where));
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

    const services = new Map<string, unknown>();
    const hooks: Array<[string, () => Promise<void> | void]> = [];
    const mount = (m: string) => (path: string, handler: RouteHandler) => { routes.set(`${m} ${path}`, handler); };
    const getService = <T>(name: string): T => {
      if (!services.has(name)) throw new Error(`service '${name}' not registered`);
      return services.get(name) as T;
    };
    const ctx = {
      logger: quiet(),
      registerService: (name: string, svc: unknown) => { services.set(name, svc); },
      getService,
      hook: (event: string, fn: () => Promise<void> | void) => { hooks.push([event, fn]); },
      getKernel: () => ({ getServiceAsync: async (name: string) => getService(name) }),
    };
    services.set('objectql', dataEngine);
    services.set('tenancy', { get posture() { return world.posture; } });
    services.set('http-server', {
      get: mount('GET'), post: mount('POST'), put: mount('PUT'),
      delete: vi.fn(), patch: vi.fn(), use: vi.fn(), listen: vi.fn(), close: vi.fn(),
    });
    services.set('manifest', { register: (manifest: any) => engine.registerApp(manifest) });
    services.set('auth', {
      api: {
        getSession: async ({ headers }: { headers: Headers }) => {
          const userId = headers.get('x-test-user');
          return userId ? { user: { id: userId }, session: { userId, activeOrganizationId: ORG } } : null;
        },
      },
      resolveApiKeyLifecyclePolicy: () => ({ defaultExpiryDays: 90, maxExpiryDays: 365, inactivityDays: 90 }),
    });
    services.set('security', {
      explain: async (_ask: unknown, caller: { userId?: string }) => ({ allowed: caller.userId !== NO_ATTACH, record: { visible: true } }),
    });

    const plugin = new StorageServicePlugin({ adapter: 'local', local: { rootDir }, bindToSettings: false });
    await plugin.init(ctx as any);
    engine.registerApp({
      id: 'com.objectstack.test.upload-api-key',
      name: 'Upload by API key',
      version: '1.0.0',
      type: 'plugin',
      scope: 'system',
      objects: [{
        name: 'expense',
        label: 'Expense',
        enable: { files: true },
        fields: { name: { name: 'name', type: 'text' }, receipt: { name: 'receipt', label: 'Receipt', type: 'file' } },
      }],
    } as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    await plugin.start(ctx as any);
    for (const event of ['kernel:ready', 'kernel:bootstrapped']) {
      for (const [name, fn] of hooks) if (name === event) await fn();
    }
    await engine.insert('expense', { id: 'exp_1', name: 'Taxi' } as any, { context: SYS });
  });

  beforeEach(() => { world.posture = 'single'; world.keyStoreDown = false; });

  afterAll(async () => {
    vi.restoreAllMocks();
    try { await engine?.destroy(); } catch { /* already torn down */ }
    if (rootDir) await fs.rm(rootDir, { recursive: true, force: true });
  });

  async function call(route: string, headers: Record<string, string>, req: Row = {}) {
    const handler = routes.get(route);
    if (!handler) throw new Error(`no route ${route}`);
    const out = { status: 200, body: undefined as any };
    const res: any = {
      json(data: unknown) { out.body = data; return res; },
      send() { return res; },
      status(code: number) { out.status = code; return res; },
      header() { return res; },
    };
    const [method, path] = route.split(' ');
    await handler({ params: {}, query: {}, headers, method, path, ...req } as any, res);
    return { status: out.status, code: out.body?.error?.code as string | undefined, data: out.body?.data, text: JSON.stringify(out.body) };
  }

  const START = `POST ${BASE}/upload/presigned`;
  const COMMIT = `POST ${BASE}/upload/complete`;
  const INIT = `POST ${BASE}/upload/chunked`;
  const CHUNK = `PUT ${BASE}/upload/chunked/:uploadId/chunk/:chunkIndex`;
  const FINISH = `POST ${BASE}/upload/chunked/:uploadId/complete`;
  const PROGRESS = `GET ${BASE}/upload/chunked/:uploadId/progress`;

  const rows = async (object: string, where: Row = {}) =>
    (await engine.find(object, { where, context: SYS } as any)) as Array<Record<string, any>>;

  /** Start an upload and PUT its bytes to the address it answered, as `headers`. */
  async function upload(headers: Record<string, string>, scope?: string): Promise<string> {
    const started = await call(START, headers, { body: { filename: 'r.txt', mimeType: 'text/plain', size: 3, ...(scope ? { scope } : {}) } });
    expect(started.status, started.text).toBe(200);
    const token = String(started.data.uploadUrl).split('/').pop();
    const put = await call(`PUT ${BASE}/_local/raw/:token`, {}, { params: { token }, rawBody: async () => Buffer.from('abc') });
    expect(put.status, put.text).toBe(200);
    return started.data.fileId;
  }

  async function initChunked(headers: Record<string, string>) {
    const init = await call(INIT, headers, { body: { filename: 'big.txt', mimeType: 'text/plain', totalSize: 6, chunkSize: 5 * 1024 * 1024 } });
    expect(init.status, init.text).toBe(200);
    return init.data as { uploadId: string; fileId: string; resumeToken: string };
  }

  describe.each(SPELLINGS)('%s', (_name, spell) => {
    const headers = spell('osk_live');

    it('presigned: start, bytes, commit, and the record that names the file', async () => {
      const fileId = await upload(headers);
      const done = await call(COMMIT, headers, { body: { fileId } });
      expect(done.status, done.text).toBe(200);
      const [file] = await rows('sys_file', { id: fileId });
      expect(file).toMatchObject({ status: 'committed', owner_id: OWNER, organization_id: ORG });

      const id = `exp_${fileId}`;
      await engine.insert('expense', { id, name: 'Lunch', receipt: fileId } as any, { context: { userId: OWNER, tenantId: ORG } as any });
      const [owned] = await rows('sys_file', { id: fileId });
      expect(owned).toMatchObject({ ref_object: 'expense', ref_id: id, ref_field: 'receipt' });
    });

    it('chunked: start, chunk, progress, finish', async () => {
      const { uploadId, fileId, resumeToken } = await initChunked(headers);
      const params = { uploadId, chunkIndex: '0' };
      const chunk = await call(CHUNK, { ...headers, 'x-resume-token': resumeToken }, { params, rawBody: async () => Buffer.from('abcdef') });
      expect(chunk.status, chunk.text).toBe(200);
      const progress = await call(PROGRESS, headers, { params });
      expect(progress.status, progress.text).toBe(200);
      const done = await call(FINISH, headers, { params, body: { parts: [{ chunkIndex: 0, eTag: chunk.data.eTag }] } });
      expect(done.status, done.text).toBe(200);
      const [file] = await rows('sys_file', { id: fileId });
      expect(file).toMatchObject({ status: 'committed', owner_id: OWNER, organization_id: ORG });
    });

    it('commit with attachTo attaches the file as the key\'s owner', async () => {
      const fileId = await upload(headers, 'attachments');
      const done = await call(COMMIT, headers, { body: { fileId, attachTo: { parentObject: 'expense', parentId: 'exp_1' } } });
      expect(done.status, done.text).toBe(200);
      const [joined] = await rows('sys_attachment', { file_id: fileId });
      expect(joined).toMatchObject({ parent_object: 'expense', parent_id: 'exp_1', uploaded_by: OWNER });
    });
  });

  describe('a key is worth what its owner is worth', () => {
    it.each(['other', 'scoped'])('key "%s" cannot finish or look at another person\'s upload', async (name) => {
      const fileId = await upload(withKey('live'));
      const { uploadId } = await initChunked(withKey('live'));
      const params = { uploadId };
      for (const answer of [
        await call(COMMIT, withKey(name), { body: { fileId } }),
        await call(PROGRESS, withKey(name), { params }),
        await call(FINISH, withKey(name), { params, body: {} }),
      ]) {
        expect([answer.status, answer.code]).toEqual([403, 'PERMISSION_DENIED']);
      }
      expect((await rows('sys_file', { id: fileId }))[0]?.status).toBe('pending');
    });

    it('an attach the owner may not make is refused the key and the session alike', async () => {
      for (const headers of [withKey('no_attach'), { 'x-test-user': NO_ATTACH }]) {
        const fileId = await upload(headers, 'attachments');
        const answer = await call(COMMIT, headers, { body: { fileId, attachTo: { parentObject: 'expense', parentId: 'exp_1' } } });
        expect([answer.status, answer.code]).toEqual([403, 'PERMISSION_DENIED']);
        expect(await rows('sys_attachment', { file_id: fileId })).toEqual([]);
        expect((await rows('sys_file', { id: fileId }))[0]?.status).toBe('pending');
      }
    });
  });

  describe.each([START, COMMIT, INIT, CHUNK, FINISH, PROGRESS])('%s refuses a key the shared admission refuses', (route) => {
    const attempt = (name: string) =>
      call(route, withKey(name), {
        params: { uploadId: 'up_1', chunkIndex: '0' },
        body: { filename: 'r.txt', mimeType: 'text/plain', size: 3, totalSize: 3, fileId: 'f_1' },
        rawBody: async () => Buffer.from('abc'),
      });

    it.each([
      ['revoked', 403, 'API_KEY_REVOKED'],
      ['expired', 403, 'API_KEY_EXPIRED'],
      ['idle', 403, 'API_KEY_INACTIVE'],
      ['banned', 401, 'AUTH_REQUIRED'],
      ['absent', 401, 'AUTH_REQUIRED'],
      ['exmember', 401, 'AUTH_REQUIRED'],
      ['never_issued', 401, 'AUTH_REQUIRED'],
    ])('%s → %i %s, nothing stored', async (name, status, code) => {
      const before = (await rows('sys_file')).length;
      const answer = await attempt(name);
      expect([answer.status, answer.code]).toEqual([status, code]);
      expect((await rows('sys_file')).length).toBe(before);
    });

    it('a key with no organization → 401 where organizations are walled, past the gate where they are not', async () => {
      world.posture = 'isolated';
      expect((await attempt('orgless')).status).toBe(401);
      world.posture = 'single';
      expect((await attempt('orgless')).status).not.toBe(401);
    });

    it('an unreadable key store → 503, never an admission', async () => {
      world.keyStoreDown = true;
      const answer = await attempt('live');
      expect([answer.status, answer.code]).toEqual([503, 'SERVICE_UNAVAILABLE']);
    });
  });

  describe('a signed-in request keeps its own identity', () => {
    it.each(['other', 'revoked', 'never_issued'])('a session beside the key "%s" uploads as the session\'s user', async (name) => {
      const headers = { 'x-test-user': OWNER, ...withKey(name) };
      const fileId = await upload(headers);
      expect((await call(COMMIT, headers, { body: { fileId } })).status).toBe(200);
      expect((await rows('sys_file', { id: fileId }))[0]).toMatchObject({ status: 'committed', owner_id: OWNER });
    });

    it('no credential is still refused', async () => {
      const answer = await call(START, {}, { body: { filename: 'r.txt', mimeType: 'text/plain', size: 3 } });
      expect([answer.status, answer.code]).toEqual([401, 'AUTH_REQUIRED']);
    });

    it('an upload link takes a session alone: a key is refused 401 on both doors', async () => {
      for (const verb of ['GET', 'PUT']) {
        const answer = await call(`${verb} ${BASE}/upload-links/:token`, withKey('live'), { params: { token: 'x' } });
        expect([answer.status, answer.code]).toEqual([401, 'AUTH_REQUIRED']);
      }
    });
  });
});
