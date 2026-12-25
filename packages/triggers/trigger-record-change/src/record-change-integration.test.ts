// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * End-to-end integration test for the record-change trigger (#1491).
 *
 * #1491 reported that record-change flows never fired on data writes (observed
 * 7.4.1–7.7.0). The existing unit tests only exercised a *fake* data engine, so
 * they never covered the real path: a flow pulled into the automation engine,
 * the trigger binding to an ObjectQL lifecycle hook on `kernel:ready`, an actual
 * insert firing that hook, and the flow's `update_record` writing back through
 * the live data engine. This test boots a real kernel (ObjectQL + automation +
 * record-change trigger + a real sqlite `:memory:` driver) and asserts the full
 * chain — in BOTH registration orderings, since the engine relies on
 * re-activating already-pulled flows when the trigger registers later.
 *
 * Backend note (#5704 批次 3 / #5785): the driver was a hand-written Map store
 * until this file was migrated to `@objectstack/driver-sql` + better-sqlite3
 * `:memory:`. #1491 was precisely a chain that "worked" in every unit test
 * because a fake sat where the real component belonged, so leaving the storage
 * hop faked was the one shortcut this file could least afford. The concrete
 * fidelity it buys here: a column that was never written now reads back as SQL
 * NULL out of a table whose DDL really ran, instead of `undefined` out of a Map
 * that only ever held keys somebody set.
 */

import { describe, it, expect, afterEach, afterAll, vi } from 'vitest';
import { ObjectKernel, continueAgentChain, runCallerOf } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { RESUME_AUTHORITY_SERVICE, type AgentRunDispatch, type AgentRunRefusal, type IDataEngine, type IObjectQLEngine, type ResumeSignal } from '@objectstack/spec/contracts';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { RecordChangeTriggerPlugin } from './plugin.js';
import { AgentRecordTrigger, type AgentTriggerDataEngine } from './agent-record-trigger.js';
import { RecordChangeTrigger, type RecordChangeDataEngine } from './record-change-trigger.js';
// [commit c28e4cfae] `@objectstack/runtime`'s shared expected-noise capture. This import
// escapes the package on PURPOSE, so it is DECLARED rather than left for CI to
// discover: `CROSS_PACKAGE_TEST_INPUTS` in
// `scripts/check-cross-package-test-inputs.mjs` names the one file, and
// `@objectstack/trigger-record-change#test` in `turbo.json` hashes the same
// path so the cache moves with it. The radius is that ONE file rather than
// `packages/runtime/src/**` (which is what `plugin-auth` and `dogfood`
// declare) because the helper imports nothing — it is the whole read.
import { captureExpectedReadRefusals } from '../../../runtime/src/expected-read-refusal-noise.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

/**
 * `check:slot-lookup` (#4251) — a NEW `kernel.getService(...)` site must carry
 * the slot's real contract type, never an `as any` erasure (this file's other
 * lookups predate the ratchet and are grandfathered by count, not by file —
 * see `scripts/slot-lookup-baseline.json`).
 *
 * `IObjectQLEngine` covers everything the `objectql` slot's PUBLISHED contract
 * promises. Two things the test below also calls are real, public methods on
 * the concrete `ObjectQL` engine but are deliberately NOT part of that
 * contract — `syncSchemas()` (a boot-time operation, not a slot consumer's
 * concern) and `registry.registerObject` (the registry's TEST-time seam;
 * `bulk-write-per-row-context.test.ts` in this same package casts the same
 * gap separately as `TestObjectRegistry`). Naming both here, once, keeps the
 * lookup itself fully typed rather than reaching back for `any`.
 */
type TestObjectQLEngine = IObjectQLEngine & {
  syncSchemas(): Promise<void>;
  registry: IObjectQLEngine['registry'] & {
    registerObject(schema: unknown, packageId?: string, namespace?: string): void;
  };
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * [commit c28e4cfae] The tables this file deliberately never provisions — and therefore
 * the ONLY read refusals whose log frames may be withheld here.
 *
 * Every `it` below boots a kernel with no datasource, attaches sqlite late, and
 * registers its own test object. `ObjectQL.probeInstallOrganizations` then
 * probes `sys_organization` on every write. That probe is fail-soft by
 * construction, so the read is EXPECTED — but the driver and the engine each
 * log the fault on the way out.
 *
 * ⚠️ [#17985] The five authz tables the resolver
 * (`core/src/security/resolve-authz-context.ts`) reads USED TO BE on this list.
 * They are not any more, because `attachSqlite` now provisions them (see
 * `authzResolverObjects` below) — the outcome this channel's own contract
 * names: "a table that started resolving means the fixture now provisions it".
 * Their refusal was never only noise: `tryFind` answers `[]` for a missing
 * table, so every write below resolved its grants from reads that never
 * happened. ⛔ The count fell because the reads SUCCEED, not because anything
 * was quietened.
 *
 * ⛔ This list is MEASURED, not copied from the probers' source: before this
 * file provisioned anything, a run at `logger: { level: 'info' }` emitted 84
 * `refused a read on '<t>'` driver lines and 84 matching `ERROR Find operation
 * failed` engine frames, split sys_user 15 / sys_member 15 / sys_user_position
 * 15 / sys_user_permission_set 15 / sys_position 15 / sys_organization 9. The
 * 75 authz ones are gone; the one channel left is the one declared below. A
 * read this file stops provoking still shows up as a CHANGED SET (red
 * `silentChannels()`), not as a silence.
 *
 * ## Why a capture instead of the blanket `silent` this replaces
 *
 * `logger: { level: 'silent' }` stays — it is the key `ObjectKernelConfig`
 * actually reads and it is what keeps this file's ~830 INFO and ~46 WARN
 * frames out of the shared shard log. What it CANNOT do is distinguish the 84
 * expected refusals above from an 85th that means something. The capture can:
 * it withholds only a line naming one of these tables AND carrying that same
 * table's `no such table` reason, forwards every other driver fault to the
 * real console, and COUNTS what it withheld so `afterAll` can assert the
 * expected reads still happen. A capture nobody asserts is a mute.
 */
// [#21516] The engine now refuses a name its registry does not hold before any driver,
// so the org probe asks the registry and never reads an unregistered organization
// object: this read no longer happens, and the pin below asserts exactly that.
const EXPECTED_ABSENT_PROBE_TABLES = ['sys_organization'] as const;

/**
 * ⚠️ [#17985] The authz objects a write here makes core's
 * `resolveUserAuthzGrants` read. They belong to `@objectstack/plugin-auth` and
 * `@objectstack/plugin-security`; they are spelled LOCALLY, with only the
 * columns that resolver reads, so this fixture adds no dependency edge onto
 * either package (the `find-envelope-limb-removal.test.ts` precedent, applied
 * by PR #17982 to the two `plugin-auth` fixtures with the same defect).
 *
 * Columns, and why each is here — every other column of the real objects is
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
 * permission-set id is collected, and nothing here seeds either. The ADR-0091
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

/** [commit c28e4cfae] Shared by every kernel this file boots; asserted once in `afterAll`. */
const noise = captureExpectedReadRefusals([...EXPECTED_ABSENT_PROBE_TABLES]);

/**
 * [commit c28e4cfae] The PIN half. ⛔ Repairing a failure here means re-deriving the list
 * above or finding out why a probe stopped firing — NEVER deleting the channel:
 * a runtime read that silently stopped happening is exactly the finding this
 * assertion exists to make loud.
 */
afterAll(() => {
  // [#21516] Quiet by construction now: the declared refusal no longer occurs. The
  // capture stays declared (a returning read is still withheld and counted) and
  // this asserts nothing was — so a read that starts happening again turns red.
  expect(noise.tablesSeen()).toEqual([]);
});

/**
 * The real backend: better-sqlite3 `:memory:` through `@objectstack/driver-sql`,
 * built the canonical way (`examples/app-crm`, `cli db clean`, PR #5715). The
 * database lives and dies inside the process, so every `it` below gets a fresh
 * empty schema without touching the host filesystem.
 */
function makeSqliteDriver(): any {
  return new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
}

/** Every `:memory:` database opened by a test, closed when that test ends. */
const openDrivers: any[] = [];
afterEach(async () => {
  while (openDrivers.length) {
    try { await openDrivers.pop()?.disconnect?.(); } catch { /* noop */ }
  }
});

/**
 * Register the driver on an engine whose own `init()` already ran during
 * `kernel.bootstrap()` (that is what "the driver arrives late" means here), so
 * the connect the engine would have performed happens here instead. Each caller
 * then registers its objects and calls `syncSchemas()`.
 *
 * `syncSchemas()` is the production route for objects that become live after
 * boot; the Map store needed no counterpart because a collection materialised on
 * first write, which is exactly the difference this migration is buying.
 */
async function attachSqlite(objectql: any): Promise<any> {
  const driver = makeSqliteDriver();
  // [commit c28e4cfae] Before `connect()` — i.e. before the driver runs any statement, the
  // discipline `captureExpectedReadRefusals` documents. `logger` is a protected
  // field with a `console` default, so the sink also RESTORES a loud channel:
  // an unexpected driver fault reaches the real console from here even though
  // the kernel logger is `silent`.
  noise.captureDriver(driver);
  await driver.connect();
  objectql.registerDriver(driver, true);
  // The engine exists only after `kernel.bootstrap()`, which every caller has
  // already run; the probed reads all happen later, per write.
  noise.captureEngine(objectql);
  // [#17985] Registered on the ONE seam every boot site in this file goes
  // through, before any caller's `syncSchemas()`, so each write below resolves
  // its grants from reads that HAPPEN rather than from `tryFind`'s empty answer
  // for a missing table.
  for (const o of authzResolverObjects) {
    objectql.registry.registerObject(o.def as any, o.owner);
  }
  openDrivers.push(driver);
  return driver;
}

/** A flow that stamps `stamp: 'done'` on the just-created record of `object`. */
function stampFlow(name: string, object: string) {
  return {
    name,
    label: name,
    type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: object, triggerType: 'record-after-create' } },
      { id: 'stamp', type: 'update_record', label: 'Stamp', config: { objectName: object, filter: { id: { dialect: 'cel', source: 'record.id' } }, fields: { stamp: 'done' } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'stamp' },
      { id: 'e2', source: 'stamp', target: 'end' },
    ],
  };
}

/**
 * A `record-after-write` flow (create OR update, #3427) that mirrors the
 * record's live `status` into `mirror` on every write. Its own update_record
 * write-back also fires afterUpdate, so this doubles as coverage that the
 * engine's re-entrancy guard suppresses the self-trigger loop a write flow now
 * exposes (afterUpdate IS bound, unlike a create-only flow).
 */
function mirrorWriteFlow(name: string, object: string) {
  return {
    name,
    label: name,
    type: 'record_change',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: object, triggerType: 'record-after-write' } },
      { id: 'mirror', type: 'update_record', label: 'Mirror', config: { objectName: object, filter: { id: { dialect: 'cel', source: 'record.id' } }, fields: { mirror: { dialect: 'cel', source: 'record.status' } } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'mirror' },
      { id: 'e2', source: 'mirror', target: 'end' },
    ],
  };
}

/**
 * A `record-after-write` flow whose START CONDITION uses the create/update
 * discrimination the write trigger enables (mirrors the showcase
 * `UrgentTaskAlertFlow`): fire when a record is created urgent (`previous == null`)
 * OR escalated to urgent (`previous.priority != 'urgent'`) — but NOT on a later
 * save while already urgent. Validates that `previous == null` is truthy on the
 * afterInsert leg (previous is absent on create) and that the engine's start-node
 * condition gate short-circuits before touching `previous.priority` there.
 */
function urgentAlertFlow(name: string, object: string) {
  return {
    name,
    label: name,
    type: 'record_change',
    nodes: [
      {
        id: 'start',
        type: 'start',
        label: 'Start',
        config: {
          objectName: object,
          triggerType: 'record-after-write',
          condition: "priority == 'urgent' && (previous == null || previous.priority != 'urgent')",
        },
      },
      { id: 'alert', type: 'update_record', label: 'Alert', config: { objectName: object, filter: { id: { dialect: 'cel', source: 'record.id' } }, fields: { alerted: 'yes' } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'alert' },
      { id: 'e2', source: 'alert', target: 'end' },
    ],
  };
}

const objectDef = (name: string) => ({
  name,
  label: name,
  fields: {
    status: { name: 'status', label: 'S', type: 'text' },
    stamp: { name: 'stamp', label: 'St', type: 'text' },
    mirror: { name: 'mirror', label: 'M', type: 'text' },
    priority: { name: 'priority', label: 'P', type: 'text' },
    alerted: { name: 'alerted', label: 'A', type: 'text' },
  },
});

/**
 * #4953 (services half) — a `record-before-*` flow's `record` used to be
 * JUST the incoming patch (`inputData`, see `record-change-trigger.ts`
 * `buildContext`), never merged with the prior row and never materialized
 * over the object's declared fields. `tag` here is untouched by the update
 * below (only `note` is written), so BEFORE the fix `record.tag != null`
 * read a record with no `tag` key at all and FAULTED — the flow's own
 * error-isolation try/catch (`RecordChangeTrigger.start`'s handler) swallows
 * that fault, so the only observable symptom was "the flow silently never
 * fires", never a visible error.
 */
const beforeHookObjectDef = (name: string) => ({
  name,
  label: name,
  fields: {
    tag: { name: 'tag', label: 'Tag', type: 'text' },
    note: { name: 'note', label: 'Note', type: 'text' },
    // Declared, but never given a value anywhere below — the "genuinely no
    // value" case `materializeDeclaredFields` fills with an explicit `null`
    // rather than leaving it an absent (fault-on-access) key.
    nickname: { name: 'nickname', label: 'Nickname', type: 'text' },
  },
});

/**
 * #3760 — the fail-open this trigger was the dominant carrier of.
 *
 * `isSystem` does NOT suppress trigger dispatch (only `skipTriggers` does), and
 * the trigger forwards `session.userId` with no fallback. So a write made with a
 * system context — any plugin/service write, a `runAs:'system'` flow's own data
 * node — fires the record-change flows bound to that object with
 * `userId: undefined`. A flow left at the spec default
 * `runAs:'user'` then presented NO principal to ObjectQL, and the data security
 * middleware then skipped a context with no principal (since ADR-0096 D5 it
 * refuses one): the flow read and wrote every row.
 *
 * Nothing flags this at authoring time and nothing can — whether a given write
 * carries a user is only knowable at run time — so the runtime refusal is the
 * only net. This test drives the real kernel end-to-end rather than the seam, so
 * it fails if ANY link is re-opened: dispatch suppression, identity forwarding,
 * or the refusal itself.
 */
describe('a system write must not fire a record-change flow UNSCOPED (#3760)', () => {
  it("refuses the flow's data op when the triggering write carried isSystem and no user", async () => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();

    const objectql = kernel.getService('objectql') as any;
    const data = kernel.getService('data') as any;
    const automation = kernel.getService<AutomationEngine>('automation');

    await attachSqlite(objectql);
    objectql.registry.registerObject(objectDef('sysw'), 'test', 'test');
    await objectql.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(objectql as never);
    // No `runAs` — the spec default 'user'. This is the shape an author (very
    // often an AI) writes without realising it can run without a user.
    automation.registerFlow('sysw_stamp', stampFlow('sysw_stamp', 'sysw') as any);

    // A SYSTEM write: elevated, no userId, and NOT skipTriggers — so it still
    // dispatches. Elevation is not what makes it user-less; presenting no
    // principal is. A service that elevates *and* knows its actor can name one
    // (the approvals status mirror does since #3783) and lands in the scoped
    // branch instead — this is the shape that genuinely has nobody behind it.
    const created = await data.insert(
      'sysw',
      { status: 'new' },
      { context: { isSystem: true, positions: [], permissions: [] } },
    );
    const id = Array.isArray(created) ? created[0]?.id : created?.id ?? created;
    await sleep(200);

    // The flow's update_record must NOT have landed. Before #3760 `stamp` was
    // 'done' here — written by a run with no principal at all.
    //
    // "Never written" reads as SQL NULL, not `undefined`: the column exists
    // because the DDL declared it, and only a write puts a value in it. The Map
    // store had no column concept, so an unwritten key was simply absent — the
    // one place this migration changes the SHAPE of the answer rather than the
    // answer. The property under test is unchanged and is asserted exactly, not
    // loosened to `toBeFalsy()`: no value landed, and in particular not 'done'.
    const row = await data.findOne('sysw', { where: { id } });
    expect(row, 'the record itself must exist — only the flow write is refused').toBeTruthy();
    expect(row?.stamp ?? null, 'a user-less run wrote to the record — the fail-open is back').toBeNull();
  }, 15000);

  it('the same flow still works normally when a real user made the write', async () => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();

    const objectql = kernel.getService('objectql') as any;
    const data = kernel.getService('data') as any;
    const automation = kernel.getService<AutomationEngine>('automation');

    await attachSqlite(objectql);
    objectql.registry.registerObject(objectDef('sysw2'), 'test', 'test');
    await objectql.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(objectql as never);
    automation.registerFlow('sysw2_stamp', stampFlow('sysw2_stamp', 'sysw2') as any);

    const created = await data.insert('sysw2', { status: 'new' }, { context: { userId: 'u_trigger' } });
    const id = Array.isArray(created) ? created[0]?.id : created?.id ?? created;
    await sleep(200);

    // The refusal is scoped to the user-less case — it must not break the
    // ordinary record-change flow, which is the overwhelming majority.
    const row = await data.findOne('sysw2', { where: { id } });
    expect(row?.stamp).toBe('done');
  }, 15000);
});

describe('record-change trigger — end-to-end (#1491)', () => {
  it('fires a record-after-create flow registered AFTER the trigger (engine.registerFlow path)', async () => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();

    const objectql = kernel.getService('objectql') as any;
    const data = kernel.getService('data') as any;
    const automation = kernel.getService<AutomationEngine>('automation');

    await attachSqlite(objectql);
    objectql.registry.registerObject(objectDef('wid'), 'test', 'test');
    await objectql.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(objectql as never);
    automation.registerFlow('stamp_flow', stampFlow('stamp_flow', 'wid') as any);

    // The flow bound to the trigger…
    expect((automation as any).getActiveTriggerBindings()).toContainEqual({
      flowName: 'stamp_flow',
      triggerType: 'record_change',
    });

    const created = await data.insert('wid', { status: 'new' }, { context: { userId: 'u_trigger' } });
    const id = Array.isArray(created) ? created[0]?.id : created?.id ?? created;
    await sleep(200);

    const row = await data.findOne('wid', { where: { id } });
    expect(row?.stamp).toBe('done');
  }, 15000);

  it('fires a flow PULLED FROM THE REGISTRY at automation.start(), bound when the trigger registers on kernel:ready (production ordering)', async () => {
    const flowDef = stampFlow('stamp_flow2', 'wid2');

    // Seeds the driver + object + flow into the registry in start(), which runs
    // before AutomationServicePlugin.start() pulls flows — the production
    // sequence (metadata seeds → automation pulls → trigger binds on
    // kernel:ready via re-activation of the already-registered flow).
    const seeder = {
      name: 'test.seeder',
      type: 'standard',
      version: '1.0.0',
      dependencies: ['com.objectstack.engine.objectql'],
      async init() {},
      async start(ctx: any) {
        const ql = ctx.getService('objectql');
        await attachSqlite(ql);
        ql.registry.registerObject(objectDef('wid2'), 'test', 'test');
        ql.registry.registerItem('flow', flowDef, 'name', 'test');
        await ql.syncSchemas();
        // A real `single` install's Default Organization: the system writes below
        // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
        await installDefaultOrganization(ql as never);
      },
    };

    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(seeder as any);
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();

    const data = kernel.getService('data') as any;
    const automation = kernel.getService<AutomationEngine>('automation');

    // The registry-pulled flow bound to the trigger after kernel:ready.
    expect((automation as any).getActiveTriggerBindings()).toContainEqual({
      flowName: 'stamp_flow2',
      triggerType: 'record_change',
    });

    const created = await data.insert('wid2', { status: 'new' }, { context: { userId: 'u_trigger' } });
    const id = Array.isArray(created) ? created[0]?.id : created?.id ?? created;
    await sleep(200);

    const row = await data.findOne('wid2', { where: { id } });
    expect(row?.stamp).toBe('done');
  }, 15000);

  it('a single record-after-write flow fires on BOTH create and update (#3427)', async () => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();

    const objectql = kernel.getService('objectql') as any;
    const data = kernel.getService('data') as any;
    const automation = kernel.getService<AutomationEngine>('automation');

    await attachSqlite(objectql);
    objectql.registry.registerObject(objectDef('wid3'), 'test', 'test');
    await objectql.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(objectql as never);
    automation.registerFlow('mirror_write', mirrorWriteFlow('mirror_write', 'wid3') as any);

    expect((automation as any).getActiveTriggerBindings()).toContainEqual({
      flowName: 'mirror_write',
      triggerType: 'record_change',
    });

    // Create — the afterInsert leg fires; the flow mirrors status → mirror.
    const created = await data.insert('wid3', { status: 'a' }, { context: { userId: 'u_trigger' } });
    const id = Array.isArray(created) ? created[0]?.id : created?.id ?? created;
    await sleep(200);
    expect((await data.findOne('wid3', { where: { id } }))?.mirror).toBe('a');

    // Update — the afterUpdate leg of the SAME flow fires; mirror re-syncs. (The
    // flow's own write-back does not loop: the re-entrancy guard suppresses it.)
    await data.update('wid3', { id, status: 'b' }, { context: { userId: 'u_trigger' } });
    await sleep(200);
    expect((await data.findOne('wid3', { where: { id } }))?.mirror).toBe('b');
  }, 15000);

  it('record-after-write start condition uses `previous == null` to discriminate create vs update (#3427)', async () => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();

    const objectql = kernel.getService('objectql') as any;
    const data = kernel.getService('data') as any;
    const automation = kernel.getService<AutomationEngine>('automation');

    await attachSqlite(objectql);
    objectql.registry.registerObject(objectDef('wid5'), 'test', 'test');
    await objectql.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(objectql as never);
    automation.registerFlow('urgent_alert', urgentAlertFlow('urgent_alert', 'wid5') as any);

    // Create leg — a brand-new URGENT record: `previous == null` makes the
    // condition true, so the flow fires on afterInsert (the create-discrimination
    // pattern the docs/showcase advertise).
    const urgent = await data.insert('wid5', { priority: 'urgent' }, { context: { userId: 'u_trigger' } });
    const urgentId = Array.isArray(urgent) ? urgent[0]?.id : urgent?.id ?? urgent;
    await sleep(200);
    expect((await data.findOne('wid5', { where: { id: urgentId } }))?.alerted).toBe('yes');

    // Create leg — a NON-urgent record: the condition is false, no fire.
    const low = await data.insert('wid5', { priority: 'low' }, { context: { userId: 'u_trigger' } });
    const lowId = Array.isArray(low) ? low[0]?.id : low?.id ?? low;
    await sleep(200);
    expect((await data.findOne('wid5', { where: { id: lowId } }))?.alerted).toBeFalsy();

    // Update leg — escalate that low record to urgent: `previous.priority` was
    // 'low', so the transition guard fires the flow on afterUpdate.
    await data.update('wid5', { id: lowId, priority: 'urgent' }, { context: { userId: 'u_trigger' } });
    await sleep(200);
    expect((await data.findOne('wid5', { where: { id: lowId } }))?.alerted).toBe('yes');
  }, 15000);

  /**
   * #4953 (services half) — a REAL-engine (SqlDriver) measurement of the
   * `record-before-*` seam. `record-before-write` dispatches on `beforeUpdate`
   * BEFORE the driver has anything to echo back (`ctx.result` is unset), so
   * `hydrateComputedFields` never runs either — this leg is entirely on
   * `buildContext`'s own prior-row fold + `materializeDeclaredFields` to be
   * total, with no assist from the after-row merge #1872 fixed.
   */
  it('a record-before-write start condition sees an UNTOUCHED declared field\'s real value, and a NEVER-SET one as null — not a fault (#4953)', async () => {
    // `{ logger: { level: 'silent' } }` — the only spelling
    // `ObjectKernelConfig` declares (`packages/core/src/kernel.ts`), and now
    // the uniform spelling in this file. This note used to contrast against a
    // sibling `{ logLevel: 'silent' }`; that spelling is gone from the repo.
    // It was an untyped excess property `tsc` never caught on this
    // test-excluded package (a frozen `check:type-check-debt` TEST_DEBT site)
    // and, measurably, did NOTHING — `createLogger(config.logger)` never read
    // it, so every `it` that carried it logged at the default level despite
    // the option.
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();

    // Typed via the slot's contract (`check:slot-lookup` ratchet, #4251) —
    // see the `TestObjectQLEngine` doc comment at the top of this file for
    // why it is `IObjectQLEngine` PLUS the two concrete-engine members the
    // published contract omits, rather than `as any`.
    const objectql = kernel.getService<TestObjectQLEngine>('objectql');
    const data = kernel.getService<IDataEngine>('data');
    const automation = kernel.getService<AutomationEngine>('automation');

    await attachSqlite(objectql);
    objectql.registry.registerObject(beforeHookObjectDef('bfw'), 'test', 'test');
    objectql.registry.registerObject(
      { name: 'bfw_audit', label: 'bfw audit', fields: { seen_tag: { name: 'seen_tag', label: 'T', type: 'text' } } },
      'test', 'test',
    );
    await objectql.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(objectql as never);

    automation.registerFlow('before_write_probe', {
      name: 'before_write_probe', label: 'Before-update probe', type: 'record_change',
      nodes: [
        {
          id: 'start', type: 'start', label: 'Start',
          // `record-before-update` ONLY (not `-write`, which would also bind
          // `beforeInsert` — the insert leg would trivially satisfy this same
          // condition too and double the audit count, muddying the measurement).
          config: {
            objectName: 'bfw', triggerType: 'record-before-update',
            // `tag` is NOT in THIS write's payload (only `note` is written) —
            // BEFORE the fix this read a record with no `tag` key and
            // FAULTED. `nickname` is declared but never given a value
            // ANYWHERE (not on insert, not on this update): a materialized
            // `null`, not a fabrication.
            condition: "record.tag != null && record.nickname == null",
          },
        },
        {
          id: 'log', type: 'create_record', label: 'Log',
          // A CEL value envelope — the `{…}` template dialect is retired from
          // value slots (#19939).
          config: { objectName: 'bfw_audit', fields: { seen_tag: { dialect: 'cel', source: 'record.tag' } } },
        },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'log' }, { id: 'e2', source: 'log', target: 'end' }],
    } as any);

    const created = await data.insert('bfw', { tag: 'keep', note: 'x' }, { context: { userId: 'u_trigger' } });
    const id = Array.isArray(created) ? created[0]?.id : created?.id ?? created;
    await sleep(200);

    // Update touches ONLY `note` — `tag` never appears in this write's payload.
    await data.update('bfw', { id, note: 'y' }, { context: { userId: 'u_trigger' } });
    await sleep(200);

    const audit: any[] = await data.find('bfw_audit', {});
    expect(audit).toHaveLength(1);
    // The condition read `record.tag`'s REAL persisted value ('keep', folded
    // from the prior row) — not a fabricated null, and not a fault.
    expect(audit[0]?.seen_tag).toBe('keep');
  }, 15000);
});

/**
 * #8482 — the hydration schema gate's "measured on a real engine" claim,
 * actually measured on a real engine.
 *
 * `objectHasFormulaField` (record-change-trigger.ts) used to gate on a
 * `getObjectConfig` method the concrete ObjectQL engine never implemented, so
 * on every real deployment the gate always took its `true` fallback and
 * `hydrateComputedFields` re-read via `findOne` on EVERY afterInsert /
 * afterUpdate dispatch — even for objects declaring no `formula` field, where
 * the re-read (per the code's own doc comment) adds nothing. The trigger's
 * OWN unit tests (`record-change-trigger.test.ts`, "computed-field hydration
 * guards") only ever proved the gate against a HAND-ATTACHED mock
 * (`Object.assign(engine, { getObjectConfig })`) — a true statement about the
 * trigger's own logic that said nothing about the real engine, which is
 * exactly how a gate that never engaged in production kept a green suite.
 *
 * This block re-proves the (now `getObject`-based) gate against the REAL
 * ObjectQL engine, wired the exact way production is (this file's own
 * kernel-boot harness: ObjectQLPlugin + AutomationServicePlugin +
 * RecordChangeTriggerPlugin + `@objectstack/driver-sql` on better-sqlite3
 * `:memory:`), by spying on the engine's PUBLIC `findOne` — the same method
 * `RecordChangeDataEngine.findOne` structurally types, and the ONLY thing the
 * hydration re-read calls. The engine's own by-id-update prior-row fetch
 * (`engine.ts` `update()`) reads through `driver.findOne` directly, never the
 * public engine method, so this spy counts exactly the trigger's hydration
 * re-reads and nothing else — confirmed by the "no formula field" case below
 * asserting a hard zero, not just "fewer than before".
 *
 * Each `it` targets a DIFFERENT write than the flow's own effect (an audit
 * object, not the triggering object) so the flow's own write-back can never
 * re-fire itself — the self-trigger re-entrancy guard the `record-after-write`
 * tests above exercise is deliberately not in play here, so the only variable
 * under test is the schema gate.
 */
describe('hydration schema gate — real ObjectQL engine findOne count (#8482)', () => {
  const plainObjectDef = (name: string) => ({
    name,
    label: name,
    fields: {
      status: { name: 'status', label: 'Status', type: 'text' as const },
    },
  });

  const formulaObjectDef = (name: string) => ({
    name,
    label: name,
    fields: {
      status: { name: 'status', label: 'Status', type: 'text' as const },
      full_name: {
        name: 'full_name',
        label: 'Full Name',
        type: 'formula' as const,
        expression: { dialect: 'cel', source: "'computed'" },
      },
    },
  });

  const auditObjectDef = (name: string) => ({
    name,
    label: name,
    fields: {
      note: { name: 'note', label: 'Note', type: 'text' as const },
    },
  });

  /** A `record-after-update` flow whose own write targets a DIFFERENT object
   *  (an audit log) — proof the flow actually fired lives in the audit
   *  table, not in the triggering object, so nothing here can self-fire. */
  function afterUpdateAuditFlow(name: string, object: string, auditObject: string) {
    return {
      name,
      label: name,
      type: 'record_change',
      nodes: [
        { id: 'start', type: 'start', label: 'Start', config: { objectName: object, triggerType: 'record-after-update' } },
        { id: 'log', type: 'create_record', label: 'Log', config: { objectName: auditObject, fields: { note: 'seen' } } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'log' },
        { id: 'e2', source: 'log', target: 'end' },
      ],
    };
  }

  it('does NOT re-read via findOne on update for an object with no formula field', async () => {
    // `{ logger: { level: 'silent' } }` — the spelling `ObjectKernelConfig`
    // actually reads; see the doc comment on the #4953 test above. The
    // sibling `{ logLevel: 'silent' }` this note used to contrast against no
    // longer exists in this file.
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();

    const objectql = kernel.getService<TestObjectQLEngine>('objectql');
    const data = kernel.getService<IDataEngine>('data');
    const automation = kernel.getService<AutomationEngine>('automation');

    await attachSqlite(objectql);
    objectql.registry.registerObject(plainObjectDef('gate_plain'), 'test', 'test');
    objectql.registry.registerObject(auditObjectDef('gate_plain_audit'), 'test', 'test');
    await objectql.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(objectql as never);
    automation.registerFlow(
      'gate_plain_audit_flow',
      afterUpdateAuditFlow('gate_plain_audit_flow', 'gate_plain', 'gate_plain_audit') as any,
    );

    const created = await data.insert('gate_plain', { status: 'new' }, { context: { userId: 'u_trigger' } });
    const id = Array.isArray(created) ? created[0]?.id : (created as any)?.id ?? created;
    await sleep(200);

    const findOneSpy = vi.spyOn(objectql, 'findOne');
    await data.update('gate_plain', { id, status: 'done' }, { context: { userId: 'u_trigger' } });
    await sleep(200);

    // Proof the flow actually dispatched (the gate skipped the RE-READ, not
    // the trigger itself).
    const audit: any[] = await data.find('gate_plain_audit', {});
    expect(audit).toHaveLength(1);

    expect(findOneSpy).not.toHaveBeenCalled();
  }, 15000);

  it('DOES re-read via findOne on update for an object that declares a formula field', async () => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();

    const objectql = kernel.getService<TestObjectQLEngine>('objectql');
    const data = kernel.getService<IDataEngine>('data');
    const automation = kernel.getService<AutomationEngine>('automation');

    await attachSqlite(objectql);
    objectql.registry.registerObject(formulaObjectDef('gate_calc'), 'test', 'test');
    objectql.registry.registerObject(auditObjectDef('gate_calc_audit'), 'test', 'test');
    await objectql.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(objectql as never);
    automation.registerFlow(
      'gate_calc_audit_flow',
      afterUpdateAuditFlow('gate_calc_audit_flow', 'gate_calc', 'gate_calc_audit') as any,
    );

    const created = await data.insert('gate_calc', { status: 'new' }, { context: { userId: 'u_trigger' } });
    const id = Array.isArray(created) ? created[0]?.id : (created as any)?.id ?? created;
    await sleep(200);

    const findOneSpy = vi.spyOn(objectql, 'findOne');
    await data.update('gate_calc', { id, status: 'done' }, { context: { userId: 'u_trigger' } });
    await sleep(200);

    const audit: any[] = await data.find('gate_calc_audit', {});
    expect(audit).toHaveLength(1);

    expect(findOneSpy).toHaveBeenCalledTimes(1);
    expect(findOneSpy).toHaveBeenCalledWith('gate_calc', expect.objectContaining({ where: { id } }));
  }, 15000);
});

/**
 * [#28117] A record-change flow bound to an object of a DISABLED package does
 * not fire while the package is disabled, and fires again once it is enabled.
 *
 * "Disabled" has one meaning (hidden + refused on the data plane + data kept),
 * and the data plane's refusal stops only the writes that come through it. A
 * write made IN-PROCESS — an app hook's `ctx.api.object(...)`, another flow's
 * data node, a service — reaches the engine directly, and the engine fires the
 * object's lifecycle hooks whatever the package's state. Measured on the base
 * tree with this rig: the flow below stamped `done` on a record of the
 * disabled package's object. The trigger now asks the registry whether the
 * written object's OWNING package is disabled (`isObjectPackageDisabled`, the
 * question the data plane's refusal asks) before it dispatches; the write
 * itself is untouched, so the data is kept.
 */
describe('[#28117] record-change flows on an object of a disabled package', () => {
  const PKG = 'com.qa.trigger.module';
  const OTHER_PKG = 'com.qa.trigger.app';

  /** The registry's package-lifecycle members this block drives — public on the concrete registry, outside the slot's contract. */
  type PackageLifecycleRegistry = {
    installPackage(manifest: Record<string, unknown>, source: 'code'): unknown;
    disablePackage(id: string): unknown;
    enablePackage(id: string): unknown;
  };

  async function boot() {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();

    const objectql = kernel.getService<TestObjectQLEngine>('objectql');
    const data = kernel.getService<IDataEngine>('data');
    const automation = kernel.getService<AutomationEngine>('automation');
    const lifecycle = objectql.registry as unknown as PackageLifecycleRegistry;

    await attachSqlite(objectql);
    lifecycle.installPackage({ id: PKG, name: PKG, version: '1.0.0', type: 'module', namespace: 'qdm' }, 'code');
    lifecycle.installPackage({ id: OTHER_PKG, name: OTHER_PKG, version: '1.0.0', type: 'app', namespace: 'qda' }, 'code');
    objectql.registry.registerObject(objectDef('qdm_order'), PKG, 'qdm');
    objectql.registry.registerObject(objectDef('qda_account'), OTHER_PKG, 'qda');
    await objectql.syncSchemas();
    await installDefaultOrganization(objectql as never);
    automation.registerFlow('qdm_order_stamp', stampFlow('qdm_order_stamp', 'qdm_order') as any);
    automation.registerFlow('qda_account_stamp', stampFlow('qda_account_stamp', 'qda_account') as any);

    /** Insert one record of `object` in-process, as a user, and read back its `stamp` once the flow had time to run. */
    const stampAfterInsert = async (object: string): Promise<unknown> => {
      const created: any = await data.insert(object, { status: 'new' }, { context: { userId: 'u_trigger' } });
      const id = Array.isArray(created) ? created[0]?.id : created?.id ?? created;
      await sleep(200);
      const row: any = await data.findOne(object, { where: { id } });
      expect(row, 'the record itself is written: only the flow dispatch is withheld').toBeTruthy();
      return row?.stamp ?? null;
    };
    return { kernel, lifecycle, stampAfterInsert };
  }

  it('fires while the package is enabled (the control)', async () => {
    const { stampAfterInsert } = await boot();
    expect(await stampAfterInsert('qdm_order')).toBe('done');
  }, 15000);

  it('does not fire while the package is disabled, and fires again once it is re-enabled', async () => {
    const { lifecycle, stampAfterInsert } = await boot();
    expect(lifecycle.disablePackage(PKG), 'precondition: disabled').toBeTruthy();
    expect(await stampAfterInsert('qdm_order'), 'a flow on a disabled package\'s object fired').toBeNull();
    // Another package's object, written in the same disabled window: its flow still fires.
    expect(await stampAfterInsert('qda_account')).toBe('done');

    expect(lifecycle.enablePackage(PKG), 'precondition: enabled').toBeTruthy();
    expect(await stampAfterInsert('qdm_order')).toBe('done');
  }, 15000);
});

/**
 * [#28251] A record-triggered flow's `save_notice` node sets the triggering
 * write's notice — the hook face `ctx.notice` the engine binds from the write's
 * own `onNotice` listener, handed to the run as `AutomationContext.saveNotice`.
 * Asserted on that listener, the one `metadata-protocol` answers as `notice`.
 */
describe('[#28251] a save_notice node tells the person who made the triggering write', () => {
  const noticeFlow = (name: string, object: string) => ({
    name,
    label: name,
    type: 'record_change',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: object, triggerType: 'record-after-write' } },
      { id: 'tell', type: 'save_notice', label: 'Tell', config: { message: 'Sent {{ record.status }} for approval' } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'tell' },
      { id: 'e2', source: 'tell', target: 'end' },
    ],
  });

  it('answers the create and the update that fired the run, and a run with no write refuses the node by name', async () => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();
    const objectql = kernel.getService<TestObjectQLEngine>('objectql');
    const automation = kernel.getService<AutomationEngine>('automation');
    await attachSqlite(objectql);
    objectql.registry.registerObject(objectDef('snw'), 'test', 'test');
    await objectql.syncSchemas();
    await installDefaultOrganization(objectql as never);
    automation.registerFlow('snw_tell', noticeFlow('snw_tell', 'snw') as any);

    const heard: unknown[] = [];
    const onNotice = (message: unknown) => { heard.push(message); };
    const created: any = await objectql.insert('snw', { status: 'quote' }, { context: { userId: 'u_trigger' }, onNotice });
    expect(heard).toEqual(['Sent quote for approval']);

    heard.length = 0;
    await objectql.update('snw', { status: 'order' }, { where: { id: created.id }, context: { userId: 'u_trigger' }, onNotice });
    expect(heard).toEqual(['Sent order for approval']);

    // The same flow run directly: no write waits on it, so the node refuses.
    const direct: any = await automation.execute('snw_tell', { record: { status: 'x' } } as any);
    expect(direct.success).toBe(false);
    expect(String(direct.error)).toContain("save_notice 'tell': this run holds no record write to answer");
  }, 15000);

  it('closes the channel once the write has answered, so a leg that outlives the write cannot set a notice', async () => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();
    const objectql = kernel.getService<TestObjectQLEngine>('objectql');
    const automation = kernel.getService<AutomationEngine>('automation');
    await attachSqlite(objectql);
    objectql.registry.registerObject(objectDef('snx'), 'test', 'test');
    await objectql.syncSchemas();
    await installDefaultOrganization(objectql as never);
    // A node that keeps the run's channel past the run — what a leg held in
    // memory across a suspension would hold when it resumes.
    let kept: { set(message: string): void } | undefined;
    automation.registerNodeExecutor({
      type: 'probe_keep_channel',
      async execute(_node: unknown, _variables: unknown, context: any) {
        kept = context?.saveNotice;
        return { success: true };
      },
    } as any);
    automation.registerFlow('snx_keep', {
      name: 'snx_keep', label: 'snx_keep', type: 'record_change',
      nodes: [
        { id: 'start', type: 'start', label: 'Start', config: { objectName: 'snx', triggerType: 'record-after-write' } },
        { id: 'keep', type: 'probe_keep_channel', label: 'Keep' },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'keep' },
        { id: 'e2', source: 'keep', target: 'end' },
      ],
    } as any);

    const heard: unknown[] = [];
    await objectql.insert('snx', { status: 'quote' }, { context: { userId: 'u_trigger' }, onNotice: (m: unknown) => { heard.push(m); } });

    expect(typeof kept?.set).toBe('function');
    expect(() => kept!.set('too late')).toThrow(/the write that started this run has already answered/);
    expect(heard).toEqual([]);
  }, 15000);
});

/**
 * A record-change run never carries the system-start mark
 * (`AutomationContext.startedBySystem`), whatever wrote the record. So a
 * record-change run that names no user — the system principal's own write, a
 * public form's submission, an elevated cascade of a guest's write, a flow
 * run's own write — holds no capability where a child's `requiredPermissions`
 * asks and starts no child that runs as the system. A write that names a user
 * is judged as that user, elevated or not. The flow that the write triggers is
 * not judged by that rule: declared `runAs: 'system'`, it runs its own
 * elevated steps. Driven through the real kernel, so every hop is the
 * production one: the write's context, objectql's hook session, the
 * record-change trigger's run context, and the engine's subflow step.
 */
describe('a record-change run carries no system mark, so it starts a gated or elevated child only for a user', () => {
  const CAP = 'rco_approve_payouts';
  const HOLDER = 'u_rco_holder';

  /**
   * A child flow: `gated` names a capability (and runs as the user);
   * `elevated` runs as the system and names none.
   */
  function childFlow(name: string, kind: 'gated' | 'elevated') {
    return {
      name,
      label: name,
      type: 'autolaunched',
      runAs: kind === 'elevated' ? 'system' : 'user',
      ...(kind === 'gated' ? { requiredPermissions: [CAP] } : {}),
      nodes: [
        { id: 'start', type: 'start', label: 'Start', config: {} },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'end' }],
    };
  }

  /** A record-change flow on `object` that starts `child` from a subflow step. */
  function onCreateCalls(name: string, object: string, child: string) {
    return {
      name,
      label: name,
      type: 'record_change',
      runAs: 'system',
      nodes: [
        { id: 'start', type: 'start', label: 'Start', config: { objectName: object, triggerType: 'record-after-create' } },
        { id: 'call', type: 'subflow', label: 'Call', config: { flowName: child } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'call' },
        { id: 'e2', source: 'call', target: 'end' },
      ],
    };
  }

  /** A flow that runs as the system and creates one row of `object`. */
  function writerFlow(name: string, object: string, extra: Record<string, unknown> = {}) {
    return {
      name,
      label: name,
      type: 'autolaunched',
      runAs: 'system',
      ...extra,
      nodes: [
        { id: 'start', type: 'start', label: 'Start', config: {} },
        { id: 'mk', type: 'create_record', label: 'Create', config: { objectName: object, fields: { status: 'new' } } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'mk' },
        { id: 'e2', source: 'mk', target: 'end' },
      ],
    };
  }

  async function boot(object: string, kind: 'gated' | 'elevated') {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();

    const objectql = kernel.getService<TestObjectQLEngine>('objectql');
    const data = kernel.getService<IDataEngine>('data');
    const automation = kernel.getService<AutomationEngine>('automation');

    await attachSqlite(objectql);
    objectql.registry.registerObject(objectDef(object), 'test', 'test');
    await objectql.syncSchemas();
    await installDefaultOrganization(objectql as never);
    // The member holding the child's capability, as the grants resolver run
    // setup and the step read it answers.
    automation.setUserGrantsResolver(async (userId: string) => ({
      positions: [],
      permissions: [],
      systemPermissions: userId === HOLDER ? [CAP] : [],
    }));

    const child = `${object}_child`;
    const onCreate = `${object}_on_create`;
    automation.registerFlow(child, childFlow(child, kind) as any);
    automation.registerFlow(onCreate, onCreateCalls(onCreate, object, child) as any);
    automation.registerFlow(`${object}_writer`, writerFlow(`${object}_writer`, object) as any);
    const execute = vi.spyOn(automation, 'execute');
    const starts = (flow: string) => execute.mock.calls.filter(([name]) => name === flow).length;
    /** The run context the record-change flow was started with, once. */
    const recordChangeRunContext = () => {
      const calls = execute.mock.calls.filter(([name]) => name === onCreate);
      expect(calls).toHaveLength(1);
      return calls[0][1] as Record<string, unknown>;
    };
    /** Write one row as `context`, and answer how many times the record-change flow and its child started. */
    const write = async (context: Record<string, unknown>) => {
      await data.insert(object, { status: 'new' }, { context } as never);
      await sleep(200);
      return { fired: starts(onCreate), childStarted: starts(child) };
    };
    return { automation, child, starts, write, recordChangeRunContext, objectql, data, execute };
  }

  /** The context the public form door hands the engine for a visitor's submission. */
  const PUBLIC_FORM_SUBMISSION = (object: string) => ({
    publicFormGrant: { object },
    permissions: ['guest_portal'],
    anonymous: true,
    principalKind: 'guest',
  });

  it('a public form submission does not start a gated child', async () => {
    const { write } = await boot('rco_form_gated', 'gated');
    expect(await write(PUBLIC_FORM_SUBMISSION('rco_form_gated'))).toEqual({ fired: 1, childStarted: 0 });
  }, 15000);

  it('a signed-in member who holds the capability starts the gated child', async () => {
    const { write } = await boot('rco_member_gated', 'gated');
    expect(await write({ userId: HOLDER })).toEqual({ fired: 1, childStarted: 1 });
  }, 15000);

  it("a record-change run started by the system principal's own write carries no system mark and starts no gated child", async () => {
    const { write, recordChangeRunContext } = await boot('rco_system_gated', 'gated');
    expect(await write({ isSystem: true, positions: [], permissions: [] })).toEqual({ fired: 1, childStarted: 0 });
    expect(recordChangeRunContext().startedBySystem).toBeUndefined();
  }, 15000);

  it('a bare system write with no user starts an unmarked record-change run whose gated child is refused', async () => {
    const { write, recordChangeRunContext } = await boot('rco_bare_system_gated', 'gated');
    expect(await write({ isSystem: true })).toEqual({ fired: 1, childStarted: 0 });
    expect(recordChangeRunContext().startedBySystem).toBeUndefined();
  }, 15000);

  it('a bare system write with no user starts an unmarked record-change run whose elevated child is refused', async () => {
    const { write, recordChangeRunContext } = await boot('rco_bare_system_elevated', 'elevated');
    expect(await write({ isSystem: true })).toEqual({ fired: 1, childStarted: 0 });
    expect(recordChangeRunContext().startedBySystem).toBeUndefined();
  }, 15000);

  it('a record-change flow declared runAs system runs its own elevated steps for a write that names no user', async () => {
    const { automation, objectql, data, execute } = await boot('rco_top_elevated', 'elevated');
    // A second object the record-change flow writes to, as the system.
    objectql.registry.registerObject(objectDef('rco_top_elevated_out'), 'test', 'test');
    await objectql.syncSchemas();
    const writes = 'rco_top_elevated_writes';
    automation.registerFlow(writes, {
      ...writerFlow(writes, 'rco_top_elevated_out', { type: 'record_change' }),
      nodes: [
        { id: 'start', type: 'start', label: 'Start', config: { objectName: 'rco_top_elevated', triggerType: 'record-after-create' } },
        { id: 'mk', type: 'create_record', label: 'Create', config: { objectName: 'rco_top_elevated_out', fields: { status: 'new' } } },
        { id: 'end', type: 'end', label: 'End' },
      ],
    } as any);
    await data.insert('rco_top_elevated', { status: 'new' }, { context: { isSystem: true } } as never);
    await sleep(200);
    const index = execute.mock.calls.findIndex(([name]) => name === writes);
    expect(index).toBeGreaterThanOrEqual(0);
    const run = await execute.mock.results[index].value;
    expect(run, JSON.stringify(run)).toMatchObject({ success: true });
    expect(await data.find('rco_top_elevated_out', {})).toHaveLength(1);
  }, 15000);

  it("an elevated cascade of a guest's write does not start a gated child", async () => {
    const { write } = await boot('rco_guest_cascade', 'gated');
    // A hook that elevates its caller's context spreads the guest's into it.
    expect(await write({ ...PUBLIC_FORM_SUBMISSION('rco_guest_cascade'), isSystem: true })).toEqual({ fired: 1, childStarted: 0 });
  }, 15000);

  it('a user without the capability whose write passes through an elevated action body is judged as that user', async () => {
    const { write } = await boot('rco_low_elevated', 'gated');
    expect(await write({ userId: 'u_rco_low', isSystem: true })).toEqual({ fired: 1, childStarted: 0 });
  }, 15000);

  it("a flow run's own write does not start a gated child, even when the run was a system start", async () => {
    const { automation, child, starts } = await boot('rco_flow_hop', 'gated');
    const run = await automation.execute('rco_flow_hop_writer', { startedBySystem: true } as any);
    expect(run, JSON.stringify(run)).toMatchObject({ success: true });
    await sleep(200);
    expect(starts('rco_flow_hop_on_create')).toBe(1);
    expect(starts(child)).toBe(0);
  }, 15000);

  it('a public form submission does not start a child that runs as the system', async () => {
    const { write } = await boot('rco_form_elevated', 'elevated');
    expect(await write(PUBLIC_FORM_SUBMISSION('rco_form_elevated'))).toEqual({ fired: 1, childStarted: 0 });
  }, 15000);

  it('a signed-in member starts a child that runs as the system', async () => {
    const { write } = await boot('rco_member_elevated', 'elevated');
    expect(await write({ userId: 'u_rco_member' })).toEqual({ fired: 1, childStarted: 1 });
  }, 15000);
});

/**
 * [ADR-0138] A record-change run keeps the guest origin of the write that
 * fired it.
 *
 * Each rule is read off the data context a `runAs: 'system'` flow's own data
 * step hands the engine, where the engine receives it:
 *
 *  - a write the guest made carries its origin into the run: the run's data
 *    steps run elevated, for the guest (`principalKind: 'guest'`, no user, no
 *    run-caller mark), with the guest's organization facts the write carried —
 *    the context the organization wall judges as the guest entry, as it judges
 *    the guest's elevated hook under the same write. Both faces of the guest's
 *    write: a public form submission's own write (its execution context names
 *    the guest; it has no hook session) and a write through an anonymous door
 *    (its hook session names the guest);
 *  - the run shows its guest origin on its record: the run history's trigger
 *    block, and the stored run row;
 *  - the origin is kept through a pause and the resume after it;
 *  - controls: a member's write starts a run for that member, a system write
 *    starts one for no caller, neither shows an origin; and the `runAs:
 *    'system'` flow still runs its own elevated steps for a guest's write.
 *
 * The organization wall's judgement of that context is pinned in
 * service-automation (`run-guest-origin-organization-wall.integration.test.ts`).
 */
describe('a record-change run keeps the guest origin of the write that fired it', () => {
  const REQUEST = 'gor_request';
  const PAUSING = 'gor_pausing';
  const LEDGER = 'gor_ledger';
  const ON_CREATE = 'gor_request_created';
  const ON_CREATE_PAUSING = 'gor_pausing_created';
  /** A record a decided run writes after its decision, and the flow that write fires. */
  const DECIDED = 'gor_decided';
  const CASCADE = 'gor_cascade';
  const ON_CREATE_DECIDED = 'gor_decided_created';
  const ON_CASCADE = 'gor_cascade_created';
  /** The same decision, on a flow declared `runAs: 'user'`: its decided segment runs as its decider. */
  const DECIDED_AS_USER = 'gor_decided_as_user';
  const ON_CREATE_DECIDED_AS_USER = 'gor_decided_as_user_created';

  /** The approval node's stand-in: a pause only its owning service may continue. */
  const GATED = defineActionDescriptor({
    type: 'gor_decision_gate', version: '1.0.0', name: 'Decision Gate',
    supportsPause: true, resumeAuthority: 'service',
  });
  /** What `ApprovalService.decide` hands the engine for a human decision. */
  const decidedBy = (resumedBy: string): ResumeSignal => ({
    branchLabel: 'approve',
    output: { decision: 'approve' },
    resumedBy,
    [RESUME_AUTHORITY_SERVICE]: true,
  });

  /** The execution context the public form door hands the engine for its own write (`form-routes.ts`). */
  const FORM_DOOR_CONTEXT = {
    publicFormGrant: { object: REQUEST },
    permissions: ['guest_portal'],
    anonymous: true,
    principalKind: 'guest',
  } as const;

  /** The guest envelope an anonymous door serves (`assembleExecutionContextOrGuest`), with a derived organization. */
  const ANONYMOUS_DOOR_CONTEXT = {
    isSystem: false,
    principalKind: 'guest',
    positions: ['guest'],
    permissions: [],
    tenantId: DEFAULT_ORGANIZATION_ID,
    accessible_org_ids: [],
  } as const;

  const text = (name: string) => ({ name, label: name, type: 'text' as const });

  /** start (record-after-create) → [wait] → create_record(ledger) → end, declared `runAs: 'system'`. */
  function ledgerFlow(name: string, object: string, pause: boolean) {
    const nodes: Array<Record<string, unknown>> = [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: object, triggerType: 'record-after-create' } },
      ...(pause ? [{ id: 'hold', type: 'wait', label: 'Hold', waitEventConfig: { eventType: 'signal', signalName: 'released' } }] : []),
      {
        id: 'write',
        type: 'create_record',
        label: 'Ledger',
        config: { objectName: LEDGER, fields: { name, record_id: { dialect: 'cel', source: 'record.id' } } },
      },
      { id: 'end', type: 'end', label: 'End' },
    ];
    const order = nodes.map((n) => n.id as string);
    return {
      name,
      label: name,
      type: 'autolaunched',
      status: 'active',
      runAs: 'system',
      nodes,
      edges: order.slice(1).map((target, i) => ({ id: `e${i}`, source: order[i], target })),
    };
  }

  /**
   * start (record-after-create on `DECIDED`) → decision → create_record(`CASCADE`, subject = the
   * record's id) → end, declared `runAs: 'system'`; and start (record-after-create on `CASCADE`) →
   * create_record(ledger, record_id = the subject) → end, declared `runAs: 'system'`; and the
   * first chain again on `DECIDED_AS_USER`, declared `runAs: 'user'`.
   */
  function decidedFlows() {
    const chain = (name: string, object: string, nodes: Array<Record<string, unknown>>, runAs: 'system' | 'user' = 'system') => {
      const all = [
        { id: 'start', type: 'start', label: 'Start', config: { objectName: object, triggerType: 'record-after-create' } },
        ...nodes,
        { id: 'end', type: 'end', label: 'End' },
      ];
      return {
        name, label: name, type: 'autolaunched', status: 'active', runAs, nodes: all,
        edges: all.slice(1).map((n, i) => ({ id: `e${i}`, source: all[i].id as string, target: n.id as string })),
      };
    };
    return [
      chain(ON_CREATE_DECIDED, DECIDED, [
        { id: 'gate', type: 'gor_decision_gate', label: 'Review' },
        { id: 'write', type: 'create_record', label: 'Cascade', config: { objectName: CASCADE, fields: { subject: { dialect: 'cel', source: 'record.id' } } } },
      ]),
      chain(ON_CREATE_DECIDED_AS_USER, DECIDED_AS_USER, [
        { id: 'gate', type: 'gor_decision_gate', label: 'Review' },
        { id: 'write', type: 'create_record', label: 'Cascade', config: { objectName: CASCADE, fields: { subject: { dialect: 'cel', source: 'record.id' } } } },
      ], 'user'),
      chain(ON_CASCADE, CASCADE, [
        { id: 'write', type: 'create_record', label: 'Ledger', config: { objectName: LEDGER, fields: { name: ON_CASCADE, record_id: { dialect: 'cel', source: 'record.subject' } } } },
      ]),
    ];
  }

  /** A kernel with both flows bound, and the context each ledger insert of a flow's data step was handed. */
  async function boot() {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();
    const ql = kernel.getService<TestObjectQLEngine>('objectql');
    const automation = kernel.getService<AutomationEngine>('automation');

    await attachSqlite(ql);
    ql.registry.registerObject({ name: REQUEST, label: 'Request', fields: { subject: text('subject') } }, 'test', 'test');
    ql.registry.registerObject({ name: PAUSING, label: 'Pausing', fields: { subject: text('subject') } }, 'test', 'test');
    ql.registry.registerObject({ name: LEDGER, label: 'Ledger', fields: { name: text('name'), record_id: text('record_id') } }, 'test', 'test');
    ql.registry.registerObject({ name: DECIDED, label: 'Decided', fields: { subject: text('subject') } }, 'test', 'test');
    ql.registry.registerObject({ name: DECIDED_AS_USER, label: 'Decided as user', fields: { subject: text('subject') } }, 'test', 'test');
    ql.registry.registerObject({ name: CASCADE, label: 'Cascade', fields: { subject: text('subject') } }, 'test', 'test');
    await ql.syncSchemas();
    await installDefaultOrganization(ql as never);
    automation.registerNodeExecutor({ type: 'gor_decision_gate', descriptor: GATED, async execute() { return { success: true, suspend: true }; } } as any);

    // The engine's own extension seam, innermost: the context each ledger
    // insert was handed — the flow's data step's, as the security middleware
    // and the organization wall receive it.
    const ledgerWrites: Array<{ recordId: unknown; context: Record<string, unknown> }> = [];
    ql.registerMiddleware(
      async (op: any, next: () => Promise<void>) => {
        if (op.operation === 'insert') {
          const row = (Array.isArray(op.data) ? op.data[0] : op.data) ?? {};
          ledgerWrites.push({ recordId: row.record_id, context: op.context ?? {} });
        }
        await next();
      },
      { object: LEDGER },
    );
    automation.registerFlow(ON_CREATE, ledgerFlow(ON_CREATE, REQUEST, false) as any);
    automation.registerFlow(ON_CREATE_PAUSING, ledgerFlow(ON_CREATE_PAUSING, PAUSING, true) as any);
    for (const flow of decidedFlows()) automation.registerFlow(flow.name, flow as any);

    /** Write one row of `object` under `context`; the id the write stored. */
    const write = async (object: string, context: Record<string, unknown>): Promise<string> => {
      const created = await ql.insert(object, { subject: 'one' }, { context });
      return String(Array.isArray(created) ? created[0]?.id : created?.id ?? created);
    };
    const writesFor = (recordId: string) => ledgerWrites.filter((w) => w.recordId === recordId);
    const runsFor = async (flow: string, recordId: string) =>
      (await automation.listRuns(flow)).filter((r: any) => r.trigger?.recordId === recordId) as any[];
    const runRows = (where: Record<string, unknown>) => ql.find('sys_automation_run', { where, context: { isSystem: true } }) as Promise<any[]>;
    return { ql, automation, write, writesFor, runsFor, runRows };
  }

  it("a public form submission's write starts a run whose elevated step runs for the guest", async () => {
    const { write, writesFor } = await boot();
    const id = await write(REQUEST, { ...FORM_DOOR_CONTEXT });

    const [seen] = writesFor(id);
    expect(seen, "the flow's data step reached the engine").toBeDefined();
    expect(seen.context.isSystem).toBe(true);
    expect(seen.context.principalKind).toBe('guest');
    expect(seen.context.userId).toBeUndefined();
    // No run-caller mark: the guest is the run's caller, so the organization wall judges it.
    expect(runCallerOf(seen.context)).toBeUndefined();
  }, 15000);

  it("a write through an anonymous door starts a run that runs for the guest, with the guest's organization facts", async () => {
    const { write, writesFor } = await boot();
    const id = await write(REQUEST, { ...ANONYMOUS_DOOR_CONTEXT });

    const [seen] = writesFor(id);
    expect(seen).toBeDefined();
    expect(seen.context).toMatchObject({
      isSystem: true,
      principalKind: 'guest',
      tenantId: DEFAULT_ORGANIZATION_ID,
      accessible_org_ids: [],
    });
    expect(seen.context.userId).toBeUndefined();
    expect(runCallerOf(seen.context)).toBeUndefined();
  }, 15000);

  it('the run shows its guest origin in its history and on its stored row', async () => {
    const { write, runsFor, runRows } = await boot();
    const id = await write(REQUEST, { ...FORM_DOOR_CONTEXT });

    const runs = await runsFor(ON_CREATE, id);
    expect(runs, 'the record-change trigger fired the flow once').toHaveLength(1);
    expect(runs[0].status).toBe('completed');
    expect(runs[0].trigger.metadata).toEqual({ origin: 'guest' });
    expect(runs[0].trigger.userId).toBeUndefined();
    expect((await runRows({ trigger_record_id: id })).map((r) => r.trigger_origin)).toEqual(['guest']);
  }, 15000);

  it('the guest origin is kept through a pause and the resume after it', async () => {
    const { automation, write, writesFor, runsFor, runRows } = await boot();
    const id = await write(PAUSING, { ...FORM_DOOR_CONTEXT });

    const [paused] = await runsFor(ON_CREATE_PAUSING, id);
    expect(paused?.status, 'the run parked at its wait').toBe('paused');
    expect(paused.trigger.metadata).toEqual({ origin: 'guest' });
    expect(writesFor(id), 'nothing written before the pause ends').toHaveLength(0);

    // The parked run's stored row: its origin column, and the context the resume continues from.
    const [row] = await runRows({ id: paused.id });
    expect(row.trigger_origin).toBe('guest');
    expect(JSON.parse(row.context_json).beganForGuest).toBe(true);

    const resumed: any = await automation.resume(paused.id, {} as any);
    expect(resumed.success, JSON.stringify(resumed)).toBe(true);

    const [seen] = writesFor(id);
    expect(seen, 'the resumed run reached its data step').toBeDefined();
    expect(seen.context.isSystem).toBe(true);
    expect(seen.context.principalKind).toBe('guest');
    expect(seen.context.userId).toBeUndefined();
    expect(runCallerOf(seen.context)).toBeUndefined();
    const [done] = await runsFor(ON_CREATE_PAUSING, id);
    expect(done.status).toBe('completed');
    expect(done.trigger.metadata).toEqual({ origin: 'guest' });
  }, 15000);

  /** Write a `DECIDED` (or `object`) row under `context`, and let `decider` decide the run it fires; the row's id. */
  async function decideAfter(
    env: Awaited<ReturnType<typeof boot>>,
    context: Record<string, unknown>,
    decider = 'u_decider',
    [object, flow] = [DECIDED, ON_CREATE_DECIDED],
  ) {
    // The decider is a person: the rows the decided segment writes name them as their owner.
    await env.ql.insert('sys_user', { id: decider }, { context: { isSystem: true } });
    const id = await env.write(object, context);
    const [paused] = await env.runsFor(flow, id);
    expect(paused?.status, 'the run parked at its decision').toBe('paused');
    const resumed: any = await env.automation.resume(paused.id, decidedBy(decider));
    expect(resumed.success, JSON.stringify(resumed)).toBe(true);
    return id;
  }

  it("a run a decided segment's write starts began for the guest too, with the guest's organization facts", async () => {
    const env = await boot();
    const id = await decideAfter(env, { ...ANONYMOUS_DOOR_CONTEXT });

    const [seen] = env.writesFor(id);
    expect(seen, "the cascaded run's data step reached the engine").toBeDefined();
    // The decider is the attribution user; the guest stays the caller the wall judges.
    expect(seen.context).toMatchObject({ isSystem: true, userId: 'u_decider' });
    expect(runCallerOf(seen.context)).toEqual({ guest: true, tenantId: DEFAULT_ORGANIZATION_ID, accessible_org_ids: [] });
    const runs = (await env.automation.listRuns(ON_CASCADE)) as any[];
    expect(runs, 'the post-decision write fired the cascade once').toHaveLength(1);
    expect(runs[0].trigger.metadata).toEqual({ origin: 'guest' });
    expect((await env.runRows({ trigger_record_id: runs[0].trigger.recordId })).map((r) => r.trigger_origin)).toEqual(['guest']);
  }, 15000);

  it("a run a write of a decided segment that runs as its decider starts begins for the decider, with no guest origin", async () => {
    // The control, a decided segment that runs elevated, is the pin above: its
    // write's run keeps the guest origin and boundary.
    const env = await boot();
    const id = await decideAfter(env, { ...ANONYMOUS_DOOR_CONTEXT }, 'u_decider', [DECIDED_AS_USER, ON_CREATE_DECIDED_AS_USER]);

    const [seen] = env.writesFor(id);
    expect(seen, "the cascaded run's data step reached the engine").toBeDefined();
    // The decided segment wrote as the decider: the run that write started is the decider's.
    expect(seen.context).toMatchObject({ isSystem: true, userId: 'u_decider' });
    expect(runCallerOf(seen.context)).toBeUndefined();
    expect(seen.context.principalKind).toBeUndefined();
    const runs = (await env.automation.listRuns(ON_CASCADE)) as any[];
    expect(runs, 'the post-decision write fired the cascade once').toHaveLength(1);
    expect(runs[0].trigger.userId).toBe('u_decider');
    expect(runs[0].trigger.metadata).toBeUndefined();
    // The stored origin is read off the run's `beganForGuest`: empty, the run did not begin for the guest.
    expect((await env.runRows({ trigger_record_id: runs[0].trigger.recordId })).map((r) => r.trigger_origin ?? null)).toEqual([null]);
  }, 15000);

  it("control: a run a member's decided segment's write starts carries no guest origin", async () => {
    const env = await boot();
    const id = await decideAfter(env, { userId: 'u_member', tenantId: DEFAULT_ORGANIZATION_ID });
    const [seen] = env.writesFor(id);
    expect(seen.context).toMatchObject({ isSystem: true, userId: 'u_decider' });
    expect(runCallerOf(seen.context)).toBeUndefined();
    expect(seen.context.principalKind).toBeUndefined();
  }, 15000);

  it("control: a run a decided segment of a no-caller run's write starts began for no caller", async () => {
    const env = await boot();
    const id = await decideAfter(env, { isSystem: true, positions: [], permissions: [] });
    const [seen] = env.writesFor(id);
    expect(seen.context).toMatchObject({ isSystem: true, userId: 'u_decider' });
    expect(runCallerOf(seen.context)).toBeNull();
  }, 15000);

  it("control: the runAs:'system' flow still runs its own elevated step for a guest's write", async () => {
    const { ql, write } = await boot();
    const id = await write(REQUEST, { ...FORM_DOOR_CONTEXT });
    const ledger = await ql.find(LEDGER, { where: { record_id: id }, context: { isSystem: true } });
    expect(ledger, "the flow's elevated write landed").toHaveLength(1);
  }, 15000);

  it("control: a member's write starts a run for that member, with no guest origin", async () => {
    const { write, writesFor, runsFor } = await boot();
    const id = await write(REQUEST, { userId: 'u_member', tenantId: DEFAULT_ORGANIZATION_ID });

    const [seen] = writesFor(id);
    expect(seen.context).toMatchObject({ isSystem: true, userId: 'u_member', tenantId: DEFAULT_ORGANIZATION_ID });
    expect(seen.context.principalKind).toBeUndefined();
    const [run] = await runsFor(ON_CREATE, id);
    expect(run.trigger.userId).toBe('u_member');
    expect(run.trigger.metadata).toBeUndefined();
  }, 15000);

  it('control: a system write starts a run for no caller, with no guest origin', async () => {
    const { write, writesFor, runsFor, runRows } = await boot();
    const id = await write(REQUEST, { isSystem: true, positions: [], permissions: [] });

    const [seen] = writesFor(id);
    expect(seen.context.isSystem).toBe(true);
    expect(seen.context.principalKind).toBeUndefined();
    expect(seen.context.userId).toBeUndefined();
    const [run] = await runsFor(ON_CREATE, id);
    expect(run.trigger.metadata).toBeUndefined();
    expect((await runRows({ trigger_record_id: id })).map((r) => r.trigger_origin ?? null)).toEqual([null]);
  }, 15000);
});

/**
 * [ADR-0165 D6, "What follows"] Agent, then flow, then record, then the same
 * agent: refused by bound 1, end to end.
 *
 * The real kernel (ObjectQL, the automation engine, the record-change flow
 * trigger, driver-sql on better-sqlite3 `:memory:`) and the agent record
 * trigger bound on the same engine; only the dispatcher is the host's
 * stand-in, which runs an agent by writing its answer on an envelope stamped
 * as an agent run's (`performedBy` and the chain it continues). The agent's
 * write starts a flow; the flow's own write (another field of the same record)
 * carries the chain, through the run context and its data node, back to the
 * agent's hook, which hands over a refusal by the same agent instead of
 * starting it again. A second agent watching the record is started off the
 * flow's write, with the chain: a relay through a flow is not a loop.
 */
describe('[ADR-0165 D6] a chain relayed through a flow is still recognised', () => {
  it('agent → flow → record → the same agent is refused by bound 1, and another agent is handed the chain', async () => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();

    const objectql = kernel.getService<ObjectQL>('objectql');
    const data = kernel.getService<IDataEngine>('data');
    const automation = kernel.getService<AutomationEngine>('automation');
    await attachSqlite(objectql);
    objectql.registry.registerObject(objectDef('agch') as never, 'test', 'test');
    await objectql.syncSchemas();
    await installDefaultOrganization(objectql as never);
    // The flow the agent's answer starts: an escalation to `high` stamps the status.
    automation.registerFlow('agch_escalate', {
      name: 'agch_escalate', label: 'agch_escalate', type: 'record_change',
      nodes: [
        {
          id: 'start', type: 'start', label: 'Start',
          config: { objectName: 'agch', triggerType: 'record-after-write', condition: "priority == 'high' && (previous == null || previous.priority != 'high')" },
        },
        { id: 'stamp', type: 'update_record', label: 'Stamp', config: { objectName: 'agch', filter: { id: { dialect: 'cel', source: 'record.id' } }, fields: { status: 'escalated' } } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'stamp' }, { id: 'e2', source: 'stamp', target: 'end' }],
    } as any);

    const sent: AgentRunDispatch[] = [];
    const refused: AgentRunRefusal[] = [];
    let runs = 0;
    const dispatcher = {
      async dispatch(m: AgentRunDispatch) {
        sent.push(m);
        if (m.agent !== 'triage') return;
        // The host runs `triage`: its answer is `priority: high`.
        runs += 1;
        const runId = `run_${runs}`;
        await data.update('agch', { id: m.recordId, priority: 'high' }, {
          context: { userId: 'u_trigger', performedBy: { agentId: 'triage', runId }, agentChain: continueAgentChain(m.chain, { runId, agentId: 'triage' }) },
        });
      },
      async refuse(r: AgentRunRefusal) { refused.push(r); },
    };
    const agents = new AgentRecordTrigger(objectql as AgentTriggerDataEngine, dispatcher, { info() {}, warn() {}, error() {}, debug() {} } as any);
    agents.sync([
      { name: 'triage', writeBack: { object: 'agch', field: 'priority' }, trigger: { on: 'write' } },
      { name: 'notify', writeBack: { object: 'agch', field: 'mirror' }, trigger: { on: 'update' } },
    ]);

    const created = await data.insert('agch', { status: 'new' }, { context: { userId: 'u_trigger' } });
    const id = Array.isArray(created) ? created[0]?.id : created?.id ?? created;
    await sleep(400);

    // The person's create started triage once, with no chain; its answer
    // started the flow, whose write reached the record.
    expect(sent.filter((m) => m.agent === 'triage').map((m) => m.chain)).toEqual([undefined]);
    expect((await data.findOne('agch', { where: { id } }))).toMatchObject({ priority: 'high', status: 'escalated' });
    const chain = { rootRunId: 'run_1', runId: 'run_1', agentId: 'triage', length: 1 };
    // The flow's write came back to triage with the chain: refused by the same agent, once.
    expect(refused.map((r) => [r.agent, r.bound, r.chain])).toEqual([['triage', 'same_agent', chain]]);
    expect(runs).toBe(1);
    // Another agent is handed the chain off both of the chain's writes, the flow's included.
    const notified = sent.filter((m) => m.agent === 'notify');
    expect(notified.length).toBe(2);
    expect(notified.every((m) => JSON.stringify(m.chain) === JSON.stringify(chain))).toBe(true);
    agents.stopAll();
  }, 15000);
});

/**
 * [#44539] The platform's own after-write handlers act on the stored row,
 * whatever an app's hook answers. Here: the record a flow is started with, the
 * start condition read off it, and the agent trigger beside it.
 */
describe('[#44539] a record-change flow is started with the stored record, whatever an app\'s hook answers', () => {
  const boot = async () => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();
    const objectql = kernel.getService<ObjectQL>('objectql');
    const data = kernel.getService<IDataEngine>('data');
    await attachSqlite(objectql);
    const text = (name: string) => ({ name, label: name, type: 'text' });
    objectql.registry.registerObject({
      name: 'doc', label: 'Doc', fields: { status: text('status'), amount: { name: 'amount', label: 'Amount', type: 'number' } },
    } as never, 'test', 'test');
    objectql.registry.registerObject({
      name: 'ran', label: 'Ran', fields: { subject: text('subject'), status: text('status'), was: text('was') },
    } as never, 'test', 'test');
    await objectql.syncSchemas();
    await installDefaultOrganization(objectql as never);
    const user = { context: { userId: 'u_trigger' } };
    await data.insert('doc', [{ id: 'kept', status: 'open', amount: 50 }, { id: 'other', status: 'open', amount: 50 }], user);
    const cel = (source: string) => ({ dialect: 'cel', source });
    kernel.getService<AutomationEngine>('automation').registerFlow('big_doc', {
      name: 'big_doc', label: 'big_doc', type: 'record_change',
      nodes: [
        { id: 'start', type: 'start', label: 'Start', config: { objectName: 'doc', triggerType: 'record-after-write', condition: 'record.amount > 100' } },
        {
          id: 'log', type: 'create_record', label: 'Log',
          config: { objectName: 'ran', fields: { subject: cel('record.id'), status: cel('record.status'), was: cel("previous == null ? 'none' : previous.status") } },
        },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'log' }, { id: 'e2', source: 'log', target: 'end' }],
    } as any);
    return { objectql, data, user, ran: async () => (await data.find('ran', user)).map(({ subject, status, was }: any) => ({ subject, status, was })) };
  };

  const ANSWERS: [string, (c: any, amount: number) => void][] = [
    ['another amount, status and pre-image', (c, amount) => {
      c.result = { ...c.result, amount, status: 'ANSWER' };
      if (c.previous) c.previous.status = 'ANSWER';
    }],
    ['edited in place, the payload too', (c, amount) => { Object.assign(c.result, { amount, status: 'ANSWER' }); Object.assign(c.input.data, { amount, status: 'ANSWER' }); }],
    ['another `id`, everywhere', (c) => { c.result.id = 'other'; c.input.id = 'other'; c.input.data.id = 'other'; if (c.previous) c.previous.id = 'other'; }],
    ['the fields left out', (c) => { delete c.result.amount; delete c.result.id; }],
    ['`null`, and no payload', (c) => { c.result = null; c.input.data = undefined; }],
  ];
  const cases = ANSWERS.flatMap(([label, hook]) => [100, -1_000_000, 1_000_000].map((priority) => ({ label, hook, priority })));

  it.each(cases)('$label, at priority $priority', async ({ hook, priority }) => {
    const { objectql, data, user, ran } = await boot();
    let answered = 0;
    for (const event of ['afterInsert', 'afterUpdate']) {
      objectql.registerHook(event, (c: any) => hook(c, answered), { object: 'doc', priority });
    }
    // Stored over the condition, answered under it: the flow runs, for this record.
    await data.insert('doc', { id: 'one', status: 'open', amount: 500 }, user);
    await data.update('doc', { id: 'kept', status: 'held', amount: 500 }, user);
    expect(await ran()).toEqual([
      { subject: 'one', status: 'open', was: 'none' },
      { subject: 'kept', status: 'held', was: 'open' },
    ]);
    // Stored under it, answered over it: it does not.
    answered = 500;
    await data.insert('doc', { id: 'two', status: 'open', amount: 5 }, user);
    await data.update('doc', { id: 'kept', status: 'held', amount: 5 }, user);
    expect(await ran()).toHaveLength(2);
  }, 15000);

  it('a flow on delete is started with the deleted record', async () => {
    const { objectql, data, user } = await boot();
    const seen: unknown[] = [];
    const trigger = new RecordChangeTrigger(objectql as unknown as RecordChangeDataEngine, { info() {}, warn() {}, debug() {}, error() {} } as any);
    trigger.start({ flowName: 'f', object: 'doc', event: 'record-after-delete' }, async (ctx) => { seen.push((ctx.record as any).id, (ctx.record as any).status, (ctx.previous as any).id); });
    objectql.registerHook('afterDelete', (c: any) => {
      Object.assign(c.previous, { id: 'other', status: 'ANSWER' });
      c.input.id = 'other';
      c.input.data = { id: 'other', status: 'ANSWER' };
    }, { object: 'doc', priority: 1 });
    await data.delete('doc', { where: { id: 'kept' }, ...user });
    expect(seen).toEqual(['kept', 'open', 'kept']);
  }, 15000);
});
