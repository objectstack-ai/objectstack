// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [#44370] Which unit a cell names, and which columns are read that way. */

import { describe, it, expect, vi } from 'vitest';
import { buildFieldMetaMap } from './import-field-meta.js';
import { coerceFieldValue } from './import-coerce.js';
import { createUnitResolver } from './import-unit-names.js';

const ZH: Record<string, string> = { 'messages.standardUnitH87': '件', 'messages.standardUnitXBX': '盒' };
const OWN = [
  { code: 'BOX_12', label: 'Box of 12', dimension: 'count', retired: false },
  { code: 'CRATE', label: 'Pallet', dimension: 'count', retired: 0 },
  { code: 'OLD_1', label: 'Old unit', dimension: 'count', retired: 1 },
];
const resolver = (own: Array<Record<string, unknown>> = OWN, locale?: string) => {
  const readOrganizationUnits = vi.fn(async () => own);
  const isOrganizationCode = vi.fn(async (code: string) => code === 'ROLL');
  return {
    read: readOrganizationUnits,
    ask: isOrganizationCode,
    resolve: createUnitResolver({ locale, translate: (key) => ZH[key] ?? key, readOrganizationUnits, isOrganizationCode }),
  };
};

describe('createUnitResolver', () => {
  it('a name, a symbol and the code read as one code', async () => {
    const { resolve } = resolver();
    for (const cell of ['H87', 'piece', 'Piece', ' PIECE ']) expect(await resolve(cell), cell).toEqual({ code: 'H87' });
    for (const cell of ['KGM', 'kilogram', 'kg', 'ｋｇ']) expect(await resolve(cell), cell).toEqual({ code: 'KGM' });
    for (const cell of ['MTK', 'm²', 'm2', 'Square  metre']) expect(await resolve(cell), cell).toEqual({ code: 'MTK' });
    for (const cell of ['l', 'L']) expect(await resolve(cell), cell).toEqual({ code: 'LTR' });
  });

  it('a symbol counts case, and a code is never folded', async () => {
    const { resolve } = resolver();
    for (const cell of ['KG', 'Mg', 'M', 'kgm', 'gal', 'nonsense', '']) expect(await resolve(cell), cell).toEqual({});
  });

  it('a name is read in English and in the importing person\'s language, and in no other', async () => {
    expect(await resolver(OWN, 'zh-CN').resolve('件')).toEqual({ code: 'H87' });
    expect(await resolver(OWN, 'zh-CN').resolve('piece')).toEqual({ code: 'H87' });
    expect(await resolver(OWN).resolve('件')).toEqual({});
  });

  it('an organization\'s own unit is read by its label', async () => {
    expect(await resolver().resolve('box of 12')).toEqual({ code: 'BOX_12' });
  });

  it('two units with the name answer both codes; the column\'s dimension leaves one', async () => {
    const { resolve } = resolver();
    expect(await resolve('pallet')).toEqual({ ambiguous: ['XPX', 'CRATE'] });
    expect(await resolve('pallet', 'package')).toEqual({ code: 'XPX' });
    expect(await resolve('piece', 'mass')).toEqual({});
  });

  it('one unit\'s name and another\'s symbol are two units', async () => {
    expect(await resolver([{ code: 'KEG_1', label: 'KG', dimension: 'count' }]).resolve('kg')).toEqual({ ambiguous: ['KGM', 'KEG_1'] });
  });

  it('without the organization\'s units no name or symbol is read, only a standard code', async () => {
    const resolve = createUnitResolver({ readOrganizationUnits: async () => undefined, isOrganizationCode: async () => false });
    for (const cell of ['ROLL', 'roll', 'piece', 'kg']) expect(await resolve(cell), cell).toEqual({});
    expect(await resolve('H87')).toEqual({ code: 'H87' });
  });

  it('a code wins over a name, a retired code is itself, and a retired unit\'s label names nothing', async () => {
    const { resolve } = resolver();
    expect(await resolve('CRATE')).toEqual({ code: 'CRATE' });
    expect(await resolve('crate')).toEqual({ code: 'XCR' });
    expect(await resolve('OLD_1')).toEqual({ code: 'OLD_1' });
    expect(await resolve('Old unit')).toEqual({});
  });

  it('a code the read of the units left out is itself, and only a cell that would be read as a name is asked about', async () => {
    const { ask, resolve } = resolver();
    for (const cell of ['ROLL', 'ROLL']) expect(await resolve(cell)).toEqual({ code: 'ROLL' });
    expect(await resolve('PIECE')).toEqual({ code: 'H87' });
    expect(await resolve('roll')).toEqual({ code: 'XRO' });
    for (const cell of ['H87', 'BOX_12', 'kg', 'NONSENSE']) await resolve(cell);
    expect(ask.mock.calls).toEqual([['ROLL'], ['PIECE']]);
  });

  it('the organization\'s units are read once, and never for a standard code', async () => {
    const { resolve, read } = resolver();
    await resolve('KGM');
    expect(read).not.toHaveBeenCalled();
    await Promise.all(['piece', 'BOX_12', 'nonsense', 'kg'].map((cell) => resolve(cell)));
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('the unit code columns of an object', () => {
  const map = buildFieldMetaMap({
    fields: {
      base_unit: { type: 'text', unitConfig: { unitMode: 'code' } },
      weight: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'weight_unit', unitDimension: 'mass' } },
      weight_unit: { type: 'text' },
      length: { type: 'number', unitConfig: { unitMode: 'fixed', unit: 'MTR' } },
      note: { type: 'text' },
    },
  });

  it('are a standalone code field and the field a quantity points at, with its dimension', () => {
    expect([...map].filter(([, m]) => m.unitCode).map(([name, m]) => [name, m.unitCode]))
      .toEqual([['base_unit', {}], ['weight_unit', { dimension: 'mass' }]]);
  });

  it('a cell of one stores the code, a cell of any other column stays as written', async () => {
    const ctx = { resolveUnit: resolver().resolve };
    expect(await coerceFieldValue(' piece ', map.get('base_unit'), ctx)).toEqual({ value: 'H87' });
    expect(await coerceFieldValue('nonsense', map.get('base_unit'), ctx)).toEqual({ value: 'nonsense' });
    expect(await coerceFieldValue('piece', map.get('note'), ctx)).toEqual({ value: 'piece' });
    expect(await coerceFieldValue('piece', map.get('base_unit'), {})).toEqual({ value: 'piece' });
  });

  it('a cell naming two units is refused with both codes', async () => {
    const out = await coerceFieldValue('pallet', map.get('base_unit'), { resolveUnit: resolver().resolve });
    expect('error' in out && out.error).toEqual({
      field: 'base_unit', code: 'unit_ambiguous',
      message: 'base_unit: "pallet" names more than one unit (XPX, CRATE): write the code of the one you mean',
    });
  });
});
