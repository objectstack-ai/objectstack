// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44379] A batch the database refuses in the middle does not store its
 * earlier rows twice: the seed loader over the real engine.
 *
 * The stand-in driver writes a batch one row at a time and keeps what it wrote
 * before the refused row (`rowByRow`, a remote Turso database), or writes all
 * of it or nothing as a SQL statement does. A clean load on a real SQLite
 * database is in
 * `packages/runtime/src/seed-stored-rows-once-real-driver.integration.test.ts`.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SeedLoaderService } from '@objectstack/metadata-protocol';
import { ObjectQL } from './engine.js';
import { bindHooksToEngine } from './hook-binder.js';

type Row = Record<string, any>;

function makeDriver(rowByRow: boolean) {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => { if (!stores.has(o)) stores.set(o, new Map()); return stores.get(o)!; };
  const holds = (row: Row, where: any) => Object.entries(where ?? {}).every(([k, v]: [string, any]) => {
    if (k.startsWith('$')) throw new Error(`driver double: ${k} is not implemented`);
    if (v && typeof v === 'object') {
      const [[op, arg], ...rest] = Object.entries(v) as Array<[string, any]>;
      if (rest.length > 0 || op !== '$in') throw new Error(`driver double: ${JSON.stringify(v)} is not implemented`);
      return arg.includes(row[k]);
    }
    return (row[k] ?? null) === (v ?? null);
  });
  let n = 0;
  /** What was sent, one line for each call. */
  const calls: string[] = [];
  const refuse = (o: string, column: string) => {
    throw Object.assign(new Error(`UNIQUE constraint failed: ${o}.${column}`), { code: 'SQLITE_CONSTRAINT_UNIQUE' });
  };
  const checked = (o: string, data: Row, beside: Row[]): Row => {
    if (data.sku === 'BAD') throw new Error(`CHECK constraint failed: ${o}.sku`);
    const row: Row = { ...data, id: data.id ?? `r_${++n}` };
    for (const other of [...storeFor(o).values(), ...beside]) {
      if (other.id === row.id) refuse(o, 'id');
      if (o === 'keyed' && other.name === row.name) refuse(o, 'name');
    }
    return row;
  };
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any) {
      calls.push(`find ${o}${ast?.where?.id?.$in ? ' by ids' : ''}`);
      const rows = [...storeFor(o).values()].filter((r) => holds(r, ast?.where));
      return (typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows).map((r) => ({ ...r }));
    },
    async findOne(o: string, ast: any) { return (await driver.find(o, { ...ast, limit: 1 }))[0] ?? null; },
    async create(o: string, data: Row) {
      calls.push(`create ${o}`);
      const row = checked(o, data, []);
      storeFor(o).set(row.id, row);
      return { ...row };
    },
    async bulkCreate(o: string, rows: Row[]) {
      calls.push(`bulkCreate ${o}`);
      const answer: Row[] = [];
      for (const data of rows) {
        const row = checked(o, data, answer);
        answer.push(row);
        if (rowByRow) storeFor(o).set(row.id, row);
      }
      for (const row of answer) storeFor(o).set(row.id, row);
      return answer.map((row) => ({ ...row }));
    },
    async update(o: string, id: string, data: Row) {
      calls.push(`update ${o}`);
      const row = { ...storeFor(o).get(id), ...data, id };
      storeFor(o).set(id, row);
      return { ...row };
    },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string, ast: any) { return (await driver.find(o, ast)).length; },
  };
  return { driver, storeFor, calls };
}

describe('[#44379] a batch refused in the middle stores each row once', () => {
  let engine: ObjectQL;
  let d: ReturnType<typeof makeDriver>;
  let logger: Record<'info' | 'warn' | 'error' | 'debug', ReturnType<typeof vi.fn>>;

  const rows = (object: string) => [...d.storeFor(object).values()];
  const names = (object: string) => rows(object).map((r) => r.name);
  const said = (level: 'warn' | 'error', text: string) => logger[level].mock.calls.map((c) => String(c[0])).filter((line) => line.includes(text));
  const hooksNotRun = () => said('error', 'afterInsert hooks never ran');

  const start = async (rowByRow = true) => {
    engine = new ObjectQL();
    d = makeDriver(rowByRow);
    engine.registerDriver(d.driver, true);
    await engine.init();
    logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const text = (label: string, more: Row = {}) => ({ type: 'text', label, ...more });
    const register = (name: string, more: Row = {}) => engine.registry.registerObject(
      { name, label: name, fields: { name: text('Name'), sku: text('SKU'), ...more } } as any, 'pkg');
    register('thing');
    register('keyed', { name: text('Name', { unique: true }) });
    register('thing_tree', { parent: { type: 'lookup', reference: 'thing_tree', label: 'Parent' } });
    register('own_id', { id: text('Own id') });
    register('invoice', { total: { type: 'summary', label: 'Total', summaryOperations: { object: 'line', field: 'amount', function: 'sum' } } });
    register('line', { amount: { type: 'number', label: 'Amount' }, invoice: { type: 'master_detail', reference: 'invoice', label: 'Invoice' } });
  };

  const load = async (seeds: Array<{ object: string; records: Row[]; externalId?: string; mode?: string }>) => {
    const loader = new SeedLoaderService(engine as never, { getObject: async (n: string) => engine.registry.getObject(n) } as never, logger as never);
    const result = await loader.load({
      seeds: seeds.map((seed) => ({ externalId: 'name', mode: 'upsert', ...seed })),
      config: { dryRun: false, haltOnError: false, multiPass: true, defaultMode: 'upsert', batchSize: 1000, transaction: false },
    } as never);
    return result;
  };
  const row = (name: string, sku?: string): Row => ({ name, ...(sku ? { sku } : {}) });

  beforeEach(() => start());

  it.each([
    ['in the middle', [row('A'), row('B', 'BAD'), row('C')], ['A', 'C'], 1],
    ['first', [row('A', 'BAD'), row('B'), row('C')], ['B', 'C'], 0],
    ['last', [row('A'), row('B'), row('C', 'BAD')], ['A', 'B'], 2],
    ['twice', [row('A'), row('B', 'BAD'), row('C'), row('D', 'BAD'), row('E')], ['A', 'C', 'E'], 1],
  ])('refused %s: the good rows are stored once and counted as they are', async (_n, records, left, kept) => {
    const { summary, errors } = await load([{ object: 'thing', records }]);

    expect(names('thing').sort()).toEqual(left);
    expect(summary).toMatchObject({ totalInserted: left.length, totalSkipped: 0, totalErrored: records.length - left.length });
    expect(errors.map((e) => e.attemptedValue)).toEqual(records.filter((r) => r.sku === 'BAD').map((r) => r.name));
    // The database is asked once for the batch, and a stored row is not sent again.
    expect(d.calls.filter((c) => c === 'find thing by ids')).toHaveLength(1);
    expect(d.calls.filter((c) => c === 'create thing')).toHaveLength(records.length - kept);
    expect(hooksNotRun()).toHaveLength(kept > 0 ? 1 : 0);
  });

  it('a person is told that the hooks of the stored rows never ran, and each hook runs once at most', async () => {
    const before = vi.fn();
    const after = vi.fn();
    engine.registerHook('beforeInsert', ((ctx: any) => before(ctx.input.data.name)) as any, { object: 'thing' });
    engine.registerHook('afterInsert', ((ctx: any) => after(ctx.result.name)) as any, { object: 'thing' });

    await load([{ object: 'thing', records: [row('A'), row('B', 'BAD'), row('C')] }]);

    expect(before.mock.calls.flat()).toEqual(['A', 'B', 'C', 'B', 'C']);
    expect(after.mock.calls.flat()).toEqual(['C']);
    expect(hooksNotRun()[0]).toContain('1 thing row(s) were stored by a batch insert that failed');
  });

  it('two records that share a key in `ignore` mode are told apart', async () => {
    const { summary } = await load([{ object: 'thing', mode: 'ignore', records: [row('A', '1'), row('A', '2'), row('B', 'BAD'), row('A', '3')] }]);

    expect(rows('thing').map((r) => r.sku)).toEqual(['1', '2', '3']);
    expect(summary).toMatchObject({ totalInserted: 3, totalSkipped: 0, totalErrored: 1 });
  });

  it('an object with a unique key: the stored row is counted as inserted, not as one that was there before', async () => {
    const { summary } = await load([{ object: 'keyed', records: [row('A'), row('B', 'BAD'), row('C')] }]);

    expect(names('keyed')).toEqual(['A', 'C']);
    expect(summary).toMatchObject({ totalInserted: 2, totalSkipped: 0, totalErrored: 1 });
  });

  it('later rows that name a stored row find it, and its parent\'s total counts it', async () => {
    const { summary } = await load([
      { object: 'invoice', records: [row('I1'), row('bad', 'BAD'), row('I2')] },
      { object: 'line', records: [
        { name: 'L1', amount: 3, invoice: 'I1' }, { name: 'L2', amount: 4, invoice: 'I2' },
        { name: 'L3', amount: 9, invoice: 'I1', sku: 'BAD' }, { name: 'L4', amount: 5, invoice: 'I1' },
      ] },
    ]);

    const idOf = (name: string) => rows('invoice').find((r) => r.name === name)!.id;
    expect(rows('line').map((r) => [r.name, r.invoice])).toEqual([['L1', idOf('I1')], ['L2', idOf('I2')], ['L4', idOf('I1')]]);
    expect(rows('invoice').map((r) => [r.name, r.total])).toEqual([['I1', 8], ['I2', 4]]);
    expect(summary).toMatchObject({ totalInserted: 5, totalErrored: 2, totalSummariesStale: 0 });
  });

  it('loading again after the bad row is corrected adds that row alone', async () => {
    await load([{ object: 'thing', records: [row('A'), row('B', 'BAD'), row('C')] }]);
    const { summary } = await load([{ object: 'thing', records: [row('A'), row('B'), row('C')] }]);

    expect(names('thing').sort()).toEqual(['A', 'B', 'C']);
    expect(summary).toMatchObject({ totalInserted: 1, totalSkipped: 2, totalErrored: 0 });
  });

  it('the question fails: the second insert is refused on the row\'s own id, and the row still counts once', async () => {
    const find = d.driver.find;
    d.driver.find = async (o: string, ast: any) => {
      if (ast?.where?.id?.$in && o === 'line') throw new Error('The read failed.');
      return find(o, ast);
    };

    const { summary } = await load([
      { object: 'invoice', records: [row('I1')] },
      { object: 'line', records: [{ name: 'L1', amount: 3, invoice: 'I1' }, { name: 'L2', sku: 'BAD', invoice: 'I1' }, { name: 'L3', amount: 4, invoice: 'I1' }] },
    ]);

    expect(names('line')).toEqual(['L1', 'L3']);
    expect(rows('invoice')[0]!.total).toBe(7);
    expect(summary).toMatchObject({ totalInserted: 3, totalSkipped: 0, totalErrored: 1 });
    expect(said('warn', 'could not be read (The read failed.)')).toHaveLength(1);
    expect(hooksNotRun()).toHaveLength(1);
  });

  it('a lost answer over rows whose key a hook rewrites: no look-up by key finds them, their ids do', async () => {
    engine.registerHook('beforeInsert', ((ctx: any) => { ctx.input.data.name = `T-${ctx.input.data.name}`; }) as any, { object: 'thing' });
    const bulkCreate = d.driver.bulkCreate;
    let lost = 0;
    d.driver.bulkCreate = async (o: string, batch: Row[]) => {
      const answer = await bulkCreate(o, batch);
      if (o === 'thing' && lost++ === 0) throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
      return answer;
    };

    const { summary } = await load([{ object: 'thing', records: [row('A'), row('B')] }]);

    expect(names('thing')).toEqual(['T-A', 'T-B']);
    expect(summary).toMatchObject({ totalInserted: 2, totalErrored: 0 });
  });

  it('an object that refers to itself is written row by row, as before: no id and no question', async () => {
    const { summary } = await load([{ object: 'thing_tree', records: [row('A'), row('B', 'BAD'), { ...row('C'), parent: 'A' }] }]);

    expect(rows('thing_tree').map((r) => [r.id, r.name])).toEqual([['r_1', 'A'], ['r_2', 'C']]);
    expect(summary).toMatchObject({ totalInserted: 2, totalErrored: 1 });
    expect(d.calls).not.toContain('find thing_tree by ids');
  });

  it('an object that declares its own id field keeps the ids its driver makes', async () => {
    await load([{ object: 'own_id', records: [row('A'), row('B')] }]);
    expect(rows('own_id').map((r) => r.id)).toEqual(['r_1', 'r_2']);
  });

  it('a hook an app declares sees no id on an insert, as before', async () => {
    const seen: unknown[] = [];
    bindHooksToEngine(engine, [{
      name: 'look', object: 'thing', events: ['beforeInsert'],
      handler: (ctx: any) => { seen.push([ctx.input.id, Object.keys({ ...ctx.input })]); },
    }] as any, { packageId: 'app:t', logger: logger as any });
    await load([{ object: 'thing', records: [row('A', '1'), row('B', '2')] }]);
    expect(seen).toEqual([[undefined, ['name', 'sku']], [undefined, ['name', 'sku']]]);
  });

  it('a record that names its id keeps it, and one record alone gets its id from the driver', async () => {
    await load([{ object: 'thing', records: [{ ...row('A'), id: 'mine' }, row('B')] }, { object: 'keyed', records: [row('A')] }]);
    expect(rows('thing').map((r) => r.id)).toEqual(['mine', expect.stringMatching(/^[\w-]{16}$/)]);
    expect(rows('keyed').map((r) => r.id)).toEqual(['r_1']);
  });

  describe('a driver that writes a batch as one unit', () => {
    beforeEach(() => start(false));

    it('refused: one question, and each row is tried alone, as before', async () => {
      const { summary } = await load([{ object: 'thing', records: [row('A'), row('B', 'BAD'), row('C')] }]);

      expect(names('thing')).toEqual(['A', 'C']);
      expect(summary).toMatchObject({ totalInserted: 2, totalErrored: 1 });
      expect(d.calls.filter((c) => c.endsWith('thing by ids'))).toHaveLength(1);
      expect(d.calls.filter((c) => c === 'create thing')).toHaveLength(3);
      expect(hooksNotRun()).toEqual([]);
    });

    it('nothing refused: one batch, and no question', async () => {
      await load([{ object: 'thing', records: [row('A'), row('B')] }]);
      expect(d.calls.filter((c) => c.includes('thing'))).toEqual(['find thing', 'bulkCreate thing']);
    });
  });
});
