// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#48252] An uninstall drops a package's tables in the datasource the records
// are in, with the real plugins over sqlite files:
//
//  - an object that names a datasource, one that follows its package's default,
//    and one whose records kept it in the main database;
//  - a table another package's definition still uses, and an external
//    datasource's table, stay;
//  - a table that could not be dropped is named with its datasource.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Runtime } from './runtime.js';
import { DriverPlugin } from './driver-plugin.js';
// Paid at module load, not inside a clocked `it()` (`scripts/check-test-source-alias.mjs`).
import '@objectstack/metadata';
import { SqlDriver } from '@objectstack/driver-sql';
import { type ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { type IDatasourceAdminService, DatasourceAdminServicePlugin, createDefaultDatasourceDriverFactory } from '@objectstack/service-datasource';
import { PackageServicePlugin } from '@objectstack/service-package';

const TIMEOUT = 60_000;
const ID = 'com.example.own';
const DB = 'com.example.db';
const asSystem = { context: { isSystem: true } };

const kernels: Array<{ shutdown?: () => Promise<void> }> = [];
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'os-48252-')); });
afterEach(async () => {
  vi.restoreAllMocks();
  for (const kernel of kernels.splice(0)) await kernel.shutdown?.().catch(() => undefined);
  rmSync(dir, { recursive: true, force: true });
});

async function boot(disabled: string[] = []) {
  const main = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'main.db') }, useNullAsDefault: true });
  const kernel = new Runtime({ cluster: false }).getKernel();
  kernels.push(kernel as never);
  await kernel.use(new DriverPlugin(main));
  await kernel.use(new ObjectQLPlugin());
  await kernel.use({
    name: 'test.disabled-packages', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
    init: async (ctx: { getService(name: 'objectql'): ObjectQL }) => { ctx.getService('objectql').registry.setInitialDisabledPackageIds(disabled); },
  } as never);
  await kernel.use(new PackageServicePlugin());
  await kernel.use(new DatasourceAdminServicePlugin({ driverFactory: createDefaultDatasourceDriverFactory() }));
  await kernel.bootstrap();
  const ql = kernel.getService<ObjectQL>('objectql');
  const admin = kernel.getService<IDatasourceAdminService>('datasource-admin');
  const protocol = kernel.getService<Record<string, (request: unknown) => Promise<any>>>('protocol');
  const body = (name: string, more: Record<string, unknown> = {}) => ({
    name, label: name, sharingModel: 'private', tenancy: { enabled: false }, fields: { title: { type: 'text', label: 'Title' } }, ...more,
  });
  return {
    main, ql, admin, protocol, body,
    named: (): any => ql.getDriverByName('own_db'),
    install: (id = ID, more: Record<string, unknown> = {}) => protocol.installPackage({
      manifest: { id, name: id, version: '1.0.0', type: 'app', namespace: 'own', ...more },
    }),
    datasource: async (inPackage = DB) => {
      if (inPackage === DB) await protocol.installPackage({ manifest: { id: DB, name: 'Databases', version: '1.0.0', type: 'app', namespace: 'db' } });
      await admin.createDatasource({ name: 'own_db', label: 'own_db', driver: 'sqlite', schemaMode: 'managed', config: { filename: join(dir, 'own_db.db') }, active: true } as never, undefined, { package: inPackage });
    },
    object: (name: string, more: Record<string, unknown> = {}, packageId = ID) =>
      protocol.saveMetaItem({ type: 'object', name, packageId, item: body(name, more) }),
    add: (title: string, object = 'own_note') => ql.insert(object, { title }, asSystem),
    titles: async (object = 'own_note') => (await ql.find(object, asSystem)).map((row: { title?: string }) => row.title),
    uninstall: (more: Record<string, unknown> = {}) => protocol.deletePackage({ packageId: ID, ...more }),
  };
}

/** What a database holds of an object; `null` without its table. */
async function stored(driver: any, object = 'own_note'): Promise<string[] | null> {
  const run = async (sql: string) => {
    const result = await driver.execute(sql);
    return (Array.isArray(result) ? result : result?.rows ?? []) as any[];
  };
  const tables = await run(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${object}'`);
  return tables.length === 0 ? null : (await run(`SELECT title FROM ${object}`)).map((row) => row.title);
}

describe('[#48252] the tables an uninstall drops', () => {
  it.each(['the object names it', 'the package names it as its default'])('a named datasource (%s): the table goes there, and a new install starts empty', async (how) => {
    const a = await boot();
    const byObject = how === 'the object names it';
    await a.datasource();
    const setUp = async () => {
      await a.install(ID, byObject ? {} : { defaultDatasource: 'own_db' });
      await a.object('own_note', byObject ? { datasource: 'own_db' } : {});
    };
    await setUp();
    await a.add('old');
    expect(await stored(a.named())).toEqual(['old']);

    const answer = await a.uninstall();
    expect(answer).toMatchObject({ success: true, failedCount: 0 });
    expect(answer).not.toHaveProperty('advisories');
    expect(await stored(a.named())).toBeNull();

    await setUp();
    expect(await a.titles()).toEqual([]);
  }, TIMEOUT);

  it('keepData keeps the table and its records, and says nothing', async () => {
    const a = await boot();
    await a.datasource();
    await a.install();
    await a.object('own_note', { datasource: 'own_db' });
    await a.add('old');
    expect(await a.uninstall({ keepData: true })).not.toHaveProperty('advisories');
    expect(await stored(a.named())).toEqual(['old']);
  }, TIMEOUT);

  it('records that kept an object in the main database: dropped there, and a table of the name elsewhere is left alone', async () => {
    const a = await boot();
    await a.install(ID, { defaultDatasource: 'own_db' });
    await a.object('own_note');
    await a.add('old');
    await a.datasource();
    expect(await a.titles()).toEqual(['old']);
    await a.named().execute('CREATE TABLE own_note (id TEXT PRIMARY KEY, title TEXT)');

    expect(await a.uninstall()).not.toHaveProperty('advisories');
    expect(await stored(a.main)).toBeNull();
    expect(await stored(a.named())).toEqual([]);
  }, TIMEOUT);

  it('the datasource is in the package too: the tables go before it does', async () => {
    const a = await boot();
    await a.install(ID, { defaultDatasource: 'own_db' });
    await a.datasource(ID);
    await a.object('own_note');
    await a.add('old');
    const answer = await a.uninstall();
    expect(answer).toMatchObject({ success: true });
    expect(answer).not.toHaveProperty('advisories');
    const after = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'own_db.db') }, useNullAsDefault: true });
    await after.connect();
    expect(await stored(after)).toBeNull();
    await after.disconnect();
  }, TIMEOUT);

  it('another package is on the datasource this one brought: refused before any table goes', async () => {
    const a = await boot();
    await a.install(ID, { defaultDatasource: 'own_db' });
    await a.datasource(ID);
    await a.object('own_note');
    await a.add('old');
    await a.install('com.example.other', { namespace: 'other' });
    await a.object('other_note', { datasource: 'own_db' }, 'com.example.other');
    await expect(a.uninstall()).rejects.toMatchObject({ status: 400, message: expect.stringContaining('own_db') });
    expect(await stored(a.named())).toEqual(['old']);
    expect(await a.titles()).toEqual(['old']);
  }, TIMEOUT);

  it.each(['the object names it', 'the package names it as its default'])('the package is disabled first (%s): the table goes too', async (how) => {
    const a = await boot();
    const byObject = how === 'the object names it';
    await a.datasource();
    await a.install(ID, byObject ? {} : { defaultDatasource: 'own_db' });
    await a.object('own_note', byObject ? { datasource: 'own_db' } : {});
    await a.add('old');
    a.ql.registry.disablePackage(ID);
    expect(await a.uninstall()).not.toHaveProperty('advisories');
    expect(await stored(a.named())).toBeNull();
  }, TIMEOUT);

  it.each(['the object names it', 'the package names it as its default'])('the package was disabled before the server started (%s): the table goes too', async (how) => {
    const byObject = how === 'the object names it';
    const before = await boot();
    await before.datasource();
    await before.install(ID, byObject ? {} : { defaultDatasource: 'own_db' });
    await before.object('own_note', byObject ? { datasource: 'own_db' } : {});
    await before.add('old');
    await (kernels.pop() as { shutdown(): Promise<void> }).shutdown();

    const a = await boot([ID]);
    await vi.waitFor(() => expect(a.named()).toBeDefined(), 5_000);
    expect(await stored(a.named())).toEqual(['old']);
    expect(await a.uninstall()).not.toHaveProperty('advisories');
    expect(await stored(a.named())).toBeNull();
  }, TIMEOUT);

  it('the datasource is switched off: the answer names the table and the datasource', async () => {
    const a = await boot();
    await a.datasource();
    await a.install();
    await a.object('own_note', { datasource: 'own_db' });
    await a.add('old');
    await a.admin.updateDatasource('own_db', { active: false } as never);

    const answer = await a.uninstall();
    expect(answer.advisories).toEqual([expect.objectContaining({
      rule: 'object-storage-left', severity: 'warning', where: 'object "own_note"',
      message: expect.stringMatching(/'own_note'.*'own_db'/),
      userMessage: expect.stringMatching(/own_note.*own_db/),
    })]);

    await a.admin.updateDatasource('own_db', { active: true } as never);
    expect(await stored(a.named())).toEqual(['old']);
  }, TIMEOUT);

  it('the datasource refuses the drop: named too, without the driver text', async () => {
    const a = await boot();
    await a.datasource();
    await a.install();
    await a.object('own_note', { datasource: 'own_db' });
    vi.spyOn(a.named(), 'dropTable').mockRejectedValue(new Error('SQLITE_BUSY: secret detail'));
    const { advisories } = await a.uninstall();
    expect(advisories).toHaveLength(1);
    expect(JSON.stringify(advisories)).toContain('own_db');
    expect(JSON.stringify(advisories)).not.toContain('SQLITE_BUSY');
  }, TIMEOUT);

  it('a table of an external datasource is never dropped, and not reported', async () => {
    const a = await boot();
    const remote = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'remote.db') }, useNullAsDefault: true });
    await remote.connect();
    await remote.execute('CREATE TABLE own_remote (id TEXT PRIMARY KEY, title TEXT)');
    await remote.execute("INSERT INTO own_remote VALUES ('1', 'theirs')");
    await a.install();
    await a.protocol.installPackage({ manifest: { id: DB, name: 'Databases', version: '1.0.0', type: 'app', namespace: 'db' } });
    await a.admin.createDatasource({ name: 'remote_db', label: 'remote_db', driver: 'sqlite', schemaMode: 'external', config: { filename: join(dir, 'remote.db') }, external: { allowWrites: false }, active: true } as never, undefined, { package: DB });
    await a.object('own_remote', { datasource: 'remote_db', external: { remoteName: 'own_remote' } });
    const answer = await a.uninstall();
    expect(answer).toMatchObject({ success: true });
    expect(answer).not.toHaveProperty('advisories');
    expect(await stored(remote, 'own_remote')).toEqual(['theirs']);
    await remote.disconnect();
  }, TIMEOUT);

  it('another package still holds the object: refused before anything goes, in the named datasource too', async () => {
    const a = await boot();
    await a.datasource();
    await a.install();
    await a.object('own_note', { datasource: 'own_db' });
    await a.add('old');
    await a.install('com.example.other', { namespace: 'other' });
    await a.ql.insert('sys_metadata', {
      name: 'own_note', type: 'object', scope: 'platform', state: 'active', version: 1, package_id: 'com.example.other',
      metadata: JSON.stringify(a.body('own_note', { datasource: 'own_db' })),
    }, asSystem);
    await expect(a.uninstall()).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
    expect(await stored(a.named())).toEqual(['old']);
  }, TIMEOUT);

  it("the customization package of an app from code is uninstalled: the app's table stays", async () => {
    const a = await boot();
    a.ql.registerApp({ id: 'com.example.base', name: 'Base', version: '1.0.0', type: 'app', namespace: 'base', objects: [a.body('base_note')] });
    await a.ql.syncObjectSchema('base_note');
    await a.add('kept', 'base_note');
    const pair = 'com.example.base.custom';
    await a.protocol.ensureCustomizationPackage({ basePackageId: 'com.example.base' });
    // The app's object with an own label, as releases before the save door refused one stored it.
    await a.ql.insert('sys_metadata', {
      name: 'base_note', type: 'object', scope: 'platform', state: 'active', version: 1, package_id: pair,
      metadata: JSON.stringify(a.body('base_note', { label: 'Mine' })),
    }, asSystem);
    expect(await a.protocol.deletePackage({ packageId: pair })).toMatchObject({ failed: [{ name: 'base_note', code: 'NOT_OVERRIDABLE' }] });
    expect(await stored(a.main, 'base_note')).toEqual(['kept']);
    expect(await a.titles('base_note')).toEqual(['kept']);
  }, TIMEOUT);
});
