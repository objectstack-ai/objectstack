// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0158 U7 R2; L4; Open items 4 and 6] `unitConfig.baseQuantity:
 * { field, factorField?, factorUsedField }`: a `record`-mode quantity declares
 * by pointer where the engine stores it converted into its base unit.
 *
 * Two doors, as for `homeAmount`: `UnitConfigSchema` refuses what one config
 * can see, and the object's `superRefine` refuses what the pointers name.
 */

import { describe, it, expect } from 'vitest';

import { UnitConfigSchema } from './field.zod';
import { ObjectExtensionSchema, ObjectSchema } from './object.zod';

const BASE = { field: 'base_quantity', factorField: 'units_per_pack', factorUsedField: 'base_factor' } as const;
const RECORD = { unitMode: 'record', unitField: 'unit_code', baseQuantity: BASE } as const;

const FIELDS = {
  quantity: { type: 'number', scale: 5, unitConfig: RECORD },
  unit_code: { type: 'text' },
  units_per_pack: { type: 'number', scale: 5 },
  base_unit_code: { type: 'text' },
  base_quantity: { type: 'number', scale: 3, readonly: true, unitConfig: { unitMode: 'record', unitField: 'base_unit_code' } },
  base_factor: { type: 'number', scale: 12, readonly: true },
} as const;
type Name = keyof typeof FIELDS;

/** The stock line with some fields changed; `undefined` in a change deletes the key. */
function issuesOf(changes: Record<string, Record<string, unknown>>): Array<{ path: string; message: string }> {
  const fields: Record<string, Record<string, unknown>> = Object.fromEntries(Object.entries(FIELDS).map(([k, v]) => [k, { ...v }]));
  for (const [name, change] of Object.entries(changes)) {
    fields[name] = { ...(fields[name] ?? {}), ...change };
    for (const [key, value] of Object.entries(change)) if (value === undefined) delete fields[name]![key];
  }
  const r = ObjectSchema.safeParse({ name: 'stock_line', label: 'Stock line', fields });
  return r.success ? [] : r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
}
const at = (key: string, quantity = 'quantity'): string => `fields.${quantity}.unitConfig.baseQuantity.${key}`;
const pointing = (change: Record<string, unknown>) => ({ quantity: { unitConfig: { ...RECORD, baseQuantity: { ...BASE, ...change } } } });

describe('`UnitConfigSchema`: `baseQuantity` under `record` only', () => {
  it('accepts the three pointers, and leaves `factorField` optional', () => {
    expect(UnitConfigSchema.parse(RECORD)).toEqual(RECORD);
    const { factorField: _dropped, ...byRatio } = BASE;
    expect(UnitConfigSchema.parse({ ...RECORD, baseQuantity: byRatio })).toEqual({ ...RECORD, baseQuantity: byRatio });
  });

  it.each([
    ['fixed', { unitMode: 'fixed', unit: 'KGM' }],
    ['code', { unitMode: 'code' }],
  ])('refuses it under `%s`, naming the mode that reads it', (_mode, config) => {
    const r = UnitConfigSchema.safeParse({ ...config, baseQuantity: BASE });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.code)).toEqual(['unrecognized_keys']);
    expect(r.error!.issues[0]!.message).toContain("`baseQuantity` is read only under `unitMode: 'record'`");
  });

  it.each(['field', 'factorUsedField'] as const)('refuses a declaration without `%s`', (key) => {
    const { [key]: _dropped, ...rest } = BASE;
    const r = UnitConfigSchema.safeParse({ ...RECORD, baseQuantity: rest });
    expect(r.error?.issues.map((i) => i.path.join('.'))).toEqual([`baseQuantity.${key}`]);
    expect(r.error!.issues[0]!.message).toContain(`\`baseQuantity\` needs \`${key}\``);
  });

  it('refuses an empty pointer and an unknown key, steering a near miss', () => {
    expect(UnitConfigSchema.safeParse({ ...RECORD, baseQuantity: { ...BASE, factorField: '' } }).error?.issues[0]!.message)
      .toContain('an empty name points at nothing');
    const wrong = UnitConfigSchema.safeParse({ ...RECORD, baseQuantity: { ...BASE, baseUnit: 'H87' } }).error!.issues[0]!;
    expect(wrong.code).toBe('unrecognized_keys');
    expect(wrong.message).toContain('put `unitConfig` on the field `field` names');
  });
});

describe('the object judges what `baseQuantity` names', () => {
  it('accepts a base unit on the record or fixed, with or without an app factor', () => {
    expect(issuesOf({})).toEqual([]);
    expect(issuesOf({ base_quantity: { unitConfig: { unitMode: 'fixed', unit: 'H87' } } })).toEqual([]);
    expect(issuesOf({ quantity: { unitConfig: { ...RECORD, baseQuantity: { field: 'base_quantity', factorUsedField: 'base_factor' } } } })).toEqual([]);
    expect(issuesOf({ base_factor: { scale: undefined } })).toEqual([]);
  });

  it.each(['field', 'factorField', 'factorUsedField'] as const)('refuses `%s` naming nothing, itself, a path or a field that is no number', (key) => {
    for (const [target, says] of [
      ['nowhere', 'declares no other field `nowhere`'],
      ['quantity', 'declares no other field `quantity`'],
      ['item.factor', 'a path to a related record is reserved'],
      ['unit_code', 'a `text` field'],
    ] as const) {
      const issues = issuesOf(pointing({ [key]: target }));
      expect(issues.map((i) => i.path), target).toEqual([at(key)]);
      expect(issues[0]!.message).toContain(says);
    }
  });

  // A roll-up is written when its children change, not with the record a factor belongs to.
  it('refuses a roll-up (`summary`) as the quantity, the app\'s factor or an output', () => {
    const summary = { type: 'summary', unitConfig: undefined, summaryOperations: { object: 'pack', field: 'n', function: 'sum' } };
    for (const [name, key] of [['units_per_pack', 'factorField'], ['base_quantity', 'field'], ['base_factor', 'factorUsedField']] as Array<[Name, string]>) {
      expect(issuesOf({ [name]: summary }), name).toEqual([{ path: at(key), message: expect.stringContaining('a `summary` field') }]);
    }
    expect(issuesOf({ quantity: { type: 'summary', summaryOperations: summary.summaryOperations } })).not.toEqual([]);
  });

  it.each([['base_quantity', 'field'], ['base_factor', 'factorUsedField']] as Array<[Name, string]>)(
    'refuses `%s` unless only the engine writes it, both faults in one issue', (name, key) => {
      expect(issuesOf({ [name]: { readonly: undefined } })).toEqual([
        { path: at(key), message: expect.stringContaining(`add \`readonly: true\` to \`${name}\`.`) },
      ]);
      expect(issuesOf({ [name]: { readonly: false, expression: 'record.quantity' } })).toEqual([
        { path: at(key), message: expect.stringContaining(`and delete \`expression\` from \`${name}\``) },
      ]);
    });

  it('refuses a base field without a unit or without a scale, and accepts scale 0', () => {
    expect(issuesOf({ base_quantity: { unitConfig: undefined } })).toEqual([
      { path: at('field'), message: expect.stringContaining('declares no `unitConfig`') },
    ]);
    expect(issuesOf({ base_quantity: { scale: undefined } })).toEqual([
      { path: at('field'), message: expect.stringContaining('declares no `scale`') },
    ]);
    expect(issuesOf({ base_quantity: { scale: 0 } })).toEqual([]);
  });

  it('refuses a factor field whose `scale` would hide digits of the factor', () => {
    expect(issuesOf({ base_factor: { scale: 11 } })).toEqual([
      { path: at('factorUsedField'), message: expect.stringContaining('`scale: 11`, below the 12 decimal places') },
    ]);
  });

  it('refuses one column for two outputs, in one declaration or in two', () => {
    expect(issuesOf(pointing({ factorUsedField: 'base_quantity' }))).toEqual([
      { path: at('factorUsedField'), message: expect.stringContaining('`quantity.unitConfig.baseQuantity.field` already names') },
    ]);
    const shared = issuesOf({
      returned: { type: 'number', unitConfig: { ...RECORD, baseQuantity: { ...BASE, field: 'base_returned' } } },
      base_returned: { ...FIELDS.base_quantity },
    });
    expect(shared).toEqual([
      { path: at('factorUsedField', 'returned'), message: expect.stringContaining('one column cannot store two values') },
    ]);
  });

  it('refuses an app factor that is an output, and a chain of conversions', () => {
    expect(issuesOf(pointing({ factorField: 'base_factor' }))).toEqual([
      { path: at('factorField'), message: expect.stringContaining('a field the engine writes') },
    ]);
    const chain = issuesOf({
      base_quantity: { unitConfig: { unitMode: 'record', unitField: 'base_unit_code', baseQuantity: { field: 'pallets', factorUsedField: 'pallet_factor' } } },
      pallets: { ...FIELDS.base_quantity, unitConfig: { unitMode: 'fixed', unit: 'H87' } },
      pallet_factor: { ...FIELDS.base_factor },
    });
    expect(chain).toEqual([{ path: at('field'), message: expect.stringContaining('A quantity is converted once') }]);
  });
});

describe('an object extension judges it over the fields it adds', () => {
  const RETURNED = { type: 'number', unitConfig: { ...RECORD, baseQuantity: { field: 'base_returned', factorField: 'units_per_pack', factorUsedField: 'returned_factor' } } };
  const WHOLE = { returned: RETURNED, base_returned: FIELDS.base_quantity, returned_factor: FIELDS.base_factor };
  const extensionIssues = (fields: Record<string, unknown>) => {
    const r = ObjectExtensionSchema.safeParse({ extend: 'stock_line', fields });
    return r.success ? [] : r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  };

  it('takes one whose two results it adds; the app factor and the units may be the object\'s own', () => {
    expect(extensionIssues(WHOLE)).toEqual([]);
  });

  it.each([['base_returned', 'field'], ['returned_factor', 'factorUsedField']])('refuses a result it does not add, `%s`, with the remedy', (name, key) => {
    const { [name as 'base_returned']: _left, ...rest } = WHOLE;
    expect(extensionIssues(rest)).toEqual([{ path: at(key, 'returned'), message: expect.stringContaining('which this extension of `stock_line` does not add') }]);
    expect(extensionIssues(rest)[0]!.message).toMatch(/If `returned` is a quantity of the object, declare both result fields of the object again in `fields`.*under a name the object does not have, e\.g\. `(ext_)?returned_\w+: Field\.number\(.*readonly: true/);
  });

  it('asks of its results and of a factor it adds what an object is asked', () => {
    const refused = (change: Record<string, unknown>) => extensionIssues({ ...WHOLE, ...change }).map((i) => i.message);
    expect(refused({ base_returned: { ...FIELDS.base_quantity, readonly: false } })).toEqual([expect.stringContaining('does not declare `readonly: true`')]);
    expect(refused({ returned_factor: { ...FIELDS.base_factor, scale: 5 } })).toEqual([expect.stringContaining('below the 12 decimal places')]);
    expect(refused({ units_per_pack: { type: 'text' } })).toEqual([expect.stringContaining('a `text` field')]);
    expect(refused({ again: RETURNED })).toEqual([expect.stringContaining('already names'), expect.stringContaining('already names')]);
    const itself = { ...RETURNED, unitConfig: { ...RECORD, baseQuantity: { ...RETURNED.unitConfig.baseQuantity, factorField: 'returned' } } };
    expect(refused({ returned: itself })).toEqual([expect.stringContaining('declares no other field `returned`')]);
  });
});
