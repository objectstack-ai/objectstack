// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44638] When a by-id update reads its row again, and in which transaction.
 * Driven on the module itself, with a driver that writes down its calls. The
 * rule over a real engine and real databases is in rest
 * (`stored-expression-fresh-row-dialects.test.ts`).
 */

import { describe, expect, it } from 'vitest';
import type { DriverOptions } from '@objectstack/spec/data';
import { planStoredExpressions } from './engine-top-level.js';
import { enrolSecretRows, onFreshRow, storesAnExpression, type FreshRowWrite } from './stored-expression-fresh-row.js';

const cel = (source: string) => ({ dialect: 'cel', source });
const PLAN = planStoredExpressions({
  fields: {
    title: { type: 'text' },
    counted: { type: 'number' },
    system: { type: 'number' },
    difference: { type: 'number', expression: cel('record.counted - record.system') },
    doubled: { type: 'number', expression: cel('record.difference * 2') },
  },
});

describe('[#44638] which payload stores a computed value', () => {
  it('one that names an input, or carries a computed field, and no other', () => {
    expect(storesAnExpression(PLAN, { counted: 1 })).toBe(true);
    expect(storesAnExpression(PLAN, { title: 'x', difference: 3 })).toBe(true);
    expect(storesAnExpression(PLAN, { id: 'l1', title: 'x', updated_at: 'now' })).toBe(false);
    expect(storesAnExpression(PLAN, {})).toBe(false);
  });

  it('none on an object with no stored expression', () => {
    expect(storesAnExpression(planStoredExpressions({ fields: { counted: { type: 'number' } } }), { counted: 1 })).toBe(false);
  });

  it('any where the inputs cannot be named', () => {
    const plan = planStoredExpressions({ fields: { n: { type: 'number', expression: { dialect: 'other', source: '?' } } } });
    expect(storesAnExpression(plan, { title: 'x' })).toBe(true);
  });
});

const TX = { handle: 'own' };

/** One write on a driver that can lock; `ambient` is what the engine's transaction store holds. */
function scene(over: Partial<FreshRowWrite> = {}, supports: Record<string, unknown> = { lockRows: true }, ambient?: object, closed?: object) {
  const log: string[] = [];
  const driver = {
    name: 'stub',
    supports,
    async beginTransaction() { log.push('begin'); return TX; },
    async commit(t: unknown) { log.push(`commit ${t === TX}`); },
    async rollback(t: unknown) { log.push(`rollback ${t === TX}`); },
  };
  const engine = {
    txStore: { getStore: () => (ambient ? { transaction: ambient } : undefined) },
    isClosedUnitHandle: (handle: unknown) => handle === closed,
    async runOpenedUnit(trx: unknown, owner: unknown, body: () => Promise<unknown>) {
      log.push(`unit ${trx === TX && owner === driver}`);
      return body().finally(() => log.push('unit closed'));
    },
    getDriverForObject: () => driver,
  };
  const write = {
    engine: engine as never, driver: driver as never, schema: { name: 'line', fields: {} },
    context: undefined, driverOptions: undefined,
    read: async (locked: boolean) => { log.push(locked ? 'read locked' : 'read'); return { id: 'l1', counted: 98 }; },
    ...over,
  } as FreshRowWrite;
  const run = (settle: (row: Record<string, unknown>, o: DriverOptions | undefined) => Promise<unknown> = async (row, o) => {
    log.push(`write ${String((o?.transaction as { handle?: string } | undefined)?.handle)}`);
    return row.counted;
  }) => onFreshRow(write, settle);
  return { run, log, driver, engine };
}

describe('[#44638] the row the rest of the write is settled on', () => {
  it('is read under a lock, in a transaction that ends with the statement', async () => {
    const s = scene({ driverOptions: { tenantId: 't1' } as DriverOptions });
    let options: DriverOptions | undefined;
    await expect(s.run(async (row, o) => { options = o; s.log.push('write'); return row.counted; })).resolves.toBe(98);
    expect(s.log).toEqual(['begin', 'unit true', 'read locked', 'write', 'unit closed', 'commit true']);
    expect(options).toEqual({ tenantId: 't1', transaction: TX });
  });

  it('is read in the open transaction, which the write neither commits nor rolls back', async () => {
    const s = scene({ driverOptions: { transaction: { handle: 'caller' } } as DriverOptions });
    await s.run();
    expect(s.log).toEqual(['read locked', 'write caller']);
    await expect(s.run(async () => { throw new Error('refused'); })).rejects.toThrow('refused');
    expect(s.log).not.toContain('rollback true');
  });

  it('a refusal rolls back and is the answer, also when the rollback fails', async () => {
    const s = scene();
    s.driver.rollback = async () => { s.log.push('rollback failed'); throw new Error('connection lost'); };
    await expect(s.run(async () => { throw new Error('refused'); })).rejects.toThrow('refused');
    expect(s.log).toEqual(['begin', 'unit true', 'read locked', 'unit closed', 'rollback failed']);
  });

  it('a row that is gone refuses the write before the statement', async () => {
    const s = scene({ read: async () => { throw new Error('not found'); } });
    await expect(s.run()).rejects.toThrow('not found');
    expect(s.log).toEqual(['begin', 'unit true', 'unit closed', 'rollback true']);
  });

  it.each([
    ['a driver without row locks', {}, {}],
    ['a driver whose transport carries no transaction', {}, { lockRows: true, transactionsUnsupported: true }],
    ['a federated object', { schema: { name: 'line', external: { remoteName: 'line' }, fields: {} } }, { lockRows: true }],
  ])('is read again without a lock and without a transaction on %s', async (_label, over, supports) => {
    const s = scene(over as Partial<FreshRowWrite>, supports);
    await s.run();
    expect(s.log).toEqual(['read', 'write undefined']);
  });

  it('opens no unit inside a transaction of another datasource, ambient or threaded', async () => {
    const other = { handle: 'other' };
    const ambient = scene({}, { lockRows: true }, other);
    await ambient.run();
    expect(ambient.log).toEqual(['read', 'write undefined']);
    const threaded = scene({ context: { transaction: other } as never });
    await threaded.run();
    expect(threaded.log).toEqual(['read', 'write undefined']);
    // The control: a handle whose unit has ended is no transaction.
    const ended = scene({ context: { transaction: other } as never }, { lockRows: true }, undefined, other);
    await ended.run();
    expect(ended.log[0]).toBe('begin');
  });
});

describe('[#44638] the sealed credential rows of the same write', () => {
  const rows = [{ field: 'key', handleId: 'h1', row: { id: 'h1' }, driverOptions: { tenantId: 't1' } }];

  it('join the transaction the statement runs in, on its datasource only', () => {
    const { driver, engine } = scene();
    const enrolled = enrolSecretRows(engine as never, driver as never, rows, { transaction: TX } as DriverOptions);
    expect(enrolled[0]!.driverOptions).toEqual({ tenantId: 't1', transaction: TX });
    expect(rows[0]!.driverOptions).toEqual({ tenantId: 't1' });
    expect(enrolSecretRows(engine as never, driver as never, rows, undefined)).toBe(rows);
    const elsewhere = { getDriverForObject: () => ({}) };
    expect(enrolSecretRows(elsewhere as never, driver as never, rows, { transaction: TX } as DriverOptions)).toBe(rows);
  });
});
