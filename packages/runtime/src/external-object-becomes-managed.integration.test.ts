// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43780] An external object saved again without its `external` block, on the
 * same datasource, stops using the old remote table at that save. It went on
 * reading, writing and deleting there until the server restarted.
 *
 * The pieces are the shipped ones: a real `ObjectQL` over two real `SqlDriver`s
 * (better-sqlite3), and the protocol's own `saveMetaItem`. They resolve to
 * their `dist/`, so rebuild `@objectstack/driver-sql` before reading a result
 * here after touching it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';

const PKG = 'com.probe.p';
const NAME = 'probe_customer';
const CTX = { context: { isSystem: true, tenantId: 'org_acme' } };
const REMOTE_ROW = { id: 'r1', title: 'remote' };

let engine: ObjectQL;

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  await engine.destroy();
  vi.restoreAllMocks();
});

async function boot(schemaMode?: 'external') {
  const memory = { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true };
  const own = new SqlDriver(memory);
  const legacy = new SqlDriver({ ...memory, ...(schemaMode ? { schemaMode } : {}) });
  (legacy as any).name = 'legacy';
  const knex = legacy.getKnex();
  await knex.schema.createTable('customers', (table) => {
    table.string('id').primary();
    table.string('title');
  });
  await knex('customers').insert(REMOTE_ROW);

  const system: any[] = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject];
  await own.initObjects(system);
  engine = new ObjectQL();
  engine.registerDriver(own, true);
  engine.registerDriver(legacy);
  await engine.init();
  for (const object of system) engine.registry.registerObject(object, 'com.objectstack.platform');

  const services = new Map<string, unknown>([['objectql', engine]]);
  const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => services as any, undefined, 'package-author');
  await protocol.installPackage({ manifest: { id: PKG, name: PKG, version: '1.0.0', type: 'app' } });

  return {
    save: (external?: { remoteName: string }) =>
      protocol.saveMetaItem({
        type: 'object',
        name: NAME,
        packageId: PKG,
        item: {
          name: NAME,
          label: 'Customer',
          sharingModel: 'private',
          datasource: 'legacy',
          fields: { title: { name: 'title', type: 'text', label: 'Title' } },
          ...(external ? { external } : {}),
        },
      }),
    titles: async () => ((await engine.find(NAME, {}, CTX as any)) as any[]).map((row) => row.title),
    insert: (title: string) => engine.insert(NAME, { title }, CTX as any),
    table: (name: string) => knex(name).select('id', 'title'),
  };
}

describe('an external object saved without its external block', () => {
  it('reads and writes its own table at once', async () => {
    const app = await boot();
    await app.save({ remoteName: 'customers' });
    expect(await app.titles()).toEqual(['remote']);

    expect(await app.save()).toMatchObject({ success: true });
    expect(await app.titles()).toEqual([]);
    await app.insert('own');
    expect(await app.titles()).toEqual(['own']);
    expect(await app.table(NAME)).toMatchObject([{ title: 'own' }]);
    expect(await app.table('customers')).toEqual([REMOTE_ROW]);
  });

  it("schemaMode 'external': the save warns, and reads and writes fail instead of using the remote table", async () => {
    const app = await boot('external');
    await app.save({ remoteName: 'customers' });
    expect(await app.titles()).toEqual(['remote']);

    expect(await app.save()).toMatchObject({ success: true, advisories: [{ rule: 'object-storage-sync-refused' }] });
    await expect(app.titles()).rejects.toMatchObject({ code: 'DATABASE_ERROR' });
    await expect(app.insert('own')).rejects.toThrow(/no such table/);
    expect(await app.table('customers')).toEqual([REMOTE_ROW]);
  });
});
