// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D9] Two servers add a company to one organization at the same
 * moment: one of them does. And two servers put two units under each other: one
 * of them does. Both guards hold the organization (`organization-hold.ts`). On a
 * real database per dialect; the PostgreSQL and MySQL cases run where `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysBusinessUnit, SysOrganization } from '@objectstack/platform-objects/identity';
import { bindBusinessUnitParentCycleGuard } from './business-unit-parent-cycle-guard.js';
import { bindCompanyLimitGuard, type CompanyLimitEngine } from './company-limit-guard.js';

const BU = 'sys_business_unit';
const ORG = 'org_a';
const SYS = { isSystem: true, tenantId: ORG, positions: [], permissions: [] } as any;

const DATABASES = [
  { id: 'sqlite', url: 'file' },
  { id: 'postgres', url: process.env.OS_TEST_POSTGRES_URL },
  { id: 'mysql', url: process.env.OS_TEST_MYSQL_URL },
] as const;
type Database = (typeof DATABASES)[number];

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** An empty space of its own in the database, dropped after the test. */
async function spaceIn(database: Database): Promise<Record<string, unknown>> {
  if (database.id === 'sqlite') {
    const dir = mkdtempSync(path.join(tmpdir(), 'company-limit-'));
    cleanups.push(async () => rmSync(dir, { recursive: true, force: true }));
    return {
      client: 'better-sqlite3', connection: { filename: path.join(dir, 'one.db') }, useNullAsDefault: true,
      // Both servers share this process, so whoever holds the file could not go on while the other waits.
      pool: { min: 1, max: 1, afterCreate: (db: any, done: (err: unknown, db: unknown) => void) => { db.pragma('busy_timeout = 0'); done(null, db); } },
    };
  }
  const space = `company_limit_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  const client = database.id === 'mysql' ? 'mysql2' : 'pg';
  const run = async (statement: string) => {
    const server = new SqlDriver({ client, connection: database.url } as never);
    try { await server.execute(statement); } finally { await server.disconnect(); }
  };
  if (database.id === 'postgres') {
    await run(`CREATE SCHEMA ${space}`);
    cleanups.push(() => run(`DROP SCHEMA IF EXISTS ${space} CASCADE`));
    return { client, connection: database.url, searchPath: [space] };
  }
  await run(`CREATE DATABASE ${space}`);
  cleanups.push(() => run(`DROP DATABASE IF EXISTS ${space}`));
  const target = new URL(database.url!);
  target.pathname = `/${space}`;
  return { client, connection: target.toString() };
}

/** One server: its own engine and connections. `counted` runs when its guard has read the companies. */
async function server(config: Record<string, unknown>, counted: () => Promise<void> = async () => {}, allowed = 1, walked?: (reads: string[]) => Promise<void>) {
  const driver = new SqlDriver(config as never);
  const engine = new ObjectQL({ logger: { debug() {}, info() {}, warn() {}, error() {} } } as never);
  engine.registerDriver(driver as never, true);
  await engine.init();
  cleanups.push(() => engine.destroy());
  for (const def of [SysOrganization, SysBusinessUnit]) {
    engine.registerObject(def as never);
    await engine.syncObjectSchema(def.name);
  }
  const requireTransaction = engine.canRequireTransaction(BU);
  expect(requireTransaction).toBe(true);
  const host = (read: (object: string) => Promise<void>) => ({
    registerHook: engine.registerHook.bind(engine),
    unregisterHooksByPackage: engine.unregisterHooksByPackage.bind(engine),
    getDriverForObject: engine.getDriverForObject.bind(engine),
    getSchema: engine.getSchema.bind(engine),
    find: async (object: string, query: any, options: any) => {
      const rows = await engine.find(object, query, options);
      reads.push(options?.lockRows === true ? `${object} held` : object);
      await read(object);
      return rows;
    },
  }) as unknown as CompanyLimitEngine;
  const reads: string[] = [];
  if (walked) bindBusinessUnitParentCycleGuard(host(async (object) => { if (object === BU) await walked(reads); }), { requireTransaction });
  bindCompanyLimitGuard(host(async (object) => { if (object === BU) await counted(); }), {
    gate: async () => (allowed === 1 ? undefined : { companiesAllowed: () => ({ allowed }) }), requireTransaction,
  });
  return engine;
}

const company = (id: string) => ({ id, name: id, kind: 'company', organization_id: ORG });
const outcomeOf = (write: Promise<unknown>) => write.then(() => 'stored', (error) => String(error?.code ?? error?.message));

describe.each(DATABASES)('two servers at the same moment on $id', (database) => {
  it.skipIf(!database.url)('one company is stored, whichever comes first, and the other is refused', { timeout: 60_000 }, async () => {
    const config = await spaceIn(database);
    // Each waits after its count, long enough for the other to count too if nothing held it.
    const pause = () => new Promise<void>((resolve) => { setTimeout(resolve, 300); });
    const one = await server(config, pause);
    const two = await server(config, pause);
    await one.insert('sys_organization', { id: ORG, name: ORG, slug: ORG }, { context: SYS });

    const outcomes = await Promise.all([outcomeOf(one.insert(BU, company('acme'), { context: SYS })), outcomeOf(two.insert(BU, company('globex'), { context: SYS }))]);
    const stored = (await one.find(BU, { where: { kind: 'company' }, context: SYS })) as any[];

    expect(outcomes.filter((outcome) => outcome === 'stored'), JSON.stringify(outcomes)).toHaveLength(1);
    expect(stored).toHaveLength(1);
    // SQLite has one writer and no row lock: there the file itself turns the second one away.
    if (database.id !== 'sqlite') expect(outcomes).toContain('COMPANY_LIMIT_REACHED');
    // Tried again, it is refused by the count on every database.
    expect(await outcomeOf(two.insert(BU, company('initech'), { context: SYS }))).toBe('COMPANY_LIMIT_REACHED');
  });

  it.skipIf(!database.url)('a change of kind and a move at the same moment: one of them adds a company', { timeout: 60_000 }, async () => {
    if (database.id === 'sqlite') return; // one writer for the whole file, as for any two writes
    const config = await spaceIn(database);
    const pause = () => new Promise<void>((resolve) => { setTimeout(resolve, 300); });
    // A limit of two, reached by either of the writes: `group` has one company below it.
    const one = await server(config, pause, 2);
    const two = await server(config, pause, 2);
    await one.insert('sys_organization', { id: ORG, name: ORG, slug: ORG }, { context: SYS });
    await one.insert(BU, [company('group'), { ...company('acme'), parent_business_unit_id: 'group' }, { ...company('dept'), kind: 'department' }], { context: SYS });
    const outcomes = await Promise.all([
      outcomeOf(one.update(BU, { id: 'dept', kind: 'company' }, { where: { id: 'dept' }, context: SYS })),
      outcomeOf(two.update(BU, { id: 'acme', parent_business_unit_id: null }, { where: { id: 'acme' }, context: SYS })),
    ]);
    expect(outcomes.sort()).toEqual(['COMPANY_LIMIT_REACHED', 'stored']);
  });

  it.skipIf(!database.url)('a department is created while the other server adds a company', { timeout: 60_000 }, async () => {
    if (database.id === 'sqlite') return; // one writer for the whole file, as for any two writes
    const config = await spaceIn(database);
    let department: Promise<unknown> | undefined;
    const two = await server(config);
    const one = await server(config, async () => {
      department ??= two.insert(BU, { id: 'dept', name: 'dept', kind: 'department', organization_id: ORG }, { context: SYS });
      await department;
    });
    await one.insert('sys_organization', { id: ORG, name: ORG, slug: ORG }, { context: SYS });
    expect(await outcomeOf(one.insert(BU, company('acme'), { context: SYS }))).toBe('stored');
    expect(await outcomeOf(department!)).toBe('stored');
  });
});

describe.each(DATABASES)('two units put under each other at the same moment on $id', (database) => {
  const unit = (id: string) => ({ id, name: id, kind: 'department', organization_id: ORG });
  const refusalOf = (write: Promise<unknown>) => write.then(() => 'stored', (error) => error);
  const move = (engine: ObjectQL, id: string, parent: string) => refusalOf(
    engine.update(BU, { id, parent_business_unit_id: parent }, { where: { id }, context: SYS }));

  it.skipIf(!database.url)('the move that comes second is refused as the loop it would close', { timeout: 60_000 }, async () => {
    const config = await spaceIn(database);
    let second: Promise<unknown> | undefined;
    let secondWalked = () => {};
    const bothWalked = new Promise<void>((resolve) => { secondWalked = resolve; });
    const two = await server(config, undefined, 1, async () => secondWalked());
    // The first has read the tree. Now the second starts, and the first goes on once it has read the tree too, or
    // has been waiting for it for a while.
    const one = await server(config, undefined, 1, async () => {
      second ??= move(two, 'b', 'a');
      await Promise.race([bothWalked, new Promise((resolve) => { setTimeout(resolve, 1000); })]);
    });
    await one.insert('sys_organization', { id: ORG, name: ORG, slug: ORG }, { context: SYS });
    await one.insert(BU, [unit('a'), unit('b')], { context: SYS });

    const first = await move(one, 'a', 'b');
    const refused = await second! as any;
    const stored = (await one.find(BU, { where: {}, context: SYS })) as any[];
    const tree = Object.fromEntries(stored.map((row) => [row.id, row.parent_business_unit_id ?? null]));

    if (database.id === 'sqlite') {
      // One writer and no row lock: the file itself turns one of them away.
      expect([first, refused].filter((outcome) => outcome === 'stored')).toHaveLength(1);
      expect(Object.values(tree).filter(Boolean)).toHaveLength(1);
      return;
    }
    expect(first).toBe('stored');
    expect(tree).toEqual({ a: 'b', b: null });
    expect(refused).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'parent_business_unit_id', code: 'invalid_value' }] });
    expect(refused.message).toContain("Business unit 'a' sits below 'b'");
  });

  it.skipIf(!database.url)('two moves that make no loop both land', { timeout: 60_000 }, async () => {
    if (database.id === 'sqlite') return; // one writer for the whole file, as for any two writes
    const config = await spaceIn(database);
    let second: Promise<unknown> | undefined;
    const two = await server(config, undefined, 1, async () => {});
    const one = await server(config, undefined, 1, async () => {
      second ??= move(two, 'b', 'a');
      await new Promise((resolve) => { setTimeout(resolve, 200); });
    });
    await one.insert('sys_organization', { id: ORG, name: ORG, slug: ORG }, { context: SYS });
    await one.insert(BU, [unit('a'), unit('b'), unit('top')], { context: SYS });
    expect([await move(one, 'a', 'top'), await second]).toEqual(['stored', 'stored']);
    const stored = (await one.find(BU, { where: {}, context: SYS })) as any[];
    expect(Object.fromEntries(stored.map((row) => [row.id, row.parent_business_unit_id ?? null]))).toEqual({ a: 'top', b: 'a', top: null });
  });

  it.skipIf(!database.url)('the organization is held once for a move, and nothing is read for a write that leaves the parent alone', { timeout: 60_000 }, async () => {
    const config = await spaceIn(database);
    let reads: string[] = [];
    const engine = await server(config, undefined, 1, async (all) => { reads = all; });
    await engine.insert('sys_organization', { id: ORG, name: ORG, slug: ORG }, { context: SYS });
    await engine.insert(BU, [unit('a'), unit('b')], { context: SYS });
    expect(await move(engine, 'a', 'b')).toBe('stored');
    // The hold, the walk, and the count of the companies, which finds the organization held.
    expect(reads).toEqual(['sys_organization held', BU, BU]);

    reads.length = 0;
    await engine.update(BU, { id: 'a', name: 'Renamed' }, { where: { id: 'a' }, context: SYS });
    await engine.update(BU, { id: 'a', name: 'Saved whole', parent_business_unit_id: 'b' }, { where: { id: 'a' }, context: SYS });
    expect(reads).toEqual([]);
  });
});
