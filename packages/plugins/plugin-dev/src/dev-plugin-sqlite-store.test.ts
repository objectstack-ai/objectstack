// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * DevPlugin's database is a real in-memory SQLite (#47612).
 *
 * Every boot here is real: a kernel, the engine, the datasource plugin, auth
 * and security. The sibling suites mock those packages away, so none of them
 * would notice a stack whose tables were never created.
 *
 * `@objectstack/organizations` is the one stand-in. No framework package may
 * declare it (ADR-0132), and without it a walled posture is refused before the
 * database is asked for.
 */

// Paid here, at collection, rather than inside the first test's clock.
import '@objectstack/objectql';
import '@objectstack/runtime';
import '@objectstack/plugin-auth';
import '@objectstack/plugin-security';
import '@objectstack/plugin-sharing';
import '@objectstack/service-realtime';
import '@objectstack/service-storage';
import '@objectstack/service-i18n';
import '@objectstack/plugin-hono-server';
import '@objectstack/rest';
import '@objectstack/setup';
import '@objectstack/account';
import '@objectstack/workbench';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { DefaultDatasourcePlugin, DriverPlugin } from '@objectstack/runtime';
import { DevPlugin } from './dev-plugin';

/** What the organizations stand-in does at its `init()`, where a test needs more than its service. */
const organizations = vi.hoisted(() => ({ onInit: undefined as undefined | ((ctx: any) => void) }));
vi.mock('@objectstack/organizations', () => ({
  OrganizationsPlugin: class {
    name = 'com.objectstack.plugin.organizations';
    version = '1.0.0';
    async init(ctx: { registerService(name: string, service: unknown): void }) {
      organizations.onInit?.(ctx);
      ctx.registerService('org-scoping', { supportedPostures: ['isolated'] });
    }
  },
}));

const stack = {
  manifest: { id: 'com.example.notes', name: 'notes', namespace: 'notes', version: '1.0.0', type: 'app' },
  objects: [{ name: 'notes_note', label: 'Note', fields: { title: { type: 'text', label: 'Title' } } }],
};
const SYSTEM = { isSystem: true, positions: [], permissions: [] };

/** No listener and no files: what is left is the engine, the database, the app, auth and security. */
const services = { server: false, rest: false, dispatcher: false, storage: false, realtime: false, setup: false };

let kernel: ObjectKernel | undefined;
let devPlugin: DevPlugin;
async function boot(options: Record<string, unknown> = {}, before: unknown[] = [], after: unknown[] = []): Promise<any> {
  kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  for (const plugin of before) await kernel.use(plugin as never);
  devPlugin = new DevPlugin({ seedAdminUser: false, services, stack, ...options });
  await kernel.use(devPlugin as never);
  for (const plugin of after) await kernel.use(plugin as never);
  await kernel.bootstrap();
  return kernel.getServiceAsync('objectql');
}

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('OS_TENANCY_POSTURE', 'single');
  vi.stubEnv('OS_MULTI_ORG_ENABLED', undefined);
  // AuthPlugin refuses a walled posture without one.
  vi.stubEnv('OS_PLATFORM_OWNER_EMAIL', 'owner@example.com');
  vi.stubEnv('OS_SEED_ADMIN', '0');
});
afterEach(async () => {
  await kernel?.shutdown().catch(() => {});
  kernel = undefined;
  organizations.onInit = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('DevPlugin stores records in an in-memory SQLite', () => {
  // The in-memory document driver this replaced refused to be built under a
  // walled posture, and the stack ran on with no database at all.
  it.each(['single', 'isolated'])('tenancy posture %s: the app\'s table exists, and a record is written and read back', async (posture) => {
    vi.stubEnv('OS_TENANCY_POSTURE', posture);
    const ql = await boot();

    const driver = ql.getDriverForObject('notes_note');
    const tables = await driver.execute("select name from sqlite_master where type = 'table' and name = 'notes_note'");
    expect(JSON.stringify(tables)).toContain('notes_note');

    const organization = await ql.insert('sys_organization', { name: 'Acme', slug: 'acme' }, { context: SYSTEM });
    const context = { ...SYSTEM, tenantId: String(organization.id) };
    await ql.insert('notes_note', { title: 'first' }, { context });
    const rows = await ql.find('notes_note', { where: {}, context });
    expect(rows.map((r: { title: string }) => r.title)).toEqual(['first']);
  }, 60_000);

  it('two stacks share nothing, and stopping one closes its database', async () => {
    const first = await boot();
    const firstKernel = kernel!;
    const second = await boot();
    await second.insert('notes_note', { title: 'second' }, { context: SYSTEM });
    expect(await first.find('notes_note', { where: {}, context: SYSTEM })).toEqual([]);

    const driver = first.getDriverForObject('notes_note');
    await firstKernel.shutdown();
    await expect(driver.execute('select 1')).rejects.toThrow();
  }, 60_000);

  it('a boot refused after the database opened closes it', async () => {
    vi.stubEnv('OS_TENANCY_POSTURE', 'isolated');
    let driver: any;
    organizations.onInit = (ctx) => {
      const engine = ctx.getService('data');
      driver = engine.getDriverByName(engine.getDefaultDriverName());
      throw new Error('no licence');
    };
    await expect(boot()).rejects.toThrow('no licence');
    expect(driver).toBeDefined();
    await expect(driver.execute('select 1')).rejects.toThrow();
  }, 60_000);

  it('an engine that comes with extraPlugins gets the database too', async () => {
    // Auth and security read the engine at their own `init()`, so this
    // composition exists only without them.
    const ql = await boot({
      services: { ...services, objectql: false, auth: false, security: false },
      extraPlugins: [new ObjectQLPlugin()],
    });
    const driver = ql.getDriverByName(ql.getDefaultDriverName());
    expect(await driver.execute('select 1 as one')).toBeDefined();
  }, 60_000);

  it('with no engine at all it says that no database was opened', async () => {
    const lines: string[] = [];
    const log = (message: string) => { lines.push(message); };
    const ctx = {
      logger: { debug: log, info: log, warn: log, error: log },
      getService: () => { throw new Error('not registered'); },
      registerService: () => {},
      hook: () => {},
    };
    const off = Object.fromEntries(['objectql', 'auth', 'security', 'i18n', 'sharing'].map((name) => [name, false]));
    await new DevPlugin({ seedAdminUser: false, services: { ...services, ...off } }).init(ctx as never);
    expect(lines.join('\n')).toContain('DevPlugin opened no database');
    expect(lines.join('\n')).not.toContain('Database enabled');
  }, 60_000);

  it('a database that OS_ALLOW_DRIVER_CONNECT_FAILURE let go is not followed by closing the host\'s', async () => {
    const native = (await boot()).getDriverForObject('notes_note');
    await kernel!.shutdown();
    vi.stubEnv('OS_ALLOW_DRIVER_CONNECT_FAILURE', '1');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Object.getPrototypeOf(native), 'connect').mockRejectedValueOnce(
      Object.assign(new Error('refused'), { code: 'EACCES' }),
    );
    const driver = new native.constructor({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    const ql = await boot({}, [], [new DriverPlugin(driver)]);
    expect(ql.getDriverForObject('notes_note')).toBe(driver);
    await devPlugin.destroy();
    expect(await driver.execute('select 1 as one')).toBeDefined();
  }, 60_000);

  describe('a host that brings its own database keeps it', () => {
    /** The host's database is told apart by its file; DevPlugin's has none. */
    let file: string;
    const host = () => new DefaultDatasourcePlugin({ driver: 'sqlite', config: { filename: file } }, { dev: true });
    const databaseFile = async (driver: any) => JSON.stringify(await driver.execute('pragma database_list'));
    const hostEngine = { ...services, objectql: false };

    beforeEach(() => { file = join(mkdtempSync(join(tmpdir(), 'os-47612-')), 'host.db'); });
    afterEach(async () => {
      await kernel?.shutdown().catch(() => {});
      rmSync(dirname(file), { recursive: true, force: true });
    });

    it.each(['before', 'after'])('registered %s DevPlugin, which neither opens one nor closes it', async (side) => {
      const mounted = [new ObjectQLPlugin(), host()];
      const ql = await (side === 'before' ? boot({ services: hostEngine }, mounted) : boot({ services: hostEngine }, [], mounted));
      const driver = ql.getDriverForObject('notes_note');
      expect(await databaseFile(driver)).toContain('host.db');
      await devPlugin.destroy();
      expect(await driver.execute('select 1 as one')).toBeDefined();
      expect(ql.getDefaultDriverName()).toBe(driver.name);
    }, 60_000);

    it('as a driver service published before DevPlugin', async () => {
      const native = (await boot()).getDriverForObject('notes_note');
      await kernel!.shutdown();
      const driver = new native.constructor({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
      const ql = await boot({}, [new DriverPlugin(driver)]);
      expect(ql.getDriverForObject('notes_note')).toBe(driver);
    }, 60_000);

    it('passed in extraPlugins, beside the engine DevPlugin brings', async () => {
      const ql = await boot({ extraPlugins: [host()] });
      expect(await databaseFile(ql.getDriverForObject('notes_note'))).toContain('host.db');
    }, 60_000);
  });

  it('runs on wasm SQLite when the native build cannot load, and refuses to start when neither can', async () => {
    const native = (await boot()).getDriverForObject('notes_note');
    // Where `better-sqlite3` loads its addon; wasm SQLite's client is another class.
    vi.spyOn(Object.getPrototypeOf(native.knex.client), 'acquireRawConnection').mockRejectedValue(
      Object.assign(new Error("Cannot find module '/x/better_sqlite3.node'"), { code: 'MODULE_NOT_FOUND' }),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await kernel!.shutdown();

    const wasmStack = await boot();
    const wasm = wasmStack.getDriverForObject('notes_note');
    expect(Object.getPrototypeOf(wasm)).not.toBe(Object.getPrototypeOf(native));
    expect(warn.mock.calls.flat().join('\n')).toContain('dev using wasm SQLite');
    await wasmStack.insert('notes_note', { title: 'on wasm' }, { context: SYSTEM });
    expect(await wasmStack.find('notes_note', { where: {}, context: SYSTEM })).toHaveLength(1);
    await kernel!.shutdown();

    vi.spyOn(Object.getPrototypeOf(wasm), 'connect').mockRejectedValue(new Error('sql-wasm.wasm could not be read'));
    const message = await boot().then(() => 'started', (e: Error) => e.message);
    expect(message).toContain('neither build of SQLite can be loaded');
    expect(message).toContain('npm rebuild better-sqlite3');
    expect(message).toContain('npm install @objectstack/driver-sqlite-wasm');
  }, 60_000);
});
