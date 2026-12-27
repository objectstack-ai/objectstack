// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A stored computed field reads its one hop with the platform's rights, whoever
 * writes (ADR-0079, addendum of 2026-12-27; #46116).
 *
 * The model is an order line: `amount = quantity × product.cost`, stored, with a
 * roll-up of it on the order. A clerk may edit lines and may not read the
 * product's cost. The rules measured:
 *
 *  1. Every write that computes the amount stores the value a system write
 *     stores: an update by id, an update by condition, a create, the repair run.
 *     The roll-up over it follows. No write is refused and no value is replaced
 *     by blank because the writer may not read an input.
 *  2. What a reader is served is decided on read. A reader who may not read the
 *     cost is not served the amount: not in a record, the answer of a save, a
 *     filter, a sort, an aggregate, the preview or the audit copies of the save.
 *  3. A product row that is not shared with a reader does not withhold the
 *     amount from them: it is a copy the line holds.
 *  4. A `formula` over the same hop is unchanged: computed on each read, under
 *     the reader's own permissions.
 *  5. The organization wall, the reference check on a write (#29029) and the
 *     one-hop limit are unchanged.
 *
 * ## The stacks
 *
 *  - Most blocks: a real `ObjectQL` over a real SQL driver with the real
 *    `SecurityPlugin` in front of it, once per way of not reading the cost.
 *  - "at the data door": a kernel with the real `SecurityPlugin`, `AuditPlugin`
 *    and `SharingServicePlugin`, a caller resolved from a session, and the
 *    protocol's data door (the calls `/api/v1/data/:object` makes). The record
 *    events are captured from the engine's in-process publisher; open core
 *    routes none of them to a browser.
 *
 * Not measured here: the HTTP import route and a flow run. Both write through
 * the engine under the acting user's context, which is the context these
 * writes carry. The protocol's row writer, which the import route hands its
 * rows to, is measured.
 *
 * Values are synthetic and distinctive, so a served copy can be searched for.
 * No test title states a value.
 */

import { describe, it, expect, vi, afterEach, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, resolveAuthzContext, assembleExecutionContext, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin, backfillStoredExpressions } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { resolveThrownHttpError } from '@objectstack/types';

import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { wireEngineSecuritySource } from './engine-security-source.testkit.js';

const MEMBER_DEFAULT = defaultPermissionSets.find((p) => p.name === 'member_default')!;

const SUPPLIER = 'qa_ser_supplier';
const PRODUCT = 'qa_ser_product';
const ORDER = 'qa_ser_order';
const LINE = 'qa_ser_line';
const CLERK_SET = 'qa_ser_clerk';
const GATE = 'qa_ser_cost_gate';
const ORG_A = 'org_ser_a';
const ORG_B = 'org_ser_b';

/** Synthetic: a prime cost, so every amount is distinctive. */
const COST = 7919;
const amountOf = (quantity: number) => quantity * COST;

const cel = (source: string) => ({ dialect: 'cel', source });
const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const HIDDEN = { readable: false, editable: false };

/** The ways a caller may not read the cost the amount is computed from. */
type Way = 'field-entry' | 'capability' | 'no-object-read' | 'row-not-shared';
const WAYS: Way[] = ['field-entry', 'capability', 'no-object-read', 'row-not-shared'];
/** The ways that withhold the cost as a FIELD, on every product row. */
const FIELD_WAYS: Way[] = ['field-entry', 'capability', 'no-object-read'];
type Posture = 'single' | 'isolated' | 'group';

interface BootOptions {
  way: Way;
  posture?: Posture;
  /** The product object is outside tenancy: it carries no organization column. */
  productOutsideTenancy?: boolean;
  /** A validation rule on the line that reads the stored amount. */
  rule?: boolean;
}

const lineFields = () => ({
  name: { name: 'name', type: 'text', label: 'Name' },
  quantity: { name: 'quantity', type: 'number', label: 'Quantity' },
  product: { name: 'product', type: 'lookup', label: 'Product', reference: PRODUCT },
  order: { name: 'order', type: 'master_detail', label: 'Order', reference: ORDER },
  // The stored computed field of the card.
  amount: { name: 'amount', type: 'number', label: 'Amount', expression: cel('record.quantity * record.product.cost') },
  // The same expression as a formula: computed on read, under the reader's permissions.
  amount_live: { name: 'amount_live', type: 'formula', returnType: 'number', label: 'Amount (live)', expression: cel('record.quantity * record.product.cost') },
  // Through the product's own formula, which reads a hop of its own: a second hop.
  via_formula: { name: 'via_formula', type: 'number', label: 'Via formula', expression: cel('record.product.supplier_rate * 1.0') },
});

const objectsOf = (opts: Partial<BootOptions> = {}, withIds = true) => {
  const id = withIds ? { id: { name: 'id', type: 'text', primaryKey: true } } : {};
  return [
    {
      name: SUPPLIER, label: 'Supplier', sharingModel: 'public_read_write',
      fields: { ...id, rate: { name: 'rate', type: 'number', label: 'Rate' } },
    },
    {
      name: PRODUCT, label: 'Product', sharingModel: 'public_read_write',
      ...(opts.productOutsideTenancy ? { tenancy: { enabled: false } } : {}),
      fields: {
        ...id,
        name: { name: 'name', type: 'text', label: 'Name' },
        shared: { name: 'shared', type: 'boolean', label: 'Shared' },
        cost: { name: 'cost', type: 'number', label: 'Cost', ...(opts.way === 'capability' ? { requiredPermissions: [GATE] } : {}) },
        supplier: { name: 'supplier', type: 'lookup', label: 'Supplier', reference: SUPPLIER },
        supplier_rate: { name: 'supplier_rate', type: 'formula', returnType: 'number', label: 'Supplier rate', expression: cel('record.supplier.rate * 1.0') },
      },
    },
    {
      name: ORDER, label: 'Order', sharingModel: 'public_read_write',
      fields: {
        ...id,
        name: { name: 'name', type: 'text', label: 'Name' },
        total: { name: 'total', type: 'summary', label: 'Total', summaryOperations: { object: LINE, field: 'amount', function: 'sum' } },
      },
    },
    {
      name: LINE, label: 'Line', sharingModel: 'public_read_write',
      fields: { ...id, ...lineFields() },
      ...(opts.rule
        ? { validations: [{ name: 'qa_ser_amount_cap', type: 'script', severity: 'error', message: 'The amount is over the cap.', condition: 'record.amount != null && record.amount > 100000.0' }] }
        : {}),
    },
  ];
};

/** The clerk's permission set, for one way of not reading the cost. */
const clerkSetOf = (way: Way, extraFields: Record<string, typeof HIDDEN> = {}) => PermissionSetSchema.parse({
  name: CLERK_SET,
  label: 'Clerk',
  objects: { [SUPPLIER]: CRUD, [ORDER]: CRUD, [LINE]: CRUD, ...(way === 'no-object-read' ? {} : { [PRODUCT]: CRUD }) },
  fields: { ...(way === 'field-entry' ? { [`${PRODUCT}.cost`]: HIDDEN } : {}), ...extraFields },
  ...(way === 'row-not-shared'
    ? { rowLevelSecurity: [{ name: 'qa_ser_product_rows', object: PRODUCT, operation: 'select', using: 'record.shared == true' }] }
    : {}),
});

const teardowns: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const t of teardowns.splice(0)) await t();
});

async function boot(opts: BootOptions) {
  const posture = opts.posture ?? 'single';
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never,
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.stored-expression-linked-record-rights',
    name: 'A stored computed field reads its hop with the platform\'s rights',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: objectsOf(opts),
  } as never);
  await engine.syncSchemas();
  if (posture === 'single') await installDefaultOrganization(engine);

  const all = [MEMBER_DEFAULT, clerkSetOf(opts.way)];
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? all.find((s: any) => s?.name === name)
          : type === 'position' || type === 'capability' ? undefined
          : engine.getSchema(name)) ?? null,
      list: async (type: string) => (type === 'permission' ? all : []),
    },
    ...(posture === 'single' ? {} : { 'org-scoping': { name: 'com.objectstack.org-scoping' }, tenancy: { posture } }),
  };
  let security: unknown;
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn((name: string, svc: unknown) => { if (name === 'security') security = svc; }),
    hook: () => undefined,
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  wireEngineSecuritySource(engine, () => security);
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  // A formula that reads a blank input reports it once per field; not this suite's subject.
  vi.spyOn((engine as any).logger, 'warn').mockImplementation(() => undefined);
  teardowns.push(async () => { try { await engine.destroy(); } catch { /* noop */ } });
  return { engine, plugin, posture };
}

/** A system context, in an organization where the posture walls one. */
const sys = (org?: string) => ({ isSystem: true, ...(org ? { tenantId: org } : {}) });
/** The clerk: a member of `org` under a walled posture, of no organization when `org` is `null`. */
const clerkOf = (posture: Posture = 'single', org: string | null = ORG_A) => ({
  userId: 'usr_ser_clerk',
  positions: [] as string[],
  permissions: [CLERK_SET],
  posture: 'MEMBER',
  ...(posture === 'single' ? {} : org ? { tenantId: org, accessible_org_ids: [org] } : { accessible_org_ids: [] as string[] }),
});

type Row = Record<string, any>;

/** The envelope a refused call resolves to at the doors (ADR-0112): its code and status. Or `landed`. */
async function outcome(p: Promise<unknown>): Promise<{ landed?: any; code?: string; status?: number }> {
  try {
    return { landed: await p };
  } catch (e) {
    const { code, status } = resolveThrownHttpError(e);
    return { code, status };
  }
}

/** One product, one order and one line, written by the system. */
async function seed(engine: ObjectQL, org?: string) {
  const at = { context: sys(org) } as never;
  const orgCol = org ? { organization_id: org } : {};
  await engine.insert(SUPPLIER, [{ id: 's1', rate: 3, ...orgCol }], at);
  await engine.insert(PRODUCT, [{ id: 'p1', name: 'Widget', cost: COST, shared: false, supplier: 's1', ...orgCol }], at);
  await engine.insert(ORDER, [{ id: 'o1', name: 'Order', ...orgCol }], at);
  await engine.insert(LINE, [{ id: 'l1', name: 'first', quantity: 3, product: 'p1', order: 'o1', ...orgCol }], at);
}
/** The row as stored: a system read. */
const storedLine = async (engine: ObjectQL, id = 'l1') =>
  (await engine.findOne(LINE, { where: { id }, context: sys() } as never)) as Row | null;
const storedTotal = async (engine: ObjectQL) =>
  ((await engine.findOne(ORDER, { where: { id: 'o1' }, context: sys() } as never)) as Row).total;
const byId = (engine: ObjectQL, data: Row, context: object, id = 'l1') =>
  engine.update(LINE, data, { where: { id }, context: { ...context } } as never);
const byCondition = (engine: ObjectQL, data: Row, context: object) =>
  engine.update(LINE, data, { where: { order: 'o1' }, multi: true, context: { ...context } } as never);

describe.each(WAYS)('the writer may not read the cost (%s)', (way) => {
  it('a rename, a quantity change and an update by condition store the value a system write stores, and the roll-up follows', async () => {
    const { engine } = await boot({ way });
    await seed(engine);
    const clerk = clerkOf();
    expect([(await storedLine(engine))!.amount, await storedTotal(engine)]).toEqual([amountOf(3), amountOf(3)]);

    expect((await outcome(byId(engine, { name: 'renamed' }, clerk))).landed).toMatchObject({ id: 'l1', name: 'renamed' });
    expect([(await storedLine(engine))!.amount, await storedTotal(engine)]).toEqual([amountOf(3), amountOf(3)]);

    expect((await outcome(byId(engine, { quantity: 4 }, clerk))).landed).toMatchObject({ id: 'l1', quantity: 4 });
    expect([(await storedLine(engine))!.amount, await storedTotal(engine)]).toEqual([amountOf(4), amountOf(4)]);

    expect(await outcome(byCondition(engine, { name: 'by condition' }, clerk))).toEqual({ landed: 1 });
    expect([(await storedLine(engine))!.amount, await storedTotal(engine)]).toEqual([amountOf(4), amountOf(4)]);

    expect(await outcome(byCondition(engine, { quantity: 5 }, clerk))).toEqual({ landed: 1 });
    expect([(await storedLine(engine))!.amount, await storedTotal(engine)]).toEqual([amountOf(5), amountOf(5)]);

    // The same writes by the system store the same values.
    await byId(engine, { quantity: 4 }, sys());
    expect([(await storedLine(engine))!.amount, await storedTotal(engine)]).toEqual([amountOf(4), amountOf(4)]);
  });

  if (way === 'field-entry' || way === 'capability') {
    it('a create computes the amount, and the roll-up follows', async () => {
      const { engine } = await boot({ way });
      await seed(engine);
      const made = await outcome(engine.insert(LINE, { id: 'l2', name: 'second', quantity: 2, product: 'p1', order: 'o1' }, { context: clerkOf() } as never));
      expect(made.landed).toMatchObject({ id: 'l2', quantity: 2 });
      expect(made.landed).not.toHaveProperty('amount');
      expect((await storedLine(engine, 'l2'))!.amount).toBe(amountOf(2));
      expect(await storedTotal(engine)).toBe(amountOf(3) + amountOf(2));
    });
  } else {
    it('a create naming a product the writer may not read is refused as before, and nothing is written (#29029)', async () => {
      const { engine } = await boot({ way });
      await seed(engine);
      const made = await outcome(engine.insert(LINE, { id: 'l2', name: 'second', quantity: 2, product: 'p1', order: 'o1' }, { context: clerkOf() } as never));
      expect(made).toEqual({ code: 'VALIDATION_FAILED', status: 400 });
      expect(await storedLine(engine, 'l2')).toBeNull();
      expect(await storedTotal(engine)).toBe(amountOf(3));
      // Nor can an update point the line at such a product.
      await engine.insert(PRODUCT, [{ id: 'p2', name: 'Other', cost: 2, shared: false }], { context: sys() } as never);
      expect(await outcome(byId(engine, { product: 'p2' }, clerkOf()))).toEqual({ code: 'VALIDATION_FAILED', status: 400 });
      expect((await storedLine(engine))!).toMatchObject({ product: 'p1', amount: amountOf(3) });
    });
  }
});

describe.each(FIELD_WAYS)('what a writer who may not read the cost is served (%s)', (way) => {
  it('the amount is absent from the record and from the answer of the save', async () => {
    const { engine } = await boot({ way });
    await seed(engine);
    const clerk = clerkOf();
    const answer = (await outcome(byId(engine, { quantity: 4 }, clerk))).landed as Row;
    const one = (await engine.findOne(LINE, { where: { id: 'l1' }, context: { ...clerk } } as never)) as Row;
    const [listed] = (await engine.find(LINE, { where: { id: 'l1' }, context: { ...clerk } } as never)) as Row[];
    for (const served of [answer, one, listed]) {
      expect(served).toMatchObject({ id: 'l1', quantity: 4 });
      expect(served).not.toHaveProperty('amount');
      expect(served).not.toHaveProperty('amount_live');
      expect(JSON.stringify(served)).not.toContain(String(amountOf(4)));
    }
    // A projection naming it serves no value for it.
    const [projected] = (await engine.find(LINE, { where: { id: 'l1' }, fields: ['id', 'amount'], context: { ...clerk } } as never)) as Row[];
    expect(projected).not.toHaveProperty('amount');
  });

  it('the amount is refused as a filter, a sort, a group and an aggregate, and is not theirs to write', async () => {
    const { engine, plugin } = await boot({ way });
    await seed(engine);
    const clerk = clerkOf();
    const find = (query: Row) => engine.find(LINE, { ...query, fields: ['id'], context: { ...clerk } } as never);
    const aggregate = (query: Row) => (engine as any).aggregate(LINE, { ...query, context: { ...clerk } }) as Promise<unknown>;
    const refused = { code: 'PERMISSION_DENIED', status: 403 };
    expect(await outcome(find({ where: { amount: { $gt: 1 } } }))).toEqual(refused);
    expect(await outcome(find({ orderBy: [{ field: 'amount', order: 'asc' }] }))).toEqual(refused);
    expect(await outcome(aggregate({ groupBy: ['amount'], aggregations: [{ function: 'count', alias: 'n' }] }))).toEqual(refused);
    expect(await outcome(aggregate({ aggregations: [{ function: 'sum', field: 'amount', alias: 's' }] }))).toEqual(refused);
    expect(new Set(await plugin.getQueryableFields(LINE, { ...clerk })).has('amount')).toBe(false);
    // A value they send for it is not stored: the write computes it.
    expect(await outcome(byId(engine, { amount: 1 }, clerk))).toEqual(refused);
    expect((await storedLine(engine))!.amount).toBe(amountOf(3));
  });
});

describe('a product row that is not shared with a reader', () => {
  it('does not withhold the stored amount from them: it is a copy the line holds', async () => {
    const { engine } = await boot({ way: 'row-not-shared' });
    await seed(engine);
    const clerk = clerkOf();
    // The clerk reads no product row.
    expect(await engine.find(PRODUCT, { context: { ...clerk } } as never)).toEqual([]);
    const answer = (await outcome(byId(engine, { quantity: 4 }, clerk))).landed as Row;
    const one = (await engine.findOne(LINE, { where: { id: 'l1' }, context: { ...clerk } } as never)) as Row;
    expect(answer).toMatchObject({ id: 'l1', amount: amountOf(4) });
    expect(one).toMatchObject({ id: 'l1', amount: amountOf(4) });
  });

  it('a formula over the same hop is still computed under the reader\'s permissions', async () => {
    const { engine } = await boot({ way: 'row-not-shared' });
    await seed(engine);
    const clerk = clerkOf();
    await byId(engine, { quantity: 4 }, clerk);
    const asClerk = (await engine.findOne(LINE, { where: { id: 'l1' }, context: { ...clerk } } as never)) as Row;
    const asSystem = (await engine.findOne(LINE, { where: { id: 'l1' }, context: sys() } as never)) as Row;
    // One record, one expression: the stored field holds the value, the formula reads none for this reader.
    expect(asClerk).toMatchObject({ amount: amountOf(4), amount_live: null });
    expect(asSystem).toMatchObject({ amount: amountOf(4), amount_live: amountOf(4) });
  });
});

describe('what stays as it was', () => {
  it('a formula over a hidden cost is absent for the reader and computed for the system', async () => {
    const { engine } = await boot({ way: 'field-entry' });
    await seed(engine);
    const asClerk = (await engine.findOne(LINE, { where: { id: 'l1' }, context: clerkOf() } as never)) as Row;
    const asSystem = (await engine.findOne(LINE, { where: { id: 'l1' }, context: sys() } as never)) as Row;
    expect(asClerk).not.toHaveProperty('amount_live');
    expect(asSystem).toMatchObject({ amount_live: amountOf(3) });
  });

  it('a linked record that does not exist computes blank, and the save is not refused', async () => {
    const { engine } = await boot({ way: 'field-entry' });
    await seed(engine);
    // A reference naming no row, as a deleted product leaves one: written past the engine.
    await engine.getDriverForObject(LINE)!.update(LINE, 'l1', { product: 'p_gone' });
    for (const writer of [clerkOf(), sys()]) {
      expect((await outcome(byId(engine, { name: 'kept' }, writer))).landed).toMatchObject({ id: 'l1' });
      expect((await storedLine(engine))!.amount).toBeNull();
    }
    // No reference at all computes blank too.
    await byId(engine, { product: null }, sys());
    await byId(engine, { name: 'kept again' }, clerkOf());
    expect((await storedLine(engine))!.amount).toBeNull();
  });

  it('a second hop, reached through the linked object\'s own formula, is not served to any writer', async () => {
    const { engine } = await boot({ way: 'field-entry' });
    await seed(engine);
    // The product's formula has a value on a direct read ...
    expect((await engine.findOne(PRODUCT, { where: { id: 'p1' }, context: sys() } as never)) as Row).toMatchObject({ supplier_rate: 3 });
    // ... and the line's stored field over it reads none, for the system and for the clerk.
    expect((await storedLine(engine))!.via_formula).toBeNull();
    await byId(engine, { name: 'renamed' }, clerkOf());
    expect((await storedLine(engine))!).toMatchObject({ via_formula: null, amount: amountOf(3) });
  });

  it('a validation rule that reads the stored amount judges the value the write computes', async () => {
    const { engine } = await boot({ way: 'field-entry', rule: true });
    await seed(engine);
    const clerk = clerkOf();
    // Under the cap: saved.
    expect((await outcome(byId(engine, { quantity: 12 }, clerk))).landed).toMatchObject({ quantity: 12 });
    expect((await storedLine(engine))!.amount).toBe(amountOf(12));
    // Over the cap: the rule refuses the clerk as it refuses the system, and nothing is written.
    for (const writer of [clerk, sys()]) {
      expect(await outcome(byId(engine, { quantity: 13 }, writer))).toEqual({ code: 'VALIDATION_FAILED', status: 400 });
      expect((await storedLine(engine))!).toMatchObject({ quantity: 12, amount: amountOf(12) });
    }
  });
});

describe('the repair run (`os migrate stored-expressions`)', () => {
  const quiet = { info: () => undefined, warn: () => undefined };

  it('computes a row with the platform\'s rights, under any caller', async () => {
    const { engine } = await boot({ way: 'field-entry' });
    await seed(engine);
    const row = (await storedLine(engine))!;
    for (const caller of [clerkOf(), sys()]) {
      const [computed] = await engine.computeStoredExpressionsOver(LINE, [{ ...row, amount: null }], caller as never);
      expect(computed).toMatchObject({ amount: amountOf(3) });
    }
  });

  it('lists the rows left blank before, fills them on apply, and the roll-up follows; `changed` repairs a stale value', async () => {
    const { engine } = await boot({ way: 'field-entry' });
    await seed(engine);
    await engine.insert(LINE, [{ id: 'l2', name: 'second', quantity: 2, product: 'p1', order: 'o1' }], { context: sys() } as never);
    // The database as a release before this one left it: one amount blank, one stale, the roll-up over both.
    const driver = engine.getDriverForObject(LINE)!;
    await driver.update(LINE, 'l1', { amount: null });
    await driver.update(LINE, 'l2', { amount: 1 });
    await engine.getDriverForObject(ORDER)!.update(ORDER, 'o1', { total: 1 });

    const dry = await backfillStoredExpressions(engine as never, quiet, { objects: [LINE], field: 'amount' });
    expect(dry).toMatchObject({ applied: false, nullRows: 1, staleRows: 1, writtenRows: 0 });
    expect(dry.fields.find((f) => f.field === 'amount')!.sampleRecordIds).toEqual(['l1']);
    expect((await storedLine(engine))!.amount).toBeNull();

    const applied = await backfillStoredExpressions(engine as never, quiet, { objects: [LINE], field: 'amount', apply: true });
    expect(applied).toMatchObject({ applied: true, nullRows: 1, writtenRows: 1, failures: [] });
    expect((await storedLine(engine))!.amount).toBe(amountOf(3));
    expect((await storedLine(engine, 'l2'))!.amount).toBe(1);
    expect(await storedTotal(engine)).toBe(amountOf(3) + 1);

    const changed = await backfillStoredExpressions(engine as never, quiet, { objects: [LINE], field: 'amount', apply: true, changed: true });
    expect(changed).toMatchObject({ applied: true, changed: true, staleRows: 1, writtenRows: 1, failures: [] });
    expect((await storedLine(engine, 'l2'))!.amount).toBe(amountOf(2));
    expect(await storedTotal(engine)).toBe(amountOf(3) + amountOf(2));

    const again = await backfillStoredExpressions(engine as never, quiet, { objects: [LINE], field: 'amount', changed: true });
    expect(again).toMatchObject({ nullRows: 0, staleRows: 0 });
  });
});

describe.each(['isolated', 'group'] as Posture[])('under the organization wall (%s)', (posture) => {
  it('a writer computes from a product of their organization', async () => {
    const { engine } = await boot({ way: 'field-entry', posture });
    await seed(engine, ORG_A);
    const clerk = clerkOf(posture);
    expect((await outcome(byId(engine, { quantity: 4 }, clerk))).landed).toMatchObject({ id: 'l1', quantity: 4 });
    expect([(await storedLine(engine))!.amount, await storedTotal(engine)]).toEqual([amountOf(4), amountOf(4)]);
  });

  it('the wall holds: a write in one organization computes nothing from another organization\'s product', async () => {
    const { engine } = await boot({ way: 'field-entry', posture });
    await seed(engine, ORG_A);
    await engine.insert(SUPPLIER, [{ id: 's9', rate: 3, organization_id: ORG_B }], { context: sys(ORG_B) } as never);
    await engine.insert(PRODUCT, [{ id: 'p9', name: 'Elsewhere', cost: 11, shared: false, supplier: 's9', organization_id: ORG_B }], { context: sys(ORG_B) } as never);
    // A reference the organization's own writers could not make: written past the engine.
    await engine.getDriverForObject(LINE)!.update(LINE, 'l1', { product: 'p9' });
    for (const writer of [clerkOf(posture), sys(ORG_A)]) {
      expect((await outcome(byId(engine, { name: 'kept' }, writer))).landed).toMatchObject({ id: 'l1' });
      expect((await storedLine(engine))!.amount).toBeNull();
    }
  });

  it('a writer outside every organization is refused as before, and nothing is read for them', async () => {
    const { engine } = await boot({ way: 'field-entry', posture });
    await seed(engine, ORG_A);
    const find = vi.spyOn(engine, 'find');
    expect(await outcome(byId(engine, { name: 'renamed' }, clerkOf(posture, null)))).toEqual({ code: 'RECORD_NOT_FOUND', status: 404 });
    expect(find.mock.calls.filter(([object]) => object === PRODUCT)).toEqual([]);
    expect((await storedLine(engine))!).toMatchObject({ name: 'first', amount: amountOf(3) });
  });

  it('a product object outside tenancy is read', async () => {
    const { engine } = await boot({ way: 'field-entry', posture, productOutsideTenancy: true });
    const at = { context: sys(ORG_A) } as never;
    await engine.insert(SUPPLIER, [{ id: 's1', rate: 3, organization_id: ORG_A }], at);
    await engine.insert(PRODUCT, [{ id: 'p1', name: 'Widget', cost: COST, shared: false, supplier: 's1' }], { context: sys() } as never);
    await engine.insert(ORDER, [{ id: 'o1', name: 'Order', organization_id: ORG_A }], at);
    await engine.insert(LINE, [{ id: 'l1', name: 'first', quantity: 3, product: 'p1', order: 'o1', organization_id: ORG_A }], at);
    expect((await outcome(byId(engine, { quantity: 4 }, clerkOf(posture)))).landed).toMatchObject({ id: 'l1', quantity: 4 });
    expect((await storedLine(engine))!.amount).toBe(amountOf(4));
  });
});

describe('at the data door, with the real audit plugin: a save teaches the writer nothing', () => {
  const ORG = 'org_ser_door';
  const CLERK = 'usr_ser_door_clerk';
  const SYS = { isSystem: true, tenantId: ORG } as const;
  /** The clerk's set: the cost hidden, and the roll-up over the amount hidden, as the build prescribes. */
  const DOOR_SET = PermissionSetSchema.parse({
    ...clerkSetOf('field-entry', { [`${ORDER}.total`]: HIDDEN }),
    objects: {
      [SUPPLIER]: CRUD, [PRODUCT]: CRUD, [ORDER]: CRUD, [LINE]: CRUD,
      sys_audit_log: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
    },
  });

  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let protocol: ObjectStackProtocolImplementation;
  let clerk: Row;
  let productId = '';
  let orderId = '';
  let lineId = '';
  const events: Row[] = [];
  /** Everything the clerk was served, searched at the end for a value they may not read. */
  const servedToClerk: unknown[] = [];
  /** Every value the clerk may not read: the cost, and each amount and total the saves below produce. */
  const withheld = () => [COST, amountOf(3), amountOf(4), amountOf(5), amountOf(6), amountOf(2), amountOf(7), amountOf(9), amountOf(5) + amountOf(2), amountOf(6) + amountOf(2) + amountOf(7) + amountOf(9)].map(String);

  const door = async <T>(call: Promise<T>): Promise<T> => {
    const answer = await call;
    servedToClerk.push(answer);
    return answer;
  };
  const refusalOf = async (call: Promise<unknown>) => {
    try {
      servedToClerk.push(await call);
      return undefined;
    } catch (e: any) {
      servedToClerk.push({ message: e?.message, details: e?.details });
      const { code, status } = resolveThrownHttpError(e);
      return { code, status };
    }
  };
  const storedAmount = async (id: string) => ((await ql.findOne(LINE, { where: { id }, context: SYS } as never)) as Row).amount;
  const storedOrderTotal = async () => ((await ql.findOne(ORDER, { where: { id: orderId }, context: SYS } as never)) as Row).total;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    const driverPlugin: Plugin = {
      name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
      async init(ctx: PluginContext) {
        ctx.registerService('driver.default', new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }));
      },
    };
    const objectsPlugin: Plugin = {
      name: 'test.objects', type: 'standard', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
      async init(ctx: PluginContext) {
        ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
          id: 'test.stored-expression-linked-record-rights', namespace: 'qa_ser', version: '1.0.0', type: 'plugin',
          name: 'Stored expression rights fixture',
          objects: [SysUser, SysMember, SysOrganization, ...objectsOf({ way: 'field-entry' }, false)],
        });
      },
    };
    await kernel.use(driverPlugin);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(objectsPlugin);
    await kernel.use(new AuditPlugin());
    await kernel.use(new SecurityPlugin({ defaultPermissionSets: [...defaultPermissionSets, DOOR_SET], fallbackPermissionSet: DOOR_SET.name }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    protocol = new ObjectStackProtocolImplementation(ql as never);
    ql.setRealtimeService({
      publish: async (event: unknown) => { events.push(event as Row); },
      subscribe: async () => 'sub-1',
      unsubscribe: async () => undefined,
    } as never);

    await ql.insert('sys_organization', { id: ORG, name: 'Lines Co', slug: 'lines' }, { context: SYS } as never);
    await ql.insert('sys_user', { id: CLERK, name: CLERK, email: `${CLERK}@lines.test`, email_verified: true }, { context: SYS } as never);
    await ql.insert('sys_member', { user_id: CLERK, organization_id: ORG, role: 'member' }, { context: SYS } as never);
    const supplier = await ql.insert(SUPPLIER, { rate: 3 }, { context: SYS } as never);
    productId = String((await ql.insert(PRODUCT, { name: 'Widget', cost: COST, shared: false, supplier: supplier.id }, { context: SYS } as never)).id);
    orderId = String((await ql.insert(ORDER, { name: 'Order' }, { context: SYS } as never)).id);
    lineId = String((await ql.insert(LINE, { name: 'first', quantity: 3, product: productId, order: orderId }, { context: SYS } as never)).id);

    const authz = await resolveAuthzContext({
      ql,
      headers: {},
      getSession: async () => ({ user: { id: CLERK }, session: { id: `ses_${CLERK}`, userId: CLERK, activeOrganizationId: ORG } }),
    } as never);
    clerk = assembleExecutionContext({
      authz, oauth: undefined, localization: undefined, requestLocale: undefined, accessToken: undefined,
    } as never) as unknown as Row;
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  it('the stack is armed: the clerk is a member, not the system, and reads the line without the amount', async () => {
    expect(clerk).toMatchObject({ userId: CLERK, tenantId: ORG });
    expect(clerk.isSystem).not.toBe(true);
    const got: any = await door(protocol.getData({ object: LINE, id: lineId, context: clerk } as never));
    expect(got.record).toMatchObject({ id: lineId, quantity: 3 });
    expect(got.record).not.toHaveProperty('amount');
    expect(await storedAmount(lineId)).toBe(amountOf(3));
  });

  it('an update by id: the value is stored, the roll-up follows, and the answer carries no amount', async () => {
    const renamed: any = await door(protocol.updateData({ object: LINE, id: lineId, data: { name: 'renamed' }, context: clerk } as never));
    expect(renamed.record).toMatchObject({ id: lineId, name: 'renamed' });
    expect(renamed.record).not.toHaveProperty('amount');
    expect([await storedAmount(lineId), await storedOrderTotal()]).toEqual([amountOf(3), amountOf(3)]);

    const resized: any = await door(protocol.updateData({ object: LINE, id: lineId, data: { quantity: 4 }, context: clerk } as never));
    expect(resized.record).toMatchObject({ id: lineId, quantity: 4 });
    expect(resized.record).not.toHaveProperty('amount');
    expect([await storedAmount(lineId), await storedOrderTotal()]).toEqual([amountOf(4), amountOf(4)]);
  });

  it('a batch update: the value is stored, the roll-up follows, and the answer carries no amount', async () => {
    const batch: any = await door(protocol.updateManyData({ object: LINE, records: [{ id: lineId, data: { quantity: 5 } }], context: clerk } as never));
    expect(batch).toMatchObject({ succeeded: 1, failed: 0 });
    expect(JSON.stringify(batch)).not.toContain('"amount"');
    expect([await storedAmount(lineId), await storedOrderTotal()]).toEqual([amountOf(5), amountOf(5)]);
  });

  it('a create, and the row writer an import hands its rows to: the values are stored and the answers carry no amount', async () => {
    const made: any = await door(protocol.createData({ object: LINE, data: { name: 'second', quantity: 2, product: productId, order: orderId }, context: clerk } as never));
    expect(made.record).toMatchObject({ name: 'second', quantity: 2 });
    expect(made.record).not.toHaveProperty('amount');
    expect(await storedAmount(String(made.record.id))).toBe(amountOf(2));
    expect(await storedOrderTotal()).toBe(amountOf(5) + amountOf(2));

    await door(protocol.updateData({ object: LINE, id: lineId, data: { quantity: 6 }, context: clerk } as never));
    const rows: any = await door(protocol.createRowsData({
      object: LINE,
      records: [
        { name: 'imported one', quantity: 7, product: productId, order: orderId },
        { name: 'imported two', quantity: 9, product: productId, order: orderId },
      ],
      context: clerk,
    } as never));
    expect(JSON.stringify(rows)).not.toContain('"amount"');
    const stored = (await ql.find(LINE, { where: { name: { $in: ['imported one', 'imported two'] } }, context: SYS } as never)) as Row[];
    expect(stored.map((r) => r.amount).sort((a, b) => a - b)).toEqual([amountOf(7), amountOf(9)]);
    expect(await storedOrderTotal()).toBe(amountOf(6) + amountOf(2) + amountOf(7) + amountOf(9));
  });

  it('a filter, a sort and an aggregate over the amount are refused at the door', async () => {
    const refused = { code: 'PERMISSION_DENIED', status: 403 };
    expect(await refusalOf(protocol.findData({ object: LINE, query: { filter: { amount: { $gt: 1 } } }, context: clerk } as never))).toEqual(refused);
    expect(await refusalOf(protocol.findData({ object: LINE, query: { sort: [{ field: 'amount', order: 'asc' }] }, context: clerk } as never))).toEqual(refused);
    expect(await refusalOf((ql as any).aggregate(LINE, { aggregations: [{ function: 'sum', field: 'amount', alias: 's' }], context: clerk }))).toEqual(refused);
    const listed: any = await door(protocol.findData({ object: LINE, query: {}, context: clerk } as never));
    expect(listed.records.length).toBe(4);
    for (const record of listed.records) expect(record).not.toHaveProperty('amount');
  });

  it('the preview of a save answers without a value', async () => {
    const preview: any = await door(protocol.validateData({ object: LINE, mode: 'update', data: { id: lineId, quantity: 8 }, context: clerk } as never));
    expect(preview).toMatchObject({ object: LINE, valid: true });
    expect(JSON.stringify(preview)).not.toContain('"amount"');
    // A preview stores nothing.
    expect(await storedAmount(lineId)).toBe(amountOf(6));
  });

  it('the audit copies of the saves serve the clerk no amount; the system reads them whole', async () => {
    for (const object of ['sys_activity', 'sys_audit_log']) {
      const asClerk: any = await door(protocol.findData({ object, query: { filter: { object_name: LINE, record_id: lineId } }, context: clerk } as never));
      expect(asClerk.records.length, object).toBeGreaterThan(0);
      expect(JSON.stringify(asClerk.records), object).not.toContain('amount');
      const asSystem: any = await protocol.findData({ object, query: { filter: { object_name: LINE, record_id: lineId } }, context: SYS } as never);
      expect(JSON.stringify(asSystem.records), object).toContain(String(amountOf(6)));
    }
  });

  it('the event of a save has the body every save\'s event has, whoever saved', async () => {
    const before = events.length;
    await door(protocol.updateData({ object: LINE, id: lineId, data: { name: 'by the clerk' }, context: clerk } as never));
    await protocol.updateData({ object: LINE, id: lineId, data: { name: 'by the system' }, context: SYS } as never);
    const [byClerk, bySystem] = events.slice(before).filter((e) => e.type === 'data.record.updated' && e.object === LINE);
    expect(byClerk.payload.after).toMatchObject({ id: lineId, name: 'by the clerk' });
    expect(bySystem.payload.after).toMatchObject({ id: lineId, name: 'by the system' });
    // The same body, whoever saved: the stored row.
    expect(Object.keys(byClerk.payload.after).sort()).toEqual(Object.keys(bySystem.payload.after).sort());
    expect(byClerk.payload.after.amount).toBe(bySystem.payload.after.amount);
  });

  it('nothing the clerk was served holds a value they may not read', async () => {
    const order: any = await door(protocol.getData({ object: ORDER, id: orderId, context: clerk } as never));
    expect(order.record).not.toHaveProperty('total');
    const product: any = await door(protocol.getData({ object: PRODUCT, id: productId, context: clerk } as never));
    expect(product.record).not.toHaveProperty('cost');
    const blob = JSON.stringify(servedToClerk);
    for (const value of withheld()) expect(blob, value).not.toContain(value);
  });
});
