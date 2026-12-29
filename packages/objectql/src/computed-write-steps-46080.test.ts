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
import { planComputedSteps } from './computed-write-steps.js';
import { applyDriverQueryInMemory } from './driver-query-in-memory.js';
import { planStoredExpressions } from './engine-top-level.js';
import { backfillStoredExpressions } from './stored-expression-backfill.js';
import { expectingInputsAsRead, storesAnExpression } from './stored-expression-fresh-row.js';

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
const PRICED = { name: 'ci_priced', fields: { ...HEAD, pieces: { type: 'number' }, cost: { type: 'number', expression: 'record.amount_home * record.pieces' }, ...amountField('amount') } };
/** `fee` is four times `n`, at most 500 and never blank, whatever it reads: a plain number, a home amount, a base quantity. */
const LIMITS = { type: 'number', required: true, max: 500 };
const OWN = { ...HEAD, note: { type: 'text', maxLength: 3 }, locked: { type: 'number', readonly: true } };
const LIMITED = [
  { name: 'ci_limit_plain', fields: { ...OWN, n: { type: 'number' }, fee: { ...LIMITS, expression: 'record.n == null ? null : record.n * 4' } } },
  { name: 'ci_limit_home', fields: { ...OWN, ...amountField('n'), fee: { ...LIMITS, expression: 'record.n_home == null ? null : record.n_home * 2' } } },
  { name: 'ci_limit_base', fields: { ...OWN, ...weightField('n'), fee: { ...LIMITS, expression: 'record.n_kg == null ? null : record.n_kg * 4000' } } },
];
/** What a computed field can be held to beside a `max`, one field for each, all from `n`; `twice` reads another of them. */
const HELD = { name: 'ci_held', fields: {
  title: { type: 'text' }, n: { type: 'number' }, m: { type: 'number' }, locked: { type: 'number', readonlyWhen: 'record.title == "closed"' },
  low: { type: 'number', min: 10, expression: 'record.n * 1' },
  word: { type: 'text', maxLength: 3, minLength: 2, expression: 'record.n == 400 ? "long" : record.n == 401 ? "x" : "ok"' },
  tier: { type: 'select', options: ['small', 'big'].map((value) => ({ value, label: value })), expression: 'record.n == 300 ? "huge" : "small"' },
  tags: { type: 'select', multiple: true, options: ['a', 'b'].map((value) => ({ value, label: value })), expression: 'record.n == 301 ? "c" : record.n == 302 ? "b" : "a"' },
  half: { type: 'number', required: true, expression: 'record.n == 303 ? null : record.n / 2.0' },
  twice: { type: 'number', max: 5000, expression: 'record.low * 10' },
  fixed: { type: 'number', max: 500, readonly: true, expression: 'record.n * 2' },
  dues: { type: 'number', max: 50, expression: 'record.locked * record.m' },
} };
const ALL = [HELD, ...LIMITED, PRICED, RATE_OBJECT, BILL, PARCEL, CHAIN, LOOP, REQUIRED, RULED];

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

describe.each(LIMITED)('an edit by id judges the own limits of a computed field: $name', ({ name }) => {
  /** A row that holds the `fee` its `n` gives, over the limit or not. */
  const hold = (n: number) => t.storeFor(name).set('a', {
    id: 'a', code: 'USD', unit: 'GRM', day: '2026-03-01', n, n_home: n * 2, n_rate: 0.5, n_kg: n / 1000, n_factor: 0.001, fee: n * 4,
  });
  /** What the write answers and what the row holds after it, once the preview has given the same answer. */
  const edit = async (patch: Row, options?: Row) => {
    const { results } = await t.engine.validate(name, { id: 'a', ...patch }, { mode: 'update' }) as any;
    const refusal = await refusalOf(t.update(name, { id: 'a', ...patch }, options));
    if (!options) expect(results[0].valid, 'the preview').toBe(refusal === null);
    return [refusal && [refusal.code, ...refusal.fields.map((f: any) => (typeof f === 'string' ? f : `${f.field} ${f.code}`))], t.row(name, 'a').fee];
  };
  const OVER = ['VALIDATION_FAILED', 'fee max_value'];

  it('refuses the value the edit would store, and only that', async () => {
    hold(100);
    expect(await edit({ n: 200 })).toEqual([OVER, 400]);
    expect(await edit({ n: 200, fee: 9 })).toEqual([OVER, 400]);
    expect(await edit({ n: null })).toEqual([['VALIDATION_FAILED', 'fee required'], 400]);
    expect(await edit({ title: 'x', fee: 900 })).toEqual([null, 400]);
    expect(await edit({ n: 125 })).toEqual([null, 500]);
  });

  it('leaves a record that is over the limit already open to other edits, and to one that brings it back', async () => {
    hold(200);
    expect(await edit({ title: 'x' })).toEqual([null, 800]);
    expect(await edit({ n: 200 })).toEqual([null, 800]);
    expect(await edit({ n: 300 })).toEqual([OVER, 800]);
    expect(await edit({ n: 50, fee: 800 })).toEqual([null, 200]);
  });

  it('answers after another wrong value and before `strictReadonlyWrites`', async () => {
    hold(100);
    expect((await edit({ n: 200, note: 'long' }))[0]).toContain('note max_length');
    for (const own of [{ locked: 9 }, { fee: 9 }]) {
      expect(await edit({ n: 200, ...own }, { strictReadonlyWrites: true })).toEqual([OVER, 400]);
      expect(await edit({ n: 100, ...own }, { strictReadonlyWrites: true })).toEqual([['ERR_READONLY_FIELD_REJECTED', Object.keys(own)[0]], 400]);
    }
  });
});

/** What a refusal says: its code, then each field with the code of its error. */
const said = (refusal: any) => refusal && [refusal.code, ...refusal.fields.map((f: any) => (typeof f === 'string' ? f : `${f.field} ${f.code}`))];

describe.each(LIMITED)('an edit by id judges a computed field on what the `beforeUpdate` hooks leave (#46864): $name', ({ name }) => {
  const OVER = ['VALIDATION_FAILED', 'fee max_value'];
  const store = (n: number, more: Row = {}) => t.storeFor(name).set('a', {
    id: 'a', title: 'old', code: 'USD', unit: 'GRM', day: '2026-03-01', n, n_home: n * 2, n_rate: 0.5, n_kg: n / 1000, n_factor: 0.001, fee: n * 4, ...more,
  });
  /** The answer of `patch` over a record of `n`, where a hook writes `hooked`, and the title, `n` and `fee` stored after it. */
  const edit = async (n: number, patch: Row, hooked: Row, options?: Row) => {
    t = await boot();
    store(n);
    t.engine.registerHook('beforeUpdate', async (ctx: any) => { Object.assign(ctx.input.data, hooked); }, { object: name });
    const refusal = await refusalOf(t.update(name, { id: 'a', ...patch }, options));
    const { title, n: held, fee } = t.row(name, 'a');
    return [said(refusal), title, held, fee];
  };

  it('refuses the value the hook brings over the limit, and stores nothing', async () => {
    expect(await edit(100, { title: 'x' }, { n: 200 })).toEqual([OVER, 'old', 100, 400]);
    expect(await edit(100, { title: 'x' }, { n: 200, title: 'hook' })).toEqual([OVER, 'old', 100, 400]);
    expect(await edit(100, { title: 'x' }, { n: null })).toEqual([['VALIDATION_FAILED', 'fee required'], 'old', 100, 400]);
    expect(await edit(100, { n: 50, fee: 200 }, { n: 200 })).toEqual([OVER, 'old', 100, 400]);
    expect(await edit(100, { title: 'x' }, { n: 200 }, { context: { isSystem: true } })).toEqual([OVER, 'old', 100, 400]);
  });

  it('refuses once what the caller brings over it, whether or not a hook runs on', async () => {
    expect(await edit(100, { n: 200 }, {})).toEqual([OVER, 'old', 100, 400]);
    expect(await edit(100, { n: 200 }, { n: 300 })).toEqual([OVER, 'old', 100, 400]);
  });

  it('stores what the hook leaves within the limit, whatever the caller or the hook sent', async () => {
    expect(await edit(100, { title: 'x' }, { n: 125 })).toEqual([null, 'x', 125, 500]);
    expect(await edit(100, { n: 200 }, { n: 120 })).toEqual([null, 'old', 120, 480]);
    expect(await edit(100, { n: null }, { n: 120 })).toEqual([null, 'old', 120, 480]);
    expect(await edit(200, { title: 'x' }, { n: 50 })).toEqual([null, 'x', 50, 200]);
    expect(await edit(100, { title: 'x', fee: 900 }, {})).toEqual([null, 'x', 100, 400]);
    expect(await edit(100, { title: 'x' }, { fee: 900 })).toEqual([null, 'x', 100, 400]);
  });

  it('leaves a record that is over the limit already open to a save that does not move the field', async () => {
    expect(await edit(200, { title: 'x' }, {})).toEqual([null, 'x', 200, 800]);
    expect(await edit(200, { title: 'x' }, { n: 200 })).toEqual([null, 'x', 200, 800]);
    expect(await edit(200, { title: 'x' }, { title: 'hook' })).toEqual([null, 'hook', 200, 800]);
    expect(await edit(200, { title: 'x' }, { fee: 9 })).toEqual([null, 'x', 200, 800]);
    expect(await edit(200, { n: 300 }, { n: 200 })).toEqual([null, 'old', 200, 800]);
    expect(await edit(200, { title: 'x' }, { n: 201 })).toEqual([OVER, 'old', 200, 800]);
    expect(await edit(200, { title: 'x', fee: 800 }, {}), 'unless the caller sends the field').toEqual([OVER, 'old', 200, 800]);
  });

  it('answers after another wrong value and before `strictReadonlyWrites`', async () => {
    expect((await edit(100, { note: 'long' }, { n: 200 }))[0]).toEqual(['VALIDATION_FAILED', 'note max_length']);
    for (const own of [{ locked: 9 }, { fee: 9 }]) {
      expect((await edit(100, own, { n: 200 }, { strictReadonlyWrites: true }))[0]).toEqual(OVER);
    }
  });

  it('is the same through every way to name one record', async () => {
    const hook = () => t.engine.registerHook('beforeUpdate', async (ctx: any) => { ctx.input.data.n = 200; }, { object: name });
    for (const write of [
      () => t.update(name, { title: 'x' }, { where: { id: 'a' } }),
      () => t.engine.updateEach(name, [{ where: { id: 'a' }, data: { title: 'x' } }]),
      () => t.engine.createContext({ isSystem: true } as any).object(name).update({ id: 'a', title: 'x' }),
    ]) {
      t = await boot();
      store(100);
      hook();
      expect(said(await refusalOf(write()))).toEqual(OVER);
      expect(t.row(name, 'a')).toMatchObject({ title: 'old', n: 100, fee: 400 });
    }
  });
});

describe('an edit by id where a hook changes the input: what else a computed field is held to (#46864)', () => {
  const HELD_ROW = { id: 'a', title: 'old', n: 100, m: 1, locked: 10, low: 100, word: 'ok', tier: 'small', tags: ['a'], half: 50, twice: 1000, fixed: 200, dues: 10 };
  const edit = async (patch: Row, hooked: Row, over: Row = {}) => {
    t = await boot();
    t.storeFor('ci_held').set('a', { ...HELD_ROW, ...over });
    t.engine.registerHook('beforeUpdate', async (ctx: any) => { Object.assign(ctx.input.data, hooked); }, { object: 'ci_held' });
    const refusal = await refusalOf(t.update('ci_held', { id: 'a', ...patch }));
    if (refusal) expect(t.row('ci_held', 'a'), 'nothing is stored').toEqual({ ...HELD_ROW, ...over });
    return said(refusal);
  };

  it.each([
    ['a minimum', 5, 'low min_value'], ['a maximum length', 400, 'word max_length'], ['a minimum length', 401, 'word min_length'],
    ['its options', 300, 'tier invalid_option'], ['the options of a list', 301, 'tags invalid_option'], ['`required`', 303, 'half required'],
    ['a field computed from a computed field', 600, 'twice max_value'],
  ])('%s', async (_what, n, error) => {
    expect(await edit({ title: 'x' }, { n })).toEqual(['VALIDATION_FAILED', error]);
    expect(await edit({ n }, {}), 'as when the caller changes it').toEqual(['VALIDATION_FAILED', error]);
    expect(await edit({ n }, { n: 100 }), 'and not where a hook puts it back').toBeNull();
  });

  it('a single value computed for a list is not refused for its shape', async () => {
    expect(await edit({ title: 'x' }, { n: 302 })).toBeNull();
    expect(t.row('ci_held', 'a').n).toBe(302);
  });

  it('a computed field that is also `readonly` is not judged, as before', async () => {
    expect(await edit({ title: 'x' }, { n: 499 })).toBeNull();
    expect(t.row('ci_held', 'a').fixed).toBe(998);
  });

  it('an input that a lock takes back out is not judged: the value stored is within the limit', async () => {
    expect(await edit({ locked: 90 }, {}, { title: 'closed' })).toBeNull();
    expect(t.row('ci_held', 'a')).toMatchObject({ locked: 10, dues: 10 });
    expect(await edit({ locked: 90 }, {})).toEqual(['VALIDATION_FAILED', 'dues max_value']);
  });

  it('a value computed on the row as it is read again for the write is judged too', async () => {
    t.storeFor('ci_held').set('a', { ...HELD_ROW });
    // Another write moves `m` after this one has read the row.
    t.engine.registerHook('beforeUpdate', async () => { t.row('ci_held', 'a').m = 10; }, { object: 'ci_held' });
    expect(said(await refusalOf(t.update('ci_held', { id: 'a', locked: 20 })))).toEqual(['VALIDATION_FAILED', 'dues max_value']);
    expect(t.row('ci_held', 'a')).toMatchObject({ locked: 10, dues: 10 });
  });
});

describe.each(LIMITED)('an update by condition judges the own limits of a computed field (#46345): $name', ({ name }) => {
  const hold = (id: string, n: number, more: Row = {}) => t.storeFor(name).set(id, {
    id, code: 'USD', unit: 'GRM', day: '2026-03-01', n, n_home: n * 2, n_rate: 0.5, n_kg: n / 1000, n_factor: 0.001, fee: n * 4, ...more,
  });
  const answer = (refusal: any) => refusal && [refusal.code, ...refusal.fields.map((f: any) => (typeof f === 'string' ? f : `${f.field} ${f.code}`))];
  /** What the update of `a` and `b` answers, and the `n` and `fee` each holds after it. */
  const edit = async (patch: Row, options?: Row) => {
    const refusal = await refusalOf(t.update(name, patch, { where: { id: { $in: ['a', 'b'] } }, multi: true, ...options }));
    return [answer(refusal), ...['a', 'b'].map((id) => [t.row(name, id).n, t.row(name, id).fee])];
  };
  const OVER = ['VALIDATION_FAILED', 'fee max_value'];

  it('refuses the value it would store on every record, and writes none', async () => {
    hold('a', 100);
    hold('b', 100);
    const kept = [[100, 400], [100, 400]];
    expect(await edit({ n: 200 })).toEqual([OVER, ...kept]);
    expect(await edit({ n: 200, fee: 9 })).toEqual([OVER, ...kept]);
    expect(await edit({ n: null })).toEqual([['VALIDATION_FAILED', 'fee required'], ...kept]);
    expect(await edit({ n: 125 })).toEqual([null, [125, 500], [125, 500]]);
  });

  it('answers as the same edit by id does, whichever record it moves', async () => {
    const start = () => { hold('a', 200); hold('b', 100); };
    for (const patch of [{ n: 200 }, { n: 300 }, { n: 50 }, { n: 50, fee: 800 }, { title: 'x' }]) {
      const byId = [];
      for (const id of ['a', 'b']) {
        start();
        byId.push(answer(await refusalOf(t.update(name, { id, ...patch }))));
      }
      start();
      expect((await edit(patch))[0], JSON.stringify(patch)).toEqual(byId.find((refusal) => refusal !== null) ?? null);
    }
  });

  it('leaves records that are over the limit already open to an update that does not move the field', async () => {
    hold('a', 200);
    hold('b', 200);
    const kept = [[200, 800], [200, 800]];
    expect(await edit({ title: 'x' })).toEqual([null, ...kept]);
    // By id the sent key keeps the field on the patch, so that edit is judged; here the column is left alone.
    expect(await edit({ title: 'x', fee: 9 })).toEqual([null, ...kept]);
    expect(await edit({ n: 200 })).toEqual([null, ...kept]);
    expect(await edit({ n: 300 })).toEqual([OVER, ...kept]);
    expect(await edit({ n: 50, fee: 800 })).toEqual([null, [50, 200], [50, 200]]);
  });

  it('judges the value of the record as it is, not the stale one it holds', async () => {
    hold('a', 200, { fee: 4 });
    hold('b', 200, { fee: 4 });
    expect(await edit({ title: 'x' })).toEqual([null, [200, 4], [200, 4]]);
    expect(await edit({ n: 201 })).toEqual([OVER, [200, 4], [200, 4]]);
  });

  it('answers after another wrong value and before `strictReadonlyWrites`', async () => {
    hold('a', 100);
    hold('b', 100);
    expect((await edit({ n: 200, note: 'long' }))[0]).toEqual(['VALIDATION_FAILED', 'note max_length']);
    for (const own of [{ locked: 9 }, { fee: 9 }]) {
      expect((await edit({ n: 200, ...own }, { strictReadonlyWrites: true }))[0]).toEqual(OVER);
      expect((await edit({ n: 125, ...own }, { strictReadonlyWrites: true }))[0]).toEqual(['ERR_READONLY_FIELD_REJECTED', Object.keys(own)[0]]);
    }
  });

  it('an update that matches no record is not refused', async () => {
    expect(await refusalOf(t.update(name, { n: 200 }, { where: { id: { $in: ['none'] } }, multi: true }))).toBeNull();
  });
});

describe('what the write says and reads', () => {
  it('a rule and `required` judge the value stored', async () => {
    expect(await refusalOf(t.insert('ci_ruled', usd('a', 200)))).toMatchObject({ code: 'VALIDATION_FAILED' });
    await t.insert('ci_ruled', usd('b', 100));
    expect(await refusalOf(t.update('ci_ruled', { id: 'b', amount: 200 }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(t.row('ci_ruled', 'b').amount).toBe(100);
    await t.insert('ci_required', usd('c', 5));
    expect(t.row('ci_required', 'c').fee).toBe(20);
  });

  it('one update of several rows is refused where the field would differ between them', async () => {
    await t.insert('ci_priced', [usd('a', 1, { pieces: 1 }), usd('b', 1, { pieces: 2 })]);
    const multi = { where: { id: { $in: ['a', 'b'] } }, multi: true };
    expect(await refusalOf(t.update('ci_priced', { amount: 5 }, multi)))
      .toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'cost', code: 'invalid_value' }] });
    expect(['a', 'b'].map((id) => [t.row('ci_priced', id).amount, t.row('ci_priced', id).cost])).toEqual([[1, 2], [1, 4]]);
  });

  it('a row whose conversion is refused leaves the rest of a row-by-row batch alone', async () => {
    const out: any = await t.engine.insertMany('ci_bill', [usd('a', 1), usd('b', 1, { code: 'JPY' }), usd('c', 2)]);
    expect(out.map((r: any) => (r.ok ? r.record.fee : r.error.code))).toEqual([4, 'ERR_EXCHANGE_RATE_MISSING', 8]);
    expect([...t.storeFor('ci_bill').keys()]).toEqual(['a', 'c']);
  });

  it('a strict caller is told about its own payload before a missing rate', async () => {
    const strictReadonlyWrites = true;
    const jpy = { code: 'JPY', amount_home: 9 };
    await t.insert('ci_bill', usd('a', 1));
    for (const write of [
      t.insert('ci_bill', usd('b', 1, jpy), { strictReadonlyWrites }),
      t.update('ci_bill', { id: 'a', ...jpy }, { strictReadonlyWrites }),
      t.update('ci_bill', jpy, { where: { id: 'a' }, multi: true, strictReadonlyWrites }),
    ]) expect(await refusalOf(write)).toMatchObject({ code: 'ERR_READONLY_FIELD_REJECTED' });
    expect(await refusalOf(t.update('ci_bill', { id: 'a', code: 'JPY' }))).toMatchObject({ code: 'ERR_EXCHANGE_RATE_MISSING' });
  });

  it('a rate is read once a write, however long the chain', async () => {
    const reads = async (write: () => Promise<unknown>) => {
      t.finds.sys_exchange_rate = 0;
      await write();
      return t.finds.sys_exchange_rate;
    };
    const made = (id: string) => ({ id, code: 'USD', day: '2026-03-01', unit: 'KGM', price: 3 });
    expect(await reads(() => t.insert('ci_chain', made('a')))).toBe(1);
    expect(await reads(() => t.insert('ci_chain', [made('b'), made('c')]))).toBe(1);
    expect(await reads(() => t.update('ci_chain', { id: 'a', price: 4 }))).toBe(1);
    expect(await reads(() => t.update('ci_chain', { price: 5 }, { where: { id: { $in: ['b', 'c'] } }, multi: true }))).toBe(1);
    expect(await reads(() => t.update('ci_chain', { id: 'a', title: 'x' }))).toBe(0);
  });

  it('a payload that moves the field through a conversion reads the row again, or compares its inputs', () => {
    const plan = planStoredExpressions(BILL);
    for (const key of ['amount', 'code', 'day']) expect(storesAnExpression(plan, { [key]: 1 }, BILL), key).toBe(true);
    expect(storesAnExpression(plan, { title: 'x' }, BILL)).toBe(false);
    const stored = { id: 'a', title: 't', code: 'USD', day: '2026-03-01', unit: null, amount: 1, amount_home: 2, amount_rate: 0.5, fee: 4, grand: 5 };
    expect(expectingInputsAsRead(undefined, plan, { amount: 3, amount_home: 6, amount_rate: 0.5, fee: 12, grand: 13 }, stored, BILL))
      .toEqual({ code: 'USD', day: '2026-03-01' });
  });
});

describe('`validate()` answers as the write does', () => {
  const verdict = async (object: string, row: Row, mode: 'insert' | 'update') => {
    const drops: string[] = [];
    const { results } = await t.engine.validate(object, row, { mode, onFieldsDropped: (e: any) => drops.push(...e.fields) }) as any;
    return [results[0].valid, results[0].errors.map((e: any) => e.code), drops];
  };

  it('a new row', async () => {
    expect(await verdict('ci_required', usd('a', 5), 'insert')).toEqual([true, [], []]);
    expect(await verdict('ci_ruled', usd('a', 100, { fee: 400 }), 'insert')).toEqual([true, [], []]);
    expect(await verdict('ci_ruled', usd('a', 100, { fee: 5 }), 'insert')).toEqual([true, [], ['fee']]);
    expect((await verdict('ci_ruled', usd('a', 200), 'insert'))[0]).toBe(false);
    // The missing rate, not that the field computed from it is blank.
    expect(await verdict('ci_required', usd('a', 5, { code: 'JPY' }), 'insert')).toEqual([false, ['ERR_EXCHANGE_RATE_MISSING'], []]);
    expect(await verdict('ci_parcel', grams('a', 5, { freight: 9 }), 'insert')).toEqual([true, [], ['freight']]);
  });

  it('a change of a stored row', async () => {
    await t.insert('ci_ruled', usd('a', 100));
    await t.insert('ci_parcel', grams('p', 1000));
    expect((await verdict('ci_ruled', { id: 'a', amount: 200 }, 'update'))[0]).toBe(false);
    expect(await verdict('ci_ruled', { id: 'a', amount: 50, fee: 200 }, 'update')).toEqual([true, [], []]);
    expect(await verdict('ci_ruled', { id: 'a', amount: 50, fee: 400 }, 'update')).toEqual([true, [], ['fee']]);
    expect(await verdict('ci_ruled', { id: 'a', code: 'JPY' }, 'update')).toEqual([false, ['ERR_EXCHANGE_RATE_MISSING'], []]);
    expect(await verdict('ci_parcel', { id: 'p', weight: 2000, freight: 6 }, 'update')).toEqual([true, [], []]);
  });

  it('a field that would tell of a column the caller cannot read is not judged', async () => {
    await t.insert('ci_ruled', usd('a', 100));
    const hide = (name: string) => t.engine.registerMiddleware(async (ctx: any, next: any) => {
      await next();
      if (ctx.operation === 'findOne' && !ctx.context?.isSystem && ctx.result) delete ctx.result[name];
    }, { object: 'ci_ruled' });
    hide('code');
    expect(await verdict('ci_ruled', { id: 'a', fee: 1 }, 'update'), 'converts nothing').toEqual([true, [], ['fee']]);
    expect((await verdict('ci_ruled', { id: 'a', amount: 1, fee: 1 }, 'update'))[2], 'converts by the code').toEqual([]);
  });
});

it('rows stored before the fix are repaired by the stored-expression run with `changed`', async () => {
  const store = t.storeFor('ci_bill');
  store.set('new', { id: 'new', code: 'USD', day: '2026-03-01', amount: 100, amount_home: 200, amount_rate: 0.5, fee: null, grand: null });
  store.set('old', { id: 'old', code: 'USD', day: '2026-03-01', amount: 300, amount_home: 600, amount_rate: 0.5, fee: 400, grand: 401 });
  const log = { info: () => {}, warn: () => {} };
  const run = { objects: ['ci_bill'], changed: true, apply: true };
  expect(await backfillStoredExpressions(t.engine as any, log, run)).toMatchObject({ writtenRows: 2, failures: [] });
  expect(['new', 'old'].map((id) => [t.row('ci_bill', id).fee, t.row('ci_bill', id).grand])).toEqual([[400, 401], [1200, 1201]]);
  expect(await backfillStoredExpressions(t.engine as any, log, run)).toMatchObject({ writtenRows: 0, nullRows: 0, staleRows: 0 });
});

describe('planComputedSteps', () => {
  const names = (object: { fields: unknown }) => {
    const { first, rounds, finish } = planComputedSteps(planStoredExpressions(object), object);
    const of = (c: any) => [...c.homeAmounts.map((e: any) => e.amountField), ...c.baseQuantities.map((e: any) => e.quantityField)];
    return [first.map((e) => e.name), ...rounds.map((r) => [of(r), r.expressions.map((e) => e.name)]), of(finish)];
  };

  it('each value after what it reads', () => {
    expect(names(CHAIN)).toEqual([['net'], [['net'], ['tax']], [['tax'], ['total', 'load']], [['load'], ['charge']], []]);
    expect(names(BILL)).toEqual([[], [['amount'], ['fee', 'grand']], []]);
  });

  it('nothing moves on an object where no expression reads a converted value', () => {
    const plan = planStoredExpressions({ fields: { b: { type: 'number', expression: 'record.a' }, a: { type: 'number', expression: 'record.n' } } });
    const steps = planComputedSteps(plan, { fields: { ...HEAD, ...amountField('amount'), ...weightField('weight') } });
    expect(steps.first).toBe(plan);
    expect(steps.rounds).toEqual([]);
    expect([steps.finish.homeAmounts.length, steps.finish.baseQuantities.length]).toEqual([1, 1]);
  });

  it('a conversion nothing waits for comes last, and one on a cycle after the expression it converts', () => {
    expect(names({ fields: { ...HEAD, ...amountField('late', { expression: 'record.amount_home' }), ...amountField('amount') } }))
      .toEqual([[], [['amount'], ['late']], ['late']]);
    expect(names(LOOP)).toEqual([['amount'], [['amount'], ['fee']], []]);
    // Through a third field: `amount` after the `half` it reads (#46355), and the conversion after both.
    expect(names({ fields: { ...HEAD, ...amountField('amount', { expression: 'record.half' }), half: { type: 'number', expression: 'record.amount_home / 2.0' } } }))
      .toEqual([['half', 'amount'], ['amount']]);
  });
});
