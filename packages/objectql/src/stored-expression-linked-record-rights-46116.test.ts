// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46116] A stored computed field reads its one hop with the platform's
 * rights, whoever writes (ADR-0079, addendum of 2026-12-27).
 *
 * Driven through the real engine over a driver that projects and filters, with
 * a middleware standing where an enforcement layer stands: it hides a column,
 * or a row, of the linked object from every caller that is not the system.
 * These pins hold what only the engine can show:
 *
 *  - every entry of the stored write plan carries the `stored` mark and no
 *    entry of a formula projection does;
 *  - the hop of a stored computed field is read under the write's own context
 *    with `isSystem: true` added, so the organization, the acting user's id and
 *    the time zone stay; a formula's hop is read under the reader's context;
 *  - a create, an update and the repair's computation store the system's value
 *    for a writer the layer hides the input from;
 *  - a plan that mixes a formula's hop with a stored field's is read under the
 *    context it came with;
 *  - the hop is still one hop, a hop into the stored-metadata-body family is
 *    still never read, and a linked record that is not there still computes
 *    blank with its reason;
 *  - the acting user inside a stored expression is the write's;
 *  - which rows the hop may read follows the link: one that stands is read as
 *    it stands, a `tree` parent through the writer's own read of the row,
 *    asked by `id` alone;
 *  - a link the save itself sets counts only when the writer may read the
 *    linked record: the reference check names the values, the writer's read
 *    is asked once for a record, and a record it does not return is read as
 *    one that does not exist.
 *
 * The rule measured against the real security plugin, and what a reader is
 * then served, is `plugin-security`'s test of the same name.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { REFERENCE_VALUE_TYPES } from '@objectstack/spec/data';
import { STORED_METADATA_BODY_OBJECTS } from '@objectstack/spec/kernel';
import { ObjectQL } from './engine.js';
import { planFormulaProjection, planStoredExpressions } from './engine-top-level.js';

type Rec = Record<string, unknown>;

/** A logger that records `warn`, the level the engine reports a formula fault at. */
function makeRecordingLogger() {
  const warns: Array<{ message: string; meta: Rec | undefined }> = [];
  const l: any = {
    trace() {}, debug() {}, info() {}, error() {}, fatal() {},
    warn(message: string, meta?: Rec) { warns.push({ message: String(message), meta }); },
    child() { return l; },
  };
  return { logger: l, warns };
}

function makeDriver() {
  const stores = new Map<string, Map<string, Rec>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  const matches = (row: Rec, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    return Object.entries(where).every(([k, v]: [string, any]) => {
      if (k === '$and') return (v as any[]).every((w) => matches(row, w));
      if (k === '$or') return (v as any[]).some((w) => matches(row, w));
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        if ('$in' in v) return Array.isArray(v.$in) && v.$in.includes(row?.[k]);
        if ('$eq' in v) return row?.[k] === v.$eq;
      }
      return row?.[k] === v;
    });
  };
  const project = (r: Rec, fields: string[] | undefined): Rec => {
    if (!fields) return { ...r };
    const out: Rec = {};
    for (const f of fields) if (r[f] !== undefined) out[f] = r[f];
    return out;
  };
  const calls: Array<{ object: string; ast: any }> = [];
  let n = 0;
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) {
      calls.push({ object, ast });
      const rows = Array.from(storeFor(object).values()).filter((r) => matches(r, ast?.where));
      const page = typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
      return page.map((r) => project(r, ast?.fields));
    },
    async findOne(object: string, ast: any) {
      calls.push({ object, ast });
      for (const r of storeFor(object).values()) if (matches(r, ast?.where)) return project(r, ast?.fields);
      return null;
    },
    async create(object: string, data: Rec) {
      n += 1;
      const id = (data.id as string) ?? `r_${n}`;
      const row = { ...data, id };
      storeFor(object).set(id, row);
      return { ...row };
    },
    async update(object: string, id: string, data: Rec) {
      const s = storeFor(object);
      const row = { ...s.get(id), ...data, id };
      s.set(id, row);
      return { ...row };
    },
    async updateMany() { return 0; },
    async delete(object: string, id: string) { return storeFor(object).delete(id); },
    async count() { return 0; },
    async bulkCreate(object: string, rows: Rec[]) { return Promise.all(rows.map((r) => this.create(object, r))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { __trx: true, commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, storeFor, calls };
}

const PRODUCT = 'shop_product';
const SUPPLIER = 'shop_supplier';
const LINE = 'shop_line';
const AMOUNT = 'record.quantity * record.product.cost';
const WRITER = { userId: 'u_clerk', tenantId: 'org_1', positions: ['member'], timezone: 'Asia/Shanghai' } as any;
const SYSTEM = { isSystem: true } as any;

describe('#46116: a stored computed field reads its one hop with the platform\'s rights', () => {
  let engine: ObjectQL;
  let d: ReturnType<typeof makeDriver>;
  let warns: ReturnType<typeof makeRecordingLogger>['warns'];
  /** The context of every read of the product object, in order. */
  let productReads: Array<{ context: any; fields: string[] | undefined }>;

  const registerLine = (extra: Rec = {}) => engine.registry.registerObject({
    name: LINE,
    fields: {
      name: { type: 'text' },
      quantity: { type: 'number' },
      product: { type: 'lookup', reference: PRODUCT },
      // Stored: computed on every write.
      amount: { type: 'number', expression: AMOUNT },
      // The same expression as a formula: computed on every read.
      amount_live: { type: 'formula', expression: AMOUNT },
      ...extra,
    },
  } as any, 'test-package');
  const stored = (id: string) => d.storeFor(LINE).get(id) as Rec;
  const faultsOn = (field: string) => warns.filter((w) => w.meta?.object === LINE && w.meta?.field === field);
  /** The reads of the product that asked for its cost: the hop reads. */
  const hopReads = () => productReads.filter((r) => r.fields?.includes('cost'));

  /** An enforcement layer that hides the product's cost from every caller that is not the system. */
  const hideCost = () => engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
    await next();
    if (ctx.object === PRODUCT && Array.isArray(ctx.result) && !ctx.context?.isSystem) {
      ctx.result = ctx.result.map((r: Rec) => { const { cost: _hidden, ...rest } = r; return rest; });
    }
  });
  /** An enforcement layer that shows a caller that is not the system only the shared product rows. */
  const hideRows = () => engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
    if (ctx.object === PRODUCT && ['find', 'findOne'].includes(ctx.operation) && !ctx.context?.isSystem) {
      const scoped = { shared: true };
      ctx.ast = { ...(ctx.ast ?? {}), where: ctx.ast?.where ? { $and: [ctx.ast.where, scoped] } : scoped };
    }
    await next();
  });

  beforeEach(async () => {
    const rec = makeRecordingLogger();
    warns = rec.warns;
    engine = new ObjectQL({ logger: rec.logger });
    d = makeDriver();
    engine.registerDriver(d.driver, true);
    await engine.init();
    engine.registry.registerObject({ name: SUPPLIER, fields: { rate: { type: 'number' } } } as any, 'test-package');
    engine.registry.registerObject({
      name: PRODUCT,
      fields: {
        name: { type: 'text' },
        cost: { type: 'number' },
        shared: { type: 'boolean' },
        supplier: { type: 'lookup', reference: SUPPLIER },
        // A formula that reads a hop of ITS own: a second hop from a line.
        supplier_rate: { type: 'formula', expression: 'record.supplier.rate' },
      },
    } as any, 'test-package');
    registerLine();
    d.storeFor(SUPPLIER).set('s1', { id: 's1', rate: 3 });
    d.storeFor(PRODUCT).set('p1', { id: 'p1', name: 'Widget', cost: 7, shared: false, supplier: 's1' });
    d.storeFor(LINE).set('l1', { id: 'l1', name: 'first', quantity: 3, product: 'p1', amount: 21 });
    productReads = [];
    // Registered first, so it sees the context each read of the product arrives with.
    engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
      if (ctx.object === PRODUCT && ['find', 'findOne'].includes(ctx.operation)) {
        productReads.push({ context: ctx.context, fields: ctx.ast?.fields });
      }
      await next();
    });
  });

  describe('the plan', () => {
    it('every entry of the stored write plan carries the mark, and no entry of a formula projection does', () => {
      const schema = engine.registry.getObject(LINE);
      const storedPlan = planStoredExpressions(schema);
      expect(storedPlan.map((e) => e.name)).toEqual(['amount']);
      expect(storedPlan.every((e) => e.stored === true)).toBe(true);
      const formulaPlan = planFormulaProjection(schema, undefined).plan;
      expect(formulaPlan.map((e) => e.name)).toEqual(['amount_live']);
      expect(formulaPlan.some((e) => 'stored' in e)).toBe(false);
    });
  });

  describe('whose rights read the hop', () => {
    it('a stored field: the write\'s own context with `isSystem: true` added, on an update and on a create', async () => {
      await engine.update(LINE, { name: 'renamed' }, { where: { id: 'l1' }, context: { ...WRITER } });
      await engine.insert(LINE, { id: 'l2', name: 'second', quantity: 2, product: 'p1' }, { context: { ...WRITER } });
      const storedHops = hopReads().filter((r) => r.context?.isSystem === true);
      expect(storedHops.length).toBeGreaterThanOrEqual(2);
      for (const read of storedHops) {
        // The organization, the acting user's id and the time zone stay.
        expect(read.context).toMatchObject({ isSystem: true, userId: 'u_clerk', tenantId: 'org_1', positions: ['member'], timezone: 'Asia/Shanghai' });
        // Only the named field and the key are read.
        expect([...(read.fields ?? [])].sort()).toEqual(['cost', 'id']);
      }
    });

    it('a formula: the reader\'s own context, on a read and in the answer of a save', async () => {
      await engine.find(LINE, { context: { ...WRITER } });
      expect(hopReads().length).toBe(1);
      expect(hopReads()[0].context).toMatchObject({ userId: 'u_clerk', tenantId: 'org_1' });
      expect(hopReads()[0].context?.isSystem).not.toBe(true);

      productReads.length = 0;
      await engine.update(LINE, { name: 'renamed' }, { where: { id: 'l1' }, context: { ...WRITER } });
      // The save read the hop for the stored field with the platform's rights, and once more,
      // as the writer, for the formula in its answer.
      expect(hopReads().filter((r) => r.context?.isSystem === true).length).toBeGreaterThanOrEqual(1);
      expect(hopReads().filter((r) => r.context?.isSystem !== true).length).toBe(1);
    });

    it('a system write reads it as the system, as before', async () => {
      await engine.update(LINE, { quantity: 4 }, { where: { id: 'l1' }, context: { ...SYSTEM } });
      expect(hopReads().every((r) => r.context?.isSystem === true)).toBe(true);
      expect(stored('l1').amount).toBe(28);
    });

    it('a plan that mixes a formula\'s hop with a stored field\'s is read under the context it came with', async () => {
      const schema = engine.registry.getObject(LINE);
      const storedPlan = planStoredExpressions(schema);
      const formulaPlan = planFormulaProjection(schema, undefined).plan;
      const rows = [stored('l1')];
      const resolve = (plan: unknown[], context: unknown) => (engine as any).resolveFormulaRelated(schema, plan, rows, context);

      await resolve([...storedPlan, ...formulaPlan], { ...WRITER });
      expect(hopReads().length).toBe(1);
      expect(hopReads()[0].context?.isSystem).not.toBe(true);

      productReads.length = 0;
      await resolve(storedPlan, { ...WRITER });
      expect(hopReads().map((r) => r.context?.isSystem)).toEqual([true]);

      productReads.length = 0;
      await resolve(formulaPlan, { ...WRITER });
      expect(hopReads().length).toBe(1);
      expect(hopReads()[0].context?.isSystem).not.toBe(true);
    });
  });

  describe('a layer hides the product\'s cost from the writer', () => {
    beforeEach(() => { hideCost(); });

    it('a rename, a quantity change and a create store the value a system write stores', async () => {
      await engine.update(LINE, { name: 'renamed' }, { where: { id: 'l1' }, context: { ...WRITER } });
      expect(stored('l1')).toMatchObject({ name: 'renamed', amount: 21 });
      await engine.update(LINE, { quantity: 4 }, { where: { id: 'l1' }, context: { ...WRITER } });
      expect(stored('l1')).toMatchObject({ quantity: 4, amount: 28 });
      await engine.insert(LINE, { id: 'l2', name: 'second', quantity: 2, product: 'p1' }, { context: { ...WRITER } });
      expect(stored('l2')).toMatchObject({ quantity: 2, amount: 14 });
      expect(faultsOn('amount')).toEqual([]);
    });

    it('the formula over the same hop still reads none for that writer, and its value for the system', async () => {
      const asWriter = await engine.findOne(LINE, { where: { id: 'l1' }, context: { ...WRITER } });
      const asSystem = await engine.findOne(LINE, { where: { id: 'l1' }, context: { ...SYSTEM } });
      expect(asWriter?.amount_live).toBeNull();
      expect(asSystem?.amount_live).toBe(21);
    });

    it('the repair\'s computation over a row gives the system\'s value under any caller', async () => {
      for (const caller of [{ ...WRITER }, { ...SYSTEM }, undefined]) {
        const [computed] = await engine.computeStoredExpressionsOver(LINE, [{ ...stored('l1'), amount: null }], caller);
        expect(computed).toMatchObject({ amount: 21 });
      }
    });
  });

  describe('a layer hides the product row from the writer', () => {
    beforeEach(() => { hideRows(); });

    it('a write stores the value a system write stores', async () => {
      expect(await engine.find(PRODUCT, { where: { id: 'p1' }, context: { ...WRITER } })).toEqual([]);
      await engine.update(LINE, { quantity: 5 }, { where: { id: 'l1' }, context: { ...WRITER } });
      expect(stored('l1')).toMatchObject({ quantity: 5, amount: 35 });
    });
  });

  describe('what stays as it was', () => {
    it('a linked record that is not there computes blank with its reason, and the write is not refused', async () => {
      d.storeFor(LINE).set('l_gone', { id: 'l_gone', name: 'gone', quantity: 3, product: 'p_gone', amount: 21 });
      for (const context of [{ ...WRITER }, { ...SYSTEM }]) {
        const answer = await engine.update(LINE, { name: 'kept' }, { where: { id: 'l_gone' }, context });
        expect(answer).toMatchObject({ id: 'l_gone', name: 'kept' });
        expect(stored('l_gone').amount).toBeNull();
      }
      expect(faultsOn('amount').length).toBeGreaterThan(0);
      expect(faultsOn('amount')[0].message).toContain(`\`product\` (object '${PRODUCT}')`);
    });

    it('one hop is the depth: a stored field through the linked object\'s own formula reads none, and the second object is never read', async () => {
      registerLine({ via_formula: { type: 'number', expression: 'record.product.supplier_rate * 1.0' } });
      d.calls.length = 0;
      for (const context of [{ ...WRITER }, { ...SYSTEM }]) {
        await engine.update(LINE, { name: 'renamed' }, { where: { id: 'l1' }, context });
        expect(stored('l1').via_formula).toBeNull();
      }
      expect(d.calls.filter((c) => c.object === SUPPLIER)).toEqual([]);
      // The product's formula has a value on a direct read.
      expect((await engine.findOne(PRODUCT, { where: { id: 'p1' }, context: { ...SYSTEM } }))?.supplier_rate).toBe(3);
    });

    it('the acting user inside a stored expression is the write\'s', async () => {
      registerLine({ saved_by: { type: 'text', expression: 'current_user.id' } });
      await engine.update(LINE, { name: 'renamed' }, { where: { id: 'l1' }, context: { ...WRITER } });
      expect(stored('l1')).toMatchObject({ saved_by: 'u_clerk', amount: 21 });
    });

    for (const family of STORED_METADATA_BODY_OBJECTS) {
      it(`a hop into '${family}' is never read, for a stored field as for a formula`, async () => {
        engine.registry.registerObject({
          name: family,
          fields: { type: { type: 'text' }, name: { type: 'text' }, metadata: { type: 'textarea' }, checksum: { type: 'text' } },
        } as any, 'test-package');
        registerLine({
          meta: { type: 'lookup', reference: family },
          body_copy: { type: 'text', expression: 'record.meta.metadata' },
        });
        d.storeFor(family).set('m1', { id: 'm1', type: 'datasource', name: 'ds', metadata: 'PLACEHOLDER-BODY', checksum: 'PLACEHOLDER-HASH' });
        d.storeFor(LINE).set('l_meta', { id: 'l_meta', name: 'meta', quantity: 1, product: 'p1', meta: 'm1' });
        d.calls.length = 0;
        for (const context of [{ ...WRITER }, { ...SYSTEM }]) {
          await engine.update(LINE, { name: 'renamed' }, { where: { id: 'l_meta' }, context });
          expect(stored('l_meta').body_copy ?? null).toBeNull();
        }
        // No read of the family asked for more than its key.
        const bodyReads = d.calls.filter((c) => c.object === family
          && !(Array.isArray(c.ast?.fields) && c.ast.fields.length === 1 && c.ast.fields[0] === 'id'));
        expect(bodyReads).toEqual([]);
        expect(JSON.stringify([...d.storeFor(LINE).values()])).not.toContain('PLACEHOLDER');
      });
    }
  });

  describe('which rows the hop may read follows the reference', () => {
    const NODE = 'shop_node';
    /** Every read of the node object: its context, its fields and its filter, in order. */
    let nodeReads: Array<{ context: any; fields: string[] | undefined; where: unknown }>;
    const node = (id: string) => d.storeFor(NODE).get(id) as Rec;
    /** The reads a writer's own door answered: not the system's. */
    const ownReads = <T extends { context: any }>(reads: T[]): T[] => reads.filter((r) => r.context?.isSystem !== true);
    const valueReads = () => nodeReads.filter((r) => r.fields?.includes('budget') && r.fields.length === 2);

    beforeEach(() => {
      // A tree: `parent` names a row of the same object. `product` is a lookup beside it.
      engine.registry.registerObject({
        name: NODE,
        fields: {
          name: { type: 'text' },
          shared: { type: 'boolean' },
          budget: { type: 'number' },
          parent: { type: 'tree', reference: NODE },
          product: { type: 'lookup', reference: PRODUCT },
          parent_budget: { type: 'number', expression: 'record.parent.budget' },
          product_cost: { type: 'number', expression: 'record.product.cost' },
        },
      } as any, 'test-package');
      d.storeFor(NODE).set('n_open', { id: 'n_open', name: 'open', shared: true, budget: 11 });
      d.storeFor(NODE).set('n_closed', { id: 'n_closed', name: 'closed', shared: false, budget: 13 });
      d.storeFor(NODE).set('n_under_open', { id: 'n_under_open', name: 'a', shared: true, parent: 'n_open', product: 'p1' });
      d.storeFor(NODE).set('n_under_closed', { id: 'n_under_closed', name: 'b', shared: true, parent: 'n_closed', product: 'p1' });
      nodeReads = [];
      engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
        if (ctx.object === NODE && ['find', 'findOne'].includes(ctx.operation)) {
          nodeReads.push({ context: ctx.context, fields: ctx.ast?.fields, where: ctx.ast?.where });
        }
        await next();
      });
      // A layer that shows a caller that is not the system only the shared rows, of both objects.
      hideRows();
      engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
        if (ctx.object === NODE && ['find', 'findOne'].includes(ctx.operation) && !ctx.context?.isSystem) {
          const scoped = { shared: true };
          ctx.ast = { ...(ctx.ast ?? {}), where: ctx.ast?.where ? { $and: [ctx.ast.where, scoped] } : scoped };
        }
        await next();
      });
    });

    it('a tree parent: the writer\'s own read is asked for the row by `id` alone, and the value is read with the platform\'s rights', async () => {
      await engine.update(NODE, { name: 'renamed' }, { where: { id: 'n_under_open' }, context: { ...WRITER } });
      expect(node('n_under_open')).toMatchObject({ name: 'renamed', parent_budget: 11 });
      const asked = ownReads(nodeReads).filter((r) => JSON.stringify(r.where).includes('n_open'));
      expect(asked.length).toBeGreaterThanOrEqual(1);
      for (const read of asked) expect(read.fields).toEqual(['id']);
      expect(valueReads().length).toBeGreaterThanOrEqual(1);
      for (const read of valueReads()) {
        expect(read.context).toMatchObject({ isSystem: true, userId: 'u_clerk', tenantId: 'org_1', timezone: 'Asia/Shanghai' });
      }
    });

    it('a tree parent the writer\'s own read does not return computes blank, as a row that is not there does, and its value is not read', async () => {
      d.storeFor(NODE).set('n_under_gone', { id: 'n_under_gone', name: 'c', shared: true, parent: 'n_gone', parent_budget: 5 });
      d.storeFor(NODE).get('n_under_closed')!.parent_budget = 5;
      for (const id of ['n_under_closed', 'n_under_gone']) {
        const answer = await engine.update(NODE, { name: 'renamed' }, { where: { id }, context: { ...WRITER } });
        expect(answer).toMatchObject({ id, name: 'renamed' });
        expect(node(id).parent_budget).toBeNull();
      }
      // The same answer for both: a fault on the field that names the reference, and no value read.
      const faults = warns.filter((w) => w.meta?.object === NODE && w.meta?.field === 'parent_budget');
      expect(faults.length).toBeGreaterThan(0);
      expect(new Set(faults.map((w) => w.message)).size).toBe(1);
      expect(valueReads()).toEqual([]);

      // A save that sets such a parent is refused, as one that names a parent that is not there.
      for (const parent of ['n_closed', 'n_gone']) {
        for (const save of [
          () => engine.insert(NODE, { id: 'n_new', name: 'new', shared: true, parent }, { context: { ...WRITER } }),
          () => engine.update(NODE, { parent }, { where: { id: 'n_under_open' }, context: { ...WRITER } }),
        ]) {
          const refused: any = await save().then(() => undefined, (err) => err);
          expect(refused?.fields?.map((f: Rec) => `${f.field}:${f.code}`)).toEqual(['parent:reference_not_found']);
        }
      }
      expect(d.storeFor(NODE).has('n_new')).toBe(false);
      expect(node('n_under_open').parent).toBe('n_open');
      expect(valueReads()).toEqual([]);
    });

    it('a system write asks no door, and reads the parent whatever a layer shows', async () => {
      await engine.update(NODE, { name: 'renamed' }, { where: { id: 'n_under_closed' }, context: { ...SYSTEM } });
      expect(node('n_under_closed')).toMatchObject({ name: 'renamed', parent_budget: 13 });
      expect(ownReads(nodeReads)).toEqual([]);
    });

    it('one plan, two references: the lookup is read as it stands, the tree parent through the writer\'s own read', async () => {
      productReads.length = 0;
      await engine.update(NODE, { name: 'renamed' }, { where: { id: 'n_under_closed' }, context: { ...WRITER } });
      // The product row is one the writer's read does not return either; its link is one the reference check holds.
      expect(await engine.find(PRODUCT, { where: { id: 'p1' }, context: { ...WRITER } })).toEqual([]);
      expect(node('n_under_closed')).toMatchObject({ product_cost: 7, parent_budget: null });
      await engine.update(NODE, { name: 'again' }, { where: { id: 'n_under_open' }, context: { ...WRITER } });
      expect(node('n_under_open')).toMatchObject({ product_cost: 7, parent_budget: 11 });
      // No door was asked which product rows the writer reads before the hop read them.
      expect(hopReads().length).toBeGreaterThanOrEqual(2);
      expect(hopReads().every((r) => r.context?.isSystem === true)).toBe(true);
    });

    // Every reference type there is: a save sets no link to a record its writer's read does not
    // return, and a link that stands is read as it stands, but for a `tree` parent, which is read
    // through the writer's own read whether it stands or is set.
    it.each([...REFERENCE_VALUE_TYPES])('a `%s` reference: no save sets it to a record the writer\'s read does not return, and one that stands is read as the type says', async (type) => {
      const HOLDER = 'shop_holder';
      const target = type === 'user' ? 'sys_user' : type === 'tree' ? HOLDER : 'shop_target';
      const own = { name: { type: 'text' }, shared: { type: 'boolean' }, cost: { type: 'number' } };
      if (target !== HOLDER) engine.registry.registerObject({ name: target, fields: own } as any, 'test-package');
      engine.registry.registerObject({
        name: HOLDER,
        fields: { ...own, link: { type, reference: target }, copy: { type: 'number', expression: 'record.link.cost' } },
      } as any, 'test-package');
      d.storeFor(target).set('t_closed', { id: 't_closed', name: 'closed', shared: false, cost: 41 });
      // A standing link, written before: no writer set it in this test.
      d.storeFor(HOLDER).set('h_old', { id: 'h_old', name: 'old', shared: true, link: 't_closed', copy: 41 });
      engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
        if ([target, HOLDER].includes(ctx.object) && ['find', 'findOne'].includes(ctx.operation) && !ctx.context?.isSystem) {
          const scoped = { shared: true };
          ctx.ast = { ...(ctx.ast ?? {}), where: ctx.ast?.where ? { $and: [ctx.ast.where, scoped] } : scoped };
        }
        await next();
      });
      expect(await engine.find(target, { where: { id: 't_closed' }, context: { ...WRITER } })).toEqual([]);

      let refused: any;
      try {
        await engine.insert(HOLDER, { id: 'h_new', name: 'new', shared: true, link: 't_closed' }, { context: { ...WRITER } });
      } catch (err) {
        refused = err;
      }
      await engine.update(HOLDER, { name: 'renamed' }, { where: { id: 'h_old' }, context: { ...WRITER } });
      expect(d.storeFor(HOLDER).get('h_old')).toMatchObject({ name: 'renamed' });

      expect(refused?.fields?.[0]).toMatchObject({ field: 'link', code: 'reference_not_found' });
      expect(d.storeFor(HOLDER).has('h_new')).toBe(false);
      if (type === 'tree') {
        // A parent stored before the check held it may be one its writer's read does not return.
        expect(d.storeFor(HOLDER).get('h_old')!.copy ?? null, 'a `tree` parent that stands is read through the writer\'s own read').toBeNull();
      } else {
        expect(d.storeFor(HOLDER).get('h_old')!.copy, `a \`${type}\` link that stands is read as it stands`).toBe(41);
      }
    });
  });

  describe('a link the save itself sets counts only when the writer may read the linked record', () => {
    /** Every read of the product object a caller that is not the system made: its fields and its filter. */
    let ownProductReads: Array<{ fields: string[] | undefined; where: string }>;
    /**
     * The reads of the product that asked for a value: every read but the ones for `id` alone, or
     * for `id` and the row's organization, as the reference check asks its door (#46524).
     */
    const valueReadsOf = (id: string) => d.calls.filter((c) => c.object === PRODUCT
      && JSON.stringify(c.ast?.where ?? null).includes(`"${id}"`)
      && !['id', 'id,organization_id'].includes(String(c.ast?.fields)));
    const answerOf = async (named: string, save: () => Promise<unknown>): Promise<unknown> => {
      const answer = await save().then((landed) => ({ landed }), (err: any) => ({ message: err?.message, fields: err?.fields }));
      return JSON.parse(JSON.stringify(answer).split(named).join('NAMED'));
    };

    beforeEach(() => {
      hideRows();
      // The stored copies have limits of their own: the product that is not shared breaks the first.
      registerLine({
        amount: { type: 'number', max: 20, expression: AMOUNT },
        product_name: { type: 'text', required: true, expression: 'record.product.name' },
      });
      d.storeFor(PRODUCT).set('p_open', { id: 'p_open', name: 'Open', cost: 2, shared: true });
      d.storeFor(LINE).set('l_open', { id: 'l_open', name: 'open', quantity: 3, product: 'p_open', amount: 6, product_name: 'Open' });
      ownProductReads = [];
      engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
        if (ctx.object === PRODUCT && ['find', 'findOne'].includes(ctx.operation) && !ctx.context?.isSystem) {
          ownProductReads.push({ fields: ctx.ast?.fields, where: JSON.stringify(ctx.ast?.where ?? null) });
        }
        await next();
      });
      d.calls.length = 0;
    });

    it('a linked record the writer\'s read does not return answers as a missing one, and its value is not read: a create, a create of many, an update by id and the preview', async () => {
      const saves: Array<(product: string) => Promise<unknown>> = [
        (product) => engine.insert(LINE, { id: 'l_new', name: 'new', quantity: 3, product }, { context: { ...WRITER } }),
        (product) => engine.insert(LINE, [{ id: 'l_new1', name: 'new', quantity: 3, product }, { id: 'l_new2', name: 'new', quantity: 1, product: 'p_open' }], { context: { ...WRITER } }),
        (product) => engine.update(LINE, { product }, { where: { id: 'l_open' }, context: { ...WRITER } }),
        (product) => (engine as any).validate(LINE, { id: 'l_new', name: 'new', quantity: 3, product }, { mode: 'insert', context: { ...WRITER } }),
        (product) => (engine as any).validate(LINE, { id: 'l_open', product }, { mode: 'update', context: { ...WRITER } }),
      ];
      for (const save of saves) {
        const unread = await answerOf('p1', () => save('p1'));
        expect(unread).toEqual(await answerOf('p_gone', () => save('p_gone')));
        expect(JSON.stringify(unread)).not.toContain('max_value');
      }
      expect(valueReadsOf('p1')).toEqual([]);
      expect(stored('l_open')).toMatchObject({ product: 'p_open', amount: 6 });
      expect([...d.storeFor(LINE).keys()].filter((id) => id.startsWith('l_new'))).toEqual([]);
      // A system write of the same row is judged by the limit of the copy: the value is read for it.
      const bySystem: any = await engine.update(LINE, { product: 'p1' }, { where: { id: 'l_open' }, context: { ...SYSTEM } }).then(() => undefined, (err) => err);
      expect(bySystem?.fields?.map((f: Rec) => `${f.field}:${f.code}`)).toEqual(['amount:max_value']);
    });

    it('the writer\'s own read is asked once for a record the save names, for no value of it, however many times the save computes', async () => {
      await engine.insert(LINE, { id: 'l_new', name: 'new', quantity: 4, product: 'p_open' }, { context: { ...WRITER } });
      expect(stored('l_new')).toMatchObject({ amount: 8, product_name: 'Open' });
      // The writer's own reads of the product: one for the computed fields, over the two passes of
      // a create, for `id` alone, and the reference check's own, which asks for the row's
      // organization too (#46524). The one other read is the formula's, computed for the answer
      // of the save.
      const asked = ownProductReads.filter((r) => r.where.includes('p_open'));
      expect(asked.map((r) => r.fields)).toEqual([['id'], ['id', 'organization_id'], ['id', 'cost']]);
      // A save that names no record asks no such thing: only the formula's read is left.
      ownProductReads.length = 0;
      await engine.update(LINE, { name: 'renamed' }, { where: { id: 'l1' }, context: { ...WRITER } });
      expect(stored('l1')).toMatchObject({ name: 'renamed', amount: 21 });
      expect(ownProductReads.map((r) => r.fields)).toEqual([['id', 'cost']]);
    });

    it('a link that already stands is read as it stands, also when the save sends it again', async () => {
      // `l1` stores a product that is not shared with the writer, and its amount is over the limit a new value has.
      await engine.update(LINE, { name: 'renamed', quantity: 2, product: 'p1' }, { where: { id: 'l1' }, context: { ...WRITER } });
      expect(stored('l1')).toMatchObject({ name: 'renamed', product: 'p1', amount: 14, product_name: 'Widget' });
    });

    it('a link sent again stands only when the writer may read the field that holds it', async () => {
      // A layer that hides the line's `product` from every caller that is not the system.
      engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
        await next();
        if (ctx.object === LINE && Array.isArray(ctx.result) && !ctx.context?.isSystem) {
          ctx.result = ctx.result.map((r: Rec) => { const { product: _hidden, ...rest } = r; return rest; });
        }
      });
      const save = (product: string) => engine.update(LINE, { quantity: 2, product }, { where: { id: 'l1' }, context: { ...WRITER } });
      const sentAgain = await answerOf('p1', () => save('p1'));
      expect(sentAgain).toEqual(await answerOf('p_gone', () => save('p_gone')));
      expect(stored('l1')).toMatchObject({ quantity: 3, amount: 21 });
      expect(valueReadsOf('p1')).toEqual([]);
    });

    it('a default is read as it stands, row by row: a row that sets its link and one that takes the default', async () => {
      registerLine({
        product: { type: 'lookup', reference: PRODUCT, defaultValue: 'p1' },
        product_name: { type: 'text', expression: 'record.product.name' },
      });
      await engine.insert(LINE, [
        { id: 'l_set', name: 'set', quantity: 5, product: 'p_open' },
        { id: 'l_default', name: 'default', quantity: 2 },
      ], { context: { ...WRITER } });
      expect(stored('l_set')).toMatchObject({ product: 'p_open', amount: 10, product_name: 'Open' });
      // The default names a product that is not shared with the writer: the reference check does not judge it.
      expect(stored('l_default')).toMatchObject({ product: 'p1', amount: 14, product_name: 'Widget' });
    });

    it('a hook\'s value for a field the caller left empty is read as it stands; for a field the caller sent it is the caller\'s', async () => {
      registerLine({ product_name: { type: 'text', expression: 'record.product.name' } });
      engine.registerHook('beforeInsert', async (ctx: any) => {
        if (ctx.input?.data?.name === 'hooked') ctx.input.data.product = 'p1';
      }, { object: LINE } as any);
      await engine.insert(LINE, { id: 'l_hook', name: 'hooked', quantity: 2 }, { context: { ...WRITER } });
      expect(stored('l_hook')).toMatchObject({ product: 'p1', amount: 14, product_name: 'Widget' });

      d.calls.length = 0;
      const refused: any = await engine.insert(LINE, { id: 'l_hook2', name: 'hooked', quantity: 2, product: 'p_open' }, { context: { ...WRITER } })
        .then(() => undefined, (err) => err);
      expect(refused?.fields?.map((f: Rec) => `${f.field}:${f.code}`)).toEqual(['product:reference_not_found']);
      expect(d.storeFor(LINE).has('l_hook2')).toBe(false);
      // The value of the record the hook named was read for the pass before the hook only: of the shared product.
      expect(valueReadsOf('p1')).toEqual([]);
    });

    it('a system write asks no door and reads any record it names', async () => {
      registerLine({ product_name: { type: 'text', expression: 'record.product.name' } });
      await engine.insert(LINE, { id: 'l_sys', name: 'sys', quantity: 2, product: 'p1' }, { context: { ...SYSTEM } });
      expect(stored('l_sys')).toMatchObject({ amount: 14, product_name: 'Widget' });
      expect(ownProductReads).toEqual([]);
    });
  });
});
