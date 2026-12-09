// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #3783 — an approval decision cascades as the deciding user.
 *
 * "When the invoice is approved, do X" is the single most natural approvals
 * automation there is, and until now it could not be written the obvious way.
 * The status mirror — the write that puts `approved` on the business record, and
 * therefore the write that fires that object's record-change flows — presented a
 * bare `{ isSystem: true }` context with no `userId`. `isSystem` does not
 * suppress trigger dispatch, so the flow DID fire; it just fired with no trigger
 * user, and since #3760 a `runAs:'user'` run with no trigger user has its data
 * operations refused. Authors were pushed to declare `runAs:'system'` — blanket
 * elevation — for a case where a perfectly good scoped identity existed all
 * along, sitting right there at the call site.
 *
 * The seam is invisible in a unit test of any single hop, so this one refuses to
 * stub any of them: a real {@link ObjectKernel} with the real ObjectQL engine,
 * the real record-change trigger, the real automation engine, and the real
 * {@link ApprovalService}. The mirror is produced by an actual decision, not
 * hand-written.
 *
 * The negative case is load-bearing, not decoration. It fires the SAME flow off
 * the dead-run sweep's mirror, which has no human behind it and stays user-less
 * on purpose — and shows it is still refused. Without it, the positive case
 * would prove only that the flow runs, never that it runs *because* the identity
 * arrived.
 *
 * The record lock is deliberately not bound here: it is a separate concern with
 * its own end-to-end coverage (`record-lock-schedule-run.integration.test.ts`).
 *
 * Backend note (#5704 批次 3 / #5785): "refuses to stub any of them" used to
 * stop one layer short — the store was a hand-written Map behind the real
 * kernel. It is now `@objectstack/driver-sql` + better-sqlite3 `:memory:`, so
 * the mirror write, the cascading flow's `update_record`, and the audit stamp
 * this file reads back all land in a real table.
 */

import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { ApprovalService } from './approval-service.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
// [commit c28e4cfae] `@objectstack/runtime`'s shared expected-noise capture. This import
// escapes the package on PURPOSE, so it is DECLARED rather than left for CI to
// discover: `CROSS_PACKAGE_TEST_INPUTS` in
// `scripts/check-cross-package-test-inputs.mjs` names the one file, and
// `@objectstack/plugin-approvals#test` in `turbo.json` hashes the same path so
// the cache moves with it. The radius is that ONE file rather than
// `packages/runtime/src/**` (what `plugin-auth` and `dogfood` declare) because
// the helper imports nothing — it is the whole read.
import { captureExpectedReadRefusals } from '../../../runtime/src/expected-read-refusal-noise.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * [commit c28e4cfae] The tables this fixture deliberately never provisions — and so the
 * ONLY read refusals whose log frames may be withheld here.
 *
 * `beforeEach` boots a kernel with no datasource and attaches sqlite late, then
 * syncs its objects. Every approval decision below reads
 * `sys_approval_delegation`, which `ApproverResolver.lookupActiveDelegation`
 * reads best-effort on each decision. It is fail-soft, so the read is EXPECTED
 * — but the driver and the engine each log the fault on the way out.
 *
 * ⚠️ [ADR-0131 D3] `sys_organization` USED TO BE on this list, as the second
 * expected refusal (`ObjectQL.probeInstallOrganizations`). It is not any more:
 * under `single` the Default Organization exists from the boot (the auth
 * plugin's boot invariant), and a system insert into a tenant-scoped object in
 * a composition that registers the organization object is refused when the
 * install holds none (D9). So this fixture now provisions `sys_organization`
 * and seeds the Default Organization, as the production boot does — and, by
 * this channel's own contract, a table that started resolving leaves the list.
 *
 * ⚠️ [#17985] The five authz tables `resolveUserAuthzGrants` reads USED TO BE on
 * this list. They are not any more, because this fixture now provisions them
 * (see `authzResolverObjects` below) — which is the outcome this channel's own
 * contract names: "a table that started resolving means the fixture now
 * provisions it". Being fail-soft, their refusal was not just noise: `tryFind`
 * answers `[]` for a missing table, so every approval decision here resolved
 * its grants from reads that never happened. ⛔ The count fell because the
 * reads SUCCEED, not because anything was quietened.
 *
 * ⛔ MEASURED, not copied from the probers' source. At `225197cdb`-era HEAD,
 * before this fixture provisioned anything, a run emitted 25 `refused a read on
 * '<t>'` driver lines and 25 matching engine frames — sys_user 5 / sys_member 4
 * / sys_position 4 / sys_user_position 4 / sys_user_permission_set 4 /
 * sys_organization 2 / sys_approval_delegation 2. The 21 authz ones are gone,
 * and so are the two `sys_organization` ones (ADR-0131 D3, above); the one
 * remaining channel is the one declared below.
 *
 * ## Why a capture instead of the blanket `silent` this replaces
 *
 * `logger: { level: 'silent' }` stays — it is the key `ObjectKernelConfig`
 * actually reads, and it is what keeps this file's ~186 INFO and ~12 WARN
 * frames out of the shared shard log. What it cannot do is tell the 25 expected
 * refusals apart from a 26th that means something. The capture withholds only a
 * line naming one of these tables AND carrying that same table's `no such
 * table` reason, forwards every other driver fault to the real console, and
 * COUNTS what it withheld so `afterAll` can assert the expected reads still
 * happen. A capture nobody asserts is a mute.
 */
const EXPECTED_ABSENT_PROBE_TABLES = [
  'sys_approval_delegation',
] as const;

/**
 * ⚠️ [#17985] The authz objects a real approval decision makes core's
 * `resolveUserAuthzGrants` read. They belong to `@objectstack/plugin-auth` and
 * `@objectstack/plugin-security`; they are spelled LOCALLY here, with only the
 * columns that resolver reads, so this fixture adds no dependency edge onto
 * either package (the `find-envelope-limb-removal.test.ts` /
 * `signup-existing-address-refusal.test.ts` precedent, applied by PR #17982 to
 * the two `plugin-auth` fixtures that carried the same defect).
 *
 * Columns, and why each one is here — every other column of the real objects is
 * deliberately absent, because no read on this path touches it:
 *   `sys_user`                 id (filter), email (the RLS owner-email fallback)
 *   `sys_member`               user_id / organization_id (filters), role
 *   `sys_user_position`        user_id (filter), position, organization_id
 *   `sys_user_permission_set`  user_id (filter), permission_set_id, organization_id
 *   `sys_position`             name (filter), id, active (`isRowActive`),
 *                              organization_id (the driver's tenant scope)
 *
 * ⛔ `sys_position_permission_set` and `sys_permission_set` are NOT here: the
 * resolver reaches them only once a `sys_position` row resolves and a
 * permission-set id is collected, and these cases seed neither — registering
 * them would add fixture surface no read in this file touches. The ADR-0091
 * validity columns are absent for the reason `sys_member` lacks them today:
 * `isGrantActive` reads an absent bound as unbounded, so declaring them would
 * change no verdict here.
 */
const authzResolverObjects = [
  {
    owner: '@objectstack/plugin-auth',
    def: {
      name: 'sys_user',
      label: 'User',
      fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true },
        email: { name: 'email', type: 'text' as const },
      },
    },
  },
  {
    owner: '@objectstack/plugin-auth',
    def: {
      name: 'sys_member',
      label: 'Member',
      fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true },
        user_id: { name: 'user_id', type: 'text' as const },
        organization_id: { name: 'organization_id', type: 'text' as const },
        role: { name: 'role', type: 'text' as const },
      },
    },
  },
  {
    owner: '@objectstack/plugin-security',
    def: {
      name: 'sys_user_position',
      label: 'User Position',
      fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true },
        user_id: { name: 'user_id', type: 'text' as const },
        position: { name: 'position', type: 'text' as const },
        organization_id: { name: 'organization_id', type: 'text' as const },
      },
    },
  },
  {
    owner: '@objectstack/plugin-security',
    def: {
      name: 'sys_user_permission_set',
      label: 'User Permission Set',
      fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true },
        user_id: { name: 'user_id', type: 'text' as const },
        permission_set_id: { name: 'permission_set_id', type: 'text' as const },
        organization_id: { name: 'organization_id', type: 'text' as const },
      },
    },
  },
  {
    owner: '@objectstack/plugin-security',
    def: {
      name: 'sys_position',
      label: 'Position',
      fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true },
        name: { name: 'name', type: 'text' as const },
        active: { name: 'active', type: 'boolean' as const },
        organization_id: { name: 'organization_id', type: 'text' as const },
      },
    },
  },
] as const;

/** [commit c28e4cfae] Shared by both kernels this file boots; asserted once in `afterAll`. */
const noise = captureExpectedReadRefusals([...EXPECTED_ABSENT_PROBE_TABLES]);

/**
 * [commit c28e4cfae] The PIN half. ⛔ Repairing a failure here means re-deriving the list
 * above or finding out why a probe stopped firing — NEVER deleting the channel.
 * In particular a silent `sys_approval_delegation` means the out-of-office
 * delegation lookup stopped running on a decision, which is a finding.
 */
afterAll(() => {
  expect(noise.silentChannels()).toEqual([]);
});

const SUBMITTER = { userId: 'submitter', positions: [], permissions: [] } as any;
const APPROVER = { userId: 'approver', positions: [], permissions: [] } as any;

/**
 * The real backend: better-sqlite3 `:memory:` through `@objectstack/driver-sql`,
 * built the canonical way (`examples/app-crm`, `cli db clean`, PR #5715).
 */
function makeSqliteDriver() {
  return new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
}

const opportunity = {
  name: 'opportunity',
  label: 'Opportunity',
  fields: {
    amount: { name: 'amount', label: 'Amount', type: 'number' },
    approval_status: { name: 'approval_status', label: 'Approval Status', type: 'text' },
    cascaded: { name: 'cascaded', label: 'Cascaded', type: 'text' },
  },
};

/**
 * The automation an author actually wants to write: react to the approval, no
 * `runAs` — the spec default `'user'`. That default is the whole point; a flow
 * forced to say `runAs:'system'` to work at all is the bug being fixed.
 */
const onApprovedFlow = {
  name: 'on_approved',
  label: 'On Approved',
  type: 'record_change',
  nodes: [
    {
      id: 'start', type: 'start', label: 'Start',
      config: {
        objectName: 'opportunity',
        triggerType: 'record-after-update',
        // Fires on BOTH terminal mirrors, so the two cases below differ only in
        // whether the mirror that fired it carried a user — nothing else.
        condition: "approval_status == 'approved' || approval_status == 'recalled'",
      },
    },
    {
      id: 'stamp', type: 'update_record', label: 'Stamp',
      config: { objectName: 'opportunity', filter: { id: { dialect: 'cel', source: 'record.id' } }, fields: { cascaded: 'yes' } },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'stamp' },
    { id: 'e2', source: 'stamp', target: 'end' },
  ],
};

const nodeConfig = {
  approvers: [{ type: 'user' as const, value: 'approver' }],
  behavior: 'first_response' as const,
  lockRecord: false,
  approvalStatusField: 'approval_status',
};

describe('an approval decision cascades as the deciding user (#3783)', () => {
  let data: any;
  let svc: ApprovalService;
  let engine: any;

  afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  beforeEach(async () => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();

    const objectql = kernel.getService('objectql') as any;
    engine = objectql;
    data = kernel.getService('data') as any;
    const automation = kernel.getService<AutomationEngine>('automation');

    // The engine's own `init()` ran during bootstrap, before this driver
    // existed, so the connect the engine would have done is done here.
    const driver = makeSqliteDriver();
    // [commit c28e4cfae] Before `connect()` — i.e. before the driver runs any statement.
    // The sink also RESTORES a loud channel: an unexpected driver fault reaches
    // the real console from here even though the kernel logger is `silent`.
    noise.captureDriver(driver);
    await driver.connect();
    objectql.registerDriver(driver, true);
    noise.captureEngine(objectql);
    for (const def of [opportunity, SysApprovalRequest, SysApprovalAction, SysApprovalApprover]) {
      objectql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    // [#17985] The authz resolver's own reads, so a decision resolves its
    // grants from reads that HAPPEN rather than from `tryFind`'s empty answer
    // for a missing table.
    for (const o of authzResolverObjects) {
      objectql.registry.registerObject(o.def as any, o.owner);
    }
    // [ADR-0131 D3] The organization object, provisioned: the production
    // `single` boot holds it and its Default Organization row (seeded below).
    // Spelled locally with the columns the boot invariant writes, for the same
    // no-dependency-edge reason as `authzResolverObjects`.
    objectql.registry.registerObject(
      {
        name: 'sys_organization',
        label: 'Organization',
        // [C8 stage 8b] better-auth owns the table, as `sys-organization.object.ts`
        // declares: no injected organization column, so the Default Organization's
        // own insert below is not judged as an organization-less platform write.
        managedBy: 'better-auth',
        fields: { name: { type: 'text', label: 'Name' }, slug: { type: 'text', label: 'Slug' } },
      } as any,
      '@objectstack/plugin-auth',
    );
    // Real DDL for every object registered so far — including the three
    // sys_approval_* tables the ApprovalService writes through.
    await objectql.syncSchemas();
    // [ADR-0131 D3] The Default Organization the auth plugin's boot invariant
    // guarantees before any seed or request: the one organization every system
    // insert below derives (D9), as it does in production.
    await data.insert(
      'sys_organization',
      { id: 'org_default', name: 'Default Organization', slug: 'default' },
      { context: { isSystem: true } },
    );
    // [#21516] The probe this fixture EXPECTS to be refused (above) is
    // registered here, AFTER the DDL, so it stays unprovisioned. The engine
    // refuses a name its registry does not hold before any driver, so the
    // delegation lookup reaches the driver — and its missing-table refusal —
    // only through a registered object, as it does in production (the
    // approvals plugin registers `sys_approval_delegation`).
    objectql.registry.registerObject(SysApprovalDelegation as any, 'approvals-test', 'approvals-test');
    automation.registerFlow('on_approved', onApprovedFlow as any);

    // A `user` approver holds a slot only when an account carries it (#27397).
    await data.insert('sys_user', { id: 'approver', email: 'approver@example.test' }, { context: { isSystem: true } });
    svc = new ApprovalService({ engine: objectql });
    await data.insert('opportunity', { id: 'opp1', amount: 100 }, { context: { isSystem: true } });
  });

  const readBack = () => data.findOne('opportunity', { where: { id: 'opp1' } });

  const openRequest = () => svc.openNodeRequest({
    object: 'opportunity', recordId: 'opp1', runId: 'run_1', nodeId: 'approve_step',
    flowName: 'deal_approval', config: nodeConfig, submitterId: 'submitter',
    record: { id: 'opp1', amount: 100 },
  }, SUBMITTER);

  it('the approve mirror hands the flow a trigger user, so its data node runs', async () => {
    const req = await openRequest();
    await svc.decide(req.id as string, { decision: 'approve', actorId: 'approver' }, APPROVER);
    await sleep(300);

    const row = await readBack();
    expect(row?.approval_status, 'the mirror itself must still land').toBe('approved');
    // Before #3783 this stayed undefined: the run inherited no trigger user, so
    // `resolveRunDataContext` refused its `update_record` outright.
    expect(row?.cascaded).toBe('yes');
    // ObjectQL's audit stamp is gated on the write context's `userId` alone —
    // `isSystem` buys no exemption — so this is direct evidence the elevated
    // mirror named a user rather than nobody.
    expect(row?.updated_by).toBe('approver');
  });

  it('a dead-run release cascades user-less, and is still refused', async () => {
    await openRequest();
    svc.attachAutomation({ getRun: async () => ({ status: 'failed' }) } as any);
    await svc.releaseDeadRunRequests();
    await sleep(300);

    const row = await readBack();
    expect(row?.approval_status, 'the sweep must still release the record').toBe('recalled');
    // No human abandoned this request — a sweep did. The cascade therefore has
    // no identity to inherit and stays refused; an author who wants to react to
    // a dead-run release declares `runAs:'system'` and means it.
    expect(row?.cascaded).toBeFalsy();
  });
});
