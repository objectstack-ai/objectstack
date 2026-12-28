// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#45454] A save that records who made it never waits for a connection while
// it holds one.
//
// The audit writer keeps one read of a user's name and shares it. A save with
// no transaction of its own started that read and queued for a connection,
// while saves of the same user, each inside a transaction, held every
// connection of the pool and waited for that very read. Neither side could go
// on, and the pool gave up after 60 seconds.
//
// Counted on the pool itself, with the real engine, the real writer and the
// real SQL driver. SQLite (a pool of one) always runs; PostgreSQL (a pool of
// five) runs where `OS_TEST_POSTGRES_URL` is set and is a named skip
// otherwise. It owns one schema, named from this file.

import { afterAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { installAuditWriters } from '@objectstack/plugin-audit';
import { installDefaultOrganization } from './default-organization.testkit.js';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const PG_SCHEMA = 'os_lv_actor_name_read_in_transaction';
/** Far above what these saves take, far below the driver's own 60 s. */
const acquireConnectionTimeout = 3_000;
const PACKAGE = 'com.objectstack.dogfood.actor-name-read';

interface Pool { numUsed(): number; numPendingAcquires(): number }
const poolOf = (driver: SqlDriver) => (driver as unknown as { knex: { client: { pool: Pool } } }).knex.client.pool;

async function adminRaw(...statements: string[]): Promise<void> {
  const admin = new SqlDriver({ client: 'pg', connection: PG_URL } as never);
  try {
    for (const statement of statements) await admin.execute(statement);
  } finally {
    await admin.disconnect();
  }
}

const CELLS = [
  {
    id: 'driver-sql (better-sqlite3 :memory:)', connections: 1, runs: true,
    make: async () => new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, acquireConnectionTimeout }),
    teardown: async () => {},
  },
  {
    id: PG_URL ? 'driver-sql (pg)' : 'driver-sql (pg): set OS_TEST_POSTGRES_URL to run', connections: 5, runs: Boolean(PG_URL),
    make: async () => {
      await adminRaw(`drop schema if exists ${PG_SCHEMA} cascade`, `create schema ${PG_SCHEMA}`);
      return new SqlDriver({ client: 'pg', connection: PG_URL, searchPath: [PG_SCHEMA], pool: { min: 0, max: 5 }, acquireConnectionTimeout } as never);
    },
    teardown: () => adminRaw(`drop schema if exists ${PG_SCHEMA} cascade`),
  },
];

const text = (name: string) => ({ name, label: name, type: 'text' as const });
const fields = (names: string[]) => Object.fromEntries(names.map((name) => [name, text(name)]));
const OBJECTS = [
  { name: 'an_task', label: 'Task', fields: { title: text('title') } },
  { name: 'sys_user', label: 'User', nameField: 'name', fields: { name: text('name') } },
  { name: 'sys_audit_log', label: 'Audit log', fields: fields(['action', 'user_id', 'actor', 'object_name', 'record_id', 'old_value', 'new_value', 'tenant_id', 'metadata']) },
  { name: 'sys_activity', label: 'Activity', fields: fields(['type', 'timestamp', 'summary', 'actor_id', 'actor_name', 'actor_avatar_url', 'object_name', 'record_id', 'record_label', 'metadata']) },
];

describe.each(CELLS)('[#45454] saves of one user on every connection: $id', ({ connections, runs, make, teardown }) => {
  let driver: SqlDriver | undefined;
  afterAll(async () => {
    if (!runs) return;
    await driver?.disconnect();
    await teardown();
  });

  it.skipIf(!runs)('each names its user on the connection it holds, with the first name read still in the queue', async () => {
    driver = await make();
    await driver.connect();
    const engine = new ObjectQL();
    engine.registerDriver(driver as never, true);
    for (const object of OBJECTS) engine.registry.registerObject(object as never, PACKAGE);
    await engine.syncSchemas();
    await installDefaultOrganization(engine as never);
    installAuditWriters(engine as never, PACKAGE);
    const system = { context: { isSystem: true } } as never;
    await engine.insert('sys_user', { id: 'u_ada', name: 'Ada Example' }, system);
    const ada = { context: { isSystem: true, userId: 'u_ada' } } as never;
    const pool = poolOf(driver);

    // A save outside any transaction stops right before its name read asks for a connection.
    let reached!: () => void;
    const atNameRead = new Promise<void>((resolve) => { reached = resolve; });
    let goOn!: () => void;
    const poolIsFull = new Promise<void>((resolve) => { goOn = resolve; });
    const find = driver.find.bind(driver);
    driver.find = async (object, query, options) => {
      if (object === 'sys_user' && !(options as { transaction?: unknown } | undefined)?.transaction) {
        reached();
        await poolIsFull;
      }
      return find(object, query, options);
    };
    const outside = engine.insert('an_task', { id: 'outside', title: 'outside' }, ada);
    await atNameRead;

    // Transactions take every connection, and the name read joins the queue behind them.
    let open = 0;
    let allOpen!: () => void;
    const opened = new Promise<void>((resolve) => { allOpen = resolve; });
    let save!: () => void;
    const maySave = new Promise<void>((resolve) => { save = resolve; });
    const waiting: number[] = [];
    const inside = Array.from({ length: connections }, (_, i) => engine.transaction(async () => {
      await engine.count('an_task', system);
      if (++open === connections) allOpen();
      await maySave;
      await engine.insert('an_task', { id: `inside ${i}`, title: 'inside' }, ada);
      waiting.push(pool.numPendingAcquires());
    }));
    await opened;
    goOn();
    await expect.poll(() => pool.numPendingAcquires()).toBe(1);
    expect(pool.numUsed()).toBe(connections);
    save();

    await Promise.all([...inside, outside]);
    // Nobody but the save outside ever waited for a connection.
    expect(Math.max(...waiting)).toBe(1);
    expect([pool.numUsed(), pool.numPendingAcquires()]).toEqual([0, 0]);
    const rows = (await engine.find('sys_activity', { where: { object_name: 'an_task' } }, system)) as { actor_name?: string }[];
    expect(rows.map((row) => row.actor_name)).toEqual(Array(connections + 1).fill('Ada Example'));
  }, 30_000);
});
