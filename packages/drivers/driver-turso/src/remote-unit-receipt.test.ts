// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44543] The receipt of a short transaction, on rows: the driver over
 * `@libsql/client` on a `file:` database, whose transactions are real, with a
 * network between them that can lose a request or its answer.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient, type Client, type Transaction } from '@libsql/client';
import type { SaveReceipt, StoredSaveRecord } from '@objectstack/spec/contracts';
import { driverSupportsShortTransactions, type DriverOptions } from '@objectstack/spec/data';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SaveAlreadyStoredError, WRITE_RECEIPT_TABLE, WriteReceipt } from './remote-unit-receipt.js';
import { MAX_HOLD_MS, type ShortTransaction, type ShortTransactionReading } from './remote-unit.js';
import { RemoteUnitPlaces } from './remote-unit-places.js';
import { TursoDriver } from './turso-driver.js';

const text = { type: 'text' };
const DOC = { name: 'doc', fields: { id: text, title: { type: 'text', unique: true } } };
const RECEIPT = {
  name: WRITE_RECEIPT_TABLE,
  fields: { id: text, state: text, fingerprint: text, result: { type: 'textarea' }, created_at: { type: 'datetime' } },
};

type Fate = 'answer lost' | 'never sent' | 'never answered' | 'confirmed much later';

const scratch = mkdtempSync(join(tmpdir(), 'turso-44543-'));
let files = 0;
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let url: string;
let bench: Client;
let logged: string[];
let drivers: TursoDriver[];
let readings: ShortTransactionReading[];
let told: (reading: ShortTransactionReading) => void;

/**
 * [#46361] From here on the driver's clock, and with `timers` its timers too,
 * move only when the test moves them. A slow machine takes no time on them.
 */
const holdClock = (timers = false) => vi.useFakeTimers({ toFake: timers ? ['Date', 'setTimeout', 'clearTimeout'] : ['Date'] });
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);

/** A driver of its own, as one server process has it. */
async function start(objects: unknown[] = [DOC, RECEIPT], firstLookFails = false) {
  const client = createClient({ url });
  const net = { commit: undefined as Fate | undefined, writes: undefined as Fate | undefined, confirm: () => {}, stuck: () => {} };
  const inside: string[][] = [];
  const sqlOf = (statement: unknown) => (typeof statement === 'string' ? statement : (statement as { sql: string }).sql);
  const through = async <T>(fate: Fate | undefined, send: () => Promise<T>): Promise<T> => {
    if (fate === 'never sent') throw new TypeError('fetch failed');
    const answer = await send();
    if (fate === 'answer lost') throw new TypeError('terminated');
    if (fate === 'never answered') {
      net.stuck();
      return new Promise<never>(() => {});
    }
    return answer;
  };
  const batch = client.batch.bind(client) as (...args: unknown[]) => Promise<never>;
  vi.spyOn(client, 'batch').mockImplementation(((...args: unknown[]) => through(args[1] === 'write' ? net.writes : undefined, () => batch(...args))) as never);
  const open = client.transaction.bind(client) as (mode: 'write') => Promise<Transaction>;
  vi.spyOn(client, 'transaction').mockImplementation((async (mode: 'write') => {
    const tx = await open(mode);
    const send = tx.batch.bind(tx);
    tx.batch = (statements) => {
      const sqls = statements.map(sqlOf);
      inside.push(sqls);
      if (net.commit === 'confirmed much later' && sqls[sqls.length - 1] === 'COMMIT') {
        // The database has dropped the transaction, so the receipt can be asked.
        tx.close();
        net.stuck();
        return new Promise((resolve) => { net.confirm = () => resolve([]); });
      }
      return through(sqls[sqls.length - 1] === 'COMMIT' ? net.commit : undefined, () => send(statements));
    };
    return tx;
  }) as never);
  if (firstLookFails) {
    const execute = client.execute.bind(client) as (...args: unknown[]) => Promise<never>;
    let failed = false;
    vi.spyOn(client, 'execute').mockImplementation((async (...args: unknown[]) => {
      if (failed || !sqlOf(args[0]).includes('sqlite_master')) return execute(...args);
      failed = true;
      throw new TypeError('fetch failed');
    }) as never);
  }
  const driver = new TursoDriver({ url: 'libsql://bench.turso.io', client, shortTransactions: true, onShortTransaction: (reading) => told(reading) });
  const log = (message: string) => { logged.push(message); };
  (driver as unknown as { logger: unknown }).logger = { debug() {}, info() {}, warn: log, error: log };
  drivers.push(driver);
  await driver.connect();
  if (objects.length > 0) await driver.initObjects(objects as never);
  return { driver, net, inside };
}

const inUnit = (transaction: unknown): DriverOptions => ({ transaction: transaction as ShortTransaction, bypassTenantAudit: true }) as DriverOptions;
/** One save of one document, as the engine drives it. */
async function save(driver: TursoDriver, id: string, receipt?: SaveReceipt) {
  const unit = await driver.beginShortTransaction(receipt ? { receipt } : {});
  try {
    await driver.create('doc', { id, title: id }, inUnit(unit));
    await driver.commit(unit);
  } catch (error) {
    await driver.rollback(unit);
    throw error;
  }
}
/** A save whose COMMIT gets no answer, up to the moment the driver stops waiting for one. */
async function saveUntilCap({ driver, net }: Awaited<ReturnType<typeof start>>, id: string) {
  holdClock(true);
  const stuck = new Promise<void>((resolve) => { net.stuck = resolve; });
  const saved = save(driver, id);
  // The test looks at it only after the clock has moved.
  saved.catch(() => {});
  await stuck;
  await vi.advanceTimersByTimeAsync(MAX_HOLD_MS);
  return saved;
}
const receiptOf = (id: string, fingerprint: string, ...records: StoredSaveRecord[]): SaveReceipt => ({ id, fingerprint, records: () => records });
const docs = async () => (await bench.execute('SELECT id FROM doc ORDER BY id')).rows.map((row) => row.id);
const receipts = async () => (await bench.execute(`SELECT id, state, fingerprint, result FROM ${WRITE_RECEIPT_TABLE}`)).rows
  .map((row) => ({ id: row.id, state: row.state, fingerprint: row.fingerprint, records: JSON.parse(String(row.result)).records }));
const refusal = (promise: Promise<unknown>) => promise.then(
  () => { throw new Error('was not refused'); },
  (error: { code?: string; status?: number; message: string }) => error,
);

beforeEach(async () => {
  url = `file:${join(scratch, `${files++}.db`)}`;
  bench = createClient({ url });
  await bench.execute('PRAGMA journal_mode = WAL');
  logged = [];
  drivers = [];
  readings = [];
  told = (reading) => { readings.push(reading); };
});
afterEach(async () => {
  await Promise.all(drivers.map((driver) => driver.disconnect()));
  bench.close();
  vi.useRealTimers();
});

describe('[#44543] a save without a key', () => {
  it('writes its receipt in the request that carries COMMIT, so it costs no request', async () => {
    const { driver, inside } = await start();
    await save(driver, 'a');
    expect(inside).toHaveLength(2);
    expect(inside[1]!.slice(-2)).toEqual([expect.stringContaining(WRITE_RECEIPT_TABLE), 'COMMIT']);
    expect(await receipts()).toMatchObject([{ state: 'done', records: [] }]);
  });

  it('leaves no receipt when it fails', async () => {
    const { driver } = await start();
    await save(driver, 'a');
    await expect(save(driver, 'a')).rejects.toThrow(/UNIQUE/);
    expect(await receipts()).toHaveLength(1);
  });

  it('asks nothing of the database when nothing was sent', async () => {
    const { driver, inside } = await start();
    await driver.commit(await driver.beginShortTransaction());
    expect(inside).toEqual([]);
    expect(await receipts()).toEqual([]);
  });
});

describe('[#44543] the answer to COMMIT is lost', () => {
  it.each(['answer lost', 'never answered'] as const)('the database ran it (%s): the save is stored, and the caller is told so', async (fate) => {
    const server = await start();
    server.net.commit = fate;
    await (fate === 'never answered' ? saveUntilCap(server, 'a') : save(server.driver, 'a'));
    expect(await docs()).toEqual(['a']);
    expect(await receipts()).toMatchObject([{ state: 'done' }]);
    expect(logged.join('\n')).toContain('the save was stored');
  });

  it('the database never got it: 409, nothing is stored, and the key is free for other content', async () => {
    const { driver, net } = await start();
    net.commit = 'never sent';
    const error = await refusal(save(driver, 'a', receiptOf('k', 'one')));
    expect(error).toMatchObject({ code: 'ERR_TRANSACTION_ENDED', status: 409 });
    expect(await docs()).toEqual([]);
    expect(await receipts()).toMatchObject([{ id: 'k', state: 'void' }]);

    net.commit = undefined;
    await save(driver, 'b', receiptOf('k', 'two'));
    expect(await docs()).toEqual(['b']);
    expect(await receipts()).toMatchObject([{ id: 'k', state: 'done', fingerprint: 'two' }]);
  });

  it('the first question fails, and it is asked again', async () => {
    const { driver, net } = await start();
    net.commit = 'answer lost';
    net.writes = 'never sent';
    setTimeout(() => { net.writes = undefined; }, 100);
    await save(driver, 'a');
    expect(await docs()).toEqual(['a']);
  });

  it('the next save of this process begins only when the outcome is known', async () => {
    const { driver, net } = await start();
    net.commit = 'answer lost';
    net.writes = 'never sent';
    const order: string[] = [];
    const first = save(driver, 'a').then(() => order.push('a'));
    const second = save(driver, 'b').then(() => order.push('b'));
    setTimeout(() => { net.writes = undefined; net.commit = undefined; }, 100);
    await Promise.all([first, second]);
    expect(order).toEqual(['a', 'b']);
  });

  it('a save of another process took the key meanwhile: its answer is this one\'s too, and other content is refused', async () => {
    for (const [content, expected] of [['one', { name: 'SaveAlreadyStoredError' }], ['two', { code: 'ERR_IDEMPOTENCY_KEY_REUSED', status: 422 }]] as const) {
      const { driver, net } = await start();
      const other = await start();
      net.commit = 'never sent';
      net.writes = 'never sent';
      const key = `k-${content}`;
      const lost = refusal(save(driver, `lost-${content}`, receiptOf(key, 'one')));
      // Its transaction is over by then, and every question of it has failed so far.
      await new Promise((done) => { setTimeout(done, 100); });
      await save(other.driver, `kept-${content}`, receiptOf(key, content, { object: 'doc', id: 'kept', action: 'create' }));
      net.writes = undefined;
      expect(await lost).toMatchObject(expected);
    }
    expect(await docs()).toEqual(['kept-one', 'kept-two']);
  });

  it('nobody answers: the outcome is unknown, and never "not stored"', async () => {
    const { driver, net } = await start();
    net.commit = 'answer lost';
    net.writes = 'never sent';
    const unit = await driver.beginShortTransaction();
    await driver.create('doc', { id: 'a', title: 'a' }, inUnit(unit));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const answer = refusal(driver.commit(unit));
    await vi.advanceTimersByTimeAsync(16_000);
    expect(await answer).toMatchObject({ code: 'ERR_TRANSACTION_OUTCOME_UNKNOWN', status: 500 });
    expect(await refusal(driver.rollback(unit))).toMatchObject({ code: 'ERR_TRANSACTION_OUTCOME_UNKNOWN' });
  });
});

describe('[#44543] what the receipt says', () => {
  it('a row that is not there says nothing: neither stored nor not stored', () => {
    expect(() => new WriteReceipt().read([[], []])).toThrow(/no row/);
    expect(new WriteReceipt().read([[], [{ state: 'void' }]])).toEqual({ kind: 'not-stored' });
  });

  it('a COMMIT that is confirmed after the receipt said "not stored" is logged', async () => {
    const server = await start();
    server.net.commit = 'confirmed much later';
    expect(await refusal(saveUntilCap(server, 'a'))).toMatchObject({ code: 'ERR_TRANSACTION_ENDED' });
    expect(logged.join('\n')).not.toContain('committed after all');
    server.net.confirm();
    await vi.waitFor(() => expect(logged.join('\n')).toContain('committed after all'));
  });
});

describe('[#44543] a save under its caller\'s key', () => {
  const record = { object: 'doc', id: 'a', action: 'create' };

  it('is stored once, and the second one is answered with the records of the first', async () => {
    const { driver, inside } = await start();
    await save(driver, 'a', receiptOf('k', 'one', record));
    expect(inside).toHaveLength(3);
    const again = await refusal(save(driver, 'never', receiptOf('k', 'one')));
    expect(again).toBeInstanceOf(SaveAlreadyStoredError);
    expect(again).toMatchObject({ storedSaveRecords: [record] });
    expect(await docs()).toEqual(['a']);
    expect(await receipts()).toEqual([{ id: 'k', state: 'done', fingerprint: 'one', records: [record] }]);
  });

  it('two at the same time: one is stored, and the other is answered with its records', async () => {
    const { driver } = await start();
    const answers = await Promise.allSettled([
      save(driver, 'a', receiptOf('k', 'one', record)),
      save(driver, 'b', receiptOf('k', 'one', { ...record, id: 'b' })),
    ]);
    expect(answers[0]).toMatchObject({ status: 'fulfilled' });
    expect(answers[1]).toMatchObject({ reason: { storedSaveRecords: [record] } });
    expect(await docs()).toEqual(['a']);
  });

  it('with other content: 422, and nothing is written', async () => {
    const { driver } = await start();
    await save(driver, 'a', receiptOf('k', 'one', record));
    expect(await refusal(save(driver, 'b', receiptOf('k', 'two')))).toMatchObject({ code: 'ERR_IDEMPOTENCY_KEY_REUSED', status: 422 });
    expect(await docs()).toEqual(['a']);
    expect(await receipts()).toEqual([{ id: 'k', state: 'done', fingerprint: 'one', records: [record] }]);
  });

  it('that failed leaves the key free', async () => {
    const { driver } = await start();
    await save(driver, 'a');
    await expect(save(driver, 'a', receiptOf('k', 'one'))).rejects.toThrow(/UNIQUE/);
    await save(driver, 'b', receiptOf('k', 'two'));
    expect(await docs()).toEqual(['a', 'b']);
  });
});

describe('[#44543] the table of the receipts', () => {
  const offers = (driver: TursoDriver) => driverSupportsShortTransactions(driver as never);

  it('is missing: no short transactions, and one error a while later', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { driver } = await start([DOC]);
    expect(offers(driver)).toBe(false);
    expect(logged).toEqual([]);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain(WRITE_RECEIPT_TABLE);
  });

  it('is found missing only at the first save, when it could not be looked for before: the save is refused', async () => {
    const { driver, inside } = await start([DOC], true);
    expect(offers(driver)).toBe(true);
    expect(await refusal(driver.beginShortTransaction())).toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
    expect(offers(driver)).toBe(false);
    expect(inside).toEqual([]);
  });

  it('is made by the schema sync of a database that is older than it', async () => {
    await start([DOC]);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { driver } = await start([]);
    expect(offers(driver)).toBe(false);
    await driver.syncSchemasBatch([DOC, RECEIPT].map((schema) => ({ object: schema.name, schema })));
    expect(offers(driver)).toBe(true);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(logged).toEqual([]);
  });

  it('is found on a start that makes no tables', async () => {
    await start();
    expect(offers((await start([])).driver)).toBe(true);
  });
});

describe('[#45232] what the host is told about each short transaction', () => {
  const outcomes = () => readings.map((reading) => reading.outcome);

  it('one that is stored: how long it waited for another one, and how long it held the lock', async () => {
    const { driver } = await start();
    const take = RemoteUnitPlaces.prototype.take;
    let inLine = () => {};
    const line = vi.spyOn(RemoteUnitPlaces.prototype, 'take').mockImplementation(function (this: RemoteUnitPlaces) {
      inLine();
      return take.call(this);
    });
    holdClock();
    const first = await driver.beginShortTransaction();
    await driver.create('doc', { id: 'a', title: 'a' }, inUnit(first));
    pass(10);
    const second = await driver.beginShortTransaction();
    const waits = new Promise<void>((resolve) => { inLine = resolve; });
    const created = driver.create('doc', { id: 'b', title: 'b' }, inUnit(second));
    await waits;
    line.mockRestore();
    pass(150);
    await driver.commit(first);
    await created;
    pass(40);
    await driver.commit(second);
    expect(readings).toEqual([
      { outcome: 'committed', requests: 2, waitedMs: 0, heldMs: 160 },
      { outcome: 'committed', requests: 2, waitedMs: 150, heldMs: 40 },
    ]);
  });

  it('one that ended before its caller was done, by its reason; one that was given up, as rolled back', async () => {
    const { driver } = await start();
    holdClock(true);
    const slow = await driver.beginShortTransaction({ maxHoldMs: 50 });
    await driver.create('doc', { id: 'a', title: 'a' }, inUnit(slow));
    await vi.advanceTimersByTimeAsync(50);
    expect(outcomes()).toEqual(['cap']);
    await save(driver, 'b');
    await expect(save(driver, 'b')).rejects.toThrow(/UNIQUE/);
    expect(outcomes()).toEqual(['cap', 'committed', 'rolled-back']);
  });

  it('one whose COMMIT was not answered: once, when the receipt has said what became of it', async () => {
    const { driver, net } = await start();
    net.commit = 'answer lost';
    await save(driver, 'a');
    net.commit = 'never sent';
    await refusal(save(driver, 'b'));
    expect(outcomes()).toEqual(['committed', 'rolled-back']);
  });

  it('nothing about one that sent nothing', async () => {
    const { driver } = await start();
    await driver.commit(await driver.beginShortTransaction());
    await driver.rollback(await driver.beginShortTransaction());
    expect(readings).toEqual([]);
  });

  it('the time a lost answer to COMMIT was looked for is not time it held the lock', async () => {
    const { driver, net } = await start();
    net.commit = 'answer lost';
    const read = WriteReceipt.prototype.read;
    const slow = vi.spyOn(WriteReceipt.prototype, 'read').mockImplementation(function (this: WriteReceipt, ...answer) {
      pass(200);
      return read.apply(this, answer);
    });
    holdClock();
    const unit = await driver.beginShortTransaction();
    await driver.create('doc', { id: 'a', title: 'a' }, inUnit(unit));
    pass(30);
    await driver.commit(unit);
    expect(slow).toHaveBeenCalled();
    slow.mockRestore();
    expect(readings).toMatchObject([{ outcome: 'committed', heldMs: 30 }]);
  });

  it.each<[string, () => void]>([
    ['throws', () => { throw new Error('the log is full'); }],
    ['rejects', async () => { throw new Error('the log is full'); }],
  ])('a callback that %s is logged, and the save is stored', async (_how, callback) => {
    const { driver } = await start();
    told = callback;
    await save(driver, 'a');
    expect(await docs()).toEqual(['a']);
    expect(logged.join('\n')).toContain('the log is full');
  });
});
