// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47406] An outside datasource whose host never answers does not decide
 * whether the server starts.
 *
 * ## The defect this pins closed
 *
 * `start()` opened the pool of every Setup-created datasource, one after the
 * other, and waited for each. A host that accepts a connection and says nothing
 * costs the driver's own limit of about ten seconds, so three of them passed
 * the kernel's 30 seconds for a plugin and the server exited.
 *
 * ## What the cases pin
 *
 *  - three such hosts, real sockets and the real mysql client: the start is
 *    over while all three connects are open;
 *  - a datasource that holds the app's own data is still waited for;
 *  - what a request, the admin page and a Test are told meanwhile;
 *  - an edit, a delete and a stop while the connect is open, or just opened;
 *  - a package that registers meanwhile and names it as its default: refused,
 *    never served by the default database;
 *  - the connects are bounded in number, and one that never ends is given up.
 *
 * No case waits for a clock: each waits for the event it is about. That the
 * start is short is read from what is still open when it is over: with the
 * defect, `start()` ended only after every one of these connects had.
 */

import { createServer, type Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
// Loaded lazily by the source; paid here, not inside a clocked case (`scripts/check-test-source-alias.mjs`).
import '@objectstack/driver-sqlite-wasm';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { BACKGROUND_CONNECT_CONCURRENCY, BackgroundConnects, PENDING_CONNECT_REASON } from '../background-connects.js';
import type { IDatasourceAdminService } from '../contracts/index.js';
import type { DatasourceConnectionSpec, IDatasourceDriverFactory } from '../contracts/datasource-driver-factory.js';
import type { DatasourceAdminService } from '../datasource-admin-service.js';
import { DatasourceAdminServicePlugin, type DatasourceAdminServicePluginOptions } from '../datasource-admin-plugin.js';
import type { DatasourceConnectionService } from '../datasource-connection-service.js';
import { createDefaultDatasourceDriverFactory } from '../default-datasource-driver-factory.js';
import { ExternalDatasourceServicePlugin } from '../plugin.js';
import { kernelSaveFixture, TEST_PACKAGE } from './kernel-save.fixture.js';
import { outsideConnected } from './outside-connects.fixture.js';
// Paid at collection, not inside a clocked case (`check-test-source-alias`).
import '@objectstack/driver-sql';
import '@objectstack/driver-sqlite-wasm';

const teardowns: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const t of teardowns.splice(0).reverse()) await t();
});

/** A driver whose connect ends when the case says so. */
interface Gate {
  spec: DatasourceConnectionSpec;
  open(): void;
  refuse(err: Error): void;
  disconnect: ReturnType<typeof vi.fn>;
  registerExternalObject: ReturnType<typeof vi.fn>;
  syncSchema: ReturnType<typeof vi.fn>;
}

/** Builds only gated drivers and tells the case about each connect that began. */
function gatedFactory() {
  const gates: Gate[] = [];
  const waiting: Array<{ count: number; resolve: () => void }> = [];
  const factory: IDatasourceDriverFactory = {
    supports: () => true,
    create: (spec) => {
      const disconnect = vi.fn(async () => {});
      const registerExternalObject = vi.fn(async () => {});
      const syncSchema = vi.fn(async (_table: string) => {});
      return {
        connect: () => new Promise<void>((resolve, reject) => {
          gates.push({ spec, open: resolve, refuse: reject, disconnect, registerExternalObject, syncSchema });
          for (const w of waiting) if (gates.length >= w.count) w.resolve();
        }),
        disconnect,
        driver: { name: spec.name, supports: {}, disconnect, registerExternalObject, syncSchema, find: async () => [] },
      };
    },
  };
  return {
    factory,
    gates,
    /** Settles once `count` connects have begun. */
    begun: (count: number) => new Promise<void>((resolve) => {
      if (gates.length >= count) resolve();
      else waiting.push({ count, resolve });
    }),
    gate: (name: string) => gates.filter((g) => g.spec.name === name).pop()!,
  };
}

const stored = (name: string, extra: Record<string, unknown> = {}) => ({
  name, driver: 'mysql', origin: 'runtime', active: true, config: { host: '127.0.0.1', port: 3306, database: 'x' }, ...extra,
});

const object = (name: string, extra: Record<string, unknown> = {}) => ({
  name, label: name, fields: { title: { type: 'text', label: 'Title' } }, ...extra,
});

const TENANT = { _packageId: 'app.ops', _provenance: 'org' };

/** One boot of the real plugins on a real engine, up to and not including `start()`. */
async function prepare(factory: IDatasourceDriverFactory, records: Array<Record<string, unknown>>, engineSetup: (ql: ObjectQL) => void = () => {}, options: Partial<DatasourceAdminServicePluginOptions> = {}) {
  const ql = new ObjectQL();
  const defaultInsert = vi.fn(async (_table: string, row: unknown) => row);
  // `create`: the engine's insert reaches the driver through it.
  ql.registerDriver({ name: 'default', supports: {}, find: async () => [], create: defaultInsert } as never, true);
  engineSetup(ql);
  const stores = new Map<string, Map<string, unknown>>([['datasource', new Map(records.map((r) => [r.name as string, r]))]]);
  const metadata = {
    get: async (t: string, n: string) => stores.get(t)?.get(n),
    list: async (t: string) => [...(stores.get(t)?.values() ?? [])],
    register: async (t: string, n: string, d: unknown) => {
      if (!stores.has(t)) stores.set(t, new Map());
      stores.get(t)!.set(n, d);
    },
    unregister: async (t: string, n: string) => void stores.get(t)?.delete(n),
  };
  // Off the engine's `sys_metadata` door, so the plugin takes its in-memory branch.
  const door = new Set(['find', 'findOne', 'insert', 'update', 'delete']);
  const data = new Proxy(ql, { get: (t, k, r) => (door.has(k as string) ? undefined : Reflect.get(t, k, r)) });
  const save = kernelSaveFixture(data as never);
  for (const r of records) save.memory.set(r.name as string, { id: r.name, name: r.name, type: 'datasource', version: 1, state: 'active' });
  const services = new Map<string, unknown>([
    ['objectql', ql], ['data', data], ['metadata', metadata], ['protocol', save],
  ]);
  const ctx = {
    getService: (n: string) => {
      if (!services.has(n)) throw new Error(`no service: ${n}`);
      return services.get(n);
    },
    registerService: (n: string, s: unknown) => void services.set(n, s),
    trigger: async () => {},
    hook: () => {},
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  };
  const plugin = new DatasourceAdminServicePlugin({ driverFactory: factory, ...options });
  // The engine's own plugin, for what its `init()` gives the engine; the services stay this fixture's.
  const own = new Map(services);
  await new ObjectQLPlugin(ql).init(ctx as never);
  for (const [name, service] of own) services.set(name, service);
  await plugin.init(ctx as never);
  await new ExternalDatasourceServicePlugin().init(ctx as never);
  teardowns.push(() => plugin.destroy());
  return {
    ql,
    plugin,
    start: () => plugin.start(ctx as never),
    admin: services.get('datasource-admin') as IDatasourceAdminService,
    connection: services.get('datasource-connection') as DatasourceConnectionService,
    external: services.get('external-datasource') as { testConnection(name: string): Promise<unknown> },
    defaultInsert,
    write: (name: string, row: Record<string, unknown>) => ql.insert(name, row, { context: { isSystem: true } } as never),
    read: (name: string) => ql.find(name, { context: { isSystem: true } } as never),
  };
}

const settledYet = async (p: Promise<unknown>) => {
  const open = Symbol('open');
  return (await Promise.race([p.then(() => 'settled', () => 'settled'), new Promise((r) => setImmediate(() => r(open)))])) !== open;
};

describe('[#47406] three datasources whose host accepts and never answers', () => {
  it('the start is over while all three connects are open, and a stop leaves none behind', async () => {
    const sockets = new Set<Socket>();
    let reached: () => void;
    const allReached = new Promise<void>((resolve) => { reached = resolve; });
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => {});
      if (sockets.size === 3) reached();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    teardowns.push(() => {
      for (const s of sockets) s.destroy();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    });
    const { port } = server.address() as { port: number };
    const names = ['dead1', 'dead2', 'dead3'];
    const boot = await prepare(
      createDefaultDatasourceDriverFactory({}),
      names.map((n) => stored(n, { config: { host: '127.0.0.1', port, database: 'x', username: 'u' } })),
    );

    await boot.start();
    await allReached;
    expect(names.filter((n) => boot.connection.pendingConnect(n))).toEqual(names);

    await boot.plugin.destroy();
    expect(names.filter((n) => boot.connection.pendingConnect(n) || boot.ql.getDriverByName(n))).toEqual([]);
  });
});

describe('[#47406] which datasources a start waits for', () => {
  const OWN: Array<[string, (ql: ObjectQL) => void]> = [
    ['an object of a code package is bound to it', (ql) => {
      (ql as any).registry.registerObject(object('acme_note', { datasource: 'ds' }), 'com.acme');
    }],
    ['a mapping rule sends an object of a code package to it', (ql) => {
      (ql as any).registry.registerObject(object('acme_note'), 'com.acme');
      ql.setDatasourceMapping([{ objectPattern: 'acme_*', datasource: 'ds' }] as never);
    }],
    ['a package names it as its default', (ql) => {
      (ql as any).registry.installPackage({ id: 'com.acme', name: 'Acme', version: '1.0.0', defaultDatasource: 'ds' }, 'code');
    }],
  ];
  it.each(OWN)('waits when %s', async (_label, setup) => {
    const { factory, begun, gate } = gatedFactory();
    const boot = await prepare(factory, [stored('ds')], setup);

    const started = boot.start();
    await begun(1);
    expect(await settledYet(started)).toBe(false);

    gate('ds').open();
    await started;
    expect(boot.ql.getDriverByName('ds')).toBeDefined();
  });

  it('does not wait when only an object made in the environment is bound to it', async () => {
    const { factory, begun, gate } = gatedFactory();
    const boot = await prepare(factory, [stored('ds')], (ql) => {
      (ql as any).registry.registerObject(object('ops_note', { datasource: 'ds', ...TENANT }), 'app.ops');
    });

    await boot.start();
    await begun(1);
    expect(boot.ql.getDriverByName('ds')).toBeUndefined();

    gate('ds').open();
    await outsideConnected(boot.plugin);
    expect(boot.ql.getDriverByName('ds')).toBeDefined();
  });
});

describe('[#47406] while the connect is open', () => {
  async function connecting(records = [stored('wh', { schemaMode: 'external', external: {} })]) {
    const gated = gatedFactory();
    const boot = await prepare(gated.factory, records, (ql) => {
      (ql as any).registry.registerObject(
        object('ops_orders', { datasource: 'wh', external: { remoteName: 'orders' }, ...TENANT }), 'app.ops');
    });
    await boot.start();
    await gated.begun(records.length);
    return { ...boot, ...gated };
  }

  it('a request is refused as for a failed datasource, saying the connect is under way; afterwards it reads', async () => {
    const { read, gate, plugin } = await connecting();
    // The REST door answers this code with a 503.
    await expect(read('ops_orders')).rejects.toMatchObject({
      code: 'ERR_DATASOURCE_UNAVAILABLE',
      datasource: 'wh',
      kind: 'failed',
      message: expect.stringContaining(PENDING_CONNECT_REASON),
    });

    gate('wh').open();
    await outsideConnected(plugin);
    // The engine binds federated objects at `kernel:ready` alone, so this connect does it.
    expect(gate('wh').registerExternalObject).toHaveBeenCalledTimes(1);
    await expect(read('ops_orders')).resolves.toEqual([]);
  });

  it('the admin page shows no verdict, and the one the connect ends with afterwards', async () => {
    const { admin, gate, plugin } = await connecting();
    const status = async () => (await admin.listDatasources()).find((d) => d.name === 'wh')?.status;
    expect(await status()).toBe('unvalidated');

    gate('wh').refuse(Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }));
    await outsideConnected(plugin);
    expect(await status()).toBe('error');
  });

  it('a Test says the connect is under way', async () => {
    const { external } = await connecting();
    expect(await external.testConnection('wh')).toMatchObject({ ok: false, error: expect.stringContaining(PENDING_CONNECT_REASON) });
  });

  it('an edit takes the name over; the abandoned connection is closed when it opens and never serves', async () => {
    const { admin, ql, gate, gates, begun, connection } = await connecting();
    const first = gate('wh');

    const edited = admin.updateDatasource('wh', { config: { host: '127.0.0.2', port: 3306, database: 'x' } });
    await begun(2);
    gates[1].open();
    expect((await edited).status).toBe('ok');
    const serving = ql.getDriverByName('wh');
    expect(serving).toBeDefined();

    first.open();
    await vi.waitFor(() => expect(first.disconnect).toHaveBeenCalled());
    expect(ql.getDriverByName('wh')).toBe(serving);
    expect(connection.getConnectionState('wh')?.availability).toBe('available');
    expect(gates[1].disconnect).not.toHaveBeenCalled();
  });

  it('a delete ends it: no driver and no verdict is left, however the connect ends', async () => {
    const { admin, ql, gate, connection } = await connecting([stored('wh'), stored('other')]);
    // `wh` holds an object, so only the other one can be deleted.
    await admin.removeDatasource('other');
    gate('other').open();
    await vi.waitFor(() => expect(gate('other').disconnect).toHaveBeenCalled());

    expect(ql.getDriverByName('other')).toBeUndefined();
    expect(connection.pendingConnect('other')).toBeUndefined();
    expect(connection.getConnectionState('other')).toBeUndefined();
    expect(connection.pendingConnect('wh')).toBeDefined();
  });

  it.each(['open', 'refuse'] as const)('a stop does not wait for it, and a late %s disturbs nothing', async (end) => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    teardowns.push(() => void process.off('unhandledRejection', unhandled));
    const { plugin, ql, gate } = await connecting();

    await plugin.destroy();
    gate('wh')[end](new Error('connection refused'));
    if (end === 'open') await vi.waitFor(() => expect(gate('wh').disconnect).toHaveBeenCalled());
    await new Promise((resolve) => setImmediate(resolve));

    expect(ql.getDriverByName('wh')).toBeUndefined();
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe('[#47406] a package that registers while its default datasource is connecting', () => {
  /** The package's own default, asked of the engine `ObjectQLPlugin` composes, with the real connection service. */
  async function latePackage() {
    const gated = gatedFactory();
    const boot = await prepare(gated.factory, [stored('ledger')]);
    await boot.start();
    await gated.begun(1);
    // Restored after the start (`os package install`), so the start could not count it as the app's own.
    boot.ql.registerApp({
      id: 'com.example.led', name: 'Ledger', version: '1.0.0', type: 'app', namespace: 'led', defaultDatasource: 'ledger',
      objects: [object('led_note')],
    } as never);
    return { ...boot, ...gated };
  }
  const refused = { code: 'ERR_DATASOURCE_UNAVAILABLE', datasource: 'ledger', message: expect.stringContaining(PENDING_CONNECT_REASON) };

  it('its reads and writes are refused, never served by the default database; then they reach its own', async () => {
    const { read, write, gate, plugin, ql, defaultInsert } = await latePackage();
    await expect(write('led_note', { title: 'x' })).rejects.toMatchObject(refused);
    await expect(read('led_note')).rejects.toMatchObject(refused);
    expect(defaultInsert).not.toHaveBeenCalled();

    gate('ledger').open();
    await outsideConnected(plugin);
    expect(ql.resolveEffectiveDatasource('led_note')).toBe('ledger');
    // The package's own sync skipped the object, so this connect brings it to its database.
    expect(gate('ledger').syncSchema.mock.calls.map(([table]) => table)).toEqual(['led_note']);
    await expect(read('led_note')).resolves.toEqual([]);
  });

  it('they stay refused while an edit takes the connect over', async () => {
    const { read, admin, begun, gates, gate } = await latePackage();
    const edited = admin.updateDatasource('ledger', { config: { host: '127.0.0.2', port: 3306, database: 'x' } });
    await begun(2);
    await expect(read('led_note')).rejects.toMatchObject(refused);
    gates[1].open();
    await edited;
    expect(gate('ledger').syncSchema.mock.calls.map(([table]) => table)).toEqual(['led_note']);
    await expect(read('led_note')).resolves.toEqual([]);
  });

  // [#47568] The refusal outlives the connect: see the cases at the end of this file.
  it('once the connect has FAILED they stay refused, without the "under way" wording', async () => {
    const { ql, read, write, gate, plugin, defaultInsert } = await latePackage();
    gate('ledger').refuse(new Error('refused'));
    await outsideConnected(plugin);
    expect(ql.resolveEffectiveDatasource('led_note')).toBe('ledger');
    const failed = { code: 'ERR_DATASOURCE_UNAVAILABLE', datasource: 'ledger', kind: 'failed', message: expect.not.stringContaining(PENDING_CONNECT_REASON) };
    await expect(read('led_note')).rejects.toMatchObject(failed);
    await expect(write('led_note', { title: 'x' })).rejects.toMatchObject(failed);
    expect(defaultInsert).not.toHaveBeenCalled();
  });
});

describe('[#47406] a stop or an edit right after the connection opened', () => {
  // The connect goes on in a few microtasks after the driver opened: a stop at each of them.
  it.each(Array.from({ length: 12 }, (_, i) => i))('a stop %i microtasks later leaves no driver and closes the connection', async (ticks) => {
    const { factory, begun, gate } = gatedFactory();
    const boot = await prepare(factory, [stored('wh')]);
    await boot.start();
    await begun(1);

    gate('wh').open();
    for (let i = 0; i < ticks; i += 1) await Promise.resolve();
    await boot.plugin.destroy();
    await new Promise((resolve) => setImmediate(resolve));

    expect(boot.ql.getDriverByName('wh')).toBeUndefined();
    expect(gate('wh').disconnect).toHaveBeenCalledTimes(1);
  });
});

describe('[#47406] the connects are bounded', () => {
  it(`no more than ${BACKGROUND_CONNECT_CONCURRENCY} run at one time, and all get their turn`, async () => {
    const { factory, begun, gates } = gatedFactory();
    const names = Array.from({ length: BACKGROUND_CONNECT_CONCURRENCY + 3 }, (_, i) => `ds${i}`);
    const boot = await prepare(factory, names.map((n) => stored(n)));
    await boot.start();
    await begun(BACKGROUND_CONNECT_CONCURRENCY);
    await new Promise((resolve) => setImmediate(resolve));
    expect(gates).toHaveLength(BACKGROUND_CONNECT_CONCURRENCY);
    expect(names.every((n) => boot.connection.pendingConnect(n))).toBe(true);

    gates[0].refuse(new Error('refused'));
    await begun(BACKGROUND_CONNECT_CONCURRENCY + 1);
    for (let i = 1; i < names.length; i += 1) {
      await begun(i + 1);
      gates[i].open();
    }
    await outsideConnected(boot.plugin);
    expect(names.filter((n) => boot.ql.getDriverByName(n))).toHaveLength(names.length - 1);
  });

  it('a connect that never ends is given up at the limit, and the next one runs', async () => {
    const connects = new BackgroundConnects(1);
    connects.reserve('never');
    connects.reserve('next');
    const ended: string[] = [];
    await connects.run(['never', 'next'], async (name, slot) => {
      if (name === 'never') {
        await expect(slot.open({ connect: () => new Promise(() => {}) })).rejects.toBeInstanceOf(Error);
      }
      ended.push(name);
    });
    expect(ended.sort()).toEqual(['never', 'next']);
    expect(connects.get('never')).toBeUndefined();
  });
});

describe('[#47568] the default datasource of a package, through the real plugins', () => {
  const MAPPED = [{ objectPattern: 'map_*', datasource: 'ledger' }];
  const PLATFORM = { id: 'com.objectstack.fx', name: 'Platform', version: '1.0.0', type: 'plugin', scope: 'system' };
  /** An app that names `ledger`, an object a rule sends there, and a platform package that names it too. */
  const apps = (ql: ObjectQL) => {
    ql.registerApp({ id: 'com.example.led', name: 'Ledger', version: '1.0.0', type: 'app', defaultDatasource: 'ledger', objects: [object('led_note')] } as never);
    ql.registerApp({ id: 'com.example.map', name: 'Mapped', version: '1.0.0', type: 'app', objects: [object('map_note')] } as never);
    ql.registerApp({ ...PLATFORM, defaultDatasource: 'ledger', objects: [object('fx_user')] } as never);
    ql.setDatasourceMapping(MAPPED as never);
  };
  const EDIT = { config: { host: '127.0.0.2', port: 3306, database: 'x' } };
  const underWay = { code: 'ERR_DATASOURCE_UNAVAILABLE', datasource: 'ledger', message: expect.stringContaining(PENDING_CONNECT_REASON) };
  const OBJECTS = ['led_note', 'map_note'];

  async function serving() {
    const gated = gatedFactory();
    const boot = await prepare(gated.factory, [stored('ledger')], apps);
    const started = boot.start();
    await gated.begun(1);
    gated.gates[0].open();
    await started;
    return { ...boot, ...gated, first: boot.ql.getDriverByName('ledger') };
  }

  it('a policy that blocks it: the app is refused, the platform package answers from the default database', async () => {
    const { factory } = gatedFactory();
    const boot = await prepare(factory, [stored('ledger')], apps, {
      connectPolicy: { canConnect: () => ({ allow: false, reason: 'not here' }) },
    } as never);
    await boot.start();
    for (const name of OBJECTS) {
      await expect(boot.write(name, { title: 'x' })).rejects.toMatchObject({ code: 'ERR_DATASOURCE_UNAVAILABLE', kind: 'blocked' });
    }
    expect(boot.defaultInsert).not.toHaveBeenCalled();
    await expect(boot.read('fx_user')).resolves.toEqual([]);
  });

  it('while an edit rebuilds the connection both are refused; the default database sees neither; then the new one serves', async () => {
    const { admin, ql, read, write, begun, gates, defaultInsert, first } = await serving();
    const edited = admin.updateDatasource('ledger', EDIT);
    await begun(2);
    for (const name of OBJECTS) {
      await expect(read(name)).rejects.toMatchObject(underWay);
      await expect(write(name, { title: 'x' })).rejects.toMatchObject(underWay);
    }
    expect(defaultInsert).not.toHaveBeenCalled();

    gates[1].open();
    expect((await edited).status).toBe('ok');
    expect(ql.getDriverByName('ledger')).not.toBe(first);
    expect(gates[0].disconnect).toHaveBeenCalledTimes(1);
    for (const name of OBJECTS) await expect(read(name)).resolves.toEqual([]);
  });

  it('a rebuild that fails gives the app its own database back, never the default one', async () => {
    const { admin, ql, read, begun, gates, first } = await serving();
    const edited = admin.updateDatasource('ledger', EDIT);
    await begun(2);
    gates[1].refuse(new Error('refused'));
    await edited.catch(() => undefined);
    expect(ql.getDriverForObject('led_note')).toBe(first);
    expect(gates[0].disconnect).not.toHaveBeenCalled();
    await expect(read('led_note')).resolves.toEqual([]);
  });

  it('a server stop during the rebuild closes both connections and leaves neither serving', async () => {
    const { admin, plugin, ql, begun, gates } = await serving();
    const edited = admin.updateDatasource('ledger', EDIT).catch(() => undefined);
    await begun(2);
    await plugin.destroy();
    gates[1].open();
    await edited;
    await vi.waitFor(() => {
      for (const gate of gates) expect(gate.disconnect).toHaveBeenCalledTimes(1);
    });
    expect(ql.getDriverByName('ledger')).toBeUndefined();
  });

  it('a second edit waits for the first rebuild, and its connection is the one that serves', async () => {
    const { connection, ql, begun, gates } = await serving();
    const rebuild = (host: string) => connection.reconnect(
      stored('ledger', { config: { host, port: 3306, database: 'x' } }) as never, { previous: stored('ledger') } as never);
    const edits = [rebuild('127.0.0.2'), rebuild('127.0.0.3')];
    await begun(2);
    await new Promise((resolve) => setImmediate(resolve));
    expect(gates).toHaveLength(2);
    gates[1].open();
    await begun(3);
    gates[2].open();
    expect((await Promise.all(edits)).map((r) => r.status)).toEqual(['connected', 'connected']);
    expect(gates.map((g) => g.disconnect.mock.calls.length)).toEqual([1, 1, 0]);
    expect(ql.getDriverByName('ledger')).toBeDefined();
  });

  it('a datasource made in Setup under that name gets the tables of the app, and none of the platform package', async () => {
    const { factory, begun, gate } = gatedFactory();
    const boot = await prepare(factory, [], apps);
    await boot.start();
    const { name, driver, config } = stored('ledger');
    const created = boot.admin.createDatasource({ name, label: 'Ledger', driver, config, autoConnect: true } as never, undefined, { package: TEST_PACKAGE });
    await begun(1);
    gate('ledger').open();
    await created;
    expect(gate('ledger').syncSchema.mock.calls.map(([table]) => table).sort()).toEqual(OBJECTS);
    await expect(boot.read('led_note')).resolves.toEqual([]);
  });

  // ── [#47676] Switched off or deleted in Setup ─────────────────────────────

  const off = { code: 'ERR_DATASOURCE_UNAVAILABLE', datasource: 'ledger', message: expect.stringContaining('switched off') };
  const refusedEverywhere = async ({ read, write, defaultInsert }: Pick<Awaited<ReturnType<typeof prepare>>, 'read' | 'write' | 'defaultInsert'>) => {
    for (const name of OBJECTS) {
      await expect(read(name)).rejects.toMatchObject(off);
      await expect(write(name, { title: 'x' })).rejects.toMatchObject(off);
    }
    expect(defaultInsert).not.toHaveBeenCalled();
    // The platform's own package keeps answering.
    await expect(read('fx_user')).resolves.toEqual([]);
  };

  it('[#47676] switched off: the app is refused, never served by the default database; switched on again it is back', async () => {
    const boot = await serving();
    expect((await boot.admin.updateDatasource('ledger', { active: false })).status).toBe('unvalidated');
    expect(boot.ql.getDriverByName('ledger')).toBeUndefined();
    await refusedEverywhere(boot);
    // An edit of a switched-off one leaves it switched off.
    await boot.admin.updateDatasource('ledger', { label: 'Books' });
    await refusedEverywhere(boot);

    const on = boot.admin.updateDatasource('ledger', { active: true });
    await boot.begun(2);
    boot.gates[1].open();
    await on;
    for (const name of OBJECTS) {
      expect(boot.ql.getDriverForObject(name)).toBe(boot.ql.getDriverByName('ledger'));
      await expect(boot.read(name)).resolves.toEqual([]);
    }
  });

  it('[#47676] no request reaches the default database in the moment the pool is taken out', async () => {
    const { admin, ql } = await serving();
    const seen = new Set<unknown>();
    const evict = ql.unregisterDriver.bind(ql);
    let watched: Promise<void> | undefined;
    vi.spyOn(ql, 'unregisterDriver').mockImplementation((name) => {
      const gone = evict(name);
      // Every turn of the microtask queue a waiting request could run in.
      watched = (async () => { for (let i = 0; i < 50; i++) { seen.add(ql.resolveEffectiveDatasource('led_note')); await Promise.resolve(); } })();
      return gone;
    });
    await admin.updateDatasource('ledger', { active: false });
    await watched;
    expect([...seen]).toEqual(['ledger']);
  });

  it('[#47676] stored switched off: still refused after a restart, for a package installed later too, and nothing connects', async () => {
    const { factory, gates } = gatedFactory();
    const boot = await prepare(factory, [stored('ledger', { active: false })], apps);
    await boot.start();
    expect(gates).toHaveLength(0);
    await refusedEverywhere(boot);
    boot.ql.registerApp({ id: 'com.example.late', name: 'Late', version: '1.0.0', type: 'app', defaultDatasource: 'ledger', objects: [object('late_note')] } as never);
    await expect(boot.write('late_note', { title: 'x' })).rejects.toMatchObject(off);
    // Bound by name, in a package without a default datasource.
    boot.ql.registerApp({ id: 'com.example.named', name: 'Named', version: '1.0.0', type: 'app', objects: [object('named_note', { datasource: 'ledger' })] } as never);
    await expect(boot.read('named_note')).rejects.toMatchObject(off);
    await expect(boot.write('named_note', { title: 'x' })).rejects.toMatchObject(off);
  });

  it('[#47676] created switched off: refused from that moment', async () => {
    const { factory } = gatedFactory();
    const boot = await prepare(factory, [], apps);
    await boot.start();
    // No datasource has the name yet, so the default database serves the app.
    await expect(boot.read('led_note')).resolves.toEqual([]);
    const { name, driver, config } = stored('ledger');
    await boot.admin.createDatasource({ name, label: 'Ledger', driver, config, active: false } as never, undefined, { package: TEST_PACKAGE });
    await refusedEverywhere(boot);
  });

  it.each<[string, () => Promise<Awaited<ReturnType<typeof prepare>>>, string[], string[]]>([
    // The platform package is on it while it serves, and only then.
    ['it serves', serving, ['fx_user', 'led_note', 'map_note'], ['com.example.led', 'com.objectstack.fx']],
    ['it is switched off', async () => {
      const boot = await serving();
      await boot.admin.updateDatasource('ledger', { active: false });
      return boot;
    }, OBJECTS, ['com.example.led']],
    ['its connect failed', async () => {
      const { factory, begun, gates } = gatedFactory();
      const boot = await prepare(factory, [stored('ledger')], apps);
      const started = boot.start();
      await begun(1);
      gates[0].refuse(new Error('refused'));
      await started;
      return boot;
    }, OBJECTS, ['com.example.led']],
  ])('[#47676] a delete while %s is refused, naming the objects it holds and the package', async (_label, arrange, objects, packages) => {
    const { admin, ql } = await arrange();
    await expect(admin.removeDatasource('ledger')).rejects.toMatchObject({
      status: 400,
      message: `Cannot remove datasource 'ledger': ${objects.length} object(s) are still bound to it. It is the default datasource of package ${packages.map((id) => `'${id}'`).join(', ')}.`,
      details: { reason: 'objects_bound', count: objects.length, objects, packages },
    });
    // The detail read names the same, so the page can say it before the delete.
    expect(await (admin as DatasourceAdminService).getDatasource('ledger')).toMatchObject({ boundObjects: objects, boundPackages: packages });
    expect(ql.resolveEffectiveDatasource('led_note')).toBe('ledger');
    expect((await admin.listDatasources()).map((ds) => ds.name)).toContain('ledger');
  });

  it('[#47676] a datasource that holds no object is deleted, also one switched off, and its name is free again', async () => {
    const { factory } = gatedFactory();
    const boot = await prepare(factory, [stored('ledger', { active: false }), stored('spare', { active: false })], apps);
    await boot.start();
    await boot.admin.removeDatasource('spare');
    boot.ql.registerApp({ id: 'com.example.late', name: 'Late', version: '1.0.0', type: 'app', defaultDatasource: 'spare', objects: [object('late_note')] } as never);
    await expect(boot.read('late_note')).resolves.toEqual([]);
  });

  it('[#47676] the log datasource of the platform stays deletable: a log object is no object of an app', async () => {
    const { factory, begun, gate } = gatedFactory();
    const boot = await prepare(factory, [stored('telemetry')], (ql) => {
      ql.registerApp({ ...PLATFORM, objects: [object('fx_log', { lifecycle: { class: 'telemetry' } })] } as never);
    });
    const started = boot.start();
    await begun(1);
    gate('telemetry').open();
    await started;
    expect(boot.ql.resolveEffectiveDatasource('fx_log')).toBe('telemetry');
    await boot.admin.removeDatasource('telemetry');
    expect(boot.ql.resolveEffectiveDatasource('fx_log')).toBeUndefined();
  });
});
