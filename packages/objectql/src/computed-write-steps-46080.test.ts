// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46080: a stored `expression` that reads a home amount or a base quantity
 * stores the value over the row as it is stored now, not over the last save.
 *
 * Both write paths computed the stored expressions first and wrote the home
 * amounts and base quantities after them, so `fee = amount_home * 2` was null
 * on a create and one save behind after every edit of the amount.
 *
 * Real engine, over a driver double that reads a query with the engine's own
 * in-memory reading. Over HTTP and SQLite, with the repair of rows stored
 * before the fix:
 * `packages/runtime/src/stored-expression-home-amount-46080.integration.test.ts`.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';
import { applyDriverQueryInMemory } from './driver-query-in-memory.js';




type Row = Record<string, any>;

const RATE_OBJECT = {
  name: 'sys_exchange_rate',
  fields: { currency: { type: 'text' }, rate: { type: 'number', scale: 12 }, effective_date: { type: 'date' } },
};

/** A `record`-mode amount converted into `<name>_home` at the rate of `day`. */
const amountField = (name: string, over: Row = {}) => ({
  [name]: { type: 'currency', ...over, currencyConfig: {
    currencyMode: 'record', currencyField: 'code', homeAmount: { field: `${name}_home`, rateDate: 'day', rateField: `${name}_rate` },
  } },
  [`${name}_home`]: { type: 'currency', readonly: true },
  [`${name}_rate`]: { type: 'number', readonly: true },
});
/** A quantity converted into kilograms. */
const weightField = (name: string, over: Row = {}) => ({
  [name]: { type: 'number', ...over, unitConfig: {
    unitMode: 'record', unitField: 'unit', baseQuantity: { field: `${name}_kg`, factorUsedField: `${name}_factor` },
  } },
  [`${name}_kg`]: { type: 'number', scale: 3, readonly: true, unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
  [`${name}_factor`]: { type: 'number', scale: 12, readonly: true },
});
const HEAD = { title: { type: 'text' }, code: { type: 'text' }, day: { type: 'date' }, unit: { type: 'text' } };

const BILL = { name: 'ci_bill', fields: {
  ...HEAD,
  // Declared before the field it reads.
  grand: { type: 'number', expression: 'coalesce(record.fee, 0) + 1' },
  fee: { type: 'number', expression: 'coalesce(record.amount_home, 0) * 2' },
  ...amountField('amount'),
} };
const PARCEL = { name: 'ci_parcel', fields: {
  ...HEAD,
  freight: { type: 'number', expression: 'coalesce(record.weight_kg, 0) * 3' },
  ...weightField('weight'),
} };
/** price → net → net_home → tax → tax_home → total, and tax_home → load → load_kg → charge. */
const CHAIN = { name: 'ci_chain', fields: {
  ...HEAD,
  price: { type: 'number' },
  charge: { type: 'number', expression: 'coalesce(record.load_kg, 0) + 0.5' },
  total: { type: 'number', expression: 'coalesce(record.net_home, 0) + coalesce(record.tax_home, 0)' },
  ...amountField('tax', { expression: 'coalesce(record.net_home, 0) * 0.5' }),
  ...amountField('net', { expression: 'coalesce(record.price, 0) * 1.0' }),
  ...weightField('load', { expression: 'coalesce(record.tax_home, 0) * 1.0' }),
} };
/** `amount` reads the home amount of itself, and `fee` reads what comes out. */
const LOOP = { name: 'ci_loop', fields: {
  ...HEAD,
  fee: { type: 'number', expression: 'coalesce(record.amount_home, 0) * 2' },
  ...amountField('amount', { expression: 'record.amount_home == null ? 1.0 : record.amount_home + 1' }),
} };
const REQUIRED = { name: 'ci_required', fields: { ...HEAD, fee: { type: 'number', required: true, expression: 'record.amount_home * 2' }, ...amountField('amount') } };
const RULED = { name: 'ci_ruled', fields: BILL.fields, validations: [{ type: 'script', name: 'cap', severity: 'error', message: 'Too much.', condition: 'record.fee > 500' }] };
const ALL = [RATE_OBJECT, BILL, PARCEL, CHAIN, LOOP, REQUIRED, RULED];

function makeDriver() {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => stores.get(o) ?? stores.set(o, new Map()).get(o)!;
  const finds: Record<string, number> = {};
  /** Every declared column of the row, as SQL answers it. */
  const full = (object: string, row: Row): Row => ({
    ...Object.fromEntries(Object.keys(ALL.find((o) => o.name === object)?.fields ?? {}).map((k) => [k, null])), ...row,
  });
  const select = (object: string, ast: any) => applyDriverQueryInMemory([...storeFor(object).values()].map((r) => full(object, r)), {
    where: ast?.where, orderBy: ast?.orderBy, limit: ast?.limit, offset: ast?.offset,
  }) as Row[];
  let n = 0;
  const driver: any = {
    name: 'fake', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) { finds[object] = (finds[object] ?? 0) + 1; return select(object, ast).map((r) => ({ ...r })); },
    async findOne(object: string, ast: any) { const [hit] = select(object, { ...ast, limit: 1 }); return hit ? { ...hit } : null; },
    async create(object: string, data: Row) {
      const id = data.id ?? `r${(n += 1)}`;
      storeFor(object).set(id, { ...data, id });
      return full(object, storeFor(object).get(id)!);
    },
    async update(object: string, id: string, data: Row) {
      storeFor(object).set(id, { ...storeFor(object).get(id), ...data, id });
      return full(object, storeFor(object).get(id)!);
    },
    async updateMany(object: string, ast: any, data: Row) {
      const hits = select(object, ast);
      for (const r of hits) storeFor(object).set(r.id, { ...storeFor(object).get(r.id), ...data });
      return hits.length;
    },
    async delete(object: string, id: string) { return storeFor(object).delete(id); },
    async count(object: string, ast: any) { return select(object, ast).length; },
    async bulkCreate(object: string, rows: Row[]) { return Promise.all(rows.map((r) => driver.create(object, r))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, storeFor, finds };
}

async function boot() {
  const engine = new ObjectQL();
  const d = makeDriver();
  engine.registerDriver(d.driver, true);
  await engine.init();
  for (const schema of ALL) engine.registry.registerObject(schema as any);
  engine.setHomeLocalizationResolver(async () => ({ currency: 'CNY' }));
  for (const [id, rate] of [['USD', 0.5], ['EUR', 0.25]] as const) {
    d.storeFor('sys_exchange_rate').set(id, { id, currency: id, effective_date: '2026-01-01', rate });
  }
  const row = (object: string, id: string) => d.storeFor(object).get(id)!;
  const insert = (object: string, data: Row | Row[], options?: any) => engine.insert(object, data as any, options);
  const update = (object: string, data: Row, options?: any) => engine.update(object, data, options);
  return { engine, ...d, row, insert, update };
}
let t: Awaited<ReturnType<typeof boot>>;
beforeEach(async () => { t = await boot(); });

const refusalOf = (p: Promise<unknown>) => p.then(() => null, (e: any) => e);
const usd = (id: string, amount: number | null, more: Row = {}) => ({ id, code: 'USD', day: '2026-03-01', amount, ...more });
const grams = (id: string, weight: number | null, more: Row = {}) => ({ id, unit: 'GRM', weight, ...more });

/** The two kinds of value the engine works out from another field, with a field that reads each. */
const KINDS = [
  { kind: 'a home amount', object: 'ci_bill', make: usd, input: 'amount', reader: 'fee', first: 100, of: (n: number) => n * 2 * 2 },
  { kind: 'a base quantity', object: 'ci_parcel', make: grams, input: 'weight', reader: 'freight', first: 1000, of: (n: number) => (n / 1000) * 3 },
] as const;

describe.each(KINDS)('an expression that reads $kind', ({ object, make, input, reader, first, of }) => {
  it('is right after a create, an edit of another field and an edit of the input', async () => {
    const made: any = await t.insert(object, make('a', first));
    expect(t.row(object, 'a')[reader]).toBe(of(first));
    expect(made[reader]).toBe(of(first));
    await t.update(object, { id: 'a', title: 'x' });
    expect(t.row(object, 'a')[reader]).toBe(of(first));
    await t.update(object, { id: 'a', [input]: first * 3 });
    expect(t.row(object, 'a')[reader]).toBe(of(first * 3));
    await t.update(object, { id: 'a', [input]: null });
    expect(t.row(object, 'a')[reader]).toBe(0);
  });

  it('is right on every row of a batch, and of a batch reported row by row', async () => {
    await t.insert(object, [make('a', first), make('b', first * 2), make('c', null)]);
    expect(['a', 'b', 'c'].map((id) => t.row(object, id)[reader])).toEqual([of(first), of(first * 2), 0]);
    const out: any = await t.engine.insertMany(object, [make('d', first), { ...make('e', first), nope: 1 }, make('f', first * 2)]);
    expect(out.map((r: any) => (r.ok ? r.record[reader] : 'refused'))).toEqual([of(first), 'refused', of(first * 2)]);
  });

  it('is right where one update writes every row a condition matches, and row by row in a list', async () => {
    await t.insert(object, [make('a', first), make('b', first * 2)]);
    await t.update(object, { [input]: first * 5 }, { where: { id: { $in: ['a', 'b'] } }, multi: true });
    expect(['a', 'b'].map((id) => t.row(object, id)[reader])).toEqual([of(first * 5), of(first * 5)]);
    await t.update(object, { title: 'y' }, { where: { id: { $in: ['a', 'b'] } }, multi: true });
    expect(['a', 'b'].map((id) => t.row(object, id)[reader])).toEqual([of(first * 5), of(first * 5)]);
    await t.engine.updateEach(object, [{ where: { id: 'a' }, data: { [input]: first } }, { where: { id: 'b' }, data: { [input]: first * 7 } }]);
    expect(['a', 'b'].map((id) => t.row(object, id)[reader])).toEqual([of(first), of(first * 7)]);
  });

  it('tells a caller that its own value for the field did not stand, and only then', async () => {
    const drops: any[] = [];
    const onFieldsDropped = (e: any) => drops.push([e.reason, e.fields]);
    await t.insert(object, { ...make('a', first), [reader]: 5 }, { onFieldsDropped });
    await t.insert(object, { ...make('b', first), [reader]: of(first) }, { onFieldsDropped });
    expect(drops.splice(0)).toEqual([['stored_expression', [reader]]]);
    await t.update(object, { id: 'a', [input]: first * 3, [reader]: 5 }, { onFieldsDropped });
    await t.update(object, { id: 'b', [input]: first * 3, [reader]: of(first * 3) }, { onFieldsDropped });
    expect(drops.splice(0)).toEqual([['stored_expression', [reader]]]);
    await t.update(object, { [input]: first, [reader]: of(first) }, { where: { id: 'a' }, multi: true, onFieldsDropped });
    expect(drops).toEqual([]);
    expect(t.row(object, 'a')[reader]).toBe(of(first));

    for (const write of [
      t.insert(object, { ...make('c', first), [reader]: 5 }, { strictReadonlyWrites: true }),
      t.update(object, { id: 'a', [input]: first * 3, [reader]: 5 }, { strictReadonlyWrites: true }),
      t.update(object, { [input]: first * 3, [reader]: 5 }, { where: { id: 'a' }, multi: true, strictReadonlyWrites: true }),
    ]) expect(await refusalOf(write)).toMatchObject({ code: 'ERR_READONLY_FIELD_REJECTED' });
    expect(t.row(object, 'a')[reader]).toBe(of(first));
    expect(t.storeFor(object).has('c')).toBe(false);
  });
});

describe('expressions that read each other', () => {
  it('a field declared before the field it reads', async () => {
    await t.insert('ci_bill', [usd('a', 100), usd('b', 10)]);
    expect(['a', 'b'].map((id) => t.row('ci_bill', id).grand)).toEqual([401, 41]);
    await t.update('ci_bill', { id: 'a', amount: 300 });
    expect(t.row('ci_bill', 'a')).toMatchObject({ amount_home: 600, fee: 1200, grand: 1201 });
  });

  it('a chain of computed amounts and quantities: each home amount is of the amount stored beside it', async () => {
    const chain = (price: number) => ({
      net: price, net_home: price * 2, tax: price, tax_home: price * 2, total: price * 4,
      load: price * 2, load_kg: price * 2, charge: price * 2 + 0.5,
    });
    const made = (id: string, price: number) => ({ id, code: 'USD', day: '2026-03-01', unit: 'KGM', price });
    await t.insert('ci_chain', made('a', 10));
    expect(t.row('ci_chain', 'a')).toMatchObject(chain(10));
    await t.insert('ci_chain', [made('b', 3), made('c', 4)]);
    expect(t.row('ci_chain', 'b')).toMatchObject(chain(3));
    expect(t.row('ci_chain', 'c')).toMatchObject(chain(4));
    await t.update('ci_chain', { id: 'a', price: 30 });
    expect(t.row('ci_chain', 'a')).toMatchObject(chain(30));
    await t.update('ci_chain', { price: 7 }, { where: { id: { $in: ['a', 'b'] } }, multi: true });
    expect(t.row('ci_chain', 'a')).toMatchObject(chain(7));
    expect(t.row('ci_chain', 'b')).toMatchObject(chain(7));
  });

  it('an amount that reads its own home amount reads the one of the last save; what reads the result is right', async () => {
    await t.insert('ci_loop', { id: 'a', code: 'USD', day: '2026-03-01' });
    const seen = [];
    for (let i = 0; i < 3; i += 1) {
      await t.update('ci_loop', { id: 'a', title: `t${i}` });
      const { amount, amount_home, fee } = t.row('ci_loop', 'a');
      seen.push([amount, amount_home, fee]);
    }
    expect(seen).toEqual([[1, 2, 4], [3, 6, 12], [7, 14, 28]]);
  });
});
