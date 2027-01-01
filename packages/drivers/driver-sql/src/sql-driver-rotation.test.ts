// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0057 P2 — physical table rotation for high-frequency telemetry.
 *
 * Rotation-declared objects are time-sharded: writes land in the current
 * shard (`<table>__r<key>`), reads go through a UNION ALL view under the base
 * name, and expiry DROPs shards past the `shards × unit` window (O(1)
 * reclaim). These tests drive the full shard lifecycle on SQLite.
 *
 * Every test boots through `initObjects` first — that's what registers the
 * per-field read/filter bookkeeping (datetime coercion etc.) the shards
 * alias; `rotateShards` alone is the sweep-time entry point, not a boot path.
 * The pinned clock T0 is far in the future so real-`Date.now()` boot shards
 * are deterministically outside the test window.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SqlDriver } from './index.js';

const DAY_MS = 86_400_000;
const T0 = Date.parse('2036-08-01T12:00:00.000Z');

const ROTATED_OBJECT = {
  name: 'rot_event',
  fields: {
    payload: { type: 'text' },
    created_at: { type: 'datetime' },
  },
  lifecycle: {
    class: 'telemetry',
    storage: { strategy: 'rotation', shards: 3, unit: 'day' },
  },
};

async function tableNames(driver: SqlDriver): Promise<Record<string, string>> {
  const rows = (await driver.execute(
    "SELECT name, type FROM sqlite_master WHERE name LIKE 'rot_event%' AND name NOT LIKE '%autoindex%'",
  )) as Array<{ name: string; type: string }>;
  return Object.fromEntries(rows.map((r) => [r.name, r.type]));
}

describe('SqlDriver rotation (ADR-0057 P2)', () => {
  let driver: SqlDriver;

  beforeEach(async () => {
    driver = new SqlDriver({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    });
  });

  afterEach(async () => {
    await driver.disconnect();
  });

  it('initObjects shards a rotation-declared object: writes hit the current shard, reads the view', async () => {
    // Boot path — initObjects rotates on the REAL clock, so derive the
    // expected shard key from Date.now() rather than pinning one.
    await driver.initObjects([ROTATED_OBJECT]);
    const todayKey = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const currentShard = `rot_event__r${todayKey}`;

    const names = await tableNames(driver);
    expect(names['rot_event']).toBe('view');
    expect(names[currentShard]).toBe('table');

    await driver.create('rot_event', { id: 'a', payload: 'x' }, { bypassTenantAudit: true });

    // The row is physically in the shard and visible through the view.
    const inShard = (await driver.execute(`SELECT id FROM "${currentShard}"`)) as any[];
    expect(inShard.map((r) => r.id)).toEqual(['a']);
    expect(await driver.count('rot_event', {})).toBe(1);
    const found = await driver.findOne('rot_event', { where: { id: 'a' } });
    expect(found?.payload).toBe('x');
  });

  it('rotating across days creates new shards, unions all live rows, and DROPs shards past the window', async () => {
    await driver.initObjects([ROTATED_OBJECT]);
    await driver.rotateShards(ROTATED_OBJECT, T0); // drops the empty boot shard (outside the T0 window)
    await driver.create('rot_event', { id: 'd0', payload: 'day0', created_at: new Date(T0) }, { bypassTenantAudit: true });

    // Day 1: new shard becomes the write target; day-0 row still readable.
    const day1 = await driver.rotateShards(ROTATED_OBJECT, T0 + 1 * DAY_MS);
    expect(day1.current).toBe('rot_event__r20360802');
    expect(day1.dropped).toEqual([]);
    await driver.create('rot_event', { id: 'd1', payload: 'day1', created_at: new Date(T0 + DAY_MS) }, { bypassTenantAudit: true });
    expect(await driver.count('rot_event', {})).toBe(2);

    // Day 3 (shards=3, window = [day1 .. day3]): the day-0 shard falls out —
    // one O(1) DROP, its rows gone from the view, newer rows intact.
    const day3 = await driver.rotateShards(ROTATED_OBJECT, T0 + 3 * DAY_MS);
    expect(day3.dropped).toEqual(['rot_event__r20360801']);
    expect(day3.shards).toEqual(['rot_event__r20360804', 'rot_event__r20360802']);

    const names = await tableNames(driver);
    expect(names['rot_event__r20360801']).toBeUndefined();
    const remaining = await driver.find('rot_event', {});
    expect(remaining.map((r: any) => r.id).sort()).toEqual(['d1']);
  });

  it('adopts a legacy pre-rotation table as the first shard (no data loss)', async () => {
    // Boot WITHOUT rotation: plain table with history.
    const legacyDef = { name: 'rot_event', fields: ROTATED_OBJECT.fields };
    await driver.initObjects([legacyDef]);
    await driver.create('rot_event', { id: 'legacy', payload: 'old-world', created_at: new Date(T0 - 5 * DAY_MS) }, { bypassTenantAudit: true });

    // Upgrade: same object now declares rotation.
    const res = await driver.rotateShards(ROTATED_OBJECT, T0);
    expect(res.current).toBe('rot_event__r20360801');

    const names = await tableNames(driver);
    expect(names['rot_event']).toBe('view');
    const rows = await driver.find('rot_event', {});
    expect(rows.map((r: any) => r.id)).toEqual(['legacy']);
  });

  it('by-id update/delete and bulk deleteMany fan out across shards', async () => {
    await driver.initObjects([ROTATED_OBJECT]);
    await driver.rotateShards(ROTATED_OBJECT, T0);
    await driver.create('rot_event', { id: 'old', payload: 'p0', created_at: new Date(T0) }, { bypassTenantAudit: true });
    await driver.rotateShards(ROTATED_OBJECT, T0 + DAY_MS);
    await driver.create('rot_event', { id: 'new', payload: 'p1', created_at: new Date(T0 + DAY_MS) }, { bypassTenantAudit: true });

    // Update a row living in the OLDER shard (not the write target).
    const updated = await driver.update('rot_event', 'old', { payload: 'patched' }, { bypassTenantAudit: true });
    expect(updated?.payload).toBe('patched');

    // Delete by id probes shards until the hit.
    expect(await driver.delete('rot_event', 'old', { bypassTenantAudit: true })).toBe(true);
    expect(await driver.delete('rot_event', 'old', { bypassTenantAudit: true })).toBe(false);

    // deleteMany with a temporal cutoff spans every live shard (the Reaper's
    // retention trim on a rotated object).
    await driver.create('rot_event', { id: 'old2', payload: 'p2', created_at: new Date(T0 - 10 * DAY_MS) }, { bypassTenantAudit: true });
    const deleted = await driver.deleteMany(
      'rot_event',
      { where: { created_at: { $lt: new Date(T0).toISOString() } } },
      { bypassTenantAudit: true },
    );
    expect(deleted).toBe(1);
    const rest = await driver.find('rot_event', {});
    expect(rest.map((r: any) => r.id)).toEqual(['new']);
  });

  it('⭐ schema sync drops no shard: a restored shard past the window stays, in the view, until rotateShards expires it', async () => {
    // A boot syncs its schema before it is judged (the organization-ownership
    // guard refuses after the engine's sync), so a sync that dropped expired
    // shards took a restored one with the boot that refused to serve it.
    // Expiry is the Rotator's: the lifecycle sweep's `rotateShards`.
    const restoredKey = new Date(Date.now() - 20 * DAY_MS).toISOString().slice(0, 10).replace(/-/g, '');
    const restored = `rot_event__r${restoredKey}`;
    await driver.execute(`CREATE TABLE "${restored}" (id varchar(255) PRIMARY KEY, created_at varchar(255), updated_at varchar(255), payload text)`);
    await driver.execute(`INSERT INTO "${restored}" (id, payload) VALUES ('r1', 'restored'), ('r2', 'restored')`);

    await driver.initObjects([ROTATED_OBJECT]);
    const names = await tableNames(driver);
    expect(names[restored]).toBe('table');
    expect(await driver.count('rot_event', {})).toBe(2);
    // Its columns are synced with the rest, so the UNION stays uniform.
    expect(Object.keys(await (driver as any).knex(restored).columnInfo())).toEqual(
      expect.arrayContaining(['id', 'payload', 'created_at']),
    );

    const swept = await driver.rotateShards(ROTATED_OBJECT);
    expect(swept.dropped).toEqual([restored]);
    expect((await tableNames(driver))[restored]).toBeUndefined();
    expect(await driver.count('rot_event', {})).toBe(0);
  });

  it('rotateShards is idempotent within the same period', async () => {
    await driver.initObjects([ROTATED_OBJECT]);
    const first = await driver.rotateShards(ROTATED_OBJECT, T0);
    await driver.create('rot_event', { id: 'a', payload: 'x', created_at: new Date(T0) }, { bypassTenantAudit: true });
    const second = await driver.rotateShards(ROTATED_OBJECT, T0 + 3_600_000); // +1h, same day
    expect(second.current).toBe(first.current);
    expect(second.dropped).toEqual([]);
    expect(await driver.count('rot_event', {})).toBe(1);
  });
});

describe('a boot that runs no DDL adopts the shards it finds', () => {
  const OPTS = { bypassTenantAudit: true };
  let dir: string;
  const open = () => new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: join(dir, 'app.db') },
    useNullAsDefault: true,
  });
  /** What `skipSchemaSync` has the engine call, and nothing else. */
  const bootWithoutDdl = async (driver: SqlDriver) => {
    driver.registerObjectMetadata([ROTATED_OBJECT]);
    await driver.adoptRotationShards([ROTATED_OBJECT]);
  };
  const catalog = (driver: SqlDriver) => driver.execute('SELECT name, type, sql FROM sqlite_master ORDER BY name');

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-rotation-adopt-'));
    // The migration, two days in a row, long before the boots below.
    const migrator = open();
    migrator.registerObjectMetadata([ROTATED_OBJECT]);
    const past = Date.parse('2026-08-01T12:00:00.000Z');
    await migrator.rotateShards(ROTATED_OBJECT, past);
    await migrator.create('rot_event', { id: 'd0', payload: 'day0', created_at: new Date(past) }, OPTS);
    await migrator.rotateShards(ROTATED_OBJECT, past + DAY_MS);
    await migrator.create('rot_event', { id: 'd1', payload: 'day1', created_at: new Date(past + DAY_MS) }, OPTS);
    await migrator.disconnect();
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('writes to the newest shard, reaches rows in every shard, and changes no schema', async () => {
    const driver = open();
    try {
      const before = await catalog(driver);
      await bootWithoutDdl(driver);

      await driver.create('rot_event', { id: 'new', payload: 'x' }, OPTS);
      await driver.bulkCreate('rot_event', [{ id: 'b1' }, { id: 'b2' }], OPTS);
      const newest = (await driver.find('rot_event', {})).map((r: any) => r.id).sort();
      expect(newest).toEqual(['b1', 'b2', 'd0', 'd1', 'new']);

      expect((await driver.update('rot_event', 'd0', { payload: 'patched' }, OPTS))?.payload).toBe('patched');
      expect(await driver.delete('rot_event', 'd0', OPTS)).toBe(true);
      expect(await driver.deleteMany('rot_event', {}, OPTS)).toBe(4);

      expect(await catalog(driver)).toEqual(before);
    } finally {
      await driver.disconnect();
    }
  });

  it('a reload keeps the shard the Rotator made current', async () => {
    const driver = open();
    try {
      await bootWithoutDdl(driver);
      const { current } = await driver.rotateShards(ROTATED_OBJECT, T0);
      await bootWithoutDdl(driver);
      await driver.create('rot_event', { id: 'later' }, OPTS);
      expect(await driver.execute(`SELECT id FROM "${current}"`)).toEqual([{ id: 'later' }]);
    } finally {
      await driver.disconnect();
    }
  });

  it('puts no row into a shard the view does not read', async () => {
    const driver = open();
    try {
      await driver.execute('CREATE TABLE "rot_event__r20260803" AS SELECT * FROM "rot_event__r20260802" WHERE 0');
      await bootWithoutDdl(driver);
      await driver.create('rot_event', { id: 'seen' }, OPTS);
      expect((await driver.findOne('rot_event', { where: { id: 'seen' } }))?.id).toBe('seen');
    } finally {
      await driver.disconnect();
    }
  });

  it('leaves a plain table under the base name as the write target', async () => {
    const plain = { ...ROTATED_OBJECT, name: 'rot_plain' };
    const driver = open();
    try {
      await driver.initObjects([{ name: 'rot_plain', fields: plain.fields }]);
      driver.registerObjectMetadata([plain]);
      await driver.adoptRotationShards([plain]);
      await driver.create('rot_plain', { id: 'p' }, OPTS);
      expect(await driver.count('rot_plain', {})).toBe(1);
    } finally {
      await driver.disconnect();
    }
  });

  it('the sweep then makes the current shard, and keeps what was written while there was none', async () => {
    const driver = open();
    try {
      await bootWithoutDdl(driver);
      // Every shard is past the window here, so the sweep drops the one this row is in.
      await driver.create('rot_event', { id: 'late', payload: 'x' }, OPTS);
      const res = await driver.rotateShards(ROTATED_OBJECT);
      expect(res.dropped).toEqual(['rot_event__r20260802', 'rot_event__r20260801']);
      expect(await driver.execute(`SELECT id, payload FROM "${res.current}"`)).toEqual([{ id: 'late', payload: 'x' }]);
      await driver.create('rot_event', { id: 'after' }, OPTS);
      expect((await driver.find('rot_event', {})).map((r: any) => r.id).sort()).toEqual(['after', 'late']);
    } finally {
      await driver.disconnect();
    }
  });

  it('says what is missing, and goes on', async () => {
    const driver = open();
    try {
      const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
      (driver as any).logger = logger;
      const gone = { ...ROTATED_OBJECT, name: 'rot_gone' };
      await driver.adoptRotationShards([gone]);
      expect(logger.error).toHaveBeenCalledTimes(1);

      // The tables of the view, then the view: one reason each.
      await driver.execute('ALTER TABLE "rot_event__r20260801" RENAME TO "kept_1"');
      await driver.execute('ALTER TABLE "rot_event__r20260802" RENAME TO "kept_2"');
      await bootWithoutDdl(driver);
      expect(logger.error).toHaveBeenCalledTimes(2);
      expect(logger.warn).not.toHaveBeenCalled();

      await driver.execute('DROP VIEW "rot_event"');
      await driver.execute('ALTER TABLE "kept_2" RENAME TO "rot_event__r20260802"');
      await bootWithoutDdl(driver);
      expect(logger.error).toHaveBeenCalledTimes(2);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      await driver.create('rot_event', { id: 'stored' }, OPTS);
      await driver.rotateShards(ROTATED_OBJECT);
      expect(await driver.count('rot_event', { where: { id: 'stored' } })).toBe(1);
    } finally {
      await driver.disconnect();
    }
  });

  it('adopts every rotated object, whatever its period', async () => {
    const weekly = { ...ROTATED_OBJECT, name: 'rot_week', lifecycle: { class: 'telemetry', storage: { strategy: 'rotation', shards: 3, unit: 'week' } } };
    const monthly = { ...ROTATED_OBJECT, name: 'rot_month', lifecycle: { class: 'telemetry', storage: { strategy: 'rotation', shards: 3, unit: 'month' } } };
    const migrator = open();
    await migrator.initObjects([weekly, monthly]);
    await migrator.disconnect();
    const driver = open();
    try {
      driver.registerObjectMetadata([weekly, monthly]);
      await driver.adoptRotationShards([weekly, monthly]);
      for (const { name } of [weekly, monthly]) {
        await driver.create(name, { id: 'a' }, OPTS);
        expect(await driver.count(name, {})).toBe(1);
      }
    } finally {
      await driver.disconnect();
    }
  });

  it('two processes on one file: each keeps writing when the other one sweeps', async () => {
    const [skipped, other] = [open(), open()];
    try {
      await bootWithoutDdl(skipped);
      await bootWithoutDdl(other);
      // Inside the window: the shard the first process writes to stays.
      await other.rotateShards(ROTATED_OBJECT, Date.parse('2026-08-03T12:00:00.000Z'));
      await skipped.create('rot_event', { id: 's' }, OPTS);
      await other.create('rot_event', { id: 'o' }, OPTS);
      for (const d of [skipped, other]) expect(await d.count('rot_event', {})).toBe(4);
    } finally {
      await skipped.disconnect();
      await other.disconnect();
    }
  });

  it.each(['pg', 'mysql2'])('reads no catalog on %s', async (client) => {
    const driver = new SqlDriver({ client, connection: { host: '127.0.0.1', port: 1 } } as any);
    const raw = vi.spyOn((driver as any).knex, 'raw');
    await driver.adoptRotationShards([ROTATED_OBJECT]);
    expect(raw).not.toHaveBeenCalled();
    await driver.disconnect();
  });
});
