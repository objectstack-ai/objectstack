// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #37496 — on the Turso remote face, the `ADD COLUMN` of a withheld `NOW()`
 * DEFAULT and the backfill of the existing rows (#37413) land together or not
 * at all, on both remote doors.
 *
 * On a populated table the remote face adds a `NOW()` column with no DEFAULT
 * and fills the existing rows with `sqliteNowBackfillSql`, sent in ONE `write`
 * batch (one transaction) with the table's `ADD COLUMN`s: `executeAddColumns`
 * on `syncSchema`, the single Phase-3 batch on `syncSchemasBatch`. If the
 * statements were sent apart, a fill that fails after the column exists would
 * leave it added with NULL rows that no later sync refills (it finds the
 * column present and sends no backfill).
 *
 * The failure is injected with a real SQLite `BEFORE UPDATE` trigger that
 * aborts, created through a separate libSQL client after the rows exist.
 * Pinned, per door:
 *
 * 1. The sync refuses, and the column is ABSENT afterwards (rolled back).
 * 2. With the trigger gone, the next sync adds the column and fills every row.
 *
 * Splitting the batch turns step 1 red (the column survives the failed fill)
 * and step 2 red (the re-sync finds it present and fills nothing).
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { TursoDriver } from './turso-driver.js';

const scratch = mkdtempSync(join(tmpdir(), 'turso-remote-37496-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
let seq = 0;
const nextFile = () => join(scratch, `db-${++seq}.db`);

const open: Array<{ driver: TursoDriver | null; client: Client }> = [];
afterEach(async () => {
  while (open.length) {
    const { driver, client } = open.pop()!;
    await driver?.disconnect().catch(() => {});
    client.close();
  }
});

const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const T = 'atomic_now_r';
const V1 = { name: T, fields: { keep: { type: 'text' } } };
const V2 = { name: T, fields: { keep: { type: 'text' }, added: { type: 'datetime', defaultValue: 'NOW()' } } };

type Door = 'syncSchema' | 'syncSchemasBatch';
const SYNC: Record<Door, (d: TursoDriver, o: typeof V2) => Promise<void>> = {
  syncSchema: (d, o) => d.syncSchema(o.name, o),
  syncSchemasBatch: (d, o) => d.syncSchemasBatch([{ object: o.name, schema: o }]),
};

/** A remote face over `file`, through a real libSQL `file:` client. */
async function remoteOver(file: string): Promise<TursoDriver> {
  const client = createClient({ url: `file:${file}` });
  const driver = new TursoDriver({ url: 'libsql://atomic-now.example.turso.io', client });
  open.push({ driver, client });
  await driver.connect();
  expect(driver.transportMode).toBe('remote');
  return driver;
}

/** A side connection to `file`, for the trigger and the reads. */
function side(file: string): Client {
  const client = createClient({ url: `file:${file}` });
  open.push({ driver: null, client });
  return client;
}

async function columns(c: Client): Promise<string[]> {
  return (await c.execute(`PRAGMA table_info("${T}")`)).rows.map((r) => String(r.name));
}

describe('a failing NOW() backfill rolls its ADD COLUMN back on the remote face (#37496)', () => {
  it.each<Door>(['syncSchema', 'syncSchemasBatch'])('synced through %s', async (door) => {
    const file = nextFile();
    const remote = await remoteOver(file);
    const c = side(file);
    await remote.syncSchema(T, V1);
    await remote.create(T, { id: 'r1', keep: 'x' });
    await remote.create(T, { id: 'r2', keep: 'y' });

    await c.execute(`CREATE TRIGGER "refuse_fill" BEFORE UPDATE ON "${T}" BEGIN SELECT RAISE(ABORT, 'injected fill failure'); END`);
    await expect(SYNC[door](remote, V2)).rejects.toThrow(/injected fill failure/);
    expect(await columns(c), 'the ADD COLUMN was rolled back with the fill').not.toContain('added');

    await c.execute('DROP TRIGGER "refuse_fill"');
    await SYNC[door](remote, V2);
    expect(await columns(c)).toContain('added');
    const rows = (await c.execute(`SELECT "added" FROM "${T}"`)).rows;
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(String(r.added)).toMatch(DATETIME);
  });
});
