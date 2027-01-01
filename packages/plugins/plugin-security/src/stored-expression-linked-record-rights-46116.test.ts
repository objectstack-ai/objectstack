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
 *  6. Which rows the hop may read follows the link. A link that already stands
 *     is read as it stands. A `tree` parent is read when the writer's own read
 *     returns it, asked by `id` alone, and computes blank otherwise, whether it
 *     stands or is set: a parent stored before the reference check held it to
 *     the writer's own read stays. A system write asks no door.
 *  7. A formula of the linked record is computed for the acting user, as before.
 *  8. A link the save itself sets counts only when the writer may read the
 *     linked record: a linked record the writer's read does not return
 *     answers as a missing one, in every door and whatever the record holds.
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
const FOLDER = 'qa_ser_folder';
const ENTRY = 'qa_ser_entry';
const CLERK_SET = 'qa_ser_clerk';
const GATE = 'qa_ser_cost_gate';
const ORG_A = 'org_ser_a';
const ORG_B = 'org_ser_b';

/** Synthetic: a prime cost, so every amount is distinctive. */
const COST = 7919;
const amountOf = (quantity: number) => quantity * COST;
/** Synthetic: the budget of the folder that is not shared with the clerk, a prime no amount equals. */
const BUDGET = 104729;
/** The budget of the folder that is shared with the clerk. */
const OPEN_BUDGET = 11;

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
  /** The clerk's permission set, where it is not {@link clerkSetOf} of the way. */
  clerkSet?: ReturnType<typeof clerkSetOf>;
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
    {
      // A tree: `parent` names a folder. `product` is a lookup beside it.
      name: FOLDER, label: 'Folder', sharingModel: 'public_read_write',
      fields: {
        ...id,
        name: { name: 'name', type: 'text', label: 'Name' },
        shared: { name: 'shared', type: 'boolean', label: 'Shared' },
        budget: { name: 'budget', type: 'number', label: 'Budget' },
        grade: { name: 'grade', type: 'text', label: 'Grade' },
        parent: { name: 'parent', type: 'tree', label: 'Parent', reference: FOLDER },
        product: { name: 'product', type: 'lookup', label: 'Product', reference: PRODUCT },
        // Formulas of the folder itself: what the acting user may do, and who they are.
        budget_for_deleters: { name: 'budget_for_deleters', type: 'formula', returnType: 'number', label: 'Budget for deleters', expression: cel(`current_user.can('${FOLDER}', 'delete') ? record.budget : 0.0 - 1.0`) },
        read_by: { name: 'read_by', type: 'formula', returnType: 'text', label: 'Read by', expression: cel('current_user.id') },
        // Stored copies: through the tree parent, through the lookup, through both, and of the parent's formulas.
        parent_budget: { name: 'parent_budget', type: 'number', label: 'Parent budget', expression: cel('record.parent.budget') },
        product_cost: { name: 'product_cost', type: 'number', label: 'Product cost', expression: cel('record.product.cost') },
        parent_and_product: { name: 'parent_and_product', type: 'number', label: 'Parent and product', expression: cel('record.parent.budget + record.product.cost') },
        parent_for_deleters: { name: 'parent_for_deleters', type: 'number', label: 'Parent for deleters', expression: cel('record.parent.budget_for_deleters') },
        parent_read_by: { name: 'parent_read_by', type: 'text', label: 'Parent read by', expression: cel('record.parent.read_by') },
      },
    },
    {
      // An entry in a folder: `folder` is a lookup, and every stored copy has a limit of its own.
      name: ENTRY, label: 'Entry', sharingModel: 'public_read_write',
      fields: {
        ...id,
        name: { name: 'name', type: 'text', label: 'Name' },
        quantity: { name: 'quantity', type: 'number', label: 'Quantity' },
        folder: { name: 'folder', type: 'lookup', label: 'Folder', reference: FOLDER },
        share: { name: 'share', type: 'number', label: 'Share', max: 1000, expression: cel('record.quantity * record.folder.budget') },
        folder_name: { name: 'folder_name', type: 'text', label: 'Folder name', maxLength: 4, expression: cel('record.folder.name') },
        folder_grade: { name: 'folder_grade', type: 'select', label: 'Folder grade', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }], expression: cel('record.folder.grade') },
        folder_label: { name: 'folder_label', type: 'text', label: 'Folder label', required: true, expression: cel('record.folder.name') },
      },
    },
  ];
};

/** The row rules of the folder tests: a caller who holds them reads the shared rows only. */
const SHARED_ROWS_ONLY = [
  { name: 'qa_ser_folder_rows', object: FOLDER, operation: 'select', using: 'record.shared == true' },
  { name: 'qa_ser_product_rows', object: PRODUCT, operation: 'select', using: 'record.shared == true' },
];
/** A clerk who reads only the shared folders and products, may not read `hidden`, and may delete folders or not. */
const folderClerkSet = (opts: { hidden?: string[]; mayDelete?: boolean } = {}) => PermissionSetSchema.parse({
  name: CLERK_SET,
  label: 'Clerk',
  objects: { [PRODUCT]: CRUD, [ENTRY]: CRUD, [FOLDER]: { ...CRUD, allowDelete: opts.mayDelete === true } },
  fields: Object.fromEntries((opts.hidden ?? []).map((field) => [field, HIDDEN])),
  rowLevelSecurity: SHARED_ROWS_ONLY,
});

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

  const all = [MEMBER_DEFAULT, opts.clerkSet ?? clerkSetOf(opts.way)];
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

  // [#47409] The refusal names the missing organization; it was the read rule's 404.
  it('a writer outside every organization is refused, and nothing is read for them', async () => {
    const { engine } = await boot({ way: 'field-entry', posture });
    await seed(engine, ORG_A);
    const find = vi.spyOn(engine, 'find');
    expect(await outcome(byId(engine, { name: 'renamed' }, clerkOf(posture, null)))).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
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

describe('which rows the hop may read follows the reference: a tree parent', () => {
  /** The folders and products of these tests, written by the system. */
  async function seedFolders(engine: ObjectQL) {
    const at = { context: sys() } as never;
    await engine.insert(PRODUCT, [{ id: 'p1', name: 'Widget', cost: COST, shared: false }], at);
    await engine.insert(FOLDER, [
      { id: 'f_closed', name: 'closed', shared: false, budget: BUDGET },
      { id: 'f_open', name: 'open', shared: true, budget: OPEN_BUDGET },
    ], at);
    await engine.insert(FOLDER, [{ id: 'f_mine', name: 'mine', shared: true, parent: 'f_open', product: 'p1' }], at);
  }
  const storedFolder = async (engine: ObjectQL, id: string) =>
    (await engine.findOne(FOLDER, { where: { id }, context: sys() } as never)) as Row | null;
  const preview = (engine: ObjectQL, data: Row, mode: 'insert' | 'update', context: object) =>
    (engine as any).validate(FOLDER, data, { mode, context: { ...context } });

  it('the stack is armed: the clerk reads the shared folders only, and a save names no parent and no product outside them', async () => {
    const { engine } = await boot({ way: 'row-not-shared', clerkSet: folderClerkSet() });
    await seedFolders(engine);
    const read = (await engine.find(FOLDER, { context: clerkOf() } as never)) as Row[];
    expect(read.map((r) => r.id).sort()).toEqual(['f_mine', 'f_open']);
    expect(await storedFolder(engine, 'f_mine')).toMatchObject({ parent_budget: OPEN_BUDGET, product_cost: COST, parent_and_product: OPEN_BUDGET + COST });
    // The lookup and the tree parent are both held to the clerk's own read (#29029).
    expect(await outcome(engine.insert(FOLDER, { id: 'f_x', name: 'x', shared: true, product: 'p1' }, { context: clerkOf() } as never))).toEqual({ code: 'VALIDATION_FAILED', status: 400 });
    expect(await outcome(engine.insert(FOLDER, { id: 'f_y', name: 'y', shared: true, parent: 'f_closed' }, { context: clerkOf() } as never))).toEqual({ code: 'VALIDATION_FAILED', status: 400 });
  });

  it('a parent that is stored and not shared with the writer computes blank on their save by id; one by condition leaves the value it does not move', async () => {
    const { engine } = await boot({ way: 'row-not-shared', clerkSet: folderClerkSet() });
    await seedFolders(engine);
    const clerk = clerkOf();
    // The system puts the folder under a parent that is not shared with the clerk: the link stands.
    await engine.update(FOLDER, { parent: 'f_closed' }, { where: { id: 'f_mine' }, context: sys() } as never);
    expect(await storedFolder(engine, 'f_mine')).toMatchObject({ parent: 'f_closed', parent_budget: BUDGET });

    // An update by condition stores a computed value only when its patch moves it.
    expect(await outcome(engine.update(FOLDER, { name: 'mine too' }, { where: { name: 'mine' }, multi: true, context: clerk } as never))).toEqual({ landed: 1 });
    expect(await storedFolder(engine, 'f_mine')).toMatchObject({ name: 'mine too', parent: 'f_closed', parent_budget: BUDGET });

    const served: unknown[] = [];
    const renamed = await outcome(engine.update(FOLDER, { name: 'renamed' }, { where: { id: 'f_mine' }, context: clerk } as never));
    served.push(renamed);
    expect(renamed.landed).toMatchObject({ id: 'f_mine', name: 'renamed', parent: 'f_closed' });
    expect(await storedFolder(engine, 'f_mine')).toMatchObject({ parent: 'f_closed', parent_budget: null, parent_and_product: null });
    // Sent again, the parent still stands, and still computes blank for this writer.
    const again = await outcome(engine.update(FOLDER, { name: 'again', parent: 'f_closed' }, { where: { id: 'f_mine' }, context: clerk } as never));
    served.push(again);
    expect(again.landed).toMatchObject({ id: 'f_mine', name: 'again' });
    expect(await storedFolder(engine, 'f_mine')).toMatchObject({ parent: 'f_closed', parent_budget: null });

    served.push(await engine.find(FOLDER, { context: clerk } as never));
    expect(JSON.stringify(served)).not.toContain(String(BUDGET));
    // The next save by someone the parent is shared with computes it.
    await engine.update(FOLDER, { name: 'by the system' }, { where: { id: 'f_mine' }, context: sys() } as never);
    expect((await storedFolder(engine, 'f_mine'))!.parent_budget).toBe(BUDGET);
  });

  it('the preview computes what the save computes for a parent that stands, whatever the writer supplies for the stored field', async () => {
    const { engine } = await boot({ way: 'row-not-shared', clerkSet: folderClerkSet() });
    await seedFolders(engine);
    await engine.update(FOLDER, { parent: 'f_closed' }, { where: { id: 'f_mine' }, context: sys() } as never);
    const clerk = clerkOf();
    const answers: Row[] = [];
    for (const supplied of [BUDGET, 1]) {
      answers.push(await preview(engine, { id: 'f_mine', name: 'renamed', parent_budget: supplied }, 'update', clerk));
    }
    for (const answer of answers) expect(answer).toMatchObject({ object: FOLDER, valid: true });
    // The same answer for either supplied value: neither is the value the save computes.
    expect(answers[0]).toEqual(answers[1]);
    expect(JSON.stringify(answers)).toContain('stored_expression');
    // A parent that is shared: the preview computes from it.
    const open = await preview(engine, { id: 'f_new', name: 'new', shared: true, parent: 'f_open', parent_budget: OPEN_BUDGET }, 'insert', clerk);
    expect(open).toMatchObject({ valid: true });
    expect(JSON.stringify(open)).not.toContain('stored_expression');
    // A preview stores nothing.
    expect(await storedFolder(engine, 'f_new')).toBeNull();
    expect((await storedFolder(engine, 'f_mine'))!.parent_budget).toBe(BUDGET);
  });

  it('a parent that is shared is read whole: a field the writer may not read does not blank the value, and they are not served it', async () => {
    const { engine } = await boot({ way: 'row-not-shared', clerkSet: folderClerkSet({ hidden: [`${FOLDER}.budget`] }) });
    await seedFolders(engine);
    const clerk = clerkOf();
    expect(await engine.findOne(FOLDER, { where: { id: 'f_open' }, context: clerk } as never)).not.toHaveProperty('budget');

    const made = await outcome(engine.insert(FOLDER, { id: 'f_new', name: 'new', shared: true, parent: 'f_open' }, { context: clerk } as never));
    expect(made.landed).toMatchObject({ id: 'f_new', parent: 'f_open' });
    expect(made.landed).not.toHaveProperty('parent_budget');
    expect((await storedFolder(engine, 'f_new'))!.parent_budget).toBe(OPEN_BUDGET);

    const renamed = await outcome(engine.update(FOLDER, { name: 'renamed' }, { where: { id: 'f_mine' }, context: clerk } as never));
    expect(renamed.landed).toMatchObject({ id: 'f_mine', name: 'renamed' });
    expect(renamed.landed).not.toHaveProperty('parent_budget');
    expect((await storedFolder(engine, 'f_mine'))!.parent_budget).toBe(OPEN_BUDGET);
    expect(await engine.findOne(FOLDER, { where: { id: 'f_mine' }, context: clerk } as never)).not.toHaveProperty('parent_budget');
  });

  it('a system write stores the value, and so does a writer the parent is shared with', async () => {
    const { engine } = await boot({ way: 'row-not-shared', clerkSet: folderClerkSet() });
    await seedFolders(engine);
    await engine.insert(FOLDER, [{ id: 'f_sys', name: 'by the system', shared: true, parent: 'f_closed' }], { context: sys() } as never);
    expect((await storedFolder(engine, 'f_sys'))!.parent_budget).toBe(BUDGET);
    await engine.update(FOLDER, { name: 'renamed by the system' }, { where: { id: 'f_sys' }, context: sys() } as never);
    expect((await storedFolder(engine, 'f_sys'))!.parent_budget).toBe(BUDGET);

    const made = await outcome(engine.insert(FOLDER, { id: 'f_new', name: 'new', shared: true, parent: 'f_open' }, { context: clerkOf() } as never));
    expect(made.landed).toMatchObject({ id: 'f_new', parent_budget: OPEN_BUDGET });
    expect((await storedFolder(engine, 'f_new'))!.parent_budget).toBe(OPEN_BUDGET);
  });

  it('one plan, two references: the lookup is read as it stands, the tree parent through the writer\'s own read', async () => {
    const { engine } = await boot({ way: 'row-not-shared', clerkSet: folderClerkSet() });
    await seedFolders(engine);
    const clerk = clerkOf();
    // The product row is not shared with the clerk; its link stands, set by a write the reference check held.
    expect(await engine.find(PRODUCT, { where: { id: 'p1' }, context: clerk } as never)).toEqual([]);

    expect((await outcome(engine.update(FOLDER, { name: 'renamed' }, { where: { id: 'f_mine' }, context: clerk } as never))).landed).toMatchObject({ id: 'f_mine' });
    expect(await storedFolder(engine, 'f_mine')).toMatchObject({ product_cost: COST, parent_budget: OPEN_BUDGET, parent_and_product: OPEN_BUDGET + COST });

    // The same folder under a parent that is not shared with the clerk: each reference decides for itself.
    await engine.update(FOLDER, { parent: 'f_closed' }, { where: { id: 'f_mine' }, context: sys() } as never);
    expect(await storedFolder(engine, 'f_mine')).toMatchObject({ product_cost: COST, parent_budget: BUDGET, parent_and_product: BUDGET + COST });
    expect((await outcome(engine.update(FOLDER, { name: 'renamed again' }, { where: { id: 'f_mine' }, context: clerk } as never))).landed).toMatchObject({ id: 'f_mine' });
    expect(await storedFolder(engine, 'f_mine')).toMatchObject({ product_cost: COST, parent_budget: null, parent_and_product: null });

    // The next save by someone the parent is shared with computes it again.
    await engine.update(FOLDER, { name: 'renamed by the system' }, { where: { id: 'f_mine' }, context: sys() } as never);
    expect(await storedFolder(engine, 'f_mine')).toMatchObject({ product_cost: COST, parent_budget: BUDGET, parent_and_product: BUDGET + COST });
  });

  it.each([false, true])('a formula of the linked record is computed for the acting user: their permissions and their id (may delete: %s)', async (mayDelete) => {
    const { engine } = await boot({ way: 'row-not-shared', clerkSet: folderClerkSet({ mayDelete }) });
    await seedFolders(engine);
    const made = await outcome(engine.insert(FOLDER, { id: 'f_new', name: 'new', shared: true, parent: 'f_open' }, { context: clerkOf() } as never));
    expect(made.landed).toMatchObject({ id: 'f_new' });
    expect(await storedFolder(engine, 'f_new')).toMatchObject({
      parent_for_deleters: mayDelete ? OPEN_BUDGET : -1,
      parent_read_by: 'usr_ser_clerk',
    });
  });
});

describe('a link the save itself sets counts only when the writer may read the linked record', () => {
  const GONE = 'f_that_names_nothing';
  /** Two folders the system wrote, and entries under the shared one: one alone, and a pair of different quantity. */
  async function seedEntries(engine: ObjectQL) {
    const at = { context: sys() } as never;
    await engine.insert(FOLDER, [
      // Every stored copy of an entry under this folder breaks its own limit.
      { id: 'f_closed', name: 'closed', shared: false, budget: BUDGET, grade: 'zeta' },
      // One that breaks none, and is not shared either.
      { id: 'f_quiet', name: 'calm', shared: false, budget: 5, grade: 'b' },
      { id: 'f_open', name: 'open', shared: true, budget: OPEN_BUDGET, grade: 'a' },
    ], at);
    await engine.insert(ENTRY, [{ id: 'e1', name: 'first', quantity: 1, folder: 'f_open' }], at);
    await engine.insert(ENTRY, [{ id: 'e2', name: 'pair', quantity: 2, folder: 'f_open' }, { id: 'e3', name: 'pair', quantity: 3, folder: 'f_open' }], at);
  }
  const storedEntries = async (engine: ObjectQL) =>
    ((await engine.find(ENTRY, { context: sys() } as never)) as Row[]).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  /** The whole answer of a save or a preview: what landed, or the refusal with every field error, the named id taken out. */
  async function answerOf(named: string, call: Promise<unknown>): Promise<unknown> {
    let answer: unknown;
    try {
      answer = { landed: await call };
    } catch (e: any) {
      answer = { ...resolveThrownHttpError(e), message: e?.message, fields: e?.fields ?? e?.details?.fields };
    }
    return JSON.parse(JSON.stringify(answer).split(named).join('NAMED'));
  }
  /** Every door a save or its preview comes through, naming `folder` on a row of `quantity`. */
  const DOORS: Array<[string, (engine: ObjectQL, folder: string, quantity: number, context: object) => Promise<unknown>]> = [
    ['a create', (engine, folder, quantity, context) => engine.insert(ENTRY, { id: 'e_new', name: 'new', quantity, folder }, { context } as never)],
    ['a create of many', (engine, folder, quantity, context) => engine.insert(ENTRY, [
      { id: 'e_new1', name: 'new', quantity, folder },
      { id: 'e_new2', name: 'new', quantity: 1, folder: 'f_open' },
    ], { context } as never)],
    ['an update by id', (engine, folder, quantity, context) => engine.update(ENTRY, { quantity, folder }, { where: { id: 'e1' }, context } as never)],
    ['an update by condition over two rows of different quantity', (engine, folder, _quantity, context) =>
      engine.update(ENTRY, { folder }, { where: { name: 'pair' }, multi: true, context } as never)],
    ['a preview of a create', (engine, folder, quantity, context) => (engine as any).validate(ENTRY, { id: 'e_new', name: 'new', quantity, folder }, { mode: 'insert', context })],
    ['a preview of an update', (engine, folder, quantity, context) => (engine as any).validate(ENTRY, { id: 'e1', quantity, folder }, { mode: 'update', context })],
  ];

  it('the stack is armed: the clerk reads the shared folder only, and the limits of the stored copies are live', async () => {
    const { engine } = await boot({ way: 'row-not-shared', clerkSet: folderClerkSet() });
    await seedEntries(engine);
    expect(((await engine.find(FOLDER, { context: clerkOf() } as never)) as Row[]).map((r) => r.id)).toEqual(['f_open']);
    expect((await storedEntries(engine)).map((r) => [r.id, r.share, r.folder_name, r.folder_grade, r.folder_label])).toEqual([
      ['e1', OPEN_BUDGET, 'open', 'a', 'open'], ['e2', 2 * OPEN_BUDGET, 'open', 'a', 'open'], ['e3', 3 * OPEN_BUDGET, 'open', 'a', 'open'],
    ]);
    // A system write under the closed folder is judged by every limit: the maximum, the length, the options.
    const refused: any = await answerOf('f_closed', engine.insert(ENTRY, { id: 'e_sys', name: 'sys', quantity: 1, folder: 'f_closed' }, { context: sys() } as never));
    expect(refused).toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
    expect(refused.fields.map((f: Row) => `${f.field}:${f.code}`).sort()).toEqual(['folder_grade:invalid_option', 'folder_name:max_length', 'share:max_value']);
  });

  it.each(DOORS)('a linked record the writer\'s read does not return answers as a missing one: %s', async (_label, call) => {
    const { engine } = await boot({ way: 'row-not-shared', clerkSet: folderClerkSet() });
    await seedEntries(engine);
    const before = await storedEntries(engine);
    const clerk = clerkOf();
    const answers: unknown[] = [];
    // A quantity under the limit of `share` and one over it, for the folder that breaks every limit and the one that breaks none.
    for (const quantity of [0, 1, 500]) {
      const missing = await answerOf(GONE, call(engine, GONE, quantity, { ...clerk }));
      for (const folder of ['f_closed', 'f_quiet']) {
        const unread = await answerOf(folder, call(engine, folder, quantity, { ...clerk }));
        expect(unread, `${folder}, quantity ${quantity}`).toEqual(missing);
        answers.push(unread);
      }
      // The save is refused, or the preview is not valid: the same code, field and text for both.
      expect(JSON.stringify(missing)).toMatch(/"code":"(reference_not_found|required)"/);
    }
    expect(JSON.stringify(answers)).not.toContain(String(BUDGET));
    expect(JSON.stringify(answers)).not.toMatch(/max_value|max_length|invalid_option|invalid_value/);
    // Nothing was written.
    expect(await storedEntries(engine)).toEqual(before);
  });

  it.each(DOORS)('a linked record the writer may read is theirs to name: %s', async (label, call) => {
    const { engine } = await boot({ way: 'row-not-shared', clerkSet: folderClerkSet() });
    await seedEntries(engine);
    await engine.insert(FOLDER, [{ id: 'f_open2', name: 'two', shared: true, budget: 2, grade: 'b' }], { context: sys() } as never);
    const answer: any = await answerOf('f_open2', call(engine, 'f_open2', 4, { ...clerkOf() }));
    if (label.startsWith('a preview')) {
      expect(answer.landed).toMatchObject({ object: ENTRY, valid: true });
      return;
    }
    if (label.startsWith('an update by condition')) {
      // The copies are computed from the folder for both rows, and differ: one update cannot store them.
      expect(answer.fields.map((f: Row) => `${f.field}:${f.code}`)).toEqual(['share:invalid_value']);
      return;
    }
    expect(answer).toHaveProperty('landed');
    const stored = (await storedEntries(engine)).filter((r) => r.folder === 'f_open2');
    expect(stored.length).toBeGreaterThanOrEqual(1);
    for (const row of stored) expect(row).toMatchObject({ share: row.quantity * 2, folder_name: 'two', folder_grade: 'b', folder_label: 'two' });
  });

  it('a link that already stands is read as it stands, also when the save sends it again', async () => {
    const { engine } = await boot({ way: 'row-not-shared', clerkSet: folderClerkSet() });
    await seedEntries(engine);
    await engine.update(ENTRY, { folder: 'f_quiet' }, { where: { id: 'e1' }, context: sys() } as never);
    const clerk = clerkOf();
    for (const patch of [{ quantity: 3 }, { quantity: 4, folder: 'f_quiet' }]) {
      const answer = await outcome(engine.update(ENTRY, patch, { where: { id: 'e1' }, context: { ...clerk } } as never));
      expect(answer.landed).toMatchObject({ id: 'e1', quantity: patch.quantity });
      expect((await storedEntries(engine))[0]).toMatchObject({ folder: 'f_quiet', share: patch.quantity * 5, folder_name: 'calm', folder_grade: 'b' });
    }
    // An update by condition that sends the link every matched row stores.
    for (const id of ['e2', 'e3']) await engine.update(ENTRY, { folder: 'f_quiet' }, { where: { id }, context: sys() } as never);
    expect(await outcome(engine.update(ENTRY, { folder: 'f_quiet', name: 'two' }, { where: { name: 'pair' }, multi: true, context: { ...clerk } } as never))).toEqual({ landed: 2 });
    expect((await storedEntries(engine)).slice(1).map((r) => [r.name, r.folder, r.share])).toEqual([['two', 'f_quiet', 10], ['two', 'f_quiet', 15]]);
  });

  it('a system write names any record, and its copies are judged by their limits as before', async () => {
    const { engine } = await boot({ way: 'row-not-shared', clerkSet: folderClerkSet() });
    await seedEntries(engine);
    await engine.insert(ENTRY, [{ id: 'e_sys', name: 'sys', quantity: 2, folder: 'f_quiet' }], { context: sys() } as never);
    expect((await storedEntries(engine)).find((r) => r.id === 'e_sys')).toMatchObject({ share: 10, folder_name: 'calm', folder_grade: 'b', folder_label: 'calm' });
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
      [SUPPLIER]: CRUD, [PRODUCT]: CRUD, [ORDER]: CRUD, [LINE]: CRUD, [FOLDER]: CRUD, [ENTRY]: CRUD,
      sys_audit_log: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
    },
    // The clerk reads the shared folders only.
    rowLevelSecurity: [SHARED_ROWS_ONLY[0]],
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
  const withheld = () => [COST, BUDGET, amountOf(3), amountOf(4), amountOf(5), amountOf(6), amountOf(2), amountOf(7), amountOf(9), amountOf(5) + amountOf(2), amountOf(6) + amountOf(2) + amountOf(7) + amountOf(9)].map(String);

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

  it('a tree parent that is stored and not shared with the clerk computes blank at the door: an update, a batch and the preview', async () => {
    const closedId = String((await ql.insert(FOLDER, { name: 'closed', shared: false, budget: BUDGET }, { context: SYS } as never)).id);
    const openId = String((await ql.insert(FOLDER, { name: 'open', shared: true, budget: OPEN_BUDGET }, { context: SYS } as never)).id);
    const storedFolder = async (id: string) => (await ql.findOne(FOLDER, { where: { id }, context: SYS } as never)) as Row;
    const listed: any = await door(protocol.findData({ object: FOLDER, query: {}, context: clerk } as never));
    expect(listed.records.map((r: Row) => r.id)).toEqual([openId]);

    // Under a parent that is shared with the clerk the value is computed.
    const made: any = await door(protocol.createData({ object: FOLDER, data: { name: 'mine', shared: true, parent: openId }, context: clerk } as never));
    const mineId = String(made.record.id);
    expect(made.record).toMatchObject({ name: 'mine', parent: openId, parent_budget: OPEN_BUDGET });

    // The system moves it under a parent that is not shared with the clerk: the link stands.
    const underClosed = async () => {
      await protocol.updateData({ object: FOLDER, id: mineId, data: { parent: closedId, name: 'by the system' }, context: SYS } as never);
      expect((await storedFolder(mineId)).parent_budget).toBe(BUDGET);
    };
    await underClosed();
    await door(protocol.updateData({ object: FOLDER, id: mineId, data: { name: 'by the clerk' }, context: clerk } as never));
    expect(await storedFolder(mineId)).toMatchObject({ parent: closedId, parent_budget: null });
    await underClosed();
    const batch: any = await door(protocol.updateManyData({ object: FOLDER, records: [{ id: mineId, data: { name: 'in a batch' } }], context: clerk } as never));
    expect(batch).toMatchObject({ succeeded: 1, failed: 0 });
    expect((await storedFolder(mineId)).parent_budget).toBeNull();

    await underClosed();
    const previews: unknown[] = [];
    for (const supplied of [BUDGET, 1]) {
      previews.push(await protocol.validateData({ object: FOLDER, mode: 'update', data: { id: mineId, name: 'next', parent_budget: supplied }, context: clerk } as never));
    }
    expect(previews[0]).toMatchObject({ object: FOLDER, valid: true });
    expect(previews[0]).toEqual(previews[1]);
    await door(protocol.updateData({ object: FOLDER, id: mineId, data: { name: 'by the clerk' }, context: clerk } as never));
    expect((await storedFolder(mineId)).parent_budget).toBeNull();
  });

  it('a linked record the writer\'s read does not return answers as a missing one at the door: a create, an update, a batch and the preview', async () => {
    const closedId = String((await ql.insert(FOLDER, { name: 'closed', shared: false, budget: BUDGET, grade: 'zeta' }, { context: SYS } as never)).id);
    const openId = String((await ql.insert(FOLDER, { name: 'open', shared: true, budget: OPEN_BUDGET, grade: 'a' }, { context: SYS } as never)).id);
    const entryId = String((await ql.insert(ENTRY, { name: 'first', quantity: 1, folder: openId }, { context: SYS } as never)).id);
    const GONE = 'fld_that_names_nothing';
    /** What the door answers, with the id the save named taken out. */
    const answerOf = async (named: string, call: () => Promise<unknown>) => {
      let answer: unknown;
      try {
        answer = await call();
      } catch (e: any) {
        answer = { ...resolveThrownHttpError(e), message: e?.message, fields: e?.fields ?? e?.details?.fields };
      }
      servedToClerk.push(answer);
      return JSON.parse(JSON.stringify(answer ?? null).split(named).join('NAMED'));
    };
    const doors: Array<[string, (folder: string, quantity: number) => Promise<unknown>]> = [
      ['a create', (folder, quantity) => protocol.createData({ object: ENTRY, data: { name: 'made', quantity, folder }, context: clerk } as never)],
      ['an update', (folder, quantity) => protocol.updateData({ object: ENTRY, id: entryId, data: { quantity, folder }, context: clerk } as never)],
      ['a batch', (folder, quantity) => protocol.updateManyData({ object: ENTRY, records: [{ id: entryId, data: { quantity, folder } }], context: clerk } as never)],
      ['a preview of a create', (folder, quantity) => protocol.validateData({ object: ENTRY, mode: 'insert', data: { name: 'made', quantity, folder }, context: clerk } as never)],
      ['a preview of an update', (folder, quantity) => protocol.validateData({ object: ENTRY, mode: 'update', data: { id: entryId, quantity, folder }, context: clerk } as never)],
    ];
    for (const [label, call] of doors) {
      // Whatever the quantity: with the closed folder's budget, the first is under the limit of `share` and the second over.
      for (const quantity of [0, 1]) {
        const unread = await answerOf(closedId, () => call(closedId, quantity));
        const missing = await answerOf(GONE, () => call(GONE, quantity));
        expect(unread, `${label}, quantity ${quantity}`).toEqual(missing);
        expect(JSON.stringify(unread), label).toMatch(/reference_not_found|required/);
      }
    }
    // Nothing was written, and a folder that is shared with the clerk is still theirs to name.
    expect(await ql.findOne(ENTRY, { where: { id: entryId }, context: SYS } as never)).toMatchObject({ folder: openId, quantity: 1, share: OPEN_BUDGET });
    expect(await ql.find(ENTRY, { where: { name: 'made' }, context: SYS } as never)).toEqual([]);
    const made: any = await door(protocol.createData({ object: ENTRY, data: { name: 'made', quantity: 2, folder: openId }, context: clerk } as never));
    expect(made.record).toMatchObject({ folder: openId, share: 2 * OPEN_BUDGET, folder_name: 'open', folder_grade: 'a', folder_label: 'open' });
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
