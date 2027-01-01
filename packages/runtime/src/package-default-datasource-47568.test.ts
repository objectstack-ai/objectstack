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
  return { main, warn, ql: kernel.getService<EngineView>('objectql'), admin: kernel.getService<IDatasourceAdminService>('datasource-admin') };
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

  it('no datasource has the name: the default database serves the app, and the log names the mistake once', async () => {
    const { main, warn } = await boot(undefined);
    expect(await titles(main)).toEqual(['seed']);
    const said = () => warn.mock.calls.map(([message]) => message).filter((line) => line.includes("'com.example.led' names 'ledger'"));
    // Behind the boot, which waits for no advisory.
    await vi.waitFor(() => expect(said()).toHaveLength(1));
  }, BOOT_TIMEOUT);
});
