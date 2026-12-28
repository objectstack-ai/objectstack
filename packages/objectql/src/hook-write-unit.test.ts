// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44854] Which registrations may ask for the transaction of their write. The
 * transaction itself is measured on real databases in `@objectstack/runtime`'s
 * `hook-write-unit-real-driver-44854.integration.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';
import { runHandlerInUnit } from './hook-write-unit.js';

const register = (event: string, requireTransaction: boolean | 'savepoint' | undefined) =>
  () => new ObjectQL({ logger: { debug() {}, info() {}, warn() {}, error() {} } } as never)
    .registerHook(event, () => {}, { object: 'case', requireTransaction });

describe('[#44854] requireTransaction at registration', () => {
  it.each(['beforeInsert', 'afterInsert', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete'])(
    'a write event takes it: %s',
    (event) => { expect(register(event, true)).not.toThrow(); },
  );

  it('takes `savepoint` as it takes `true`, and no other value', () => {
    expect(register('afterUpdate', 'savepoint')).not.toThrow();
    expect(register('afterFind', 'savepoint')).toThrow(/requireTransaction.*only a write can give/s);
    expect(register('afterUpdate', 'Savepoint' as never)).toThrow(/It takes `true`, `false` or `'savepoint'`/);
  });

  it('takes a list of fields beside it, on the events of an update alone', () => {
    const fields = (event: string, transactionFields: unknown, requireTransaction: unknown = 'savepoint') => () => new ObjectQL()
      .registerHook(event, () => {}, { object: 'case', requireTransaction, transactionFields } as never);
    expect(fields('beforeUpdate', ['unit'])).not.toThrow();
    expect(fields('afterUpdate', ['unit'])).not.toThrow();
    for (const refused of [fields('afterInsert', ['unit']), fields('afterDelete', ['unit']), fields('afterUpdate', []),
      fields('afterUpdate', 'unit'), fields('afterUpdate', ['']), fields('afterUpdate', ['unit'], false), fields('afterUpdate', ['unit'], true)]) {
      expect(refused).toThrow(/transactionFields.*at least one field name/s);
    }
  });

  it.each(['beforeFind', 'afterFind', 'some:pluginEvent'])('refused on %s, which opens no transaction', (event) => {
    expect(register(event, true)).toThrow(/requireTransaction.*only a write can give/s);
    expect(register(event, false)).not.toThrow();
    expect(register(event, undefined)).not.toThrow();
  });

  it('an object no driver serves cannot run in one', () => {
    expect(new ObjectQL().canRequireTransaction('case')).toBe(false);
  });
});

describe('[#45836] the error of a savepoint whose hook body returned', () => {
  /** The driver's mark, by its registered name. */
  const UNDONE = Symbol.for('objectstack.driver.savepointUndone');

  /** Run `body` in a unit whose savepoints end in `error`, and say what was logged. */
  const run = async (error: unknown, body: () => unknown = () => {}) => {
    const logged: string[] = [];
    const unit = {
      hookSavepoints: true,
      transaction: { transaction: async (nested: (handle: object) => Promise<unknown>) => { await nested({}); throw error; } },
    };
    const txStore = { getStore: () => unit, run: (_entry: unknown, write: () => unknown) => write() };
    const host = { facade: { txStore }, txStore, logger: { error: (message: string) => void logged.push(message) } };
    const hook = { event: 'afterInsert', object: 'case', name: 'careless', packageId: undefined };
    const outcome = await runHandlerInUnit(host as never, hook, body).then(() => 'the write goes on', (thrown: unknown) => thrown);
    return { outcome, logged };
  };

  it('with the driver\'s mark the write goes on, and that is logged', async () => {
    const { outcome, logged } = await run(Object.assign(new Error('refused'), { [UNDONE]: true }));
    expect(outcome).toBe('the write goes on');
    expect(logged).toHaveLength(1);
  });

  it('without it the write ends in that error', async () => {
    const error = new Error('refused');
    expect(await run(error)).toEqual({ outcome: error, logged: [] });
  });

  it('a body that threw ends the write, whatever the error carries', async () => {
    const error = Object.assign(new Error('refused'), { [UNDONE]: true });
    expect(await run(error, () => { throw error; })).toEqual({ outcome: error, logged: [] });
  });
});
