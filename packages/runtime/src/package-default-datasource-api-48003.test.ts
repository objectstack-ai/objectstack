// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The `defaultDatasource` of a package created at runtime, with the real
// plugins. The default database and the package's own are sqlite files, so a
// second boot is a restart.
//
//  - no records in the default database: the objects are in the package's own,
//    at once and after a restart, whichever of the two was saved first;
//  - records there: everything stays, the engine and the log say so, and the key
//    is followed once the records have been moved;
//  - an install that names another datasource over a package with records keeps
//    the one it has;
//  - where the records are could not be read: the objects are refused, and served
//    again without a restart once it can be.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Runtime } from './runtime.js';
import { DriverPlugin } from './driver-plugin.js';
// Paid at module load, not inside a clocked `it()` (`scripts/check-test-source-alias.mjs`).
import '@objectstack/metadata';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { type IDatasourceAdminService, DatasourceAdminServicePlugin, createDefaultDatasourceDriverFactory } from '@objectstack/service-datasource';
import { PackageServicePlugin } from '@objectstack/service-package';

const TIMEOUT = 60_000;
const ID = 'com.example.own';
const asSystem = { context: { isSystem: true } };

interface EngineView {
  registry: { getPackage(id: string): { manifest: { defaultDatasource?: string } } | undefined };
  getDriverByName(name: string): any;
  find(object: string, options: unknown): Promise<Array<{ title?: string }>>;
  insert(object: string, row: unknown, options: unknown): Promise<unknown>;
}

const kernels: Array<{ shutdown?: () => Promise<void> }> = [];
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'os-48003-')); });
const stop = async () => { for (const kernel of kernels.splice(0)) await kernel.shutdown?.().catch(() => undefined); };
afterEach(async () => {
  await stop();
  rmSync(dir, { recursive: true, force: true });
});

/** `prepare`: what happens to the main database before the start. */
async function boot(prepare?: (main: SqlDriver) => void) {
  await stop();
  const main = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'main.db') }, useNullAsDefault: true });
  prepare?.(main);
  const kernel = new Runtime({ cluster: false }).getKernel();
  kernels.push(kernel as never);
  await kernel.use(new DriverPlugin(main));
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new PackageServicePlugin());
  await kernel.use(new DatasourceAdminServicePlugin({ driverFactory: createDefaultDatasourceDriverFactory() }));
  const warn = vi.spyOn((kernel as unknown as { logger: { warn(message: string): void } }).logger, 'warn');
  await kernel.bootstrap();
  const ql = kernel.getService<EngineView>('objectql');
  const admin = kernel.getService<IDatasourceAdminService>('datasource-admin');
  const protocol = kernel.getService<Record<string, (request: unknown) => Promise<any>>>('protocol');
  return {
    main, ql, admin, protocol,
    said: () => warn.mock.calls.map(([message]) => String(message)).filter((line) => line.includes(`'${ID}'`) && line.includes('default datasource')),
    unread: () => warn.mock.calls.map(([message]) => String(message)).filter((line) => line.includes(`'${ID}'`) && line.includes('could not be read')),
    install: (defaultDatasource?: string) => protocol.installPackage({
      manifest: { id: ID, name: 'Own', version: '1.0.0', type: 'app', namespace: 'own', ...(defaultDatasource ? { defaultDatasource } : {}) },
    }),
    create: async (name = 'own_db') => {
      // A datasource is saved into a package; this one is not the package whose objects it gets.
      await protocol.installPackage({ manifest: { id: 'com.example.db', name: 'Databases', version: '1.0.0', type: 'app', namespace: 'db' } });
      await admin.createDatasource({ name, label: name, driver: 'sqlite', schemaMode: 'managed', config: { filename: join(dir, `${name}.db`) }, active: true } as never, undefined, { package: 'com.example.db' });
    },
    object: (name = 'own_note', packageId: string | undefined = ID) => protocol.saveMetaItem({
      type: 'object', name, packageId,
      item: { name, label: name, sharingModel: 'private', tenancy: { enabled: false }, fields: { title: { type: 'text', label: 'Title' } } },
    }),
    add: (title: string, object = 'own_note') => ql.insert(object, { title }, asSystem),
    titles: async (object = 'own_note') => (await ql.find(object, asSystem)).map((row) => row.title),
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
const own = (ql: EngineView) => ql.getDriverByName('own_db');
/** What the engine holds for the package doors (`packages/runtime/src/domains/packages.ts`). */
const notFollowed = (ql: EngineView): { datasource: string; objects: string[]; message: string } | undefined =>
  (ql as unknown as Record<symbol, { notFollowed(id: string): never }>)[Symbol.for('objectstack.objectql.packageDatasourcePlacement')].notFollowed(ID);

describe('[#48003] the default datasource of a package created at runtime', () => {
  it.each(['package first', 'datasource first'])('%s, no records yet: its objects are there, at once and after a restart', async (order) => {
    const a = await boot();
    if (order === 'package first') await a.install('own_db');
    await a.create();
    if (order === 'datasource first') await a.install('own_db');
    await a.object();
    await a.add('one');
    expect(await stored(own(a.ql))).toEqual(['one']);
    expect(await stored(a.main)).toBeNull();
    expect(notFollowed(a.ql)).toBeUndefined();

    const b = await boot();
    await vi.waitFor(async () => expect(await b.titles()).toEqual(['one']));
    await b.add('two');
    await b.object('own_task');
    await b.add('task', 'own_task');
    expect(await stored(own(b.ql))).toEqual(['one', 'two']);
    expect(await stored(own(b.ql), 'own_task')).toEqual(['task']);
    expect(await stored(b.main) ?? []).toEqual([]);
    expect(b.said()).toEqual([]);
    // The guard of the delete counts them.
    await expect(b.admin.removeDatasource('own_db')).rejects.toMatchObject({
      details: { reason: 'objects_bound', objects: expect.arrayContaining(['own_note', 'own_task']) },
    });
  }, TIMEOUT);

  it('records written before the datasource was there stay, also after a restart, until somebody moves them', async () => {
    const a = await boot();
    await a.install('own_db');
    await a.object();
    await a.object('own_task');
    await a.add('old');
    await a.create();
    const kept = (view: typeof a) => notFollowed(view.ql);
    expect(kept(a)).toMatchObject({ datasource: 'own_db', objects: ['own_note', 'own_task'], message: expect.stringContaining('stay there') });
    expect(kept(a)!.message).toContain("stop every server process, move the records to 'own_db', remove them from the default database, and start again.");
    // The record is what every other reader of a package is handed.
    expect(a.ql.registry.getPackage(ID)).not.toHaveProperty('defaultDatasourceNotFollowed');
    await a.add('new');
    expect(await a.titles()).toEqual(['old', 'new']);
    expect(a.said()).toHaveLength(1);
    expect(await stored(own(a.ql))).toBeNull();

    const b = await boot();
    await vi.waitFor(() => expect(own(b.ql)).toBeDefined());
    await vi.waitFor(() => expect(kept(b)).toMatchObject({ objects: ['own_note', 'own_task'] }));
    expect(await b.titles()).toEqual(['old', 'new']);
    // Nothing of it is in `own_db`, so the delete guard has nothing to say.
    await b.main.execute('DELETE FROM own_note');

    const c = await boot();
    await vi.waitFor(() => expect(own(c.ql)).toBeDefined());
    await vi.waitFor(() => expect(kept(c)).toBeUndefined());
    await c.add('moved');
    expect(await stored(own(c.ql))).toEqual(['moved']);
    expect(await stored(c.main)).toEqual([]);
    await c.install('own_db');
    expect(await c.titles()).toEqual(['moved']);
  }, TIMEOUT);

  it('a datasource that holds nothing of a package that stays can be deleted', async () => {
    const a = await boot();
    await a.install('own_db');
    await a.object();
    await a.add('old');
    await a.create();
    await a.admin.removeDatasource('own_db');
    expect(await a.titles()).toEqual(['old']);
  }, TIMEOUT);

  it('the key added to a package that has records: they stay; to one that has none: followed', async () => {
    const a = await boot();
    await a.create();
    await a.install();
    await a.object();
    await a.install('own_db');
    await a.add('fresh');
    expect(await stored(own(a.ql))).toEqual(['fresh']);

    await own(a.ql).execute('DELETE FROM own_note');
    await a.install();
    await a.add('main');
    await a.install('own_db');
    expect(notFollowed(a.ql)).toMatchObject({ datasource: 'own_db', objects: ['own_note'] });
    expect(await a.titles()).toEqual(['main']);
  }, TIMEOUT);

  it.each([['another one', 'other_db'], ['none', undefined]])('an install that names %s over a package with records keeps the one it has', async (_label, next) => {
    const a = await boot();
    await a.create();
    await a.create('other_db');
    await a.install('own_db');
    await a.object();
    await a.add('one');
    const { package: answer } = await a.install(next);
    expect(answer.manifest.defaultDatasource).toBe('own_db');
    expect(notFollowed(a.ql)).toMatchObject({ datasource: next ?? '', objects: [], message: expect.stringContaining("keeps 'own_db'") });
    expect(await a.titles()).toEqual(['one']);

    const b = await boot();
    await vi.waitFor(async () => expect(await b.titles()).toEqual(['one']));
  }, TIMEOUT);

  it('an object that comes into the package with records stays, and the others follow', async () => {
    const before = await boot();
    await before.install('own_db');
    await before.create();
    await before.object();
    await before.add('one');
    // An object of no package, as releases before ADR-0070 saved them.
    await before.ql.insert('sys_metadata', {
      name: 'own_loose', type: 'object', scope: 'platform', state: 'active', version: 1,
      metadata: JSON.stringify({ name: 'own_loose', label: 'Loose', sharingModel: 'private', tenancy: { enabled: false }, fields: { title: { type: 'text', label: 'Title' } } }),
    }, asSystem);
    const a = await boot();
    await a.add('loose', 'own_loose');
    await a.protocol.moveIntoPackage({ targetPackageId: ID, items: [{ type: 'object', name: 'own_loose' }] });
    const check = async (view: typeof a) => {
      await vi.waitFor(async () => expect(await view.titles()).toEqual(['one']));
      expect(await view.titles('own_loose')).toEqual(['loose']);
      expect(notFollowed(view.ql)).toMatchObject({ objects: ['own_loose'] });
    };
    await check(a);
    const b = await boot();
    await check(b);

    // While the package's datasource cannot be asked, only the records of the others are elsewhere.
    await b.admin.updateDatasource('own_db', { active: false } as never);
    const c = await boot();
    expect(await c.titles('own_loose')).toEqual(['loose']);
    await expect(c.titles()).rejects.toMatchObject({ code: 'ERR_DATASOURCE_UNAVAILABLE' });
  }, TIMEOUT);

  it('records of one object in both databases: it follows the key, and the log names it', async () => {
    const a = await boot();
    await a.install('own_db');
    await a.create();
    await a.object();
    await a.add('there');
    await a.main.execute('CREATE TABLE own_note (id TEXT PRIMARY KEY, title TEXT)');
    await a.main.execute("INSERT INTO own_note VALUES ('1', 'left behind')");

    const b = await boot();
    await vi.waitFor(async () => expect(await b.titles()).toEqual(['there']));
    await vi.waitFor(() => expect(b.said()).toEqual([expect.stringContaining('Records of own_note are in the default database too')]));
    expect(notFollowed(b.ql)).toBeUndefined();
    expect(await stored(b.main)).toEqual(['left behind']);
  }, TIMEOUT);

  it('switched off: an object with records in the default database is served, and one without is refused', async () => {
    const a = await boot();
    await a.install('own_db');
    await a.create();
    await a.object();
    await a.add('one');
    await a.admin.updateDatasource('own_db', { active: false } as never);
    await expect(a.titles()).rejects.toMatchObject({ code: 'ERR_DATASOURCE_UNAVAILABLE' });
    const b = await boot();
    await expect(b.titles()).rejects.toMatchObject({ code: 'ERR_DATASOURCE_UNAVAILABLE' });
    expect(await stored(b.main) ?? []).toEqual([]);
    await b.admin.updateDatasource('own_db', { active: true } as never);
    expect(await b.titles()).toEqual(['one']);
  }, TIMEOUT);

  /** The reads of the package's own objects fail in a database until `heal()`; everything else of it works. */
  function unreadable(driver: any) {
    const real = { columns: driver.listPhysicalColumns.bind(driver), find: driver.find.bind(driver) };
    const gate = (read: (...args: any[]) => Promise<any>) => async (table: string, ...rest: any[]) => {
      if (/^own_/.test(table)) throw new Error('the database does not answer');
      return read(table, ...rest);
    };
    const spies = [
      vi.spyOn(driver, 'listPhysicalColumns').mockImplementation(gate(real.columns) as never),
      vi.spyOn(driver, 'find').mockImplementation(gate(real.find) as never),
    ];
    return { asked: () => spies[0].mock.calls.filter(([table]) => /^own_/.test(String(table))).length, heal: () => spies.forEach((spy) => spy.mockRestore()) };
  }
  const refused = { code: 'ERR_DATASOURCE_UNAVAILABLE', status: 503 };
  /** The pause between two questions is over. */
  const later = () => { const now = Date.now(); vi.spyOn(Date, 'now').mockReturnValue(now + 6_000); };
  afterEach(() => { vi.restoreAllMocks(); });

  it('records in its own database, and the default one cannot be read for a whole start: refused, nothing written, served again without a restart', async () => {
    const a = await boot();
    await a.install('own_db');
    await a.create();
    await a.object();
    await a.add('one');

    let broken!: ReturnType<typeof unreadable>;
    const b = await boot((main) => { broken = unreadable(main); });
    await vi.waitFor(() => expect(own(b.ql)).toBeDefined());
    expect(broken.asked()).toBeGreaterThan(0);
    await expect(b.titles()).rejects.toMatchObject(refused);
    await expect(b.add('lost')).rejects.toMatchObject(refused);

    // Asked again after the pause, not with every request, and the log says it once.
    const before = broken.asked();
    await expect(b.titles()).rejects.toMatchObject(refused);
    expect(broken.asked()).toBe(before);
    later();
    await expect(b.titles()).rejects.toMatchObject(refused);
    await vi.waitFor(() => expect(broken.asked()).toBeGreaterThan(before));
    await expect(b.add('lost')).rejects.toMatchObject(refused);
    expect(b.unread()).toHaveLength(1);

    broken.heal();
    vi.mocked(Date.now).mockReturnValue(Date.now() + 6_000);
    await expect(b.titles()).rejects.toMatchObject(refused);
    await vi.waitFor(async () => expect(await b.titles()).toEqual(['one']));
    await b.add('two');
    expect(await stored(own(b.ql))).toEqual(['one', 'two']);
    expect(await stored(b.main) ?? []).toEqual([]);
  }, TIMEOUT);

  it('records in the default database, and it cannot be read for a whole start: refused, then served there, a new object included', async () => {
    const a = await boot();
    await a.install('own_db');
    await a.object();
    await a.add('old');
    await a.create();

    let broken!: ReturnType<typeof unreadable>;
    const b = await boot((main) => { broken = unreadable(main); });
    await vi.waitFor(() => expect(own(b.ql)).toBeDefined());
    await expect(b.titles()).rejects.toMatchObject(refused);
    // Its table is owed until it is known where it goes.
    await b.object('own_task');
    await expect(b.add('lost', 'own_task')).rejects.toMatchObject(refused);

    broken.heal();
    later();
    await expect(b.titles()).rejects.toMatchObject(refused);
    await vi.waitFor(async () => expect(await b.titles()).toEqual(['old']));
    await vi.waitFor(() => b.add('task', 'own_task'));
    expect(await stored(b.main, 'own_task')).toEqual(['task']);
    expect(await stored(own(b.ql))).toBeNull();
    expect(await stored(own(b.ql), 'own_task')).toBeNull();
  }, TIMEOUT);

  it('its own database is connected and cannot be read: an object with records in the default one is served there, the others are refused until it can', async () => {
    const a = await boot();
    await a.create();
    await a.install();
    await a.object();
    await a.object('own_task');
    await a.add('here', 'own_task');
    const broken = unreadable(own(a.ql));
    await a.install('own_db');
    expect(await a.titles('own_task')).toEqual(['here']);
    await expect(a.titles()).rejects.toMatchObject(refused);
    await expect(a.add('lost')).rejects.toMatchObject(refused);

    broken.heal();
    later();
    await expect(a.titles()).rejects.toMatchObject(refused);
    await vi.waitFor(async () => expect(await a.titles()).toEqual([]));
    expect(notFollowed(a.ql)).toMatchObject({ objects: ['own_note', 'own_task'] });
  }, TIMEOUT);

  it('[#48309] every object has records in the default one, one has them in both, and its own database could not be read once: a request that is served asks again', async () => {
    const b = await boot();
    await b.create();
    await b.install();
    await b.object();
    await b.object('own_task');
    for (const object of ['own_note', 'own_task']) await b.add('left behind', object);
    await own(b.ql).execute('CREATE TABLE own_note (id TEXT PRIMARY KEY, title TEXT, created_at TEXT, updated_at TEXT, created_by TEXT, updated_by TEXT)');
    await own(b.ql).execute("INSERT INTO own_note (id, title) VALUES ('1', 'there')");
    const broken = unreadable(own(b.ql));
    await b.install('own_db');
    expect(await b.titles()).toEqual(['left behind']);
    expect(await b.titles('own_task')).toEqual(['left behind']);
    expect(b.unread()).toHaveLength(1);

    // Nothing is refused. Asked again after the pause, not with every request.
    const before = broken.asked();
    await b.titles();
    expect(broken.asked()).toBe(before);
    later();
    await b.titles();
    await vi.waitFor(() => expect(broken.asked()).toBeGreaterThan(before));
    expect(b.unread()).toHaveLength(1);

    broken.heal();
    vi.mocked(Date.now).mockReturnValue(Date.now() + 6_000);
    await b.titles();
    await vi.waitFor(async () => expect(await b.titles()).toEqual(['there']));
    await b.add('new');
    expect(await stored(own(b.ql))).toEqual(['there', 'new']);
    expect(await stored(b.main)).toEqual(['left behind']);
    expect(await b.titles('own_task')).toEqual(['left behind']);

    // Answered: no request asks any more.
    const settled = vi.spyOn(own(b.ql), 'listPhysicalColumns');
    vi.mocked(Date.now).mockReturnValue(Date.now() + 60_000);
    await b.titles('own_task');
    expect(settled).not.toHaveBeenCalled();
  }, TIMEOUT);

  it('its place is known already, and the default one cannot be read from then on: served as before', async () => {
    const a = await boot();
    await a.create();
    await a.install('own_db');
    await a.object();
    await a.add('one');
    const broken = unreadable(a.main);
    // A new object asks, and the answer it cannot get changes nothing for what is known.
    await a.object('own_task');
    expect(broken.asked()).toBeGreaterThan(0);
    await expect(a.titles('own_task')).rejects.toMatchObject(refused);
    expect(a.unread()).toHaveLength(1);
    expect(await a.titles()).toEqual(['one']);
    await a.add('two');
    expect(await stored(own(a.ql))).toEqual(['one', 'two']);
  }, TIMEOUT);

  it('while its place is not known, an install that names another datasource keeps the one it has', async () => {
    const a = await boot();
    await a.install('own_db');
    await a.create();
    await a.create('other_db');
    await a.object();
    await a.add('one');

    const b = await boot((main) => { unreadable(main); });
    await vi.waitFor(() => expect(own(b.ql)).toBeDefined());
    await b.install('other_db');
    expect(b.ql.registry.getPackage(ID)?.manifest.defaultDatasource).toBe('own_db');
  }, TIMEOUT);
});
