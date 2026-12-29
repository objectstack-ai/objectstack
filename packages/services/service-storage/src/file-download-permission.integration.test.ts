// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46121 — a person who may read a file and not download it.
 *
 * One real `ObjectQL` engine over sqlite `:memory:` with `StorageServicePlugin`
 * wired as it ships, asked through the four file doors, a record write and the
 * agent read. What is pinned:
 *
 *   - **Nothing changes for anyone until downloads are restricted**: with no
 *     file-download-control service (the open edition) and with one that
 *     answers `false`, every door answers alike, and nobody's right to edit is
 *     asked.
 *   - Restricted: `403 FILE_DOWNLOAD_NOT_PERMITTED` at the download doors
 *     to a person who only views the record that holds the file. Editing that
 *     record or having uploaded the file admits, and so does being the platform
 *     administrator. The preview doors still show it, to a session only.
 *   - A file filed with a decision (a platform object's row whose service names
 *     the record it is about) is judged on that record, unless the service says
 *     the row is the caller's own.
 *   - [#46397] A file on a task or a note is downloaded by whoever may edit that
 *     row, or edit the record it names and read it. Real security and sharing
 *     over the same rule: `task-note-file-download.dogfood.test.ts`.
 *   - A file no business record holds, any other platform object's file and a
 *     `public_read` file keep their own rules.
 *   - The restriction read failing opens nothing.
 *   - [#46319] A watermarked copy goes to whoever may read the file, signed in,
 *     where the organization offers it; the door itself is pinned in
 *     `storage-routes.watermarked.test.ts`.
 *   - Copying a file one may only view onto another record is refused.
 *
 * Stand-ins: authentication (one `x-test-user` header), the security
 * service's by-id update verdict, and the restriction switch.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { FILE_DOWNLOAD_CONTROL_SERVICE } from '@objectstack/spec/contracts';
import type { IStorageService, RouteHandler } from '@objectstack/spec/contracts';
import { AuthzStoreUnavailableError } from '@objectstack/core';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { StorageServicePlugin } from './storage-service-plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const FILES = '/api/v1/storage/files/:fileId';
const SYS = { isSystem: true };
const READER = 'u_reader';
const UPLOADER = 'u_uploader';

const silentLogger = () => ({
  info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn(),
  trace: vi.fn(), fatal: vi.fn(), child() { return this; },
});

const fileRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id, key: `files/${id}`, name: `${id}.pdf`, size: 2048, mime_type: 'application/pdf',
  scope: 'user', acl: 'private', status: 'committed', owner_id: UPLOADER, ...extra,
});
const owned = (object: string, id: string, field = 'doc') => ({ ref_object: object, ref_id: id, ref_field: field });

const F_FIELD = 'f_field_aa';
const F_IMAGE = 'f_image_bb';
const F_ATTACHED = 'f_attached_cc';
const F_TWO_PARENTS = 'f_twoparents_dd';
const F_UNCLAIMED = 'f_unclaimed_ee';
const F_PLATFORM = 'f_platform_ff';
const F_PUBLIC = 'f_public_gg';
const F_ZIP = 'f_zip_hh';
const F_DECISION = 'f_decision_ii';
const F_TASK = 'f_task_jj';
const F_TASK_FIELD = 'f_taskfield_kk';
const F_LOOSE_NOTE = 'f_loosenote_ll';
/** An old version of the attachment whose current file is `F_ATTACHED`. */
const F_OLD_VERSION = 'f_oldversion_mm';

const ROWS = [
  fileRow(F_FIELD, owned('contract', 'c1')),
  fileRow(F_IMAGE, { ...owned('contract', 'c1', 'photo'), name: 'p.png', mime_type: 'image/png' }),
  fileRow(F_ATTACHED, { scope: 'attachments' }),
  fileRow(F_TWO_PARENTS, { scope: 'attachments' }),
  fileRow(F_UNCLAIMED),
  fileRow(F_PLATFORM, owned('sys_test_profile', 'p1', 'picture')),
  fileRow(F_PUBLIC, { ...owned('contract', 'c2'), acl: 'public_read' }),
  fileRow(F_ZIP, { ...owned('contract', 'c3'), name: 'z.zip', mime_type: 'application/zip' }),
  fileRow(F_DECISION, owned('sys_test_decision', 'd1', 'files')),
  fileRow(F_TASK, { scope: 'attachments' }),
  fileRow(F_TASK_FIELD, owned('sys_task', 't1', 'scan')),
  fileRow(F_LOOSE_NOTE, { scope: 'attachments' }),
  fileRow(F_OLD_VERSION, { scope: 'attachments' }),
];
const ATTACHED: Array<[string, string, string]> = [
  [F_ATTACHED, 'contract', 'c1'],
  [F_TWO_PARENTS, 'contract', 'c1'],
  [F_TWO_PARENTS, 'quote', 'q1'],
  [F_TASK, 'sys_task', 't1'],
  [F_LOOSE_NOTE, 'sys_note', 'n1'],
];

describe('#46121 — view a file without the right to download it', () => {
  let rootDir: string;
  let engine: ObjectQL;
  const services = new Map<string, unknown>();
  const routes = new Map<string, RouteHandler>();
  /** The records the caller may edit, as `object/id`. */
  let editable: Set<string>;
  const explain = vi.fn(async (q: { object: string; operation: string; recordId?: string }) => {
    const visible = q.operation === 'update' && editable.has(`${q.object}/${q.recordId}`);
    return { allowed: true, record: { visible } };
  });
  /** What the decision's service says the decision is about. */
  const downloadBasis = vi.fn(
    async (_id: string, _context: unknown): Promise<{ own?: boolean; records: Array<{ object: string; recordId: string }> }> => ({ records: [] }),
  );
  /** Objects whose rows nobody but the system reads, for one test. */
  let closed = new Set<string>();
  const restrict = (isRestricted: (query: { organizationId?: string }) => Promise<boolean>) =>
    services.set(FILE_DOWNLOAD_CONTROL_SERVICE, { isRestricted });

  beforeAll(async () => {
    rootDir = join(tmpdir(), `os-46121-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await fs.mkdir(rootDir, { recursive: true });
    engine = new ObjectQL({ logger: silentLogger() } as any);
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }) as any, true);
    await engine.init();
    // The permission store the context resolution reads was never registered here: it answers empty.
    const dataEngine = new Proxy(engine, {
      get(target, prop) {
        if (prop === 'find') {
          return (object: string, query?: any) =>
            target.getSchema(object) ? target.find(object, query) : Promise.resolve([]);
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const ready: Array<() => Promise<void> | void> = [];
    const bootstrapped: Array<() => Promise<void> | void> = [];
    const ctx: any = {
      logger: silentLogger(),
      registerService: (name: string, svc: unknown) => { services.set(name, svc); },
      getService: (name: string) => {
        if (!services.has(name)) throw new Error(`service '${name}' not registered`);
        return services.get(name);
      },
      hook: (event: string, fn: () => Promise<void> | void) => {
        if (event === 'kernel:ready') ready.push(fn);
        if (event === 'kernel:bootstrapped') bootstrapped.push(fn);
      },
    };
    const put = (m: string) => (path: string, handler: RouteHandler) => { routes.set(`${m}:${path}`, handler); };
    services.set('objectql', dataEngine);
    services.set('http-server', {
      get: put('GET'), post: put('POST'), put: put('PUT'), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
    });
    services.set('manifest', { register: (m: any) => engine.registerApp(m) });
    services.set('auth', {
      api: {
        getSession: async ({ headers }: { headers: Headers }) => {
          const id = headers.get('x-test-user');
          return id ? { user: { id }, session: {} } : undefined;
        },
      },
    });
    services.set('security', { explain });

    const plugin = new StorageServicePlugin({ adapter: 'local', local: { rootDir }, bindToSettings: false });
    await plugin.init(ctx);
    const file = (name: string) => ({ name, label: name, type: 'file' });
    engine.registerApp({
      id: 'com.objectstack.test.file-download-permission', name: 'File download permission', version: '1.0.0',
      type: 'plugin', scope: 'system',
      objects: [
        { name: 'contract', label: 'Contract', fields: { doc: file('doc'), photo: file('photo') } },
        { name: 'quote', label: 'Quote', enable: { files: true }, fields: { doc: file('doc') } },
        { name: 'sys_test_profile', label: 'Profile', fields: { picture: file('picture') } },
        { name: 'sys_task', label: 'Task', enable: { files: true }, fields: { object_name: { name: 'object_name', label: 'O', type: 'text' }, record_id: { name: 'record_id', label: 'R', type: 'text' }, scan: file('scan') } },
        { name: 'sys_note', label: 'Note', enable: { files: true }, fields: { object_name: { name: 'object_name', label: 'O', type: 'text' }, record_id: { name: 'record_id', label: 'R', type: 'text' } } },
        { name: 'sys_test_decision', label: 'Decision', fileAccessDelegate: 'test-decisions', fields: { files: file('files') } },
      ],
    } as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
      if (closed.has(op.object) && !op.context?.isSystem && op.ast) op.ast.where = { id: 'nobody' };
      await next();
    });
    for (const f of ROWS) await engine.insert('sys_file', f as any, { context: SYS });
    for (const [file_id, parent_object, parent_id] of ATTACHED) {
      await engine.insert('sys_attachment', {
        file_id, parent_object, parent_id, file_name: 'a.pdf', mime_type: 'application/pdf', size: 2048,
      } as any, { context: SYS });
    }
    const versioned = await engine.findOne('sys_attachment', { where: { file_id: F_ATTACHED }, context: SYS } satisfies EngineQueryOptions);
    for (const [version_number, file_id] of [[1, F_OLD_VERSION], [2, F_ATTACHED]] as const) {
      await engine.insert('sys_attachment_version', { attachment_id: versioned!.id, version_number, file_id } as any, { context: SYS });
    }
    await engine.insert('contract', { id: 'c1', doc: F_FIELD, photo: F_IMAGE } as any, { context: SYS });
    await engine.insert('contract', { id: 'c2', doc: F_PUBLIC } as any, { context: SYS });
    await engine.insert('contract', { id: 'c3', doc: F_ZIP } as any, { context: SYS });
    await engine.insert('quote', { id: 'q1' } as any, { context: SYS });
    await engine.insert('sys_test_profile', { id: 'p1', picture: F_PLATFORM } as any, { context: SYS });
    await engine.insert('sys_task', { id: 't1', object_name: 'contract', record_id: 'c1', scan: F_TASK_FIELD } as any, { context: SYS });
    await engine.insert('sys_note', { id: 'n1' } as any, { context: SYS });
    await engine.insert('sys_test_decision', { id: 'd1', files: F_DECISION } as any, { context: SYS });
    services.set('test-decisions', { authorizeFileRead: async () => true, downloadBasis });
    await plugin.start(ctx);
    for (const h of [...ready, ...bootstrapped]) await h();
    const storage = services.get('storage') as IStorageService;
    for (const f of ROWS) await storage.upload(f.key, Buffer.from(`bytes of ${f.id}`));
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* already torn down */ }
    if (rootDir) await fs.rm(rootDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    editable = new Set();
    explain.mockClear();
    closed = new Set();
    downloadBasis.mockReset().mockResolvedValue({ records: [{ object: 'contract', recordId: 'c1' }] });
    services.set('security', { explain });
    restrict(async () => true);
  });

  const ask = async (
    door: '' | '/url' | '/preview' | '/preview/url',
    fileId: string,
    headers: Record<string, string> = { 'x-test-user': READER },
    query: Record<string, unknown> = {},
  ) => {
    const out: { status: number; body?: any; location?: string } = { status: 200 };
    const res: any = {
      json(data: any) { out.body = data; return res; },
      send() { return res; },
      status(code: number) { out.status = code; return res; },
      header(name: string, value: string) { if (name === 'Location') out.location = value; return res; },
    };
    const path = `${FILES}${door}`;
    await routes.get(`GET:${path}`)!({ params: { fileId }, query, headers, method: 'GET', path } as any, res);
    return { status: out.status, code: out.body?.error?.code as string | undefined, url: out.location ?? out.body?.data?.url };
  };
  const REFUSED = { status: 403, code: 'FILE_DOWNLOAD_NOT_PERMITTED', url: undefined };

  describe('nothing changes until an organization restricts downloads', () => {
    it.each([
      ['no service is registered (the open edition)', () => { services.delete(FILE_DOWNLOAD_CONTROL_SERVICE); }],
      ['the service answers that downloads are open', () => restrict(async () => false)],
    ])('%s: every reader downloads, and no right to edit is asked', async (_name, arrange) => {
      arrange();
      for (const id of ROWS.map((r) => r.id)) {
        expect((await ask('/url', id)).status, id).toBe(200);
        expect((await ask('', id)).status, id).toBe(302);
      }
      expect(explain).not.toHaveBeenCalled();
      // The preview doors answer a PDF as they did: they convert Office files only.
      expect((await ask('/preview/url', F_FIELD)).code).toBe('PREVIEW_NOT_CONFIGURED');
    });
  });

  describe('restricted', () => {
    it('refuses the download of a field file and of an attachment to a viewer', async () => {
      for (const id of [F_FIELD, F_ATTACHED, F_TWO_PARENTS, F_ZIP]) {
        expect(await ask('/url', id), id).toEqual(REFUSED);
        expect(await ask('', id), id).toEqual(REFUSED);
      }
    });

    it('serves whoever may edit the record that holds the file, and only for that record', async () => {
      editable = new Set(['contract/c1']);
      for (const id of [F_FIELD, F_ATTACHED, F_TWO_PARENTS]) expect((await ask('/url', id)).status, id).toBe(200);
      expect(await ask('/url', F_ZIP)).toEqual(REFUSED); // contract/c3
      // Attached to a contract and to a quote: editing either one is enough.
      editable = new Set(['quote/q1']);
      expect((await ask('/url', F_TWO_PARENTS)).status).toBe(200);
      expect(await ask('/url', F_ATTACHED)).toEqual(REFUSED);
    });

    it('answers for an old version of an attachment as for its current file', async () => {
      const doors = ['/url', '', '/preview/url', '/preview'] as const;
      const statuses = async (id: string) => Promise.all(doors.map(async (door) => (await ask(door, id)).status));
      expect(await statuses(F_OLD_VERSION)).toEqual([403, 403, 200, 302]);
      expect(await statuses(F_ATTACHED)).toEqual([403, 403, 200, 302]);
      editable = new Set(['contract/c1']);
      expect((await ask('/url', F_OLD_VERSION)).status).toBe(200);
      editable = new Set(['quote/q1']);
      expect(await ask('/url', F_OLD_VERSION)).toEqual(REFUSED);
      closed = new Set(['contract']);
      expect((await ask('/preview/url', F_OLD_VERSION)).code).toBe('ATTACHMENT_DOWNLOAD_DENIED');
    });

    it('serves the uploader their own file', async () => {
      for (const id of [F_FIELD, F_ATTACHED]) {
        expect((await ask('/url', id, { 'x-test-user': UPLOADER })).status, id).toBe(200);
      }
    });

    it('leaves an unclaimed, a platform-object and a public file to their own rules', async () => {
      for (const id of [F_UNCLAIMED, F_PLATFORM, F_PUBLIC]) expect((await ask('/url', id)).status, id).toBe(200);
      expect(explain).not.toHaveBeenCalled();
    });

    it('judges a file filed with a decision on the record the decision is about', async () => {
      expect(await ask('/url', F_DECISION)).toEqual(REFUSED);
      expect((await ask('/preview/url', F_DECISION)).status).toBe(200);
      expect((await ask('/url', F_DECISION, { 'x-test-user': UPLOADER })).status).toBe(200);
      editable = new Set(['contract/c1']);
      expect((await ask('/url', F_DECISION)).status).toBe(200);
      expect(downloadBasis).toHaveBeenLastCalledWith('d1', expect.objectContaining({ userId: READER }));
      // One of several is enough, whatever object it is of, and only one they read.
      downloadBasis.mockResolvedValueOnce({ records: [{ object: 'contract', recordId: 'c3' }, { object: 'contract', recordId: 'c1' }] });
      expect((await ask('/url', F_DECISION)).status).toBe(200);
      downloadBasis.mockResolvedValueOnce({ records: [{ object: 'sys_test_profile', recordId: 'p1' }] });
      expect(await ask('/url', F_DECISION)).toEqual(REFUSED);
      closed = new Set(['contract']);
      expect(await ask('/url', F_DECISION)).toEqual(REFUSED);
      closed = new Set();
      // The row is the caller's own: no record is asked about.
      editable = new Set();
      downloadBasis.mockResolvedValueOnce({ own: true, records: [] });
      expect((await ask('/url', F_DECISION)).status).toBe(200);
      // A record that is not known is nobody's to edit, and a failed read opens nothing.
      editable = new Set(['contract/c1']);
      downloadBasis.mockResolvedValueOnce({ records: [] });
      expect(await ask('/url', F_DECISION)).toEqual(REFUSED);
      downloadBasis.mockRejectedValueOnce(new Error('boom'));
      expect((await ask('/url', F_DECISION)).status).toBe(403);
    });

    it('[#46397] serves a task’s files to whoever may edit the task, or edit the record it names and read it', async () => {
      for (const id of [F_TASK, F_TASK_FIELD]) {
        editable = new Set();
        expect(await ask('/url', id), id).toEqual(REFUSED);
        expect((await ask('/preview/url', id)).status, id).toBe(200);
        editable = new Set(['sys_task/t1']);
        expect((await ask('/url', id)).status, id).toBe(200);
        editable = new Set(['contract/c1']);
        expect((await ask('/url', id)).status, id).toBe(200);
        closed = new Set(['contract']);
        expect(await ask('/url', id), id).toEqual(REFUSED);
        editable = new Set(['sys_task/t1']);
        expect((await ask('/url', id)).status, id).toBe(200);
        closed = new Set();
      }
    });

    it('[#46397] serves the files of a note about no record to whoever may edit the note', async () => {
      expect(await ask('/url', F_LOOSE_NOTE)).toEqual(REFUSED);
      expect((await ask('/preview/url', F_LOOSE_NOTE)).status).toBe(200);
      editable = new Set(['sys_note/n1']);
      expect((await ask('/url', F_LOOSE_NOTE)).status).toBe(200);
    });

    it('still shows the file: a picture at its own address, the rest through the preview doors', async () => {
      expect(await ask('/url', F_IMAGE)).toEqual(REFUSED);
      expect(await ask('', F_IMAGE)).toMatchObject({ status: 302, url: expect.any(String) });
      expect(await ask('/preview/url', F_FIELD)).toMatchObject({ status: 200, url: expect.any(String) });
      expect(await ask('/preview', F_FIELD)).toMatchObject({ status: 302, url: expect.any(String) });
      // A type no browser renders in place has nothing to show, and gets no link.
      expect((await ask('/preview/url', F_ZIP)).url).toBeUndefined();
    });

    it('asks for the organization the file belongs to', async () => {
      const row = await engine.findOne('sys_file', { where: { id: F_FIELD }, context: SYS });
      const isRestricted = vi.fn(async () => true);
      restrict(isRestricted);
      await ask('/url', F_FIELD);
      expect(isRestricted).toHaveBeenCalledWith(row?.organization_id ? { organizationId: row?.organization_id } : {});
    });

    it('fails closed: an unreadable switch, and a right to edit that cannot be judged', async () => {
      restrict(async () => { throw new AuthzStoreUnavailableError('sys_setting', new Error('down')); });
      expect((await ask('/url', F_FIELD)).status).toBe(503);
      restrict(async () => { throw new Error('boom'); });
      expect((await ask('/url', F_FIELD)).status).toBe(403);
      expect((await ask('', F_IMAGE)).status).toBe(403);
      restrict(async () => true);
      explain.mockRejectedValueOnce(new Error('boom'));
      expect((await ask('/url', F_FIELD)).status).toBe(403);
    });

    it('refuses a copy of a file the writer may only view, and takes one they may download', async () => {
      const as = { context: { userId: READER } };
      const attach = () => engine.insert('sys_attachment', {
        file_id: F_FIELD, parent_object: 'quote', parent_id: 'q1', file_name: 'a.pdf', mime_type: 'application/pdf', size: 1,
      } as any, as);
      editable = new Set(['quote/q1']);
      await expect(engine.insert('quote', { doc: F_FIELD } as any, as)).rejects.toThrow(/one you can only view/);
      await expect(attach()).rejects.toThrow(/one you can only view/);
      editable = new Set(['quote/q1', 'contract/c1']);
      expect(((await engine.insert('quote', { doc: F_FIELD } as any, as)) as any).id).toBeTruthy();
      expect(((await attach()) as any).id).toBeTruthy();
    });

    it('gives an agent the content to read and no link', async () => {
      const files = services.get('file-attachments') as any;
      const read = () => files.readRecordFileAs('contract', 'c1', { field: 'doc' }, { userId: READER, isSystem: false }, { maxBytes: 1 << 20 });
      expect(await read()).toMatchObject({ download: null, bytes: expect.anything() });
      // The platform administrator is never locked out, whatever they may edit.
      const admin = { userId: 'u_admin', isSystem: false, posture: 'PLATFORM_ADMIN' };
      expect((await files.readRecordFileAs('contract', 'c1', { field: 'doc' }, admin, { maxBytes: 1 << 20 })).download).not.toBeNull();
      editable = new Set(['contract/c1']);
      expect((await read()).download).toMatchObject({ url: expect.any(String) });
    });
  });

  describe('#46319 — the watermarked copy', () => {
    const make = vi.fn(async (request: any) => {
      const bytes = await request.read();
      return { ok: true, bytes: Buffer.concat([Buffer.from('%PDF-marked '), bytes]), contentType: 'application/pdf', pageCount: 1 };
    });
    const offer = (isOffered: (query: unknown) => Promise<boolean> = async () => true) =>
      services.set(FILE_DOWNLOAD_CONTROL_SERVICE, { isRestricted: async () => true, watermarkedCopy: { isOffered, make } });
    const take = async (fileId: string, headers: Record<string, string> = { 'x-test-user': READER }) => {
      const out: { status: number; body?: any; sent?: Buffer } = { status: 200 };
      const res: any = {
        json(data: any) { out.body = data; return res; },
        send(data: any) { out.sent = data; return res; },
        status(code: number) { out.status = code; return res; },
        header() { return res; },
      };
      const path = `${FILES}/watermarked`;
      await routes.get(`GET:${path}`)!({ params: { fileId }, query: {}, headers, method: 'GET', path } as any, res);
      return { status: out.status, code: out.body?.error?.code as string | undefined, sent: out.sent?.toString() };
    };
    const NOT_OFFERED = { status: 404, code: 'WATERMARKED_COPY_NOT_OFFERED', sent: undefined };
    beforeEach(() => { make.mockClear(); });

    it('serves a person who may only view the file, naming them, and still refuses them the original', async () => {
      offer();
      expect(await take(F_FIELD)).toEqual({ status: 200, code: undefined, sent: `%PDF-marked bytes of ${F_FIELD}` });
      const row = await engine.findOne('sys_file', { where: { id: F_FIELD }, context: SYS });
      expect(make).toHaveBeenCalledWith({
        ...(row?.organization_id ? { organizationId: row.organization_id } : {}),
        userId: READER, fileId: F_FIELD, sizeBytes: 2048, read: expect.any(Function),
      });
      expect(await ask('/url', F_FIELD)).toEqual(REFUSED);
      // A public file has no gate to name its caller, and is judged here all the same.
      expect((await take(F_PUBLIC)).status).toBe(200);
      expect(make).toHaveBeenLastCalledWith(expect.objectContaining({ userId: READER, fileId: F_PUBLIC }));
    });

    it('serves nobody who may not read the file, and nobody who is not signed in', async () => {
      offer();
      closed = new Set(['contract']);
      expect(await take(F_FIELD)).toMatchObject({ status: 403, code: 'FILE_DOWNLOAD_DENIED', sent: undefined });
      expect(await take(F_FIELD, {})).toMatchObject({ status: 401, code: 'AUTH_REQUIRED', sent: undefined });
      expect(make).not.toHaveBeenCalled();
    });

    it('is offered by nobody without a provider, without the switch, and when the switch cannot be read', async () => {
      restrict(async () => true);
      expect(await take(F_FIELD)).toEqual(NOT_OFFERED);
      services.delete(FILE_DOWNLOAD_CONTROL_SERVICE);
      expect(await take(F_FIELD)).toEqual(NOT_OFFERED);
      offer(async () => false);
      expect(await take(F_FIELD)).toEqual(NOT_OFFERED);
      offer(async () => { throw new Error('boom'); });
      expect(await take(F_FIELD)).toEqual(NOT_OFFERED);
      expect(make).not.toHaveBeenCalled();
    });

    it('tells the audit log which copy it was', async () => {
      offer();
      const recordFileDownload = vi.fn(async (_event: any) => undefined);
      services.set('audit', { recordFileDownload });
      await take(F_FIELD);
      make.mockResolvedValueOnce({ ok: false, reason: 'failed' } as never);
      await take(F_FIELD); // refused: no download
      services.delete('audit');
      expect(recordFileDownload).toHaveBeenCalledTimes(1);
      expect(recordFileDownload.mock.calls[0]![0]).toMatchObject({
        file: { id: F_FIELD }, record: { object: 'contract', id: 'c1', field: 'doc' }, via: 'session', rendition: 'watermarked',
      });
    });
  });

  /**
   * #46318 — the storage side of the ledger's `download` row: which request is a
   * download, who made it and which record holds the file. The `audit` slot is a
   * stand-in; the row itself is pinned in plugin-audit's `file-download-audit.test.ts`,
   * and both halves together in `file-download-audit-row.dogfood.test.ts`.
   */
  describe('#46318 — a download is told to the audit log', () => {
    const recordFileDownload = vi.fn(async (_event: any) => undefined);
    const told = () => recordFileDownload.mock.calls.map(([event]) => event);

    beforeEach(() => {
      recordFileDownload.mockReset().mockResolvedValue(undefined);
      services.set('audit', { recordFileDownload });
      restrict(async () => false);
    });
    afterAll(() => { services.delete('audit'); });

    it('names the caller, the file and the record that holds it', async () => {
      expect((await ask('/url', F_FIELD, undefined, { purpose: 'download' })).status).toBe(200);
      expect(told()).toEqual([expect.objectContaining({
        context: expect.objectContaining({ userId: READER }),
        file: expect.objectContaining({ id: F_FIELD, name: `${F_FIELD}.pdf`, mimeType: 'application/pdf', size: 2048 }),
        record: { object: 'contract', id: 'c1', field: 'doc' },
        via: 'session',
      })]);
      // Never the link, the storage key or a byte.
      expect(JSON.stringify(told()[0].file)).not.toMatch(/files\/|_local|token/);
    });

    it.each([
      // door, file, purpose, is a download
      ['/url', F_FIELD, 'view', false],
      ['/url', F_FIELD, 'open', false], // a tab shows a PDF
      ['/url', F_ZIP, 'open', true], // and saves a zip
      ['/url', F_FIELD, undefined, true], // a link handed out with nothing said
      ['', F_FIELD, 'download', true],
      ['', F_FIELD, undefined, false],
      ['', F_ZIP, undefined, true],
      ['', F_IMAGE, undefined, false],
    ] as const)('GET %s of %s with purpose %s: a download is %s', async (door, id, purpose, isDownload) => {
      expect((await ask(door, id, undefined, purpose ? { purpose } : {})).status).toBeLessThan(400);
      expect(recordFileDownload).toHaveBeenCalledTimes(isDownload ? 1 : 0);
    });

    it('refuses a purpose it does not know, before anything is served or recorded', async () => {
      for (const door of ['/url', ''] as const) {
        expect(await ask(door, F_FIELD, undefined, { purpose: 'peek' })).toEqual({ status: 400, code: 'VALIDATION_ERROR', url: undefined });
      }
      expect(recordFileDownload).not.toHaveBeenCalled();
    });

    it('records no refused download and no preview', async () => {
      restrict(async () => true);
      expect(await ask('/url', F_FIELD)).toEqual(REFUSED);
      expect((await ask('/preview/url', F_FIELD)).status).toBe(200);
      expect((await ask('/url', F_FIELD, {})).status).toBe(401);
      expect(recordFileDownload).not.toHaveBeenCalled();
    });

    it('names a record the caller reads when several hold the file, and an old version’s record', async () => {
      await ask('/url', F_TWO_PARENTS);
      closed = new Set(['contract']);
      await ask('/url', F_TWO_PARENTS);
      closed = new Set();
      await ask('/url', F_OLD_VERSION);
      expect(told().map((e) => [e.record, e.recordCount])).toEqual([
        [{ object: 'contract', id: 'c1' }, 2],
        [{ object: 'quote', id: 'q1' }, 2],
        [{ object: 'contract', id: 'c1' }, 1],
      ]);
    });

    it('names no record for a file none holds, and no one for an anonymous read of a public file', async () => {
      await ask('/url', F_UNCLAIMED);
      expect(told()[0].record).toBeUndefined();
      expect((await ask('/url', F_PUBLIC, {})).status).toBe(200);
      expect(recordFileDownload).toHaveBeenCalledTimes(1);
      await ask('/url', F_PUBLIC);
      expect(told()[1]).toMatchObject({ context: { userId: READER }, record: { object: 'contract', id: 'c2' } });
    });

    it('records the link an agent is handed, and not a read without one', async () => {
      const files = services.get('file-attachments') as any;
      const read = () => files.readRecordFileAs('contract', 'c1', { field: 'doc' }, { userId: READER, isSystem: false }, { maxBytes: 1 << 20 });
      await read();
      expect(told()).toEqual([expect.objectContaining({ via: 'record_file_read', record: { object: 'contract', id: 'c1', field: 'doc' } })]);
      restrict(async () => true);
      expect((await read()).download).toBeNull();
      expect(recordFileDownload).toHaveBeenCalledTimes(1);
    });

    it('serves the download when the ledger throws, and when there is none', async () => {
      recordFileDownload.mockRejectedValueOnce(new Error('ledger down'));
      expect((await ask('/url', F_FIELD)).status).toBe(200);
      services.delete('audit');
      expect((await ask('/url', F_FIELD)).status).toBe(200);
    });
  });
});
