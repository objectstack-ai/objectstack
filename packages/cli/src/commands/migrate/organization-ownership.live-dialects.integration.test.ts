// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate organization-ownership --apply` on the live servers, over a
 * database an 18.0 pre-release left: its seeder wrote a `sys_webhook` row per
 * declared webhook and an administrator edited two of them. Settling an edited
 * copy writes the declaration's switch (`sys_metadata_activation`) by raw SQL,
 * two timestamps included, and MySQL refuses the ISO spelling of one
 * ("Incorrect datetime value") where SQLite and PostgreSQL take it.
 *
 *  1. A run stopped by the database at that write leaves what an earlier
 *     release left on MySQL; the re-run finishes it.
 *  2. The switch rows hold the instant of the run, and a row the ceremony moves
 *     keeps the instant it had, both computed by the server, whatever zone it
 *     is set to.
 *
 * Each cell runs when its URL is set, in a database of its own named from this
 * file's path. Without the URL it is a NAMED skip, and a FAILURE under
 * `OS_EXPECT_LIVE_DIALECT_MATRIX=1`. CI sets both. The same steps on SQLite are
 * in `utils/organization-ownership-apply.generation-1.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { ORGANIZATION_OWNERSHIP_MIGRATION_ID } from '@objectstack/spec/system';
import { isExitSignal } from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import MigrateOrganizationOwnership from './organization-ownership.js';

// Pay the first transform of these dist-resolved workspace deps at MODULE LOAD:
// the command reaches them through dynamic `import()`s inside `run()`, which
// vitest clocks (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import '@objectstack/objectql';
import '@objectstack/platform-objects/plugin';
import '@objectstack/platform-objects/system';
import '@objectstack/service-datasource';
import '@objectstack/cloud-connection';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/plugin-sharing';
import '@objectstack/plugin-webhooks';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-settings';
import '@objectstack/service-storage';
import '@objectstack/spec/automation';
import '@objectstack/spec/migrations';

const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const LIVE_CELL_TIMEOUT_MS = 180_000;
const EXPECT_LIVE_DIALECTS = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1';
const PACKAGE = 'com.example.hooks';
const ORG = 'org_default';
const MOVED_AT = '2026-10-19T12:34:56.789Z';

const webhook = (name: string) => ({ name, label: name, object: 'hook_deal', triggers: ['create'], url: `https://hooks.example/${name}`, method: 'POST' });
const stackConfig = {
  manifest: { id: PACKAGE, name: 'hooks', version: '1.0.0', type: 'app', namespace: 'hook' },
  requires: ['webhooks'],
  objects: [{ name: 'hook_deal', label: 'Deal', fields: { name: { type: 'text', label: 'Name' } } }],
  webhooks: [webhook('deal_switched'), webhook('deal_edited')],
};

/** This file's live database, named as `preview-read-only.installs-only.integration.test.ts` names its own. */
function liveDatabase(): string {
  const testPath = expect.getState().testPath;
  if (!testPath) throw new Error('live-dialect isolation: vitest reported no testPath, so this cell has no database of its own.');
  let repo = dirname(testPath);
  while (!existsSync(join(repo, 'pnpm-workspace.yaml')) && dirname(repo) !== repo) repo = dirname(repo);
  const key = testPath.slice(repo.length + 1).replace(/\\/g, '/');
  const slug = basename(key).replace(/\.test\.tsx?$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 34);
  return `os_lv_${slug}_${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
}
const LIVE_DATABASE = liveDatabase();

const CELLS = [
  {
    label: 'live MySQL', env: 'OS_TEST_MYSQL_URL', serverUrl: process.env.OS_TEST_MYSQL_URL, client: 'mysql2',
    drop: `DROP DATABASE IF EXISTS \`${LIVE_DATABASE}\``, create: `CREATE DATABASE \`${LIVE_DATABASE}\` CHARACTER SET utf8mb4`,
    refuse: [`CREATE TRIGGER refuse_switch BEFORE INSERT ON sys_metadata_activation FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'switch refused'`],
    allow: ['DROP TRIGGER refuse_switch'],
    /** The stored instant in milliseconds, computed by the server in UTC. */
    epochMs: (c: string) => `ROUND(TIMESTAMPDIFF(MICROSECOND, '1970-01-01 00:00:00', ${c}) / 1000)`,
  },
  {
    label: 'live PostgreSQL', env: 'OS_TEST_POSTGRES_URL', serverUrl: process.env.OS_TEST_POSTGRES_URL, client: 'pg',
    drop: `DROP DATABASE IF EXISTS "${LIVE_DATABASE}" WITH (FORCE)`, create: `CREATE DATABASE "${LIVE_DATABASE}"`,
    refuse: [
      `CREATE FUNCTION refuse_switch() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''switch refused''; END'`,
      'CREATE TRIGGER refuse_switch BEFORE INSERT ON sys_metadata_activation FOR EACH ROW EXECUTE FUNCTION refuse_switch()',
    ],
    allow: ['DROP TRIGGER refuse_switch ON sys_metadata_activation', 'DROP FUNCTION refuse_switch()'],
    epochMs: (c: string) => `ROUND(EXTRACT(EPOCH FROM ${c}) * 1000)`,
  },
] as const;

describe.each(CELLS)('os migrate organization-ownership over an 18.0 pre-release database ($label)', (cell) => {
  if (!cell.serverUrl) {
    if (EXPECT_LIVE_DIALECTS) it(`needs ${cell.env}`, () => { throw new Error(`${cell.env} is not set, and OS_EXPECT_LIVE_DIALECT_MATRIX=1 says it is.`); });
    else it.skip(`${cell.env} is not set`, () => {});
    return;
  }

  let dir: string;
  let url: string;
  let planFile: string;
  const savedCwd = process.cwd();
  const savedEnv: Record<string, string | undefined> = {};
  const ENV_KEYS = ['OS_ARTIFACT_PATH', 'OS_DATABASE_URL', 'DATABASE_URL', 'TURSO_DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME', 'NODE_ENV',
    'OS_AUTH_SECRET', 'AUTH_SECRET', 'BETTER_AUTH_SECRET', 'OS_ENVIRONMENT_ID', 'OS_TELEMETRY_DB', 'OS_TENANCY_POSTURE', 'OS_MULTI_ORG_ENABLED'] as const;

  const withKnex = async <T>(connection: string, fn: (knex: any) => Promise<T>): Promise<T> => {
    const driver = new SqlDriver({ client: cell.client, connection } as ConstructorParameters<typeof SqlDriver>[0]);
    try { return await fn(driver.getKnex()); } finally { await driver.disconnect(); }
  };
  const raw = (statements: readonly string[]) => withKnex(url, async (knex) => { for (const s of statements) await knex.raw(s); });

  async function run(...argv: string[]): Promise<{ payload: any; exitCode: number }> {
    const swallow = ((_chunk: unknown, ...rest: unknown[]) => {
      const cb = rest.find((a) => typeof a === 'function') as (() => void) | undefined;
      if (cb) cb();
      return true;
    }) as typeof process.stdout.write;
    const savedExit = process.exitCode;
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(swallow);
    vi.spyOn(process.stderr, 'write').mockImplementation(swallow);
    for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
    let exitCode: number | undefined;
    try {
      try {
        await MigrateOrganizationOwnership.run([...argv, '--dev', '--json', '--database-url', url], { root: CLI_ROOT });
      } catch (error) {
        if (!isExitSignal(error)) throw error;
        exitCode = (error as { oclif?: { exit?: number } }).oclif?.exit ?? 1;
      }
      const out = stdout.mock.calls.map((c) => String(c[0])).join('').trim();
      let payload: any;
      try { payload = JSON.parse(out); } catch { payload = { unparsed: out.slice(-400) }; }
      return { payload, exitCode: exitCode ?? Number(process.exitCode ?? 0) };
    } finally {
      process.exitCode = savedExit;
      vi.restoreAllMocks();
    }
  }
  const apply = (out: string) => run('--apply', '--backup-taken', '--plan-file', planFile, '--out', join(dir, out));

  beforeAll(async () => {
    for (const key of ENV_KEYS) { savedEnv[key] = process.env[key]; delete process.env[key]; }
    await withKnex(cell.serverUrl!, async (knex) => { await knex.raw(cell.drop); await knex.raw(cell.create); });
    const live = new URL(cell.serverUrl!);
    live.pathname = `/${LIVE_DATABASE}`;
    url = live.toString();
    dir = mkdtempSync(join(tmpdir(), 'os-ownership-live-'));
    planFile = join(dir, 'plan.json');
    process.env.OS_HOME = join(dir, 'home');
    process.env.OS_AUTH_SECRET = 'ownership-live-'.padEnd(40, 'x');
    writeFileSync(join(dir, 'objectstack.config.mjs'), `export default ${JSON.stringify(stackConfig, null, 2)};\n`);
    process.chdir(dir);

    // The command's own composition, its schema built instead of held back.
    const seed = await bootSchemaStack({
      jsonOutput: false, databaseUrl: url, projectRoot: dir, composeHostStack: true, composeServedPlatform: true,
      composeAuthGatedSecurity: true, serveFlags: { dev: true },
    });
    await seed.shutdown();
    await withKnex(url, async (knex) => {
      await knex('sys_migration').where({ id: ORGANIZATION_OWNERSHIP_MIGRATION_ID }).delete();
      await knex('sys_organization').insert({ id: ORG, name: 'Default Organization', slug: 'default' });
      const seeded = (id: string, name: string, over: Record<string, unknown>) => ({
        id, organization_id: ORG, name, label: name, object_name: 'hook_deal', triggers: JSON.stringify(['create']),
        url: `https://hooks.example/${name}`, method: 'post', active: true, managed_by: 'package', customized: true,
        definition_json: JSON.stringify({ ...webhook(name), _provenance: 'package', _packageId: PACKAGE, _packageVersion: '1.0.0' }), ...over,
      });
      await knex('sys_webhook').insert([
        seeded('whk_a_edited', 'deal_edited', { url: 'https://hooks.example/moved' }),
        seeded('whk_b_switched', 'deal_switched', { active: false }),
      ]);
      // Rows the ceremony copies into a sibling table, their timestamps read and bound again.
      await knex('sys_setting_audit').insert({
        id: 'aud_global', organization_id: ORG, namespace: 'auth', key: 'api_key_policy', scope: 'global', action: 'set',
        created_at: new Date(MOVED_AT),
      });
    });
  }, LIVE_CELL_TIMEOUT_MS);

  afterAll(async () => {
    process.chdir(savedCwd);
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await withKnex(cell.serverUrl!, (knex) => knex.raw(cell.drop));
    if (dir) rmSync(dir, { recursive: true, force: true });
  }, LIVE_CELL_TIMEOUT_MS);

  it('finishes a database that stopped at the switch, and stores the instant of the run', async () => {
    const plan = await run('--out', planFile);
    expect([plan.exitCode, plan.payload.error], JSON.stringify(plan.payload).slice(0, 800)).toEqual([0, undefined]);

    await raw(cell.refuse);
    const stopped = await apply('stopped.json');
    expect(stopped.exitCode).toBe(1);
    expect(JSON.stringify(stopped.payload)).toContain('The write to sys_metadata_activation failed');
    await raw(cell.allow);
    // As the earlier release left it: the edited copy already renamed, its switch not written.
    await withKnex(url, async (knex) => {
      expect(await knex('sys_metadata_activation').select('id')).toEqual([]);
      await knex('sys_webhook').where({ id: 'whk_a_edited' }).update({
        name: 'deal_edited_custom', managed_by: 'admin', customized: false,
        definition_json: JSON.stringify({ ...webhook('deal_edited'), name: 'deal_edited_custom' }),
      });
      // Its checkpoint had no word on the order of its writes.
      const [flag] = await knex('sys_migration').where({ id: ORGANIZATION_OWNERSHIP_MIGRATION_ID }).select('details');
      const details = typeof flag.details === 'string' ? JSON.parse(flag.details) : flag.details;
      delete details.checkpoint.renamesLast;
      await knex('sys_migration').where({ id: ORGANIZATION_OWNERSHIP_MIGRATION_ID }).update({ details: JSON.stringify(details) });
    });

    const from = Date.now();
    const done = await apply('done.json');
    const to = Date.now();
    expect([done.exitCode, done.payload.error], JSON.stringify(done.payload).slice(0, 1200)).toEqual([0, undefined]);
    expect([done.payload.report.complete, done.payload.report.blocking]).toEqual([true, 0]);

    const stored: Array<Record<string, unknown>> = await withKnex(url, (knex) => knex('sys_metadata_activation')
      .select('name', 'package_id', 'active', knex.raw(`${cell.epochMs('created_at')} AS created_ms`), knex.raw(`${cell.epochMs('updated_at')} AS updated_ms`))
      .orderBy('name'));
    expect(stored.map((r) => [r.name, r.package_id, Boolean(r.active)])).toEqual([['deal_edited', PACKAGE, false], ['deal_switched', PACKAGE, false]]);
    for (const row of stored) {
      for (const at of [Number(row.created_ms), Number(row.updated_ms)]) {
        expect(at).toBeGreaterThanOrEqual(from);
        expect(at).toBeLessThanOrEqual(to);
      }
    }
    const moved: Array<{ id: string; ms: unknown }> = await withKnex(url, (knex) => knex('sys_platform_setting_audit').select('id', knex.raw(`${cell.epochMs('created_at')} AS ms`)));
    expect(moved.map((r) => [r.id, Number(r.ms)])).toEqual([['aud_global', Date.parse(MOVED_AT)]]);
    // The edited copy is the administrator's own; the switched one is gone, its switch the declaration's.
    expect(await withKnex(url, (knex) => knex('sys_webhook').select('id', 'name', 'managed_by'))).toEqual([
      { id: 'whk_a_edited', name: 'deal_edited_custom', managed_by: 'admin' },
    ]);
  }, LIVE_CELL_TIMEOUT_MS);
});
