// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45662] A long transaction on SQLite leaves the event loop its turns, and
 * nothing it does changes place because of that.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { SqlDriver } from './sql-driver.js';
import { TURN_BUDGET_MS } from './sqlite-event-loop-turn.js';

const T = 'os45662_rows';

/** Work without a turn, as a hook that computes does. */
const work = (ms: number): void => {
  const until = performance.now() + ms;
  while (performance.now() < until) { /* busy */ }
};

describe('a long transaction on SQLite lets the process answer others (#45662)', () => {
  let driver: SqlDriver;
  let trx: Knex.Transaction;

  const insert = (id: string, on: Knex.Transaction = trx) => driver.create(T, { id, code: id }, { transaction: on } as never);
  const ids = async () => (await driver.find(T, { orderBy: [{ field: 'rowid', order: 'asc' }] } as never)).map((row) => row.id as string);
  /** Leaves the process over its budget: the next statement of `trx` waits for a turn. */
  const spendBudget = async () => {
    await new Promise<void>((resolve) => { setImmediate(resolve); });
    await insert('first');
    work(TURN_BUDGET_MS + 5);
  };
  /** How often the event loop turns while `body` runs. */
  const turnsDuring = async (body: () => Promise<void>): Promise<number> => {
    let turns = 0;
    let on = true;
    const next = (): void => { if (on) setImmediate(() => { turns += 1; next(); }); };
    next();
    try { await body(); } finally { on = false; }
    return turns;
  };

  beforeEach(async () => {
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.initObjects([{ name: T, fields: { code: { type: 'text' } } }] as never);
    trx = await driver.beginTransaction();
  });
  afterEach(() => driver.disconnect());

  it('turns while the transaction works on, once per budget and no more', async () => {
    const started = performance.now();
    const turns = await turnsDuring(async () => {
      for (let i = 0; i < 20; i++) { await insert(`r${i}`); work(10); }
      await driver.commit(trx);
    });
    expect(turns).toBeGreaterThanOrEqual(4);
    expect(turns).toBeLessThanOrEqual((performance.now() - started) / TURN_BUDGET_MS + 1);
    expect(await ids()).toHaveLength(20);
  });

  it('a short transaction waits for no turn', async () => {
    await new Promise<void>((resolve) => { setImmediate(resolve); });
    expect(await turnsDuring(async () => { await insert('a'); await insert('b'); await driver.commit(trx); })).toBe(0);
  });

  it('statements made together go out in their order, and before a COMMIT that did not wait for them', async () => {
    await spendBudget();
    const made = Promise.all(['a', 'b', 'c'].map((id) => insert(id)));
    // The statements reach the connection a few microtasks after they are made.
    for (let i = 0; i < 20; i++) await undefined;
    await driver.commit(trx);
    await made;
    expect(await ids()).toEqual(['first', 'a', 'b', 'c']);
  });

  it('a statement made before a ROLLBACK is undone by it, not refused', async () => {
    await spendBudget();
    const made = insert('a');
    for (let i = 0; i < 20; i++) await undefined;
    await driver.rollback(trx);
    await expect(made).resolves.toMatchObject({ id: 'a' });
    expect(await ids()).toEqual([]);
  });

  it('a statement made before a savepoint opens is not undone with it', async () => {
    await spendBudget();
    const before = insert('before');
    for (let i = 0; i < 20; i++) await undefined;
    const undoneSavepoint = trx.transaction(async (sp) => {
      await insert('inside', sp);
      throw new Error('undo');
    });
    await expect(undoneSavepoint).rejects.toThrow('undo');
    await before;
    await driver.commit(trx);
    expect(await ids()).toEqual(['first', 'before']);
  });

  it('a savepoint ends after the last statement made in it', async () => {
    await spendBudget();
    let made: Promise<unknown> | undefined;
    await trx.transaction(async (sp) => {
      made = insert('inside', sp);
      for (let i = 0; i < 20; i++) await undefined;
    });
    await made;
    await driver.commit(trx);
    expect(await ids()).toEqual(['first', 'inside']);
  });
});
