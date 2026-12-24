// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44246] The pure steps of a by-id update's `increment`: what the option
 * takes, the decimal sum, the judgement on the locked row, and what a hook or
 * a read-only strip may not do to it. The write itself is measured on real
 * databases in `@objectstack/rest`'s `update-increment-dialects.test.ts`, the
 * permissions in plugin-security's `update-increment-permission.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import type { IDataDriver } from '@objectstack/spec/contracts';
import {
  assertIncrementKept, assertRowNotMovedByHook, decimalSum, incrementOpensUnit, judgeCallerIncrement,
  provisionalAmounts, settleIncrement, writeIncrement,
} from './update-increment.js';

const SCHEMA = {
  name: 'item',
  fields: {
    name: { type: 'text' },
    qty: { type: 'number', label: 'In stock' },
    price: { type: 'currency' },
    due: { type: 'date' },
    total: { type: 'summary' },
    twice: { type: 'number', expression: 'record.qty * 2' },
    open: { type: 'formula', expression: 'record.qty > 0' },
  },
};
const driverWith = (supports: object, rest: object = { incrementById: vi.fn() }) =>
  ({ name: 'stub', supports, ...rest }) as unknown as IDataDriver;
const ABLE = driverWith({ atomicIncrement: true, lockRows: true });
const judge = (increment: unknown, data: unknown = { id: 'i1' }, byId = true, driver = ABLE) =>
  judgeCallerIncrement('item', increment, byId, data, SCHEMA, driver);

describe('judgeCallerIncrement', () => {
  it('answers undefined without the option, and the judged map with it', () => {
    expect(judge(undefined)).toBeUndefined();
    expect(judge({ qty: { by: -3, min: 0, max: undefined }, price: { by: 0.5 } }))
      .toEqual({ qty: { by: -3, min: 0 }, price: { by: 0.5 } });
  });

  const misuse: Array<[string, unknown, RegExp, unknown?, boolean?]> = [
    ['a predicate update', { qty: { by: 1 } }, /address one record by id/, { name: 'x' }, false],
    ['not an object', [['qty', 1]], /must be a plain object/],
    ['empty', {}, /is empty/],
    ['a bare number', { qty: 1 }, /takes an object for 'qty'/],
    ['an unknown key', { qty: { by: 1, floor: 0 } }, /does not know 'floor'/],
    ['no amount', { qty: { min: 0 } }, /finite number other than 0/],
    ['an amount of 0', { qty: { by: 0 } }, /finite number other than 0/],
    ['an amount as text', { qty: { by: '1' } }, /finite number other than 0/],
    ['an infinite amount', { qty: { by: Infinity } }, /finite number other than 0/],
    ['a bound that is no number', { qty: { by: 1, max: NaN } }, /finite numbers as the bounds/],
    ['a null bound', { qty: { by: 1, max: null } }, /finite numbers as the bounds/],
    ['bounds the wrong way round', { qty: { by: 1, min: 5, max: 1 } }, /`min` above the `max`/],
    ['a field the data sets too', { qty: { by: 1 } }, /which the data sets too/, { id: 'i1', qty: 4 }],
    ['the id', { id: { by: 1 } }, /cannot change the `id`|sets too/, {}],
    ['an undeclared field', { colour: { by: 1 } }, /does not declare/],
    ['a name every object has', { constructor: { by: 1 } }, /does not declare/],
    ['a text field', { name: { by: 1 } }, /not a stored number/],
    ['a date', { due: { by: 1 } }, /not a stored number/],
    ['a roll-up', { total: { by: 1 } }, /not a stored number/],
    ['a stored computed number', { twice: { by: 1 } }, /computed/],
    ['a formula', { open: { by: 1 } }, /not a stored number/],
  ];
  it.each(misuse)('refuses %s', (_name, increment, why, data, byId) => {
    expect(() => judge(increment, data ?? { id: 'i1' }, byId ?? true)).toThrow(why);
  });

  // The projection's number would be left out of the statement, and the amount added to the old one.
  it.each([
    ['a home amount', 'amount_home'], ['the rate of a home amount', 'amount_rate'],
    ['a base quantity', 'base_qty'], ['the factor of a base quantity', 'base_factor'],
  ])('refuses %s, which the engine calculates, and takes the number it is calculated from', (_name, output) => {
    const schema = { name: 'line', fields: {
      code: { type: 'text' }, day: { type: 'date' }, unit: { type: 'text' }, per_pack: { type: 'number' },
      amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'code', homeAmount: { field: 'amount_home', rateDate: 'day', rateField: 'amount_rate' } } },
      amount_home: { type: 'currency', readonly: true },
      amount_rate: { type: 'number', scale: 12, readonly: true },
      qty: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit', baseQuantity: { field: 'base_qty', factorField: 'per_pack', factorUsedField: 'base_factor' } } },
      base_qty: { type: 'number', scale: 3, readonly: true, unitConfig: { unitMode: 'fixed', unit: 'H87' } },
      base_factor: { type: 'number', scale: 12, readonly: true },
    } };
    const on = (field: string) => () => judgeCallerIncrement('line', { [field]: { by: 1 } }, true, { id: 'l1' }, schema, ABLE);
    expect(on(output)).toThrow(`names '${output}', which is not a stored number the caller may write (computed).`);
    for (const input of ['amount', 'qty', 'per_pack']) expect(on(input)).not.toThrow();
  });

  it('refuses an object with no field list, where the column might hold text', () => {
    for (const schema of [undefined, { name: 'item' }]) {
      expect(() => judgeCallerIncrement('item', { qty: { by: 1 } }, true, { id: 'i1' }, schema, ABLE)).toThrow(/does not declare/);
    }
  });

  it('answers 501 where the driver cannot do it, never a read and a write', () => {
    for (const driver of [
      driverWith({}), driverWith({ atomicIncrement: true }), driverWith({ lockRows: true }),
      driverWith({ atomicIncrement: true, lockRows: true }, {}),
    ]) {
      expect(() => judge({ qty: { by: 1 } }, { id: 'i1' }, true, driver))
        .toThrow(expect.objectContaining({ code: 'NOT_IMPLEMENTED', status: 501, reason: 'driver' }));
    }
  });
});

describe('incrementOpensUnit', () => {
  const main = driverWith({}, { beginTransaction: vi.fn() });
  const other = driverWith({}, { beginTransaction: vi.fn() });
  const host = (over: object = {}) => ({
    defaultDriver: 'main', drivers: new Map([['main', main], ['other', other]]), getDriver: () => main,
    isClosedUnitHandle: (h: unknown) => h === 'closed', txStore: { getStore: () => undefined }, ...over,
  }) as unknown as Parameters<typeof incrementOpensUnit>[0];

  it('opens one on the default datasource, and joins one that is open', () => {
    expect(incrementOpensUnit(host(), 'item', undefined)).toBe(true);
    expect(incrementOpensUnit(host(), 'item', { transaction: 'closed' } as never)).toBe(true);
    expect(incrementOpensUnit(host(), 'item', { transaction: 'open' } as never)).toBe(false);
    expect(incrementOpensUnit(host({ txStore: { getStore: () => ({ transaction: 'open' }) } }), 'item', undefined)).toBe(false);
    expect(incrementOpensUnit(host(), 'item', undefined, 'open'), "the call's own `transaction` option").toBe(false);
  });

  it('answers 501 on another datasource, unless its own transaction is passed', () => {
    const there = host({ getDriver: () => other });
    expect(() => incrementOpensUnit(there, 'item', undefined))
      .toThrow(expect.objectContaining({ code: 'NOT_IMPLEMENTED', status: 501, reason: 'datasource', message: expect.stringContaining('default datasource') }));
    expect(incrementOpensUnit(there, 'item', { transaction: 'open' } as never)).toBe(false);
  });

  it('answers 501 where the default driver has no transactions', () => {
    const none = driverWith({});
    expect(() => incrementOpensUnit(host({ drivers: new Map([['main', none]]), getDriver: () => none }), 'item', undefined))
      .toThrow(expect.objectContaining({ status: 501 }));
  });
});

describe('the numbers', () => {
  it('adds as decimals', () => {
    expect(decimalSum(0.1, 0.2)).toBe(0.3);
    expect(decimalSum(12345678901234.56, -0.01)).toBe(12345678901234.55);
    expect(decimalSum(1e-7, 2e-7)).toBe(3e-7);
    expect(decimalSum(5, -5)).toBe(0);
    expect(decimalSum(1e21, 1)).toBe(1e21);
  });

  it('provisional numbers stand in for a row that is not there, and read text a driver returns', () => {
    expect(provisionalAmounts({ qty: { by: -3 } }, null)).toEqual({ qty: -3 });
    expect(provisionalAmounts({ qty: { by: -3 } }, { qty: '10.50' })).toEqual({ qty: 7.5 });
  });

  it('settles on the locked row: a bound is inclusive, a broken one is 409, an empty field is refused', () => {
    const settle = (change: object, row: object) => settleIncrement('item', 'i1', { qty: change as never }, row as never, SCHEMA);
    expect(settle({ by: -5, min: 0 }, { qty: 5 })).toEqual({ qty: 0 });
    expect(settle({ by: 5, max: 10 }, { qty: 5 })).toEqual({ qty: 10 });
    expect(() => settle({ by: -6, min: 0 }, { qty: 5 })).toThrow(expect.objectContaining({
      code: 'INCREMENT_OUT_OF_BOUNDS', status: 409, httpStatus: 409, object: 'item', recordId: 'i1', field: 'qty', bound: 'min', limit: 0, by: -6,
      message: 'Nothing was changed: changing In stock by -6 would take it below 0.',
    }));
    expect(() => settle({ by: 6, max: 10 }, { qty: 5 })).toThrow(expect.objectContaining({ bound: 'max', limit: 10 }));
    expect(() => settle({ by: 1 }, { qty: null })).toThrow(expect.objectContaining({ name: 'ValidationError' }));
  });
});

describe('after the hooks and the strips', () => {
  it('a field a read-only strip took refuses the write', () => {
    expect(() => assertIncrementKept('item', { qty: 2 }, { name: 'x' }, SCHEMA))
      .toThrow(expect.objectContaining({
        name: 'ReadonlyFieldRejectedError', code: 'ERR_READONLY_FIELD_REJECTED', fields: ['qty'], message: expect.stringMatching(/'qty', which is read-only for this write/),
      }));
    expect(() => assertIncrementKept('item', { qty: 2 }, { qty: 2, name: 'x' }, SCHEMA)).not.toThrow();
  });

  it('a hook that wrote another number refuses the write, through the payload or through the row', () => {
    expect(() => assertIncrementKept('item', { qty: 2 }, { qty: 3 }, SCHEMA)).toThrow(/'beforeUpdate' hook changed 'qty'/);
    expect(() => assertRowNotMovedByHook('item', { qty: { by: 1 } }, { qty: 5 }, { qty: 4 })).toThrow(/'beforeUpdate' hook changed 'qty'/);
    expect(() => assertRowNotMovedByHook('item', { qty: { by: 1 } }, { qty: 5 }, null)).toThrow(/'beforeUpdate' hook/);
    expect(() => assertRowNotMovedByHook('item', { qty: { by: 1 } }, { qty: '5' }, { qty: 5 })).not.toThrow();
  });
});

describe('writeIncrement', () => {
  it('hands the driver the amount and its bounds, never the settled number, and the precondition', async () => {
    const incrementById = vi.fn(async () => ({ id: 'i1', qty: 2 }));
    const change = { qty: { by: -3, min: 0 } };
    await writeIncrement(driverWith({}, { incrementById }), 'item', 'i1', change, { id: 'i1', qty: 2, name: 'x' }, { name: 'y' }, undefined);
    expect(incrementById).toHaveBeenCalledWith('item', 'i1', { increment: change, set: { name: 'x' }, where: { name: 'y' } }, undefined);
  });

  it('a statement that wrote nothing is a conflict, never success', async () => {
    await expect(writeIncrement(driverWith({}, { incrementById: async () => null }), 'item', 'i1', { qty: { by: 1 } }, { qty: 2 }, undefined, undefined))
      .rejects.toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });
  });
});
