// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0158 U7 R2; L4; Open items 3, 4 and 6] The base-quantity projection
// with no engine: which declarations and writes it takes, which factor it
// uses, what it stores and what it refuses. The arithmetic itself is pinned in
// `@objectstack/formula`'s `base-quantity-arithmetic.test.ts`.

import { describe, it, expect } from 'vitest';
import {
  baseQuantitiesTouched,
  isBaseQuantityRefusal,
  planBaseQuantities,
  projectBaseQuantities,
  projectBaseQuantitiesOntoPatch,
  projectBaseQuantitiesOntoRows,
  readBaseQuantityUnits,
  settleBulkBaseQuantities,
  type BaseQuantityUnitLookup,
  type BaseQuantityWrite,
} from './base-quantity-projection.js';

type Row = Record<string, unknown>;

const BASE_QUANTITY = { field: 'base_quantity', factorField: 'units_per_pack', factorUsedField: 'base_factor' };

/** A stock line: the item's own base unit is on the row, unless `base` fixes one. */
function stockLine({ baseQuantity = BASE_QUANTITY as Row, unitConfig = {}, base = {}, used = {} }: { baseQuantity?: Row; unitConfig?: Row; base?: Row; used?: Row } = {}) {
  return {
    fields: {
      quantity: { type: 'number', scale: 5, unitConfig: { unitMode: 'record', unitField: 'unit_code', ...unitConfig, baseQuantity } },
      unit_code: { type: 'text' },
      units_per_pack: { type: 'number', scale: 5 },
      base_unit_code: { type: 'text' },
      base_quantity: { type: 'number', scale: 3, readonly: true, unitConfig: { unitMode: 'record', unitField: 'base_unit_code' }, ...base },
      base_factor: { type: 'number', scale: 12, readonly: true, ...used },
      note: { type: 'text' },
    },
  };
}
const PLAN = planBaseQuantities(stockLine());
const FIXED_LITRE = planBaseQuantities(stockLine({ base: { unitConfig: { unitMode: 'fixed', unit: 'LTR' } } }));
const NO_FACTOR_FIELD = planBaseQuantities(stockLine({ baseQuantity: { field: 'base_quantity', factorUsedField: 'base_factor' } }));

const NO_UNITS: BaseQuantityUnitLookup = () => undefined;
const INSERT: BaseQuantityWrite = { object: 'stock_line', operation: 'insert', organizationId: 'org_a' };

const insert = (row: Row, plan = PLAN, lookup = NO_UNITS) => projectBaseQuantities(plan, row, lookup, INSERT);
/** An update by id: `payload` laid over `stored`, as the engine hands it over. */
const update = (stored: Row, payload: Row, plan = PLAN, lookup = NO_UNITS) => projectBaseQuantities(
  baseQuantitiesTouched(plan, payload), { ...stored, ...payload }, lookup,
  { object: 'stock_line', operation: 'update', organizationId: 'org_a', recordId: 'l1', payload, stored },
);

/** The refusal `run` throws, as the fields a client reads. */
function refusal(run: () => unknown) {
  try {
    run();
  } catch (e) {
    const { code, status, field, quantityField, fields, message } = e as { code: string; status?: number; field?: string; quantityField?: string; fields?: Array<{ field: string; code: string }>; message: string };
    return { code, status, field, quantityField, fields: fields?.map((f) => ({ field: f.field, code: f.code })), message };
  }
  throw new Error('expected a refusal, and the write was projected');
}
const factorRefusal = (code: string) => ({ code: 'VALIDATION_FAILED', fields: [{ field: 'units_per_pack', code }] });

describe('the plan', () => {
  it('reads a record-mode quantity declaring baseQuantity, with its base field\'s unit and scale', () => {
    expect(PLAN).toEqual([{
      quantityField: 'quantity', unitField: 'unit_code', baseField: 'base_quantity', baseScale: 3,
      baseUnit: { field: 'base_unit_code' }, factorField: 'units_per_pack', factorUsedField: 'base_factor',
    }]);
    expect(FIXED_LITRE[0]!.baseUnit).toEqual({ fixed: 'LTR' });
    expect(NO_FACTOR_FIELD[0]).not.toHaveProperty('factorField');
    expect(planBaseQuantities(stockLine({ unitConfig: { unitDimension: 'volume' } }))[0]!.unitDimension).toBe('volume');
  });

  it('is empty for an object declaring none', () => {
    expect(planBaseQuantities(undefined)).toEqual([]);
    expect(planBaseQuantities({ fields: { a: { type: 'number' }, b: null } })).toEqual([]);
    expect(planBaseQuantities({ fields: { a: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'u' } } } })).toEqual([]);
  });

  // The spec judges an extension over the fields it adds alone, so its declaration can reach the engine like this.
  it.each([
    ['a base field that is missing', { baseQuantity: { ...BASE_QUANTITY, field: 'nowhere' } }, "`field` names 'nowhere'"],
    ['a factor field that is missing', { baseQuantity: { ...BASE_QUANTITY, factorField: 'nowhere' } }, "`factorField` names 'nowhere'"],
    ['a stored factor in a text field', { baseQuantity: { ...BASE_QUANTITY, factorUsedField: 'note' } }, "`factorUsedField` names 'note'"],
    ['a base field without a unit', { base: { unitConfig: undefined } }, "'base_quantity' declares no unit"],
    ['a base field without a scale', { base: { scale: undefined } }, "'base_quantity' declares no `scale`"],
    ['a base field that converts again', { base: { unitConfig: { unitMode: 'record', unitField: 'base_unit_code', baseQuantity: { field: 'x', factorUsedField: 'y' } } } }, "'base_quantity' declares a `baseQuantity` itself"],
    ['the quantity as its own factor', { baseQuantity: { ...BASE_QUANTITY, factorField: 'quantity' } }, "`factorField` names 'quantity'"],
    ['one field for both results', { baseQuantity: { field: 'base_quantity', factorUsedField: 'base_quantity' } }, "both name 'base_quantity'"],
    ['a result as the factor of the app', { baseQuantity: { ...BASE_QUANTITY, factorField: 'base_factor' } }, "`factorField` names 'base_factor', which stores a result"],
    ['a result a client may write', { base: { readonly: undefined } }, "names 'base_quantity', which does not declare `readonly: true`"],
    ['a result with an expression', { base: { expression: 'record.quantity * 2' } }, "names 'base_quantity', which stores the result of an `expression`"],
    ['a factor used with too small a scale', { used: { scale: 5 } }, "'base_factor' declares a `scale` below 12"],
  ])('refuses a quantity whose declaration has %s, and lets a blank one through', (_name, declaration, says) => {
    const plan = planBaseQuantities(stockLine(declaration as never));
    const row = { quantity: 1, unit_code: 'XBX', units_per_pack: 200, base_unit_code: 'H87' };
    const refused = refusal(() => insert(row, plan));
    expect(refused).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'quantity', code: 'invalid_value' }] });
    expect(refused.message).toContain(says);
    expect(refused.message).toContain("'quantity' of 'stock_line'");
    expect(refusal(() => update(row, { quantity: 2 }, plan)).message).toContain(says);
    expect(insert({ ...row, quantity: null }, plan)).toEqual({});
  });

  it('gives a result two quantities name to the first, and refuses the write of the second', () => {
    const { fields } = stockLine();
    const plan = planBaseQuantities({ fields: { ...fields, returned: fields.quantity } });
    const row = { quantity: 1, unit_code: 'XBX', units_per_pack: 200, base_unit_code: 'H87' };
    expect(insert(row, plan)).toEqual({ base_quantity: 200, base_factor: 200 });
    const refused = refusal(() => insert({ ...row, returned: 1 }, plan));
    expect(refused).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'returned', code: 'invalid_value' }] });
    expect(refused.message).toContain("`field` names 'base_quantity', which already stores a result of 'quantity'");
  });

  it.each([
    ['factorUsedField', "`factorUsedField` names 'units_per_pack', which holds the factor the app writes for 'quantity'"],
    ['factorField', "`factorField` names 'base_factor', which already stores a result of 'quantity'"],
  ])('refuses the later of two declarations when its `%s` takes a field the first one uses otherwise', (key, says) => {
    const { fields } = stockLine();
    const other = { field: 'base_returned', factorUsedField: 'returned_factor', [key]: key === 'factorField' ? 'base_factor' : 'units_per_pack' };
    const plan = planBaseQuantities({ fields: {
      ...fields,
      units_per_pack: { ...fields.units_per_pack, scale: 12, readonly: true },
      returned: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit_code', baseQuantity: other } },
      base_returned: fields.base_quantity, returned_factor: fields.base_factor,
    } });
    const row = { quantity: 1, unit_code: 'XBX', units_per_pack: 200, base_unit_code: 'H87' };
    expect(insert(row, plan)).toEqual({ base_quantity: 200, base_factor: 200 });
    expect(refusal(() => insert({ ...row, returned: 1 }, plan)).message).toContain(says);
  });

  it('an update projects only when it carries an input or a projected field', () => {
    for (const key of ['quantity', 'unit_code', 'units_per_pack', 'base_unit_code', 'base_quantity', 'base_factor']) {
      expect(baseQuantitiesTouched(PLAN, { [key]: 1 }), key).toEqual(PLAN);
    }
    expect(baseQuantitiesTouched(PLAN, { note: 'x' })).toEqual([]);
    expect(baseQuantitiesTouched(PLAN, undefined)).toEqual([]);
    expect(baseQuantitiesTouched(FIXED_LITRE, { base_unit_code: 'KGM' })).toEqual([]);
  });
});

describe('the factor used', () => {
  it('is the app\'s own when the row has one, across dimensions too', () => {
    expect(insert({ quantity: 1.5, unit_code: 'XBX', units_per_pack: 200, base_unit_code: 'H87' })).toEqual({ base_quantity: 300, base_factor: 200 });
    expect(insert({ quantity: 2, unit_code: 'LTR', units_per_pack: 0.92, base_unit_code: 'KGM' })).toEqual({ base_quantity: 1.84, base_factor: 0.92 });
    // An exact-decimal column a driver answers as text.
    expect(insert({ quantity: '1.50000', unit_code: 'XBX', units_per_pack: '200.00000', base_unit_code: 'H87' })).toEqual({ base_quantity: 300, base_factor: 200 });
  });

  it('is the app\'s own before the units\' ratio', () => {
    const gallons = { quantity: 3, unit_code: 'GLL', base_unit_code: 'LTR' };
    expect(insert({ ...gallons, units_per_pack: 3.78541 })).toEqual({ base_quantity: 11.356, base_factor: 3.78541 });
    expect(insert({ ...gallons, quantity: 1000, units_per_pack: 3.78541 }).base_quantity).toBe(3785.41);
    expect(insert({ ...gallons, quantity: 1000 }).base_quantity).toBe(3785.412);
  });

  it('is the ratio of the two units when the app wrote none, into a base unit on the row or fixed', () => {
    expect(insert({ quantity: 1, unit_code: 'GLL', base_unit_code: 'LTR' })).toEqual({ base_quantity: 3.785, base_factor: 3.785411784 });
    expect(insert({ quantity: 1, unit_code: 'GLL', units_per_pack: null }, FIXED_LITRE)).toEqual({ base_quantity: 3.785, base_factor: 3.785411784 });
    expect(insert({ quantity: 1, unit_code: 'GLL', base_unit_code: 'LTR' }, NO_FACTOR_FIELD)).toEqual({ base_quantity: 3.785, base_factor: 3.785411784 });
  });

  it('is 1 when the unit is the base unit, a package unit included', () => {
    expect(insert({ quantity: 50, unit_code: 'H87', base_unit_code: 'H87' })).toEqual({ base_quantity: 50, base_factor: 1 });
    expect(insert({ quantity: 4, unit_code: 'XBX', units_per_pack: '1.00000', base_unit_code: 'XBX' })).toEqual({ base_quantity: 4, base_factor: 1 });
  });

  it('is refused when it is not above zero, or not 1 between equal units', () => {
    for (const units_per_pack of [0, -200, 'many']) {
      expect(refusal(() => insert({ quantity: 1, unit_code: 'XBX', units_per_pack, base_unit_code: 'H87' })), String(units_per_pack)).toMatchObject(factorRefusal('invalid_value'));
    }
    expect(refusal(() => insert({ quantity: 1, unit_code: 'H87', units_per_pack: 200, base_unit_code: 'H87' }))).toMatchObject(factorRefusal('invalid_value'));
  });
});

describe('what is stored', () => {
  it('rounds once, half away from zero, to the base field\'s scale, in the same unit too', () => {
    expect(insert({ quantity: 1, unit_code: 'XBX', units_per_pack: 1.0005, base_unit_code: 'LTR' }).base_quantity).toBe(1.001);
    expect(insert({ quantity: -1.0005, unit_code: 'LTR', base_unit_code: 'LTR' }).base_quantity).toBe(-1.001);
    const oneDecimal = planBaseQuantities(stockLine({ base: { scale: 1 } }));
    // 0.3, where the stored factor 0.083333333333 would give 0.2.
    expect(insert({ quantity: 3, unit_code: 'H87', base_unit_code: 'DZN' }, oneDecimal)).toEqual({ base_quantity: 0.3, base_factor: 0.083333333333 });
  });

  it('a quantity of zero stores zero, never a negative one', () => {
    const { base_quantity } = insert({ quantity: -0.0001, unit_code: 'H87', base_unit_code: 'H87' });
    expect(Object.is(base_quantity, 0)).toBe(true);
  });

  it('a blank quantity stores a blank base quantity and factor, and asks for no unit', () => {
    expect(insert({ unit_code: 'XBX', base_unit_code: 'H87' })).toEqual({ base_quantity: null, base_factor: null });
    expect(update({ quantity: 1, unit_code: 'XBX', units_per_pack: 200, base_unit_code: 'H87', base_quantity: 200, base_factor: 200 }, { quantity: null }))
      .toEqual({ base_quantity: null, base_factor: null });
  });

  it('a write to a projected field is computed over', () => {
    const stored = { quantity: 1, unit_code: 'XBX', units_per_pack: 200, base_unit_code: 'H87' };
    expect(update(stored, { base_quantity: 999 })).toEqual({ base_quantity: 200, base_factor: 200 });
    expect(update(stored, { base_factor: 7 })).toEqual({ base_quantity: 200, base_factor: 200 });
  });

  it('leaves out a quantity that is no number, for the record validator to refuse', () => {
    expect(insert({ quantity: 'abc', unit_code: 'XBX', base_unit_code: 'H87' })).toEqual({});
  });
});

describe('a missing factor', () => {
  const box = { quantity: 1, unit_code: 'XBX', base_unit_code: 'H87' };

  it('is refused ERR_UNIT_FACTOR_MISSING / 400, naming both units and the field to fill', () => {
    const r = refusal(() => insert(box));
    expect(r).toMatchObject({ code: 'ERR_UNIT_FACTOR_MISSING', status: 400, field: 'units_per_pack', quantityField: 'quantity' });
    expect(r.message).toBe(
      "Insert on 'stock_line' was REFUSED: 'quantity' is converted from XBX into H87 in 'base_quantity', and no ratio connects the two units, "
        + "and 'units_per_pack' is blank. The row was not written. Write how many of the base unit one of the quantity's unit holds into "
        + "'units_per_pack', or use a unit that converts by ratio. A missing factor is never replaced by 1 or by an empty base quantity.",
    );
    // REST keeps the first 500 characters.
    expect(r.message.indexOf("into 'units_per_pack'")).toBeLessThan(480);
  });

  it('covers two dimensions, two packages, and a declaration with no factor field', () => {
    expect(refusal(() => insert({ ...box, unit_code: 'KGM' }))).toMatchObject({ code: 'ERR_UNIT_FACTOR_MISSING' });
    expect(refusal(() => insert({ ...box, base_unit_code: 'XCT' }))).toMatchObject({ code: 'ERR_UNIT_FACTOR_MISSING' });
    const r = refusal(() => insert(box, NO_FACTOR_FIELD));
    expect(r).toMatchObject({ code: 'ERR_UNIT_FACTOR_MISSING', status: 400, field: 'quantity' });
    expect(r.message).not.toContain('units_per_pack');
  });

  it('says so when the two units have a ratio too small to store', () => {
    const speck: BaseQuantityUnitLookup = () => ({ dimension: 'mass', retired: false, ratio: { digits: 1n, scale: 12 } });
    const r = refusal(() => insert({ quantity: 1, unit_code: 'SPECK', base_unit_code: 'TNE' }, PLAN, speck));
    expect(r).toMatchObject({ code: 'ERR_UNIT_FACTOR_MISSING', field: 'units_per_pack' });
    expect(r.message).toContain('the ratio of the two units is zero at 12 decimals');
  });

  it('names a stored code by its field only', () => {
    const { message } = refusal(() => update(box, { quantity: 2 }));
    expect(message).toContain("Update on 'stock_line' (record l1) was REFUSED");
    expect(message).toContain("from the unit 'unit_code' holds into the unit 'base_unit_code' holds");
    expect(message).not.toMatch(/XBX|H87/);
    expect(refusal(() => update(box, { unit_code: 'XCT' })).message).toContain("from XCT into the unit 'base_unit_code' holds");
  });

  it('is told apart from other errors by its class', () => {
    let thrown: unknown;
    try { insert(box); } catch (e) { thrown = e; }
    expect(isBaseQuantityRefusal(thrown)).toBe(true);
    expect(isBaseQuantityRefusal(new Error('x'))).toBe(false);
  });
});

describe('a stale factor', () => {
  const box = { quantity: 1, unit_code: 'XBX', units_per_pack: 200, base_unit_code: 'H87' };

  it('refuses a changed unit or base unit beside a factor this write does not carry', () => {
    const r = refusal(() => update(box, { unit_code: 'XCT' }));
    expect(r).toMatchObject(factorRefusal('invalid_value'));
    expect(r.message).toContain('the factor of the new unit, or blank (null)');
    expect(refusal(() => update(box, { unit_code: 'H87' }))).toMatchObject(factorRefusal('invalid_value'));
    expect(refusal(() => update(box, { base_unit_code: 'DZN' }))).toMatchObject(factorRefusal('invalid_value'));
  });

  it('takes the new factor, or a blank one to use the ratio', () => {
    expect(update(box, { unit_code: 'XCT', units_per_pack: 1000 })).toEqual({ base_quantity: 1000, base_factor: 1000 });
    const gallon = { quantity: 1, unit_code: 'GLL', units_per_pack: 3.78541, base_unit_code: 'LTR' };
    expect(update(gallon, { unit_code: 'MLT', units_per_pack: null })).toEqual({ base_quantity: 0.001, base_factor: 0.001 });
    expect(update(box, { unit_code: 'H87', units_per_pack: null })).toEqual({ base_quantity: 1, base_factor: 1 });
  });

  it('is no concern of a write that sends the units back unchanged, or of a row with no factor', () => {
    expect(update(box, { quantity: 2, unit_code: 'XBX', base_unit_code: 'H87' })).toEqual({ base_quantity: 400, base_factor: 200 });
    expect(update({ ...box, unit_code: 'KGM', units_per_pack: null, base_unit_code: 'GRM' }, { unit_code: 'TNE' })).toEqual({ base_quantity: 1000000, base_factor: 1000000 });
  });

  it('is judged beside a blank quantity, which a later write would fill', () => {
    const draft = { ...box, quantity: null };
    expect(refusal(() => update(draft, { unit_code: 'H87' }))).toMatchObject(factorRefusal('invalid_value'));
    // Clearing the unit names no new one; naming the next one is the change.
    expect(update(draft, { unit_code: null })).toEqual({ base_quantity: null, base_factor: null });
    expect(refusal(() => update({ ...draft, unit_code: null }, { unit_code: 'H87' }))).toMatchObject(factorRefusal('invalid_value'));
  });
});

describe('the organization\'s own units', () => {
  const rows: Row[] = [
    { code: 'PALLETKG', dimension: 'mass', ratio: '500.000000000000', retired: false },
    { code: 'CRATE', dimension: 'package', ratio: null, retired: 0 },
    { code: 'OLDKG', dimension: 'mass', ratio: '2', retired: 1 },
  ];
  async function read(images: Row[]) {
    const reads: Array<{ organizationId: string; codes: string[] }> = [];
    const lookup = await readBaseQuantityUnits(PLAN, images.map((image) => ({ image, organizationId: 'org_a' })), async (org, codes) => {
      reads.push({ organizationId: org, codes: [...codes].sort() });
      return org === 'org_a' ? rows.filter((r) => codes.includes(r.code as string)) : [];
    });
    return { reads, lookup };
  }

  it('are read once for a whole write, and never for standard or blank codes', async () => {
    const { reads } = await read([
      { unit_code: 'PALLETKG', base_unit_code: 'KGM' },
      { unit_code: 'KGM', base_unit_code: 'PALLETKG' },
      { unit_code: 'CRATE', base_unit_code: ' ' },
      { unit_code: 'crate', base_unit_code: 7 },
    ]);
    expect(reads).toEqual([{ organizationId: 'org_a', codes: ['CRATE', 'PALLETKG', 'crate'] }]);
    expect((await read([{ unit_code: 'GLL', base_unit_code: 'LTR' }])).reads).toEqual([]);
  });

  it('convert by their own ratio, both ways; a package unit has none', async () => {
    const toKg = { quantity: 1.5, unit_code: 'PALLETKG', base_unit_code: 'KGM' };
    const toPallet = { quantity: 250, unit_code: 'KGM', base_unit_code: 'PALLETKG' };
    const crate = { quantity: 1, unit_code: 'CRATE', base_unit_code: 'H87' };
    const { lookup } = await read([toKg, toPallet, crate]);
    expect(insert(toKg, PLAN, lookup)).toEqual({ base_quantity: 750, base_factor: 500 });
    expect(insert(toPallet, PLAN, lookup)).toEqual({ base_quantity: 0.5, base_factor: 0.002 });
    expect(refusal(() => insert(crate, PLAN, lookup))).toMatchObject({ code: 'ERR_UNIT_FACTOR_MISSING' });
    expect(insert({ ...crate, units_per_pack: 24 }, PLAN, lookup)).toEqual({ base_quantity: 24, base_factor: 24 });
  });

  it('are nobody else\'s: a row with no organization, or of another one, does not know them', async () => {
    const row = { quantity: 1, unit_code: 'PALLETKG', base_unit_code: 'KGM' };
    const { lookup } = await read([row]);
    expect(lookup('org_a', 'PALLETKG')).toBeDefined();
    expect(lookup(undefined, 'PALLETKG')).toBeUndefined();
    expect(lookup('org_b', 'PALLETKG')).toBeUndefined();
    const none = await readBaseQuantityUnits(PLAN, [{ image: row, organizationId: undefined }], async () => { throw new Error('read'); });
    expect(none(undefined, 'PALLETKG')).toBeUndefined();
  });

  it('a retired one is refused on either side, stored or written', async () => {
    const asUnit = { quantity: 1, unit_code: 'OLDKG', base_unit_code: 'KGM' };
    const asBase = { quantity: 1, unit_code: 'KGM', base_unit_code: 'OLDKG' };
    const { lookup } = await read([asUnit]);
    expect(refusal(() => insert(asUnit, PLAN, lookup))).toMatchObject({ code: 'ERR_UNIT_CODE_RETIRED', status: 400, field: 'unit_code' });
    expect(refusal(() => insert(asBase, PLAN, lookup))).toMatchObject({ code: 'ERR_UNIT_CODE_RETIRED', status: 400, field: 'base_unit_code' });
    const stored = refusal(() => update(asBase, { quantity: 2 }, PLAN, lookup));
    expect(stored).toMatchObject({ code: 'ERR_UNIT_CODE_RETIRED', field: 'base_unit_code' });
    expect(stored.message).not.toContain('OLDKG');
  });
});

describe('a unit that is no member', () => {
  const box = { quantity: 1, unit_code: 'XBX', units_per_pack: 200, base_unit_code: 'H87' };

  it('is refused by U5\'s own codes, on either side', () => {
    expect(refusal(() => insert({ ...box, unit_code: '' }))).toMatchObject({ code: 'ERR_UNIT_CODE_REQUIRED', status: 400, field: 'unit_code' });
    expect(refusal(() => insert({ ...box, unit_code: 'BOX' }))).toMatchObject({ code: 'ERR_UNIT_CODE_UNKNOWN', status: 400, field: 'unit_code' });
    expect(refusal(() => insert({ ...box, base_unit_code: null }))).toMatchObject({ code: 'ERR_UNIT_CODE_REQUIRED', status: 400, field: 'base_unit_code' });
    const lower = refusal(() => insert({ ...box, base_unit_code: 'h87' }));
    expect(lower).toMatchObject({ code: 'ERR_UNIT_CODE_UNKNOWN', status: 400, field: 'base_unit_code' });
    expect(lower.message).toContain("write 'H87'");
  });

  it('is refused when only the factor is written, instead of keeping the old base quantity', () => {
    // The membership check that runs after the projection does not judge a resting code here.
    for (const bad of [{ unit_code: 'BOX' }, { base_unit_code: 'PIECE' }]) {
      const r = refusal(() => update({ ...box, ...bad }, { units_per_pack: 100 }));
      expect(r).toMatchObject({ code: 'ERR_UNIT_CODE_UNKNOWN', field: Object.keys(bad)[0] });
      expect(r.message).not.toMatch(/BOX|PIECE/);
    }
  });

  it('a unit of another dimension than the quantity declares is refused before a factor is asked for', () => {
    const volume = planBaseQuantities(stockLine({ unitConfig: { unitDimension: 'volume' } }));
    expect(refusal(() => insert({ quantity: 1, unit_code: 'KGM', base_unit_code: 'LTR' }, volume)))
      .toMatchObject({ code: 'ERR_UNIT_DIMENSION_MISMATCH', status: 400, field: 'unit_code' });
  });
});

describe('a predicate update', () => {
  it('stores one patch when every row projects alike, dropping a caller\'s own value', () => {
    const same = { base_quantity: 200, base_factor: 200 };
    expect(settleBulkBaseQuantities(PLAN, { quantity: 1, base_quantity: 9 }, [same, { ...same }], 'stock_line')).toEqual({ quantity: 1, ...same });
    expect(settleBulkBaseQuantities(PLAN, { quantity: 1, base_quantity: 9 }, [], 'stock_line')).toEqual({ quantity: 1 });
  });

  it('refuses rows that project differently, naming each field that differs', () => {
    const r = refusal(() => settleBulkBaseQuantities(PLAN, { quantity: 1 }, [
      { base_quantity: 200, base_factor: 200 },
      { base_quantity: 100, base_factor: 100 },
    ], 'stock_line'));
    expect(r).toMatchObject({
      code: 'VALIDATION_FAILED',
      fields: [{ field: 'base_quantity', code: 'invalid_value' }, { field: 'base_factor', code: 'invalid_value' }],
    });
  });
});

describe('the calls the engine makes', () => {
  const schema = stockLine();
  /** A door over one organization unit, counting its reads; the organization is the row's own. */
  function door() {
    const reads: string[] = [];
    return {
      reads,
      organizationOf: (row: Row) => row.organization_id as string | undefined,
      readUnitRows: async (org: string) => {
        reads.push(org);
        return [{ code: 'SACK', dimension: 'mass', ratio: '25', retired: false }];
      },
    };
  }
  const sacks = (quantity: unknown): Row => ({ organization_id: 'org_a', quantity, unit_code: 'SACK', base_unit_code: 'KGM' });

  it('an insert projects every row in place over one read of the units', async () => {
    const d = door();
    const rows = [sacks(1), sacks(2), null, sacks(null)];
    await projectBaseQuantitiesOntoRows('stock_line', schema, rows, d);
    expect(rows.map((r) => r && [r.base_quantity, r.base_factor])).toEqual([[25, 25], [50, 25], null, [null, null]]);
    expect(d.reads).toEqual(['org_a']);
  });

  it('an insert refuses the batch, or keeps each refusal at its own row and leaves a skipped row alone', async () => {
    const rows = () => [sacks(1), { ...sacks(1), unit_code: 'XBX' }, { ...sacks(1), unit_code: 'BOX' }];
    await expect(projectBaseQuantitiesOntoRows('stock_line', schema, rows(), door()))
      .rejects.toMatchObject({ code: 'ERR_UNIT_FACTOR_MISSING', status: 400 });
    const kept: Array<[number, unknown]> = [];
    const batch = rows();
    await projectBaseQuantitiesOntoRows('stock_line', schema, batch, door(), (i, e) => kept.push([i, (e as { code: string }).code]), (i) => i === 2);
    expect(kept).toEqual([[1, 'ERR_UNIT_FACTOR_MISSING']]);
    expect(batch[0]!.base_quantity).toBe(25);
    expect(batch[2]).not.toHaveProperty('base_quantity');
  });

  it('an update reads its rows only when it touches a declaration', async () => {
    const d = door();
    const untouched = { note: 'x' };
    const never = async () => { throw new Error('read'); };
    expect(await projectBaseQuantitiesOntoPatch('stock_line', schema, untouched, never, d)).toBe(untouched);
    expect(await projectBaseQuantitiesOntoPatch('stock_line', schema, { quantity: 3 }, async () => [sacks(1)], d))
      .toEqual({ quantity: 3, base_quantity: 75, base_factor: 25 });
    expect(d.reads).toEqual(['org_a']);
  });

  it('an update of many rows is refused when they come out different', async () => {
    const boxes = [100, 200].map((units_per_pack) => ({ ...sacks(1), unit_code: 'XBX', units_per_pack, base_unit_code: 'H87' }));
    await expect(projectBaseQuantitiesOntoPatch('stock_line', schema, { quantity: 2 }, async () => boxes, door()))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await projectBaseQuantitiesOntoPatch('stock_line', schema, { quantity: 2, units_per_pack: 10 }, async () => boxes, door()))
      .toEqual({ quantity: 2, units_per_pack: 10, base_quantity: 20, base_factor: 10 });
  });

  it('an object declaring none reads nothing', async () => {
    const d = door();
    await projectBaseQuantitiesOntoRows('plain', { fields: { a: { type: 'number' } } }, [{ a: 1 }], d);
    expect(d.reads).toEqual([]);
  });
});
