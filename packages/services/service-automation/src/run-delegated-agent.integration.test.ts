// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D10] A flow run an OAuth-delegated agent starts at a launch door
 * (the trigger route, the flow action door) runs as that delegation: every
 * data operation of a `runAs: 'user'` run is bounded by the agent's scope
 * ceiling AND by the delegator's own grants, as the agent's direct request is.
 * A run a record change starts is outside this rule.
 *
 * The start context is the one both launch doors hand the engine for a
 * delegated agent (`flowRunPrincipal`, `@objectstack/runtime`, pinned at the
 * doors by `flow-run-agent-account-kind.test.ts`): the person as `userId`, the
 * agent kind, the delegator, no positions and the scope ceiling as the grants.
 *
 * Directions decided before running:
 *  - delegator may only read an object: the run's update of it is refused;
 *  - delegator holds no grant on an object: the run's create and read of it
 *    are refused;
 *  - a read-only or actions-only ceiling: the run's write to an object the
 *    delegator may write is refused;
 *  - POSITIVE: a write-ceiling agent writes, through the run, an object the
 *    delegator may write, and edits the delegator's own row of it;
 *  - CONTROL: the delegator starting the same flows is answered as before,
 *    and an AI service account's run carries its own grants and no delegation;
 *  - the delegation survives a pause and its resume, and reaches `subflow`
 *    and `map` child runs;
 *  - `runAs: 'system'`: the elevated run's writes name the delegation, and a
 *    `runAs: 'user'` hook those writes fire is bounded as the agent is.
 *
 * The real stack: ObjectKernel, ObjectQLPlugin, driver-sql on better-sqlite3
 * `:memory:`, the identity objects, the real SecurityPlugin and
 * SharingServicePlugin, and the real AutomationEngine with its CRUD nodes.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, bindHooksToEngine, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createIdentityObjectsPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { MCP_AGENT_PERMISSION_SET_READ, MCP_AGENT_PERMISSION_SET_RESTRICTED, MCP_AGENT_PERMISSION_SET_WRITE } from '@objectstack/spec/ai';
import { RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';
import { AutomationServicePlugin } from './plugin.js';
import { carryChildEndingDelegation, carryResumedChildEnding, decidingSignalOf } from './run-parent-delegation.js';
import type { AutomationEngine } from './engine.js';

const SYS = { isSystem: true } as const;
const silentLogger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const text = (name: string) => ({ name, label: name, type: 'text' as const });

/** The delegator may read it and nothing more. */
const openObject = { name: 'dlg_open', label: 'Open', sharingModel: 'public_read_write', fields: { title: text('title') } };
/** The delegator holds no grant on it. */
const secretObject = { name: 'dlg_secret', label: 'Secret', sharingModel: 'public_read_write', fields: { title: text('title') } };
/** The delegator may read, create and edit it. */
const noteObject = { name: 'dlg_note', label: 'Note', sharingModel: 'public_read_write', fields: { title: text('title') } };

const memberProfile = PermissionSetSchema.parse({ name: 'dlg_member', label: 'Delegation: member profile', objects: {} });
const openReader = PermissionSetSchema.parse({ name: 'dlg_open_reader', label: 'Delegation: open reader', objects: { dlg_open: { allowRead: true } } });
const noteEditor = PermissionSetSchema.parse({
  name: 'dlg_note_editor', label: 'Delegation: note editor',
  objects: { dlg_note: { allowRead: true, allowCreate: true, allowEdit: true } },
});

const PAUSE = defineActionDescriptor({ type: 'dlg_pause', version: '1.0.0', name: 'Pause', supportsPause: true, resumeAuthority: 'any' });
const BOOM = defineActionDescriptor({ type: 'dlg_boom', version: '1.0.0', name: 'Boom' });

type Node = Record<string, unknown>;
const start: Node = { id: 'start', type: 'start', label: 'Start' };
const end: Node = { id: 'end', type: 'end', label: 'End' };
const create = (id: string, objectName: string): Node => ({ id, type: 'create_record', label: id, config: { objectName, fields: { title: id } } });
const read = (id: string, objectName: string): Node => ({ id, type: 'get_record', label: id, config: { objectName, filter: { id: 'secret_1' }, outputVariable: 'found' } });
const updateOpen: Node = { id: 'up', type: 'update_record', label: 'up', config: { objectName: 'dlg_open', filter: { id: 'open_1' }, fields: { title: 'changed' } } };
const updateOwnNote: Node = { id: 'up', type: 'update_record', label: 'up', config: { objectName: 'dlg_note', filter: { id: 'note_own' }, fields: { title: 'edited by run' } } };

/** start → nodes… → end, in a line. */
function line(name: string, nodes: Node[], runAs: 'user' | 'system' = 'user') {
  const all = [start, ...nodes, end];
  return {
    name, label: name, type: 'autolaunched', runAs,
    nodes: all,
    edges: all.slice(1).map((n, i) => ({ id: `e${i}`, source: String(all[i].id), target: String(n.id) })),
  };
}

const FLOWS = [
  line('dlg_update_open', [updateOpen]),
  line('dlg_create_secret', [create('mk', 'dlg_secret')]),
  line('dlg_read_secret', [read('rd', 'dlg_secret')]),
  line('dlg_create_note', [create('mk', 'dlg_note')]),
  line('dlg_edit_own_note', [updateOwnNote]),
  line('dlg_paused', [{ id: 'hold', type: 'dlg_pause', label: 'Hold' }, create('after', 'dlg_secret')]),
  line('dlg_paused_note', [{ id: 'hold', type: 'dlg_pause', label: 'Hold' }, create('after', 'dlg_note')]),
  line('dlg_sub', [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'dlg_create_secret' } }]),
  line('dlg_map', [{ id: 'each', type: 'map', label: 'Each', config: { flowName: 'dlg_create_secret', collection: [1], iteratorVariable: 'item' } }]),
  line('dlg_sys_create', [create('mk', 'dlg_secret')], 'system'),
  line('dlg_sub_sys', [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'dlg_sys_create' } }]),
  line('dlg_sub_note', [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'dlg_create_note' } }]),
  line('dlg_map_note', [{ id: 'each', type: 'map', label: 'Each', config: { flowName: 'dlg_create_note', collection: [1], iteratorVariable: 'item' } }]),
  // A child that waits on a decision, and a parent that writes after it ends.
  line('dlg_wait_child', [{ id: 'hold', type: 'dlg_pause', label: 'Hold' }]),
  line('dlg_wait_child_twice', [{ id: 'hold', type: 'dlg_pause', label: 'Hold' }, { id: 'hold2', type: 'dlg_pause', label: 'Hold again' }]),
  line('dlg_bubble_sub', [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'dlg_wait_child' } }, create('after', 'dlg_note')]),
  line('dlg_bubble_map', [{ id: 'each', type: 'map', label: 'Each', config: { flowName: 'dlg_wait_child', collection: [1], iteratorVariable: 'item' } }, create('after', 'dlg_note')]),
  // A parent that pauses again after its write, so what it then runs as stays readable.
  line('dlg_bubble_sub_hold', [
    { id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'dlg_wait_child' } },
    create('after', 'dlg_note'), { id: 'hold2', type: 'dlg_pause', label: 'Hold again' },
  ]),
  line('dlg_bubble_sub_twice', [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'dlg_wait_child_twice' } }, create('after', 'dlg_note')]),
  line('dlg_bubble_mid', [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'dlg_wait_child' } }]),
  line('dlg_bubble_nested', [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'dlg_bubble_mid' } }, create('after', 'dlg_note')]),
  // Three levels, resumed through the top run's id: the parent reads what the middle run's ending segment ran as.
  line('dlg_mid_twice', [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'dlg_wait_child_twice' } }]),
  line('dlg_top_twice', [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'dlg_mid_twice' } }, create('after', 'dlg_note')]),
  line('dlg_mid_two_calls', [
    { id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'dlg_wait_child' } },
    { id: 'call2', type: 'subflow', label: 'Call again', config: { flowName: 'dlg_wait_child' } },
  ]),
  line('dlg_top_two_calls', [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'dlg_mid_two_calls' } }, create('after', 'dlg_note')]),
  // A parent whose segment after its child throws once, so its consumed suspension is restored and re-sent.
  line('dlg_bubble_boom', [
    { id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'dlg_wait_child' } },
    { id: 'boom', type: 'dlg_boom', label: 'Boom' }, create('after', 'dlg_note'),
  ]),
];

describe('[ADR-0090 D10] a flow run a delegated agent starts at a launch door runs as that delegation', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let automation: AutomationEngine;
  let orgA = '';
  /** The context each operation on a `dlg_*` object carried past the security middleware (a refused one never arrives). */
  const seen: Array<{ object: string; operation: string; context: Record<string, any> }> = [];
  /** What the `runAs: 'user'` hook on `dlg_secret` inserts read of `dlg_note`, per firing. */
  const hookReads: unknown[] = [];

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'fatal' } });
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await kernel.use({
      name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
      async init(ctx: PluginContext) { ctx.registerService('driver.default', driver); },
    });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory' }));
    await kernel.use(createIdentityObjectsPlugin());
    await kernel.use(new SecurityPlugin({
      defaultPermissionSets: [...securityDefaultPermissionSets, memberProfile, openReader, noteEditor],
      fallbackPermissionSet: 'dlg_member',
    }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();

    ql = kernel.getService<ObjectQL>('objectql');
    automation = kernel.getService<AutomationEngine>('automation');
    automation.registerNodeExecutor({ type: 'dlg_pause', descriptor: PAUSE, async execute() { return { success: true, suspend: true }; } });
    for (const flow of FLOWS) automation.registerFlow(flow.name, flow as never);
    for (const o of [openObject, secretObject, noteObject]) ql.registry.registerObject(o as any, 'delegation-test', 'delegation-test');
    await ql.syncSchemas();

    const orgs = await ql.find('sys_organization', { context: SYS });
    orgA = String(orgs[0].id);
    const inOrg = { isSystem: true, tenantId: orgA } as const;
    await ql.insert('sys_user', { id: 'usr_mia', name: 'Mia', email: 'mia@example.test' }, { context: SYS });
    await ql.insert('sys_member', { id: 'mem_mia', user_id: 'usr_mia', organization_id: orgA, role: 'member' }, { context: SYS });
    for (const [id, set] of [['ups_open', 'dlg_open_reader'], ['ups_note', 'dlg_note_editor']]) {
      await ql.insert('sys_user_permission_set', { id, user_id: 'usr_mia', permission_set: set, organization_id: orgA }, { context: SYS });
    }
    await ql.insert('dlg_open', { id: 'open_1', title: 'Open', owner_id: 'usr_mia' }, { context: inOrg });
    await ql.insert('dlg_secret', { id: 'secret_1', title: 'Secret', owner_id: 'usr_mia' }, { context: inOrg });
    await ql.insert('dlg_note', { id: 'note_own', title: 'Own', owner_id: 'usr_mia' }, { context: inOrg });

    ql.registerMiddleware(async (opCtx: any, next: any) => {
      if (String(opCtx.object).startsWith('dlg_')) seen.push({ object: opCtx.object, operation: opCtx.operation, context: { ...(opCtx.context ?? {}) } });
      return next();
    });
    bindHooksToEngine(ql, [
      {
        name: 'dlg_read_as_user', object: 'dlg_secret', events: ['afterInsert'], priority: 100, runAs: 'user',
        handler: async (ctx: any) => {
          try {
            hookReads.push((await ctx.api.object('dlg_note').find({ fields: ['id'] })).map((r: any) => r.id));
          } catch (e: any) {
            hookReads.push({ code: e?.code, status: e?.statusCode ?? e?.status });
          }
        },
      } as any,
    ], { packageId: 'app:test', logger: silentLogger });
  }, 30_000);

  afterAll(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  /** The start context a launch door hands the engine for an agent with `ceiling`, acting for Mia. */
  const delegated = (ceiling: string[]) => ({
    userId: 'usr_mia', tenantId: orgA, accessible_org_ids: [orgA],
    principalKind: 'agent', onBehalfOf: { userId: 'usr_mia', principalKind: 'human' },
    positions: [], permissions: ceiling,
  });
  /** The start context a launch door hands the engine for Mia herself (no grants forwarded: run setup resolves hers). */
  const person = () => ({ userId: 'usr_mia', tenantId: orgA, accessible_org_ids: [orgA] });
  const run = (flow: string, context: Record<string, unknown>) => automation.execute(flow, context as never);
  const rowCount = async (object: string) => (await ql.find(object, { context: SYS })).length;
  /** The last operation on `object` a run made (the test's own system reads name no user). */
  const lastOn = (object: string) => [...seen].reverse().find((s) => s.object === object && s.context.userId)!;

  const WRITE = [MCP_AGENT_PERMISSION_SET_WRITE];
  /** A run refused by the security plugin: the refusal's code, whether the run itself or a child step met it. */
  const expectDenied = (res: any) => {
    expect(res.success, JSON.stringify(res)).toBe(false);
    expect(res.innerRefusal?.code ?? res.code, JSON.stringify(res)).toBe('PERMISSION_DENIED');
  };

  describe('the delegator intersection holds inside a runAs:\'user\' run', () => {
    it('an update of an object the delegator may only read is refused', async () => {
      const res = await run('dlg_update_open', delegated(WRITE));
      expectDenied(res);
      expect((await ql.find('dlg_open', { where: { id: 'open_1' }, context: SYS }))[0].title).toBe('Open');
    });

    it('a create on an object the delegator holds no grant on is refused', async () => {
      const before = await rowCount('dlg_secret');
      const res = await run('dlg_create_secret', delegated(WRITE));
      expectDenied(res);
      expect(await rowCount('dlg_secret')).toBe(before);
    });

    it('a read of an object the delegator holds no grant on is refused', async () => {
      const res = await run('dlg_read_secret', delegated(WRITE));
      expectDenied(res);
    });

    it('each operation carries the agent kind, the delegator and the ceiling, never the person\'s grants', async () => {
      await run('dlg_create_note', delegated(WRITE));
      expect(lastOn('dlg_note').context).toMatchObject({
        isSystem: false, userId: 'usr_mia', principalKind: 'agent',
        onBehalfOf: { userId: 'usr_mia' }, positions: [], permissions: WRITE,
      });
    });
  });

  describe('the agent ceiling holds inside a runAs:\'user\' run', () => {
    for (const [label, ceiling] of [['read-only', [MCP_AGENT_PERMISSION_SET_READ]], ['actions-only', [MCP_AGENT_PERMISSION_SET_RESTRICTED]]] as const) {
      it(`a ${label} agent's write to an object the delegator may write is refused`, async () => {
        const before = await rowCount('dlg_note');
        const res = await run('dlg_create_note', delegated([...ceiling]));
        expectDenied(res);
        expect(await rowCount('dlg_note')).toBe(before);
      });
    }

    it('an agent whose door forwarded no ceiling runs on an empty one, never on the person\'s grants', async () => {
      const before = await rowCount('dlg_note');
      const { permissions: _drop, positions: _none, ...noCeiling } = delegated(WRITE);
      const res = await run('dlg_create_note', noCeiling);
      expectDenied(res);
      expect(await rowCount('dlg_note')).toBe(before);
    });
  });

  describe('POSITIVE and CONTROLS', () => {
    it('POSITIVE: a write-ceiling agent writes, through the run, an object the delegator may write', async () => {
      const before = await rowCount('dlg_note');
      const res = await run('dlg_create_note', delegated(WRITE));
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect(await rowCount('dlg_note')).toBe(before + 1);
    });

    it('POSITIVE: a write-ceiling agent edits, through the run, the delegator\'s own row', async () => {
      const res = await run('dlg_edit_own_note', delegated(WRITE));
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect((await ql.find('dlg_note', { where: { id: 'note_own' }, context: SYS }))[0].title).toBe('edited by run');
      expect(lastOn('dlg_note').context).toMatchObject({ principalKind: 'agent', onBehalfOf: { userId: 'usr_mia' }, permissions: WRITE });
    });

    it('CONTROL: an AI service account\'s run carries its forwarded grants and its kind, and no delegation', async () => {
      const before = await rowCount('dlg_note');
      const account = { userId: 'usr_mia', tenantId: orgA, accessible_org_ids: [orgA], principalKind: 'agent', positions: [], permissions: ['dlg_note_editor'] };
      const res = await run('dlg_create_note', account);
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect(await rowCount('dlg_note')).toBe(before + 1);
      const ctx = lastOn('dlg_note').context;
      expect(ctx).toMatchObject({ principalKind: 'agent', permissions: ['dlg_note_editor'] });
      expect(ctx.onBehalfOf).toBeUndefined();
    });

    it('CONTROL: the delegator starting the same flows is answered as before', async () => {
      expectDenied(await run('dlg_update_open', person()));
      expectDenied(await run('dlg_create_secret', person()));
      expect((await run('dlg_create_note', person())).success).toBe(true);
      const ctx = lastOn('dlg_note').context;
      expect(ctx.principalKind).toBeUndefined();
      expect(ctx.onBehalfOf).toBeUndefined();
      expect(ctx.permissions).toEqual(expect.arrayContaining(['dlg_open_reader', 'dlg_note_editor']));
    });
  });

  describe('the delegation survives a pause and reaches child runs', () => {
    it('a resumed run keeps the delegation: the post-resume create on an ungranted object is refused', async () => {
      const before = await rowCount('dlg_secret');
      const paused = await run('dlg_paused', delegated(WRITE));
      expect(paused.status, JSON.stringify(paused)).toBe('paused');
      const res = await automation.resume(paused.runId!, {} as never);
      expectDenied(res);
      expect(await rowCount('dlg_secret')).toBe(before);
    });

    it('POSITIVE: a resumed run still writes what the delegation admits, as the delegation', async () => {
      const paused = await run('dlg_paused_note', delegated(WRITE));
      expect(paused.status, JSON.stringify(paused)).toBe('paused');
      const res = await automation.resume(paused.runId!, {} as never);
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect(lastOn('dlg_note').context).toMatchObject({ principalKind: 'agent', onBehalfOf: { userId: 'usr_mia' }, permissions: WRITE });
    });

    for (const flow of ['dlg_sub', 'dlg_map']) {
      it(`a ${flow === 'dlg_sub' ? 'subflow' : 'map'} child run keeps the delegation: its create on an ungranted object is refused`, async () => {
        const before = await rowCount('dlg_secret');
        const res = await run(flow, delegated(WRITE));
        expectDenied(res);
        expect(await rowCount('dlg_secret')).toBe(before);
      });
    }

    for (const flow of ['dlg_sub_note', 'dlg_map_note']) {
      it(`POSITIVE: a ${flow === 'dlg_sub_note' ? 'subflow' : 'map'} child run writes what the delegation admits, as the delegation`, async () => {
        const before = await rowCount('dlg_note');
        const res = await run(flow, delegated(WRITE));
        expect(res.success, JSON.stringify(res)).toBe(true);
        expect(await rowCount('dlg_note')).toBe(before + 1);
        expect(lastOn('dlg_note').context).toMatchObject({
          isSystem: false, principalKind: 'agent', onBehalfOf: { userId: 'usr_mia' }, positions: [], permissions: WRITE,
        });
      });
    }
  });

  describe('a resume door reads what a paused run carries (suspendedRunDelegation)', () => {
    it('a run the agent started names its delegator and its client; the person\'s own run names none; an unknown id is null', async () => {
      const agents = await run('dlg_paused_note', { ...delegated(WRITE), performedBy: { clientId: 'client_a' } });
      const own = await run('dlg_paused_note', person());
      expect([agents.status, own.status]).toEqual(['paused', 'paused']);
      expect(await automation.suspendedRunDelegation(agents.runId!)).toEqual({
        onBehalfOf: { userId: 'usr_mia', principalKind: 'human' }, clientId: 'client_a',
      });
      expect(await automation.suspendedRunDelegation(own.runId!)).toEqual({});
      expect(await automation.suspendedRunDelegation('run_unknown')).toBeNull();
      // Read-only: both runs are still parked and resume as before.
      expect((await automation.resume(agents.runId!, {} as never)).success).toBe(true);
      expect((await automation.resume(own.runId!, {} as never)).success).toBe(true);
      expect(await automation.suspendedRunDelegation(own.runId!)).toBeNull();
    });
  });

  describe('runAs:\'system\': the elevated run carries the delegation', () => {
    it('its writes name the delegation, and a runAs:\'user\' hook they fire is bounded as the agent is', async () => {
      const before = hookReads.length;
      const res = await run('dlg_sys_create', delegated([MCP_AGENT_PERMISSION_SET_RESTRICTED]));
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect(lastOn('dlg_secret').context).toMatchObject({ isSystem: true, userId: 'usr_mia', principalKind: 'agent', onBehalfOf: { userId: 'usr_mia' } });
      // An actions-only agent reads no note, though the delegator may.
      expect(hookReads.slice(before)).toEqual([{ code: 'PERMISSION_DENIED', status: 403 }]);
    });

    it('a delegated run starts a runAs:\'system\' child as its direct start does, and the child carries the delegation', async () => {
      expect((await run('dlg_sys_create', delegated(WRITE))).success).toBe(true);
      const before = hookReads.length;
      const res = await run('dlg_sub_sys', delegated([MCP_AGENT_PERMISSION_SET_RESTRICTED]));
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect(lastOn('dlg_secret').context).toMatchObject({ isSystem: true, userId: 'usr_mia', principalKind: 'agent', onBehalfOf: { userId: 'usr_mia' } });
      // The child's runAs:'user' hook is bounded by the actions-only ceiling the parent carried.
      expect(hookReads.slice(before)).toEqual([{ code: 'PERMISSION_DENIED', status: 403 }]);
    });

    it('CONTROL: the delegator\'s own elevated run fires the hook on her own grants, as before', async () => {
      const before = hookReads.length;
      const res = await run('dlg_sys_create', person());
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect(lastOn('dlg_secret').context.onBehalfOf).toBeUndefined();
      expect(hookReads.slice(before)).toHaveLength(1);
      expect(Array.isArray(hookReads[before]), JSON.stringify(hookReads[before])).toBe(true);
    });
  });
});

describe('[ADR-0090 D10] a child run ended through a delegation wakes its parent bounded as that delegation', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let automation: AutomationEngine;
  let orgA = '';
  let boomOnce = false;
  const seen: Array<{ object: string; operation: string; context: Record<string, any> }> = [];

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'fatal' } });
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await kernel.use({
      name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
      async init(ctx: PluginContext) { ctx.registerService('driver.default', driver); },
    });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory' }));
    await kernel.use(createIdentityObjectsPlugin());
    await kernel.use(new SecurityPlugin({
      defaultPermissionSets: [...securityDefaultPermissionSets, memberProfile, openReader, noteEditor],
      fallbackPermissionSet: 'dlg_member',
    }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();

    ql = kernel.getService<ObjectQL>('objectql');
    automation = kernel.getService<AutomationEngine>('automation');
    automation.registerNodeExecutor({ type: 'dlg_pause', descriptor: PAUSE, async execute() { return { success: true, suspend: true }; } });
    automation.registerNodeExecutor({
      type: 'dlg_boom', descriptor: BOOM,
      async execute() {
        if (boomOnce) { boomOnce = false; throw new Error('downstream failure'); }
        return { success: true };
      },
    });
    for (const flow of FLOWS) automation.registerFlow(flow.name, flow as never);
    for (const o of [openObject, secretObject, noteObject]) ql.registry.registerObject(o as any, 'delegation-test', 'delegation-test');
    await ql.syncSchemas();

    const orgs = await ql.find('sys_organization', { context: SYS });
    orgA = String(orgs[0].id);
    await ql.insert('sys_user', { id: 'usr_mia', name: 'Mia', email: 'mia@example.test' }, { context: SYS });
    await ql.insert('sys_member', { id: 'mem_mia', user_id: 'usr_mia', organization_id: orgA, role: 'member' }, { context: SYS });
    await ql.insert('sys_user', { id: 'usr_dan', name: 'Dan', email: 'dan@example.test' }, { context: SYS });
    await ql.insert('sys_member', { id: 'mem_dan', user_id: 'usr_dan', organization_id: orgA, role: 'member' }, { context: SYS });
    for (const [id, set] of [['ups_open', 'dlg_open_reader'], ['ups_note', 'dlg_note_editor']]) {
      await ql.insert('sys_user_permission_set', { id, user_id: 'usr_mia', permission_set: set, organization_id: orgA }, { context: SYS });
    }
    ql.registerMiddleware(async (opCtx: any, next: any) => {
      if (String(opCtx.object).startsWith('dlg_')) seen.push({ object: opCtx.object, operation: opCtx.operation, context: { ...(opCtx.context ?? {}) } });
      return next();
    });
  }, 30_000);

  afterAll(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  /** Mia herself starts the parent (a record change or her own request): run setup resolves her grants. */
  const person = () => ({ userId: 'usr_mia', tenantId: orgA, accessible_org_ids: [orgA] });
  const rowCount = async (object: string) => (await ql.find(object, { context: SYS })).length;
  const READ = [MCP_AGENT_PERMISSION_SET_READ];
  const WRITE = [MCP_AGENT_PERMISSION_SET_WRITE];
  /** The owning service's decision, made by Mia through her agent with `ceiling`. */
  const throughAgent = (ceiling: string[]) => ({
    [RESUME_AUTHORITY_SERVICE]: true, resumedBy: 'usr_mia',
    onBehalfOf: { userId: 'usr_mia' }, performedBy: { clientId: 'client_mia' }, permissions: ceiling,
  });
  /** The owning service's decision, made by Mia herself. */
  const inPerson = () => ({ [RESUME_AUTHORITY_SERVICE]: true, resumedBy: 'usr_mia' });

  /** Start `flow` as Mia and return the id of the child run parked under it (`childFlow`). */
  async function parkedChild(flow: string, childFlow = 'dlg_wait_child'): Promise<{ parentId: string; childId: string }> {
    const res = await automation.execute(flow, person() as never);
    expect(res.status, JSON.stringify(res)).toBe('paused');
    const child = automation.listSuspendedRuns().filter((r) => r.flowName === childFlow).pop();
    expect(child, `a ${childFlow} child is parked`).toBeDefined();
    return { parentId: res.runId!, childId: child!.runId };
  }
  /** The parent's write after its child ended: whether it landed, and the context it carried. */
  async function parentWrite(resume: () => Promise<unknown>) {
    const before = await rowCount('dlg_note');
    const mark = seen.length;
    await resume();
    const landed = (await rowCount('dlg_note')) - before;
    const op = seen.slice(mark).reverse().find((s) => s.object === 'dlg_note' && s.operation === 'insert' && s.context.userId);
    return { landed, context: op?.context };
  }

  for (const [kind, flow] of [['subflow', 'dlg_bubble_sub'], ['map', 'dlg_bubble_map']] as const) {
    describe(`a ${kind} parent`, () => {
      it('a delegated decision ending the child: the parent\'s write beyond the agent\'s ceiling is refused', async () => {
        const { childId } = await parkedChild(flow);
        const out = await parentWrite(() => automation.resume(childId, throughAgent(READ) as never));
        expect(out.landed).toBe(0);
      });

      it('POSITIVE: the parent\'s write within the ceiling and the person\'s grants lands, bounded as the delegation', async () => {
        const { childId } = await parkedChild(flow);
        const out = await parentWrite(() => automation.resume(childId, throughAgent(WRITE) as never));
        expect(out.landed).toBe(1);
        expect(out.context).toMatchObject({
          userId: 'usr_mia', principalKind: 'agent', onBehalfOf: { userId: 'usr_mia' }, positions: [], permissions: WRITE,
        });
      });

      it('CONTROL: a decision the person makes herself wakes the parent on her own grants, as before', async () => {
        const { childId } = await parkedChild(flow);
        const out = await parentWrite(() => automation.resume(childId, inPerson() as never));
        expect(out.landed).toBe(1);
        expect(out.context?.onBehalfOf).toBeUndefined();
        expect(out.context?.principalKind).toBeUndefined();
        expect(out.context?.permissions).toEqual(expect.arrayContaining(['dlg_note_editor']));
      });

      it('CONTROL: a child the system resumes wakes the parent on the person\'s own grants, as before', async () => {
        const { childId } = await parkedChild(flow);
        const out = await parentWrite(() => automation.resume(childId, {} as never));
        expect(out.landed).toBe(1);
        expect(out.context?.onBehalfOf).toBeUndefined();
      });
    });
  }

  it('a delegated decision whose segment ends the child after a later pause: the parent stays bounded', async () => {
    const { childId } = await parkedChild('dlg_bubble_sub_twice', 'dlg_wait_child_twice');
    const paused = await automation.resume(childId, throughAgent(READ) as never);
    expect(paused.status, JSON.stringify(paused)).toBe('paused');
    const out = await parentWrite(() => automation.resume(childId, {} as never));
    expect(out.landed).toBe(0);
  });

  it('two levels up: the grandparent\'s write beyond the agent\'s ceiling is refused', async () => {
    const { childId } = await parkedChild('dlg_bubble_nested');
    const out = await parentWrite(() => automation.resume(childId, throughAgent(READ) as never));
    expect(out.landed).toBe(0);
  });

  it('POSITIVE: two levels up, the grandparent\'s write within the ceiling lands, bounded as the delegation', async () => {
    const { childId } = await parkedChild('dlg_bubble_nested');
    const out = await parentWrite(() => automation.resume(childId, throughAgent(WRITE) as never));
    expect(out.landed).toBe(1);
    expect(out.context).toMatchObject({ principalKind: 'agent', onBehalfOf: { userId: 'usr_mia' }, permissions: WRITE });
  });

  it('a delegated decision sent to the parent\'s id and carried down to the child: the parent stays bounded', async () => {
    const { parentId } = await parkedChild('dlg_bubble_sub');
    const out = await parentWrite(() => automation.resume(parentId, throughAgent(READ) as never));
    expect(out.landed).toBe(0);
  });

  describe('three levels, resumed through the top run\'s id: the parent is bounded by what the middle run\'s ending segment ran as', () => {
    /** Mia starts `top`; the leaf under `mid` is parked, then moved once by her agent on `ceiling` and parked again. */
    async function leafMovedByAgent(ceiling: string[]) {
      const { parentId, childId } = await parkedChild('dlg_top_twice', 'dlg_wait_child_twice');
      const again = await automation.resume(childId, throughAgent(ceiling) as never);
      expect(again.status, JSON.stringify(again)).toBe('paused');
      return parentId;
    }

    it('a system resume through the top id, the leaf parked bounded: the top run\'s write beyond the ceiling is refused', async () => {
      const topId = await leafMovedByAgent(READ);
      const out = await parentWrite(() => automation.resume(topId, {} as never));
      expect(out.landed).toBe(0);
    });

    it('POSITIVE: a system resume through the top id, the leaf parked bounded: the top run\'s write runs bounded as the delegation', async () => {
      const topId = await leafMovedByAgent(WRITE);
      const out = await parentWrite(() => automation.resume(topId, {} as never));
      expect(out.landed).toBe(1);
      expect(out.context).toMatchObject({ principalKind: 'agent', onBehalfOf: { userId: 'usr_mia' }, permissions: WRITE });
    });

    it('the leaf\'s person decides in person through the top id, the leaf parked bounded: the top run stays bounded', async () => {
      const topId = await leafMovedByAgent(READ);
      const out = await parentWrite(() => automation.resume(topId, inPerson() as never));
      expect(out.landed).toBe(0);
    });

    it('another person decides in person through the top id, the middle run parked bounded for Mia: the top run stays bounded', async () => {
      const { parentId: topId, childId: firstLeaf } = await parkedChild('dlg_top_two_calls');
      // The first leaf ends through Mia's agent: the middle run continues bounded and parks on its second leaf.
      const moved = await automation.resume(firstLeaf, throughAgent(READ) as never);
      expect(moved.success, JSON.stringify(moved)).toBe(true);
      expect(automation.listSuspendedRuns().some((r) => r.runId === topId), 'the top run is still parked').toBe(true);
      const out = await parentWrite(() => automation.resume(topId, { [RESUME_AUTHORITY_SERVICE]: true, resumedBy: 'usr_dan' } as never));
      expect(out.landed).toBe(0);
    });

    it('CONTROL: a system resume through the top id, nothing bounded below: the top run writes on Mia\'s own grants', async () => {
      const { parentId: topId } = await parkedChild('dlg_top_twice', 'dlg_wait_child_twice');
      const paused = await automation.resume(topId, {} as never);
      expect(paused.status, JSON.stringify(paused)).toBe('paused');
      const out = await parentWrite(() => automation.resume(topId, {} as never));
      expect(out.landed).toBe(1);
      expect(out.context?.onBehalfOf).toBeUndefined();
    });
  });

  describe('a parent woken bounded whose segment then throws: restored and re-sent, it stays bounded', () => {
    it('the restored parent runs its re-sent segment bounded as the delegation that woke it', async () => {
      const { parentId, childId } = await parkedChild('dlg_bubble_boom');
      boomOnce = true;
      const ended = await automation.resume(childId, throughAgent(WRITE) as never);
      expect(ended.success, JSON.stringify(ended)).toBe(true);
      expect(boomOnce, 'the parent\'s segment threw').toBe(false);
      expect((await automation.restoreConsumedSuspension(parentId, { requestedBy: 'ops' })).restored).toBe(true);
      const out = await parentWrite(() => automation.resume(parentId, {} as never));
      expect(out.landed).toBe(1);
      expect(out.context).toMatchObject({ principalKind: 'agent', onBehalfOf: { userId: 'usr_mia' }, permissions: WRITE });
    });

    it('CONTROL: a parent woken on the person\'s own grants is restored and re-sent on them, as before', async () => {
      const { parentId, childId } = await parkedChild('dlg_bubble_boom');
      boomOnce = true;
      expect((await automation.resume(childId, inPerson() as never)).success).toBe(true);
      expect((await automation.restoreConsumedSuspension(parentId, { requestedBy: 'ops' })).restored).toBe(true);
      const out = await parentWrite(() => automation.resume(parentId, {} as never));
      expect(out.landed).toBe(1);
      expect(out.context?.onBehalfOf).toBeUndefined();
    });
  });

  describe('a parent the same agent started for the same person', () => {
    /** The start context a launch door hands the engine for Mia's agent (`client_mia`) with `ceiling`. */
    const sameAgent = (ceiling: string[]) => ({
      userId: 'usr_mia', tenantId: orgA, accessible_org_ids: [orgA],
      principalKind: 'agent', onBehalfOf: { userId: 'usr_mia', principalKind: 'human' },
      performedBy: { clientId: 'client_mia' }, positions: [], permissions: ceiling,
    });
    async function agentParkedChild(ceiling: string[], flow = 'dlg_bubble_sub') {
      const res = await automation.execute(flow, sameAgent(ceiling) as never);
      expect(res.status, JSON.stringify(res)).toBe('paused');
      const child = automation.listSuspendedRuns().filter((r) => r.flowName === 'dlg_wait_child').pop();
      expect(child, 'a dlg_wait_child child is parked').toBeDefined();
      return { parentId: res.runId!, childId: child!.runId };
    }

    it('the same agent\'s act ending the child, on the same ceiling: the parent keeps its own delegation', async () => {
      const { childId } = await agentParkedChild(WRITE);
      const out = await parentWrite(() => automation.resume(childId, throughAgent(WRITE) as never));
      expect(out.landed).toBe(1);
      expect(out.context).toMatchObject({
        userId: 'usr_mia', principalKind: 'agent', onBehalfOf: { userId: 'usr_mia' }, permissions: WRITE,
      });
    });

    it('the same agent\'s act on a WIDER ceiling: the parent keeps its own, never the wider one', async () => {
      const { childId } = await agentParkedChild(WRITE);
      const out = await parentWrite(() => automation.resume(childId, throughAgent([...WRITE, 'dlg_note_editor']) as never));
      expect(out.landed).toBe(1);
      expect(out.context?.permissions).toEqual(WRITE);
    });

    it('the same agent\'s act on a NARROWER ceiling: the parent runs on the intersection, and its write beyond it is refused', async () => {
      const { childId } = await agentParkedChild(WRITE);
      const out = await parentWrite(() => automation.resume(childId, throughAgent(READ) as never));
      expect(out.landed).toBe(0);
    });

    /** The same person's act through ANOTHER agent client, with `ceiling`. */
    const throughOtherAgent = (ceiling: string[]) => ({ ...throughAgent(ceiling), performedBy: { clientId: 'client_other' } });

    it('the same person\'s act through another client on a WIDER ceiling: the parent keeps its own, never the wider one', async () => {
      const { childId } = await agentParkedChild(READ);
      const out = await parentWrite(() => automation.resume(childId, throughOtherAgent([...READ, ...WRITE, 'dlg_note_editor']) as never));
      expect(out.landed).toBe(0);
    });

    it('the same person\'s act through another client on a NARROWER ceiling: the parent runs on the intersection', async () => {
      const { childId } = await agentParkedChild(WRITE);
      const out = await parentWrite(() => automation.resume(childId, throughOtherAgent(READ) as never));
      expect(out.landed).toBe(0);
    });

    it('POSITIVE: the same person\'s act through another client on the same ceiling: the parent keeps its own delegation', async () => {
      const { childId } = await agentParkedChild(WRITE);
      const out = await parentWrite(() => automation.resume(childId, throughOtherAgent(WRITE) as never));
      expect(out.landed).toBe(1);
      expect(out.context).toMatchObject({ principalKind: 'agent', onBehalfOf: { userId: 'usr_mia' }, permissions: WRITE });
    });

    for (const [label, parentCeiling] of [['the same ceiling', WRITE], ['a NARROWER ceiling', [...WRITE, MCP_AGENT_PERMISSION_SET_READ]]] as const) {
      it(`the same person's act through another client on ${label}: the parent, paused again, carries its own agent client`, async () => {
        const { parentId, childId } = await agentParkedChild([...parentCeiling], 'dlg_bubble_sub_hold');
        const out = await parentWrite(() => automation.resume(childId, throughOtherAgent(WRITE) as never));
        expect(out.landed).toBe(1);
        expect(await automation.suspendedRunDelegation(parentId)).toEqual({
          onBehalfOf: { userId: 'usr_mia', principalKind: 'human' }, clientId: 'client_mia',
        });
        expect((await automation.resume(parentId, {} as never)).success).toBe(true);
      });
    }
  });

  describe('rule: an agent never moves another person\'s run', () => {
    /** The owning service's decision, made by Dan through his agent with `ceiling`. */
    const throughDansAgent = (ceiling: string[]) => ({
      [RESUME_AUTHORITY_SERVICE]: true, resumedBy: 'usr_dan',
      onBehalfOf: { userId: 'usr_dan' }, performedBy: { clientId: 'client_dan' }, permissions: ceiling,
    });
    /** The context the parent's step after its child ran on. */
    let woke: Record<string, unknown> | undefined;
    beforeAll(() => {
      automation.registerNodeExecutor({
        type: 'dlg_whoami',
        async execute(_node: unknown, _vars: unknown, context: any) {
          woke = { userId: context?.userId, onBehalfOf: context?.onBehalfOf, performedBy: context?.performedBy, permissions: context?.permissions };
          return { success: true };
        },
      } as never);
      const whoami: Node = { id: 'after', type: 'dlg_whoami', label: 'After' };
      automation.registerFlow('dlg_whoami_sub', line('dlg_whoami_sub', [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'dlg_wait_child' } }, whoami]) as never);
      automation.registerFlow('dlg_whoami_map', line('dlg_whoami_map', [{ id: 'each', type: 'map', label: 'Each', config: { flowName: 'dlg_wait_child', collection: [1], iteratorVariable: 'item' } }, whoami]) as never);
    });

    for (const [kind, flow] of [['subflow', 'dlg_whoami_sub'], ['map', 'dlg_whoami_map']] as const) {
      it(`a ${kind} parent Mia started: Dan's agent's act ending the child wakes it as Mia on an empty ceiling`, async () => {
        woke = undefined;
        const { childId } = await parkedChild(flow);
        await automation.resume(childId, throughDansAgent(WRITE) as never);
        expect(woke).toMatchObject({ userId: 'usr_mia', onBehalfOf: { userId: 'usr_mia' }, permissions: [] });
        expect((woke as Record<string, unknown> | undefined)?.performedBy).toBeUndefined();
      });

      it(`CONTROL: a ${kind} parent Mia started: her own agent's act ending the child wakes it bounded as that agent, as before`, async () => {
        woke = undefined;
        const { childId } = await parkedChild(flow);
        await automation.resume(childId, throughAgent(WRITE) as never);
        expect(woke).toMatchObject({
          userId: 'usr_mia', onBehalfOf: { userId: 'usr_mia' }, performedBy: { clientId: 'client_mia' }, permissions: WRITE,
        });
      });
    }

    it('a parent Mia\'s agent started: Dan\'s agent\'s act ending the child keeps Mia\'s own delegation on an empty ceiling', async () => {
      woke = undefined;
      const res = await automation.execute('dlg_whoami_sub', {
        userId: 'usr_mia', tenantId: orgA, accessible_org_ids: [orgA],
        principalKind: 'agent', onBehalfOf: { userId: 'usr_mia', principalKind: 'human' },
        performedBy: { clientId: 'client_mia' }, positions: [], permissions: WRITE,
      } as never);
      expect(res.status, JSON.stringify(res)).toBe('paused');
      const child = automation.listSuspendedRuns().filter((r) => r.flowName === 'dlg_wait_child').pop()!;
      const parked = await automation.suspensionOf(child.runId);
      expect(await automation.suspensionOf(parked!.parentRunId!), 'a parent run as a delegation names its agent client')
        .toMatchObject({ person: 'usr_mia', clientId: 'client_mia' });
      await automation.resume(child.runId, throughDansAgent(WRITE) as never);
      expect(woke).toMatchObject({
        userId: 'usr_mia', onBehalfOf: { userId: 'usr_mia' }, performedBy: { clientId: 'client_mia' }, permissions: [],
      });
    });

    it('a parked run names the parent it wakes and its person for the approvals doors; a top-level run names no parent', async () => {
      const { parentId, childId } = await parkedChild('dlg_bubble_sub');
      expect(await automation.suspensionOf(childId)).toMatchObject({ parentRunId: parentId, person: 'usr_mia' });
      const top = await automation.suspensionOf(parentId);
      expect(top).toMatchObject({ person: 'usr_mia' });
      expect(top?.parentRunId).toBeUndefined();
      expect(top?.clientId, 'a run made in person names no agent client').toBeUndefined();
      expect(top?.impersonatedBy, 'a run no administrator started names no impersonation stamp').toBeUndefined();
      expect(await automation.suspensionOf('run_unknown')).toBeUndefined();
    });

    it('a parked run started under an impersonating administrator names that administrator', async () => {
      const res = await automation.execute('dlg_bubble_sub', { ...person(), impersonatedBy: 'usr_admin' } as never);
      expect(res.status, JSON.stringify(res)).toBe('paused');
      expect(await automation.suspensionOf(res.runId!)).toMatchObject({ person: 'usr_mia', impersonatedBy: 'usr_admin' });
    });
  });
});

describe('[ADR-0090 D10] a child\'s ending act whose acting user cannot be read', () => {
  it('is carried as a delegation for its delegator on an empty ceiling', () => {
    const ending = {
      userId: 7, principalKind: 'agent', onBehalfOf: { userId: 'usr_mia' },
      performedBy: { clientId: 'client_mia' }, permissions: [MCP_AGENT_PERMISSION_SET_WRITE],
    };
    const signal = carryChildEndingDelegation({} as never, ending as never);
    const decided = decidingSignalOf(signal, { userId: 'usr_mia', permissions: ['dlg_note_editor'] } as never);
    expect(decided).toMatchObject({ resumedBy: 'usr_mia', onBehalfOf: { userId: 'usr_mia' }, permissions: [] });
  });
});

describe('[ADR-0090 D10] a child result resumed through its parent\'s id that hands back no ending context', () => {
  it('is carried as a delegation for the child\'s person on an empty ceiling', () => {
    const signal = carryResumedChildEnding({} as never, { success: true } as never, { userId: 'usr_mia', permissions: ['dlg_note_editor'] } as never);
    const decided = decidingSignalOf(signal, { userId: 'usr_mia', permissions: ['dlg_note_editor'] } as never);
    expect(decided).toMatchObject({ resumedBy: 'usr_mia', onBehalfOf: { userId: 'usr_mia' }, permissions: [] });
  });
});

describe('rule: an agent never moves another person\'s run — the person a parent belongs to is its delegator, else its user', () => {
  const act = (person: string, clientId = `client_${person}`) => carryChildEndingDelegation({} as never, {
    userId: person, principalKind: 'agent', onBehalfOf: { userId: person }, performedBy: { clientId },
    permissions: [MCP_AGENT_PERMISSION_SET_WRITE],
  } as never);

  it('a parent its person started in person, ended by that person\'s agent: the parent runs as the agent\'s act', () => {
    const decided = decidingSignalOf(act('usr_mia'), { userId: 'usr_mia', permissions: ['dlg_note_editor'] } as never);
    expect(decided).toMatchObject({
      resumedBy: 'usr_mia', onBehalfOf: { userId: 'usr_mia' }, performedBy: { clientId: 'client_usr_mia' },
      permissions: [MCP_AGENT_PERMISSION_SET_WRITE],
    });
  });

  it('a parent its person started in person, ended by another person\'s agent: the parent runs as its person on an empty ceiling', () => {
    const decided = decidingSignalOf(act('usr_dan'), { userId: 'usr_mia', permissions: ['dlg_note_editor'] } as never);
    expect(decided).toEqual({ resumedBy: 'usr_mia', onBehalfOf: { userId: 'usr_mia' }, permissions: [] });
  });

  it('a parent running as its person\'s delegation, ended by another person\'s agent: its own delegation on an empty ceiling', () => {
    const parent = {
      userId: 'usr_mia', principalKind: 'agent', onBehalfOf: { userId: 'usr_mia' },
      performedBy: { clientId: 'client_mia' }, permissions: [MCP_AGENT_PERMISSION_SET_WRITE],
    };
    expect(decidingSignalOf(act('usr_dan'), parent as never)).toEqual({
      resumedBy: 'usr_mia', onBehalfOf: { userId: 'usr_mia' }, performedBy: { clientId: 'client_mia' }, permissions: [],
    });
  });

  it('CONTROL: a parent that names no person keeps the act, as before', () => {
    const decided = decidingSignalOf(act('usr_dan'), { isSystem: true } as never);
    expect(decided).toMatchObject({ resumedBy: 'usr_dan', onBehalfOf: { userId: 'usr_dan' } });
  });
});
