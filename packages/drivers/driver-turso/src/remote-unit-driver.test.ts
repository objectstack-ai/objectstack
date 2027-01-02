// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44244] A short transaction of `TursoDriver` on the remote face, on rows:
 * the driver over `@libsql/client` on a `file:` database, whose transactions
 * are real. The rules of the unit itself, with injected answers, are in
 * `remote-unit.test.ts`; the same doors on a libSQL server are in
 * `remote-unit-sqld.test.ts`.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient, type Client, type Transaction } from '@libsql/client';
import { PerfTiming, runWithPerfTiming } from '@objectstack/observability';
import { driverSupportsShortTransactions, type DriverOptions } from '@objectstack/spec/data';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REMOTE_FACE_ANSWERS, TursoDriver } from './turso-driver.js';
import { REMOTE_UNIT_ANSWERS } from './remote-unit-roster.js';
import { isUnitStep, type ShortTransaction } from './remote-unit.js';

const text = { type: 'text' };
const OBJECTS = [
  {
    name: 'doc',
    fields: { id: text, title: text, qty: { type: 'integer' }, code: { type: 'autonumber', format: 'D-{0}', unique: true } },
  },
  { name: 'plain', fields: { id: text, title: { type: 'text', unique: true } } },
];
const EXTERNAL = { name: 'ext_numbers', external: { remoteName: 'numbers' }, fields: { id: text, title: text } };

const scratch = mkdtempSync(join(tmpdir(), 'turso-44244-'));
let files = 0;
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let bench: Client;
let client: Client;
let driver: TursoDriver;
/** Statements sent outside every short transaction. */
let outside: string[];
/** Requests sent inside one. */
let inside: string[][];

const sqlOf = (statement: unknown) => (typeof statement === 'string' ? statement : (statement as { sql: string }).sql);

beforeEach(async () => {
  const url = `file:${join(scratch, `${files++}.db`)}`;
  bench = createClient({ url });
  await bench.execute('PRAGMA journal_mode = WAL');
  await bench.execute('CREATE TABLE numbers (id BIGINT PRIMARY KEY, title TEXT)');
  client = createClient({ url });
  driver = new TursoDriver({ url: 'libsql://bench.turso.io', client });
  (driver as unknown as { logger: unknown }).logger = { debug() {}, info() {}, warn() {}, error() {} };
  await driver.connect();
  await driver.initObjects(OBJECTS as never);
  driver.registerExternalObject(EXTERNAL as never);

  outside = [];
  inside = [];
  for (const member of ['execute', 'batch'] as const) {
    const send = client[member].bind(client) as (...args: unknown[]) => Promise<never>;
    vi.spyOn(client, member).mockImplementation(((...args: unknown[]) => {
      outside.push(...(Array.isArray(args[0]) ? args[0] : [args[0]]).map(sqlOf));
      return send(...args);
    }) as never);
  }
  const open = client.transaction.bind(client) as (mode: 'write') => Promise<Transaction>;
  vi.spyOn(client, 'transaction').mockImplementation((async (mode: 'write') => {
    const tx = await open(mode);
    const batch = tx.batch.bind(tx);
    tx.batch = (statements) => {
      inside.push(statements.map(sqlOf));
      return batch(statements);
    };
    return tx;
  }) as never);
});
afterEach(async () => {
  await driver.disconnect();
  bench.close();
});

const inUnit = (transaction: ShortTransaction): DriverOptions => ({ transaction, bypassTenantAudit: true }) as DriverOptions;
const OUTSIDE = { bypassTenantAudit: true } as DriverOptions;
const titles = async (table = 'doc') => (await bench.execute(`SELECT title FROM ${table} ORDER BY title`)).rows.map((row) => row.title);
/** The statements of a request behind its head. */
const bodies = () => inside.map((request) => request.filter((sql) => !isUnitStep(sql)));

/** One call per member that runs in a short transaction, on rows `a` and `b`. */
const IN_UNIT: Partial<Record<keyof typeof REMOTE_UNIT_ANSWERS, (options: DriverOptions) => Promise<unknown>>> = {
  find: (o) => driver.find('doc', { where: { id: 'a' } }, o),
  findOne: (o) => driver.findOne('doc', { where: { id: 'a' } }, o),
  count: (o) => driver.count('doc', {}, o),
  aggregate: (o) => driver.aggregate('doc', { aggregations: [{ function: 'count', alias: 'n' }] } as never, o),
  distinct: (o) => driver.distinct('doc', 'title', undefined, o),
  create: (o) => driver.create('doc', { id: 'c', title: 'c' }, o),
  update: (o) => driver.update('doc', 'a', { title: 'a2' }, o),
  incrementById: (o) => driver.incrementById('doc', 'a', { increment: { qty: { by: 1 } } }, o),
  upsert: (o) => driver.upsert('doc', { id: 'a', title: 'a2' }, undefined, o),
  delete: (o) => driver.delete('doc', 'a', o),
  bulkCreate: (o) => driver.bulkCreate('doc', [{ id: 'c', title: 'c' }, { id: 'd', title: 'd' }], o),
  bulkUpdate: (o) => driver.bulkUpdate('doc', [{ id: 'a', data: { title: 'a2' } }, { id: 'b', data: { title: 'b2' } }], o),
  bulkDelete: (o) => driver.bulkDelete('doc', ['a', 'b'], o),
  updateMany: (o) => driver.updateMany('doc', { where: { id: 'a' } }, { title: 'a2' }, o),
  deleteMany: (o) => driver.deleteMany('doc', { where: { id: 'a' } }, o),
  issueAutonumbers: (o) => driver.issueAutonumbers('doc', [{ id: 'c' }], o),
  databaseMakesKey: (o) => driver.databaseMakesKey('ext_numbers', o),
  makeKeys: (o) => driver.makeKeys('ext_numbers', 1, o).then((keys) => keys?.length), // each call makes other keys
  listPhysicalColumns: (o) => driver.listPhysicalColumns('doc', o),
  execute: (o) => driver.execute(`UPDATE doc SET title = 'a2' WHERE id = 'a'`, [], o),
};
const REFUSED: Partial<Record<keyof typeof REMOTE_UNIT_ANSWERS, (options: DriverOptions) => Promise<unknown>>> = {
  syncSchema: (o) => driver.syncSchema('doc', OBJECTS[0], o),
  syncSchemasBatch: (o) => driver.syncSchemasBatch([], o),
  dropTable: (o) => driver.dropTable('doc', o),
  reclaimSpace: (o) => driver.reclaimSpace(o),
};
const members = (answer: string) => Object.entries(REMOTE_UNIT_ANSWERS).filter(([, a]) => a === answer).map(([member]) => member).sort();
const dump = async () => JSON.stringify((await bench.execute(`SELECT id, title, qty, code FROM doc ORDER BY id`)).rows)
  + JSON.stringify((await bench.execute('SELECT key_hash, last_value FROM _objectstack_sequences ORDER BY key_hash')).rows);

describe('[#44244] every member of the driver, handed a short transaction', () => {
  it('has a case below when it runs in one or is refused in one', () => {
    expect(Object.keys(IN_UNIT).sort()).toEqual(members('in'));
    expect(Object.keys(REFUSED).sort()).toEqual(members('refused'));
  });

  it('is refused on this face with one when it is refused without one', () => {
    for (const member of members('never').filter((name) => name !== 'explain')) {
      expect(REMOTE_FACE_ANSWERS[member as keyof typeof REMOTE_FACE_ANSWERS], member).toBe('refused');
    }
  });

  it.each(members('in'))('%s runs in it, sends nothing outside it, and leaves nothing after ROLLBACK', async (member) => {
    await driver.bulkCreate('doc', [{ id: 'a', title: 'a', qty: 1 }, { id: 'b', title: 'b', qty: 1 }], OUTSIDE);
    // The counters' table is looked up once per process, before the first of them opens.
    await driver.rollback(await driver.beginShortTransaction());
    const before = await dump();
    const plain = await IN_UNIT[member as 'find']!(inUnit(await openUnit()));
    expect(outside).toEqual([]);
    expect(inside.length).toBeGreaterThan(0);
    await driver.rollback(open);
    expect(await dump()).toBe(before);
    // The same answer as outside one.
    const answer = await IN_UNIT[member as 'find']!(OUTSIDE);
    const stable = (value: unknown) => JSON.stringify(value, (key, cell) => (/_at$/.test(key) ? 'time' : cell));
    expect(stable(answer)).toBe(stable(plain));
  });
  let open: ShortTransaction;
  const openUnit = async () => {
    open = await driver.beginShortTransaction();
    outside.length = 0;
    return open;
  };

  it.each(members('refused'))('%s is refused in it, and the transaction goes on', async (member) => {
    const unit = await openUnit();
    await driver.create('plain', { id: 'p', title: 'p' }, inUnit(unit));
    await expect(REFUSED[member as 'dropTable']!(inUnit(unit))).rejects.toMatchObject({ reason: 'not-in-a-unit', code: 'INVALID_QUERY', status: 400 });
    expect(outside).toEqual([]);
    await driver.commit(unit);
    expect(await titles('plain')).toEqual(['p']);
  });

  it.each(['CREATE TABLE x (id TEXT)', 'BEGIN', 'COMMIT', '/* a */ -- b\n rollback', 'SAVEPOINT a', 'RELEASE os_unit', 'PRAGMA user_version = 1', `ATTACH 'x' AS y`, ''])(
    'execute refuses in it: %s',
    async (sql) => {
      const unit = await openUnit();
      await expect(driver.execute(sql, [], inUnit(unit))).rejects.toMatchObject({ reason: 'not-in-a-unit' });
      expect([outside, inside]).toEqual([[], []]);
    },
  );

  it.each([['commit', 'commitTransaction'], ['rollback', 'rollbackTransaction']] as const)('%s and %s end it', async (one, two) => {
    for (const end of [one, two]) {
      const unit = await openUnit();
      await driver.create('plain', { id: end, title: end }, inUnit(unit));
      await driver[end](unit as never);
      await expect(driver.count('plain', {}, inUnit(unit))).rejects.toMatchObject({ reason: 'ended' });
    }
    expect(await titles('plain')).toEqual(one === 'commit' ? [one, two] : []);
  });
});

describe('[#44244] what the driver still says about transactions', () => {
  it('declares none and opens none, and refuses a handle that is not its own', async () => {
    expect(driver.supports).toMatchObject({ transactionsUnsupported: true });
    await expect(driver.beginTransaction()).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
    const other = new TursoDriver({ url: 'libsql://other.turso.io', client });
    const foreign = await other.beginShortTransaction();
    for (const call of [() => driver.find('doc', {}, inUnit(foreign)), () => driver.commit(foreign), () => driver.rollback(foreign)]) {
      await expect(call()).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
    }
  });

  it('[#44542] says so, and bounds the writes that wait, on the remote face alone and only when switched on', () => {
    const says = (config: object) => {
      const it = new TursoDriver(config as never);
      const { shortTransactions, transactionsUnsupported } = it.supports;
      const gated = Boolean((it as unknown as { remoteTransport?: { writeGate?: unknown } }).remoteTransport?.writeGate);
      return [shortTransactions, transactionsUnsupported, gated, driverSupportsShortTransactions(it)];
    };
    expect(says({ url: 'libsql://bench.turso.io', client })).toEqual([undefined, true, false, false]);
    expect(says({ url: 'libsql://bench.turso.io', client, shortTransactions: true })).toEqual([true, true, true, true]);
    expect(says({ url: ':memory:', shortTransactions: true })).toEqual([undefined, false, false, false]);
  });

  it('[#48213] says that it holds what is read exactly where it says that it opens one, and never that it locks rows', () => {
    const says = (config: ConstructorParameters<typeof TursoDriver>[0]) => {
      const { shortTransactions, lockRowsInShortTransaction, lockRows, skipLockedRows } = new TursoDriver(config).supports as Record<string, unknown>;
      return [shortTransactions, lockRowsInShortTransaction, lockRows, skipLockedRows];
    };
    expect(says({ url: 'libsql://bench.turso.io', client, shortTransactions: true })).toEqual([true, true, false, false]);
    expect(says({ url: 'libsql://bench.turso.io', client })).toEqual([undefined, undefined, false, false]);
    expect(says({ url: ':memory:', shortTransactions: true })).toEqual([undefined, undefined, true, true]);
  });

  it('opens a short one on the remote face alone', async () => {
    const local = new TursoDriver({ url: ':memory:' });
    await expect(local.beginShortTransaction()).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
    await local.disconnect();
  });
});

describe('[#44244] rows of a short transaction', () => {
  it('[#48213] a row it has read, and every other one, is changed by nobody else until it ends', async () => {
    await bench.execute('PRAGMA busy_timeout = 0');
    await bench.execute(`INSERT INTO plain (id, title) VALUES ('a', 'a'), ('b', 'b')`);
    const unit = await driver.beginShortTransaction();
    expect(await driver.find('plain', { where: { id: 'a' } }, { ...inUnit(unit), lockRows: true })).toMatchObject([{ title: 'a' }]);
    for (const id of ['a', 'b']) {
      await expect(bench.execute(`UPDATE plain SET title = 'changed' WHERE id = '${id}'`)).rejects.toMatchObject({ code: 'SQLITE_BUSY' });
    }
    await driver.commit(unit);
    await bench.execute(`UPDATE plain SET title = 'changed' WHERE id = 'a'`);
  });

  it('a refused write and a refused read are nothing to a caller that catches them and goes on', async () => {
    await driver.create('plain', { id: 'taken', title: 'taken' }, OUTSIDE);
    const unit = await driver.beginShortTransaction();
    await driver.create('plain', { id: 'a', title: 'a' }, inUnit(unit));
    await expect(driver.create('plain', { id: 'x', title: 'taken' }, inUnit(unit))).rejects.toMatchObject({ code: expect.stringMatching(/^SQLITE_CONSTRAINT/) });
    await expect(driver.find('plain', { where: { nothing: 'x' } }, inUnit(unit))).rejects.toThrow();
    await driver.create('plain', { id: 'b', title: 'b' }, inUnit(unit));
    await driver.commit(unit);
    expect(await titles('plain')).toEqual(['a', 'b', 'taken']);
  });

  it('find() without a column the table lacks still answers, and the transaction goes on', async () => {
    const unit = await driver.beginShortTransaction();
    await driver.create('plain', { id: 'a', title: 'a' }, inUnit(unit));
    expect(await driver.find('plain', { fields: ['id', 'missing'] }, inUnit(unit))).toMatchObject([{ id: 'a' }]);
    await driver.commit(unit);
    expect(await titles('plain')).toEqual(['a']);
  });

  it.each(['bulkCreate', 'bulkUpdate'] as const)('%s keeps no row in it when a later row is refused', async (member) => {
    await driver.bulkCreate('plain', [{ id: 'taken', title: 'taken' }, { id: 'u1', title: 'u1' }, { id: 'u2', title: 'u2' }], OUTSIDE);
    const call = (options: DriverOptions) => (member === 'bulkCreate'
      ? driver.bulkCreate('plain', [{ id: 'n1', title: 'n1' }, { id: 'n2', title: 'taken' }], options)
      : driver.bulkUpdate('plain', [{ id: 'u1', data: { title: 'n1' } }, { id: 'u2', data: { title: 'taken' } }], options));
    const unit = await driver.beginShortTransaction();
    await expect(call(inUnit(unit))).rejects.toThrow(/UNIQUE/);
    await driver.create('plain', { id: 'after', title: 'after' }, inUnit(unit));
    await driver.commit(unit);
    expect(await titles('plain')).toEqual(['after', 'taken', 'u1', 'u2']);
    await expect(call(OUTSIDE)).rejects.toThrow(/UNIQUE/);
    // Outside one, `bulkCreate` is one request (#44245) and `bulkUpdate` still one per row.
    expect((await titles('plain')).includes('n1')).toBe(member === 'bulkUpdate');
  });

  it('a part that throws is undone, and the rest is stored', async () => {
    const unit = await driver.beginShortTransaction();
    await driver.create('plain', { id: 'a', title: 'a' }, inUnit(unit));
    await expect(unit.transaction(async (nested) => {
      await driver.bulkCreate('plain', [{ id: 'n1', title: 'n1' }, { id: 'n2', title: 'n2' }], inUnit(nested));
      throw new Error('mine');
    })).rejects.toThrow('mine');
    await unit.transaction((nested) => driver.create('plain', { id: 'n3', title: 'n3' }, inUnit(nested)));
    await driver.commit(unit);
    expect(await titles('plain')).toEqual(['a', 'n3']);
  });

  it('a key declared ON CONFLICT ROLLBACK ends it: the next statement and COMMIT are refused, and nothing is stored', async () => {
    await bench.execute('CREATE TABLE hard (id TEXT PRIMARY KEY ON CONFLICT ROLLBACK)');
    await bench.execute(`INSERT INTO hard VALUES ('taken')`);
    for (const next of [(unit: ShortTransaction) => driver.create('plain', { id: 'late', title: 'late' }, inUnit(unit)), (unit: ShortTransaction) => driver.commit(unit)]) {
      const unit = await driver.beginShortTransaction();
      await driver.create('plain', { id: 'a', title: 'a' }, inUnit(unit));
      await expect(driver.execute(`INSERT INTO hard VALUES ('taken')`, [], inUnit(unit))).rejects.toMatchObject({ code: 'DATABASE_ERROR' });
      await expect(next(unit)).rejects.toMatchObject({ reason: 'ended' });
      await expect(driver.commit(unit)).rejects.toMatchObject({ reason: 'ended' });
    }
    expect(await titles('plain')).toEqual([]);
  });

  it('random programs of writes, refused writes and parts store what they should', async () => {
    await bench.execute('CREATE TABLE l (id TEXT)');
    await bench.execute('CREATE TABLE u (id TEXT PRIMARY KEY)');
    await bench.execute(`INSERT INTO u VALUES ('taken')`);
    let seed = 44244;
    const below = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    class Oops extends Error {}
    let id = 0;
    for (let program = 0; program < 150; program += 1) {
      await bench.execute('DELETE FROM l');
      let want: string[] = [];
      const whole = await driver.beginShortTransaction();
      const run = async (on: ShortTransaction, depth: number): Promise<void> => {
        for (let step = 1 + below(4); step > 0; step -= 1) {
          const kind = below(10);
          if (kind < 4) {
            const row = `r${id++}`;
            await driver.execute(`INSERT INTO l VALUES ('${row}')`, [], inUnit(on));
            want.push(row);
          } else if (kind < 6) {
            // Two rows, and the second statement of a write that the database refuses.
            await on.transaction(async (nested) => {
              await driver.execute(`INSERT INTO l VALUES ('half')`, [], inUnit(nested));
              await driver.execute(`INSERT INTO u VALUES ('taken')`, [], inUnit(nested));
            }).catch(() => undefined);
          } else if (depth < 4) {
            const [kept, fails] = [[...want], below(2) === 1];
            await on.transaction(async (nested) => {
              await run(nested, depth + 1);
              if (fails) throw new Oops();
            }).catch((error: unknown) => {
              if (!(error instanceof Oops)) throw error;
              want = kept;
            });
          }
        }
      };
      await run(whole, 0);
      await driver.commit(whole);
      expect((await bench.execute('SELECT id FROM l ORDER BY rowid')).rows.map((row) => row.id)).toEqual(want);
    }
  });
});

describe('[#44244] what the driver remembers after a rollback', () => {
  it('a counter first used in one that is rolled back gives the right numbers in the next and outside', async () => {
    await bench.execute(`INSERT INTO doc (id, code) VALUES ('seed', 'D-7')`);
    const codes = async (options: DriverOptions, ...ids: string[]) =>
      (await driver.bulkCreate('doc', ids.map((id) => ({ id })), options)).map((row) => row.code);
    const first = await driver.beginShortTransaction();
    expect(await codes(inUnit(first), 'a', 'b')).toEqual(['D-8', 'D-9']);
    await driver.rollback(first);
    const second = await driver.beginShortTransaction();
    await expect(second.transaction(async (nested) => {
      expect(await codes(inUnit(nested), 'a')).toEqual(['D-8']);
      throw new Error('undo');
    })).rejects.toThrow('undo');
    expect(await codes(inUnit(second), 'a', 'b')).toEqual(['D-8', 'D-9']);
    await driver.commit(second);
    expect(await codes(OUTSIDE, 'c')).toEqual(['D-10']);
  });

  it('a number that is taken moves the counter in it, and the save goes through', async () => {
    await driver.create('doc', { id: 'a' }, OUTSIDE);
    await bench.execute(`INSERT INTO doc (id, code) VALUES ('seed', 'D-2')`);
    const unit = await driver.beginShortTransaction();
    outside.length = 0;
    expect(await driver.create('doc', { id: 'b' }, inUnit(unit))).toMatchObject({ code: 'D-3' });
    expect(outside).toEqual([]);
    await driver.commit(unit);
    expect(await driver.create('doc', { id: 'c' }, OUTSIDE)).toMatchObject({ code: 'D-4' });
  });

  it('a batch that brings some of its numbers: every row gets its own, and the transaction goes on', async () => {
    const unit = await driver.beginShortTransaction();
    const codes = async (rows: Array<{ id: string; code?: string }>) => (await driver.bulkCreate('doc', rows, inUnit(unit))).map((row) => row.code);
    expect(await codes([{ id: 'a' }, { id: 'b', code: 'D-2' }, { id: 'c' }, { id: 'd' }])).toEqual(['D-1', 'D-2', 'D-3', 'D-4']);
    // Settled before the write, not by a refused one.
    expect(inside.flat().filter((sql) => sql.startsWith('ROLLBACK TO'))).toEqual([]);
    // A later row that brings it can only be found by the refusal: that one is undone, and the batch is sent again.
    expect(await codes([{ id: 'e' }, { id: 'f', code: 'D-5' }])).toEqual(['D-6', 'D-5']);
    await driver.commit(unit);
    expect((await bench.execute('SELECT code FROM doc ORDER BY id')).rows.map((row) => row.code)).toEqual(['D-1', 'D-2', 'D-3', 'D-4', 'D-6', 'D-5']);
  });

  it('a batch past what one request may carry is undone whole when a later request is refused', async () => {
    await driver.create('plain', { id: 'taken', title: 'taken' }, OUTSIDE);
    const rows = Array.from({ length: 501 }, (_, n) => ({ id: `r${n}`, title: n === 500 ? 'taken' : `r${n}` }));
    const unit = await driver.beginShortTransaction();
    await expect(driver.bulkCreate('plain', rows, inUnit(unit))).rejects.toThrow(/UNIQUE/);
    expect(inside).toHaveLength(2);
    await driver.create('plain', { id: 'after', title: 'after' }, inUnit(unit));
    await driver.commit(unit);
    expect(await titles('plain')).toEqual(['after', 'taken']);
  });

  it('a key column type read in it is right after it, and is not read again', async () => {
    const unit = await driver.beginShortTransaction();
    await expect(driver.find('ext_numbers', { where: { id: '1.0' } }, inUnit(unit))).rejects.toThrow();
    expect(bodies()).toEqual([[expect.stringContaining('pragma_table_info')]]);
    await driver.rollback(unit);
    outside.length = 0;
    await expect(driver.find('ext_numbers', { where: { id: '1.0' } }, OUTSIDE)).rejects.toThrow();
    expect(outside).toEqual([]);
  });

  it('when the table of the counters cannot be ensured, only a save that needs a number is refused', async () => {
    const fresh = new TursoDriver({ url: 'libsql://bench.turso.io', client });
    (fresh as unknown as { logger: unknown }).logger = { debug() {}, info() {}, warn() {}, error() {} };
    await fresh.connect();
    await fresh.initObjects(OBJECTS as never);
    vi.mocked(client.execute).mockImplementationOnce(async () => { throw new Error('stream closed'); });
    const unit = await fresh.beginShortTransaction();
    outside.length = 0;
    await expect(fresh.create('doc', { id: 'a' }, inUnit(unit))).rejects.toThrow('stream closed');
    await fresh.create('plain', { id: 'a', title: 'a' }, inUnit(unit));
    expect(outside).toEqual([]);
    await fresh.commit(unit);
    expect(await titles('plain')).toEqual(['a']);
  });

  it('Server-Timing counts every request of one, COMMIT and ROLLBACK included, and shows no value', async () => {
    const timing = new PerfTiming();
    timing.enableDetail();
    const units = { commit: await driver.beginShortTransaction(), rollback: await driver.beginShortTransaction() };
    await runWithPerfTiming(timing, async () => {
      for (const end of ['commit', 'rollback'] as const) {
        const unit = units[end];
        await driver.execute(`UPDATE plain SET title = ?`, ['secret'], inUnit(unit));
        await driver.create('plain', { id: end, title: `secret-${end}` }, inUnit(unit));
        await driver[end](unit);
      }
    });
    const labels = timing.details('db').map(({ label }) => label);
    const requests = ['UPDATE plain SET title = ?', expect.stringMatching(/^batch\(2\): INSERT INTO "plain"/)];
    expect(labels).toEqual([...requests, 'COMMIT', ...requests, 'ROLLBACK']);
    // The ROLLBACK is a request of its own kind, which `inside` does not hold.
    expect(inside).toHaveLength(labels.length - 1);
    expect(JSON.stringify(timing.details('db'))).not.toContain('secret');
  });

  it('disconnect ends the open ones, and nothing of them is stored', async () => {
    const unit = await driver.beginShortTransaction();
    await driver.create('plain', { id: 'a', title: 'a' }, inUnit(unit));
    await driver.disconnect();
    await expect(driver.commit(unit)).rejects.toMatchObject({ reason: 'ended', message: expect.stringContaining('disconnected') });
    expect(await titles('plain')).toEqual([]);
  });
});
