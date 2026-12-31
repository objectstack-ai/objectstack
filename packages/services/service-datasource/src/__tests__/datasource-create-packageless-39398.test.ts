// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0070 D1, ruling record 7408558495] The Setup datasource door saves
 * through the kernel save, into a named package.
 *
 * `POST /api/v1/datasources` used to insert a package-less `datasource` row
 * straight into `sys_metadata`, so the one new item the kernel's create
 * judgment never saw was a datasource an admin added in Setup. Now every write
 * of the door (create, update, credential migration) goes through
 * `saveMetaItem`, and:
 *
 *  - a create naming no package is the kernel's `422 WRITABLE_PACKAGE_REQUIRED`,
 *    answered in this door's words (the body's `package`), the writable
 *    packages on `details`; nothing is stored and the secret minted for it is
 *    removed again (premise 4 of the record);
 *  - a create naming one is saved there, create-only, with the reference it
 *    minted stated as `mintedCredentialsRef`;
 *  - an update is saved where its row is stored, and a refused one keeps the
 *    secret it replaces and drops the one it minted; so does a migration;
 *  - an edit sends the body a read serves, so a row holding cleartext stored
 *    before #8078 is judged on what the author wrote (the real save's carry-
 *    forward is pinned in `@objectstack/metadata-protocol`);
 *  - a refused update after the door rebuilt the pool puts the pool back on
 *    the stored record;
 *  - the save's projector registers the stored row and leaves the pool to the
 *    door, whose own verdict is the one recorded: one connect per create,
 *    `connected`, and one rebuild per connection change;
 *  - with no save to write through, the door refuses `503`: no direct write.
 *
 * The kernel save is `kernel-save.fixture.ts`: this package does not depend on
 * the metadata protocol. The own-reference judge itself, minted pass included,
 * is pinned on the real save in `@objectstack/metadata-protocol`.
 */

import { describe, it, expect, vi } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { DatasourceAdminServicePlugin } from '../datasource-admin-plugin.js';
import { registerDatasourceAdminRoutes } from '../admin-routes.js';
import type { IDatasourceDriverFactory } from '../contracts/index.js';
import { ENTITLED_CREDENTIAL, createSessionAuthService, createGrantsEngine } from './entitled-caller.fixture.js';
import { kernelSaveFixture, TEST_PACKAGE } from './kernel-save.fixture.js';
import { startAndConnect } from './outside-connects.fixture.js';
// Paid at module load, so the dist-resolved spec subpath's first transform is
// never inside a clocked case (`check-test-source-alias`, clocked-window rule).
import { getMetadataTypeRedactor } from '@objectstack/spec/kernel';
// Pay the source's dynamic `@objectstack/driver-sql` load at collection, not inside a
// clocked case (`check-test-source-alias`).
import '@objectstack/driver-sql';

type Row = Record<string, unknown>;

/** An engine over one `sys_metadata` table and a driver registry. */
function store() {
  const rows: Row[] = [];
  const drivers = new Map<string, unknown>();
  const match = (r: Row, w: Row = {}) => Object.entries(w).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`store double: no '${k}' combinator`);
    return r[k] === v;
  });
  return {
    rows,
    async find(_object: string, query: { where?: Row; limit?: number }) {
      const hits = rows.filter((r) => match(r, query?.where));
      return typeof query?.limit === 'number' ? hits.slice(0, query.limit) : hits;
    },
    async insert(_object: string, row: Row) {
      rows.push({ ...row });
      return row;
    },
    async update(_object: string, patch: Row, options: { where: Row }) {
      assertEngineUpdateDispatch(patch, options);
      for (const r of rows) if (match(r, options.where)) Object.assign(r, patch);
      return 1;
    },
    async delete(_object: string, options: { where: Row }) {
      assertEngineDeleteDispatch(options);
      const i = rows.findIndex((r) => match(r, options.where));
      if (i >= 0) rows.splice(i, 1);
      return true;
    },
    registerDriver: (driver: { name: string }) => void drivers.set(driver.name, driver),
    unregisterDriver: (name: string) => drivers.delete(name),
    getDriverByName: (name: string) => drivers.get(name),
    registerDatasourceDef() {},
    markDatasourceUnavailable() {},
    clearDatasourceUnavailable() {},
  };
}

/** A secret store whose live handles are readable, so "nothing left behind" is a reading. */
function secretStore() {
  const live = new Map<string, string>();
  let seq = 0;
  return {
    live,
    bind: vi.fn(async (input: { value: string }, hint: { name: string }) => {
      const ref = `sys_secret:${hint.name}_${++seq}`;
      live.set(ref, input.value);
      return ref;
    }),
    unbind: vi.fn(async (ref: string) => void live.delete(ref)),
    resolve: async (ref: string) => live.get(ref),
  };
}

/** A factory that counts the drivers it builds, per datasource, and the host each was built for. */
function countingFactory(): IDatasourceDriverFactory & { built: string[]; hosts: unknown[] } {
  const built: string[] = [];
  const hosts: unknown[] = [];
  return {
    built,
    hosts,
    supports: (id: string) => id === 'postgres',
    create: async (spec) => {
      built.push(String(spec.name));
      hosts.push((spec.config as { host?: unknown } | undefined)?.host);
      return { driver: { name: spec.name } as never, connect: async () => {}, disconnect: async () => {} };
    },
  };
}

async function boot(opts: { protocol?: boolean; start?: boolean; refuseUpdates?: boolean } = {}) {
  const data = store();
  const secrets = secretStore();
  const factory = countingFactory();
  const kernel = kernelSaveFixture(data as never, { writablePackages: [TEST_PACKAGE] });
  const saveMetaItem = kernel.saveMetaItem;
  if (opts.refuseUpdates) {
    kernel.saveMetaItem = async (request) => {
      if (request.parentVersion !== null) {
        kernel.saves.push(request);
        throw Object.assign(new Error('refused by the kernel save'), { code: 'INVALID_METADATA', status: 422 });
      }
      return saveMetaItem(request);
    };
  }
  const registry = new Map<string, unknown>();
  const metadata = {
    get: async (_t: string, n: string) => registry.get(n),
    list: async () => [...registry.values()],
    register: async (_t: string, n: string, d: unknown) => void registry.set(n, d),
    unregister: async (_t: string, n: string) => void registry.delete(n),
  };
  const services: Record<string, unknown> = { metadata, data, ...(opts.protocol === false ? {} : { protocol: kernel }) };
  const ctx: any = {
    getService: (name: string) => {
      if (name in services) return services[name];
      throw new Error(`no service ${name}`);
    },
    registerService: (name: string, svc: unknown) => void (services[name] = svc),
    trigger: async () => {},
    logger: { warn() {}, info() {}, error() {}, debug() {} },
  };
  const plugin = new DatasourceAdminServicePlugin({ driverFactory: factory, secrets });
  await plugin.init(ctx);
  if (opts.start) await startAndConnect(plugin, ctx);

  const server = new HonoHttpServer(0);
  const authService = createSessionAuthService();
  const grantsEngine = createGrantsEngine();
  registerDatasourceAdminRoutes(server, {
    getService: (name: string) =>
      name === 'auth' ? authService : name === 'objectql' || name === 'data' ? grantsEngine : services[name],
  } as never, '/api/v1');
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await server.getRawApp().fetch(new Request(`http://local/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: ENTITLED_CREDENTIAL },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    return { status: res.status, body: (await res.json()) as any };
  };
  return { data, secrets, factory, kernel, registry, services, send };
}

/** The pool verdict the connection service records for `name`. */
const connectionStatus = (b: { services: Record<string, unknown> }, name: string) =>
  (b.services['datasource-connection'] as { listConnectionStates(): Array<{ name: string; status: string }> })
    .listConnectionStates().find((s) => s.name === name)?.status;

const PG = { driver: 'postgres', config: { host: 'db.internal', database: 'app', username: 'app' } };
const storedBody = (row: Row | undefined) => (row ? JSON.parse(String(row.metadata)) : undefined);

describe('[ADR-0070 D1] POST /api/v1/datasources names a writable package', () => {
  it('no package: 422 WRITABLE_PACKAGE_REQUIRED in this door\'s words, nothing stored, the minted secret removed', async () => {
    const b = await boot();
    const res = await b.send('POST', '/datasources', { name: 'loose_ds', ...PG, secret: 'pw' });

    expect({ status: res.status, code: res.body.error?.code }).toEqual({ status: 422, code: 'WRITABLE_PACKAGE_REQUIRED' });
    expect(String(res.body.error?.message).startsWith("Cannot create datasource 'loose_ds' with no package")).toBe(true);
    expect(res.body.error?.details).toEqual({ writablePackages: [TEST_PACKAGE] });
    // The kernel was asked, with the reference this write minted…
    expect(b.kernel.saves).toHaveLength(1);
    expect(b.kernel.saves[0].mintedCredentialsRef).toMatch(/^sys_secret:loose_ds_/);
    // …and refused it, so nothing is stored and the secret has no referrer left.
    expect(b.data.rows).toEqual([]);
    expect(b.registry.has('loose_ds')).toBe(false);
    expect(b.secrets.unbind).toHaveBeenCalledWith(b.kernel.saves[0].mintedCredentialsRef);
    expect([...b.secrets.live.keys()]).toEqual([]);
  });

  it('a package: 201, saved create-only into it, the minted reference stated and stored with the row', async () => {
    const b = await boot();
    const res = await b.send('POST', '/datasources', { name: 'wh', ...PG, secret: 'pw', package: TEST_PACKAGE });

    expect(res.status).toBe(201);
    const [save] = b.kernel.saves;
    expect({ type: save.type, name: save.name, packageId: save.packageId, parentVersion: save.parentVersion })
      .toEqual({ type: 'datasource', name: 'wh', packageId: TEST_PACKAGE, parentVersion: null });
    const row = b.data.rows.find((r) => r.name === 'wh');
    expect(row?.package_id).toBe(TEST_PACKAGE);
    expect(storedBody(row).external.credentialsRef).toBe(save.mintedCredentialsRef);
    expect(storedBody(row).origin).toBe('runtime');
    expect([...b.secrets.live.keys()]).toEqual([save.mintedCredentialsRef]);
    // `package` lands the row; it is never a key of the record.
    expect('package' in storedBody(row)).toBe(false);
  });

  it('control: a create with no secret states no minted reference', async () => {
    const b = await boot();
    expect((await b.send('POST', '/datasources', { name: 'wh', ...PG, package: TEST_PACKAGE })).status).toBe(201);
    expect('mintedCredentialsRef' in b.kernel.saves[0]).toBe(false);
  });

  it('an empty `package` is a malformed request: 400, nothing saved, no secret minted', async () => {
    const b = await boot();
    const res = await b.send('POST', '/datasources', { name: 'wh', ...PG, secret: 'pw', package: '' });

    expect({ status: res.status, code: res.body.error?.code }).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
    expect(b.kernel.saves).toEqual([]);
    expect(b.secrets.bind).not.toHaveBeenCalled();
  });

  it('no metadata save on the host: 503, and no row is written any other way', async () => {
    const b = await boot({ protocol: false });
    const res = await b.send('POST', '/datasources', { name: 'wh', ...PG, secret: 'pw', package: TEST_PACKAGE });

    expect({ status: res.status, code: res.body.error?.code }).toEqual({ status: 503, code: 'SERVICE_UNAVAILABLE' });
    expect(b.data.rows).toEqual([]);
    expect([...b.secrets.live.keys()]).toEqual([]);
  });
});

describe('[ADR-0070 D1] the door\'s other writes go through the same save', () => {
  it('an update is saved in the package its row is stored in, stating the reference it minted', async () => {
    const b = await boot();
    await b.send('POST', '/datasources', { name: 'wh', ...PG, secret: 'pw', package: TEST_PACKAGE });
    const first = b.kernel.saves[0].mintedCredentialsRef;

    const res = await b.send('PATCH', '/datasources/wh', { label: 'Warehouse', secret: 'pw2' });

    expect(res.status).toBe(200);
    const update = b.kernel.saves[1];
    expect({ packageId: update.packageId, parentVersion: update.parentVersion }).toEqual({ packageId: TEST_PACKAGE, parentVersion: undefined });
    expect(update.mintedCredentialsRef).toMatch(/^sys_secret:wh_/);
    expect(update.mintedCredentialsRef).not.toBe(first);
    expect(storedBody(b.data.rows.find((r) => r.name === 'wh')).external.credentialsRef).toBe(update.mintedCredentialsRef);
    // The secret it replaced is retired once the new one is stored.
    expect([...b.secrets.live.keys()]).toEqual([update.mintedCredentialsRef]);
  });

  it('an update the kernel refuses keeps the stored secret and removes the one minted for it', async () => {
    const b = await boot({ refuseUpdates: true });
    await b.send('POST', '/datasources', { name: 'wh', ...PG, secret: 'pw', package: TEST_PACKAGE });
    const kept = b.kernel.saves[0].mintedCredentialsRef;

    const res = await b.send('PATCH', '/datasources/wh', { secret: 'pw2' });

    expect(res.status).toBe(400);
    expect(b.kernel.saves[1].mintedCredentialsRef).not.toBe(kept);
    expect(storedBody(b.data.rows.find((r) => r.name === 'wh')).external.credentialsRef).toBe(kept);
    expect([...b.secrets.live.keys()]).toEqual([kept]);
  });

  it('a credential migration the kernel refuses keeps the inline credential and removes the minted secret', async () => {
    const b = await boot({ refuseUpdates: true });
    const legacy = { name: 'legacy', origin: 'runtime', driver: 'postgres', config: { ...PG.config, password: 'hunter2' } };
    b.data.rows.push({ id: 'legacy_row', type: 'datasource', name: 'legacy', state: 'active', version: 1, package_id: null, metadata: JSON.stringify(legacy) });
    b.registry.set('legacy', legacy);

    const res = await b.send('POST', '/datasources/legacy/migrate-credential');

    expect(res.status).toBe(400);
    expect(b.kernel.saves.map((s) => [s.name, typeof s.mintedCredentialsRef])).toEqual([['legacy', 'string']]);
    expect(storedBody(b.data.rows[0]).config.password).toBe('hunter2');
    expect([...b.secrets.live.keys()]).toEqual([]);
  });
});

describe('[#39398 M1] an edit of a legacy row sends the kernel save the body a read serves', () => {
  // Stored before #8078: cleartext under the canonical key and a former alias.
  const legacy = { name: 'legacy', label: 'Legacy', origin: 'runtime', driver: 'postgres', config: { ...PG.config, password: 'hunter2', passwd: 'alias-secret' } };
  const edits: Array<[string, Row]> = [['a label edit', { label: 'Legacy (edited)' }], ['`active: false`', { active: false }]];
  for (const [edit, patch] of edits) {
    it(`${edit}: the saved body is the served form, no stored cleartext in it (the real save carries it forward)`, async () => {
      const b = await boot();
      b.data.rows.push({ id: 'legacy_row', type: 'datasource', name: 'legacy', state: 'active', version: 1, package_id: null, metadata: JSON.stringify(legacy) });
      b.registry.set('legacy', legacy);

      const res = await b.send('PATCH', '/datasources/legacy', patch);

      expect(res.status).toBe(200);
      const [save] = b.kernel.saves;
      expect(save.item).toEqual(getMetadataTypeRedactor('datasource')!({ ...legacy, ...patch }).item);
      expect(Object.keys((save.item as { config: Row }).config).sort()).toEqual(['database', 'host', 'username']);
    });
  }
});

describe('[ADR-0070 D1] the save\'s projector and the door\'s pool', () => {
  it('a create connects once and records the door\'s own verdict, `connected`: the projector registers the stored row and leaves the pool to the door', async () => {
    const b = await boot({ start: true });
    expect(b.kernel.projectors.has('datasource')).toBe(true);

    expect((await b.send('POST', '/datasources', { name: 'wh', ...PG, package: TEST_PACKAGE })).status).toBe(201);

    expect(b.factory.built).toEqual(['wh']);
    // A convergence inside the save would open the pool first, and the door's
    // own open would then record `already-registered` (dogfood #21923).
    expect(connectionStatus(b, 'wh')).toBe('connected');
    expect(b.registry.get('wh')).toMatchObject({ name: 'wh', origin: 'runtime' });
  });

  it('an update that changes the connection reconnects once: the door rebuilds before it stores, the projector adds no second rebuild', async () => {
    const b = await boot({ start: true });
    await b.send('POST', '/datasources', { name: 'wh', ...PG, secret: 'pw', package: TEST_PACKAGE });

    const res = await b.send('PATCH', '/datasources/wh', { config: { ...PG.config, host: 'db2.internal' }, secret: 'pw2' });

    expect(res.status).toBe(200);
    expect(b.factory.built).toEqual(['wh', 'wh']);
  });

  it('an update the kernel refuses after the rebuild puts the pool back on the stored record', async () => {
    const b = await boot({ start: true, refuseUpdates: true });
    await b.send('POST', '/datasources', { name: 'wh', ...PG, secret: 'pw', package: TEST_PACKAGE });
    const kept = b.kernel.saves[0].mintedCredentialsRef;

    const res = await b.send('PATCH', '/datasources/wh', { config: { ...PG.config, host: 'db2.internal' }, secret: 'pw2' });

    expect(res.status).toBe(400);
    // The create, the rebuild onto the refused configuration, and the rebuild back.
    expect(b.factory.built).toEqual(['wh', 'wh', 'wh']);
    expect(b.factory.hosts[b.factory.hosts.length - 1]).toBe('db.internal');
    expect(connectionStatus(b, 'wh')).toBe('connected');
    expect(storedBody(b.data.rows.find((r) => r.name === 'wh')).external.credentialsRef).toBe(kept);
    expect([...b.secrets.live.keys()]).toEqual([kept]);
  });

  it('control: a /meta save of a datasource, not the door\'s, still gets its pool from the projector', async () => {
    const b = await boot({ start: true });
    await b.kernel.saveMetaItem({ type: 'datasource', name: 'meta_wh', item: { name: 'meta_wh', ...PG }, packageId: TEST_PACKAGE });

    expect(b.factory.built).toEqual(['meta_wh']);
  });
});
