// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #44245 — the ledger and activity rows of every write in one unit of work are
 * written together, once per table, inside that unit just before it commits.
 *
 * Judged on a real kernel, engine and SQLite database with the real writers,
 * because the claim is about statements and stored rows: what a save outside
 * any unit stores, one insert per row, is the reference the unit's rows are
 * compared with.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectKernel, bulkWrite } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin, ScopedContext, runInSavepoint } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';

import { MAX_BATCH_ENTRIES } from './audit-batch-scope.js';
import { installAuditWriters } from './audit-writers.js';
import { SysActivity, SysAuditLog } from './objects/index.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const PKG = 'com.objectstack.audit.test.unit-rows';
const ORDER = 'ur_order';
const LINE = 'ur_line';
const SYS = { isSystem: true } as const;
type Row = Record<string, any>;

const text = (name: string) => ({ name, label: name, type: 'text' as const });
const objects = [
  { name: ORDER, label: 'Order', fields: { name: text('name'), note: text('note') } },
  { name: LINE, label: 'Line', fields: { name: text('name'), note: text('note') } },
];

const booted: ObjectKernel[] = [];
afterEach(async () => {
  while (booted.length) await booted.pop()!.shutdown();
});

async function boot() {
  const kernel = new ObjectKernel({ logger: { level: 'silent' } });
  await kernel.use(new ObjectQLPlugin());
  await kernel.bootstrap();
  booted.push(kernel);
  const engine = kernel.getService<ObjectQL>('objectql');
  const driver = new SqliteWasmDriver({ filename: ':memory:' });
  await driver.connect();
  engine.registerDriver(driver, true);
  for (const o of [...objects, SysAuditLog, SysActivity]) engine.registry.registerObject(o as any, PKG);
  await engine.syncSchemas();
  await installDefaultOrganization(engine as never);
  installAuditWriters(engine, PKG);

  const errors = vi.spyOn((engine as any).logger, 'error').mockImplementation(() => undefined);
  const statements: string[] = [];
  (driver as any).knex.on('query', (q: { sql: string }) => statements.push(q.sql));
  /** How many INSERT statements reached the ledger and the activity table since the last call. */
  const inserts = () => {
    const into = (table: string) => statements.filter((s) => new RegExp(`^insert into .?${table}`, 'i').test(s)).length;
    const counted = { ledger: into('sys_audit_log'), activity: into('sys_activity') };
    statements.length = 0;
    return counted;
  };
  const stored = async (table: string): Promise<Row[]> =>
    (await engine.find(table, { orderBy: [{ field: 'created_at', order: 'asc' }], limit: 5000 }, { context: SYS })) as Row[];
  const create = (object: string, id: string, name: string, context: Row = SYS) =>
    engine.insert(object, { id, name }, { context } as any);
  return { engine, driver, errors, inserts, stored, create };
}

/** One save of a header with `lines` lines, then a change and a delete: every action, both objects. */
async function save(engine: ObjectQL, lines: number, context: Row): Promise<void> {
  const on = { context } as any;
  await engine.insert(ORDER, { id: 'o1', name: 'Order 1' }, on);
  for (let i = 0; i < lines; i++) await engine.insert(LINE, { id: `l${i}`, name: `Line ${i}` }, on);
  await engine.update(ORDER, { id: 'o1', note: 'checked' }, on);
  await engine.delete(LINE, { where: { id: 'l0' }, ...on });
}

/** A stored row without what is a new value on every insert: its key and its times. */
const facts = ({ id: _id, created_at: _c, updated_at: _u, timestamp: _t, ...rest }: Row): Row =>
  JSON.parse(JSON.stringify(rest).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'a time'));
const byRecordAndAction = (rows: Row[]): Row[] =>
  rows.map(facts).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

describe('#44245 — the audit rows of one unit of work', () => {
  it('one insert per table for a header and ten lines, with a change and a delete', async () => {
    const { engine, inserts, stored } = await boot();
    inserts();
    await engine.transaction(async (trx: any) => save(engine, 10, { ...trx, ...SYS }));
    expect(inserts()).toEqual({ ledger: 1, activity: 1 });
    expect(await stored('sys_audit_log')).toHaveLength(13);
    expect(await stored('sys_activity')).toHaveLength(13);
  });

  it('the rows are the ones single saves store, in the order of the writes', async () => {
    const context = { ...SYS, userId: 'u_1', tenantId: 'org_default' };
    const alone = await boot();
    await save(alone.engine, 3, context);
    const together = await boot();
    await together.engine.transaction(async (trx: any) => save(together.engine, 3, { ...trx, ...context }));
    for (const table of ['sys_audit_log', 'sys_activity']) {
      const reference = await alone.stored(table);
      const rows = await together.stored(table);
      expect(reference).toHaveLength(6);
      expect(byRecordAndAction(rows)).toEqual(byRecordAndAction(reference));
      expect(Object.keys(rows[0]!).sort()).toEqual(Object.keys(reference[0]!).sort());
    }
  });

  it.each([['before', -1_000], ['after', 1_000]])(
    'a batch whose rows are held records the stored values, with an app hook that runs %s the audit writers',
    async (_when, priority) => {
      const { engine, inserts, stored } = await boot();
      for (const event of ['afterInsert', 'afterUpdate']) {
        engine.registerHook(event, (ctx: any) => {
          ctx.result.name = 'from the hook';
          ctx.result = { ...ctx.result, id: 'another', note: 'from the hook' };
          if (ctx.previous) ctx.previous.name = 'from the hook';
        }, { object: LINE, priority, packageId: 'com.acme.app' });
      }
      inserts();
      await engine.transaction(async (trx: any) => {
        const context = { ...trx, ...SYS };
        await engine.insert(LINE, [{ id: 'l1', name: 'One' }, { id: 'l2', name: 'Two' }], { context });
        await engine.update(LINE, { note: 'checked' }, { where: { id: { $in: ['l1', 'l2'] } }, multi: true, context });
      });
      expect(inserts()).toEqual({ ledger: 1, activity: 1 });
      const rows = (await stored('sys_audit_log')).map((r) => [
        r.action, r.record_id, JSON.parse(r.new_value).name, JSON.parse(r.new_value).note,
      ]);
      expect(rows).toEqual([
        ['create', 'l1', 'One', null],
        ['create', 'l2', 'Two', null],
        ['update', 'l1', undefined, 'checked'],
        ['update', 'l2', undefined, 'checked'],
      ]);
      expect((await stored('sys_activity')).map((r) => r.record_id)).toEqual(['l1', 'l2', 'l1', 'l2']);
      expect(JSON.stringify([await stored('sys_audit_log'), await stored('sys_activity')])).not.toContain('from the hook');
    },
  );

  it('each row keeps the time of its write, not of the joint insert', async () => {
    const { engine, stored, create } = await boot();
    let between = 0;
    await engine.transaction(async () => {
      await create(ORDER, 'o1', 'first');
      await new Promise((r) => setTimeout(r, 15));
      between = Date.now();
      await new Promise((r) => setTimeout(r, 15));
      await create(ORDER, 'o2', 'second');
      await new Promise((r) => setTimeout(r, 15));
    });
    for (const table of ['sys_audit_log', 'sys_activity']) {
      const rows = await stored(table);
      expect(rows.map((r) => r.record_id)).toEqual(['o1', 'o2']);
      expect(Date.parse(rows[0]!.created_at)).toBeLessThan(between);
      expect(Date.parse(rows[1]!.created_at)).toBeGreaterThan(between);
    }
  });

  it('writes inside one millisecond keep their order, in the ledger and on the timeline', async () => {
    const { engine, create } = await boot();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T08:00:00.000Z') });
    try {
      await engine.transaction(async () => {
        for (let i = 0; i < 9; i++) await create(ORDER, `o${i}`, `Order ${i}`);
      });
    } finally {
      vi.useRealTimers();
    }
    const latestFirst = Array.from({ length: 9 }, (_, i) => `o${8 - i}`);
    for (const [table, field] of [['sys_audit_log', 'created_at'], ['sys_activity', 'timestamp']] as const) {
      // As the object's own list views sort it.
      const rows = (await engine.find(table, { orderBy: [{ field, order: 'desc' }] }, { context: SYS })) as Row[];
      expect(rows.map((r) => r.record_id)).toEqual(latestFirst);
      expect(new Set(rows.map((r) => Date.parse(r[field])))).toEqual(new Set([Date.parse('2026-12-24T08:00:00.000Z')]));
    }
  });

  it('a unit that rolls back leaves no row', async () => {
    const { engine, stored, inserts, create } = await boot();
    inserts();
    await expect(engine.transaction(async () => {
      await create(ORDER, 'o1', 'undone');
      throw new Error('refused');
    })).rejects.toThrow('refused');
    expect(inserts()).toEqual({ ledger: 0, activity: 0 });
    expect(await stored('sys_audit_log')).toEqual([]);
    expect(await stored('sys_activity')).toEqual([]);
  });

  it('a part of the unit that is undone leaves no row, and the rest keeps its rows', async () => {
    const { engine, stored, create } = await boot();
    await engine.transaction(async () => {
      await create(ORDER, 'o1', 'before');
      await expect(runInSavepoint(engine, async () => {
        await create(LINE, 'l1', 'undone');
        throw new Error('grant refused');
      })).rejects.toThrow('grant refused');
      await runInSavepoint(engine, () => create(LINE, 'l2', 'kept'));
      await create(ORDER, 'o2', 'after');
    });
    for (const table of ['sys_audit_log', 'sys_activity']) {
      expect((await stored(table)).map((r) => r.record_id).sort()).toEqual(['l2', 'o1', 'o2']);
    }
  });

  it('the begin/commit/rollback trio: together at the commit, nothing after a rollback', async () => {
    const { engine, stored, inserts } = await boot();
    const api = new ScopedContext(SYS as any, engine as any);
    inserts();
    const kept = (await api.beginTransaction())!;
    await kept.ctx.object(ORDER).insert({ id: 'o1', name: 'kept' });
    await kept.ctx.object(LINE).insert({ id: 'l1', name: 'kept' });
    await api.commitTransaction(kept.handle);
    expect(inserts()).toEqual({ ledger: 1, activity: 1 });
    const undone = (await api.beginTransaction())!;
    await undone.ctx.object(ORDER).insert({ id: 'o2', name: 'undone' });
    await api.rollbackTransaction(undone.handle);
    expect((await stored('sys_audit_log')).map((r) => r.record_id).sort()).toEqual(['l1', 'o1']);
  });

  it('a save outside any unit writes its rows at once, as before', async () => {
    const { inserts, create } = await boot();
    inserts();
    await create(ORDER, 'o1', 'alone');
    expect(inserts()).toEqual({ ledger: 1, activity: 1 });
  });

  it('[#44844] a save outside any unit whose ledger row is refused keeps its activity row, and one line names the ledger row', async () => {
    const { engine, stored, errors, create } = await boot();
    engine.registerHook('beforeInsert', async (ctx: any) => {
      if (ctx.input.data.record_id === 'o2') throw Object.assign(new Error('entry refused'), { code: 'X_REFUSED' });
    }, { object: 'sys_audit_log' });
    for (const id of ['o1', 'o2', 'o3']) await create(ORDER, id, id);
    expect((await stored('sys_audit_log')).map((r) => r.record_id)).toEqual(['o1', 'o3']);
    expect((await stored('sys_activity')).map((r) => r.record_id)).toEqual(['o1', 'o2', 'o3']);
    const lost = errors.mock.calls.filter(([line]) => String(line).startsWith('Audit write FAILED'));
    expect(lost).toHaveLength(1);
    expect(String(lost[0]![0])).toContain('Audit write FAILED on `sys_audit_log` (X_REFUSED: entry refused)');
    expect(String(lost[0]![0])).not.toContain('sys_activity');
  });

  it('two people in one unit: each row names its own writer', async () => {
    const { engine, stored, inserts, create } = await boot();
    inserts();
    await engine.transaction(async () => {
      await create(ORDER, 'o1', 'by one', { ...SYS, userId: 'u_1' });
      await create(ORDER, 'o2', 'by two', { ...SYS, userId: 'u_2' });
      await create(ORDER, 'o3', 'by one again', { ...SYS, userId: 'u_1' });
    });
    expect(inserts()).toEqual({ ledger: 2, activity: 2 });
    for (const [table, actor] of [['sys_audit_log', 'user_id'], ['sys_activity', 'actor_id']] as const) {
      const rows = await stored(table);
      expect(rows.map((r) => [r.record_id, r[actor]])).toEqual([['o1', 'u_1'], ['o2', 'u_2'], ['o3', 'u_1']]);
    }
  });

  it('a person\'s write and a system write made for the same person share the insert', async () => {
    const { engine, stored, inserts, create } = await boot();
    inserts();
    await engine.transaction(async () => {
      await create(ORDER, 'o1', 'typed', { userId: 'u_1', tenantId: 'org_default' });
      await create(ORDER, 'o2', 'worked out', { userId: 'u_1', isSystem: true, tenantId: 'org_default' });
    });
    expect(inserts()).toEqual({ ledger: 1, activity: 1 });
    expect((await stored('sys_audit_log')).map((r) => [r.record_id, r.user_id])).toEqual([['o1', 'u_1'], ['o2', 'u_1']]);
  });

  it.each([
    ['find', (engine: ObjectQL, on: { context: typeof SYS }) => engine.find('sys_audit_log', {}, on).then((r) => r.length)],
    ['count', (engine: ObjectQL, on: { context: typeof SYS }) => engine.count('sys_audit_log', {}, on)],
    ['aggregate', (engine: ObjectQL, on: { context: typeof SYS }) =>
      engine.aggregate('sys_audit_log', { aggregations: [{ function: 'count', alias: 'n' }] }, on).then((r) => Number(r[0]!.n))],
    ['delete', (engine: ObjectQL, on: { context: typeof SYS }) => engine.delete('sys_activity', { where: { record_id: 'o1' }, multi: true, ...on }).then(() => 1)],
  ])('%s of either table inside the unit sees the rows of the writes before it', async (kind, read) => {
    const { engine, stored, create } = await boot();
    let seen: unknown;
    await engine.transaction(async () => {
      await create(ORDER, 'o1', 'first');
      seen = await read(engine, { context: SYS });
      await create(ORDER, 'o2', 'second');
    });
    expect(seen).toBe(1);
    expect(await stored('sys_audit_log')).toHaveLength(2);
    expect((await stored('sys_activity')).map((r) => r.record_id)).toEqual(kind === 'delete' ? ['o2'] : ['o1', 'o2']);
  });

  it('a unit of 501 writes does not hold them all: the first 500 are written on the way', async () => {
    const { engine, stored, inserts, create } = await boot();
    inserts();
    await engine.transaction(async () => {
      for (let i = 0; i < 501; i++) await create(ORDER, `o${i}`, `Order ${i}`);
      expect(inserts().ledger).toBeGreaterThan(0);
    });
    expect(inserts()).toEqual({ ledger: 1, activity: 1 });
    expect(await stored('sys_audit_log')).toHaveLength(501);
  }, 60_000);

  it('large records: no joint insert carries more than a megabyte, and every row is stored in order', async () => {
    const { engine, driver, stored } = await boot();
    const sizes: number[] = [];
    (driver as any).knex.on('query', (q: { sql: string; bindings?: unknown[] }) => {
      if (!/^insert into .?sys_(audit_log|activity)/i.test(q.sql)) return;
      sizes.push((q.bindings ?? []).reduce<number>((sum, b) => sum + (typeof b === 'string' ? Buffer.byteLength(b) : 0), 0));
    });
    const ids = Array.from({ length: 7 }, (_, i) => `o${i}`);
    await engine.transaction(async () => {
      // Three bytes a character: the measure is bytes, as the database's is.
      for (const id of ids) await engine.insert(ORDER, { id, name: id, note: '\u5b57'.repeat(50_000) }, { context: SYS } as any);
    });
    expect(Math.max(...sizes)).toBeLessThanOrEqual(1024 * 1024);
    expect(sizes.length).toBeGreaterThan(2);
    expect(sizes.length).toBeLessThan(14);
    for (const table of ['sys_audit_log', 'sys_activity']) expect((await stored(table)).map((r) => r.record_id)).toEqual(ids);
  });

  it('a record larger than that goes alone, and is stored', async () => {
    const { engine, stored, create } = await boot();
    await engine.transaction(async () => {
      await create(ORDER, 'o1', 'small');
      await engine.insert(ORDER, { id: 'o2', name: 'large', note: 'x'.repeat(1_500_000) }, { context: SYS } as any);
      await create(ORDER, 'o3', 'small');
    });
    for (const table of ['sys_audit_log', 'sys_activity']) expect((await stored(table)).map((r) => r.record_id)).toEqual(['o1', 'o2', 'o3']);
  });

  it('two reads that wait for a write in progress both see the rows left meanwhile', async () => {
    const { engine, driver, create } = await boot();
    const real = (driver as any).create.bind(driver);
    (driver as any).create = async (object: string, ...rest: unknown[]) => {
      if (object === 'sys_audit_log') await new Promise((r) => setTimeout(r, 30));
      return real(object, ...rest);
    };
    const count = () => engine.count('sys_audit_log', {}, { context: SYS });
    await engine.transaction(async () => {
      await create(ORDER, 'o1', 'first');
      const first = count();
      await new Promise((r) => setTimeout(r, 5));
      await create(ORDER, 'o2', 'second');
      expect(await Promise.all([first, count(), count()])).toEqual([expect.any(Number), 2, 2]);
    });
  });

  it('a row the ledger refuses is lost alone, with its activity row, and is reported', async () => {
    const { engine, stored, errors, create } = await boot();
    engine.registerHook('beforeInsert', async (ctx: any) => {
      if (ctx.input.data.record_id === 'o2') throw Object.assign(new Error('entry refused'), { code: 'X_REFUSED' });
    }, { object: 'sys_audit_log' });
    await engine.transaction(async () => {
      for (const id of ['o1', 'o2', 'o3']) await create(ORDER, id, id);
    });
    expect((await engine.find(ORDER, {}, { context: SYS })).length).toBe(3);
    for (const table of ['sys_audit_log', 'sys_activity']) {
      expect((await stored(table)).map((r) => r.record_id)).toEqual(['o1', 'o3']);
    }
    const lost = errors.mock.calls.filter(([line]) => String(line).startsWith('Audit write FAILED'));
    expect(lost).toHaveLength(1);
    expect(String(lost[0]![0])).toContain('X_REFUSED: entry refused');
    expect(String(lost[0]![0])).toContain('neither did its `sys_activity` timeline row');
  });

  it('a missing activity table: the save and the ledger land, and one line is printed', async () => {
    const { engine, driver, stored, errors, create } = await boot();
    const table = ((await (driver as any).execute("select name from sqlite_master where type='table' and name like 'sys_activity%'")) as Row[])
      .map((r) => r.name as string);
    for (const name of table) await (driver as any).execute(`drop table "${name}"`);
    await engine.transaction(async () => {
      for (const id of ['o1', 'o2', 'o3']) await create(ORDER, id, id);
    });
    expect((await stored('sys_audit_log')).map((r) => r.record_id)).toEqual(['o1', 'o2', 'o3']);
    const lost = errors.mock.calls.filter(([line]) => String(line).startsWith('Audit write FAILED'));
    expect(lost).toHaveLength(1);
    expect(String(lost[0]![0])).toContain('Audit write FAILED on `sys_activity`');
  });

  it('a joint insert that stored part of its rows stores none of them twice', async () => {
    const { engine, driver, stored, create } = await boot();
    const bulk = (driver as any).bulkCreate.bind(driver);
    let failed = false;
    (driver as any).bulkCreate = async (object: string, rows: Row[], options: any) => {
      if (object !== 'sys_audit_log' || failed) return bulk(object, rows, options);
      failed = true;
      await bulk(object, rows.slice(0, 1), options);
      throw new Error('connection lost after the first row');
    };
    await engine.transaction(async () => {
      for (const id of ['o1', 'o2', 'o3']) await create(ORDER, id, id);
    });
    expect(failed).toBe(true);
    expect((await stored('sys_audit_log')).map((r) => r.record_id)).toEqual(['o1', 'o2', 'o3']);
    expect(await stored('sys_activity')).toHaveLength(3);
  });
});

describe('#44313 — the audit rows of an insert of several rows outside any unit', () => {
  const lines = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: `l${i}`, name: `Line ${i}` }));
  const LEDGERS = ['sys_audit_log', 'sys_activity'] as const;
  const ids = (rows: Row[]) => rows.map((r) => r.record_id);

  it('one insert per table, and the rows are the ones single saves store', async () => {
    const context = { ...SYS, userId: 'u_1', tenantId: 'org_default' };
    const alone = await boot();
    for (const row of lines(10)) await alone.engine.insert(LINE, row, { context } as any);
    const together = await boot();
    together.inserts();
    await together.engine.insert(LINE, lines(10), { context } as any);
    expect(together.inserts()).toEqual({ ledger: 1, activity: 1 });
    for (const table of LEDGERS) {
      const rows = await together.stored(table);
      expect(ids(rows)).toEqual(lines(10).map((l) => l.id));
      expect(byRecordAndAction(rows)).toEqual(byRecordAndAction(await alone.stored(table)));
    }
  });

  it('a row that is refused is refused alone: it leaves no audit row, the others keep theirs', async () => {
    const { engine, stored, inserts, errors } = await boot();
    const rows = lines(4);
    rows[1]!.no_such_field = 'x';
    inserts();
    const outcomes = await engine.insertMany(LINE, rows, { context: SYS } as any);
    expect(outcomes.map((o) => o.ok)).toEqual([true, false, true, true]);
    expect(inserts()).toEqual({ ledger: 1, activity: 1 });
    for (const table of LEDGERS) expect(ids(await stored(table))).toEqual(['l0', 'l2', 'l3']);
    expect(errors).not.toHaveBeenCalled();
  });

  it('a row that collides in the database costs itself alone, as a seed load writes it', async () => {
    const { engine, stored, create } = await boot();
    await create(LINE, 'l1', 'already there');
    const on = { context: SYS } as any;
    const outcomes = await bulkWrite(lines(4), {
      writeBatch: (rows) => engine.insert(LINE, rows, on),
      writeBatchPartial: (rows) => engine.insertMany(LINE, rows, on),
      writeOne: (row) => engine.insert(LINE, row, on),
    });
    expect(outcomes.map((o) => o.ok)).toEqual([true, false, true, true]);
    for (const table of LEDGERS) expect(ids(await stored(table))).toEqual(['l1', 'l0', 'l2', 'l3']);
    expect(JSON.parse((await stored('sys_audit_log'))[0]!.new_value).name).toBe('already there');
  });

  it('no row is dated ahead of the clock, so a later write of the same record sorts after it', async () => {
    const { engine, stored } = await boot();
    await engine.insert(LINE, lines(300), { context: SYS } as any);
    const done = Date.now();
    await engine.update(LINE, { id: 'l299', note: 'checked' }, { context: SYS } as any);
    for (const table of LEDGERS) {
      const rows = await stored(table);
      expect(Date.parse(rows[299]!.created_at)).toBeLessThanOrEqual(done);
      expect(ids(rows)).toEqual([...lines(300).map((l) => l.id), 'l299']);
    }
  });

  it('two writers at once: every row once, each naming its own writer', async () => {
    const { engine, stored } = await boot();
    const by = (user: string) => engine.insert(
      LINE, lines(30).map((l) => ({ ...l, id: `${user}_${l.id}` })), { context: { ...SYS, userId: user } } as any,
    );
    await Promise.all([by('u_1'), by('u_2')]);
    for (const [table, actor] of [['sys_audit_log', 'user_id'], ['sys_activity', 'actor_id']] as const) {
      const rows = await stored(table);
      expect(new Set(ids(rows)).size).toBe(60);
      expect(rows).toHaveLength(60);
      expect(rows.filter((r) => !String(r.record_id).startsWith(r[actor]))).toEqual([]);
    }
  });

  it('a stop of the process never costs more than the held writes: a long insert is written on the way', async () => {
    const { engine, driver, inserts, stored } = await boot();
    const real = (driver as any).bulkCreate.bind(driver);
    let written = 0;
    (driver as any).bulkCreate = async (object: string, rows: Row[], options: any) => {
      const answer = await real(object, rows, options);
      if (object === 'sys_audit_log') written += rows.length;
      return answer;
    };
    let turn = 0;
    let most = 0;
    engine.registerHook('afterInsert', async () => {
      turn += 1;
      most = Math.max(most, turn - written);
    }, { object: LINE, priority: 1_000, packageId: 'com.acme.app' });
    inserts();
    await engine.insert(LINE, lines(250), { context: SYS } as any);
    expect(inserts()).toEqual({ ledger: 3, activity: 3 });
    expect(most).toBe(MAX_BATCH_ENTRIES);
    expect(await stored('sys_audit_log')).toHaveLength(250);
  });

  it('a slow after hook does not keep the rows before it out of the ledger', async () => {
    const { engine, inserts } = await boot();
    let duringTheHook: unknown;
    engine.registerHook('afterInsert', async (ctx: any) => {
      if (ctx.result.id !== 'l1') return;
      inserts();
      await vi.waitFor(() => expect((duringTheHook = inserts())).toEqual({ ledger: 1, activity: 1 }), { timeout: 5_000 });
    }, { object: LINE, priority: 1_000, packageId: 'com.acme.app' });
    await engine.insert(LINE, lines(3), { context: SYS } as any);
    expect(duringTheHook).toEqual({ ledger: 1, activity: 1 });
    expect(inserts()).toEqual({ ledger: 1, activity: 1 });
  }, 15_000);

  it('a hook that reads the ledger finds the rows of the writes before it', async () => {
    const { engine, stored } = await boot();
    const seen: number[] = [];
    engine.registerHook('afterInsert', async () => {
      seen.push(await engine.count('sys_audit_log', {}, { context: SYS }));
    }, { object: LINE, priority: 1_000, packageId: 'com.acme.app' });
    await engine.insert(LINE, lines(3), { context: SYS } as any);
    expect(seen).toEqual([1, 2, 3]);
    expect(await stored('sys_activity')).toHaveLength(3);
  });

  it('a transaction a hook opens keeps its own audit rows, and loses them with its writes', async () => {
    const { engine, stored } = await boot();
    engine.registerHook('afterInsert', async (ctx: any) => {
      const id = `o_${ctx.result.id}`;
      await engine.transaction(async () => {
        await engine.insert(ORDER, { id, name: id }, { context: SYS } as any);
        await engine.count('sys_audit_log', {}, { context: SYS });
        if (id === 'o_l1') throw new Error('undone');
      }).catch(() => undefined);
    }, { object: LINE, priority: 1_000, packageId: 'com.acme.app' });
    await engine.insert(LINE, lines(3), { context: SYS } as any);
    for (const table of LEDGERS) {
      expect(ids(await stored(table)).sort()).toEqual(['l0', 'l1', 'l2', 'o_l0', 'o_l2']);
    }
  });

  it('writes an after hook makes share the inserts, those it leaves running are recorded too', async () => {
    const { engine, inserts, stored, create } = await boot();
    let late: Promise<unknown> | undefined;
    engine.registerHook('afterInsert', async (ctx: any) => {
      await create(ORDER, `o_${ctx.result.id}`, 'made by the hook');
      late ??= new Promise((r) => setTimeout(r, 200)).then(() => create(ORDER, 'late', 'after the insert'));
    }, { object: LINE, priority: 1_000, packageId: 'com.acme.app' });
    inserts();
    await engine.insert(LINE, lines(3), { context: SYS } as any);
    expect(inserts()).toEqual({ ledger: 1, activity: 1 });
    expect(await stored('sys_audit_log')).toHaveLength(6);
    await late;
    for (const table of LEDGERS) expect(ids(await stored(table)).at(-1)).toBe('late');
  });

  it('a hook that writes to another engine: the audit rows of both are stored, each in its own', async () => {
    const here = await boot();
    const there = await boot();
    here.engine.registerHook('afterInsert', async (ctx: any) => {
      await there.create(ORDER, `o_${ctx.result.id}`, 'made by the hook');
      if (ctx.result.id !== 'l1') return;
      await there.engine.insert(ORDER, [{ id: 'p0', name: 'one' }, { id: 'p1', name: 'two' }], { context: SYS } as any);
    }, { object: LINE, priority: 1_000, packageId: 'com.acme.app' });
    here.inserts();
    there.inserts();
    await here.engine.insert(LINE, lines(3), { context: SYS } as any);
    expect(here.inserts()).toEqual({ ledger: 1, activity: 1 });
    // The three single saves are written at once, the two rows together.
    expect(there.inserts()).toEqual({ ledger: 4, activity: 4 });
    for (const table of LEDGERS) {
      expect(ids(await here.stored(table))).toEqual(['l0', 'l1', 'l2']);
      expect(ids(await there.stored(table)).sort()).toEqual(['o_l0', 'o_l1', 'o_l2', 'p0', 'p1']);
    }
  });

  it('a write that comes back from another engine is held with the insert it belongs to', async () => {
    const here = await boot();
    const there = await boot();
    there.engine.registerHook('afterInsert', async (ctx: any) => {
      await here.create(ORDER, `back_${ctx.result.id}`, 'made by the other hook');
    }, { object: ORDER, priority: 1_000, packageId: 'com.acme.app' });
    here.engine.registerHook('afterInsert', async (ctx: any) => {
      if (ctx.result.id !== 'l0') return;
      await there.engine.insert(ORDER, [{ id: 'p0', name: 'one' }, { id: 'p1', name: 'two' }], { context: SYS } as any);
    }, { object: LINE, priority: 1_000, packageId: 'com.acme.app' });
    here.inserts();
    await here.engine.insert(LINE, lines(2), { context: SYS } as any);
    expect(here.inserts()).toEqual({ ledger: 1, activity: 1 });
    for (const table of LEDGERS) {
      expect(ids(await here.stored(table)).sort()).toEqual(['back_p0', 'back_p1', 'l0', 'l1']);
      expect(ids(await there.stored(table))).toEqual(['p0', 'p1']);
    }
  });

  it('an insert that fails after its rows are stored keeps the audit rows already due', async () => {
    const { engine, driver, stored } = await boot();
    // Without transactions nothing takes the stored rows back.
    Object.defineProperty(driver, 'supports', { value: { ...(driver as any).supports, transactions: false } });
    engine.registerHook('afterInsert', async (ctx: any) => {
      if (ctx.result.id === 'l1') throw new Error('refused by the app');
    }, { object: LINE, priority: 1_000, onError: 'abort', packageId: 'com.acme.app' } as any);
    await expect(engine.insert(LINE, lines(3), { context: SYS } as any)).rejects.toThrow('refused by the app');
    expect(ids(await stored('sys_audit_log'))).toEqual(['l0', 'l1']);
  });
});
