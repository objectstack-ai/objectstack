// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #37496 — the `ADD COLUMN` of a withheld `NOW()` DEFAULT and the backfill of
 * the existing rows (#37413) land together or not at all, on both local doors.
 *
 * On a populated SQLite table the sync adds a `NOW()` column nullable with no
 * DEFAULT and fills the existing rows in one `UPDATE`
 * (`sqliteNowBackfillSql`). Both run inside ONE `knex.transaction`
 * (`addColumnsThenBackfill`). Without it, a fill that fails after the column
 * exists leaves it added with NULL rows: the next sync finds the column
 * present, sends no backfill, and a nullable column reports no drift — the
 * rows stay NULL for good.
 *
 * The failure is injected with a real SQLite `BEFORE UPDATE` trigger that
 * aborts, created after the rows exist (an insert never fires it). Pinned, on
 * the managed door (`syncSchema`) and the shard door (`initObjects` of a
 * rotation-declared object):
 *
 * 1. The sync refuses, and the column is ABSENT afterwards (rolled back).
 * 2. With the trigger gone, the next sync adds the column and fills every row.
 *
 * Removing the transaction turns step 1 red (the column survives the failed
 * fill) and step 2 red (the re-sync finds it present and fills nothing).
 */

import { afterEach, describe, expect, it } from 'vitest';
import { SqlDriver } from './sql-driver.js';

const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ADDED = { added: { type: 'datetime', defaultValue: 'NOW()' } };

let driver: SqlDriver | null = null;
afterEach(async () => {
  await driver?.disconnect().catch(() => {});
  driver = null;
});

async function open(): Promise<SqlDriver> {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
  await driver.connect();
  return driver;
}

async function columns(d: SqlDriver, table: string): Promise<string[]> {
  const rows: Array<{ name: string }> = await d.getKnex().raw(`PRAGMA table_info("${table}")`);
  return rows.map((r) => r.name);
}

/** Every UPDATE on `table` aborts until {@link allowUpdates}. */
async function refuseUpdates(d: SqlDriver, table: string): Promise<void> {
  await d.getKnex().raw(`CREATE TRIGGER "refuse_fill" BEFORE UPDATE ON "${table}" BEGIN SELECT RAISE(ABORT, 'injected fill failure'); END`);
}

async function allowUpdates(d: SqlDriver): Promise<void> {
  await d.getKnex().raw('DROP TRIGGER "refuse_fill"');
}

async function expectAddedAndFilled(d: SqlDriver, table: string, rowCount: number): Promise<void> {
  expect(await columns(d, table)).toContain('added');
  const rows = (await d.getKnex()(table).select('added')) as Array<{ added: unknown }>;
  expect(rows).toHaveLength(rowCount);
  for (const r of rows) expect(String(r.added)).toMatch(DATETIME);
}

describe('a failing NOW() backfill rolls its ADD COLUMN back (#37496)', () => {
  it('the managed door (syncSchema)', async () => {
    const T = 'atomic_now_t';
    const V1 = { name: T, fields: { plain: { type: 'text' } } };
    const V2 = { name: T, fields: { plain: { type: 'text' }, ...ADDED } };
    const d = await open();
    await d.syncSchema(T, V1);
    await d.create(T, { id: 'r1', plain: 'x' });
    await d.create(T, { id: 'r2', plain: 'y' });

    await refuseUpdates(d, T);
    await expect(d.syncSchema(T, V2)).rejects.toThrow(/injected fill failure/);
    expect(await columns(d, T), 'the ADD COLUMN was rolled back with the fill').not.toContain('added');

    await allowUpdates(d);
    await d.syncSchema(T, V2);
    await expectAddedAndFilled(d, T, 2);
  });

  it('the shard door (initObjects of a rotation-declared object)', async () => {
    const ROTATED = (fields: Record<string, unknown>) => ({
      name: 'rot_atomic',
      fields: { payload: { type: 'text' }, ...fields },
      lifecycle: { class: 'telemetry', storage: { strategy: 'rotation', shards: 3, unit: 'day' } },
    });
    const d = await open();
    await d.initObjects([ROTATED({})]);
    const shard = `rot_atomic__r${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
    await d.create('rot_atomic', { id: 's1', payload: 'x' }, { bypassTenantAudit: true });

    await refuseUpdates(d, shard);
    await expect(d.initObjects([ROTATED(ADDED)])).rejects.toThrow(/injected fill failure/);
    expect(await columns(d, shard), 'the ADD COLUMN was rolled back with the fill').not.toContain('added');

    await allowUpdates(d);
    await d.initObjects([ROTATED(ADDED)]);
    await expectAddedAndFilled(d, shard, 1);
  });
});
