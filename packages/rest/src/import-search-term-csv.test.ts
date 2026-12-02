// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * 检索词条 (`sys_search_term`, objectstack#38710 step 1) through the GENERIC
 * async import door (`POST /data/sys_search_term/import/jobs`,
 * `sys_import_job`). The object is the first to pair `systemFields: { tenant:
 * false }` with `userActions.import`, and every operation on it requires
 * `manage_platform_settings`. This file pins that the door serves the
 * platform's real object (`@objectstack/platform-objects`, not a mirror) on a
 * real sqlite engine behind the REAL security layer (`SecurityPlugin`), with
 * the import's rows written under the caller's own context:
 *
 * - a caller holding the capability imports a file, one record per line, with
 *   the declared defaults and no organization stamped;
 * - a line that disables a platform word is refused for that row alone
 *   (the object's platform-word rule, reported on `enabled`) while the other
 *   lines of the same file land;
 * - a caller with a full CRUD grant but without the capability gets a job
 *   whose every row is refused `PERMISSION_DENIED`, and no record lands.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { SysImportJob } from '@objectstack/platform-objects/audit';
import { SysSearchTerm } from '@objectstack/platform-objects/system';
import { RestServer } from './rest-server';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'sys_search_term';
const SYS_CTX = { isSystem: true, userId: 'usr_system' };

/** A full CRUD grant on every object, without the platform capability. */
const MEMBER_SET = {
  name: 'member_default',
  label: 'Member',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
};
/** The same grant, plus the capability. */
const PLATFORM_ADMIN_SET = {
  name: 'platform_admin',
  label: 'Platform administrator',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
  systemPermissions: ['manage_platform_settings'],
};

const caller = (userId: string, set: string) => ({
  userId, tenantId: DEFAULT_ORGANIZATION_ID, positions: [], permissions: [set],
});
const ADMIN = caller('usr_admin', PLATFORM_ADMIN_SET.name);
const MEMBER = caller('usr_member', MEMBER_SET.name);

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
  while (liveEngines.length) {
    try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

function createMockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}

function makeRes() {
  const res: any = {
    write: () => true, end: () => {},
    header: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

async function boot() {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  const engine = new ObjectQL();
  liveEngines.push(engine);
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registry.registerObject(SysSearchTerm as any);
  engine.registry.registerObject(SysImportJob as any);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    if (!engine.registry.getObject(o.name)) engine.registry.registerObject(o as any);
  }

  // The real security layer over the same engine, as the kernel wires it.
  const services: Record<string, unknown> = {
    manifest: { register: () => undefined },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? [MEMBER_SET, PLATFORM_ADMIN_SET].find((s) => s.name === name) : engine.getSchema(name)) ?? null,
      list: async () => [MEMBER_SET, PLATFORM_ADMIN_SET],
    },
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const ctx = {
    logger,
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const security = new SecurityPlugin({ fallbackPermissionSet: MEMBER_SET.name });
  await security.init(ctx as never);
  await security.start(ctx as never);
  (engine as unknown as Record<symbol, unknown>)[Symbol.for('objectstack.objectql.securityServiceSource')] = () =>
    services.security;
  vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);

  const protocol = new ObjectStackProtocolImplementation(engine as any);
  const rest = new RestServer(createMockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
  // The request's execution context, as the kernel resolves it.
  const session: { caller: Record<string, unknown> } = { caller: ADMIN };
  (rest as any).resolveExecCtx = async () => session.caller;
  rest.registerRoutes();
  const routes = rest.getRoutes();
  const find = (method: string, path: string) => {
    const route = routes.find((r: any) => r.method === method && r.path === path);
    if (!route) throw new Error(`route not registered: ${method} ${path}`);
    return route;
  };
  return {
    engine,
    session,
    create: find('POST', '/api/v1/data/:object/import/jobs'),
    progress: find('GET', '/api/v1/data/import/jobs/:jobId'),
    results: find('GET', '/api/v1/data/import/jobs/:jobId/results'),
  };
}

type Booted = Awaited<ReturnType<typeof boot>>;

/** POST the CSV to the async door as `as`, and wait for the job's terminal state. */
async function importCsv(ctx: Booted, as: Record<string, unknown>, csv: string): Promise<{ job: any; results: any[] }> {
  ctx.session.caller = as;
  const res = makeRes();
  await ctx.create.handler({ params: { object: OBJECT }, body: { format: 'csv', csv } } as any, res);
  expect(res._status).toBe(201);
  const jobId = res._json.jobId;
  for (let i = 0; i < 200; i++) {
    const p = makeRes();
    await ctx.progress.handler({ params: { jobId }, query: {} } as any, p);
    if (['succeeded', 'failed', 'cancelled'].includes(p._json?.status)) {
      const r = makeRes();
      await ctx.results.handler({ params: { jobId }, query: {} } as any, r);
      return { job: p._json, results: r._json.results };
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`import job ${jobId} did not finish`);
}

/** Every stored search term, read as the system. */
const terms = async (ctx: Booted) =>
  ((await ctx.engine.find(OBJECT, { context: SYS_CTX } as never)) as Array<Record<string, any>>)
    .map((r) => ({ term: r.term, kind: r.kind, purpose: r.purpose, enabled: Boolean(r.enabled), organization_id: r.organization_id }))
    .sort((a, b) => String(a.term).localeCompare(String(b.term)));

describe('sys_search_term — CSV through the generic async import door, behind the real security layer', () => {
  let ctx: Booted;
  beforeEach(async () => {
    ctx = await boot();
  });

  it('lands one record per line for a caller holding manage_platform_settings, with no organization stamped', async () => {
    const { job } = await importCsv(ctx, ADMIN, [
      'term,kind',
      '明规条款,word',
      '制度汇编,word',
      '年假,stop_word',
    ].join('\n'));

    expect(job).toMatchObject({ status: 'succeeded', total: 3, created: 3, errors: 0 });
    expect(await terms(ctx)).toEqual([
      { term: '制度汇编', kind: 'word', purpose: 'knowledge', enabled: true, organization_id: undefined },
      { term: '年假', kind: 'stop_word', purpose: 'knowledge', enabled: true, organization_id: undefined },
      { term: '明规条款', kind: 'word', purpose: 'knowledge', enabled: true, organization_id: undefined },
    ].sort((a, b) => a.term.localeCompare(b.term)));
  });

  it('refuses a line that disables a platform word for that row alone, and lands the rest of the file', async () => {
    const { job, results } = await importCsv(ctx, ADMIN, [
      'term,kind,enabled',
      '年假,word,false', // a platform word, disabled: refused
      '是否,stop_word,false', // a platform stop word, disabled: kept by the cut
      '自建词,word,false', // the administrator's own word, disabled: kept
    ].join('\n'));

    expect(job).toMatchObject({ status: 'succeeded', total: 3, created: 2, errors: 1 });
    // The object's platform-word rule, reported on the field it names.
    expect(results[0]).toMatchObject({ row: 1, ok: false, action: 'failed', field: 'enabled', code: 'rule_violation' });
    expect(results[1]).toMatchObject({ row: 2, ok: true, action: 'created' });
    expect(results[2]).toMatchObject({ row: 3, ok: true, action: 'created' });
    expect((await terms(ctx)).map((t) => [t.term, t.kind, t.enabled])).toEqual(
      [['是否', 'stop_word', false], ['自建词', 'word', false]].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
  });

  it('refuses every row to a caller without the capability, whatever its grant, and lands nothing', async () => {
    const { job, results } = await importCsv(ctx, MEMBER, 'term,kind\n明规条款,word\n制度汇编,word\n');

    expect(job).toMatchObject({ status: 'failed', total: 2, created: 0, errors: 2 });
    expect(results).toHaveLength(2);
    for (const row of results) expect(row).toMatchObject({ ok: false, code: 'PERMISSION_DENIED' });
    expect(await terms(ctx)).toEqual([]);
  });
});
