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
 * [#40166] The door decides "same driver" the way the kernel save does
 * (`resolveDriverId`, an unresolved id compared as written): a respelled driver
 * keeps the credential in the pool as the row keeps it. A driver change that
 * omits `config` behaves as one that sends the served config back, so a key
 * only the OLD driver withholds is dropped and named too.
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
    // Every id, plugin ids included: the factory is not the subject here.
    supports: (_id: string) => true,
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
  const secrets = { bind: async () => 'sys_secret:bound', resolve: async () => 'entered', unbind: async () => {} };
  const plugin = new DatasourceAdminServicePlugin({ driverFactory: driverFactory as never, secrets: secrets as never });
  await plugin.init(ctx);
  const door = services['datasource-admin'] as {
    getDatasource(name: string): Promise<Row | undefined>;
    updateDatasource(name: string, patch: Row, secret?: { value: string }): Promise<Row>;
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

const atRestConfigs = (b: Awaited<ReturnType<typeof boot>>) => ({
  row: b.atRest().config,
  slot: (b.registry.get('ledger') as Row).config,
  pool: b.pools.at(-1)?.config,
});

describe('[#40166] the Setup door reads "same driver" as the kernel save does', () => {
  it('a respelled driver (postgres to postgresql) with the served config: the row, the registry slot and the pool all keep the stored password', async () => {
    const b = await boot();
    const served = await b.door.getDatasource('ledger');

    const answer = await b.door.updateDatasource('ledger', { driver: 'postgresql', config: served!.config });

    expect(b.atRest().driver).toBe('postgresql');
    const { row, slot, pool } = atRestConfigs(b);
    expect(row).toEqual(LEGACY.config);
    expect(pool).toEqual(row);
    expect(slot).toEqual(row);
    expect(b.pools.at(-1)?.driver).toBe('postgresql');
    expect(answer).not.toHaveProperty('droppedWithheldKeys');
  });

  it('control, a real driver change that omits config: the same outcome as sending the served config back', async () => {
    const omitted = await boot();
    const omittedAnswer = await omitted.door.updateDatasource('ledger', { driver: 'mysql' });
    const sent = await boot();
    const served = await sent.door.getDatasource('ledger');
    const sentAnswer = await sent.door.updateDatasource('ledger', { driver: 'mysql', config: served!.config });

    const { row, slot, pool } = atRestConfigs(omitted);
    expect(row).toEqual({ host: 'db.internal', database: 'ledger', username: 'app' });
    expect(pool).toEqual(row);
    expect(slot).toEqual(row);
    expect(JSON.stringify(omitted.atRest())).not.toContain(PG_SECRET);
    expect(atRestConfigs(sent)).toEqual({ row, slot, pool });
    expect(omittedAnswer.droppedWithheldKeys).toEqual(['config.password']);
    expect(sentAnswer.droppedWithheldKeys).toEqual(omittedAnswer.droppedWithheldKeys);
  });

  // Keys only the old driver withholds: mongo's `options` secrets and turso's `authToken`.
  const MONGO = {
    name: 'ledger',
    label: 'Ledger',
    driver: 'mongodb',
    config: { url: 'mongodb://db.internal/ledger', options: { key: 'mongo-tls-key-40166', proxyPassword: 'mongo-proxy-40166' } },
  };
  const TURSO = {
    name: 'ledger',
    label: 'Ledger',
    driver: 'turso',
    config: { url: 'libsql://ledger.turso.io', authToken: 'turso-token-40166' },
  };

  it.each([
    ['mongodb', MONGO, { url: 'mongodb://db.internal/ledger', options: {} }, ['config.options.key', 'config.options.proxyPassword']],
    ['turso', TURSO, { url: 'libsql://ledger.turso.io' }, ['config.authToken']],
  ] as const)(
    'a %s row moved to a plugin driver with config omitted: every key only the old driver withholds is dropped from the row, the slot and the pool, and named',
    async (_old, legacy, kept, names) => {
      const b = await boot(legacy as unknown as Row);

      const answer = await b.door.updateDatasource('ledger', { driver: 'acme_plugin_driver' });

      expect(b.atRest().driver).toBe('acme_plugin_driver');
      const { row, slot, pool } = atRestConfigs(b);
      expect(row).toEqual(kept);
      expect(pool).toEqual(row);
      expect(slot).toEqual(row);
      expect(answer.droppedWithheldKeys).toEqual(names);
    },
  );

  it('control, the same driver with config omitted (a label edit): the row, the slot and the pool keep every stored key', async () => {
    const b = await boot(MONGO);

    const answer = await b.door.updateDatasource('ledger', { label: 'Ledger 2' });

    const { row, slot, pool } = atRestConfigs(b);
    expect(row).toEqual(MONGO.config);
    expect(slot).toEqual(row);
    expect(pool).toEqual(row);
    expect(answer).not.toHaveProperty('droppedWithheldKeys');
  });
});

// The door sends the save the `config` the author sent, so a value entered at a
// position the read withholds is the one stored, and only an untouched position
// is given the stored value back.
describe('an edit that enters a value at a withheld position: the row, the registry slot and the pool all hold it', () => {
  const url = 'mongodb://app@db.internal/ledger';
  const withOptions = (options: Row): Row => ({ ...LEGACY, driver: 'mongodb', config: { url, options } });

  it.each([
    ['in place of a stored one', { replicaSet: 'rs0', proxyPassword: 'stored' }, { proxyPassword: 'entered' }, undefined],
    ['where the row holds none', { replicaSet: 'rs0' }, { pfx: 'entered' }, undefined],
    [
      'under another letter case than the stored option', { replicaSet: 'rs0', PROXYPASSWORD: 'stored' },
      { proxyPassword: 'entered' }, ['config.options.PROXYPASSWORD'],
    ],
  ])('%s', async (_case, storedOptions, entered, dropped) => {
    const b = await boot(withOptions(storedOptions));
    const served = await b.door.getDatasource('ledger');
    expect(served?.config).toEqual({ url, options: { replicaSet: 'rs0' } });

    const answer = await b.door.updateDatasource('ledger', { config: { url, options: { ...served!.config.options, ...entered } } });

    const { row, slot, pool } = atRestConfigs(b);
    expect(row).toEqual({ url, options: { replicaSet: 'rs0', ...entered } });
    expect(slot).toEqual(row);
    expect(pool).toEqual(row);
    expect(answer.droppedWithheldKeys).toEqual(dropped);
  });

  it('in a value the read rewrites in place', async () => {
    const at = (options: unknown) => `mysql://app@db.internal/ledger?ssl=${encodeURIComponent(JSON.stringify(options))}`;
    const b = await boot({ ...LEGACY, driver: 'mysql', config: { url: at({ pfx: 'stored' }) } });

    await b.door.updateDatasource('ledger', { config: { url: at({ pfx: 'entered' }) } });

    const { row, slot, pool } = atRestConfigs(b);
    expect(row).toEqual({ url: at({ pfx: 'entered' }) });
    expect(slot).toEqual(row);
    expect(pool).toEqual(row);
  });

  it('in the secret field, beside a stored address no client can read: the address as served takes its place', async () => {
    const b = await boot({ ...LEGACY, driver: 'mysql', config: { url: 'mysql://app:p/w@db.internal/ledger' } });
    const served = await b.door.getDatasource('ledger');

    const answer = await b.door.updateDatasource('ledger', { config: served!.config }, { value: 'entered' });

    const { row, slot, pool } = atRestConfigs(b);
    expect(row).toEqual({ url: 'mysql://app@db.internal/ledger' });
    expect(slot).toEqual(row);
    expect(pool).toEqual(row);
    expect(b.atRest().external).toEqual({ credentialsRef: 'sys_secret:bound' });
    expect(answer.droppedWithheldKeys).toEqual(['config.url']);
  });

  it('control, the served config sent back: every stored value is kept, an option in another letter case included', async () => {
    const options = { replicaSet: 'rs0', PROXYPASSWORD: 'stored', autoEncryption: { kmsProviders: { 'aws:one': { accessKeyId: 'a', secretAccessKey: 'stored' } } } };
    const b = await boot(withOptions(options));
    const served = await b.door.getDatasource('ledger');

    const answer = await b.door.updateDatasource('ledger', { label: 'Ledger 2', config: served!.config });

    const { row, slot, pool } = atRestConfigs(b);
    expect(row).toEqual({ url, options });
    expect(slot).toEqual(row);
    expect(pool).toEqual(row);
    expect(answer).not.toHaveProperty('droppedWithheldKeys');
  });
});

describe('an edit of a mysql address whose `ssl` parameter holds a withheld member', () => {
  const at = (options: unknown, host = 'db.internal', rest = '') =>
    `mysql://app@${host}/ledger?ssl=${encodeURIComponent(JSON.stringify(options))}${rest}`;
  const PUBLIC = { ca: 'CA', rejectUnauthorized: true };

  it.each([
    ['`passphrase`', { passphrase: 'stored', ...PUBLIC }, PUBLIC],
    ['`key`', { key: 'stored', ...PUBLIC }, PUBLIC],
    // The client opens TLS for an array and reads no option from it.
    ['an array', [{ passphrase: 'stored', ...PUBLIC }], {}],
  ])('%s: the host and the query edited, the row and the pool keep TLS and the rest of its options', async (_case, options, rest) => {
    const url = at(options);
    const b = await boot({ ...LEGACY, driver: 'mysql', config: { url } });
    const served = await b.door.getDatasource('ledger');
    expect(served?.config).toEqual({ url: at(rest) });

    // Untouched, the stored address is kept byte for byte.
    await b.door.updateDatasource('ledger', { label: 'Ledger 2', config: served!.config });
    expect(atRestConfigs(b)).toEqual({ row: { url }, slot: { url }, pool: { url } });

    await b.door.updateDatasource('ledger', { config: { url: at(rest, 'db2.internal', '&charset=utf8mb4') } });
    const { row, slot, pool } = atRestConfigs(b);
    expect(row).toEqual({ url: at(rest, 'db2.internal', '&charset=utf8mb4') });
    expect(slot).toEqual(row);
    expect(pool).toEqual(row);
  });
});

describe('what the read cannot name is not lost by an untouched save', () => {
  it('a mongodb key provider whose name the client does not accept', async () => {
    const autoEncryption = {
      kmsProviders: { 'aws:a.b': { accessKeyId: 'a', secretAccessKey: 'stored' }, 'aws:one': { accessKeyId: 'b', secretAccessKey: 'stored' } },
      tlsOptions: { 'x.y': { tlsCertificateKeyFilePassword: 'stored' } },
    };
    const config = { url: 'mongodb://app@db.internal/ledger', options: { autoEncryption } };
    const b = await boot({ ...LEGACY, driver: 'mongodb', config });
    const served = await b.door.getDatasource('ledger');

    await b.door.updateDatasource('ledger', { label: 'Ledger 2', config: served!.config });

    expect(atRestConfigs(b)).toEqual({ row: config, slot: config, pool: config });
  });
});

describe('a stored address no client can read: only the save that binds its secret replaces it, and only with a host that is certain', () => {
  const external = { credentialsRef: 'sys_secret:stored' };
  const CUT = 'mysql://app:p/w@db.internal/ledger';

  it.each([
    ['a label edit', { label: 'Ledger 2' }, { url: CUT }],
    ['an untouched save', undefined, { url: CUT }],
    // A datasource that is off has no pool.
    ['switching it off', { active: false }, undefined],
  ])('%s leaves the stored address as it is, in the row, the registry slot and the pool', async (_case, patch, pooled) => {
    const b = await boot({ ...LEGACY, driver: 'mysql', config: { url: CUT }, external });
    const served = await b.door.getDatasource('ledger');

    const answer = await b.door.updateDatasource('ledger', patch ?? { label: 'Ledger 2', config: served!.config });

    expect(atRestConfigs(b)).toEqual({ row: { url: CUT }, slot: { url: CUT }, pool: pooled });
    expect(answer).not.toHaveProperty('droppedWithheldKeys');
  });

  it.each([
    ['mysql', 'mysql://app:p/w@db.internal/ledger?x=a@b'],
    ['postgres', 'postgres://h1:5432,h2:5432/ledger?x=a@b'],
    ['mysql', 'mysql://[::1]:99999/ledger@b'],
  ])('%s %s: saved as shown with the secret, it stays; an address the author writes replaces it', async (driver, url) => {
    const b = await boot({ ...LEGACY, driver, config: { url } });
    const served = await b.door.getDatasource('ledger');

    const answer = await b.door.updateDatasource('ledger', { config: served!.config }, { value: 'entered' });
    expect(answer).not.toHaveProperty('droppedWithheldKeys');
    expect(atRestConfigs(b)).toEqual({ row: { url }, slot: { url }, pool: { url } });

    const written = { url: `${driver}://app@db.internal/ledger` };
    await b.door.updateDatasource('ledger', { config: written }, { value: 'entered' });
    expect(atRestConfigs(b)).toEqual({ row: written, slot: written, pool: written });
  });
});

describe('a stored object in the config-level `ssl` key, over the metadata save', () => {
  it('is read without its secret members; the save refuses the row on any edit and leaves it as it is', async () => {
    const config = { host: 'db.internal', database: 'ledger', ssl: { ca: 'CA', key: 'stored', passphrase: 'stored', pfx: 'stored' } };
    const b = await boot({ ...LEGACY, config });
    expect((await b.door.getDatasource('ledger'))?.config).toEqual({ ...config, ssl: { ca: 'CA' } });

    await expect(b.door.updateDatasource('ledger', { label: 'Ledger 2' })).rejects.toMatchObject({ status: 422 });
    expect(b.atRest().config).toEqual(config);
  });
});
