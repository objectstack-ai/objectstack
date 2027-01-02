// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47568] One start of an app that names its own database as its
// `defaultDatasource` and declares it in the same bundle, with the real
// plugins. Each store is a sqlite `:memory:` database.
//
//  - it connects: the table and the seed are in the app's own database, and the
//    default database has neither;
//  - its connect fails, or the host's policy blocks it: the start goes on, every
//    request on the app's object is refused, and the default database gets
//    neither its table nor its seed;
//  - it was made in Setup and is switched off (#47676): refused in the same way,
//    after a restart, and a delete of it is refused too;
//  - no datasource has the name: the default database serves it, as always.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Runtime } from './runtime.js';
import { DriverPlugin } from './driver-plugin.js';
import { AppPlugin } from './app-plugin.js';
// Paid at module load, not inside a clocked `it()` (`scripts/check-test-source-alias.mjs`).
import '@objectstack/metadata';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { type IDatasourceAdminService, DatasourceAdminServicePlugin, createDefaultDatasourceDriverFactory } from '@objectstack/service-datasource';

const BOOT_TIMEOUT = 60_000;
const SQLITE = { driver: 'sqlite', config: { filename: ':memory:' } };
/** Nothing listens on port 1, so the connect is refused at once. */
const UNREACHABLE = { driver: 'mysql', config: { host: '127.0.0.1', port: 1, database: 'x', username: 'u' } };

interface EngineView {
  registry: { installPackage(manifest: unknown, source: string): unknown; getObject(name: string): unknown };
  getDriverByName(name: string): unknown;
  find(object: string, options: unknown): Promise<Array<{ title?: string }>>;
  insert(object: string, row: unknown, options: unknown): Promise<unknown>;
}

const kernels: Array<{ shutdown?: () => Promise<void> }> = [];
afterEach(async () => {
  for (const kernel of kernels.splice(0)) await kernel.shutdown?.().catch(() => undefined);
});

async function boot(datasource: Record<string, unknown> | undefined, admin: Record<string, unknown> = {}, filename = ':memory:') {
  const main = new SqlDriver({ client: 'better-sqlite3', connection: { filename }, useNullAsDefault: true });
  const kernel = new Runtime({ cluster: false }).getKernel();
  kernels.push(kernel as never);
  await kernel.use(new DriverPlugin(main));
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AppPlugin({
    manifest: { id: 'com.example.led', name: 'Ledger', version: '1.0.0', type: 'app', namespace: 'led', defaultDatasource: 'ledger' },
    // No organization column, so the seed needs no organization to land.
    objects: [{ name: 'led_note', label: 'Note', tenancy: { enabled: false }, fields: { title: { type: 'text', label: 'Title' } } }],
    datasources: datasource
      ? [{ name: 'ledger', label: 'Ledger', schemaMode: 'managed', origin: 'code', active: true, autoConnect: true, ...datasource }]
      : [],
    data: [{ object: 'led_note', mode: 'upsert', externalId: 'title', records: [{ title: 'seed' }] }],
  } as never));
  await kernel.use(new DatasourceAdminServicePlugin({ driverFactory: createDefaultDatasourceDriverFactory(), ...admin }));
  const warn = vi.spyOn((kernel as unknown as { logger: { warn(message: string): void } }).logger, 'warn');
  await kernel.bootstrap();
  return { main, warn, ql: kernel.getService<EngineView>('objectql'), admin: kernel.getService<IDatasourceAdminService>('datasource-admin'), protocol: kernel.getService<Record<string, (request: unknown) => Promise<any>>>('protocol') };
}

const query = async (driver: any, sql: string): Promise<any[]> => {
  const result = await driver.execute(sql);
  return Array.isArray(result) ? result : result?.rows ?? [];
};
const hasTable = async (driver: any) =>
  (await query(driver, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'led_note'")).length === 1;
const titles = async (driver: any) => (await query(driver, 'SELECT title FROM led_note')).map((row) => row.title);
const asSystem = { context: { isSystem: true } };

describe('[#47568] a start of an app whose package names its own default datasource', () => {
  it('the datasource connects: table and seed are there, and the default database has neither', async () => {
    const { main, ql } = await boot(SQLITE);
    expect(await hasTable(main)).toBe(false);
    expect(await titles(ql.getDriverByName('ledger'))).toEqual(['seed']);
    expect((await ql.find('led_note', asSystem)).map((row) => row.title)).toEqual(['seed']);
  }, BOOT_TIMEOUT);

  it.each<[string, Record<string, unknown>, Record<string, unknown>, string]>([
    ['its connect fails', UNREACHABLE, {}, 'failed'],
    ['the policy of the host blocks it', SQLITE, { connectPolicy: { canConnect: () => ({ allow: false, reason: 'not here' }) } }, 'blocked'],
  ])('%s: the start goes on, the object is refused, and the default database gets no table and no seed', async (_label, datasource, admin, kind) => {
    const { main, ql } = await boot(datasource, admin);
    const refused = { code: 'ERR_DATASOURCE_UNAVAILABLE', datasource: 'ledger', kind };
    await expect(ql.find('led_note', asSystem)).rejects.toMatchObject(refused);
    await expect(ql.insert('led_note', { title: 'new' }, asSystem)).rejects.toMatchObject(refused);
    expect(await hasTable(main)).toBe(false);
  }, BOOT_TIMEOUT);

  it('[#47676] stored in Setup and switched off: a restart refuses the object, and so does a delete of the datasource', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'os-47676-'));
    try {
      const file = join(dir, 'main.db');
      const first = await boot(undefined, {}, file);
      await first.ql.insert('sys_metadata', {
        name: 'ledger', type: 'datasource', scope: 'platform', state: 'active', version: 1,
        metadata: JSON.stringify({ name: 'ledger', label: 'Ledger', schemaMode: 'managed', ...SQLITE, active: false }),
      }, asSystem);
      // Gone, so that a seed of the second start would show.
      await query(first.main, 'DELETE FROM led_note');
      await kernels.pop()?.shutdown?.();

      const { main, ql, admin } = await boot(undefined, {}, file);
      const refused = { code: 'ERR_DATASOURCE_UNAVAILABLE', datasource: 'ledger', message: expect.stringContaining('switched off') };
      await expect(ql.find('led_note', asSystem)).rejects.toMatchObject(refused);
      await expect(ql.insert('led_note', { title: 'new' }, asSystem)).rejects.toMatchObject(refused);
      expect(await titles(main)).toEqual([]);
      await expect(admin.removeDatasource('ledger')).rejects.toMatchObject({
        status: 400, message: expect.stringContaining("package 'com.example.led'"), details: { reason: 'objects_bound', count: 1, objects: ['led_note'] },
      });
    } finally {
      await kernels.pop()?.shutdown?.();
      rmSync(dir, { recursive: true, force: true });
    }
  }, BOOT_TIMEOUT);

  it.each([
    ['it serves', true, false],
    ['it is switched off', false, false],
    // The package's record names it, and the stored row is what serves: only the host's own code makes a name a code name.
    ['an installed package declares one of the name', true, true],
  ])('[#47784] the metadata door refuses the same delete as Setup while %s, and deletes one that holds nothing', async (_label, active, declared) => {
    const dir = mkdtempSync(join(tmpdir(), 'os-47784-'));
    try {
      const file = join(dir, 'main.db');
      const first = await boot(undefined, {}, file);
      for (const name of ['ledger', 'spare']) {
        await first.ql.insert('sys_metadata', {
          name, type: 'datasource', scope: 'platform', state: 'active', version: 1,
          metadata: JSON.stringify({ name, label: name, schemaMode: 'managed', ...SQLITE, active }),
        }, asSystem);
      }
      await query(first.main, 'DELETE FROM led_note');
      await kernels.pop()?.shutdown?.();

      const { main, ql, admin, protocol } = await boot(undefined, {}, file);
      if (declared) {
        const id = 'com.example.declares';
        ql.registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: 'declares', datasources: [{ name: 'ledger', driver: 'sqlite', config: {} }] }, 'authored');
      }
      const thrown = (p: Promise<unknown>): Promise<any> => p.then(() => null, (e: unknown) => e);
      const answer = ({ code, status, message, details }: any) => ({ code, status, message, details });
      const setup = await thrown(admin.removeDatasource('ledger'));
      const door = await thrown(protocol.deleteMetaItem({ type: 'datasource', name: 'ledger' }));
      expect(answer(door)).toEqual(answer(setup));
      expect(door).toMatchObject({
        status: 400, message: expect.stringContaining("package 'com.example.led'"),
        details: { reason: 'objects_bound', count: 1, objects: ['led_note'], packages: ['com.example.led'] },
      });
      expect((await admin.listDatasources()).map(({ name }) => name)).toContain('ledger');
      await ql.insert('led_note', { title: 'new' }, asSystem).catch(() => undefined);
      expect(await titles(main)).toEqual([]);

      await protocol.deleteMetaItem({ type: 'datasource', name: 'spare' });
      expect((await admin.listDatasources()).map(({ name }) => name)).not.toContain('spare');
    } finally {
      await kernels.pop()?.shutdown?.();
      rmSync(dir, { recursive: true, force: true });
    }
  }, BOOT_TIMEOUT);

  it('[#48030] an uninstall is refused, before anything is removed, while another package\'s objects are on a datasource that would go', async () => {
    const { main, ql, admin, protocol } = await boot(undefined);
    const packageId = 'com.example.bring';
    for (const id of [packageId, 'com.example.other']) {
      await protocol.installPackage({ manifest: { id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.')[2] } });
    }
    const publish = (type: string, item: { name: string }, into = packageId) => protocol.saveMetaItem({ type, name: item.name, item, packageId: into, mode: 'publish' });
    const note = (name: string, datasource: string) => ({ name, label: name, datasource, sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' } } });
    await query(main, 'DELETE FROM led_note');
    await publish('datasource', { name: 'ledger', label: 'Ledger', schemaMode: 'managed', ...SQLITE } as { name: string });
    await publish('object', note('bring_note', 'ledger'));
    await publish('object', note('other_note', 'ledger'), 'com.example.other');

    await expect(protocol.deletePackage({ packageId })).rejects.toMatchObject({
      code: 'DATASOURCE_ADMIN_ERROR', status: 400,
      message: "Package 'com.example.bring' cannot be uninstalled, because its datasource 'ledger' goes with it. "
        + "Cannot remove datasource 'ledger': 2 object(s) are still bound to it. It is the default datasource of package 'com.example.led'. "
        + "The objects: 'led_note' of package 'com.example.led', 'other_note' of package 'com.example.other'.",
    });
    expect((await admin.listDatasources()).map(({ name }) => name)).toContain('ledger');
    expect(ql.registry.getObject('bring_note')).toBeDefined();
    await ql.insert('led_note', { title: 'new' }, asSystem);
    expect(await titles(main)).toEqual([]);

    // A package that takes only its own objects along is uninstalled as before.
    await protocol.installPackage({ manifest: { id: 'com.example.own', name: 'own', version: '1.0.0', type: 'app', namespace: 'own' } });
    await publish('datasource', { name: 'own_db', label: 'Own', schemaMode: 'managed', ...SQLITE } as { name: string }, 'com.example.own');
    await publish('object', note('own_note', 'own_db'), 'com.example.own');
    expect(await protocol.deletePackage({ packageId: 'com.example.own' })).toMatchObject({ success: true });
    expect((await admin.listDatasources()).map(({ name }) => name)).not.toContain('own_db');
  }, BOOT_TIMEOUT);

  it('[#48030] an uninstall is answered 503 while the metadata store cannot be read, also for a package that brings no datasource', async () => {
    const { main, protocol } = await boot(undefined);
    const packageId = 'com.example.plain';
    await protocol.installPackage({ manifest: { id: packageId, name: 'plain', version: '1.0.0', type: 'app', namespace: 'plain' } });
    await protocol.saveMetaItem({ type: 'object', name: 'plain_note', packageId, mode: 'publish', item: { name: 'plain_note', label: 'Note', sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' } } } });
    await query(main, 'ALTER TABLE sys_metadata RENAME TO sys_metadata_away');
    await expect(protocol.deletePackage({ packageId })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });

    await query(main, 'ALTER TABLE sys_metadata_away RENAME TO sys_metadata');
    expect(await protocol.deletePackage({ packageId })).toMatchObject({ success: true });
  }, BOOT_TIMEOUT);

  it('[#47784] undoing a publish takes back the datasource it created, once its object is taken back too', async () => {
    const { admin, protocol } = await boot(undefined);
    const packageId = 'com.example.undo';
    await protocol.installPackage({ manifest: { id: packageId, name: packageId, version: '1.0.0', type: 'app', scope: 'project', namespace: 'undo' } });
    const save = (type: string, item: { name: string }) => protocol.saveMetaItem({ type, name: item.name, item, packageId, mode: 'draft' });
    const datasource = { name: 'undo_db', label: 'Undo', schemaMode: 'managed', ...SQLITE };
    await save('datasource', datasource);
    await save('object', { name: 'undo_note', label: 'Note', datasource: 'undo_db', sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' } } } as { name: string });
    // Saved again, the datasource is the last item of the publish, so the undo,
    // which goes backwards, asks it first, while the object is still on it.
    await protocol.deleteMetaItem({ type: 'datasource', name: 'undo_db', packageId, state: 'draft' });
    await save('datasource', datasource);
    const { commitId, published } = await protocol.publishPackageDrafts({ packageId });
    expect(published.map(({ name }: { name: string }) => name)).toEqual(['undo_note', 'undo_db']);
    await expect(protocol.deleteMetaItem({ type: 'datasource', name: 'undo_db', packageId }))
      .rejects.toMatchObject({ details: { reason: 'objects_bound', objects: ['undo_note'] } });

    expect(await protocol.revertCommit({ commitId })).toMatchObject({ success: true, failed: [] });
    expect((await admin.listDatasources()).map(({ name }) => name)).not.toContain('undo_db');
  }, BOOT_TIMEOUT);

  it('no datasource has the name: the default database serves the app, and the log names the mistake once', async () => {
    const { main, warn } = await boot(undefined);
    expect(await titles(main)).toEqual(['seed']);
    const said = () => warn.mock.calls.map(([message]) => message).filter((line) => line.includes("'com.example.led' names 'ledger'"));
    // Behind the boot, which waits for no advisory.
    await vi.waitFor(() => expect(said()).toHaveLength(1));
  }, BOOT_TIMEOUT);
});
