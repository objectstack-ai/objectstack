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
 * so every case runs the REAL driver: on SQLite, where the window is opened by
 * hand, for the names; on live PostgreSQL for the start itself, in a real
 * kernel. The driver's half of `bootRun` is in
 * `packages/drivers/driver-sql/src/sql-driver-46946-index-build-start.test.ts`.
 */

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { createArtifactBootMigrationGatePlugin, runArtifactBootMigrationGate } from './artifact-boot-migration.js';
import type { SqlDriverLike } from './schema-migrate.js';

const T = 'os46946_gate';
const objectOf = (indexes: Array<{ fields: string[] }>) => ({
  name: T,
  tenancy: { enabled: false },
  fields: { code: { type: 'text', maxLength: 100 }, stage: { type: 'text', maxLength: 100 } },
  indexes,
});
const BY_CODE = { fields: ['code'] };
const BY_STAGE = { fields: ['stage'] };

const SGR = /\x1b\[[0-9;]*m/g;
const drivers: SqlDriver[] = [];
function newDriver(config: unknown, log: string[] = []): SqlDriver {
  const driver = new SqlDriver(config as ConstructorParameters<typeof SqlDriver>[0]);
  const write = (line: string) => void log.push(line);
  (driver as any).logger = { debug() {}, info: write, warn: write, error: write };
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

// ── A start on live PostgreSQL ───────────────────────────────────────────────

const PG_URL = process.env.OS_TEST_POSTGRES_URL;

/**
 * This file's live database, `os_lv_<slug>_<12 hex of sha256(path)>`: the
 * derivation of `packages/drivers/driver-sql/src/live-dialect-matrix.testkit.ts`,
 * a copy because that testkit is not on driver-sql's public surface.
 */
function liveDatabase(): string {
  const testPath = expect.getState().testPath;
  if (!testPath) throw new Error('live-dialect isolation: vitest reported no testPath, so this cell has no database of its own.');
  let root = dirname(testPath);
  while (!existsSync(join(root, 'pnpm-workspace.yaml')) && dirname(root) !== root) root = dirname(root);
  const key = testPath.slice(root.length + 1).replace(/\\/g, '/');
  const slug = basename(key).replace(/\.test\.tsx?$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 34);
  return `os_lv_${slug}_${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
}
const LIVE_DATABASE = liveDatabase();

if (!PG_URL) {
  describe('a start on a pinned artifact with a transaction open (live postgres)', () => {
    it.skipIf(process.env.OS_EXPECT_LIVE_DIALECT_MATRIX !== '1')('is provisioned — set OS_TEST_POSTGRES_URL to run this cell', () => {
      expect.fail('OS_TEST_POSTGRES_URL is unset while OS_EXPECT_LIVE_DIALECT_MATRIX=1, so this cell must not be skipped.');
    });
  });
} else {
  describe('a start on a pinned artifact with a transaction open (live postgres)', () => {
    /** Both waits, scaled: production has 30 s for the sync and had 120 s more for the gate. */
    const WAIT_MS = 2_000;
    const url = new URL(PG_URL);
    url.pathname = `/${LIVE_DATABASE}`;
    const config = { client: 'pg', connection: url.href };

    const admin = async (sql: string) => {
      const driver = new SqlDriver({ client: 'pg', connection: PG_URL });
      try { await driver.execute(sql); } finally { await driver.disconnect(); }
    };
    beforeAll(async () => {
      await admin(`DROP DATABASE IF EXISTS "${LIVE_DATABASE}" WITH (FORCE)`);
      await admin(`CREATE DATABASE "${LIVE_DATABASE}"`);
    });
    afterAll(() => admin(`DROP DATABASE IF EXISTS "${LIVE_DATABASE}" WITH (FORCE)`));

    /** One start of a fresh process on the artifact that declares `object`. */
    async function start(object: ReturnType<typeof objectOf>) {
      const log: string[] = [];
      const driver = newDriver(config, log);
      (driver as any).concurrentIndexState.lockWaitMs = WAIT_MS;
      const sent: string[] = [];
      (driver as any).knex.on('query', (q: { sql: string }) => void sent.push(q.sql));
      const gate: string[] = [];
      const say = (m: string) => void gate.push(m.replace(SGR, ''));
      let refused = false;
      const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false, skipSystemValidation: true });
      await kernel.use({ name: 'syncs-the-schema', version: '1.0.0', init: async () => {}, start: () => driver.initObjects([object]) } as any);
      await kernel.use(createArtifactBootMigrationGatePlugin({
        driver: () => asGateDriver(driver), artifactDisplay: 'https://artifacts.example.com/app.json',
        info: say, warn: say, onRefusal: () => { refused = true; },
      }) as any);
      const began = Date.now();
      await kernel.bootstrap();
      return {
        refused, gate, log: log.join('\n'), tookMs: Date.now() - began,
        builds: sent.filter((sql) => /create index concurrently/i.test(sql)).length,
      };
    }
    /** `null`: no such index; `false`: a build of it did not finish. */
    const validity = async (key: string) => {
      const [row] = await onDatabase(
        `select i.indisvalid as valid from pg_index i join pg_class c on c.oid = i.indexrelid
          where i.indrelid = ?::regclass and c.relname like ?`, [T, `%${key}%`],
      );
      return row?.valid ?? null;
    };
    const onDatabase = async (sql: string, bindings: string[] = []) => (await (newDriver(config) as any).knex.raw(sql, bindings)).rows;

    it('waits once, says what is put off, applies the rest, and the next start builds the indexes', async () => {
      await start(objectOf([]));
      // Drift that waits for nothing: the gate still applies it.
      await onDatabase(`alter table ${T} alter column stage set not null`);
      const held = await (newDriver(config) as any).knex.transaction({ isolationLevel: 'repeatable read' });
      try {
        await held.raw('select 1');
        const { refused, gate, log, builds, tookMs } = await start(objectOf([BY_CODE, BY_STAGE]));
        expect(refused).toBe(false);
        expect(log).toContain('was NOT built: the concurrent build timed out');
        // Sent once, by the sync: a second one is a second wait.
        expect(builds).toBe(1);
        expect(tookMs).toBeLessThan(2 * WAIT_MS);
        expect([await validity('code'), await validity('stage')]).toEqual([false, null]);
        expect(gate).toHaveLength(3);
        expect(gate[0]).toMatch(/index put off, because an older database transaction is still open: index '\w*code\w*' on "os46946_gate"\./);
        expect(gate[1]).toContain(`migrated relax_not_null on ${T}.stage`);
        expect(gate[2]).toMatch(/index put off, because an older database transaction is still open: .*'\w*stage\w*'/);
        expect(gate[2]).toContain(`The next start builds it, or 'os migrate apply' does.`);
      } finally {
        await held.commit();
      }
      const next = await start(objectOf([BY_CODE, BY_STAGE]));
      expect([await validity('code'), await validity('stage')]).toEqual([true, true]);
      expect(next.gate).toEqual([]);
    }, 60_000);
  });
}
