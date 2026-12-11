// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0138] A record-change run keeps the guest origin of the write that
 * fired it.
 *
 * The rules pinned here, on a real kernel (ObjectQL over SQLite, the automation
 * engine, this trigger), each against the data context a `runAs: 'system'`
 * flow's own data step hands the engine, read where the engine receives it:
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
 * The organization wall's judgement of that context is pinned beside the
 * wall's own inputs in service-automation
 * (`run-guest-origin-organization-wall.integration.test.ts`).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, runCallerOf } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { RecordChangeTriggerPlugin } from './plugin.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const REQUEST = 'gor_request';
const PAUSING = 'gor_pausing';
const LEDGER = 'gor_ledger';
const ON_CREATE = 'gor_request_created';
const ON_CREATE_PAUSING = 'gor_pausing_created';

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
    ...(pause ? [{ id: 'hold', type: 'wait', label: 'Hold', waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } }] : []),
    {
      id: 'write',
      type: 'create_record',
      label: 'Ledger',
      config: { objectName: LEDGER, fields: { name: name, record_id: { dialect: 'cel', source: 'record.id' } } },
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

/** One insert the flow's data step handed the engine on the ledger, keyed by the record it names. */
interface LedgerWrite {
  recordId: unknown;
  context: Record<string, unknown>;
}

describe('a record-change run keeps the guest origin of the write that fired it', () => {
  let kernel: ObjectKernel;
  let ql: any;
  let automation: AutomationEngine;
  let driver: any;
  const ledgerWrites: LedgerWrite[] = [];

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();
    ql = kernel.getService('objectql');
    automation = kernel.getService<AutomationEngine>('automation');

    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    ql.registry.registerObject({ name: REQUEST, label: 'Request', fields: { subject: text('subject') } }, 'test', 'test');
    ql.registry.registerObject({ name: PAUSING, label: 'Pausing', fields: { subject: text('subject') } }, 'test', 'test');
    ql.registry.registerObject({ name: LEDGER, label: 'Ledger', fields: { name: text('name'), record_id: text('record_id') } }, 'test', 'test');
    await ql.syncSchemas();
    await installDefaultOrganization(ql as never);

    // The engine's own extension seam, innermost: the context each ledger
    // insert was handed — the flow's data step's, as the security middleware
    // and the organization wall receive it.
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
  }, 60_000);

  afterAll(async () => {
    await kernel?.shutdown?.().catch(() => undefined);
    await driver?.disconnect?.().catch(() => undefined);
  });

  /** Write one request under `context`; the id of the row the write stored. */
  async function write(object: string, context: Record<string, unknown>): Promise<string> {
    const created = await ql.insert(object, { subject: `s-${Math.random().toString(36).slice(2, 8)}` }, { context });
    return String(Array.isArray(created) ? created[0]?.id : created?.id ?? created);
  }

  const writesFor = (recordId: string) => ledgerWrites.filter((w) => w.recordId === recordId);
  async function runsFor(flow: string, recordId: string) {
    return (await automation.listRuns(flow)).filter((r: any) => r.trigger?.recordId === recordId) as any[];
  }

  it("a public form submission's write starts a run whose elevated step runs for the guest", async () => {
    const id = await write(REQUEST, { ...FORM_DOOR_CONTEXT });

    const [seen] = writesFor(id);
    expect(seen, "the flow's data step reached the engine").toBeDefined();
    expect(seen.context.isSystem).toBe(true);
    expect(seen.context.principalKind).toBe('guest');
    expect(seen.context.userId).toBeUndefined();
    // No run-caller mark: the guest is the run's caller, so the organization wall judges it.
    expect(runCallerOf(seen.context)).toBeUndefined();
  });

  it("a write through an anonymous door starts a run that runs for the guest, with the guest's organization facts", async () => {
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
  });

  it("the run shows its guest origin in its history and on its stored row", async () => {
    const id = await write(REQUEST, { ...FORM_DOOR_CONTEXT });

    const runs = await runsFor(ON_CREATE, id);
    expect(runs, 'the record-change trigger fired the flow once').toHaveLength(1);
    expect(runs[0].status).toBe('completed');
    expect(runs[0].trigger.metadata).toEqual({ origin: 'guest' });
    expect(runs[0].trigger.userId).toBeUndefined();

    const rows = await ql.find('sys_automation_run', { where: { trigger_record_id: id }, context: { isSystem: true } });
    expect(rows.map((r: any) => r.trigger_origin)).toEqual(['guest']);
  });

  it('the guest origin is kept through a pause and the resume after it', async () => {
    const id = await write(PAUSING, { ...FORM_DOOR_CONTEXT });

    const [paused] = await runsFor(ON_CREATE_PAUSING, id);
    expect(paused?.status, 'the run parked at its wait').toBe('paused');
    expect(paused.trigger.metadata).toEqual({ origin: 'guest' });
    expect(writesFor(id), 'nothing written before the pause ends').toHaveLength(0);

    // The parked run's stored row: its origin column, and the context the resume continues from.
    const [row] = await ql.find('sys_automation_run', { where: { id: paused.id }, context: { isSystem: true } });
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
  });

  it("control: the runAs:'system' flow still runs its own elevated step for a guest's write", async () => {
    const id = await write(REQUEST, { ...FORM_DOOR_CONTEXT });
    const ledger = await ql.find(LEDGER, { where: { record_id: id }, context: { isSystem: true } });
    expect(ledger, "the flow's elevated write landed").toHaveLength(1);
  });

  it("control: a member's write starts a run for that member, with no guest origin", async () => {
    const id = await write(REQUEST, { userId: 'u_member', tenantId: DEFAULT_ORGANIZATION_ID });

    const [seen] = writesFor(id);
    expect(seen.context).toMatchObject({ isSystem: true, userId: 'u_member', tenantId: DEFAULT_ORGANIZATION_ID });
    expect(seen.context.principalKind).toBeUndefined();
    const [run] = await runsFor(ON_CREATE, id);
    expect(run.trigger.userId).toBe('u_member');
    expect(run.trigger.metadata).toBeUndefined();
  });

  it('control: a system write starts a run for no caller, with no guest origin', async () => {
    const id = await write(REQUEST, { isSystem: true, positions: [], permissions: [] });

    const [seen] = writesFor(id);
    expect(seen.context.isSystem).toBe(true);
    expect(seen.context.principalKind).toBeUndefined();
    expect(seen.context.userId).toBeUndefined();
    const [run] = await runsFor(ON_CREATE, id);
    expect(run.trigger.metadata).toBeUndefined();
    const rows = await ql.find('sys_automation_run', { where: { trigger_record_id: id }, context: { isSystem: true } });
    expect(rows.map((r: any) => r.trigger_origin ?? null)).toEqual([null]);
  });
});
