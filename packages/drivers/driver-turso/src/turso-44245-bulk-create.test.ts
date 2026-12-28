// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44245] `bulkCreate` on the remote face is ONE request, and all of the
 * batch or none of it.
 *
 * It used to send one request per row, so a batch cost its caller one trip per
 * row, and a refusal part-way left the rows before it stored. What a caller is
 * answered is unchanged: the stored rows in the order given, each with its
 * record number, and the error the refused row's own INSERT gives.
 *
 * Requests are counted on the client, never timed. The cases run over the
 * in-process SQLite double, and once more over a real libSQL server when
 * `OS_TEST_SQLD_BIN` names one (`turso-remote-relax-not-null-sqld.test.ts` says
 * where to get it; CI has none).
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createClient, type Client, type InStatement } from '@libsql/client';
import { asLibsqlClient, makeLibsqlSqliteStub } from './libsql-sqlite-stub.testkit.js';
import { TursoDriver } from './turso-driver.js';

const SQLD = process.env.OS_TEST_SQLD_BIN;
type Row = Record<string, any>;

const OBJECTS = [
  {
    name: 'crm_case',
    fields: {
      organization_id: { type: 'string' },
      case_number: { type: 'autonumber', format: 'CASE-{00000}', unique: true },
      title: { type: 'string' },
    },
  },
  {
    name: 'crm_line',
    fields: {
      sku: { type: 'string', unique: true },
      qty: { type: 'number' },
      stage: { type: 'string' },
      paid: { type: 'boolean' },
      extra: { type: 'json' },
      note: { type: 'string', storage: { notNull: true }, defaultValue: 'none' },
    },
  },
];

const closing: Array<() => unknown> = [];
afterEach(async () => {
  while (closing.length) await closing.pop()!();
});

/** The driver over `client`, with the requests it sends written down by what each one carries. */
async function driverOver(client: Client) {
  const sent: string[][] = [];
  const texts = (statements: InStatement[]) => statements.map((s) => (typeof s === 'string' ? s : (s as { sql: string }).sql));
  const counted = new Proxy(client, {
    get(target, key) {
      const member = Reflect.get(target, key) as unknown;
      if (typeof member !== 'function') return member;
      if (key === 'execute') return (s: InStatement) => { sent.push(texts([s])); return target.execute(s); };
      if (key === 'batch') return (s: InStatement[], mode: 'write') => { sent.push(texts(s)); return target.batch(s, mode); };
      return member.bind(target);
    },
  });
  const driver = new TursoDriver({ url: 'libsql://example.turso.io', client: counted });
  await driver.connect();
  await driver.initObjects(OBJECTS as never);
  sent.length = 0;
  closing.push(() => driver.disconnect());
  /** The requests that write to `table`, since the last call. */
  const writesTo = (table: string) => {
    const writes = sent.filter((request) => request.some((sql) => sql.startsWith(`INSERT INTO "${table}"`)));
    sent.length = 0;
    return writes;
  };
  const stored = async (table: string): Promise<Row[]> =>
    (await client.execute(`SELECT * FROM "${table}" ORDER BY rowid`)).rows as unknown as Row[];
  return { driver, client, sent, writesTo, stored };
}

const cases = (freshClient: () => Client) => {
  it('one request for the batch, and the rows come back whole, in the order given', async () => {
    const { driver, sent, stored } = await driverOver(freshClient());
    const rows = await driver.bulkCreate('crm_line', [
      { id: 'c', sku: 'S3', qty: 3, stage: 'new', paid: true, extra: { a: [1] }, note: 'x' },
      { id: 'a', sku: 'S1', qty: 1.5, stage: 'new', paid: false, extra: null, note: 'y' },
      { sku: 'S2', note: 'z' },
    ]);
    expect(sent).toHaveLength(1);
    expect(rows.map((r) => [r.id, r.sku, r.qty, r.paid, r.extra, r.note])).toEqual([
      ['c', 'S3', 3, true, { a: [1] }, 'x'],
      ['a', 'S1', 1.5, false, null, 'y'],
      [expect.stringMatching(/^.{16}$/), 'S2', null, null, null, 'z'],
    ]);
    expect((await stored('crm_line')).map((r) => r.id)).toEqual(rows.map((r) => r.id));
  });

  it('a column one row leaves out keeps its database default, also beside a row that writes it', async () => {
    const { driver } = await driverOver(freshClient());
    const alone = await driver.create('crm_line', { sku: 'S0' });
    const rows = await driver.bulkCreate('crm_line', [{ sku: 'S1', note: 'x' }, { sku: 'S2' }]);
    expect(rows.map((r) => r.note)).toEqual(['x', alone.note]);
  });

  it('an empty batch sends nothing', async () => {
    const { driver, sent } = await driverOver(freshClient());
    expect(await driver.bulkCreate('crm_line', [])).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('a row the database refuses part-way leaves nothing, with the error its own INSERT gives', async () => {
    const { driver, stored } = await driverOver(freshClient());
    await driver.create('crm_line', { id: 'kept', sku: 'S2', note: 'x' });
    const shape = (e: Error & { code?: string }) => [e.name, e.message, e.code];
    const refused = (write: Promise<unknown>) => write.then(() => { throw new Error('was not refused'); }, shape);
    const alone = await refused(driver.create('crm_line', { id: 'l2', sku: 'S2', note: 'x' }));
    const batch = await refused(driver.bulkCreate('crm_line', [
      { id: 'l1', sku: 'S1', note: 'x' }, { id: 'l2', sku: 'S2', note: 'x' }, { id: 'l3', sku: 'S3', note: 'x' },
    ]));
    expect(batch).toEqual(alone);
    expect((await stored('crm_line')).map((r) => r.id)).toEqual(['kept']);
  });

  it('a row the driver refuses still refuses the batch before anything is sent', async () => {
    const { driver, sent } = await driverOver(freshClient());
    await expect(driver.bulkCreate('crm_line', [{ sku: 'S1' }, { sku: 'S2', paid: 'perhaps' }])).rejects.toThrow(/boolean/i);
    expect(sent).toEqual([]);
  });

  it('record numbers are issued in the order of the rows, per organization, and a number in the batch is kept', async () => {
    const { driver, writesTo } = await driverOver(freshClient());
    const rows = await driver.bulkCreate('crm_case', [
      { organization_id: 'orgA', title: '1' },
      { organization_id: 'orgA', title: '2', case_number: 'CASE-00700' },
      { organization_id: 'orgA', title: '3' },
    ]);
    expect(rows.map((r) => [r.title, r.case_number])).toEqual([['1', 'CASE-00001'], ['2', 'CASE-00700'], ['3', 'CASE-00002']]);
    expect(writesTo('crm_case')).toHaveLength(1);
  });

  it('an import that brings some of its numbers: an empty slot is numbered past them, on a new counter and on one that runs into them', async () => {
    const { driver, writesTo } = await driverOver(freshClient());
    const numbered = (n: number) => ({ organization_id: 'orgA', title: 'import', case_number: `CASE-${String(n).padStart(5, '0')}` });
    const empty = { organization_id: 'orgA', title: 'new' };
    const cold = await driver.bulkCreate('crm_case', [1, 2, 3, 4, 5, 6].map(numbered).concat(empty as never, { ...empty, organization_id: 'orgB' } as never));
    expect(cold.slice(6).map((r) => r.case_number)).toEqual(['CASE-00007', 'CASE-00001']);
    expect(writesTo('crm_case')).toHaveLength(1);
    // The counter stands at 7. The batch brings 8 to 14 and leaves one empty.
    const warm = await driver.bulkCreate('crm_case', [8, 9, 10, 11, 12, 13, 14].map(numbered).concat(empty as never));
    expect(warm[7]!.case_number).toBe('CASE-00015');
    expect(writesTo('crm_case')).toHaveLength(2);
  });

  it('and inside a transaction, where a taken number is looked up before the write and not after a refusal', async () => {
    const { driver, writesTo } = await driverOver(freshClient());
    await driver.create('crm_case', { title: 'first' }, { tenantId: 'org_a' });
    writesTo('crm_case');
    // The seam a transaction handle is answered on (#44244), handing back the
    // one transport there is: what is read here is when the numbers are judged.
    const seam = driver as unknown as { remoteTransport: unknown; transportFor(): unknown };
    seam.transportFor = () => seam.remoteTransport;
    const rows = await driver.bulkCreate('crm_case', [{ case_number: 'CASE-00002' }, { title: 'empty' }], { transaction: {}, tenantId: 'org_a' } as never);
    expect(rows.map((r) => r.case_number)).toEqual(['CASE-00002', 'CASE-00003']);
    expect(writesTo('crm_case'), 'the batch was sent once').toHaveLength(1);
  });

  it('a stale record number: the counter is moved up, the whole batch is numbered again and stored once', async () => {
    const { driver, client, writesTo, stored } = await driverOver(freshClient());
    await driver.create('crm_case', { organization_id: 'orgA', title: 'first' });
    // Rows 3 to 4 land with their numbers, beside the counter: the first row of
    // the batch draws a free number, the second a taken one.
    for (const n of [3, 4]) {
      await client.execute({ sql: 'INSERT INTO "crm_case" ("id", "organization_id", "case_number") VALUES (?, ?, ?)', args: [`by${n}`, 'orgA', `CASE-0000${n}`] });
    }
    writesTo('crm_case');
    const given = [{ organization_id: 'orgA', title: 'b1' }, { organization_id: 'orgA', title: 'b2' }, { organization_id: 'orgA', title: 'b3' }];
    const rows = await driver.bulkCreate('crm_case', given);
    expect(rows.map((r) => [r.title, r.case_number])).toEqual([['b1', 'CASE-00005'], ['b2', 'CASE-00006'], ['b3', 'CASE-00007']]);
    expect(writesTo('crm_case')).toHaveLength(2);
    expect((await stored('crm_case')).filter((r) => String(r.title).startsWith('b'))).toHaveLength(3);
    expect(given.every((row) => !('case_number' in row) && !('id' in row))).toBe(true);
  });

  it('a duplicate the caller typed is the caller\'s: refused once, nothing stored', async () => {
    const { driver, writesTo, stored } = await driverOver(freshClient());
    await driver.create('crm_case', { organization_id: 'orgA', title: 'first', case_number: 'CASE-00500' });
    writesTo('crm_case');
    await expect(driver.bulkCreate('crm_case', [
      { organization_id: 'orgA', title: 'b1', case_number: 'CASE-00499' }, { organization_id: 'orgA', title: 'b2', case_number: 'CASE-00500' },
    ])).rejects.toThrow(/UNIQUE constraint failed/i);
    expect(writesTo('crm_case')).toHaveLength(1);
    expect(await stored('crm_case')).toHaveLength(1);
  });

  it('500 rows are one request; one more is a second, and a refusal there keeps the first 500', async () => {
    const { driver, sent, stored } = await driverOver(freshClient());
    const lines = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: `l${from + i}`, sku: `S${from + i}`, note: 'x' }));
    await driver.bulkCreate('crm_line', lines(0, 500));
    expect(sent.map((request) => request.length)).toEqual([1000]);
    sent.length = 0;

    const rows = await driver.bulkCreate('crm_line', lines(1000, 1001));
    expect(rows.map((r) => r.id)).toEqual(lines(1000, 1001).map((r) => r.id));
    expect(sent.map((request) => request.length)).toEqual([1000, 1000, 2]);

    await expect(driver.bulkCreate('crm_line', [...lines(3000, 500), ...lines(3500, 1), { id: 'dup', sku: 'S0', note: 'x' }])).rejects.toThrow(/UNIQUE/i);
    const ids = new Set((await stored('crm_line')).map((r) => r.id));
    expect([ids.has('l3000'), ids.has('l3499'), ids.has('l3500')]).toEqual([true, true, false]);
  });

  it('large rows are split by their size: no request carries more than 4 MB of them, and one larger row goes alone', async () => {
    const { driver, client, writesTo } = await driverOver(freshClient());
    const line = (id: string, size: number) => ({ id, sku: id, note: 'x'.repeat(size) });
    const lines = [...Array.from({ length: 7 }, (_, i) => line(`m${i}`, 1_000_000)), line('big', 4_500_000), line('last', 10)];
    const rows = await driver.bulkCreate('crm_line', lines);
    expect(rows.map((r) => [r.id, String(r.note).length])).toEqual(lines.map((l) => [l.id, l.note.length]));
    expect(writesTo('crm_line').map((request) => request.length / 2)).toEqual([4, 3, 1, 1]);
    expect((await client.execute('SELECT "id" FROM "crm_line"')).rows).toHaveLength(9);
  });
};

describe('[#44245] bulkCreate on the remote face', () => {
  cases(() => asLibsqlClient(makeLibsqlSqliteStub()));
});

// Not `describe.skipIf`: CI has no `sqld`, and the cases above have run there.
if (SQLD) {
  describe('[#44245] bulkCreate on the remote face, against a real libSQL server', () => {
    const dirs: string[] = [];
    const servers: ChildProcess[] = [];
    let url = '';
    const freePort = (): Promise<number> =>
      new Promise((done, fail) => {
        const probe = createServer();
        probe.once('error', fail);
        probe.listen(0, '127.0.0.1', () => {
          const { port } = probe.address() as { port: number };
          probe.close(() => done(port));
        });
      });
    beforeAll(async () => {
      const dir = mkdtempSync(join(tmpdir(), 'os-44245-sqld-'));
      dirs.push(dir);
      const port = await freePort();
      url = `http://127.0.0.1:${port}`;
      servers.push(spawn(SQLD, ['--http-listen-addr', `127.0.0.1:${port}`, '--db-path', join(dir, 'sqld')], { stdio: 'ignore' }));
      const probe = createClient({ url });
      for (let i = 0; i < 100; i++) {
        try { await probe.execute('SELECT 1'); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
      }
      probe.close();
    }, 60_000);
    afterEach(async () => {
      const client = createClient({ url });
      await client.batch(['crm_case', 'crm_line', '_objectstack_sequences'].map((t) => `DROP TABLE IF EXISTS "${t}"`), 'write');
      client.close();
    });
    afterAll(() => {
      for (const server of servers) server.kill();
      for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
    });
    cases(() => createClient({ url }));
  });
}
