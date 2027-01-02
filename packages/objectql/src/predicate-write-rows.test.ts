// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44389] Which statement a predicate write issues, and which of the rows read
 * before it get their `after*` hooks. Driven on `writeMatchedRows` itself, with
 * a driver that keeps rows and lets another writer in between the engine's read
 * and the statement. The same rule over a real engine, real SQL drivers and a
 * record-change flow is in trigger-record-change
 * (`concurrent-predicate-write.test.ts`).
 */

import { describe, expect, it } from 'vitest';
import type { DriverOptions, QueryAST } from '@objectstack/spec/data';
import { reachOf, writeMatchedRows, type PredicateWrite } from './predicate-write-rows.js';

type Row = Record<string, unknown>;
const OPEN: QueryAST = { object: 'stock', where: { is_low: false } } as QueryAST;
const ids = (rows: Row[] | null) => rows?.map((r) => r.id);

/** Rows `r0…`, all open; `taken` is what another writer closed after the engine read them. */
function scene(count: number, taken: string[], supports: Record<string, unknown> = {}, over: Partial<PredicateWrite> = {}) {
  const matched: Row[] = Array.from({ length: count }, (_, i) => ({ id: `r${i}`, is_low: false }));
  const store = new Map<unknown, Row>(matched.map((r) => [r.id, { ...r, is_low: taken.includes(r.id as string) }]));
  const log: string[] = [];
  const statements: QueryAST[] = [];
  const holds = (row: Row, where: Row): boolean => Object.entries(where).every(([key, want]) => {
    if (key === '$and') return (want as Row[]).every((w) => holds(row, w));
    if (key.startsWith('$')) throw new Error(`stub driver: unsupported combinator ${key}`);
    const set = (want as { $in?: unknown[] } | null)?.$in;
    return Array.isArray(set) ? set.includes(row[key]) : row[key] === want;
  });
  const reach = (ast: QueryAST) => [...store.values()].filter((r) => holds(r, (ast.where ?? {}) as Row));
  const driver = {
    name: 'stub',
    supports,
    async find(_object: string, ast: QueryAST, options?: DriverOptions) {
      log.push(`find${options?.lockRows ? ' locked' : ''} ${String(options?.transaction)}`);
      return reach(ast).map((r) => ({ id: r.id }));
    },
    async beginTransaction() { log.push('begin'); return 'own'; },
    async commit() { log.push('commit'); },
    async rollback() { log.push('rollback'); },
  };
  const write: PredicateWrite['write'] = async (ast, options) => {
    log.push(`write ${String(options?.transaction)}`);
    statements.push(ast);
    const hit = reach(ast);
    for (const r of hit) store.set(r.id, { ...r, is_low: true });
    return hit.length;
  };
  const run = () => writeMatchedRows({
    driver: driver as never, object: 'stock', schema: { name: 'stock', fields: {} }, ast: OPEN,
    driverOptions: undefined, matched, idLimit: 500, write, ...over,
  });
  return { run, log, statements, matched, store, driver };
}
const LOCKS = { lockRows: true };

describe('[#44389] the rows a predicate write wrote', () => {
  it('a count of 0 dispatches for no row, on a driver that cannot lock', async () => {
    const s = scene(3, ['r0', 'r1', 'r2']);
    expect(await s.run()).toEqual({ result: 0, written: [] });
    expect(s.log).toEqual(['write undefined']);
  });

  it('one row read: its id joins the condition, with no transaction and no second read', async () => {
    const s = scene(1, [], LOCKS);
    s.store.set('late', { id: 'late', is_low: false });
    const out = await s.run();
    expect(out.result).toBe(1);
    expect(ids(out.written)).toEqual(['r0']);
    expect(s.statements[0]!.where).toEqual({ $and: [{ is_low: false }, { id: 'r0' }] });
    expect(s.log).toEqual(['write undefined']);
  });

  it('one row read and lost, while another came to match: no dispatch, and the other row is left alone', async () => {
    const s = scene(1, ['r0']);
    s.store.set('late', { id: 'late', is_low: false });
    expect(await s.run()).toEqual({ result: 0, written: [] });
    expect(s.store.get('late')).toEqual({ id: 'late', is_low: false });
  });

  it('a condition that already names the one row is sent as it was', async () => {
    const ast = { object: 'stock', where: { id: 'r0', is_low: false } } as QueryAST;
    const s = scene(1, [], {}, { ast });
    await s.run();
    expect(s.statements[0]).toBe(ast);
  });

  it('several rows, some lost: read again under the lock in a transaction of its own, the rest dispatched', async () => {
    const s = scene(4, ['r1', 'r3'], LOCKS);
    const out = await s.run();
    expect(out.result).toBe(2);
    expect(ids(out.written)).toEqual(['r0', 'r2']);
    expect(s.log).toEqual(['begin', 'find locked own', 'write own', 'commit']);
  });

  it('inside an open transaction the lock is taken there, and nothing is committed here', async () => {
    const s = scene(3, ['r1'], LOCKS, { driverOptions: { transaction: 'caller' } as DriverOptions });
    expect(ids((await s.run()).written)).toEqual(['r0', 'r2']);
    expect(s.log).toEqual(['find locked caller', 'write caller']);
  });

  it('all lost under the lock: nothing is written', async () => {
    const s = scene(2, ['r0', 'r1'], LOCKS);
    expect(await s.run()).toEqual({ result: 0, written: [] });
    expect(s.log).toEqual(['begin', 'find locked own', 'commit']);
  });

  it('more rows than one statement binds: the condition runs once, unsplit', async () => {
    const s = scene(5, ['r1'], LOCKS, { idLimit: 2 });
    const out = await s.run();
    expect(out.result).toBe(4);
    expect(ids(out.written)).toEqual(['r0', 'r2', 'r3', 'r4']);
    expect(s.statements).toHaveLength(1);
    expect(s.statements[0]!.where).toEqual({ is_low: false });
  });

  it('in slices (a delete): the locked rows are written by id, so a row that came to match since is left alone', async () => {
    const s = scene(5, ['r1'], LOCKS, { idLimit: 2, inSlices: true });
    const { find } = s.driver;
    s.driver.find = async (...args) => {
      const held = await find(...args);
      s.store.set('late', { id: 'late', is_low: false });
      return held;
    };
    const out = await s.run();
    expect(out.result).toBe(4);
    expect(ids(out.written)).toEqual(['r0', 'r2', 'r3', 'r4']);
    expect(s.statements.map((ast) => ast.where)).toEqual([
      { $and: [{ is_low: false }, { id: { $in: ['r0', 'r2'] } }] },
      { $and: [{ is_low: false }, { id: { $in: ['r3', 'r4'] } }] },
    ]);
    expect(s.store.get('late')).toEqual({ id: 'late', is_low: false });
  });

  it('a refused write rolls its transaction back and keeps its own error, even when the rollback fails', async () => {
    const refusal = new Error('unique');
    const s = scene(2, [], LOCKS, { write: async () => { throw refusal; } });
    await expect(s.run()).rejects.toBe(refusal);
    expect(s.log).toEqual(['begin', 'find locked own', 'rollback']);
  });

  it.each([
    ['no row lock', {}, {}],
    ['a lock but no transactions', { lockRows: true, transactionsUnsupported: true }, {}],
    ['a federated object', LOCKS, { schema: { name: 'stock', external: { remoteName: 'stock' }, fields: {} } }],
  ])('%s: one statement as before, and a part lost still dispatches for every row read', async (_label, supports, over) => {
    const s = scene(3, ['r1'], supports, over as Partial<PredicateWrite>);
    const out = await s.run();
    expect(out.result).toBe(2);
    expect(ids(out.written)).toEqual(['r0', 'r1', 'r2']);
    expect(s.log).toEqual(['write undefined']);
    expect(s.statements[0]).toBe(OPEN);
  });

  it('no after hook asks (`null`), or no row was read: the statement as it was', async () => {
    const none = scene(2, [], LOCKS, { matched: null });
    expect(await none.run()).toEqual({ result: 2, written: null });
    const empty = scene(0, [], LOCKS);
    expect(await empty.run()).toEqual({ result: 0, written: [] });
    expect([...none.log, ...empty.log]).toEqual(['write undefined', 'write undefined']);
  });
});

describe('[#47876] the rows answered are the ones the statement replaced (`readAgain`)', () => {
  /** A scene whose rows another writer titled after the engine read them, and the conditions they are read again by. */
  const titled = (count: number, taken: string[], supports: Record<string, unknown>, over: Partial<PredicateWrite> = {}) => {
    const asked: unknown[] = [];
    const s = scene(count, taken, supports, {
      readAgain: async (ast, options) => {
        asked.push(ast.where);
        const found = await s.driver.find('stock', ast, options);
        return found.map((row) => ({ ...s.store.get(row.id)! }));
      },
      ...over,
    });
    for (const [id, row] of s.store) s.store.set(id, { ...row, title: 'theirs', shelf: 'x' });
    return { ...s, asked };
  };

  it('one row: read by its id, under the lock, in a transaction of its own', async () => {
    const s = titled(1, [], LOCKS);
    expect((await s.run()).written).toMatchObject([{ id: 'r0', title: 'theirs' }]);
    expect(s.asked).toEqual([{ $and: [{ is_low: false }, { id: 'r0' }] }]);
    expect(s.log).toEqual(['begin', 'find locked own', 'write own', 'commit']);
  });

  it('one row that another writer took meanwhile: nothing is written', async () => {
    const s = titled(1, ['r0'], LOCKS);
    expect(await s.run()).toEqual({ result: 0, written: [] });
    expect(s.statements).toEqual([]);
  });

  it('several rows: the locked read that is there already carries them', async () => {
    const s = titled(3, ['r1'], LOCKS);
    expect((await s.run()).written).toMatchObject([{ id: 'r0', title: 'theirs' }, { id: 'r2', title: 'theirs' }]);
    expect(s.log).toEqual(['begin', 'find locked own', 'write own', 'commit']);
  });

  it.each([1, 3])('no row locks, %i row(s): one unlocked read more, and no transaction', async (count) => {
    const s = titled(count, [], {});
    expect((await s.run()).written).toMatchObject(Array.from({ length: count }, () => ({ title: 'theirs' })));
    expect(s.log).toEqual(['find undefined', 'write undefined']);
  });

  it('no row locks, and the caller needs foreign keys: the same read notes them, and the write keeps to its rows', async () => {
    const noting = { keys: ['shelf'], noted: [] as Row[] };
    const s = titled(2, [], {}, { noting });
    await s.run();
    expect(s.log).toEqual(['find undefined', 'write undefined']);
    expect(noting.noted).toEqual([{ id: 'r0', shelf: 'x' }, { id: 'r1', shelf: 'x' }]);
    expect(s.statements[0]!.where).toEqual({ $and: [{ is_low: false }, { id: { $in: ['r0', 'r1'] } }] });
  });

  it('no row locks, and the one row was moved after that read: it is not written unseen, but read and written once more', async () => {
    const noting = { keys: ['shelf'], noted: [] as Row[] };
    let reads = 0;
    const s = titled(1, [], {}, {
      noting,
      readAgain: async () => {
        const row = { ...s.store.get('r0')! };
        if (++reads === 1) s.store.set('r0', { ...row, shelf: 'y' });
        return [row];
      },
    });
    const out = await s.run();
    expect(reads).toBe(2);
    expect(s.statements).toHaveLength(2);
    expect(s.statements[0]!.where).toMatchObject({ $and: [expect.anything(), { shelf: 'x' }] });
    expect(JSON.stringify(s.statements[1]!.where)).not.toContain('shelf');
    expect(out).toMatchObject({ result: 1, written: [{ id: 'r0', shelf: 'y' }] });
    expect(noting.noted).toEqual([{ id: 'r0', shelf: 'y' }]);
  });

  it('a stand-in of the driver is sent one write, which names no foreign key', async () => {
    const s = titled(1, [], {}, { noting: { keys: ['shelf'], noted: [] }, standIn: true });
    await s.run();
    expect(s.statements).toHaveLength(1);
    expect(JSON.stringify(s.statements[0]!.where)).not.toContain('shelf');
  });

  it('no after hook asks (`null`): nothing is read', async () => {
    const s = titled(2, [], LOCKS, { matched: null });
    await s.run();
    expect(s.log).toEqual(['write undefined']);
  });
});

describe('[#44793] rows read again before the write', () => {
  const row = (id: unknown): Row => ({ id, is_low: false });

  it('the statement reaches those rows only, and nothing is read or opened here', async () => {
    const s = scene(3, [], LOCKS, { settled: [row('r0'), row('r2')] });
    const out = await s.run();
    expect(out.result).toBe(2);
    expect(ids(out.written)).toEqual(['r0', 'r1', 'r2']);
    expect(s.log).toEqual(['write undefined']);
    expect(s.statements[0]!.where).toEqual({ $and: [{ is_low: false }, { id: { $in: ['r0', 'r2'] } }] });
  });

  it('none left: no statement, also when no hook asks which were written', async () => {
    const s = scene(2, [], LOCKS, { settled: [] });
    expect(await s.run()).toEqual({ result: 0, written: [] });
    const silent = scene(2, [], LOCKS, { settled: [], matched: null });
    expect(await silent.run()).toEqual({ result: 0, written: null });
    expect([...s.log, ...silent.log]).toEqual([]);
  });

  it.each([
    ['more ids than one statement binds', { idLimit: 1 }, ['a', 'b']],
    ['a row without an id', {}, ['a', null]],
    ['a federated object', { schema: { name: 'stock', external: { remoteName: 'stock' }, fields: {} } }, ['a', 'b']],
  ])('%s: the condition runs alone', (_label, over, given) => {
    const { schema, idLimit } = { schema: { name: 'stock', fields: {} }, idLimit: 500, ...over };
    expect(reachOf(OPEN, given.map(row), schema, idLimit)).toBe(OPEN);
  });
});

describe('[ADR-0172 D2] an update whose hook has to follow every row it writes (`matchedOnly`)', () => {
  const late = (s: ReturnType<typeof scene>) => s.store.set('late', { id: 'late', is_low: false });

  it('past the ids one statement binds, a row that came to match is left alone', async () => {
    const plain = scene(5, [], LOCKS, { idLimit: 2 });
    late(plain);
    expect((await plain.run()).result).toBe(6); // written, and its hooks do not run
    const s = scene(5, ['r1'], LOCKS, { idLimit: 2, matchedOnly: true });
    late(s);
    const out = await s.run();
    expect(out.result).toBe(4);
    expect(ids(out.written)).toEqual(['r0', 'r2', 'r3', 'r4']);
    expect(s.store.get('late')).toEqual({ id: 'late', is_low: false });
  });

  it('where the read matched none, nothing is written', async () => {
    const s = scene(0, [], LOCKS, { matchedOnly: true });
    late(s);
    expect(await s.run()).toEqual({ result: 0, written: [] });
    expect(s.log).toEqual([]);
  });

  it('of the rows an expression was settled on, only those the first read had, at either side of the limit', async () => {
    for (const idLimit of [2, 500]) {
      const s = scene(3, [], LOCKS, { idLimit, matchedOnly: true, settled: [...Array.from({ length: 3 }, (_, i) => ({ id: `r${i}` })), { id: 'late' }] });
      late(s);
      expect((await s.run()).result).toBe(3);
      expect(s.store.get('late')).toEqual({ id: 'late', is_low: false });
    }
  });

  it('nor a row of the first read that no longer matched when it was settled', async () => {
    for (const idLimit of [1, 500]) {
      const s = scene(3, [], LOCKS, { idLimit, matchedOnly: true, settled: [{ id: 'r0' }, { id: 'r2' }] });
      expect((await s.run()).result).toBe(2);
      expect(s.store.get('r1')).toEqual({ id: 'r1', is_low: false });
    }
  });
});
