// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { engineCanRollBack } from './migration-journal.js';
import { engineCanSaveWhole, isForOneSave, isSaveUnitOver, saveUnitOf } from './save-unit.js';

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
