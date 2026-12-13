// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0138] A `runAs: 'system'` run that began for the guest is judged at
 * the organization wall as the guest's elevated hook under the same write is.
 *
 * A write the guest made fires a record-change run that carries the guest
 * origin and the guest's organization facts, as the write carried them (the
 * record-change trigger; its pins are in `@objectstack/trigger-record-change`'s
 * `record-change-integration.test.ts`). The run's elevated data steps run
 * for the guest (`resolveRunDataContext`), and plugin-security's organization
 * wall judges them as the guest entry: the caller the same write's
 * `runAs: 'system'` hook is judged as (`ScopedContext.withRunAs`, objectql).
 *
 * The real stack, as `runas-system-identity-write-refusal.integration.test.ts`
 * composes it, under the `isolated` posture: ObjectKernel, ObjectQLPlugin,
 * driver-sql on better-sqlite3 `:memory:`, the identity objects, the real
 * SecurityPlugin, the real AutomationEngine and its data nodes. Two
 * organizations each hold tasks. The guest is the anonymous door's envelope
 * with an organization derived for it (`assembleExecutionContextOrGuest`).
 * Each rule is asked of both callers, the hook's api and the run, and the two
 * answers must agree:
 *
 *  - another organization's rows are not read, and a write naming another
 *    organization is refused (`PERMISSION_DENIED`, 403);
 *  - a guest with no organization reads no organization's rows;
 *  - the guest's own organization's rows are read, and a write naming it lands;
 *  - CONTROL: a run that began for no caller is not judged by the wall;
 *  - CONTROL: a member's run is judged by the member's wall.
 *
 * After a human decision the run stays judged at the guest's organization
 * boundary: the decider is the run's attribution user, and the decider's
 * organizations never widen what the run reads or writes. The decider here
 * is a member of the other organization, so a boundary judged as the decider
 * would admit what the guest's does not. Each post-decision rule is asked of
 * the run and of the guest's elevated hook, and the two answers must agree;
 * the controls: a member's run and a run that began for no caller are judged
 * after a decision as before it.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, runCallerOf, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, ScopedContext, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createIdentityObjectsPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { RESUME_AUTHORITY_SERVICE, type ResumeSignal } from '@objectstack/spec/contracts';
import { AutomationServicePlugin } from './plugin.js';
import { resolveRunDataContext } from './runtime-identity.js';
import type { AutomationEngine } from './engine.js';

const SYS = { isSystem: true } as const;

const TASK = 'grw_task';
const NOTE = 'grw_note';
const REQUEST = 'grw_request';

/** A tenant-scoped object, readable and writable by anyone its wall admits. */
const taskObject = {
  name: TASK,
  label: 'Task',
  sharingModel: 'public_read_write',
  fields: { name: { name: 'name', label: 'Name', type: 'text' as const } },
};
/** Outside tenancy: where a run reports what it read, whatever its organization. */
const noteObject = {
  name: NOTE,
  label: 'Note',
  sharingModel: 'public_read_write',
  tenancy: { enabled: false },
  fields: {
    name: { name: 'name', label: 'Name', type: 'text' as const },
    seen: { name: 'seen', label: 'Seen', type: 'text' as const },
  },
};
/** The object the guest wrote: outside tenancy, as a public form's target is on a walled deployment. */
const requestObject = {
  name: REQUEST,
  label: 'Request',
  sharingModel: 'public_read_write',
  tenancy: { enabled: false },
  fields: { subject: { name: 'subject', label: 'Subject', type: 'text' as const } },
};

const memberProfile = PermissionSetSchema.parse({
  name: 'grw_member',
  label: 'Guest wall: member profile',
  objects: { [TASK]: { allowRead: true, allowCreate: true, allowEdit: true }, [NOTE]: { allowRead: true, allowCreate: true } },
});

/** The `tenancy` service AuthPlugin registers, reduced to what the security plugin asks. */
const isolatedTenancy: Plugin = {
  name: 'test.tenancy-isolated',
  async init(ctx: PluginContext) {
    ctx.registerService('tenancy', { posture: 'isolated', isolationActive: true, defaultOrgId: async () => null });
  },
} as Plugin;

/** The approval node's stand-in: a pause only its owning service may continue. */
const GATED = defineActionDescriptor({
  type: 'grw_decision_gate', version: '1.0.0', name: 'Decision Gate',
  supportsPause: true, resumeAuthority: 'service',
});

/** What `ApprovalService.decide` hands the engine for a human decision. */
const decidedBy = (resumedBy: string): ResumeSignal => ({
  branchLabel: 'approve',
  output: { decision: 'approve' },
  resumedBy,
  [RESUME_AUTHORITY_SERVICE]: true,
});

type Node = Record<string, unknown>;
/** start → nodes… → end, declared `runAs: 'system'`. */
function systemFlow(name: string, nodes: Node[]) {
  const all: Node[] = [{ id: 'start', type: 'start', label: 'Start' }, ...nodes, { id: 'end', type: 'end', label: 'End' }];
  return {
    name,
    label: name,
    type: 'autolaunched',
    runAs: 'system',
    variables: [{ name: 'found', type: 'record_collection', isInput: false, isOutput: false }],
    nodes: all,
    edges: all.slice(1).map((n, i) => ({ id: `e${i}`, source: all[i].id as string, target: n.id as string })),
  };
}

describe("a guest-origin run is judged at the organization wall as the guest's elevated hook under the same write", () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let automation: AutomationEngine;
  let orgA = '';
  let orgB = '';
  const reportContexts = new Map<string, Record<string, unknown>>();

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'fatal' } });
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await kernel.use({
      name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
      async init(ctx: PluginContext) { ctx.registerService('driver.default', driver); },
    } as Plugin);
    await kernel.use(isolatedTenancy);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory' }));
    await kernel.use(createIdentityObjectsPlugin());
    await kernel.use(new SecurityPlugin({
      defaultPermissionSets: [...securityDefaultPermissionSets, memberProfile],
      fallbackPermissionSet: 'grw_member',
    }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();

    ql = kernel.getService<ObjectQL>('objectql');
    automation = kernel.getService<AutomationEngine>('automation');
    automation.registerNodeExecutor({ type: 'grw_decision_gate', descriptor: GATED, async execute() { return { success: true, suspend: true }; } });
    for (const o of [taskObject, noteObject, requestObject]) ql.registry.registerObject(o as any, 'guest-wall-test', 'guest-wall-test');
    await ql.syncSchemas();

    orgA = String((await ql.insert('sys_organization', { name: 'A', slug: 'grw-a' }, { context: SYS })).id);
    orgB = String((await ql.insert('sys_organization', { name: 'B', slug: 'grw-b' }, { context: SYS })).id);
    for (const [name, org] of [['A1', orgA], ['A2', orgA], ['B1', orgB]] as const) {
      await ql.insert(TASK, { name, organization_id: org }, { context: { ...SYS, tenantId: org } });
    }
    await ql.insert('sys_user', { id: 'usr_member', name: 'member', email: 'member@example.test' }, { context: SYS });
    await ql.insert('sys_member', { id: 'mem_member', user_id: 'usr_member', organization_id: orgA, role: 'member' }, { context: SYS });
    // The decider: a member of the other organization.
    await ql.insert('sys_user', { id: 'usr_decider', name: 'decider', email: 'decider@example.test' }, { context: SYS });
    await ql.insert('sys_member', { id: 'mem_decider', user_id: 'usr_decider', organization_id: orgB, role: 'member' }, { context: SYS });
    // The context each report the runs write was handed: the data context of
    // the segment that wrote it.
    ql.registerMiddleware(
      async (op: any, next: () => Promise<void>) => {
        if (op.operation === 'insert') {
          const row = (Array.isArray(op.data) ? op.data[0] : op.data) ?? {};
          reportContexts.set(String(row.name), op.context ?? {});
        }
        await next();
      },
      { object: NOTE },
    );
  }, 60_000);

  afterAll(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  /** The anonymous door's guest envelope, with the organization derived for it. */
  const guestEnvelope = () => ({
    isSystem: false,
    principalKind: 'guest',
    positions: ['guest'],
    permissions: [],
    tenantId: orgA,
    accessible_org_ids: [],
  });

  /** The anonymous door's guest envelope where no organization was derived for it. */
  const orglessGuestEnvelope = () => ({
    isSystem: false,
    principalKind: 'guest',
    positions: ['guest'],
    permissions: [],
    accessible_org_ids: [],
  });

  /** The api a `runAs: 'system'` hook is handed under the guest's write: the engine's own derivation. */
  const guestHookApi = (envelope: Record<string, unknown> = guestEnvelope()) =>
    new ScopedContext(envelope as any, ql as any).withRunAs('system', { hook: 'grw_hook', object: REQUEST, event: 'afterInsert' } as any);

  /** The run context the record-change trigger builds for that write. */
  const guestRun = (subject: string) => ({
    event: 'record-after-create',
    object: REQUEST,
    record: { id: `req_${subject}`, subject },
    beganForGuest: true,
    tenantId: orgA,
    accessible_org_ids: [],
  });

  let seq = 0;
  async function runFlow(nodes: Node[], context: Record<string, unknown>) {
    const name = `grw_flow_${++seq}`;
    automation.registerFlow(name, systemFlow(name, nodes) as never);
    return (await automation.execute(name, context as never)) as any;
  }
  const readAndReport = (tag: string): Node[] => [
    { id: 'read', type: 'get_record', label: 'Read', config: { objectName: TASK, limit: 100, outputVariable: 'found' } },
    {
      id: 'report',
      type: 'create_record',
      label: 'Report',
      config: { objectName: NOTE, fields: { name: tag, seen: { dialect: 'cel', source: 'string(size(found))' } } },
    },
  ];
  const createTask = (name: string, org: string): Node[] => [
    { id: 'write', type: 'create_record', label: 'Write', config: { objectName: TASK, fields: { name, organization_id: org } } },
  ];
  const noteSeen = async (tag: string) =>
    ((await ql.find(NOTE, { where: { name: tag }, context: SYS })) as any[]).map((r) => r.seen);
  /** The stored tasks, every organization's or one's, read as the platform. */
  const tasksOf = async (org?: string) =>
    (await ql.find(TASK, { where: org ? { organization_id: org } : {}, context: SYS })) as any[];
  const taskNamed = async (name: string) =>
    ((await ql.find(TASK, { where: { name }, context: SYS })) as any[]).map((r) => r.organization_id);

  it("reads: the run and the guest's elevated hook read the guest's organization's rows and no other's", async () => {
    const hookRows = (await guestHookApi().object(TASK).find({})) as any[];
    expect(hookRows.map((r) => r.name).sort()).toEqual(['A1', 'A2']);

    const res = await runFlow(readAndReport('guest-read'), guestRun('read'));
    expect(res.success, JSON.stringify(res)).toBe(true);
    expect(await noteSeen('guest-read')).toEqual([String(hookRows.length)]);
  });

  it("reads: for a guest with no organization, the run and the guest's elevated hook read no organization's rows", async () => {
    expect((await tasksOf()).length).toBeGreaterThan(0);
    const hookRows = (await guestHookApi(orglessGuestEnvelope()).object(TASK).find({})) as any[];
    expect(hookRows).toEqual([]);

    const res = await runFlow(readAndReport('orgless-guest-read'), {
      event: 'record-after-create',
      object: REQUEST,
      record: { id: 'req_orgless', subject: 'orgless' },
      beganForGuest: true,
      accessible_org_ids: [],
    });
    expect(res.success, JSON.stringify(res)).toBe(true);
    expect(await noteSeen('orgless-guest-read')).toEqual([String(hookRows.length)]);
  });

  it("writes: naming another organization is refused for both, and nothing is written", async () => {
    const hookRefusal = await guestHookApi().object(TASK).insert({ name: 'hook-other', organization_id: orgB }).then(
      () => undefined,
      (e: any) => e,
    );
    expect(hookRefusal?.code).toBe('PERMISSION_DENIED');
    expect(hookRefusal?.status).toBe(403);

    const res = await runFlow(createTask('run-other', orgB), guestRun('other'));
    expect(res.success, JSON.stringify(res)).toBe(false);
    expect(res.innerRefusal?.code).toBe('PERMISSION_DENIED');

    expect(await taskNamed('hook-other')).toEqual([]);
    expect(await taskNamed('run-other')).toEqual([]);
  });

  it("writes: naming the guest's own organization lands for both", async () => {
    await guestHookApi().object(TASK).insert({ name: 'hook-own', organization_id: orgA });
    const res = await runFlow(createTask('run-own', orgA), guestRun('own'));
    expect(res.success, JSON.stringify(res)).toBe(true);

    expect(await taskNamed('hook-own')).toEqual([orgA]);
    expect(await taskNamed('run-own')).toEqual([orgA]);
  });

  it('control: a system run that began for no caller is not judged by the wall', async () => {
    const every = (await tasksOf()).length;
    const res = await runFlow([...readAndReport('no-caller-read'), ...createTask('no-caller-other', orgB)], { event: 'schedule' });
    expect(res.success, JSON.stringify(res)).toBe(true);
    expect(await noteSeen('no-caller-read')).toEqual([String(every)]);
    expect(await taskNamed('no-caller-other')).toEqual([orgB]);
  });

  it("control: a member's system run is judged by the member's wall", async () => {
    const member = { userId: 'usr_member', tenantId: orgA };
    const read = await runFlow(readAndReport('member-read'), member);
    expect(read.success, JSON.stringify(read)).toBe(true);
    expect(await noteSeen('member-read')).toEqual([String((await tasksOf(orgA)).length)]);
    const other = await runFlow(createTask('member-other', orgB), member);
    expect(other.innerRefusal?.code).toBe('PERMISSION_DENIED');
  });

  /** Run `nodes` behind a decision: the run pauses at the gate, and `decider` decides it. */
  async function runDecided(nodes: Node[], context: Record<string, unknown>, decider = 'usr_decider') {
    const gate: Node = { id: 'gate', type: 'grw_decision_gate', label: 'Review' };
    const name = `grw_flow_${++seq}`;
    automation.registerFlow(name, systemFlow(name, [gate, ...nodes]) as never);
    const paused = (await automation.execute(name, context as never)) as any;
    expect(paused.status, JSON.stringify(paused)).toBe('paused');
    return (await automation.resume(paused.runId, decidedBy(decider))) as any;
  }
  const orglessGuestRun = (subject: string) => ({
    event: 'record-after-create',
    object: REQUEST,
    record: { id: `req_${subject}`, subject },
    beganForGuest: true,
    accessible_org_ids: [],
  });
  const DENIED = { code: 'PERMISSION_DENIED', status: 403 };
  const refusalOf = (p: Promise<unknown>) =>
    p.then(
      () => undefined,
      (e: any) => ({ code: e?.code, status: e?.status }),
    );

  describe('after a human decision, the run stays at the guest\'s organization boundary', () => {
    it("reads: the decided run and the guest's elevated hook read the guest's organization's rows and no other's", async () => {
      const hookRows = (await guestHookApi().object(TASK).find({})) as any[];
      expect(hookRows.length).toBe((await tasksOf(orgA)).length);
      expect(hookRows.every((r) => r.organization_id === orgA)).toBe(true);

      const res = await runDecided(readAndReport('decided-guest-read'), guestRun('decided-read'));
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect(await noteSeen('decided-guest-read')).toEqual([String(hookRows.length)]);
      // The decider is the segment's attribution user.
      expect(reportContexts.get('decided-guest-read')?.userId).toBe('usr_decider');
    });

    it("reads: for a guest with no organization, the decided run and the guest's elevated hook read no organization's rows", async () => {
      expect((await tasksOf()).length).toBeGreaterThan(0);
      const hookRows = (await guestHookApi(orglessGuestEnvelope()).object(TASK).find({})) as any[];
      expect(hookRows).toEqual([]);

      const res = await runDecided(readAndReport('decided-orgless-read'), orglessGuestRun('decided-orgless'));
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect(await noteSeen('decided-orgless-read')).toEqual([String(hookRows.length)]);
    });

    it('writes: naming another organization is refused for both, and nothing is written', async () => {
      expect(await refusalOf(guestHookApi().object(TASK).insert({ name: 'hook-decided-other', organization_id: orgB }))).toEqual(DENIED);

      const res = await runDecided(createTask('run-decided-other', orgB), guestRun('decided-other'));
      expect(res.success, JSON.stringify(res)).toBe(false);
      expect(res.innerRefusal?.code).toBe('PERMISSION_DENIED');

      // The decided segment's own data context, asked directly: the same refusal, with its status.
      const marked = await runDecided(readAndReport('decided-context'), guestRun('decided-context'));
      expect(marked.success, JSON.stringify(marked)).toBe(true);
      const decidedContext = reportContexts.get('decided-context');
      expect(decidedContext).toBeDefined();
      expect(
        await refusalOf(ql.insert(TASK, { name: 'ctx-decided-other', organization_id: orgB }, { context: decidedContext as any })),
      ).toEqual(DENIED);

      expect(await taskNamed('hook-decided-other')).toEqual([]);
      expect(await taskNamed('run-decided-other')).toEqual([]);
      expect(await taskNamed('ctx-decided-other')).toEqual([]);
    });

    it("writes: for a guest with no organization, a write naming an organization is refused, and nothing is written", async () => {
      const res = await runDecided(createTask('run-decided-orgless', orgB), orglessGuestRun('decided-orgless-write'));
      expect(res.success, JSON.stringify(res)).toBe(false);
      expect(res.innerRefusal?.code).toBe('PERMISSION_DENIED');
      expect(await taskNamed('run-decided-orgless')).toEqual([]);
    });

    it("writes: naming the guest's own organization lands for both", async () => {
      await guestHookApi().object(TASK).insert({ name: 'hook-decided-own', organization_id: orgA });
      const res = await runDecided(createTask('run-decided-own', orgA), guestRun('decided-own'));
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect(await taskNamed('hook-decided-own')).toEqual([orgA]);
      expect(await taskNamed('run-decided-own')).toEqual([orgA]);
    });

    it('a paused run whose decision kept no guest organization facts is judged as the guest with none: it reads nothing walled, and its writes are refused', async () => {
      // A segment decided before the guest's organization facts were kept with
      // the run: the decider (a member of the other organization) as its user,
      // the trigger user recorded as none, and no guestOrganization key at all.
      const decidedContext = resolveRunDataContext({
        runAs: 'system',
        flowName: 'grw_paused_before',
        flowRunId: 'run_paused_before',
        beganForGuest: true,
        userId: 'usr_decider',
        triggerUserId: null,
        tenantId: orgB,
      } as never) as unknown as Record<string, unknown>;
      expect(Object.prototype.hasOwnProperty.call(decidedContext, 'guestOrganization')).toBe(false);
      expect(runCallerOf(decidedContext)).toEqual({ guest: true });

      expect((await tasksOf()).length).toBeGreaterThan(0);
      expect(await ql.find(TASK, { where: {}, context: decidedContext as any })).toEqual([]);
      expect(
        await refusalOf(ql.insert(TASK, { name: 'ctx-paused-before-decider', organization_id: orgB }, { context: decidedContext as any })),
      ).toEqual(DENIED);
      expect(
        await refusalOf(ql.insert(TASK, { name: 'ctx-paused-before-guest', organization_id: orgA }, { context: decidedContext as any })),
      ).toEqual(DENIED);
      expect(await taskNamed('ctx-paused-before-decider')).toEqual([]);
      expect(await taskNamed('ctx-paused-before-guest')).toEqual([]);
    });

    it("control: a member's decided run is judged by the member's wall, as before the decision", async () => {
      const member = { userId: 'usr_member', tenantId: orgA };
      const read = await runDecided(readAndReport('member-decided-read'), member);
      expect(read.success, JSON.stringify(read)).toBe(true);
      expect(await noteSeen('member-decided-read')).toEqual([String((await tasksOf(orgA)).length)]);
      const other = await runDecided(createTask('member-decided-other', orgB), member);
      expect(other.innerRefusal?.code).toBe('PERMISSION_DENIED');
      expect(await taskNamed('member-decided-other')).toEqual([]);
    });

    it('control: a decided system run that began for no caller is not judged by the wall', async () => {
      const every = (await tasksOf()).length;
      const res = await runDecided([...readAndReport('no-caller-decided-read'), ...createTask('no-caller-decided-other', orgB)], { event: 'schedule' });
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect(await noteSeen('no-caller-decided-read')).toEqual([String(every)]);
      expect(await taskNamed('no-caller-decided-other')).toEqual([orgB]);
    });
  });
});
