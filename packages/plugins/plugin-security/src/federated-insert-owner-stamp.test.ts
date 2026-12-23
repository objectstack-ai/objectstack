// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42787] The owner stamp writes `owner_id` only where a column can hold it.
 *
 * The registry injects `owner_id` into every object, ADR-0015 `external` ones
 * included, and the platform provisions no storage for those. Both owner
 * stamps (step 3.5, and an action body's insert) keyed on the field's presence
 * in the registered schema, so a create on a writable imported table named a
 * column the remote does not have and the database refused the INSERT.
 *
 * The rig is the real `SecurityPlugin` over a real `ObjectQL` and SQL driver
 * (better-sqlite3), with the imported tables made by hand: the INSERT the
 * remote accepts or refuses is the verdict. The control is a local object.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { PermissionSetSchema, RLS } from '@objectstack/spec/security';
import { markAppAutomationElevation } from '@objectstack/core';
import { SecurityPlugin } from './security-plugin.js';
import { ownerIsStampable } from './owner-anchor-stamp.js';
import { wireEngineSecuritySource } from './engine-security-source.testkit.js';

const REMOTE = 'fos_remote';
const PLAIN = 'fos_plain';
const DECLARED = 'fos_declared';
const MAPPED = 'fos_mapped';
const LOCAL = 'fos_local';
const ME = 'usr_fos_me';
const OTHER = 'usr_fos_other';

const WRITER_SET = PermissionSetSchema.parse({
  name: 'fos_writer',
  objects: Object.fromEntries([PLAIN, DECLARED, MAPPED, LOCAL].map((name) => [
    name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true },
  ])),
});
const INVOKER = { userId: ME, positions: [], permissions: [WRITER_SET.name], posture: 'MEMBER' };
/** What `buildActionExecutionContext` (runtime) builds from an envelope. */
const ACTION_BODY = markAppAutomationElevation({ ...INVOKER, isSystem: true }, 'action');

/** Rows by ownership: the owner policy an author writes over `owner_id`, read and write alike. */
const OWN_ROWS_SET = PermissionSetSchema.parse({
  name: 'fos_own_rows',
  objects: { [PLAIN]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
  rowLevelSecurity: [RLS.ownerPolicy(PLAIN, 'owner_id')],
});
const OWN_ROWS = { ...INVOKER, permissions: [OWN_ROWS_SET.name] };
const SETS = [WRITER_SET, OWN_ROWS_SET];

const base = {
  sharingModel: 'public_read_write',
  tenancy: { enabled: false },
};
const id = { name: 'id', type: 'text', primaryKey: true };
const name = { name: 'name', type: 'text' };
const OBJECTS = [
  { ...base, name: PLAIN, label: 'Plain', datasource: REMOTE, external: { remoteName: PLAIN, writable: true }, fields: { id, name } },
  {
    ...base, name: DECLARED, label: 'Declared', datasource: REMOTE, external: { remoteName: DECLARED, writable: true },
    fields: { id, name, owner_id: { name: 'owner_id', label: 'Remote owner', type: 'text' } },
  },
  {
    ...base, name: MAPPED, label: 'Mapped', datasource: REMOTE,
    external: { remoteName: MAPPED, writable: true, columnMap: { account_manager: 'owner_id' } }, fields: { id, name },
  },
  { ...base, name: LOCAL, label: 'Local', fields: { id, name } },
];

class RemoteDriver extends SqlDriver {
  override name = REMOTE;
}
const sqlite = { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true };

let engine: ObjectQL;
let remote: SqlDriver;
let seq = 0;

beforeAll(async () => {
  engine = new ObjectQL();
  engine.registerDriver(new SqlDriver(sqlite) as never, true);
  remote = new RemoteDriver({ ...sqlite, schemaMode: 'external' } as never);
  engine.registerDriver(remote as never);
  await engine.init();
  const raw = (sql: string) => (remote as unknown as { knex: { raw(s: string): Promise<unknown> } }).knex.raw(sql);
  await raw(`CREATE TABLE ${PLAIN} (id text PRIMARY KEY, name text)`);
  await raw(`CREATE TABLE ${DECLARED} (id text PRIMARY KEY, name text, owner_id text)`);
  await raw(`CREATE TABLE ${MAPPED} (id text PRIMARY KEY, name text, account_manager text)`);
  engine.registerApp({
    id: 'com.objectstack.qa.federated-insert-owner-stamp',
    name: 'Owner stamp on imported tables',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    datasources: [{ name: REMOTE, driver: REMOTE, schemaMode: 'external', external: { allowWrites: true } }],
    objects: OBJECTS,
  } as never);
  await engine.syncSchemas();

  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, key: string) =>
        type === 'permission' ? SETS.find((s) => s.name === key) ?? null : engine.getSchema(key) ?? null,
      list: async () => SETS,
    },
  };
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: () => undefined,
    hook: () => undefined,
    getService: (key: string) => {
      if (!(key in services)) throw new Error(`service not registered: ${key}`);
      return services[key];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: WRITER_SET.name });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  wireEngineSecuritySource(engine, () => plugin);
});

afterAll(async () => {
  try { await engine?.destroy(); } catch { /* noop */ }
});

/** Insert under `context`, then read the row past every gate. */
async function insertAs(context: object, object: string, row: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const key = String(row.id ?? `fos_${++seq}`);
  await engine.insert(object, { id: key, name: 'n', ...row }, { context } as never);
  return (await engine.findOne(object, { where: { id: key }, context: { isSystem: true } } as never)) as Record<string, unknown>;
}

describe('[#42787] the owner stamp on an imported table', () => {
  it('the registry does inject owner_id into the imported object (the premise)', () => {
    expect(Object.keys((engine.getSchema(PLAIN) as { fields: object }).fields)).toContain('owner_id');
  });

  it.each([
    ['a direct create', INVOKER],
    ['an action body insert', ACTION_BODY],
  ])('%s lands where the table has no owner column, and is stamped where one is declared or mapped', async (_door, context) => {
    expect((await insertAs(context, PLAIN)).name).toBe('n');
    expect((await insertAs(context, DECLARED)).owner_id).toBe(ME);
    expect((await insertAs(context, MAPPED)).owner_id).toBe(ME);
    expect((await insertAs(context, LOCAL)).owner_id).toBe(ME);
  });

  it('a batch create lands on the table with no owner column', async () => {
    const rows = [{ id: 'fos_b1', name: 'b' }, { id: 'fos_b2', name: 'b' }];
    await engine.insert(PLAIN, rows, { context: { ...INVOKER } } as never);
    expect(await engine.count(PLAIN, { where: { name: 'b' }, context: { isSystem: true } } as never)).toBe(2);
  });

  it('a supplied foreign owner is still refused there: only the stamp is withheld', async () => {
    await expect(insertAs(INVOKER, PLAIN, { owner_id: OTHER })).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('a row with no provable owner is admitted to nobody by ownership', async () => {
    // Each door under an owner policy, over a row the remote holds. The insert
    // is judged on the row the stamp no longer completes, so it is refused.
    await insertAs(INVOKER, PLAIN, { id: 'fos_seen', name: 'seen' });
    const asOwner = { context: { ...OWN_ROWS } } as never;
    const only = { where: { id: 'fos_seen' }, context: { ...OWN_ROWS } } as never;
    expect(await engine.find(PLAIN, only).catch(() => [])).toEqual([]);
    await expect(engine.insert(PLAIN, { id: 'fos_mine', name: 'n' }, asOwner)).rejects.toThrow();
    await expect(engine.update(PLAIN, { name: 'taken' }, only)).rejects.toThrow();
    await expect(engine.delete(PLAIN, only)).rejects.toThrow();
    const row = await engine.findOne(PLAIN, { where: { id: 'fos_seen' }, context: { isSystem: true } } as never);
    expect((row as { name: string }).name).toBe('seen');
  });

  it('ownerIsStampable answers per object', () => {
    expect([PLAIN, DECLARED, MAPPED, LOCAL].map((n) => ownerIsStampable(engine.getSchema(n)))).toEqual([false, true, true, true]);
  });
});
