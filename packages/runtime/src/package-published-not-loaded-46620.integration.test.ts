// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46620 — `/api/v1/packages` over a package that is STORED and not LOADED.
 *
 * `POST /packages/publish` writes the `sys_packages` row and leaves the running
 * registry alone; the next boot loads every stored row. Until that boot the list
 * left the package out, `GET` answered `404`, and `DELETE` answered `404` AFTER
 * deleting the row, past the guards that would refuse it once loaded, with no
 * uninstall recorded.
 *
 * Composed as `package-uninstall-store-refusal.integration.test.ts` composes it:
 * a real `ObjectQL` over SQLite on disk, the real `PackageServicePlugin`,
 * protocol and dispatcher. `publish` is the `package` service call the publish
 * route makes. A second `boot` over the same directory is the restart.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/metadata-core';
import { PackageServicePlugin, type PackageService } from '@objectstack/service-package';
import { MULTI_REPLICA_PACKAGE_CHANGE_REFUSED } from '@objectstack/service-cluster';
import { HttpDispatcher } from './http-dispatcher.js';
// Paid during collection, not inside a case's clock: the state store loads it lazily.
import '@objectstack/metadata';

const PKG = 'com.acme.leave';
const PAIR = `${PKG}.custom`;
const ENV = 'platform';

const CALLER: any = {
  request: {},
  environmentId: ENV,
  executionContext: {
    userId: 'u_admin', isSystem: false, systemPermissions: ['manage_metadata', 'studio.access'], tenantId: 'org_acme',
  },
};

const quiet = { debug() {}, info() {}, warn() {}, error() {} };

let cleanup: Array<() => void | Promise<void>> = [];
const envSnapshot = { OS_HOME: process.env.OS_HOME, OS_CLUSTER_REPLICAS: process.env.OS_CLUSTER_REPLICAS };
const restoreEnv = (key: keyof typeof envSnapshot) => {
  if (envSnapshot[key] === undefined) delete process.env[key];
  else process.env[key] = envSnapshot[key];
};
let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'os-46620-home-'));
  process.env.OS_HOME = home;
});
afterAll(() => {
  restoreEnv('OS_HOME');
  rmSync(home, { recursive: true, force: true });
});
beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(async () => {
  vi.restoreAllMocks();
  restoreEnv('OS_CLUSTER_REPLICAS');
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

function newDir() {
  const dir = mkdtempSync(join(tmpdir(), 'os-46620-db-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** `slots`: services composed beside the real ones; `null` takes a real one away. */
async function boot(dir: string, slots: Record<string, unknown> = {}) {
  const driver = new SqlDriver({
    client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true,
  });
  const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject] as any[];
  await driver.initObjects(objects);
  const engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  for (const o of objects) engine.registry.registerObject(o, 'com.objectstack.platform');

  const events: any[] = [];
  const services = new Map<string, unknown>([
    ['objectql', engine],
    ['audit', { recordPackageLifecycleEvent: async (event: unknown) => { events.push(event); } }],
  ]);
  const ctx: any = {
    logger: quiet,
    getService: (name: string) => services.get(name),
    registerService: (name: string, service: unknown) => { services.set(name, service); },
  };
  const plugin = new PackageServicePlugin();
  await plugin.init(ctx);
  await plugin.start(ctx);
  const store = services.get('package') as PackageService;
  for (const [name, slot] of Object.entries(slots)) {
    if (slot === null) services.delete(name);
    else services.set(name, slot);
  }

  const protocol = new ObjectStackProtocolImplementation(engine as any, () => services as any, undefined, 'package-author');
  services.set('protocol', protocol);
  const get = (name: string) => services.get(name) ?? null;
  const dispatcher = new HttpDispatcher({ context: { getService: get }, getService: get, getServiceAsync: async (n: string) => get(n) } as any);

  let destroyed = false;
  const destroy = async () => {
    if (destroyed) return;
    destroyed = true;
    await engine.destroy();
  };
  cleanup.push(destroy);

  const call = async (method: string, path: string, query: any = {}, caller: any = CALLER) => {
    const res = await dispatcher.handlePackages(path, method, undefined, query, caller);
    const body = JSON.parse(JSON.stringify(res.response?.body ?? null));
    return { status: res.response?.status ?? 0, code: body?.error?.code as string | undefined, message: body?.error?.message as string | undefined, data: body?.data };
  };
  return {
    engine, store, protocol, events, destroy, call,
    async publish(id: string, version = '1.0.0', manifest: Record<string, unknown> = {}) {
      const out = await store.publish({ manifest: { id, name: id, version, type: 'app', ...manifest } as any, metadata: {} });
      expect(out.success, 'precondition: published').toBe(true);
    },
    async install(id: string, version = '1.0.0', manifest: Record<string, unknown> = {}) {
      await protocol.installPackage({ manifest: { id, name: id, version, type: 'app', ...manifest } } as any);
    },
    sql: (sql: string) => (engine as any).execute({ sql }),
    async rows() {
      const rows = (await (engine as any).execute({ sql: 'SELECT id, version FROM sys_packages ORDER BY id, version' })) as any[];
      return rows.map((r) => `${r.id}@${r.version}`);
    },
    async listed(query: any = {}) {
      const out = await call('GET', '', query);
      expect(out.status, out.message).toBe(200);
      return (out.data.packages as any[]).map((p) => `${p.manifest.id}@${p.manifest.version} ${p.status}`);
    },
  };
}

describe('#46620 a published package the running server has not loaded', () => {
  it('the list and GET serve it as `installing`, with the times the store holds and the verdicts its doors answer', async () => {
    const p = await boot(newDir());
    await p.publish(PKG);

    expect(await p.listed()).toEqual([`${PKG}@1.0.0 installing`]);
    expect(await p.listed({ status: 'installed' })).toEqual([]);
    const detail = await p.call('GET', `/${PKG}`);
    expect(detail.status).toBe(200);
    expect(detail.data).toMatchObject({
      manifest: { id: PKG, version: '1.0.0' }, source: 'authored', status: 'installing', enabled: true,
      writable: false, disableable: false, uninstallable: true,
      installedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/), updatedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
    });
    // The verdict is the disable door's own answer.
    expect((await p.call('PATCH', `/${PKG}/disable`)).status).toBe(404);
  });

  it('DELETE answers 200 and says what it removed, records the uninstall, and a second DELETE answers 404', async () => {
    const dir = newDir();
    const p = await boot(dir);
    await p.publish(PKG);

    const gone = await p.call('DELETE', `/${PKG}`);

    expect(gone.status, gone.message).toBe(200);
    expect(gone.data).toMatchObject({
      packageId: PKG, success: true, registryRemoved: false,
      message: `Package '${PKG}' version '1.0.0' was stored and not loaded; it was removed from the package store.`,
    });
    expect(await p.rows()).toEqual([]);
    expect(p.events).toEqual([{
      action: 'package_uninstall', packageId: PKG, version: '1.0.0', actor: 'u_admin', itemsRemoved: 0, itemsFailed: 0,
    }]);
    expect(await p.listed()).toEqual([]);
    expect((await p.call('GET', `/${PKG}`)).status).toBe(404);
    expect(await p.call('DELETE', `/${PKG}`)).toMatchObject({ status: 404, message: `Package '${PKG}' not found` });
    expect(p.events).toHaveLength(1);
    await p.destroy();
    expect(await (await boot(dir)).listed()).toEqual([]);
  });

  it('CONTROL: after a restart the same package is `installed`, and its delete is the loaded package\'s', async () => {
    const dir = newDir();
    const first = await boot(dir);
    await first.publish(PKG);
    await first.destroy();
    const p = await boot(dir);

    expect(await p.listed()).toEqual([`${PKG}@1.0.0 installed`]);
    expect((await p.call('GET', `/${PKG}`)).data).toMatchObject({ status: 'installed', writable: true, disableable: true, uninstallable: true });
    const gone = await p.call('DELETE', `/${PKG}`);
    expect(gone.data).toMatchObject({ success: true, registryRemoved: true });
    expect(gone.data).not.toHaveProperty('message');
    expect(p.events).toHaveLength(1);
  });

  it('`?version=` finds each published version, and names the published one when it does not', async () => {
    const p = await boot(newDir());
    await p.publish(PKG, '1.0.0');
    await p.publish(PKG, '2.0.0');

    expect((await p.call('GET', `/${PKG}`)).data.manifest.version).toBe('2.0.0');
    expect((await p.call('GET', `/${PKG}`, { version: '1.0.0' })).data.manifest.version).toBe('1.0.0');
    expect(await p.call('GET', `/${PKG}`, { version: '3.0.0' })).toMatchObject({
      status: 404, message: `Package '${PKG}' version '3.0.0' not found — published version is '2.0.0'`,
    });
  });

  it('a second version published over an installed package: the running one stays the answer, and DELETE removes both rows', async () => {
    const p = await boot(newDir());
    await p.install(PKG, '1.0.0');
    const before = await p.call('GET', '');
    await p.publish(PKG, '2.0.0');

    expect((await p.call('GET', '')).data).toEqual(before.data);
    expect((await p.call('GET', `/${PKG}`, { version: '2.0.0' })).message).toBe(
      `Package '${PKG}' version '2.0.0' not found — installed version is '1.0.0'`,
    );
    expect((await p.call('DELETE', `/${PKG}`)).data).toMatchObject({ success: true, registryRemoved: true });
    expect(await p.rows()).toEqual([]);
    expect(p.events).toMatchObject([{ version: '1.0.0' }]);
  });

  it('CONTROL: a disabled package keeps its answers, and an unknown id keeps its 404 and changes nothing', async () => {
    const p = await boot(newDir());
    await p.install('com.acme.off');
    expect((await p.call('PATCH', '/com.acme.off/disable')).status).toBe(200);
    await p.publish(PKG);

    expect(await p.listed({ enabled: 'false' })).toEqual(['com.acme.off@1.0.0 disabled']);
    expect((await p.call('GET', '/com.acme.absent')).message).toBe("Package 'com.acme.absent' not found");
    expect((await p.call('DELETE', '/com.acme.absent')).status).toBe(404);
    expect(p.events).toEqual([]);
    expect(await p.rows()).toEqual([`${PKG}@1.0.0`, 'com.acme.off@1.0.0']);
    expect((await p.call('DELETE', '/com.acme.off')).data).toMatchObject({ success: true, registryRemoved: true });
  });
});

describe('#46620 DELETE keeps its guards for a package that is only stored', () => {
  it('a read-only manifest scope: 422, as after the restart that loads it, and the row stays', async () => {
    const dir = newDir();
    const first = await boot(dir);
    await first.publish(PKG, '1.0.0', { scope: 'cloud' });
    expect((await first.call('GET', `/${PKG}`)).data).toMatchObject({ uninstallable: false });

    const before = await first.call('DELETE', `/${PKG}`);
    expect(before).toMatchObject({ status: 422, code: 'WRITABLE_PACKAGE_REQUIRED' });
    expect(await first.rows()).toEqual([`${PKG}@1.0.0`]);
    await first.destroy();
    expect(await (await boot(dir)).call('DELETE', `/${PKG}`)).toEqual(before);
  });

  it.each(['installed', 'published'] as const)('the base of a customization package that is only stored (base %s): 409 naming the pair; the pair first, then the base', async (how) => {
    const p = await boot(newDir());
    await (how === 'installed' ? p.install(PKG, '1.0.0', { namespace: 'leave' }) : p.publish(PKG, '1.0.0', { namespace: 'leave' }));
    await p.publish(PAIR, '1.0.0', { namespace: 'leave_custom', dependencies: { [PKG]: '^1.0.0' } });

    const refused = await p.call('DELETE', `/${PKG}`);
    expect(refused).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
    expect(refused.message).toContain(`"${PAIR}"`);
    expect(await p.rows()).toEqual([`${PKG}@1.0.0`, `${PAIR}@1.0.0`]);
    expect(p.events).toEqual([]);

    expect((await p.call('DELETE', `/${PAIR}`)).status).toBe(200);
    expect((await p.call('DELETE', `/${PKG}`)).status).toBe(200);
    expect(await p.rows()).toEqual([]);
  });

  it('the organization customization package: 409 at the door and at the verb, never uninstalled', async () => {
    const id = 'com.objectstack.organization-customization';
    const p = await boot(newDir());
    await p.publish(id, '1.0.0', { namespace: 'org_customization' });

    expect(await p.call('DELETE', `/${id}`)).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
    await expect(p.protocol.deletePackage({ packageId: id })).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT' });
    expect(await p.rows()).toEqual([`${id}@1.0.0`]);
  });

  it('under a wall a tenant administrator is refused 403, and the row stays', async () => {
    const p = await boot(newDir(), { tenancy: { posture: 'isolated', requestedPosture: 'isolated' } });
    await p.publish(PKG);

    expect((await p.call('DELETE', `/${PKG}`)).status).toBe(403);
    expect(await p.rows()).toEqual([`${PKG}@1.0.0`]);
  });

  it('on declared replicas over Redis it is refused, and the row stays', async () => {
    const p = await boot(newDir(), { cluster: { driver: 'redis' } });
    await p.publish(PKG);
    process.env.OS_CLUSTER_REPLICAS = '3';

    expect((await p.call('DELETE', `/${PKG}`)).code).toBe(MULTI_REPLICA_PACKAGE_CHANGE_REFUSED);
    expect(await p.rows()).toEqual([`${PKG}@1.0.0`]);
  });
});

describe('#46620 a stored package this boot refused to load', () => {
  it('is served as `error` with the reason, until a corrected build is published; DELETE removes it', async () => {
    const dir = newDir();
    const first = await boot(dir);
    await first.publish(PKG, '1.0.0', { engines: { protocol: '^1.0.0' } });
    await first.publish('com.acme.other', '1.0.0', { engines: { protocol: '^1.0.0' } });
    await first.destroy();
    const p = await boot(dir);

    expect((await p.listed()).sort()).toEqual([`${PKG}@1.0.0 error`, 'com.acme.other@1.0.0 error']);
    expect((await p.call('GET', `/${PKG}`)).data).toMatchObject({ status: 'error', errorMessage: expect.stringContaining('^1.0.0') });

    await p.publish(PKG, '1.0.1');
    const corrected = await p.call('GET', `/${PKG}`);
    expect(corrected.data).toMatchObject({ status: 'installing', manifest: { version: '1.0.1' } });
    expect(corrected.data).not.toHaveProperty('errorMessage');

    expect((await p.call('DELETE', '/com.acme.other')).status).toBe(200);
    expect(await p.rows()).toEqual([`${PKG}@1.0.0`, `${PKG}@1.0.1`]);
  });
});

describe('#46620 a store that was not read is never "not found", and no store is not a failed one', () => {
  it('a driver fault: the list, GET and DELETE of an id the registry lacks answer 503 and quote nothing', async () => {
    const p = await boot(newDir());
    await p.publish(PKG);
    await p.sql('ALTER TABLE sys_packages RENAME COLUMN updated_at TO updated_at_moved');

    for (const [method, path] of [['GET', ''], ['GET', `/${PKG}`], ['DELETE', `/${PKG}`]]) {
      const out = await p.call(method, path);
      expect(out, `${method} ${path}`).toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });
      expect(out.message).not.toMatch(/updated_at|sys_packages/);
    }
    // The verb refuses for itself too, for a caller that is not the door.
    await expect(p.protocol.deletePackage({ packageId: PKG })).rejects.toMatchObject({ status: 503 });
    expect(await p.rows()).toEqual([`${PKG}@1.0.0`]);
  });

  const NO_STORE: Array<[string, (dir: string) => Promise<Awaited<ReturnType<typeof boot>>>]> = [
    ['the table was never created', async (dir) => {
      const p = await boot(dir);
      await p.sql('DROP TABLE sys_packages');
      return p;
    }],
    ['the driver runs no SQL', async (dir) => {
      const p = await boot(dir);
      (p.engine as any).execute = async () => null;
      return p;
    }],
    ['no `package` service is composed', (dir) => boot(dir, { package: null })],
  ];
  it.each(NO_STORE)('%s: the doors answer from the registry', async (_what, make) => {
    const p = await make(newDir());
    p.engine.registry.installPackage({ id: 'com.acme.held', name: 'Held', version: '1.0.0', type: 'app' } as any, 'authored');

    expect(await p.listed()).toEqual(['com.acme.held@1.0.0 installed']);
    expect((await p.call('GET', '/com.acme.held')).status).toBe(200);
    expect((await p.call('GET', `/${PKG}`)).status).toBe(404);
  });

  it('the list reads the store once, whatever it holds', async () => {
    const p = await boot(newDir());
    for (const id of ['com.acme.one', 'com.acme.two', 'com.acme.three']) await p.publish(id);
    const list = vi.spyOn(p.store, 'list');
    const get = vi.spyOn(p.store, 'get');

    expect(await p.listed()).toHaveLength(3);
    expect([list.mock.calls.length, get.mock.calls.length]).toEqual([1, 0]);
  });
});

describe('#46620 a stored row whose JSON cannot be read', () => {
  const BROKEN = 'com.acme.broken';
  const UNREADABLE = `${BROKEN}@1.0.0 error`;

  it.each([
    ['manifest', '{'], ['manifest', 'null'], ['metadata', '{'],
  ])('%s = %s: listed and served as `error`, beside the others; DELETE removes it and records it', async (column, text) => {
    const p = await boot(newDir());
    await p.publish(PKG);
    await p.publish(BROKEN);
    await p.sql(`UPDATE sys_packages SET ${column} = '${text}' WHERE id = '${BROKEN}'`);

    expect((await p.listed()).sort()).toEqual([UNREADABLE, `${PKG}@1.0.0 installing`]);
    expect((await p.call('GET', `/${BROKEN}`)).data).toMatchObject({
      status: 'error', errorMessage: expect.stringContaining('cannot be read'), manifest: { id: BROKEN, version: '1.0.0' },
    });

    expect(await p.call('DELETE', `/${BROKEN}`)).toMatchObject({ status: 200, data: { success: true } });
    expect(p.events).toEqual([expect.objectContaining({ packageId: BROKEN, version: '1.0.0' })]);
    expect(await p.rows()).toEqual([`${PKG}@1.0.0`]);
    expect((await p.call('DELETE', `/${BROKEN}`)).status).toBe(404);
  });

  it('the restart skips it and loads the others; publishing the version again replaces it', async () => {
    const dir = newDir();
    const first = await boot(dir);
    await first.publish(PKG);
    await first.publish(BROKEN);
    await first.sql(`UPDATE sys_packages SET manifest = '{' WHERE id = '${BROKEN}'`);
    await first.destroy();
    const p = await boot(dir);
    expect((await p.listed()).sort()).toEqual([UNREADABLE, `${PKG}@1.0.0 installed`]);

    // The publish route reads the stored version before it writes, so that read must answer.
    await expect(p.store.get(BROKEN, '1.0.0')).resolves.toMatchObject({ id: BROKEN });
    await p.publish(BROKEN);
    const replaced = await p.call('GET', `/${BROKEN}`);
    expect(replaced.data).toMatchObject({ status: 'installing', manifest: { name: BROKEN } });
    expect(replaced.data).not.toHaveProperty('errorMessage');

    await p.destroy();
    expect((await (await boot(dir)).listed()).sort()).toEqual([`${BROKEN}@1.0.0 installed`, `${PKG}@1.0.0 installed`]);
  });

  it('metadata that is JSON and not an object is readable: the restart loads the package', async () => {
    const dir = newDir();
    const first = await boot(dir);
    const manifest = { id: PKG, name: PKG, version: '1.0.0', type: 'app' };
    expect((await first.store.publish({ manifest, metadata: [] } as any)).success).toBe(true);
    expect(await first.listed()).toEqual([`${PKG}@1.0.0 installing`]);
    await first.destroy();
    const p = await boot(dir);

    expect(await p.listed()).toEqual([`${PKG}@1.0.0 installed`]);
    expect((await p.store.get(PKG))?.metadata).toEqual([]);
  });

  it('as the pair of a base it still holds the base, until it is deleted', async () => {
    const p = await boot(newDir());
    await p.publish(PKG);
    await p.publish(PAIR);
    await p.sql(`UPDATE sys_packages SET manifest = '{' WHERE id = '${PAIR}'`);

    expect(await p.call('DELETE', `/${PKG}`)).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
    expect((await p.call('DELETE', `/${PAIR}`)).status).toBe(200);
    expect((await p.call('DELETE', `/${PKG}`)).status).toBe(200);
    expect(await p.rows()).toEqual([]);
  });
});
