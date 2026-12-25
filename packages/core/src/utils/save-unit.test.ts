// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { engineCanRollBack } from './migration-journal.js';
import { engineCanSaveWhole, isForOneSave, isSaveUnitOver, receiptOfSave, saveReceiptFor, saveUnitOf, storedSaveRecordsOf } from './save-unit.js';

const engineOn = (driver: object) => ({
  calls: [] as unknown[][],
  async transaction(...args: unknown[]) { this.calls.push(args); return 'done'; },
  getDefaultDriverName: () => 'd',
  getDriverByName: () => driver,
});
const ORDINARY = { beginTransaction: async () => ({}) };
const NONE = { ...ORDINARY, supports: { transactionsUnsupported: true } };
const SHORT = { ...NONE, beginShortTransaction: async () => ({}), supports: { transactionsUnsupported: true, shortTransactions: true } };

describe('[#44542] the door for a save that is stored whole', () => {
  it('is transaction() with what the caller passed, and only the engine can tell', async () => {
    const engine = engineOn(SHORT);
    const work = async () => undefined;
    expect(await saveUnitOf(engine)!(work, { userId: 'u' }, { require: true })).toBe('done');
    const [callback, context, options] = engine.calls[0]!;
    expect([callback, context, Object.entries(options as object)]).toEqual([work, { userId: 'u' }, [['require', true]]]);
    expect([isForOneSave(options), isForOneSave({ require: true }), isForOneSave(undefined)]).toEqual([true, false, false]);
    for (const none of [undefined, null, {}, { transaction: 'x' }]) expect(saveUnitOf(none)).toBeUndefined();
  });

  it('a short transaction is enough for one save, and never for engineCanRollBack', () => {
    const answers = (engine: unknown) => [engineCanSaveWhole(engine), engineCanRollBack(engine)];
    expect(answers(engineOn(ORDINARY))).toEqual([true, true]);
    expect(answers(engineOn(SHORT))).toEqual([true, false]);
    expect(answers(engineOn(NONE))).toEqual([false, false]);
    expect(answers({ getDefaultDriverName: () => 'd', getDriverByName: () => SHORT })).toEqual([false, false]);
  });

  it('knows the errors that end a whole save with nothing stored', () => {
    const over = ['ERR_TRANSACTION_BUSY', 'ERR_TRANSACTION_TIME_LIMIT', 'ERR_TRANSACTION_ENDED'];
    for (const code of over) expect(isSaveUnitOver(Object.assign(new Error(code), { code }))).toBe(true);
    for (const other of [undefined, new Error('x'), { code: 'ERR_TRANSACTION_OUTCOME_UNKNOWN' }, { code: 'UNIQUE_VIOLATION' }]) expect(isSaveUnitOver(other)).toBe(false);
  });
});

describe('[#44543] a save under its caller\'s key', () => {
  const who = { organizationId: 'o', userId: 'u' };
  const body = { route: '/batch', operations: [{ object: 'doc', data: { a: 1, b: [2, 1] } }] };

  it('hands its receipt to the engine, and a save without one hands none', async () => {
    const engine = engineOn(SHORT);
    const receipt = saveReceiptFor(who, 'key-0001', body);
    await saveUnitOf(engine, receipt)!(async () => 1, undefined, { require: true });
    await saveUnitOf(engine)!(async () => 1);
    expect(engine.calls.map((call) => [isForOneSave(call[2]), receiptOfSave(call[2])])).toEqual([[true, receipt], [true, undefined]]);
    expect(receiptOfSave({ require: true })).toBeUndefined();
  });

  it('one key of one user in one organization is one save', () => {
    const id = (over: object, key = 'key-0001') => saveReceiptFor({ ...who, ...over }, key, body).id;
    const others = [id({ organizationId: 'x' }), id({ organizationId: undefined }), id({ userId: 'x' }), id({ userId: null }), id({}, 'key-0002')];
    expect(id({})).toBe(id({}));
    expect(new Set([id({}), ...others]).size).toBe(6);
    // Neither part can take a piece of the other.
    expect(saveReceiptFor({ organizationId: 'a', userId: 'bc' }, 'k', body).id).not.toBe(saveReceiptFor({ organizationId: 'ab', userId: 'c' }, 'k', body).id);
  });

  it('the order of the keys in the content does not count, and everything else does', () => {
    const print = (content: unknown) => saveReceiptFor(who, 'k', content).fingerprint;
    expect(print({ operations: [{ data: { b: [2, 1], a: 1 }, object: 'doc' }], route: '/batch' })).toBe(print(body));
    expect(print({ ...body, operations: [{ object: 'doc', data: { a: 1, b: [1, 2] } }] })).not.toBe(print(body));
    expect(print({ ...body, route: '/other' })).not.toBe(print(body));
  });

  it('reads the records of the first save from the error, and from no other error', () => {
    const records = [{ object: 'doc', id: 'a', action: 'create' }];
    expect(storedSaveRecordsOf(Object.assign(new Error('stored'), { storedSaveRecords: records }))).toEqual(records);
    expect(storedSaveRecordsOf(new Error('no'))).toBeUndefined();
    expect(storedSaveRecordsOf(undefined)).toBeUndefined();
  });
});
