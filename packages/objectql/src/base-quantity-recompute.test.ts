// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0158 L1, U7 R2] The explicit recompute of stored base quantities, on the
// in-memory face: every number it reports and writes is checked against what
// the engine's own write stores for the same row. Over a database, with the
// platform's own `sys_unit`, it is dogfood's `base-quantity-recompute.test.ts`;
// the command around it is `@objectstack/cli`'s `recompute-base-quantities.test.ts`.

import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectQL } from './engine.js';
import { applyDriverQueryInMemory } from './driver-query-in-memory.js';
import {
  baseQuantityRecomputeComplete,
  formatBaseQuantityRecomputeReport,
  recomputeBaseQuantities,
  type BaseQuantityRecomputeOptions,
} from './base-quantity-recompute.js';

type Row = Record<string, unknown>;

function makeDriver() {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) stores.set(o, (s = new Map()));
    return s;
  };
  const finds: Record<string, number> = {};
  const select = (object: string, ast: any) => applyDriverQueryInMemory([...storeFor(object).values()], {
    where: ast?.where, orderBy: ast?.orderBy, limit: ast?.limit, offset: ast?.offset,
  });
  let n = 0;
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
    async create(object: string, data: Row) {
      const id = (data.id as string) ?? `r_${(n += 1)}`;
      storeFor(object).set(id, { ...data, id });
      return { ...data, id };
    },
    async update(object: string, id: string, data: Row) {
      const row = { ...storeFor(object).get(id), ...data, id };
      storeFor(object).set(id, row);
      return { ...row };
    },
    async delete(object: string, id: string) { return storeFor(object).delete(id); },
    async count(object: string, ast: any) { return select(object, ast).length; },
    async bulkCreate(object: string, rows: Row[]) { return Promise.all(rows.map((r) => this.create(object, r))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return {}; }, async commit() {}, async rollback() {},
  };
  return { driver, storeFor, finds };
}

const UNIT = { name: 'sys_unit', fields: {
  code: { type: 'text' }, dimension: { type: 'text' }, ratio: { type: 'number', scale: 12 },
  retired: { type: 'boolean' }, organization_id: { type: 'text' },
} };
const AUDIT = { name: 'sys_audit_log', fields: {
  action: { type: 'text' }, object_name: { type: 'text' }, record_id: { type: 'text' }, metadata: { type: 'textarea' },
} };
const LINE = { name: 'bq_line', fields: {
  organization_id: { type: 'text' }, updated_at: { type: 'datetime' }, note: { type: 'text' },
  quantity: { type: 'number', scale: 5, unitConfig: {
    unitMode: 'record', unitField: 'unit_code',
    baseQuantity: { field: 'base_quantity', factorField: 'units_per_pack', factorUsedField: 'base_factor' },
  } },
  unit_code: { type: 'text' }, units_per_pack: { type: 'number', scale: 5 }, base_unit_code: { type: 'text' },
  base_quantity: { type: 'number', scale: 3, readonly: true, unitConfig: { unitMode: 'record', unitField: 'base_unit_code' } },
  base_factor: { type: 'number', scale: 12, readonly: true },
  weight: { type: 'number', scale: 3, unitConfig: {
    unitMode: 'record', unitField: 'weight_unit', unitDimension: 'mass', baseQuantity: { field: 'weight_kg', factorUsedField: 'weight_factor' },
  } },
  weight_unit: { type: 'text' },
  weight_kg: { type: 'number', scale: 3, readonly: true, unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
  weight_factor: { type: 'number', scale: 12, readonly: true },
}, validations: [
  { type: 'script', name: 'not_locked', severity: 'error', message: 'This line is locked.', condition: "record.note == 'locked'" },
] };

const A = 'org_a';
const B = 'org_b';
const as = (tenantId: string) => ({ context: { isSystem: true, tenantId } }) as never;

async function boot() {
  const engine = new ObjectQL();
  const d = makeDriver();
  engine.registerDriver(d.driver, true);
  await engine.init();
  for (const object of [UNIT, AUDIT, LINE]) engine.registry.registerObject(object as any);
  const unit = (organization_id: string, code: string, ratio: string, rest: Row = {}) =>
    d.storeFor('sys_unit').set(`${organization_id}:${code}`, { id: `${organization_id}:${code}`, organization_id, code, dimension: 'mass', ratio, retired: false, ...rest });
  unit(A, 'JIN1', '0.5');
  unit(B, 'JIN1', '0.6');
  const lines = d.storeFor('bq_line');
  /** A row stored before the declaration: no base quantity, no factor. */
  const legacy = (id: string, row: Row, organization_id = A) => lines.set(id, { id, organization_id, updated_at: '2026-01-02T03:04:05.000Z', ...row });
  const run = (options: Partial<BaseQuantityRecomputeOptions> = {}) =>
    recomputeBaseQuantities(engine as never, { info() {}, warn() {} }, { object: 'bq_line', source: 'test', ...options });
  const ledger = () => [...d.storeFor('sys_audit_log').values()].map((r) => JSON.parse(String(r.metadata)));
  return { engine, ...d, unit, lines, legacy, run, ledger };
}
const errorOf = (p: Promise<unknown>) => p.then(() => null, (e) => e as { code?: string; status?: number; field?: string; message: string });

let t: Awaited<ReturnType<typeof boot>>;
beforeEach(async () => { t = await boot(); });

describe('rows stored before the declaration', () => {
  beforeEach(() => {
    t.legacy('a', { quantity: 2, unit_code: 'XBX', units_per_pack: 200, base_unit_code: 'H87', weight: 500, weight_unit: 'GRM' });
    t.legacy('b', { note: 'nothing to convert' });
  });

  it('a dry run names what is missing and writes nothing', async () => {
    const before = structuredClone([...t.lines.values()]);
    const report = await t.run();
    expect(report).toMatchObject({ applied: false, scannedRecords: 2, quantities: 4, unchanged: 2, changed: 2, neverConverted: 2, written: 0, audit: { reason: 'dry_run' } });
    expect(report.changes).toEqual([
      { recordId: 'a', organizationId: A, field: 'quantity', from: { base: null, factor: null }, to: { base: 400, factor: 200 } },
      { recordId: 'a', organizationId: A, field: 'weight', from: { base: null, factor: null }, to: { base: 0.5, factor: 0.001 } },
    ]);
    expect([...t.lines.values()]).toEqual(before);
    expect(t.ledger()).toEqual([]);
    expect(baseQuantityRecomputeComplete(report)).toBe(false);
    expect(formatBaseQuantityRecomputeReport(report).join('\n')).not.toContain('totals over past rows change');
  });

  it('an apply stores what a fresh write stores, keeps updated_at, and a second run finds nothing', async () => {
    const report = await t.run({ apply: true });
    expect(report).toMatchObject({ changed: 2, written: 1, failures: [], audit: { written: true } });
    await t.engine.insert('bq_line', { id: 'fresh', quantity: 2, unit_code: 'XBX', units_per_pack: 200, base_unit_code: 'H87', weight: 500, weight_unit: 'GRM' }, as(A));
    const pick = ({ base_quantity, base_factor, weight_kg, weight_factor }: Row) => ({ base_quantity, base_factor, weight_kg, weight_factor });
    expect(pick(t.lines.get('a')!)).toEqual(pick(t.lines.get('fresh')!));
    expect(t.lines.get('a')).toMatchObject({ base_quantity: 400, updated_at: '2026-01-02T03:04:05.000Z' });
    const again = await t.run({ apply: true });
    expect(again).toMatchObject({ changed: 0, written: 0, unchanged: 6 });
    expect(baseQuantityRecomputeComplete(again)).toBe(true);
  });

  it('a stored decimal read as text is the number it spells, and a wrong factor beside a right quantity is a change', async () => {
    await t.run({ apply: true });
    Object.assign(t.lines.get('a')!, { base_quantity: '400.000', base_factor: '200.000000000000' });
    expect(await t.run()).toMatchObject({ changed: 0, unchanged: 4 });
    t.lines.get('a')!.base_factor = '100.000000000000';
    expect(await t.run()).toMatchObject({ changed: 1, neverConverted: 0 });
  });

  it('--field limits the run to one quantity', async () => {
    expect(await t.run({ field: 'weight', apply: true })).toMatchObject({ quantities: 2, changed: 1, written: 1 });
    expect(t.lines.get('a')).toMatchObject({ weight_kg: 0.5 });
    expect(t.lines.get('a')).not.toHaveProperty('base_quantity');
  });
});

describe('a changed ratio', () => {
  beforeEach(async () => {
    await t.engine.insert('bq_line', { id: 'a', organization_id: A, weight: 3, weight_unit: 'JIN1' }, as(A));
    await t.engine.insert('bq_line', { id: 'b', organization_id: B, weight: 3, weight_unit: 'JIN1' }, as(B));
    t.unit(A, 'JIN1', '0.55');
  });

  it('reaches the stored rows of its own organization only, counted apart from a row never converted', async () => {
    const preview = await t.run();
    expect(preview).toMatchObject({ changed: 1, neverConverted: 0 });
    expect(formatBaseQuantityRecomputeReport(preview).join('\n')).toContain('totals over past rows change');
    const report = await t.run({ apply: true });
    expect(report.organizations).toMatchObject([
      { organizationId: A, unchanged: 1, changed: 1, neverConverted: 0, written: 1 },
      { organizationId: B, unchanged: 2, changed: 0, written: 0 },
    ]);
    expect(t.lines.get('a')).toMatchObject({ weight_kg: 1.65, weight_factor: 0.55 });
    expect(t.lines.get('b')).toMatchObject({ weight_kg: 1.8, weight_factor: 0.6 });
  });

  it('an organization limits the rows read, not only the rows written', async () => {
    t.unit(B, 'JIN1', '0.7');
    expect(await t.run({ organizationId: B, apply: true })).toMatchObject({ organizationId: B, scannedRecords: 1, changed: 1, written: 1 });
    expect([t.lines.get('a')!.weight_kg, t.lines.get('b')!.weight_kg]).toEqual([1.5, 2.1]);
  });

  it('reads the units of an organization once for a page', async () => {
    const before = t.finds.sys_unit ?? 0;
    await t.run();
    expect(t.finds.sys_unit! - before).toBe(2);
  });
});

describe('rows a write would refuse', () => {
  beforeEach(() => {
    t.unit(A, 'OLD1', '0.4', { retired: true });
    const box = { quantity: 1, unit_code: 'XBX', base_unit_code: 'H87' };
    t.legacy('factor_missing', { ...box });
    t.legacy('factor_invalid', { ...box, units_per_pack: 0 });
    t.legacy('same_unit', { ...box, unit_code: 'H87', units_per_pack: 5 });
    t.legacy('unit_blank', { ...box, unit_code: '' });
    t.legacy('base_blank', { ...box, base_unit_code: null });
    t.legacy('unit_unknown', { ...box, unit_code: 'box' });
    t.legacy('unit_retired', { weight: 1, weight_unit: 'OLD1', weight_kg: 0.4, weight_factor: 0.4 });
    t.legacy('unit_other_dimension', { weight: 1, weight_unit: 'MTR' });
    t.legacy('unconvertible', { ...box, quantity: 'two' });
    t.legacy('zz_good', { ...box, units_per_pack: 10 });
  });

  it('are listed with the reason and the field to correct, never written, and keep the run open', async () => {
    const before = structuredClone([...t.lines.values()].filter((r) => r.id !== 'zz_good'));
    const report = await t.run({ apply: true });
    const listed = Object.fromEntries(report.skips.map((s) => [s.recordId, [s.reason, s.correct]]));
    expect(listed).toEqual({
      factor_missing: ['factor_missing', 'units_per_pack'],
      factor_invalid: ['factor_invalid', 'units_per_pack'],
      same_unit: ['factor_invalid', 'units_per_pack'],
      unit_blank: ['unit_blank', 'unit_code'],
      base_blank: ['unit_blank', 'base_unit_code'],
      unit_unknown: ['unit_unknown', 'unit_code'],
      unit_retired: ['unit_retired', 'weight_unit'],
      unit_other_dimension: ['unit_other_dimension', 'weight_unit'],
      unconvertible: ['unconvertible', 'quantity'],
    });
    expect(report.skipped).toEqual({
      factor_missing: 1, factor_invalid: 2, unit_blank: 2, unit_unknown: 1, unit_retired: 1, unit_other_dimension: 1, unconvertible: 1,
    });
    expect([...t.lines.values()].filter((r) => r.id !== 'zz_good')).toEqual(before);
    expect(t.lines.get('zz_good')).toMatchObject({ base_quantity: 10 });
    expect(baseQuantityRecomputeComplete(report)).toBe(false);
    const text = formatBaseQuantityRecomputeReport(report).join('\n');
    expect(text).toContain("factor_missing quantity: factor_missing (XBX into H87), correct 'units_per_pack'");
    expect(text).toContain('os migrate unit-codes --object bq_line');
    expect(t.ledger()).toMatchObject([{ event: 'base_quantity.recompute', source: 'test', written: 1, skippedTotal: 9 }]);
    expect(t.ledger()[0].skips).toEqual(report.skips);
  });

  it('are refused by the write itself, each one', async () => {
    const { skips } = await t.run();
    for (const s of skips) {
      const [field, base] = s.field === 'weight' ? ['weight', 'weight_kg'] : ['quantity', 'base_quantity'];
      const quantity = t.lines.get(s.recordId)![field!];
      expect(await errorOf(t.engine.update('bq_line', { id: s.recordId, [field!]: quantity, [base!]: 0 }, as(A))), s.recordId)
        .toMatchObject({ code: expect.stringMatching(/^(ERR_UNIT_|VALIDATION_FAILED)/) });
    }
    expect(skips).toHaveLength(9);
  });
});

describe('a run that does not finish', () => {
  const good = { quantity: 1, unit_code: 'XBX', units_per_pack: 10, base_unit_code: 'H87' };

  it('a row a rule refuses is a failure of its own, and the rest are written', async () => {
    t.legacy('a', { ...good, note: 'locked' });
    t.legacy('b', good);
    const report = await t.run({ apply: true });
    expect(report).toMatchObject({ changed: 2, written: 1, failures: [{ recordId: 'a', error: expect.stringContaining('This line is locked.') }] });
    expect(t.lines.get('b')).toMatchObject({ base_quantity: 10 });
    expect(baseQuantityRecomputeComplete(report)).toBe(false);
  });

  it('a capped walk says so', async () => {
    t.legacy('a', good);
    t.legacy('b', good);
    const report = await t.run({ apply: true, maxRecords: 1 });
    expect(report).toMatchObject({ scannedRecords: 1, written: 1, truncated: true });
    expect(baseQuantityRecomputeComplete(report)).toBe(false);
  });

  it('an unexpected error is recorded with the counts it reached, then thrown', async () => {
    for (let i = 0; i < 501; i++) t.legacy(`r${String(i).padStart(3, '0')}`, good);
    const { find } = t.driver;
    let pages = 0;
    t.driver.find = async (object: string, ast: any) => {
      if (object === 'bq_line' && ast?.limit !== undefined && ast.limit > 1 && (pages += 1) === 2) throw new Error('store unreachable');
      return find.call(t.driver, object, ast);
    };
    expect((await errorOf(t.run({ apply: true })))?.message).toContain('store unreachable');
    expect(t.ledger()).toMatchObject([{ written: 500, aborted: expect.stringContaining('store unreachable') }]);
  });

  it('a composition without the ledger is said in the report', async () => {
    t.legacy('a', good);
    const getObject = t.engine.getObject.bind(t.engine);
    t.engine.getObject = ((name: string) => (name === 'sys_audit_log' ? undefined : getObject(name))) as never;
    const report = await t.run({ apply: true });
    expect(report).toMatchObject({ written: 1, audit: { written: false, reason: 'ledger_not_mounted' } });
    expect(formatBaseQuantityRecomputeReport(report).at(-1)).toContain('No audit entry');
  });
});

it('refuses a wrong object, field or organization before any row is read', async () => {
  t.engine.registry.registerObject({ name: 'plain', fields: { n: { type: 'number' } } } as any);
  const before = t.finds.bq_line ?? 0;
  const refusals = await Promise.all([{ object: 'nope' }, { object: 'plain' }, { field: 'note' }, { organizationId: ' ' }].map((o) => errorOf(t.run(o))));
  expect(refusals.map((e) => [e?.code, e?.status])).toEqual([
    ['OBJECT_NOT_FOUND', 404], ['INVALID_FIELD', 400], ['INVALID_FIELD', 400], ['VALIDATION_FAILED', 400],
  ]);
  expect(refusals[2]?.message).toContain("'quantity', 'weight'");
  expect(t.finds.bq_line ?? 0).toBe(before);
});

it('refuses a quantity whose declaration is incomplete, instead of listing every row as one to correct', async () => {
  t.engine.registry.registerObject({ name: 'bq_line', fields: {
    returned: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit_code', baseQuantity: { field: 'base_returned', factorUsedField: 'returned_factor' } } },
  } } as any, 'com.example.returns', undefined, 'extend');
  const before = t.finds.bq_line ?? 0;
  for (const o of [{}, { field: 'returned' }]) {
    const e = await errorOf(t.run(o));
    expect(e).toMatchObject({ code: 'INVALID_FIELD', status: 400 });
    expect(e?.message).toContain("`field` names 'base_returned'");
  }
  expect(t.finds.bq_line ?? 0).toBe(before);
  // The declarations that are complete can still be run by name.
  expect(await t.run({ field: 'quantity' })).toMatchObject({ applied: false });
});
