// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39737] The Setup datasource door, saving through the REAL kernel save: an
 * edit that re-points a datasource at another driver stores no credential of
 * the old driver, and the row at rest, the registry slot and the live pool
 * agree on that.
 *
 * The door builds the new pool from the author's body (its own restore of the
 * withheld credential runs only while the driver is unchanged), and sends the
 * kernel save the body a read serves. The save's carry-forward used to put the
 * old driver's withheld credential back onto the new driver's config, so the
 * row held a credential the live pool never used, and the next restart
 * connected the new driver with it. Now the save drops each withheld config
 * position on a driver change and names it, and the door relays that.
 *
 * Control: an edit that keeps the driver keeps the credential in all three
 * places.
 *
 * Composition: `DatasourceAdminServicePlugin` with the real
 * `ObjectStackProtocolImplementation` as its `protocol` service, both over one
 * stub engine holding `sys_metadata`. The legacy row holding an inline
 * credential is seeded directly, since no authoring door accepts one any more.
 * The kernel-only half is pinned in `@objectstack/metadata-protocol`
 * (`protocol.datasource-driver-change-carry-forward-39737.test.ts`).
 */
import { describe, expect, it } from 'vitest';
import {
  assertEngineDeleteDispatch,
  assertEngineFindOnePredicate,
  assertEngineUpdateDispatch,
  hashSpec,
} from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { DatasourceAdminServicePlugin } from '@objectstack/service-datasource';
// Pays these dist-resolved deps' first load at collection, never inside a clocked case.
import '@objectstack/lint';

type Row = Record<string, any>;

const whereValueMatches = (actual: unknown, want: unknown): boolean =>
  want !== null && typeof want === 'object' && Array.isArray((want as { $in?: unknown }).$in)
    ? (want as { $in: unknown[] }).$in.includes(actual)
    : actual === want;

const matches = (r: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`engine double: no '${k}' combinator`);
    return v === undefined || whereValueMatches(r[k], v);
  });

/** One stub engine over `sys_metadata`, serving both the kernel save and the door. */
function makeEngine() {
  const rows: Row[] = [];
  let nextId = 0;
  const drivers = new Map<string, unknown>();
  const engine: any = {
    rows,
    async findOne(table: string, opts: { where: Row }) {
      assertEngineFindOnePredicate(table, opts);
      return rows.find((r) => matches(r, opts.where)) ?? null;
    },
    async find(_table: string, opts: { where?: Row; limit?: number }) {
      const hits = rows.filter((r) => matches(r, opts?.where));
      return typeof opts?.limit === 'number' ? hits.slice(0, opts.limit) : hits;
    },
    async insert(table: string, data: Row) {
      if (table !== 'sys_metadata') return { id: 'side_table' };
      const row = { id: `r_${++nextId}`, ...data };
      rows.push(row);
      return { id: row.id };
    },
    async update(table: string, data: Row, opts: { where: Row }) {
      assertEngineUpdateDispatch(data, opts);
      if (table !== 'sys_metadata') return { id: null };
      const row = rows.find((r) => matches(r, opts.where));
      if (!row) return { id: null };
      Object.assign(row, data);
      return { id: row.id };
    },
    async delete(_table: string, opts: { where: Row }) {
      assertEngineDeleteDispatch(opts);
      const i = rows.findIndex((r) => matches(r, opts.where));
      if (i >= 0) rows.splice(i, 1);
      return true;
    },
    async transaction<T>(cb: (ctx: any, info: { owned: boolean }) => Promise<T>): Promise<T> {
      return cb(undefined, { owned: true });
    },
    async syncObjectSchema() { /* no DDL in this stub */ },
    registerDriver: (driver: { name: string }) => void drivers.set(driver.name, driver),
    unregisterDriver: (name: string) => drivers.delete(name),
    getDriverByName: (name: string) => drivers.get(name),
    registerDatasourceDef() {},
    markDatasourceUnavailable() {},
    clearDatasourceUnavailable() {},
    registry: {
      listItems: () => [],
      isPackageDisabled: () => false,
      getItem: () => undefined,
      registerItem: () => {},
      registerObject: () => {},
    },
  };
  return engine;
}

/** The legacy credential the stored postgres row holds inline, written before the write door closed on it. */
const PG_SECRET = 'pg-inline-secret-39737';
const LEGACY = {
  name: 'ledger',
  label: 'Ledger',
  driver: 'postgres',
  config: { host: 'db.internal', database: 'ledger', username: 'app', password: PG_SECRET },
};

async function boot(legacy: Row = LEGACY) {
  const engine = makeEngine();
  engine.rows.push({
    id: 'r_seed_ledger',
    type: 'datasource',
    name: 'ledger',
    organization_id: null,
    package_id: null,
    state: 'active',
    metadata: JSON.stringify(legacy),
    checksum: hashSpec(legacy),
    version: 1,
  });
  // The registry slot holds what the row holds, as boot restores it.
  const registry = new Map<string, unknown>([['ledger', { ...legacy, origin: 'runtime' }]]);
  const metadata = {
    get: async (_t: string, n: string) => registry.get(n),
    list: async () => [...registry.values()],
    register: async (_t: string, n: string, d: unknown) => void registry.set(n, d),
    unregister: async (_t: string, n: string) => void registry.delete(n),
  };
  /** The config every pool the door builds was built from. */
  const pools: Array<{ driver: unknown; config: Row }> = [];
  const driverFactory = {
    supports: (id: string) => id === 'postgres' || id === 'mysql',
    create: async (spec: { name: string; driver?: unknown; config?: Row }) => {
      pools.push({ driver: spec.driver, config: { ...(spec.config ?? {}) } });
      return { driver: { name: spec.name } as never, connect: async () => {}, disconnect: async () => {} };
    },
  };
  const services: Record<string, unknown> = {
    metadata,
    data: engine,
    protocol: new ObjectStackProtocolImplementation(engine),
  };
  const ctx: any = {
    getService: (name: string) => {
      if (name in services) return services[name];
      throw new Error(`no service ${name}`);
    },
    registerService: (name: string, svc: unknown) => void (services[name] = svc),
    trigger: async () => {},
    logger: { warn() {}, info() {}, error() {}, debug() {} },
  };
  const plugin = new DatasourceAdminServicePlugin({ driverFactory: driverFactory as never });
  await plugin.init(ctx);
  const door = services['datasource-admin'] as {
    getDatasource(name: string): Promise<Row | undefined>;
    updateDatasource(name: string, patch: Row): Promise<Row>;
  };
  const atRest = () => JSON.parse(String(engine.rows.find((r: Row) => r.type === 'datasource' && r.name === 'ledger')?.metadata));
  return { door, pools, registry, atRest };
}

describe('[#39737] the Setup door over the real kernel save: a driver change stores no credential of the old driver', () => {
  it('a driver change: the row at rest, the registry slot and the live pool all hold no old-driver credential, and the answer names the drop', async () => {
    const b = await boot();
    const served = await b.door.getDatasource('ledger');
    expect(served?.config).toEqual({ host: 'db.internal', database: 'ledger', username: 'app' });

    const answer = await b.door.updateDatasource('ledger', { driver: 'mysql', config: served!.config });

    const stored = b.atRest();
    expect(stored.driver).toBe('mysql');
    expect(stored.config).toEqual({ host: 'db.internal', database: 'ledger', username: 'app' });
    expect(JSON.stringify(stored)).not.toContain(PG_SECRET);
    // The pool the door built for the new driver: the same config as the row.
    expect(b.pools.at(-1)).toEqual({ driver: 'mysql', config: stored.config });
    expect((b.registry.get('ledger') as Row).config).toEqual(stored.config);
    expect(answer.droppedWithheldKeys).toEqual(['config.password']);
  });

  // The served URL echo is not the author's word: the read strips the
  // password out of the URL in place, so the served form holds a present
  // value there, and an edit that sends it back with another driver drops the
  // stored password exactly as one that omits `config.password` does.
  it('a driver change that keeps the served URL as-is: no old-driver credential anywhere, and the answer names the drop', async () => {
    const b = await boot({ ...LEGACY, config: { url: `postgres://app:${PG_SECRET}@db.internal/ledger` } });
    const served = await b.door.getDatasource('ledger');
    expect(served?.config).toEqual({ url: 'postgres://app@db.internal/ledger' });

    const answer = await b.door.updateDatasource('ledger', { driver: 'mysql', config: served!.config });

    const stored = b.atRest();
    expect(stored.driver).toBe('mysql');
    // The row keeps the URL as served, the old driver's password gone from it.
    expect(stored.config).toEqual({ url: 'postgres://app@db.internal/ledger' });
    expect(JSON.stringify(stored)).not.toContain(PG_SECRET);
    expect(JSON.stringify(b.registry.get('ledger'))).not.toContain(PG_SECRET);
    expect(b.pools.at(-1)).toEqual({ driver: 'mysql', config: stored.config });
    expect((b.registry.get('ledger') as Row).config).toEqual(stored.config);
    expect(answer.droppedWithheldKeys).toEqual(['config.url']);
  });

  it('control, the same driver: the row at rest, the registry slot and the live pool all keep the stored credential', async () => {
    const b = await boot();
    const served = await b.door.getDatasource('ledger');

    const answer = await b.door.updateDatasource('ledger', { config: { ...served!.config, host: 'db2.internal' } });

    const stored = b.atRest();
    expect(stored.config).toEqual({ ...LEGACY.config, host: 'db2.internal' });
    expect(b.pools.at(-1)).toEqual({ driver: 'postgres', config: stored.config });
    expect((b.registry.get('ledger') as Row).config).toEqual(stored.config);
    expect(answer).not.toHaveProperty('droppedWithheldKeys');
  });
});
