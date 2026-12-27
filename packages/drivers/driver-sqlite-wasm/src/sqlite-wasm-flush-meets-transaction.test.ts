// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { SqliteWasmDriver } from './index.js';

/**
 * #46217: under `persist: 'on-write'` a save queues a write of the file. When
 * that queued step ran while a transaction was open, it was skipped and nothing
 * remembered it. A transaction that wrote nothing itself then left the save in
 * memory only, until the next save or a clean stop; a killed process lost it.
 *
 * Every case reads the FILE, through a second SQLite, while the driver is still
 * connected: `disconnect()` writes the file too, so a read after it proves
 * nothing here.
 */
describe('a queued file write that meets an open transaction (#46217)', () => {
  const dirs: string[] = [];
  const drivers: SqliteWasmDriver[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(drivers.splice(0).map((d) => d.disconnect().catch(() => {})));
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function namesInFile(file: string): string[] {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      return db.prepare('SELECT name FROM acct ORDER BY id').all().map((r) => String(r.name));
    } finally {
      db.close();
    }
  }

  /**
   * A driver whose file holds row `one`, with row `two` saved in memory and its
   * file write queued behind a write that is held at `atomicWriteFile`.
   * `release()` lets the held write finish, so the queued step runs next.
   */
  async function saveQueuedBehindAHeldWrite() {
    const dir = mkdtempSync(join(tmpdir(), 'wasm-flush-tx-'));
    dirs.push(dir);
    const file = join(dir, 'test.db');
    const driver = new SqliteWasmDriver({ filename: file, persist: 'on-write' });
    drivers.push(driver);
    await driver.initObjects([{ name: 'acct', fields: { name: { type: 'string', unique: true } } }]);
    const knex = (driver as any).knex;
    await (driver as any).flush();

    const conn = await knex.client.acquireConnection();
    await knex.client.releaseConnection(conn);

    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const writeFile = conn.atomicWriteFile.bind(conn);
    const write = vi.spyOn(conn, 'atomicWriteFile').mockImplementationOnce(async (data: unknown) => {
      await held;
      await writeFile(data);
    });

    // Every export must find no transaction open: sql.js's `export()` reopens
    // the database, which would roll the transaction back.
    const exportsInTransaction: boolean[] = [];
    const exportDb = conn.raw.export.bind(conn.raw);
    vi.spyOn(conn.raw, 'export').mockImplementation(() => {
      exportsInTransaction.push(conn.inTransaction);
      return exportDb();
    });

    await knex('acct').insert({ id: '1', name: 'one' });
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    await knex('acct').insert({ id: '2', name: 'two' });

    /** Let the held write land, then give the queued step its turn. */
    const runQueuedStep = async (): Promise<void> => {
      const chain = conn.flushChain;
      release();
      await chain;
    };
    return { file, knex, runQueuedStep, exportsInTransaction };
  }

  async function expectBothInFile(
    s: Awaited<ReturnType<typeof saveQueuedBehindAHeldWrite>>,
  ): Promise<void> {
    await vi.waitFor(() => expect(namesInFile(s.file)).toEqual(['one', 'two']), { timeout: 2000 });
    expect(s.exportsInTransaction.length).toBeGreaterThan(0);
    expect(s.exportsInTransaction).not.toContain(true);
  }

  it('reaches the file once a transaction that wrote nothing commits', async () => {
    const s = await saveQueuedBehindAHeldWrite();
    await s.knex.transaction(async (trx: any) => {
      await trx('acct').select();
      await s.runQueuedStep();
      // The step ran and held back: the file still lacks the second save.
      expect(namesInFile(s.file)).toEqual(['one']);
      await trx('acct').select();
    });
    await expectBothInFile(s);
  });

  it('reaches the file once a transaction that wrote nothing is rolled back', async () => {
    const s = await saveQueuedBehindAHeldWrite();
    const trx = await s.knex.transaction();
    await trx('acct').select();
    await s.runQueuedStep();
    expect(namesInFile(s.file)).toEqual(['one']);
    await trx.rollback();
    await expectBothInFile(s);
  });

  it('reaches the file once a transaction ends because its body threw', async () => {
    const s = await saveQueuedBehindAHeldWrite();
    await expect(
      s.knex.transaction(async (trx: any) => {
        await trx('acct').select();
        await s.runQueuedStep();
        throw new Error('body failed');
      }),
    ).rejects.toThrow('body failed');
    await expectBothInFile(s);
  });

  it('reaches the file when SQLite itself ended the transaction on an error', async () => {
    const s = await saveQueuedBehindAHeldWrite();
    // `OR ROLLBACK` ends the transaction inside SQLite, so the ROLLBACK that
    // Knex sends afterwards fails with "no transaction is active".
    await expect(
      s.knex.transaction(async (trx: any) => {
        await trx('acct').select();
        await s.runQueuedStep();
        await trx.raw("INSERT OR ROLLBACK INTO acct (id, name) VALUES ('3', 'one')");
      }),
    ).rejects.toThrow(/no transaction is active/);
    await expectBothInFile(s);

    // The connection must not go on believing a transaction is open.
    await s.knex('acct').insert({ id: '4', name: 'four' });
    await vi.waitFor(() => expect(namesInFile(s.file)).toEqual(['one', 'two', 'four']), { timeout: 2000 });
  });
});
