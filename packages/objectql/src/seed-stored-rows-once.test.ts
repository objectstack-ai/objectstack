// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44337] A row the engine has stored is not inserted a second time when what
 * runs after it fails (`stored-rows.ts`): the loader, and the import, over the
 * real engine.
 *
 * The stand-in driver answers as a SQL store does: a batch is one statement,
 * all of it or nothing. Without `transactions` nothing takes a stored row back
 * (a remote Turso database is one); with them a unit rolls back what it wrote.
 * The same cases on a real SQLite database are in
 * `packages/runtime/src/seed-stored-rows-once-real-driver.integration.test.ts`.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { runImport, type ImportProtocolLike } from '@objectstack/core';
import { ObjectStackProtocolImplementation, SeedLoaderService } from '@objectstack/metadata-protocol';
import { ObjectQL } from './engine.js';

type Row = Record<string, any>;

function makeDriver(opts: { transactions?: boolean } = {}) {
  let stores = new Map<string, Map<string, Row>>();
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
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any) {
      const rows = [...storeFor(o).values()].filter((r) => holds(r, ast?.where));
      return (typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows).map((r) => ({ ...r }));
    },
    async findOne(o: string, ast: any) { return (await driver.find(o, { ...ast, limit: 1 }))[0] ?? null; },
    async create(o: string, data: Row) { return (await driver.bulkCreate(o, [data]))[0]; },
    async bulkCreate(o: string, rows: Row[]) {
      const ids = new Set(storeFor(o).keys());
      const answer = rows.map((data) => {
        if (data.sku === 'TAKEN') throw new Error(`CHECK constraint failed: ${o}.sku`);
        const id = data.id ?? `r_${++n}`;
        if (ids.has(id)) throw Object.assign(new Error(`UNIQUE constraint failed: ${o}.id`), { code: 'SQLITE_CONSTRAINT_PRIMARYKEY' });
        ids.add(id);
        return { ...data, id };
      });
      for (const row of answer) storeFor(o).set(row.id, row);
      return answer.map((row) => ({ ...row }));
    },
    async update(o: string, id: string, data: Row) { const row = { ...storeFor(o).get(id), ...data, id }; storeFor(o).set(id, row); return { ...row }; },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string, ast: any) { return (await driver.find(o, ast)).length; },
  };
  if (opts.transactions) {
    const copy = () => new Map([...stores].map(([o, rows]) => [o, new Map(rows)]));
    driver.beginTransaction = async () => ({ before: copy() });
    driver.commit = async () => {};
    driver.rollback = async (trx: { before: typeof stores }) => { stores = trx.before; };
  }
  return { driver, storeFor };
}

const HOOK_ERROR = 'The hook failed.';
/** The metadata half of an app's hook: what makes the engine open a unit where the driver has one. */
const APP_HOOK = { name: 'app_hook', object: 'thing', events: ['afterInsert'] };

describe('[#44337] a stored row is never inserted again', () => {
  let engine: ObjectQL;
  let d: ReturnType<typeof makeDriver>;
  let logger: Record<'info' | 'warn' | 'error' | 'debug', ReturnType<typeof vi.fn>>;

  const rows = (object: string) => [...d.storeFor(object).values()];
  const names = (object: string) => rows(object).map((r) => r.name);

  const start = async (opts: { transactions?: boolean } = {}) => {
    engine = new ObjectQL();
    d = makeDriver(opts);
    engine.registerDriver(d.driver, true);
    await engine.init();
    logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const text = (label: string) => ({ type: 'text', label });
    const register = (name: string, more: Row = {}, validations?: unknown) => engine.registry.registerObject(
      { name, label: name, fields: { name: text('Name'), sku: text('SKU'), ...more }, ...(validations ? { validations } : {}) } as any, 'pkg');
    register('thing', {}, [{
      name: 'no_bad', type: 'script', severity: 'error', message: 'A bad thing is refused.',
      condition: { dialect: 'cel', source: "record.name == 'bad'" },
    }]);
    register('thing_tree', { parent: { type: 'lookup', reference: 'thing_tree', label: 'Parent' } });
    register('part', { thing: { type: 'lookup', reference: 'thing', label: 'Thing' } });
    register('log');
  };

  /** An `afterInsert` hook that throws `error` for the rows named in `only` (for each row when absent). */
  const hookThrows = (object: string, error: unknown, only?: string[], meta?: Row) => {
    const hook = vi.fn((ctx: any) => { if (!only || only.includes(ctx.result.name)) throw error; });
    engine.registerHook('afterInsert', hook as any, { object, ...(meta ? { meta } : {}) } as any);
    return hook;
  };

  const load = async (seeds: Array<{ object: string; records: Row[]; externalId?: string; mode?: string }>, options: Row = {}) => {
    const loader = new SeedLoaderService(engine as never, { getObject: async (n: string) => engine.registry.getObject(n) } as never, logger as never, options as never);
    const result = await loader.load({
      seeds: seeds.map((seed) => ({ externalId: 'name', mode: 'upsert', ...seed })),
      config: { dryRun: false, haltOnError: false, multiPass: true, defaultMode: 'upsert', batchSize: 1000, transaction: false },
    } as never);
    const reported = logger.error!.mock.calls.map((c) => (c[1] as Error | undefined)?.message);
    return { result, reported, withoutOwner: loader.insertsWithoutOwner() };
  };

  const A_B = [{ name: 'A' }, { name: 'B' }];

  beforeEach(() => start());

  it('two sample rows and a hook that throws: two rows, each reported once with the hook\'s error', async () => {
    const hook = hookThrows('thing', new Error(HOOK_ERROR));

    const { result, reported } = await load([{ object: 'thing', records: A_B }]);

    expect(names('thing')).toEqual(['A', 'B']);
    expect(hook).toHaveBeenCalledTimes(1);
    expect(result.errors.map((e) => e.attemptedValue)).toEqual(['A', 'B']);
    expect(reported).toEqual([HOOK_ERROR, HOOK_ERROR]);
    expect(result.success).toBe(false);
    expect(result.summary).toMatchObject({ totalInserted: 0, totalErrored: 2 });
  });

  it('a hook that throws for the second of three: three rows, none reported as fine', async () => {
    const hook = hookThrows('thing', new Error(HOOK_ERROR), ['B']);

    const { result, reported } = await load([{ object: 'thing', records: [...A_B, { name: 'C' }] }]);

    expect(names('thing')).toEqual(['A', 'B', 'C']);
    expect(hook.mock.calls.map(([ctx]) => ctx.result.name)).toEqual(['A', 'B']);
    expect(reported).toEqual([HOOK_ERROR, HOOK_ERROR, HOOK_ERROR]);
    expect(result.summary).toMatchObject({ totalInserted: 0, totalErrored: 3 });
  });

  it.each([
    ['a string', 'network down'],
    ['null', null],
    ['a frozen error', Object.freeze(new Error('fetch failed'))],
    ['an error whose text reads as a lost connection', new Error('The network device rejected it: timeout')],
  ])('%s, thrown by the hook: one attempt, the rows stay, both are errors', async (_n, thrown) => {
    for (const object of ['thing', 'thing_tree']) {
      logger.error!.mockClear();
      const hook = hookThrows(object, thrown);

      const { result } = await load([{ object, records: A_B }]);

      expect(names(object), object).toEqual(['A', 'B']);
      // An object that refers to itself is written row by row.
      expect(hook, object).toHaveBeenCalledTimes(object === 'thing' ? 1 : 2);
      expect(result.summary, object).toMatchObject({ totalInserted: 0, totalErrored: 2 });
      expect(logger.error, object).toHaveBeenCalledTimes(2);
    }
  });

  it('one row alone and a row in a batch end alike', async () => {
    hookThrows('thing', new Error(HOOK_ERROR));
    const one = await load([{ object: 'thing', records: [{ name: 'A' }] }], { ownerUserId: 'usr_x' });
    await start();
    hookThrows('thing', new Error(HOOK_ERROR));
    const two = await load([{ object: 'thing', records: A_B }], { ownerUserId: 'usr_x' });

    const { message, ...first } = two.result.errors[0]!;
    expect({ message, ...first }).toEqual(one.result.errors[0]);
    expect(one.withoutOwner).toEqual([]);
    expect(two.withoutOwner).toEqual([]);
    expect(rows('thing').map((r) => r.owner_id)).toEqual(['usr_x', 'usr_x']);
  });

  it('later rows that name the stored rows find them', async () => {
    hookThrows('thing', new Error(HOOK_ERROR));

    const { result } = await load([
      { object: 'thing', records: A_B },
      { object: 'part', records: [{ name: 'P1', thing: 'A' }, { name: 'P2', thing: 'B' }] },
    ]);

    expect(result.errors).toHaveLength(2);
    const idOf = (name: string) => rows('thing').find((r) => r.name === name)!.id;
    expect(rows('part').map((r) => r.thing)).toEqual([idOf('A'), idOf('B')]);
  });

  it('loading again after the hook is fixed finds the rows, and adds none', async () => {
    let broken = true;
    engine.registerHook('afterInsert', () => { if (broken) throw new Error(HOOK_ERROR); }, { object: 'thing' });
    await load([{ object: 'thing', records: A_B }]);
    broken = false;

    const { result } = await load([{ object: 'thing', records: A_B }]);

    expect(names('thing')).toEqual(['A', 'B']);
    expect(result.summary).toMatchObject({ totalInserted: 0, totalSkipped: 2, totalErrored: 0 });
  });

  it('two records with one key in `ignore` mode are two rows, and stay two', async () => {
    hookThrows('thing', new Error('network down'));

    const { result } = await load([{ object: 'thing', mode: 'ignore', records: [{ name: 'A', sku: '1' }, { name: 'A', sku: '2' }] }]);

    expect(rows('thing').map((r) => r.sku)).toEqual(['1', '2']);
    expect(result.summary).toMatchObject({ totalInserted: 0, totalErrored: 2 });
  });

  it('an object without a unique column, keyed by a reference that is still open: one row each', async () => {
    hookThrows('part', new Error(HOOK_ERROR));

    await load([{ object: 'part', externalId: 'thing', records: [{ name: 'P1', thing: 'later' }, { name: 'P2', thing: 'even later' }] }]);

    expect(names('part')).toEqual(['P1', 'P2']);
  });

  it('a hook\'s own unique violation, on a column the sample row has too, is an error and not a match', async () => {
    for (const object of ['thing', 'thing_tree']) {
      hookThrows(object, Object.assign(new Error('UNIQUE constraint failed: log.sku'), { code: 'SQLITE_CONSTRAINT_UNIQUE' }));

      const { result } = await load([{ object, records: [{ name: 'A', sku: 'S-1' }] }]);

      expect(result.summary, object).toMatchObject({ totalInserted: 0, totalSkipped: 0, totalErrored: 1 });
      expect(names(object)).toEqual(['A']);
    }
  });

  describe('a batch with a refused row', () => {
    const WITH_BAD = [{ name: 'A' }, { name: 'bad' }, { name: 'C' }];

    it('refused by a rule: the good ones are stored', async () => {
      const { result, reported } = await load([{ object: 'thing', records: WITH_BAD }]);
      expect(names('thing')).toEqual(['A', 'C']);
      expect(result.summary).toMatchObject({ totalInserted: 2, totalErrored: 1 });
      expect(reported).toEqual(['A bad thing is refused.']);
    });

    it('refused by a rule, and the hook throws: each row says its own reason', async () => {
      hookThrows('thing', new Error(HOOK_ERROR));
      const { reported } = await load([{ object: 'thing', records: WITH_BAD }]);
      expect(names('thing')).toEqual(['A', 'C']);
      expect(reported).toEqual([HOOK_ERROR, 'A bad thing is refused.', HOOK_ERROR]);
    });

    it('refused by the database: the batch left nothing, so each row is tried alone', async () => {
      const { result } = await load([{ object: 'thing', records: [{ name: 'A' }, { name: 'B', sku: 'TAKEN' }, { name: 'C' }] }]);
      expect(names('thing')).toEqual(['A', 'C']);
      expect(result.summary).toMatchObject({ totalInserted: 2, totalErrored: 1 });
    });

    it('refused by the database, and the hook throws a text that reads as a lost connection: one row each', async () => {
      hookThrows('thing', new Error('network down'));
      const { result } = await load([{ object: 'thing', mode: 'ignore', records: [{ name: 'A', sku: '1' }, { name: 'B', sku: 'TAKEN' }, { name: 'A', sku: '3' }] }]);
      expect(rows('thing').map((r) => r.sku)).toEqual(['1', '3']);
      expect(result.summary).toMatchObject({ totalInserted: 0, totalErrored: 3 });
    });
  });

  it('a lost answer is still looked up by key: the rows found are kept, the others go in', async () => {
    const bulkCreate = d.driver.bulkCreate;
    let lost = 0;
    d.driver.bulkCreate = async (o: string, batch: Row[]) => {
      if (o !== 'thing' || lost++ > 0) return bulkCreate(o, batch);
      await bulkCreate(o, batch.slice(0, 1));
      throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    };

    const { result } = await load([{ object: 'thing', records: A_B }]);

    expect(names('thing')).toEqual(['A', 'B']);
    expect(result.summary).toMatchObject({ totalInserted: 2, totalErrored: 0 });
  });

  it('a lost answer, then a hook that throws on what was left: the row found is not inserted again', async () => {
    hookThrows('thing', new Error(HOOK_ERROR));
    const bulkCreate = d.driver.bulkCreate;
    let lost = 0;
    d.driver.bulkCreate = async (o: string, batch: Row[]) => {
      if (o !== 'thing' || lost++ > 0) return bulkCreate(o, batch);
      await bulkCreate(o, batch.slice(0, 1));
      throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    };

    const { reported } = await load([{ object: 'thing', records: [...A_B, { name: 'C' }] }]);

    expect(names('thing')).toEqual(['A', 'B', 'C']);
    expect(reported).toEqual([HOOK_ERROR, HOOK_ERROR]);
  });

  it('a driver that answers with too few rows leaves the state unknown: the key is looked up, as before', async () => {
    const bulkCreate = d.driver.bulkCreate;
    d.driver.bulkCreate = async (o: string, batch: Row[]) => (await bulkCreate(o, batch)).slice(1);

    const { result } = await load([{ object: 'thing', records: A_B }]);

    expect(names('thing')).toEqual(['A', 'B']);
    expect(result.summary).toMatchObject({ totalInserted: 2, totalErrored: 0 });
  });

  it('what a hook stores for another object says nothing about the sample row', async () => {
    // The row's own `beforeInsert` hook writes a log line, whose hook throws: the line is stored, the row is not.
    let broken = true;
    engine.registerHook('beforeInsert', async (ctx: any) => { await ctx.api.object('log').insert({ name: ctx.input.data.name }); }, { object: 'thing' });
    engine.registerHook('afterInsert', () => { if (broken) { broken = false; throw new Error('network down'); } }, { object: 'log' });

    const { result } = await load([{ object: 'thing', records: A_B }]);

    expect(names('thing')).toEqual(['A', 'B']);
    expect(result.summary).toMatchObject({ totalInserted: 2, totalErrored: 0 });
  });

  describe('a driver with transactions', () => {
    beforeEach(() => start({ transactions: true }));

    it('the app\'s hook rolls its batch back; each row is then tried alone, and the good one stays', async () => {
      const hook = hookThrows('thing', new Error(HOOK_ERROR), ['B'], APP_HOOK);

      const { result, reported } = await load([{ object: 'thing', records: A_B }]);

      expect(names('thing')).toEqual(['A']);
      expect(hook.mock.calls.map(([ctx]) => ctx.result.name)).toEqual(['A', 'B', 'A', 'B']);
      expect(result.summary).toMatchObject({ totalInserted: 1, totalErrored: 1 });
      expect(reported).toEqual([HOOK_ERROR]);
    });

    it('a hook that throws for each row leaves none', async () => {
      hookThrows('thing', new Error(HOOK_ERROR), undefined, APP_HOOK);
      const { result } = await load([{ object: 'thing', records: A_B }]);
      expect(names('thing')).toEqual([]);
      expect(result.summary).toMatchObject({ totalInserted: 0, totalErrored: 2 });
    });

    it('a hook in code opens no transaction, so its rows stay, once', async () => {
      hookThrows('thing', new Error(HOOK_ERROR));
      const { result } = await load([{ object: 'thing', records: A_B }]);
      expect(names('thing')).toEqual(['A', 'B']);
      expect(result.summary).toMatchObject({ totalInserted: 0, totalErrored: 2 });
    });

    it.each([
      ['commits', false, ['A', 'B']],
      ['rolls back', true, []],
    ])('inside a transaction the caller holds and %s, a row is stored once or not at all', async (_n, givesUp, left) => {
      hookThrows('thing', new Error(HOOK_ERROR), undefined, APP_HOOK);
      let summary: Row = {};
      const outer = engine.transaction(async () => {
        summary = (await load([{ object: 'thing', records: A_B }])).result.summary;
        if (givesUp) throw new Error('The caller gives up.');
      });
      await (givesUp ? expect(outer).rejects.toThrow('The caller gives up.') : outer);

      expect(names('thing')).toEqual(left);
      expect(summary).toMatchObject({ totalInserted: 0, totalErrored: 2 });
    });
  });

  describe('a person\'s import', () => {
    const importRows = async (records: Row[]) => {
      const p = new ObjectStackProtocolImplementation(engine as never) as unknown as ImportProtocolLike;
      return runImport({
        p, objectName: 'thing', rows: records, writeMode: 'insert', matchFields: [], dryRun: false, runAutomations: true,
        metaMap: new Map(Object.entries({ name: { type: 'text' }, sku: { type: 'text' } })) as never,
        trimWhitespace: true, nullValues: [], createMissingOptions: false, skipBlankMatchKey: false,
      } as never);
    };

    it.each([HOOK_ERROR, 'network down'])('a hook that throws "%s": one row for each line, and each line says it', async (message) => {
      hookThrows('thing', new Error(message));

      const answer = await importRows([{ name: 'A' }, { name: 'bad' }, { name: 'C' }]);

      expect(names('thing')).toEqual(['A', 'C']);
      expect(answer.results.map((r: any) => [r.ok, r.error])).toEqual([
        [false, message], [false, 'A bad thing is refused.'], [false, message],
      ]);
    });
  });
});
