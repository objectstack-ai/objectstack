// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 50 — spawns the real producer once per single-cause fixture: five `os serve` boots, started together in one beforeAll (an OData plugin alone, one beside a DefaultDatasourcePlugin, one beside the stack's own DriverPlugin, one custom driver that is both the store and an external datasource, one in production with no database URL); slowest CI reading 39.33 s (scheduled run 51840539085) x 1.25, rounded up

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { defineStackSourceFromLiteral, linkSpec } from './helpers/define-stack-fixture.js';
import {
  childEnv,
  CLI,
  E2E_AUTH_SECRET,
  E2E_SECRET_KEY,
  KERNEL_ASSIGNED_PORT,
  probeThroughChild,
  readKernelAssignedPort,
  requireBuiltCli,
  RUN_JS_RESOLVES_FROM_DIST,
} from './helpers/serve-process.js';

/**
 * Which plugin is the platform's own store, when one of them is an external
 * service's driver.
 *
 * ## The defect
 *
 * `os serve` builds the default database unless `plugins[]` already provides a
 * store, and a plugin counted by its NAME. `createODataDriverPlugin` is named
 * `com.objectstack.driver-odata.<name>`, so a stack that added an ERP service as
 * the docs show got no database, `OS_DATABASE_URL` included. The engine made
 * the service its default driver, the platform's tables were looked up in it,
 * and the boot exited 1 naming the protocol-19 switch, which had nothing to do
 * with it.
 *
 * ## What is pinned, one boot per cause
 *
 *  1. an OData plugin alone ⇒ the platform's tables are in `OS_DATABASE_URL`,
 *     the bound object is read from the service, and the service is never asked
 *     for a platform table;
 *  2. a `DefaultDatasourcePlugin` beside it ⇒ that one is the only database;
 *  3. the stack's own `DriverPlugin` beside it ⇒ that one is the only database;
 *  4. one custom driver that is the stack's only store AND serves the datasource
 *     it declares `external` ⇒ still the only database: a second one would become
 *     the default and leave the stack's users and records behind;
 *  5. production with no URL ⇒ refused for having no storage, with the remedy.
 *
 * The decision for every other store shape is pinned function-level in
 * `src/utils/stack-collections.test.ts`.
 */

const HERE = resolve(fileURLToPath(import.meta.url), '..');
/** `bin/run.js` — production posture, which `bin/run-dev.js` cannot give (it pins development). */
const RUN_JS = resolve(HERE, '../bin/run.js');
const READY_BANNER_TAIL = /Press Ctrl\+C to stop/;

/** What every boot names in `OS_DATABASE_URL`, and the database a fixture's own plugin holds. */
const PLATFORM_DB = 'platform.db';
const OWN_DB = 'own.db';

type BootChild = ChildProcessByStdio<null, Readable, Readable>;

interface Boot {
  child: BootChild;
  dir: string;
  ready: boolean;
  exitCode: number | null;
  output: () => string;
}

const children: BootChild[] = [];
const asked: string[] = [];
let root: string;
let service: Server;
let serviceRoot: string;

const METADATA = `<?xml version="1.0" encoding="utf-8"?>
<edmx:Edmx xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx" Version="4.0"><edmx:DataServices>
<Schema xmlns="http://docs.oasis-open.org/odata/ns/edm" Namespace="Sales">
<EntityType Name="Order"><Key><PropertyRef Name="SalesOrderID"/></Key>
<Property Name="SalesOrderID" Type="Edm.String" Nullable="false"/><Property Name="CustomerName" Type="Edm.String"/></EntityType>
<EntityContainer Name="Container"><EntitySet Name="SalesOrders" EntityType="Sales.Order"/></EntityContainer>
</Schema></edmx:DataServices></edmx:Edmx>`;

/** A local stand-in for the ERP: one entity set of one row, 404 for anything else. */
async function startService(): Promise<void> {
  service = createServer((req, res) => {
    const url = req.url ?? '';
    asked.push(url);
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url === '/svc/$metadata') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(METADATA);
    } else if (url === '/svc/') json(200, { value: [{ name: 'SalesOrders', url: 'SalesOrders' }] });
    else if (url.startsWith('/svc/SalesOrders')) json(200, { value: [{ SalesOrderID: 'SO-1', CustomerName: 'Contoso' }] });
    else json(404, { error: { code: '404', message: 'no such entity set' } });
  });
  await new Promise<void>((done) => { service.listen(0, '127.0.0.1', done); });
  serviceRoot = `http://127.0.0.1:${(service.address() as AddressInfo).port}/svc/`;
}

/** Make a workspace package this one depends on resolvable from `dir`, as `linkSpec` does for spec. */
function link(dir: string, name: string): void {
  let pkgRoot = dirname(createRequire(import.meta.url).resolve(`@objectstack/${name}`));
  while (!existsSync(join(pkgRoot, 'package.json'))) {
    if (dirname(pkgRoot) === pkgRoot) throw new Error(`@objectstack/${name} resolved to no package root`);
    pkgRoot = dirname(pkgRoot);
  }
  symlinkSync(pkgRoot, join(dir, 'node_modules', '@objectstack', name), 'dir');
}

/** The docs' shape: one object of the app's own, one bound to datasource `erp`, which the OData plugin serves by default. */
function project(name: string, store = '', erp = `createODataDriverPlugin({ name: 'erp', serviceRoot: ${JSON.stringify(serviceRoot)} })`): string {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: `fx-${name}`, private: true, type: 'module' }));
  const stack = `{
    manifest: { id: 'com.example.sales', namespace: 'sales', name: 'Sales', version: '1.0.0', type: 'app' },
    datasources: [{
      name: 'erp', label: 'ERP', driver: 'erp', schemaMode: 'external', config: {},
      external: { validation: { onMismatch: 'warn', checkOnBoot: false } },
    }],
    objects: [
      { name: 'sales_note', label: 'Note', sharingModel: 'public_read_write', fields: { title: { type: 'text', label: 'Title' } } },
      {
        name: 'sales_order', label: 'Order', datasource: 'erp', sharingModel: 'public_read',
        external: { remoteName: 'SalesOrders', columnMap: { SalesOrderID: 'order_number', CustomerName: 'customer_name' } },
        fields: { order_number: { type: 'text', label: 'Order' }, customer_name: { type: 'text', label: 'Customer' } },
      },
    ],
    plugins: [${store} ${erp}],
  }`;
  writeFileSync(
    join(dir, 'objectstack.config.ts'),
    "import { createODataDriverPlugin } from '@objectstack/driver-odata';\n"
      + "import { DefaultDatasourcePlugin, DriverPlugin } from '@objectstack/runtime';\n"
      + "import { SqlDriver } from '@objectstack/driver-sql';\n"
      + defineStackSourceFromLiteral(stack),
  );
  linkSpec(dir);
  for (const name of ['driver-odata', 'driver-sql', 'runtime']) link(dir, name);
  return dir;
}

/** Resolves on the complete banner (the child stays up) or on the child's exit. */
function settled(child: BootChild, dir: string): Promise<Boot> {
  children.push(child);
  let out = '';
  return new Promise<Boot>((done, fail) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error(`serve neither printed its complete banner nor exited\n--- output ---\n${out}`));
    }, 150_000);
    const finish = (ready: boolean, exitCode: number | null) => {
      clearTimeout(timer);
      done({ child, dir, ready, exitCode, output: () => out });
    };
    const onData = (d: unknown) => {
      out += String(d);
      if (READY_BANNER_TAIL.test(out)) finish(true, null);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => finish(false, code));
  });
}

function bootDev(dir: string): Promise<Boot> {
  const child = spawn(process.execPath, [CLI, 'serve', 'objectstack.config.ts', '--port', KERNEL_ASSIGNED_PORT], {
    cwd: dir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv({
      NO_COLOR: '1',
      OS_LOG_LEVEL: '',
      OS_DISABLE_CONSOLE: '1',
      OS_CLOUD_URL: 'off',
      OS_SECRET_KEY: E2E_SECRET_KEY,
      OS_DATABASE_URL: `file:./${PLATFORM_DB}`,
      OS_DATABASE_DRIVER: undefined,
    }),
  }) as BootChild;
  return settled(child, dir);
}

function bootProductionWithoutUrl(dir: string): Promise<Boot> {
  const child = spawn(process.execPath, [RUN_JS, 'serve', 'objectstack.config.ts', '--port', KERNEL_ASSIGNED_PORT], {
    cwd: dir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv({
      NO_COLOR: '1',
      OS_LOG_LEVEL: '',
      OS_DISABLE_CONSOLE: '1',
      OS_CLOUD_URL: 'off',
      OS_HOME: join(dir, '.os-home'),
      OS_SECRET_KEY: E2E_SECRET_KEY,
      OS_AUTH_SECRET: E2E_AUTH_SECRET,
      OS_DATABASE_URL: undefined,
      DATABASE_URL: undefined,
      OS_DATABASE_DRIVER: undefined,
      OS_TENANCY_POSTURE: undefined,
      OS_MULTI_ORG_ENABLED: undefined,
      // Truly unset: production posture, and oclif resolves the command from `dist/`.
      NODE_ENV: undefined,
    }),
  }) as BootChild;
  return settled(child, dir);
}

/** The tables of a SQLite file, or `null` when no boot created the file. */
function tablesOf(dir: string, file: string): string[] | null {
  const path = join(dir, file);
  if (!existsSync(path)) return null;
  const db = new Database(path, { readonly: true });
  try {
    return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((t) => t.name);
  } finally {
    db.close();
  }
}

async function call(boot: Boot, path: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const port = readKernelAssignedPort(boot.output(), 'os serve');
  if (port instanceof Error) throw port;
  return probeThroughChild(
    { child: boot.child, transcript: boot.output, label: 'odata-only-stack-45254', what: `${init?.method ?? 'GET'} ${path}` },
    async () => {
      const res = await fetch(`http://localhost:${port}/api/v1${path}`, init);
      return { status: res.status, body: await res.json() };
    },
  );
}

describe('os serve — an external service\'s driver is not the platform\'s own store', () => {
  let odataOnly: Boot;
  let besideDefaultDatasource: Boot;
  let besideOwnDriver: Boot;
  let loneCustomDriver: Boot;
  let production: Boot;

  beforeAll(async () => {
    requireBuiltCli(RUN_JS_RESOLVES_FROM_DIST);
    root = mkdtempSync(join(tmpdir(), 'os-serve-external-driver-'));
    await startService();
    const alone = project('alone');
    const withDefault = project('default-datasource', `new DefaultDatasourcePlugin({ driver: 'sqlite', config: { filename: './${OWN_DB}' } }),`);
    const ownDriver = `new SqlDriver({ client: 'better-sqlite3', connection: { filename: './${OWN_DB}' }, useNullAsDefault: true })`;
    const withDriver = project('own-driver', `new DriverPlugin(${ownDriver}),`);
    const lone = project('lone-custom-driver', '', `new DriverPlugin(Object.defineProperty(${ownDriver}, 'name', { value: 'erp' }))`);
    const inProduction = project('production');
    [odataOnly, besideDefaultDatasource, besideOwnDriver, loneCustomDriver, production] = await Promise.all([
      bootDev(alone), bootDev(withDefault), bootDev(withDriver), bootDev(lone), bootProductionWithoutUrl(inProduction),
    ]);
  }, 240_000);

  afterAll(() => {
    for (const child of children) {
      try { child.kill('SIGTERM'); } catch { /* already gone */ }
    }
    service?.close();
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it('an OData plugin alone boots ready, with the platform\'s tables in OS_DATABASE_URL', async () => {
    const seen = `\n--- output ---\n${odataOnly.output()}`;
    expect(odataOnly.ready, `the boot did not reach its banner (exit ${odataOnly.exitCode})${seen}`).toBe(true);
    const ready = await call(odataOnly, '/ready');
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    expect(ready.body.data).toEqual({ status: 'ready', state: 'running' });

    const tables = tablesOf(odataOnly.dir, PLATFORM_DB);
    expect(tables).toEqual(expect.arrayContaining(['sys_migration', 'sys_organization', 'sales_note']));
    expect(tables).not.toContain('sales_order');
  });

  it('and reads the bound object from the service, which is asked for no platform table', async () => {
    const signIn = await call(odataOnly, '/auth/sign-in/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin@objectos.ai', password: 'admin123' }),
    });
    expect(signIn.status, JSON.stringify(signIn.body)).toBe(200);
    const orders = await call(odataOnly, '/data/sales_order', { headers: { authorization: `Bearer ${signIn.body.token}` } });
    expect(orders.status, JSON.stringify(orders.body)).toBe(200);
    expect(JSON.stringify(orders.body)).toContain('Contoso');
    expect(asked.some((url) => url.startsWith('/svc/SalesOrders'))).toBe(true);
    expect(asked.filter((url) => url.includes('sys_'))).toEqual([]);
  });

  it.each([
    ['a DefaultDatasourcePlugin beside it', () => besideDefaultDatasource],
    ['the stack\'s own DriverPlugin beside it', () => besideOwnDriver],
    ['a lone custom driver that also serves the external datasource', () => loneCustomDriver],
  ])('%s stays the one database', (_store, boot) => {
    const { ready, dir, output, exitCode } = boot();
    expect(ready, `the boot did not reach its banner (exit ${exitCode})\n--- output ---\n${output()}`).toBe(true);
    expect(tablesOf(dir, OWN_DB)).toEqual(expect.arrayContaining(['sys_organization', 'sales_note']));
    expect(tablesOf(dir, PLATFORM_DB), 'a second database was built beside the stack\'s own').toBeNull();
  });

  it('production with no database URL is refused for its storage, not for the protocol switch', () => {
    const seen = `\n--- output ---\n${production.output()}`;
    expect(production.ready, `a boot with no store reached its banner${seen}`).toBe(false);
    expect(production.exitCode, seen).toBe(1);
    expect(production.output()).toContain('Refusing to boot: this production serve has no storage');
    expect(production.output()).toContain('OS_DATABASE_URL');
    expect(production.output()).not.toContain('FORM_TYPE_SWITCH_REQUIRED');
  });
});
