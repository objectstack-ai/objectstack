// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One real `ObjectQL` over sqlite `:memory:` with `StorageServicePlugin` booted
 * on the local adapter: the attachment gates, the lifecycle hooks and the routes
 * are the plugin's own. Shared by the suites that call the attachment doors.
 */

import { vi, type Mock } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { RouteHandler } from '@objectstack/spec/contracts';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { StorageServicePlugin } from '../storage-service-plugin.js';
import { installDefaultOrganization, DEFAULT_ORGANIZATION_ID } from '../default-organization.testkit.js';
import { ATTACHMENT_REMOVE_ROUTE, ATTACHMENT_RENAME_ROUTE } from '../attachment-removal-routes.js';
import type { StoragePreviewOptions } from '../preview-converter.js';

export const ORG = DEFAULT_ORGANIZATION_ID;
export const SYS = { isSystem: true } as const;
export const CASE = 'door_case';
/** Uploads the attachments under test. */
export const ALICE = 'u_alice';
/** Another member who edits the same case. */
export const BOB = 'u_bob';
/** A member who cannot read the case. */
export const CAROL = 'u_carol';
/** A member who reads the case but cannot edit it. */
export const DAVE = 'u_dave';
/** Signs in to another organization, and is a member of that one only. */
export const ERIN = 'u_erin';
export const OTHER_ORG = 'org_door_other';
const orgOf = (userId: string) => (userId === ERIN ? OTHER_ORG : ORG);
const READ_OPS = new Set(['find', 'findOne', 'count', 'aggregate']);

/** A logger that says nothing; its `warn` can be asked what it was told. */
export function silentLogger(): { [level in 'info' | 'warn' | 'debug' | 'error' | 'trace' | 'fatal']: Mock } & { child(): unknown } {
  return {
    info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn(),
    trace: vi.fn(), fatal: vi.fn(), child() { return this; },
  };
}

export type Answer = { status: number; body: any };

/** The booted door stack: one engine, the routes the plugin mounted, and the case. */
export interface DoorStack {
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
 *
 * `posture: 'isolated'` walls the organizations from each other.
 */
export async function bootDoorStack(opts: { httpServer?: boolean; preview?: StoragePreviewOptions; posture?: 'isolated'; transactions?: false } = {}): Promise<DoorStack> {
  const routes = new Map<string, RouteHandler>();
  const services = new Map<string, unknown>();
  let rootDir: string;
  let engine: ObjectQL;
  let caseId: string;
  rootDir = join(tmpdir(), `os-attachment-removal-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  await fs.mkdir(rootDir, { recursive: true });

  engine = new ObjectQL({ logger: silentLogger() } as never);
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
  // `transactions: false`: the driver declares it has none, as the libSQL
  // remote transport does, and the engine runs each unit without one.
  if (opts.transactions === false) {
    const supports = { ...driver.supports, transactionsUnsupported: true };
    Object.defineProperty(driver, 'supports', { get: () => supports });
  }
  engine.registerDriver(driver as never, true);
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

  // The kernel's own audit stamps, as every booted app has them: `created_at` is
  // the instant of the insert unless the write declares that it keeps its own.
  (new ObjectQLPlugin(engine) as unknown as { registerAuditHooks(ctx: unknown): void }).registerAuditHooks(ctx);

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

export async function stopDoorStack(stack: DoorStack | undefined): Promise<void> {
  try { await stack?.engine.destroy(); } catch { /* already torn down */ }
  if (stack?.rootDir) await fs.rm(stack.rootDir, { recursive: true, force: true });
}

/** One request on a door the plugin mounted; the session is whatever `x-test-user` names (none for `null`). */
export async function callDoor(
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
export function doorFixture(stack: () => DoorStack) {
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
