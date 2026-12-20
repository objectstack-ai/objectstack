// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41874] A MySQL-family table created before the exact text collation is
 * REPORTED, never converted, at the two doors that run drift unattended or on
 * an operator's word (rulings 7854025657 and 7868849106, 「只提示,不提供命令」):
 *
 *  1. the artifact-pinned boot (`runArtifactBootMigrationGate`) boots, names
 *     the finding as not applied, and leaves the table as it was;
 *  2. `os migrate plan` / `apply`'s stack (`bootSchemaStack`) reports
 *     `sys_packages`, the one table outside the object set, which the package
 *     service still creates at the database default, and its apply door skips
 *     the finding.
 *
 * Live MySQL only (`OS_TEST_MYSQL_URL`; a MariaDB URL runs the same pins), in
 * databases this file creates and drops. The driver is read through
 * `@objectstack/driver-sql`'s `dist`, as the sibling report-only suite reads it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// Module-top loads, paid during COLLECTION rather than inside a clocked case
// (`check:test-source-alias`): `bootSchemaStack` reaches these through dynamic imports.
import '@objectstack/runtime';
import '@objectstack/objectql';
import '@objectstack/cloud-connection';
import '@objectstack/driver-turso';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-datasource';
import '@objectstack/spec/migrations';
import { SqlDriver } from '@objectstack/driver-sql';
import { runArtifactBootMigrationGate } from './artifact-boot-migration.js';
import { bootSchemaStack, type SchemaStack } from './schema-migrate.js';

const URL = process.env.OS_TEST_MYSQL_URL;
const rowsOf = (res: any): any[] => (Array.isArray(res?.[0]) ? res[0] : (res?.rows ?? res ?? []));
const dbUrl = (db: string) => { const u = new globalThis.URL(URL!); u.pathname = `/${db}`; return u.toString(); };

const tableCollation = async (driver: SqlDriver, table: string): Promise<string> =>
  String(rowsOf(await driver.getKnex().raw(
    'SELECT TABLE_COLLATION AS k FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [table],
  ))[0]?.k);

const EXACT = /^utf8mb4_(0900|nopad)_bin$/;

describe.skipIf(!URL)('[#41874] text-collation drift is reported and never applied (live MySQL family)', () => {
  const GATE_DB = `os_41874_gate_${process.pid}`;
  const STACK_DB = `os_41874_stack_${process.pid}`;
  let admin: SqlDriver;

  beforeAll(async () => {
    admin = new SqlDriver({ client: 'mysql2', connection: URL! } as any);
    for (const db of [GATE_DB, STACK_DB]) {
      await admin.getKnex().raw(`DROP DATABASE IF EXISTS \`${db}\``);
      await admin.getKnex().raw(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4`);
    }
  });

  afterAll(async () => {
    for (const db of [GATE_DB, STACK_DB]) await admin?.getKnex().raw(`DROP DATABASE IF EXISTS \`${db}\``).catch(() => {});
    await admin?.disconnect?.();
  });

  it('the artifact-pinned boot names the finding as not applied, boots, and leaves the table at its old collation', async () => {
    const driver = new SqlDriver({ client: 'mysql2', connection: dbUrl(GATE_DB) } as any);
    try {
      // A table created before the exact collation: the database default.
      await driver.getKnex().raw('CREATE TABLE gate_old (id varchar(255) NOT NULL PRIMARY KEY, name varchar(255) NULL)');
      await driver.initObjects([{ name: 'gate_old', fields: { name: { type: 'text', maxLength: 255 } } }] as any);
      const before = await tableCollation(driver, 'gate_old');
      expect(before).not.toMatch(EXACT);

      const warned: string[] = [];
      const verdict = await runArtifactBootMigrationGate({
        driver: driver as any,
        artifactDisplay: 'dist/objectstack.json',
        warn: (m) => warned.push(m),
      });
      expect(verdict.ok).toBe(true);
      expect(verdict.applied.filter((d) => d.op.type === 'convert_text_collation')).toEqual([]);
      expect(verdict.skipped.map((d) => `${d.op.type}:${d.table}`)).toContain('convert_text_collation:gate_old');
      expect(warned.some((m) => m.includes('schema change not applied by the driver') && m.includes('gate_old'))).toBe(true);
      expect(await tableCollation(driver, 'gate_old')).toBe(before);
    } finally {
      await driver.disconnect?.();
    }
  }, 120_000);

  describe('os migrate plan / apply over sys_packages', () => {
    let dir: string;
    let stack: SchemaStack | null = null;
    const saved: Record<string, string | undefined> = {};
    const ENV: Record<string, string> = { OS_SKIP_SCHEMA_SYNC: '1', OS_TELEMETRY_DB: '0', NODE_ENV: 'production' };
    const CLEARED = ['OS_DATABASE_URL', 'DATABASE_URL', 'TURSO_DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME'];

    const boot = (mode: 'plan' | 'apply'): Promise<SchemaStack> => bootSchemaStack({
      jsonOutput: false,
      projectRoot: dir,
      databaseUrl: dbUrl(STACK_DB),
      deferSchemaDdl: true,
      ...(mode === 'plan' ? { readOnlyProbe: true } : {}),
      composeHostStack: true,
      composeServedPlatform: true,
    });

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'os-41874-'));
      writeFileSync(join(dir, 'objectstack.config.ts'), [
        'export default {',
        "  manifest: { id: 'com.example.os41874', name: 'os41874', version: '0.0.0', type: 'app' },",
        "  objects: [{ name: 'os41874_note', fields: { title: { type: 'text' } } }],",
        '};',
        '',
      ].join('\n'));
      for (const key of [...CLEARED, ...Object.keys(ENV), 'OS_ARTIFACT_PATH']) saved[key] = process.env[key];
      for (const key of CLEARED) delete process.env[key];
      Object.assign(process.env, ENV);
      process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json'); // deliberately absent
    });

    afterAll(async () => {
      try { await stack?.shutdown(); } catch { /* torn down either way */ }
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    });

    it('apply creates sys_packages at the database default; the plan then reports it with its statement, and apply skips it', async () => {
      stack = await boot('apply');
      await stack.flushSchemaDdl();
      await stack.shutdown();
      stack = null;

      stack = await boot('apply');
      const drift = await stack.detectManagedDrift();
      const found = drift.filter((d) => d.op.type === 'convert_text_collation');
      // The object tables were created exact by this release; only the raw-DDL table drifts.
      expect(found.map((d) => d.table)).toEqual(['sys_packages']);
      expect(found[0]!.message).toContain('The statement that converts it: ALTER TABLE `sys_packages` DEFAULT CHARACTER SET utf8mb4');
      expect(found[0]!.message).toContain('not at boot and not through "os migrate apply"');
      const { applied, skipped } = await stack.applyMigrationEntries(found, { allowDestructive: true });
      expect(applied).toEqual([]);
      expect(skipped).toEqual(found);
      const check = new SqlDriver({ client: 'mysql2', connection: dbUrl(STACK_DB) } as any);
      try {
        expect(await tableCollation(check, 'sys_packages')).not.toMatch(EXACT);
      } finally {
        await check.disconnect?.();
      }
    }, 300_000);
  });
});
