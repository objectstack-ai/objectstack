// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A start on a pinned artifact waits once for an older transaction, not twice
 * (#46946).
 *
 * On PostgreSQL the schema sync puts a missing index off when an older
 * transaction holds its build up, and the start carries on. The gate then finds
 * that index missing and used to apply it as an operator's run would: for a
 * second, four times longer wait. It holds such an index back now, says so and
 * what builds it, and whatever else it applies waits as a boot does.
 *
 * The gate reads and sets the driver's state by name (`concurrentIndexState`),
 * so every case runs the REAL driver, on SQLite, with the window opened by hand.
 * The start itself, in a real kernel on live PostgreSQL, is in
 * `schema-migration-lock.pinned-artifact-start.integration.test.ts`; the
 * driver's half of `bootRun` is in
 * `packages/drivers/driver-sql/src/sql-driver-46946-index-build-start.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { runArtifactBootMigrationGate } from './artifact-boot-migration.js';
import type { SqlDriverLike } from './schema-migrate.js';
// Paid at collection, not inside a clocked case: what the modules behind the gate import on demand.
import '@objectstack/cloud-connection';
import '@objectstack/driver-turso';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/runtime';
import '@objectstack/service-datasource';
import '@objectstack/spec/migrations';

const T = 'os46946_gate';
const objectOf = (indexes: Array<{ fields: string[] }>) => ({
  name: T,
  tenancy: { enabled: false },
  fields: { code: { type: 'text', maxLength: 100 }, stage: { type: 'text', maxLength: 100 } },
  indexes,
});
const BY_CODE = { fields: ['code'] };

const SGR = /\x1b\[[0-9;]*m/g;
const drivers: SqlDriver[] = [];
function newDriver(config: unknown): SqlDriver {
  const driver = new SqlDriver(config as ConstructorParameters<typeof SqlDriver>[0]);
  (driver as any).logger = { debug() {}, info() {}, warn() {}, error() {} };
  drivers.push(driver);
  return driver;
}
/** `SqlDriver` keeps `config` protected, so the class itself is not assignable to what the gate takes. */
const asGateDriver = (driver: SqlDriver) => driver as unknown as SqlDriverLike;

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(drivers.splice(0).map((driver) => driver.disconnect().catch(() => {})));
});

describe('the gate and the window in which index builds are put off (#46946)', () => {
  /** A database that lacks the index on `code`, and the driver of the next start, which declares it. */
  async function startWithAMissingIndex(): Promise<{ driver: SqlDriver; state: any; index: string }> {
    const driver = newDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.initObjects([objectOf([BY_CODE])]);
    const [{ name: index }] = await (driver as any).knex('sqlite_master').where({ type: 'index', tbl_name: T }).where('name', 'like', '%code%');
    await (driver as any).knex.raw('drop index ??', [index]);
    return { driver, state: (driver as any).concurrentIndexState, index };
  }
  const indexExists = async (driver: SqlDriver, name: string) =>
    (await (driver as any).knex('sqlite_master').where({ type: 'index', name })).length === 1;
  const gate = async (driver: SqlDriver) => {
    const warn: string[] = [];
    const verdict = await runArtifactBootMigrationGate({
      driver: asGateDriver(driver), artifactDisplay: 'https://artifacts.example.com/app.json', warn: (m) => warn.push(m.replace(SGR, '')),
    });
    return { verdict, warn };
  };

  it('holds an index back while the window is open, and says so and what builds it', async () => {
    const { driver, state, index } = await startWithAMissingIndex();
    const apply = vi.spyOn(driver, 'applyMigrationEntries');
    state.deferredBy = 'another index';
    state.deferredUntil = Date.now() + 60_000;

    const { verdict, warn } = await gate(driver);

    expect(verdict.ok).toBe(true);
    expect(verdict.applied).toEqual([]);
    expect(verdict.skipped.map((d) => d.op.type)).toEqual(['create_index']);
    expect(apply).not.toHaveBeenCalled();
    expect(await indexExists(driver, index)).toBe(false);
    // The one the sync waited for, which no drift entry names, and the one held back.
    expect(warn).toHaveLength(2);
    for (const line of warn) {
      expect(line).toContain('index put off, because an older database transaction is still open: ');
      expect(line).toContain(`The next start builds it, or 'os migrate apply' does.`);
    }
    expect(warn[0]).toContain('another index.');
    expect(warn[1]).toContain(index);
  });

  it('applies it when the window is closed or its time is up, as a boot and not as an operator', async () => {
    const { driver, state, index } = await startWithAMissingIndex();
    state.deferredBy = 'another index';
    state.deferredUntil = Date.now() - 1;
    const real = driver.applyMigrationEntries.bind(driver);
    const during: unknown[] = [];
    vi.spyOn(driver, 'applyMigrationEntries').mockImplementation((...args) => {
      during.push(state.bootRun);
      return real(...args);
    });

    const { verdict, warn } = await gate(driver);

    expect(verdict.applied.map((d) => d.op.type)).toEqual(['create_index']);
    expect(await indexExists(driver, index)).toBe(true);
    expect(warn).toEqual([]);
    expect(during).toEqual([true]);
    expect(state.bootRun).toBe(false);
  });

  it('an index the driver puts off during the gate itself is named the same way', async () => {
    const { driver, state } = await startWithAMissingIndex();
    vi.spyOn(driver, 'applyMigrationEntries').mockImplementation(async (entries) => {
      state.deferredBy = 'this index';
      state.deferredUntil = Date.now() + 60_000;
      return { applied: [], skipped: entries };
    });

    const { verdict, warn } = await gate(driver);

    expect(verdict).toMatchObject({ ok: true, applied: [] });
    expect(verdict.skipped).toHaveLength(1);
    expect(warn).toHaveLength(1);
    expect(warn[0]).toContain('index put off');
  });
});
