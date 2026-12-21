// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 R8, S46 / S30] The package access census door over HTTP, on a
 * real server, and the disable / re-enable round trip it describes.
 *
 * The pair of an app holds one tightening of a set (no export of deals), one
 * of a position (the seller set left out), and two widenings (the reader set
 * added, deals opened to everyone). The census names the two tightenings and
 * counts the two widenings; disabling the pair makes the app's values apply
 * (export allowed again, deals private again); enabling it restores every
 * adjustment. The pair's position adjustment also adds a second app's set:
 * that app's census names it as a reference from outside (S30).
 *
 * Composition: the plugin set of the pair uninstall adjustment HTTP pin.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, securityCatalogReaderOf } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { createRestApiPlugin } from '@objectstack/rest';
import { AuthPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { AppPlugin } from '../app-plugin.js';
import { DefaultDatasourcePlugin } from '../default-datasource-plugin.js';
import { createDispatcherPlugin } from '../dispatcher-plugin.js';
// Paid during collection, not inside a clocked case: `app-plugin.ts` loads it lazily.
import '@objectstack/metadata';

const BOOT_TIMEOUT = 180_000;
const ORIGIN = 'http://localhost:3000';
const API = '/api/v1';
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const BASE = 'com.pin.census';
const PAIR = `${BASE}.custom`;
const OTHER = 'com.pin.censusother';
const OBJECT = 'pinc_deal';
const POSITION = 'pinc_rep';
const SET = 'pinc_seller';
const READER = 'pinc_reader';
const CONTRIBUTOR = 'pinco_contributor';
const DEAL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true };

const PIN_APP: any = {
  manifest: { id: BASE, name: 'Census pins', version: '1.0.0', namespace: 'pinc' },
  objects: [{ name: OBJECT, label: 'Deal', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } }],
  permissions: [
    { name: SET, label: 'Seller', objects: { [OBJECT]: DEAL } },
    { name: READER, label: 'Reader', objects: { [OBJECT]: { allowRead: true } } },
  ],
  positions: [{ name: POSITION, label: 'Rep', permissionSets: [SET] }],
};

const OTHER_APP: any = {
  manifest: { id: OTHER, name: 'Census other', version: '1.0.0', namespace: 'pinco' },
  objects: [{ name: 'pinco_note', label: 'Note', fields: { name: { type: 'text', label: 'Name' } } }],
  permissions: [{ name: CONTRIBUTOR, label: 'Contributor', objects: { pinco_note: { allowRead: true } } }],
};

let kernel: any;
let httpServer: any;
let app: any;
let adminToken: string;
let prevNodeEnv: string | undefined;

const req = (path: string, init?: RequestInit) => app.request(`${ORIGIN}${API}${path}`, init);
async function as(method: string, path: string, payload?: unknown, token: string | null = adminToken): Promise<{ status: number; body: any }> {
  const res: Response = await req(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
  });
  const text = await res.text();
  let body: any;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

async function signIn(who: { email: string; password: string }): Promise<string> {
  const res = await req('/auth/sign-in/email', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(who),
  });
  if (!res.ok) throw new Error(`pin signIn failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as any).token;
}

const census = (pkg: string) => as('GET', `/security/package-access-census?package=${encodeURIComponent(pkg)}`);

/** The seller set as the catalog serves it now, composed with the pair's adjustment when the pair is in force. */
async function sellerExport(): Promise<unknown> {
  const engine = await kernel.getServiceAsync('objectql');
  const entry = (await securityCatalogReaderOf(engine)!.list('permission')).find((e: any) => e.name === SET && e.packageId === BASE);
  return (entry?.definition as any)?.objects?.[OBJECT]?.allowExport;
}

async function effectiveVisibility(): Promise<unknown> {
  const res = await as('GET', `/security/object-default-visibility/${OBJECT}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.data.effective;
}

beforeAll(async () => {
  prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';

  kernel = new ObjectKernel();
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite-wasm', config: { filename: ':memory:' } }));
  await kernel.use(new HonoServerPlugin({ port: 0 }));
  await kernel.use(new AppPlugin(PIN_APP));
  await kernel.use(new AppPlugin(OTHER_APP));
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new AuthPlugin({ secret: 'package-access-census-http-secret' }));
  await kernel.use(new SecurityPlugin(appSecurityPluginOptions(PIN_APP)));
  await kernel.use(new SharingServicePlugin());
  await kernel.use(createRestApiPlugin({}));
  await kernel.use(createDispatcherPlugin({}));
  await kernel.bootstrap();

  httpServer = await kernel.getServiceAsync('http-server');
  app = httpServer.getRawApp();
  adminToken = await signIn(ADMIN);
}, BOOT_TIMEOUT);

afterAll(async () => {
  try { await httpServer?.close?.(); } catch { /* best-effort */ }
  try { await kernel?.shutdown?.(); } catch { /* best-effort */ }
  if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = prevNodeEnv;
}, 60_000);

describe('[ADR-0168 R8] the package access census over HTTP, and the disable round trip it describes', () => {
  it('setup: two tightenings and three widenings are saved through the Setup doors into the pair', async () => {
    const ensured = await as('POST', `/packages/${BASE}/ensure-customization`);
    expect(ensured.status, JSON.stringify(ensured.body)).toBeLessThan(300);
    const visibility = await as('PUT', `/security/object-default-visibility/${OBJECT}`, {
      sharingModel: 'public_read_write', confirmWidening: true, changeNote: 'pin: open deals',
    });
    expect(visibility.status, JSON.stringify(visibility.body)).toBe(200);
    const position = await as('PUT', `/security/positions/${POSITION}/adjustment`, {
      addSets: [{ name: READER, package: BASE }, { name: CONTRIBUTOR, package: OTHER }], removeSets: [SET],
    });
    expect(position.status, JSON.stringify(position.body)).toBe(200);
    const set = await as('PUT', `/security/permission-sets/${SET}/adjustment`, {
      permissionSet: { objects: { [OBJECT]: { ...DEAL, allowExport: false } } }, note: 'pin: no export',
    });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(await sellerExport()).toBe(false);
    expect(await effectiveVisibility()).toBe('public_read_write');
  }, 60_000);

  it('S46: the pair\'s census names the tightenings, counts the widenings, and names the default visibility', async () => {
    const res = await census(PAIR);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const data = res.body.data;
    expect(data).toMatchObject({ package: PAIR, kind: 'pair', app: BASE });
    expect(data.adjustments.map((a: any) => `${a.direction} ${a.type} ${a.name} ${a.cell}`)).toEqual([
      `tightening permission_extension ${SET} objects.${OBJECT}.allowExport`,
      `tightening position_extension ${POSITION} removeSets.${SET}`,
      `widening object_extension ${OBJECT} sharingModel`,
      `widening position_extension ${POSITION} addSets.${READER}`,
      `widening position_extension ${POSITION} addSets.${CONTRIBUTOR}`,
    ]);
    expect(data.counts).toMatchObject({ tightenings: 2, widenings: 3 });
  }, 60_000);

  it('S30: the other app\'s census names the pair\'s position adjustment that adds its set', async () => {
    const res = await census(OTHER);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.references).toEqual([
      { via: 'position_extension', position: POSITION, positionLabel: 'Rep', package: PAIR, set: CONTRIBUTOR, setLabel: 'Contributor' },
    ]);
  }, 60_000);

  it('disabling the pair makes the app\'s values apply; enabling it restores every adjustment', async () => {
    const off = await as('PATCH', `/packages/${PAIR}/disable`);
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(await sellerExport()).toBe(true);
    expect(await effectiveVisibility()).toBe('private');
    expect((await census(PAIR)).body.data).toMatchObject({ packageDisabled: true, adjustments: [] });

    const on = await as('PATCH', `/packages/${PAIR}/enable`);
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(await sellerExport()).toBe(false);
    expect(await effectiveVisibility()).toBe('public_read_write');
    expect((await census(PAIR)).body.data.counts.tightenings).toBe(2);
  }, 60_000);

  it('refuses an anonymous caller and an unknown package', async () => {
    expect((await as('GET', `/security/package-access-census?package=${PAIR}`, undefined, null)).status).toBe(401);
    expect((await census('com.pin.nowhere')).status).toBe(404);
  }, 60_000);
});
