// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46686 — a package that is STORED and not LOADED, at the two doors #46620 left.
 *
 *  - `GET /packages/summary` read the running registry alone, so a published
 *    package was missing from it (and so from Setup and Studio) until the next
 *    restart, while `GET /packages` served it. Both doors answer one listing now.
 *  - Deleting a base whose `.custom` pair is only stored answers `409`, and its
 *    advice was to export the pair, which answers `404` for a package that is
 *    not loaded. The advice names what works: each is followed here to its end.
 *
 * Composed as `package-published-not-loaded-46620.integration.test.ts` composes
 * it; a second `boot` over the same directory is the restart.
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
import { ListPackageSummariesResponseSchema } from '@objectstack/spec/api';
import { HttpDispatcher } from './http-dispatcher.js';
// Paid during collection, not inside a case's clock: the state store loads it lazily.
import '@objectstack/metadata';

const PKG = 'com.acme.leave';
const PAIR = `${PKG}.custom`;
const REFUSED = { engines: { protocol: '^1.0.0' } };

const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const homeBefore = process.env.OS_HOME;
let home: string;
let cleanup: Array<() => void | Promise<void>> = [];

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'os-46686-home-'));
  process.env.OS_HOME = home;
});
afterAll(() => {
  if (homeBefore === undefined) delete process.env.OS_HOME;
  else process.env.OS_HOME = homeBefore;
  rmSync(home, { recursive: true, force: true });
});
beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

function newDir() {
  const dir = mkdtempSync(join(tmpdir(), 'os-46686-db-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function boot(dir: string, compose: { packageService?: false } = {}) {
  const driver = new SqlDriver({
    client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true,
  });
  const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject] as any[];
  await driver.initObjects(objects);
  const engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  for (const o of objects) engine.registry.registerObject(o, 'com.objectstack.platform');

  const services = new Map<string, unknown>([['objectql', engine]]);
  const ctx: any = {
    logger: quiet,
    getService: (name: string) => services.get(name),
    registerService: (name: string, service: unknown) => { services.set(name, service); },
  };
  const plugin = new PackageServicePlugin();
  await plugin.init(ctx);
  await plugin.start(ctx);
  const store = services.get('package') as PackageService;
  if (compose.packageService === false) services.delete('package');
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

  const call = async (method: string, path: string, headers: Record<string, string> = {}) => {
    const res = await dispatcher.handlePackages(path, method, undefined, {}, {
      request: { headers },
      environmentId: 'platform',
      executionContext: {
        userId: 'u_admin', isSystem: false, systemPermissions: ['manage_metadata', 'studio.access'], tenantId: 'org_acme',
      },
    } as any);
    const body = JSON.parse(JSON.stringify(res.response?.body ?? null));
    return {
      status: res.response?.status ?? 0,
      headers: (res.response?.headers ?? {}) as Record<string, string>,
      code: body?.error?.code as string | undefined,
      message: body?.error?.message as string | undefined,
      data: body?.data,
    };
  };
  const manifestOf = (id: string, version: string, extra: Record<string, unknown>) =>
    ({ id, name: id, version, type: 'app', ...extra }) as any;
  return {
    engine, store, destroy, call,
    async publish(id: string, extra: Record<string, unknown> = {}, version = '1.0.0') {
      const out = await store.publish({ manifest: manifestOf(id, version, extra), metadata: {} as any });
      expect(out.success, 'precondition: published').toBe(true);
    },
    async install(id: string, extra: Record<string, unknown> = {}, version = '1.0.0') {
      await protocol.installPackage({ manifest: manifestOf(id, version, extra) } as any);
    },
    sql: (sql: string) => (engine as any).execute({ sql }),
  };
}

type Booted = Awaited<ReturnType<typeof boot>>;

/** The summary's rows, checked against its declaration and against the full list's rows, in its order. */
async function summaryRows(p: Booted): Promise<Array<Record<string, any>>> {
  const full = await p.call('GET', '');
  const summary = await p.call('GET', '/summary');
  expect([full.status, summary.status], summary.message).toEqual([200, 200]);
  expect(ListPackageSummariesResponseSchema.safeParse(summary.data).error?.issues).toBeUndefined();
  const rows = summary.data.packages as Array<Record<string, any>>;
  expect(rows.map((r) => r.manifest.id)).toEqual((full.data.packages as any[]).map((r) => r.manifest.id));
  rows.forEach((row, i) => {
    const served = full.data.packages[i];
    for (const member of ['source', 'status', 'enabled', 'writable', 'disableable', 'uninstallable', 'admittedTypes', 'syncedTypes']) {
      expect(row[member], `${row.manifest.id} ${member}`).toEqual(served[member]);
    }
    for (const [member, value] of Object.entries(row.manifest)) expect(value, `${row.manifest.id} manifest.${member}`).toEqual(served.manifest[member]);
  });
  return rows;
}
const statuses = async (p: Booted) =>
  Object.fromEntries((await summaryRows(p)).map((r) => [r.manifest.id, r.status]));

describe('#46686 the summary serves the packages the full list serves', () => {
  it('installed, disabled, waiting for a restart and refused, with one verdict each at both doors', async () => {
    const dir = newDir();
    const first = await boot(dir);
    await first.publish('com.acme.refused', REFUSED);
    await first.publish('com.acme.broken');
    await first.sql("UPDATE sys_packages SET manifest = '{' WHERE id = 'com.acme.broken'");
    await first.destroy();

    const p = await boot(dir);
    await p.install('com.acme.on', { namespace: 'on' });
    await p.install('com.acme.off');
    expect((await p.call('PATCH', '/com.acme.off/disable')).status).toBe(200);
    await p.publish(PKG, { namespace: 'leave', dependencies: { 'com.acme.on': '^1.0.0' } });
    await p.publish('com.acme.platform', { scope: 'cloud' });
    await p.publish('com.objectstack.organization-customization', { namespace: 'org_customization' });
    await p.publish('com.acme.synced', { syncable: true });

    expect(await statuses(p)).toEqual({
      'com.acme.on': 'installed',
      'com.acme.off': 'disabled',
      [PKG]: 'installing',
      'com.acme.platform': 'installing',
      'com.objectstack.organization-customization': 'installing',
      'com.acme.synced': 'installing',
      'com.acme.refused': 'error',
      'com.acme.broken': 'error',
    });
    expect((await summaryRows(p)).find((r) => r.manifest.id === PKG)).toEqual({
      manifest: { id: PKG, name: PKG, version: '1.0.0', type: 'app', namespace: 'leave', dependencies: { 'com.acme.on': '^1.0.0' } },
      source: 'authored', status: 'installing', enabled: true, writable: false, disableable: false, uninstallable: true,
    });
  });

  it('a package published over a loaded one leaves the running one the answer, as on the full list', async () => {
    const p = await boot(newDir());
    await p.install(PKG);
    await p.publish(PKG, {}, '2.0.0');

    expect((await summaryRows(p)).map((r) => `${r.manifest.id}@${r.manifest.version} ${r.status}`)).toEqual([`${PKG}@1.0.0 installed`]);
  });

  it('the ETag moves when a package is stored and when it goes, and an unchanged list is a 304', async () => {
    const p = await boot(newDir());
    await p.install('com.acme.on');
    const before = (await p.call('GET', '/summary')).headers.ETag;

    await p.publish(PKG);
    const stored = await p.call('GET', '/summary', { 'if-none-match': before });
    expect(stored.status).toBe(200);
    expect(stored.headers.ETag).not.toBe(before);
    expect((await p.call('GET', '/summary', { 'if-none-match': stored.headers.ETag })).status).toBe(304);

    expect((await p.call('DELETE', `/${PKG}`)).status).toBe(200);
    expect((await p.call('GET', '/summary')).headers.ETag).toBe(before);
  });

  it('a store that could not be read is a 503, never a list without the stored packages; no store is the registry\'s', async () => {
    const p = await boot(newDir());
    await p.install('com.acme.on');
    await p.publish(PKG);
    await p.sql('ALTER TABLE sys_packages RENAME COLUMN updated_at TO updated_at_moved');
    expect(await p.call('GET', '/summary')).toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });

    await p.sql('DROP TABLE sys_packages');
    expect(await statuses(p)).toEqual({ 'com.acme.on': 'installed' });

    const bare = await boot(newDir(), { packageService: false });
    bare.engine.registry.installPackage({ id: 'com.acme.held', name: 'Held', version: '1.0.0', type: 'app' } as any, 'authored');
    expect(await statuses(bare)).toEqual({ 'com.acme.held': 'installed' });
  });
});

describe('#46686 the uninstall refusal of a base advises what works for its pair', () => {
  const base = { namespace: 'leave' };
  const pair = { namespace: 'leave_custom', dependencies: { [PKG]: '^1.0.0' } };
  const EXPORT = `GET /api/v1/packages/${PAIR}/export`;
  const refusal = async (p: Booted) => {
    const out = await p.call('DELETE', `/${PKG}`);
    expect(out).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
    return out.message as string;
  };
  const exported = async (p: Booted) => (await p.call('GET', `/${PAIR}/export`)).status;

  it('a pair that waits for a restart: restart, then export; and then it does export', async () => {
    const dir = newDir();
    const p = await boot(dir);
    await p.install(PKG, base);
    await p.publish(PAIR, pair);

    expect(await exported(p)).toBe(404);
    expect(await refusal(p)).toContain(
      '(to keep its customizations, restart the server and export it before that: it is stored and the running server '
      + `has not loaded it, so ${EXPORT} answers after the restart)`,
    );

    await p.destroy();
    const restarted = await boot(dir);
    expect(await exported(restarted)).toBe(200);
    // A loaded pair: the advice it always had.
    expect(await refusal(restarted)).toContain(`(to keep its customizations, export it before that: ${EXPORT})`);
  });

  it('a pair the boot refused: a restart alone changes nothing; publish one that loads, restart, export', async () => {
    const dir = newDir();
    const first = await boot(dir);
    await first.install(PKG, base);
    await first.publish(PAIR, { ...pair, ...REFUSED });
    await first.destroy();

    const p = await boot(dir);
    const message = await refusal(p);
    expect(message).toContain(
      '(to keep its customizations, publish a version of it that this server can load, restart the server and export it '
      + `before that: the server refused to load the stored one, so ${EXPORT} does not answer for it, and `
      + `GET /api/v1/packages/${PAIR} gives the reason as errorMessage)`,
    );
    expect((await p.call('GET', `/${PAIR}`)).data.errorMessage).toContain('^1.0.0');
    await p.destroy();

    const restarted = await boot(dir);
    expect(await exported(restarted)).toBe(404);
    expect(await refusal(restarted)).toBe(message);

    await restarted.publish(PAIR, pair, '1.0.1');
    await restarted.destroy();
    expect(await exported(await boot(dir))).toBe(200);
  });
});
