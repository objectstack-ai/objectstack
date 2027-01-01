// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A start on a pinned artifact while an older PostgreSQL transaction is open
 * waits for it once (#46946).
 *
 * A real kernel runs the schema sync of a real driver and then the migration
 * gate, as `os serve` does for `OS_ARTIFACT_URL`. The sync waits, puts the
 * missing indexes off and says so; the gate must not wait for the same
 * transaction again, must say what is put off, and must still apply the rest.
 *
 * The gate's own cases, without a server, are in
 * `artifact-boot-migration.put-off-index.test.ts`. This file carries the name
 * of the lock suite beside it because CI's live step selects the CLI's
 * PostgreSQL files by that prefix. Without `OS_TEST_POSTGRES_URL` it is a named
 * skip, and a failure where `OS_EXPECT_LIVE_DIALECT_MATRIX=1` declares a server.
 */

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { createArtifactBootMigrationGatePlugin } from './artifact-boot-migration.js';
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

afterEach(async () => {
  await Promise.all(drivers.splice(0).map((driver) => driver.disconnect().catch(() => {})));
});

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
        driver: () => driver as unknown as SqlDriverLike, artifactDisplay: 'https://artifacts.example.com/app.json',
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
        expect(gate[0]).toContain(`migrated relax_not_null on ${T}.stage`);
        // The one the sync waited for, which its build left INVALID, and the one it never began.
        expect(gate[1]).toMatch(/index put off, because an older database transaction is still open: .*'\w*code\w*'.* INVALID/);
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
