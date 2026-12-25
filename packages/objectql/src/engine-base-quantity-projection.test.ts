// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0158 U7 R2] The write-time base quantity through the engine's own seams:
// insert, insertMany, by-id update, predicate update, the validate() preview,
// hooks, validation rules and roll-ups. On the in-memory face, as
// `engine-unit-code-membership.test.ts` is; the same seams over a database,
// with `increment` and the platform's own `sys_unit`, are dogfood's
// `base-quantity-projection.test.ts`. What one projection computes is
// `base-quantity-projection.test.ts`'s.

import { vi, describe, it, expect, beforeEach } from 'vitest';
import { ObjectQL } from './engine.js';
import { applyDriverQueryInMemory } from './driver-query-in-memory.js';

function makeDriver() {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  const finds: Record<string, number> = {};
  let n = 0;
  const select = (object: string, ast: any) =>
    applyDriverQueryInMemory(Array.from(storeFor(object).values()), {
      where: ast?.where, orderBy: ast?.orderBy, limit: ast?.limit, offset: ast?.offset,
    });
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) {
      finds[object] = (finds[object] ?? 0) + 1;
      return select(object, ast).map((r) => ({ ...r }));
    },
    async findOne(object: string, ast: any) {
      const [hit] = select(object, { ...ast, limit: 1 });
      return hit ? { ...hit } : null;
    },
    async create(object: string, data: Record<string, unknown>) {
      n += 1;
      const id = (data.id as string) ?? `r_${n}`;
      const row = { ...data, id };
      storeFor(object).set(id, row);
      return { ...row };
    },
    async update(object: string, id: string, data: Record<string, unknown>) {
      const s = storeFor(object);
      const row = { ...s.get(id), ...data, id };
      s.set(id, row);
      return { ...row };
    },
    async updateMany(object: string, ast: any, data: Record<string, unknown>) {
      const s = storeFor(object);
      const hits = select(object, ast);
      for (const r of hits) s.set(r.id as string, { ...s.get(r.id as string), ...data });
      return hits.length;
    },
    async delete(object: string, id: string) { return storeFor(object).delete(id); },
    async deleteMany(object: string, ast: any) {
      const s = storeFor(object);
      const hits = select(object, ast);
      for (const r of hits) s.delete(r.id as string);
      return hits.length;
    },
    async count(object: string, ast: any) { return select(object, ast).length; },
    async bulkCreate(object: string, rows: Record<string, unknown>[]) {
      return Promise.all(rows.map((r) => this.create(object, r)));
    },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, storeFor, finds };
}

const ORG = 'org_a';
const SYSTEM = { context: { isSystem: true, tenantId: ORG } } as const;
const USER = { context: { userId: 'u1', tenantId: ORG } } as const;
const MULTI = { where: { sheet: 'S1' }, multi: true } as const;

const UNIT_OBJECT = {
  name: 'sys_unit',
  fields: {
    code: { type: 'text' }, dimension: { type: 'text' }, ratio: { type: 'number', scale: 12 },
    retired: { type: 'boolean' }, organization_id: { type: 'text' },
  },
};

/** The line of the docs page, with the page's own rule, and a fixed base unit beside it for a roll-up. */
const LINE = {
  name: 'bq_line',
  fields: {
    sheet: { type: 'text' }, note: { type: 'text' }, item: { type: 'text' },
    head: { type: 'lookup', reference: 'bq_sheet' },
    quantity: { type: 'number', scale: 5, unitConfig: {
      unitMode: 'record', unitField: 'unit_code',
      baseQuantity: { field: 'base_quantity', factorField: 'units_per_pack', factorUsedField: 'base_factor' },
    } },
    unit_code: { type: 'text' },
    units_per_pack: { type: 'number', scale: 5 },
    base_unit_code: { type: 'text' },
    base_quantity: { type: 'number', scale: 3, readonly: true, unitConfig: { unitMode: 'record', unitField: 'base_unit_code' } },
    base_factor: { type: 'number', scale: 12, readonly: true },
    weight: { type: 'number', scale: 3, unitConfig: {
      unitMode: 'record', unitField: 'weight_unit', baseQuantity: { field: 'weight_kg', factorUsedField: 'weight_factor' },
    } },
    weight_unit: { type: 'text' },
    weight_kg: { type: 'number', scale: 3, readonly: true, unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
    weight_factor: { type: 'number', scale: 12, readonly: true },
    crates: { type: 'number' },
    tare: { type: 'number', readonly: true, expression: 'record.crates * 2.0', unitConfig: {
      unitMode: 'record', unitField: 'weight_unit', baseQuantity: { field: 'tare_kg', factorUsedField: 'tare_factor' },
    } },
    tare_kg: { type: 'number', scale: 3, readonly: true, unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
    tare_factor: { type: 'number', scale: 12, readonly: true },
  },
  validations: [{
    type: 'script', name: 'whole_pieces', severity: 'error', message: 'This line must come out in whole pieces.',
    condition: "record.base_unit_code == 'H87' && record.base_quantity != null && record.base_quantity != floor(record.base_quantity)",
  }],
};
const total = (field: string) =>
  ({ type: 'summary', summaryOperations: { object: 'bq_line', field, function: 'sum', relationshipField: 'head' } });
const SHEET = { name: 'bq_sheet', fields: { total_kg: total('weight_kg'), total_tare: total('tare_kg') } };

const box = (quantity: unknown, units_per_pack: unknown = 200) =>
  ({ quantity, unit_code: 'XBX', units_per_pack, base_unit_code: 'H87' });

async function boot() {
  const engine = new ObjectQL();
  const d = makeDriver();
  engine.registerDriver(d.driver, true);
  await engine.init();
  for (const object of [UNIT_OBJECT, SHEET, LINE]) engine.registry.registerObject(object as any);
  d.storeFor('sys_unit').set('u1', { id: 'u1', code: 'JIN1', dimension: 'mass', ratio: '0.5', retired: false, organization_id: ORG });
  const line = (id: string) => d.storeFor('bq_line').get(id);
  const insert = (row: Row, options: object = SYSTEM) => engine.insert('bq_line', row, options as never);
  const update = (patch: Row, options: object = {}) => engine.update('bq_line', patch, { ...SYSTEM, ...options } as never);
  return { engine, ...d, line, insert, update };
}
type Row = Record<string, unknown>;
type Thrown = { message?: string; code?: string; status?: number; field?: string; fields?: Array<{ field: string }> } | null;
const refusalOf = (p: Promise<unknown>): Promise<Thrown> => p.then(() => null, (e) => e as Thrown);

let t: Awaited<ReturnType<typeof boot>>;
beforeEach(async () => { t = await boot(); });

describe('insert', () => {
  it('stores the base quantity and the factor used; a caller\'s own numbers for them never stand', async () => {
    await t.insert({ id: 'a', ...box(1.5), base_quantity: 9, base_factor: 9 });
    await t.insert({ id: 'b', ...box(2), base_quantity: 9 }, USER);
    expect(t.line('a')).toMatchObject({ base_quantity: 300, base_factor: 200 });
    expect(t.line('b')).toMatchObject({ base_quantity: 400, base_factor: 200 });
  });

  it('converts a batch by the organization\'s own ratio over one read of its units', async () => {
    const before = t.finds.sys_unit ?? 0;
    await t.engine.insert('bq_line', [{ id: 'a', weight: 3, weight_unit: 'JIN1' }, { id: 'b', weight: 500, weight_unit: 'GRM' }] as never, SYSTEM as never);
    expect(t.line('a')).toMatchObject({ weight_kg: 1.5, weight_factor: 0.5 });
    expect(t.line('b')).toMatchObject({ weight_kg: 0.5, weight_factor: 0.001 });
    // One for the conversion and one for the membership check.
    expect((t.finds.sys_unit ?? 0) - before).toBe(2);
  });

  it('refuses a missing factor and writes nothing; insertMany leaves that row out alone', async () => {
    expect(await refusalOf(t.insert({ id: 'a', ...box(1, null) }))).toMatchObject({ code: 'ERR_UNIT_FACTOR_MISSING', status: 400, field: 'units_per_pack' });
    expect(t.storeFor('bq_line').size).toBe(0);
    const outcomes = await t.engine.insertMany('bq_line', [{ id: 'a', ...box(1, null) }, { id: 'b', ...box(1) }] as never, SYSTEM as never);
    expect(outcomes.map((o: any) => [o.ok, o.error?.code])).toEqual([[false, 'ERR_UNIT_FACTOR_MISSING'], [true, undefined]]);
    expect([...t.storeFor('bq_line').values()].map((r) => [r.id, r.base_quantity])).toEqual([['b', 200]]);
  });

  it('refuses a quantity an extension declared with a wrong pointer, instead of storing it with no base quantity', async () => {
    t.engine.registry.registerObject({ name: 'bq_line', fields: {
      returned: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit_code', baseQuantity: { field: 'base_returned', factorUsedField: 'returned_factor' } } },
    } } as any, 'com.example.returns', undefined, 'extend');
    const e = await refusalOf(t.insert({ id: 'a', returned: 1, unit_code: 'H87' }));
    expect(e).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'returned' }], message: expect.stringContaining("names 'base_returned'") });
    await t.insert({ id: 'b', ...box(1) });
    expect([...t.storeFor('bq_line').values()].map((r) => [r.id, r.base_quantity])).toEqual([['b', 200]]);
  });

  it('leaves a field alone that an extension names as a base field without a unit, but for the quantity itself', async () => {
    t.engine.registry.registerObject({ name: 'bq_line', fields: {
      cases: { type: 'number' },
      returned: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit_code', baseQuantity: { field: 'cases', factorUsedField: 'units_per_pack' } } },
    } } as any, 'com.example.returns', undefined, 'extend');
    await t.insert({ id: 'a', sheet: 'S1', cases: 1, ...box(1) });
    expect(t.line('a')).toMatchObject({ cases: 1 });
    // As on a row stored before the declaration.
    for (const returned of [null, 1]) {
      Object.assign(t.line('a')!, { returned });
      await t.update({ id: 'a', cases: 2 });
      expect(t.line('a')).toMatchObject({ cases: 2, units_per_pack: 200 });
      await t.update({ cases: 3, units_per_pack: 100 }, MULTI);
      expect(t.line('a')).toMatchObject({ cases: 3, units_per_pack: 100, base_quantity: 100 });
      await t.update({ id: 'a', units_per_pack: 200 });
    }
    expect(await refusalOf(t.update({ id: 'a', returned: 1 }))).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'returned' }] });
    // The unit may serve another quantity, so its change is stored; the refused one converts nothing.
    await t.update({ id: 'a', unit_code: 'H87', units_per_pack: null });
    expect(t.line('a')).toMatchObject({ unit_code: 'H87', base_quantity: 1, returned: 1, cases: 3 });
  });

  it('an extension that declares the object\'s own result again is refused its quantity, and the object keeps its own', async () => {
    const extend = (fields: object) => t.engine.registry.registerObject({ name: 'bq_line', fields } as any, 'com.example.returns', undefined, 'extend');
    const results = (field: string, factorUsedField: string) =>
      ({ type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit_code', baseQuantity: { field, factorField: 'units_per_pack', factorUsedField } } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Placed before the object's quantity: `sheet` is its first field.
    extend({ sheet: results('base_quantity', 'base_factor'), base_quantity: { ...LINE.fields.base_quantity, readonly: false }, base_factor: LINE.fields.base_factor });
    await t.insert({ id: 'a', ...box(1) });
    expect(t.line('a')).toMatchObject({ base_quantity: 200, base_factor: 200 });
    const e = await refusalOf(t.insert({ id: 'b', sheet: 1, ...box(1) }));
    expect(e).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'sheet' }], message: expect.stringContaining('which the object declares itself') });
    // The object is served, the owner's field stays read-only, and a reader of the metadata sees no trace of the refusal.
    const served = t.engine.registry.getObject('bq_line') as any;
    expect(served.fields.base_quantity.readonly).toBe(true);
    expect(await t.engine.find('bq_line', { where: { id: 'a' }, ...SYSTEM } as never)).toMatchObject([{ base_quantity: 200 }]);
    expect(Object.keys(served).concat(JSON.stringify(served), Object.getOwnPropertySymbols({ ...served }).map(String)).join()).not.toMatch(/declares itself|ExtensionFaults/);
    const named = warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('`baseQuantity`'));
    warn.mockRestore();
    expect(named).toEqual([expect.stringMatching(/"bq_line" from package "com\.example\.returns" declares `baseQuantity` on "sheet", and `field` names 'base_quantity'/)]);

    // With results of its own, both convert.
    t = await boot();
    t.engine.registry.registerObject({ name: 'bq_line', fields: {
      returned: results('base_returned', 'returned_factor'), base_returned: LINE.fields.base_quantity, returned_factor: LINE.fields.base_factor,
    } } as any, 'com.example.returns', undefined, 'extend');
    await t.insert({ id: 'a', returned: 2, ...box(1) });
    expect(t.line('a')).toMatchObject({ base_quantity: 200, base_returned: 400, returned_factor: 200 });
  });

  it('an extension whose `factorField` names a result of the object is refused its quantity, though its field stands first', async () => {
    t.engine.registry.registerObject({ name: 'bq_line', fields: {
      sheet: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit_code', baseQuantity: { field: 'base_sheet', factorField: 'base_factor', factorUsedField: 'sheet_factor' } } },
      base_sheet: LINE.fields.base_quantity, sheet_factor: LINE.fields.base_factor,
    } } as any, 'com.example.returns', undefined, 'extend');
    await t.insert({ id: 'a', ...box(1) });
    expect(t.line('a')).toMatchObject({ base_quantity: 200, base_factor: 200 });
    expect(await refusalOf(t.insert({ id: 'b', sheet: 1, ...box(1) }))).toMatchObject({ fields: [{ field: 'sheet' }], message: expect.stringContaining("`factorField` names 'base_factor', in which the object stores a result") });
  });

  it('an extension may declare the object\'s own quantity again, with the same results, and it converts as before', async () => {
    const { quantity, base_quantity, base_factor } = LINE.fields;
    const extend = (again: object) => t.engine.registry.registerObject({ name: 'bq_line', fields: { quantity: again, base_quantity, base_factor } } as any, 'com.example.returns', undefined, 'extend');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    extend({ ...quantity, scale: 2 });
    await t.insert({ id: 'a', ...box(1.5) });
    expect(t.line('a')).toMatchObject({ base_quantity: 300, base_factor: 200 });
    // Without the factor of the app it is another declaration, and the log says what to do.
    t = await boot();
    extend({ ...quantity, unitConfig: { ...quantity.unitConfig, baseQuantity: { field: 'base_quantity', factorUsedField: 'base_factor' } } });
    expect(await refusalOf(t.insert({ id: 'a', ...box(1.5) }))).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'quantity' }] });
    const named = warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('`baseQuantity`'));
    warn.mockRestore();
    expect(named).toEqual([expect.stringContaining('declare its `baseQuantity` and its two result fields in the extension as the object does')]);
  });

  it.each([
    ['results of its own', { baseQuantity: { field: 'base_again', factorField: 'units_per_pack', factorUsedField: 'again_factor' } }],
    ['no `baseQuantity`', {}],
    ['a unit that is not the record\'s', { unitMode: 'fixed', unit: 'H87', baseQuantity: { field: 'base_quantity', factorField: 'units_per_pack', factorUsedField: 'base_factor' } }],
  ])('an extension that declares the object\'s own quantity again with %s is refused it, for nothing would write the object\'s result', async (_with, change) => {
    const { quantity, base_quantity, base_factor } = LINE.fields;
    const { baseQuantity: _own, ...unitConfig } = quantity.unitConfig;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    t.engine.registry.registerObject({ name: 'bq_line', fields: {
      quantity: { ...quantity, unitConfig: { ...unitConfig, ...change } }, base_again: base_quantity, again_factor: base_factor,
    } } as any, 'com.example.returns', undefined, 'extend');
    const e = await refusalOf(t.insert({ id: 'a', ...box(1) }));
    const named = warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('nothing writes'));
    warn.mockRestore();
    expect(e).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'quantity' }] });
    for (const says of [String((e as Error).message), ...named]) {
      expect(says).toMatch(/nothing writes 'base_quantity' of the object\..*declare its `baseQuantity` and its two result fields in the extension as the object does/);
      expect(says).not.toContain('delete its');
    }
    expect(named).toHaveLength(1);
    // Beside no quantity there is nothing to refuse.
    await t.insert({ id: 'b', sheet: 'S1' });
    expect(t.line('b')).toMatchObject({ sheet: 'S1' });
  });

  it('a hook can fill the factor, and a validation rule judges the result', async () => {
    t.engine.registerHook('beforeInsert', async (ctx: any) => {
      const row = ctx.input.data ?? ctx.input;
      if (row.item === 'bolt') row.units_per_pack = 12;
    }, { object: 'bq_line' });
    await t.insert({ id: 'a', item: 'bolt', ...box(2, undefined) });
    expect(t.line('a')).toMatchObject({ base_quantity: 24, base_factor: 12 });
    expect(await refusalOf(t.insert({ id: 'b', item: 'bolt', ...box(0.3, undefined) }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    // A blank quantity passes the page's rule.
    await t.insert({ id: 'c', ...box(null) });
    expect(t.line('c')).toMatchObject({ base_quantity: null, base_factor: null });
  });
});

describe('update', () => {
  beforeEach(async () => { await t.insert({ id: 'a', sheet: 'S1', ...box(1) }); });

  it('by id: converts again on an input, by a user too, and leaves the numbers alone on any other edit', async () => {
    await t.engine.update('bq_line', { id: 'a', quantity: 3 }, USER as never);
    expect(t.line('a')).toMatchObject({ quantity: 3, base_quantity: 600, base_factor: 200 });
    await t.update({ id: 'a', units_per_pack: 100 });
    expect(t.line('a')).toMatchObject({ base_quantity: 300, base_factor: 100 });
    t.line('a')!.base_quantity = 7;
    await t.update({ id: 'a', note: 'x' });
    expect(t.line('a')).toMatchObject({ note: 'x', base_quantity: 7 });
    await t.update({ id: 'a', base_quantity: 8 });
    expect(t.line('a')).toMatchObject({ base_quantity: 300 });
  });

  it('by id: a changed unit needs its factor in the same write', async () => {
    const e = await refusalOf(t.update({ id: 'a', unit_code: 'H87' }));
    expect(e).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'units_per_pack' }] });
    expect(t.line('a')).toMatchObject({ unit_code: 'XBX', base_quantity: 200 });
    await t.update({ id: 'a', unit_code: 'H87', units_per_pack: null });
    expect(t.line('a')).toMatchObject({ unit_code: 'H87', base_quantity: 1, base_factor: 1 });
  });

  it('by filter: one value for every matched row, or a refusal that writes none', async () => {
    await t.insert({ id: 'b', sheet: 'S1', ...box(1, 100) });
    expect(await refusalOf(t.update({ quantity: 2 }, MULTI))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(['a', 'b'].map((id) => t.line(id)!.quantity)).toEqual([1, 1]);
    await t.update({ quantity: 2, units_per_pack: 10 }, MULTI);
    expect(['a', 'b'].map((id) => t.line(id)!.base_quantity)).toEqual([20, 20]);
  });
});

describe('the validate() preview', () => {
  const preview = async (row: Row, mode: 'insert' | 'update' = 'insert') =>
    (await t.engine.validate('bq_line', row, { mode, ...SYSTEM } as never)).results![0]!;

  it('answers the refusals of the write as findings of the row, and changes neither the row nor the store', async () => {
    const row = box(1, null);
    expect(await preview(row)).toMatchObject({ valid: false, errors: [{ field: 'units_per_pack', code: 'ERR_UNIT_FACTOR_MISSING' }] });
    expect(row).toEqual(box(1, null));
    expect(await preview({ weight: 1, weight_unit: 'MTR' })).toMatchObject({ valid: false, errors: [{ field: 'weight', code: 'ERR_UNIT_FACTOR_MISSING' }] });
    expect(await preview(box(1))).toMatchObject({ valid: true });
    await t.insert({ id: 'a', ...box(1) });
    expect(await preview({ id: 'a', unit_code: 'H87' }, 'update')).toMatchObject({ valid: false, errors: [{ field: 'units_per_pack' }] });
    expect(await preview({ id: 'a', quantity: 2 }, 'update')).toMatchObject({ valid: true });
    expect(t.line('a')).toMatchObject({ quantity: 1, base_quantity: 200 });
  });

  it('judges the rules on the number the write would store', async () => {
    expect(await preview(box(0.001))).toMatchObject({ valid: false });
    await t.insert({ id: 'a', ...box(1) });
    expect(await preview({ id: 'a', quantity: 0.001 }, 'update')).toMatchObject({ valid: false });
  });

  it('a factor of the unit before the change is a warning too when a hook may send the new one, in the write\'s own words', async () => {
    t.engine.registerHook('beforeUpdate', async () => {}, { object: 'bq_line', meta: { name: 'fill' } } as never);
    await t.insert({ id: 'a', ...box(1) });
    const { valid, warnings } = await preview({ id: 'a', unit_code: 'H87' }, 'update');
    expect({ valid, warnings }).toMatchObject({ valid: true, warnings: [{ field: 'units_per_pack', code: 'invalid_value' }] });
    expect(warnings![0]!.message).toContain("changes 'unit_code', and 'units_per_pack' still holds the factor of the unit before it");
    expect(warnings![0]!.message).not.toContain('is blank');
    // A factor that is blank is said to be blank.
    await t.insert({ id: 'b', unit_code: 'XBX', base_unit_code: 'H87' });
    expect((await preview({ id: 'b', quantity: 1 }, 'update')).warnings).toMatchObject([{ field: 'units_per_pack', message: expect.stringContaining('is blank') }]);
  });

  it('a factor the app\'s hook may still fill is a warning; a unit with no ratio and no factor field stays refused', async () => {
    t.engine.registerHook('beforeInsert', async () => {}, { object: 'bq_line', meta: { name: 'fill' } } as never);
    expect(await preview(box(1, null))).toMatchObject({ valid: true, warnings: [{ field: 'units_per_pack', code: 'ERR_UNIT_FACTOR_MISSING' }] });
    expect(await preview({ weight: 1, weight_unit: 'MTR' })).toMatchObject({ valid: false, errors: [{ field: 'weight', code: 'ERR_UNIT_FACTOR_MISSING' }] });
  });
});

describe('a roll-up over the base quantity', () => {
  const sheet = () => t.storeFor('bq_sheet').get('s')!;
  beforeEach(async () => { await t.engine.insert('bq_sheet', { id: 's' }, SYSTEM as never); });

  it('follows an update of the quantity it comes from', async () => {
    await t.insert({ id: 'a', head: 's', weight: 2, weight_unit: 'KGM' });
    await t.insert({ id: 'b', head: 's', weight: 500, weight_unit: 'GRM' });
    expect(sheet()).toMatchObject({ total_kg: 2.5 });
    await t.update({ id: 'b', weight: 1500 });
    expect(sheet()).toMatchObject({ total_kg: 3.5 });
  });

  // The update stores a computed quantity only when it differs, so the payload names neither it nor its base quantity.
  it('is recomputed when an update sent again stores the values the row already holds', async () => {
    await t.insert({ id: 'a', head: 's', crates: 3, weight_unit: 'KGM' });
    expect(t.line('a')).toMatchObject({ tare: 6, tare_kg: 6 });
    expect(sheet()).toMatchObject({ total_tare: 6 });
    sheet().total_tare = 0;
    await t.update({ id: 'a', crates: 3 });
    expect(sheet()).toMatchObject({ total_tare: 6 });
  });
});
