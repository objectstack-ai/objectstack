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
  assertIncrementKept, assertRowNotMovedByHook, assertSameTransaction, decimalSum, incrementGuard, judgeCallerIncrement,
  provisionalAmounts, settleIncrement, writeIncrement,
} from './update-increment.js';
import { incrementPlace, rowsInLine } from './increment-line.js';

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
const ABLE = driverWith({ atomicIncrement: true });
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

  it('takes a field that a refused `baseQuantity` declaration names, which the engine does not calculate', () => {
    const schema = { name: 'line', fields: {
      crates: { type: 'number' }, factor: { type: 'number' },
      returned: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit', baseQuantity: { field: 'crates', factorUsedField: 'factor' } } },
    } };
    expect(judgeCallerIncrement('line', { crates: { by: 1 }, factor: { by: 1 } }, true, { id: 'l1' }, schema, ABLE)).toBeDefined();
  });

  it('refuses an object with no field list, where the column might hold text', () => {
    for (const schema of [undefined, { name: 'item' }]) {
      expect(() => judgeCallerIncrement('item', { qty: { by: 1 } }, true, { id: 'i1' }, schema, ABLE)).toThrow(/does not declare/);
    }
  });

  it('answers 501 where the driver cannot do it, never a read and a write', () => {
    for (const driver of [driverWith({}), driverWith({ lockRows: true }), driverWith({ atomicIncrement: true }, {})]) {
      expect(() => judge({ qty: { by: 1 } }, { id: 'i1' }, true, driver))
        .toThrow(expect.objectContaining({ code: 'NOT_IMPLEMENTED', status: 501, message: expect.stringContaining('(stub)') }));
    }
  });
});

describe('incrementGuard', () => {
  const transactional = { beginTransaction: vi.fn() };
  const main = driverWith({ lockRows: true }, transactional);
  const other = driverWith({ lockRows: true }, transactional);
  const host = (over: object = {}) => ({
    facade: { defaultDriver: 'main', drivers: new Map([['main', main], ['other', other]]) },
    isClosedUnitHandle: (h: unknown) => h === 'closed', txStore: { getStore: () => undefined }, ...over,
  }) as unknown as Parameters<typeof incrementGuard>[0];
  const ambient = host({ txStore: { getStore: () => ({ transaction: 'open' }) } });
  const open = { transaction: 'open' } as never;

  it('opens a unit on the default datasource, and locks in a transaction that is open', () => {
    const unit = { by: 'unit', inLine: false };
    const lock = { by: 'lock', inLine: false };
    expect(incrementGuard(host(), main, undefined, false)).toEqual(unit);
    expect(incrementGuard(host(), main, { transaction: 'closed' } as never, false)).toEqual(unit);
    expect(incrementGuard(host(), main, open, true)).toEqual(lock);
    expect(incrementGuard(ambient, main, undefined, true)).toEqual(lock);
    expect(incrementGuard(host(), main, undefined, true), "the call's own `transaction` option").toEqual(lock);
    expect(incrementGuard(host(), other, open, true), "another datasource's own transaction").toEqual(lock);
  });

  it('compares, in line, where no lock can be held', () => {
    const compare = { by: 'compare', inLine: true };
    expect(incrementGuard(host(), other, undefined, false), 'another datasource').toEqual(compare);
    for (const [why, driver] of [
      ['a driver that cannot lock', driverWith({}, transactional)],
      ['a driver without transactions', driverWith({ lockRows: true }, {})],
      ['one that says it has none', driverWith({ lockRows: true, transactionsUnsupported: true }, transactional)],
    ] as const) {
      expect(incrementGuard(host({ facade: { defaultDriver: 'main', drivers: new Map([['main', driver]]) } }), driver, undefined, false), why).toEqual(compare);
    }
  });

  it('never waits in line inside an open transaction, whose rows the writers ahead may be waiting for', () => {
    const compare = { by: 'compare', inLine: false };
    expect(incrementGuard(host(), driverWith({}), open, true), 'a driver that cannot lock').toEqual(compare);
    for (const driver of [other, driverWith({})]) {
      expect(incrementGuard(host(), driver, open, false), "a log object in another datasource's transaction").toEqual(compare);
      expect(incrementGuard(ambient, driver, undefined, false), 'the same, by the ambient one').toEqual(compare);
    }
  });
});

describe('incrementPlace', () => {
  const later = () => { let done = (): void => {}; const promise = new Promise<void>((resolve) => { done = resolve; }); return { promise, done }; };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const stub = () => driverWith({});
  /** One write: in line, on for as long as `held` takes, out. */
  const write = (driver: IDataDriver, id: string, log: string[], name: string, held: Promise<unknown> = Promise.resolve(), waitMs?: number) => {
    const place = incrementPlace(driver, 'item', id, waitMs);
    return place.around(async () => { await place.enter(); log.push(`${name} in`); await held; log.push(`${name} out`); place.leave(); });
  };

  it('serves the writers of one row in the order they came, and leaves nothing behind', async () => {
    const driver = stub();
    const log: string[] = [];
    const first = later();
    const all = [write(driver, 'i1', log, 'a', first.promise), write(driver, 'i1', log, 'b'), write(driver, 'i1', log, 'c')];
    await tick();
    expect(log).toEqual(['a in']);
    expect(rowsInLine(driver)).toBe(1);
    first.done();
    await Promise.all(all);
    expect(log).toEqual(['a in', 'a out', 'b in', 'b out', 'c in', 'c out']);
    await tick();
    expect(rowsInLine(driver)).toBe(0);
  });

  it('another row, and the same row on another driver, have a line of their own', async () => {
    const driver = stub();
    const log: string[] = [];
    const first = later();
    const held = write(driver, 'i1', log, 'a', first.promise);
    await Promise.all([write(driver, 'i2', log, 'b'), write(stub(), 'i1', log, 'c')]);
    expect(log).toEqual(['a in', 'b in', 'c in', 'b out', 'c out']);
    first.done();
    await held;
  });

  it('a write that throws gives its place free, wherever it throws', async () => {
    const driver = stub();
    const log: string[] = [];
    const place = incrementPlace(driver, 'item', 'i1');
    const failing = place.around(async () => { await place.enter(); throw new Error('no'); });
    const behind = write(driver, 'i1', log, 'b');
    await expect(failing).rejects.toThrow('no');
    await behind;
    await expect(incrementPlace(driver, 'item', 'i1').around(async () => { throw new Error('before its turn'); })).rejects.toThrow('before');
    await tick();
    expect(rowsInLine(driver)).toBe(0);
  });

  it('a write that waited long enough goes on without its turn, and those behind it still wait for the first', async () => {
    const driver = stub();
    const log: string[] = [];
    const first = later();
    const held = write(driver, 'i1', log, 'a', first.promise);
    const impatient = write(driver, 'i1', log, 'b', Promise.resolve(), 5);
    const patient = write(driver, 'i1', log, 'c');
    await impatient;
    await tick();
    expect(log).toEqual(['a in', 'b in', 'b out']);
    first.done();
    await Promise.all([held, patient]);
    expect(log.slice(3)).toEqual(['a out', 'c in', 'c out']);
  });

  it('a write made inside a turn does not wait; one made after the turn is over does', async () => {
    const driver = stub();
    const log: string[] = [];
    const outer = incrementPlace(driver, 'item', 'i1');
    const first = later();
    await outer.around(async () => {
      await outer.enter();
      await write(driver, 'i1', log, 'a hook of the write');
      outer.leave();
      const other = write(driver, 'i2', log, 'other', first.promise);
      const after = write(driver, 'i2', log, 'an after hook');
      await tick();
      expect(log).toEqual(['a hook of the write in', 'a hook of the write out', 'other in']);
      first.done();
      await Promise.all([other, after]);
    });
    await tick();
    expect(rowsInLine(driver)).toBe(0);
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
    expect(() => assertIncrementKept('item', { qty: 2 }, { qty: 3 }, SCHEMA)).toThrow(expect.objectContaining({ code: 'ERR_HOOK_MOVED_INCREMENT' }));
    expect(() => assertRowNotMovedByHook('item', { qty: { by: 1 } }, { qty: '5' }, { qty: 5 })).not.toThrow();
  });
});

describe('assertSameTransaction', () => {
  it('a hook that moved the write out of the transaction holding the row refuses it, by the code of a hook fault', () => {
    const held = {};
    expect(() => assertSameTransaction('item', held, held)).not.toThrow();
    for (const other of [{}, undefined]) {
      expect(() => assertSameTransaction('item', held, other))
        .toThrow(expect.objectContaining({ code: 'ERR_HOOK_MOVED_INCREMENT', message: expect.stringMatching(/another transaction/) }));
    }
  });
});

describe('writeIncrement', () => {
  it('hands the driver the amount and its bounds, never the settled number, and the precondition', async () => {
    const incrementById = vi.fn(async () => ({ id: 'i1', qty: 2 }));
    const change = { qty: { by: -3, min: 0 } };
    await writeIncrement(driverWith({}, { incrementById }), 'item', 'i1', change, { id: 'i1', qty: 2, name: 'x' }, { name: 'y' }, undefined);
    expect(incrementById).toHaveBeenCalledWith('item', 'i1', { increment: change, set: { name: 'x' }, where: { name: 'y' } }, undefined);
  });

  it('with no lock held, compares each number with the one it was judged on, beside the precondition', async () => {
    const incrementById = vi.fn(async (..._args: unknown[]) => ({ id: 'i1', qty: 2 }));
    const driver = driverWith({}, { incrementById });
    const change = { qty: { by: -3, min: 0 } };
    const judgedOn = { id: 'i1', qty: '5.0', name: 'y' };
    const where = async (precondition: object | undefined) => {
      await writeIncrement(driver, 'item', 'i1', change, { qty: 2 }, precondition as never, undefined, judgedOn);
      return (incrementById.mock.lastCall![2] as { where: unknown }).where;
    };
    expect(await where(undefined)).toEqual({ qty: '5.0' });
    // Both may name one field: the caller's `expect` is not replaced by the engine's own compare.
    expect(await where({ qty: 4 })).toEqual({ $and: [{ qty: 4 }, { qty: '5.0' }] });
  });

  it('a statement that wrote nothing is a conflict, never success', async () => {
    await expect(writeIncrement(driverWith({}, { incrementById: async () => null }), 'item', 'i1', { qty: { by: 1 } }, { qty: 2 }, undefined, undefined))
      .rejects.toMatchObject({ code: 'CONCURRENT_UPDATE', status: 409 });
  });
});
