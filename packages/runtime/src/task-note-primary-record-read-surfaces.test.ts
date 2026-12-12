// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0139 D7] A task is read through its primary record on every surface
 * that reads through the engine, on a REAL kernel booted the way
 * `objectstack dev` / `serve` boots it (the composition of
 * `action-selection-caller-scope.pin.test.ts`), each caller signed in over
 * HTTP:
 *
 *  - MCP: `query_records` (the bridge's `query`);
 *  - AI: the read tools' `aggregate_records` (the bridge's `aggregate`);
 *  - search: the data door's `search` on the task list;
 *  - analytics: `POST /api/v1/analytics/query` over a cube on `sys_task`.
 *
 * No surface has a rule of its own: each is served by the one scope the
 * sharing service answers. So on each, the member who reads the account sees
 * the task on it, a member who does not sees nothing of it, and the task's
 * creator sees both tasks (the control that the surface serves rows at all).
 *
 * This file lives here because `packages/runtime` is the one package that
 * depends on every one of those surfaces and on the security and sharing
 * plugins.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { createRestApiPlugin } from '@objectstack/rest';
import { AuthManager, AuthPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { AnalyticsServicePlugin } from '@objectstack/service-analytics';
// Paid at collection: the source under test loads it on first use (`check:test-source-alias`).
import '@objectstack/metadata';
import { AppPlugin } from './app-plugin.js';
import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';
import { createDispatcherPlugin } from './dispatcher-plugin.js';

const BOOT_TIMEOUT = 180_000;
const ORIGIN = 'http://localhost:3000';
const API = '/api/v1';
const ORG = 'org_prs_a';
const ORG_B = 'org_prs_b';
const ACCOUNT = 'prs_account';
const PROJECT = 'prs_project';
const CUBE = 'prs_tasks';
const READABLE = 'tsk_prs_readable';
const UNREADABLE = 'tsk_prs_unreadable';

type Caller = 'creator' | 'reader' | 'stranger';
const CALLERS: Record<Caller, { email: string; password: string }> = {
  creator: { email: 'prs-creator@example.invalid', password: 'Creator-Pass-123' },
  reader: { email: 'prs-reader@example.invalid', password: 'Reader-Pass-123' },
  stranger: { email: 'prs-stranger@example.invalid', password: 'Stranger-Pass-123' },
};
/** What each caller reads of the two tasks, on every surface. */
const SEES: Record<Caller, string[]> = { creator: [READABLE, UNREADABLE], reader: [READABLE], stranger: [] };

const PIN_APP: any = {
  manifest: { id: 'com.pin.primaryRecordReadSurfaces', name: 'Primary record read, per surface', version: '1.0.0' },
  objects: [
    {
      name: ACCOUNT,
      label: 'Account',
      sharingModel: 'private',
      fields: { name: { type: 'text', label: 'Name' } },
    },
    {
      name: PROJECT,
      label: 'Project',
      sharingModel: 'public_read',
      fields: { name: { type: 'text', label: 'Name' } },
    },
  ],
  permissions: [
    {
      name: 'prs_member_default',
      label: 'Member default',
      isDefault: true,
      objects: {
        [ACCOUNT]: { allowRead: true, allowCreate: true, allowEdit: true },
        [PROJECT]: { allowRead: true, allowCreate: true, allowEdit: true },
        sys_task: { allowRead: true, allowCreate: true, allowEdit: true },
        sys_note: { allowRead: true, allowCreate: true, allowEdit: true },
      },
    },
  ],
};

const TASK_CUBE = {
  name: CUBE,
  title: 'Tasks',
  sql: 'sys_task',
  measures: { count: { label: 'Rows', type: 'count' as const, sql: '*' } },
  dimensions: { id: { label: 'Id', type: 'string' as const, sql: 'id' } },
};

function orgScopingSlotPlugin(): Plugin {
  return {
    name: 'com.objectstack.test.prs-org-scoping',
    version: '1.0.0',
    init: async (ctx: PluginContext) => {
      ctx.registerService('org-scoping', { supportedPostures: ['isolated'] });
    },
  };
}

/** The `mcp` slot: calls the bridge member a read tool calls, and answers what it returned or threw. */
function bridgeProbeMcpPlugin(): Plugin {
  return {
    name: 'com.objectstack.test.prs-bridge-probe',
    version: '1.0.0',
    init: async (ctx: PluginContext) => {
      ctx.registerService('mcp', {
        handleHttpRequest: async (_req: Request, opts: { bridge: any; parsedBody: any }) => {
          const { tool, args, object = 'sys_task' } = opts.parsedBody ?? {};
          let answer: Record<string, unknown>;
          try {
            const result = tool === 'aggregate_records'
              ? await opts.bridge.aggregate(object, args)
              : await opts.bridge.query(object, args);
            answer = { status: 200, result };
          } catch (err: any) {
            answer = { status: err?.status ?? err?.statusCode ?? 500, code: err?.code, message: err?.message };
          }
          return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
        },
        renderSkill: () => '# skill',
      });
    },
  };
}

let kernel: any;
let httpServer: any;
let app: any;
let engine: any;
let prevNodeEnv: string | undefined;
const tokens: Record<Caller, string> = { creator: '', reader: '', stranger: '' };
const userIds: Record<Caller, string> = { creator: '', reader: '', stranger: '' };
const sys = { context: { isSystem: true } };

const req = (path: string, init?: RequestInit) => app.request(`${ORIGIN}${API}${path}`, init);
const as = (caller: Caller, method: string, path: string, payload?: unknown) =>
  req(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${tokens[caller]}`,
    },
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
  });

/** Which of the two tasks an answer names, whatever its envelope. */
const tasksIn = (payload: unknown): string[] => {
  const text = JSON.stringify(payload);
  return [READABLE, UNREADABLE].filter((id) => text.includes(id));
};

async function signUpMember(who: { email: string; password: string }, n: number): Promise<string> {
  const auth: any = await kernel.getServiceAsync('auth');
  const ticket = auth.stageOperatorProvisioning(who.email);
  let res: Response;
  try {
    res = await req('/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: who.email, password: who.password, name: `prs member ${n}`, [AuthManager.OPERATOR_PROVISIONING_TICKET_FIELD]: ticket }),
    });
  } finally {
    auth.clearOperatorProvisioning(who.email);
  }
  if (!res.ok) throw new Error(`signUp failed: ${res.status} ${await res.text()}`);
  return (await res.json() as any).token;
}

/**
 * The drivers that declare `supports.readableIdsLeaf` and can be booted here.
 * The arm is an OR-position leaf the driver itself answers, so each boot runs
 * every surface. The organization wall is pinned on the SQL driver alone: the
 * in-memory driver refuses to start under a walled posture (it scopes nothing
 * by tenant), so the two drivers are compared where both boot, under `single`.
 */
const BOOTS = [
  ['sqlite-wasm, isolated', 'sqlite-wasm', { filename: ':memory:' }, 'isolated'],
  ['sqlite-wasm, single', 'sqlite-wasm', { filename: ':memory:' }, 'single'],
  ['memory, single', 'memory', {}, 'single'],
] as const;
const SERVED: Record<string, Record<string, string[]>> = {};
/** The ids of the rows an answer lists, whatever its envelope. */
const idsIn = (payload: unknown): string[] => {
  const ids = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') {
      const id = (node as Record<string, unknown>).id;
      if (typeof id === 'string') ids.add(id);
      Object.values(node).forEach(walk);
    }
  };
  walk(payload);
  return [...ids].sort();
};

describe.each(BOOTS)('ADR-0139 D7 on %s', (boot, driver, config, posture) => {
  const walled = posture === 'isolated';
  beforeAll(async () => {
    prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    vi.stubEnv('OS_TENANCY_POSTURE', posture);
    vi.stubEnv('OS_PLATFORM_OWNER_EMAIL', 'prs-owner@example.invalid');

    kernel = new ObjectKernel();
    if (walled) await kernel.use(orgScopingSlotPlugin());
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new DefaultDatasourcePlugin({ driver, config }));
    await kernel.use(new HonoServerPlugin({ port: 0 }));
    await kernel.use(new AppPlugin(PIN_APP));
    await kernel.use(new PlatformObjectsPlugin());
    await kernel.use(new AuthPlugin({ secret: 'primary-record-read-surfaces-secret', autoDefaultOrganization: false }));
    await kernel.use(new SecurityPlugin(appSecurityPluginOptions(PIN_APP)));
    await kernel.use(new SharingServicePlugin());
    await kernel.use(new AnalyticsServicePlugin({ cubes: [TASK_CUBE as any] }));
    await kernel.use(bridgeProbeMcpPlugin());
    await kernel.use(createRestApiPlugin({}));
    await kernel.use(createDispatcherPlugin({}));
    await kernel.bootstrap();

    httpServer = await kernel.getServiceAsync('http-server');
    app = httpServer.getRawApp();
    engine = await kernel.getServiceAsync('objectql');

    await engine.insert('sys_organization', { id: ORG, name: ORG, slug: ORG }, sys);
    let n = 0;
    for (const caller of ['creator', 'reader', 'stranger'] as const) {
      tokens[caller] = await signUpMember(CALLERS[caller], ++n);
      const user = await engine.findOne('sys_user', { where: { email: CALLERS[caller].email }, ...sys });
      if (!user?.id) throw new Error(`precondition: ${caller} was not provisioned`);
      userIds[caller] = String(user.id);
      await engine.insert('sys_member', { organization_id: ORG, user_id: user.id, role: 'member' }, sys);
      const sessions = await engine.find('sys_session', { where: { user_id: user.id }, ...sys });
      for (const s of sessions ?? []) {
        await engine.update('sys_session', { active_organization_id: ORG }, { where: { id: s.id }, ...sys });
      }
    }

    await engine.insert(ACCOUNT, { id: 'acc_prs_reader', name: 'Readable', owner_id: userIds.reader, organization_id: ORG }, sys);
    await engine.insert(ACCOUNT, { id: 'acc_prs_creator', name: 'Unreadable', owner_id: userIds.creator, organization_id: ORG }, sys);
    for (const [id, account] of [[READABLE, 'acc_prs_reader'], [UNREADABLE, 'acc_prs_creator']] as const) {
      await engine.insert('sys_task', {
        id, title: `Zebra ${id}`, owner_id: userIds.creator, created_by: userIds.creator, organization_id: ORG,
        object_name: ACCOUNT, record_id: account,
      }, sys);
    }
  }, BOOT_TIMEOUT);

  afterAll(async () => {
    try { await httpServer?.close?.(); } catch { /* best-effort */ }
    try { await kernel?.shutdown?.(); } catch { /* best-effort */ }
    vi.unstubAllEnvs();
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  }, 60_000);

  const CASES = (['creator', 'reader', 'stranger'] as const).map((caller) => [caller, SEES[caller]] as const);

  describe('a task is read through its primary record on every read surface', () => {
    it.each(CASES)('MCP query_records: %s reads %j', async (caller, sees) => {
      const res = await as(caller, 'POST', '/mcp', { tool: 'query_records', args: { fields: ['id', 'title'], limit: 50 } });
      const body = await res.json() as any;
      expect(body.status, JSON.stringify(body)).toBe(200);
      expect(tasksIn(body.result)).toEqual(sees);
    });

    it.each(CASES)('AI aggregate_records: %s counts %j', async (caller, sees) => {
      const res = await as(caller, 'POST', '/mcp', {
        tool: 'aggregate_records',
        args: { groupBy: ['id'], aggregations: [{ function: 'count', field: 'id', alias: 'n' }] },
      });
      const body = await res.json() as any;
      expect(body.status, JSON.stringify(body)).toBe(200);
      expect(tasksIn(body.result)).toEqual(sees);
      expect((body.result as Array<{ n: number }>).reduce((sum, row) => sum + Number(row.n), 0)).toBe(sees.length);
    });

    it.each(CASES)('search: %s finds %j', async (caller, sees) => {
      const res = await as(caller, 'GET', '/data/sys_task?search=Zebra');
      const body = await res.json();
      expect(res.status, JSON.stringify(body)).toBe(200);
      expect(tasksIn(body)).toEqual(sees);
    });

    it.each(CASES)('analytics: %s gets %j from a cube over the task table', async (caller, sees) => {
      const res = await as(caller, 'POST', '/analytics/query', { cube: CUBE, measures: ['count'], dimensions: ['id'] });
      const body = await res.json();
      expect(res.status, JSON.stringify(body)).toBe(200);
      expect(tasksIn(body)).toEqual(sees);
    });
  });

  describe('the read through a primary record stops at the organization wall', () => {
    // The project object is `public_read`: a member reads every project of their
    // OWN organization. The arm is a read of the project under the caller, so the
    // wall sits inside it; a row that came to point at another organization's
    // project derives nothing, however widely the reader reads the object.
    const HOME = { task: 'tsk_prs_home_project', note: 'nte_prs_home_project' };
    const CROSS = { task: 'tsk_prs_cross_org', note: 'nte_prs_cross_org' };
    const OBJECTS = [['sys_task', 'task'], ['sys_note', 'note']] as const;

    const listed = async (caller: Caller, object: string): Promise<string> => {
      const res = await as(caller, 'GET', `/data/${object}?limit=200`);
      const body = await res.json();
      expect(res.status, JSON.stringify(body)).toBe(200);
      return JSON.stringify(body);
    };
    const explained = async (caller: Caller, object: string, recordId: string) => {
      const res = await as(caller, 'POST', '/security/explain', { object, operation: 'read', recordId });
      const body = await res.json() as any;
      expect(res.status, JSON.stringify(body)).toBe(200);
      return (body?.data ?? body)?.record?.visible;
    };

    beforeAll(async () => {
      await engine.insert('sys_organization', { id: ORG_B, name: ORG_B, slug: ORG_B }, sys);
      await engine.insert(PROJECT, { id: 'prj_prs_home', name: 'Ours', owner_id: userIds.creator, organization_id: ORG }, sys);
      await engine.insert(PROJECT, { id: 'prj_prs_other', name: 'Theirs', owner_id: userIds.creator, organization_id: ORG_B }, sys);
      for (const [ids, project] of [[HOME, 'prj_prs_home'], [CROSS, 'prj_prs_other']] as const) {
        await engine.insert('sys_task', {
          id: ids.task, title: ids.task, owner_id: userIds.creator, created_by: userIds.creator, organization_id: ORG,
          object_name: PROJECT, record_id: project,
        }, sys);
        await engine.insert('sys_note', {
          id: ids.note, title: ids.note, body: ids.note, owner_id: userIds.creator, created_by: userIds.creator, organization_id: ORG,
          object_name: PROJECT, record_id: project,
        }, sys);
      }
      const kept = await engine.findOne(PROJECT, { where: { id: 'prj_prs_other' }, ...sys });
      if (kept?.organization_id !== ORG_B) throw new Error('precondition: the other organization\'s project was not stored there');
    }, BOOT_TIMEOUT);

    afterAll(async () => {
      // What this driver served, kept for the comparison at the end of the file.
      const served: Record<string, string[]> = {};
      for (const caller of ['creator', 'reader', 'stranger'] as const) {
        for (const [object] of OBJECTS) served[`${caller} ${object}`] = idsIn(JSON.parse(await listed(caller, object)));
      }
      SERVED[boot] = served;
    });

    it.runIf(walled)('precondition: the reader reads their own organization\'s project and not the other one', async () => {
      expect((await as('reader', 'GET', `/data/${PROJECT}/prj_prs_home`)).status).toBe(200);
      expect((await as('reader', 'GET', `/data/${PROJECT}/prj_prs_other`)).status).toBe(404);
      expect(await listed('reader', PROJECT)).not.toContain('prj_prs_other');
    });

    it.each(['reader', 'stranger'] as const)('%s reads the row on their own organization\'s project, by list and in explain', async (caller) => {
      for (const [object, kind] of OBJECTS) {
        expect(await listed(caller, object)).toContain(HOME[kind]);
        expect(await explained(caller, object, HOME[kind])).toBe(true);
      }
    });

    it.runIf(walled).each(['reader', 'stranger'] as const)('%s derives nothing from a pointer at the other organization\'s project: list, by id, count and explain', async (caller) => {
      for (const [object, kind] of OBJECTS) {
        const id = CROSS[kind];
        expect(await listed(caller, object)).not.toContain(id);
        expect((await as(caller, 'GET', `/data/${object}/${id}`)).status).toBe(404);
        expect(await explained(caller, object, id)).toBe(false);
        // The count is the statement the list is, not a second opinion: every row counted is a row listed.
        const res = await as(caller, 'POST', '/mcp', {
          tool: 'aggregate_records', object,
          args: { groupBy: ['id'], aggregations: [{ function: 'count', field: 'id', alias: 'n' }] },
        });
        const body = await res.json() as any;
        expect(body.status, JSON.stringify(body)).toBe(200);
        const counted = JSON.stringify(body.result);
        expect(counted).not.toContain(id);
        expect(counted).toContain(HOME[kind]);
      }
    });

    it.runIf(walled)('the creator still reads their own rows', async () => {
      for (const [object, kind] of OBJECTS) expect(await listed('creator', object)).toContain(CROSS[kind]);
    });
  });
});

describe('ADR-0139 D7: the two drivers that compile the leaf serve the same rows', () => {
  it('every caller is served the same tasks and notes on the SQL driver and on the in-memory driver', () => {
    const sql = SERVED['sqlite-wasm, single'];
    const memory = SERVED['memory, single'];
    expect(Object.keys(sql ?? {})).toHaveLength(6);
    expect(memory).toEqual(sql);
    // Not an agreement of two empty answers: the creator reads every row, the others the derived ones.
    expect(sql!['creator sys_task']).toEqual(expect.arrayContaining([READABLE, UNREADABLE, 'tsk_prs_home_project']));
    expect(sql!['reader sys_task']).toEqual(expect.arrayContaining([READABLE, 'tsk_prs_home_project']));
    expect(sql!['reader sys_task']).not.toContain(UNREADABLE);
    expect(sql!['stranger sys_task']).toContain('tsk_prs_home_project');
    expect(sql!['stranger sys_task']).not.toContain(READABLE);
    expect(sql!['reader sys_note']).toContain('nte_prs_home_project');
  });
});
