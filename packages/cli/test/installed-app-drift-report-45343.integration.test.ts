// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45343] What a real `os serve` says, and whether it starts, over a database
 * an INSTALLED app shares: the app is in the install ledger, not in the
 * compiled artifact.
 *
 * The app adds three columns and three indexes to the host's table. Each one
 * was reported as orphaned at every start, with the command that drops it, and
 * an artifact-pinned boot (`OS_ARTIFACT_URL`) refused to start over them.
 *
 * A child process, because the defect is an ORDER: the schema sync reports in
 * the start phase and the install door registers the app on `kernel:ready`. Only
 * the composition `serve` itself builds has that order.
 *
 * One database per dialect, never changed after the seed: what a case varies is
 * the artifact, the ledger and the pin. A host release that no longer declares
 * `old_stage` leaves a real orphan, and one that declares `title` NOT NULL asks for
 * another destructive change. The last case reads the table again: no start
 * dropped, added or changed anything.
 *
 * [#48201] On PostgreSQL the installs are in the database as well, and a server
 * takes them from it. So every start below empties that table first, and what it
 * finds is the ledger of its own disk; one case does not, and starts a server on
 * an EMPTY disk beside the one that installed the app.
 *
 * The PostgreSQL cell runs when `OS_TEST_POSTGRES_URL` is set, in a database of
 * its own; without it the cell is a named skip.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { childEnv, KERNEL_ASSIGNED_PORT } from './helpers/serve-process.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = resolve(HERE, '../bin/run.js');
const CASE_TIMEOUT_MS = 180_000;

const HOST = 'com.example.hst';
const INST = 'com.example.inst';
const field = (name: string, type: string, more: object = {}) => ({ [name]: { name, label: name, type, ...more } });
const host = ({ oldStage = true, titleNotNull = false } = {}) => ({
  id: HOST, name: 'hst', version: '1.0.0', type: 'app', namespace: 'hst',
  objects: [{
    name: 'hst_deal', label: 'Deal', sharingModel: 'private',
    fields: {
      ...field('title', 'text', titleNotNull ? { storage: { notNull: true } } : {}),
      ...field('stage', 'text', { maxLength: 40 }),
      ...(oldStage ? field('old_stage', 'text') : {}),
    },
  }],
});
const app = {
  id: INST, name: 'inst', version: '1.4.0', type: 'app', namespace: 'inst', dependencies: { [HOST]: '^1.0.0' },
  objects: [{ name: 'inst_task', label: 'Task', sharingModel: 'private', fields: field('title', 'text') }],
  objectExtensions: [{
    extend: 'hst_deal',
    fields: {
      ...field('inst_score', 'number'),
      ...field('inst_code', 'text', { maxLength: 30, unique: true }),
      ...field('inst_ref', 'lookup', { reference: 'hst_deal' }),
    },
    indexes: [{ name: 'idx_hst_deal_stage_x', fields: ['stage'] }],
  }],
};
/** What the app put on the host's table: every one was reported as orphaned. */
const APP_COLUMNS = ['inst_score', 'inst_code', 'inst_ref'];
const APP_INDEXES = ['idx_hst_deal_inst_ref', 'idx_hst_deal_stage_x', 'uniq_hst_deal_organization_id_inst_code'];
const ORPHAN = 'hst_deal.old_stage: column exists in the database but not in metadata (orphaned)';
const DROP_ADVICE = '--allow-destructive';

type Ledger = 'empty' | 'loads' | 'incompatible' | 'unparseable';
interface Boot { code: number; output: string; drift: string[] }

let root: string;
const cleanups: Array<() => Promise<void>> = [];

/** `os serve` over this database, up to and including everything `kernel:ready` does; then it exits. */
function boot(databaseUrl: string, opts: { packages: object[]; ledger?: Ledger; pinned?: boolean; requires?: string[] }): Promise<Boot> {
  const cwd = mkdtempSync(join(root, 'boot-'));
  const installs = join(cwd, 'home', 'installed-packages');
  mkdirSync(installs, { recursive: true });
  mkdirSync(join(cwd, 'dist'));
  const artifact = join(cwd, 'dist', 'objectstack.json');
  writeFileSync(artifact, JSON.stringify({
    manifest: { id: 'com.example.bundle', name: 'bundle', version: '1.0.0', type: 'app' },
    packages: opts.packages.map((manifest) => ({ manifest })),
  }));
  const ledger = opts.ledger ?? 'empty';
  if (ledger !== 'empty') {
    writeFileSync(join(installs, `${INST}.json`), ledger === 'unparseable' ? '{ not json' : JSON.stringify({
      packageId: INST, versionId: '1.4.0', manifestId: INST, version: '1.4.0',
      // A protocol range this release is outside of: the door keeps the record and does not load it.
      manifest: ledger === 'loads' ? { ...app, requires: opts.requires } : { ...app, engines: { protocol: '^3' } },
      installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'admin', withSampleData: false,
    }));
  }
  return new Promise((done) => {
    const child = spawn(process.execPath, [CLI, 'serve', '--port', KERNEL_ASSIGNED_PORT], {
      cwd,
      env: childEnv({
        NODE_ENV: 'production',
        OS_HOME: join(cwd, 'home'),
        OS_DATABASE_URL: databaseUrl,
        OS_SECRET_KEY: '0'.repeat(64),
        OS_AUTH_SECRET: '0'.repeat(40),
        OS_DISABLE_CONSOLE: '1',
        OS_MIGRATE_AND_EXIT: '1',
        OS_ARTIFACT_PATH: artifact,
        OS_ARTIFACT_URL: opts.pinned ? pathToFileURL(artifact).href : undefined,
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let raw = '';
    child.stdout.on('data', (chunk) => { raw += String(chunk); });
    child.stderr.on('data', (chunk) => { raw += String(chunk); });
    child.on('close', (code) => {
      const output = raw.replace(/\u001b\[[0-9;]*m/g, '');
      done({ code: code ?? -1, output, drift: output.split('\n').filter((line) => line.includes('[schema-drift]')) });
    });
  });
}

const PG_URL = process.env.OS_TEST_POSTGRES_URL;

/**
 * This file's live database: `os_lv_<slug>_<12 hex of sha256(path)>`, from this
 * file's own workspace-relative path. The derivation of
 * `packages/drivers/driver-sql/src/live-dialect-matrix.testkit.ts`; a copy,
 * because that testkit is not on driver-sql's public surface.
 */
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

async function pgAdmin(...statements: string[]): Promise<void> {
  const admin = new SqlDriver({ client: 'pg', connection: PG_URL });
  try {
    for (const statement of statements) await admin.execute(statement);
  } finally {
    await admin.disconnect();
  }
}

const CELLS = [
  {
    label: 'SQLite', available: true,
    create: async () => `file:${join(root, 'app.db')}`,
    config: (url: string) => ({ client: 'better-sqlite3', connection: { filename: url.slice('file:'.length) }, useNullAsDefault: true }),
    shape: "SELECT name, sql FROM sqlite_master WHERE tbl_name IN ('hst_deal', 'inst_task') ORDER BY name",
  },
  {
    label: 'PostgreSQL (OS_TEST_POSTGRES_URL)', available: !!PG_URL,
    create: async () => {
      const drop = `DROP DATABASE IF EXISTS "${LIVE_DATABASE}" WITH (FORCE)`;
      await pgAdmin(drop, `CREATE DATABASE "${LIVE_DATABASE}"`);
      cleanups.push(() => pgAdmin(drop));
      const url = new URL(PG_URL!);
      url.pathname = `/${LIVE_DATABASE}`;
      return url.toString();
    },
    config: (url: string) => ({ client: 'pg', connection: url }),
    shape: `SELECT table_name || '.' || column_name AS name, data_type || ' ' || is_nullable AS sql FROM information_schema.columns
              WHERE table_name IN ('hst_deal', 'inst_task')
            UNION ALL SELECT indexname, indexdef FROM pg_indexes WHERE tablename IN ('hst_deal', 'inst_task') ORDER BY 1`,
  },
];

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-45343-'));
});
afterAll(async () => {
  for (const cleanup of cleanups) await cleanup();
  rmSync(root, { recursive: true, force: true });
});

describe.each(CELLS)('os serve over a database an installed app shares, $label (#45343)', (cell) => {
  let url: string;
  let seeded: string;

  const readShape = async (): Promise<string> => {
    const driver = new SqlDriver(cell.config(url) as ConstructorParameters<typeof SqlDriver>[0]);
    try {
      return JSON.stringify(await driver.execute(cell.shape));
    } finally {
      await driver.disconnect();
    }
  };

  beforeAll(async () => {
    if (!cell.available) return;
    url = await cell.create();
    const seed = await boot(url, { packages: [host(), app] });
    expect(seed.code, seed.output).toBe(0);
    seeded = await readShape();
    // The premise: the app's six additions are on the host's table.
    for (const name of [...APP_COLUMNS, ...APP_INDEXES]) expect(seeded).toContain(name);
  }, CASE_TIMEOUT_MS);

  /** A start of the only server there is: no other one left an install in the database. */
  const bootAlone = async (opts: Parameters<typeof boot>[1]): Promise<Boot> => {
    const driver = new SqlDriver(cell.config(url) as ConstructorParameters<typeof SqlDriver>[0]);
    try {
      await driver.execute('DELETE FROM sys_package_record');
    } finally {
      await driver.disconnect();
    }
    return boot(url, opts);
  };

  const on = it.skipIf(!cell.available);

  on('the app loads: no line about anything it uses, and a pinned boot starts', async () => {
    const plain = await bootAlone({ packages: [host()], ledger: 'loads' });
    expect(plain.drift).toEqual([]);
    expect(plain.code, plain.output).toBe(0);

    const pinned = await bootAlone({ packages: [host()], ledger: 'loads', pinned: true });
    expect(pinned.output).not.toContain('Refusing to boot');
    expect(pinned.drift).toEqual([]);
    expect(pinned.code, pinned.output).toBe(0);
  }, CASE_TIMEOUT_MS);

  on('the app loads and nothing declares old_stage: that column is reported once, and a pinned boot refuses over it alone', async () => {
    const packages = [host({ oldStage: false })];
    const plain = await bootAlone({ packages, ledger: 'loads' });
    expect(plain.drift).toHaveLength(1);
    expect(plain.drift[0]).toContain(`${ORPHAN} — "os migrate apply --allow-destructive" to drop it.`);
    expect(plain.code, plain.output).toBe(0);

    const pinned = await bootAlone({ packages, ledger: 'loads', pinned: true });
    expect(pinned.drift).toHaveLength(1);
    expect(pinned.output).toContain('Refusing to boot — 1 destructive schema change(s) required.');
    expect(pinned.output).toContain(`• hst_deal.old_stage — ${ORPHAN}`);
    for (const name of [...APP_COLUMNS, ...APP_INDEXES]) expect(pinned.output).not.toContain(name);
    expect(pinned.code).toBe(1);
  }, CASE_TIMEOUT_MS);

  on.each([
    ['this release cannot load', 'incompatible', `the installed app ${INST}@1.4.0`],
    ['whose record cannot be parsed', 'unparseable', `the app recorded in ${INST}.json`],
  ] as const)('an app %s: named, nothing is advised to be dropped, and a pinned boot starts', async (_label, ledger, named) => {
    const pinned = await bootAlone({ packages: [host({ oldStage: false })], ledger, pinned: true });
    // Each held entry is still said, once: the app's six and the column nothing declares.
    expect(pinned.drift).toHaveLength(7);
    for (const line of pinned.drift) {
      expect(line).toContain(named);
      expect(line).toMatch(/Keep (the column|it for now): /);
    }
    expect(pinned.output).not.toContain(DROP_ADVICE);
    expect(pinned.output).toContain('Did not check the columns and indexes that nothing in the artifact declares: this start did not load');
    expect(pinned.code, pinned.output).toBe(0);
  }, CASE_TIMEOUT_MS);

  on('another destructive change still refuses a pinned boot, whether or not the app loads', async () => {
    for (const ledger of ['loads', 'incompatible'] as const) {
      const pinned = await bootAlone({ packages: [host({ titleNotNull: true })], ledger, pinned: true });
      expect(pinned.output).toContain('Refusing to boot — 1 destructive schema change(s) required.');
      expect(pinned.output).toContain('• hst_deal.title — ');
      expect(pinned.output).toContain('Run both with the OS_HOME of this deployment');
      expect(pinned.code).toBe(1);
      const refusal = pinned.output.slice(pinned.output.indexOf('Refusing to boot'));
      if (ledger === 'loads') {
        expect(refusal).not.toContain('did not load');
        continue;
      }
      // Every mention of the command stands behind the app that has to be settled first.
      expect(refusal).toContain(`This start did not load the installed app ${INST}@1.4.0.\n     Settle that first: install a version`);
      expect(refusal.indexOf('Settle that first')).toBeLessThan(refusal.indexOf(DROP_ADVICE));
      expect(refusal).toContain(`This start did not load the installed app ${INST}@1.4.0: settle that first, as described above.`);
    }
  }, CASE_TIMEOUT_MS);

  on('the app is uninstalled: what it left is reported, and refused over, as before', async () => {
    const pinned = await bootAlone({ packages: [host()], pinned: true });
    expect(pinned.drift).toHaveLength(6);
    for (const finding of [...APP_COLUMNS.map((c) => `hst_deal.${c}: column`), ...APP_INDEXES.map((i) => `index '${i}'`)]) {
      expect(pinned.drift.filter((line) => line.includes(finding)), finding).toHaveLength(1);
    }
    for (const line of pinned.drift) expect(line).toContain(DROP_ADVICE);
    expect(pinned.output).toContain('Refusing to boot — 6 destructive schema change(s) required.');
    expect(pinned.output).not.toContain('Run both with the OS_HOME of this deployment');
    expect(pinned.code).toBe(1);
  }, CASE_TIMEOUT_MS);

  // The disk of a new container. Before #48201 it knew no installed app: the
  // app was gone, its columns were reported as orphaned, and this start refused,
  // as the uninstalled app's case above still does.
  it.skipIf(!cell.available || cell.label === 'SQLite')('the app another server installed loads on an empty disk, and a pinned boot starts', async () => {
    await bootAlone({ packages: [host()], ledger: 'loads' });
    const fresh = await boot(url, { packages: [host()], pinned: true });
    expect(fresh.drift).toEqual([]);
    expect(fresh.code, fresh.output).toBe(0);
  }, CASE_TIMEOUT_MS);

  // The services are chosen before the installs are on that disk: the start
  // asks the database first. Its flow service keeps its runs in this table.
  it.skipIf(!cell.available || cell.label === 'SQLite')('a service that app requires runs on an empty disk too (#48202)', async () => {
    const runs = async (statement: string): Promise<unknown> => {
      const driver = new SqlDriver(cell.config(url) as ConstructorParameters<typeof SqlDriver>[0]);
      try { return await driver.execute(statement); } finally { await driver.disconnect(); }
    };
    const there = "SELECT table_name FROM information_schema.tables WHERE table_name = 'sys_automation_run'";
    await bootAlone({ packages: [host()], ledger: 'loads', requires: ['automation'] });
    await runs('DROP TABLE sys_automation_run');
    const fresh = await boot(url, { packages: [host()] });
    expect(fresh.code, fresh.output).toBe(0);
    expect(JSON.stringify(await runs(there))).toContain('sys_automation_run');
  }, CASE_TIMEOUT_MS);

  on('no start changed either table', async () => {
    expect(await readShape()).toBe(seeded);
  }, CASE_TIMEOUT_MS);
});
