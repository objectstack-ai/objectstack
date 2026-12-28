// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Node-era approval service tests (ADR-0019).
 *
 * Approval is a flow node — there is no standalone process engine. These tests
 * exercise the service directly: opening a node-driven request, recording
 * decisions (first_response / unanimous), the public `decide()` resume bridge,
 * the read API, and the global record-lock hook.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { APPROVAL_REVISE_NODE_TYPE, templateSlotSource } from '@objectstack/spec/automation';
import { APPROVAL_DECIDER_CREDENTIAL } from '@objectstack/spec/contracts';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import {
  ApprovalService, ApproverDirectoryUnreadableError, REMIND_COOLDOWN_MS, ESCALATION_ENABLED_FLIP_CUTOFF_MS, SLA_ACTOR_ID,
  requestVisibilitySourceOf, slotLabelSourceOf,
} from './approval-service.js';
import { ApprovalActors } from './approval-service/approval-actors.js';
import { ApproverHolders } from './approval-service/approver-holders.js';
import { ApproverResolver } from './approval-service/approver-resolver.js';
import { ApprovalRuns } from './approval-service/approval-runs.js';
import { ApprovalDisplay } from './approval-service/approval-display.js';
import { ApprovalNotifier } from './approval-service/approval-notifier.js';
import { approvalOrgScope } from './approval-service/organization-scope.js';
import { approvalNotice } from './approval-service/notice.js';
import { approvalNotificationText } from './approval-notification-text.js';
import { PLATFORM_ADMIN_ADDRESS } from './approver-address.js';
import { bindApprovalLockHook, bindDelegationWriteGuard, unbindAllHooks } from './lifecycle-hooks.js';
import { filterApproversWhoCanRead } from './approver-org-scope.js';
import { celEngine } from '@objectstack/formula';
import { SchemaRegistry, assertEngineDeleteDispatch, resolvePackageScopedName, type PackageScopedRefusal, type PackageScopedRegistry } from '@objectstack/objectql';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { createMemoryI18n } from '@objectstack/core';
import { ApprovalsTranslations } from './translations/index.js';

// [#29604] A pass-through spy on the ADR-0105 D9 read filter, so one describe
// below can make it reject. Every other case runs the real filter through it.
vi.mock('./approver-org-scope.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./approver-org-scope.js')>();
  return { ...actual, filterApproversWhoCanRead: vi.fn(actual.filterApproversWhoCanRead) };
});

interface FakeRow { [k: string]: any }

/**
 * The accounts this suite routes `user` approver slots to. A `user` approver
 * holds a slot only when an account carries its id or email (#27397), so the
 * double's directory starts with them. Ids a test needs ABSENT — the reassign
 * and escalation refusals' targets — are deliberately not on it.
 */
const ROUTED_USERS = [
  'u1', 'u2', 'u3', 'u5', 'u9', 'alice', 'bob', 'carol', 'dave', 'u_backstop', 'u_old', 'u_holder', 'someone-else',
  'l1', 'l2', 'f1', 'f2', 'a1', 'a2', 'lb',
];

function makeFakeEngine() {
  const tables: Record<string, FakeRow[]> = { sys_user: ROUTED_USERS.map((id) => ({ id })) };
  const ensure = (n: string) => (tables[n] ??= []);
  const hooks: Record<string, Array<{ handler: (ctx: any) => any | Promise<any>; object?: string | string[]; packageId?: string }>> = {};

  function matches(row: FakeRow, filter: any): boolean {
    if (!filter || typeof filter !== 'object') return true;
    for (const [k, v] of Object.entries(filter)) {
      if (k === '$or') {
        if (!(v as any[]).some(sub => matches(row, sub))) return false;
        continue;
      }
      // The record lock intersects the caller's predicate with the locked ids
      // (#4778), so the fake has to compose branches the way a driver does.
      if (k === '$and') {
        if (!(v as any[]).every(sub => matches(row, sub))) return false;
        continue;
      }
      const rv = row[k];
      if (v != null && typeof v === 'object' && '$in' in (v as any)) {
        if (!(v as any).$in.includes(rv)) return false;
        continue;
      }
      if (v != null && typeof v === 'object' && '$ne' in (v as any)) {
        if (rv === (v as any).$ne) return false;
        continue;
      }
      if (v != null && typeof v === 'object' && '$contains' in (v as any)) {
        if (!String(rv ?? '').includes(String((v as any).$contains))) return false;
        continue;
      }
      if (rv !== v) return false;
    }
    return true;
  }

  /** Every `update` the service made, with the context it presented (#3783). */
  const writes: Array<{ object: string; data: any; context: any }> = [];
  /** Every `find` anyone made — pins what a guard does NOT query (#4778). */
  const finds: Array<{ object: string; options: any }> = [];

  return {
    _tables: tables,
    _hooks: hooks,
    _writes: writes,
    _finds: finds,
    async find(object: string, options?: any) {
      finds.push({ object, options });
      const rows = ensure(object).filter(r => matches(r, options?.filter ?? options?.where));
      if (options?.orderBy?.[0]) {
        // Canonical SortNode key only (spec/data/query.zod.ts): a sloppy
        // `direction:` key must fall through to the schema default (asc),
        // exactly like the real engine — that's how the remind() cool-down
        // regression stayed invisible when this mock honored both keys.
        const { field, order } = options.orderBy[0];
        rows.sort((a, b) => {
          const av = a[field]; const bv = b[field];
          if (av === bv) return 0;
          const cmp = av > bv ? 1 : -1;
          return order === 'desc' ? -cmp : cmp;
        });
      }
      const start = options?.offset ?? 0;
      return rows.slice(start, start + (options?.limit ?? 1000));
    },
    async insert(object: string, data: any) {
      ensure(object).push({ ...data });
      return { ...data };
    },
    async update(object: string, idOrData: any, _opts?: any) {
      const data = typeof idOrData === 'object' ? idOrData : _opts;
      const id = typeof idOrData === 'object' ? idOrData.id : idOrData;
      writes.push({ object, data, context: _opts?.context });
      const table = ensure(object);
      const i = table.findIndex(r => r.id === id);
      if (i >= 0) table[i] = { ...table[i], ...data };
      return table[i];
    },
    async delete(object: string, options?: any) {
      // The engine's own reading of the options: by id, or by predicate (#43193).
      const dispatch = assertEngineDeleteDispatch(options);
      const table = ensure(object);
      if (dispatch.kind === 'multi') {
        const kept = table.filter(r => !matches(r, options?.where));
        const removed = table.length - kept.length;
        table.splice(0, table.length, ...kept);
        return removed;
      }
      const i = table.findIndex(r => r.id === dispatch.id);
      if (i >= 0) table.splice(i, 1);
      return { id: dispatch.id };
    },
    // ── hook surface (for the record-lock hook) ──
    registerHook(event: string, handler: (ctx: any) => any, options?: any) {
      (hooks[event] ??= []).push({ handler, object: options?.object, packageId: options?.packageId });
    },
    unregisterHooksByPackage(packageId: string): number {
      let n = 0;
      for (const ev of Object.keys(hooks)) {
        const before = hooks[ev].length;
        hooks[ev] = hooks[ev].filter(h => h.packageId !== packageId);
        n += before - hooks[ev].length;
      }
      return n;
    },
    async fire(event: string, ctx: any) {
      for (const h of hooks[event] ?? []) {
        if (h.object) {
          const objs = Array.isArray(h.object) ? h.object : [h.object];
          if (!objs.includes(ctx.object)) continue;
        }
        await h.handler(ctx);
      }
    },
  };
}

const CTX = { userId: 'u1', tenantId: 't1', positions: [], permissions: [] } as any;
const SYS = { isSystem: true, positions: [], permissions: [] } as any;

/**
 * Store an open request's slot the way a 15.x-era request stored it:
 * `role:<p>`, the spelling ADR-0090 D3 retired, in the CSV source of truth —
 * then let the plugin's own boot backfill (`rebuildApproverIndex`) bring the
 * index in line, as it does on an upgraded deployment. No current writer
 * produces the spelling, so a pin on a stored slot has to plant it.
 */
async function storeLegacyRoleSlot(
  engine: ReturnType<typeof makeFakeEngine>,
  svc: ApprovalService,
  requestId: string,
  slot = 'role:sales_manager',
): Promise<void> {
  await engine.update('sys_approval_request', { id: requestId, pending_approvers: slot });
  await svc.rebuildApproverIndex();
  const indexed = (engine._tables['sys_approval_approver'] ?? []).filter(r => r.request_id === requestId);
  // The plant landed — a pin on a slot that is not there would pass vacuously.
  expect(indexed.map(r => r.approver)).toEqual([slot]);
}

/**
 * Every session shape that could plausibly be read as "this caller is an admin"
 * — pinned as NOT exempt by the guards in `lifecycle-hooks.ts` (#4839).
 *
 * Two families, and both matter:
 *
 *   - the **retired dialect** (`roles: ['admin']`), which is what the deleted
 *     branches actually tested. It has no producer at all — ObjectQL's
 *     `buildSession()` never writes `roles` — so a test that only proved this
 *     shape is refused would pass against a guard that had simply been rewired
 *     to the live vocabulary instead;
 *   - the **live ADR-0095 vocabulary** (`permissions` / `positions` / derived
 *     `posture`), i.e. the exact signals `ApprovalService.isOverrideActor`
 *     reads. These DO resolve on a real request, which is why they are the
 *     shapes the pin is really for: the maintainer's ruling is that the record
 *     lock and the delegation guard have no admin override, not that the
 *     override moved to a better spelling.
 */
const ADMIN_SESSIONS: Array<[string, any]> = [
  ['the retired `roles: [admin]` dialect', { isSystem: false, roles: ['admin'], userId: 'root' }],
  ['an ADR-0095 platform admin (admin_full_access)',
    { isSystem: false, userId: 'root', tenantId: 't1', positions: [], permissions: ['admin_full_access'] }],
  ['an ADR-0095 platform admin (platform_admin position)',
    { isSystem: false, userId: 'root', tenantId: 't1', positions: ['platform_admin'], permissions: [] }],
  ['an ADR-0095 tenant admin (org_admin position)',
    { isSystem: false, userId: 'root', tenantId: 't1', positions: ['org_admin'], permissions: [] }],
  ['an ADR-0095 derived posture (PLATFORM_ADMIN)',
    { isSystem: false, userId: 'root', tenantId: 't1', positions: [], permissions: [], posture: 'PLATFORM_ADMIN' }],
];

/**
 * The signed-in caller, when it is someone other than {@link CTX}'s `u1`.
 * An approval action is recorded against the AUTHENTICATED caller (#3800), so a
 * test that acts as `u9` has to present `u9`'s context — naming them in
 * `actorId` while calling as `u1` is the impersonation the service now refuses.
 */
const asUser = (userId: string) =>
  ({ userId, tenantId: 't1', positions: [], permissions: [] }) as any;

/**
 * Give each of `ids` a `sys_user` row. A reassign target must name an account
 * (#25485), so a test that hands a slot to a user id staffs the directory with
 * it first; the doubles start with an empty `sys_user`.
 */
function staffDirectory(engine: { _tables: Record<string, FakeRow[]> }, ...ids: string[]): void {
  const users = (engine._tables['sys_user'] ??= []);
  for (const id of ids) if (!users.some(u => u.id === id)) users.push({ id });
}

/**
 * Put `rows` into the double's `sys_user`, each replacing any row with its id —
 * the {@link ROUTED_USERS} roster included, so a test that names an account
 * (a display name, an email, a manager) reads the row it wrote.
 */
function putAccounts(engine: { _tables: Record<string, FakeRow[]> }, ...rows: FakeRow[]): void {
  const users = (engine._tables['sys_user'] ??= []);
  for (const row of rows) {
    const at = users.findIndex(u => u.id === row.id);
    if (at >= 0) users.splice(at, 1);
    users.push(row);
  }
}

function nodeConfig(approvers: string[], extra: Record<string, any> = {}) {
  return {
    approvers: approvers.map(v => ({ type: 'user' as const, value: v })),
    behavior: 'first_response' as const,
    lockRecord: true,
    ...extra,
  };
}

function openInput(approvers: string[], extra: Record<string, any> = {}, configExtra: Record<string, any> = {}) {
  return {
    object: 'opportunity',
    recordId: 'opp1',
    runId: 'run_1',
    nodeId: 'approve_step',
    flowName: 'deal_approval',
    config: nodeConfig(approvers, configExtra),
    record: { id: 'opp1', amount: 100 },
    ...extra,
  };
}

describe('ApprovalService (node era)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;
  let n = 0;
  const baseTime = new Date('2026-01-15T10:00:00Z').getTime();

  beforeEach(() => {
    engine = makeFakeEngine();
    n = 0;
    svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(baseTime + (n++) * 1000) },
    });
  });

  // ── openNodeRequest ─────────────────────────────────────────────

  it('openNodeRequest: creates a pending request + submit action with flow correlation', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    expect(req.status).toBe('pending');
    expect(req.process_name).toBe('flow:deal_approval');
    expect(req.flow_run_id).toBe('run_1');
    expect(req.flow_node_id).toBe('approve_step');
    expect(req.pending_approvers).toEqual(['u9']);
    expect(engine._tables['sys_approval_request']).toHaveLength(1);
    expect(engine._tables['sys_approval_action'][0].action).toBe('submit');
  });

  it('openNodeRequest: snapshots the node config on the row', async () => {
    await svc.openNodeRequest(openInput(['u9']), CTX);
    const raw = engine._tables['sys_approval_request'][0];
    expect(JSON.parse(raw.node_config_json)).toMatchObject({ behavior: 'first_response', lockRecord: true });
  });

  // ── record-lock policy on the read row (objectui#2902) ──────────
  //
  // The lock is enforced in `lifecycle-hooks.ts` off `node_config_json`, but
  // the row projection used to drop the flag entirely — so a client could see
  // "a pending request exists" and nothing more, and had to assume every
  // pending node locked the record. Chaining nodes with different policies
  // made that visibly wrong. These pin the flag onto every read path.

  it('lock_record: true when the node locks (the schema default)', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    expect(req.lock_record).toBe(true);
    const [listed] = await svc.listRequests({ object: 'opportunity', recordId: 'opp1' }, SYS);
    expect(listed.lock_record).toBe(true);
    expect((await svc.getRequest(req.id, SYS))!.lock_record).toBe(true);
  });

  it('lock_record: false when the node opts out — the same read the hook honors', async () => {
    const req = await svc.openNodeRequest(openInput(['u9'], {}, { lockRecord: false }), CTX);
    expect(req.lock_record).toBe(false);
    const [listed] = await svc.listRequests({ object: 'opportunity', recordId: 'opp1' }, SYS);
    expect(listed.lock_record).toBe(false);
    expect((await svc.getRequest(req.id, SYS))!.lock_record).toBe(false);
  });

  it('lock_record: an unset lockRecord reads as locked, matching the hook default', async () => {
    // The hook allows the write only on an explicit `=== false`; the flag must
    // default the same way or the UI would offer an edit the server rejects.
    const req = await svc.openNodeRequest(
      { ...openInput(['u9']), config: { approvers: [{ type: 'user' as const, value: 'u9' }], behavior: 'first_response' as const } } as any,
      CTX,
    );
    expect(req.lock_record).toBe(true);
  });

  it('openNodeRequest: deduplicates a pending request per (object, record)', async () => {
    await svc.openNodeRequest(openInput(['u9']), CTX);
    await expect(svc.openNodeRequest(openInput(['u9'], { runId: 'run_2' }), CTX))
      .rejects.toThrow(/DUPLICATE_REQUEST/);
  });

  it('openNodeRequest: requires object, recordId, runId', async () => {
    await expect(svc.openNodeRequest(openInput(['u9'], { object: '' }), CTX)).rejects.toThrow(/VALIDATION_FAILED/);
    await expect(svc.openNodeRequest(openInput(['u9'], { recordId: '' }), CTX)).rejects.toThrow(/VALIDATION_FAILED/);
    await expect(svc.openNodeRequest(openInput(['u9'], { runId: '' }), CTX)).rejects.toThrow(/VALIDATION_FAILED/);
  });

  it('openNodeRequest: mirrors status onto the business record when configured', async () => {
    engine._tables['opportunity'] = [{ id: 'opp1', amount: 100 }];
    await svc.openNodeRequest(openInput(['u9'], {}, { approvalStatusField: 'approval_status' }), CTX);
    expect(engine._tables['opportunity'][0].approval_status).toBe('pending');
  });

  // ── approver expansion: field (live re-read + fan-out, #3447) ────
  //
  // A `field` approver names WHO decides from a record field. It must bind to
  // the record's LIVE value at node entry — an earlier step (or the approver of
  // an earlier step) may have written it after submit — not the trigger snapshot
  // the run froze into `$record`. A multi-select user field fans out into one
  // slot per user.

  const fieldInput = (extra: Record<string, any> = {}) => ({
    ...openInput([]),
    config: {
      approvers: [{ type: 'field' as const, value: 'approvers_dynamic' }],
      behavior: 'unanimous' as const,
      lockRecord: true,
    },
    ...extra,
  });

  it('field approver: resolves against the LIVE record, not the trigger snapshot (#3447)', async () => {
    // The minimal repro: submitted with the routing field empty; a prior step
    // wrote the co-reviewers mid-flow. Resolution must see them.
    engine._tables['opportunity'] = [{ id: 'opp1', amount: 100, approvers_dynamic: ['u2', 'u3'] }];
    const req = await svc.openNodeRequest(
      fieldInput({ record: { id: 'opp1', amount: 100, approvers_dynamic: [] } }), CTX,
    );
    expect(req.pending_approvers.sort()).toEqual(['u2', 'u3']);
  });

  it('field approver: the live value WINS over a stale snapshot value (#3447)', async () => {
    // Snapshot named u1; the record now names u2. u2 decides.
    engine._tables['opportunity'] = [{ id: 'opp1', approvers_dynamic: ['u2'] }];
    const req = await svc.openNodeRequest(
      fieldInput({ record: { id: 'opp1', approvers_dynamic: ['u1'] } }), CTX,
    );
    expect(req.pending_approvers).toEqual(['u2']);
  });

  it('field approver: fans a multi-select user field into one slot per user (#3447)', async () => {
    engine._tables['opportunity'] = [{ id: 'opp1', approvers_dynamic: ['u2', 'u3', 'u4'] }];
    staffDirectory(engine, 'u4'); // a `field` id holds a slot only when an account carries it (#27752)
    const req = await svc.openNodeRequest(fieldInput({ record: { id: 'opp1' } }), CTX);
    expect(req.pending_approvers.sort()).toEqual(['u2', 'u3', 'u4']);
  });

  it('field approver: fans a legacy CSV string field into multiple slots (#3447)', async () => {
    engine._tables['opportunity'] = [{ id: 'opp1', approvers_dynamic: 'u2,u3' }];
    const req = await svc.openNodeRequest(fieldInput({ record: { id: 'opp1' } }), CTX);
    expect(req.pending_approvers.sort()).toEqual(['u2', 'u3']);
  });

  it('field approver: falls back to the trigger snapshot when the record is gone (#3447)', async () => {
    // No `opportunity` row — hard-deleted between submit and node entry. The
    // snapshot still carries a value, so the request opens against it (warn but
    // proceed) rather than wedging the flow.
    staffDirectory(engine, 'u7');
    const req = await svc.openNodeRequest(
      fieldInput({ record: { id: 'opp1', approvers_dynamic: ['u7'] } }), CTX,
    );
    expect(req.pending_approvers).toEqual(['u7']);
  });

  // ── approver expansion: expression (#3447 P2) ───────────────────
  //
  // A CEL expression resolved at node entry over three EXPLICIT roots:
  // `current.*` (live record), `trigger.*` (submit snapshot), `vars.*` (flow
  // variables). `record` / bare fields are rejected before evaluation — the
  // runtime env would resolve them as dyn → null → a silently-empty slate.

  const exprInput = (
    value: string,
    extra: Record<string, any> = {},
    approverExtra: Record<string, any> = {},
    configExtra: Record<string, any> = {},
  ) => ({
    ...openInput([]),
    config: {
      approvers: [{ type: 'expression' as const, value, ...approverExtra }],
      behavior: 'unanimous' as const,
      lockRecord: true,
      ...configExtra,
    },
    ...extra,
  });

  it('expression: current.* reads the LIVE record at node entry (#3447 P2)', async () => {
    engine._tables['opportunity'] = [{ id: 'opp1', approvers_dynamic: ['u2', 'u3'] }];
    const req = await svc.openNodeRequest(
      exprInput('current.approvers_dynamic', { record: { id: 'opp1', approvers_dynamic: [] } }), CTX,
    ) as any;
    expect(req.pending_approvers.sort()).toEqual(['u2', 'u3']);
  });

  it('expression: trigger.* reads the submit-time snapshot, not the live row (#3447 P2)', async () => {
    engine._tables['opportunity'] = [{ id: 'opp1', reviewer: 'new_reviewer' }];
    staffDirectory(engine, 'old_reviewer'); // an `expression` id holds a slot only when an account carries it (#27879)
    const req = await svc.openNodeRequest(
      exprInput('trigger.reviewer', { record: { id: 'opp1', reviewer: 'old_reviewer' } }), CTX,
    ) as any;
    expect(req.pending_approvers).toEqual(['old_reviewer']);
  });

  it('expression: vars.* reads flow variables; a CSV string fans out (#3447 P2)', async () => {
    staffDirectory(engine, 'u6'); // an `expression` id holds a slot only when an account carries it (#27879)
    const req = await svc.openNodeRequest(
      exprInput('vars.approval_lead.next_reviewers', {
        variables: { approval_lead: { next_reviewers: 'u5, u6' } },
      }), CTX,
    ) as any;
    expect(req.pending_approvers.sort()).toEqual(['u5', 'u6']);
  });

  it('expression: an array result fans out into one slot per id (#3447 P2)', async () => {
    staffDirectory(engine, 'u4'); // an `expression` id holds a slot only when an account carries it (#27879)
    const req = await svc.openNodeRequest(
      exprInput('vars.picked', { variables: { picked: ['u2', 'u3', 'u4'] } }), CTX,
    ) as any;
    expect(req.pending_approvers.sort()).toEqual(['u2', 'u3', 'u4']);
  });

  it('expression: OOO delegation applies per resolved user (#3447 P2 / #1322)', async () => {
    engine._tables['sys_approval_delegation'] = [{
      id: 'del1', delegator_id: 'u2', delegate_id: 'u9',
      valid_from: '2026-01-01T00:00:00Z', valid_until: '2026-12-31T00:00:00Z',
      reason: 'leave', organization_id: 't1',
    }];
    const req = await svc.openNodeRequest(
      exprInput('vars.picked', { variables: { picked: ['u2', 'u3'] } }), CTX,
    ) as any;
    expect(req.pending_approvers.sort()).toEqual(['u3', 'u9']);
  });

  it('expression: rejects a `record` root BEFORE evaluation, prescribing current/trigger (#3447 P2)', async () => {
    await expect(svc.openNodeRequest(exprInput('record.approvers_dynamic'), CTX))
      .rejects.toThrow(/VALIDATION_FAILED[\s\S]*`record`[\s\S]*current\.<field>/);
  });

  it('expression: rejects an unknown bare root with the closed-root hint (#3447 P2)', async () => {
    await expect(svc.openNodeRequest(exprInput('approvers_dynamic'), CTX))
      .rejects.toThrow(/VALIDATION_FAILED.*approvers_dynamic.*current\.\*/s);
  });

  it('expression: a non-parsing source fails loudly, not as an empty slate (#3447 P2)', async () => {
    await expect(svc.openNodeRequest(exprInput('current..'), CTX))
      .rejects.toThrow(/VALIDATION_FAILED.*does not parse/s);
  });

  it('expression: a non-id result type (bool) fails loudly (#3447 P2)', async () => {
    const req = svc.openNodeRequest(
      exprInput('current.amount > 100', { record: { id: 'opp1', amount: 500 } }), CTX,
    );
    await expect(req).rejects.toThrow(/EXPRESSION_FAILED.*must yield ids/s);
  });

  it('expression + resolveAs department: expands each returned id through the graph, one per_group group per department (#3447 P2)', async () => {
    engine._tables['sys_business_unit'] = [
      { id: 'd1', active: true, organization_id: 't1' },
      { id: 'd2', active: true, organization_id: 't1' },
    ];
    // #14946: membership rows are stamped (the session write path fills
    // `organization_id`); the member read is now strictly screened to it.
    engine._tables['sys_business_unit_member'] = [
      { id: 'm1', business_unit_id: 'd1', user_id: 'u2', organization_id: 't1' },
      { id: 'm2', business_unit_id: 'd1', user_id: 'u3', organization_id: 't1' },
      { id: 'm3', business_unit_id: 'd2', user_id: 'u4', organization_id: 't1' },
    ];
    const req = await svc.openNodeRequest(
      exprInput('vars.picked_departments', {
        variables: { picked_departments: ['d1', 'd2'] },
      }, { resolveAs: 'department' }, { behavior: 'per_group' }), CTX,
    ) as any;
    expect(req.pending_approvers.sort()).toEqual(['u2', 'u3', 'u4']);
    // Each department forms its own sub-group: one sign-off per department.
    const raw = engine._tables['sys_approval_request'][0];
    const snapshot = JSON.parse(raw.node_config_json);
    expect(snapshot.__approverGroups).toEqual({
      u2: ['#0:d1'], u3: ['#0:d1'], u4: ['#0:d2'],
    });
  });

  it('expression + resolveAs: an unstaffed department keeps a literal slot (#3447 P2)', async () => {
    engine._tables['sys_business_unit'] = [{ id: 'd9', active: true, organization_id: 't1' }];
    const req = await svc.openNodeRequest(
      exprInput('vars.picked', { variables: { picked: ['d9'] } }, { resolveAs: 'department' }), CTX,
    ) as any;
    expect(req.pending_approvers).toEqual(['department:d9']);
  });

  it('expression: __resolvedFrom snapshots the resolution INPUT for audit (#3447 P2)', async () => {
    engine._tables['opportunity'] = [{ id: 'opp1', approvers_dynamic: ['u2'] }];
    await svc.openNodeRequest(exprInput('current.approvers_dynamic', { record: { id: 'opp1' } }), CTX);
    const raw = engine._tables['sys_approval_request'][0];
    const snapshot = JSON.parse(raw.node_config_json);
    expect(snapshot.__resolvedFrom).toEqual({ 'expression#0': ['u2'] });
  });

  it('expression: a MISSING key is a loud error, never a silent empty slate (#3447 P2)', async () => {
    // CEL map access on an absent key throws ("No such key") — deliberate:
    // referencing a variable nobody wrote is a wiring bug, not "no approvers".
    // An EMPTY slate is expressed by a present-but-empty value (next test
    // group); authors guard optional inputs with `has(...)` / `.?` explicitly.
    await expect(svc.openNodeRequest(
      exprInput('vars.never_written', { variables: {} }), CTX,
    )).rejects.toThrow(/EXPRESSION_FAILED.*No such key/s);
  });

  // ── onEmptyApprovers policy (#3447 P2) ──────────────────────────
  //
  // "Empty" = the expression/field RESOLVED (key present) but yielded nobody.
  // A missing key is a loud error instead (test above).

  it("onEmptyApprovers 'fail': an empty slate fails the open loudly", async () => {
    await expect(svc.openNodeRequest(
      exprInput('vars.picked', { variables: { picked: [] } }, {}, { onEmptyApprovers: 'fail' }), CTX,
    )).rejects.toThrow(/NO_APPROVERS/);
    expect(engine._tables['sys_approval_request'] ?? []).toHaveLength(0);
  });

  it("onEmptyApprovers 'auto_approve': no request opens, outcome says autoApproved", async () => {
    const outcome = await svc.openNodeRequest(
      exprInput('vars.picked', { variables: { picked: [] } }, {}, { onEmptyApprovers: 'auto_approve' }), CTX,
    );
    expect(outcome).toEqual({ autoApproved: true, reason: 'empty_approvers' });
    expect(engine._tables['sys_approval_request'] ?? []).toHaveLength(0);
  });

  it("onEmptyApprovers default ('admin_rescue'): the request still opens for admin takeover (#3424)", async () => {
    const req = await svc.openNodeRequest(
      exprInput('vars.picked', { variables: { picked: [] } }), CTX,
    ) as any;
    expect(req.status).toBe('pending');
    expect(req.pending_approvers).toEqual([]);
    expect(engine._tables['sys_approval_request']).toHaveLength(1);
  });

  // ── decision outputs (#3447 P2) ─────────────────────────────────

  it('decision outputs: rejected when the node declares none', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await expect(svc.decideNode(req.id, {
      decision: 'approve', actorId: 'u9', outputs: { next: 'u2' },
    }, SYS)).rejects.toThrow(/VALIDATION_FAILED.*declares no decisionOutputs/s);
  });

  it('decision outputs: rejected when a key is undeclared', async () => {
    const req = await svc.openNodeRequest(
      openInput(['u9'], {}, { decisionOutputs: ['next_reviewers'] }), CTX,
    );
    await expect(svc.decideNode(req.id, {
      decision: 'approve', actorId: 'u9', outputs: { other_key: 1 },
    }, SYS)).rejects.toThrow(/VALIDATION_FAILED.*other_key.*not declared/s);
  });

  it('decision outputs: reserved keys are rejected even when declared', async () => {
    const req = await svc.openNodeRequest(
      openInput(['u9'], {}, { decisionOutputs: ['decision'] }), CTX,
    );
    await expect(svc.decideNode(req.id, {
      decision: 'approve', actorId: 'u9', outputs: { decision: 'spoofed' },
    }, SYS)).rejects.toThrow(/VALIDATION_FAILED.*reserved/s);
  });

  it('decision outputs: typed declarations normalize — whitelist by key, defs surfaced for the UI', async () => {
    const req = await svc.openNodeRequest(
      openInput(['u9'], {}, {
        decisionOutputs: [
          { key: 'next_reviewers', label: 'Next Reviewers', type: 'user', multiple: true },
          'note',
        ],
      }), CTX,
    ) as any;
    // Key list stays the version-skew-safe shape; defs carry the typed form.
    expect(req.decision_outputs).toEqual(['next_reviewers', 'note']);
    expect(req.decision_output_defs).toEqual([
      { key: 'next_reviewers', label: 'Next Reviewers', type: 'user', multiple: true },
      { key: 'note' },
    ]);
    // A typed declaration whitelists exactly like a bare key.
    const out = await svc.decideNode(req.id, {
      decision: 'approve', actorId: 'u9', outputs: { next_reviewers: ['u2', 'u3'] },
    }, SYS);
    expect(out.outputs).toEqual({ next_reviewers: ['u2', 'u3'] });
  });

  it('decision outputs: declared keys surface on the request row as decision_outputs (#3447 P2 UI)', async () => {
    // The decision UI renders one input per declared key — the keys ride the
    // request read (per-request; the static action params can't carry them).
    const req = await svc.openNodeRequest(
      openInput(['u9'], {}, { decisionOutputs: ['next_reviewers', 'note'] }), CTX,
    ) as any;
    expect(req.decision_outputs).toEqual(['next_reviewers', 'note']);
    const listed = await svc.listRequests({ status: 'pending' }, SYS);
    expect((listed[0] as any).decision_outputs).toEqual(['next_reviewers', 'note']);
    // A node declaring none omits the field entirely.
    engine._tables['sys_approval_request'] = [];
    const plain = await svc.openNodeRequest(openInput(['u9']), CTX) as any;
    expect(plain.decision_outputs).toBeUndefined();
  });

  it('decision outputs: accepted keys return from decideNode and snapshot as __decisionOutputs', async () => {
    // A list answer needs `multiple: true` on its declaration: a bare key takes
    // one value since #28658.
    const req = await svc.openNodeRequest(
      openInput(['u9'], {}, { decisionOutputs: [{ key: 'next_reviewers', multiple: true }, 'note'] }), CTX,
    );
    const out = await svc.decideNode(req.id, {
      decision: 'approve', actorId: 'u9', outputs: { next_reviewers: ['u2', 'u3'] },
    }, SYS);
    expect(out.finalized).toBe(true);
    expect(out.outputs).toEqual({ next_reviewers: ['u2', 'u3'] });
    const raw = engine._tables['sys_approval_request'][0];
    expect(JSON.parse(raw.node_config_json).__decisionOutputs).toEqual({ next_reviewers: ['u2', 'u3'] });
  });

  it('decision outputs: co-sign votes accumulate, the finalizing decision hands the merged set over', async () => {
    const req = await svc.openNodeRequest(
      openInput(['u1', 'u2'], {}, { behavior: 'unanimous', decisionOutputs: ['legal_note', 'finance_note'] }), CTX,
    );
    const first = await svc.decideNode(req.id, {
      decision: 'approve', actorId: 'u1', outputs: { legal_note: 'ok' },
    }, SYS);
    expect(first.finalized).toBe(false);
    const second = await svc.decideNode(req.id, {
      decision: 'approve', actorId: 'u2', outputs: { finance_note: 'ok too' },
    }, SYS);
    expect(second.finalized).toBe(true);
    expect(second.outputs).toEqual({ legal_note: 'ok', finance_note: 'ok too' });
  });

  // ── required decision outputs (objectui#2955) ───────────────────
  //
  // `required` is enforced by the RUNTIME (and, since #28658, `type` and
  // `multiple` too — see the block below). Without it the author's only backstop
  // was `onEmptyApprovers`: the approve went through with the key missing, the
  // next node's `expression` approver resolved nobody, and the run stalled for
  // an admin rescue — long after the approver who could have supplied it left.

  const requiredInput = (extra: Record<string, any> = {}) => openInput(['u9'], {}, {
    decisionOutputs: [
      { key: 'parallel_positions', label: 'Co-signing positions', type: 'position', multiple: true, required: true },
      { key: 'note' },
    ],
    ...extra,
  });

  it('required outputs: surfaced on the request row so the UI can block before the round trip', async () => {
    const req = await svc.openNodeRequest(requiredInput(), CTX) as any;
    expect(req.decision_output_defs).toEqual([
      { key: 'parallel_positions', label: 'Co-signing positions', type: 'position', multiple: true, required: true },
      { key: 'note' },
    ]);
  });

  it('required outputs: an approve that omits one is rejected before any write', async () => {
    const req = await svc.openNodeRequest(requiredInput(), CTX);
    await expect(svc.decideNode(req.id, {
      decision: 'approve', actorId: 'u9', outputs: { note: 'looks fine' },
    }, SYS)).rejects.toThrow(/VALIDATION_FAILED.*parallel_positions.*required to approve/s);
    // Atomic: the decision left no audit row (only the open-time submit), and
    // the request is untouched.
    expect((engine._tables['sys_approval_action'] ?? []).map((a: any) => a.action)).toEqual(['submit']);
    expect(engine._tables['sys_approval_request'][0].status).toBe('pending');
  });

  it('required outputs: an approve carrying no outputs at all is rejected too', async () => {
    // The regression that matters — a decision surface that collects nothing
    // (objectui#2955: the record header) used to sail straight through here.
    const req = await svc.openNodeRequest(requiredInput(), CTX);
    await expect(svc.decideNode(req.id, {
      decision: 'approve', actorId: 'u9',
    }, SYS)).rejects.toThrow(/VALIDATION_FAILED.*parallel_positions.*required to approve/s);
  });

  it('required outputs: present-but-blank does not satisfy the requirement', async () => {
    // An untouched widget submits '' or [] — accepting those would hand the
    // downstream expression approver an empty slate, i.e. the exact stall.
    for (const blank of ['', '   ', [], [''], null]) {
      engine._tables['sys_approval_request'] = [];
      engine._tables['sys_approval_action'] = [];
      const req = await svc.openNodeRequest(requiredInput(), CTX);
      await expect(svc.decideNode(req.id, {
        decision: 'approve', actorId: 'u9', outputs: { parallel_positions: blank },
      }, SYS)).rejects.toThrow(/VALIDATION_FAILED.*required to approve/s);
    }
  });

  it('required outputs: a filled approve goes through and hands the value to the flow', async () => {
    // The values are position machine names someone holds: `type: 'position'`
    // is judged at the decision since #28658.
    engine._tables['sys_user_position'] = [
      { id: 'up1', user_id: 'u5', position: 'pos_1', organization_id: 't1' },
      { id: 'up2', user_id: 'u2', position: 'pos_2', organization_id: 't1' },
    ];
    const req = await svc.openNodeRequest(requiredInput(), CTX);
    const out = await svc.decideNode(req.id, {
      decision: 'approve', actorId: 'u9', outputs: { parallel_positions: ['pos_1', 'pos_2'] },
    }, SYS);
    expect(out.finalized).toBe(true);
    expect(out.outputs).toEqual({ parallel_positions: ['pos_1', 'pos_2'] });
  });

  it('required outputs: a REJECT never needs them', async () => {
    // The run leaves down the reject edge, where nothing reads the outputs —
    // demanding routing data to say "no" would trap the rejection.
    const req = await svc.openNodeRequest(requiredInput(), CTX);
    const out = await svc.decideNode(req.id, { decision: 'reject', actorId: 'u9' }, SYS);
    expect(out.finalized).toBe(true);
    expect(out.decision).toBe('reject');
  });

  it('required outputs: an unrelated node is unaffected', async () => {
    // No `required` anywhere → the pre-#2955 behaviour, byte for byte.
    const req = await svc.openNodeRequest(
      openInput(['u9'], {}, { decisionOutputs: ['note'] }), CTX,
    );
    const out = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    expect(out.finalized).toBe(true);
  });

  it('required outputs: every approver of a multi-approver node must supply them', async () => {
    // Enforced per decision, not per node: each approve is a decision that
    // could be the one that resumes the run, and each approver sees the field.
    const req = await svc.openNodeRequest(
      openInput(['u1', 'u2'], {}, {
        behavior: 'unanimous',
        decisionOutputs: [{ key: 'co_signer', type: 'user', required: true }],
      }), CTX,
    );
    // `u7` and `u8` must be accounts: `type: 'user'` is judged at the decision since #28658.
    engine._tables['sys_user'].push({ id: 'u7' }, { id: 'u8' });
    await expect(svc.decideNode(req.id, {
      decision: 'approve', actorId: 'u1',
    }, SYS)).rejects.toThrow(/VALIDATION_FAILED.*co_signer.*required to approve/s);
    const first = await svc.decideNode(req.id, {
      decision: 'approve', actorId: 'u1', outputs: { co_signer: 'u7' },
    }, SYS);
    expect(first.finalized).toBe(false);
    const second = await svc.decideNode(req.id, {
      decision: 'approve', actorId: 'u2', outputs: { co_signer: 'u8' },
    }, SYS);
    expect(second.finalized).toBe(true);
    // Last decision wins the merge — the finalizing approver's pick is what
    // the flow resumes with.
    expect(second.outputs).toEqual({ co_signer: 'u8' });
  });

  // ── typed decision outputs: `type` and `multiple` at the decision (#28658) ──
  //
  // Ruling 6566731522 letter A: a typed output's declared `type` and `multiple`
  // are enforced at the decision. A value the next step cannot use is refused
  // with VALIDATION_FAILED naming `outputs.KEY` (the approvals door answers it
  // 400), before any write: no action row, no snapshot, the request pending.
  // Before this a wrong user id was recorded as an approval, and a stage-2
  // `expression` approver with `onEmptyApprovers: 'fail'` then stranded the run.

  describe('typed decision outputs are judged against their declaration (#28658)', () => {
    const typedInput = (defs: unknown[], extra: Record<string, any> = {}) =>
      openInput(['u9'], {}, { decisionOutputs: defs, ...extra });
    const NEXT_REVIEWERS = { key: 'next_reviewers', type: 'user', multiple: true, required: true };

    /** The refusal wrote nothing: the open's submit row only, the request pending, no output snapshot. */
    const expectNothingRecorded = () => {
      expect((engine._tables['sys_approval_action'] ?? []).map((a: any) => a.action)).toEqual(['submit']);
      const raw = engine._tables['sys_approval_request'][0];
      expect(raw.status).toBe('pending');
      expect(raw.pending_approvers).toBe('u9');
      expect(JSON.parse(raw.node_config_json).__decisionOutputs).toBeUndefined();
    };

    const refusal = async (defs: unknown[], outputs: Record<string, unknown>, decision: 'approve' | 'reject' = 'approve') => {
      const req: any = await svc.openNodeRequest(typedInput(defs), CTX);
      return svc.decideNode(req.id, { decision, actorId: 'u9', outputs }, SYS).then(
        () => { throw new Error('expected a refusal'); },
        (e: any) => String(e?.message ?? e),
      );
    };

    it('user: an id no account carries is refused, naming the output, and nothing is recorded', async () => {
      const msg = await refusal([NEXT_REVIEWERS], { next_reviewers: ['u2', 'usr_does_not_exist'] });
      expect(msg).toMatch(/^VALIDATION_FAILED: /);
      expect(msg).toContain('`outputs.next_reviewers`');
      expect(msg).toContain("'usr_does_not_exist' names no user");
      expectNothingRecorded();
    });

    it('user: a slot address or an email is not a user id', async () => {
      for (const v of ['position:sales_manager', 'alice@example.test']) {
        engine._tables['sys_approval_request'] = [];
        engine._tables['sys_approval_action'] = [];
        const msg = await refusal([NEXT_REVIEWERS], { next_reviewers: [v] });
        expect(msg, v).toContain(`\`outputs.next_reviewers\`: '${v}' is not a user id`);
        expectNothingRecorded();
      }
    });

    it('multiple: true takes a list — a single value is refused', async () => {
      const msg = await refusal([NEXT_REVIEWERS], { next_reviewers: 'u2' });
      expect(msg).toMatch(/^VALIDATION_FAILED: `outputs\.next_reviewers` takes a list of user ids/);
      expectNothingRecorded();
    });

    it('multiple absent takes one value — a list is refused', async () => {
      const msg = await refusal([{ key: 'co_signer', type: 'user' }], { co_signer: ['u2'] });
      expect(msg).toMatch(/^VALIDATION_FAILED: `outputs\.co_signer` takes one user id/);
      expectNothingRecorded();
    });

    it('multiple: false takes one value too', async () => {
      const msg = await refusal([{ key: 'co_signer', type: 'user', multiple: false }], { co_signer: ['u2', 'u3'] });
      expect(msg).toMatch(/`outputs\.co_signer` takes one user id/);
      expectNothingRecorded();
    });

    it('a list holds no entry twice', async () => {
      const msg = await refusal([NEXT_REVIEWERS], { next_reviewers: ['u2', 'u3', 'u2'] });
      expect(msg).toContain("`outputs.next_reviewers` lists 'u2' more than once");
      expectNothingRecorded();
    });

    it('a picker value that is not text is refused', async () => {
      const msg = await refusal([NEXT_REVIEWERS], { next_reviewers: ['u2', 42] });
      expect(msg).toContain('`outputs.next_reviewers` must hold user ids as text');
      expectNothingRecorded();
    });

    it('every mismatched output is named in the one refusal', async () => {
      const msg = await refusal(
        [NEXT_REVIEWERS, { key: 'co_signer', type: 'user' }],
        { next_reviewers: 'u2', co_signer: 'nobody_here' },
      );
      expect(msg).toContain('`outputs.next_reviewers` takes a list');
      expect(msg).toContain("`outputs.co_signer`: 'nobody_here' names no user");
      expectNothingRecorded();
    });

    it('a valid user list is recorded and handed to the flow', async () => {
      const req: any = await svc.openNodeRequest(typedInput([NEXT_REVIEWERS]), CTX);
      const out = await svc.decideNode(req.id, {
        decision: 'approve', actorId: 'u9', outputs: { next_reviewers: ['u2', 'u3'] },
      }, SYS);
      expect(out.finalized).toBe(true);
      expect(out.outputs).toEqual({ next_reviewers: ['u2', 'u3'] });
      expect(engine._tables['sys_approval_request'][0].status).toBe('approved');
    });

    it('position: judged by machine name — a held name passes, a sys_position id is refused', async () => {
      engine._tables['sys_position'] = [{ id: 'pos_7f3a', name: 'sales_manager', active: true }];
      engine._tables['sys_user_position'] = [
        { id: 'up1', user_id: 'u5', position: 'sales_manager', organization_id: 't1' },
      ];
      const defs = [{ key: 'co_sign', type: 'position', multiple: true }];
      const msg = await refusal(defs, { co_sign: ['pos_7f3a'] });
      expect(msg).toContain("`outputs.co_sign`: 'pos_7f3a' is not a position anyone holds in this request's organization");
      expectNothingRecorded();

      engine._tables['sys_approval_request'] = [];
      engine._tables['sys_approval_action'] = [];
      const req: any = await svc.openNodeRequest(typedInput(defs), CTX);
      const out = await svc.decideNode(req.id, {
        decision: 'approve', actorId: 'u9', outputs: { co_sign: ['sales_manager'] },
      }, SYS);
      expect(out.outputs).toEqual({ co_sign: ['sales_manager'] });
    });

    it("position: a name held only in another organization does not resolve in this request's", async () => {
      engine._tables['sys_user_position'] = [
        { id: 'up1', user_id: 'u5', position: 'cfo', organization_id: 't2' },
      ];
      const msg = await refusal([{ key: 'escalate_to', type: 'position' }], { escalate_to: 'cfo' });
      expect(msg).toContain("`outputs.escalate_to`: 'cfo' is not a position anyone holds");
      expectNothingRecorded();
    });

    it('department: an active department of the organization passes; unknown, inactive or foreign ones are refused', async () => {
      engine._tables['sys_business_unit'] = [
        { id: 'd1', active: true, organization_id: 't1' },
        { id: 'd_off', active: false, organization_id: 't1' },
        { id: 'd_t2', active: true, organization_id: 't2' },
      ];
      const defs = [{ key: 'route_to', type: 'department', multiple: true }];
      const msg = await refusal(defs, { route_to: ['d1', 'd_none', 'd_off', 'd_t2'] });
      for (const id of ['d_none', 'd_off', 'd_t2']) {
        expect(msg, id).toContain(`\`outputs.route_to\`: '${id}' names no active department in this request's organization`);
      }
      expect(msg).not.toContain("'d1'");
      expectNothingRecorded();

      engine._tables['sys_approval_request'] = [];
      engine._tables['sys_approval_action'] = [];
      const req: any = await svc.openNodeRequest(typedInput(defs), CTX);
      const out = await svc.decideNode(req.id, {
        decision: 'approve', actorId: 'u9', outputs: { route_to: ['d1'] },
      }, SYS);
      expect(out.outputs).toEqual({ route_to: ['d1'] });
    });

    it("team: a team row passes; an unknown team or another organization's team is refused", async () => {
      engine._tables['sys_team'] = [
        { id: 'tm1', organization_id: 't1' },
        { id: 'tm_t2', organization_id: 't2' },
      ];
      const defs = [{ key: 'reviewers', type: 'team', multiple: true }];
      const msg = await refusal(defs, { reviewers: ['tm1', 'tm_none', 'tm_t2'] });
      expect(msg).toContain("`outputs.reviewers`: 'tm_none' names no team");
      expect(msg).toContain("`outputs.reviewers`: 'tm_t2' is a team of another organization");
      expect(msg).not.toContain("'tm1'");
      expectNothingRecorded();

      engine._tables['sys_approval_request'] = [];
      engine._tables['sys_approval_action'] = [];
      const req: any = await svc.openNodeRequest(typedInput(defs), CTX);
      const out = await svc.decideNode(req.id, {
        decision: 'approve', actorId: 'u9', outputs: { reviewers: ['tm1'] },
      }, SYS);
      expect(out.outputs).toEqual({ reviewers: ['tm1'] });
    });

    it('a REJECT that carries a mismatched output is refused too; a reject with none goes through', async () => {
      const msg = await refusal([NEXT_REVIEWERS], { next_reviewers: ['usr_does_not_exist'] }, 'reject');
      expect(msg).toContain("`outputs.next_reviewers`: 'usr_does_not_exist' names no user");
      expectNothingRecorded();

      engine._tables['sys_approval_request'] = [];
      engine._tables['sys_approval_action'] = [];
      const req: any = await svc.openNodeRequest(typedInput([NEXT_REVIEWERS]), CTX);
      const out = await svc.decideNode(req.id, { decision: 'reject', actorId: 'u9' }, SYS);
      expect(out.finalized).toBe(true);
    });

    it('a mid-tally co-sign vote is judged before it is counted', async () => {
      const req: any = await svc.openNodeRequest(
        openInput(['u1', 'u2'], {}, { behavior: 'unanimous', decisionOutputs: [{ key: 'co_signer', type: 'user' }] }), CTX,
      );
      await expect(svc.decideNode(req.id, {
        decision: 'approve', actorId: 'u1', outputs: { co_signer: 'ghost' },
      }, SYS)).rejects.toThrow(/VALIDATION_FAILED: `outputs\.co_signer`: 'ghost' names no user/);
      expect((engine._tables['sys_approval_action'] ?? []).map((a: any) => a.action)).toEqual(['submit']);
      expect(engine._tables['sys_approval_request'][0].pending_approvers).toBe('u1,u2');
    });

    it('text: free values in the declared shape are accepted, unresolved', async () => {
      const req: any = await svc.openNodeRequest(
        typedInput(['note', { key: 'reason', type: 'text' }, { key: 'tags', type: 'text', multiple: true }]), CTX,
      );
      const outputs = { note: 'looks fine', reason: 7, tags: ['urgent', 'nobody_resolves_this'] };
      const out = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9', outputs }, SYS);
      expect(out.outputs).toEqual(outputs);
    });

    it('text with multiple: true takes a list — a single value is refused', async () => {
      const msg = await refusal([{ key: 'tags', type: 'text', multiple: true }], { tags: 'urgent' });
      expect(msg).toMatch(/^VALIDATION_FAILED: `outputs\.tags` takes a list of values/);
      expectNothingRecorded();
    });

    it('text without multiple takes one value — a list is refused, a bare key included', async () => {
      for (const defs of [[{ key: 'note', type: 'text' }], ['note']]) {
        engine._tables['sys_approval_request'] = [];
        engine._tables['sys_approval_action'] = [];
        const msg = await refusal(defs, { note: ['a', 'b'] });
        expect(msg, JSON.stringify(defs)).toMatch(/^VALIDATION_FAILED: `outputs\.note` takes one value/);
        expectNothingRecorded();
      }
    });

    it('a text list holds no entry twice', async () => {
      const msg = await refusal([{ key: 'tags', type: 'text', multiple: true }], { tags: ['urgent', 'later', 'urgent'] });
      expect(msg).toContain("`outputs.tags` lists 'urgent' more than once");
      expectNothingRecorded();
    });

    it("the Console's decide body passes: a tags list for a list output, one string (comma and all) otherwise", async () => {
      // The shape `decisionOutputParams` + `TagsField` send from both decision
      // surfaces (ui/packages/app-shell): a `multiple: true` free-value output
      // as a trimmed, distinct string list, a single-value one as one string
      // whose comma is literal, a picker list as record ids.
      const defs = [
        NEXT_REVIEWERS,
        { key: 'labels', type: 'text', multiple: true },
        { key: 'watchers', multiple: true },
        'note',
      ];
      const outputs = {
        next_reviewers: ['u2', 'u3'],
        labels: ['alpha', 'beta', 'gamma'],
        watchers: ['ops'],
        note: 'a, b',
      };
      const req: any = await svc.openNodeRequest(typedInput(defs), CTX);
      const out = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9', outputs }, SYS);
      expect(out.finalized).toBe(true);
      expect(out.outputs).toEqual(outputs);
    });

    it('the comma string the Console used to send for a list output is refused', async () => {
      const msg = await refusal([{ key: 'labels', type: 'text', multiple: true }], { labels: 'alpha, beta' });
      expect(msg).toMatch(/^VALIDATION_FAILED: `outputs\.labels` takes a list of values/);
      expectNothingRecorded();
    });

    it('a blank optional picker output is left to `required`, not judged', async () => {
      const req: any = await svc.openNodeRequest(typedInput([{ key: 'co_signer', type: 'user', multiple: true }]), CTX);
      const out = await svc.decideNode(req.id, {
        decision: 'approve', actorId: 'u9', outputs: { co_signer: [] },
      }, SYS);
      expect(out.finalized).toBe(true);
    });
  });

  // ── approver expansion: position (ADR-0090 D3) ──────────────────

  const positionInput = (extra: Record<string, any> = {}) => ({
    ...openInput([]),
    config: {
      approvers: [{ type: 'position' as const, value: 'sales_manager' }],
      behavior: 'first_response' as const,
      lockRecord: true,
    },
    ...extra,
  });

  it('position approver: expands via sys_user_position, org-scoped', async () => {
    engine._tables['sys_user_position'] = [
      { id: 'up1', user_id: 'u5', position: 'sales_manager', organization_id: 't1' },
      { id: 'up2', user_id: 'u6', position: 'sales_manager', organization_id: 't1' },
      { id: 'up3', user_id: 'u7', position: 'sales_manager', organization_id: 't2' }, // other tenant
      { id: 'up4', user_id: 'u8', position: 'cfo', organization_id: 't1' },           // other position
    ];
    const req = await svc.openNodeRequest(positionInput(), CTX);
    expect(req.pending_approvers.sort()).toEqual(['u5', 'u6']);
  });

  it('position approver: unions the sys_member.role transition source (ADR-0057 D4)', async () => {
    engine._tables['sys_user_position'] = [
      { id: 'up1', user_id: 'u5', position: 'sales_manager', organization_id: 't1' },
    ];
    engine._tables['sys_member'] = [
      { id: 'm1', user_id: 'u6', role: 'sales_manager', organization_id: 't1' },
      { id: 'm2', user_id: 'u5', role: 'sales_manager', organization_id: 't1' }, // deduped
    ];
    const req = await svc.openNodeRequest(positionInput(), CTX);
    expect(req.pending_approvers.sort()).toEqual(['u5', 'u6']);
  });

  it('position approver: falls back to a position: literal when nobody holds it', async () => {
    const req = await svc.openNodeRequest(positionInput(), CTX);
    expect(req.pending_approvers).toEqual(['position:sales_manager']);
  });

  // ── the commit 04d03c3a0 carve-out, asserted on THIS side (commit d200b016b) ──
  //
  // Maintainer ruling, 2026-08-15 (commit 04d03c3a0, inheriting #8613), verbatim:
  //
  //   > Access-conferring paths filter deactivated positions; addressing
  //   > paths do not.
  //
  // Approver routing is an ADDRESSING path, so `expandPositionUsers` reads the
  // directory RAW where `PositionGraphService.expandPositionUsers` (sharing,
  // access-conferring) filters. Until these two cases the carve-out was held up
  // on this side by a doc comment alone: `sharing-rule.test.ts`'s
  // `the ADDRESSING primitive stays a RAW directory read` guards the sharing
  // helper, not this one, so "fixing" the apparent oversight here left the whole
  // suite green. The regression it would ship is a step that routes to NOBODY —
  // the expansion comes back short, and when it comes back empty the slot falls
  // through to the `position:sales_manager` literal no user can ever act on, i.e.
  // the permanently stuck request of #3807 / #3424, surfacing a deployment later.
  // Dropping a holder here is fail-OPEN; that is why the lapsed holder stays.

  it('position approver: an EXPIRED sys_user_position row STILL routes (ADR-0091 D2 is not applied here)', async () => {
    // ⛔ The load-bearing negative pin. An ablation that adds the ADR-0091 D2
    // window to `expandPositionUsers` — the `isGrantActive` filter plus the
    // `valid_from`/`valid_until` projection that sharing's `position-graph.ts`
    // carries — turns this red on `u5`.
    //
    // ⚠️ The pin is only worth its line count if the fixture is REALLY expired:
    // an assertion that "the expired holder is still in the slate" degrades into
    // a tautology the moment the seeded row stops carrying a lapsed window, and
    // it degrades SILENTLY (`isGrantActive` reads an absent bound as unbounded,
    // so a window-less row survives any filter and the case passes green with
    // its own subject ablated — measured on a sibling pin, #9085). The window
    // columns below are therefore load-bearing fixture, not decoration, and the
    // two guards under them fail loudly if a later edit dulls the blade.
    const LAPSED_UNTIL = '2025-06-30T00:00:00Z';
    const OPEN_UNTIL = '2099-01-01T00:00:00Z';
    // Past/future of BOTH clocks on purpose — the injected test clock and the
    // wall clock — so the pin does not quietly depend on which one a would-be
    // filter reads (sharing's reads `Date.now()`; this service has a `clock`).
    expect(Date.parse(LAPSED_UNTIL)).toBeLessThan(Math.min(baseTime, Date.now()));
    expect(Date.parse(OPEN_UNTIL)).toBeGreaterThan(Math.max(baseTime, Date.now()));

    engine._tables['sys_user_position'] = [
      // Lapsed over a year before the request opens — a filter WOULD drop this.
      { id: 'up_lapsed', user_id: 'u5', position: 'sales_manager', organization_id: 't1',
        valid_from: '2024-01-01T00:00:00Z', valid_until: LAPSED_UNTIL },
      // The in-window control: proves an ablation's red is the window filter
      // biting, not the fixture failing to seed or the org scope excluding both.
      { id: 'up_current', user_id: 'u6', position: 'sales_manager', organization_id: 't1',
        valid_from: '2024-01-01T00:00:00Z', valid_until: OPEN_UNTIL },
    ];

    const req = await svc.openNodeRequest(positionInput(), CTX);
    // Narrowed off the `autoApproved` discriminant rather than read through the
    // union: the neighbours' bare `req.pending_approvers` is what TEST_DEBT's
    // frozen TS2339 pile is made of, and a new case may not add to a shrink-only
    // ratchet. It reads as an assertion too — an auto-approve outcome here would
    // mean the slate came back EMPTY, which is the failure this case is about.
    if ('autoApproved' in req) throw new Error('expected a pending request, not an auto-approve outcome');
    // `?.slice().sort()` and not the neighbours' in-place `.sort()`: the field is
    // optional on the row, so the bare call is TS18048 under the TEST_DEBT
    // re-measure, and an absent slate then reads as `undefined` here — red, which
    // is the honest verdict — instead of throwing before any assertion runs.
    expect(req.pending_approvers?.slice().sort()).toEqual(['u5', 'u6']);
  });

  it('position approver: the routing read never consults the sys_position catalogue', async () => {
    // Limb 3 of the same ruling. `sys_position.active` is gated on the sharing
    // side at the RULE EVALUATOR's call site (`positionConfersAccess` in
    // `sharing-rule-service.ts`), never inside the graph primitive; the ruling
    // gives this path no counterpart gate, so a deactivated position keeps
    // routing here too.
    //
    // Pinned on the READ and not only on the slate, because the slate alone
    // cannot fail: nothing here queries `sys_position` at all, so a deactivated
    // row is not "kept despite the flag", it is never looked at — and an
    // outcome-only assertion would pass for that reason rather than for the
    // ruled one. Asserting the absent read is what an ablation adding the
    // catalogue lookup + `active` filter turns red.
    engine._tables['sys_position'] = [
      { id: 'pos_sm', name: 'sales_manager', organization_id: 't1', active: false },
    ];
    engine._tables['sys_user_position'] = [
      { id: 'up1', user_id: 'u5', position: 'sales_manager', organization_id: 't1' },
    ];

    const req = await svc.openNodeRequest(positionInput(), CTX);
    if ('autoApproved' in req) throw new Error('expected a pending request, not an auto-approve outcome');
    expect(req.pending_approvers).toEqual(['u5']);
    expect(engine._finds.map(f => f.object)).not.toContain('sys_position');
  });

  // ── approver expansion: org_membership_level + its deprecated `role` alias
  //    (ADR-0090 D3) ────────────────────────────────────────────────────────

  // `recordId` is parameterised: the service rejects a second pending request
  // on the same record, and the alias test deliberately opens two.
  const tierInput = (type: 'org_membership_level' | 'role', recordId = 'opp1') => ({
    ...openInput([]),
    recordId,
    record: { id: recordId, amount: 100 },
    config: {
      approvers: [{ type: type as any, value: 'admin' }],
      behavior: 'first_response' as const,
      lockRecord: true,
    },
  });

  it('org_membership_level approver: expands the better-auth tier, org-scoped', async () => {
    engine._tables['sys_member'] = [
      { id: 'm1', user_id: 'u1', role: 'admin', organization_id: 't1' },
      { id: 'm2', user_id: 'u2', role: 'admin', organization_id: 't1' },
      { id: 'm3', user_id: 'u3', role: 'admin', organization_id: 't2' },  // other tenant
      { id: 'm4', user_id: 'u4', role: 'member', organization_id: 't1' }, // other tier
    ];
    const req = await svc.openNodeRequest(tierInput('org_membership_level'), CTX);
    expect(req.pending_approvers.sort()).toEqual(['u1', 'u2']);
  });

  // `ORG_MEMBERSHIP_LEVELS` is derived from `BUILTIN_MEMBERSHIP_ROLES`, so the
  // ADR-0105 D8 tier is authorable — and the expander routes it like any other
  // tier (the filter carries the value straight to `sys_member.role`).
  it('delegated_admin tier (ADR-0105 D8) expands to its members like any other tier', async () => {
    engine._tables['sys_member'] = [
      { id: 'm1', user_id: 'u1', role: 'delegated_admin', organization_id: 't1' },
      { id: 'm2', user_id: 'u2', role: 'admin', organization_id: 't1' }, // other tier
    ];
    const input = {
      ...tierInput('org_membership_level'),
      config: {
        approvers: [{ type: 'org_membership_level' as any, value: 'delegated_admin' }],
        behavior: 'first_response' as const,
        lockRecord: true,
      },
    };
    const req = await svc.openNodeRequest(input, CTX);
    if ('autoApproved' in req) throw new Error('expected a pending request, not an auto-approve outcome');
    expect(req.pending_approvers).toEqual(['u1']);
  });

  it('deprecated `role` alias resolves IDENTICALLY to org_membership_level', async () => {
    engine._tables['sys_member'] = [
      { id: 'm1', user_id: 'u1', role: 'admin', organization_id: 't1' },
      { id: 'm2', user_id: 'u4', role: 'member', organization_id: 't1' },
    ];
    const canonical = await svc.openNodeRequest(tierInput('org_membership_level', 'opp_canon'), CTX);
    const deprecated = await svc.openNodeRequest(tierInput('role', 'opp_depr'), CTX);
    expect(deprecated.pending_approvers).toEqual(canonical.pending_approvers);
    expect(deprecated.pending_approvers).toEqual(['u1']);
  });

  // The fallback literal is written in the CANONICAL type (ADR-0090 D3): no
  // path writes a `role:` slot, a spelling no reader addresses. A slot a
  // 15.x-era request stored as `role:<v>` stays as stored — nothing rewrites
  // it — and is decided by the privileged override (pinned in the
  // `role:` retirement block below).
  it('deprecated `role` alias falls back to the canonical literal, in the slate and in the index', async () => {
    const req = await svc.openNodeRequest(tierInput('role'), CTX);
    expect(req.pending_approvers).toEqual(['org_membership_level:admin']);
    expect((engine._tables['sys_approval_approver'] ?? []).map(r => r.approver)).toEqual(['org_membership_level:admin']);
  });

  it('org_membership_level falls back to its own canonical literal', async () => {
    const req = await svc.openNodeRequest(tierInput('org_membership_level'), CTX);
    expect(req.pending_approvers).toEqual(['org_membership_level:admin']);
  });

  it("department approver: honors the spec enum value 'department' (not just the business_unit dialect)", async () => {
    engine._tables['sys_business_unit'] = [
      { id: 'bu1', organization_id: 't1', active: true },
      { id: 'bu2', parent_business_unit_id: 'bu1', organization_id: 't1', active: true },
    ];
    engine._tables['sys_business_unit_member'] = [
      { id: 'bm1', business_unit_id: 'bu1', user_id: 'u5', organization_id: 't1' },
      { id: 'bm2', business_unit_id: 'bu2', user_id: 'u6', organization_id: 't1' },
    ];
    const req = await svc.openNodeRequest(positionInput({
      config: {
        approvers: [{ type: 'department' as const, value: 'bu1' }],
        behavior: 'first_response' as const,
        lockRecord: true,
      },
    }), CTX);
    expect(req.pending_approvers.sort()).toEqual(['u5', 'u6']);
  });

  // [ADR-0131 D1/D8] The unit screen is a strict equality. It admitted a NULL
  // organization for seeded units until certification made every unit an
  // organization's (#3807's reason is gone: the ceremony attributes
  // `sys_business_unit`, and a new unit is stamped or refused, D9).
  const departmentInput = (value: string) => positionInput({
    config: {
      approvers: [{ type: 'department' as const, value }],
      behavior: 'first_response' as const,
      lockRecord: true,
    },
  });

  it('department approver: an organization-less unit is no organization’s — it does not resolve (ADR-0131 D8)', async () => {
    engine._tables['sys_business_unit'] = [
      { id: 'bu_seeded', organization_id: null, active: true },
      { id: 'bu_seeded_child', parent_business_unit_id: 'bu_seeded', organization_id: null, active: true },
    ];
    // The membership rows are the request organization's, so a slate could only
    // come from the unit screen admitting the org-less unit — the arm retired.
    engine._tables['sys_business_unit_member'] = [
      { id: 'bm1', business_unit_id: 'bu_seeded', user_id: 'u5', organization_id: 't1' },
      { id: 'bm2', business_unit_id: 'bu_seeded_child', user_id: 'u6', organization_id: 't1' },
    ];
    const req = await svc.openNodeRequest(departmentInput('bu_seeded'), CTX);
    expect(req.pending_approvers).toEqual(['department:bu_seeded']);
  });

  it('department approver: another organization’s unit stays invisible (#3807 keeps the wall)', async () => {
    engine._tables['sys_business_unit'] = [
      { id: 'bu_other', organization_id: 't2', active: true },
      { id: 'bu_other_child', parent_business_unit_id: 'bu_other', organization_id: 't2', active: true },
    ];
    engine._tables['sys_business_unit_member'] = [
      { id: 'bm1', business_unit_id: 'bu_other', user_id: 'intruder' },
      { id: 'bm2', business_unit_id: 'bu_other_child', user_id: 'intruder2' },
    ];
    const req = await svc.openNodeRequest(departmentInput('bu_other'), CTX);
    expect(req.pending_approvers).toEqual(['department:bu_other']);
  });

  it('department approver: the subtree descent does not drag in another org’s child unit', async () => {
    engine._tables['sys_business_unit'] = [
      { id: 'bu_seeded', organization_id: 't1', active: true },
      { id: 'bu_mine', parent_business_unit_id: 'bu_seeded', organization_id: 't1', active: true },
      { id: 'bu_theirs', parent_business_unit_id: 'bu_seeded', organization_id: 't2', active: true },
    ];
    engine._tables['sys_business_unit_member'] = [
      { id: 'bm1', business_unit_id: 'bu_mine', user_id: 'u5', organization_id: 't1' },
      { id: 'bm2', business_unit_id: 'bu_theirs', user_id: 'intruder', organization_id: 't2' },
    ];
    const req = await svc.openNodeRequest(departmentInput('bu_seeded'), CTX);
    expect(req.pending_approvers).toEqual(['u5']);
  });

  it('department approver: an inactive env-wide unit still contributes nobody (#3807)', async () => {
    engine._tables['sys_business_unit'] = [{ id: 'bu_seeded', organization_id: null, active: false }];
    engine._tables['sys_business_unit_member'] = [
      { id: 'bm1', business_unit_id: 'bu_seeded', user_id: 'u5' },
    ];
    const req = await svc.openNodeRequest(departmentInput('bu_seeded'), CTX);
    expect(req.pending_approvers).toEqual(['department:bu_seeded']);
  });

  // ── decideNode ──────────────────────────────────────────────────

  it('decideNode: first_response approve finalizes immediately', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    const out = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    expect(out.finalized).toBe(true);
    expect(out.decision).toBe('approve');
    expect(out.runId).toBe('run_1');
    expect(out.nodeId).toBe('approve_step');
    expect(out.request.status).toBe('approved');
  });

  it('decideNode: reject finalizes as rejected', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    const out = await svc.decideNode(req.id, { decision: 'reject', actorId: 'u9', comment: 'no' }, SYS);
    expect(out.finalized).toBe(true);
    expect(out.request.status).toBe('rejected');
  });

  it('decideNode: unanimous holds until every approver acts', async () => {
    const req = await svc.openNodeRequest(openInput(['u1', 'u2'], {}, { behavior: 'unanimous' }), CTX);
    const first = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u1' }, SYS);
    expect(first.finalized).toBe(false);
    expect(first.request.pending_approvers).toEqual(['u2']);
    const second = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u2' }, SYS);
    expect(second.finalized).toBe(true);
    expect(second.request.status).toBe('approved');
  });

  it('decideNode: blocks a non-approver in a non-system context', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await expect(
      svc.decideNode(req.id, { decision: 'approve', actorId: 'mallory' }, { isSystem: false, positions: [], permissions: [] } as any),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('decideNode: rejects a decision on a non-pending request', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    await expect(svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS)).rejects.toThrow(/INVALID_STATE/);
  });

  it('decideNode: mirrors the terminal status onto the business record', async () => {
    engine._tables['opportunity'] = [{ id: 'opp1', amount: 100 }];
    const req = await svc.openNodeRequest(openInput(['u9'], {}, { approvalStatusField: 'approval_status' }), CTX);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    expect(engine._tables['opportunity'][0].approval_status).toBe('approved');
  });

  // ── decide(): public contract + resume bridge ───────────────────

  it('decide: resumes the owning run down the matching branch on finalize', async () => {
    const resumed: any[] = [];
    svc.attachAutomation({ async resume(runId, signal) { resumed.push({ runId, signal }); } });
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    const out = await svc.decide(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    expect(out.finalized).toBe(true);
    expect(out.resumed).toBe(true);
    expect(out.runId).toBe('run_1');
    expect(resumed).toHaveLength(1);
    expect(resumed[0]).toMatchObject({ runId: 'run_1', signal: { branchLabel: 'approve' } });
  });

  it('decide: does not resume while a unanimous request is still pending', async () => {
    const resumed: any[] = [];
    svc.attachAutomation({ async resume(runId) { resumed.push(runId); } });
    const req = await svc.openNodeRequest(openInput(['u1', 'u2'], {}, { behavior: 'unanimous' }), CTX);
    const out = await svc.decide(req.id, { decision: 'approve', actorId: 'u1' }, SYS);
    expect(out.finalized).toBe(false);
    expect(out.resumed).toBe(false);
    expect(resumed).toHaveLength(0);
  });

  it('decide: finalizes even when no automation is attached (resumed=false)', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    const out = await svc.decide(req.id, { decision: 'reject', actorId: 'u9', comment: 'Over budget.' }, SYS);
    expect(out.finalized).toBe(true);
    expect(out.resumed).toBe(false);
  });

  // ── a reject carries its reason ─────────────────────────────────
  //
  // The `approval_reject` action door's refusal, at the member every human
  // door reaches: the same code, status and sentence, nothing read or written.

  it('decide: refuses a reject whose comment is missing, empty, blank, null or not a string, and leaves the request pending', async () => {
    const resumed: any[] = [];
    svc.attachAutomation({ async resume(runId) { resumed.push(runId); } });
    const req: any = await svc.openNodeRequest(openInput(['u9']), CTX);
    for (const comment of [undefined, '', '   ', null]) {
      const err: any = await svc.decide(req.id, { decision: 'reject', actorId: 'u9', comment } as any, SYS)
        .then(() => undefined, (e) => e);
      expect([err?.status, err?.code], String(comment)).toEqual([400, 'VALIDATION_ERROR']);
      expect(err.message).toBe('Invalid action params: Action param "comment" is required');
    }
    // Not a string is no reason either: the door's `textarea` value shape refuses it.
    for (const [comment, received] of [[0, 'number'], [false, 'boolean'], [[], 'array'], [{}, 'object']] as const) {
      const err: any = await svc.decide(req.id, { decision: 'reject', actorId: 'u9', comment } as any, SYS)
        .then(() => undefined, (e) => e);
      expect([err?.status, err?.code], JSON.stringify(comment)).toEqual([400, 'VALIDATION_ERROR']);
      expect(err.message).toBe(
        `Invalid action params: Action param "comment" (textarea): Invalid input: expected string, received ${received}`,
      );
    }
    const [row] = await engine.find('sys_approval_request', { where: { id: req.id } });
    expect(row.status).toBe('pending');
    expect((engine._tables['sys_approval_action'] ?? []).filter((a: any) => a.request_id === req.id && a.action === 'reject')).toEqual([]);
    expect(resumed).toEqual([]);
  });

  // An approve keeps its comment optional: the resume test above approves with none.
  it('decide: CONTROL — a reject with its reason is recorded with it', async () => {
    const req: any = await svc.openNodeRequest(openInput(['u9']), CTX);
    const out = await svc.decide(req.id, { decision: 'reject', actorId: 'u9', comment: 'Over budget.' }, SYS);
    expect([out.finalized, out.request.status]).toEqual([true, 'rejected']);
    expect((engine._tables['sys_approval_action'] ?? []).find((a: any) => a.request_id === req.id && a.action === 'reject')?.comment)
      .toBe('Over budget.');
  });

  // ── #4420: a REPORTED resume failure is a failure ────────────────
  //
  // The engine answers a lost run with `{ success: false }` rather than by
  // throwing, so every one of these used to come back as `resumed: true`.

  it('decide: refuses before writing anything when the run is already gone', async () => {
    svc.attachAutomation({
      async hasSuspendedRun() { return false; },
      async resume() { return { success: true }; },
    } as any);
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);

    await expect(svc.decide(req.id, { decision: 'approve', actorId: 'u9' }, SYS))
      .rejects.toThrow(/RESUME_TARGET_LOST/);
    const [row] = await engine.find('sys_approval_request', { where: { id: req.id } });
    expect(row.status, 'nothing recorded against a run that cannot advance').toBe('pending');
  });

  it('decide: fails loudly when a resume reports failure without throwing', async () => {
    svc.attachAutomation({
      async resume() { return { success: false, code: 'RUN_NOT_FOUND', error: `No suspended run 'run_1'` }; },
    } as any);
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);

    await expect(svc.decide(req.id, { decision: 'approve', actorId: 'u9' }, SYS))
      .rejects.toThrow(/RESUME_FAILED/);
  });

  it('decide: a resume that returns nothing still counts as success', async () => {
    // The historical shape: an engine (or a test double) that reports nothing
    // is reporting no failure, and must not be read as one.
    svc.attachAutomation({ async resume() { /* returns undefined */ } });
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    const out = await svc.decide(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    expect(out.resumed).toBe(true);
  });

  // ── read API ────────────────────────────────────────────────────

  it('listRequests: filters by approver and status', async () => {
    await svc.openNodeRequest(openInput(['u9']), CTX);
    const pending = await svc.listRequests({ status: 'pending', approverId: 'u9' }, SYS);
    expect(pending).toHaveLength(1);
    const none = await svc.listRequests({ approverId: 'nobody' }, SYS);
    expect(none).toHaveLength(0);
  });

  it('listRequests: approverId accepts a list and matches ANY identity', async () => {
    await svc.openNodeRequest(openInput(['u9']), CTX);
    // None of these identities individually except the last is the approver.
    const hit = await svc.listRequests(
      { status: 'pending', approverId: ['someone-else', 'user@example.com', 'u9'] },
      SYS,
    );
    expect(hit).toHaveLength(1);
    // A list with no matching identity returns nothing.
    const miss = await svc.listRequests({ approverId: ['a', 'b', 'role:viewer'] }, SYS);
    expect(miss).toHaveLength(0);
    // Empty / whitespace-only ids are ignored, not treated as a match-all.
    const ignored = await svc.listRequests({ approverId: ['', '  '] }, SYS);
    expect(ignored).toHaveLength(1);
  });

  it('listActions: returns the audit trail for a request', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    const actions = await svc.listActions(req.id, SYS);
    expect(actions.map(a => a.action)).toEqual(['submit', 'approve']);
  });

  it('getRequest: returns null for an unknown id', async () => {
    expect(await svc.getRequest('nope', SYS)).toBeNull();
  });

  // ── viewer capability (#3310) ───────────────────────────────────
  it('getRequest: viewer.can_act is true for a pending approver, false for the submitter', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX); // submitter u1, approver u9
    const asApprover = await svc.getRequest(req.id, { userId: 'u9', tenantId: 't1' } as any);
    expect(asApprover!.viewer).toEqual({ can_act: true, can_send_back: false, is_submitter: false, can_override: false, can_override_approve: false, reassign_refused_user_id: null, reassign_refused_user_ids: ['u9'], superseded: false, can_recall_as_editor: false });
    const asSubmitter = await svc.getRequest(req.id, { userId: 'u1', tenantId: 't1' } as any);
    expect(asSubmitter!.viewer).toEqual({ can_act: false, can_send_back: false, is_submitter: true, can_override: false, can_override_approve: false, reassign_refused_user_id: null, reassign_refused_user_ids: ['u9'], superseded: false, can_recall_as_editor: false });
    // #3590: a same-tenant stranger participates in nothing, so the request is
    // not readable at all — previously it came back with an all-false viewer
    // block, which meant every authenticated user could read every request.
    expect(await svc.getRequest(req.id, { userId: 'u_stranger', tenantId: 't1' } as any)).toBeNull();
  });

  it('getRequest: viewer.can_act drops to false once the request is finalized', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS); // → approved
    const after = await svc.getRequest(req.id, { userId: 'u9', tenantId: 't1' } as any);
    expect(after!.status).toBe('approved');
    expect(after!.viewer!.can_act).toBe(false);
  });

  it('listRequests: attaches viewer to every row from the caller context', async () => {
    await svc.openNodeRequest(openInput(['u9']), CTX);
    const rows = await svc.listRequests({ status: 'pending' }, { userId: 'u9', tenantId: 't1' } as any);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(r => r.viewer != null)).toBe(true);
    expect(rows[0].viewer!.can_act).toBe(true);
  });

  // ── recall ──────────────────────────────────────────────────────

  it('recall: submitter withdraws a pending request', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    const out = await svc.recall(req.id, { actorId: 'u1', comment: 'changed my mind' }, CTX);
    expect(out.request.status).toBe('recalled');
    expect(out.request.completed_at).toBeTruthy();
    expect(out.request.pending_approvers).toEqual([]);
    const actions = await svc.listActions(req.id, SYS);
    expect(actions.map(a => a.action)).toEqual(['submit', 'recall']);
    expect(actions[1].comment).toBe('changed my mind');
  });

  it('recall: blocks a non-submitter in a non-system context', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await expect(svc.recall(req.id, { actorId: 'u9' }, { positions: [], permissions: [] } as any))
      .rejects.toThrow(/FORBIDDEN/);
  });

  it('recall: rejects a recall on a non-pending request', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    await expect(svc.recall(req.id, { actorId: 'u1' }, SYS)).rejects.toThrow(/INVALID_STATE/);
  });

  it('recall: resumes the owning run down the reject branch with decision=recall', async () => {
    const resumed: any[] = [];
    svc.attachAutomation({ async resume(runId, signal) { resumed.push({ runId, signal }); } });
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    const out = await svc.recall(req.id, { actorId: 'u1' }, CTX);
    expect(out.resumed).toBe(true);
    expect(resumed[0]).toMatchObject({
      runId: 'run_1',
      signal: { branchLabel: 'reject', output: { decision: 'recall' } },
    });
  });

  it('recall: mirrors `recalled` onto the business record when configured', async () => {
    engine._tables['opportunity'] = [{ id: 'opp1', amount: 100 }];
    const req = await svc.openNodeRequest(openInput(['u9'], {}, { approvalStatusField: 'approval_status' }), CTX);
    await svc.recall(req.id, { actorId: 'u1' }, CTX);
    expect(engine._tables['opportunity'][0].approval_status).toBe('recalled');
  });

  // ── inbox display fields ────────────────────────────────────────

  it('rows expose submitted_at as an alias of created_at', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    expect(req.submitted_at).toBeTruthy();
    expect(req.submitted_at).toBe(req.created_at);
    const listed = await svc.listRequests({ status: 'pending' }, SYS);
    expect(listed[0].submitted_at).toBe(listed[0].created_at);
  });

  it('rows carry authored flow/node labels when provided', async () => {
    const req = await svc.openNodeRequest(
      openInput(['u9'], { flowLabel: 'Deal Approval', nodeLabel: 'Manager Review' }), CTX,
    );
    expect(req.process_label).toBe('Deal Approval');
    expect(req.step_label).toBe('Manager Review');
  });

  it('rows fall back to prettified machine names when labels are absent', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    expect(req.process_label).toBe('Deal Approval'); // from `flow:deal_approval`
    expect(req.step_label).toBe('Approve Step');     // from `approve_step`
  });

  // [#24281] The record page's step chip lists `current_step_label`, a declared
  // field of `sys_approval_request`, and the console reads the page's request
  // through this get. So the get serves the step label under that name too,
  // with exactly `step_label`'s value, while `current_step` stays the raw id.
  describe('the get serves the step label as current_step_label, beside step_label', () => {
    /** The id of the request an ordinary open answers (never an auto-outcome here). */
    const openId = async (input: ReturnType<typeof openInput>): Promise<string> =>
      ((await svc.openNodeRequest(input, CTX)) as { id: string }).id;
    const stored = (id: string) => engine._tables['sys_approval_request'].find((r) => r.id === id)!;
    const stepFields = (row: any) => ({
      current_step_label: row?.current_step_label,
      step_label: row?.step_label,
      current_step: row?.current_step,
    });

    it('a labelled row serves its stored label', async () => {
      const id = await openId(openInput(['u9'], { nodeLabel: 'Manager Review' }));
      expect(stored(id).current_step_label).toBe('Manager Review');
      expect(stepFields(await svc.getRequest(id, SYS))).toEqual({
        current_step_label: 'Manager Review', step_label: 'Manager Review', current_step: 'approve_step',
      });
      // The list door builds its rows the same way.
      const [listed] = await svc.listRequests({ status: 'pending' }, SYS);
      expect(stepFields(listed)).toEqual(stepFields(await svc.getRequest(id, SYS)));
    });

    it('a row opened before the column serves the snapshot label, else the humanized machine id', async () => {
      const snap = await openId(openInput(['u9'], { nodeLabel: 'Manager Review' }));
      const bare = await openId(openInput(['u9'], { recordId: 'opp2' }));
      // No stored label: the row the boot backfill has not reached.
      stored(snap).current_step_label = null;
      stored(bare).current_step_label = null;
      expect(stepFields(await svc.getRequest(snap, SYS))).toEqual({
        current_step_label: 'Manager Review', step_label: 'Manager Review', current_step: 'approve_step',
      });
      expect(stepFields(await svc.getRequest(bare, SYS))).toEqual({
        current_step_label: 'Approve Step', step_label: 'Approve Step', current_step: 'approve_step',
      });
    });
  });

  it('listRequests enriches record_title and submitter_name', async () => {
    engine._tables['opportunity'] = [{ id: 'opp1', name: 'Acme Renewal', amount: 100 }];
    putAccounts(engine, { id: 'u1', name: 'Ada Lovelace', email: 'ada@example.com' });
    await svc.openNodeRequest(openInput(['u9']), CTX); // submitter_id = u1 (CTX.userId)
    const rows = await svc.listRequests({ status: 'pending' }, SYS);
    expect(rows[0].record_title).toBe('Acme Renewal');
    expect(rows[0].submitter_name).toBe('Ada Lovelace');
  });

  it('enrichment falls back to the payload snapshot when the record is gone', async () => {
    await svc.openNodeRequest(
      openInput(['u9'], { record: { id: 'opp1', name: 'Snapshot Title', amount: 1 } }), CTX,
    );
    const rows = await svc.listRequests({ status: 'pending' }, SYS);
    expect(rows[0].record_title).toBe('Snapshot Title');
  });

  // [#23157] Every request action is `type: 'api'` against a route that
  // answers its service method's result verbatim, and each of those results
  // carries `request`, the read-back row with its display enrichment. Each
  // action's success copy fills `{{ result.* }}` holes over that answer (the
  // scope `ActionSchema.successMessage` declares, a `template` slot since
  // #24814), so the toast names the request only while the answer carries the
  // title the copy reads.
  describe('each request action\'s success copy, filled from its route\'s answer', () => {
    // [#24814] The parsed object carries the `template` envelope; the copy is its `source`.
    const copyOf = (name: string): string =>
      templateSlotSource(((SysApprovalRequest as any).actions as any[]).find((a) => a.name === name).successMessage)!;
    /** The copy's `{{ result.<path> }}` holes, each filled from the answer; an unresolved path reads as ''. */
    const fill = (copy: string, result: unknown): { text: string; unresolved: string[] } => {
      const unresolved: string[] = [];
      const text = copy.replace(/\{\{\s*result\.([\w.]+)\s*\}\}/g, (_m, path: string) => {
        const v = path.split('.').reduce<any>((acc, k) => (acc == null ? undefined : acc[k]), result);
        if (v == null || String(v) === '') unresolved.push(path);
        return v == null ? '' : String(v);
      });
      return { text, unresolved };
    };
    const named = (action: string, answer: unknown): string => {
      const { text, unresolved } = fill(copyOf(action), answer);
      expect(unresolved, `${action}: every token resolves on the answer`).toEqual([]);
      return text;
    };
    /** The id of the request an ordinary open answers (never an auto-outcome in these cells). */
    const openRequestId = async (...args: Parameters<ApprovalService['openNodeRequest']>): Promise<string> =>
      ((await svc.openNodeRequest(...args)) as { id: string }).id;
    /** A flow whose approval node declares the `revise` out-edge send-back needs (#3823). */
    const REVISE_FLOW = {
      name: 'deal_approval',
      nodes: [
        { id: 'approve_step', type: 'approval' },
        { id: 'wait_revision', type: APPROVAL_REVISE_NODE_TYPE },
      ],
      edges: [{ id: 'e_rev', source: 'approve_step', target: 'wait_revision', label: 'revise' }],
    };

    beforeEach(() => {
      engine._tables['opportunity'] = [{ id: 'opp1', name: 'Acme Renewal', amount: 100 }];
      svc.attachAutomation({
        async resume() { /* resumed */ },
        async cancelRun() { /* handed back */ },
        async getFlow() { return REVISE_FLOW; },
      } as any);
    });

    it('reads the answer: every action\'s copy carries a `{{ result.* }}` hole', () => {
      for (const a of (SysApprovalRequest as any).actions as any[]) {
        expect(templateSlotSource(a.successMessage), `${a.name}.successMessage`).toMatch(/\{\{ result\.[\w.]+ \}\}/);
      }
    });

    it('approve, finalizing: the toast names the record, the way the inbox row\'s inline Approve does', async () => {
      const id = await openRequestId(openInput(['u9']), CTX);
      const out = await svc.decide(id, { decision: 'approve', actorId: 'u9' }, SYS);
      expect(out.finalized).toBe(true);
      expect(named('approval_approve', out)).toBe('Approved "Acme Renewal"');
    });

    it('approve, leaving the step waiting on others: still names the record', async () => {
      const id = await openRequestId(openInput(['u1', 'u2'], {}, { behavior: 'unanimous' }), CTX);
      const out = await svc.decide(id, { decision: 'approve', actorId: 'u1' }, SYS);
      expect(out.finalized).toBe(false);
      expect(named('approval_approve', out)).toBe('Approved "Acme Renewal"');
    });

    it('approve, on a record whose row is gone: named from the payload snapshot, as the inbox names it', async () => {
      engine._tables['opportunity'] = [];
      const id = await openRequestId(openInput(['u9'], { record: { id: 'opp1', name: 'Snapshot Title', amount: 1 } }), CTX);
      const out = await svc.decide(id, { decision: 'approve', actorId: 'u9' }, SYS);
      expect(named('approval_approve', out)).toBe('Approved "Snapshot Title"');
    });

    it('reject: names the record, the way the inbox row\'s inline Reject does', async () => {
      const id = await openRequestId(openInput(['u9']), CTX);
      const out = await svc.decide(id, { decision: 'reject', comment: 'Over budget.', actorId: 'u9' }, SYS);
      expect(out.request.status).toBe('rejected');
      expect(named('approval_reject', out)).toBe('Rejected "Acme Renewal"');
    });

    it('reassign: names the record', async () => {
      const id = await openRequestId(openInput(['u9']), CTX);
      staffDirectory(engine, 'u7');
      const out = await svc.reassign(id, { actorId: 'u9', to: 'u7' }, asUser('u9'));
      expect(named('approval_reassign', out)).toBe('Reassigned "Acme Renewal"');
    });

    it('send back for revision: names the record', async () => {
      const id = await openRequestId(openInput(['u9']), CTX);
      const out = await svc.sendBack(id, { actorId: 'u9', comment: 'split the lines' }, asUser('u9'));
      expect(out.request.status).toBe('returned');
      expect(named('approval_send_back', out)).toBe('Sent "Acme Renewal" back for revision');
    });

    it('request information: names the record', async () => {
      const id = await openRequestId(openInput(['u9']), CTX);
      const out = await svc.requestInfo(id, { actorId: 'u9', comment: 'which cost centre?' }, asUser('u9'));
      expect(named('approval_request_info', out)).toBe('Information requested on "Acme Renewal"');
    });

    it('remind: names the record', async () => {
      const id = await openRequestId(openInput(['u9']), CTX);
      const out = await svc.remind(id, { actorId: 'u1' }, CTX);
      expect(named('approval_remind', out)).toBe('Reminder sent for "Acme Renewal"');
    });

    it('recall: names the record', async () => {
      const id = await openRequestId(openInput(['u9']), CTX);
      const out = await svc.recall(id, { actorId: 'u1' }, CTX);
      expect(out.request.status).toBe('recalled');
      expect(named('approval_recall', out)).toBe('Recalled "Acme Renewal"');
    });

    it('resubmit: names the record', async () => {
      const id = await openRequestId(openInput(['u9']), CTX);
      await svc.sendBack(id, { actorId: 'u9', comment: 'split the lines' }, asUser('u9'));
      const out = await svc.resubmit(id, { actorId: 'u1', comment: 'split' }, CTX);
      expect(named('approval_resubmit', out)).toBe('Resubmitted "Acme Renewal"');
    });

    it('reply: names the record', async () => {
      const id = await openRequestId(openInput(['u9']), CTX);
      const out = await svc.comment(id, { actorId: 'u1', comment: 'attached the receipt' }, CTX);
      expect(named('approval_comment', out)).toBe('Reply posted on "Acme Renewal"');
    });
  });

  it('enrichment resolves lookup foreign keys in the payload to record titles', async () => {
    (engine as any).getSchema = (name: string) =>
      name === 'opportunity'
        ? { label: 'Opportunity', fields: { name: {}, account: { type: 'lookup', reference: 'account' } } }
        : name === 'account' ? { label: 'Account', fields: { name: {} } } : undefined;
    engine._tables['opportunity'] = [{ id: 'opp1', name: 'Acme Renewal', account: 'acc1' }];
    engine._tables['account'] = [{ id: 'acc1', name: 'Acme Corp' }];
    await svc.openNodeRequest(openInput(['u9'], { record: { id: 'opp1', name: 'Acme Renewal', account: 'acc1' } }), CTX);
    const rows = await svc.listRequests({ status: 'pending' }, SYS);
    expect(rows[0].object_label).toBe('Opportunity');
    expect(rows[0].payload_display).toEqual({ account: 'Acme Corp' });
  });

  it('enrichment maps snapshot field keys to the object field labels', async () => {
    (engine as any).getSchema = (name: string) =>
      name === 'opportunity'
        ? {
            label: 'Opportunity',
            fields: {
              id: {}, // no label → excluded from payload_labels
              name: { label: 'Deal Name' },
              amount: { label: 'Deal Amount' },
            },
          }
        : undefined;
    await svc.openNodeRequest(
      openInput(['u9'], { record: { id: 'opp1', name: 'Acme Renewal', amount: 100 } }), CTX,
    );
    const rows = await svc.listRequests({ status: 'pending' }, SYS);
    // Only keys present in the snapshot AND carrying a schema label are mapped;
    // `id` (unlabeled) is dropped.
    expect(rows[0].payload_labels).toEqual({ name: 'Deal Name', amount: 'Deal Amount' });
  });

  it('enrichment maps user-id approvers to display names', async () => {
    putAccounts(engine, { id: 'u9', name: 'Grace Hopper', email: 'grace@example.com' });
    await svc.openNodeRequest(openInput(['u9']), CTX);
    const rows = await svc.listRequests({ status: 'pending' }, SYS);
    expect(rows[0].pending_approver_names).toEqual({ u9: 'Grace Hopper' });
  });

  it('listActions resolves actor display names', async () => {
    putAccounts(engine, 
      { id: 'u1', name: 'Ada Lovelace', email: 'ada@example.com' },
      { id: 'u9', name: 'Grace Hopper', email: 'grace@example.com' },
    );
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    // Decided by u9 THEMSELF: `actor_id` records the person the context
    // vouches for (#21411), and a bare system context vouches for nobody.
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, asUser('u9'));
    const actions = await svc.listActions(req.id, SYS);
    expect(actions.map(a => (a as any).actor_name)).toEqual(['Ada Lovelace', 'Grace Hopper']);
  });

  // ── thread interactions ─────────────────────────────────────────

  it('reassign: hands the slot to a new approver and audits the move on structured fields (#4365)', async () => {
    const req = await svc.openNodeRequest(openInput(['u9', 'u2']), CTX);
    staffDirectory(engine, 'u7');
    const out = await svc.reassign(req.id, { actorId: 'u9', to: 'u7' }, asUser('u9'));
    expect(out.request.pending_approvers).toEqual(['u7', 'u2']);
    const actions = await svc.listActions(req.id, SYS);
    const audit = actions.at(-1)!;
    expect(audit).toMatchObject({ action: 'reassign', actor_id: 'u9', reassign_from: 'u9', reassign_to: 'u7' });
    // No user comment → none invented. The old default baked raw user ids
    // into user-facing text ("u9 → u7").
    expect(audit.comment).toBeUndefined();
  });

  it('reassign: a user comment is stored verbatim alongside the structured fields (#4365)', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    staffDirectory(engine, 'u7');
    await svc.reassign(req.id, { actorId: 'u9', to: 'u7', comment: 'On leave next week' }, asUser('u9'));
    const actions = await svc.listActions(req.id, SYS);
    expect(actions.at(-1)).toMatchObject({
      action: 'reassign', reassign_from: 'u9', reassign_to: 'u7', comment: 'On leave next week',
    });
  });

  it('reassign: listActions resolves the hand-off parties to display names (#4365)', async () => {
    putAccounts(engine, 
      { id: 'u9', name: 'Grace Hopper', email: 'grace@example.com' },
      { id: 'u7', name: 'Ada Lovelace', email: 'ada@example.com' },
    );
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await svc.reassign(req.id, { actorId: 'u9', to: 'u7' }, asUser('u9'));
    const actions = await svc.listActions(req.id, SYS);
    expect(actions.at(-1)).toMatchObject({
      reassign_from_name: 'Grace Hopper', reassign_to_name: 'Ada Lovelace',
    });
  });

  it('reassign: notifies the new approver via messaging', async () => {
    const emitted: any[] = [];
    svc.attachMessaging({ async emit(input) { emitted.push(input); } });
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    // The opening tells its approver first (`approval.requested`, pinned in
    // approval-requested-notification.integration.test.ts); this test reads
    // only what the step under test sends after it.
    expect(emitted.splice(0).map(e => e.topic)).toEqual(['approval.requested']);
    staffDirectory(engine, 'u7');
    await svc.reassign(req.id, { actorId: 'u9', to: 'u7' }, asUser('u9'));
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({ topic: 'approval.reassigned', audience: ['u7'] });
  });

  it('reassign: blocks a non-holder and duplicate targets', async () => {
    const req = await svc.openNodeRequest(openInput(['u9', 'u2']), CTX);
    // No participant, so no reader of the request: answered as for a missing id.
    await expect(svc.reassign(req.id, { actorId: 'intruder', to: 'u7' }, asUser('intruder'))).rejects.toThrow(/^REQUEST_NOT_FOUND: /);
    // A reader who holds no slot — the submitter — is refused by the door's own rule.
    await expect(svc.reassign((req as { id: string }).id, { actorId: 'u1', to: 'u7' }, CTX)).rejects.toThrow(/^FORBIDDEN/);
    await expect(svc.reassign(req.id, { actorId: 'u9', to: 'u2' }, asUser('u9'))).rejects.toThrow(/VALIDATION_FAILED/);
  });

  describe('reassign: an approver hands over only their own slot', () => {
    const PLATFORM_ADMIN_CTX = { userId: 'root', tenantId: 't1', positions: [], permissions: ['admin_full_access'] } as any;
    const openUnanimous = async () => {
      const req = await svc.openNodeRequest(openInput(['u9', 'u2'], {}, { behavior: 'unanimous' }), CTX);
      staffDirectory(engine, 'u7');
      return (req as { id: string }).id;
    };
    const slate = (id: string) => (engine._tables['sys_approval_request'] ?? []).find(r => r.id === id)?.pending_approvers;
    const moves = (id: string) =>
      (engine._tables['sys_approval_action'] ?? []).filter(r => r.request_id === id && r.action === 'reassign');

    it('refuses a slot holder naming another approver\'s slot, and moves nothing', async () => {
      const id = await openUnanimous();
      await expect(svc.reassign(id, { actorId: 'u9', from: 'u2', to: 'u7' }, asUser('u9')))
        .rejects.toThrow(/^FORBIDDEN: actor 'u9' may move only a slot it holds/);
      expect(slate(id)).toBe('u9,u2');
      expect(moves(id)).toEqual([]);
    });

    it('CONTROL: the same holder naming their own slot moves it', async () => {
      const id = await openUnanimous();
      const out = await svc.reassign(id, { actorId: 'u9', from: 'u9', to: 'u7' }, asUser('u9'));
      expect(out.request.pending_approvers).toEqual(['u7', 'u2']);
      expect(moves(id)).toHaveLength(1);
    });

    it('the administrator override still moves another approver\'s slot', async () => {
      const id = await openUnanimous();
      const out = await svc.reassign(id, { actorId: 'root', from: 'u2', to: 'u7' }, PLATFORM_ADMIN_CTX);
      expect(out.request.pending_approvers).toEqual(['u9', 'u7']);
    });

    describe('a position slot', () => {
      const FIN = { userId: 'u_fin', tenantId: 't1', positions: ['finance'], permissions: [] } as any;
      const openOnPosition = async () => {
        const req = await svc.openNodeRequest(openInput(['u2'], {}, {
          approvers: [{ type: 'position' as const, value: 'finance' }, { type: 'user' as const, value: 'u2' }],
          behavior: 'unanimous',
        }), CTX);
        staffDirectory(engine, 'u7');
        const id = (req as { id: string }).id;
        expect(slate(id), 'precondition: the slate holds the position slot and a user slot').toBe('position:finance,u2');
        return id;
      };

      it('its holder moves it', async () => {
        const id = await openOnPosition();
        const out = await svc.reassign(id, { actorId: 'u_fin', from: 'position:finance', to: 'u7' }, FIN);
        expect(out.request.pending_approvers).toEqual(['u7', 'u2']);
        expect(moves(id)).toHaveLength(1);
      });

      it('its holder cannot move another approver\'s slot, and nothing moves', async () => {
        const id = await openOnPosition();
        await expect(svc.reassign(id, { actorId: 'u_fin', from: 'u2', to: 'u7' }, FIN))
          .rejects.toThrow(/^FORBIDDEN: actor 'u_fin' may move only a slot it holds/);
        expect(slate(id)).toBe('position:finance,u2');
        expect(moves(id)).toEqual([]);
      });
    });

    it('the system still moves another approver\'s slot', async () => {
      const id = await openUnanimous();
      const out = await svc.reassign(id, { actorId: 'system', from: 'u2', to: 'u7' }, SYS);
      expect(out.request.pending_approvers).toEqual(['u9', 'u7']);
    });
  });

  // ── reassign target resolution (#25485) ─────────────────────────
  //
  // A `to` that resolves to no one used to be written onto the slate, so the
  // request waited on nobody until an override actor moved it again. Each
  // refusal pins all three halves: the named VALIDATION_FAILED, the slate and
  // its index unchanged, and no audit row or notice for a move that did not
  // happen. Each preservation pin reads what the slate actually became.
  describe('reassign target resolution (#25485)', () => {
    const PLATFORM_ADMIN_CTX = { userId: 'root', tenantId: 't1', positions: [], permissions: ['admin_full_access'] } as any;
    let emitted: any[];

    beforeEach(() => {
      emitted = [];
      svc.attachMessaging({ async emit(input) { emitted.push(input); } });
    });

    /** Open on `slate` and hand back the request id, with the opening's notices cleared. */
    async function openOn(slate: string[]): Promise<string> {
      const { id } = (await svc.openNodeRequest(openInput(slate), CTX)) as { id: string };
      // The request takes the acting context's organization here (no schema on
      // the double), and every screen below is judged against it.
      expect(engine._tables['sys_approval_request'].find(r => r.id === id)?.organization_id).toBe('t1');
      emitted.splice(0);
      return id;
    }

    async function expectRefusedUnchanged(id: string, move: Promise<unknown>, message: RegExp, slate: string[]) {
      await expect(move).rejects.toThrow(message);
      const row = engine._tables['sys_approval_request'].find(r => r.id === id)!;
      expect(row.pending_approvers).toBe(slate.join(','));
      const indexed = (engine._tables['sys_approval_approver'] ?? []).filter(r => r.request_id === id);
      expect(indexed.map(r => r.approver).sort()).toEqual([...slate].sort());
      const moves = (engine._tables['sys_approval_action'] ?? []).filter(r => r.request_id === id && r.action === 'reassign');
      expect(moves).toEqual([]);
      expect(emitted.filter(e => e.topic === 'approval.reassigned')).toEqual([]);
    }

    it('refuses a user id no account carries, as the slot holder and as a platform admin (the card\'s two measurements)', async () => {
      const id = await openOn(['u9']);
      await expectRefusedUnchanged(
        id, svc.reassign(id, { actorId: 'u9', to: 'nobody-at-all' }, asUser('u9')),
        /^VALIDATION_FAILED: cannot reassign to 'nobody-at-all' — it names no user in this request's organization\./, ['u9'],
      );
      await expectRefusedUnchanged(
        id, svc.reassign(id, { actorId: 'root', to: 'usr_does_not_exist', from: 'u9' }, PLATFORM_ADMIN_CTX),
        /^VALIDATION_FAILED: cannot reassign to 'usr_does_not_exist' — /, ['u9'],
      );
    });

    it('refuses the admin rescue onto an unresolvable target too: the override does not exempt the new slot', async () => {
      const id = await openOn(['position:ghost']);
      await expectRefusedUnchanged(
        id, svc.reassign(id, { actorId: 'root', to: 'usr_does_not_exist' }, PLATFORM_ADMIN_CTX),
        /^VALIDATION_FAILED: cannot reassign to 'usr_does_not_exist' — /, ['position:ghost'],
      );
    });

    it('refuses an email no account carries', async () => {
      putAccounts(engine, { id: 'u7', email: 'ada@example.com' });
      const id = await openOn(['u9']);
      await expectRefusedUnchanged(
        id, svc.reassign(id, { actorId: 'u9', to: 'grace@example.com' }, asUser('u9')),
        /^VALIDATION_FAILED: cannot reassign to 'grace@example.com' — it names no user/, ['u9'],
      );
    });

    it('refuses a user who is provably a member of other organizations only, in the same words as a missing user', async () => {
      putAccounts(engine, { id: 'u_other' });
      engine._tables['sys_member'] = [
        { id: 'm1', user_id: 'u_other', organization_id: 't2' }, { id: 'm2', user_id: 'u9', organization_id: 't1' },
      ];
      const id = await openOn(['u9']);
      const missing = await svc.reassign(id, { actorId: 'u9', to: 'u_missing' }, asUser('u9')).catch((e: Error) => e.message);
      const elsewhere = await svc.reassign(id, { actorId: 'u9', to: 'u_other' }, asUser('u9')).catch((e: Error) => e.message);
      // One text for both, so the answer is not a probe of other tenants' directories.
      expect(elsewhere).toBe(String(missing).replace('u_missing', 'u_other'));
      await expectRefusedUnchanged(
        id, svc.reassign(id, { actorId: 'u9', to: 'u_other' }, asUser('u9')),
        /^VALIDATION_FAILED: cannot reassign to 'u_other' — it names no user in this request's organization\./, ['u9'],
      );
    });

    it('refuses a position no one holds in the request\'s organization, a holder in another one included', async () => {
      engine._tables['sys_user_position'] = [{ id: 'up1', user_id: 'u_far', position: 'finance', organization_id: 't2' }];
      const id = await openOn(['u9']);
      await expectRefusedUnchanged(
        id, svc.reassign(id, { actorId: 'u9', to: 'position:finance' }, asUser('u9')),
        /^VALIDATION_FAILED: cannot reassign to 'position:finance' — no one holds position 'finance' in this request's organization\./,
        ['u9'],
      );
    });

    it('refuses every other type:value literal: no actor takes a team, department or membership-tier address', async () => {
      engine._tables['sys_team'] = [{ id: 'ops', organization_id: 't1' }];
      const id = await openOn(['u9']);
      for (const literal of ['team:ops', 'department:sales', 'org_membership_level:admin', 'role:sales_manager']) {
        await expectRefusedUnchanged(
          id, svc.reassign(id, { actorId: 'u9', to: literal }, asUser('u9')),
          new RegExp(`^VALIDATION_FAILED: cannot reassign to '${literal}' — it is a slot literal no approver acts under`),
          ['u9'],
        );
      }
    });

    it('a caller who may not move the slot is refused FORBIDDEN before the target is resolved: no directory answer leaks', async () => {
      const id = await openOn(['u9']);
      const targetLookups = (from: number) => engine._finds.slice(from)
        .filter(f => JSON.stringify(f.options?.where ?? f.options?.filter ?? {}).includes('nobody-at-all'));
      // A reader of the request who holds no slot — the submitter.
      let reads = engine._finds.length;
      await expect(svc.reassign(id, { actorId: 'u1', to: 'nobody-at-all' }, CTX))
        .rejects.toThrow(/^FORBIDDEN:/);
      // The caller's OWN account is read (its email is an acting address);
      // the target is never looked up.
      expect(targetLookups(reads)).toEqual([]);
      // A caller who cannot read the request is answered as for a missing id,
      // and the target is not looked up for them either.
      reads = engine._finds.length;
      await expect(svc.reassign(id, { actorId: 'intruder', to: 'nobody-at-all' }, asUser('intruder')))
        .rejects.toThrow(/^REQUEST_NOT_FOUND:/);
      expect(targetLookups(reads)).toEqual([]);
    });

    it('moves the slot to a user id of a member here, and where the deployment keeps no memberships to any account', async () => {
      putAccounts(engine, { id: 'u7' }, { id: 'u8' });
      const id = await openOn(['u9', 'u2']);
      engine._tables['sys_member'] = [{ id: 'm1', user_id: 'u7', organization_id: 't1' }, { id: 'm2', user_id: 'u7', organization_id: 't2' }];
      await expectRefusedUnchanged(
        id, svc.reassign(id, { actorId: 'u2', to: 'u8' }, asUser('u2')),
        /^VALIDATION_FAILED: cannot reassign to 'u8' — it names no user in this request's organization\./, ['u9', 'u2'],
      );
      const first = await svc.reassign(id, { actorId: 'u9', to: 'u7' }, asUser('u9'));
      expect(first.request.pending_approvers).toEqual(['u7', 'u2']);
      engine._tables['sys_member'] = [];
      const second = await svc.reassign(id, { actorId: 'u2', to: 'u8' }, asUser('u2'));
      expect(second.request.pending_approvers).toEqual(['u7', 'u8']);
      expect(emitted.filter(e => e.topic === 'approval.reassigned').map(e => e.audience)).toEqual([['u7'], ['u8']]);
    });

    it('moves the slot to an email an account carries, in the spelling the account stores', async () => {
      putAccounts(engine, { id: 'u7', email: 'ada@example.com' });
      const id = await openOn(['u9']);
      const out = await svc.reassign(id, { actorId: 'u9', to: 'ada@example.com' }, asUser('u9'));
      expect(out.request.pending_approvers).toEqual(['ada@example.com']);
    });

    it('moves the slot to a position someone holds here, and its holder then takes it', async () => {
      engine._tables['sys_user_position'] = [{ id: 'up1', user_id: 'u_fin', position: 'finance', organization_id: 't1' }];
      const id = await openOn(['u9']);
      const out = await svc.reassign(id, { actorId: 'u9', to: 'position:finance' }, asUser('u9'));
      expect(out.request.pending_approvers).toEqual(['position:finance']);
      const decided = await svc.decideNode(id, { decision: 'approve' } as any,
        { userId: 'u_fin', tenantId: 't1', positions: ['finance'], permissions: [] } as any);
      expect(decided.request.status).toBe('approved');
    });
  });

  it('remind: notifies pending approvers, audits, and throttles repeats', async () => {
    const emitted: any[] = [];
    svc.attachMessaging({ async emit(input) { emitted.push(input); } });
    const req = await svc.openNodeRequest(openInput(['u9', 'u2']), CTX);
    const out = await svc.remind(req.id, { actorId: 'u1' }, CTX); // u1 = submitter (CTX.userId)
    expect(out.notified).toBe(2);
    // ADR-0043: per-approver fan-out so each reminder carries personal links.
    const reminders = emitted.filter(e => e.topic === 'approval.reminder');
    expect(reminders.map(r => r.audience)).toEqual([['u9'], ['u2']]);
    const actions = await svc.listActions(req.id, SYS);
    expect(actions.at(-1)?.action).toBe('remind');
    // The fake clock steps 1s per call — well inside the 4h cool-down.
    await expect(svc.remind(req.id, { actorId: 'u1' }, CTX)).rejects.toThrow(/THROTTLED/);
  });

  it('remind: cool-down measures from the NEWEST reminder, not the first', async () => {
    // Regression: the throttle query sorted with the non-canonical
    // `direction: 'desc'` key, which SortNode strips — so it sorted asc and
    // compared against the FIRST reminder ever sent. Once 4h passed after
    // reminder #1, every later remind() sailed through unthrottled.
    let nowMs = baseTime;
    const localSvc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(nowMs += 1000) },
    });
    const req = await localSvc.openNodeRequest(openInput(['u9']), CTX);
    await localSvc.remind(req.id, { actorId: 'u1' }, CTX);
    // Jump past the cool-down: a second reminder is legitimately allowed.
    nowMs += REMIND_COOLDOWN_MS;
    await localSvc.remind(req.id, { actorId: 'u1' }, CTX);
    // Immediately after reminder #2 the throttle must bite again — with the
    // wrong sort key it compared against reminder #1 (now >4h old) and let
    // unlimited reminders through.
    await expect(localSvc.remind(req.id, { actorId: 'u1' }, CTX)).rejects.toThrow(/THROTTLED/);
  });

  // The throttle refusal names the wait in the submitter's language: the
  // thrown error's `userMessage` (the REST door carries it to the wire), the
  // `message` keeping its English. The wait is counted from the newest
  // reminder and the cool-down the throttle tests, rounded up to a minute.
  it('remind: the throttle refusal carries the wait in the reader\'s language as its userMessage', async () => {
    const i18n = createMemoryI18n();
    for (const [locale, data] of Object.entries(ApprovalsTranslations)) {
      i18n.loadTranslations(locale, data as Record<string, unknown>);
    }
    let nowMs = baseTime;
    const localSvc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(nowMs) },
      i18nServiceSource: () => i18n,
    });
    const refusalOf = (requestId: string, context: any): Promise<any> =>
      localSvc.remind(requestId, { actorId: 'u1' }, context).then(
        () => { throw new Error('expected a refusal'); }, (err) => err);
    const req = (await localSvc.openNodeRequest(openInput(['u9']), CTX)) as { id: string };
    await localSvc.remind(req.id, { actorId: 'u1' }, CTX);

    // 55 min 30 s after the reminder: 3 h 4 min 30 s left, read as 3 h 5 min.
    nowMs += 55 * 60_000 + 30_000;
    const zh = await refusalOf(req.id, { ...CTX, locale: 'zh-CN' });
    expect(zh.message).toBe('THROTTLED: a reminder was already sent recently');
    expect(zh.userMessage).toBe('此请求刚刚已发送过催办。3 小时 5 分钟后可再次催办。');
    // The console sends its language tag, which the bundle answers too.
    expect((await refusalOf(req.id, { ...CTX, locale: 'zh-Hans' })).userMessage)
      .toBe('此请求刚刚已发送过催办。3 小时 5 分钟后可再次催办。');
    // CONTROL: an English reader, and a caller who asked in no language.
    const english = 'A reminder for this request was already sent recently. You can send the next one in 3 h 5 min.';
    expect((await refusalOf(req.id, { ...CTX, locale: 'en' })).userMessage).toBe(english);
    expect((await refusalOf(req.id, CTX)).userMessage).toBe(english);

    // On the hour, and under one: whole hours, then minutes alone.
    nowMs = baseTime + REMIND_COOLDOWN_MS - 2 * 60 * 60_000;
    expect((await refusalOf(req.id, CTX)).userMessage)
      .toBe('A reminder for this request was already sent recently. You can send the next one in 2 h.');
    nowMs = baseTime + REMIND_COOLDOWN_MS - 1;
    expect((await refusalOf(req.id, { ...CTX, locale: 'zh-CN' })).userMessage)
      .toBe('此请求刚刚已发送过催办。1 分钟后可再次催办。');
    // The cool-down over, the reminder goes out.
    nowMs = baseTime + REMIND_COOLDOWN_MS;
    await expect(localSvc.remind(req.id, { actorId: 'u1' }, CTX)).resolves.toMatchObject({ request: { id: req.id } });
  });

  it('remind: only the submitter may nudge', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await expect(svc.remind(req.id, { actorId: 'u9' }, { positions: [], permissions: [] } as any))
      .rejects.toThrow(/FORBIDDEN/);
  });

  it('requestInfo: keeps the request pending and notifies the submitter', async () => {
    const emitted: any[] = [];
    svc.attachMessaging({ async emit(input) { emitted.push(input); } });
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    // The opening tells its approver first (`approval.requested`, pinned in
    // approval-requested-notification.integration.test.ts); this test reads
    // only what the step under test sends after it.
    expect(emitted.splice(0).map(e => e.topic)).toEqual(['approval.requested']);
    const out = await svc.requestInfo(req.id, { actorId: 'u9', comment: 'Need the Q3 numbers' }, asUser('u9'));
    expect(out.request.status).toBe('pending');
    expect(out.request.pending_approvers).toEqual(['u9']);
    expect(emitted[0]).toMatchObject({ topic: 'approval.request_info', audience: ['u1'] });
    const actions = await svc.listActions(req.id, SYS);
    expect(actions.at(-1)).toMatchObject({ action: 'request_info', comment: 'Need the Q3 numbers' });
  });

  it('comment: submitter and approver may reply; outsiders may not', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await svc.comment(req.id, { actorId: 'u1', comment: 'Numbers attached.' }, CTX);
    await svc.comment(req.id, { actorId: 'u9', comment: 'Thanks, reviewing.' }, asUser('u9'));
    // An outsider does not read the request: answered as for a missing id.
    await expect(svc.comment(req.id, { actorId: 'outsider', comment: 'hi' }, asUser('outsider')))
      .rejects.toThrow(/^REQUEST_NOT_FOUND: /);
    const actions = await svc.listActions(req.id, SYS);
    expect(actions.filter(a => a.action === 'comment')).toHaveLength(2);
  });

  // ── actionable links (ADR-0043) ─────────────────────────────────

  it('issueActionTokens: stores hashes only and binds approver + action', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    const tokens = await svc.issueActionTokens(req.id, 'u9');
    expect(tokens.approve).not.toBe(tokens.reject);
    const rows = engine._tables['sys_approval_token'];
    expect(rows).toHaveLength(2);
    expect(rows.every(r => r.token_hash.length === 64)).toBe(true); // sha256 hex, never the raw token
    expect(rows.every(r => !JSON.stringify(r).includes(tokens.approve))).toBe(true);
    await expect(svc.issueActionTokens(req.id, 'stranger')).rejects.toThrow(/FORBIDDEN/);
  });

  it('redeem: approves as the bound approver and burns the token (single-use)', async () => {
    const resumed: any[] = [];
    svc.attachAutomation({ async resume(runId, signal) { resumed.push({ runId, signal }); } });
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    const { approve } = await svc.issueActionTokens(req.id, 'u9');
    const out = await svc.redeemActionToken(approve);
    expect(out).toMatchObject({ ok: true, action: 'approve', approverId: 'u9' });
    expect((out as any).request.status).toBe('approved');
    expect(resumed[0]?.signal?.branchLabel).toBe('approve');
    const acts = await svc.listActions(req.id, SYS);
    expect(acts.at(-1)).toMatchObject({ action: 'approve', actor_id: 'u9', comment: 'Via action link' });
    // replay
    expect(await svc.redeemActionToken(approve)).toMatchObject({ ok: false, reason: 'consumed' });
  });

  it('[ruling 6271152775] redeem: the decision names the person in the request\'s organization, with no permission arrays beside them', async () => {
    // A `runAs:'user'` consumer keeps carried arrays verbatim, so empty ones
    // would leave it on the member baseline instead of the person's own grants.
    svc.attachAutomation({ async resume() { /* noop */ } });
    const { id: reqId } = (await svc.openNodeRequest(openInput(['u9']), CTX)) as { id: string };
    const { approve } = await svc.issueActionTokens(reqId, 'u9');
    const decide = vi.spyOn(svc, 'decide');
    expect(await svc.redeemActionToken(approve)).toMatchObject({ ok: true, action: 'approve' });
    expect(decide).toHaveBeenCalledTimes(1);
    // And the request's organization, so that consumer resolves the person in it.
    expect(engine._tables['sys_approval_request'].find((r: any) => r.id === reqId)?.organization_id).toBe('t1');
    expect(decide.mock.calls[0][2]).toEqual({ isSystem: true, userId: 'u9', tenantId: 't1', [APPROVAL_DECIDER_CREDENTIAL]: 'action_link' });
  });

  it('[ADR-0165 D6] redeem: the link tells the service its decision was admitted by an action link, and the resume names it beside the decider', async () => {
    const resumed: any[] = [];
    svc.attachAutomation({ async resume(runId, signal) { resumed.push({ runId, signal }); } });
    const req: any = await svc.openNodeRequest(openInput(['u9']), CTX);
    const { approve } = await svc.issueActionTokens(req.id, 'u9');
    expect(await svc.redeemActionToken(approve)).toMatchObject({ ok: true });
    expect(resumed[0]?.signal).toMatchObject({ resumedBy: 'u9', deciderCredential: 'action_link' });
  });

  it('redeem: a reject records the reason typed on the confirm page as its comment', async () => {
    const resumed: any[] = [];
    svc.attachAutomation({ async resume(runId, signal) { resumed.push({ runId, signal }); } });
    const { id: reqId } = (await svc.openNodeRequest(openInput(['u9']), CTX)) as { id: string };
    const { reject } = await svc.issueActionTokens(reqId, 'u9');
    const out = await svc.redeemActionToken(reject, { comment: 'Over budget for this quarter.' });
    expect(out).toMatchObject({ ok: true, action: 'reject', approverId: 'u9' });
    expect((out as any).request.status).toBe('rejected');
    expect(resumed[0]?.signal?.branchLabel).toBe('reject');
    const acts = await svc.listActions(reqId, SYS);
    expect(acts.at(-1)).toMatchObject({ action: 'reject', actor_id: 'u9', comment: 'Over budget for this quarter.' });
    expect(acts.some(a => a.comment === 'Via action link')).toBe(false);
  });

  it('redeem: a reject with no reason is refused before the token is consumed — nothing decided, the link stays live', async () => {
    const { id: reqId } = (await svc.openNodeRequest(openInput(['u9']), CTX)) as { id: string };
    const { reject } = await svc.issueActionTokens(reqId, 'u9');
    for (const input of [undefined, {}, { comment: '' }, { comment: '   \n\t ' }, { comment: 42 }, { comment: ['why'] }]) {
      const out = await svc.redeemActionToken(reject, input as any);
      expect(out, JSON.stringify(input)).toMatchObject({ ok: false, reason: 'reason_required', action: 'reject', approverId: 'u9' });
      expect((out as any).request.id).toBe(reqId);
    }
    expect(engine._tables['sys_approval_token'].every(r => r.consumed_at == null)).toBe(true);
    expect((await svc.getRequest(reqId, SYS))?.status).toBe('pending');
    expect((await svc.listActions(reqId, SYS)).filter(a => a.action === 'reject')).toEqual([]);
    // Still live: the same link decides once a reason comes with it.
    expect(await svc.redeemActionToken(reject, { comment: 'Missing receipts.' })).toMatchObject({ ok: true, action: 'reject' });
  });

  it('redeem: an approve reads no reason and keeps its fixed comment', async () => {
    const { id: reqId } = (await svc.openNodeRequest(openInput(['u9']), CTX)) as { id: string };
    const { approve } = await svc.issueActionTokens(reqId, 'u9');
    expect(await svc.redeemActionToken(approve, { comment: 'typed anyway' })).toMatchObject({ ok: true, action: 'approve' });
    expect((await svc.listActions(reqId, SYS)).at(-1)).toMatchObject({ action: 'approve', comment: 'Via action link' });
  });

  it('peek: validates without consuming (GET never mutates)', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    const { reject } = await svc.issueActionTokens(req.id, 'u9');
    expect(await svc.peekActionToken(reject)).toMatchObject({ ok: true, action: 'reject' });
    expect(await svc.peekActionToken(reject)).toMatchObject({ ok: true }); // still live
    const fresh = await svc.getRequest(req.id, SYS);
    expect(fresh?.status).toBe('pending');
  });

  it('redeem: dead tokens — invalid, expired, decided request, reassigned slot', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    expect(await svc.redeemActionToken('garbage')).toMatchObject({ ok: false, reason: 'invalid' });

    const short = await svc.issueActionTokens(req.id, 'u9', { ttlMs: 1 });
    // fake clock advances 1s per call — far beyond a 1ms TTL
    expect(await svc.redeemActionToken(short.approve)).toMatchObject({ ok: false, reason: 'expired' });

    const live = await svc.issueActionTokens(req.id, 'u9');
    staffDirectory(engine, 'u7');
    await svc.reassign(req.id, { actorId: 'u9', to: 'u7' }, asUser('u9'));
    expect(await svc.redeemActionToken(live.approve)).toMatchObject({ ok: false, reason: 'not_approver' });

    const forU7 = await svc.issueActionTokens(req.id, 'u7');
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u7' }, SYS);
    expect(await svc.redeemActionToken(forU7.reject)).toMatchObject({ ok: false, reason: 'not_pending' });
  });

  it('remind: each concrete approver gets their own reminder, and none carries an action link (#24564)', async () => {
    const emitted: any[] = [];
    svc.attachMessaging({ async emit(input) { emitted.push(input); } });
    putAccounts(engine, { id: 'u_ada', email: 'ada@example.com' });
    const reqId = (await svc.openNodeRequest(openInput(['u9', 'ada@example.com']), CTX)).id;
    const minted = (engine._tables['sys_approval_token'] ?? []).length;
    await svc.remind(reqId, { actorId: 'u1' }, CTX);
    const reminders = emitted.filter(e => e.topic === 'approval.reminder');
    expect(reminders.map(r => r.audience)).toEqual([['u9'], ['ada@example.com']]);
    for (const r of reminders) {
      // Messaging stores the payload it is handed: no action link, no token, in
      // any field. [#30509] `approvalUrl` is the e-mail's link to the request
      // page (relative here: this service has no public origin).
      expect(Object.keys(r.payload).sort()).toEqual(['actionUrl', 'approvalUrl', 'body', 'title']);
      expect(JSON.stringify(r)).not.toMatch(/token=|\/approvals\/act/);
      expect(r.payload.actionUrl).toBe(`/system/approvals?request=${reqId}`);
      expect(r.payload.approvalUrl).toBe(`/system/approvals?request=${reqId}`);
      expect(r.channels).toEqual(['inbox', 'email']);
    }
    // A reminder mints nothing: a token minted here could only travel in the stored payload.
    expect((engine._tables['sys_approval_token'] ?? []).length).toBe(minted);
  });

  // ── pagination + search pushdown (#1745) ────────────────────────

  async function openMany(n: number) {
    for (let i = 0; i < n; i++) {
      await svc.openNodeRequest(openInput(['u9'], {
        recordId: `opp${i}`, record: { id: `opp${i}`, name: `Deal ${i}` },
      }), CTX);
    }
  }

  it('listRequests: windows pushable queries newest-first with limit/offset', async () => {
    await openMany(5);
    const page1 = await svc.listRequests({ limit: 2, offset: 0 }, SYS);
    const page2 = await svc.listRequests({ limit: 2, offset: 2 }, SYS);
    expect(page1.map(r => r.record_id)).toEqual(['opp4', 'opp3']); // created_at desc
    expect(page2.map(r => r.record_id)).toEqual(['opp2', 'opp1']);
  });

  it('listRequests: q matches the payload snapshot (record titles) via pushdown', async () => {
    await openMany(3);
    const hit = await svc.listRequests({ q: 'Deal 1', limit: 10 }, SYS);
    expect(hit.map(r => r.record_id)).toEqual(['opp1']);
    const miss = await svc.listRequests({ q: 'no-such-thing', limit: 10 }, SYS);
    expect(miss).toHaveLength(0);
  });

  it('countRequests: returns the unwindowed total for a filter', async () => {
    await openMany(4);
    expect(await svc.countRequests({ status: 'pending' }, SYS)).toBe(4);
    expect(await svc.countRequests({ q: 'Deal 2' }, SYS)).toBe(1);
  });

  it('listRequests: approver queries resolve via the index and window engine-side', async () => {
    await openMany(4); // approver u9 on all
    await svc.openNodeRequest(openInput(['someone-else'], {
      recordId: 'oppX', record: { id: 'oppX', name: 'Other' },
    }), CTX);
    const page = await svc.listRequests({ approverId: 'u9', limit: 2, offset: 2 }, SYS);
    expect(page).toHaveLength(2);
    expect(page.every(r => r.pending_approvers?.includes('u9'))).toBe(true);
    expect(await svc.countRequests({ approverId: 'u9' }, SYS)).toBe(4);
  });

  it('listRequests/countRequests: status arrays push down as $in', async () => {
    await openMany(3);
    const all = await svc.listRequests({ status: 'pending' }, SYS);
    await svc.decideNode(all[0].id, { decision: 'approve', actorId: 'u9' }, SYS);
    await svc.decideNode(all[1].id, { decision: 'reject', actorId: 'u9' }, SYS);
    const done = await svc.listRequests({ status: ['approved', 'rejected'] }, SYS);
    expect(done.map(r => r.status).sort()).toEqual(['approved', 'rejected']);
    expect(await svc.countRequests({ status: ['approved', 'rejected'] }, SYS)).toBe(2);
    expect(await svc.countRequests({ status: ['recalled'] }, SYS)).toBe(0);
  });

  // ── pending-approver index (#1745 join table) ───────────────────

  const indexRows = () => (engine._tables['sys_approval_approver'] ?? [])
    .map(r => ({ request_id: r.request_id, approver: r.approver }));

  it('openNodeRequest mirrors every approver identity into the index', async () => {
    putAccounts(engine, { id: 'u_ada', email: 'ada@example.com' });
    const req = await svc.openNodeRequest(openInput(['u9', 'ada@example.com', 'role:finance']), CTX);
    expect(indexRows()).toEqual([
      { request_id: req.id, approver: 'u9' },
      { request_id: req.id, approver: 'ada@example.com' },
      { request_id: req.id, approver: 'role:finance' },
    ]);
  });

  it('decide and recall clear the request\'s index rows', async () => {
    const a = await svc.openNodeRequest(openInput(['u9']), CTX);
    await svc.decideNode(a.id, { decision: 'approve', actorId: 'u9' }, SYS);
    expect(indexRows()).toHaveLength(0);

    const b = await svc.openNodeRequest(openInput(['u9'], { recordId: 'opp2', record: { id: 'opp2' } }), CTX);
    await svc.recall(b.id, { actorId: 'u1' }, CTX);
    expect(indexRows()).toHaveLength(0);
  });

  it('unanimous partial approval shrinks the index to the still-pending set', async () => {
    const req = await svc.openNodeRequest(openInput(['u1', 'u2'], {}, { behavior: 'unanimous' }), CTX);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u1' }, SYS);
    expect(indexRows()).toEqual([{ request_id: req.id, approver: 'u2' }]);
  });

  it('reassign and SLA-reassign rewrite the index rows', async () => {
    const req = await svc.openNodeRequest(
      openInput(['u9', 'u2'], {}, { escalation: { timeoutHours: 1, action: 'reassign', escalateTo: 'boss', notifySubmitter: false } }), CTX,
    );
    staffDirectory(engine, 'u7', 'boss');
    await svc.reassign(req.id, { actorId: 'u9', to: 'u7' }, SYS);
    expect(indexRows().map(r => r.approver).sort()).toEqual(['u2', 'u7']);

    makeOverdue(req.id);
    await svc.runEscalations();
    expect(indexRows()).toEqual([{ request_id: req.id, approver: 'boss' }]);
  });

  it('approver-filtered pages stay correct past the old 500-row scan window', async () => {
    // 30 u9 requests are the OLDEST rows, buried under 510 newer non-matching
    // ones — the pre-#1745 bounded scan (limit 500, newest-first) could never
    // reach them. Seeded directly: 540 openNodeRequest round-trips are noise.
    const reqs = (engine._tables['sys_approval_request'] ??= []);
    const idx = (engine._tables['sys_approval_approver'] ??= []);
    const ts = (i: number) => new Date(baseTime + i * 1000).toISOString();
    for (let i = 0; i < 30; i++) {
      reqs.push({
        id: `match_${i}`, process_name: 'flow:f', object_name: 'o', record_id: `m${i}`,
        status: 'pending', pending_approvers: 'u9', created_at: ts(i), updated_at: ts(i),
      });
      idx.push({ id: `aapr_m${i}`, request_id: `match_${i}`, approver: 'u9', organization_id: null, created_at: ts(i) });
    }
    for (let i = 0; i < 510; i++) {
      reqs.push({
        id: `noise_${i}`, process_name: 'flow:f', object_name: 'o', record_id: `n${i}`,
        status: 'pending', pending_approvers: 'someone-else', created_at: ts(100 + i), updated_at: ts(100 + i),
      });
      idx.push({ id: `aapr_n${i}`, request_id: `noise_${i}`, approver: 'someone-else', organization_id: null, created_at: ts(100 + i) });
    }

    expect(await svc.countRequests({ approverId: 'u9' }, SYS)).toBe(30);
    const page = await svc.listRequests({ approverId: 'u9', limit: 10, offset: 20 }, SYS);
    // Newest-first within the matches: offset 20 of 30 → match_9 … match_0.
    expect(page.map(r => r.id)).toEqual(Array.from({ length: 10 }, (_, k) => `match_${9 - k}`));
    expect(page.every(r => r.pending_approvers?.includes('u9'))).toBe(true);
  });

  it('rebuildApproverIndex backfills legacy rows, drops orphans + stale entries, and is idempotent', async () => {
    const reqs = (engine._tables['sys_approval_request'] ??= []);
    const idx = (engine._tables['sys_approval_approver'] ??= []);
    const ts = new Date(baseTime).toISOString();
    // Legacy pending row written before the index existed.
    reqs.push({
      id: 'legacy_1', process_name: 'flow:f', object_name: 'o', record_id: 'r1',
      status: 'pending', pending_approvers: 'u1,u2', created_at: ts, updated_at: ts,
    });
    // Completed row whose index rows were never cleaned (orphan).
    reqs.push({
      id: 'done_1', process_name: 'flow:f', object_name: 'o', record_id: 'r2',
      status: 'approved', pending_approvers: null, created_at: ts, updated_at: ts,
    });
    idx.push({ id: 'aapr_orphan', request_id: 'done_1', approver: 'u3', organization_id: null, created_at: ts });
    // Pending row whose index drifted (holds an approver no longer in the CSV).
    reqs.push({
      id: 'drift_1', process_name: 'flow:f', object_name: 'o', record_id: 'r3',
      status: 'pending', pending_approvers: 'u5', created_at: ts, updated_at: ts,
    });
    idx.push({ id: 'aapr_stale', request_id: 'drift_1', approver: 'u4', organization_id: null, created_at: ts });

    const out = await svc.rebuildApproverIndex();
    expect(out).toEqual({ requests: 2, inserted: 3, deleted: 2 }); // +u1 +u2 +u5 / -orphan -stale
    expect(indexRows().sort((a, b) => a.approver.localeCompare(b.approver))).toEqual([
      { request_id: 'legacy_1', approver: 'u1' },
      { request_id: 'legacy_1', approver: 'u2' },
      { request_id: 'drift_1', approver: 'u5' },
    ]);

    const again = await svc.rebuildApproverIndex();
    expect(again).toEqual({ requests: 2, inserted: 0, deleted: 0 });
  });

  // ── SLA escalation (ADR-0042) ───────────────────────────────────

  function makeOverdue(reqId: string) {
    // Push created_at into the past so a small timeoutHours is breached.
    const row = engine._tables['sys_approval_request'].find(r => r.id === reqId)!;
    row.created_at = new Date(baseTime - 10 * 3600_000).toISOString();
  }

  it('runEscalations: notify action messages approvers + escalateTo + submitter, once', async () => {
    const emitted: any[] = [];
    svc.attachMessaging({ async emit(input) { emitted.push(input); } });
    const req = await svc.openNodeRequest(
      openInput(['u9'], {}, { escalation: { timeoutHours: 2, action: 'notify', escalateTo: 'boss', notifySubmitter: true } }), CTX,
    );
    // The opening tells its approver first (`approval.requested`, pinned in
    // approval-requested-notification.integration.test.ts); this test reads
    // only what the step under test sends after it.
    expect(emitted.splice(0).map(e => e.topic)).toEqual(['approval.requested']);
    makeOverdue(req.id);
    const first = await svc.runEscalations();
    expect(first.escalated).toBe(1);
    expect(emitted.map(e => e.topic)).toEqual(['approval.sla_breached', 'approval.sla_breached']);
    expect(emitted[0].audience).toEqual(['u9', 'boss']);
    expect(emitted[1].audience).toEqual(['u1']); // submitter
    // ADR-0118 D1: the sweep is no user, so neither the row nor the
    // notifications name an actor. The row's KIND says the SLA acted.
    expect(emitted.every(e => !('actorId' in e))).toBe(true);
    const actions = await svc.listActions(req.id, SYS);
    expect(actions.at(-1)).toMatchObject({ action: 'escalate', comment: 'notify → boss' });
    expect(actions.at(-1)?.actor_id).toBeUndefined();
    // Single-shot: second sweep is a no-op.
    const second = await svc.runEscalations();
    expect(second.escalated).toBe(0);
    expect(emitted).toHaveLength(2);
  });

  it('runEscalations: auto_approve decides as the SLA sweep, records no person, and resumes the flow', async () => {
    const resumed: any[] = [];
    svc.attachAutomation({ async resume(runId, signal) { resumed.push({ runId, signal }); } });
    const req = await svc.openNodeRequest(
      openInput(['u9'], {}, { escalation: { timeoutHours: 1, action: 'auto_approve', notifySubmitter: false } }), CTX,
    );
    makeOverdue(req.id);
    const out = await svc.runEscalations();
    expect(out.escalated).toBe(1);
    const fresh = await svc.getRequest(req.id, SYS);
    expect(fresh?.status).toBe('approved');
    expect(resumed[0]).toMatchObject({ runId: 'run_1', signal: { branchLabel: 'approve' } });
    const actions = await svc.listActions(req.id, SYS);
    expect(actions.map(a => a.action)).toEqual(['submit', 'escalate', 'approve']);
    // The escalate row right before it names the policy that decided; the
    // decision itself records no person (ADR-0118 D1).
    expect(actions[1]?.comment).toBe('auto_approve');
    expect(actions.slice(1).map(a => a.actor_id)).toEqual([undefined, undefined]);
  });

  it('runEscalations: auto_reject decides as the SLA sweep', async () => {
    const req = await svc.openNodeRequest(
      openInput(['u9'], {}, { escalation: { timeoutHours: 1, action: 'auto_reject', notifySubmitter: false } }), CTX,
    );
    makeOverdue(req.id);
    await svc.runEscalations();
    const fresh = await svc.getRequest(req.id, SYS);
    expect(fresh?.status).toBe('rejected');
  });

  it('runEscalations: reassign replaces the approver set with escalateTo', async () => {
    staffDirectory(engine, 'boss');
    const req = await svc.openNodeRequest(
      openInput(['u9', 'u2'], {}, { escalation: { timeoutHours: 1, action: 'reassign', escalateTo: 'boss', notifySubmitter: false } }), CTX,
    );
    makeOverdue(req.id);
    await svc.runEscalations();
    const fresh = await svc.getRequest(req.id, SYS);
    expect(fresh?.status).toBe('pending');
    expect(fresh?.pending_approvers).toEqual(['boss']);
  });

  it('runEscalations: reassign expands a position escalateTo to its holders (ADR-0090 D3)', async () => {
    engine._tables['sys_user_position'] = [
      { id: 'up1', user_id: 'u5', position: 'approvals_supervisor', organization_id: 't1' },
      { id: 'up2', user_id: 'u6', position: 'approvals_supervisor', organization_id: 't1' },
      { id: 'up3', user_id: 'u7', position: 'approvals_supervisor', organization_id: 't2' }, // other tenant
    ];
    const req = await svc.openNodeRequest(
      openInput(['u9'], {}, { escalation: { timeoutHours: 1, action: 'reassign', escalateTo: 'approvals_supervisor', notifySubmitter: false } }), CTX,
    );
    makeOverdue(req.id);
    await svc.runEscalations();
    const fresh = await svc.getRequest(req.id, SYS);
    expect(fresh?.status).toBe('pending');
    expect(fresh?.pending_approvers?.slice().sort()).toEqual(['u5', 'u6']);
    // The audit trail keeps the AUTHORED target, not the expansion.
    const actions = await svc.listActions(req.id, SYS);
    expect(actions.find(a => a.action === 'escalate')?.comment).toBe('reassign → approvals_supervisor');
  });

  it('runEscalations: notify expands a position escalateTo into the audience', async () => {
    engine._tables['sys_user_position'] = [
      { id: 'up1', user_id: 'u5', position: 'approvals_supervisor', organization_id: 't1' },
    ];
    const emitted: any[] = [];
    svc.attachMessaging({ async emit(input) { emitted.push(input); } });
    const req = await svc.openNodeRequest(
      openInput(['u9'], {}, { escalation: { timeoutHours: 2, action: 'notify', escalateTo: 'approvals_supervisor', notifySubmitter: false } }), CTX,
    );
    // The opening tells its approver first (`approval.requested`, pinned in
    // approval-requested-notification.integration.test.ts); this test reads
    // only what the step under test sends after it.
    expect(emitted.splice(0).map(e => e.topic)).toEqual(['approval.requested']);
    makeOverdue(req.id);
    await svc.runEscalations();
    expect(emitted).toHaveLength(1);
    expect(emitted[0].audience).toEqual(['u9', 'u5']);
  });

  // ── SLA reassign target resolution (#25598) ─────────────────────
  //
  // An escalation `reassign` whose `escalateTo` expands to no position holder
  // falls back to the literal. A literal that resolves to no one used to be
  // written onto the slate, stranding the request the way the reassign door
  // did (#25485). Now the door's predicate judges it: the slate stays, its
  // approvers are told, and the audit row says why.
  describe('SLA reassign target resolution (#25598)', () => {
    let emitted: any[];

    beforeEach(() => {
      emitted = [];
      svc.attachMessaging({ async emit(input) { emitted.push(input); } });
    });

    /** Open an overdue `reassign` escalation to `escalateTo` on `slate`, the opening's notices cleared. */
    async function overdueReassign(escalateTo: string, recordId = 'opp1'): Promise<string> {
      const { id } = (await svc.openNodeRequest(
        openInput(['u9', 'u2'], { recordId, record: { id: recordId } }, { escalation: { timeoutHours: 1, action: 'reassign', escalateTo, notifySubmitter: true } }), CTX,
      )) as { id: string };
      expect(engine._tables['sys_approval_request'].find(r => r.id === id)?.organization_id).toBe('t1');
      makeOverdue(id);
      emitted.splice(0);
      return id;
    }

    const requestRow = (id: string) => engine._tables['sys_approval_request'].find(r => r.id === id)!;
    const indexedOf = (id: string) => (engine._tables['sys_approval_approver'] ?? [])
      .filter(r => r.request_id === id).map(r => r.approver).sort();
    const escalateRow = (id: string) => (engine._tables['sys_approval_action'] ?? [])
      .find(r => r.request_id === id && r.action === 'escalate');

    async function expectKeptAndNotified(id: string, escalateTo: string, why: string) {
      const before = { ...requestRow(id) };
      emitted.splice(0);
      expect(await svc.runEscalations()).toMatchObject({ escalated: 1 });
      const row = requestRow(id);
      expect(row.status).toBe('pending');
      expect(row.pending_approvers).toBe('u9,u2');
      expect(row.pending_approver_labels).toEqual(before.pending_approver_labels);
      expect(indexedOf(id)).toEqual(['u2', 'u9']);
      expect(escalateRow(id)?.comment).toBe(
        `reassign → ${escalateTo} — not applied: ${why} The pending approvers were kept and notified.`,
      );
      // The current slate hears the lapse; the target that resolves to no one
      // is not in the audience, and nothing announces a move.
      expect(emitted.map(e => e.topic)).toEqual(['approval.sla_breached', 'approval.sla_breached']);
      expect(emitted[0].audience).toEqual(['u9', 'u2']);
      expect(emitted.some(e => e.topic === 'approval.escalated')).toBe(false);
      // The submitter is told the action that was TAKEN.
      expect(emitted[1].audience).toEqual(['u1']);
      expect(emitted[1].payload.body).toContain("escalation action 'notify' was taken");
      // Still single-shot: the escalate row is the marker.
      expect(await svc.runEscalations()).toMatchObject({ escalated: 0 });
    }

    it('keeps the slate when escalateTo names no account (a departed user, a mistyped id)', async () => {
      const id = await overdueReassign('ghost_user');
      await expectKeptAndNotified(id, 'ghost_user', 'it names no user in this request\'s organization.');
    });

    it('keeps the slate when escalateTo is a position name nobody holds here', async () => {
      engine._tables['sys_user_position'] = [
        { id: 'up1', user_id: 'u5', position: 'approvals_supervisor', organization_id: 't2' }, // other tenant only
      ];
      const id = await overdueReassign('approvals_supervisor');
      await expectKeptAndNotified(id, 'approvals_supervisor', 'it names no user in this request\'s organization.');
    });

    it('keeps the slate when escalateTo is a user whose only membership is another organization', async () => {
      putAccounts(engine, { id: 'u_far' });
      engine._tables['sys_member'] = [
        { id: 'm1', user_id: 'u_far', organization_id: 't2' },
        ...['u9', 'u2'].map((user) => ({ id: `m_${user}`, user_id: user, organization_id: 't1' })),
      ];
      const id = await overdueReassign('u_far');
      await expectKeptAndNotified(id, 'u_far', 'it names no user in this request\'s organization.');
    });

    it('keeps the slate when escalateTo is a slot literal no approver acts under, or a position:<p> nobody holds', async () => {
      const team = await overdueReassign('team:night_shift');
      await expectKeptAndNotified(team, 'team:night_shift', 'it is a slot literal no approver acts under, so no one could ever decide the request.');
      const ghost = await overdueReassign('position:ghost', 'opp2');
      await expectKeptAndNotified(ghost, 'position:ghost', 'no one holds position \'ghost\' in this request\'s organization.');
    });

    it('a failed sys_user read moves nothing and records nothing, so the next sweep escalates', async () => {
      staffDirectory(engine, 'boss');
      const id = await overdueReassign('boss');
      const find = engine.find.bind(engine);
      (engine as any).find = async (object: string, q: any) => {
        if (object === 'sys_user') throw new Error('directory down');
        return find(object, q);
      };
      expect(await svc.runEscalations()).toMatchObject({ escalated: 0 });
      expect(requestRow(id).pending_approvers).toBe('u9,u2');
      expect(escalateRow(id)).toBeUndefined();
      expect(emitted).toEqual([]);
      (engine as any).find = find;
      expect(await svc.runEscalations()).toMatchObject({ escalated: 1 });
      expect(requestRow(id).pending_approvers).toBe('boss');
    });

    it('still reassigns to an account\'s user id, its email, and a position:<p> someone holds here', async () => {
      putAccounts(engine, { id: 'boss', email: 'boss@example.com' });
      engine._tables['sys_member'] = [
        { id: 'm1', user_id: 'boss', organization_id: 't1' }, { id: 'm2', user_id: 'u5', organization_id: 't1' },
      ];
      engine._tables['sys_user_position'] = [
        { id: 'up1', user_id: 'u5', position: 'finance', organization_id: 't1' },
      ];
      const byId = await overdueReassign('boss');
      const byEmail = await overdueReassign('boss@example.com', 'opp2');
      const byPosition = await overdueReassign('position:finance', 'opp3');
      expect(await svc.runEscalations()).toMatchObject({ escalated: 3 });
      expect(requestRow(byId).pending_approvers).toBe('boss');
      expect(requestRow(byEmail).pending_approvers).toBe('boss@example.com');
      expect(requestRow(byPosition).pending_approvers).toBe('position:finance');
      expect(indexedOf(byPosition)).toEqual(['position:finance']);
      for (const [id, to] of [[byId, 'boss'], [byEmail, 'boss@example.com'], [byPosition, 'position:finance']]) {
        expect(escalateRow(id)?.comment).toBe(`reassign → ${to}`);
      }
      // A `type:value` slot is no messaging address (`notify` drops it), so the
      // position's hand-off announces itself to no one; that is today's notice.
      expect(emitted.filter(e => e.topic === 'approval.escalated').map(e => e.audience))
        .toEqual([['boss'], ['boss@example.com']]);
      const submitterNotices = emitted.filter(e => e.topic === 'approval.sla_breached');
      expect(submitterNotices).toHaveLength(3);
      expect(submitterNotices.every(e => e.payload.body.includes("escalation action 'reassign' was taken"))).toBe(true);
      // …and the holder of the position then decides with the default actor.
      await svc.decideNode(byPosition, { decision: 'approve', actorId: 'u5' },
        { userId: 'u5', tenantId: 't1', positions: ['finance'], permissions: [] } as any);
      expect(requestRow(byPosition).status).toBe('approved');
    });
  });

  it('runEscalations: skips requests that are not yet due or have no SLA', async () => {
    await svc.openNodeRequest(
      openInput(['u9'], {}, { escalation: { timeoutHours: 1000, action: 'auto_approve' } }), CTX,
    );
    await svc.openNodeRequest(openInput(['u9'], { recordId: 'opp2', record: { id: 'opp2' } }), CTX);
    const out = await svc.runEscalations();
    expect(out.scanned).toBe(2);
    expect(out.escalated).toBe(0);
  });

  // ── #12278: the declared switch is enforced ─────────────────────
  // The default test clock (2026-01-15) predates the flip cutoff, so these
  // pins run a service whose clock sits AFTER it — both the snapshot side and
  // the sweep side of the gate are exercised where the flip is in force.

  /** A service whose injected clock starts `offsetMs` past the flip cutoff. */
  function postFlipService(offsetMs: number) {
    let n = 0;
    return new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(ESCALATION_ENABLED_FLIP_CUTOFF_MS + offsetMs + (n++) * 1000) },
    });
  }

  it('runEscalations: explicit enabled:false does NOT escalate a post-flip snapshot (#12278)', async () => {
    const late = postFlipService(2 * 3600_000);
    const resumed: any[] = [];
    late.attachAutomation({ async resume(runId, signal) { resumed.push({ runId, signal }); } });
    const req = await late.openNodeRequest(
      openInput(['u9'], {}, { escalation: { enabled: false, timeoutHours: 1, action: 'auto_approve', notifySubmitter: false } }), CTX,
    );
    if ('autoApproved' in req) throw new Error('expected a pending request, not an auto-approve outcome');
    // Deadline breached (due = cutoff + 1h < sweep clock at cutoff + 2h) while
    // created_at stays ON the cutoff — the boundary belongs to the new regime.
    const row = engine._tables['sys_approval_request'].find(r => r.id === req.id)!;
    row.created_at = new Date(ESCALATION_ENABLED_FLIP_CUTOFF_MS).toISOString();
    const out = await late.runEscalations();
    // Concrete outcomes, not just counters: no decision, no audit row, no resume.
    expect(out.scanned).toBe(1);
    expect(out.escalated).toBe(0);
    const fresh = await late.getRequest(req.id, SYS);
    expect(fresh?.status).toBe('pending');
    const actions = await late.listActions(req.id, SYS);
    expect(actions.map(a => a.action)).toEqual(['submit']);
    expect(resumed).toHaveLength(0);
  });

  it('runEscalations: a PRE-flip snapshot with materialized enabled:false keeps escalating (#12278 legacy window)', async () => {
    // Pre-flip code materialized `enabled: false` onto every author-omitted
    // block via the executor parse; every such stored row is escalating today.
    // The read-side window preserves exactly that behaviour for snapshots
    // created before the cutoff — auto_approve still fires.
    const late = postFlipService(2 * 3600_000);
    const resumed: any[] = [];
    late.attachAutomation({ async resume(runId, signal) { resumed.push({ runId, signal }); } });
    const req = await late.openNodeRequest(
      openInput(['u9'], {}, { escalation: { enabled: false, timeoutHours: 1, action: 'auto_approve', notifySubmitter: false } }), CTX,
    );
    if ('autoApproved' in req) throw new Error('expected a pending request, not an auto-approve outcome');
    const row = engine._tables['sys_approval_request'].find(r => r.id === req.id)!;
    row.created_at = new Date(ESCALATION_ENABLED_FLIP_CUTOFF_MS - 10 * 3600_000).toISOString();
    const out = await late.runEscalations();
    expect(out.escalated).toBe(1);
    const fresh = await late.getRequest(req.id, SYS);
    expect(fresh?.status).toBe('approved');
    expect(resumed[0]).toMatchObject({ runId: 'run_1', signal: { branchLabel: 'approve' } });
    const actions = await late.listActions(req.id, SYS);
    expect(actions.map(a => a.action)).toEqual(['submit', 'escalate', 'approve']);
  });

  it('runEscalations: an omitted enabled key still escalates post-flip (#12278)', async () => {
    // Raw snapshots without the key (the eleven behaviour tests above, and any
    // pre-materialization historical row) gate on `=== false` only — absence
    // escalates, matching the new schema default the executor parse writes.
    const late = postFlipService(2 * 3600_000);
    const req = await late.openNodeRequest(
      openInput(['u9'], {}, { escalation: { timeoutHours: 1, action: 'auto_reject', notifySubmitter: false } }), CTX,
    );
    if ('autoApproved' in req) throw new Error('expected a pending request, not an auto-approve outcome');
    const row = engine._tables['sys_approval_request'].find(r => r.id === req.id)!;
    row.created_at = new Date(ESCALATION_ENABLED_FLIP_CUTOFF_MS).toISOString();
    const out = await late.runEscalations();
    expect(out.escalated).toBe(1);
    const fresh = await late.getRequest(req.id, SYS);
    expect(fresh?.status).toBe('rejected');
  });

  // ── SLA + flow steps ────────────────────────────────────────────

  it('rows expose sla_due_at when the node declares escalation.timeoutHours', async () => {
    const req = await svc.openNodeRequest(
      openInput(['u9'], {}, { escalation: { timeoutHours: 48, action: 'notify', notifySubmitter: true } }), CTX,
    );
    expect(req.sla_due_at).toBe(new Date(Date.parse(req.created_at!) + 48 * 3600_000).toISOString());
    const noSla = await svc.openNodeRequest(openInput(['u9'], { recordId: 'opp2', record: { id: 'opp2' } }), CTX);
    expect(noSla.sla_due_at).toBeUndefined();
  });

  it('getRequest attaches flow_steps from the owning flow graph', async () => {
    svc.attachAutomation({
      async getFlow(name: string) {
        if (name !== 'deal_approval') return null;
        return {
          name: 'deal_approval',
          nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'approve_step', type: 'approval', label: 'Manager Approval' },
            { id: 'gate', type: 'decision', label: 'Big?' },
            { id: 'exec_step', type: 'approval', label: 'Executive Approval' },
            { id: 'end', type: 'end', label: 'End' },
          ],
          edges: [
            { id: 'e1', source: 'start', target: 'approve_step' },
            { id: 'e2', source: 'approve_step', target: 'gate', label: 'approve' },
            { id: 'e3', source: 'gate', target: 'exec_step', label: 'true' },
            { id: 'e4', source: 'exec_step', target: 'end', label: 'approve' },
          ],
        };
      },
    });
    // Opened as the approval node opens it, with its node's authored label: a
    // request of this run stores the label of the body it ran (#38837), and a
    // run not known to have run the armed body is named by what it stored.
    const req = await svc.openNodeRequest(openInput(['u9'], { nodeLabel: 'Manager Approval' }), CTX);
    const fresh = await svc.getRequest(req.id, SYS);
    expect(fresh?.flow_steps).toEqual([
      { id: 'approve_step', label: 'Manager Approval', state: 'current' },
      { id: 'exec_step', label: 'Executive Approval', state: 'upcoming' },
    ]);
  });

  it('enrichment resolves an email submitter via sys_user.email', async () => {
    putAccounts(engine, { id: 'u7', name: 'Grace Hopper', email: 'grace@example.com' });
    await svc.openNodeRequest(openInput(['u9'], { submitterId: 'grace@example.com' }), CTX);
    const rows = await svc.listRequests({ status: 'pending' }, SYS);
    expect(rows[0].submitter_name).toBe('Grace Hopper');
  });
});

// ── Admin / privileged override (#3424) ──────────────────────────────
//
// An approval routed to a position/team with NO holders resolves to only the
// unresolvable `position:<name>` literal — no concrete user is in the slate, so
// every normal decision is FORBIDDEN and (with lockRecord) the record stays
// locked forever with no in-product recovery. A platform or tenant admin may
// act on the pending request to release it: approve, reject, reassign it to a
// real approver, or recall it. Privilege is org-scoped for tenant admins.
describe('ApprovalService — admin override (#3424)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;
  let n = 0;
  const baseTime = new Date('2026-01-15T10:00:00Z').getTime();

  // Admin exec contexts, shaped like the resolved authz envelope (permissions
  // carry the permission-set names the shared resolver aggregates).
  const PLATFORM_ADMIN = { userId: 'root', tenantId: 't1', positions: [], permissions: ['admin_full_access'] } as any;
  const TENANT_ADMIN = { userId: 'owner', tenantId: 't1', positions: [], permissions: ['organization_admin'] } as any;
  const OTHER_TENANT_ADMIN = { userId: 'owner2', tenantId: 't2', positions: [], permissions: ['organization_admin'] } as any;
  const MEMBER = { userId: 'nobody', tenantId: 't1', positions: [], permissions: [] } as any;

  // A request routed to an UNSTAFFED position → `pending_approvers` falls back to
  // the `position:sales_manager` literal, undecidable by any normal user.
  const stuckInput = (extra: Record<string, any> = {}) => ({
    object: 'opportunity', recordId: 'opp1', runId: 'run_1', nodeId: 'approve_step',
    flowName: 'deal_approval',
    config: { approvers: [{ type: 'position' as const, value: 'sales_manager' }], behavior: 'first_response' as const, lockRecord: true },
    record: { id: 'opp1', amount: 100 },
    ...extra,
  });

  beforeEach(() => {
    engine = makeFakeEngine();
    n = 0;
    svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(baseTime + (n++) * 1000) } });
  });

  it('the stuck request is undecidable by any normal user (repro)', async () => {
    const req = await svc.openNodeRequest(stuckInput(), CTX);
    expect(req.pending_approvers).toEqual(['position:sales_manager']);
    // Even the org owner-by-id is not in the resolved (empty) slate — and no
    // participant, so no reader of it: answered as for a missing id.
    await expect(svc.decideNode(req.id, { decision: 'approve', actorId: 'nobody' }, MEMBER))
      .rejects.toThrow(/^REQUEST_NOT_FOUND: /);
    // The submitter reads it, and is refused by the door's own rule.
    await expect(svc.decideNode((req as { id: string }).id, { decision: 'approve' } as any, CTX))
      .rejects.toThrow(/^FORBIDDEN/);
  });

  it('a tenant admin can approve a stuck request, finalizing it (which releases the lock)', async () => {
    const req = await svc.openNodeRequest(stuckInput(), CTX);
    const out = await svc.decide(req.id, { decision: 'approve', actorId: 'owner' }, TENANT_ADMIN);
    expect(out.finalized).toBe(true);
    expect(out.request.status).toBe('approved');
    // No pending request remains → the record-lock hook no longer blocks edits.
    const fresh = await svc.getRequest(req.id, SYS);
    expect(fresh?.status).toBe('approved');
    expect(fresh?.pending_approvers).toEqual([]);
    // Audited under the admin's own id — never spoofed as an approver.
    const acts = await svc.listActions(req.id, SYS);
    expect(acts.at(-1)).toMatchObject({ action: 'approve', actor_id: 'owner' });
  });

  it('a platform admin can reject a stuck request', async () => {
    const req = await svc.openNodeRequest(stuckInput(), CTX);
    const out = await svc.decide(req.id, { decision: 'reject', comment: 'Over budget.', actorId: 'root' }, PLATFORM_ADMIN);
    expect(out.finalized).toBe(true);
    expect(out.request.status).toBe('rejected');
  });

  it('an admin override finalizes even a unanimous request immediately (not one vote among the slate)', async () => {
    const req = await svc.openNodeRequest(stuckInput({
      config: { approvers: [{ type: 'position' as const, value: 'sales_manager' }], behavior: 'unanimous' as const, lockRecord: true },
    }), CTX);
    const out = await svc.decide(req.id, { decision: 'approve', actorId: 'owner' }, TENANT_ADMIN);
    expect(out.finalized).toBe(true);
    expect(out.request.status).toBe('approved');
  });

  it('an admin can reassign a stuck request to a real approver, who then decides normally', async () => {
    const req = await svc.openNodeRequest(stuckInput(), CTX);
    staffDirectory(engine, 'u7');
    const out = await svc.reassign(req.id, { actorId: 'owner', to: 'u7' }, TENANT_ADMIN);
    expect(out.request.pending_approvers).toEqual(['u7']);
    const decided = await svc.decideNode(
      req.id, { decision: 'approve', actorId: 'u7' },
      { userId: 'u7', tenantId: 't1', positions: [], permissions: [] } as any,
    );
    expect(decided.finalized).toBe(true);
  });

  it('an admin can recall (withdraw) a stuck request', async () => {
    const req = await svc.openNodeRequest(stuckInput(), CTX);
    const out = await svc.recall(req.id, { actorId: 'owner', comment: 'unstaffed role' }, TENANT_ADMIN);
    expect(out.request.status).toBe('recalled');
    expect(out.request.pending_approvers).toEqual([]);
  });

  it('a tenant admin of a DIFFERENT org cannot override (privilege is org-scoped)', async () => {
    const req = await svc.openNodeRequest(stuckInput(), CTX); // organization_id = t1
    // Behind the tenancy wall for them, and no override here: answered as for a missing id.
    await expect(svc.decideNode(req.id, { decision: 'approve', actorId: 'owner2' }, OTHER_TENANT_ADMIN))
      .rejects.toThrow(/^REQUEST_NOT_FOUND: /);
    expect((await svc.getRequest((req as { id: string }).id, SYS))?.status).toBe('pending');
  });

  it('viewer.can_override reflects the privilege, and drops once finalized', async () => {
    const req = await svc.openNodeRequest(stuckInput(), CTX);
    const asAdmin = await svc.getRequest(req.id, TENANT_ADMIN);
    expect(asAdmin!.viewer).toMatchObject({ can_act: false, can_override: true });
    // Someone who CAN see the request but holds no override privilege — the
    // submitter. `can_override` is about the privilege, not about access, so
    // the check needs a participant rather than a stranger.
    const asSubmitter = await svc.getRequest(req.id, CTX);
    expect(asSubmitter!.viewer!.can_override).toBe(false);
    await svc.decide(req.id, { decision: 'approve', actorId: 'owner' }, TENANT_ADMIN);
    const after = await svc.getRequest(req.id, TENANT_ADMIN);
    expect(after!.viewer!.can_override).toBe(false);
  });

  // #3590: a plain member who participates in nothing now sees nothing — a
  // request is no longer readable merely because you are in the same tenant.
  it('a non-participant member cannot read the request at all', async () => {
    const req = await svc.openNodeRequest(stuckInput(), CTX);
    expect(await svc.getRequest(req.id, MEMBER)).toBeNull();
  });
});

// ── approval_comment: the declared reply against the route it posts to ──────
//
// `sys_approval_request` declares the thread reply as the action
// `approval_comment` (POST `/approvals/requests/{id}/comment`, body `comment` +
// `attachments`, no actor). Its `visible` gate is evaluated on the row the
// caller is served — `getRequest`, which attaches the `viewer` block — so the
// gate is only honest if, for every caller shape, "the button shows" is exactly
// "the route admits the post". This matrix measures both halves against the
// REAL service for each shape, and the agreement is the pin: a predicate looser
// than the route is a lever that fails on use, a narrower one a reply nobody
// can send. The REST route resolves the actor as `body.actorId ?? body.actor_id
// ?? context.userId`, and the declared action sends no actor, so the service is
// driven with the caller's own id exactly as the route would drive it.
describe('approval_comment — its visible gate is the comment route\'s admission', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;
  let n = 0;
  const baseTime = new Date('2026-01-15T10:00:00Z').getTime();

  const PLATFORM_ADMIN = { userId: 'root', tenantId: 't1', positions: [], permissions: ['admin_full_access'] } as any;
  const SALES_MANAGER = { userId: 'u_sm', tenantId: 't1', positions: ['sales_manager'], permissions: [] } as any;

  type Action = { name: string; visible?: { dialect: string; source: string } | string };
  const reply = ((SysApprovalRequest as { actions?: Action[] }).actions ?? []).find((a) => a.name === 'approval_comment');

  /** The predicate's verdict on the row this caller is served; no row, no button. */
  const shown = (row: Record<string, unknown> | null, ctx: any): boolean => {
    if (!row || !reply?.visible) return false;
    const source = typeof reply.visible === 'string' ? reply.visible : reply.visible.source;
    const r = celEngine.evaluate({ dialect: 'cel', source }, { record: row, user: { id: String(ctx.userId ?? '') } });
    if (!r.ok) throw new Error(`approval_comment.visible faulted: ${r.error.message}`);
    return r.value === true;
  };

  /** The route's verdict: the post as the declared action sends it, or the refusal's code. */
  const admitted = async (id: string, ctx: any): Promise<true | string> => {
    try {
      await svc.comment(id, { actorId: ctx.userId, comment: 'a reply', attachments: ['file_1'] }, ctx);
      return true;
    } catch (err: any) {
      return String(err?.message ?? err).split(':')[0];
    }
  };

  async function open(input: ReturnType<typeof openInput>): Promise<string> {
    const opened = await svc.openNodeRequest(input, CTX); // submitter u1
    if ('autoApproved' in opened) throw new Error('fixture: the approver slate must not be empty');
    return opened.id;
  }

  beforeEach(() => {
    engine = makeFakeEngine();
    n = 0;
    svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(baseTime + (n++) * 1000) } });
  });

  it('the action is declared, and posts to the comment route', () => {
    expect(reply, 'sys_approval_request declares approval_comment').toBeDefined();
  });

  it('every caller shape: the button shows exactly when the route admits the post', async () => {
    const pending = await open(openInput(['u9']));
    const stuck = await open(openInput([], {
      recordId: 'opp2', runId: 'run_2',
      config: { approvers: [{ type: 'position' as const, value: 'sales_manager' }], behavior: 'first_response' as const, lockRecord: true },
    }));
    const approved = await open(openInput(['u9'], { recordId: 'opp3', runId: 'run_3' }));
    await svc.decideNode(approved, { decision: 'approve', actorId: 'u9' }, SYS);
    const recalled = await open(openInput(['u9'], { recordId: 'opp4', runId: 'run_4' }));
    await svc.recall(recalled, { actorId: 'u1' }, CTX);

    const cases: Array<[string, string, any, boolean, true | string]> = [
      ['pending · the submitter', pending, CTX, true, true],
      ['pending · a pending approver', pending, asUser('u9'), true, true],
      ['pending · a holder of a position slot', stuck, SALES_MANAGER, true, true],
      ['pending · an override admin on no slot', pending, PLATFORM_ADMIN, false, 'FORBIDDEN'],
      // Not served the request, and answered by the route as for a missing id.
      ['pending · a stranger', pending, asUser('u_stranger'), false, 'REQUEST_NOT_FOUND'],
      ['approved · the submitter', approved, CTX, false, 'INVALID_STATE'],
      ['approved · the approver who decided', approved, asUser('u9'), false, 'INVALID_STATE'],
      ['recalled · the submitter', recalled, CTX, false, 'INVALID_STATE'],
    ];
    const measured: Array<[string, boolean, true | string]> = [];
    for (const [label, id, ctx] of cases) {
      const row = (await svc.getRequest(id, ctx)) as Record<string, unknown> | null;
      measured.push([label, shown(row, ctx), await admitted(id, ctx)]);
    }
    expect(measured).toEqual(cases.map(([label, , , show, admit]) => [label, show, admit]));
    // The agreement itself, stated without the expected table: shown ⇔ admitted.
    for (const [label, show, admit] of measured) expect([label, show], label).toEqual([label, admit === true]);
  });

  it('the override admin is a real non-arm, not a reader who cannot see the request', async () => {
    // Without this the admin row above could pass because the admin is simply
    // not served the request. The admin IS served it, with the override flag
    // the decision levers OR in — and the reply deliberately does not.
    const id = await open(openInput(['u9']));
    const row = await svc.getRequest(id, PLATFORM_ADMIN);
    expect(row?.viewer).toMatchObject({ can_act: false, is_submitter: false, can_override: true });
  });

  it('a reply the route admits is a comment row on the request timeline, attachments included', async () => {
    const id = await open(openInput(['u9']));
    await svc.comment(id, { actorId: 'u1', comment: 'Receipts attached.', attachments: ['file_a', 'file_b'] }, CTX);
    await svc.comment(id, { actorId: 'u9', comment: 'Thanks, reviewing.' }, asUser('u9'));
    const timeline = await svc.listActions(id, asUser('u9'));
    const replies = timeline.filter((a) => a.action === 'comment');
    expect(replies.map((a) => [a.comment, (a.attachments ?? []).map((f) => f.id)])).toEqual([
      ['Receipts attached.', ['file_a', 'file_b']],
      ['Thanks, reviewing.', []],
    ]);
    // A reply moves nothing: the request is still pending on the same slate.
    const row = await svc.getRequest(id, SYS);
    expect([row?.status, row?.pending_approvers]).toEqual(['pending', ['u9']]);
  });
});

// #12769 — the read-back after a successful mutation narrows by the CALLER's
// org (`loadRequest`), so an org-less request row (every schedule /
// time-relative / api trigger run produces one — #10131, pinned rather than
// repaired by #9132) is invisible to an org-scoped caller. Ten result sites
// used to paper over that with a `fresh!` non-null assertion, shipping a
// well-formed success envelope whose declared-non-null `request` was `null`.
// The contract now: the write lands, and the call refuses LOUDLY instead of
// returning a malformed result. The org narrowing itself is a tenancy wall
// and is deliberately untouched by these cases.
describe('ApprovalService — org-filtered read-back refuses loudly (#12769)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;
  let n = 0;
  const baseTime = new Date('2026-02-01T10:00:00Z').getTime();

  // No tenantId — the acting-context shape of a schedule / time-relative /
  // api trigger run, which stamps `organization_id = null` on the row.
  const ORGLESS_SUBMITTER = { userId: 'u1', positions: [], permissions: [] } as any;
  // Org-scoped platform admin: admitted by the override gate on any request
  // (#3424), but their read-back narrows to 't1' and misses an org-less row.
  const PLATFORM_ADMIN = { userId: 'root', tenantId: 't1', positions: [], permissions: ['admin_full_access'] } as any;
  // Org-scoped ordinary slot holder — the same miss with no override involved.
  const ORG_APPROVER = { userId: 'u9', tenantId: 't1', positions: [], permissions: [] } as any;

  beforeEach(() => {
    engine = makeFakeEngine();
    n = 0;
    svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(baseTime + (n++) * 1000) } });
  });

  const openOrgless = async (recordId = 'opp1', runId = 'run_1') => {
    const req: any = await svc.openNodeRequest({
      object: 'opportunity', recordId, runId, nodeId: 'approve_step',
      flowName: 'deal_approval',
      config: { approvers: [{ type: 'user' as const, value: 'u9' }], behavior: 'first_response' as const },
      record: { id: recordId, amount: 100 },
    }, ORGLESS_SUBMITTER);
    // Precondition pin: the row this family is about really is org-less.
    expect(req.organization_id ?? null).toBeNull();
    return req;
  };

  it('recall: the row IS mutated and the call throws READ_BACK_FAILED — not a success with request:null', async () => {
    const req = await openOrgless();
    await expect(svc.recall(req.id, { actorId: 'root' }, PLATFORM_ADMIN))
      .rejects.toThrow(/^READ_BACK_FAILED: /);
    // The refusal is about the echo only — the recall itself landed.
    const after = await svc.getRequest(req.id, SYS);
    expect(after?.status).toBe('recalled');
  });

  it('the refusal names the request and says the write was recorded, not rolled back', async () => {
    const req = await openOrgless();
    const err: any = await svc.recall(req.id, { actorId: 'root' }, PLATFORM_ADMIN)
      .then(() => null, (e: any) => e);
    expect(err).toBeTruthy();
    expect(String(err.message)).toMatch(/^READ_BACK_FAILED: /);
    expect(String(err.message)).toContain(`'${req.id}'`);
    expect(String(err.message)).toContain('was recorded');
    expect(String(err.message)).toContain('NOT rolled back');
  });

  it('decide: the override actor\'s decision lands and the echo refuses the same way', async () => {
    const req = await openOrgless();
    await expect(svc.decideNode(req.id, { decision: 'approve', actorId: 'root' }, PLATFORM_ADMIN))
      .rejects.toThrow(/^READ_BACK_FAILED: /);
    const after = await svc.getRequest(req.id, SYS);
    expect(after?.status).toBe('approved'); // the decision landed
  });

  it('comment (thread interaction): same refusal shape, for an org-scoped system context', async () => {
    const req = await openOrgless();
    // A system context that names an organization — what a flow running in one
    // carries — acts under the slot it names, and its echo narrows to 't1'.
    const ORG_SYSTEM = { isSystem: true, tenantId: 't1', positions: [], permissions: [] } as any;
    await expect(svc.comment(req.id, { actorId: 'u9', comment: 'reviewing' }, ORG_SYSTEM))
      .rejects.toThrow(/^READ_BACK_FAILED: /);
    const acts = await svc.listActions(req.id, SYS);
    // `[length - 1]`, not `.at(-1)`: this package's test layer type-checks under
    // lib ES2021 in the TEST_DEBT re-measure, where `.at` is a TS2550 (#5278).
    expect(acts[acts.length - 1]).toMatchObject({ action: 'comment', acted_as: 'u9' }); // the comment landed
  });

  it('an ordinary org-scoped slot holder does not read the org-less row, so the act doors answer it as a missing id — before any write', async () => {
    const req = await openOrgless();
    // The read door's own verdict first: the org narrowing hides the row.
    expect(await svc.getRequest(req.id, ORG_APPROVER)).toBeNull();
    const actionsBefore = (await svc.listActions(req.id, SYS)).length;
    await expect(svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, ORG_APPROVER))
      .rejects.toThrow(`REQUEST_NOT_FOUND: ${req.id}`);
    await expect(svc.comment(req.id, { actorId: 'u9', comment: 'reviewing' }, ORG_APPROVER))
      .rejects.toThrow(`REQUEST_NOT_FOUND: ${req.id}`);
    expect((await svc.getRequest(req.id, SYS))?.status).toBe('pending');
    expect(await svc.listActions(req.id, SYS)).toHaveLength(actionsBefore);
  });

  it('an org-scoped submitter does not read the org-less row either, so recall, remind, resubmit and comment answer it as a missing id — before any write', async () => {
    const req = await openOrgless();
    // The same person who submitted it, now acting inside organization 't1'.
    const ORG_SUBMITTER = { userId: 'u1', tenantId: 't1', positions: [], permissions: [] } as any;
    expect(await svc.getRequest(req.id, ORG_SUBMITTER)).toBeNull();
    const before = { ...(engine._tables['sys_approval_request'] ?? []).find((r: any) => r.id === req.id) };
    const actionsBefore = (await svc.listActions(req.id, SYS)).length;
    await expect(svc.recall(req.id, { actorId: 'u1' }, ORG_SUBMITTER))
      .rejects.toThrow(`REQUEST_NOT_FOUND: ${req.id}`);
    await expect(svc.remind(req.id, { actorId: 'u1' }, ORG_SUBMITTER))
      .rejects.toThrow(`REQUEST_NOT_FOUND: ${req.id}`);
    await expect(svc.resubmit(req.id, { actorId: 'u1' }, ORG_SUBMITTER))
      .rejects.toThrow(`REQUEST_NOT_FOUND: ${req.id}`);
    await expect(svc.comment(req.id, { actorId: 'u1', comment: 'any news?' }, ORG_SUBMITTER))
      .rejects.toThrow(`REQUEST_NOT_FOUND: ${req.id}`);
    expect((engine._tables['sys_approval_request'] ?? []).find((r: any) => r.id === req.id)).toEqual(before);
    expect(await svc.listActions(req.id, SYS)).toHaveLength(actionsBefore);
  });

  it('control: an org-less caller (trigger/system context shape) reads back fine — no narrowing, no refusal', async () => {
    const req = await openOrgless();
    const out = await svc.recall(req.id, { actorId: 'u1' }, ORGLESS_SUBMITTER);
    expect(out.request).not.toBeNull();
    expect(out.request.status).toBe('recalled');
  });

  it('control: an org-MATCHED caller on an org-stamped request reads back fine', async () => {
    const req: any = await svc.openNodeRequest({
      object: 'opportunity', recordId: 'opp2', runId: 'run_2', nodeId: 'approve_step',
      config: { approvers: [{ type: 'user' as const, value: 'u9' }], behavior: 'first_response' as const },
      record: { id: 'opp2' },
    }, CTX); // CTX carries tenantId 't1' → the row lands behind the 't1' wall
    expect(req.organization_id).toBe('t1');
    const out = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, ORG_APPROVER);
    expect(out.request.status).toBe('approved');
  });
});

describe('record-lock hook (node era)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;
  let n = 0;
  const baseTime = new Date('2026-01-15T10:00:00Z').getTime();

  beforeEach(async () => {
    engine = makeFakeEngine();
    n = 0;
    svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(baseTime + (n++) * 1000) } });
    bindApprovalLockHook(engine as any);
    await svc.openNodeRequest(openInput(['u9'], {}, { approvalStatusField: 'approval_status' }), CTX);
  });

  it('blocks a user edit to a record with a pending approval', async () => {
    await expect(
      engine.fire('beforeUpdate', {
        object: 'opportunity',
        input: { id: 'opp1', data: { amount: 200 } },
        session: { isSystem: false, positions: [], userId: 'u1' },
      }),
    ).rejects.toThrow(/RECORD_LOCKED/);
  });

  it('allows a status-mirror write (only the approvalStatusField changes)', async () => {
    await expect(
      engine.fire('beforeUpdate', {
        object: 'opportunity',
        input: { id: 'opp1', data: { approval_status: 'approved' } },
        session: { isSystem: false, positions: [] },
      }),
    ).resolves.toBeUndefined();
  });

  it('allows engine self-writes (system session)', async () => {
    await expect(
      engine.fire('beforeUpdate', {
        object: 'opportunity',
        input: { id: 'opp1', data: { amount: 200 } },
        session: { isSystem: true, positions: [] },
      }),
    ).resolves.toBeUndefined();
  });

  // ── #4839: there is NO admin exemption on the record lock ─────────
  //
  // The hook used to bypass on `session.roles.includes('admin')`. `roles` has no
  // producer (ObjectQL's `buildSession()` never writes it), so the branch was
  // dead and the lock has always applied to admins; the maintainer's ruling
  // deletes it rather than reviving it under the ADR-0095 vocabulary. An admin
  // releases a locked record through the audited #3424 rescue path
  // (recall / reject / reassign), never by editing the record under a live
  // approval. Both shapes below are pinned: the dead dialect must not come back,
  // and the live privilege vocabulary must not be wired in here instead.
  it.each(ADMIN_SESSIONS)('does NOT exempt %s from the record lock', async (_label, session) => {
    await expect(
      engine.fire('beforeUpdate', {
        object: 'opportunity',
        input: { id: 'opp1', data: { amount: 200 } },
        session,
      }),
    ).rejects.toThrow(/RECORD_LOCKED/);
  });

  it('does not lock records without a pending request', async () => {
    await expect(
      engine.fire('beforeUpdate', {
        object: 'opportunity',
        input: { id: 'other_record', data: { amount: 200 } },
        session: { isSystem: false, positions: [] },
      }),
    ).resolves.toBeUndefined();
  });

  // ── #3456 prevention half: the lock must not kill the run that owns it ──

  it('allows the OWNING run to write its own target record', async () => {
    await expect(
      engine.fire('beforeUpdate', {
        object: 'opportunity',
        input: { id: 'opp1', data: { amount: 200 } },
        // Neither elevated nor admin — the exemption rides on run identity
        // alone, so a `runAs:'user'` run stays RLS-scoped while it writes.
        session: { isSystem: false, positions: [], userId: 'u1' },
        provenance: { flowRunId: 'run_1' },
      }),
    ).resolves.toBeUndefined();
  });

  // #3712 — the residual #3703 left open. A schedule-triggered run resolves NO
  // principal, so it arrives with no session at all; provenance is the only
  // thing it carries, and the exemption must key on that rather than on an
  // identity the run does not have.
  it('allows an identity-less (schedule-triggered) owning run — no session at all', async () => {
    await expect(
      engine.fire('beforeUpdate', {
        object: 'opportunity',
        input: { id: 'opp1', data: { amount: 200 } },
        provenance: { flowRunId: 'run_1' },
      }),
    ).resolves.toBeUndefined();
  });

  it('still blocks a DIFFERENT run writing the locked record', async () => {
    await expect(
      engine.fire('beforeUpdate', {
        object: 'opportunity',
        input: { id: 'opp1', data: { amount: 200 } },
        session: { isSystem: false, positions: [], userId: 'u1' },
        provenance: { flowRunId: 'run_other' },
      }),
    ).rejects.toThrow(/RECORD_LOCKED/);
  });

  it('still blocks an identity-less caller with no provenance at all', async () => {
    // The bare-kernel / no-context write. Nothing to match, nothing exempted.
    await expect(
      engine.fire('beforeUpdate', {
        object: 'opportunity',
        input: { id: 'opp1', data: { amount: 200 } },
      }),
    ).rejects.toThrow(/RECORD_LOCKED/);
  });

  it('does not exempt anyone when the pending request carries no run id', async () => {
    // A request with no owning run has nothing to match against — a stray
    // `flowRunId` must not become a skeleton key.
    engine._tables['sys_approval_request'][0].flow_run_id = null;
    await expect(
      engine.fire('beforeUpdate', {
        object: 'opportunity',
        input: { id: 'opp1', data: { amount: 200 } },
        session: { isSystem: false, positions: [], userId: 'u1' },
        provenance: { flowRunId: 'run_1' },
      }),
    ).rejects.toThrow(/RECORD_LOCKED/);
  });

  it('unbindAllHooks removes the lock hook', () => {
    expect(unbindAllHooks(engine as any)).toBe(1);
    expect(engine._hooks['beforeUpdate']).toHaveLength(0);
  });
});

// ── #4778: the lock has to survive a PREDICATE (multi) update ────────────
//
// `engine.update()` extracts `input.id` only from a SCALAR `where.id`; every
// other predicate is a multi-row write that routes to `updateMany` and reaches
// the hook with NO id. The hook used to open with `if (!id) return`, reading
// "no row was resolved" as "nothing to authorize" when the truth was "nothing
// was ever queried" (the #4757 / #4630 fail-open shape). Rewriting the very
// same edit as `multi: true` then walked past the lock with NO privilege at
// all — no admin, no isSystem, no `lockRecord: false`, no whitelisted field.
//
// Both halves are pinned here, because extending a guard to more rows fails
// the other way just as easily: the refusals AND every exemption, on both
// predicate shapes.
describe('record-lock hook — predicate (multi) updates (#4778)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;
  let n = 0;
  const baseTime = new Date('2026-01-15T10:00:00Z').getTime();

  /** The two shapes that carry no `input.id` and used to bypass the lock. */
  const SHAPES: Array<[string, any]> = [
    ['an id-operator predicate', { id: { $in: ['opp1'] } }],
    ['a non-id predicate', { stage: 'new' }],
  ];

  const USER = { isSystem: false, positions: [], userId: 'u1' };

  /** A `multi: true` update, i.e. the ctx the engine builds for `updateMany`. */
  const predicateUpdate = (
    where: any,
    data: Record<string, unknown>,
    rest: Record<string, unknown> = {},
  ) =>
    engine.fire('beforeUpdate', {
      object: 'opportunity',
      input: { data, options: { ...(where === undefined ? {} : { where }), multi: true } },
      session: USER,
      ...rest,
    });

  /** Re-open the pending request with a different node-config snapshot. */
  const reopenWith = async (configExtra: Record<string, any>) => {
    engine._tables['sys_approval_request'] = [];
    engine._tables['sys_approval_action'] = [];
    await svc.openNodeRequest(
      openInput(['u9'], {}, { approvalStatusField: 'approval_status', ...configExtra }),
      CTX,
    );
  };

  beforeEach(async () => {
    engine = makeFakeEngine();
    n = 0;
    svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(baseTime + (n++) * 1000) } });
    bindApprovalLockHook(engine as any);
    await svc.openNodeRequest(openInput(['u9'], {}, { approvalStatusField: 'approval_status' }), CTX);
    // `opp1` carries the pending request; `opp2` is an unlocked neighbour that
    // the same predicates also match.
    engine._tables['opportunity'] = [
      { id: 'opp1', amount: 100, stage: 'new' },
      { id: 'opp2', amount: 100, stage: 'new' },
    ];
  });

  // ── the hole itself ───────────────────────────────────────────────

  it.each(SHAPES)('blocks %s that reaches the locked record', async (_label, where) => {
    await expect(predicateUpdate(where, { amount: 999 })).rejects.toThrow(/RECORD_LOCKED/);
  });

  it('blocks an unscoped whole-table update — no predicate at all', async () => {
    // `updateMany` gets an AST of `{ object }`, i.e. every row, so every locked
    // row of the object is in reach. "No predicate" is the widest write there
    // is; it must not be the one that reads as "nothing to authorize".
    await expect(predicateUpdate(undefined, { amount: 999 })).rejects.toThrow(/RECORD_LOCKED/);
  });

  /**
   * [#18153] This used to assert `record 'opp1' of 'opportunity' is locked` —
   * the defect itself: the sentence the console copies into a toast carried the
   * internal record id and the object's API name. It now names the record the
   * way its object declares it, and the two identifiers move to the console.
   *
   * The whole input to that sentence is the pair set up here: ONE registry read
   * (`getSchema`, in-memory) and the pre-image the real engine already binds on
   * `ctx.previous`. No read was added on the deny path.
   */
  it('names the locked record by its LABEL and demotes the id to the console (#18153)', async () => {
    (engine as any).getSchema = (object: string) => (object === 'opportunity'
      ? {
          name: 'opportunity', label: 'Opportunity', nameField: 'name',
          fields: { id: { type: 'text' }, name: { type: 'text' } },
        }
      : undefined);
    unbindAllHooks(engine as any);
    const info: string[] = [];
    bindApprovalLockHook(engine as any, { warn: () => {}, info: (m: any) => info.push(String(m)) });
    const previous = { id: 'opp1', name: 'Acme renewal' };

    let body = '';
    try {
      await predicateUpdate({ stage: 'new' }, { amount: 999 }, { previous });
    } catch (e: any) { body = String(e?.message); }

    expect(body).toBe(
      "RECORD_LOCKED: Opportunity 'Acme renewal' is locked while an approval is in progress, " +
      'and cannot be edited until that approval is complete',
    );
    // Stated as an absence as well, because that is what the card asked for.
    expect(body).not.toContain('opp1');
    expect(body).not.toContain('opportunity');
    // Not deleted — MOVED. A support path still reads both off the console.
    expect(info.some(l => l.includes('opp1') && l.includes('opportunity'))).toBe(true);
  });

  // ── and it must not over-block: a lock is a PER-ROW verdict ────────

  it('allows a predicate that reaches only unlocked rows', async () => {
    await expect(predicateUpdate({ id: { $in: ['opp2'] } }, { amount: 999 })).resolves.toBeUndefined();
  });

  it('allows a non-id predicate that matches no locked row', async () => {
    // `opp1` is `stage: 'new'`, so this predicate misses it. Resolving the row
    // set is what makes the difference between refusing this write and
    // refusing every bulk update on an object that has any approval open.
    await expect(predicateUpdate({ stage: 'closed' }, { amount: 999 })).resolves.toBeUndefined();
  });

  it('never scans an object that has no pending approval at all', async () => {
    engine._finds.length = 0;
    await expect(
      engine.fire('beforeUpdate', {
        object: 'other_object',
        input: { data: { amount: 999 }, options: { where: { stage: 'new' }, multi: true } },
        session: USER,
      }),
    ).resolves.toBeUndefined();
    // One bookkeeping probe, and nothing else: the bound is on locked records,
    // so a mass update of unlocked rows costs a single query.
    expect(engine._finds.map(f => f.object)).toEqual(['sys_approval_request']);
  });

  // ── fail closed when the row set cannot be decided ─────────────────

  it('fails closed past the 1000-record bound', async () => {
    for (let i = 0; i < 1001; i++) {
      engine._tables['sys_approval_request'].push({
        id: `extra_${i}`,
        object_name: 'opportunity',
        record_id: `bulk_${i}`,
        status: 'pending',
        node_config_json: JSON.stringify({ lockRecord: true }),
      });
    }
    await expect(predicateUpdate({ stage: 'new' }, { amount: 999 }))
      .rejects.toThrow(/RECORD_LOCKED.*more than 1000/s);
  });

  it('fails closed when the match set cannot be resolved', async () => {
    const realFind = engine.find.bind(engine);
    engine.find = (async (object: string, options?: any) => {
      if (object === 'opportunity') throw new Error('driver unavailable');
      return realFind(object, options);
    }) as typeof engine.find;
    await expect(predicateUpdate({ stage: 'new' }, { amount: 999 }))
      .rejects.toThrow(/RECORD_LOCKED.*cannot determine which rows/s);
  });

  // ── every exemption moves with the guard (the other failure mode) ──

  it.each(SHAPES)('allows engine self-writes (system session) via %s', async (_label, where) => {
    await expect(
      predicateUpdate(where, { amount: 999 }, { session: { isSystem: true, positions: [] } }),
    ).resolves.toBeUndefined();
  });

  // #4839 — the deny half moves with the guard too: no admin shape is exempt on
  // the predicate path either, so a `multi: true` rewrite cannot become the
  // admin bypass the by-id path no longer has.
  it.each(
    SHAPES.flatMap(([sLabel, where]) =>
      ADMIN_SESSIONS.map(([aLabel, session]) => [`${aLabel} via ${sLabel}`, where, session] as const),
    ),
  )('does NOT exempt %s', async (_label, where, session) => {
    await expect(predicateUpdate(where, { amount: 999 }, { session })).rejects.toThrow(/RECORD_LOCKED/);
  });

  it.each(SHAPES)('allows a status-mirror write via %s', async (_label, where) => {
    await expect(predicateUpdate(where, { approval_status: 'approved' })).resolves.toBeUndefined();
  });

  it.each(SHAPES)('allows the OWNING run to write its own target record via %s', async (_label, where) => {
    await expect(
      predicateUpdate(where, { amount: 999 }, { provenance: { flowRunId: 'run_1' } }),
    ).resolves.toBeUndefined();
  });

  it.each(SHAPES)('allows the write when the node opted out of the lock, via %s', async (_label, where) => {
    await reopenWith({ lockRecord: false });
    await expect(predicateUpdate(where, { amount: 999 })).resolves.toBeUndefined();
  });

  // ── …and the exemptions stay as narrow as on the by-id path ────────

  it('still blocks a DIFFERENT run on the predicate path', async () => {
    await expect(
      predicateUpdate({ stage: 'new' }, { amount: 999 }, { provenance: { flowRunId: 'run_other' } }),
    ).rejects.toThrow(/RECORD_LOCKED/);
  });

  it('still blocks a mirror write that changes anything else too', async () => {
    await expect(
      predicateUpdate({ stage: 'new' }, { approval_status: 'approved', amount: 999 }),
    ).rejects.toThrow(/RECORD_LOCKED/);
  });

  it('still blocks an identity-less caller with no provenance at all', async () => {
    await expect(
      engine.fire('beforeUpdate', {
        object: 'opportunity',
        input: { data: { amount: 999 }, options: { where: { stage: 'new' }, multi: true } },
      }),
    ).rejects.toThrow(/RECORD_LOCKED/);
  });

  it('judges a multi-row write by EACH request it reaches', async () => {
    // Two records, two independent approvals: one opted out of the lock, one
    // did not. A predicate spanning both is refused by the one that locks.
    engine._tables['sys_approval_request'].push({
      id: 'req_2',
      object_name: 'opportunity',
      record_id: 'opp2',
      status: 'pending',
      flow_run_id: 'run_2',
      node_config_json: JSON.stringify({ lockRecord: false }),
    });
    unbindAllHooks(engine as any);
    const info: string[] = [];
    bindApprovalLockHook(engine as any, { warn: () => {}, info: (m: any) => info.push(String(m)) });

    await expect(predicateUpdate({ id: { $in: ['opp2'] } }, { amount: 999 })).resolves.toBeUndefined();
    await expect(predicateUpdate({ id: { $in: ['opp1', 'opp2'] } }, { amount: 999 }))
      .rejects.toThrow(/RECORD_LOCKED/);
    // [#18153] WHICH of the two requests refused is no longer decidable from the
    // user-facing sentence — the id left it on purpose — so the discriminator
    // moves to the console line the refusal writes. Without it this test would
    // pass on a refusal raised by `opp2`'s opted-OUT request, which is the exact
    // confusion it exists to rule out.
    expect(info.filter(l => l.includes("record 'opp1'"))).toHaveLength(1);
    expect(info.some(l => l.includes("record 'opp2'"))).toBe(false);
  });

  it('ignores a request that is no longer pending', async () => {
    engine._tables['sys_approval_request'][0].status = 'approved';
    await expect(predicateUpdate({ stage: 'new' }, { amount: 999 })).resolves.toBeUndefined();
  });
});

// ── #3456 recovery half: release records held by a dead approval run ──
//
// The prevention half above stops a run from dying on its own lock. This sweep
// covers the runs that die anyway — including a process crash, which no in-band
// handler can clean up because the process that would run it is gone.
//
// The load-bearing property is what it must NOT do: a run merely *paused* on its
// approval is the normal state of every live request, so anything short of an
// explicit terminal status has to be read as "alive".
describe('ApprovalService — dead-run release (#3456)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;
  let n = 0;
  const baseTime = new Date('2026-01-15T10:00:00Z').getTime();

  /** Attach an automation surface whose `getRun` answers with `status`. */
  const withRunStatus = (status: string | null) =>
    svc.attachAutomation({ getRun: async () => (status == null ? null : { status }) } as any);

  const requestRow = () => engine._tables['sys_approval_request'][0];

  beforeEach(async () => {
    engine = makeFakeEngine();
    n = 0;
    svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(baseTime + (n++) * 1000) } });
    bindApprovalLockHook(engine as any);
    await svc.openNodeRequest(openInput(['u9'], {}, { approvalStatusField: 'approval_status' }), CTX);
    engine._tables['opportunity'] = [{ id: 'opp1', amount: 100 }];
  });

  it('releases a pending request whose owning run failed', async () => {
    withRunStatus('failed');
    expect(await svc.releaseDeadRunRequests()).toEqual({ scanned: 1, released: 1 });
    expect(requestRow().status).toBe('recalled');
    expect(requestRow().pending_approvers).toBeNull();
    expect(requestRow().completed_at).toBeTruthy();
  });

  it('audits the release as a dead-run abandonment, not a submitter recall', async () => {
    withRunStatus('failed');
    await svc.releaseDeadRunRequests();
    const action = engine._tables['sys_approval_action'].find((a: any) => a.action === 'recall');
    expect(action).toBeTruthy();
    // ADR-0118 D1: a sweep is no user — no person, never a sentinel. What sets
    // it apart from a submitter's recall (which records the submitter) is that
    // it records nobody and names the dead run and its status.
    expect(action.actor_id).toBeNull();
    expect(action.comment).toMatch(/run_1/);
    expect(action.comment).toMatch(/failed/);
  });

  it('actually unlocks the record — a plain user edit succeeds afterwards', async () => {
    // The end-to-end point of the whole sweep.
    const edit = () => engine.fire('beforeUpdate', {
      object: 'opportunity',
      input: { id: 'opp1', data: { amount: 200 } },
      session: { isSystem: false, positions: [], userId: 'u1' },
    });
    await expect(edit()).rejects.toThrow(/RECORD_LOCKED/);   // held by the dead run
    withRunStatus('failed');
    await svc.releaseDeadRunRequests();
    await expect(edit()).resolves.toBeUndefined();            // released
  });

  it('mirrors the configured status field on release', async () => {
    withRunStatus('failed');
    await svc.releaseDeadRunRequests();
    expect(engine._tables['opportunity'][0].approval_status).toBe('recalled');
  });

  it('leaves a PAUSED run alone — that is a live approval', async () => {
    withRunStatus('paused');
    expect(await svc.releaseDeadRunRequests()).toEqual({ scanned: 1, released: 0 });
    expect(requestRow().status).toBe('pending');
  });

  it.each([
    ['an unknown run (null)', null],
    ['an unrecognised status', 'reticulating_splines'],
    ['a still-running run', 'running'],
  ])('leaves the request pending for %s', async (_label, status) => {
    withRunStatus(status as any);
    expect(await svc.releaseDeadRunRequests()).toEqual({ scanned: 1, released: 0 });
    expect(requestRow().status).toBe('pending');
  });

  it('leaves the request pending when getRun throws', async () => {
    svc.attachAutomation({ getRun: async () => { throw new Error('engine unreachable'); } } as any);
    expect(await svc.releaseDeadRunRequests()).toEqual({ scanned: 1, released: 0 });
    expect(requestRow().status).toBe('pending');
  });

  it('is a no-op with no automation engine attached', async () => {
    expect(await svc.releaseDeadRunRequests()).toEqual({ scanned: 0, released: 0 });
    expect(requestRow().status).toBe('pending');
  });

  it('is a no-op when the surface has no getRun (older engine)', async () => {
    svc.attachAutomation({ resume: async () => undefined } as any);
    expect(await svc.releaseDeadRunRequests()).toEqual({ scanned: 0, released: 0 });
    expect(requestRow().status).toBe('pending');
  });

  it('skips a request with no owning run', async () => {
    requestRow().flow_run_id = null;
    withRunStatus('failed');
    expect(await svc.releaseDeadRunRequests()).toEqual({ scanned: 1, released: 0 });
    expect(requestRow().status).toBe('pending');
  });

  it.each(['completed', 'cancelled', 'timed_out'])(
    'releases on the other terminal status %s', async (status) => {
      // A terminal run can never decide its request, whatever ended it — a
      // `completed` one means someone resumed the run out of band.
      withRunStatus(status);
      expect(await svc.releaseDeadRunRequests()).toEqual({ scanned: 1, released: 1 });
      expect(requestRow().status).toBe('recalled');
    },
  );

  it('one unreadable request does not stop the sweep', async () => {
    await svc.openNodeRequest(
      { ...openInput(['u9']), recordId: 'opp2', runId: 'run_2' } as any, CTX,
    );
    let call = 0;
    svc.attachAutomation({
      getRun: async () => { call++; if (call === 1) throw new Error('boom'); return { status: 'failed' }; },
    } as any);
    expect(await svc.releaseDeadRunRequests()).toEqual({ scanned: 2, released: 1 });
  });
});

// ── Out-of-office auto-skip (#1322 M1/M4) ─────────────────────────────
//
// When a resolved individual approver has declared an active OOO delegation,
// the slot is rerouted to the delegate at resolution time (never a background
// job), audited as `ooo_substitute`, and both parties are notified. Group /
// graph approvers (position/team/department/tier) are left untouched.
describe('ApprovalService — out-of-office delegation (#1322)', () => {
  // Mid-window instant for the issue's own example (leave 5/26–5/30).
  const OOO_NOW = new Date('2026-05-27T10:00:00Z').getTime();
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;
  let emitted: any[];

  function seedDelegation(rows: Array<Record<string, any>>) {
    engine._tables['sys_approval_delegation'] = rows.map((r, i) => ({
      id: `del${i}`,
      organization_id: 't1',
      valid_from: '2026-05-26T00:00:00Z',
      valid_until: '2026-05-30T00:00:00Z',
      reason: 'Annual leave',
      ...r,
    }));
  }

  beforeEach(() => {
    engine = makeFakeEngine();
    emitted = [];
    svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(OOO_NOW) } });
    svc.attachMessaging({ emit: async (m: any) => { emitted.push(m); } });
  });

  it('type:user — reroutes an out-of-office approver to the delegate', async () => {
    seedDelegation([{ delegator_id: 'alice', delegate_id: 'bob' }]);
    const req = await svc.openNodeRequest(openInput(['alice']), CTX);
    expect(req.pending_approvers).toEqual(['bob']);
  });

  it('records an ooo_substitute audit action with "A → B — reason"', async () => {
    seedDelegation([{ delegator_id: 'alice', delegate_id: 'bob' }]);
    await svc.openNodeRequest(openInput(['alice']), CTX);
    const sub = engine._tables['sys_approval_action'].find((a: any) => a.action === 'ooo_substitute');
    expect(sub).toBeTruthy();
    expect(sub.comment).toBe('alice → bob — Annual leave');
    expect(sub.actor_id).toBeNull(); // system-recorded reroute, no human actor
  });

  it('notifies both the delegate and the skipped approver', async () => {
    seedDelegation([{ delegator_id: 'alice', delegate_id: 'bob' }]);
    await svc.openNodeRequest(openInput(['alice']), CTX);
    const to = emitted.find(e => e.topic === 'approval.ooo_substituted');
    const from = emitted.find(e => e.topic === 'approval.ooo_skipped');
    expect(to?.audience).toEqual(['bob']);
    expect(from?.audience).toEqual(['alice']);
  });

  it('does not reroute before valid_from (window not yet open)', async () => {
    seedDelegation([{ delegator_id: 'alice', delegate_id: 'bob', valid_from: '2026-05-28T00:00:00Z' }]);
    const req = await svc.openNodeRequest(openInput(['alice']), CTX);
    expect(req.pending_approvers).toEqual(['alice']);
    expect(engine._tables['sys_approval_action'].some((a: any) => a.action === 'ooo_substitute')).toBe(false);
  });

  it('does not reroute at/after valid_until (half-open window)', async () => {
    seedDelegation([{ delegator_id: 'alice', delegate_id: 'bob', valid_until: '2026-05-27T10:00:00Z' }]);
    const req = await svc.openNodeRequest(openInput(['alice']), CTX);
    expect(req.pending_approvers).toEqual(['alice']);
  });

  it('type:field — reroutes the user stored in the record field', async () => {
    seedDelegation([{ delegator_id: 'alice', delegate_id: 'bob' }]);
    const input = {
      ...openInput([]),
      record: { id: 'opp1', reviewer: 'alice' },
      config: { approvers: [{ type: 'field', value: 'reviewer' }], behavior: 'first_response', lockRecord: true },
    };
    const req = await svc.openNodeRequest(input as any, CTX);
    expect(req.pending_approvers).toEqual(['bob']);
  });

  it('type:field (multi-select) — reroutes each out-of-office user independently (#3447)', async () => {
    // Pre-#3447 the array was stringified to one bogus id ('alice,dave'), which
    // matched no delegation — OOO silently no-op'd. Fanned out, alice → bob
    // applies and dave is left untouched.
    seedDelegation([{ delegator_id: 'alice', delegate_id: 'bob' }]);
    const input = {
      ...openInput([]),
      record: { id: 'opp1', reviewers: ['alice', 'dave'] },
      config: { approvers: [{ type: 'field', value: 'reviewers' }], behavior: 'unanimous', lockRecord: true },
    };
    const req = await svc.openNodeRequest(input as any, CTX);
    expect(req.pending_approvers.sort()).toEqual(['bob', 'dave']);
  });

  it('type:manager — reroutes when the resolved manager is out of office', async () => {
    putAccounts(engine, { id: 'carol', manager_id: 'alice' });
    seedDelegation([{ delegator_id: 'alice', delegate_id: 'bob' }]);
    const input = {
      ...openInput([]),
      record: { id: 'opp1', owner_id: 'carol' },
      config: { approvers: [{ type: 'manager', value: 'owner_id' }], behavior: 'first_response', lockRecord: true },
    };
    const req = await svc.openNodeRequest(input as any, CTX);
    expect(req.pending_approvers).toEqual(['bob']);
  });

  it('follows a delegation chain A → B → C', async () => {
    seedDelegation([
      { delegator_id: 'alice', delegate_id: 'bob' },
      { delegator_id: 'bob', delegate_id: 'carol' },
    ]);
    const req = await svc.openNodeRequest(openInput(['alice']), CTX);
    expect(req.pending_approvers).toEqual(['carol']);
    expect(engine._tables['sys_approval_action'].filter((a: any) => a.action === 'ooo_substitute')).toHaveLength(2);
  });

  it('stops on a cycle A → B → A without looping', async () => {
    seedDelegation([
      { delegator_id: 'alice', delegate_id: 'bob' },
      { delegator_id: 'bob', delegate_id: 'alice' },
    ]);
    const req = await svc.openNodeRequest(openInput(['alice']), CTX);
    expect(req.pending_approvers).toEqual(['bob']);
  });

  it('ignores a self-delegation (A → A)', async () => {
    seedDelegation([{ delegator_id: 'alice', delegate_id: 'alice' }]);
    const req = await svc.openNodeRequest(openInput(['alice']), CTX);
    expect(req.pending_approvers).toEqual(['alice']);
    expect(engine._tables['sys_approval_action'].some((a: any) => a.action === 'ooo_substitute')).toBe(false);
  });

  it('leaves approvers unchanged when there is no active delegation', async () => {
    const req = await svc.openNodeRequest(openInput(['alice']), CTX);
    expect(req.pending_approvers).toEqual(['alice']);
  });

  it('does not OOO-substitute group-routed (position) approvers', async () => {
    engine._tables['sys_user_position'] = [{ id: 'up1', user_id: 'alice', position: 'sales_manager', organization_id: 't1' }];
    seedDelegation([{ delegator_id: 'alice', delegate_id: 'bob' }]);
    const input = {
      ...openInput([]),
      config: { approvers: [{ type: 'position', value: 'sales_manager' }], behavior: 'first_response', lockRecord: true },
    };
    const req = await svc.openNodeRequest(input as any, CTX);
    // Position-routed leave is ADR-0091's job, not this path: the holder stays.
    expect(req.pending_approvers).toEqual(['alice']);
  });

  it('respects tenant scope: a rule scoped to another org does not apply', async () => {
    seedDelegation([{ delegator_id: 'alice', delegate_id: 'bob', organization_id: 't2' }]);
    const req = await svc.openNodeRequest(openInput(['alice']), CTX);
    expect(req.pending_approvers).toEqual(['alice']);
  });

  // ADR-0131 D1: an organization-less row is no "every organization" rule.
  // The full matrix, per posture, is `ooo-delegation-organization.test.ts`.
  it('an organization-less rule reroutes nothing, in the request tenant or any other', async () => {
    seedDelegation([{ delegator_id: 'alice', delegate_id: 'bob', organization_id: null }]);
    const req = await svc.openNodeRequest(openInput(['alice']), CTX);
    expect(req.pending_approvers).toEqual(['alice']);
    expect(engine._tables['sys_approval_action'].some((a: any) => a.action === 'ooo_substitute')).toBe(false);
  });
});

// ── Delegation self-service write guard (#1322 follow-up) ─────────────
//
// sys_approval_delegation is apiEnabled CRUD; a member must not be able to
// forge a delegation for someone else (delegator_id = victim) and reroute the
// victim's approvals. The guard forces delegator_id == acting user for EVERY
// non-system write — since #4839 there is no admin exemption, only the system
// context bypasses. On an update the STORED row decides: someone who is not its
// delegator may only end it early. Who may reach a row is the platform's row
// policy (not exercised here).
describe('sys_approval_delegation write guard (#1322)', () => {
  const DEL = 'sys_approval_delegation';
  let engine: ReturnType<typeof makeFakeEngine>;

  beforeEach(() => {
    engine = makeFakeEngine();
    bindDelegationWriteGuard(engine as any);
  });

  const fireInsert = (data: any, session: any) =>
    (engine as any).fire('beforeInsert', { object: DEL, input: { data }, session });
  /**
   * The engine binds the stored row as `previous` on every update it dispatches
   * (by id, and per matched row of a predicate update). `null` leaves it unbound.
   */
  const fireUpdate = (data: any, session: any, stored: any = { delegator_id: session?.userId }) =>
    (engine as any).fire('beforeUpdate', {
      object: DEL,
      input: { id: data?.id ?? 'd1', data },
      session,
      ...(stored === null ? {} : { previous: { id: 'd1', delegate_id: 'u2', ...stored } }),
    });
  /** What the guard answered: `null` when it let the write through, else its envelope. */
  const verdictOf = async (run: Promise<unknown>) =>
    run.then(() => null, (e: any) => ({ code: e.code, statusCode: e.statusCode, userMessage: e.userMessage }));
  const member = (userId?: string) => ({ isSystem: false, roles: [], ...(userId ? { userId } : {}) });

  it('allows a member to create their own delegation', async () => {
    await expect(fireInsert({ delegator_id: 'u1', delegate_id: 'u2' }, member('u1'))).resolves.toBeUndefined();
  });

  it('rejects a member forging a delegation for someone else', async () => {
    await expect(fireInsert({ delegator_id: 'victim', delegate_id: 'u1' }, member('u1'))).rejects.toThrow(/FORBIDDEN/);
  });

  it('stamps the caller as delegator when omitted on insert', async () => {
    const data: any = { delegate_id: 'u2' };
    await fireInsert(data, member('u1'));
    expect(data.delegator_id).toBe('u1');
  });

  it('rejects an unauthenticated non-system insert', async () => {
    await expect(fireInsert({ delegate_id: 'u2' }, member())).rejects.toThrow(/FORBIDDEN/);
  });

  it('bypasses the guard for system context', async () => {
    await expect(fireInsert({ delegator_id: 'victim', delegate_id: 'u1' }, { isSystem: true })).resolves.toBeUndefined();
  });

  // ── #4839: delegation is SELF-MANAGED — no admin exemption ────────
  //
  // The guard used to bypass on `roles.includes('admin')` so an admin could
  // declare a delegation on someone else's behalf. Evidence decided this
  // (maintainer's ruling, point 2): a delegation is consulted only while a
  // request is being OPENED (`applyOooDelegation` inside `resolveApproverSpec`),
  // so it could never have handled the approvals an unavailable approver is
  // ALREADY holding — and for those the sanctioned, `isOverrideActor`-gated
  // path exists (`reassign` / `recall` / `decideNode` reject). See
  // `admin-exemption-retired.test.ts` for that coverage, executed.
  it.each(ADMIN_SESSIONS)('does NOT let %s forge a delegation for someone else', async (_label, session) => {
    await expect(
      fireInsert({ delegator_id: 'victim', delegate_id: 'u2' }, { ...session, userId: 'admin1' }),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it.each(ADMIN_SESSIONS)('does NOT let %s relabel an existing delegation on update', async (_label, session) => {
    await expect(
      fireUpdate({ id: 'd1', delegator_id: 'victim' }, { ...session, userId: 'admin1' }),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('still lets an admin declare their OWN delegation — the guard is about the delegator, not the caller', async () => {
    await expect(
      fireInsert({ delegator_id: 'admin1', delegate_id: 'u2' },
        { isSystem: false, userId: 'admin1', permissions: ['admin_full_access'], positions: [] }),
    ).resolves.toBeUndefined();
  });

  it('rejects a member relabelling delegator on update', async () => {
    await expect(fireUpdate({ id: 'd1', delegator_id: 'victim' }, member('u1'))).rejects.toThrow(/FORBIDDEN/);
  });

  it('allows a member update that does not touch delegator_id', async () => {
    await expect(fireUpdate({ id: 'd1', valid_until: '2026-06-01T00:00:00Z' }, member('u1'))).resolves.toBeUndefined();
  });

  // ── Someone else's row: end it early, and nothing else ────────────
  const VICTIM = { delegator_id: 'victim' };
  const END = '2026-06-10T00:00:00.000Z';
  const REFUSED = {
    code: 'FORBIDDEN', statusCode: 403, userMessage: BUILTIN_OPERATION_MESSAGES.en.approval_delegation_not_delegator,
  };

  it.each(ADMIN_SESSIONS)('lets %s only end someone else\'s delegation early', async (_label, session) => {
    const stored = { ...VICTIM, valid_until: END };
    expect(await verdictOf(fireUpdate({ delegate_id: 'u3' }, session, stored))).toEqual(REFUSED);
    expect(await verdictOf(fireUpdate({ valid_until: '2026-06-11T00:00:00Z' }, session, stored))).toEqual(REFUSED);
    expect(await verdictOf(fireUpdate({ valid_until: '2026-06-09T00:00:00Z' }, session, stored))).toBeNull();
  });

  it.each([
    ['an ISO string', END],
    ['an ISO string with an offset', '2026-06-10T02:00:00+02:00'],
    ['a Date', new Date(END)],
    ['epoch milliseconds', Date.parse(END)],
  ])('compares the new end with an end stored as %s', async (_label, valid_until) => {
    const stored = { ...VICTIM, valid_until };
    const at = (ms: number) => new Date(Date.parse(END) + ms);
    for (const spelled of [(d: Date) => d, (d: Date) => d.toISOString()]) {
      expect(await verdictOf(fireUpdate({ valid_until: spelled(at(-1)) }, member('u1'), stored))).toBeNull();
      expect(await verdictOf(fireUpdate({ valid_until: spelled(at(1)) }, member('u1'), stored))).toEqual(REFUSED);
    }
  });

  it('refuses an end it cannot compare: an unreadable stored end, an unreadable or empty new one', async () => {
    for (const valid_until of [END, 'soon']) {
      expect(await verdictOf(fireUpdate({ valid_until }, member('u1'), { ...VICTIM, valid_until: 'garbage' }))).toEqual(REFUSED);
    }
    for (const valid_until of ['soon', '', null, undefined, {}, Number.NaN, new Date(Number.NaN)]) {
      expect(await verdictOf(fireUpdate({ valid_until }, member('u1'), { ...VICTIM, valid_until: END }))).toEqual(REFUSED);
    }
  });

  it('only a window bound is compared as an instant: any other column is compared as written', async () => {
    const stored = { ...VICTIM, reason: '2026-06-10', valid_from: '2026-06-10', valid_until: null };
    expect(await verdictOf(fireUpdate({ valid_from: END }, member('u1'), stored))).toBeNull();
    expect(await verdictOf(fireUpdate({ reason: END }, member('u1'), stored))).toEqual(REFUSED);
  });

  it('a new end with no zone is read as UTC, as it is stored', async () => {
    const zone = process.env.TZ;
    process.env.TZ = 'Asia/Shanghai'; // UTC+8: read as local time, 00:30 would be the day before
    try {
      const stored = { ...VICTIM, valid_until: END };
      expect(await verdictOf(fireUpdate({ valid_until: '2026-06-10T00:30:00' }, member('u1'), stored))).toEqual(REFUSED);
      expect(await verdictOf(fireUpdate({ valid_until: '2026-06-09T23:30:00' }, member('u1'), stored))).toBeNull();
    } finally {
      if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
    }
  });

  it('refuses an update whose stored row it was not handed, and lets a system write through', async () => {
    expect(await verdictOf(fireUpdate({ valid_until: END }, member('u1'), null))).toEqual(REFUSED);
    expect(await verdictOf(fireUpdate({ delegate_id: 'u3' }, { isSystem: true }, null))).toBeNull();
  });

  it('a caller with no user id owns no row, one with no delegator included', async () => {
    expect(await verdictOf(fireUpdate({ delegate_id: 'u3' }, member(), { delegator_id: null }))).toEqual(REFUSED);
    expect(await verdictOf(fireUpdate({ delegate_id: 'u3' }, member(), { delegator_id: '' }))).toEqual(REFUSED);
  });

  it('the engine\'s own update stamp and the row\'s id are not changes', async () => {
    const stamp = { id: 'd1', updated_at: '2026-06-01T00:00:00Z', updated_by: 'u1' };
    const stored = { ...VICTIM, valid_until: END, updated_at: null, updated_by: 'victim' };
    expect(await verdictOf(fireUpdate({ ...stamp, valid_until: '2026-06-09T00:00:00Z' }, member('u1'), stored))).toBeNull();
    expect(await verdictOf(fireUpdate({ ...stamp, reason: 'x' }, member('u1'), stored))).toEqual(REFUSED);
  });

  it('words the refusal in the writer\'s language, a deployment\'s own wording first', async () => {
    const zh = { ...member('u1'), locale: 'zh-CN' };
    expect((await verdictOf(fireUpdate({ reason: 'x' }, zh, VICTIM)))?.userMessage)
      .toBe(BUILTIN_OPERATION_MESSAGES['zh-CN'].approval_delegation_not_delegator);
    engine = makeFakeEngine();
    bindDelegationWriteGuard(engine as any, undefined, () => ({
      t: (key: string) => (key === 'errors.approval_delegation_not_delegator' ? '本公司的说法' : key),
    }) as any);
    expect((await verdictOf(fireUpdate({ reason: 'x' }, zh, VICTIM)))?.userMessage).toBe('本公司的说法');
  });

  it('rejects a batch insert if any row names a foreign delegator', async () => {
    await expect(fireInsert(
      [{ delegator_id: 'u1', delegate_id: 'u2' }, { delegator_id: 'victim', delegate_id: 'u3' }],
      member('u1'),
    )).rejects.toThrow(/FORBIDDEN/);
  });
});

// ── Quorum & per-group sign-off (#3266) ───────────────────────────────
//
// quorum = M-of-N collective sign-off; per_group = one (or minApprovals) from
// EACH group (会签). A single rejection is always a veto. Group membership is
// snapshotted at open, so OOO-substituted approvers count for their group.
describe('ApprovalService — quorum & per_group (#3266)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;
  const base = new Date('2026-08-01T10:00:00Z').getTime();

  beforeEach(() => {
    engine = makeFakeEngine();
    let n = 0;
    svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(base + (n++) * 1000) } });
  });

  // Build an openNodeRequest input with explicit approver specs + behavior.
  const cfg = (approvers: any[], behavior: string, extra: Record<string, any> = {}) => ({
    ...openInput([]),
    config: { approvers, behavior, lockRecord: true, ...extra },
  });
  const U = (v: string, group?: string) => (group ? { type: 'user', value: v, group } : { type: 'user', value: v });

  it('quorum: holds until minApprovals reached, then finalizes', async () => {
    const req = await svc.openNodeRequest(cfg([U('u1'), U('u2'), U('u3')], 'quorum', { minApprovals: 2 }), CTX);
    const a = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u1' }, SYS);
    expect(a.finalized).toBe(false);
    expect(a.request.status).toBe('pending');
    const b = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u2' }, SYS);
    expect(b.finalized).toBe(true);
    expect(b.request.status).toBe('approved');
  });

  it('quorum: minApprovals clamps to the approver count (no deadlock)', async () => {
    const req = await svc.openNodeRequest(cfg([U('u1'), U('u2')], 'quorum', { minApprovals: 5 }), CTX);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u1' }, SYS);
    const b = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u2' }, SYS);
    expect(b.finalized).toBe(true);
  });

  it('quorum: any reject is a veto', async () => {
    const req = await svc.openNodeRequest(cfg([U('u1'), U('u2'), U('u3')], 'quorum', { minApprovals: 2 }), CTX);
    const r = await svc.decideNode(req.id, { decision: 'reject', actorId: 'u1' }, SYS);
    expect(r.finalized).toBe(true);
    expect(r.request.status).toBe('rejected');
  });

  it('per_group: advances only when EACH group approves', async () => {
    const req = await svc.openNodeRequest(cfg([U('l1', 'legal'), U('f1', 'finance')], 'per_group'), CTX);
    const a = await svc.decideNode(req.id, { decision: 'approve', actorId: 'l1' }, SYS);
    expect(a.finalized).toBe(false); // finance still pending
    const b = await svc.decideNode(req.id, { decision: 'approve', actorId: 'f1' }, SYS);
    expect(b.finalized).toBe(true);
    expect(b.request.status).toBe('approved');
  });

  it('per_group: two approvals in ONE group do not satisfy another group', async () => {
    const req = await svc.openNodeRequest(
      cfg([U('l1', 'legal'), U('l2', 'legal'), U('f1', 'finance')], 'per_group'), CTX);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'l1' }, SYS);
    const b = await svc.decideNode(req.id, { decision: 'approve', actorId: 'l2' }, SYS);
    expect(b.finalized).toBe(false); // finance still missing
  });

  it('per_group: minApprovals=2 needs two from each group', async () => {
    const req = await svc.openNodeRequest(cfg(
      [U('l1', 'legal'), U('l2', 'legal'), U('f1', 'finance'), U('f2', 'finance')],
      'per_group', { minApprovals: 2 }), CTX);
    for (const u of ['l1', 'f1', 'l2']) {
      const r = await svc.decideNode(req.id, { decision: 'approve', actorId: u }, SYS);
      expect(r.finalized).toBe(false);
    }
    const done = await svc.decideNode(req.id, { decision: 'approve', actorId: 'f2' }, SYS);
    expect(done.finalized).toBe(true);
  });

  it('per_group: reject is a veto', async () => {
    const req = await svc.openNodeRequest(cfg([U('l1', 'legal'), U('f1', 'finance')], 'per_group'), CTX);
    const r = await svc.decideNode(req.id, { decision: 'reject', actorId: 'l1' }, SYS);
    expect(r.request.status).toBe('rejected');
  });

  it('per_group: an OOO-substituted member still counts for their group', async () => {
    engine._tables['sys_approval_delegation'] = [
      { id: 'd', delegator_id: 'l1', delegate_id: 'lb', organization_id: 't1', valid_from: null, valid_until: null, reason: 'leave' },
    ];
    const req = await svc.openNodeRequest(cfg([U('l1', 'legal'), U('f1', 'finance')], 'per_group'), CTX);
    expect(req.pending_approvers).toContain('lb');
    expect(req.pending_approvers).not.toContain('l1');
    const a = await svc.decideNode(req.id, { decision: 'approve', actorId: 'lb' }, SYS); // delegate covers legal
    expect(a.finalized).toBe(false);
    const b = await svc.decideNode(req.id, { decision: 'approve', actorId: 'f1' }, SYS);
    expect(b.finalized).toBe(true);
  });

  it('records decision attachments on the audit row', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9', attachments: ['file_1', 'file_2'] }, SYS);
    const act = engine._tables['sys_approval_action'].find((a: any) => a.action === 'approve');
    expect(act.attachments).toEqual(['file_1', 'file_2']);
  });
});

// ── Decision progress + notification deep links (#2678 P1.5) ──────────
describe('ApprovalService — decision_progress & deep links (#2678 P1.5)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;

  beforeEach(() => {
    engine = makeFakeEngine();
    let n = 0;
    const base = new Date('2026-09-01T09:00:00Z').getTime();
    svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(base + (n++) * 1000) } });
  });

  const cfg = (approvers: any[], behavior: string, extra: Record<string, any> = {}) => ({
    ...openInput([]),
    config: { approvers, behavior, lockRecord: true, ...extra },
  });
  const U = (v: string, group?: string) => (group ? { type: 'user', value: v, group } : { type: 'user', value: v });

  it('per_group: getRequest exposes per-group progress that updates per approval', async () => {
    const req = await svc.openNodeRequest(cfg([U('l1', 'legal'), U('f1', 'finance')], 'per_group'), CTX);
    let row: any = await svc.getRequest(req.id, SYS);
    expect(row.decision_progress).toMatchObject({ behavior: 'per_group', got: 0, need: 2 });
    expect(row.decision_progress.groups).toEqual([
      { group: 'finance', got: 0, need: 1, satisfied: false },
      { group: 'legal', got: 0, need: 1, satisfied: false },
    ]);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'l1' }, SYS);
    row = await svc.getRequest(req.id, SYS);
    expect(row.decision_progress.got).toBe(1);
    expect(row.decision_progress.groups.find((g: any) => g.group === 'legal')).toMatchObject({ got: 1, satisfied: true });
    expect(row.decision_progress.groups.find((g: any) => g.group === 'finance')).toMatchObject({ got: 0, satisfied: false });
  });

  it('per_group: pending_approver_groups maps each pending approver to its group (objectui#2807)', async () => {
    const req = await svc.openNodeRequest(cfg([U('l1', 'legal'), U('f1', 'finance')], 'per_group'), CTX);
    let row: any = await svc.getRequest(req.id, SYS);
    // Every pending slot is labeled with the group it fills.
    expect(row.pending_approver_groups).toEqual({ l1: ['legal'], f1: ['finance'] });
    // Once legal signs off, l1 drops out of pending — and out of the map.
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'l1' }, SYS);
    row = await svc.getRequest(req.id, SYS);
    expect(row.pending_approver_groups).toEqual({ f1: ['finance'] });
  });

  it('per_group with unnamed groups omits synthetic keys; non-per_group omits the map (objectui#2807)', async () => {
    // Distinct (record, run) so the two opens aren't a duplicate-pending clash.
    const mk = (approvers: any[], behavior: string, recordId: string, runId: string, extra: Record<string, any> = {}) => ({
      ...openInput([], { recordId, runId }),
      config: { approvers, behavior, lockRecord: true, ...extra },
    });
    // Unnamed approvers → synthetic `#N` group keys, which are not surfaced.
    const unnamed = await svc.openNodeRequest(mk([U('u1'), U('u2')], 'per_group', 'opp_u', 'run_u'), CTX);
    const uRow: any = await svc.getRequest(unnamed.id, SYS);
    expect(uRow.pending_approver_groups).toBeUndefined();
    // Quorum aggregates approvals, not groups — no approver→group map.
    const q = await svc.openNodeRequest(mk([U('a1'), U('a2')], 'quorum', 'opp_q', 'run_q', { minApprovals: 2 }), CTX);
    const qRow: any = await svc.getRequest(q.id, SYS);
    expect(qRow.pending_approver_groups).toBeUndefined();
  });

  it('quorum: progress reports approvals against the clamped threshold', async () => {
    const req = await svc.openNodeRequest(cfg([U('u1'), U('u2'), U('u3')], 'quorum', { minApprovals: 2 }), CTX);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u1' }, SYS);
    const row: any = await svc.getRequest(req.id, SYS);
    expect(row.decision_progress).toMatchObject({ behavior: 'quorum', got: 1, need: 2 });
  });

  it('first_response: no decision_progress', async () => {
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    const row: any = await svc.getRequest(req.id, SYS);
    expect(row.decision_progress).toBeUndefined();
  });

  it('notify: inbox actionUrl is rewritten to a request deep link', async () => {
    const emitted: any[] = [];
    svc.attachMessaging({ async emit(input) { emitted.push(input); } });
    const req = await svc.openNodeRequest(openInput(['u1', 'u2']), CTX);
    staffDirectory(engine, 'u7');
    await svc.reassign(req.id, { actorId: 'u1', to: 'u7' }, SYS);
    const note = emitted.find(e => e.topic === 'approval.reassigned');
    expect(note.payload.actionUrl).toBe(`/system/approvals?request=${encodeURIComponent(req.id)}`);
  });
});

// listActions must surface decision attachments through the contract mapping
// (#3266 — the column existed but rowFromAction dropped it; caught in browser).
describe('ApprovalService — listActions attachments mapping (#3266)', () => {
  it('normalizes a bare fileId string into an attachment descriptor', async () => {
    const engine = makeFakeEngine();
    let n = 0;
    const svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(1757000000000 + (n++) * 1000) } });
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9', attachments: ['file_a'] }, SYS);
    const acts = await svc.listActions(req.id, SYS);
    const approve = acts.find(a => a.action === 'approve');
    expect(approve?.attachments).toEqual([{ id: 'file_a' }]);
  });

  // The normal case. The column STORES an opaque sys_file id (ADR-0104 D3);
  // the ObjectQL read path resolves it into the expanded
  // `{ id, name, size, mimeType, url }` form on the way out. The old
  // `.map(String)` turned that object into "[object Object]", so the inbox chip
  // had no name and 404'd on open. The mapping must pass it through unmangled.
  it('passes the engine-expanded file value through with its name and url', async () => {
    const engine = makeFakeEngine();
    let n = 0;
    const svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(1757000000000 + (n++) * 1000) } });
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    // Simulate what the read path hands back after resolving the stored id.
    const row = engine._tables['sys_approval_action'].find((a: any) => a.action === 'approve');
    row.attachments = [
      { id: 'file_a', name: 'signed-contract.pdf', mimeType: 'application/pdf', size: 24, url: '/api/v1/storage/files/file_a' },
    ];
    const acts = await svc.listActions(req.id, SYS);
    const approve = acts.find(a => a.action === 'approve');
    expect(approve?.attachments).toEqual([
      { id: 'file_a', name: 'signed-contract.pdf', mimeType: 'application/pdf', size: 24, url: '/api/v1/storage/files/file_a' },
    ]);
  });

  // Rows written before file-as-reference hold an inline blob whose keys are
  // snake_case (`file_id`, `mime_type`). They stay readable until the backfill
  // converts them, so both casings must map — the same drift that made objectui
  // stop recognising images when the expanded form arrived.
  it('maps a legacy inline blob (file_id / mime_type) written before the cutover', async () => {
    const engine = makeFakeEngine();
    let n = 0;
    const svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(1757000000000 + (n++) * 1000) } });
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    const row = engine._tables['sys_approval_action'].find((a: any) => a.action === 'approve');
    row.attachments = [
      { file_id: 'file_b', name: 'old.pdf', mime_type: 'application/pdf', size: 12, url: 'https://cdn/old.pdf' },
    ];
    const acts = await svc.listActions(req.id, SYS);
    expect(acts.find(a => a.action === 'approve')?.attachments).toEqual([
      { id: 'file_b', name: 'old.pdf', mimeType: 'application/pdf', size: 12, url: 'https://cdn/old.pdf' },
    ]);
  });
});

// [ADR-0142 D6] `queue` approvers are re-admitted: the slate is the queue's
// members at node entry, read through the `ownership-queue` service on the
// ADDRESSING purpose; an empty expansion warns as a graph type does and adds no
// slot, as a person type does — the `queue:<name>` literal is never written.
describe('ApprovalService — a queue approver routes to the queue\'s members (ADR-0142 D6)', () => {
  const svcWith = (engine: any, queues?: Record<string, Record<string, string[]>>) => {
    const warnings: any[] = [];
    const asked: unknown[] = [];
    let n = 0;
    const svc = new ApprovalService({
      engine,
      clock: { now: () => new Date(1757000000000 + (n++) * 1000) },
      logger: { warn: (msg: any, meta: any) => warnings.push([msg, meta]) },
      ownershipQueues: queues
        ? () => ({
          expandMembers: async (name: string, org: string | null, options?: { purpose?: string }) => {
            asked.push([name, org, options]);
            return queues[String(org)]?.[name] ?? [];
          },
        })
        : undefined,
    });
    return { svc, warnings, asked };
  };
  const queueInput = (value: string) => ({
    ...openInput([]),
    config: { approvers: [{ type: 'queue' as const, value }], behavior: 'first_response' as const, lockRecord: false },
  });

  it('opens on the queue\'s members in the request\'s organization, asked for ADDRESSING', async () => {
    const engine = makeFakeEngine();
    const { svc, warnings, asked } = svcWith(engine, { t1: { billing: ['u7', 'u8'] }, t2: { billing: ['u_other'] } });
    const req = await svc.openNodeRequest(queueInput('billing'), CTX) as any;

    expect(req.pending_approvers).toEqual(['u7', 'u8']);
    expect(asked).toEqual([['billing', 't1', { purpose: 'addressing', onFailedRead: 'refuse' }]]);
    expect(warnings.filter(([msg]) => String(msg).includes('expanded to nobody'))).toEqual([]);
    // A member decides it under their own id.
    const decided = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u8' }, SYS);
    expect(decided.finalized).toBe(true);
  });

  it('an empty queue adds NO slot — never the `queue:<name>` literal — and warns', async () => {
    const engine = makeFakeEngine();
    const { svc, warnings } = svcWith(engine, { t1: { billing: [] } });
    const req = await svc.openNodeRequest(queueInput('billing'), CTX) as any;

    expect(req.pending_approvers).not.toContain('queue:billing');
    expect(req.pending_approvers.filter((s: string) => s.startsWith('queue:'))).toEqual([]);
    const hit = warnings.find(([msg]) => String(msg).includes("approver 'queue:billing' expanded to nobody"));
    expect(hit, 'no warning for the empty queue').toBeTruthy();
    expect(String(hit[0])).toContain('onEmptyApprovers');
    expect(hit[1]).toMatchObject({ type: 'queue', value: 'billing', organizationId: 't1' });
  });

  it('beside a person, the queue adds nothing and the person carries the request', async () => {
    const engine = makeFakeEngine();
    const { svc } = svcWith(engine, { t1: {} });
    const req = await svc.openNodeRequest(
      { ...openInput([]), config: { approvers: [{ type: 'queue', value: 'nowhere' }, { type: 'user', value: 'u5' }], behavior: 'first_response', lockRecord: false } },
      CTX,
    ) as any;
    expect(req.pending_approvers).toEqual(['u5']);
  });

  it('with no ownership-queue service registered, the warning names that as the cause', async () => {
    const engine = makeFakeEngine();
    const { svc, warnings } = svcWith(engine);
    const req = await svc.openNodeRequest(queueInput('billing'), CTX) as any;

    expect(req.pending_approvers.filter((s: string) => s.startsWith('queue:'))).toEqual([]);
    const hit = warnings.find(([msg]) => String(msg).includes("approver 'queue:billing' expanded to nobody"));
    expect(String(hit?.[0])).toContain('no ownership-queue service is registered');
  });
});

// [ADR-0142 D6 as amended; ruling record 6599731698 on #29604, letter B] A
// directory read behind a `team`, `position` or `queue` approver that FAILS is
// not an empty slate: the node refuses to open under every `onEmptyApprovers`
// policy, on its own retryable error class, naming the read — and writes
// nothing. Before, the slot fell back to its literal and the policy acted on a
// slate missing the people who could not be read.
describe('ApprovalService — a team, position or queue approver whose directory read fails refuses the node (ADR-0142 D6)', () => {
  const POLICIES = ['admin_rescue', 'auto_approve', 'fail', 'fallback'] as const;

  /** A service over `engine` whose reads of `failing` throw, as a driver outage does. */
  const outage = (failing: string[], queues?: () => any) => {
    const engine = makeFakeEngine();
    engine._tables['sys_team_member'] = [{ id: 'tm1', team_id: 't_ops', user_id: 'u5' }];
    engine._tables['sys_user_position'] = [{ id: 'up1', position: 'cfo', user_id: 'u9', organization_id: 't1' }];
    const real = engine.find.bind(engine);
    engine.find = async (object: string, options?: any) => {
      if (failing.includes(object)) throw new Error(`SQLITE_IOERR: disk I/O error reading ${object}`);
      return real(object, options);
    };
    const warnings: any[] = [];
    let n = 0;
    const svc = new ApprovalService({
      engine,
      clock: { now: () => new Date(1757000000000 + (n++) * 1000) },
      logger: { warn: (msg: any, meta: any) => warnings.push([msg, meta]) },
      ...(queues ? { ownershipQueues: queues } : {}),
    });
    return { engine, svc, warnings };
  };
  const node = (approvers: any[], configExtra: Record<string, any> = {}) => ({
    ...openInput([]),
    config: { approvers, behavior: 'first_response' as const, lockRecord: false, ...configExtra },
  });
  const policy = (p: (typeof POLICIES)[number]) => (
    p === 'fallback' ? { onEmptyApprovers: p, fallbackApprovers: [{ type: 'user', value: 'u_backstop' }] } : { onEmptyApprovers: p }
  );
  const refusalOf = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);
  const nothingWritten = (engine: ReturnType<typeof makeFakeEngine>) => {
    expect(engine._tables['sys_approval_request'] ?? []).toEqual([]);
    expect(engine._tables['sys_approval_approver'] ?? []).toEqual([]);
    expect(engine._tables['sys_approval_action'] ?? []).toEqual([]);
  };

  for (const [type, value, table] of [['team', 't_ops', 'sys_team_member'], ['position', 'cfo', 'sys_user_position']] as const) {
    for (const p of POLICIES) {
      it(`a ${type} approver whose ${table} read fails: onEmptyApprovers '${p}' opens nothing and approves nothing`, async () => {
        const { engine, svc } = outage([table]);
        const refusal = await refusalOf(svc.openNodeRequest(node([{ type, value }], policy(p)), CTX));

        expect(refusal).toBeInstanceOf(ApproverDirectoryUnreadableError);
        expect(refusal).toMatchObject({ approverType: type, approverValue: value, retryable: true });
        expect((refusal as Error).message).toMatch(new RegExp(`^APPROVER_DIRECTORY_UNREADABLE: approver '${type}:${value}'`));
        expect((refusal as ApproverDirectoryUnreadableError).failedRead).toMatch(/SQLITE_IOERR/);
        expect((refusal as Error).message).not.toMatch(/NO_APPROVERS|expanded to nobody/);
        nothingWritten(engine);
      });
    }
  }

  it('beside a staffed person, the node still refuses: no slate shortened to the people who could be read', async () => {
    const { engine, svc } = outage(['sys_team_member']);
    const refusal = await refusalOf(svc.openNodeRequest(
      node([{ type: 'user', value: 'u2' }, { type: 'team', value: 't_ops' }]), CTX,
    ));

    expect(refusal).toBeInstanceOf(ApproverDirectoryUnreadableError);
    nothingWritten(engine);
  });

  it('a fallback slate whose directory read fails refuses too, rather than degrade to the administrators', async () => {
    // The primary slate reads fine and is empty (an unstaffed position); the
    // declared fallback names a team whose read fails.
    const { engine, svc } = outage(['sys_team_member']);
    const refusal = await refusalOf(svc.openNodeRequest(node([{ type: 'position', value: 'nobody_holds_this' }], {
      onEmptyApprovers: 'fallback', fallbackApprovers: [{ type: 'team', value: 't_ops' }],
    }), CTX));

    expect(refusal).toBeInstanceOf(ApproverDirectoryUnreadableError);
    expect(refusal).toMatchObject({ approverType: 'team', approverValue: 't_ops' });
    nothingWritten(engine);
  });

  it('a queue whose expansion fails refuses before its "expanded to nobody" answer', async () => {
    const { engine, svc, warnings } = outage([], () => ({
      expandMembers: async () => { throw new Error('ownership-queue read failed'); },
    }));
    const refusal = await refusalOf(svc.openNodeRequest(node([{ type: 'queue', value: 'billing' }]), CTX));

    expect(refusal).toBeInstanceOf(ApproverDirectoryUnreadableError);
    expect(refusal).toMatchObject({ approverType: 'queue', approverValue: 'billing' });
    expect(warnings.some(([msg]) => String(msg).includes("approver 'queue:billing' expanded to nobody"))).toBe(false);
    nothingWritten(engine);
  });

  it('control — the readable slate opens as before', async () => {
    const { svc } = outage([]);
    const req = await svc.openNodeRequest(node([{ type: 'team', value: 't_ops' }, { type: 'position', value: 'cfo' }]), CTX) as any;

    expect(req.status).toBe('pending');
    expect([...req.pending_approvers].sort()).toEqual(['u5', 'u9']);
  });

  it('control — a department read that fails is not named by the ruling: the node still opens, as before', async () => {
    const { engine, svc } = outage(['sys_business_unit', 'sys_business_unit_member']);
    const outcome = await refusalOf(svc.openNodeRequest(
      node([{ type: 'department', value: 'bu_x' }], { onEmptyApprovers: 'fallback', fallbackApprovers: [{ type: 'user', value: 'u_backstop' }] }),
      CTX,
    ));

    expect(outcome).toBeNull();
    expect(engine._tables['sys_approval_request']).toHaveLength(1);
  });

  it("decide's pre-snapshot re-resolution keeps the literal: a recorded decision is never failed by the outage", async () => {
    // A unanimous request opened while the directory read, then stripped of
    // its open-time snapshot as a request opened before the snapshot existed.
    const failing: string[] = [];
    const { engine, svc } = outage(failing);
    const req = await svc.openNodeRequest(
      node([{ type: 'user', value: 'u2' }, { type: 'team', value: 't_ops' }], { behavior: 'unanimous' }), CTX,
    ) as any;
    const row = engine._tables['sys_approval_request'].find((r: any) => r.id === req.id)!;
    const config = JSON.parse(row.node_config_json);
    delete config.__approverGroups;
    row.node_config_json = JSON.stringify(config);

    failing.push('sys_team_member');
    const decided = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u2' }, SYS);
    expect(decided.decision).toBe('approve');
  });
});

// [ADR-0142 D2 as amended, D6; #29604] The queue arm asks the ownership-queue
// service for its refusal (`onFailedRead: 'refuse'`), beside the ADDRESSING
// purpose. The registered service (`@objectstack/plugin-sharing`) answers a
// failed member read with nobody unless asked, so before the arm asked, a
// queue whose team or position read failed added no slot and the node's
// `onEmptyApprovers` policy opened, rescued or approved on a slate missing its
// people. The double below gives the contract's two answers as that service
// does: a rejection naming the read under `'refuse'`, `[]` under `'nobody'`.
describe('ApprovalService — a queue approver asks the queue service to refuse a failed read, and the node refuses with it (ADR-0142 D6)', () => {
  const POLICIES = ['admin_rescue', 'auto_approve', 'fail', 'fallback'] as const;
  const READ = "[queue] queue 'billing' in organization 't1' does not answer its members, because a read behind it failed: "
    + "the members of team 't_night' could not be read: SQLITE_IOERR: disk I/O error.";

  const withFailingQueue = () => {
    const engine = makeFakeEngine();
    const asked: unknown[] = [];
    const warnings: any[] = [];
    let n = 0;
    const svc = new ApprovalService({
      engine,
      clock: { now: () => new Date(1757000000000 + (n++) * 1000) },
      logger: { warn: (msg: any, meta: any) => warnings.push([msg, meta]) },
      ownershipQueues: () => ({
        expandMembers: async (name: string, org: string | null, options?: { purpose?: string; onFailedRead?: string }) => {
          asked.push([name, org, options]);
          if (options?.onFailedRead === 'refuse') throw new Error(READ);
          return [];
        },
      }),
    });
    return { engine, svc, asked, warnings };
  };
  const node = (configExtra: Record<string, any>) => ({
    ...openInput([]),
    config: { approvers: [{ type: 'queue' as const, value: 'billing' }], behavior: 'first_response' as const, lockRecord: false, ...configExtra },
  });

  for (const p of POLICIES) {
    it(`a queue whose member read fails: onEmptyApprovers '${p}' opens nothing and approves nothing`, async () => {
      const { engine, svc, asked, warnings } = withFailingQueue();
      const refusal = await svc.openNodeRequest(node(
        p === 'fallback' ? { onEmptyApprovers: p, fallbackApprovers: [{ type: 'user', value: 'u_backstop' }] } : { onEmptyApprovers: p },
      ), CTX).then(() => null, (e: unknown) => e);

      expect(asked).toEqual([['billing', 't1', { purpose: 'addressing', onFailedRead: 'refuse' }]]);
      expect(refusal).toBeInstanceOf(ApproverDirectoryUnreadableError);
      expect(refusal).toMatchObject({ approverType: 'queue', approverValue: 'billing', retryable: true, failedRead: READ });
      expect((refusal as Error).message).toMatch(/^APPROVER_DIRECTORY_UNREADABLE: approver 'queue:billing' could not be expanded in organization 't1'/);
      expect(warnings.some(([msg]) => String(msg).includes("approver 'queue:billing' expanded to nobody"))).toBe(false);
      expect(engine._tables['sys_approval_request'] ?? []).toEqual([]);
      expect(engine._tables['sys_approval_approver'] ?? []).toEqual([]);
      expect(engine._tables['sys_approval_action'] ?? []).toEqual([]);
    });
  }
});

// [ADR-0150 D3] An approval step is written in the flow body the engine runs,
// so the queue a `queue` approver names is read from that body's package — the
// automation engine's `armedFlowPackage`: the shipping package for its own
// body, none for an environment-authored override of it — passed to the queue
// service as `callerPackageId`. The double stands in for `@objectstack/plugin-sharing`'s
// service (not a dependency of this package): the ONE resolver,
// `resolvePackageScopedName`, over the holders the listing serves (a disabled
// package's left out, as plugin-sharing's `listedHoldersView` does), and under
// `onFailedRead: 'refuse'` a refused name rejects with the refusal, as the
// contract says.
describe('ApprovalService — a queue approver reads its queue name from the package of the flow body that runs (ADR-0150 D3)', () => {
  const P = 'com.acme.p';
  const D = 'com.acme.d';
  const U = 'com.acme.u';
  /** Who staffs each holder's `support` queue in t1 (`environment`: the item authored in the environment). */
  const STAFF: Record<string, string[]> = { [D]: ['u_d'], [U]: ['u_u'], environment: ['u_env'] };

  const manifest = (id: string, deps: string[] = []) => ({
    id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop(),
    ...(deps.length > 0 ? { dependencies: Object.fromEntries(deps.map((dep) => [dep, '^1.0.0'])) } : {}),
  }) as never;

  /** Install the packages (`[id, deps]`, in order) and declare queue `support` in each holder. */
  const registryOf = (packages: Array<[string, string[]]>, holders: string[]) => {
    const registry = new SchemaRegistry();
    for (const [id, deps] of packages) registry.installPackage(manifest(id, deps), 'code');
    for (const holder of holders) registry.registerItem('queue', { name: 'support', label: 'Support', members: [], _packageId: holder }, 'name', holder);
    return registry;
  };

  /**
   * `flowPackage`: the package that ships `deal_approval`. `overridden`: the
   * body armed under the name is an environment-authored override of it (a
   * declared `.custom` override), so the engine answers no package for the
   * body that runs while `packagedFlowOwner` still names the shipping one.
   */
  const setup = (registry: SchemaRegistry, flowPackage: string | undefined, overridden = false) => {
    const engine = makeFakeEngine();
    const asked: unknown[] = [];
    const refusals: PackageScopedRefusal[] = [];
    const listed = {
      getPackage: (id: string) => registry.getPackage(id),
      getAllPackages: () => registry.getAllPackages(),
      packageScopedHoldersOf: (type: string, name: string) =>
        registry.packageScopedHoldersOf(type, name).filter((id) => !registry.isPackageDisabled(id)),
      getPackageScopedItem: (type: string, name: string, packageId: string, member?: string) => registry.getPackageScopedItem(type, name, packageId, member),
      getEnvironmentScopedItem: (type: string, name: string, member?: string) => registry.getEnvironmentScopedItem(type, name, member),
    } as PackageScopedRegistry;
    let n = 0;
    const svc = new ApprovalService({
      engine,
      clock: { now: () => new Date(1757000000000 + (n++) * 1000) },
      logger: { warn: () => {} },
      ownershipQueues: () => ({
        expandMembers: async (name: string, org: string | null, options?: { onFailedRead?: string; callerPackageId?: string | null }) => {
          asked.push([name, org, options]);
          const resolution = resolvePackageScopedName(listed, { type: 'queue', name, callerPackageId: options?.callerPackageId || null });
          if (resolution.status === 'refused') {
            refusals.push(resolution);
            if (options?.onFailedRead === 'refuse') {
              throw Object.assign(new Error(resolution.message), { code: 'RESOURCE_CONFLICT', status: 409, refusal: resolution });
            }
            return [];
          }
          if (resolution.status !== 'resolved' || org !== 't1') return [];
          return [...(STAFF[resolution.holder.kind === 'package' ? resolution.holder.packageId : resolution.holder.kind] ?? [])];
        },
      }),
    });
    svc.attachAutomation({
      packagedFlowOwner: (flow: string) => (flow === 'deal_approval' ? flowPackage : undefined),
      armedFlowPackage: (flow: string) => (flow === 'deal_approval' && !overridden ? flowPackage : undefined),
    } as any);
    return { engine, svc, asked, refusals };
  };
  const queueNode = (configExtra: Record<string, any> = {}) => ({
    ...openInput([]),
    config: { approvers: [{ type: 'queue' as const, value: 'support' }], behavior: 'first_response' as const, lockRecord: false, ...configExtra },
  });

  it('a step in P\'s flow naming `support`, held by P\'s dependency D and by unrelated U, opens on D\'s members', async () => {
    const { svc, asked, refusals } = setup(registryOf([[D, []], [U, []], [P, [D]]], [D, U]), P);
    const req = await svc.openNodeRequest(queueNode(), CTX) as any;
    expect(req.pending_approvers).toEqual(['u_d']);
    expect(asked).toEqual([['support', 't1', { purpose: 'addressing', onFailedRead: 'refuse', callerPackageId: P }]]);
    expect(refusals).toEqual([]);
  });

  it('two holders in P\'s closure: the node refuses to open, naming both — nothing is written', async () => {
    const { engine, svc, refusals } = setup(registryOf([[D, []], [U, []], [P, [D, U]]], [D, U]), P);
    const refusal = await svc.openNodeRequest(queueNode(), CTX).then(() => null, (e: unknown) => e);
    expect(refusal).toBeInstanceOf(ApproverDirectoryUnreadableError);
    expect(refusal).toMatchObject({ approverType: 'queue', approverValue: 'support' });
    expect((refusal as Error).message).toContain(D);
    expect((refusal as Error).message).toContain(U);
    expect((refusal as any).cause).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
    // A refused name is not a failed read: worded as the refusal, with its remedy, and not retryable.
    const message = (refusal as Error).message;
    expect(message).toContain("approver 'queue:support' could not be expanded in organization 't1', because its name was refused (ADR-0150 D3, ambiguous-in-closure)");
    expect(message).toContain(
      `Running the flow again changes nothing until the name resolves from package '${P}': declare a dependency on the `
      + `package whose queue it means, enable that package if it is disabled, or ship the queue in package '${P}'.`,
    );
    expect(message).not.toContain('a read behind it failed');
    expect(message).not.toContain('once the directory can be read');
    expect(refusal).toMatchObject({ retryable: false });
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatchObject({
      reason: 'ambiguous-in-closure',
      callerPackageId: P,
      candidates: [{ kind: 'package', packageId: D }, { kind: 'package', packageId: U }],
    });
    expect(engine._tables['sys_approval_request'] ?? []).toEqual([]);
  });

  it('D disabled, unrelated U holding `support`: the node refuses as outside P\'s closure, naming U — U\'s members are never asked', async () => {
    const registry = registryOf([[D, []], [U, []], [P, [D]]], [D, U]);
    registry.disablePackage(D);
    const { engine, svc, refusals } = setup(registry, P);
    const refusal = await svc.openNodeRequest(queueNode(), CTX).then(() => null, (e: unknown) => e);
    expect(refusal).toBeInstanceOf(ApproverDirectoryUnreadableError);
    expect((refusal as Error).message).toContain(U);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatchObject({ reason: 'outside-closure', callerPackageId: P, candidates: [{ kind: 'package', packageId: U }] });
    expect(engine._tables['sys_approval_request'] ?? []).toEqual([]);
  });

  it('an environment-authored override of P\'s flow reads environment-wide, as on main: its step reaches the environment\'s queue P cannot reach', async () => {
    const registry = registryOf([[P, []]], []);
    registry.registerItem('queue', { name: 'support', label: 'Support', members: [] }, 'name');
    // CONTROL: from P the name is refused outside P's closure — so a step read from P would not open.
    expect(resolvePackageScopedName(registry as never, { type: 'queue', name: 'support', callerPackageId: P }))
      .toMatchObject({ status: 'refused', reason: 'outside-closure' });
    const { engine, svc, asked, refusals } = setup(registry, P, true);
    const req = await svc.openNodeRequest(queueNode(), CTX) as any;
    expect(req.pending_approvers).toEqual(['u_env']);
    expect(asked).toEqual([['support', 't1', { purpose: 'addressing', onFailedRead: 'refuse' }]]);
    expect(refusals).toEqual([]);

    // The decide-time tally of a request opened before the slate snapshot reads the same body's package.
    const tallied = await svc.openNodeRequest({
      ...queueNode({ approvers: [{ type: 'user', value: 'u2' }, { type: 'queue', value: 'support' }], behavior: 'unanimous' }),
      recordId: 'opp2', runId: 'run_2', record: { id: 'opp2', amount: 100 },
    }, CTX) as any;
    const row = engine._tables['sys_approval_request'].find((r: any) => r.id === tallied.id)!;
    const config = JSON.parse(row.node_config_json);
    delete config.__approverGroups;
    row.node_config_json = JSON.stringify(config);
    const decided = await svc.decideNode(tallied.id, { decision: 'approve', actorId: 'u2' }, SYS);
    expect(decided.finalized).toBe(false);
    expect(asked.at(-1)).toEqual(['support', 't1', { purpose: 'addressing', onFailedRead: 'refuse' }]);
    expect(engine._tables['sys_approval_request'].find((r: any) => r.id === tallied.id)!.pending_approvers).toBe('u_env');
    expect(refusals).toEqual([]);
  });

  it('the fallback slate of an environment-authored override reads environment-wide too', async () => {
    const registry = registryOf([[P, []]], []);
    registry.registerItem('queue', { name: 'support', label: 'Support', members: [] }, 'name');
    const { svc, asked, refusals } = setup(registry, P, true);
    const fallen = await svc.openNodeRequest(queueNode({
      approvers: [{ type: 'user', value: 'u_gone' }],
      onEmptyApprovers: 'fallback',
      fallbackApprovers: [{ type: 'queue', value: 'support' }],
    }), CTX) as any;
    expect(fallen.pending_approvers).toEqual(['u_env']);
    expect(asked.at(-1)).toEqual(['support', 't1', { purpose: 'addressing', onFailedRead: 'refuse' }]);
    expect(refusals).toEqual([]);
  });

  it('CONTROL — a flow authored in this deployment reads environment-wide, as before: the same two holders are refused, naming both', async () => {
    const { svc, asked, refusals } = setup(registryOf([[D, []], [U, []], [P, [D]]], [D, U]), undefined);
    const refusal = await svc.openNodeRequest(queueNode(), CTX).then(() => null, (e: unknown) => e);
    expect(refusal).toBeInstanceOf(ApproverDirectoryUnreadableError);
    expect(asked).toEqual([['support', 't1', { purpose: 'addressing', onFailedRead: 'refuse' }]]);
    expect((refusal as Error).message).toContain('because its name was refused (ADR-0150 D3, ambiguous-in-environment)');
    expect((refusal as Error).message).not.toContain('once the directory can be read');
    expect(refusals[0]).toMatchObject({
      reason: 'ambiguous-in-environment',
      candidates: [{ kind: 'package', packageId: D }, { kind: 'package', packageId: U }],
    });
  });

  it('the fallback slate and decide\'s pre-snapshot re-resolution read the same package', async () => {
    const { engine, svc, asked } = setup(registryOf([[D, []], [U, []], [P, [D]]], [D, U]), P);
    // A slate of nobody falls back to the declared fallback, which names the queue.
    const fallen = await svc.openNodeRequest(queueNode({
      approvers: [{ type: 'user', value: 'u_gone' }],
      onEmptyApprovers: 'fallback',
      fallbackApprovers: [{ type: 'queue', value: 'support' }],
    }), CTX) as any;
    expect(fallen.pending_approvers).toEqual(['u_d']);
    expect(asked.at(-1)).toEqual(['support', 't1', { purpose: 'addressing', onFailedRead: 'refuse', callerPackageId: P }]);

    // A unanimous request stripped of its open-time snapshot, as one opened
    // before the snapshot existed: the tally re-resolves the slate from the flow's package.
    const req = await svc.openNodeRequest({
      ...queueNode({ approvers: [{ type: 'user', value: 'u2' }, { type: 'queue', value: 'support' }], behavior: 'unanimous' }),
      recordId: 'opp2', runId: 'run_2', record: { id: 'opp2', amount: 100 },
    }, CTX) as any;
    expect(req.pending_approvers).toEqual(['u2', 'u_d']);
    const row = engine._tables['sys_approval_request'].find((r: any) => r.id === req.id)!;
    const config = JSON.parse(row.node_config_json);
    delete config.__approverGroups;
    row.node_config_json = JSON.stringify(config);
    const decided = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u2' }, SYS);
    expect(decided.finalized).toBe(false);
    expect(asked.at(-1)).toEqual(['support', 't1', { purpose: 'addressing', onFailedRead: 'refuse', callerPackageId: P }]);
    expect(engine._tables['sys_approval_request'].find((r: any) => r.id === req.id)!.pending_approvers).toBe('u_d');
  });
});

// [ADR-0142 D6 as amended; ruling record 6599731698 on #29604, letter B] The
// ADR-0105 D9 cross-organization read filter is a read behind a `position` or
// `team` approver as much as the directory expansion is. When it fails, the
// node refuses, naming THAT read, on the static resolver (its `bounded`
// filter) and on an `expression` approver's `resolveAs` values alike.
// `filterApproversWhoCanRead` answers its own failed `sys_member` read by
// keeping the slate, so the pass-through spy above is how it is made to fail.
// The scenario is `approver-cross-org.integration.test.ts`'s: a Plant A
// request routed to the group CFO.
describe('ApprovalService — a failed cross-organization read filter refuses the node, named as that read (ADR-0142 D6)', () => {
  const PLANT_CTX = { userId: 'u_submitter', organizationId: 'o_plant', positions: [], permissions: [] } as any;
  const FILTER_READ = /^the cross-organization read filter \(who among the people of organization 'o_group' can read this request of organization 'o_plant'\) could not be read: membership read filter down\.$/;
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;
  let n = 0;

  beforeEach(() => {
    vi.mocked(filterApproversWhoCanRead).mockClear();
    engine = makeFakeEngine();
    engine._tables['sys_user'].push({ id: 'u_cfo' });
    engine._tables['sys_organization'] = [
      { id: 'o_group', slug: 'acme-group', parent_organization_id: null },
      { id: 'o_plant', slug: 'acme-plant-a', parent_organization_id: 'o_group' },
    ];
    engine._tables['sys_user_position'] = [{ id: 'up1', user_id: 'u_cfo', position: 'cfo', organization_id: 'o_group' }];
    engine._tables['sys_member'] = [{ id: 'm1', user_id: 'u_cfo', organization_id: 'o_plant', role: 'member' }];
    n = 0;
    svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(1767000000000 + (n++) * 1000) },
      tenancyPosture: () => 'group',
    });
  });

  const node = (approver: Record<string, unknown>) => ({
    object: 'purchase_order',
    recordId: 'po1',
    runId: 'run_1',
    nodeId: 'group_signoff',
    flowName: 'po_approval',
    config: { approvers: [approver as any], behavior: 'unanimous' as const, lockRecord: false, onEmptyApprovers: 'admin_rescue' as const },
    record: { id: 'po1', signoff_position: 'cfo' },
  });
  const refusalOf = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);

  for (const [label, approver] of [
    ['a static position approver', { type: 'position', value: 'cfo', organization: '$root' }],
    ['an expression approver resolving as position', { type: 'expression', value: 'trigger.signoff_position', resolveAs: 'position', organization: '$root' }],
  ] as const) {
    it(`control — ${label} reaches the group CFO through the filter`, async () => {
      const req = await svc.openNodeRequest(node(approver), PLANT_CTX) as any;
      expect(req.pending_approvers).toEqual(['u_cfo']);
      expect(filterApproversWhoCanRead).toHaveBeenCalledTimes(1);
    });

    it(`${label}: the filter's failure refuses the node and names the filter's read`, async () => {
      vi.mocked(filterApproversWhoCanRead).mockRejectedValueOnce(new Error('membership read filter down'));
      const refusal = await refusalOf(svc.openNodeRequest(node(approver), PLANT_CTX));

      expect(refusal).toBeInstanceOf(ApproverDirectoryUnreadableError);
      expect(refusal).toMatchObject({ approverType: 'position', approverValue: 'cfo', retryable: true });
      expect((refusal as ApproverDirectoryUnreadableError).failedRead).toMatch(FILTER_READ);
      expect(engine._tables['sys_approval_request'] ?? []).toEqual([]);
    });
  }
});

// #3807 follow-up: `queue` was not the only way to end up with a slot nobody
// can act on — every GRAPH approver type falls back to the same literal when
// its lookup finds no one, and that fallback used to happen in total silence.
// A stuck approval was the first symptom; the log said nothing. The literal
// stays (15.x slots and substring fixtures depend on it) — it just announces
// itself now.
describe('ApprovalService — a graph approver that expands to nobody warns (#3807)', () => {
  const svcWithWarnings = (engine: any) => {
    const warnings: any[] = [];
    let n = 0;
    const svc = new ApprovalService({
      engine,
      clock: { now: () => new Date(1757000000000 + (n++) * 1000) },
      logger: { warn: (msg: any, meta: any) => warnings.push([msg, meta]) },
    });
    return { svc, warnings };
  };

  // `value` is OPTIONAL because `manager` omits it (it is resolved from the
  // submitter's `sys_user.manager_id`, never authored) — and the literal it
  // falls back to interpolates that absence, which is the row below.
  const approverInput = (type: string, value?: string) => ({
    ...openInput([]),
    config: {
      approvers: [value === undefined ? { type } : { type, value }],
      behavior: 'first_response' as const,
      lockRecord: false,
    },
  });

  // `manager` is no longer a row here (#22558): it names a PERSON, so resolving
  // to nobody now adds no slot at all instead of the dead `manager:undefined`
  // literal this table used to pin — see the `manager` case just below and the
  // #22558 describe further down.
  it.each([
    ['team', 'team_gone'],
    ['department', 'bu_gone'],
    ['position', 'nobody_holds_this'],
    ['org_membership_level', 'member'],
  ])('%s: the dead literal is logged with its type, value and org', async (type, value) => {
    const engine = makeFakeEngine();
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(approverInput(type, value), CTX);

    expect(req.pending_approvers).toEqual([`${type}:${value}`]);
    const hit = warnings.find(([msg]) => String(msg).includes('expanded to nobody'));
    expect(hit, `no warning for ${type}`).toBeTruthy();
    // [#23556] The line names the slot and points at the node's policy; the
    // request's fate is the node-level line's to state, so this one never says
    // the request "cannot advance" — false on the default admin_rescue path.
    expect(String(hit[0])).toContain(`'${type}:${value}'`);
    expect(String(hit[0])).toContain('onEmptyApprovers');
    expect(String(hit[0])).not.toMatch(/cannot advance/);
    expect(hit[1]).toMatchObject({ type, value, organizationId: 't1' });
  });

  // The warning `manager` had as a graph type survives without a slot: an
  // unset `sys_user.manager_id` is the common cause and nothing else on the
  // request names it. What it must no longer say is that a slot routes anywhere.
  it('manager: resolving to nobody adds NO slot, and the warning says so', async () => {
    const engine = makeFakeEngine();
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(approverInput('manager') as any, CTX) as any;

    expect(req.pending_approvers).toEqual([]);
    expect(warnings.filter(([msg]) => String(msg).includes('expanded to nobody'))).toEqual([]);
    const hit = warnings.find(([msg]) => String(msg).includes("approver 'manager' resolved to nobody"));
    expect(hit, 'no warning for manager').toBeTruthy();
    expect(hit[1]).toMatchObject({ type: 'manager', value: null, organizationId: 't1' });
  });

  it('stays quiet when the graph DOES resolve someone', async () => {
    const engine = makeFakeEngine();
    engine._tables['sys_team_member'] = [{ id: 'tm1', team_id: 'team_ok', user_id: 'u5' }];
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(approverInput('team', 'team_ok'), CTX);

    expect(req.pending_approvers).toEqual(['u5']);
    expect(warnings.filter(([msg]) => String(msg).includes('expanded to nobody'))).toEqual([]);
  });

  // #27397: a `user` id no account carries is the graph types' dead end in
  // another spelling — the same warning, then NO slot (the bare id is a slot
  // no one can take), so the node's onEmptyApprovers decides the slate.
  it('`user`: an id no account carries warns as the graph types do, and adds no slot', async () => {
    const engine = makeFakeEngine();
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(approverInput('user', 'u_unknown') as any, CTX) as any;

    expect(req.pending_approvers).not.toContain('u_unknown');
    expect(req.pending_approvers).not.toContain('user:u_unknown');
    const hit = warnings.find(([msg]) => String(msg).includes("approver 'user:u_unknown' expanded to nobody"));
    expect(hit, 'no warning for user').toBeTruthy();
    expect(hit[1]).toMatchObject({ type: 'user', value: 'u_unknown', organizationId: 't1' });
  });

  it('stays quiet for a `user` an account carries', async () => {
    const engine = makeFakeEngine();
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(approverInput('user', 'u9') as any, CTX) as any;

    expect(req.pending_approvers).toEqual(['u9']);
    expect(warnings.filter(([msg]) => String(msg).includes('expanded to nobody'))).toEqual([]);
  });

  it('a failed directory read keeps the `user` slot: it proves no one is missing', async () => {
    const engine = makeFakeEngine();
    const find = engine.find.bind(engine);
    engine.find = async (object: string, options?: any) => {
      if (object === 'sys_user') throw new Error('directory down');
      return find(object, options);
    };
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(approverInput('user', 'u_unknown') as any, CTX) as any;

    expect(req.pending_approvers).toEqual(['u_unknown']);
    expect(warnings.filter(([msg]) => String(msg).includes('expanded to nobody'))).toEqual([]);
  });
});

// #27752: the two siblings of #27397's `user` treatment. A `field` approver
// reads its ids off the record, and an out-of-office delegation reroutes an
// approver to its delegate: either can name an id no account carries, which
// was a phantom slot no one could take.
describe('ApprovalService — a `field` id or an out-of-office delegate that names no account (#27752)', () => {
  const svcWithWarnings = (engine: any) => {
    const warnings: any[] = [];
    let n = 0;
    const svc = new ApprovalService({
      engine,
      clock: { now: () => new Date(1757000000000 + (n++) * 1000) },
      logger: { warn: (msg: any, meta: any) => warnings.push([msg, meta]) },
    });
    return { svc, warnings };
  };

  const fieldInput = (held: unknown, configExtra: Record<string, any> = {}) => ({
    ...openInput([]),
    record: { id: 'opp1', amount: 100, approver_ids: held },
    config: {
      approvers: [{ type: 'field' as const, value: 'approver_ids' }],
      behavior: 'first_response' as const,
      lockRecord: false,
      ...configExtra,
    },
  });
  const userInput = (value: string) => ({
    ...openInput([]),
    config: {
      approvers: [{ type: 'user' as const, value }],
      behavior: 'first_response' as const,
      lockRecord: false,
    },
  });
  const delegation = (delegator: string, delegate: string, id = `del_${delegator}`) => ({
    id, delegator_id: delegator, delegate_id: delegate,
    valid_from: '2025-01-01T00:00:00Z', valid_until: '2027-01-01T00:00:00Z',
    reason: 'leave', organization_id: 't1',
  });
  const nobody = (warnings: any[]) => warnings.filter(([msg]) => String(msg).includes('expanded to nobody'));
  const substitutes = (engine: any) => (engine._tables['sys_approval_action'] ?? [])
    .filter((r: any) => r.action === 'ooo_substitute');
  const sysUserDown = (engine: any) => {
    const find = engine.find.bind(engine);
    engine.find = async (object: string, options?: any) => {
      if (object === 'sys_user') throw new Error('directory down');
      return find(object, options);
    };
  };

  it('`field`: an id no account carries warns as `user` does, and adds no slot', async () => {
    const engine = makeFakeEngine();
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(fieldInput(['u2', 'u_gone']) as any, CTX) as any;

    expect(req.pending_approvers).toEqual(['u2']);
    const hits = nobody(warnings);
    expect(hits).toHaveLength(1);
    expect(String(hits[0][0])).toContain("approver 'field:approver_ids' id 'u_gone' expanded to nobody");
    expect(hits[0][1]).toMatchObject({ type: 'field', value: 'approver_ids', id: 'u_gone', organizationId: 't1' });
  });

  it('`field`: a slate it empties reaches the node\'s onEmptyApprovers', async () => {
    const engine = makeFakeEngine();
    const { svc } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(fieldInput('u_gone', {
      onEmptyApprovers: 'fallback',
      fallbackApprovers: [{ type: 'user', value: 'u_backstop' }],
    }) as any, CTX) as any;

    expect(req.pending_approvers).toEqual(['u_backstop']);
  });

  it('`field`: ids an account carries stay quiet', async () => {
    const engine = makeFakeEngine();
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(fieldInput('u2,u3') as any, CTX) as any;

    expect(req.pending_approvers.sort()).toEqual(['u2', 'u3']);
    expect(nobody(warnings)).toEqual([]);
  });

  it('`field`: a failed directory read keeps the slot', async () => {
    const engine = makeFakeEngine();
    sysUserDown(engine);
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(fieldInput(['u_gone']) as any, CTX) as any;

    expect(req.pending_approvers).toEqual(['u_gone']);
    expect(nobody(warnings)).toEqual([]);
  });

  it('a delegate no account carries falls back to the original approver, with the warning and no substitution', async () => {
    const engine = makeFakeEngine();
    engine._tables['sys_approval_delegation'] = [delegation('u2', 'u_gone')];
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(userInput('u2') as any, CTX) as any;

    expect(req.pending_approvers).toEqual(['u2']);
    const hits = nobody(warnings);
    expect(hits).toHaveLength(1);
    expect(String(hits[0][0])).toContain("out-of-office delegate 'u_gone' of 'u2' expanded to nobody");
    expect(hits[0][1]).toMatchObject({ delegatorId: 'u2', delegateId: 'u_gone', organizationId: 't1' });
    expect(substitutes(engine)).toEqual([]);
  });

  it('a dead delegate at the end of a chain falls back to the original approver, not a middle hop', async () => {
    const engine = makeFakeEngine();
    engine._tables['sys_approval_delegation'] = [delegation('u2', 'u3'), delegation('u3', 'u_gone')];
    const { svc } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(userInput('u2') as any, CTX) as any;

    expect(req.pending_approvers).toEqual(['u2']);
    expect(substitutes(engine)).toEqual([]);
  });

  it('a dead delegate on a `field` id falls back to that id', async () => {
    const engine = makeFakeEngine();
    engine._tables['sys_approval_delegation'] = [delegation('u3', 'u_gone')];
    const { svc } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(fieldInput(['u2', 'u3']) as any, CTX) as any;

    expect(req.pending_approvers.sort()).toEqual(['u2', 'u3']);
  });

  it('a live delegate still routes, with its substitution', async () => {
    const engine = makeFakeEngine();
    engine._tables['sys_approval_delegation'] = [delegation('u2', 'u9')];
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(userInput('u2') as any, CTX) as any;

    expect(req.pending_approvers).toEqual(['u9']);
    expect(nobody(warnings)).toEqual([]);
    expect(substitutes(engine)).toHaveLength(1);
  });

  it('a failed directory read keeps the delegate', async () => {
    const engine = makeFakeEngine();
    engine._tables['sys_approval_delegation'] = [delegation('u2', 'u_gone')];
    sysUserDown(engine);
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(userInput('u2') as any, CTX) as any;

    expect(req.pending_approvers).toEqual(['u_gone']);
    expect(nobody(warnings)).toEqual([]);
  });
});

// #27879: the third sibling of #27397 / #27752. An `expression` approver
// resolved as users (`resolveAs: 'user'`, the default) treats each value its
// CEL yields as a person, so an id no account carries was a phantom slot.
describe('ApprovalService — an `expression` id that names no account (#27879)', () => {
  const svcWithWarnings = (engine: any) => {
    const warnings: any[] = [];
    let n = 0;
    const svc = new ApprovalService({
      engine,
      clock: { now: () => new Date(1757000000000 + (n++) * 1000) },
      logger: { warn: (msg: any, meta: any) => warnings.push([msg, meta]) },
    });
    return { svc, warnings };
  };

  const exprInput = (picked: unknown, configExtra: Record<string, any> = {}) => ({
    ...openInput([]),
    variables: { picked },
    config: {
      approvers: [{ type: 'expression' as const, value: 'vars.picked' }],
      behavior: 'first_response' as const,
      lockRecord: false,
      ...configExtra,
    },
  });
  const nobody = (warnings: any[]) => warnings.filter(([msg]) => String(msg).includes('expanded to nobody'));

  it('an id no account carries warns as `user` does, and adds no slot', async () => {
    const engine = makeFakeEngine();
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(exprInput(['u2', 'u_gone']) as any, CTX) as any;

    expect(req.pending_approvers).toEqual(['u2']);
    const hits = nobody(warnings);
    expect(hits).toHaveLength(1);
    expect(String(hits[0][0])).toContain("approver 'expression' id 'u_gone' expanded to nobody");
    expect(hits[0][1]).toMatchObject({ type: 'expression', value: 'vars.picked', id: 'u_gone', organizationId: 't1' });
  });

  it('a slate it empties reaches the node\'s onEmptyApprovers', async () => {
    const engine = makeFakeEngine();
    const { svc } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(exprInput('u_gone', {
      onEmptyApprovers: 'fallback',
      fallbackApprovers: [{ type: 'user', value: 'u_backstop' }],
    }) as any, CTX) as any;

    expect(req.pending_approvers).toEqual(['u_backstop']);
  });

  it('ids an account carries stay quiet', async () => {
    const engine = makeFakeEngine();
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(exprInput('u2,u3') as any, CTX) as any;

    expect(req.pending_approvers.sort()).toEqual(['u2', 'u3']);
    expect(nobody(warnings)).toEqual([]);
  });

  it('a failed directory read keeps the slot', async () => {
    const engine = makeFakeEngine();
    const find = engine.find.bind(engine);
    engine.find = async (object: string, options?: any) => {
      if (object === 'sys_user') throw new Error('directory down');
      return find(object, options);
    };
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(exprInput(['u_gone']) as any, CTX) as any;

    expect(req.pending_approvers).toEqual(['u_gone']);
    expect(nobody(warnings)).toEqual([]);
  });

  it('a dead out-of-office delegate on an expression id falls back to that id', async () => {
    const engine = makeFakeEngine();
    engine._tables['sys_approval_delegation'] = [{
      id: 'del_u3', delegator_id: 'u3', delegate_id: 'u_gone',
      valid_from: '2025-01-01T00:00:00Z', valid_until: '2027-01-01T00:00:00Z',
      reason: 'leave', organization_id: 't1',
    }];
    const { svc } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(exprInput(['u2', 'u3']) as any, CTX) as any;

    expect(req.pending_approvers.sort()).toEqual(['u2', 'u3']);
  });
});

// The empty-slate policy that NAMES people. Before it, an empty
// `{ type: 'manager' }` rung had three endings and all three were bad: open on
// a slate nobody can act on and wait for an admin (`admin_rescue`), kill the
// run (`fail`), or wave the record through (`auto_approve`). `fallback` adds the
// fourth — open on someone who can actually decide.
//
// The rung is not special: every approver type can resolve to nobody. `manager`
// is just the one that gets there without anybody authoring a wrong value,
// which is why it is the proving case here. Since #22558 it leaves an EMPTY
// slate rather than the dead `manager:undefined` literal, so the
// `admin_rescue` degradations below open on `[]`.
describe("ApprovalService — onEmptyApprovers: 'fallback' (node-level named rescue)", () => {
  const svcWithWarnings = (engine: any) => {
    const warnings: any[] = [];
    let n = 0;
    const svc = new ApprovalService({
      engine,
      clock: { now: () => new Date(1757000000000 + (n++) * 1000) },
      logger: { warn: (msg: any, meta: any) => warnings.push([msg, meta]) },
    });
    return { svc, warnings };
  };

  /** A node whose only approver is an unset manager rung — the empty slate. */
  const managerNode = (configExtra: Record<string, any> = {}) => ({
    ...openInput([]),
    config: {
      approvers: [{ type: 'manager' as const }],
      behavior: 'first_response' as const,
      lockRecord: false,
      ...configExtra,
    },
  });

  const OWNER_BACKSTOP = { type: 'user' as const, value: 'u_backstop' };
  const said = (warnings: any[], needle: string) =>
    warnings.some(([msg]) => String(msg).includes(needle));
  // The fallback-FIRED warning. Not the bare policy spelling: the empty
  // `manager` rung's own warning names `onEmptyApprovers: 'fallback'` as its
  // remedy (#22558), so that needle would read "the fallback fired" off a
  // warning that only recommends it.
  const FALLBACK_FIRED = "per onEmptyApprovers: 'fallback'";

  it('opens the request on the declared fallback, never on the manager:undefined literal', async () => {
    const engine = makeFakeEngine();
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(managerNode({
      onEmptyApprovers: 'fallback',
      fallbackApprovers: [OWNER_BACKSTOP],
    }), CTX) as any;

    expect(req.status).toBe('pending');
    expect(req.pending_approvers).toEqual(['u_backstop']);
    expect(req.pending_approvers).not.toContain('manager:undefined');
    expect(said(warnings, FALLBACK_FIRED)).toBe(true);
    // The request is decidable by a person, so the admin-takeover warning must
    // NOT fire — it would be false about this request.
    expect(said(warnings, 'decidable only by a privileged admin')).toBe(false);
  });

  // "the same resolver as ordinary approver entries" is the ruled requirement,
  // so the fallback must expand a GRAPH type, not just literal ids.
  it('resolves the fallback through the same expansion approvers use', async () => {
    const engine = makeFakeEngine();
    engine._tables['sys_team_member'] = [{ id: 'tm1', team_id: 'team_ok', user_id: 'u5' }];
    const { svc } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(managerNode({
      onEmptyApprovers: 'fallback',
      fallbackApprovers: [{ type: 'team', value: 'team_ok' }],
    }), CTX) as any;

    expect(req.pending_approvers).toEqual(['u5']);
  });

  it('namespaces the fallback resolution inputs in the audit snapshot, keeping the primary ones', async () => {
    const engine = makeFakeEngine();
    const { svc } = svcWithWarnings(engine);
    await svc.openNodeRequest({
      ...openInput([]),
      variables: { primary: [], rescue: ['u7'] },
      config: {
        approvers: [{ type: 'expression' as const, value: 'vars.primary' }],
        behavior: 'first_response' as const,
        lockRecord: false,
        onEmptyApprovers: 'fallback',
        fallbackApprovers: [{ type: 'expression' as const, value: 'vars.rescue' }],
      },
    } as any, CTX);

    const snapshot = JSON.parse(engine._tables['sys_approval_request'][0].node_config_json);
    // WHY the fallback fired, and WHO it picked — both answerable later.
    expect(snapshot.__resolvedFrom).toEqual({
      'expression#0': [],
      'fallback:expression#0': ['u7'],
    });
  });

  // A fallback is a rescue path: when it too finds nobody the run must not die
  // and the record must not be waved through. It degrades to the default.
  it('degrades to admin_rescue when the fallback ITSELF resolves to nobody', async () => {
    const engine = makeFakeEngine();
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(managerNode({
      onEmptyApprovers: 'fallback',
      fallbackApprovers: [{ type: 'team', value: 'team_also_gone' }],
    }), CTX) as any;

    expect(req.status).toBe('pending');
    // The abandoned primary slate: the empty manager rung added no slot.
    expect(req.pending_approvers).toEqual([]);
    expect(said(warnings, 'resolved to nobody either')).toBe(true);
    expect(said(warnings, 'decidable only by a privileged admin')).toBe(true);
  });

  // The spec refuses this pairing at authoring time; a STORED node written
  // before the policy existed can still reach the service.
  it('degrades to admin_rescue when the policy is declared with no fallbackApprovers', async () => {
    const engine = makeFakeEngine();
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(managerNode({ onEmptyApprovers: 'fallback' }), CTX) as any;

    expect(req.status).toBe('pending');
    expect(req.pending_approvers).toEqual([]);
    expect(said(warnings, 'with no fallbackApprovers')).toBe(true);
    expect(said(warnings, 'decidable only by a privileged admin')).toBe(true);
  });

  it('never consults the fallback when the primary slate resolved someone', async () => {
    const engine = makeFakeEngine();
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest({
      ...openInput([]),
      config: {
        approvers: [{ type: 'user' as const, value: 'u9' }],
        behavior: 'first_response' as const,
        lockRecord: false,
        onEmptyApprovers: 'fallback',
        fallbackApprovers: [OWNER_BACKSTOP],
      },
    } as any, CTX) as any;

    expect(req.pending_approvers).toEqual(['u9']);
    expect(said(warnings, FALLBACK_FIRED)).toBe(false);
  });

  // ── negative controls ─────────────────────────────────────────────
  //
  // The other three policies are untouched by this change — including when a
  // `fallbackApprovers` list is present on the row (the spec refuses that
  // pairing at authoring time; the runtime simply does not read it).

  it("'fail' still fails loudly, fallbackApprovers on the row or not", async () => {
    const engine = makeFakeEngine();
    const { svc } = svcWithWarnings(engine);
    await expect(svc.openNodeRequest(managerNode({
      onEmptyApprovers: 'fail', fallbackApprovers: [OWNER_BACKSTOP],
    }), CTX)).rejects.toThrow(/NO_APPROVERS/);
    expect(engine._tables['sys_approval_request'] ?? []).toHaveLength(0);
  });

  it("'auto_approve' still waves through, fallbackApprovers on the row or not", async () => {
    const engine = makeFakeEngine();
    const { svc } = svcWithWarnings(engine);
    const outcome = await svc.openNodeRequest(managerNode({
      onEmptyApprovers: 'auto_approve', fallbackApprovers: [OWNER_BACKSTOP],
    }), CTX);
    expect(outcome).toEqual({ autoApproved: true, reason: 'empty_approvers' });
    expect(engine._tables['sys_approval_request'] ?? []).toHaveLength(0);
  });

  it("'admin_rescue' still opens — on the empty slate — and warns", async () => {
    const engine = makeFakeEngine();
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(managerNode({
      onEmptyApprovers: 'admin_rescue', fallbackApprovers: [OWNER_BACKSTOP],
    }), CTX) as any;
    expect(req.pending_approvers).toEqual([]);
    expect(said(warnings, 'decidable only by a privileged admin')).toBe(true);
    expect(said(warnings, FALLBACK_FIRED)).toBe(false);
  });
});

// #22558 — a PERSON approver (`manager`, `field`) that resolves to nobody adds
// NO slot. Measured on 17.7.0 in a downstream app: a `{ type: 'manager' }` step
// for a record whose owner carries no `manager_id` opened with
// `pending_approvers: ["manager:undefined"]` on both read doors — a slot that
// reads as real, interpolates a missing value, and can be taken by nobody (the
// acting path admits only a user id, the caller's own email, or a held
// `position:<p>` address). The documented contract
// (`content/docs/automation/approvals.mdx`) is that an entry resolving to
// nobody contributes nothing and the node's `onEmptyApprovers` policy decides
// the empty slate.
//
// The directory is REAL here, not absent: the owner has a `sys_user` row whose
// `manager_id` is null — the exact shape the report measured — beside a second
// owner who does have one (the control).
describe('ApprovalService — a person approver that resolves to nobody adds no slot (#22558)', () => {
  const svcWithWarnings = (engine: any) => {
    const warnings: any[] = [];
    let n = 0;
    const svc = new ApprovalService({
      engine,
      clock: { now: () => new Date(1757000000000 + (n++) * 1000) },
      logger: { warn: (msg: any, meta: any) => warnings.push([msg, meta]) },
    });
    return { svc, warnings };
  };
  const said = (warnings: any[], needle: string) =>
    warnings.some(([msg]) => String(msg).includes(needle));

  const seedDirectory = (engine: any) => {
    putAccounts(engine, 
      { id: 'u_no_mgr', manager_id: null },
      { id: 'u_has_mgr', manager_id: 'u_boss' },
      { id: 'u_boss', manager_id: null },
    );
  };

  /** A node on a record owned by `owner`, with the given approvers / config. */
  const node = (owner: string, approvers: any[], configExtra: Record<string, any> = {}) => ({
    ...openInput([]),
    record: { id: 'opp1', amount: 100, owner_id: owner },
    config: {
      approvers,
      behavior: 'first_response' as const,
      lockRecord: false,
      ...configExtra,
    },
  });

  it('a manager step for an owner with no manager_id opens on an EMPTY pending_approvers, and admin_rescue fires', async () => {
    const engine = makeFakeEngine();
    seedDirectory(engine);
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(node('u_no_mgr', [{ type: 'manager' }]), CTX) as any;

    expect(req.status).toBe('pending');
    expect(req.pending_approvers).toEqual([]);
    // The stored row — what both read doors serve — holds no slot either.
    const stored = String(engine._tables['sys_approval_request'][0].pending_approvers ?? '');
    expect(stored.split(',').filter(Boolean)).toEqual([]);
    // `onEmptyApprovers` defaults to admin_rescue, and it fired on this slate.
    expect(said(warnings, 'decidable only by a privileged admin')).toBe(true);
  });

  it("the same step under onEmptyApprovers: 'fallback' opens on the named people", async () => {
    const engine = makeFakeEngine();
    seedDirectory(engine);
    const { svc } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(node('u_no_mgr', [{ type: 'manager' }], {
      onEmptyApprovers: 'fallback',
      fallbackApprovers: [{ type: 'user', value: 'u_backstop' }],
    }), CTX) as any;

    expect(req.pending_approvers).toEqual(['u_backstop']);
  });

  it("control: an owner WITH a manager gets that manager's slot", async () => {
    const engine = makeFakeEngine();
    seedDirectory(engine);
    const { svc, warnings } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(node('u_has_mgr', [{ type: 'manager' }]), CTX) as any;

    expect(req.pending_approvers).toEqual(['u_boss']);
    expect(said(warnings, "approver 'manager' resolved to nobody")).toBe(false);
    expect(said(warnings, 'decidable only by a privileged admin')).toBe(false);
  });

  // Beside other entries an empty manager rung contributes nothing, so the
  // others carry the request — the "second entry that cannot resolve empty"
  // escape the docs name for an unset manager. Under `unanimous` the dead
  // literal used to be an unapprovable slot that held the request open after
  // every real approver had approved.
  it('beside a concrete approver, an empty manager rung adds nothing and does not hold a unanimous request open', async () => {
    const engine = makeFakeEngine();
    seedDirectory(engine);
    const { svc } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(node(
      'u_no_mgr', [{ type: 'manager' }, { type: 'user', value: 'u9' }], { behavior: 'unanimous' },
    ), CTX) as any;
    expect(req.pending_approvers).toEqual(['u9']);

    const out = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    expect(out.finalized).toBe(true);
    expect(out.request.status).toBe('approved');
  });

  // `field` is the other person type. On the open path the record is always
  // present (the live re-read falls back to the trigger snapshot, then `{}`),
  // so an empty field already contributed nothing; this pins that it still
  // does, beside the manager change.
  it('an empty field approver adds no slot either', async () => {
    const engine = makeFakeEngine();
    const { svc } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(node('u_no_mgr', [{ type: 'field', value: 'reviewer' }]), CTX) as any;
    expect(req.pending_approvers).toEqual([]);
  });

  // The kept half: a GROUP type's literal is untouched. For `position` the
  // literal IS an acting address — a holder staffed in later decides it.
  it('kept: an unstaffed position still opens on its position literal', async () => {
    const engine = makeFakeEngine();
    const { svc } = svcWithWarnings(engine);
    const req = await svc.openNodeRequest(node('u_no_mgr', [{ type: 'position', value: 'cfo' }]), CTX) as any;
    expect(req.pending_approvers).toEqual(['position:cfo']);
  });

  // ── stored rows: the disposition of a request opened before this fix ──
  //
  // A pending request a pre-fix release opened already holds the dead slot.
  // Nothing rewrites it. Each pin below takes a request the current code
  // opened on `[manager, user u9]` and puts the STORED row back into the
  // pre-fix shape, then drives its next transition.

  /** Open `[manager, user u9]` unanimous, then hand back the stored row. */
  const openUnanimous = async (svc: ApprovalService, engine: any) => {
    const req = await svc.openNodeRequest(node(
      'u_no_mgr', [{ type: 'manager' }, { type: 'field', value: 'reviewer' }, { type: 'user', value: 'u9' }],
      { behavior: 'unanimous' },
    ), CTX) as any;
    return { req, row: engine._tables['sys_approval_request'][0] };
  };

  it('stored row WITH the open-time slate snapshot keeps its dead slot: not rewritten, still an admin rescue', async () => {
    const engine = makeFakeEngine();
    seedDirectory(engine);
    const { svc } = svcWithWarnings(engine);
    const { req, row } = await openUnanimous(svc, engine);
    // The pre-fix shape: the literal on the slate AND in the tally snapshot.
    const cfg = JSON.parse(row.node_config_json);
    cfg.__approverGroups = { 'manager:undefined': ['#0'], u9: ['#2'] };
    row.node_config_json = JSON.stringify(cfg);
    row.pending_approvers = 'manager:undefined,u9';

    const vote = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    expect(vote.finalized).toBe(false);
    expect(vote.request.pending_approvers).toEqual(['manager:undefined']);

    // The recovery it always had: a privileged override decides it outright.
    const rescue = await svc.decideNode(req.id, { decision: 'approve', actorId: 'admin_x' }, SYS);
    expect(rescue.finalized).toBe(true);
    expect(rescue.request.status).toBe('approved');
  });

  // A request opened before the tally snapshot existed is re-resolved at its
  // next approve, against the stored payload — none here, so the person
  // rungs have no record to read (the one way `field` reaches the no-slot
  // branch). Both now add nothing, so the dead slots stop counting.
  it('stored row WITHOUT a snapshot is re-evaluated at its next approve: the dead person slots stop counting', async () => {
    const engine = makeFakeEngine();
    seedDirectory(engine);
    const { svc } = svcWithWarnings(engine);
    const { req, row } = await openUnanimous(svc, engine);
    const cfg = JSON.parse(row.node_config_json);
    delete cfg.__approverGroups;
    row.node_config_json = JSON.stringify(cfg);
    row.payload_json = null;
    row.pending_approvers = 'manager:undefined,u9';

    const vote = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    expect(vote.finalized).toBe(true);
    expect(vote.request.status).toBe('approved');
  });
});

// ── File-access delegate (ADR-0104 D3 wave 2) ────────────────────────
//
// A decision attachment is OWNED by its `sys_approval_action` row, so the
// storage service would otherwise authorize the download by testing whether
// the caller can READ that row. It cannot — the table is closed to ordinary
// approver positions — which denied the very approver the attachment was filed
// for (reproduced in the browser against app-showcase). `sys_approval_action`
// therefore declares `fileAccessDelegate: 'approvals'` and the service answers,
// reusing the rule that already governs seeing a decision: visibility of the
// PARENT REQUEST, exactly as listActions applies it.
describe('ApprovalService — authorizeFileRead delegate (ADR-0104 D3 wave 2)', () => {
  const svcFor = (engine: any) => {
    let n = 0;
    return new ApprovalService({
      engine,
      clock: { now: () => new Date(1757000000000 + (n++) * 1000) },
    });
  };

  const seedDecision = async (engine: any) => {
    const svc = svcFor(engine);
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9', attachments: ['file_a'] }, SYS);
    const action = engine._tables['sys_approval_action'].find((a: any) => a.action === 'approve');
    return { svc, req, actionId: String(action.id) };
  };

  it('allows a caller who can see the parent request', async () => {
    const engine = makeFakeEngine();
    const { svc, actionId } = await seedDecision(engine);

    expect(await svc.authorizeFileRead(actionId, SYS)).toBe(true);
  });

  it('denies a caller who cannot see the parent request', async () => {
    const engine = makeFakeEngine();
    const { svc, actionId } = await seedDecision(engine);
    // loadRequest is the single gate this delegates to, as listActions does —
    // when it yields nothing for this caller, the bytes must be refused too.
    // ⛔ Not getRequest, which also serves the row alone (#46496).
    vi.spyOn(svc as any, 'loadRequest').mockResolvedValue(null);

    expect(await svc.authorizeFileRead(actionId, CTX)).toBe(false);
  });

  it('denies an unknown action id', async () => {
    const engine = makeFakeEngine();
    const { svc } = await seedDecision(engine);

    expect(await svc.authorizeFileRead('aact_does_not_exist', SYS)).toBe(false);
    expect(await svc.authorizeFileRead('', SYS)).toBe(false);
  });

  it('fails CLOSED when the lookup throws', async () => {
    const engine = makeFakeEngine();
    const { svc, actionId } = await seedDecision(engine);
    vi.spyOn(engine as any, 'find').mockRejectedValue(new Error('driver down'));

    expect(await svc.authorizeFileRead(actionId, SYS)).toBe(false);
  });

  it('[#46121] names the record under approval, none for an unknown action, and throws on a failed read', async () => {
    const engine = makeFakeEngine();
    const { svc, actionId } = await seedDecision(engine);
    const { object, recordId } = openInput(['u9']);
    expect(await svc.downloadBasis(actionId)).toEqual({ records: [{ object, recordId }] });
    expect(await svc.downloadBasis('aact_does_not_exist')).toEqual({ records: [] });
    expect(await svc.downloadBasis('')).toEqual({ records: [] });
    vi.spyOn(engine as any, 'find').mockRejectedValue(new Error('driver down'));
    await expect(svc.downloadBasis(actionId)).rejects.toThrow();
  });

  it('sys_approval_action declares the delegate, so the storage gate asks the service', async () => {
    const { SysApprovalAction } = await import('./sys-approval-action.object.js');
    expect((SysApprovalAction as any).fileAccessDelegate).toBe('approvals');
  });
});

// ── Schema-read delegate (ADR-0106, decision 6840464379) ─────────────
//
// The metadata API answers an object the caller may not read as absent, and
// both request objects are closed on the data side on purpose, so without a
// delegate a non-admin approver could not be served the definitions the
// request page renders from. Both objects declare `schemaReadDelegate:
// 'approvals'`, and the service answers by its own request visibility rule,
// asked without a named request: does the caller see at least one?
describe('ApprovalService — authorizeSchemaRead delegate (ADR-0106, decision 6840464379)', () => {
  const OBJECTS = ['sys_approval_request', 'sys_approval_action'];
  const as = (userId: string) => ({ userId, tenantId: 't1', positions: [], permissions: [] }) as any;
  const seed = async () => {
    const engine = makeFakeEngine();
    let n = 0;
    const svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(1757000000000 + (n++) * 1000) } });
    await svc.openNodeRequest(openInput(['u9']), CTX);
    return svc;
  };

  it('admits the pending approver and the submitter, for both objects', async () => {
    const svc = await seed();
    for (const object of OBJECTS) {
      expect(await svc.authorizeSchemaRead(object, as('u9')), `approver ${object}`).toBe(true);
      expect(await svc.authorizeSchemaRead(object, CTX), `submitter ${object}`).toBe(true);
    }
  });

  it('refuses a member party to no request', async () => {
    const svc = await seed();
    for (const object of OBJECTS) expect(await svc.authorizeSchemaRead(object, as('u5')), object).toBe(false);
  });

  it('answers by the request read door\'s own rule — never a second copy of it', async () => {
    const svc = await seed();
    // The door and the delegate read ONE rule, `participantProbes`.
    const probes = vi.spyOn(svc as any, 'participantProbes');
    await (svc as any).visibleRequestIds(as('u9'), approvalOrgScope(as('u9')));
    expect(probes).toHaveBeenCalledTimes(1);
    probes.mockReturnValueOnce([]);
    expect(await svc.authorizeSchemaRead('sys_approval_request', as('u9'))).toBe(false);
    expect(probes).toHaveBeenCalledTimes(2);
    expect(probes.mock.calls[1][1]).toMatchObject({ tenantOrg: 't1' });
    // The override holder's unrestricted view (the door's `null`) needs no probe.
    // The gate lives on the service's one `ApprovalActors`; u5 is party to
    // nothing, so the `true` below is the spy's answer and proves the door asks
    // that instance (the positive control for this seam).
    const override = vi.spyOn((svc as any).actors, 'isOverrideActor').mockReturnValueOnce(true);
    expect(await svc.authorizeSchemaRead('sys_approval_request', as('u5'))).toBe(true);
    expect(override).toHaveBeenCalledTimes(1);
    expect(override).toHaveBeenCalledWith(expect.anything(), 't1');
    expect(probes).toHaveBeenCalledTimes(2);
  });

  it('counts only requests the door serves in the caller\'s organization', async () => {
    const svc = await seed(); // t1: submitter u1, pending approver u9
    // u9 also decides a request in t2.
    const inT2 = { userId: 'u3', tenantId: 't2', positions: [], permissions: [] } as any;
    const req = (await svc.openNodeRequest(openInput(['u9'], { recordId: 'opp_t2', record: { id: 'opp_t2' } }), inT2)) as { id: string };
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    const u9In = (tenantId: string) => ({ userId: 'u9', tenantId, positions: [], permissions: [] }) as any;
    expect(await svc.authorizeSchemaRead('sys_approval_request', u9In('t1')), 'pending approver in t1').toBe(true);
    expect(await svc.authorizeSchemaRead('sys_approval_request', u9In('t2')), 'past actor in t2').toBe(true);
    // In t3 u9 is party to nothing: the t2 decision the already-acted probe
    // collects is not a request the door serves there.
    expect(await svc.authorizeSchemaRead('sys_approval_request', u9In('t3')), 'party to nothing in t3').toBe(false);
  });

  it('asks the door once per request context, for both objects', async () => {
    const svc = await seed();
    const asked = vi.spyOn(svc as any, 'servesAnyRequest');
    const ctx = as('u9');
    for (const object of OBJECTS) expect(await svc.authorizeSchemaRead(object, ctx), object).toBe(true);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(await svc.authorizeSchemaRead('sys_approval_request', as('u9'))).toBe(true);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  // [#33046] Every hidden-object list read by a member asks this, so it is an
  // existence question asked as one: each approval-table read fetches at most
  // one row — never the door's 10000-row id windows gathered into one `$in`.
  describe('bounded probe', () => {
    const APPROVAL_TABLES = new Set(['sys_approval_approver', 'sys_approval_request', 'sys_approval_action']);
    const member = (userId: string, tenantId: string, positions: string[] = []) =>
      ({ userId, tenantId, positions, permissions: [] }) as any;
    /** A request in `org` and one decision on it, written straight to the tables. */
    const seedHistory = (engine: any, org: string, action: Record<string, unknown>) => {
      const id = `req_${org}_${Math.random().toString(36).slice(2, 8)}`;
      engine._tables.sys_approval_request ??= [];
      engine._tables.sys_approval_action ??= [];
      engine._tables.sys_approval_request.push({ id, organization_id: org, submitter_id: 'u_other', status: 'approved' });
      engine._tables.sys_approval_action.push({ id: `aact_${id}`, request_id: id, organization_id: org, action: 'approve', ...action });
      return id;
    };
    const ask = async (engine: any, ctx: any) => {
      const svc = new ApprovalService({ engine });
      const from = engine._finds.length;
      const verdict = await svc.authorizeSchemaRead('sys_approval_request', ctx);
      const reads = engine._finds.slice(from).filter((f: any) => APPROVAL_TABLES.has(f.object));
      return { verdict, reads };
    };
    const expectBounded = (reads: Array<{ object: string; options: any }>, label: string) => {
      expect(reads.length, `${label}: the probe read something`).toBeGreaterThan(0);
      for (const { object, options } of reads) {
        expect(options.limit, `${label}: ${object} read is bounded`).toBeLessThanOrEqual(1);
        expect(JSON.stringify(options.where), `${label}: ${object} read gathers no id window`).not.toMatch(/"id":\{"\$in"/);
      }
    };

    it('admits the pending approver and the submitter with bounded reads', async () => {
      const engine = makeFakeEngine();
      await new ApprovalService({ engine: engine as any }).openNodeRequest(openInput(['u9']), CTX);
      for (const [label, ctx] of [['pending approver', member('u9', 't1')], ['submitter', CTX]] as const) {
        const { verdict, reads } = await ask(engine, ctx);
        expect(verdict, label).toBe(true);
        expectBounded(reads, label);
      }
    });

    it('admits a past actor by actor_id and a slot holder by acted_as, with bounded reads, and only in their organization', async () => {
      const engine = makeFakeEngine();
      // A long history in t1 that is nobody's business but u_old's…
      for (let i = 0; i < 50; i++) seedHistory(engine, 't1', { actor_id: 'u_old' });
      // …one decision u7 took in person, one taken under `position:mgr`.
      seedHistory(engine, 't1', { actor_id: 'u7' });
      seedHistory(engine, 't1', { actor_id: 'u_holder', acted_as: 'position:mgr' });
      // And one in t2, which must not count in t1.
      seedHistory(engine, 't2', { actor_id: 'u8' });

      const cases: Array<[string, any, boolean]> = [
        ['past actor (actor_id)', member('u7', 't1'), true],
        ['slot holder (acted_as)', member('u6', 't1', ['mgr']), true],
        ['non-participant', member('u5', 't1'), false],
        ['non-participant holding another position', member('u5', 't1', ['clerk']), false],
        ['past actor in another organization only', member('u8', 't1'), false],
        ['past actor in their own organization', member('u8', 't2'), true],
      ];
      for (const [label, ctx, expected] of cases) {
        const { verdict, reads } = await ask(engine, ctx);
        expect(verdict, label).toBe(expected);
        expectBounded(reads, label);
      }
    });

    it('a decision whose request is gone serves nothing', async () => {
      const engine = makeFakeEngine();
      const id = seedHistory(engine, 't1', { actor_id: 'u7' });
      engine._tables.sys_approval_request = engine._tables.sys_approval_request.filter((r: any) => r.id !== id);
      const { verdict, reads } = await ask(engine, member('u7', 't1'));
      expect(verdict).toBe(false);
      expectBounded(reads, 'orphaned decision');
    });

    it('sys_approval_action indexes the columns the probe filters on', async () => {
      const { SysApprovalAction } = await import('./sys-approval-action.object.js');
      const indexed = ((SysApprovalAction as any).indexes ?? []).map((i: any) => i.fields.join(','));
      expect(indexed).toContain('actor_id,organization_id');
      expect(indexed).toContain('acted_as,organization_id');
    });
  });

  it('speaks only for its own two objects, whoever asks', async () => {
    const svc = await seed();
    for (const object of ['sys_approval_approver', 'opportunity', 'sys_user', '']) {
      expect(await svc.authorizeSchemaRead(object, as('u9')), object).toBe(false);
    }
  });

  it('both request objects declare the delegate, and no other approvals object does', async () => {
    const { SysApprovalRequest } = await import('./sys-approval-request.object.js');
    const { SysApprovalAction } = await import('./sys-approval-action.object.js');
    expect((SysApprovalRequest as any).schemaReadDelegate).toBe('approvals');
    expect((SysApprovalAction as any).schemaReadDelegate).toBe('approvals');
  });
});

// ── Participant visibility (#3590) ───────────────────────────────────
//
// getRequest/listRequests deliberately query with SYSTEM_CTX (the
// approver-visibility rule spans identity forms RLS cannot model), but only
// the TENANT half of that rule was ever applied — so any authenticated user
// could read any request in their tenant, and after #3580 its decision
// attachments too. These lock in the participant half.
describe('ApprovalService — participant visibility (#3590)', () => {
  const svcFor = (engine: any) => {
    let n = 0;
    return new ApprovalService({ engine, clock: { now: () => new Date(1757000000000 + (n++) * 1000) } });
  };
  const asUser = (userId: string) => ({ userId, tenantId: 't1', positions: [], permissions: [] } as any);
  const ADMIN = { userId: 'root', tenantId: 't1', positions: [], permissions: ['admin_full_access'] } as any;

  it('the submitter and a pending approver can read it; a same-tenant stranger cannot', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await svc.openNodeRequest(openInput(['u9']), CTX); // submitter u1, approver u9

    expect(await svc.getRequest(req.id, asUser('u1'))).not.toBeNull();
    expect(await svc.getRequest(req.id, asUser('u9'))).not.toBeNull();
    expect(await svc.getRequest(req.id, asUser('u_stranger'))).toBeNull();
  });

  it('someone who already acted keeps access after their slot moves on', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS);

    // u9 is no longer a pending approver, but the decision is theirs — the
    // audit trail (and its attachments) must not vanish from under them.
    expect(await svc.getRequest(req.id, asUser('u9'))).not.toBeNull();
  });

  it('an override admin keeps the unrestricted view the console depends on', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);

    expect(await svc.getRequest(req.id, ADMIN)).not.toBeNull();
  });

  it('a tokenless context sees nothing — the gate fails closed', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);

    expect(await svc.getRequest(req.id, { tenantId: 't1', positions: [], permissions: [] } as any)).toBeNull();
  });

  it('listRequests no longer returns the whole tenant when no approverId filter is passed', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const mine = await svc.openNodeRequest(openInput(['u9']), CTX);            // submitter u1
    await svc.openNodeRequest(openInput(['u7'], { recordId: 'opp2', record: { id: 'opp2' } }), asUser('u_other')); // unrelated to u1

    // The old behaviour: omit approverId and receive every request in the
    // tenant. `approverId` is a filter, never authorization.
    const seen = await svc.listRequests(undefined, asUser('u1'));
    expect(seen.map(r => r.id)).toEqual([mine.id]);

    const strangerSees = await svc.listRequests(undefined, asUser('u_stranger'));
    expect(strangerSees).toEqual([]);

    // The admin console still sees everything.
    expect((await svc.listRequests(undefined, ADMIN)).length).toBeGreaterThanOrEqual(2);
  });

  it('countRequests agrees with the list it paginates', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    await svc.openNodeRequest(openInput(['u9']), CTX);
    await svc.openNodeRequest(openInput(['u7'], { recordId: 'opp2', record: { id: 'opp2' } }), asUser('u_other'));

    expect(await svc.countRequests(undefined, asUser('u_stranger'))).toBe(0);
    expect(await svc.countRequests(undefined, asUser('u1'))).toBe(1);
  });

  it('a write path still echoes back its own result to the user who made it', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);

    // Approving CLEARS `pending_approvers`, so the approver stops being a
    // participant the instant their own write lands. The operation authorized
    // itself; re-gating the echo would turn a successful write into a null
    // result for the very person who made it.
    const res = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, asUser('u9'));
    expect(res.request).not.toBeNull();
    expect(res.request.status).toBe('approved');
  });

  it('a service-to-service write echoes back too (no session at all)', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await svc.openNodeRequest(openInput(['u9']), CTX);

    // Flow-driven resumes and the SLA sweep carry no user. Since #3800 that is
    // expressible only as a SYSTEM context — a user-less non-system caller can
    // no longer act by naming an approver.
    const res = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    expect(res.request).not.toBeNull();
    expect(res.request.status).toBe('approved');
  });
});

// ── "My Pending" reads the acting path's position addresses (#21350) ───
//
// A request routed to a position nobody held when it opened keeps the literal
// `position:<p>` slot. The list filter used to match the caller's `approverId`
// literally and the participant gate keyed on the user id alone — so the
// request was missing from the inbox of the very user who could decide it. All
// three now read ONE equivalence (`approver-address.ts`), whose one position
// spelling is `position:<p>`: ADR-0090 D3 retired `role:<p>`, so a `role:` ask
// finds nothing, and a slot a 15.x-era request stored under it is decided by
// the privileged override (the retirement block below).
describe('ApprovalService — "My Pending" position addresses (#21350)', () => {
  const svcFor = (engine: any) => {
    let n = 0;
    return new ApprovalService({ engine, clock: { now: () => new Date(1757000000000 + (n++) * 1000) } });
  };
  /** A signed-in caller whose server-resolved `positions` are `positions`. */
  const holding = (userId: string, positions: unknown[]) =>
    ({ userId, tenantId: 't1', positions, permissions: [] }) as any;
  /** Staffed into the routed position; neither the submitter nor an admin. */
  const REVIEWER = holding('u_reviewer', ['sales_manager']);
  /** Holds a position — just not the routed one. */
  const BYSTANDER = holding('u_bystander', ['finance']);
  const SPELLINGS = ['role:sales_manager', 'position:sales_manager'] as const;

  /** Routed to a position the fake directory staffs with nobody → a literal slot. */
  const routedTo = (type: 'position' | 'role', value = 'sales_manager') => ({
    object: 'opportunity', recordId: 'opp1', runId: 'run_1', nodeId: 'approve_step',
    flowName: 'deal_approval',
    config: { approvers: [{ type: type as any, value }], behavior: 'first_response' as const },
    record: { id: 'opp1', amount: 100 },
  });
  /** Open the scene. An empty slate under the default policy still opens a row; an auto-approval is a broken scene. */
  const open = async (svc: ApprovalService, input: ReturnType<typeof routedTo>) => {
    const out = await svc.openNodeRequest(input, CTX);
    if (!('id' in out)) throw new Error('scene did not open: the empty slate auto-approved');
    return out;
  };

  it('a holder of the position finds the request under `position:` — list, count and the request itself — and no longer under `role:`', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await open(svc, routedTo('position')); // submitter u1
    expect(req.pending_approvers).toEqual(['position:sales_manager']);

    // The console's own identity list: user id, then the position address.
    const filter = { status: 'pending' as const, approverId: ['u_reviewer', 'position:sales_manager'] };
    expect((await svc.listRequests(filter, REVIEWER)).map(r => r.id)).toEqual([req.id]);
    expect(await svc.countRequests(filter, REVIEWER)).toBe(1);
    expect(await svc.getRequest(req.id, REVIEWER)).not.toBeNull();

    // ADR-0090 D3: the retired spelling is no ask for the same slot. Asked
    // alone: the caller's own id stands for every address they act under
    // (#34409, ruling 7626577500), so beside it the miss would prove nothing.
    const retired = { status: 'pending' as const, approverId: ['role:sales_manager'] };
    expect(await svc.listRequests(retired, REVIEWER), 'listed under role:').toEqual([]);
    expect(await svc.countRequests(retired, REVIEWER), 'counted under role:').toBe(0);
  });

  it('a stored 15.x-era `role:` slot is no position address: not found under `position:`, hidden from the holder; the deprecated type writes no such slot any more', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await open(svc, routedTo('position'));
    await storeLegacyRoleSlot(engine, svc, req.id);

    // SYS sees every row: the slot is there, under its own spelling only.
    expect((await svc.listRequests({ approverId: 'role:sales_manager' }, SYS)).map(r => r.id)).toEqual([req.id]);
    expect(await svc.listRequests({ approverId: 'position:sales_manager' }, SYS)).toEqual([]);
    for (const spelling of SPELLINGS) {
      const listed = await svc.listRequests({ status: 'pending', approverId: ['u_reviewer', spelling] }, REVIEWER);
      expect(listed, `listed under '${spelling}'`).toEqual([]);
    }
    expect(await svc.getRequest(req.id, REVIEWER)).toBeNull();

    // The deprecated approver TYPE now falls back to the canonical literal.
    const fresh = await open(svc, { ...routedTo('role'), recordId: 'opp2', runId: 'run_2', record: { id: 'opp2', amount: 100 } });
    expect(fresh.pending_approvers).toEqual(['org_membership_level:sales_manager']);
  });

  it('negative control: a user who does not hold the position sees nothing, under either spelling', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await open(svc, routedTo('position'));

    for (const spelling of SPELLINGS) {
      const filter = { status: 'pending' as const, approverId: ['u_bystander', spelling] };
      expect(await svc.listRequests(filter, BYSTANDER), `listed under '${spelling}'`).toEqual([]);
      expect(await svc.countRequests(filter, BYSTANDER), `counted under '${spelling}'`).toBe(0);
    }
    expect(await svc.listRequests(undefined, BYSTANDER)).toEqual([]);
    expect(await svc.getRequest(req.id, BYSTANDER)).toBeNull();
  });

  it('negative control: a spelling the acting path does not admit folds onto nothing', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await open(svc, routedTo('position'));

    // SYS sees every row, so a miss here is the FILTER's verdict alone.
    expect((await svc.listRequests({ approverId: 'position:sales_manager' }, SYS)).map(r => r.id)).toEqual([req.id]);
    for (const address of ['role:sales_manager', 'team:sales_manager', 'org_membership_level:sales_manager', 'sales_manager']) {
      expect(await svc.listRequests({ approverId: address }, SYS), `'${address}' must not fold`).toEqual([]);
    }
  });

  it('the acting path is unchanged: the holder decides under the stored spelling, the bystander is refused', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await open(svc, routedTo('position'));

    await expect(
      svc.decideNode(req.id, { decision: 'approve', actorId: 'position:sales_manager' }, BYSTANDER),
    ).rejects.toThrow(/^FORBIDDEN: cannot act as 'position:sales_manager'/);

    const out = await svc.decideNode(req.id, { decision: 'approve', actorId: 'position:sales_manager' }, REVIEWER);
    expect(out.finalized).toBe(true);
    expect(out.request.status).toBe('approved');
  });

  // `resolveActor` must admit EXACTLY what the pre-extraction predicate
  // admitted, minus its retired `role:` arm (ADR-0090 D3). The oracle is that
  // predicate with the arm removed; the matrix crosses both spellings with near
  // misses and with position names that contain a prefix themselves, so every
  // `role:` row is a refusal and every `position:` row of a held position an
  // admission.
  it('resolveActor admits exactly `position:<p>` for a held position — the pre-extraction predicate without its role: arm', async () => {
    const svc = svcFor(makeFakeEngine());
    const preExtraction = (named: string, positions: unknown[]) =>
      positions.some((position) => named === `position:${position}`);
    const NAMED = [
      'position:cfo', 'role:cfo', 'team:cfo', 'org_membership_level:cfo', 'positions:cfo', 'Position:cfo',
      'cfo', 'position:', 'role:', 'position:role:cfo', 'role:position:cfo', 'position:cfo ', 'u_other',
    ];
    const POSITION_SETS: unknown[][] = [[], ['cfo'], ['finance', 'cfo'], ['role:cfo'], ['position:cfo'], [''], [7]];
    let admittedCount = 0;
    for (const positions of POSITION_SETS) {
      for (const named of NAMED.concat(['position:7', 'role:7'])) {
        const admitted = await (svc as any).actors.resolveActor(named, holding('u_caller', positions)).then(
          (actor: string) => { expect(actor).toBe(named); return true; },
          (err: Error) => { expect(err.message).toMatch(/^FORBIDDEN: cannot act as /); return false; },
        );
        expect(admitted, `named '${named}' with positions ${JSON.stringify(positions)}`)
          .toBe(preExtraction(named, positions));
        if (admitted) admittedCount++;
      }
    }
    // Both arms of the matrix are exercised — not a sweep of refusals only:
    // position:cfo twice, position:role:cfo, position: and position:7.
    expect(admittedCount).toBe(5);
  });
});

// ── Every slot reader takes the caller's acting addresses (#21379) ─────
//
// #21350 moved the position-address equivalence into `approver-address.ts`
// and pointed the list filter and the participant gate at it. Four readers
// still keyed a slot on the bare user id: `can_act`, the decision methods'
// slot test, the already-acted probe and — for a `user` approver authored as
// an email — the participant gate's email half. A holder of a position whose
// slot reads `position:<p>` therefore saw the request with `can_act: false`,
// was refused with the default actor, could decide it only by naming
// `position:<p>`, and lost sight of it after.
// One pin per reader below; `approver-address-readers.test.ts` enumerates
// them and fails on a slot-against-caller comparison written anywhere else.
describe('ApprovalService — every slot reader takes the acting addresses (#21379)', () => {
  const svcFor = (engine: any) => {
    let n = 0;
    return new ApprovalService({ engine, clock: { now: () => new Date(1757000000000 + (n++) * 1000) } });
  };
  const holding = (userId: string, positions: unknown[], extra: Record<string, unknown> = {}) =>
    ({ userId, tenantId: 't1', positions, permissions: [], ...extra }) as any;
  /** Staffed into the routed position; neither the submitter nor an admin. */
  const HOLDER = holding('u_holder', ['sales_manager']);
  /** Holds a position — just not the routed one. A participant of nothing, so no reader either. */
  const BYSTANDER = holding('u_bystander', ['finance']);
  /**
   * A bystander who READS the request — its submitter (`u1`), holding another
   * position — so a refusal of theirs is the slot test's, not the read rule's.
   */
  const READING_BYSTANDER = holding('u1', ['finance']);
  /** The submitter, holding the position whose name a retired `role:` slot spells. */
  const READING_HOLDER = holding('u1', ['sales_manager']);
  /** `CTX` (u1) submits every request here and holds no position. */
  const SUBMITTER = CTX;
  /** A platform admin who holds no slot — the #3424 override, not a slot holder. */
  const ADMIN = holding('root', [], { permissions: ['admin_full_access'] });
  const SLOT = 'position:sales_manager';

  let recordSeq = 0;
  /** Open one request routed by `approvers`, each on its own record. */
  const open = async (svc: ApprovalService, approvers: any[], behavior = 'first_response') => {
    const recordId = `opp_${++recordSeq}`;
    const out = await svc.openNodeRequest({
      object: 'opportunity', recordId, runId: `run_${recordSeq}`, nodeId: 'approve_step',
      flowName: 'deal_approval',
      config: { approvers, behavior: behavior as any },
      record: { id: recordId, amount: 100 },
    }, SUBMITTER);
    if (!('id' in out)) throw new Error('scene did not open: the empty slate auto-approved');
    return out;
  };
  const toPosition = [{ type: 'position', value: 'sales_manager' }];
  const actionsOf = (engine: any, requestId: string, action: string) =>
    (engine._tables['sys_approval_action'] ?? []).filter((a: any) => a.request_id === requestId && a.action === action);
  /** `can_act` as `attachViewers` serves it to `ctx` — for a caller the participant gate hides it from too. */
  const servedCanAct = async (svc: ApprovalService, row: any, ctx: any) => {
    const copy = { ...row };
    const caller = await (svc as any).actors.actingCaller(ctx);
    (svc as any).attachViewers([copy], ctx, caller, [copy], new Set(), await (svc as any).slatesOpenTo([copy], caller));
    return copy.viewer.can_act as boolean;
  };

  it('can_act: the default actor\'s decision answer, as a table — holder, bystander, submitter, admin', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const rows: Array<[string, any, { canAct: boolean; canOverride: boolean; decides: 'slot' | 'override' | 'refused' }]> = [
      ['holder', HOLDER, { canAct: true, canOverride: false, decides: 'slot' }],
      ['bystander', BYSTANDER, { canAct: false, canOverride: false, decides: 'refused' }],
      ['submitter', SUBMITTER, { canAct: false, canOverride: false, decides: 'refused' }],
      ['admin', ADMIN, { canAct: false, canOverride: true, decides: 'override' }],
    ];
    for (const [label, ctx, want] of rows) {
      const req = await open(svc, toPosition);
      expect(req.pending_approvers, label).toEqual([SLOT]);
      // Served to whoever may read it; the bystander may not, so the flag is
      // read off the same `attachViewers` call the read path makes.
      const served = await svc.getRequest(req.id, ctx);
      if (label === 'bystander') expect(served, 'the bystander is no participant').toBeNull();
      else {
        expect(served?.viewer?.can_act, `${label}: served can_act`).toBe(want.canAct);
        expect(served?.viewer?.can_override, `${label}: served can_override`).toBe(want.canOverride);
      }
      expect(await servedCanAct(svc, req, ctx), `${label}: can_act`).toBe(want.canAct);

      // The decision with the DEFAULT actor (no `actorId`, what the REST
      // route passes when the body names nobody).
      const decided = await svc.decideNode(req.id, { decision: 'approve' } as any, ctx).then(
        () => (actionsOf(engine, req.id, 'approve')[0]?.via_override ? 'override' : 'slot'),
        (err: Error) => {
          // The bystander does not read the request (see `served` above), so the
          // door answers as for a missing id; a reader is refused by the slot test.
          expect(err.message, label).toMatch(label === 'bystander'
            ? new RegExp(`^REQUEST_NOT_FOUND: ${req.id}$`)
            : /^FORBIDDEN: actor '.+' is not a pending approver$/);
          return 'refused';
        },
      );
      expect(decided, `${label}: decision`).toBe(want.decides);
      // ⭐ The rule the docblock states: can_act IS "admitted as a slot holder".
      expect(want.canAct, label).toBe(decided === 'slot');
    }
  });

  it('decision slot test: the default actor and `position:` take the position slot, `role:` does not; the decision records the person in actor_id and the slot\'s stored spelling in acted_as', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    for (const actorId of [undefined, 'position:sales_manager']) {
      const req = await open(svc, toPosition);
      const out = await svc.decideNode(req.id, { decision: 'approve', actorId } as any, HOLDER);
      expect(out.finalized, `actor ${actorId ?? '(default)'}`).toBe(true);
      expect(out.request.status).toBe('approved');
      const [act] = actionsOf(engine, req.id, 'approve');
      // #21411: two facts, two columns — whoever named what.
      expect(
        [act.actor_id, act.acted_as, act.via_override],
        `recorded for actor ${actorId ?? '(default)'}`,
      ).toEqual(['u_holder', SLOT, false]);
    }
    // ADR-0090 D3: the holder naming the retired spelling is refused — it is
    // no identity the server can prove — and nothing is recorded.
    const named = await open(svc, toPosition);
    await expect(svc.decideNode(named.id, { decision: 'approve', actorId: 'role:sales_manager' }, HOLDER))
      .rejects.toThrow(/^FORBIDDEN: cannot act as 'role:sales_manager'/);
    expect(actionsOf(engine, named.id, 'approve')).toEqual([]);

    // A stored 15.x-era `role:` slot is no position address: its holder takes
    // nothing there, under the default actor either.
    const legacy = await open(svc, toPosition);
    await storeLegacyRoleSlot(engine, svc, legacy.id);
    // The slot test, on a holder who READS the request — its submitter.
    await expect(svc.decideNode(legacy.id, { decision: 'reject' } as any, READING_HOLDER))
      .rejects.toThrow("FORBIDDEN: actor 'u1' is not a pending approver");
    // A holder with no other part in it does not even read it: answered as for a missing id.
    await expect(svc.decideNode(legacy.id, { decision: 'reject' } as any, HOLDER))
      .rejects.toThrow(`REQUEST_NOT_FOUND: ${legacy.id}`);
    expect(actionsOf(engine, legacy.id, 'reject')).toEqual([]);

    // This widens nobody: holding A position is not holding THIS one — asked
    // of a bystander who reads the request, so the slot test is what answers.
    const req = await open(svc, toPosition);
    await expect(svc.decideNode(req.id, { decision: 'approve' } as any, READING_BYSTANDER))
      .rejects.toThrow("FORBIDDEN: actor 'u1' is not a pending approver");
    await expect(svc.decideNode(req.id, { decision: 'approve' } as any, BYSTANDER))
      .rejects.toThrow(`REQUEST_NOT_FOUND: ${req.id}`);
    await expect(svc.decideNode(req.id, { decision: 'approve', actorId: 'role:sales_manager' }, BYSTANDER))
      .rejects.toThrow(/^FORBIDDEN: cannot act as 'role:sales_manager'/);
  });

  it('decision slot test, the siblings: send back, request info, comment and reassign admit the holder\'s default actor and refuse the bystander', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await open(svc, toPosition);
    // Send back's slot test runs before it looks for the flow's revise edge,
    // so the holder gets PAST it (to the missing-flow refusal) and the
    // bystander does not.
    await expect(svc.sendBack(req.id, { comment: 'rework' } as any, READING_BYSTANDER))
      .rejects.toThrow("FORBIDDEN: actor 'u1' is not a pending approver");
    await expect(svc.sendBack(req.id, { comment: 'rework' } as any, BYSTANDER))
      .rejects.toThrow(`REQUEST_NOT_FOUND: ${req.id}`);
    await expect(svc.sendBack(req.id, { comment: 'rework' } as any, HOLDER))
      .rejects.toThrow(/^VALIDATION_FAILED: send-back requires the owning flow definition/);

    await expect(svc.requestInfo(req.id, { comment: 'why?' } as any, READING_BYSTANDER))
      .rejects.toThrow("FORBIDDEN: actor 'u1' is not a pending approver");
    await expect(svc.requestInfo(req.id, { comment: 'why?' } as any, BYSTANDER))
      .rejects.toThrow(`REQUEST_NOT_FOUND: ${req.id}`);
    await svc.requestInfo(req.id, { comment: 'why?' } as any, HOLDER);
    const [asked] = actionsOf(engine, req.id, 'request_info');
    expect([asked.actor_id, asked.acted_as]).toEqual(['u_holder', SLOT]);

    // The reading bystander is the submitter, whom comment admits; the other
    // bystander does not read the request.
    await expect(svc.comment(req.id, { comment: 'hi' } as any, BYSTANDER))
      .rejects.toThrow(`REQUEST_NOT_FOUND: ${req.id}`);
    await svc.comment(req.id, { comment: 'hi' } as any, HOLDER);
    // The request opened on a slate no one can decide, so its timeline also
    // carries the system's no-approver note (no actor); the holder's is the other.
    const [said] = actionsOf(engine, req.id, 'comment').filter((a: any) => a.actor_id);
    expect([said.actor_id, said.acted_as]).toEqual(['u_holder', SLOT]);

    await expect(svc.reassign(req.id, { to: 'u_next' } as any, READING_BYSTANDER))
      .rejects.toThrow("FORBIDDEN: 'u1' is not a pending approver on this request");
    await expect(svc.reassign(req.id, { to: 'u_next' } as any, BYSTANDER))
      .rejects.toThrow(`REQUEST_NOT_FOUND: ${req.id}`);
    // With `from` unnamed, the slot handed over is the one the holder takes.
    staffDirectory(engine, 'u_next');
    const moved = await svc.reassign(req.id, { to: 'u_next' } as any, HOLDER);
    expect(moved.request.pending_approvers).toEqual(['u_next']);
    const [reassigned] = actionsOf(engine, req.id, 'reassign');
    // `reassign_from` still holds the slot handed over: that column is #21455's.
    expect([reassigned.actor_id, reassigned.acted_as, reassigned.reassign_from, reassigned.via_override])
      .toEqual(['u_holder', SLOT, SLOT, false]);
  });

  it('decision slot test feeds the multi-approver tally: a default-actor approval consumes exactly the position slot', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await open(svc, [...toPosition, { type: 'user', value: 'u9' }], 'unanimous');
    expect(req.pending_approvers).toEqual([SLOT, 'u9']);

    const first = await svc.decideNode(req.id, { decision: 'approve' } as any, HOLDER);
    expect(first.finalized).toBe(false);
    expect(first.request.pending_approvers).toEqual(['u9']);
    const second = await svc.decideNode(req.id, { decision: 'approve' } as any, asUser('u9'));
    expect(second.finalized).toBe(true);
  });

  it('already-acted probe: the holder keeps sight of a request they decided under the position slot', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await open(svc, toPosition);
    await svc.decideNode(req.id, { decision: 'approve' } as any, HOLDER);

    expect(await svc.getRequest(req.id, HOLDER), 'the holder, after deciding').not.toBeNull();
    expect((await svc.listRequests(undefined, HOLDER)).map(r => r.id)).toEqual([req.id]);
    expect(await svc.getRequest(req.id, BYSTANDER), 'the bystander').toBeNull();
    // The flip side is the POSITION's: a decision recorded under
    // `position:<p>` stays visible to whoever holds `p`.
    expect(await svc.getRequest(req.id, holding('u_successor', ['sales_manager']))).not.toBeNull();
  });

  it('the email-keyed slot (a `user` approver authored as an email): listed, served with can_act, decided by the default actor, and kept in sight', async () => {
    const engine = makeFakeEngine();
    putAccounts(engine, { id: 'u_mail', email: 'mail.reviewer@example.com' });
    putAccounts(engine, { id: 'u_other', email: 'other@example.com' });
    const svc = svcFor(engine);
    const MAIL = holding('u_mail', []);
    const OTHER = holding('u_other', []);
    const req = await open(svc, [{ type: 'user', value: 'mail.reviewer@example.com' }]);
    expect(req.pending_approvers).toEqual(['mail.reviewer@example.com']);

    // The console's identity list: user id, then email.
    const filter = { status: 'pending' as const, approverId: ['u_mail', 'mail.reviewer@example.com'] };
    expect((await svc.listRequests(filter, MAIL)).map(r => r.id)).toEqual([req.id]);
    expect(await svc.countRequests(filter, MAIL)).toBe(1);
    expect((await svc.getRequest(req.id, MAIL))?.viewer?.can_act).toBe(true);

    // Control: another account's email is not this slot.
    expect(await svc.getRequest(req.id, OTHER)).toBeNull();
    expect(await servedCanAct(svc, req, OTHER)).toBe(false);
    // Not served the request, so answered as for a missing id.
    await expect(svc.decideNode(req.id, { decision: 'approve' } as any, OTHER))
      .rejects.toThrow(`REQUEST_NOT_FOUND: ${req.id}`);

    const out = await svc.decideNode(req.id, { decision: 'approve' } as any, MAIL);
    expect(out.finalized).toBe(true);
    const [act] = actionsOf(engine, req.id, 'approve');
    expect([act.actor_id, act.acted_as]).toEqual(['u_mail', 'mail.reviewer@example.com']);
    expect(await svc.getRequest(req.id, MAIL), 'after deciding').not.toBeNull();
  });

  it('the default actor takes a user-id slot before a position slot it could also take', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await open(svc, [{ type: 'user', value: 'u_holder' }, ...toPosition], 'unanimous');
    expect(req.pending_approvers).toEqual(['u_holder', SLOT]);
    const out = await svc.decideNode(req.id, { decision: 'approve' } as any, HOLDER);
    expect(out.request.pending_approvers).toEqual([SLOT]);
    const [act] = actionsOf(engine, req.id, 'approve');
    expect([act.actor_id, act.acted_as]).toEqual(['u_holder', 'u_holder']);
  });
});

// ── The `role:` arm retired (ADR-0090 D3) ───────────────────────────────
//
// `position:<p>` is the ONE spelling of a position address: `role:<p>` is no
// alias of it, and the deprecated `role` approver TYPE writes its canonical
// `org_membership_level:<v>` literal when its membership-tier lookup finds
// nobody, so no path writes a `role:` slot. Two classes of request are left
// to the privileged override (or a reassign to a real approver), and the
// ruling accepted both: a slot a 15.x-era request stored as `role:<p>`, and a
// new request from a flow that still authors `{ type: 'role', value: <a
// position name> }`. These pin the holder's half — the position slot, listed,
// `can_act` and decided with the default actor; `role:<p>` no address of it —
// and the rescue, end to end through `decide()`, for both classes.
describe('ApprovalService — the `role:` arm retired; the override decides what it leaves (ADR-0090 D3)', () => {
  const svcFor = (engine: any) => {
    let n = 0;
    return new ApprovalService({ engine, clock: { now: () => new Date(1758000000000 + (n++) * 1000) } });
  };
  const holding = (userId: string, positions: unknown[], extra: Record<string, unknown> = {}) =>
    ({ userId, tenantId: 't1', positions, permissions: [], ...extra }) as any;
  /** Staffed into the position the requests are routed to; neither the submitter nor an admin. */
  const HOLDER = holding('u_holder', ['sales_manager']);
  const SLOT = 'position:sales_manager';
  const toPosition = [{ type: 'position', value: 'sales_manager' }];
  /** The three override doors, each holding no slot (same org as every request here: `t1`). */
  const RESCUERS: Array<[string, any]> = [
    ['a platform admin (admin_full_access)', holding('root', [], { permissions: ['admin_full_access'] })],
    ['a platform admin (PLATFORM_ADMIN posture)', holding('root2', [], { posture: 'PLATFORM_ADMIN' })],
    ['a same-org tenant admin (TENANT_ADMIN posture)', holding('tadmin', [], { posture: 'TENANT_ADMIN' })],
  ];

  let recordSeq = 0;
  const open = async (svc: ApprovalService, approvers: any[]) => {
    const recordId = `ret_${++recordSeq}`;
    const out = await svc.openNodeRequest({
      object: 'opportunity', recordId, runId: `run_ret${recordSeq}`, nodeId: 'approve_step',
      flowName: 'deal_approval',
      config: { approvers, behavior: 'first_response' as any },
      record: { id: recordId, amount: 100 },
    }, CTX);
    if (!('id' in out)) throw new Error('scene did not open: the empty slate auto-approved');
    return out;
  };
  const actionsOf = (engine: any, requestId: string, action: string) =>
    (engine._tables['sys_approval_action'] ?? []).filter((a: any) => a.request_id === requestId && a.action === action);
  /** `can_act` as `attachViewers` serves it — for a caller the participant gate hides the request from too. */
  const servedCanAct = async (svc: ApprovalService, row: any, ctx: any) => {
    const copy = { ...row };
    const caller = await (svc as any).actors.actingCaller(ctx);
    (svc as any).attachViewers([copy], ctx, caller, [copy], new Set(), await (svc as any).slatesOpenTo([copy], caller));
    return copy.viewer.can_act as boolean;
  };

  /** The two request classes the retirement leaves to the override, each with the slot it carries. */
  const LEFT_BEHIND: Array<[string, (engine: any, svc: ApprovalService) => Promise<{ id: string; slot: string }>]> = [
    ['a slot a 15.x-era request stored as role:<p>', async (engine, svc) => {
      const req = await open(svc, toPosition);
      await storeLegacyRoleSlot(engine, svc, req.id);
      return { id: req.id, slot: 'role:sales_manager' };
    }],
    ['a new request from { type: role, value: <a position name> } whose tier lookup finds no one', async (_engine, svc) => {
      const req = await open(svc, [{ type: 'role', value: 'sales_manager' }]);
      return { id: req.id, slot: 'org_membership_level:sales_manager' };
    }],
  ];

  it('a position:<p> slot is listed, decidable and can_act for its holder, with the default actor', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await open(svc, toPosition);
    expect(req.pending_approvers).toEqual([SLOT]);

    const filter = { status: 'pending' as const, approverId: ['u_holder', SLOT] };
    expect((await svc.listRequests(filter, HOLDER)).map(r => r.id)).toEqual([req.id]);
    expect(await svc.countRequests(filter, HOLDER)).toBe(1);
    expect((await svc.getRequest(req.id, HOLDER))?.viewer?.can_act).toBe(true);

    const out = await svc.decideNode(req.id, { decision: 'approve' } as any, HOLDER);
    expect(out.finalized).toBe(true);
    expect(out.request.status).toBe('approved');
    const [act] = actionsOf(engine, req.id, 'approve');
    expect([act.actor_id, act.acted_as, act.via_override]).toEqual(['u_holder', SLOT, false]);
  });

  it('role:<p> is no longer an address of that slot: not listed, not counted, not an actor — and the slot is untouched', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await open(svc, toPosition);

    // Asked alone: the holder's own id stands for every address they act
    // under (#34409, ruling 7626577500), so beside it the miss would prove nothing.
    const retired = { status: 'pending' as const, approverId: ['role:sales_manager'] };
    expect(await svc.listRequests(retired, HOLDER)).toEqual([]);
    expect(await svc.countRequests(retired, HOLDER)).toBe(0);
    // SYS sees every row, so this miss is the filter's verdict alone.
    expect(await svc.listRequests({ approverId: 'role:sales_manager' }, SYS)).toEqual([]);

    await expect(svc.decideNode(req.id, { decision: 'approve', actorId: 'role:sales_manager' }, HOLDER))
      .rejects.toThrow(/^FORBIDDEN: cannot act as 'role:sales_manager'/);
    const after = await svc.getRequest(req.id, SYS);
    expect([after?.status, after?.pending_approvers]).toEqual(['pending', [SLOT]]);
    expect(actionsOf(engine, req.id, 'approve')).toEqual([]);
  });

  describe.each(LEFT_BEHIND)('left to the override: %s', (_label, plant) => {
    it('the holder of the same-named position cannot decide it: not listed, not visible, can_act false, refused', async () => {
      const engine = makeFakeEngine();
      const svc = svcFor(engine);
      const { id, slot } = await plant(engine, svc);
      const row = await svc.getRequest(id, SYS);
      expect(row?.pending_approvers).toEqual([slot]);

      for (const spelling of [SLOT, 'role:sales_manager']) {
        const listed = await svc.listRequests({ status: 'pending', approverId: ['u_holder', spelling] }, HOLDER);
        expect(listed, `listed under '${spelling}'`).toEqual([]);
      }
      expect(await svc.getRequest(id, HOLDER)).toBeNull();
      expect(await servedCanAct(svc, row, HOLDER)).toBe(false);
      // Not served the request, so answered as for a missing id.
      await expect(svc.decideNode(id, { decision: 'approve' } as any, HOLDER))
        .rejects.toThrow(`REQUEST_NOT_FOUND: ${id}`);
      await expect(svc.decideNode(id, { decision: 'approve', actorId: 'role:sales_manager' }, HOLDER))
        .rejects.toThrow(/^FORBIDDEN: cannot act as 'role:sales_manager'/);
      expect(actionsOf(engine, id, 'approve')).toEqual([]);
    });

    it.each(RESCUERS)('%s decides it through decide() — by the override, and the run resumes', async (_who, admin) => {
      const engine = makeFakeEngine();
      const svc = svcFor(engine);
      const resumed: Array<{ runId: string; signal: any }> = [];
      svc.attachAutomation({ async resume(runId: string, signal: any) { resumed.push({ runId, signal }); } });
      const { id } = await plant(engine, svc);
      expect((await svc.getRequest(id, admin))?.viewer).toMatchObject({ can_act: false, can_override: true });

      // What `POST /approvals/requests/:id/approve` calls: the actor is the caller.
      const out = await svc.decide(id, { decision: 'approve', actorId: admin.userId }, admin);
      expect(out.finalized).toBe(true);
      expect(out.request.status).toBe('approved');
      expect(out.resumed).toBe(true);
      expect(resumed).toHaveLength(1);
      expect(resumed[0].signal).toMatchObject({ branchLabel: 'approve' });
      const [act] = actionsOf(engine, id, 'approve');
      expect([act.actor_id, act.acted_as, act.via_override]).toEqual([admin.userId, null, true]);
    });

    it('a reassign to the holder rescues it too: the holder then decides with the default actor', async () => {
      const engine = makeFakeEngine();
      const svc = svcFor(engine);
      const { id } = await plant(engine, svc);
      const [, admin] = RESCUERS[2];
      staffDirectory(engine, 'u_holder');
      const moved = await svc.reassign(id, { actorId: admin.userId, to: 'u_holder' } as any, admin);
      expect(moved.request.pending_approvers).toEqual(['u_holder']);
      const out = await svc.decideNode(id, { decision: 'approve' } as any, HOLDER);
      expect(out.finalized).toBe(true);
      expect(out.request.status).toBe('approved');
      const [act] = actionsOf(engine, id, 'approve');
      expect([act.actor_id, act.acted_as, act.via_override]).toEqual(['u_holder', 'u_holder', false]);
    });
  });
});

// ── The person in `actor_id`, the slot in `acted_as` (#21411) ──────────
//
// `actor_id` is a `sys_user` lookup (ADR-0118 D1: an id or nothing), but a
// slot-gated action recorded the SLOT it took there — a `position:<p>` literal,
// an email. Measured on a booted app, not one of the rows a position-slot
// decision writes named the person who decided. Triage ruled the person into
// `actor_id` and the slot into a column of its own; these pin the three slot
// kinds through every door that decides, what the readers then read, and the
// two doors that record nobody.
describe('ApprovalService — actor_id records the person, acted_as the slot (#21411)', () => {
  const svcFor = (engine: any) => {
    let n = 0;
    return new ApprovalService({ engine, clock: { now: () => new Date(1757500000000 + (n++) * 1000) } });
  };
  const holding = (userId: string, positions: unknown[], extra: Record<string, unknown> = {}) =>
    ({ userId, tenantId: 't1', positions, permissions: [], ...extra }) as any;
  const HOLDER = holding('u_holder', ['sales_manager']);
  const BYSTANDER = holding('u_bystander', ['finance']);
  const ADMIN = holding('root', ['sales_manager'], { permissions: ['admin_full_access'] });
  const SLOT = 'position:sales_manager';
  const toPosition = [{ type: 'position', value: 'sales_manager' }];

  let recordSeq = 0;
  const open = async (svc: ApprovalService, approvers: any[], behavior = 'first_response') => {
    const recordId = `deal_${++recordSeq}`;
    const out = await svc.openNodeRequest({
      object: 'opportunity', recordId, runId: `run_a${recordSeq}`, nodeId: 'approve_step',
      flowName: 'deal_approval',
      config: { approvers, behavior: behavior as any },
      record: { id: recordId, amount: 100 },
    }, CTX);
    if (!('id' in out)) throw new Error('scene did not open: the empty slate auto-approved');
    return out;
  };
  const actionsOf = (engine: any, requestId: string, action: string) =>
    (engine._tables['sys_approval_action'] ?? []).filter((a: any) => a.request_id === requestId && a.action === action);
  const recorded = (row: any) => [row.actor_id ?? null, row.acted_as ?? null];

  it('the three slot kinds, through the session door: position, email and user id', async () => {
    const engine = makeFakeEngine();
    putAccounts(engine, { id: 'u_mail', email: 'mail.reviewer@example.com' });
    const svc = svcFor(engine);

    // Position — named, exactly the card's call.
    const pos = await open(svc, toPosition);
    await svc.decideNode(pos.id, { decision: 'approve', actorId: SLOT }, HOLDER);
    expect(recorded(actionsOf(engine, pos.id, 'approve')[0])).toEqual(['u_holder', SLOT]);

    // Email — the default actor takes the slot its own account's email keys.
    const mail = await open(svc, [{ type: 'user', value: 'mail.reviewer@example.com' }]);
    await svc.decideNode(mail.id, { decision: 'approve' } as any, holding('u_mail', []));
    expect(recorded(actionsOf(engine, mail.id, 'approve')[0])).toEqual(['u_mail', 'mail.reviewer@example.com']);

    // User id — the slot IS the person's id, so both columns carry it.
    const user = await open(svc, [{ type: 'user', value: 'u9' }]);
    await svc.decideNode(user.id, { decision: 'approve' } as any, asUser('u9'));
    expect(recorded(actionsOf(engine, user.id, 'approve')[0])).toEqual(['u9', 'u9']);
  });

  it('the action link: a user-id token records that user, an email-bound token the one account carrying it — or nobody', async () => {
    const engine = makeFakeEngine();
    putAccounts(engine, { id: 'u_mail', email: 'mail.reviewer@example.com' });
    const svc = svcFor(engine);

    const user = await open(svc, [{ type: 'user', value: 'u9' }]);
    await svc.redeemActionToken((await svc.issueActionTokens(user.id, 'u9')).approve);
    expect(recorded(actionsOf(engine, user.id, 'approve')[0])).toEqual(['u9', 'u9']);

    const mail = await open(svc, [{ type: 'user', value: 'mail.reviewer@example.com' }]);
    const out = await svc.redeemActionToken((await svc.issueActionTokens(mail.id, 'mail.reviewer@example.com')).approve);
    expect(out).toMatchObject({ ok: true, action: 'approve' });
    expect(recorded(actionsOf(engine, mail.id, 'approve')[0])).toEqual(['u_mail', 'mail.reviewer@example.com']);

    // No account carries the email any more — it did when the request opened
    // (#27397: a `user` approver naming no account adds no slot), and is gone
    // by the time the link is used: the slot is still taken (the token admits
    // it), and the person is unknown — `null`, ADR-0118's value, never the email.
    putAccounts(engine, { id: 'u_outside', email: 'outside@example.com' });
    const stranger = await open(svc, [{ type: 'user', value: 'outside@example.com' }]);
    engine._tables['sys_user'] = engine._tables['sys_user'].filter(u => u.id !== 'u_outside');
    await svc.redeemActionToken((await svc.issueActionTokens(stranger.id, 'outside@example.com')).approve);
    const [act] = actionsOf(engine, stranger.id, 'approve');
    expect(recorded(act)).toEqual([null, 'outside@example.com']);
    expect(act.via_override).toBe(false);
  });

  it('an override records the admin and NO slot — even when the admin named a position address', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    // The admin holds the position, but the slate keys a user id instead, so
    // the named address misses it and the override admits the call. This
    // recorded the NAMED literal before: measured on a booted app (#21411).
    const req = await open(svc, [{ type: 'user', value: 'u9' }]);
    await svc.decideNode(req.id, { decision: 'approve', actorId: SLOT }, ADMIN);
    const [act] = actionsOf(engine, req.id, 'approve');
    expect([...recorded(act), act.via_override]).toEqual(['root', null, true]);
  });

  it('a system context that vouches for nobody records nobody — the SLA sweep\'s acting identity included', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const named = await open(svc, [{ type: 'user', value: 'u9' }]);
    await svc.decideNode(named.id, { decision: 'approve', actorId: 'u9' }, SYS);
    // The slot test still runs on the named address; the PERSON is the context's.
    expect(recorded(actionsOf(engine, named.id, 'approve')[0])).toEqual([null, 'u9']);

    // ADR-0118 D1: the sweep's acting identity admits the call and is never
    // recorded — a machine has no `sys_user` id, so the lookup holds null.
    const sla = await open(svc, [{ type: 'user', value: 'u9' }]);
    await svc.decideNode(sla.id, { decision: 'approve', actorId: SLA_ACTOR_ID }, SYS);
    expect(recorded(actionsOf(engine, sla.id, 'approve')[0])).toEqual([null, null]);
  });

  it('the multi-approver tally and decision_progress count SLOTS from acted_as, never actor_id', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await open(svc, [
      { type: 'position', value: 'sales_manager', group: 'mgmt' },
      { type: 'user', value: 'u9', group: 'ops' },
    ], 'per_group');
    expect(req.pending_approvers).toEqual([SLOT, 'u9']);

    const first = await svc.decideNode(req.id, { decision: 'approve' } as any, HOLDER);
    expect(first.finalized).toBe(false);
    expect(first.request.pending_approvers).toEqual(['u9']);
    // The person is `u_holder`, a key of no group: only the slot can satisfy `mgmt`.
    const progress = (await svc.getRequest(req.id, SYS) as any)?.decision_progress;
    expect(progress).toMatchObject({ behavior: 'per_group', got: 1, need: 2 });
    expect(progress.groups).toEqual([
      { group: 'mgmt', got: 1, need: 1, satisfied: true },
      { group: 'ops', got: 0, need: 1, satisfied: false },
    ]);

    const second = await svc.decideNode(req.id, { decision: 'approve' } as any, asUser('u9'));
    expect(second.finalized).toBe(true);
  });

  it('already acted: the PERSON keeps sight of what they decided, the slot\'s holders do too, the bystander never', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const req = await open(svc, toPosition);
    await svc.decideNode(req.id, { decision: 'approve' } as any, HOLDER);

    expect(await svc.getRequest(req.id, HOLDER), 'the person who decided').not.toBeNull();
    expect(await svc.getRequest(req.id, holding('u_successor', ['sales_manager'])), 'the slot\'s holder').not.toBeNull();
    expect(await svc.getRequest(req.id, BYSTANDER), 'the bystander').toBeNull();
    // The person half: the holder later loses the position and still sees what
    // they decided (#21411 Q3 = A — the one widening, by ruling).
    expect(await svc.getRequest(req.id, holding('u_holder', [])), 'the person, position lost').not.toBeNull();
  });

  it('the action log shows the person by name and the slot beside it — and a backfilled row the slot alone', async () => {
    const engine = makeFakeEngine();
    putAccounts(engine, { id: 'u_holder', name: 'Hana Holder', email: 'hana@example.com' });
    const svc = svcFor(engine);
    const req = await open(svc, [...toPosition, { type: 'user', value: 'u9' }], 'unanimous');
    await svc.decideNode(req.id, { decision: 'approve' } as any, HOLDER);
    // A row as the boot-time backfill leaves a pre-acted_as slot literal: the
    // slot kept, the person unknown.
    await engine.insert('sys_approval_action', {
      id: 'aact_backfilled', request_id: req.id, step_index: 0, action: 'comment',
      actor_id: null, acted_as: SLOT, comment: 'older note', created_at: '2099-01-01T00:00:00.000Z',
    });

    const log = await svc.listActions(req.id, SYS);
    const approve = log.find((a) => a.action === 'approve')!;
    expect([approve.actor_id, approve.actor_name, approve.acted_as]).toEqual(['u_holder', 'Hana Holder', SLOT]);
    // The submitter's own action took no slot: no acted_as member at all.
    const submit = log.find((a) => a.action === 'submit')!;
    expect(submit.actor_id).toBe('u1');
    expect('acted_as' in submit && submit.acted_as !== undefined).toBe(false);
    const backfilled = log.find((a) => a.id === 'aact_backfilled')!;
    expect([backfilled.actor_id, backfilled.actor_name, backfilled.acted_as]).toEqual([undefined, undefined, SLOT]);
  });

  it('already acted: a row written before acted_as existed is found by its person, and a slot is never matched against actor_id', async () => {
    const engine = makeFakeEngine();
    const svc = svcFor(engine);
    const old = await open(svc, [{ type: 'user', value: 'u_old' }]);
    const legacy = await open(svc, toPosition);
    // Both finished: neither is anyone's current slot any more, so only the
    // already-acted probe can make either visible.
    for (const r of [old, legacy]) {
      await engine.update('sys_approval_request', { id: r.id, status: 'approved', pending_approvers: null });
    }
    engine._tables['sys_approval_approver'] = (engine._tables['sys_approval_approver'] ?? [])
      .filter((row: any) => row.request_id !== old.id && row.request_id !== legacy.id);
    // The pre-acted_as shapes: a user-id slot vote (the person), and a slot
    // literal still sitting in actor_id (as if the backfill had not run).
    await engine.insert('sys_approval_action', { id: 'aact_old', request_id: old.id, step_index: 0, action: 'approve', actor_id: 'u_old' });
    await engine.insert('sys_approval_action', { id: 'aact_lit', request_id: legacy.id, step_index: 0, action: 'approve', actor_id: SLOT });

    expect(await svc.getRequest(old.id, asUser('u_old')), 'found by its person').not.toBeNull();
    // A literal left in actor_id is NOT read as a slot — the backfill moves it.
    expect(await svc.getRequest(legacy.id, holding('u_successor', ['sales_manager']))).toBeNull();
  });
});

// ── The ordering invariant the dead-run sweep rests on (#3456) ─────────
//
// `releaseDeadRunRequests` recalls a PENDING request whose owning run has
// reached a TERMINAL state, on the premise that such a pair can only be an
// orphan. That premise is not self-evident — it holds only because every
// in-band transition moves the request OUT of `pending` before it hands the run
// back. Resume first and a run that finishes promptly afterwards would be
// indistinguishable from an orphan, so the sweep would cancel a LIVE approval —
// precisely the one failure mode it is built never to have.
//
// Nothing enforces that ordering: it is a convention spread across four public
// methods and seven resume/cancelRun call sites, any of which a refactor could
// reorder without a single existing test going red. So pin the invariant
// itself rather than the call order of any one method — at the instant the run
// is handed back, no request owned by that run may still be `pending`.
describe('in-band transitions finalise before they resume (#3456 invariant)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;
  let n = 0;
  const baseTime = new Date('2026-01-15T10:00:00Z').getTime();
  /** One entry per hand-back, with any still-pending requests owned by the run. */
  let handoffs: Array<{ hook: string; stillPending: string[] }>;

  /** A flow whose approval node declares the `revise` out-edge send-back needs. */
  const REVISE_FLOW = {
    name: 'deal_approval',
    // The revise window must be the service-owned node type — `sendBack`
    // checks the edge's TARGET as well as its existence (#3823), so the stub
    // has to declare the node, not just the edge.
    nodes: [
      { id: 'approve_step', type: 'approval' },
      { id: 'wait_revision', type: APPROVAL_REVISE_NODE_TYPE },
    ],
    edges: [{ id: 'e_rev', source: 'approve_step', target: 'wait_revision', label: 'revise' }],
  };

  function recordHandoff(hook: string) {
    const rows = (engine._tables['sys_approval_request'] ?? []) as any[];
    handoffs.push({
      hook,
      stillPending: rows
        .filter(r => String(r.flow_run_id ?? '') === 'run_1' && r.status === 'pending')
        .map(r => String(r.id)),
    });
  }

  /** Assert every hand-back this scenario made was clean. */
  function expectCleanHandoffs() {
    expect(
      handoffs.length,
      'the run was never handed back — this scenario did not exercise the invariant',
    ).toBeGreaterThan(0);
    for (const h of handoffs) {
      expect(
        h.stillPending,
        `${h.hook}() handed run_1 back while it still owned a pending request — `
        + 'the dead-run sweep would treat that as an orphan and cancel a live approval',
      ).toEqual([]);
    }
  }

  beforeEach(async () => {
    engine = makeFakeEngine();
    n = 0;
    handoffs = [];
    svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(baseTime + (n++) * 1000) } });
    svc.attachAutomation({
      async resume() { recordHandoff('resume'); },
      async cancelRun() { recordHandoff('cancelRun'); },
      async getFlow() { return REVISE_FLOW; },
    } as any);
    engine._tables['opportunity'] = [{ id: 'opp1', amount: 100 }];
  });

  const open = (configExtra: Record<string, any> = {}) =>
    svc.openNodeRequest(openInput(['u9'], {}, configExtra), CTX);

  it('decide(approve) finalises before resuming', async () => {
    const req = await open();
    await svc.decide(req.id, { decision: 'approve', actorId: 'u9' }, SYS);
    expectCleanHandoffs();
  });

  it('decide(reject) finalises before resuming', async () => {
    const req = await open();
    await svc.decide(req.id, { decision: 'reject', comment: 'Over budget.', actorId: 'u9' }, SYS);
    expectCleanHandoffs();
  });

  it('recall finalises before resuming', async () => {
    const req = await open();
    await svc.recall(req.id, { actorId: 'u1' }, CTX);
    expectCleanHandoffs();
  });

  it('sendBack finalises before resuming', async () => {
    const req = await open();
    await svc.sendBack(req.id, { actorId: 'u9', comment: 'fix the totals' }, asUser('u9'));
    expectCleanHandoffs();
  });

  it('sendBack past the revision budget auto-rejects before resuming', async () => {
    // `maxRevisions: 0` takes the ADR-0044 loop-guard branch on the first
    // send-back — a separate resume site from the normal path above.
    const req = await open({ maxRevisions: 0 });
    const out = await svc.sendBack(req.id, { actorId: 'u9' }, asUser('u9'));
    expect(out.autoRejected, 'expected the auto-reject branch').toBe(true);
    expectCleanHandoffs();
  });

  it('recall inside the revise window cancels the run without a pending request', async () => {
    const req = await open();
    await svc.sendBack(req.id, { actorId: 'u9' }, asUser('u9'));
    handoffs = [];                                   // isolate the recall's own hand-back
    await svc.recall(req.id, { actorId: 'u1' }, CTX);
    expect(handoffs.map(h => h.hook)).toContain('cancelRun');
    expectCleanHandoffs();
  });

  it('resubmit re-enters the node without leaving the old request pending', async () => {
    const req = await open();
    await svc.sendBack(req.id, { actorId: 'u9' }, asUser('u9'));
    handoffs = [];                                   // isolate the resubmit's own hand-back
    await svc.resubmit(req.id, { actorId: 'u1' }, CTX);
    expectCleanHandoffs();
  });
});

/**
 * #3783 — the status mirror names the human who caused the transition.
 *
 * The mirror write lands on the CUSTOMER's object, so it is what fires that
 * object's record-change flows. It has to stay `isSystem` (the record is locked
 * while its approval is live), but dropping the actor left every one of those
 * cascades with no trigger user — which #3760 now refuses outright, forcing
 * "when the invoice is approved, do X" to declare `runAs:'system'`.
 *
 * Each case therefore asserts BOTH halves: the elevation survives (or the lock
 * hook stops mirroring at all) and the identity is present.
 */
describe('status mirror identity (#3783)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;
  let n = 0;
  const baseTime = new Date('2026-01-15T10:00:00Z').getTime();

  const REVISE_FLOW = {
    name: 'deal_approval',
    // The revise window must be the service-owned node type — `sendBack`
    // checks the edge's TARGET as well as its existence (#3823), so the stub
    // has to declare the node, not just the edge.
    nodes: [
      { id: 'approve_step', type: 'approval' },
      { id: 'wait_revision', type: APPROVAL_REVISE_NODE_TYPE },
    ],
    edges: [{ id: 'e_rev', source: 'approve_step', target: 'wait_revision', label: 'revise' }],
  };

  /** The context the service presented on the mirror write, or undefined. */
  const mirrorContext = () =>
    engine._writes.filter(w => w.object === 'opportunity').at(-1)?.context as any;

  const open = (configExtra: Record<string, any> = {}, ctx: any = CTX) =>
    svc.openNodeRequest(openInput(['u9'], {}, { approvalStatusField: 'approval_status', ...configExtra }), ctx);

  beforeEach(() => {
    engine = makeFakeEngine();
    n = 0;
    svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(baseTime + (n++) * 1000) } });
    svc.attachAutomation({
      async resume() {},
      async cancelRun() {},
      async getFlow() { return REVISE_FLOW; },
    } as any);
    engine._tables['opportunity'] = [{ id: 'opp1', amount: 100 }];
  });

  it('submit: mirrors as the submitter, still elevated', async () => {
    await open();
    expect(mirrorContext()).toMatchObject({ isSystem: true, userId: 'u1' });
  });

  it('decide: mirrors as the deciding user', async () => {
    const req = await open();
    const approver = { ...CTX, userId: 'u9' };
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, approver as any);
    expect(engine._tables['opportunity'][0].approval_status).toBe('approved');
    expect(mirrorContext()).toMatchObject({ isSystem: true, userId: 'u9' });
  });

  it('recall: mirrors as the recalling user', async () => {
    const req = await open();
    await svc.recall(req.id, { actorId: 'u1' }, CTX);
    expect(mirrorContext()).toMatchObject({ isSystem: true, userId: 'u1' });
  });

  it('sendBack: mirrors as the approver who returned it', async () => {
    const req = await open();
    const approver = { ...CTX, userId: 'u9' };
    await svc.sendBack(req.id, { actorId: 'u9', comment: 'redo the totals' }, approver as any);
    expect(engine._tables['opportunity'][0].approval_status).toBe('returned');
    expect(mirrorContext()).toMatchObject({ isSystem: true, userId: 'u9' });
  });

  it('sendBack past the revision budget: the auto-reject mirror names the approver too', async () => {
    const req = await open({ maxRevisions: 0 });
    const approver = { ...CTX, userId: 'u9' };
    const out = await svc.sendBack(req.id, { actorId: 'u9' }, approver as any);
    expect(out.autoRejected, 'expected the auto-reject branch').toBe(true);
    expect(engine._tables['opportunity'][0].approval_status).toBe('rejected');
    expect(mirrorContext()).toMatchObject({ isSystem: true, userId: 'u9' });
  });

  it('action link: mirrors as the approver the token is bound to', async () => {
    // ADR-0043 email approval — no session at all, but the single-use hashed
    // token names exactly one approver, and `resolveActionToken` has just
    // re-checked they still hold a pending slot. That IS an authenticated act.
    const req = await open();
    const { approve } = await svc.issueActionTokens(req.id, 'u9');
    expect(await svc.redeemActionToken(approve)).toMatchObject({ ok: true });
    expect(mirrorContext()).toMatchObject({ isSystem: true, userId: 'u9' });
  });

  it('never takes the identity from the caller-supplied actorId', async () => {
    // `actorId` arrives in the REST body (`body.actorId ?? context.userId`).
    // #3783 kept it out of the mirror identity; #3800 then stopped it from
    // reaching the slate check too, so borrowing a slot holder's identity now
    // fails outright rather than merely mislabelling the write. The mirror is
    // the second line here, not the first — assert both, so neither can regress
    // silently behind the other.
    const req = await open();
    const someoneElse = { ...CTX, userId: 'intruder' };
    await expect(
      svc.decideNode(req.id, { decision: 'approve', actorId: 'u9' }, someoneElse as any),
    ).rejects.toThrow(/FORBIDDEN/);
    expect(engine._tables['opportunity'][0].approval_status).toBe('pending');
    expect(mirrorContext()?.userId).not.toBe('u9');
  });

  it('SLA auto-decision: stays user-less — no human did it', async () => {
    const req = await open({ escalation: { timeoutHours: 1, action: 'auto_approve', notifySubmitter: false } });
    const raw = engine._tables['sys_approval_request'].find((r: any) => r.id === req.id)!;
    raw.created_at = new Date(baseTime - 3 * 60 * 60 * 1000).toISOString();
    await svc.runEscalations();
    expect(engine._tables['opportunity'][0].approval_status).toBe('approved');
    // The sweep's acting identity (`system:sla`) is not a user — it must never
    // be presented as one. The cascade stays user-less on purpose; a flow that
    // wants to react to an SLA auto-decision declares runAs:'system'.
    expect(mirrorContext()?.userId).toBeUndefined();
    expect(mirrorContext()).toMatchObject({ isSystem: true });
  });

  it('dead-run sweep: stays user-less — no human did it', async () => {
    await open();
    svc.attachAutomation({ getRun: async () => ({ status: 'failed' }) } as any);
    expect(await svc.releaseDeadRunRequests()).toMatchObject({ released: 1 });
    expect(engine._tables['opportunity'][0].approval_status).toBe('recalled');
    expect(mirrorContext()?.userId).toBeUndefined();
    expect(mirrorContext()).toMatchObject({ isSystem: true });
  });

  it('names the organisation it acts in, and carries no grants of its own (#24519)', async () => {
    // Ruling 6271152775 on #24519 reverses what this pin used to assert: a
    // named actor's mirror names its organisation through `tenantId`, so a
    // `runAs:'user'` consumer resolves the actor's own request envelope in
    // it. The organisation is the subject record's, read live; this fake
    // engine exposes no schema, so the object has none of its own and the
    // request's organisation stands in (`t1`, from the opening context), as
    // it does for the request row's stamp. No `positions` / `permissions`
    // ride along — a consumer would keep them verbatim — and no
    // `organizationId`, which is not an envelope field. The record-organisation
    // read and the end-to-end envelope are pinned in
    // `status-mirror-envelope.integration.test.ts`.
    await open();
    expect(engine._tables['sys_approval_request'][0].organization_id).toBe('t1');
    // The string keys are the envelope. The write also says which approval makes
    // it, under a symbol (`asApprovalWrite`), which is no envelope field.
    expect(Object.fromEntries(Object.entries(mirrorContext()!))).toEqual({ isSystem: true, userId: 'u1', tenantId: 't1' });
  });
});

// ── The doors that act on a request answer an unreadable one as a missing one ──
//
// `getRequest` serves a request to its participants and to the override actor,
// and answers `null` alike for an id it does not hold and for a request the
// caller may not read. Every door that acts on a request — decide, recall,
// send back, resubmit, reassign, remind, request info, comment — asks that same
// rule (`requestRowForCaller`) right after the row is found, before any refusal
// that depends on it: a caller who may not read the request is answered
// `REQUEST_NOT_FOUND: <id>`, byte for byte what an id that names nothing gets,
// and nothing is written. A caller who CAN read it is judged by the door's own
// rule, as before; the override actor and a system context are not asked.
// The HTTP door is pinned in
// `packages/qa/dogfood/test/approval-act-doors-read-visibility.dogfood.test.ts`.
describe('ApprovalService — the act doors answer an unreadable request as a missing one', () => {
  const MISSING = 'areq_missing_0001';
  const SUBMITTER = CTX; // u1, tenant t1
  const APPROVER = asUser('u2');
  /** Same tenant, participant of nothing. */
  const STRANGER = asUser('u5');
  /** The administrator of ANOTHER organization: their override stops at their own. */
  const OTHER_ORG_ADMIN = { userId: 'adm_t2', tenantId: 't2', positions: [], permissions: [], posture: 'TENANT_ADMIN' } as any;
  /** A platform administrator whose active organization is another one: the override crosses the wall. */
  const PLATFORM_ADMIN_ELSEWHERE = { userId: 'root', tenantId: 't2', positions: [], permissions: ['admin_full_access'] } as any;

  let seq = 0;
  const setup = (opts: Record<string, unknown> = {}) => {
    const engine = makeFakeEngine();
    let n = 0;
    const svc = new ApprovalService({
      engine: engine as any, clock: { now: () => new Date(1757000000000 + (n++) * 1000) }, ...opts,
    });
    return { engine, svc };
  };
  const open = async (svc: ApprovalService, engine: ReturnType<typeof makeFakeEngine>) => {
    const recordId = `actvis_${++seq}`;
    (engine._tables['opportunity'] ??= []).push({ id: recordId, amount: 100 });
    const out: any = await svc.openNodeRequest({
      object: 'opportunity', recordId, runId: `run_actvis_${seq}`, nodeId: 'approve_step',
      flowName: 'deal_approval', config: nodeConfig(['u2']), record: { id: recordId, amount: 100 },
    }, SUBMITTER);
    expect(out.id, 'the request opened').toBeTruthy();
    expect(out.pending_approvers).toEqual(['u2']);
    return out as { id: string };
  };
  /** Every door that acts on one request, each with a body it would accept from a caller it admits. */
  const DOORS: Array<[string, (svc: ApprovalService, id: string, ctx: any) => Promise<unknown>]> = [
    ['approve', (svc, id, ctx) => svc.decide(id, { decision: 'approve' } as any, ctx)],
    ['approve with outputs', (svc, id, ctx) => svc.decide(id, { decision: 'approve', outputs: { next: ['u5'] } } as any, ctx)],
    ['reject', (svc, id, ctx) => svc.decide(id, { decision: 'reject', comment: 'no' } as any, ctx)],
    ['recall', (svc, id, ctx) => svc.recall(id, {} as any, ctx)],
    ['send back', (svc, id, ctx) => svc.sendBack(id, { comment: 'rework' } as any, ctx)],
    ['resubmit', (svc, id, ctx) => svc.resubmit(id, {} as any, ctx)],
    ['reassign', (svc, id, ctx) => svc.reassign(id, { to: 'u3' } as any, ctx)],
    ['remind', (svc, id, ctx) => svc.remind(id, {} as any, ctx)],
    ['request info', (svc, id, ctx) => svc.requestInfo(id, { comment: 'why?' } as any, ctx)],
    ['comment', (svc, id, ctx) => svc.comment(id, { comment: 'hi' } as any, ctx)],
  ];
  const refusalOf = (p: Promise<unknown>) => p.then(() => 'ADMITTED', (err: Error) => err.message);
  const snapshot = (engine: ReturnType<typeof makeFakeEngine>, id: string) => ({
    row: { ...(engine._tables['sys_approval_request'] ?? []).find((r) => r.id === id) },
    actions: (engine._tables['sys_approval_action'] ?? []).length,
  });

  it('every act door answers a caller who may not read the request what it answers an id that names nothing, and writes nothing', async () => {
    const { engine, svc } = setup();
    const req = await open(svc, engine);
    // The read door's own verdict on the two callers, first.
    expect(await svc.getRequest(req.id, STRANGER), 'the stranger is no participant').toBeNull();
    expect(await svc.getRequest(req.id, OTHER_ORG_ADMIN), 'another organization is behind the wall').toBeNull();
    const before = snapshot(engine, req.id);
    for (const [door, act] of DOORS) {
      for (const [who, ctx] of [['stranger', STRANGER], ['another organization\'s admin', OTHER_ORG_ADMIN]] as const) {
        const existing = await refusalOf(act(svc, req.id, ctx));
        const missing = await refusalOf(act(svc, MISSING, ctx));
        expect(existing, `${door} · ${who}`).toBe(`REQUEST_NOT_FOUND: ${req.id}`);
        expect(existing.replace(req.id, 'ID'), `${door} · ${who}: the same bytes as no request`)
          .toBe(missing.replace(MISSING, 'ID'));
      }
    }
    expect(snapshot(engine, req.id), 'no refused door wrote anything').toEqual(before);

    // Decided: its state is not told to a non-reader either — and still is to a reader.
    await svc.decideNode(req.id, { decision: 'approve' } as any, APPROVER);
    for (const [door, act] of DOORS) {
      expect(await refusalOf(act(svc, req.id, STRANGER)), `decided · ${door}`).toBe(`REQUEST_NOT_FOUND: ${req.id}`);
    }
    expect(await refusalOf(svc.decide(req.id, { decision: 'approve' } as any, SUBMITTER)))
      .toBe('INVALID_STATE: request is approved');
  });

  it('a caller who can read the request keeps the door\'s own answer, and the approver still decides', async () => {
    const { engine, svc } = setup();
    const req = await open(svc, engine);
    expect(await svc.getRequest(req.id, SUBMITTER)).not.toBeNull();
    expect(await svc.getRequest(req.id, APPROVER)).not.toBeNull();
    // The submitter, on the approver's verbs.
    expect(await refusalOf(svc.decide(req.id, { decision: 'approve' } as any, SUBMITTER)))
      .toBe("FORBIDDEN: actor 'u1' is not a pending approver");
    expect(await refusalOf(svc.sendBack(req.id, { comment: 'rework' } as any, SUBMITTER)))
      .toBe("FORBIDDEN: actor 'u1' is not a pending approver");
    expect(await refusalOf(svc.requestInfo(req.id, { comment: 'why?' } as any, SUBMITTER)))
      .toBe("FORBIDDEN: actor 'u1' is not a pending approver");
    expect(await refusalOf(svc.reassign(req.id, { to: 'u3' } as any, SUBMITTER)))
      .toBe("FORBIDDEN: 'u1' is not a pending approver on this request");
    expect(await refusalOf(svc.resubmit(req.id, {} as any, SUBMITTER)))
      .toBe('INVALID_STATE: request is pending (resubmit applies to returned requests)');
    // The approver, on the submitter's verbs.
    expect(await refusalOf(svc.recall(req.id, {} as any, APPROVER))).toMatch(/^FORBIDDEN: /);
    expect(await refusalOf(svc.remind(req.id, {} as any, APPROVER)))
      .toBe('FORBIDDEN: only the submitter may send reminders');
    // And the approver decides.
    const out = await svc.decideNode(req.id, { decision: 'approve' } as any, APPROVER);
    expect(out.request.status).toBe('approved');
  });

  it('follows the read rule, not a copy of it: a reader the record-reader tier admits is judged by the door', async () => {
    // With the opt-in tier on for `opportunity`, a caller who can read the
    // target record may read its requests — so the act doors now hold the
    // stranger to their own rule instead of answering "no such request".
    const { engine, svc } = setup({ recordReaderVisibleObjects: ['opportunity'] });
    const req = await open(svc, engine);
    expect(await svc.getRequest(req.id, STRANGER), 'the tier serves the stranger').not.toBeNull();
    expect(await refusalOf(svc.decide(req.id, { decision: 'approve' } as any, STRANGER)))
      .toBe("FORBIDDEN: actor 'u5' is not a pending approver");
    expect(await refusalOf(svc.comment(req.id, { comment: 'hi' } as any, STRANGER)))
      .toBe("FORBIDDEN: actor 'u5' is not on this request");
  });

  it('the override actor and a system context act as before — across the organization wall the read door keeps', async () => {
    const { engine, svc } = setup();
    const crossOrg = await open(svc, engine);
    // The read door does not serve it to the platform admin in their own organization…
    expect(await svc.getRequest(crossOrg.id, PLATFORM_ADMIN_ELSEWHERE)).toBeNull();
    // …and their override still decides it, as it did: the decision lands, and
    // the echo — read inside their own organization — refuses as it always has
    // (`READ_BACK_FAILED`, the #12769 block above), never as a missing request.
    await expect(svc.decideNode(crossOrg.id, { decision: 'approve' } as any, PLATFORM_ADMIN_ELSEWHERE))
      .rejects.toThrow(/^READ_BACK_FAILED: /);
    expect((await svc.getRequest(crossOrg.id, SYS))?.status).toBe('approved');
    const [act] = (engine._tables['sys_approval_action'] ?? [])
      .filter((a) => a.request_id === crossOrg.id && a.action === 'approve');
    expect(act.via_override).toBe(true);
    // A decided request is still told to them as decided, not hidden.
    expect(await refusalOf(svc.decide(crossOrg.id, { decision: 'approve' } as any, PLATFORM_ADMIN_ELSEWHERE)))
      .toBe('INVALID_STATE: request is approved');

    const bySystem = await open(svc, engine);
    const out = await svc.decideNode(bySystem.id, { decision: 'reject', actorId: SLA_ACTOR_ID } as any, SYS);
    expect(out.request.status).toBe('rejected');
  });
});

describe('ApprovalService — a request with no submitter is recalled, reminded or resubmitted only by the system or the override actor', () => {
  /** A run whose trigger resolved no user: a system context in organization 't1', and no submitter. */
  const NO_USER_TRIGGER = { isSystem: true, tenantId: 't1', positions: [], permissions: [] } as any;
  const WITH_SUBMITTER = CTX; // u1, tenant t1
  const APPROVER = asUser('u2');
  /** Same tenant, on no slate: reads the request through the record-reader tier alone. */
  const READER = asUser('u5');
  /** The administrator of 't1': the override actor on its pending requests. */
  const TENANT_ADMIN = { userId: 'adm_t1', tenantId: 't1', positions: [], permissions: [], posture: 'TENANT_ADMIN' } as any;
  /** A system context acting in 't1' — it names the actor it acts under. */
  const SYSTEM = { isSystem: true, tenantId: 't1', positions: [], permissions: [] } as any;
  const SYSTEM_ACTOR = 'sys_job';

  let seq = 0;
  const setup = () => {
    const engine = makeFakeEngine();
    let n = 0;
    const svc = new ApprovalService({
      engine: engine as any, clock: { now: () => new Date(1758000000000 + (n++) * 1000) },
      recordReaderVisibleObjects: ['opportunity'],
    });
    // A flow whose approval node declares the `revise` out-edge send-back needs.
    svc.attachAutomation({
      async resume() { /* resumed */ },
      async cancelRun() { /* handed back */ },
      async getFlow() {
        return {
          name: 'deal_approval',
          nodes: [{ id: 'approve_step', type: 'approval' }, { id: 'wait_revision', type: APPROVAL_REVISE_NODE_TYPE }],
          edges: [{ id: 'e_rev', source: 'approve_step', target: 'wait_revision', label: 'revise' }],
        };
      },
    } as any);
    return { engine, svc };
  };
  const open = async (
    svc: ApprovalService, engine: ReturnType<typeof makeFakeEngine>, submitted: boolean,
  ) => {
    const recordId = `nosub_${++seq}`;
    (engine._tables['opportunity'] ??= []).push({ id: recordId, amount: 100 });
    const out: any = await svc.openNodeRequest({
      object: 'opportunity', recordId, runId: `run_nosub_${seq}`, nodeId: 'approve_step',
      flowName: 'deal_approval', config: nodeConfig(['u2'], { lockRecord: false }), record: { id: recordId, amount: 100 },
      ...(submitted ? {} : { submitterId: null }),
    }, submitted ? WITH_SUBMITTER : NO_USER_TRIGGER);
    expect(out.organization_id).toBe('t1');
    expect(out.submitter_id ?? null).toBe(submitted ? 'u1' : null);
    return out as { id: string };
  };
  const sendBack = async (svc: ApprovalService, id: string) => {
    const out = await svc.sendBack(id, { actorId: 'u2', comment: 'rework' }, APPROVER);
    expect(out.request.status).toBe('returned');
  };
  const refusalOf = (p: Promise<unknown>) => p.then(() => 'ADMITTED', (err: Error) => err.message);
  const snapshot = (engine: ReturnType<typeof makeFakeEngine>, id: string) => ({
    row: { ...(engine._tables['sys_approval_request'] ?? []).find((r) => r.id === id) },
    actions: (engine._tables['sys_approval_action'] ?? []).length,
  });
  /** The submitter's three doors, each as the REST door calls it: the actor is the caller. */
  const recall = (svc: ApprovalService, id: string, ctx: any) => svc.recall(id, {} as any, ctx);
  const remind = (svc: ApprovalService, id: string, ctx: any) => svc.remind(id, {} as any, ctx);
  const resubmit = (svc: ApprovalService, id: string, ctx: any) => svc.resubmit(id, {} as any, ctx);

  it('a caller who can read it but did not submit it — a pending approver, a record reader — is refused recall, remind and resubmit with the refusal a non-submitter gets, and nothing is written', async () => {
    const { engine, svc } = setup();
    const pending = await open(svc, engine, false);
    const returned = await open(svc, engine, false);
    await sendBack(svc, returned.id);
    // The yardstick: the same callers on a request that HAS a submitter.
    const submittedPending = await open(svc, engine, true);
    const submittedReturned = await open(svc, engine, true);
    await sendBack(svc, submittedReturned.id);

    for (const [who, ctx] of [['the pending approver', APPROVER], ['a record reader', READER]] as const) {
      // Precondition: they can read both requests — the read door serves them.
      expect(await svc.getRequest(pending.id, ctx), `${who} reads the pending request`).not.toBeNull();
      expect(await svc.getRequest(returned.id, ctx), `${who} reads the returned request`).not.toBeNull();
      const before = { pending: snapshot(engine, pending.id), returned: snapshot(engine, returned.id) };

      const cases: Array<[string, () => Promise<unknown>, () => Promise<unknown>]> = [
        ['recall · pending', () => recall(svc, pending.id, ctx), () => recall(svc, submittedPending.id, ctx)],
        ['recall · returned', () => recall(svc, returned.id, ctx), () => recall(svc, submittedReturned.id, ctx)],
        ['remind', () => remind(svc, pending.id, ctx), () => remind(svc, submittedPending.id, ctx)],
        ['resubmit', () => resubmit(svc, returned.id, ctx), () => resubmit(svc, submittedReturned.id, ctx)],
      ];
      for (const [door, noSubmitter, withSubmitter] of cases) {
        const refused = await refusalOf(noSubmitter());
        expect(refused, `${door} · ${who}`).toMatch(/^FORBIDDEN: /);
        expect(refused, `${door} · ${who}: the refusal a non-submitter gets`).toBe(await refusalOf(withSubmitter()));
      }
      expect(snapshot(engine, pending.id), `${who}: nothing written on the pending request`).toEqual(before.pending);
      expect(snapshot(engine, returned.id), `${who}: nothing written on the returned request`).toEqual(before.returned);
    }
    // The refusals, named — the door's own, unchanged.
    expect(await refusalOf(remind(svc, pending.id, APPROVER))).toBe('FORBIDDEN: only the submitter may send reminders');
    expect(await refusalOf(resubmit(svc, returned.id, READER))).toBe('FORBIDDEN: only the submitter may resubmit');
  });

  it('the override actor still recalls it while pending, and is refused where the door never admitted it — remind, resubmit, recall of a returned one', async () => {
    const { engine, svc } = setup();
    const pending = await open(svc, engine, false);
    const returned = await open(svc, engine, false);
    await sendBack(svc, returned.id);
    expect(await refusalOf(remind(svc, pending.id, TENANT_ADMIN))).toBe('FORBIDDEN: only the submitter may send reminders');
    expect(await refusalOf(resubmit(svc, returned.id, TENANT_ADMIN))).toBe('FORBIDDEN: only the submitter may resubmit');
    expect(await refusalOf(recall(svc, returned.id, TENANT_ADMIN))).toMatch(/^FORBIDDEN: /);
    expect((await svc.getRequest(returned.id, SYS))?.status).toBe('returned');

    const out = await recall(svc, pending.id, TENANT_ADMIN);
    expect((out as any).request.status).toBe('recalled');
  });

  it('a system context still recalls and reminds it while pending, and resubmits it once returned', async () => {
    const { engine, svc } = setup();
    const toRemind = await open(svc, engine, false);
    const reminded = await svc.remind(toRemind.id, { actorId: SYSTEM_ACTOR }, SYSTEM);
    expect(reminded.notified).toBeGreaterThanOrEqual(0);
    expect((engine._tables['sys_approval_action'] ?? []).some((a) => a.request_id === toRemind.id && a.action === 'remind')).toBe(true);

    const toRecall = await open(svc, engine, false);
    const recalled = await svc.recall(toRecall.id, { actorId: SYSTEM_ACTOR }, SYSTEM);
    expect(recalled.request.status).toBe('recalled');

    const toResubmit = await open(svc, engine, false);
    await sendBack(svc, toResubmit.id);
    await svc.resubmit(toResubmit.id, { actorId: SYSTEM_ACTOR }, SYSTEM);
    expect((engine._tables['sys_approval_action'] ?? []).some((a) => a.request_id === toResubmit.id && a.action === 'resubmit')).toBe(true);
  });

  it('control: a request that has a submitter is recalled, reminded and resubmitted by that submitter, as before', async () => {
    const { engine, svc } = setup();
    const toRemind = await open(svc, engine, true);
    await svc.remind(toRemind.id, {} as any, WITH_SUBMITTER);
    const toRecall = await open(svc, engine, true);
    expect((await svc.recall(toRecall.id, {} as any, WITH_SUBMITTER)).request.status).toBe('recalled');
    const toResubmit = await open(svc, engine, true);
    await sendBack(svc, toResubmit.id);
    await svc.resubmit(toResubmit.id, {} as any, WITH_SUBMITTER);
    const kinds = (engine._tables['sys_approval_action'] ?? [])
      .filter((a) => [toRemind.id, toRecall.id, toResubmit.id].includes(a.request_id)).map((a) => a.action);
    expect(kinds).toEqual(expect.arrayContaining(['remind', 'recall', 'resubmit']));
  });
});

describe('ApprovalService — one spec names each resolved person once (#28684)', () => {
  // The #28658 measurement: a lead hands `['ADMIN', 'ADMIN']` to the next
  // node's expression approver, and that node opened two slots for one person.
  const NOW = new Date('2026-05-27T10:00:00Z').getTime();
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;

  beforeEach(() => {
    engine = makeFakeEngine();
    let n = 0;
    svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date(NOW + (n++) * 1000) } });
  });

  const exprInput = (picked: unknown, approverExtra: Record<string, any> = {}, configExtra: Record<string, any> = {}) => ({
    ...openInput([]),
    variables: { picked },
    config: {
      approvers: [{ type: 'expression' as const, value: 'vars.picked', ...approverExtra }],
      behavior: 'unanimous' as const,
      lockRecord: false,
      ...configExtra,
    },
  });
  const snapshotGroups = () =>
    JSON.parse(engine._tables['sys_approval_request'][0].node_config_json).__approverGroups;

  it('an expression yielding the same id twice opens one slot', async () => {
    const req = await svc.openNodeRequest(exprInput(['u2', 'u2']) as any, CTX) as any;
    expect(req.pending_approvers).toEqual(['u2']);
    expect(engine._tables['sys_approval_request'][0].pending_approvers).toBe('u2');
    expect(snapshotGroups()).toEqual({ u2: ['#0'] });
  });

  it('keeps first-appearance order: `[u3, u2, u3]` opens u3 then u2', async () => {
    const req = await svc.openNodeRequest(exprInput(['u3', 'u2', 'u3']) as any, CTX) as any;
    expect(req.pending_approvers).toEqual(['u3', 'u2']);
  });

  it('two ids an out-of-office delegation routes to the same delegate open one slot', async () => {
    engine._tables['sys_approval_delegation'] = ['u2', 'u3'].map((delegator, i) => ({
      id: `del${i}`, delegator_id: delegator, delegate_id: 'u9', organization_id: 't1',
      valid_from: '2026-05-26T00:00:00Z', valid_until: '2026-05-30T00:00:00Z', reason: 'leave',
    }));
    const req = await svc.openNodeRequest(exprInput(['u2', 'u3']) as any, CTX) as any;
    expect(req.pending_approvers).toEqual(['u9']);
    // Both hops are still recorded: each delegator was routed away.
    const hops = engine._tables['sys_approval_action'].filter((a: any) => a.action === 'ooo_substitute');
    expect(hops.map((a: any) => a.comment).sort()).toEqual(['u2 → u9 — leave', 'u3 → u9 — leave']);
  });

  it('per_group: a repeated id is one signature, not two toward minApprovals', async () => {
    const req = await svc.openNodeRequest(
      exprInput(['u2', 'u2', 'u3'], {}, { behavior: 'per_group', minApprovals: 2 }) as any, CTX,
    ) as any;
    expect(req.pending_approvers).toEqual(['u2', 'u3']);
    const first = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u2' }, SYS);
    expect(first.finalized).toBe(false);
    expect(first.request.status).toBe('pending');
    const second = await svc.decideNode(req.id, { decision: 'approve', actorId: 'u3' }, SYS);
    expect(second.finalized).toBe(true);
  });

  it('a `field` approver holding the same id twice opens one slot (same seam)', async () => {
    engine._tables['opportunity'] = [{ id: 'opp1', approvers_dynamic: 'u2,u3,u2' }];
    const req = await svc.openNodeRequest({
      ...openInput([]),
      config: { approvers: [{ type: 'field', value: 'approvers_dynamic' }], behavior: 'unanimous', lockRecord: false },
    } as any, CTX) as any;
    expect(req.pending_approvers).toEqual(['u2', 'u3']);
  });

  it('resolveAs department: a repeated department, or one member of two, opens one slot and keeps every group', async () => {
    engine._tables['sys_business_unit'] = [
      { id: 'd1', active: true, organization_id: 't1' },
      { id: 'd2', active: true, organization_id: 't1' },
    ];
    engine._tables['sys_business_unit_member'] = [
      { id: 'm1', business_unit_id: 'd1', user_id: 'u2', organization_id: 't1' },
      { id: 'm2', business_unit_id: 'd2', user_id: 'u2', organization_id: 't1' },
      { id: 'm3', business_unit_id: 'd2', user_id: 'u3', organization_id: 't1' },
    ];
    const req = await svc.openNodeRequest(
      exprInput(['d1', 'd2', 'd1'], { resolveAs: 'department' }, { behavior: 'per_group' }) as any, CTX,
    ) as any;
    expect(req.pending_approvers).toEqual(['u2', 'u3']);
    expect(snapshotGroups()).toEqual({ u2: ['#0:d1', '#0:d2'], u3: ['#0:d2'] });
  });

  it('two specs naming one person are unchanged: once per spec, tagged once per group', async () => {
    const req = await svc.openNodeRequest({
      ...openInput([]),
      config: {
        approvers: [{ type: 'user', value: 'l1', group: 'legal' }, { type: 'user', value: 'l1', group: 'finance' }],
        behavior: 'per_group', lockRecord: false,
      },
    } as any, CTX) as any;
    expect(req.pending_approvers).toEqual(['l1', 'l1']);
    expect(snapshotGroups()).toEqual({ l1: ['legal', 'finance'] });
  });
});

/**
 * [#34862] A link that opens a Console page carries the Console's mount.
 *
 * `os serve` serves the Console at `/_console/` and nothing at `/system/*`, so
 * the approval e-mail's link and the action-link pages' inbox link open a page
 * only under that mount. The mount is read from the auth service's Console page
 * composer (`getConsoleUrl`, which reads `AuthConfig.uiBasePath`); the double
 * below composes exactly as `AuthManager.getConsolePageUrl` does, so the two
 * mounts pinned here are the two values that setting takes: its `/_console`
 * default, and `/` for a deployment that serves the Console at the root.
 */
describe('ApprovalService — Console page links carry the Console mount (#34862)', () => {
  const ORIGIN = 'https://app.example.test';
  /** `AuthManager.getConsolePageUrl`'s composition: `${origin}${uiBasePath}${path}`. */
  const authComposer = (uiBasePath: string) => (path: string) =>
    `${ORIGIN}${uiBasePath.replace(/\/$/, '')}${path.startsWith('/') ? path : `/${path}`}`;

  function serviceUnder(uiBasePath: string | undefined) {
    let n = 0;
    const engine = makeFakeEngine();
    const svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(Date.UTC(2026, 0, 15, 10, 0, n++)) },
      publicBaseUrl: ORIGIN,
      ...(uiBasePath === undefined ? {} : { getConsoleUrl: authComposer(uiBasePath) }),
    });
    const emitted: any[] = [];
    svc.attachMessaging({ async emit(input) { emitted.push(input); } });
    return { svc, emitted };
  }

  async function requestedLink(uiBasePath: string | undefined) {
    const { svc, emitted } = serviceUnder(uiBasePath);
    const { id } = (await svc.openNodeRequest(openInput(['u9']), CTX)) as unknown as { id: string };
    const [requested] = emitted.filter(e => e.topic === 'approval.requested');
    return { id, payload: requested.payload };
  }

  async function inboxHref(uiBasePath: string | undefined) {
    const { svc } = serviceUnder(uiBasePath);
    const res = await svc.handleActionPage(new Request(`${ORIGIN}/api/v1/approvals/act?token=not-a-token`));
    return /<a href="([^"]*)">Open the Approvals Inbox/.exec(await res.text())?.[1];
  }

  it('under the default /_console mount the e-mail link opens the request in the Console', async () => {
    const { id, payload } = await requestedLink('/_console');
    expect(payload.approvalUrl).toBe(`${ORIGIN}/_console/system/approvals?request=${id}`);
    // The inbox notice's own link stays the Console's route: the Console routes on it.
    expect(payload.actionUrl).toBe(`/system/approvals?request=${id}`);
  });

  it('under a root mount the e-mail link stays at the root', async () => {
    const { id, payload } = await requestedLink('/');
    expect(payload.approvalUrl).toBe(`${ORIGIN}/system/approvals?request=${id}`);
  });

  it('the action-link page links the Console inbox under the same mount', async () => {
    expect(await inboxHref('/_console')).toBe(`${ORIGIN}/_console/system/approvals`);
    expect(await inboxHref('/')).toBe(`${ORIGIN}/system/approvals`);
  });

  it('with no auth service there is no mount to read: the e-mail link is the one built before, and the inbox link carries the base', async () => {
    const { id, payload } = await requestedLink(undefined);
    expect(payload.approvalUrl).toBe(`${ORIGIN}/system/approvals?request=${id}`);
    expect(await inboxHref(undefined)).toBe(`${ORIGIN}/system/approvals`);
  });
});

// A queue or position approver opens one slot per member it expands to. Each
// such slot is served with the approver reference it came from
// (`pending_approver_origins`), so a reader can tell five people stand for one
// queue. Read off the open-time snapshot: the membership at node entry, never
// re-read.
describe('ApprovalService — pending_approver_origins names the queue or position each slot came from', () => {
  const svcWith = (engine: any, queues: Record<string, string[]> = {}) => {
    let n = 0;
    return new ApprovalService({
      engine,
      clock: { now: () => new Date(1757000000000 + (n++) * 1000) },
      ownershipQueues: () => ({
        expandMembers: async (name: string) => queues[name] ?? [],
      }),
    });
  };
  const open = (approvers: any[], behavior: 'first_response' | 'unanimous' = 'first_response', extra: Record<string, any> = {}) => ({
    ...openInput([], extra),
    config: { approvers, behavior, lockRecord: false },
  });

  it('a queue approver\'s members each carry the queue, on the single read and the list read', async () => {
    const engine = makeFakeEngine();
    const svc = svcWith(engine, { billing: ['u7', 'u8'] });
    const req = await svc.openNodeRequest(open([{ type: 'queue', value: 'billing' }]), CTX) as any;
    expect(req.pending_approvers).toEqual(['u7', 'u8']);

    const row: any = await svc.getRequest(req.id, SYS);
    expect(row.pending_approver_origins).toEqual({ u7: ['queue:billing'], u8: ['queue:billing'] });
    const [listed]: any[] = await svc.listRequests({ object: 'opportunity', recordId: 'opp1' }, SYS);
    expect(listed.pending_approver_origins).toEqual({ u7: ['queue:billing'], u8: ['queue:billing'] });
  });

  it('a position\'s holders carry the position; a person named outright carries none', async () => {
    const engine = makeFakeEngine();
    engine._tables['sys_user_position'] = [
      { id: 'up1', position: 'sales_manager', user_id: 'alice', organization_id: 't1' },
      { id: 'up2', position: 'sales_manager', user_id: 'bob', organization_id: 't1' },
    ];
    const svc = svcWith(engine);
    const req = await svc.openNodeRequest(open([
      { type: 'position', value: 'sales_manager' },
      { type: 'user', value: 'carol' },
    ]), CTX) as any;
    expect(req.pending_approvers).toEqual(['alice', 'bob', 'carol']);

    const row: any = await svc.getRequest(req.id, SYS);
    expect(row.pending_approver_origins).toEqual({
      alice: ['position:sales_manager'], bob: ['position:sales_manager'],
    });
  });

  it('a person two specs expand to carries both, and a decided slot drops out with its slot', async () => {
    const engine = makeFakeEngine();
    engine._tables['sys_user_position'] = [
      { id: 'up1', position: 'sales_manager', user_id: 'u7', organization_id: 't1' },
    ];
    const svc = svcWith(engine, { billing: ['u7', 'u8'] });
    const req = await svc.openNodeRequest(open([
      { type: 'queue', value: 'billing' },
      { type: 'position', value: 'sales_manager' },
    ], 'unanimous'), CTX) as any;

    let row: any = await svc.getRequest(req.id, SYS);
    expect(row.pending_approver_origins).toEqual({
      u7: ['queue:billing', 'position:sales_manager'], u8: ['queue:billing'],
    });
    await svc.decideNode(req.id, { decision: 'approve', actorId: 'u8' }, SYS);
    row = await svc.getRequest(req.id, SYS);
    expect(row.pending_approver_origins).toEqual({ u7: ['queue:billing', 'position:sales_manager'] });
  });

  it('an unstaffed position keeps its literal slot, which needs no origin; a slate of people carries no map', async () => {
    const engine = makeFakeEngine();
    const svc = svcWith(engine);
    const unstaffed = await svc.openNodeRequest(open(
      [{ type: 'position', value: 'nobody_holds' }, { type: 'user', value: 'u5' }],
    ), CTX) as any;
    expect(unstaffed.pending_approvers).toEqual(['position:nobody_holds', 'u5']);
    expect(((await svc.getRequest(unstaffed.id, SYS)) as any).pending_approver_origins).toBeUndefined();

    const people = await svc.openNodeRequest(
      open([{ type: 'user', value: 'u9' }], 'first_response', { recordId: 'opp2', runId: 'run_2' }), CTX,
    ) as any;
    expect(((await svc.getRequest(people.id, SYS)) as any).pending_approver_origins).toBeUndefined();
  });

  it('a request opened before the snapshot existed carries no map rather than a guess', async () => {
    const engine = makeFakeEngine();
    const svc = svcWith(engine, { billing: ['u7', 'u8'] });
    const req = await svc.openNodeRequest(open([{ type: 'queue', value: 'billing' }]), CTX) as any;
    const stored = engine._tables['sys_approval_request'].find((r: any) => r.id === req.id)!;
    const cfg = JSON.parse(stored.node_config_json);
    expect(cfg.__approverOrigins).toEqual({ u7: ['queue:billing'], u8: ['queue:billing'] });
    delete cfg.__approverOrigins;
    stored.node_config_json = JSON.stringify(cfg);
    expect(((await svc.getRequest(req.id, SYS)) as any).pending_approver_origins).toBeUndefined();
  });

  // [ADR-0150 D3] A queue is addressed by (package, name): two packages may
  // each ship a queue named `support`. The step reads the name from its flow's
  // package, so the label served beside the origin is that queue's, resolved
  // at open by the same service the members came from, never left for a
  // reader to guess by the bare name.
  describe('two packages ship a queue of the same name', () => {
    const D = 'com.acme.d';
    const U = 'com.acme.u';
    const QUEUES: Record<string, { label: string; members: string[] }> = {
      [D]: { label: 'Support Desk (D)', members: ['u_d'] },
      [U]: { label: 'Support Line (U)', members: ['u_u'] },
    };
    const setup = (flowPackage: string, resolveQueue = true) => {
      const engine = makeFakeEngine();
      let n = 0;
      const pick = (options?: { callerPackageId?: string | null }) => QUEUES[String(options?.callerPackageId)];
      const svc = new ApprovalService({
        engine,
        clock: { now: () => new Date(1757000000000 + (n++) * 1000) },
        ownershipQueues: () => ({
          expandMembers: async (name: string, _org: string | null, options?: { callerPackageId?: string | null }) =>
            (name === 'support' ? pick(options)?.members ?? [] : []),
          ...(resolveQueue
            ? {
              resolveQueue: async (name: string, _org: string | null, options?: { callerPackageId?: string | null }) => {
                const q = name === 'support' ? pick(options) : undefined;
                return q
                  ? { name, label: q.label, source: 'declared', organizationId: null, members: [], packageId: options?.callerPackageId ?? undefined }
                  : null;
              },
            }
            : {}),
        }) as any,
      });
      svc.attachAutomation({
        packagedFlowOwner: (flow: string) => (flow === 'deal_approval' ? flowPackage : undefined),
        armedFlowPackage: (flow: string) => (flow === 'deal_approval' ? flowPackage : undefined),
      } as any);
      return { engine, svc };
    };

    it('serves the label of the queue the step\'s package resolved, one per package', async () => {
      for (const [pkg, member, label] of [[D, 'u_d', 'Support Desk (D)'], [U, 'u_u', 'Support Line (U)']]) {
        const { svc } = setup(pkg);
        const req = await svc.openNodeRequest(open([{ type: 'queue', value: 'support' }]), CTX) as any;
        expect(req.pending_approvers).toEqual([member]);
        const row: any = await svc.getRequest(req.id, SYS);
        expect(row.pending_approver_origins).toEqual({ [member]: ['queue:support'] });
        expect(row.pending_approver_origin_labels).toEqual({ 'queue:support': label });
        const [listed]: any[] = await svc.listRequests({ object: 'opportunity', recordId: 'opp1' }, SYS);
        expect(listed.pending_approver_origin_labels).toEqual({ 'queue:support': label });
      }
    });

    it('a queue service that cannot resolve the name serves the origin with no label, never a guess', async () => {
      const { svc } = setup(D, false);
      const req = await svc.openNodeRequest(open([{ type: 'queue', value: 'support' }]), CTX) as any;
      const row: any = await svc.getRequest(req.id, SYS);
      expect(row.pending_approver_origins).toEqual({ u_d: ['queue:support'] });
      expect(row.pending_approver_origin_labels).toBeUndefined();
    });
  });
});

// ── ApprovalActors: who the caller is, and when a request's SLA falls due ──
//
// `approval-service/approval-actors.ts`. The service builds one and asks it from
// every door, so these pins drive the module through the service: the service
// holds exactly one instance and its doors route through THAT instance —
// breaking a method on it changes what the door answers (the positive controls
// for every test that overrides or spies on the module); the
// platform-administrator standing is asked once per request context and user;
// the late-bound tenancy posture is read when the module asks, so a provider
// attached after construction (`attachTenancyPosture`) is the one in force; and
// the read of a caller's own account stays on the service (it reads as the
// system), reached through the `accountEmail` callback.
describe('ApprovalActors — the service\'s one actors module', () => {
  const ALICE = { userId: 'alice', tenantId: 't1', positions: [], permissions: [] } as any;
  const BOB = { userId: 'bob', tenantId: 't1', positions: [], permissions: [] } as any;
  /** Authenticated, party to nothing. */
  const STRANGER = { userId: 'u5', tenantId: 't1', positions: [], permissions: [] } as any;
  /** A tenant administrator by posture (ADR-0095 D3). */
  const TENANT_ADMIN = { userId: 'tadmin', tenantId: 't1', positions: [], permissions: [], posture: 'TENANT_ADMIN' } as any;

  const build = (extra: Record<string, unknown> = {}) => {
    const engine = makeFakeEngine();
    for (const row of engine._tables['sys_user']) row.email = `${row.id}@example.com`;
    let n = 0;
    const svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(Date.parse('2026-01-15T10:00:00Z') + (n++) * 1000) },
      ...extra,
    });
    const reads = vi.spyOn(engine, 'find');
    return { engine, svc, reads, actors: (svc as any).actors as ApprovalActors };
  };
  /** A request submitted by alice, pending on bob. */
  const open = async (svc: ApprovalService, recordId = 'opp1') =>
    (await svc.openNodeRequest(openInput(['bob'], { recordId, runId: `run_${recordId}`, record: { id: recordId } }), ALICE)) as { id: string };

  it('the service holds exactly one instance for its lifetime', () => {
    const { svc, actors } = build();
    expect(actors).toBeInstanceOf(ApprovalActors);
    expect((svc as any).actors).toBe(actors);
  });

  describe('platformAdminStanding — one read per request context and user', () => {
    it('answers a repeated ask on the same context from the memo, with no second read', async () => {
      const { reads, actors } = build();
      const ctx = { ...BOB };
      const before = reads.mock.calls.length;
      expect(await actors.platformAdminStanding(ctx, 'bob')).toBe(false);
      const cost = reads.mock.calls.length - before;
      expect(cost, 'the standing is read from the stored rows').toBeGreaterThan(0);
      expect(await actors.platformAdminStanding(ctx, 'bob')).toBe(false);
      expect(reads.mock.calls.length - before).toBe(cost);
    });

    it('reads again for a new context, and for another user on the same context', async () => {
      const { reads, actors } = build();
      const ctx = { ...BOB };
      await actors.platformAdminStanding(ctx, 'bob');
      const afterFirst = reads.mock.calls.length;
      await actors.platformAdminStanding({ ...BOB }, 'bob');
      const afterNewContext = reads.mock.calls.length;
      expect(afterNewContext).toBeGreaterThan(afterFirst);
      await actors.platformAdminStanding(ctx, 'alice');
      expect(reads.mock.calls.length).toBeGreaterThan(afterNewContext);
    });

    it('is shared by the module\'s readers: actingCaller, then resolveActor naming the platform slot, read it once', async () => {
      const { reads, actors } = build();
      const ctx = { ...BOB };
      await actors.actingCaller(ctx);
      const afterCaller = reads.mock.calls.length;
      // `platform_admin:*` is admitted only through the standing, which the memo
      // answers; a name without `@` reads no account either.
      await expect(actors.resolveActor('platform_admin:*', ctx)).rejects.toThrow(/^FORBIDDEN: cannot act as /);
      expect(reads.mock.calls.length).toBe(afterCaller);
    });

    it('answers false with no read for no user', async () => {
      const { reads, actors } = build();
      const before = reads.mock.calls.length;
      expect(await actors.platformAdminStanding({ ...BOB }, '')).toBe(false);
      expect(reads.mock.calls.length).toBe(before);
    });
  });

  describe('the tenancy posture is read when the module asks', () => {
    it('a posture attached after construction takes effect: a tenant admin loses an organization-less request behind a wall', () => {
      const { svc, actors } = build();
      // No posture: no wall, so the tenant admin administers it.
      expect(actors.isOverrideActor(TENANT_ADMIN, null)).toBe(true);
      svc.attachTenancyPosture(() => 'isolated');
      expect(actors.organizationWallStands()).toBe(true);
      expect(actors.isOverrideActor(TENANT_ADMIN, null)).toBe(false);
      svc.attachTenancyPosture(() => 'single');
      expect(actors.organizationWallStands()).toBe(false);
      expect(actors.isOverrideActor(TENANT_ADMIN, null)).toBe(true);
    });

    it('replaces a provider given at construction', () => {
      const { svc, actors } = build({ tenancyPosture: () => 'group' });
      expect(actors.isOverrideActor(TENANT_ADMIN, null)).toBe(false);
      svc.attachTenancyPosture(() => undefined);
      expect(actors.isOverrideActor(TENANT_ADMIN, null)).toBe(true);
    });
  });

  describe('the caller\'s account is read on the service, through the accountEmail callback', () => {
    it('admits an actor named by the caller\'s own account email, and refuses another person\'s', async () => {
      const { actors } = build();
      expect(await actors.resolveActor('bob@example.com', BOB)).toBe('bob@example.com');
      await expect(actors.resolveActor('bob@example.com', STRANGER)).rejects.toThrow(/^FORBIDDEN: cannot act as /);
    });

    it('serves the submitter\'s slots from the account read, and none when the step does not exclude them', async () => {
      const { actors } = build();
      expect(await actors.submitterSlots('bob')).toEqual(['bob', 'bob@example.com']);
      expect(await actors.excludedSubmitterSlots({ excludeSubmitter: true }, 'bob')).toEqual(['bob', 'bob@example.com']);
      expect(await actors.excludedSubmitterSlots({}, 'bob')).toEqual([]);
      expect(await actors.submitterSlots(null)).toEqual([]);
    });

    it('asks the service on every call (positive control: replacing the service\'s read changes the module\'s answer)', async () => {
      const { svc, actors } = build();
      (svc as any).callerAccountEmail = async () => 'planted@example.com';
      expect(await actors.submitterSlots('bob')).toEqual(['bob', 'planted@example.com']);
      expect((await actors.actingCaller(BOB))?.email).toBe('planted@example.com');
    });
  });

  describe('the doors route through the one instance (positive controls)', () => {
    it('isOverrideActor: overriding it on the module admits a stranger at decideNode; the real gate refuses them', async () => {
      const { svc, actors } = build();
      const refused = await open(svc, 'opp_refused');
      // A party to nothing is not even shown the request.
      await expect(svc.decideNode(refused.id, { decision: 'approve', actorId: 'u5' }, STRANGER)).rejects.toThrow(/^REQUEST_NOT_FOUND: /);
      const admitted = await open(svc, 'opp_admitted');
      (actors as any).isOverrideActor = () => true;
      const out = await svc.decideNode(admitted.id, { decision: 'approve', actorId: 'u5' }, STRANGER);
      expect(out.request.status).toBe('approved');
    });

    it('resolveActor: a refusal planted on the module is the door\'s answer', async () => {
      const { svc, actors } = build();
      const req = await open(svc);
      (actors as any).resolveActor = async () => { throw new Error('FORBIDDEN: planted on the module'); };
      await expect(svc.decideNode(req.id, { decision: 'approve', actorId: 'bob' }, BOB)).rejects.toThrow('FORBIDDEN: planted on the module');
    });

    it('takenSlot: a module that finds no slot refuses the pending approver at decideNode', async () => {
      const { svc, actors } = build();
      const req = await open(svc);
      (actors as any).takenSlot = async () => undefined;
      await expect(svc.decideNode(req.id, { decision: 'approve', actorId: 'bob' }, BOB)).rejects.toThrow(/^FORBIDDEN/);
      expect((await svc.getRequest(req.id, ALICE))?.status).toBe('pending');
    });

    it('projectWorkingTimeDue and actingCaller: a request read asks the module', async () => {
      const { svc, actors } = build();
      const req = await open(svc);
      const due = vi.spyOn(actors, 'projectWorkingTimeDue');
      const callers = vi.spyOn(actors, 'actingCaller');
      expect((await svc.getRequest(req.id, ALICE))?.id).toBe(req.id);
      expect(due).toHaveBeenCalledTimes(1);
      expect(callers).toHaveBeenCalled();
    });
  });
});

// ── ApproverHolders: who holds a group an approver names ──
//
// `approval-service/approver-holders.ts`. The service builds one, hands it its
// own system context, and asks it wherever a slot expands, so these pins drive
// the module through the service: the service holds exactly one instance and
// its expansions route through THAT instance (breaking a method on it changes
// what the door answers, the positive control for every test that calls the
// module through the service); every holder read carries the service's own
// system context, passed in rather than declared again; and the late-bound
// queue service is read when the module asks, so a slot filled after
// construction is the one in force.
describe('ApproverHolders — the service\'s one holders module', () => {
  const build = (extra: Record<string, unknown> = {}) => {
    const engine = makeFakeEngine();
    let n = 0;
    const svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(Date.parse('2026-01-15T10:00:00Z') + (n++) * 1000) },
      ...extra,
    });
    return { engine, svc, holders: (svc as any).holders as ApproverHolders };
  };
  const open = (approvers: any[], recordId = 'opp1') => ({
    ...openInput([], { recordId, runId: `run_${recordId}`, record: { id: recordId } }),
    config: { approvers, behavior: 'first_response' as const, lockRecord: false },
  });

  it('the service holds exactly one instance for its lifetime, and another service holds its own', () => {
    const { svc, holders } = build();
    expect(holders).toBeInstanceOf(ApproverHolders);
    expect((svc as any).holders).toBe(holders);
    expect(build().holders).not.toBe(holders);
  });

  it('every holder read carries the service\'s own system context, the same object its other reads pass', async () => {
    const { engine, svc, holders } = build();
    engine._tables['sys_team'] = [{ id: 'tm1', organization_id: 't1' }];
    engine._tables['sys_team_member'] = [{ id: 'm1', team_id: 'tm1', user_id: 'alice' }];
    engine._tables['sys_member'] = [
      { id: 's1', user_id: 'alice', organization_id: 't1' }, { id: 's2', user_id: 'bob', organization_id: 't1' },
    ];
    engine._tables['sys_business_unit'] = [{ id: 'bu1', organization_id: 't1', active: true }];
    engine._tables['sys_business_unit_member'] = [{ id: 'bm1', business_unit_id: 'bu1', user_id: 'bob', organization_id: 't1' }];
    expect(await holders.expandTeamUsers('tm1', 't1')).toEqual(['alice']);
    expect(await holders.expandBusinessUnitUsers('bu1', 't1')).toEqual(['bob']);
    const holderReads = engine._finds.filter((f) => /^sys_(team|team_member|member|business_unit|business_unit_member)$/.test(f.object));
    expect(holderReads.map((f) => f.object)).toEqual(
      expect.arrayContaining(['sys_team', 'sys_team_member', 'sys_member', 'sys_business_unit', 'sys_business_unit_member']),
    );
    // A read the service still makes itself with its system context: a record as it stands.
    const before = engine._finds.length;
    await (svc as any).readLiveRecord('sys_user', 'alice');
    const own = engine._finds.slice(before).find((f) => f.object === 'sys_user')!.options.context;
    expect(own).toBeDefined();
    for (const read of holderReads) expect(read.options.context).toBe(own);
  });

  it('the position, tier, manager, administrator and reassign-target reads carry that same context', async () => {
    const { engine, svc, holders } = build();
    putAccounts(engine, { id: 'carol', manager_id: 'alice' });
    engine._tables['sys_member'] = [
      { id: 's1', user_id: 'alice', organization_id: 't1', role: 'admin' },
      { id: 's2', user_id: 'bob', organization_id: 't1', role: 'member' },
    ];
    engine._tables['sys_user_position'] = [{ id: 'up1', position: 'cfo', user_id: 'bob', organization_id: 't1' }];
    const readsOf = async (call: () => Promise<unknown>, expected: unknown) => {
      const at = engine._finds.length;
      expect(await call()).toEqual(expected);
      return engine._finds.slice(at);
    };
    const moved = [
      ...await readsOf(() => holders.lookupManager('carol', 't1'), 'alice'),
      ...await readsOf(() => holders.expandPositionUsers('cfo', 't1'), ['bob']),
      ...await readsOf(() => holders.expandMembershipTierUsers('admin', 't1'), ['alice']),
      ...await readsOf(() => holders.reassignTargetRefusal('bob', 't1'), undefined),
      // The membership read the administrator probe makes itself; the grant
      // resolution it then asks per member reads through its own door.
      ...(await readsOf(() => holders.organizationAdministrators('t1'), { ids: [] })).slice(0, 1),
    ];
    expect(moved.map((f) => f.object)).toEqual([
      'sys_user', 'sys_member',
      'sys_user_position', 'sys_member', 'sys_member',
      'sys_member',
      'sys_user', 'sys_member',
      'sys_member',
    ]);
    const before = engine._finds.length;
    await (svc as any).readLiveRecord('sys_user', 'alice');
    const own = engine._finds.slice(before).find((f) => f.object === 'sys_user')!.options.context;
    expect(own).toBeDefined();
    for (const read of moved) expect(read.options.context).toBe(own);
  });

  describe('the queue service is read when the module asks', () => {
    it('a queue service put in the service\'s slot after construction is the one the module expands through', async () => {
      const { svc, holders } = build();
      expect(holders.queueSource()).toBeUndefined();
      expect(await holders.expandQueueUsers('billing', 't1')).toEqual([]);
      (svc as any).ownershipQueues = () => ({ expandMembers: async (name: string) => (name === 'billing' ? ['carol'] : []) });
      expect(await holders.expandQueueUsers('billing', 't1')).toEqual(['carol']);
      const req = await svc.openNodeRequest(open([{ type: 'queue', value: 'billing' }]), CTX) as any;
      expect(req.pending_approvers).toEqual(['carol']);
    });

    it('replaces a queue service given at construction, and a slot whose service throws expands to nobody', async () => {
      const { svc, holders } = build({ ownershipQueues: () => ({ expandMembers: async () => ['dave'] }) });
      expect(await holders.expandQueueUsers('billing', 't1')).toEqual(['dave']);
      (svc as any).ownershipQueues = () => ({ expandMembers: async () => ['u9'] });
      expect(await holders.expandQueueUsers('billing', 't1')).toEqual(['u9']);
      (svc as any).ownershipQueues = () => { throw new Error('not registered yet'); };
      expect(holders.queueSource()).toBeUndefined();
    });
  });

  describe('the expansions route through the one instance (positive controls)', () => {
    it('expandTeamUsers: a slate planted on the module is the team approver\'s slate at openNodeRequest', async () => {
      const { engine, svc, holders } = build();
      engine._tables['sys_team_member'] = [{ id: 'm1', team_id: 'tm1', user_id: 'alice' }];
      const real = await svc.openNodeRequest(open([{ type: 'team', value: 'tm1' }], 'opp_real'), CTX) as any;
      expect(real.pending_approvers).toEqual(['alice']);
      (holders as any).expandTeamUsers = async () => ['bob'];
      const planted = await svc.openNodeRequest(open([{ type: 'team', value: 'tm1' }], 'opp_planted'), CTX) as any;
      expect(planted.pending_approvers).toEqual(['bob']);
    });

    it('expandBusinessUnitUsers: a slate planted on the module is the department approver\'s slate', async () => {
      const { svc, holders } = build();
      const unstaffed = await svc.openNodeRequest(open([{ type: 'department', value: 'bu1' }], 'opp_real'), CTX) as any;
      expect(unstaffed.pending_approvers).toEqual(['department:bu1']);
      (holders as any).expandBusinessUnitUsers = async () => ['carol'];
      const planted = await svc.openNodeRequest(open([{ type: 'department', value: 'bu1' }], 'opp_planted'), CTX) as any;
      expect(planted.pending_approvers).toEqual(['carol']);
    });

    it('readHoldersToCompletion: a position approver\'s slate is read through the module\'s one walk, assignments then tier', async () => {
      const { engine, svc, holders } = build();
      engine._tables['sys_user_position'] = [{ id: 'up1', position: 'sales_manager', user_id: 'alice', organization_id: 't1' }];
      const real = await svc.openNodeRequest(open([{ type: 'position', value: 'sales_manager' }], 'opp_real'), CTX) as any;
      expect(real.pending_approvers).toEqual(['alice']);
      const asked: string[] = [];
      (holders as any).readHoldersToCompletion = async (object: string) => { asked.push(object); return ['dave']; };
      const planted = await svc.openNodeRequest(open([{ type: 'position', value: 'sales_manager' }], 'opp_planted'), CTX) as any;
      expect(planted.pending_approvers).toEqual(['dave']);
      expect(asked).toEqual(['sys_user_position', 'sys_member']);
    });

    it('expandPositionUsers and expandMembershipTierUsers: slates planted on the module are the position and tier approvers\' slates', async () => {
      const { svc, holders } = build();
      const tier = await svc.openNodeRequest(open([{ type: 'org_membership_level', value: 'admin' }], 'opp_tier_real'), CTX) as any;
      expect(tier.pending_approvers).toEqual(['org_membership_level:admin']);
      // The position expansion's tier limb is the module's own method: one
      // planted there reaches a position approver too.
      (holders as any).expandMembershipTierUsers = async () => ['carol'];
      const viaTier = await svc.openNodeRequest(open([{ type: 'position', value: 'cfo' }], 'opp_tier_limb'), CTX) as any;
      expect(viaTier.pending_approvers).toEqual(['carol']);
      const tierPlanted = await svc.openNodeRequest(open([{ type: 'org_membership_level', value: 'admin' }], 'opp_tier_planted'), CTX) as any;
      expect(tierPlanted.pending_approvers).toEqual(['carol']);
      (holders as any).expandPositionUsers = async () => ['bob'];
      const position = await svc.openNodeRequest(open([{ type: 'position', value: 'cfo' }], 'opp_position_planted'), CTX) as any;
      expect(position.pending_approvers).toEqual(['bob']);
      expect(await (svc as any).decisionOutputValueRefusal('position', 'cfo', 't1')).toBeUndefined();
    });

    it('lookupManager and managerIsProvablyOutsideOrg: a manager approver\'s slate is decided by the module', async () => {
      const { engine, svc, holders } = build();
      putAccounts(engine, { id: 'carol', manager_id: 'alice' });
      const manager = (recordId: string) => ({
        ...open([{ type: 'manager', value: 'owner_id' }], recordId),
        record: { id: recordId, owner_id: 'carol' },
      });
      const real = await svc.openNodeRequest(manager('opp_real'), CTX) as any;
      expect(real.pending_approvers).toEqual(['alice']);
      // The screen the lookup asks is the module's own method.
      (holders as any).managerIsProvablyOutsideOrg = async () => true;
      const screened = await svc.openNodeRequest(manager('opp_screened'), CTX) as any;
      expect(screened.pending_approvers).not.toContain('alice');
      (holders as any).lookupManager = async () => 'bob';
      const planted = await svc.openNodeRequest(manager('opp_planted'), CTX) as any;
      expect(planted.pending_approvers).toEqual(['bob']);
    });

    it('organizationAdministrators: an empty slate under admin_rescue opens on the administrators the module names', async () => {
      const { svc, holders } = build();
      const empty = (recordId: string) => ({ ...open([{ type: 'position', value: 'nobody_holds' }], recordId), organizationId: 't1' });
      const real = await svc.openNodeRequest(empty('opp_real'), CTX) as any;
      expect(real.pending_approvers).not.toContain('u2');
      const asked: unknown[] = [];
      (holders as any).organizationAdministrators = async (org: unknown) => { asked.push(org); return { ids: ['u2'] }; };
      const planted = await svc.openNodeRequest(empty('opp_planted'), CTX) as any;
      expect(planted.pending_approvers).toEqual(['u2']);
      expect(asked).toEqual(['t1']);
    });

    it('reassignTargetRefusal: a user decision output and a reassign target are judged by the module', async () => {
      const { svc, holders } = build();
      const refusal = (value: string) => (svc as any).decisionOutputValueRefusal('user', value, 't1');
      expect(await refusal('ghost')).toBe('names no user');
      await expect((svc as any).assertReassignTargetResolves('ghost', 't1')).rejects.toThrow(/^VALIDATION_FAILED:/);
      (holders as any).reassignTargetRefusal = async () => undefined;
      expect(await refusal('ghost')).toBeUndefined();
      await expect((svc as any).assertReassignTargetResolves('ghost', 't1')).resolves.toBeUndefined();
    });

    it('readTeamRow and businessUnitIsLive: a decision output\'s team and department are checked through the module', async () => {
      const { svc, holders } = build();
      const refusal = (kind: string, value: string) => (svc as any).decisionOutputValueRefusal(kind, value, 't1');
      expect(await refusal('team', 'tm1')).toBe('names no team');
      expect(await refusal('department', 'bu1')).toBe('names no active department in this request\'s organization');
      (holders as any).readTeamRow = async () => ({ id: 'tm1', organization_id: 't1' });
      (holders as any).businessUnitIsLive = async () => true;
      expect(await refusal('team', 'tm1')).toBeUndefined();
      expect(await refusal('department', 'bu1')).toBeUndefined();
      (holders as any).readTeamRow = async () => ({ id: 'tm1', organization_id: 't2' });
      expect(await refusal('team', 'tm1')).toBe('is a team of another organization');
    });
  });
});

// ── ApproverResolver: who an approver slot resolves to, around the group reads ──
//
// `approval-service/approver-resolver.ts`. The service builds one over its one
// `ApproverHolders`, hands it its own system context and its tenancy-posture
// slot, and asks it wherever a slate is resolved, so these pins drive the
// module through the service: the service holds exactly one instance; the
// resolver asks the service's one holders instance, never one of its own; the
// late-bound posture is read when the module asks; the delegation read carries
// the service's own system context; and the slate routes through THAT instance
// (breaking a method on it changes what the door answers, the positive control
// for every test that calls the module through the service).
describe('ApproverResolver — the service\'s one resolver module', () => {
  const NOW = Date.parse('2026-01-15T10:00:00Z');
  const build = (extra: Record<string, unknown> = {}) => {
    const engine = makeFakeEngine();
    let n = 0;
    const svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(NOW + (n++) * 1000) },
      ...extra,
    });
    return {
      engine, svc,
      resolver: (svc as any).resolver as ApproverResolver,
      holders: (svc as any).holders as ApproverHolders,
    };
  };
  const open = (approvers: any[], recordId = 'opp1') => ({
    ...openInput([], { recordId, runId: `run_${recordId}`, record: { id: recordId } }),
    config: { approvers, behavior: 'first_response' as const, lockRecord: false },
  });

  it('the service holds exactly one instance for its lifetime, and another service holds its own', () => {
    const { svc, resolver } = build();
    expect(resolver).toBeInstanceOf(ApproverResolver);
    expect((svc as any).resolver).toBe(resolver);
    expect(build().resolver).not.toBe(resolver);
  });

  it('asks the service\'s one holders instance: a slate planted there is an expression approver\'s resolveAs slate', async () => {
    const { svc, resolver, holders } = build();
    expect((resolver as any).holders).toBe(holders);
    const dept = (recordId: string) => open([{ type: 'expression', value: "'bu1'", resolveAs: 'department' }], recordId);
    const unstaffed = await svc.openNodeRequest(dept('opp_real'), CTX) as any;
    expect(unstaffed.pending_approvers).toEqual(['department:bu1']);
    (holders as any).expandBusinessUnitUsers = async () => ['carol'];
    const planted = await svc.openNodeRequest(dept('opp_planted'), CTX) as any;
    expect(planted.pending_approvers).toEqual(['carol']);
  });

  it('reads the tenancy posture when the module asks, so a provider attached after construction is the one in force', async () => {
    const { svc, resolver } = build();
    expect(resolver.orgScopeDeps.posture?.()).toBeUndefined();
    svc.attachTenancyPosture(() => 'isolated');
    expect(resolver.orgScopeDeps.posture?.()).toBe('isolated');
    await expect(resolver.directoryOrgFor({ type: 'position', organization: '$parent' }, 't1')).rejects.toThrow(/'isolated'/);
    svc.attachTenancyPosture(() => 'single');
    await expect(resolver.directoryOrgFor({ type: 'position', organization: '$parent' }, 't1')).rejects.toThrow(/'single'/);
    // Absent a declaration, the request's own organization, with no read.
    expect(await resolver.directoryOrgFor({ type: 'position' }, 't1')).toBe('t1');
  });

  it('the delegation read carries the service\'s own system context, the object its own reads and the holders\' reads pass', async () => {
    const { engine, svc, resolver, holders } = build();
    const at = engine._finds.length;
    await (svc as any).readLiveRecord('sys_user', 'alice');
    const own = engine._finds.slice(at).find((f) => f.object === 'sys_user')!.options.context;
    expect(own).toBeDefined();
    const before = engine._finds.length;
    expect(await resolver.lookupActiveDelegation('alice', NOW, 't1')).toBeNull();
    const reads = engine._finds.slice(before);
    expect(reads.map((f) => f.object)).toEqual(['sys_approval_delegation']);
    expect(reads[0].options.context).toBe(own);
    expect((holders as any).systemContext).toBe(own);
  });

  describe('the slate routes through the one instance (positive controls)', () => {
    it('applyOooDelegation and lookupActiveDelegation: a route planted on the module is the user approver\'s slate', async () => {
      const { svc, resolver } = build();
      const real = await svc.openNodeRequest(open([{ type: 'user', value: 'u1' }], 'opp_real'), CTX) as any;
      expect(real.pending_approvers).toEqual(['u1']);
      // The delegation the walk asks is the module's own method.
      (resolver as any).lookupActiveDelegation = async (id: string) => (id === 'u1' ? { delegate_id: 'bob', reason: null } : null);
      const delegated = await svc.openNodeRequest(open([{ type: 'user', value: 'u1' }], 'opp_delegated'), CTX) as any;
      expect(delegated.pending_approvers).toEqual(['bob']);
      (resolver as any).applyOooDelegation = async () => ['carol'];
      const planted = await svc.openNodeRequest(open([{ type: 'user', value: 'u1' }], 'opp_planted'), CTX) as any;
      expect(planted.pending_approvers).toEqual(['carol']);
    });

    it('namesNoAccount: a user the module says no account carries adds no slot', async () => {
      const { svc, resolver } = build();
      const pair = (recordId: string) => open([{ type: 'user', value: 'u1' }, { type: 'user', value: 'u2' }], recordId);
      const real = await svc.openNodeRequest(pair('opp_real'), CTX) as any;
      expect(real.pending_approvers).toEqual(['u1', 'u2']);
      (resolver as any).namesNoAccount = async (value: string) => value === 'u1';
      const planted = await svc.openNodeRequest(pair('opp_planted'), CTX) as any;
      expect(planted.pending_approvers).toEqual(['u2']);
    });

    it('resolveExpressionApprovers: slots planted on the module are the expression approver\'s slate', async () => {
      const { svc, resolver } = build();
      const expr = (recordId: string) => open([{ type: 'expression', value: "'u1'" }], recordId);
      const real = await svc.openNodeRequest(expr('opp_real'), CTX) as any;
      expect(real.pending_approvers).toEqual(['u1']);
      (resolver as any).resolveExpressionApprovers = async () => ({ slots: [{ id: 'dave' }], raw: ['dave'] });
      const planted = await svc.openNodeRequest(expr('opp_planted'), CTX) as any;
      expect(planted.pending_approvers).toEqual(['dave']);
    });

    it('directoryOrgFor: the organization the module names is the one a position approver is expanded in', async () => {
      const { svc, resolver, holders } = build();
      const asked: unknown[] = [];
      (holders as any).expandPositionUsers = async (_name: string, org: unknown) => { asked.push(org); return []; };
      await svc.openNodeRequest({ ...open([{ type: 'position', value: 'cfo' }], 'opp_real'), organizationId: 't1' }, CTX);
      (resolver as any).directoryOrgFor = async () => 't1';
      await svc.openNodeRequest({ ...open([{ type: 'position', value: 'cfo' }], 'opp_same'), organizationId: 't1' }, CTX);
      (resolver as any).directoryOrgFor = async () => 'org_planted';
      await svc.openNodeRequest({ ...open([{ type: 'position', value: 'cfo' }], 'opp_planted'), organizationId: 't1' }, CTX);
      expect(asked).toEqual(['t1', 't1', 'org_planted']);
    });

    it('the two slot warnings are the module\'s: a platform-slot route and a failed department read', async () => {
      const { svc, resolver, holders } = build();
      const platform: unknown[][] = [];
      const failed: unknown[][] = [];
      (resolver as any).warnPlatformSlotNotOpened = (...args: unknown[]) => { platform.push(args); };
      (resolver as any).warnExpansionFailed = (...args: unknown[]) => { failed.push(args); };
      (resolver as any).applyOooDelegation = async () => [PLATFORM_ADMIN_ADDRESS];
      await svc.openNodeRequest(open([{ type: 'user', value: 'u1' }], 'opp_platform'), CTX);
      expect(platform).toEqual([['user', 0]]);
      (holders as any).expandBusinessUnitUsers = async () => { throw new Error('directory down'); };
      await svc.openNodeRequest(open([{ type: 'department', value: 'bu1' }], 'opp_failed'), CTX);
      expect(failed.map((args) => args.slice(0, 2))).toEqual([['department', 'bu1']]);
    });

    it('expandApprovers and resolveApproverSpec are the module\'s: the service carries neither, and the slate the module expands is the one a request opens on', async () => {
      const { svc, resolver } = build();
      expect((svc as any).expandApprovers).toBeUndefined();
      expect((svc as any).resolveApproverSpec).toBeUndefined();
      const real = await svc.openNodeRequest(open([{ type: 'user', value: 'u1' }], 'opp_real'), CTX) as any;
      expect(real.pending_approvers).toEqual(['u1']);
      (resolver as any).expandApprovers = async () => ['zed'];
      const planted = await svc.openNodeRequest(open([{ type: 'user', value: 'u1' }], 'opp_planted'), CTX) as any;
      expect(planted.pending_approvers).toEqual(['zed']);
    });

    it('resolveApproverSpec: a spec the module resolves is the slate, asked from the module\'s own expandApprovers', async () => {
      const { svc, resolver } = build();
      const pos = (recordId: string) => open([{ type: 'position', value: 'cfo' }, { type: 'user', value: 'u1' }], recordId);
      const real = await svc.openNodeRequest(pos('opp_real'), CTX) as any;
      expect(real.pending_approvers).toEqual(['position:cfo', 'u1']);
      const asked: string[] = [];
      (resolver as any).resolveApproverSpec = async (a: any) => { asked.push(String(a.type)); return a.type === 'position' ? ['erin'] : []; };
      const planted = await svc.openNodeRequest(pos('opp_planted'), CTX) as any;
      expect(asked).toEqual(['position', 'user']);
      expect(planted.pending_approvers).toEqual(['erin']);
    });

    it('every slate a request opens on is expanded by the one module: the declared approvers, the fallback, the administrators', async () => {
      const { svc, resolver, holders } = build();
      const real = (resolver as any).expandApprovers.bind(resolver);
      const asked: string[][] = [];
      (resolver as any).expandApprovers = (step: any, ...rest: unknown[]) => {
        asked.push(step.approvers.map((a: any) => `${a.type}:${a.value}`));
        return real(step, ...rest);
      };
      const nobody = [{ type: 'position', value: 'nobody_holds_this' }];
      const fallback = await svc.openNodeRequest({
        ...open(nobody, 'opp_fallback'),
        config: { ...open(nobody).config, onEmptyApprovers: 'fallback', fallbackApprovers: [{ type: 'user', value: 'u_backstop' }] },
      } as any, CTX) as any;
      expect(fallback.pending_approvers).toEqual(['u_backstop']);
      expect(asked).toEqual([['position:nobody_holds_this'], ['user:u_backstop']]);
      asked.length = 0;
      (holders as any).organizationAdministrators = async () => ({ ids: ['u2'] });
      const rescued = await svc.openNodeRequest({ ...open(nobody, 'opp_rescued'), organizationId: 't1' }, CTX) as any;
      expect(rescued.pending_approvers).toEqual(['u2']);
      expect(asked).toEqual([['position:nobody_holds_this'], ['user:u2']]);
    });
  });

  it('a slate resolved without an instant is judged at the service\'s clock, asked when the module resolves', async () => {
    const { svc, resolver } = build({ clock: { now: () => new Date(NOW) } });
    expect((resolver as any).clock()).toBe((svc as any).clock);
    const seen: number[] = [];
    (resolver as any).lookupActiveDelegation = async (_id: string, now: number) => { seen.push(now); return null; };
    expect(await resolver.expandApprovers({ approvers: [{ type: 'user', value: 'u1' }] })).toEqual(['u1']);
    (svc as any).clock = { now: () => new Date(NOW + 60_000) };
    await resolver.expandApprovers({ approvers: [{ type: 'user', value: 'u1' }] });
    // An instant the caller hands in is the one judged, as before.
    await resolver.expandApprovers({ approvers: [{ type: 'user', value: 'u1' }] }, undefined, null, { now: 7 });
    expect(seen).toEqual([NOW, NOW + 60_000, 7]);
  });
});

describe('ApprovalRuns — the service\'s one runs module', () => {
  const NOW = Date.parse('2026-01-15T10:00:00Z');
  /** A flow whose approval node declares the `revise` out-edge send-back needs (#3823). */
  const REVISE_FLOW = {
    name: 'deal_approval',
    nodes: [
      { id: 'approve_step', type: 'approval' },
      { id: 'wait_revision', type: APPROVAL_REVISE_NODE_TYPE },
    ],
    edges: [{ id: 'e_rev', source: 'approve_step', target: 'wait_revision', label: 'revise' }],
  };
  const MOVED = [
    'flowPackageOf', 'requestFlowSlot', 'requestFlow', 'requestFlowKey', 'stepRunsInArmedBody',
    'assertReviseEdge', 'expectedPauseNode', 'runHasEnded', 'ranArmedBody',
  ];
  const MOVED_STATIC = ['resumeCodeOf', 'resumeStatusOf', 'resumeRefusalOf', 'recognisedRefusal', 'parentStrandReport'];
  const build = (extra: Record<string, unknown> = {}) => {
    const engine = makeFakeEngine();
    let n = 0;
    const svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(NOW + (n++) * 1000) },
      ...extra,
    });
    engine._tables['opportunity'] = [{ id: 'opp1', amount: 100 }];
    return { engine, svc, runs: (svc as any).runs as ApprovalRuns };
  };
  const reviseEngine = (flow: unknown = REVISE_FLOW) => ({
    async resume() { /* resumed */ },
    async cancelRun() { /* handed back */ },
    async getFlow() { return flow; },
  }) as any;

  it('the service holds exactly one instance for its lifetime, and another service holds its own', () => {
    const { svc, runs } = build();
    expect(runs).toBeInstanceOf(ApprovalRuns);
    expect((svc as any).runs).toBe(runs);
    expect(build().runs).not.toBe(runs);
  });

  it('the service carries none of the moved members, and the static readers are the module\'s', () => {
    const { svc, runs } = build();
    for (const name of MOVED) {
      expect((svc as any)[name], name).toBeUndefined();
      expect(typeof (runs as any)[name], name).toBe('function');
    }
    for (const name of MOVED_STATIC) {
      expect((ApprovalService as any)[name], name).toBeUndefined();
      expect(typeof (ApprovalRuns as any)[name], name).toBe('function');
    }
  });

  it('reads the automation slot when the module asks: an engine attached after construction is the one read, and a later attach replaces it', async () => {
    const { svc, runs } = build();
    expect((runs as any).automation).toBeUndefined();
    expect(runs.flowPackageOf('deal_approval')).toBeNull();
    const first = { armedFlowPackage: () => 'pkg_a' } as any;
    svc.attachAutomation(first);
    expect((runs as any).automation).toBe(first);
    expect(runs.flowPackageOf('deal_approval')).toBe('pkg_a');
    svc.attachAutomation({ armedFlowPackage: () => 'pkg_b' } as any);
    expect(runs.flowPackageOf('deal_approval')).toBe('pkg_b');
    // An engine given at construction is read the same way, and replaced the same way.
    const given = build({ automation: { armedFlowPackage: () => 'pkg_given' } });
    expect(given.runs.flowPackageOf('deal_approval')).toBe('pkg_given');
    given.svc.attachAutomation({ armedFlowPackage: () => 'pkg_c' } as any);
    expect(given.runs.flowPackageOf('deal_approval')).toBe('pkg_c');
  });

  it('a door reads the late-attached engine through the module: send-back refuses with no engine, and passes once one is attached', async () => {
    const { svc } = build();
    const first = await svc.openNodeRequest(openInput(['u9'], { recordId: 'opp1' }), CTX) as any;
    await expect(svc.sendBack(first.id, { actorId: 'u9', comment: 'rework' }, asUser('u9')))
      .rejects.toThrow(/automation engine unavailable/);
    svc.attachAutomation(reviseEngine());
    const out = await svc.sendBack(first.id, { actorId: 'u9', comment: 'rework' }, asUser('u9'));
    expect(out.request.status).toBe('returned');
  });

  describe('the moved paths route through the one instance (positive controls)', () => {
    it('assertReviseEdge: send-back asks the module, and a refusal planted there is the door\'s answer', async () => {
      const { engine, svc, runs } = build({ automation: reviseEngine() });
      engine._tables['opportunity'].push({ id: 'opp2', amount: 1 });
      const real = await svc.openNodeRequest(openInput(['u9'], { recordId: 'opp1', runId: 'run_real' }), CTX) as any;
      expect((await svc.sendBack(real.id, { actorId: 'u9', comment: 'rework' }, asUser('u9'))).request.status).toBe('returned');
      (runs as any).assertReviseEdge = async () => { throw new Error('VALIDATION_FAILED: planted on the module'); };
      const planted = await svc.openNodeRequest(openInput(['u9'], { recordId: 'opp2', runId: 'run_planted', record: { id: 'opp2' } }), CTX) as any;
      await expect(svc.sendBack(planted.id, { actorId: 'u9', comment: 'rework' }, asUser('u9')))
        .rejects.toThrow(/planted on the module/);
      expect((await engine.find('sys_approval_request', { where: { id: planted.id } }))[0].status).toBe('pending');
    });

    it('requestFlow: the module\'s own assertReviseEdge reads the flow through the instance, so a flow planted there is the one judged', async () => {
      const { engine, svc, runs } = build({ automation: reviseEngine() });
      const req = await svc.openNodeRequest(openInput(['u9']), CTX) as any;
      (runs as any).requestFlow = async () => ({ name: 'deal_approval', nodes: [{ id: 'approve_step', type: 'approval' }], edges: [] });
      await expect(svc.sendBack(req.id, { actorId: 'u9', comment: 'rework' }, asUser('u9')))
        .rejects.toThrow(/has no 'revise' out-edge/);
      expect((await engine.find('sys_approval_request', { where: { id: req.id } }))[0].status).toBe('pending');
    });

    it('the static readers: a resume the engine reports refused is read by the module\'s statics', async () => {
      const { svc } = build();
      svc.attachAutomation({
        async resume() { return { success: false, code: 'RUN_NOT_FOUND', error: 'gone', status: 'failed' }; },
      } as any);
      const req = await svc.openNodeRequest(openInput(['u9']), CTX) as any;
      const recognised = vi.spyOn(ApprovalRuns, 'recognisedRefusal');
      const status = vi.spyOn(ApprovalRuns, 'resumeStatusOf');
      try {
        await expect(svc.decide(req.id, { decision: 'approve', actorId: 'u9' }, SYS)).rejects.toThrow(/RESUME_FAILED/);
        expect(recognised).toHaveBeenCalledWith(expect.objectContaining({ success: false, code: 'RUN_NOT_FOUND' }));
        expect(status).toHaveBeenCalled();
      } finally {
        recognised.mockRestore();
        status.mockRestore();
      }
    });
  });

  describe('the resume members: the module resumes, the host journals', () => {
    const MOVED_RESUME = ['serviceResume', 'assertRunResumable', 'missingRunCapability', 'resumeRecordedOutcome'];
    /** An engine whose resume reports the repairable exit: the run consumed its pause and stranded. */
    const strandingEngine = () => ({
      async resume() { return { success: false, status: 'stranded', error: 'a step after the pause failed' }; },
    }) as any;

    it('the service carries none of the resume members; journalStrandedContinuation stays the service\'s own', () => {
      const { svc, runs } = build();
      for (const name of MOVED_RESUME) {
        expect((svc as any)[name], name).toBeUndefined();
        expect(typeof (runs as any)[name], name).toBe('function');
        expect(Object.prototype.hasOwnProperty.call(ApprovalRuns.prototype, name), name).toBe(true);
      }
      expect(Object.prototype.hasOwnProperty.call(ApprovalService.prototype, 'journalStrandedContinuation')).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(ApprovalRuns.prototype, 'journalStrandedContinuation')).toBe(false);
    });

    it('a decision resumes through the one instance: a resume planted on the module is the door\'s answer', async () => {
      const { svc, runs } = build({ automation: reviseEngine() });
      const req = await svc.openNodeRequest(openInput(['u9']), CTX) as any;
      (runs as any).resumeRecordedOutcome = async () => { throw new Error('RESUME_FAILED: planted on the module'); };
      await expect(svc.decide(req.id, { decision: 'approve', actorId: 'u9' }, SYS)).rejects.toThrow(/planted on the module/);
    });

    it('a stranded resume journals through the service\'s own method, reached from the module\'s resume', async () => {
      const { engine, svc, runs } = build({ automation: strandingEngine() });
      const req = await svc.openNodeRequest(openInput(['u9']), CTX) as any;
      const resumed = vi.spyOn(runs, 'resumeRecordedOutcome');
      const journal = vi.spyOn(svc as any, 'journalStrandedContinuation');
      await expect(svc.decide(req.id, { decision: 'approve', actorId: 'u9' }, SYS)).rejects.toThrow(/RESUME_FAILED/);
      expect(resumed).toHaveBeenCalledTimes(1);
      expect(journal).toHaveBeenCalledTimes(1);
      expect(journal).toHaveBeenCalledWith(req.id, expect.objectContaining({ decision: 'approve' }));
      expect(journal.mock.invocationCallOrder[0]).toBeGreaterThan(resumed.mock.invocationCallOrder[0]);
      // The host's write landed: the row carries the continuation the resume was carrying.
      const row = (await engine.find('sys_approval_request', { where: { id: req.id } }))[0];
      expect(JSON.parse(row.node_config_json).__strandedContinuation).toMatchObject({ decision: 'approve' });
    });

    it('the module asks the late-attached engine on every call: pre-flight, capability and resume', async () => {
      const errors: unknown[][] = [];
      const { svc, runs } = build({ logger: { info() {}, warn() {}, error: (...a: unknown[]) => { errors.push(a); }, debug() {} } });
      // No engine yet: no pre-flight, and the missing capability is reported on the host's logger.
      await expect(runs.assertRunResumable('run_1', 'req_1')).resolves.toBeUndefined();
      expect(runs.missingRunCapability('run_1', 'req_1', 'the approve decision', 'resume')).toMatch(/\[RESUME_FAILED\]/);
      expect(errors).toHaveLength(1);
      svc.attachAutomation({ async resume() { /* resumed */ }, async hasSuspendedRun() { return false; } } as any);
      await expect(runs.assertRunResumable('run_1', 'req_1')).rejects.toThrow(/RESUME_TARGET_LOST/);
      expect(runs.missingRunCapability('run_1', 'req_1', 'the approve decision', 'resume')).toBeUndefined();
      await expect(runs.resumeRecordedOutcome('run_1', 'req_1', 'the approve decision', {}, 'approve'))
        .resolves.toEqual({ resumed: true });
      svc.attachAutomation(strandingEngine());
      await expect(runs.serviceResume('run_1', {})).rejects.toThrow(/resume of run 'run_1' failed/);
      expect(errors).toHaveLength(1);
    });
  });

  describe('the batch and voided-run members: the module cancels and wakes, through the one instance', () => {
    const MOVED_VOID = ['batchAboveItem', 'resumeBatchOfRecalledItem', 'cancelRunsOfVoidedRequest', 'voidedRunChain'];

    it('the service carries none of the batch and voided-run members; each is the module\'s', () => {
      const { svc, runs } = build();
      for (const name of MOVED_VOID) {
        expect((svc as any)[name], name).toBeUndefined();
        expect(typeof (runs as any)[name], name).toBe('function');
        expect(Object.prototype.hasOwnProperty.call(ApprovalRuns.prototype, name), name).toBe(true);
      }
    });

    it('a record delete cancels through the one instance: a cancel planted on the module is the door\'s answer', async () => {
      const { svc, runs } = build({ automation: reviseEngine() });
      const req = await svc.openNodeRequest(openInput(['u9']), CTX) as any;
      const seen: unknown[][] = [];
      (runs as any).cancelRunsOfVoidedRequest = async (...a: unknown[]) => { seen.push(a); return { cancelled: ['planted_run'], left: [] }; };
      const out = await svc.cancelForDeletedRecord('opportunity', 'opp1');
      expect(out.cancelled).toEqual([req.id]);
      expect(out.cancelledRuns).toEqual(['planted_run']);
      expect(seen).toHaveLength(1);
      expect(seen[0].slice(0, 2)).toEqual([req.id, 'run_1']);
    });

    it('the module asks the late-attached engine on every call: chain, batch, cancel and wake', async () => {
      const errors: unknown[][] = [];
      const { svc, runs } = build({ logger: { info() {}, warn() {}, error: (...a: unknown[]) => { errors.push(a); }, debug() {} } });
      // No engine yet: no batch is read, and the run a delete voided is left, told once on the host's logger.
      await expect(runs.batchAboveItem('rec_run')).resolves.toEqual({});
      await expect(runs.cancelRunsOfVoidedRequest('req_1', 'run_1', 'rec_run')).resolves.toEqual({ cancelled: [], left: ['run_1'] });
      expect(errors).toHaveLength(1);
      const cancels: string[] = [];
      svc.attachAutomation({
        async suspensionOf(id: string) { return id === 'rec_run' ? { correlation: 'subflow:run_1' } : undefined; },
        async suspendedMapParentOf(id: string) { return id === 'rec_run' ? { runId: 'batch_1', flowName: 'batch_flow', nodeId: 'm' } : undefined; },
        async cancelRun(id: string) { cancels.push(id); return true; },
        async getFlow() { return { nodes: [{ id: 'm', type: 'map' }] }; },
        async resume() { /* resumed */ },
      } as any);
      const woke = vi.spyOn(runs, 'serviceResume');
      await expect(runs.voidedRunChain('req_1', 'run_1', 'rec_run')).resolves.toEqual(['rec_run', 'run_1']);
      await expect(runs.batchAboveItem('rec_run')).resolves.toEqual({ parent: { runId: 'batch_1', flowName: 'batch_flow', nodeId: 'm' } });
      await expect(runs.cancelRunsOfVoidedRequest('req_1', 'run_1', 'rec_run'))
        .resolves.toEqual({ cancelled: ['run_1', 'rec_run'], left: [] });
      expect(cancels).toEqual(['run_1', 'rec_run']);
      // The batch above the top of the chain is woken by the module's own resume.
      expect(woke).toHaveBeenCalledTimes(1);
      expect(woke).toHaveBeenCalledWith('batch_1', { correlation: 'map:rec_run' });
      expect(errors).toHaveLength(1);
    });
  });
});

describe('ApprovalDisplay — the service\'s one display module', () => {
  const MOVED_DISPLAY = [
    'servedFields', 'servedSubjectFields', 'redactPayloads', 'resolveDisplayField', 'resolveUserNames', 'readUserNames',
    'slotLabels', 'slateLabels', 'actionRow', 'objectLabelOf', 'resolveFieldLabels', 'readerLabels', 'notePositionLabels',
    'recipientContext',
  ];
  const MOVED_DISPLAY_STATIC = ['titleCandidates', 'pickTitle', 'titleAsServed'];
  const build = (extra: Record<string, unknown> = {}) => {
    const engine = makeFakeEngine();
    const svc = new ApprovalService({ engine: engine as any, ...extra });
    return { engine, svc, display: (svc as any).display as ApprovalDisplay };
  };

  it('the service holds exactly one instance, carries none of the moved members, and the static title readers are the module\'s', () => {
    const { svc, display } = build();
    expect(display).toBeInstanceOf(ApprovalDisplay);
    expect((svc as any).display).toBe(display);
    expect(build().display).not.toBe(display);
    for (const name of MOVED_DISPLAY) {
      expect((svc as any)[name], name).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(ApprovalDisplay.prototype, name), name).toBe(true);
    }
    for (const name of MOVED_DISPLAY_STATIC) {
      expect((ApprovalService as any)[name], name).toBeUndefined();
      expect(typeof (ApprovalDisplay as any)[name], name).toBe('function');
    }
  });

  it('the system reads use the host\'s one system context, the same object the other modules hold', () => {
    const { svc, display } = build();
    const shared = (display as any).systemContext;
    expect(shared).toBeDefined();
    expect(shared).toBe((svc as any).holders.systemContext);
    expect(shared).toBe((svc as any).resolver.systemContext);
  });

  it('reads the field-visibility slot when it asks: a source attached after construction is the one read', async () => {
    const { svc, display } = build();
    expect((await display.servedFields(['opportunity'], CTX)).get('opportunity')).toEqual({ kind: 'unnarrowed' });
    svc.attachFieldVisibility({ async getReadableFields() { return ['name']; }, async getQueryableFields() { return ['name']; } } as any);
    expect((await display.servedFields(['opportunity'], CTX)).get('opportunity')).toEqual({ kind: 'narrowed', fields: ['name'] });
    svc.attachFieldVisibility({ async getReadableFields() { return ['amount']; }, async getQueryableFields() { return ['amount']; } } as any);
    expect((await display.servedFields(['opportunity'], CTX)).get('opportunity')).toEqual({ kind: 'narrowed', fields: ['amount'] });
    // A resolver is asked on every read: `undefined` from it is no source installed.
    let installed: any;
    svc.attachFieldVisibility(() => installed);
    expect((await display.servedFields(['opportunity'], CTX)).get('opportunity')).toEqual({ kind: 'unnarrowed' });
    installed = { async getReadableFields() { return undefined; }, async getQueryableFields() { return undefined; } };
    expect((await display.servedFields(['opportunity'], CTX)).get('opportunity')).toEqual({ kind: 'withheld' });
  });

  it('the slot-label source the backfill reads answers through the one instance', async () => {
    const { svc, display } = build();
    (display as any).slotLabels = async (slots: readonly string[]) => slots.map((x) => `planted:${x}`);
    await expect(slotLabelSourceOf(svc).slotLabels(['u_alice'])).resolves.toEqual(['planted:u_alice']);
  });

  it('asks the tenancy-posture slot on every call', () => {
    const { svc, display } = build();
    expect((display as any).tenancyPosture()).toBeUndefined();
    svc.attachTenancyPosture(() => 'strict');
    expect((display as any).tenancyPosture()).toBe('strict');
  });

  describe('the display composites: titles, subjects, lookup targets and the free-text arm', () => {
    const MOVED_COMPOSITES = [
      'resolveLookupFields', 'admittedTargetObjects', 'titlesAsServed', 'resolveSubjectDisplays', 'subjectNamesFor',
      'freeTextMayMatchSnapshot',
    ];

    it('the service carries none of the composites; each is the module\'s', () => {
      const { svc } = build();
      for (const name of MOVED_COMPOSITES) {
        expect((svc as any)[name], name).toBeUndefined();
        expect(Object.prototype.hasOwnProperty.call(ApprovalDisplay.prototype, name), name).toBe(true);
      }
    });

    it('reads the object-read-admission slot when it asks: an admission attached after construction is the one read', async () => {
      const { svc, display } = build();
      await expect(display.admittedTargetObjects(['account', 'contact'], CTX)).resolves.toEqual(['account', 'contact']);
      svc.attachObjectReadAdmission(() => ({ async canReadObject(object: string) { return object === 'account'; } }) as any);
      await expect(display.admittedTargetObjects(['account', 'contact'], CTX)).resolves.toEqual(['account']);
      svc.attachObjectReadAdmission(() => ({ async canReadObject(object: string) { return object === 'contact'; } }) as any);
      await expect(display.admittedTargetObjects(['account', 'contact'], CTX)).resolves.toEqual(['contact']);
    });

    it('the list door names its subjects through the one instance', async () => {
      const { engine, svc, display } = build();
      engine._tables['opportunity'] = [{ id: 'opp1', amount: 100 }];
      await svc.openNodeRequest(openInput(['u9']), CTX);
      const subjects = vi.spyOn(display, 'resolveSubjectDisplays');
      const listed = await svc.listRequests({}, SYS);
      expect(listed.length).toBeGreaterThan(0);
      expect(subjects).toHaveBeenCalledTimes(1);
    });
  });

  describe('the inbox row display, its lookup-target exposure decision and the action-row render (#38665 step 5c)', () => {
    it('the service carries neither enrichRows nor its exposure decision, and keeps localizeActionRows as its public face', () => {
      const { svc } = build();
      for (const name of ['enrichRows', 'servesPayloadDisplayTarget']) {
        expect((svc as any)[name], name).toBeUndefined();
        expect(Object.prototype.hasOwnProperty.call(ApprovalDisplay.prototype, name), name).toBe(true);
      }
      expect(Object.prototype.hasOwnProperty.call(ApprovalService.prototype, 'localizeActionRows')).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(ApprovalDisplay.prototype, 'localizeActionRows')).toBe(true);
    });

    it('the public localizeActionRows renders through the one instance, with the caller\'s rows and context', async () => {
      const { svc, display } = build();
      const rows = [{ request_id: 'r1', action: 'comment', id: 'a1', actor_id: null }];
      const render = vi.spyOn(display, 'localizeActionRows').mockResolvedValue(undefined);
      await svc.localizeActionRows(rows, CTX);
      expect(render).toHaveBeenCalledTimes(1);
      expect(render.mock.calls[0][0]).toBe(rows);
      expect(render.mock.calls[0][1]).toBe(CTX);
    });

    it('the list door and the by-id read decorate their rows through the one instance', async () => {
      const { engine, svc, display } = build();
      engine._tables['opportunity'] = [{ id: 'opp1', amount: 100 }];
      await svc.openNodeRequest(openInput(['u9']), CTX);
      const enrich = vi.spyOn(display, 'enrichRows');
      const listed = await svc.listRequests({}, SYS);
      expect(listed.length).toBeGreaterThan(0);
      expect(enrich).toHaveBeenCalledTimes(1);
      expect(enrich.mock.calls[0][0]).toBe(listed);
      await svc.getRequest(listed[0].id, SYS);
      expect(enrich).toHaveBeenCalledTimes(2);
    });
  });
});

describe('ApprovalNotifier — the service\'s one notifier (#38665 step 5d)', () => {
  const MOVED_NOTIFIER = ['notify', 'notifyDecisionOutcome', 'approvalsInboxLink'];
  const build = (extra: Record<string, unknown> = {}) => {
    const engine = makeFakeEngine();
    const svc = new ApprovalService({ engine: engine as any, ...extra });
    return { engine, svc, notifier: (svc as any).notifier as ApprovalNotifier };
  };

  it('the service holds exactly one instance over its one display module, and carries none of the moved members', () => {
    const { svc, notifier } = build();
    expect(notifier).toBeInstanceOf(ApprovalNotifier);
    expect(build().notifier).not.toBe(notifier);
    expect((notifier as any).display).toBe((svc as any).display);
    expect((notifier as any).systemContext).toBe((svc as any).display.systemContext);
    for (const name of MOVED_NOTIFIER) {
      expect((svc as any)[name], name).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(ApprovalNotifier.prototype, name), name).toBe(true);
    }
    expect(Object.prototype.hasOwnProperty.call(ApprovalService.prototype, 'attachMessaging')).toBe(true);
    // Retired with no caller: nothing builds a link that carries a raw token.
    expect('actionLinkUrl' in svc).toBe(false);
  });

  it('reads the messaging slot when it sends: a surface attached after construction is the one sent through', async () => {
    const { svc, notifier } = build();
    const send = () => notifier.notify({
      topic: 'approval.comment', audience: ['u_sub'], organizationId: null,
      ...approvalNotice(approvalNotificationText({ title: 'approvalReturnedTitle', literalBody: 'x' })),
    } as any);
    await expect(send()).resolves.toBe(0);
    const first: unknown[] = [];
    svc.attachMessaging({ emit: async (e: unknown) => { first.push(e); } } as any);
    await expect(send()).resolves.toBe(1);
    const second: unknown[] = [];
    svc.attachMessaging({ emit: async (e: unknown) => { second.push(e); } } as any);
    await expect(send()).resolves.toBe(1);
    expect([first.length, second.length]).toEqual([1, 1]);
  });

  it('opening a request tells its approvers through the one instance', async () => {
    const { svc, notifier } = build({ messaging: { emit: async () => {} } });
    const sent = vi.spyOn(notifier, 'notify');
    await svc.openNodeRequest(openInput(['u9']), CTX);
    expect(sent.mock.calls.some(([input]) => (input as any).topic === 'approval.requested')).toBe(true);
  });
});

// ── Who decides on a request is a member of its organization (ADR-0093 D8.1) ──
//
// The doors ask it of the caller, whatever organization is active; a slate asks
// it of every person it is built from. The person's standing is the resolver's
// membership set on the context (`accessible_org_ids`) at a door, and the
// `sys_member` directory for a slate and for an action link, which has no
// session.
describe('ApprovalService — who decides on a request is a member of its organization (ADR-0093 D8.1)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: ApprovalService;
  let warnings: string[];
  let n = 0;

  const member = (user: string, org: string, role = 'member') => ({ id: `m_${user}_${org}`, user_id: user, organization_id: org, role });
  /** `user`'s request context: a member of `orgs`, with `active` as the active organization. */
  const as = (user: string, orgs: string[], active?: string, extra: Record<string, unknown> = {}) => ({
    userId: user, accessible_org_ids: orgs, positions: [], permissions: [],
    ...(active ? { tenantId: active } : {}), ...extra,
  }) as any;
  /** The three standings of a person who is no member of `t1`. */
  const OUTSIDE = [
    ['a member of no organization', (user: string, extra = {}) => as(user, [], undefined, extra)],
    ['a member of another organization, active in it', (user: string, extra = {}) => as(user, ['t2'], 't2', extra)],
    ['a member of another organization, none active', (user: string, extra = {}) => as(user, ['t2'], undefined, extra)],
  ] as const;

  const PEOPLE = ['u_left', 'u9', 'u_else'];

  beforeEach(() => {
    engine = makeFakeEngine();
    warnings = [];
    n = 0;
    putAccounts(engine,
      ...['u1', 'u9', 'u_ext', 'boss', 'u_new', 'u_left', 'u_else'].map((id) => ({ id, email: `${id}@example.com` })));
    engine._tables['sys_member'] = [
      member('u1', 't1'), member('u9', 't1'), member('u_ext', 't1', 'external'), member('boss', 't1', 'admin'),
      member('u_new', 't1'), member('u_else', 't2'),
    ];
    svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(Date.parse('2026-01-15T10:00:00Z') + (n++) * 1000) },
      logger: { info: () => {}, debug: () => {}, error: () => {}, warn: (m: string) => { warnings.push(String(m)); } } as any,
      ownershipQueues: () => ({ expandMembers: async () => [...PEOPLE] }),
    });
  });

  const openOn = async (approvers: string[], recordId = 'opp1') =>
    (await svc.openNodeRequest(openInput(approvers, { recordId, runId: `run_${recordId}`, record: { id: recordId } }), as('u1', ['t1'], 't1')) as any).id as string;
  const errorOf = (p: Promise<unknown>) => p.then(() => 'served', (e: Error) => e.message);

  describe('the doors', () => {
    /** Every door that acts, each as `ctx` acting on `id`. */
    const ACTS: Array<[string, (id: string, ctx: any) => Promise<unknown>]> = [
      ['approve', (id, ctx) => svc.decideNode(id, { decision: 'approve' } as any, ctx)],
      ['reject', (id, ctx) => svc.decideNode(id, { decision: 'reject', comment: 'no' } as any, ctx)],
      ['send back', (id, ctx) => svc.sendBack(id, { comment: 'again' } as any, ctx)],
      ['reassign', (id, ctx) => svc.reassign(id, { to: 'u_new' } as any, ctx)],
      ['comment', (id, ctx) => svc.comment(id, { comment: 'hello' } as any, ctx)],
      ['request info', (id, ctx) => svc.requestInfo(id, { comment: 'which?' } as any, ctx)],
      ['remind', (id, ctx) => svc.remind(id, {} as any, ctx)],
      ['recall', (id, ctx) => svc.recall(id, {} as any, ctx)],
    ];

    for (const [standing, ctxOf] of OUTSIDE) {
      it(`${standing}: the approver and the submitter are answered at every door as for a missing id`, async () => {
        const id = await openOn(['u9']);
        const before = JSON.stringify([engine._tables['sys_approval_request'], engine._tables['sys_approval_action']]);
        for (const user of ['u9', 'u1']) {
          const ctx = ctxOf(user);
          for (const [door, act] of ACTS) {
            expect(await errorOf(act(id, ctx)), `${user} ${door}`).toBe(`REQUEST_NOT_FOUND: ${id}`);
          }
          expect(await svc.getRequest(id, ctx), user).toBeNull();
          expect(await svc.listActions(id, ctx).catch((e) => e.message), user)
            .toEqual(await svc.listActions('areq_missing', ctx).catch((e) => e.message));
          for (const filter of [undefined, { q: 'opp1' }, { approverId: user }, { object: 'opportunity', recordId: 'opp1' }]) {
            expect(await svc.listRequests(filter as any, ctx), user).toEqual([]);
            expect(await svc.countRequests(filter as any, ctx), user).toBe(0);
          }
          expect(await svc.authorizeSchemaRead('sys_approval_request', ctx), user).toBe(false);
          expect((await svc.pendingApproverReadGrants('opportunity', ctx)).size, user).toBe(0);
          for (const action of engine._tables['sys_approval_action']) {
            expect(await svc.authorizeFileRead(action.id, ctx), user).toBe(false);
          }
        }
        expect(JSON.stringify([engine._tables['sys_approval_request'], engine._tables['sys_approval_action']])).toBe(before);
      });

      it(`${standing}: what they did on a request is no standing on it`, async () => {
        const id = await openOn(['u9', 'u_new']);
        await svc.comment(id, { comment: 'mine' } as any, as('u9', ['t1'], 't1'));
        const visible = await requestVisibilitySourceOf(svc).visibleRequestIdsFor(ctxOf('u9'), {});
        expect([...visible!]).toEqual([]);
        expect(await requestVisibilitySourceOf(svc).waitingOnCallerIds(ctxOf('u9'))).toEqual([]);
      });

      it(`${standing}: holding an administrator's grant is no membership`, async () => {
        const id = await openOn(['u9']);
        const ctx = ctxOf('boss', { posture: 'TENANT_ADMIN', permissions: ['organization_admin'] });
        expect(await errorOf(svc.decideNode(id, { decision: 'approve' } as any, ctx))).toBe(`REQUEST_NOT_FOUND: ${id}`);
        expect(await svc.getRequest(id, ctx)).toBeNull();
        expect(await svc.listRequests(undefined, ctx)).toEqual([]);
        expect(await svc.countRequests(undefined, ctx)).toBe(0);
      });
    }

    it('with no organization active, the list, the count, a search and the read serve the organizations of a member', async () => {
      const mine = await openOn(['u9']);
      engine._tables['sys_member'].push(member('u9', 't2'));
      const elsewhere = (await svc.openNodeRequest(
        openInput(['u9'], { recordId: 'opp_t2', runId: 'run_t2', record: { id: 'opp_t2' } }), { userId: 'u_else', tenantId: 't2', positions: [], permissions: [] } as any,
      ) as any).id as string;
      const unowned = (await svc.openNodeRequest(
        openInput(['u9'], { recordId: 'opp_none', runId: 'run_none', record: { id: 'opp_none' } }), { userId: 'u1', positions: [], permissions: [] } as any,
      ) as any).id as string;
      const serves = async (ctx: any) => {
        const ids = (await svc.listRequests({ approverId: 'u9' }, ctx)).map((r) => r.id).sort();
        expect(await svc.countRequests({ approverId: 'u9' }, ctx)).toBe(ids.length);
        expect((await svc.listRequests({ q: 'opp' }, ctx)).map((r) => r.id).sort()).toEqual(ids);
        for (const id of [mine, elsewhere, unowned]) {
          expect(Boolean(await svc.getRequest(id, ctx)), id).toBe(ids.includes(id));
        }
        return ids;
      };
      expect(await serves(as('u9', ['t1']))).toEqual([mine, unowned].sort());
      expect(await serves(as('u9', ['t1', 't2']))).toEqual([mine, elsewhere, unowned].sort());
      expect(await serves(as('u9', ['t3']))).toEqual([unowned]);
      expect(await serves(as('u9', []))).toEqual([]);
      // A context that carries no membership set is not judged.
      expect(await serves({ userId: 'u9', positions: [], permissions: [] })).toEqual([mine, elsewhere, unowned].sort());
    });

    it('a tenant administrator with none active reads and acts in the organizations they belong to', async () => {
      svc = new ApprovalService({ engine: engine as any, clock: { now: () => new Date() }, tenancyPosture: () => 'single' });
      const unowned = (await svc.openNodeRequest(openInput(['u9']), { userId: 'u1', positions: [], permissions: [] } as any) as any).id;
      const admin = (orgs: string[]) => as('boss', orgs, undefined, { posture: 'TENANT_ADMIN', permissions: ['organization_admin'] });
      expect(await errorOf(svc.decideNode(unowned, { decision: 'approve' } as any, admin([])))).toBe(`REQUEST_NOT_FOUND: ${unowned}`);
      expect((await svc.decideNode(unowned, { decision: 'approve' } as any, admin(['t1']))).request.status).toBe('approved');
      const source = requestVisibilitySourceOf(svc);
      expect(await source.visibleRequestIdsFor(admin(['t1']), {}), 'every request of the organizations below').toBeNull();
      expect(await source.organizationsFor(admin(['t1']))).toEqual({ $and: [{ $or: [{ organization_id: 't1' }, { organization_id: null }] }] });
      expect([...(await source.visibleRequestIdsFor(admin([]), {}))!]).toEqual([]);
    });

    it('CONTROL: a member decides, an external member decides, and so do platform standing and the system', async () => {
      for (const [user, ctx] of [
        ['u9', as('u9', ['t1'], 't1')],
        ['u9', as('u9', ['t1'])],
        ['u_ext', as('u_ext', ['t1'], 't1', { posture: 'EXTERNAL' })],
        ['u_root', as('u_root', [], undefined, { posture: 'PLATFORM_ADMIN', permissions: ['admin_full_access'] })],
        ['', SYS],
      ] as const) {
        const id = await openOn(['u9', 'u_ext'], `opp_${user}_${n}`);
        const out = await svc.decideNode(id, { decision: 'approve', ...(user ? {} : { actorId: 'u9' }) } as any, ctx);
        expect(out.request.status, user || 'system').toBe('approved');
        expect(await requestVisibilitySourceOf(svc).organizationsFor(ctx) === null).toBe(user === '' || user === 'u_root');
      }
    });

    it('a slot opened before the membership ended stays, and the administrators reassign it', async () => {
      const id = await openOn(['u9']);
      engine._tables['sys_member'] = engine._tables['sys_member'].filter((m) => m.user_id !== 'u9');
      const admin = as('boss', ['t1'], 't1', { posture: 'TENANT_ADMIN', permissions: ['organization_admin'] });
      expect((await svc.getRequest(id, admin))!.pending_approvers).toEqual(['u9']);
      const back = await errorOf(svc.reassign(id, { to: 'u_left' } as any, admin));
      expect(back).toMatch(/^VALIDATION_FAILED: cannot reassign to 'u_left' — it names no user in this request's organization\./);
      const moved = await svc.reassign(id, { from: 'u9', to: 'u_new' } as any, admin);
      expect(moved.request.pending_approvers).toEqual(['u_new']);
      expect((await svc.decideNode(id, { decision: 'approve' } as any, as('u_new', ['t1'], 't1'))).request.status).toBe('approved');
    });
  });

  describe('the action link', () => {
    const linkFor = async (slot: string) => {
      n += 1;
      const id = await openOn([slot], `link_${n}`);
      const { approve } = await svc.issueActionTokens(id, slot);
      return { id, approve };
    };
    const consumed = () => engine._tables['sys_approval_token'].map((t) => t.consumed_at ?? null);

    for (const slot of ['u9', 'u9@example.com']) {
      it(`decides as a current member only (slot '${slot}'), and is not spent for anyone else`, async () => {
        const { id, approve } = await linkFor(slot);
        const rows = engine._tables['sys_member'];
        for (const standing of [rows.filter((m) => m.user_id !== 'u9'), [...rows.filter((m) => m.user_id !== 'u9'), member('u9', 't2')]]) {
          engine._tables['sys_member'] = standing;
          expect(await svc.peekActionToken(approve)).toEqual({ ok: false, reason: 'not_pending' });
          expect(await svc.redeemActionToken(approve)).toEqual({ ok: false, reason: 'not_pending' });
        }
        expect(engine._tables['sys_approval_request'].find((r) => r.id === id)!.status).toBe('pending');
        expect(consumed().every((at) => at === null)).toBe(true);
        engine._tables['sys_member'] = rows;
        expect(await svc.redeemActionToken(approve)).toMatchObject({ ok: true, action: 'approve' });
      });
    }

    it('answers a person who is not a member with the page of a request that is not there, whatever became of the request', async () => {
      const page = async (token: string, method: 'GET' | 'POST') => (await svc.handleActionPage(method === 'GET'
        ? new Request(`http://localhost/api/v1/approvals/act?token=${encodeURIComponent(token)}`)
        : new Request('http://localhost/api/v1/approvals/act', {
          method, body: `token=${encodeURIComponent(token)}`, headers: { 'content-type': 'application/x-www-form-urlencoded' },
        }))).text();
      const members = engine._tables['sys_member'];
      const missing = await linkFor('u9');
      const requests = engine._tables['sys_approval_request'];
      engine._tables['sys_approval_request'] = requests.filter((r) => r.id !== missing.id);
      const notThere = await page(missing.approve, 'GET');
      expect(notThere).toContain('no longer pending');
      engine._tables['sys_approval_request'] = requests;

      const waiting = await linkFor('u9');
      const decided = await linkFor('u9');
      await svc.decideNode(decided.id, { decision: 'reject', comment: 'no', actorId: 'u9' } as any, SYS);
      const movedOn = await linkFor('u9');
      await svc.reassign(movedOn.id, { actorId: 'u9', from: 'u9', to: 'u_new' } as any, SYS);
      for (const [state, { approve }] of Object.entries({ waiting, decided, movedOn })) {
        engine._tables['sys_member'] = members;
        expect(await page(approve, 'GET'), `${state}: a member is shown the request`).toContain('Requester');
        engine._tables['sys_member'] = members.filter((m) => m.user_id !== 'u9');
        for (const method of ['GET', 'POST'] as const) expect(await page(approve, method), `${state} ${method}`).toBe(notThere);
      }
    });

    it('a request that names no organization: a member of any decides by link, a person who is a member of none does not', async () => {
      const opened = await svc.openNodeRequest(
        openInput(['u9'], { recordId: 'opp_free', runId: 'run_free', record: { id: 'opp_free' } }), { userId: 'u1', positions: [], permissions: [] } as any,
      ) as any;
      const { approve } = await svc.issueActionTokens(opened.id, 'u9');
      const others = engine._tables['sys_member'].filter((m) => m.user_id !== 'u9');
      engine._tables['sys_member'] = others;
      expect(await svc.redeemActionToken(approve)).toEqual({ ok: false, reason: 'not_pending' });
      engine._tables['sys_member'] = [...others, member('u9', 't2')];
      expect(await svc.redeemActionToken(approve)).toMatchObject({ ok: true, action: 'approve' });
    });

    // `sys_member` declares no validity bounds today. The rows here carry them,
    // so the reading is the authorization resolver's (ADR-0091) if it ever does.
    it.each([
      ['has ended', { valid_until: '2020-01-01T00:00:00Z' }, false],
      ['has not begun', { valid_from: '2999-01-01T00:00:00Z' }, false],
      ['is inside its bounds', { valid_from: '2020-01-01T00:00:00Z', valid_until: '2999-01-01T00:00:00Z' }, true],
    ] as const)('a membership whose validity %s is read as the resolver reads it, with and without an organization', async (_, bounds, current) => {
      const { approve } = await linkFor('u9');
      const free = await svc.openNodeRequest(
        openInput(['u9'], { recordId: 'opp_free', runId: 'run_free', record: { id: 'opp_free' } }), { userId: 'u1', positions: [], permissions: [] } as any,
      ) as any;
      const freeLink = (await svc.issueActionTokens(free.id, 'u9')).approve;
      engine._tables['sys_member'] = engine._tables['sys_member'].map((m) => (m.user_id === 'u9' ? { ...m, ...bounds } : m));
      const answer = current ? { ok: true } : { ok: false, reason: 'not_pending' };
      expect(await svc.peekActionToken(approve)).toMatchObject(answer);
      expect(await svc.peekActionToken(freeLink)).toMatchObject(answer);
      const next = await openOn(['u9', 'u1'], 'bounds');
      expect((await svc.getRequest(next, SYS))!.pending_approvers).toEqual(current ? ['u9', 'u1'] : ['u1']);
    });

    it('an unreadable directory admits nobody and spends nothing', async () => {
      const { approve } = await linkFor('u9');
      const find = engine.find.bind(engine);
      (engine as any).find = async (object: string, options: any) => {
        if (object === 'sys_member') throw new Error('directory down');
        return find(object, options);
      };
      await expect(svc.redeemActionToken(approve)).rejects.toThrow('directory down');
      expect(consumed().every((at) => at === null)).toBe(true);
    });

    it.each(['u9', 'u9@example.com'])('an organization whose last member was removed has nobody a link decides as (slot \'%s\')', async (slot) => {
      const { approve } = await linkFor(slot);
      engine._tables['sys_member'] = [member('u_else', 't2')];
      expect(await svc.redeemActionToken(approve)).toEqual({ ok: false, reason: 'not_pending' });
      // The same once no account carries the slot any more, so it names no person.
      engine._tables['sys_user'] = [];
      expect(await svc.redeemActionToken(approve)).toEqual({ ok: false, reason: 'not_pending' });
      expect(consumed().every((at) => at === null)).toBe(true);
    });

    it('CONTROL: a deployment that keeps no memberships has no member to ask for', async () => {
      engine._tables['sys_member'] = [];
      const { approve } = await linkFor('u9');
      expect(await svc.redeemActionToken(approve)).toMatchObject({ ok: true, action: 'approve' });
    });

    /** A stored link to `slot`, whatever may be issued now, on a request waiting on `slot`. */
    const storedLink = async (slot: string) => {
      const { id, approve } = await linkFor('u9');
      const request = engine._tables['sys_approval_request'].find((r) => r.id === id)!;
      request.pending_approvers = String(request.pending_approvers).replace('u9', slot);
      for (const token of engine._tables['sys_approval_token'].filter((t) => t.request_id === id)) token.approver_id = slot;
      return { id, approve };
    };

    it.each(['platform_admin:*', 'position:desk', 'org_membership_level:owner', 'position:u9@example.com'])(
      'no link is issued or accepted for a slot that names no person (\'%s\'), memberships kept or not', async (slot) => {
        const { id, approve } = await storedLink(slot);
        const tokens = engine._tables['sys_approval_token'].length;
        for (const members of [engine._tables['sys_member'], []]) {
          engine._tables['sys_member'] = members;
          expect(await errorOf(svc.issueActionTokens(id, slot))).toMatch(/^FORBIDDEN: /);
          expect(await svc.peekActionToken(approve)).toEqual({ ok: false, reason: 'not_pending' });
          expect(await svc.redeemActionToken(approve)).toEqual({ ok: false, reason: 'not_pending' });
        }
        expect(engine._tables['sys_approval_token']).toHaveLength(tokens);
        expect(engine._tables['sys_approval_request'].find((r) => r.id === id)!.status).toBe('pending');
        expect(consumed().every((at) => at === null)).toBe(true);
      });

    it('an e-mail slot names the person holding the address, however it is written; one nobody holds decides only where no memberships are kept', async () => {
      const held = await storedLink('U9@Example.com');
      expect(await svc.redeemActionToken(held.approve)).toMatchObject({ ok: true });
      expect(engine._tables['sys_approval_action'].at(-1)).toMatchObject({ actor_id: 'u9', acted_as: 'U9@Example.com' });

      const unheld = await storedLink('partner@elsewhere.test');
      expect(await errorOf(svc.issueActionTokens(unheld.id, 'partner@elsewhere.test'))).toMatch(/^FORBIDDEN: /);
      expect(await svc.redeemActionToken(unheld.approve)).toEqual({ ok: false, reason: 'not_pending' });
      engine._tables['sys_member'] = [];
      expect(await svc.issueActionTokens(unheld.id, 'partner@elsewhere.test')).toMatchObject({ approve: expect.any(String) });
      expect(await svc.redeemActionToken(unheld.approve)).toMatchObject({ ok: true });
    });

    it.each(['u9', 'u9@example.com'])('a banned person\'s link answers as one to a request that is not there, and is not spent (slot \'%s\')', async (slot) => {
      const { id, approve } = await linkFor(slot);
      const account = engine._tables['sys_user'].find((u) => u.id === 'u9')!;
      for (const memberships of ['kept', 'not kept']) {
        if (memberships === 'not kept') engine._tables['sys_member'] = [];
        Object.assign(account, { banned: true, ban_expires: null });
        expect(await svc.peekActionToken(approve), memberships).toEqual({ ok: false, reason: 'not_pending' });
        expect(await svc.redeemActionToken(approve), memberships).toEqual({ ok: false, reason: 'not_pending' });
        expect(await errorOf(svc.issueActionTokens(id, slot)), memberships).toMatch(/^FORBIDDEN: /);
      }
      expect(consumed().every((at) => at === null)).toBe(true);
      // A ban that has run out is no ban, and the same link decides.
      Object.assign(account, { banned: true, ban_expires: '2020-01-01T00:00:00Z' });
      expect(await svc.redeemActionToken(approve)).toMatchObject({ ok: true, action: 'approve' });
    });

    it('a ban that cannot be read admits nobody and spends nothing', async () => {
      const { approve } = await linkFor('u9');
      const find = engine.find.bind(engine);
      (engine as any).find = async (object: string, options: any) => {
        if (object === 'sys_user') throw new Error('directory down');
        return find(object, options);
      };
      await expect(svc.redeemActionToken(approve)).rejects.toThrow('directory down');
      expect(consumed().every((at) => at === null)).toBe(true);
    });
  });

  describe('the notices of a request', () => {
    let emitted: Array<{ topic: string; audience: string[] }>;
    beforeEach(() => {
      emitted = [];
      svc.attachMessaging({ async emit(input: any) { emitted.push({ topic: input.topic, audience: input.audience }); } } as any);
    });
    const remind = async (id: string) => {
      emitted.length = 0;
      // Past the reminder's cool-down, which is not what is asked here.
      engine._tables['sys_approval_action'] = engine._tables['sys_approval_action'].filter((a) => a.action !== 'remind');
      const { notified } = await svc.remind(id, { actorId: 'u1' } as any, as('u1', ['t1'], 't1'));
      expect(notified).toBe(emitted.length);
      return emitted.flatMap((e) => e.audience).sort();
    };
    const leave = (...rows: any[]) => {
      engine._tables['sys_member'] = [...engine._tables['sys_member'].filter((m) => m.user_id !== 'u9'), ...rows];
    };

    it('an address a user holds is told while that person is a member of the request\'s organization; the slot stays open', async () => {
      const id = await openOn(['u9@example.com', 'u_new']);
      expect(await remind(id)).toEqual(['u9@example.com', 'u_new']);
      for (const elsewhere of [[], [member('u9', 't2')]]) {
        leave(...elsewhere);
        expect(await remind(id)).toEqual(['u_new']);
      }
      const admin = as('boss', ['t1'], 't1', { posture: 'TENANT_ADMIN', permissions: ['organization_admin'] });
      expect((await svc.getRequest(id, admin))!.pending_approvers).toEqual(['u9@example.com', 'u_new']);
    });

    it('an address no user holds is still mailed, and so is every address where no memberships are kept', async () => {
      const id = await openOn(['u9@example.com']);
      // Opening keeps no address nobody holds; a slate stored earlier may.
      engine._tables['sys_approval_request'].find((r) => r.id === id)!.pending_approvers = 'u9@example.com,partner@elsewhere.test';
      leave();
      expect(await remind(id)).toEqual(['partner@elsewhere.test']);
      engine._tables['sys_member'] = [];
      expect(await remind(id)).toEqual(['partner@elsewhere.test', 'u9@example.com']);
    });

    it('one directory read for the notice, and none for a notice to people named by id', async () => {
      const id = await openOn(['u9']);
      const at = engine._finds.length;
      expect(await remind(id)).toEqual(['u9']);
      expect(engine._finds.slice(at).filter((f) => f.object === 'sys_user' && f.options?.where?.email)).toEqual([]);
    });

    it('a directory that cannot be read sends nothing to an address, says so, and the rest are told', async () => {
      const id = await openOn(['u9@example.com', 'u_new']);
      const find = engine.find.bind(engine);
      (engine as any).find = async (object: string, options: any) => {
        if (object === 'sys_user' && options?.where?.email) throw new Error('directory down');
        return find(object, options);
      };
      expect(await remind(id)).toEqual(['u_new']);
      expect(warnings.some((w) => w.includes('e-mail addresses of a notice'))).toBe(true);
    });
  });

  describe('a slate is built from current members', () => {
    beforeEach(() => {
      engine._tables['sys_user_position'] = PEOPLE.map((user) => ({ id: `p_${user}`, position: 'desk', user_id: user, organization_id: 't1' }));
      engine._tables['sys_team'] = [{ id: 'crew', organization_id: 't1' }];
      engine._tables['sys_team_member'] = PEOPLE.map((user) => ({ id: `t_${user}`, team_id: 'crew', user_id: user }));
      engine._tables['sys_business_unit'] = [{ id: 'unit', organization_id: 't1', active: true }];
      engine._tables['sys_business_unit_member'] = PEOPLE.map((user) => ({ id: `b_${user}`, business_unit_id: 'unit', user_id: user, organization_id: 't1' }));
    });
    /** The slate a new request of `t1` opens with, in name order. */
    const slate = async (approvers: any[], record: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
      n += 1;
      const opened = await svc.openNodeRequest({
        ...openInput([], { recordId: `s${n}`, runId: `run_s${n}`, record: { id: `s${n}`, ...record } }),
        config: { approvers, behavior: 'first_response' as const, lockRecord: false, ...extra },
      } as any, as('u1', ['t1'], 't1')) as any;
      return [...opened.pending_approvers as string[]].sort();
    };

    for (const [type, approver, record] of [
      ['position', { type: 'position', value: 'desk' }, {}],
      ['team', { type: 'team', value: 'crew' }, {}],
      ['department', { type: 'department', value: 'unit' }, {}],
      ['queue', { type: 'queue', value: 'intake' }, {}],
      ['field', { type: 'field', value: 'who' }, { who: PEOPLE }],
      ['expression', { type: 'expression', value: 'current.who' }, { who: PEOPLE }],
      ['expression resolved as position', { type: 'expression', value: "'desk'", resolveAs: 'position' }, {}],
    ] as const) {
      it(`${type}: the current member alone, in one membership read for the batch`, async () => {
        const at = engine._finds.length;
        expect(await slate([approver], record)).toEqual(['u9']);
        const batched = engine._finds.slice(at)
          .filter((f) => f.object === 'sys_member' && Array.isArray(f.options?.where?.user_id?.$in));
        expect(batched).toHaveLength(1);
        for (const gone of ['u_left', 'u_else']) expect(warnings.some((w) => w.includes(`'${gone}'`)), gone).toBe(true);
      });
    }

    it('user, by id and by email, and manager: the current member alone', async () => {
      expect(await slate([...PEOPLE, ...PEOPLE.map((u) => `${u}@example.com`)].map((value) => ({ type: 'user', value }))))
        .toEqual(['u9', 'u9@example.com']);
      for (const [manager, expected] of [['u9', ['u9']], ['u_left', []], ['u_else', []]] as const) {
        putAccounts(engine, { id: 'report', manager_id: manager });
        expect(await slate([{ type: 'manager', value: 'owner' }], { owner: 'report' }, { onEmptyApprovers: 'admin_rescue' }), manager)
          .toEqual(expected);
      }
    });

    it('a slate this leaves naming no one takes the node\'s own empty-slate route', async () => {
      await expect(slate([{ type: 'user', value: 'u_left' }], {}, { onEmptyApprovers: 'fail' })).rejects.toThrow(/^NO_APPROVERS:/);
      expect(await slate([{ type: 'user', value: 'u_left' }], {}, {
        onEmptyApprovers: 'fallback', fallbackApprovers: [{ type: 'user', value: 'u_left' }, { type: 'user', value: 'u9' }],
      })).toEqual(['u9']);
    });

    describe('out of office, on both sides of the hop', () => {
      const away = (from: string, to: string) => ({
        id: `d_${from}`, delegator_id: from, delegate_id: to, organization_id: 't1', reason: 'leave',
        valid_from: '2025-01-01T00:00:00Z', valid_until: '2027-01-01T00:00:00Z',
      });
      it.each([
        ['a delegator who is not a member hands nothing on', [away('u_left', 'u9')], 'u_left', []],
        ['a delegate who is not a member takes nothing: the slot stays', [away('u9', 'u_left')], 'u9', ['u9']],
        ['a chain through one who is not a member is broken: the slot stays', [away('u9', 'u_left'), away('u_left', 'u_new')], 'u9', ['u9']],
        ['CONTROL: a member covers a member', [away('u9', 'u_new')], 'u9', ['u_new']],
      ] as const)('%s', async (_name, delegations, approver, expected) => {
        engine._tables['sys_approval_delegation'] = [...delegations];
        expect(await slate([{ type: 'user', value: approver }, { type: 'user', value: 'u_ext' }])).toEqual([...expected, 'u_ext'].sort());
      });
    });

    it('SLA escalation hands the slot to a current member, else keeps the slate', async () => {
      const overdue = async (escalateTo: string, recordId: string) => {
        const { id } = await svc.openNodeRequest(openInput(['u_ext'], { recordId, runId: `run_${recordId}`, record: { id: recordId } }, {
          escalation: { timeoutHours: 1, action: 'reassign', escalateTo },
        }), as('u1', ['t1'], 't1')) as any;
        engine._tables['sys_approval_request'].find((r) => r.id === id)!.created_at = '2026-01-01T00:00:00Z';
        return id as string;
      };
      const byPosition = await overdue('desk', 'sla1');
      const toLeft = await overdue('u_left', 'sla2');
      await svc.runEscalations();
      const slateOf = (id: string) => engine._tables['sys_approval_request'].find((r) => r.id === id)!.pending_approvers;
      expect([slateOf(byPosition), slateOf(toLeft)]).toEqual(['u9', 'u_ext']);
    });

    it('an organization whose last member was removed has nobody to put on a slate', async () => {
      engine._tables['sys_member'] = [member('u_else', 't2')];
      expect(await slate(PEOPLE.map((value) => ({ type: 'user', value })))).toEqual([]);
      await expect(slate([{ type: 'position', value: 'desk' }], {}, { onEmptyApprovers: 'fail' })).rejects.toThrow(/^NO_APPROVERS:/);
    });

    it('nobody is dropped where there is no membership to hold: no organization, or a deployment that keeps none', async () => {
      const { pending_approvers: noOrg } = await svc.openNodeRequest(
        openInput(['u_left', 'u9']), { userId: 'u1', positions: [], permissions: [] } as any,
      ) as any;
      expect(noOrg).toEqual(['u_left', 'u9']);
      for (const rows of [[], undefined]) {
        if (rows) engine._tables['sys_member'] = rows; else delete engine._tables['sys_member'];
        expect(await slate([{ type: 'position', value: 'desk' }])).toEqual([...PEOPLE].sort());
      }
    });

    it('an unreadable or truncated membership read empties no slate, and is logged', async () => {
      const find = engine.find.bind(engine);
      for (const members of [async () => { throw new Error('directory down'); }, async (o: any) => Array.from({ length: o.limit }, (_, i) => member(`x${i}`, 't2'))]) {
        warnings.length = 0;
        (engine as any).find = async (object: string, options: any) =>
          (object === 'sys_member' && options?.where?.user_id ? members(options) : find(object, options));
        expect(await slate([{ type: 'team', value: 'crew' }])).toEqual([...PEOPLE].sort());
        expect(warnings.some((w) => w.includes('left as it was'))).toBe(true);
      }
    });
  });
});
