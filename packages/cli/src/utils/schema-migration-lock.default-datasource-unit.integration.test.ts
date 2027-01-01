// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 110 — spawns the real producer once per single-cause fixture: three spawns of the source CLI (os start on a default datasource declared by filename, by url, by host and port), each a whole boot; 84.3 s, one local run on a shared container, x 1.25, no CI reading yet

/**
 * [#47276] A unit of work on a deployment whose `datasourceMapping` sends every
 * object to a declared datasource: it opens on that datasource, on real
 * databases. Before, it opened on the primary, which holds none of the objects,
 * and the first write inside it was refused as crossing two datasources.
 *
 * Two halves. The engine on two real `SqlDriver`s: a commit and a rollback
 * through `engine.transaction`, a hook's `ctx.api.transaction` and a sandboxed
 * body's, a hook that aborts its write, a cascade delete and an `updateEach`,
 * and the crossing writes that stay refused. And `os start` itself, driven over
 * HTTP: a metadata save, and an atomic batch that succeeds and one that fails.
 *
 * SQLite on every run; PostgreSQL where `OS_TEST_POSTGRES_URL` is set, declared
 * by `url` and by `host` and `port`. Without the URL those cells are a NAMED
 * skip, and a FAILURE under `OS_EXPECT_LIVE_DIALECT_MATRIX=1`. What the engine
 * makes of each kind of mapping is `packages/objectql/src/unit-datasource.test.ts`.
 *
 * It is not about the migration lock. The file name starts with
 * `schema-migration-lock` because that is how ci.yml's "Run the CLI live cells"
 * step, which gives a test its server, selects the files beside this one.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { bindHooksToEngine, ObjectQL } from '@objectstack/objectql';
import { actionBodyRunnerFactory, hookBodyRunnerFactory, QuickJSScriptRunner } from '@objectstack/runtime';

/** The source entry, as `schema-migration-lock.integration.test.ts` spawns it. */
const CLI = resolve(dirname(fileURLToPath(import.meta.url)), '../../bin/run-dev.js');
const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const EXPECT_LIVE_DIALECTS = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1';
const BOOT_TIMEOUT_MS = 240_000;
const CASE_TIMEOUT_MS = 300_000;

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
/** One database for each live cell: the engine's, and one for each declaration `os start` reads. */
const DATABASES = { engine: LIVE_DATABASE, url: `${LIVE_DATABASE}_u`, hostPort: `${LIVE_DATABASE}_h` } as const;
/** The login is a server-wide name, so it is the file's own in the same way. */
const LOGIN = LIVE_DATABASE;
const PASSWORD = `pw${randomBytes(12).toString('hex')}`;

type SqlConfig = ConstructorParameters<typeof SqlDriver>[0];
const sqlite = (filename: string): SqlConfig => ({ client: 'better-sqlite3', connection: { filename }, useNullAsDefault: true });
function reached(database: string): SqlConfig {
  const live = new URL(PG_URL!);
  live.pathname = `/${database}`;
  return { client: 'pg', connection: live.toString() };
}

const scratch: string[] = [];
/** A new directory of this file's own under the system's temp directory, removed when the file is done. */
function scratchDir(name: string): string {
  const made = mkdtempSync(join(tmpdir(), `os-47276-${name}-`));
  scratch.push(made);
  return made;
}
afterAll(() => { for (const made of scratch.splice(0)) rmSync(made, { recursive: true, force: true }); });

if (PG_URL) {
  const onServer = async (statements: string[]): Promise<void> => {
    const driver = new SqlDriver({ client: 'pg', connection: PG_URL });
    try {
      for (const sql of statements) await driver.getKnex().raw(sql);
    } finally {
      await driver.disconnect();
    }
  };
  const drops = [...Object.values(DATABASES).map((name) => `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`), `DROP ROLE IF EXISTS "${LOGIN}"`];
  beforeAll(() => onServer([
    ...drops,
    `CREATE ROLE "${LOGIN}" LOGIN PASSWORD '${PASSWORD}'`,
    ...Object.values(DATABASES).map((name) => `CREATE DATABASE "${name}" OWNER "${LOGIN}"`),
  ]), BOOT_TIMEOUT_MS);
  afterAll(() => onServer(drops), BOOT_TIMEOUT_MS);
}

/* ── The engine, on two real databases ─────────────────────────────────── */

const text = { type: 'text' } as const;
/** Every record belongs to an organization; a write that names none gets this one (`default-organization.testkit.ts` in packages/runtime). */
const ORGANIZATION = { name: 'sys_organization', managedBy: 'better-auth', fields: { name: text } };
const ORDER = { name: 'fx_order', fields: { title: text } };
const LINE = { name: 'fx_line', fields: { title: text, parent: { type: 'master_detail', reference: 'fx_order', deleteBehavior: 'cascade' } } };
const LOCAL = { name: 'fx_local', fields: { title: text } };
const ARCHIVE = { name: 'fx_archive', datasource: 'archive', fields: { title: text } };
const SYSTEM = { context: { isSystem: true } } as const;
const PRIMARY = 'primary47276';

const engines: ObjectQL[] = [];
afterEach(async () => { for (const engine of engines.splice(0)) await engine.destroy(); });

function named(config: SqlConfig, name: string): SqlDriver {
  const driver = new SqlDriver(config);
  Object.defineProperty(driver, 'name', { value: name });
  return driver;
}

/** `home` holds the objects, `archive` one more, and the primary none: or one, where `keepsLocal`. */
async function engineOn(home: SqlConfig, keepsLocal = false): Promise<ObjectQL> {
  const own = scratchDir('engine');
  const engine = new ObjectQL({ logger: { debug() {}, info() {}, warn() {}, error() {} } } as any);
  engines.push(engine);
  engine.registerDriver(named(sqlite(join(own, 'primary.db')), PRIMARY) as any, true);
  engine.registerDriver(named(sqlite(join(own, 'archive.db')), 'archive') as any);
  engine.registerDriver(named(home, 'home') as any);
  await engine.init();
  engine.setDatasourceMapping([
    ...(keepsLocal ? [{ objectPattern: 'fx_local', datasource: 'default' }] : []),
    { default: true, datasource: 'home' },
  ]);
  for (const object of [ORGANIZATION, ORDER, LINE, ARCHIVE, ...(keepsLocal ? [LOCAL] : [])]) engine.registry.registerObject(object as any, 'fx');
  await engine.syncSchemas();
  const organizations = engine.getDriverForObject('sys_organization') as any;
  if (!(await organizations.findOne('sys_organization', { where: { id: 'org_default' } }))) {
    await organizations.create('sys_organization', { id: 'org_default', name: 'Default' });
  }
  return engine;
}

/** The titles stored, read past the engine: what its database holds, not what a unit would show. */
async function stored(engine: ObjectQL, object: string): Promise<string[]> {
  const rows = (await (engine.getDriverForObject(object) as any).getKnex()(object).select('title')) as Array<{ title: string }>;
  return rows.map((row) => row.title).sort();
}
const codeOf = (work: Promise<unknown>): Promise<unknown> => work.then(
  () => { throw new Error('expected a refusal, and the call returned'); },
  (error: { code?: string }) => error.code ?? error,
);

function engineCells(home: () => SqlConfig): void {
  const boot = async (keepsLocal = false): Promise<ObjectQL> => {
    const engine = await engineOn(home(), keepsLocal);
    // The live cells share one database.
    for (const object of ['fx_line', 'fx_order']) await (engine.getDriverForObject(object) as any).getKnex()(object).delete();
    return engine;
  };

  it('`engine.transaction` commits there on return, and rolls back on a throw', async () => {
    const engine = await boot();
    await engine.transaction(async (tx: any) => {
      const order = await engine.insert('fx_order', { title: 'kept' }, { context: tx });
      await engine.insert('fx_line', { title: 'kept line', parent: order.id }, { context: tx });
    }, { isSystem: true }, { require: true });
    await expect(engine.transaction(async (tx: any) => {
      await engine.insert('fx_order', { title: 'gone' }, { context: tx });
      throw new Error('the caller gives up');
    }, { isSystem: true })).rejects.toThrow('the caller gives up');
    expect(await stored(engine, 'fx_order')).toEqual(['kept']);
    expect(await stored(engine, 'fx_line')).toEqual(['kept line']);
  }, CASE_TIMEOUT_MS);

  it("`ctx.api.transaction` in a hook handler commits there, and rolls back on a throw", async () => {
    const engine = await boot();
    engine.registerHook('beforeInsert', async (ctx: any) => {
      if (ctx.input?.data?.title !== 'trigger') return;
      await ctx.api.sudo().transaction((tx: any) => tx.object('fx_order').insert({ title: 'from the hook' }));
      await ctx.api.sudo().transaction(async (tx: any) => {
        await tx.object('fx_order').insert({ title: 'gone' });
        throw new Error('the hook gives up');
      }).catch(() => undefined);
    }, { object: 'fx_line' } as any);
    await engine.insert('fx_line', { title: 'trigger' }, SYSTEM);
    expect(await stored(engine, 'fx_order')).toEqual(['from the hook']);
  }, CASE_TIMEOUT_MS);

  it('`ctx.api.transaction` in a sandboxed action body commits there, and rolls back on a throw', async () => {
    const engine = await boot();
    const bind = actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'fx' } as any);
    const perform = (tail: string): Promise<unknown> => bind({
      name: 'fx_file', objectName: 'fx_order', type: 'script',
      body: {
        language: 'js', capabilities: ['api.write', 'api.transaction'],
        source: `return await ctx.api.transaction(async (tx, { owned }) => {
          await tx.object('fx_order').insert({ title: '${tail ? 'gone' : 'from the body'}' });
          ${tail}
          return owned;
        });`,
      },
    } as any)!({ api: engine.createContext({ isSystem: true } as any), input: {}, user: { id: 'u1' } } as any) as Promise<unknown>;
    expect(await perform('')).toBe(true);
    await expect(perform("throw new Error('the body gives up');")).rejects.toThrow('the body gives up');
    expect(await stored(engine, 'fx_order')).toEqual(['from the body']);
  }, CASE_TIMEOUT_MS);

  it('a hook body that aborts after the write takes the write back', async () => {
    const engine = await boot();
    const bound = bindHooksToEngine(engine, [{
      name: 'fx_abort', object: 'fx_order', events: ['afterInsert'], onError: 'abort',
      body: { language: 'js', source: "if (ctx.input.title === 'gone') throw new Error('not this one');", capabilities: [] },
    } as any], { packageId: 'fx', bodyRunner: hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'fx' } as any) });
    expect(bound.registered).toBe(1);
    await engine.insert('fx_order', { title: 'kept' }, SYSTEM);
    await expect(engine.insert('fx_order', { title: 'gone' }, SYSTEM)).rejects.toThrow('not this one');
    expect(await stored(engine, 'fx_order')).toEqual(['kept']);
  }, CASE_TIMEOUT_MS);

  it('a cascade delete that throws half way removes nothing, and one that does not removes it all', async () => {
    const engine = await boot();
    const ids: Record<string, string> = {};
    for (const title of ['kept', 'gone']) {
      ids[title] = (await engine.insert('fx_order', { title }, SYSTEM)).id;
      for (const n of [1, 2]) await engine.insert('fx_line', { title: `${title} ${n}`, parent: ids[title] }, SYSTEM);
    }
    // Thrown once both lines are deleted, before the order is.
    let linesGone = 0;
    engine.registerHook('afterDelete', async () => {
      linesGone += 1;
      if (linesGone === 2) throw new Error('the last line stays');
    }, { object: 'fx_line' } as any);
    await expect(engine.delete('fx_order', { where: { id: ids.kept }, ...SYSTEM } as any)).rejects.toThrow('the last line stays');
    await engine.delete('fx_order', { where: { id: ids.gone }, ...SYSTEM } as any);
    expect(await stored(engine, 'fx_order')).toEqual(['kept']);
    expect(await stored(engine, 'fx_line')).toEqual(['kept 1', 'kept 2']);
  }, CASE_TIMEOUT_MS);

  it('an `updateEach` whose last entry throws changes nothing', async () => {
    const engine = await boot();
    const rows: Array<{ id: string }> = [];
    for (const title of ['a', 'b']) rows.push(await engine.insert('fx_order', { title }, SYSTEM));
    engine.registerHook('beforeUpdate', async (ctx: any) => {
      if (ctx.input?.data?.title === 'refused') throw new Error('not this one');
    }, { object: 'fx_order' } as any);
    const entries = (titles: string[]) => rows.map(({ id }, i) => ({ where: { id }, data: { title: titles[i] } }));
    await expect(engine.updateEach('fx_order', entries(['a2', 'refused']), SYSTEM)).rejects.toThrow('not this one');
    expect(await stored(engine, 'fx_order')).toEqual(['a', 'b']);
    expect(await engine.updateEach('fx_order', entries(['a3', 'b3']), SYSTEM)).toMatchObject({ changed: 2, unchanged: [] });
    expect(await stored(engine, 'fx_order')).toEqual(['a3', 'b3']);
  }, CASE_TIMEOUT_MS);

  it('a unit there refuses a write to another datasource, and takes back its own', async () => {
    const engine = await boot();
    let taken = false;
    expect(await codeOf(engine.transaction(async (tx: any) => {
      await engine.insert('fx_order', { title: 'gone' }, { context: tx });
      taken = true;
      await engine.insert('fx_archive', { title: 'gone' }, { context: tx });
    }, { isSystem: true }))).toBe('ERR_CROSS_DATASOURCE_TRANSACTION_WRITE');
    expect(taken).toBe(true);
    expect(await stored(engine, 'fx_order')).toEqual([]);
    expect(await stored(engine, 'fx_archive')).toEqual([]);
  }, CASE_TIMEOUT_MS);

  // Control: green before the change too.
  it('where a rule keeps some objects in the primary, a unit there still commits, and refuses a write to the declared datasource', async () => {
    const engine = await boot(true);
    await engine.transaction((tx: any) => engine.insert('fx_local', { title: 'kept' }, { context: tx }), { isSystem: true });
    expect(await codeOf(engine.transaction(async (tx: any) => {
      await engine.insert('fx_local', { title: 'gone' }, { context: tx });
      await engine.insert('fx_order', { title: 'gone' }, { context: tx });
    }, { isSystem: true }))).toBe('ERR_CROSS_DATASOURCE_TRANSACTION_WRITE');
    expect(await stored(engine, 'fx_local')).toEqual(['kept']);
    expect(await stored(engine, 'fx_order')).toEqual([]);
  }, CASE_TIMEOUT_MS);
}

/* ── `os start`, over HTTP ─────────────────────────────────────────────── */

const ITEM = 'fx47276_item';
const FLOW = {
  name: 'fx47276b_flow', label: 'Flow', type: 'autolaunched', status: 'active',
  nodes: [{ id: 'n0', type: 'start', label: 'Start' }, { id: 'n1', type: 'end', label: 'End' }],
  edges: [{ id: 'e0', source: 'n0', target: 'n1' }],
};

async function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });
}

function childEnv(home: string): Record<string, string | undefined> {
  const inherited: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key === 'TEST' || key === 'VITEST' || key.startsWith('VITEST_') || key === 'NODE_PATH' || key === 'NODE_ENV') continue;
    inherited[key] = value;
  }
  return {
    ...inherited,
    OS_DATABASE_URL: undefined, DATABASE_URL: undefined, TURSO_DATABASE_URL: undefined, OS_DATABASE_DRIVER: undefined, OS_ARTIFACT_PATH: undefined,
    OS_HOME: join(home, 'os-home'),
    OS_CLOUD_URL: 'off',
    OS_DISABLE_CONSOLE: '1',
    // The source entry runs in development, which seeds an administrator: then nobody can sign up.
    OS_SEED_ADMIN: '0',
    OS_TELEMETRY_DISABLED: '1',
    OS_AUTH_SECRET: 'os47276-default-datasource-secret-at-least-32-characters',
    OS_SECRET_KEY: '0e2e'.repeat(16),
    OS_DATASOURCE_ENV_CREDENTIALS: 'on',
    OS_DATASOURCE_HOME47276_PASSWORD: PASSWORD,
    NO_COLOR: '1',
  };
}

/** `os start` on `declared`, a person signed in: the metadata save and the two batches, and what the database holds after them. */
async function httpDoors(declared: Record<string, unknown>, home: (project: string) => SqlConfig): Promise<void> {
  const project = scratchDir('project');
  mkdirSync(join(project, 'node_modules', '@objectstack'), { recursive: true });
  symlinkSync(dirname(createRequire(import.meta.url).resolve('@objectstack/spec/package.json')), join(project, 'node_modules', '@objectstack', 'spec'), 'dir');
  const stack = {
    manifest: { id: 'com.example.fx47276', name: 'fx47276', namespace: 'fx47276', version: '1.0.0', type: 'app' },
    datasources: [{ name: 'home47276', ...declared }],
    datasourceMapping: [{ default: true, datasource: 'home47276' }],
    objects: [{ name: ITEM, sharingModel: 'public_read_write', fields: { title: { type: 'text', required: true } } }],
  };
  writeFileSync(join(project, 'objectstack.config.ts'), `import { defineStack } from '@objectstack/spec';\n\nexport default defineStack(${JSON.stringify(stack, null, 2)});\n`);

  const port = await freePort();
  const child = spawn(process.execPath, [CLI, 'start', '--port', String(port)], { cwd: project, env: childEnv(project) });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk: Buffer) => { output += String(chunk); });
  const closed = new Promise<void>((done) => { child.once('close', () => done()); });
  let token: string | undefined;
  const send = async (method: string, path: string, body: unknown): Promise<{ status: number; body: any }> => {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', origin: `http://localhost:${port}`, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    const answer = await res.json() as any;
    token ??= res.headers.get('set-auth-token') ?? answer?.token;
    return { status: res.status, body: answer };
  };
  const batch = (...titles: Array<string | undefined>) => send('POST', `/data/${ITEM}/batch`, {
    operation: 'create', records: titles.map((title) => ({ data: title === undefined ? {} : { title } })), options: { atomic: true },
  });
  try {
    await expect.poll(() => (child.exitCode === null ? output : `exited: ${output}`), { timeout: BOOT_TIMEOUT_MS, interval: 200 })
      .toMatch(/Press Ctrl\+C to stop|^exited/);
    const said = (what: { status: number; body: any }): string => `${JSON.stringify(what.body).slice(0, 800)}\n${output.slice(-1500)}`;
    const person = await send('POST', '/auth/sign-up/email', { email: 'owner@example.test', password: `P${randomBytes(12).toString('hex')}!`, name: 'Owner' });
    expect(person.status, said(person)).toBe(200);
    const made = await send('POST', '/packages', { manifest: { id: 'com.example.fx47276b', name: 'fx47276b', namespace: 'fx47276b', version: '1.0.0', type: 'app' } });
    expect(made.status, said(made)).toBeLessThan(300);

    const saved = await send('PUT', `/meta/flow/${FLOW.name}?package=com.example.fx47276b`, FLOW);
    expect(saved.status, said(saved)).toBe(200);
    const kept = await batch('b1', 'b2');
    expect(kept.status, said(kept)).toBe(200);
    // The second record lacks its required title, so the first goes back too.
    const refused = await batch('gone', undefined);
    expect(refused.status, said(refused)).toBe(207);
    expect(JSON.stringify(refused.body)).toContain('ROLLED_BACK');
  } finally {
    child.kill('SIGTERM');
    await closed;
  }
  expect(output).not.toContain(PASSWORD);

  const own = new SqlDriver(home(project));
  try {
    const knex = own.getKnex();
    expect((await knex(ITEM).select('title')).map((row: { title: string }) => row.title).sort()).toEqual(['b1', 'b2']);
    expect(await knex('sys_metadata').where({ type: 'flow', name: FLOW.name }).select('name')).toHaveLength(1);
  } finally {
    await own.disconnect();
  }
}

describe('a unit of work on a declared default datasource (SQLite)', () => {
  engineCells(() => sqlite(join(scratchDir('home'), 'home.db')));

  it('`os start` saves metadata and runs an atomic batch there, declared by filename', async () => {
    await httpDoors({ driver: 'sqlite', config: { filename: './home.db' } }, (project) => sqlite(join(project, 'home.db')));
  }, CASE_TIMEOUT_MS);
});

if (!PG_URL) {
  describe('a unit of work on a declared default datasource (live postgres)', () => {
    it.skipIf(!EXPECT_LIVE_DIALECTS)('is provisioned — set OS_TEST_POSTGRES_URL to run this cell', () => {
      expect.fail('OS_TEST_POSTGRES_URL is unset while OS_EXPECT_LIVE_DIALECT_MATRIX=1: this cell must not be skipped.');
    });
  });
} else {
  describe('a unit of work on a declared default datasource (live postgres)', () => {
    const { hostname, port } = new URL(PG_URL);
    const at = Number(port || 5432);
    engineCells(() => reached(DATABASES.engine));

    it('`os start` saves metadata and runs an atomic batch there, declared by url', async () => {
      await httpDoors({ driver: 'postgres', config: { url: `postgresql://${LOGIN}@${hostname}:${at}/${DATABASES.url}` } }, () => reached(DATABASES.url));
    }, CASE_TIMEOUT_MS);

    it('`os start` saves metadata and runs an atomic batch there, declared by host and port', async () => {
      await httpDoors({ driver: 'postgres', config: { host: hostname, port: at, database: DATABASES.hostPort, username: LOGIN } }, () => reached(DATABASES.hostPort));
    }, CASE_TIMEOUT_MS);
  });
}
