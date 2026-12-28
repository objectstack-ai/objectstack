// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #46604 — the database an operator names wins over the default datasource the
// project declares. The boot opened and printed the operator's URL, and the
// tables, the records and the migrations went to the declared datasource.
//
// The boots are the real one, `createStandaloneStack` over a compiled artifact
// on a real kernel, each datasource its own SQLite file: which file holds a
// table is the whole question.

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  namedDatabaseRefusal,
  operatorNamedDatabaseNotice,
  yieldDefaultRules,
  type OperatorNamedDatabase,
} from './operator-named-database.js';
import { AppPlugin } from './app-plugin.js';
import { createStandaloneStack, type StandaloneStackConfig } from './standalone-stack.js';
import { Runtime } from './runtime.js';

// Pay the first transform of these at module load, outside the clocked bodies.
import '@objectstack/driver-sql';
import '@objectstack/metadata';
import '@objectstack/objectql';
import '@objectstack/service-datasource';

const BOOT_TIMEOUT = 60_000;
const ENV_KEYS = ['OS_DATABASE_URL', 'DATABASE_URL', 'TURSO_DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME'];

const named = (url: string): OperatorNamedDatabase => ({ url, announced: false });
const pg = (name: string, url: string) => ({ name, driver: 'postgres', config: { url } });

describe('[#46604] yieldDefaultRules', () => {
  const HOME = pg('qa_home', 'postgres://app@db.internal/home');
  const OTHER = named('postgres://ops:s3cret@db.internal/other');

  it('sends what the default rule covers to `default`, and leaves every rule that names objects', () => {
    const rules = [
      { objectPattern: 'side_*', datasource: 'qa_side' },
      { namespace: 'crm', datasource: 'qa_home' },
      { default: true, datasource: 'qa_home', priority: 900 },
    ];
    expect(yieldDefaultRules(rules, [HOME], OTHER)).toEqual({
      rules: [rules[0], rules[1], { default: true, datasource: 'default', priority: 900 }],
      yielded: ['qa_home'],
    });
  });

  it('a default rule that also names objects keeps those where it put them', () => {
    const { rules } = yieldDefaultRules([{ default: true, namespace: 'crm', datasource: 'qa_home', priority: 5 }], [HOME], OTHER);
    expect(rules).toEqual([
      { default: undefined, namespace: 'crm', datasource: 'qa_home', priority: 5 },
      { default: true, datasource: 'default', priority: 5 },
    ]);
  });

  it('overrides nothing when the declared default is the database the operator named', () => {
    const rules = [{ default: true, datasource: 'qa_home' }];
    for (const url of [
      'postgres://app@db.internal/home',
      'postgresql://ops:s3cret@DB.internal:5432/home?sslmode=require',
    ]) {
      expect(yieldDefaultRules(rules, [HOME], named(url)), url).toEqual({ rules, yielded: [] });
    }
    const file = { name: 'qa_home', driver: 'sqlite', config: { filename: './data/home.db' } };
    expect(yieldDefaultRules(rules, [file], named('file:./data/home.db')).yielded).toEqual([]);
  });

  it('tells apart two databases that share a server, and two schemas of one database', () => {
    const rules = [{ default: true, datasource: 'qa_home' }];
    for (const url of [
      'postgres://app@db.internal:5433/home',
      'postgres://app@db.internal/home?schema=qa',
      'mysql://app@db.internal/home',
    ]) {
      expect(yieldDefaultRules(rules, [HOME], named(url)).yielded, url).toEqual(['qa_home']);
    }
    // Two private in-memory databases are never one.
    const memory = { name: 'qa_home', driver: 'sqlite', config: { filename: ':memory:' } };
    expect(yieldDefaultRules(rules, [memory], named(':memory:')).yielded).toEqual(['qa_home']);
  });

  it('the notice names the datasource and what to do, and no address', () => {
    const notice = operatorNamedDatabaseNotice(['qa_home']);
    expect(notice).toContain("'qa_home'");
    expect(notice).toContain('name no database');
    for (const source of ['--database-url', '--fresh', 'OS_DATABASE_URL', ' DATABASE_URL', 'TURSO_DATABASE_URL']) {
      expect(notice).toContain(source);
    }
    expect(notice).not.toMatch(/:\/\//);
  });
});

describe('[#46604] namedDatabaseRefusal', () => {
  const HOME = pg('qa_home', 'postgres://app@db.internal/home');
  const OTHER = named('postgres://ops:s3cret@db.internal/other');
  const engine = (objects: Array<{ name: string; external?: unknown }>, routes: Record<string, string | undefined>) => ({
    registry: { getAllObjects: () => objects },
    resolveEffectiveDatasource: (name: string) => routes[name],
  });

  it('a federated object is no reason to go on: the platform never writes its table', () => {
    const placed = { name: 'fx_thing' };
    const federated = { name: 'fx_remote', external: { remoteName: 'remote' } };
    const routes = { fx_thing: 'qa_home', fx_remote: undefined };
    const refusal = namedDatabaseRefusal(engine([federated, placed], routes), [HOME], OTHER);
    expect(refusal).toContain("'qa_home'");
    expect(refusal).not.toContain('s3cret');
    // Control: the same object, managed, rides the named database.
    expect(namedDatabaseRefusal(engine([{ name: 'fx_remote' }, placed], routes), [HOME], OTHER)).toBeNull();
  });
});

describe('[#46604] a boot keeps its objects in the database the operator named', () => {
  let root: string;
  let runtime: Runtime | undefined;
  let output: string[];

  beforeEach(() => {
    for (const key of ENV_KEYS) vi.stubEnv(key, undefined as never);
    root = mkdtempSync(join(tmpdir(), 'os-46604-'));
    output = [];
    const capture = (...args: unknown[]) => { output.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')); };
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, level).mockImplementation(capture);
    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, 'write').mockImplementation(((chunk: unknown) => { capture(String(chunk)); return true; }) as never);
    }
  });

  afterEach(async () => {
    try { await runtime?.getKernel().shutdown(); } catch { /* a refused boot has rolled back already */ }
    runtime = undefined;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  const file = (name: string) => join(root, `${name}.db`);

  async function boot(datasourceMapping: unknown[], config: Partial<StandaloneStackConfig>, more: unknown[] = []): Promise<void> {
    const artifactPath = join(root, 'objectstack.json');
    writeFileSync(artifactPath, JSON.stringify({
      manifest: { id: 'com.test.named', name: 'Named database', version: '1.0.0', type: 'app' },
      objects: ['fx_thing', 'fx_side_note'].map((name) => ({ name, label: name, fields: { title: { type: 'text' } } })),
      datasources: ['qa_home', 'qa_side'].map((name) => ({ name, driver: 'sqlite', config: { filename: file(name) } })),
      datasourceMapping,
    }));
    const stack = await createStandaloneStack({ projectRoot: root, artifactPath, ...config } as StandaloneStackConfig);
    runtime = new Runtime({ cluster: false });
    const { DatasourceAdminServicePlugin, createDefaultDatasourceDriverFactory } = await import('@objectstack/service-datasource');
    for (const plugin of [...stack.plugins, ...more]) await runtime.getKernel().use(plugin as never);
    if (!stack.plugins.some((p: any) => p?.constructor?.name === 'DatasourceAdminServicePlugin')) {
      await runtime.getKernel().use(new DatasourceAdminServicePlugin({ driverFactory: createDefaultDatasourceDriverFactory() }) as never);
    }
    await runtime.getKernel().bootstrap();
  }

  /** The app's tables a database file holds; `null` when no such file was made. */
  async function appTables(name: string): Promise<string[] | null> {
    if (!existsSync(file(name))) return null;
    const { SqlDriver } = await import('@objectstack/driver-sql');
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file(name) }, useNullAsDefault: true });
    try {
      const rows = await driver.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'fx_%' ORDER BY name") as Array<{ name: string }>;
      return rows.map((r) => r.name);
    } finally {
      await driver.disconnect();
    }
  }

  const notices = () => output.filter((line) => line.includes('The database named on this run')).length;
  const DEFAULT_RULES = [{ objectPattern: 'fx_side*', datasource: 'qa_side' }, { default: true, datasource: 'qa_home' }];

  it('an explicit URL takes what the default rule covers; an object mapped by name stays', async () => {
    await boot(DEFAULT_RULES, { databaseUrl: `file:${file('named')}` });
    expect(await appTables('named')).toEqual(['fx_thing']);
    expect(await appTables('qa_side')).toEqual(['fx_side_note']);
    expect(await appTables('qa_home'), 'the declared default was opened').toBeNull();
    expect(notices()).toBe(1);
  }, BOOT_TIMEOUT);

  it('says so once, also when a second app of the boot has a default rule', async () => {
    const second = new AppPlugin({
      manifest: { id: 'com.test.named.second', name: 'Second', version: '1.0.0' },
      objects: [],
      datasources: [{ name: 'qa_home', driver: 'sqlite', config: { filename: file('qa_home') } }],
      datasourceMapping: DEFAULT_RULES,
    });
    await boot(DEFAULT_RULES, { databaseUrl: `file:${file('named')}` }, [second]);
    expect(await appTables('named')).toEqual(['fx_thing']);
    expect(notices()).toBe(1);
  }, BOOT_TIMEOUT);

  it('OS_DATABASE_URL does the same', async () => {
    vi.stubEnv('OS_DATABASE_URL', `file:${file('named')}`);
    await boot(DEFAULT_RULES, {});
    expect(await appTables('named')).toEqual(['fx_thing']);
    expect(await appTables('qa_home')).toBeNull();
  }, BOOT_TIMEOUT);

  it('control: with no database named, the declared default holds them, silently', async () => {
    await boot(DEFAULT_RULES, {});
    expect(await appTables('qa_home')).toEqual(['fx_thing']);
    expect(await appTables('qa_side')).toEqual(['fx_side_note']);
    expect(notices()).toBe(0);
  }, BOOT_TIMEOUT);

  it('control: a URL the host resolved from the project itself overrides nothing', async () => {
    await boot(DEFAULT_RULES, { databaseUrl: `file:${file('named')}`, databaseUrlFromProject: true });
    expect(await appTables('qa_home')).toEqual(['fx_thing']);
    expect(notices()).toBe(0);
  }, BOOT_TIMEOUT);

  it('refuses, before it makes a file or a table, when rules by name leave the named database nothing', async () => {
    await expect(boot([{ objectPattern: '*', datasource: 'qa_home' }], { databaseUrl: `file:${file('named')}` }))
      .rejects.toThrow(/would hold none of this project's objects.*'qa_home'/s);
    expect(await appTables('qa_home')).toBeNull();
    expect(await appTables('named') ?? []).toEqual([]);
  }, BOOT_TIMEOUT);

  it('the same rules boot when both name one database', async () => {
    await boot([{ objectPattern: '*', datasource: 'qa_home' }], { databaseUrl: `file:${file('qa_home')}` });
    expect(await appTables('qa_home')).toEqual(['fx_side_note', 'fx_thing']);
  }, BOOT_TIMEOUT);
});
