// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46052: a create that leaves out a field its stored `expression` reads
 * stores the value a create sending `null` stores, and the value the next
 * update of the row computes.
 *
 * An insert computed the expression over the payload alone, so a declared
 * field the caller left out was an absent key: the evaluator answered `No such
 * key`, and the row was stored with no value until somebody edited it. The
 * field now reads `null` there (`insertRowBlanks`), and so does one that a stored
 * row lacks because its driver keeps written keys only (`storedRowBlanks`). What has no value
 * YET stays absent: a record number, a column the driver fills, a home amount.
 *
 * Real engine, over a driver in the two shapes drivers have: `full` answers
 * every declared column of a row, as SQL does; `sparse` answers the keys that
 * were written, as memory and mongodb do. Over HTTP and SQLite:
 * `packages/runtime/src/stored-expression-blank-field-46052.integration.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectQL } from './engine.js';
import { insertRowBlanks, readRowBlanks, storedRowBlanks } from './declared-fields.js';
import { backfillStoredExpressions } from './stored-expression-backfill.js';

type Row = Record<string, any>;

const AMOUNT = 'double(round(record.quantity * record.price * (100 - coalesce(record.discount, 0)))) / 100';

const LINE = {
  name: 'nline',
  fields: {
    name: { type: 'text' },
    quantity: { type: 'number' },
    price: { type: 'number', scale: 2 },
    discount: { type: 'number' },
    amount: { type: 'number', scale: 2, expression: AMOUNT },
    // Read through `has()`: true on every stored row, so true on a create too.
    said: { type: 'text', expression: 'has(record.discount) ? "has" : "absent"' },
    shipped_on: { type: 'date' },
    state: { type: 'text', expression: 'record.shipped_on == null ? "open" : "shipped"' },
    label_text: { type: 'text', expression: '"n: " + coalesce(record.name, "none")' },
  },
};

/** An expression naming a field the object does not declare. */
const TYPO = {
  name: 'ntypo',
  fields: {
    discount: { type: 'number' },
    amount: { type: 'number', expression: '10 - coalesce(record.discuont, 0)' },
  },
};

const NUMBERED = {
  name: 'nnumbered',
  fields: {
    subject: { type: 'text' },
    code: { type: 'autonumber', format: 'N-{000}' },
    title: { type: 'text', expression: 'coalesce(record.code, "no number") + " " + coalesce(record.subject, "no subject")' },
  },
};

const MIXED = {
  name: 'nmixed',
  fields: {
    parent: { type: 'lookup', reference: 'nparent' },
    parent_name: { type: 'text', expression: 'record.parent.?name.orValue("no parent")' },
    parent_strict: { type: 'text', expression: 'record.parent.name' },
    // Not blank in the row: the driver stamps it.
    created_note: { type: 'text', expression: 'record.created_at == null ? "never" : "stamped"' },
    twice: { type: 'formula', expression: '2 * coalesce(record.size, 0)' },
    size: { type: 'number' },
    from_formula: { type: 'number', expression: 'coalesce(record.twice, 0) + 1' },
    level: { type: 'number', defaultValue: 5 },
    level_note: { type: 'text', expression: 'record.level == null ? "none" : "level " + string(int(record.level))' },
    pin: { type: 'text', internal: true },
    pin_note: { type: 'text', expression: 'record.pin == null ? "no pin" : "pin"' },
    // Declared before the field it reads, so an insert's first pass meets it uncomputed.
    late: { type: 'number', expression: 'coalesce(record.computed_later, 0) + 1' },
    computed_later: { type: 'number', expression: 'coalesce(record.size, 0) + 10' },
  },
};
/** A stored `net` in the two spellings: one handles the blank, one guards with `has()`, which is no guard for it. */
const NET = (name: string, guard: 'has' | 'coalesce', required = true) => ({
  name,
  fields: {
    note: { type: 'text' },
    price: { type: 'number' },
    discount: { type: 'number' },
    net: { type: 'number', required, expression: guard === 'has' ? 'has(record.discount) ? record.price - record.discount : record.price' : 'record.price - coalesce(record.discount, 0)' },
  },
});
const SECRETIVE = {
  name: 'nsecretive',
  fields: {
    note: { type: 'text' },
    pin: { type: 'text', internal: true },
    pin_note: { type: 'text', expression: 'record.pin == null ? "no pin" : "pin"' },
  },
};
const PARENT = { name: 'nparent', fields: { name: { type: 'text' } } };

const ALL = [LINE, TYPO, NUMBERED, MIXED, SECRETIVE, PARENT, NET('nstrict', 'coalesce'), NET('nstricthas', 'has'), NET('nloosehas', 'has', false)];

/** What `driver.create` / `bulkCreate` was handed, and a store in one of the two row shapes. */
function makeDriver(shape: 'full' | 'sparse') {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => stores.get(o) ?? stores.set(o, new Map()).get(o)!;
  const payloads: Row[] = [];
  const answer = (object: string, row: Row | undefined): Row | null => {
    if (!row) return null;
    if (shape === 'sparse') return { ...row };
    const fields = (ALL.find((o) => o.name === object)?.fields ?? {}) as Record<string, { type: string }>;
    const blank = Object.fromEntries(Object.keys(fields).filter((n) => fields[n].type !== 'formula').map((n) => [n, null]));
    return { ...blank, ...row };
  };
  const matches = (row: Row, where: any): boolean => !where || Object.entries(where).every(([k, v]: [string, any]) => {
    if (k === '$and') return v.every((w: any) => matches(row, w));
    if (v !== null && typeof v === 'object') return '$in' in v ? v.$in.includes(row[k]) : '$gt' in v ? row[k] > v.$gt : true;
    return (row[k] ?? null) === v;
  });
  let n = 0;
  const driver: any = {
    name: 'fake', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) {
      const rows = [...storeFor(object).values()].filter((r) => matches(r, ast?.where));
      const page = typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
      return page.map((r) => answer(object, r)!);
    },
    async findOne(object: string, ast: any) {
      return answer(object, [...storeFor(object).values()].find((r) => matches(r, ast?.where)));
    },
    async create(object: string, data: Row) {
      payloads.push({ ...data });
      const id = data.id ?? `r${(n += 1)}`;
      storeFor(object).set(id, { ...data, id, created_at: data.created_at ?? '2026-01-01T00:00:00.000Z' });
      return answer(object, storeFor(object).get(id));
    },
    async update(object: string, id: string, data: Row) {
      storeFor(object).set(id, { ...storeFor(object).get(id), ...data, id });
      return answer(object, storeFor(object).get(id));
    },
    async updateMany(object: string, ast: any, data: Row) {
      const hit = [...storeFor(object).values()].filter((r) => matches(r, ast?.where));
      for (const row of hit) storeFor(object).set(row.id, { ...row, ...data, id: row.id });
      return hit.length;
    },
    async delete(object: string, id: string) { return storeFor(object).delete(id); },
    async count(object: string) { return storeFor(object).size; },
    async bulkCreate(object: string, rows: Row[]) { return Promise.all(rows.map((r) => driver.create(object, r))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, storeFor, payloads };
}

async function boot(shape: 'full' | 'sparse' = 'full') {
  const engine = new ObjectQL();
  const made = makeDriver(shape);
  engine.registerDriver(made.driver, true);
  await engine.init();
  for (const schema of ALL) engine.registry.registerObject(schema as any, 'test');
  const warn = vi.spyOn((engine as any).logger, 'warn');
  /** `field: first line of the evaluator's error`, per reported fault. */
  const faults = () => warn.mock.calls
    .filter((call) => String(call[0]).includes('could not be evaluated, so it reads null'))
    .map((call: any[]) => `${call[1].field}: ${String(call[1].error).split('\n', 1)[0]}`);
  const stored = (object: string, id: string) => made.storeFor(object).get(id)!;
  return { engine, ...made, faults, stored };
}

describe.each(['full', 'sparse'] as const)('a create leaves a field out, over a driver answering %s rows', (shape) => {
  it('stores what a create sending null stores, and the next update computes the same', async () => {
    const { engine, stored, faults } = await boot(shape);
    const left: any = await engine.insert('nline', { quantity: 3, price: 25.5 });
    const sent: any = await engine.insert('nline', { quantity: 3, price: 25.5, discount: null, shipped_on: null, name: null });
    const computed = (id: string) => {
      const { amount, said, state, label_text } = stored('nline', id);
      return { amount, said, state, label_text };
    };
    expect(computed(left.id)).toEqual({ amount: 76.5, said: 'has', state: 'open', label_text: 'n: none' });
    expect(computed(sent.id)).toEqual(computed(left.id));
    expect(left.amount).toBe(76.5);

    await engine.update('nline', { id: left.id, name: 'x' });
    expect(computed(left.id)).toEqual({ amount: 76.5, said: 'has', state: 'open', label_text: 'n: x' });
    expect(faults()).toEqual([]);
  });

  it('a batch, and a batch in partial mode: every row it stores', async () => {
    const { engine, storeFor } = await boot(shape);
    const rows = () => [{ quantity: 3, price: 25.5 }, { quantity: 2, price: 10, discount: 50 }, { quantity: 1, price: 4, discount: null }];
    const out: any = await engine.insert('nline', rows());
    expect(out.map((r: Row) => r.amount)).toEqual([76.5, 10, 4]);

    const partial: any = await (engine as any).insertMany('nline', [...rows(), { quantity: 1, nope: 1 }]);
    expect(partial.map((r: any) => (r.ok ? r.record.amount : 'refused'))).toEqual([76.5, 10, 4, 'refused']);
    expect([...storeFor('nline').values()].map((r) => r.amount)).toEqual([76.5, 10, 4, 76.5, 10, 4]);
  });

  it('a by-id update and a predicate update of a row holding no such key keep its value', async () => {
    const { engine, stored } = await boot(shape);
    const a: any = await engine.insert('nline', { quantity: 3, price: 25.5 });
    await engine.update('nline', { name: 'y' }, { where: { quantity: 3 }, multi: true });
    expect(stored('nline', a.id)).toMatchObject({ name: 'y', amount: 76.5, state: 'open' });
    await engine.update('nline', { id: a.id, quantity: 4 });
    expect(stored('nline', a.id).amount).toBe(102);
  });

  it('an internal field left out: the create, a by-id edit and a predicate edit of another field agree', async () => {
    const { engine, stored, faults } = await boot(shape);
    const a: any = await engine.insert('nsecretive', { note: 'a' });
    expect(stored('nsecretive', a.id).pin_note).toBe('no pin');
    await engine.update('nsecretive', { id: a.id, note: 'b' });
    expect(stored('nsecretive', a.id)).toMatchObject({ note: 'b', pin_note: 'no pin' });
    await engine.update('nsecretive', { note: 'c' }, { where: { note: 'b' }, multi: true });
    expect(stored('nsecretive', a.id)).toMatchObject({ note: 'c', pin_note: 'no pin' });
    expect(faults()).toEqual([]);
  });

  // Over `sparse` rows an edit answered `has()` false before, and computed the value.
  it('an edit of a stored row whose expression guards with `has()` alone: no value, as on a create', async () => {
    const { engine, storeFor, stored } = await boot(shape);
    storeFor('nstricthas').set('old', { id: 'old', price: 5, net: 5 });
    await expect(engine.update('nstricthas', { id: 'old', note: 'x' }))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'net', code: 'required' }] });
    expect(stored('nstricthas', 'old')).toEqual({ id: 'old', price: 5, net: 5 });

    storeFor('nloosehas').set('old', { id: 'old', price: 5, net: 5 });
    await engine.update('nloosehas', { id: 'old', note: 'x' });
    expect(stored('nloosehas', 'old')).toMatchObject({ note: 'x', net: null });
  });
});

describe('what the driver and the caller are handed', () => {
  it('no key the create left out: neither the payload nor the hook sees the null', async () => {
    const { engine, payloads } = await boot('sparse');
    const seen: Row[] = [];
    engine.registerHook('beforeInsert', async (ctx: any) => { seen.push({ ...ctx.input.data }); }, { object: 'nline' });
    await engine.insert('nline', { quantity: 3, price: 25.5 });
    const keys = ['amount', 'label_text', 'price', 'quantity', 'said', 'state'];
    expect(Object.keys(payloads[0]).sort()).toEqual(keys);
    expect(Object.keys(seen[0]).sort()).toEqual(keys);
    // The hook is handed the value the write stores.
    expect(seen[0].amount).toBe(76.5);
  });

  it('a field a hook fills, and one a hook takes away, are computed as the row stores them', async () => {
    const { engine, stored } = await boot();
    engine.registerHook('beforeInsert', async (ctx: any) => {
      const data = ctx.input.data;
      if (data.name === 'fill') data.discount = 10;
      if (data.name === 'drop') delete data.discount;
    }, { object: 'nline' });
    const fill: any = await engine.insert('nline', { name: 'fill', quantity: 1, price: 100 });
    const drop: any = await engine.insert('nline', { name: 'drop', quantity: 1, price: 100, discount: 40 });
    expect(stored('nline', fill.id).amount).toBe(90);
    expect(stored('nline', drop.id).amount).toBe(100);
  });
});

describe('a required stored field answers for the value it has over the row as stored', () => {
  it('is stored where the expression handles the blank', async () => {
    const { engine, stored } = await boot();
    const left: any = await engine.insert('nstrict', { price: 5 });
    expect(stored('nstrict', left.id).net).toBe(5);
  });

  it('is refused where `has()` alone guards it, by a field left out as by a null sent', async () => {
    const { engine, storeFor } = await boot();
    for (const row of [{ price: 5 }, { price: 5, discount: null }]) {
      await expect(engine.insert('nstricthas', row)).rejects.toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'net', code: 'required' }] });
    }
    expect(storeFor('nstricthas').size).toBe(0);
  });
});

describe('what is not blank stays absent', () => {
  it('an undeclared field still stores null, and is reported once', async () => {
    const { engine, stored, faults } = await boot();
    const a: any = await engine.insert('ntypo', { discount: 3 });
    await engine.insert('ntypo', [{}, {}]);
    expect(stored('ntypo', a.id).amount).toBeNull();
    expect(faults()).toEqual(['amount: No such key: discuont']);
  });

  it('a record number is waited for, and the field left out beside it reads null', async () => {
    const { engine, stored, faults } = await boot();
    const a: any = await engine.insert('nnumbered', {});
    const [b, c]: any = await engine.insert('nnumbered', [{ subject: 's' }, {}]);
    expect([a, b, c].map((r) => stored('nnumbered', r.id).title))
      .toEqual(['N-001 no subject', 'N-002 s', 'N-003 no subject']);
    expect(faults()).toEqual([]);
  });

  it('a record number the driver issues inside create() is never read as blank', async () => {
    const { engine, driver, stored } = await boot();
    driver.supports = { autonumber: true };
    const a: any = await engine.insert('nnumbered', { subject: 's' });
    expect(stored('nnumbered', a.id).title).toBeNull();
  });

  it('a column the driver fills, a formula, and a default a hook deleted', async () => {
    const { engine, stored, faults } = await boot();
    engine.registerHook('beforeInsert', async (ctx: any) => { delete ctx.input.data.level; }, { object: 'nmixed' });
    const a: any = await engine.insert('nmixed', { size: 4 });
    expect(stored('nmixed', a.id)).toMatchObject({ created_note: null, from_formula: null, level_note: null });
    expect(faults()).toEqual(expect.arrayContaining([
      'created_note: No such key: created_at', 'from_formula: No such key: twice', 'level_note: No such key: level',
    ]));
    // The formula field on the answer is computed over the row as stored.
    expect(a.twice).toBe(8);
  });

  it('an empty reference, an internal field and a stored field not computed yet', async () => {
    const { engine, stored } = await boot();
    const [left, sent]: any = await engine.insert('nmixed', [{}, { parent: null, size: null, pin: null }]);
    const of = (id: string) => {
      const { parent_name, parent_strict, pin_note, late, computed_later } = stored('nmixed', id);
      return { parent_name, parent_strict, pin_note, late, computed_later };
    };
    expect(of(left.id)).toEqual({ parent_name: 'no parent', parent_strict: null, pin_note: 'no pin', late: 11, computed_later: 10 });
    expect(of(sent.id)).toEqual(of(left.id));
  });

  it('the backfill never reads a withheld internal field as blank', async () => {
    const { engine, storeFor } = await boot();
    const a: any = await engine.insert('nmixed', { pin: '1234' });
    storeFor('nmixed').set(a.id, { ...storeFor('nmixed').get(a.id), pin_note: null });
    const [row] = await engine.find('nmixed', { context: { isSystem: true } });
    expect(row).not.toHaveProperty('pin');
    const [values] = await engine.computeStoredExpressionsOver('nmixed', [row], undefined, () => {});
    expect(values.pin_note).toBeNull();
  });
});

describe('the rows stored blank until now', () => {
  it('the backfill finds a row holding NULL where the expression has a value, and fills it', async () => {
    const { engine, storeFor, stored } = await boot();
    storeFor('nline').set('old', { id: 'old', quantity: 3, price: 25.5, amount: null, updated_at: '2026-01-01T00:00:00.000Z' });
    const logger = { info: () => {}, warn: () => {} };
    const dry = await backfillStoredExpressions(engine as any, logger, { objects: ['nline'], field: 'amount' });
    expect(dry.fields).toMatchObject([{ object: 'nline', field: 'amount', nullRows: 1 }]);
    expect(stored('nline', 'old').amount).toBeNull();
    await backfillStoredExpressions(engine as any, logger, { objects: ['nline'], field: 'amount', apply: true });
    expect(stored('nline', 'old').amount).toBe(76.5);
  });
});

describe('which columns read as null', () => {
  const schema = {
    name: 'nwide',
    fields: {
      note: { type: 'text' }, organization_id: { type: 'lookup' }, code: { type: 'autonumber' }, f: { type: 'formula', expression: '1' },
      home: { type: 'currency' }, literal: { type: 'number', defaultValue: 1 }, now: { type: 'datetime', defaultValue: 'NOW()' },
      actor: { type: 'text', defaultValue: 'current_user' }, cel: { type: 'number', defaultValue: { dialect: 'cel', source: '1' } },
      stored: { type: 'number', expression: '1' }, pin: { type: 'text', internal: true },
      tags: { type: 'multiselect', defaultValue: 'a' },
    },
  };

  it('on the row an insert stores', () => {
    expect(Object.keys(insertRowBlanks(schema, ['home'])!)).toEqual(['note', 'actor', 'cel', 'pin', 'tags']);
  });

  it('on a stored row, and on one that came through a read, which has taken an internal field out', () => {
    const read = ['actor', 'cel', 'code', 'created_at', 'home', 'id', 'literal', 'note', 'now', 'organization_id', 'tags', 'updated_at'];
    expect(Object.keys(readRowBlanks(schema)!).sort()).toEqual(read);
    expect(Object.keys(storedRowBlanks(schema)!).sort()).toEqual([...read, 'pin'].sort());
  });

  it('none on a create into an external object, whose column defaults are the remote\'s', () => {
    expect(insertRowBlanks({ ...schema, external: { writable: true } } as any, [])).toEqual({});
  });

  it('no answer without a field map', () => {
    expect(insertRowBlanks({}, [])).toBeUndefined();
    expect(storedRowBlanks(undefined)).toBeUndefined();
    expect(readRowBlanks(undefined)).toBeUndefined();
  });
});
