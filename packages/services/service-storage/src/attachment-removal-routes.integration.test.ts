// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The uploader removes an attachment they uploaded, through the removal door
 * `StorageServicePlugin` mounts (`attachment-removal-routes.ts`, maintainer
 * ruling 6879388034: own uploads only, and no delete bit on the member grant).
 *
 * One real `ObjectQL` over sqlite `:memory:`, `StorageServicePlugin` on the
 * local adapter booted through `kernel:ready` and `kernel:bootstrapped`, so the
 * attachment gates, the read-visibility gate and the lifecycle hooks are the
 * plugin's own; the door is called as the route it mounts. The attachments are
 * written through the attach rule as their uploaders, so `uploaded_by` is the
 * gate's stamp and never a fixture's value.
 *
 * Record access is the fixture's stand-in: a `sharing` service lets the case's
 * two members edit it (the attach rule's parent-EDIT verdict), and a read
 * middleware hides the case from the outsider. Two more middlewares stand in
 * for grants the rename door's pins need: the object's edit grant on
 * `sys_attachment` (held by BOB and DAVE only) and DAVE's missing read of
 * `sys_user`. The object grant and the
 * administrator are plugin-security's, pinned on the real stack in the dogfood
 * suite `member-attachment-baseline.dogfood.test.ts`.
 *
 *  - the uploader's removal answers `200` and the row is gone, its file
 *    tombstoned by the lifecycle;
 *  - another member is refused `403 PERMISSION_DENIED` and the row stays —
 *    a member who can edit the record it is attached to included;
 *  - a caller who cannot read the record gets the unknown id's `404
 *    RECORD_NOT_FOUND`, and the row stays;
 *  - a request that names nobody is refused `401`, and nothing is removed.
 *
 * The same stack serves the rename door (`PATCH` at the same route) and the
 * attachment read the record Attachments panel draws its uploader column from,
 * each pinned in its own `describe` below over its own boot of the stack:
 *
 *  - the uploader renames their own attachment with no edit grant, and a
 *    member holding the grant who can edit the record renames another's,
 *    through the update gate's parent-editor limb — both `200`, the new name
 *    stored on the row and the file untouched; without the grant, an editor of
 *    the record is refused another's (`403 PERMISSION_DENIED`);
 *  - a member who can read the record but not edit it is refused the update
 *    gate's `403 RECORD_NOT_ACCESSIBLE`, a caller who cannot read it the unknown
 *    id's `404`, a request that names nobody `401`, and a malformed request
 *    `400` — each leaving the name as it was;
 *  - a reader who may read the uploader reads the attachment with
 *    `uploaded_by` expanded to that user's row and name; a reader the user read
 *    refuses keeps the stored id, and no name.
 */

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { RouteHandler } from '@objectstack/spec/contracts';
import { apiExposureDenialReason, type EngineQueryOptions } from '@objectstack/spec/data';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { StorageServicePlugin } from './storage-service-plugin.js';
import { installDefaultOrganization, DEFAULT_ORGANIZATION_ID } from './default-organization.testkit.js';
import { ATTACHMENT_REMOVE_ROUTE, ATTACHMENT_RENAME_ROUTE } from './attachment-removal-routes.js';
import { createSysFileReapGuard, findFileHolder, findHeldFiles } from './attachment-lifecycle.js';
import { deleteVersionRowsOf } from './attachment-version-rows.js';
import { SystemAttachmentVersion } from './objects/index.js';
import type { StoragePreviewOptions } from './preview-converter.js';
import { startFakeConverter, type FakeConverter } from './preview-converter.testkit.js';

const ORG = DEFAULT_ORGANIZATION_ID;
const SYS = { isSystem: true } as const;
const CASE = 'door_case';
/** Uploads the attachments under test. */
const ALICE = 'u_alice';
/** Another member who edits the same case. */
const BOB = 'u_bob';
/** A member who cannot read the case. */
const CAROL = 'u_carol';
/** A member who reads the case but cannot edit it. */
const DAVE = 'u_dave';
/** Signs in to another organization, and is a member of that one only. */
const ERIN = 'u_erin';
const OTHER_ORG = 'org_door_other';
const orgOf = (userId: string) => (userId === ERIN ? OTHER_ORG : ORG);
const READ_OPS = new Set(['find', 'findOne', 'count', 'aggregate']);

const silentLogger = () => ({
  info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn(),
  trace: vi.fn(), fatal: vi.fn(), child() { return this; },
});

type Answer = { status: number; body: any };

/** The booted door stack: one engine, the routes the plugin mounted, and the case. */
interface DoorStack {
  engine: ObjectQL;
  routes: Map<string, RouteHandler>;
  services: Map<string, unknown>;
  rootDir: string;
  caseId: string;
}

/**
 * Boot the stack every `describe` below runs over. `sys_user` is registered
 * with one row per member, so an attachment read can expand its uploader, and
 * a read middleware refuses DAVE every user row: the fixture's stand-in for a
 * reader without user-read rights.
 */
async function bootDoorStack(opts: { httpServer?: boolean; preview?: StoragePreviewOptions; posture?: 'isolated' } = {}): Promise<DoorStack> {
  const routes = new Map<string, RouteHandler>();
  const services = new Map<string, unknown>();
  let rootDir: string;
  let engine: ObjectQL;
  let caseId: string;
  rootDir = join(tmpdir(), `os-attachment-removal-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  await fs.mkdir(rootDir, { recursive: true });

  engine = new ObjectQL({ logger: silentLogger() } as never);
  engine.registerDriver(new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  }) as never, true);
  await engine.init();
  if (opts.posture) engine.setTenancyPostureProvider(() => opts.posture);

  // The real engine, except that a read of an object this fixture never
  // registered (the permission store the caller resolution consults)
  // answers empty.
  const dataEngine = new Proxy(engine, {
    get(target, prop) {
      if (prop === 'find') {
        return (object: string, query?: EngineQueryOptions, options?: unknown) =>
          target.getSchema(object) ? target.find(object, query, options as never) : Promise.resolve([]);
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  const phases = new Map<string, Array<() => unknown>>();
  const mount = (m: string) => (path: string, handler: RouteHandler) => { routes.set(`${m}:${path}`, handler); };
  const ctx = {
    logger: silentLogger(),
    registerService: (name: string, svc: unknown) => { services.set(name, svc); },
    getService: <T>(name: string): T => {
      if (!services.has(name)) throw new Error(`service '${name}' not registered`);
      return services.get(name) as T;
    },
    // The posture read asks the async registry; without one the door reads no posture.
    ...(opts.posture ? { getServiceAsync: async (name: string) => services.get(name) } : {}),
    hook: (event: string, fn: () => unknown) => { phases.set(event, [...(phases.get(event) ?? []), fn]); },
  };
  ctx.registerService('objectql', dataEngine);
  if (opts.posture) ctx.registerService('tenancy', { posture: opts.posture });
  // [#36506] `httpServer: false` is the hosted tenant kernel's shape: no
  // `http-server`, so nothing is mounted and the doors are the
  // `file-attachments` service's member.
  if (opts.httpServer !== false) ctx.registerService('http-server', {
    get: mount('GET'), post: mount('POST'), put: mount('PUT'), delete: mount('DELETE'), patch: mount('PATCH'),
    use: vi.fn(),
    listen: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  });
  ctx.registerService('manifest', { register: (manifest: unknown) => engine.registerApp(manifest as never) });
  ctx.registerService('auth', {
    api: {
      getSession: async ({ headers }: { headers: Headers }) => {
        const userId = headers.get('x-test-user');
        return userId ? { user: { id: userId }, session: { activeOrganizationId: orgOf(userId) } } : undefined;
      },
    },
  });
  // The case's two members edit it; the outsider does not.
  ctx.registerService('sharing', {
    checkEdit: async (object: string, _id: string, context: { userId?: string }) => {
      if (object !== CASE) return 'abstain';
      return context.userId === ALICE || context.userId === BOB ? 'allow' : 'deny';
    },
  });

  const plugin = new StorageServicePlugin({ adapter: 'local', local: { rootDir }, bindToSettings: false, preview: opts.preview });
  await plugin.init(ctx as never);

  engine.registerApp({
    id: 'com.objectstack.test.attachment-removal',
    name: 'Attachment removal',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [{
      name: CASE,
      label: 'Case',
      enable: { files: true },
      fields: { name: { name: 'name', type: 'text' }, evidence: { name: 'evidence', label: 'Evidence', type: 'file' } },
    }],
  } as never);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  // Each caller is a current member of the organization its session names
  // (ADR-0093 D8.1, as amended). Data at rest, seeded through the driver.
  engine.registry.registerObject(
    {
      name: 'sys_member', label: 'Member', managedBy: 'better-auth',
      fields: { user_id: { type: 'text', label: 'User' }, organization_id: { type: 'text', label: 'Organization' }, role: { type: 'text', label: 'Role' } },
    },
    '@objectstack/service-storage',
  );
  await engine.syncSchemas();
  for (const userId of [ALICE, BOB, CAROL, DAVE, ERIN]) {
    await engine.getDriverForObject('sys_member')!.create('sys_member', { id: `mem_${userId}`, user_id: userId, organization_id: orgOf(userId), role: 'member' });
  }
  // The members' user rows, so an attachment read can expand its uploader.
  engine.registry.registerObject(
    {
      name: 'sys_user', label: 'User', nameField: 'name',
      fields: { name: { type: 'text', label: 'Name' }, email: { type: 'text', label: 'Email' } },
    },
    '@objectstack/service-storage',
  );
  await engine.syncSchemas();
  for (const [userId, name] of [[ALICE, 'Alice Uploader'], [BOB, 'Bob Editor'], [CAROL, 'Carol Outsider'], [DAVE, 'Dave Reader']]) {
    await engine.getDriverForObject('sys_user')!.create('sys_user', { id: userId, name, email: `${userId}@door.test`, organization_id: ORG });
  }

  // Record visibility, as the fixture stands it in: the outsider reads no case.
  engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
    const c = op.context;
    if (READ_OPS.has(op.operation) && c && !c.isSystem && c.userId === CAROL && op.ast) {
      const none = { id: '__no_case__' };
      op.ast.where = op.ast.where ? { $and: [op.ast.where, none] } : none;
    }
    return next();
  }, { object: CASE });
  // The object's edit grant, as the fixture stands it in: BOB and DAVE hold
  // one on `sys_attachment` (the member baseline carries read and create
  // only); a caller's update without it is refused here, ahead of the
  // attachment update gate, as plugin-security's CRUD check refuses it.
  engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
    const c = op.context;
    if (op.operation === 'update' && c && !c.isSystem && c.userId !== BOB && c.userId !== DAVE) {
      const err: any = new Error(`Permission denied: no edit grant on sys_attachment for ${c.userId}`);
      err.code = 'PERMISSION_DENIED';
      err.status = 403;
      throw err;
    }
    return next();
  }, { object: 'sys_attachment' });
  // User-read rights, as the fixture stands them in: DAVE reads no user row.
  engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
    const c = op.context;
    if (READ_OPS.has(op.operation) && c && !c.isSystem && c.userId === DAVE && op.ast) {
      const none = { id: '__no_user__' };
      op.ast.where = op.ast.where ? { $and: [op.ast.where, none] } : none;
    }
    return next();
  }, { object: 'sys_user' });

  await plugin.start(ctx as never);
  for (const fn of phases.get('kernel:ready') ?? []) await fn();
  for (const fn of phases.get('kernel:bootstrapped') ?? []) await fn();

  caseId = String((await engine.insert(CASE, { name: 'the case', organization_id: ORG }, { context: SYS })).id);
  return { engine, routes, services, rootDir, caseId };
}

async function stopDoorStack(stack: DoorStack | undefined): Promise<void> {
  try { await stack?.engine.destroy(); } catch { /* already torn down */ }
  if (stack?.rootDir) await fs.rm(stack.rootDir, { recursive: true, force: true });
}

/** One request on a door the plugin mounted; the session is whatever `x-test-user` names (none for `null`). */
async function callDoor(
  stack: DoorStack,
  method: 'DELETE' | 'PATCH',
  id: string,
  user: string | null,
  extra: { body?: unknown; query?: Record<string, string> } = {},
): Promise<Answer> {
  const route = method === 'DELETE' ? ATTACHMENT_REMOVE_ROUTE : ATTACHMENT_RENAME_ROUTE;
  const handler = stack.routes.get(`${method}:${route}`);
  if (!handler) throw new Error(`no route ${method} ${route}`);
  const res: any = {
    _status: 200, _json: undefined,
    json(data: unknown) { res._json = data; return res; },
    send() { return res; },
    status(code: number) { res._status = code; return res; },
    header() { return res; },
  };
  await handler(
    {
      params: { id },
      query: extra.query ?? {},
      headers: user === null ? {} : { 'x-test-user': user },
      method,
      path: `/api/v1/attachments/${id}`,
      ...('body' in extra ? { body: extra.body } : {}),
    } as never,
    res,
  );
  return { status: res._status, body: res._json };
}

/** The reads and seeds every `describe` below makes over its stack. */
function doorFixture(stack: () => DoorStack) {
  return {
    attachmentRow: (id: string) =>
      stack().engine.findOne('sys_attachment', { where: { id }, context: SYS } satisfies EngineQueryOptions),
    fileRow: (id: string) =>
      stack().engine.findOne('sys_file', { where: { id }, context: SYS } satisfies EngineQueryOptions),
    /** An `attachments`-scope upload `owner` committed, as the presigned upload leaves it. */
    seedFile: async (id: string, owner: string) => {
      await stack().engine.insert('sys_file', {
        id, key: `attachments/${id}.txt`, name: `${id}.txt`, scope: 'attachments',
        status: 'committed', owner_id: owner, organization_id: ORG,
      }, { context: SYS });
    },
    /** Attach `fileId` to the case AS `user`: the attach rule judges it and stamps the uploader. */
    attachAs: async (user: string, fileId: string): Promise<string> => {
      const row = await stack().engine.insert(
        'sys_attachment',
        { parent_object: CASE, parent_id: stack().caseId, file_id: fileId, file_name: `${fileId}.txt` },
        { context: { userId: user, tenantId: ORG } },
      );
      return String(row.id);
    },
  };
}

describe('the uploader removes an attachment they uploaded, and nobody else does', () => {
  let stack: DoorStack;
  const { attachmentRow, fileRow, seedFile, attachAs } = doorFixture(() => stack);
  const remove = (id: string, user: string | null) => callDoor(stack, 'DELETE', id, user);

  beforeAll(async () => {
    stack = await bootDoorStack();
  });

  afterAll(async () => {
    await stopDoorStack(stack);
  });

  it('is mounted by the plugin at its fixed route, outside the storage family', () => {
    expect(ATTACHMENT_REMOVE_ROUTE).toBe('/api/v1/attachments/:id');
    expect([...stack.routes.keys()].filter((k) => k.startsWith('DELETE:'))).toEqual([`DELETE:${ATTACHMENT_REMOVE_ROUTE}`]);
  });

  it('the uploader removes their own attachment: 200, the row is gone, and its file is tombstoned', async () => {
    await seedFile('f_alice_own', ALICE);
    const id = await attachAs(ALICE, 'f_alice_own');
    expect((await attachmentRow(id))?.uploaded_by, 'the attach rule stamped the uploader').toBe(ALICE);

    const answer = await remove(id, ALICE);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body).toEqual({ success: true, data: { id, deleted: true } });
    expect(await attachmentRow(id)).toBeNull();
    expect((await fileRow('f_alice_own'))?.status, 'the lifecycle ran on the removal').toBe('deleted');
  });

  it('another member is refused PERMISSION_DENIED and the row stays, even one who can edit the record', async () => {
    await seedFile('f_alice_kept', ALICE);
    const id = await attachAs(ALICE, 'f_alice_kept');
    // The other member edits the case: their own attach to it is admitted.
    await seedFile('f_bob_own', BOB);
    const bobs = await attachAs(BOB, 'f_bob_own');
    expect((await attachmentRow(bobs))?.uploaded_by).toBe(BOB);

    const answer = await remove(id, BOB);
    expect([answer.status, answer.body?.error?.code], JSON.stringify(answer.body)).toEqual([403, 'PERMISSION_DENIED']);
    expect(await attachmentRow(id)).toMatchObject({ id, uploaded_by: ALICE });
    expect((await fileRow('f_alice_kept'))?.status).toBe('committed');

    // And the uploader the other way round: Alice cannot remove Bob's.
    const reverse = await remove(bobs, ALICE);
    expect([reverse.status, reverse.body?.error?.code]).toEqual([403, 'PERMISSION_DENIED']);
    expect(await attachmentRow(bobs)).toMatchObject({ id: bobs, uploaded_by: BOB });
  });

  it('a caller who cannot read the record gets the unknown id\'s RECORD_NOT_FOUND, and the row stays', async () => {
    await seedFile('f_alice_hidden', ALICE);
    const id = await attachAs(ALICE, 'f_alice_hidden');

    const hidden = await remove(id, CAROL);
    const unknown = await remove('att_no_such_row', CAROL);
    expect([hidden.status, hidden.body?.error?.code]).toEqual([404, 'RECORD_NOT_FOUND']);
    expect([unknown.status, unknown.body?.error?.code]).toEqual([404, 'RECORD_NOT_FOUND']);
    expect(await attachmentRow(id)).toMatchObject({ id, uploaded_by: ALICE });
  });

  it('a request that names nobody is refused 401, and nothing is removed', async () => {
    await seedFile('f_alice_anon', ALICE);
    const id = await attachAs(ALICE, 'f_alice_anon');

    const answer = await remove(id, null);
    expect([answer.status, answer.body?.error?.code]).toEqual([401, 'UNAUTHENTICATED']);
    expect(await attachmentRow(id)).toMatchObject({ id, uploaded_by: ALICE });
  });
});

describe('the rename door renames an attachment by the delete rule: its uploader, or an editor of the record', () => {
  let stack: DoorStack;
  const { attachmentRow, fileRow, seedFile, attachAs } = doorFixture(() => stack);
  const rename = (id: string, user: string | null, body: unknown = { file_name: 'renamed.txt' }, query?: Record<string, string>) =>
    callDoor(stack, 'PATCH', id, user, { body, ...(query ? { query } : {}) });

  beforeAll(async () => {
    stack = await bootDoorStack();
  });

  afterAll(async () => {
    await stopDoorStack(stack);
  });

  it('is mounted at the removal door\'s route, as PATCH', () => {
    expect(ATTACHMENT_RENAME_ROUTE).toBe(ATTACHMENT_REMOVE_ROUTE);
    expect([...stack.routes.keys()].filter((k) => k.startsWith('PATCH:'))).toEqual([`PATCH:${ATTACHMENT_RENAME_ROUTE}`]);
  });

  it('the uploader renames their own attachment with no edit grant: 200, the name persists on the row, and the file is untouched', async () => {
    await seedFile('f_alice_rename', ALICE);
    const id = await attachAs(ALICE, 'f_alice_rename');

    const answer = await rename(id, ALICE, { file_name: '  Q3 report.txt  ' });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body).toEqual({ success: true, data: { id, file_name: 'Q3 report.txt' } });
    expect(await attachmentRow(id)).toMatchObject({ id, file_name: 'Q3 report.txt', uploaded_by: ALICE });
    expect((await fileRow('f_alice_rename'))?.name, 'the stored file keeps its own name').toBe('f_alice_rename.txt');
  });

  it('the uploader renames their own attachment on a record they read but cannot edit: the uploader limb needs no edit', async () => {
    // A row DAVE uploaded, as one attached while he could still edit the case.
    await seedFile('f_dave_own', DAVE);
    const id = String((await stack.engine.insert('sys_attachment', {
      parent_object: CASE, parent_id: stack.caseId, file_id: 'f_dave_own', file_name: 'f_dave_own.txt',
      uploaded_by: DAVE, organization_id: ORG,
    }, { context: SYS })).id);

    const answer = await rename(id, DAVE, { file_name: 'daves notes.txt' });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(await attachmentRow(id)).toMatchObject({ id, file_name: 'daves notes.txt', uploaded_by: DAVE });
  });

  it('a member who can edit the record renames another member\'s attachment, through the update gate', async () => {
    await seedFile('f_alice_for_bob', ALICE);
    const id = await attachAs(ALICE, 'f_alice_for_bob');

    const answer = await rename(id, BOB, { file_name: 'named by bob.txt' });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(await attachmentRow(id)).toMatchObject({ id, file_name: 'named by bob.txt', uploaded_by: ALICE });
  });

  it('an editor of the record without the edit grant is refused the grant\'s 403 on another member\'s attachment', async () => {
    await seedFile('f_bob_for_alice', BOB);
    const id = await attachAs(BOB, 'f_bob_for_alice');

    const answer = await rename(id, ALICE);
    expect([answer.status, answer.body?.error?.code], JSON.stringify(answer.body)).toEqual([403, 'PERMISSION_DENIED']);
    expect(await attachmentRow(id)).toMatchObject({ id, file_name: 'f_bob_for_alice.txt', uploaded_by: BOB });
  });

  it('a member who reads the record but cannot edit it is refused the update gate\'s 403, and the name stays', async () => {
    await seedFile('f_alice_for_dave', ALICE);
    const id = await attachAs(ALICE, 'f_alice_for_dave');

    const answer = await rename(id, DAVE);
    expect([answer.status, answer.body?.error?.code], JSON.stringify(answer.body)).toEqual([403, 'RECORD_NOT_ACCESSIBLE']);
    expect(await attachmentRow(id)).toMatchObject({ id, file_name: 'f_alice_for_dave.txt' });
  });

  it('a caller who cannot read the record gets the unknown id\'s 404, and the name stays', async () => {
    await seedFile('f_alice_for_carol', ALICE);
    const id = await attachAs(ALICE, 'f_alice_for_carol');

    const hidden = await rename(id, CAROL);
    const unknown = await rename('att_no_such_row', ALICE);
    expect([hidden.status, hidden.body?.error?.code]).toEqual([404, 'RECORD_NOT_FOUND']);
    expect([unknown.status, unknown.body?.error?.code]).toEqual([404, 'RECORD_NOT_FOUND']);
    expect(await attachmentRow(id)).toMatchObject({ id, file_name: 'f_alice_for_carol.txt' });
  });

  it('a request that names nobody is refused 401, and the name stays', async () => {
    await seedFile('f_alice_anon_rename', ALICE);
    const id = await attachAs(ALICE, 'f_alice_anon_rename');

    const answer = await rename(id, null);
    expect([answer.status, answer.body?.error?.code]).toEqual([401, 'UNAUTHENTICATED']);
    expect(await attachmentRow(id)).toMatchObject({ id, file_name: 'f_alice_anon_rename.txt' });
  });

  it('refuses a blank name, another key, a non-object body and a query parameter with 400, and the name stays', async () => {
    await seedFile('f_alice_bad_body', ALICE);
    const id = await attachAs(ALICE, 'f_alice_bad_body');

    for (const answer of [
      await rename(id, ALICE, { file_name: '   ' }),
      await rename(id, ALICE, { file_name: 7 }),
      await rename(id, ALICE, {}),
      await rename(id, ALICE, { file_name: 'x.txt', parent_id: 'elsewhere' }),
      await rename(id, ALICE, ['x.txt']),
      await rename(id, ALICE, { file_name: 'x.txt' }, { force: '1' }),
    ]) {
      expect([answer.status, answer.body?.error?.code], JSON.stringify(answer.body)).toEqual([400, 'VALIDATION_ERROR']);
    }
    expect(await attachmentRow(id)).toMatchObject({ id, file_name: 'f_alice_bad_body.txt', parent_id: stack.caseId });
  });
});

describe('an attachment read serves its uploader as the reader may read that user', () => {
  let stack: DoorStack;
  const { seedFile, attachAs } = doorFixture(() => stack);
  const readAs = (user: string, id: string) =>
    stack.engine.findOne('sys_attachment', {
      where: { id },
      expand: { uploaded_by: { object: 'uploaded_by' } },
      context: { userId: user, tenantId: ORG },
    } as EngineQueryOptions);

  beforeAll(async () => {
    stack = await bootDoorStack();
  });

  afterAll(async () => {
    await stopDoorStack(stack);
  });

  it('another member\'s attachment carries its uploader\'s row and name for a reader who may read that user', async () => {
    await seedFile('f_alice_named', ALICE);
    const id = await attachAs(ALICE, 'f_alice_named');

    const row = await readAs(BOB, id);
    expect(row?.uploaded_by).toMatchObject({ id: ALICE, name: 'Alice Uploader' });
  });

  it('a reader the user read refuses keeps the stored id and is served no name', async () => {
    await seedFile('f_alice_unnamed', ALICE);
    const id = await attachAs(ALICE, 'f_alice_unnamed');

    const row = await readAs(DAVE, id);
    expect(row, 'the reader reads the attachment itself').toMatchObject({ id, file_name: 'f_alice_unnamed.txt' });
    expect(row?.uploaded_by).toBe(ALICE);
    expect(JSON.stringify(row)).not.toContain('Alice Uploader');
  });
});

// [#36506] The same two doors on a kernel with no `http.server` (a hosted
// tenant kernel): nothing is mounted, and the `file-attachments` service's
// `handleAttachmentDoor` — what the runtime dispatcher's `/attachments` domain
// forwards to — runs the very mount the `http.server` branch runs, over the
// same kernel. Driven with web-standard requests, as the dispatcher hands them.
describe('[#36506] with no http.server, the file-attachments member serves the removal and rename doors', () => {
  let stack: DoorStack;
  const { attachmentRow, seedFile, attachAs } = doorFixture(() => stack);
  const member = () => {
    const service = stack.services.get('file-attachments') as { handleAttachmentDoor?: (r: Request) => Promise<Response> };
    expect(typeof service?.handleAttachmentDoor, 'the file-attachments service carries the door member').toBe('function');
    return service.handleAttachmentDoor!;
  };
  const send = async (method: string, id: string, user: string | null, body?: unknown): Promise<Answer> => {
    const res = await member()(new Request(`http://tenant.example/api/v1/attachments/${id}`, {
      method,
      headers: { 'content-type': 'application/json', ...(user === null ? {} : { 'x-test-user': user }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    return { status: res.status, body: await res.json() };
  };

  beforeAll(async () => {
    stack = await bootDoorStack({ httpServer: false });
  });

  afterAll(async () => {
    await stopDoorStack(stack);
  });

  it('mounts nothing: the kernel has no http-server', () => {
    expect(stack.routes.size).toBe(0);
  });

  it('the uploader renames, then removes, their own attachment: 200 each, and the store follows', async () => {
    await seedFile('f_hosted_own', ALICE);
    const id = await attachAs(ALICE, 'f_hosted_own');

    const renamed = await send('PATCH', id, ALICE, { file_name: ' hosted-name.txt ' });
    expect(renamed, JSON.stringify(renamed.body)).toEqual({ status: 200, body: { success: true, data: { id, file_name: 'hosted-name.txt' } } });
    expect((await attachmentRow(id))?.file_name).toBe('hosted-name.txt');

    const removed = await send('DELETE', id, ALICE);
    expect(removed, JSON.stringify(removed.body)).toEqual({ status: 200, body: { success: true, data: { id, deleted: true } } });
    expect(await attachmentRow(id)).toBeFalsy();
  });

  it('another member is refused 403 PERMISSION_DENIED, nobody named is 401, and the row stays', async () => {
    await seedFile('f_hosted_kept', ALICE);
    const id = await attachAs(ALICE, 'f_hosted_kept');

    expect(await send('DELETE', id, BOB)).toMatchObject({ status: 403, body: { error: { code: 'PERMISSION_DENIED' } } });
    expect(await send('DELETE', id, null)).toMatchObject({ status: 401, body: { error: { code: 'UNAUTHENTICATED' } } });
    expect(await send('PATCH', id, null, { file_name: 'x.txt' })).toMatchObject({ status: 401, body: { error: { code: 'UNAUTHENTICATED' } } });
    expect(await attachmentRow(id)).toMatchObject({ id, uploaded_by: ALICE });
  });

  it('a method or path that is neither door answers 404 ENDPOINT_NOT_FOUND without reaching a door', async () => {
    const res = await member()(new Request('http://tenant.example/api/v1/attachments/a_1', { method: 'GET' }));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ success: false, error: { code: 'ENDPOINT_NOT_FOUND' } });
  });
});

/**
 * #46141 — a `sys_attachment_version` row holds its file, and carries the read
 * rule of the attachment's parent record. Every case runs over the real engine
 * and the doors the plugin mounted. No door writes a version row yet, so the
 * rows here are written as the system, as that door will.
 */
describe('[#46141] a file only a version row names is kept, and read by whoever reads the record', () => {
  const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const DOORS = ['', '/url', '/preview', '/preview/url'] as const;
  let stack: DoorStack;
  let converter: FakeConverter;
  const { attachAs, attachmentRow, fileRow } = doorFixture(() => stack);
  const VERSION = 'sys_attachment_version';

  beforeAll(async () => {
    converter = await startFakeConverter();
    stack = await bootDoorStack({ preview: { converterUrl: converter.url }, posture: 'isolated' });
  });

  afterAll(async () => {
    await stopDoorStack(stack);
    await converter?.close();
  });

  const storage = () => stack.services.get('storage') as { upload(key: string, bytes: Buffer): Promise<void> };
  /** A committed Office file with bytes, ALICE's unless named. */
  const seedDocx = async (id: string, organizationId = ORG) => {
    const bytes = Buffer.from('PK\u0003\u0004 a pretend office document');
    await storage().upload(`attachments/${id}.docx`, bytes);
    await stack.engine.insert('sys_file', {
      id, key: `attachments/${id}.docx`, name: `${id}.docx`, mime_type: DOCX, size: bytes.length, scope: 'attachments',
      status: 'committed', owner_id: ALICE, organization_id: organizationId,
    }, { context: SYS });
  };
  const addVersion = async (attachmentId: string, versionNumber: number, fileId: string, organizationId = ORG) =>
    stack.engine.insert(VERSION, { attachment_id: attachmentId, version_number: versionNumber, file_id: fileId, file_name: `${fileId}.docx` },
      { context: { isSystem: true, tenantId: organizationId } });
  const versionsOf = (attachmentId: string) =>
    stack.engine.find(VERSION, { where: { attachment_id: attachmentId }, context: SYS } satisfies EngineQueryOptions) as Promise<Array<Record<string, unknown>>>;
  /** Move the attachment to `fileId`, its version `versionNumber`, as the system. */
  const moveTo = (attachmentId: string, fileId: string, versionNumber: number) =>
    stack.engine.update('sys_attachment', { file_id: fileId, version_number: versionNumber }, { where: { id: attachmentId }, context: SYS });
  /** An attachment ALICE uploaded, now at version 2: `<name>_v1` is named by its version row alone. */
  const versioned = async (name: string) => {
    const [oldFile, newFile] = [`${name}_v1`, `${name}_v2`];
    await seedDocx(oldFile);
    await seedDocx(newFile);
    const attachmentId = await attachAs(ALICE, oldFile);
    await addVersion(attachmentId, 1, oldFile);
    await addVersion(attachmentId, 2, newFile);
    await moveTo(attachmentId, newFile, 2);
    return { attachmentId, oldFile, newFile };
  };
  const statusOf = async (id: string) => (await fileRow(id))?.status;

  /** One GET on a file door, asked again while the preview copy is being made. */
  const open = async (door: (typeof DOORS)[number], fileId: string, user: string): Promise<Answer> => {
    const handler = stack.routes.get(`GET:/api/v1/storage/files/:fileId${door}`);
    if (!handler) throw new Error(`no route for ${door}`);
    for (let asked = 0; asked < 500; asked += 1) {
      const answer: Answer = { status: 200, body: undefined };
      const res: any = {
        json(data: unknown) { answer.body = data; return res; },
        send() { return res; },
        status(code: number) { answer.status = code; return res; },
        header() { return res; },
      };
      await handler({ params: { fileId }, query: {}, headers: { 'x-test-user': user }, method: 'GET', path: `/api/v1/storage/files/${fileId}${door}` } as never, res);
      if (answer.status !== 202 && answer.body?.error?.code !== 'PREVIEW_GENERATING') return answer;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('the preview never settled');
  };

  it('moving the attachment to a new file does not tombstone the file its version row names', async () => {
    const { attachmentId, oldFile, newFile } = await versioned('keep');
    expect(await attachmentRow(attachmentId)).toMatchObject({ file_id: newFile, version_number: 2 });
    expect(await statusOf(oldFile)).toBe('committed');
    expect(await statusOf(newFile)).toBe('committed');
    // The rows carry the organization of the attachment they belong to.
    const { organization_id: organizationId } = (await attachmentRow(attachmentId)) as Record<string, unknown>;
    expect(organizationId).toBe(ORG);
    expect((await versionsOf(attachmentId)).map((row) => row.organization_id)).toEqual([ORG, ORG]);
  });

  it('CONTROL a re-point of an attachment with no version row tombstones the prior file, as before', async () => {
    await seedDocx('plain_old');
    await seedDocx('plain_new');
    const attachmentId = await attachAs(ALICE, 'plain_old');
    await stack.engine.update('sys_attachment', { file_id: 'plain_new' }, { where: { id: attachmentId }, context: SYS });
    expect(await statusOf('plain_old')).toBe('deleted');
    expect(await statusOf('plain_new')).toBe('committed');
  });

  it('every file door serves an old version to a reader of the record, and refuses everybody else', async () => {
    const { oldFile } = await versioned('read');
    for (const door of DOORS) {
      // DAVE reads the record and uploaded nothing.
      const served = await open(door, oldFile, DAVE);
      expect(served.status, `${door || '/'} ${JSON.stringify(served.body)}`).toBe(door === '' || door === '/preview' ? 302 : 200);
      for (const refused of [CAROL, ERIN]) {
        const answer = await open(door, oldFile, refused);
        expect(answer.status, `${door || '/'} as ${refused}`).toBe(403);
        expect(answer.body.error.code, `${door || '/'} as ${refused}`).toBe('ATTACHMENT_DOWNLOAD_DENIED');
      }
    }
  });

  it('CONTROL the caller refused above reads an old version on a record of their own organization', async () => {
    const otherCase = String((await stack.engine.insert(CASE, { name: 'elsewhere', organization_id: OTHER_ORG }, { context: SYS })).id);
    await seedDocx('other_v1', OTHER_ORG);
    await seedDocx('other_v2', OTHER_ORG);
    const row = await stack.engine.insert('sys_attachment',
      { parent_object: CASE, parent_id: otherCase, file_id: 'other_v2', file_name: 'other.docx' }, { context: { isSystem: true, tenantId: OTHER_ORG } });
    await addVersion(String(row.id), 1, 'other_v1', OTHER_ORG);
    expect((await open('/url', 'other_v1', ERIN)).status).toBe(200);
    expect((await open('/url', 'other_v1', DAVE)).status).toBe(403);
  });

  it('a tombstoned old version is served, and the reap guard restores it instead of deleting it', async () => {
    const { oldFile } = await versioned('reap');
    const tombstone = { status: 'deleted', deleted_at: '2026-01-01T00:00:00.000Z' };
    await seedDocx('reap_free');
    for (const id of [oldFile, 'reap_free']) await stack.engine.update('sys_file', tombstone, { where: { id }, context: SYS });
    expect((await open('/url', oldFile, DAVE)).status).toBe(200);

    const guard = createSysFileReapGuard(stack.engine as never, () => storage() as never, silentLogger());
    const rows = [(await fileRow(oldFile)) as Record<string, unknown>, (await fileRow('reap_free')) as Record<string, unknown>];
    // CONTROL the tombstone nothing names is confirmed in the same sweep.
    expect(await guard('sys_file', rows)).toEqual(['reap_free']);
    expect(await fileRow(oldFile)).toMatchObject({ status: 'committed', deleted_at: null });
  });

  it('a file field that names an old version gets a copy, and the version keeps its own file', async () => {
    const { attachmentId, oldFile } = await versioned('copy');
    const saved = await stack.engine.insert(CASE, { name: 'copied', evidence: oldFile, organization_id: ORG }, { context: { userId: ALICE, tenantId: ORG } });
    const owned = (await stack.engine.find('sys_file', { where: { ref_object: CASE, ref_id: String(saved.id) }, context: SYS })) as Array<Record<string, unknown>>;
    expect(owned).toHaveLength(1);
    expect(owned[0].id).not.toBe(oldFile);
    expect((await fileRow(oldFile))?.ref_object ?? null).toBeNull();
    expect((await versionsOf(attachmentId)).map((row) => row.file_id)).toContain(oldFile);
  });

  it.each(['by id', 'by predicate'])('a delete %s removes the version rows and tombstones what nothing else holds', async (how) => {
    const name = how === 'by id' ? 'del' : 'delp';
    for (const file of ['a', 'b', 'shared']) await seedDocx(`${name}_${file}`);
    const attachmentId = await attachAs(ALICE, `${name}_b`);
    // Three rows: one file twice (a restored version), and one another attachment names.
    await addVersion(attachmentId, 1, `${name}_a`);
    await addVersion(attachmentId, 2, `${name}_shared`);
    await addVersion(attachmentId, 3, `${name}_a`);
    const other = await attachAs(ALICE, `${name}_shared`);
    const tombstones: string[] = [];
    const update = stack.engine.update.bind(stack.engine);
    const spy = vi.spyOn(stack.engine, 'update').mockImplementation((async (object: string, data: any, options: any) => {
      if (object === 'sys_file' && data.status === 'deleted') tombstones.push(String(options?.where?.id ?? data.id));
      return update(object, data, options);
    }) as never);
    try {
      await stack.engine.delete('sys_attachment', how === 'by id'
        ? { where: { id: attachmentId }, context: SYS }
        : { where: { file_id: `${name}_b` }, multi: true, context: SYS });
    } finally {
      spy.mockRestore();
    }

    expect(await versionsOf(attachmentId)).toEqual([]);
    expect(tombstones.sort()).toEqual([`${name}_a`, `${name}_b`]);
    expect(await statusOf(`${name}_a`)).toBe('deleted');
    expect(await statusOf(`${name}_b`)).toBe('deleted');
    expect(await statusOf(`${name}_shared`)).toBe('committed');
    expect(await attachmentRow(other)).toMatchObject({ file_id: `${name}_shared` });
    // Asked again it finds nothing.
    expect(await deleteVersionRowsOf(stack.engine as never, silentLogger(), { id: attachmentId, organization_id: ORG })).toEqual([]);
  });

  it('version rows that could not be deleted are said, and keep their files', async () => {
    const { attachmentId, oldFile, newFile } = await versioned('stuck');
    const logger = silentLogger();
    const failing = {
      find: stack.engine.find.bind(stack.engine), getObject: stack.engine.getObject.bind(stack.engine),
      delete: async () => { throw new Error('database is locked'); },
    };
    const named = await deleteVersionRowsOf(failing as never, logger, { id: attachmentId, organization_id: ORG });
    expect(named.sort()).toEqual([oldFile, newFile]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0][0]).toContain('database is locked');
    expect(await findFileHolder(stack.engine as never, oldFile, {})).toBe('attachment-version');
  });

  it('the batched hold question answers what the single one does, for each kind of holder', async () => {
    const { oldFile, newFile } = await versioned('batch');
    await seedDocx('batch_free');
    const rows: Array<Record<string, unknown>> = [
      { id: oldFile }, { id: newFile }, { id: 'batch_free' }, { id: 'batch_owned', ref_object: CASE, ref_id: 'c1' },
    ];
    const single = await Promise.all(rows.map((row) => findFileHolder(stack.engine as never, String(row.id), row)));
    expect(single).toEqual(['attachment-version', 'attachment', null, 'field-owner']);
    const held = await findHeldFiles(stack.engine as never, rows);
    expect(rows.map((row) => held.has(String(row.id)))).toEqual(single.map((holder) => holder !== null));
  });

  it('a caller cannot write version_number, on a create or on an update', async () => {
    await seedDocx('number');
    const row = await stack.engine.insert('sys_attachment',
      { parent_object: CASE, parent_id: stack.caseId, file_id: 'number', file_name: 'number.docx', version_number: 9 },
      { context: { userId: ALICE, tenantId: ORG } });
    expect((await attachmentRow(String(row.id)))?.version_number ?? null).toBeNull();
    await stack.engine.update('sys_attachment', { version_number: 7, file_name: 'renamed.docx' },
      { where: { id: String(row.id) }, context: { userId: BOB, tenantId: ORG } });
    const after = await attachmentRow(String(row.id));
    expect(after?.file_name).toBe('renamed.docx');
    expect(after?.version_number ?? null).toBeNull();
  });

  it('the version object is written by the engine only, and no generic data operation reaches it', () => {
    expect(SystemAttachmentVersion).toMatchObject({ managedBy: 'engine-owned', access: { default: 'private' } });
    for (const operation of ['get', 'list', 'create', 'update', 'delete', 'bulk', 'export', 'import']) {
      expect(apiExposureDenialReason(SystemAttachmentVersion.enable, operation), operation).toBe('api-disabled');
    }
    expect(stack.engine.getObject(VERSION)).toMatchObject({ enable: { apiEnabled: false } });
  });

  it('two rows of one attachment cannot carry one version number', async () => {
    const { attachmentId, oldFile } = await versioned('unique');
    await expect(addVersion(attachmentId, 2, oldFile)).rejects.toThrow();
    expect(await versionsOf(attachmentId)).toHaveLength(2);
  });

  // Last: it drops the table of this stack.
  it('where the table was not created yet, every rule answers as if no attachment had versions', async () => {
    const { attachmentId, oldFile, newFile } = await versioned('early');
    await (stack.engine.getDriverForObject('sys_file') as unknown as { execute(sql: string): Promise<unknown> }).execute(`DROP TABLE ${VERSION}`);
    expect(await findFileHolder(stack.engine as never, newFile, {})).toBe('attachment');
    expect(await findFileHolder(stack.engine as never, oldFile, {})).toBeNull();
    expect((await open('/url', newFile, DAVE)).status).toBe(200);
    expect((await open('/url', newFile, CAROL)).status).toBe(403);
    await stack.engine.delete('sys_attachment', { where: { id: attachmentId }, context: SYS });
    expect(await statusOf(newFile)).toBe('deleted');
  });
});
