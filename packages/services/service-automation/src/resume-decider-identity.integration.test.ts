// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * After an approval decision, a `runAs:'user'` run continues as the DECIDER —
 * identity and permissions together (ruling A on `FlowSchema.runAs`:
 * 「the human whose act is running this segment: the trigger user until a
 * human decision, the decider after it」).
 *
 * The defect: a resumed run kept its trigger user for its whole life, so the
 * nodes after a manager's approval wrote as the rep who submitted — the
 * record's `updated_by` and the audit trail named someone who did not act, and
 * the writes ran under the rep's grants rather than the manager's.
 *
 * Two layers, each pinning what the other cannot see:
 *
 *  1. THE ENVELOPE (a bare engine, a recording node, a grants-resolver stub):
 *     the data context every post-decision node hands the data engine
 *     is the decider's — their id, positions, permission sets and peers, as
 *     the resolver answers for THEM — with nothing of the submitter's left in
 *     it; the nodes before the decision keep the submitter's; the run's
 *     history keeps naming its trigger; a later pause in the same run does not
 *     fall back to the submitter. A `runAs:'system'` run keeps its elevation
 *     and carries the decider as its attribution user, with no grant resolved
 *     (ruling 6267719791 Q1 A). And the controls: a signal naming a decider
 *     without the owning service's marker, and a signal with no decider (on
 *     both postures), all continue exactly as before.
 *  2. THE REAL STACK (ObjectKernel, ObjectQLPlugin's audit stamps, driver-sql
 *     on better-sqlite3 `:memory:`, the identity objects, the real
 *     SecurityPlugin and record sharing, the grants resolver the automation
 *     plugin bridges): the
 *     stored `updated_by` and the `sys_audit_log` row (AuditPlugin's
 *     writers) name the decider after the decision and the submitter before
 *     it — on a `runAs:'system'` run too, whose readonly verdict column still
 *     lands under its unchanged elevation (ruling 6267719791 Q1 A); the decider's own grants are what admit the write;
 *     and a post-decision node the decider may not perform — a field their
 *     permission set marks non-editable, which the submitter's set allows —
 *     is refused loudly, the run reporting the node, while the same node
 *     resumed with no decider still lands as the submitter.
 *
 * The pause here is a stand-in for the `approval` node: a node type that
 * declares `resumeAuthority: 'service'`, resumed with the
 * `RESUME_AUTHORITY_SERVICE` marker and `resumedBy` exactly as
 * `ApprovalService.decide` hands them over (that hand-off is pinned in
 * `plugin-approvals`' `restored-approval-continuation.test.ts`).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, resolveUserAuthzGrants, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createIdentityObjectsPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { RESUME_AUTHORITY_SERVICE, type ResumeSignal } from '@objectstack/spec/contracts';
import { AutomationEngine } from './engine.js';
import { AutomationServicePlugin } from './plugin.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import { resolveRunDataContext } from './runtime-identity.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';

const silentLogger = (): any => {
  const l: any = { info() {}, warn() {}, error() {}, debug() {} };
  l.child = () => l;
  return l;
};

/** The approval node's stand-in: a pause only its owning service may continue. */
const GATED = defineActionDescriptor({
  type: 'decision_gate', version: '1.0.0', name: 'Decision Gate',
  supportsPause: true, resumeAuthority: 'service',
});
/** A pause anyone may continue (a screen's shape): the control for the marker. */
const OPEN = defineActionDescriptor({
  type: 'open_gate', version: '1.0.0', name: 'Open Gate',
  supportsPause: true, resumeAuthority: 'any',
});

function registerGates(engine: AutomationEngine): void {
  engine.registerNodeExecutor({ type: 'decision_gate', descriptor: GATED, async execute() { return { success: true, suspend: true }; } });
  engine.registerNodeExecutor({ type: 'open_gate', descriptor: OPEN, async execute() { return { success: true, suspend: true }; } });
}

/** What `ApprovalService.decide` hands the engine for a human decision. */
const decided = (branchLabel: 'approve' | 'reject', resumedBy?: string): ResumeSignal => ({
  branchLabel,
  output: { decision: branchLabel },
  ...(resumedBy ? { resumedBy } : {}),
  [RESUME_AUTHORITY_SERVICE]: true,
});

/**
 * A post-decision write. On the real stack it is an `update_record`; in the
 * envelope layer it is `record_identity`, a node that records exactly what a
 * CRUD node hands ObjectQL as `options.context` — `resolveRunDataContext` of
 * the run context it was given — so no data-engine double stands in.
 */
const write = (id: string, objectName: string, fields: Record<string, unknown>, recorder = false) => (recorder
  ? { id, type: 'record_identity', label: id }
  : {
    id, type: 'update_record', label: id,
    config: { objectName, filter: { id: { dialect: 'cel', source: 'dealId' } }, fields },
  });

/**
 * start → submit → gate1 ─approve→ after1 → gate2 ─approve→ after2 → end
 *                        └reject→ rejected → end
 * Every write is a node of its own, so each one's data context is read apart.
 */
function reviewFlow(name: string, opts: { runAs?: 'system' | 'user'; gate?: string; objectName?: string; approveFields?: Record<string, unknown>; rejectFields?: Record<string, unknown>; recorder?: boolean } = {}) {
  const objectName = opts.objectName ?? 'deal';
  const r = opts.recorder === true;
  return {
    name, label: name, type: 'autolaunched',
    ...(opts.runAs ? { runAs: opts.runAs } : {}),
    variables: [{ name: 'dealId', type: 'text', isInput: true }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      write('submit', objectName, { stage: 'submitted' }, r),
      { id: 'gate1', type: opts.gate ?? 'decision_gate', label: 'Manager review' },
      write('after1', objectName, opts.approveFields ?? { approved_note: 'approved' }, r),
      { id: 'gate2', type: 'decision_gate', label: 'Second review' },
      write('after2', objectName, { stage: 'won' }, r),
      write('rejected', objectName, opts.rejectFields ?? { stage: 'rejected' }, r),
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'submit' },
      { id: 'e2', source: 'submit', target: 'gate1' },
      { id: 'e3', source: 'gate1', target: 'after1', label: 'approve' },
      { id: 'e4', source: 'gate1', target: 'rejected', label: 'reject' },
      { id: 'e5', source: 'after1', target: 'gate2' },
      { id: 'e6', source: 'gate2', target: 'after2', label: 'approve' },
      { id: 'e7', source: 'gate2', target: 'rejected', label: 'reject' },
      { id: 'e8', source: 'after2', target: 'end' },
      { id: 'e9', source: 'rejected', target: 'end' },
    ],
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. The envelope
// ─────────────────────────────────────────────────────────────────────────────

/** Each user's grants as the resolver answers them, deliberately disjoint. */
const GRANTS: Record<string, { positions: string[]; permissions: string[]; org_user_ids: string[]; accessible_org_ids: string[]; email: string }> = {
  usr_rep: { positions: ['sales_rep', 'everyone'], permissions: ['deal_rep'], org_user_ids: ['usr_rep', 'usr_mgr', 'usr_dir'], accessible_org_ids: ['org_a', 'org_rep_only'], email: 'rep@example.test' },
  usr_mgr: { positions: ['sales_manager', 'everyone'], permissions: ['deal_manager'], org_user_ids: ['usr_mgr', 'usr_rep'], accessible_org_ids: ['org_a'], email: 'mgr@example.test' },
  usr_dir: { positions: ['sales_director', 'everyone'], permissions: ['deal_director'], org_user_ids: ['usr_dir'], accessible_org_ids: [], email: 'dir@example.test' },
};

function envelopeHarness(opts: { failFor?: string } = {}) {
  const seen = new Map<string, any>();
  const resolved: Array<[string, string | undefined]> = [];
  const engine = new AutomationEngine(silentLogger(), new InMemorySuspendedRunStore());
  registerGates(engine);
  engine.registerNodeExecutor({
    type: 'record_identity',
    async execute(node, _variables, context) {
      seen.set(node.id, {
        ...resolveRunDataContext(context),
        // The run context's own facts, beside the envelope: what `current_user`
        // is built from in the segment's CEL.
        raw: { userId: context?.userId, positions: context?.positions, permissions: context?.permissions, email: context?.email },
      });
      return { success: true };
    },
  });
  engine.setUserGrantsResolver(async (userId, tenantId) => {
    resolved.push([userId, tenantId]);
    if (userId === opts.failFor) throw new Error(`grants store unreachable for ${userId}`);
    const g = GRANTS[userId];
    return g ? { ...g, tenantId } : undefined;
  });
  /** The data context the named post-decision node would have handed ObjectQL. */
  const ctxOf = (nodeId: string) => seen.get(nodeId);
  return { engine, resolved, ctxOf };
}

const TRIGGER = { userId: 'usr_rep', tenantId: 'org_a', params: { dealId: 'd1' } };

describe("after an approval decision a runAs:'user' run's data operations carry the decider's identity and permissions", () => {
  it('approve: the nodes after the decision run as the decider, with the decider\'s own resolved grants', async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    const paused = await h.engine.execute('review', { ...TRIGGER } as never);
    expect(paused.status).toBe('paused');

    // Before the decision: the submitter, as today.
    const before = h.ctxOf('submit');
    expect(before).toMatchObject({ isSystem: false, userId: 'usr_rep', permissions: ['deal_rep'] });
    expect(before.positions).toContain('sales_rep');

    const res = await h.engine.resume(paused.runId!, decided('approve', 'usr_mgr'));
    expect(res.status, JSON.stringify(res)).toBe('paused'); // parked again at gate2

    const after = h.ctxOf('after1');
    expect(after, 'the post-decision write never reached the data engine').toBeTruthy();
    expect(after.isSystem).toBe(false);
    expect(after.userId).toBe('usr_mgr');
    expect(after.tenantId).toBe('org_a');
    // Identity AND permissions together: every authorization fact is the
    // decider's, resolved for them — none of the submitter's survives.
    expect(after.positions).toEqual(GRANTS.usr_mgr.positions);
    expect(after.permissions).toEqual(GRANTS.usr_mgr.permissions);
    expect(after.org_user_ids).toEqual(GRANTS.usr_mgr.org_user_ids);
    // [ADR-0093 D8.1, as amended] The membership set the organization wall
    // reads is the decider's too.
    expect(before.accessible_org_ids).toEqual(GRANTS.usr_rep.accessible_org_ids);
    expect(after.accessible_org_ids, "the decider's own memberships, never the submitter's").toEqual(GRANTS.usr_mgr.accessible_org_ids);
    expect(after.email, "the decider's own email, never the submitter's").toBe(GRANTS.usr_mgr.email);
    expect(before.email).toBe(GRANTS.usr_rep.email);
    expect(after.positions).not.toContain('sales_rep');
    expect(after.permissions).not.toContain('deal_rep');
    // Through the same resolver the trigger was seeded through, for the decider.
    expect(h.resolved).toContainEqual(['usr_mgr', 'org_a']);
  });

  it('reject: the reject branch runs as the decider too', async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    const paused = await h.engine.execute('review', { ...TRIGGER } as never);
    const res = await h.engine.resume(paused.runId!, decided('reject', 'usr_mgr'));
    expect(res.success, JSON.stringify(res)).toBe(true);
    expect(h.ctxOf('rejected')).toMatchObject({ userId: 'usr_mgr', permissions: ['deal_manager'] });
  });

  it('a later pause keeps the decider: a resume that names no decider does not fall back to the submitter', async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    const paused = await h.engine.execute('review', { ...TRIGGER } as never);
    await h.engine.resume(paused.runId!, decided('approve', 'usr_mgr'));
    // The second gate continued by its owning service with no human decider
    // (an SLA auto-decision's shape).
    const res = await h.engine.resume(paused.runId!, decided('approve'));
    expect(res.success, JSON.stringify(res)).toBe(true);
    expect(h.ctxOf('after2')).toMatchObject({ userId: 'usr_mgr', permissions: ['deal_manager'] });
  });

  it('a second decision moves the segment to its own decider, and the run history still names the trigger', async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    const paused = await h.engine.execute('review', { ...TRIGGER } as never);
    await h.engine.resume(paused.runId!, decided('approve', 'usr_mgr'));
    const res = await h.engine.resume(paused.runId!, decided('approve', 'usr_dir'));
    expect(res.success, JSON.stringify(res)).toBe(true);
    expect(h.ctxOf('after2')).toMatchObject({ userId: 'usr_dir', permissions: ['deal_director'] });
    expect(h.ctxOf('after2').org_user_ids).toEqual(GRANTS.usr_dir.org_user_ids);
    expect(h.ctxOf('after2').accessible_org_ids, "a decider who holds no membership carries an empty set").toEqual([]);

    const run = await h.engine.getRun(paused.runId!);
    expect(run?.status).toBe('completed');
    expect(run?.trigger?.userId, 'the run history must keep naming who triggered the run').toBe('usr_rep');
  });

  it("a decider whose grants cannot be resolved runs on the baseline, never on the submitter's grants", async () => {
    const h = envelopeHarness({ failFor: 'usr_mgr' });
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    const paused = await h.engine.execute('review', { ...TRIGGER } as never);
    await h.engine.resume(paused.runId!, decided('approve', 'usr_mgr'));
    const after = h.ctxOf('after1');
    expect(after.userId).toBe('usr_mgr');
    expect(after.positions).toEqual([]);
    expect(after.permissions).toEqual([]);
    expect(after.org_user_ids).toBeUndefined();
    expect(after.accessible_org_ids, "the submitter's memberships do not stand in for the decider's").toEqual([]);
    expect(after.email, "the submitter's email does not stand in for the decider's").toBeUndefined();
  });

  it.each([['approve', 'after1'], ['reject', 'rejected']] as const)(
    "runAs:'system' %s: the nodes after the decision keep their elevation and carry the decider as their attribution user, with no grant resolved",
    async (decision, nodeId) => {
      const h = envelopeHarness();
      h.engine.registerFlow('sys_review', reviewFlow('sys_review', { runAs: 'system', recorder: true }) as never);
      // The REST / action doors' shape: the trigger forwards its own grants.
      const paused = await h.engine.execute('sys_review', { ...TRIGGER, positions: ['sales_rep'], permissions: ['deal_rep'], email: GRANTS.usr_rep.email } as never);
      expect(h.ctxOf('submit')).toMatchObject({ isSystem: true, userId: 'usr_rep' });

      await h.engine.resume(paused.runId!, decided(decision, 'usr_mgr'));
      const after = h.ctxOf(nodeId);
      // Ruling 6267719791 Q1 A: `{ isSystem: true, userId: <decider> }`, and
      // no positions or permission sets beside the decider, so a
      // `runAs:'user'` hook this write fires resolves the decider's own grants
      // (`runas-system-user-hook-grants.integration.test.ts` on the real stack).
      expect(after).toMatchObject({ isSystem: true, userId: 'usr_mgr', tenantId: 'org_a' });
      expect(Object.keys(after)).not.toContain('positions');
      expect(Object.keys(after)).not.toContain('permissions');
      expect(after.org_user_ids).toBeUndefined();
      // No permission resolution for a system run, and none of the submitter's
      // grants left under the decider's name.
      expect(h.resolved.map(([u]) => u), 'a system run resolves no grant for the decider').not.toContain('usr_mgr');
      expect(after.raw).toEqual({ userId: 'usr_mgr', positions: undefined, permissions: undefined });
      // The submitter's email is theirs too: it does not ride the decider's segment.
      expect(after.raw.email).toBeUndefined();
    },
  );

  it("runAs:'system': the run history still names the trigger after the decider takes over", async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('sys_review', reviewFlow('sys_review', { runAs: 'system', recorder: true }) as never);
    const paused = await h.engine.execute('sys_review', { ...TRIGGER } as never);
    const res = await h.engine.resume(paused.runId!, decided('reject', 'usr_mgr'));
    expect(res.success, JSON.stringify(res)).toBe(true);
    expect((await h.engine.getRun(paused.runId!))?.trigger?.userId).toBe('usr_rep');
  });

  describe('controls — unchanged', () => {
    it("CONTROL: a runAs:'system' run resumed with no decider keeps the user it carried", async () => {
      const h = envelopeHarness();
      h.engine.registerFlow('sys_review', reviewFlow('sys_review', { runAs: 'system', recorder: true }) as never);
      const paused = await h.engine.execute('sys_review', { ...TRIGGER } as never);
      await h.engine.resume(paused.runId!, decided('approve'));
      const after = h.ctxOf('after1');
      expect(after).toMatchObject({ isSystem: true, userId: 'usr_rep' });
      expect(Object.keys(after)).not.toContain('permissions');
    });

    it('CONTROL: a decider named WITHOUT the owning service\'s marker changes nothing', async () => {
      const h = envelopeHarness();
      h.engine.registerFlow('open_review', reviewFlow('open_review', { gate: 'open_gate', recorder: true }) as never);
      const paused = await h.engine.execute('open_review', { ...TRIGGER } as never);
      // What an HTTP body can build: no symbol-keyed marker.
      const res = await h.engine.resume(paused.runId!, { branchLabel: 'approve', resumedBy: 'usr_mgr' });
      expect(res.status, JSON.stringify(res)).toBe('paused');
      expect(h.ctxOf('after1')).toMatchObject({ userId: 'usr_rep', permissions: ['deal_rep'] });
    });

    it('CONTROL: a service resume that names no decider (an SLA auto-decision) keeps the run as it was', async () => {
      const h = envelopeHarness();
      h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
      const paused = await h.engine.execute('review', { ...TRIGGER } as never);
      await h.engine.resume(paused.runId!, decided('approve'));
      expect(h.ctxOf('after1')).toMatchObject({ userId: 'usr_rep', permissions: ['deal_rep'] });
    });

    it('CONTROL: a flow with no human decision node runs as its trigger user throughout', async () => {
      const h = envelopeHarness();
      h.engine.registerFlow('straight', {
        name: 'straight', label: 'straight', type: 'autolaunched',
        variables: [{ name: 'dealId', type: 'text', isInput: true }],
        nodes: [{ id: 'start', type: 'start', label: 'Start' }, write('w', 'deal', { stage: 'straight' }, true), { id: 'end', type: 'end', label: 'End' }],
        edges: [{ id: 'e1', source: 'start', target: 'w' }, { id: 'e2', source: 'w', target: 'end' }],
      } as never);
      const res = await h.engine.execute('straight', { ...TRIGGER } as never);
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect(h.ctxOf('w')).toMatchObject({ userId: 'usr_rep', permissions: ['deal_rep'] });
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. The real stack
// ─────────────────────────────────────────────────────────────────────────────

const SYS = { isSystem: true } as const;

/**
 * `updated_by` / `created_by` / `owner_id` are injected by the registry, as on
 * an app object. `private`, as HotCRM's `crm_opportunity` is: record sharing
 * then owns the write verdict, so the manager's org-wide `writeScope` is what
 * reaches a deal the rep owns.
 */
const dealObject = {
  name: 'deal',
  label: 'Deal',
  sharingModel: 'private',
  fields: {
    title: { name: 'title', label: 'Title', type: 'text' },
    stage: { name: 'stage', label: 'Stage', type: 'text' },
    approved_note: { name: 'approved_note', label: 'Approved Note', type: 'text' },
    restricted_note: { name: 'restricted_note', label: 'Restricted Note', type: 'text' },
    // HotCRM's verdict-column shape (`approval_status`, `approved_date`): a
    // static `readonly` column objectql strips from every non-system UPDATE,
    // so only an elevated write lands it.
    verdict: { name: 'verdict', label: 'Verdict', type: 'text', readonly: true },
  },
};

/** The rep edits their own deals, every field. */
const dealRepSet = PermissionSetSchema.parse({
  name: 'deal_rep', label: 'Deal rep',
  objects: { deal: { allowRead: true, allowCreate: true, allowEdit: true } },
});
/**
 * The manager edits every deal — but may not edit `restricted_note`. Every deal
 * is reached by org-wide read and write DEPTH rather than `viewAllRecords` /
 * `modifyAllRecords`: up to v18 a set holding the super-user bypass on an
 * object voted `editable: true` on every field of it (ADR-0066 D2 ⑧ as amended,
 * ruling of record 6573563853), so its own `restricted_note` lock could not
 * hold. From v19 (#36055) the bypass casts no field vote; the depth shape stays.
 */
const dealManagerSet = PermissionSetSchema.parse({
  name: 'deal_manager', label: 'Deal manager',
  objects: { deal: { allowRead: true, allowEdit: true, readScope: 'org', writeScope: 'org' } },
  fields: { 'deal.restricted_note': { readable: true, editable: false } },
});

describe('a run started by an impersonation session\'s write names the administrator on its writes, until a decider takes over', () => {
  for (const runAs of ['user', 'system'] as const) {
    it(`runAs:'${runAs}': every write before the decision carries the administrator; the decider's segment carries none`, async () => {
      const h = envelopeHarness();
      h.engine.registerFlow('review', reviewFlow('review', { recorder: true, runAs }) as never);
      const paused = await h.engine.execute('review', { ...TRIGGER, impersonatedBy: 'usr_admin' } as never);
      expect(paused.status).toBe('paused');

      const before = h.ctxOf('submit');
      expect(before.userId, 'the subject stays the impersonated user').toBe('usr_rep');
      expect(before.impersonatedBy).toBe('usr_admin');

      await h.engine.resume(paused.runId!, decided('approve', 'usr_mgr'));
      const after = h.ctxOf('after1');
      expect(after.userId).toBe('usr_mgr');
      expect('impersonatedBy' in after, 'the decider acted in their own name').toBe(false);
    });
  }

  it('CONTROL: a run the user\'s own write started names no administrator', async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    await h.engine.execute('review', { ...TRIGGER } as never);
    expect('impersonatedBy' in h.ctxOf('submit')).toBe(false);
  });
});

/** A human decision made from an impersonation session, as `ApprovalService.decide` hands it over. */
const decidedImpersonated = (branchLabel: 'approve' | 'reject', resumedBy: string, impersonatedBy: string): ResumeSignal => ({
  ...decided(branchLabel, resumedBy),
  impersonatedBy,
});

describe("the decider's segment names exactly the DECISION's impersonating administrator, never the trigger's", () => {
  for (const runAs of ['user', 'system'] as const) {
    it(`runAs:'${runAs}': (a) the trigger user deciding in their own name drops the trigger-time stamp`, async () => {
      const h = envelopeHarness();
      h.engine.registerFlow('review', reviewFlow('review', { recorder: true, runAs }) as never);
      const paused = await h.engine.execute('review', { ...TRIGGER, impersonatedBy: 'usr_admin' } as never);
      expect(h.ctxOf('submit').impersonatedBy, 'premise: the trigger carried the administrator').toBe('usr_admin');

      await h.engine.resume(paused.runId!, decided('approve', 'usr_rep'));
      const after = h.ctxOf('after1');
      expect(after.userId, 'the decider is the run user, so the identity is unchanged').toBe('usr_rep');
      expect('impersonatedBy' in after, 'the decider acted in their own name').toBe(false);
    });

    it(`runAs:'${runAs}': (b) a decider deciding while impersonated stamps the decision's administrator`, async () => {
      const h = envelopeHarness();
      h.engine.registerFlow('review', reviewFlow('review', { recorder: true, runAs }) as never);
      const paused = await h.engine.execute('review', { ...TRIGGER, impersonatedBy: 'usr_admin' } as never);

      await h.engine.resume(paused.runId!, decidedImpersonated('approve', 'usr_mgr', 'usr_admin2'));
      const after = h.ctxOf('after1');
      expect(after.userId, 'the subject stays the decider').toBe('usr_mgr');
      expect(after.impersonatedBy, "the decision's administrator, not the trigger's").toBe('usr_admin2');
    });
  }

  it('(b) the trigger user deciding while impersonated takes the stamp on an unstamped run', async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    const paused = await h.engine.execute('review', { ...TRIGGER } as never);

    await h.engine.resume(paused.runId!, decidedImpersonated('approve', 'usr_rep', 'usr_admin'));
    const after = h.ctxOf('after1');
    expect(after.userId).toBe('usr_rep');
    expect(after.impersonatedBy).toBe('usr_admin');
  });

  it("(c) a plain decider on a plain run carries none, and a later plain decision drops the first decision's stamp", async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    const paused = await h.engine.execute('review', { ...TRIGGER } as never);

    const first = await h.engine.resume(paused.runId!, decided('approve', 'usr_mgr'));
    expect('impersonatedBy' in h.ctxOf('after1')).toBe(false);
    expect(first.status).toBe('paused');

    const h2 = envelopeHarness();
    h2.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    const p2 = await h2.engine.execute('review', { ...TRIGGER } as never);
    const mid = await h2.engine.resume(p2.runId!, decidedImpersonated('approve', 'usr_mgr', 'usr_admin'));
    expect(h2.ctxOf('after1').impersonatedBy).toBe('usr_admin');
    await h2.engine.resume(mid.runId ?? p2.runId!, decided('approve', 'usr_dir'));
    const after2 = h2.ctxOf('after2');
    expect(after2.userId).toBe('usr_dir');
    expect('impersonatedBy' in after2, "the second decider acted in their own name").toBe(false);
  });

  it('CONTROL: a signal WITHOUT the owning service\'s marker cannot name an administrator', async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true, gate: 'open_gate' }) as never);
    const paused = await h.engine.execute('review', { ...TRIGGER } as never);

    // The shape a JSON body could produce: no symbol, so neither key is honoured.
    await h.engine.resume(paused.runId!, { branchLabel: 'approve', output: { decision: 'approve' }, resumedBy: 'usr_mgr', impersonatedBy: 'usr_admin' });
    const after = h.ctxOf('after1');
    expect(after.userId).toBe('usr_rep');
    expect('impersonatedBy' in after).toBe(false);
  });

  it('CONTROL: an administrator named with no decider beside it changes nothing', async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    const paused = await h.engine.execute('review', { ...TRIGGER, impersonatedBy: 'usr_admin' } as never);

    await h.engine.resume(paused.runId!, { branchLabel: 'approve', output: { decision: 'approve' }, impersonatedBy: 'usr_admin2', [RESUME_AUTHORITY_SERVICE]: true });
    const after = h.ctxOf('after1');
    expect(after.userId, 'no human decided: the run keeps its identity').toBe('usr_rep');
    expect(after.impersonatedBy, 'and its own stamp').toBe('usr_admin');
  });
});

describe('on the real stack: attribution after the decision, and the refusal when the decider lacks a right', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let automation: AutomationEngine;
  let orgA = '';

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
    await kernel.use(new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, dealRepSet, dealManagerSet] }));
    await kernel.use(new SharingServicePlugin());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();

    ql = kernel.getService<ObjectQL>('objectql');
    automation = kernel.getService<AutomationEngine>('automation');
    registerGates(automation);
    ql.registry.registerObject(dealObject as any, 'decider-test', 'decider-test');
    await ql.syncSchemas();

    const orgs = await ql.find('sys_organization', { context: SYS });
    orgA = String(orgs[0].id);
    for (const [id, name] of [['usr_rep', 'Rep'], ['usr_mgr', 'Manager']]) {
      await ql.insert('sys_user', { id, name, email: `${id}@example.test` }, { context: SYS });
      await ql.insert('sys_member', { id: `mem_${id}`, user_id: id, organization_id: orgA, role: 'member' }, { context: SYS });
    }
    await ql.insert('sys_user_permission_set', { id: 'ups_rep', user_id: 'usr_rep', permission_set: 'deal_rep', organization_id: orgA }, { context: SYS });
    await ql.insert('sys_user_permission_set', { id: 'ups_mgr', user_id: 'usr_mgr', permission_set: 'deal_manager', organization_id: orgA }, { context: SYS });

    automation.registerFlow('deal_review', reviewFlow('deal_review') as never);
    automation.registerFlow('deal_review_restricted', reviewFlow('deal_review_restricted', { approveFields: { restricted_note: 'set after the decision' } }) as never);
    automation.registerFlow('deal_review_system', reviewFlow('deal_review_system', {
      runAs: 'system',
      approveFields: { verdict: 'approved', approved_note: 'approved' },
      rejectFields: { verdict: 'rejected', stage: 'rejected' },
    }) as never);
  }, 30_000);

  afterAll(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  /** What the request path hands ObjectQL for `userId` acting in the org. */
  const requestContext = async (userId: string) => {
    const g = await resolveUserAuthzGrants(ql, userId, { tenantId: orgA, bypassGrantsCache: true });
    return { userId, tenantId: orgA, isSystem: false, positions: g.positions, permissions: g.permissions, org_user_ids: g.org_user_ids };
  };
  const stored = async (id: string) => (await ql.findOne('deal', { where: { id }, context: SYS })) as any;
  /** The `sys_audit_log` UPDATE rows `AuditPlugin`'s writers left for the deal, oldest first. */
  const auditUpdates = async (id: string) =>
    ((await ql.find('sys_audit_log', { where: { object_name: 'deal', record_id: id, action: 'update' }, context: SYS })) as any[])
      .map((r) => ({ user_id: r.user_id, new_value: JSON.parse(String(r.new_value ?? '{}')) }));

  /** The rep creates a deal through their own request, then submits it. */
  async function submitted(flow: string, title: string) {
    const created: any = await ql.insert('deal', { title }, { context: await requestContext('usr_rep') });
    const dealId = String(created.id);
    const paused = await automation.execute(flow, { userId: 'usr_rep', tenantId: orgA, params: { dealId } } as never);
    expect(paused.status, JSON.stringify(paused)).toBe('paused');
    const row = await stored(dealId);
    expect(row.stage).toBe('submitted');
    expect(row.updated_by, 'guard: the submitter wrote the record last before the decision').toBe('usr_rep');
    return { dealId, runId: paused.runId! };
  }

  it("GUARD: the manager's write rests on the manager's own grants — under the rep's sets it is refused", async () => {
    // The fixture would be measuring nothing if any member could write a
    // rep's deal: the default member scope keys writes on `created_by`, so it
    // is `deal_manager`'s org-wide `writeScope` that admits the manager below.
    const created: any = await ql.insert('deal', { title: 'guard' }, { context: await requestContext('usr_rep') });
    const repSets = (await requestContext('usr_rep')).permissions;
    await expect(
      ql.update('deal', { id: created.id, approved_note: 'x' }, { context: { userId: 'usr_mgr', tenantId: orgA, isSystem: false, positions: ['org_member', 'everyone'], permissions: repSets } }),
    ).rejects.toThrow();
  });

  it('approve: `updated_by` names the manager after the decision, and the submitter before it', async () => {
    const { dealId, runId } = await submitted('deal_review', 'approve me');
    const res = await automation.resume(runId, decided('approve', 'usr_mgr'));
    expect(res.status, JSON.stringify(res)).toBe('paused');
    const row = await stored(dealId);
    expect(row.approved_note).toBe('approved');
    expect(row.updated_by, 'the post-decision write is attributed to the decider').toBe('usr_mgr');
    expect(row.created_by).toBe('usr_rep');
    const audit = await auditUpdates(dealId);
    expect(audit.find((a) => a.new_value.approved_note === 'approved')?.user_id, 'the audit row names the decider').toBe('usr_mgr');
    expect(audit.find((a) => a.new_value.stage === 'submitted')?.user_id, 'the pre-decision write stays the submitter\'s').toBe('usr_rep');
  });

  it('reject: the reject branch is attributed to the manager', async () => {
    const { dealId, runId } = await submitted('deal_review', 'reject me');
    const res = await automation.resume(runId, decided('reject', 'usr_mgr'));
    expect(res.success, JSON.stringify(res)).toBe(true);
    const row = await stored(dealId);
    expect(row.stage).toBe('rejected');
    expect(row.updated_by).toBe('usr_mgr');
    expect((await auditUpdates(dealId)).find((a) => a.new_value.stage === 'rejected')?.user_id).toBe('usr_mgr');
  });

  it('a post-decision node the decider may not perform is refused loudly, and the run reports the node', async () => {
    const { dealId, runId } = await submitted('deal_review_restricted', 'restricted');
    const res: any = await automation.resume(runId, decided('approve', 'usr_mgr'));
    expect(res.success).toBe(false);
    expect(res.status, 'the run stops at the refused node, repairable').toBe('stranded');
    expect(res.error, 'the report names the refused node').toContain('after1');
    expect(res.error, 'and the field the decider may not write').toContain('restricted_note');
    const row = await stored(dealId);
    expect(row.restricted_note ?? null, 'nothing landed').toBeNull();
    expect(row.updated_by).toBe('usr_rep');

    const run = await automation.getRun(runId);
    expect(run?.status).toBe('failed');
    expect(run?.steps?.find((s: any) => s.nodeId === 'after1')?.status).toBe('failure');
  });

  it("GUARD: `verdict` is a column only an elevated write lands — the manager's own request is stripped of it", async () => {
    const created: any = await ql.insert('deal', { title: 'verdict guard' }, { context: await requestContext('usr_rep') });
    await ql.update('deal', { id: created.id, verdict: 'hand-set', approved_note: 'by hand' }, { context: await requestContext('usr_mgr') });
    const row = await stored(String(created.id));
    expect(row.approved_note, 'guard: the manager may write this deal').toBe('by hand');
    expect(row.verdict ?? null, 'a non-system write cannot land the readonly column').toBeNull();
  });

  it.each([['approve', 'approved'], ['reject', 'rejected']] as const)(
    "runAs:'system' %s: the readonly verdict lands under unchanged elevation, and `updated_by` and the audit row name the manager",
    async (decision, verdict) => {
      const { dealId, runId } = await submitted('deal_review_system', `system ${decision}`);
      const res = await automation.resume(runId, decided(decision, 'usr_mgr'));
      expect(res.success, JSON.stringify(res)).not.toBe(false);
      const row = await stored(dealId);
      expect(row.verdict, 'elevation unchanged: the readonly column landed').toBe(verdict);
      expect(row.updated_by, 'the post-decision write is attributed to the decider').toBe('usr_mgr');
      const audit = await auditUpdates(dealId);
      expect(audit.find((a) => a.new_value.verdict === verdict)?.user_id, 'the audit row names the decider').toBe('usr_mgr');
      expect(audit.find((a) => a.new_value.stage === 'submitted')?.user_id, "the pre-decision write stays the submitter's").toBe('usr_rep');
    },
  );

  it("CONTROL: a runAs:'system' run resumed with no decider keeps the submitter", async () => {
    const { dealId, runId } = await submitted('deal_review_system', 'system, no decider');
    const res = await automation.resume(runId, decided('approve'));
    expect(res.success, JSON.stringify(res)).not.toBe(false);
    const row = await stored(dealId);
    expect(row.verdict).toBe('approved');
    expect(row.updated_by).toBe('usr_rep');
    expect((await auditUpdates(dealId)).find((a) => a.new_value.verdict === 'approved')?.user_id).toBe('usr_rep');
  });

  it('CONTROL: the same node resumed with no decider lands as the submitter, whose set allows it', async () => {
    const { dealId, runId } = await submitted('deal_review_restricted', 'restricted, no decider');
    const res = await automation.resume(runId, decided('approve'));
    expect(res.status, JSON.stringify(res)).toBe('paused');
    const row = await stored(dealId);
    expect(row.restricted_note).toBe('set after the decision');
    expect(row.updated_by).toBe('usr_rep');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// [ADR-0165 D6] The agent chain: carried by the run, ended by a person's decision
// ─────────────────────────────────────────────────────────────────────────────

/** The chain the triggering write carried, as the record-change trigger copies it into the run. */
const CHAIN = { rootRunId: 'run_0', runId: 'run_2', agentId: 'ticket_triage', length: 2 } as const;

/** A human decision, as `ApprovalService.decide` hands it over with the admitting credential. */
const decidedWith = (credential: 'session' | 'action_link' | 'api_key' | undefined, resumedBy = 'usr_mgr', extra: Partial<ResumeSignal> = {}): ResumeSignal => ({
  ...decided('approve', resumedBy),
  ...(credential ? { deciderCredential: credential } : {}),
  ...extra,
});

describe('[ADR-0165 D6] a run carries the agent chain on every write, and a person\'s decision ends it', () => {
  for (const runAs of ['user', 'system'] as const) {
    it(`runAs:'${runAs}': every write before the decision carries the chain the trigger carried`, async () => {
      const h = envelopeHarness();
      h.engine.registerFlow('review', reviewFlow('review', { recorder: true, runAs }) as never);
      const paused = await h.engine.execute('review', { ...TRIGGER, agentChain: { ...CHAIN } } as never);
      expect(paused.status).toBe('paused');
      expect(h.ctxOf('submit').agentChain).toEqual(CHAIN);
    });

    for (const credential of ['session', 'action_link'] as const) {
      it(`runAs:'${runAs}': a decision admitted by ${credential} ends it — the decided segment and every later one carry none`, async () => {
        const h = envelopeHarness();
        h.engine.registerFlow('review', reviewFlow('review', { recorder: true, runAs }) as never);
        const paused = await h.engine.execute('review', { ...TRIGGER, agentChain: { ...CHAIN } } as never);
        await h.engine.resume(paused.runId!, decidedWith(credential));
        expect('agentChain' in h.ctxOf('after1'), 'the decided segment').toBe(false);
        // The segment paused again and was persisted without it; an untold
        // resume does not bring the trigger's chain back.
        await h.engine.resume(paused.runId!, decided('approve'));
        expect('agentChain' in h.ctxOf('after2'), 'a later segment').toBe(false);
      });
    }

    it(`runAs:'${runAs}': a decision admitted by an API key keeps it, through the pause and into the later segment`, async () => {
      const h = envelopeHarness();
      h.engine.registerFlow('review', reviewFlow('review', { recorder: true, runAs }) as never);
      const paused = await h.engine.execute('review', { ...TRIGGER, agentChain: { ...CHAIN } } as never);
      await h.engine.resume(paused.runId!, decidedWith('api_key'));
      expect(h.ctxOf('after1').userId, 'premise: the key-admitted decider took the segment').toBe('usr_mgr');
      expect(h.ctxOf('after1').agentChain).toEqual(CHAIN);
      await h.engine.resume(paused.runId!, decided('approve'));
      expect(h.ctxOf('after2').agentChain).toEqual(CHAIN);
    });
  }

  it('the decider who is already the run\'s user still ends it, in a session', async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    const paused = await h.engine.execute('review', { ...TRIGGER, agentChain: { ...CHAIN } } as never);
    await h.engine.resume(paused.runId!, decidedWith('session', 'usr_rep'));
    expect(h.ctxOf('after1').userId).toBe('usr_rep');
    expect('agentChain' in h.ctxOf('after1')).toBe(false);
  });

  it('keeps it where the seam is not told: a decision naming no credential, and a service resume naming no decider (an SLA auto-decision)', async () => {
    const untold = envelopeHarness();
    untold.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    const p1 = await untold.engine.execute('review', { ...TRIGGER, agentChain: { ...CHAIN } } as never);
    await untold.engine.resume(p1.runId!, decidedWith(undefined));
    expect(untold.ctxOf('after1').agentChain).toEqual(CHAIN);

    const sla = envelopeHarness();
    sla.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    const p2 = await sla.engine.execute('review', { ...TRIGGER, agentChain: { ...CHAIN } } as never);
    await sla.engine.resume(p2.runId!, { ...decided('approve'), deciderCredential: 'session' });
    expect(sla.ctxOf('after1').agentChain, 'a credential with no decider beside it changes nothing').toEqual(CHAIN);
  });

  it('keeps it for a decision an OAuth-delegated agent made, whatever credential is named', async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    const paused = await h.engine.execute('review', { ...TRIGGER, agentChain: { ...CHAIN } } as never);
    await h.engine.resume(paused.runId!, decidedWith('session', 'usr_mgr', {
      onBehalfOf: { userId: 'usr_mgr' }, performedBy: { clientId: 'cli_1' }, permissions: ['deal_manager'],
    }));
    expect(h.ctxOf('after1').agentChain).toEqual(CHAIN);
  });

  it('CONTROL: a session credential on a signal WITHOUT the owning service\'s marker changes nothing', async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true, gate: 'open_gate' }) as never);
    const paused = await h.engine.execute('review', { ...TRIGGER, agentChain: { ...CHAIN } } as never);
    await h.engine.resume(paused.runId!, { branchLabel: 'approve', resumedBy: 'usr_mgr', deciderCredential: 'session' });
    expect(h.ctxOf('after1').userId, 'premise: an unmarked signal moves no identity').toBe('usr_rep');
    expect(h.ctxOf('after1').agentChain).toEqual(CHAIN);
  });

  /** A send-back's resume, as the owning service hands it: no decider, the sender's credential as `chainEndedBy`. */
  const sentBack = (credential: 'session' | 'action_link' | 'api_key' | undefined, extra: Partial<ResumeSignal> = {}): ResumeSignal => ({
    ...decided('approve'),
    ...(credential ? { chainEndedBy: credential } : {}),
    ...extra,
  });

  for (const credential of ['session', 'action_link'] as const) {
    it(`a send-back whose sender ${credential} admitted ends it without moving the segment's identity, and a later segment carries none`, async () => {
      const h = envelopeHarness();
      h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
      const paused = await h.engine.execute('review', { ...TRIGGER, impersonatedBy: 'usr_admin', agentChain: { ...CHAIN } } as never);
      const before = h.ctxOf('submit');
      await h.engine.resume(paused.runId!, sentBack(credential));
      const after = h.ctxOf('after1');
      expect('agentChain' in after, 'the send-back segment').toBe(false);
      expect(after.userId, 'the segment still runs as the submitter').toBe('usr_rep');
      expect(after.permissions).toEqual(before.permissions);
      expect(after.positions).toEqual(before.positions);
      expect(after.impersonatedBy, 'the run\'s impersonating administrator is kept').toBe(before.impersonatedBy);
      await h.engine.resume(paused.runId!, decided('approve'));
      expect('agentChain' in h.ctxOf('after2'), 'a later segment').toBe(false);
    });
  }

  it('a send-back admitted by an API key, or naming no credential, keeps it', async () => {
    for (const credential of ['api_key', undefined] as const) {
      const h = envelopeHarness();
      h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
      const paused = await h.engine.execute('review', { ...TRIGGER, agentChain: { ...CHAIN } } as never);
      await h.engine.resume(paused.runId!, sentBack(credential));
      expect(h.ctxOf('after1').agentChain, String(credential)).toEqual(CHAIN);
      expect(h.ctxOf('after1').userId).toBe('usr_rep');
    }
  });

  it('beside a decider, `chainEndedBy` is not read: a key-admitted decision keeps it', async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    const paused = await h.engine.execute('review', { ...TRIGGER, agentChain: { ...CHAIN } } as never);
    await h.engine.resume(paused.runId!, decidedWith('api_key', 'usr_mgr', { chainEndedBy: 'session' }));
    expect(h.ctxOf('after1').agentChain).toEqual(CHAIN);
  });

  it('CONTROL: a caller-forged `chainEndedBy` on a signal WITHOUT the owning service\'s marker changes nothing', async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true, gate: 'open_gate' }) as never);
    const paused = await h.engine.execute('review', { ...TRIGGER, agentChain: { ...CHAIN } } as never);
    await h.engine.resume(paused.runId!, { branchLabel: 'approve', chainEndedBy: 'session' });
    expect(h.ctxOf('after1').agentChain).toEqual(CHAIN);
  });

  it('a run with no chain carries none, before and after a decision (CONTROL)', async () => {
    const h = envelopeHarness();
    h.engine.registerFlow('review', reviewFlow('review', { recorder: true }) as never);
    const paused = await h.engine.execute('review', { ...TRIGGER } as never);
    await h.engine.resume(paused.runId!, decidedWith('api_key'));
    expect('agentChain' in h.ctxOf('submit')).toBe(false);
    expect('agentChain' in h.ctxOf('after1')).toBe(false);
  });

  it('a subflow child and a map item inherit it, and a cold resume on a second engine still carries it', async () => {
    const store = new InMemorySuspendedRunStore();
    const seen = new Map<string, any>();
    const makeEngine = () => {
      const engine = new AutomationEngine(silentLogger(), store);
      registerGates(engine);
      const pluginCtx = { logger: silentLogger(), getService() { throw new Error('none'); } } as unknown as PluginContext;
      registerMapNode(engine, pluginCtx);
      registerSubflowNode(engine, pluginCtx);
      engine.registerNodeExecutor({
        type: 'record_identity',
        async execute(node, _variables, context) { seen.set(node.id, resolveRunDataContext(context)); return { success: true }; },
      });
      engine.setUserGrantsResolver(async (userId, tenantId) => (GRANTS[userId] ? { ...GRANTS[userId], tenantId } : undefined));
      for (const child of ['child_sub', 'child_map']) {
        engine.registerFlow(child, {
          name: child, label: child, type: 'autolaunched',
          nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: `${child}_write`, type: 'record_identity', label: 'w' }, { id: 'end', type: 'end', label: 'End' }],
          edges: [{ id: 'e1', source: 'start', target: `${child}_write` }, { id: 'e2', source: `${child}_write`, target: 'end' }],
        } as never);
      }
      engine.registerFlow('parent', {
        name: 'parent', label: 'parent', type: 'autolaunched',
        nodes: [
          { id: 'start', type: 'start', label: 'Start' },
          { id: 'gate', type: 'decision_gate', label: 'Gate' },
          { id: 'sub', type: 'subflow', label: 'Sub', config: { flowName: 'child_sub' } },
          { id: 'each', type: 'map', label: 'Each', config: { collection: [1, 2], flowName: 'child_map' } },
          { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'gate' },
          { id: 'e2', source: 'gate', target: 'sub' },
          { id: 'e3', source: 'sub', target: 'each' },
          { id: 'e4', source: 'each', target: 'end' },
        ],
      } as never);
      return engine;
    };
    const paused = await makeEngine().execute('parent', { ...TRIGGER, agentChain: { ...CHAIN } } as never);
    expect(paused.status).toBe('paused');
    // A second engine over the same store: the chain came back from the persisted context.
    const res = await makeEngine().resume(paused.runId!, decidedWith('api_key'));
    expect(res.success, JSON.stringify(res)).toBe(true);
    expect(seen.get('child_sub_write')?.agentChain).toEqual(CHAIN);
    expect(seen.get('child_map_write')?.agentChain).toEqual(CHAIN);
  });
});
