// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 R8, ADR-0146 D3, ADR-0070 D4] Deleting an app's paired `.custom`
 * package removes the access adjustments Setup stored in it, in the one delete.
 *
 * The three kinds of adjustment are Setup-only rows of the pair: the object
 * extension carrying a default visibility (`sharingModel`), the position
 * extension and the permission extension. Every generic door refuses to change
 * or remove them (`protocol-*-judge.ts` in `@objectstack/metadata-protocol`).
 * The package uninstall (`protocol-package-uninstall.ts`) removes them with
 * the Setup doors' pass, for the rows of the pair it uninstalls and no other.
 *
 * Measured before the fix: `DELETE /packages/<pair>` answered
 * `400 PACKAGE_DELETE_PARTIAL` with the adjustment rows still stored, and a
 * later ensure-customization served them again. Pinned here over HTTP on a
 * real server: a pair holding one adjustment of each kind deletes with 200,
 * no row of it remains, a new ensure creates an empty pair whose reads show
 * the app's values, and each removal leaves its audit row. The generic item
 * DELETE of each kind still answers 400 to the same administrator.
 *
 * Composition: the plugin set of the pair sharing-reconcile HTTP pin.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { createRestApiPlugin } from '@objectstack/rest';
import { AuthPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { AppPlugin } from './app-plugin.js';
import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';
import { createDispatcherPlugin } from './dispatcher-plugin.js';
import { packageSharingReconcileIdle } from './domains/package-sharing-reconcile.js';
// Paid during collection, not inside a clocked case: `app-plugin.ts` loads it lazily.
import '@objectstack/metadata';

const BOOT_TIMEOUT = 180_000;
const ORIGIN = 'http://localhost:3000';
const API = '/api/v1';
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const BASE = 'com.pin.pairuni';
const PAIR = `${BASE}.custom`;
const OBJECT = 'pinu_deal';
const POSITION = 'pinu_rep';
const SET = 'pinu_seller';
const READER = 'pinu_reader';
const DEAL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true };

const PIN_APP: any = {
  // A namespace, so the Setup doors can ensure the app's `.custom` pair (ADR-0146 D3).
  manifest: { id: BASE, name: 'Pair uninstall adjustment pins', version: '1.0.0', namespace: 'pinu' },
  objects: [{ name: OBJECT, label: 'Deal', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } }],
  permissions: [
    { name: SET, label: 'Seller', objects: { [OBJECT]: DEAL } },
    { name: READER, label: 'Reader', objects: { [OBJECT]: { allowRead: true } } },
  ],
  positions: [{ name: POSITION, label: 'Rep', permissionSets: [SET] }],
};

/** The three Setup-only row kinds of the pair, each with its Setup door. */
const KINDS = [
  { type: 'object_extension', name: OBJECT },
  { type: 'position_extension', name: POSITION },
  { type: 'permission_extension', name: SET },
] as const;

let kernel: any;
let httpServer: any;
let app: any;
let engine: any;
let adminToken: string;
let prevNodeEnv: string | undefined;
const sys = { context: { isSystem: true } } as any;

const req = (path: string, init?: RequestInit) => app.request(`${ORIGIN}${API}${path}`, init);
async function as(method: string, path: string, payload?: unknown): Promise<{ status: number; body: any }> {
  const res: Response = await req(path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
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

/** The pair's stored rows of the three kinds, `type/name@state`, sorted. */
async function pairAdjustmentRows(): Promise<string[]> {
  const rows: any[] = await engine.find('sys_metadata', { where: { package_id: PAIR }, ...sys });
  return rows
    .filter((r) => KINDS.some((k) => k.type === r.type))
    .map((r) => `${r.type}/${r.name}@${r.state}`)
    .sort();
}

/** The `delete` audit rows `sys_metadata_audit` holds for `type/name`, by outcome. */
async function deleteAudits(type: string, name: string): Promise<string[]> {
  const rows: any[] = await engine.find('sys_metadata_audit', { where: { type, name, operation: 'delete' }, ...sys });
  return rows.map((r) => String(r.outcome));
}

beforeAll(async () => {
  prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development'; // the dev-admin seed, as `objectstack dev` / bootStack arm it

  kernel = new ObjectKernel();
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite-wasm', config: { filename: ':memory:' } }));
  await kernel.use(new HonoServerPlugin({ port: 0 }));
  await kernel.use(new AppPlugin(PIN_APP));
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new AuthPlugin({ secret: 'package-pair-uninstall-adjustments-http-secret' }));
  await kernel.use(new SecurityPlugin(appSecurityPluginOptions(PIN_APP)));
  await kernel.use(new SharingServicePlugin());
  await kernel.use(createRestApiPlugin({}));
  await kernel.use(createDispatcherPlugin({}));
  await kernel.bootstrap();

  httpServer = await kernel.getServiceAsync('http-server');
  app = httpServer.getRawApp();
  engine = await kernel.getServiceAsync('objectql');
  adminToken = await signIn(ADMIN);
}, BOOT_TIMEOUT);

afterAll(async () => {
  try { await httpServer?.close?.(); } catch { /* best-effort */ }
  try { await kernel?.shutdown?.(); } catch { /* best-effort */ }
  if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = prevNodeEnv;
}, 60_000);

describe('[ADR-0168 R8] deleting an app\'s pair removes the access adjustments Setup stored in it', () => {
  it('setup: one adjustment of each kind is saved through its Setup door into the pair', async () => {
    const ensured = await as('POST', `/packages/${BASE}/ensure-customization`);
    expect(ensured.status, JSON.stringify(ensured.body)).toBeLessThan(300);

    const visibility = await as('PUT', `/security/object-default-visibility/${OBJECT}`, {
      sharingModel: 'public_read_write', confirmWidening: true, changeNote: 'pin: open deals',
    });
    expect(visibility.status, JSON.stringify(visibility.body)).toBe(200);
    expect(visibility.body.data.package).toBe(PAIR);

    const position = await as('PUT', `/security/positions/${POSITION}/adjustment`, {
      addSets: [{ name: READER, package: BASE }],
    });
    expect(position.status, JSON.stringify(position.body)).toBe(200);

    const set = await as('PUT', `/security/permission-sets/${SET}/adjustment`, {
      permissionSet: { objects: { [OBJECT]: { ...DEAL, allowExport: false } } }, note: 'pin: no export',
    });
    expect(set.status, JSON.stringify(set.body)).toBe(200);

    expect(await pairAdjustmentRows()).toEqual([
      `object_extension/${OBJECT}@active`,
      `permission_extension/${SET}@active`,
      `position_extension/${POSITION}@active`,
    ]);
  }, 60_000);

  it('the generic item DELETE of each kind still answers 400 and leaves the row stored', async () => {
    for (const { type, name } of KINDS) {
      const res = await as('DELETE', `/meta/${type}/${name}?package=${PAIR}`);
      expect(res.status, `${type}: ${JSON.stringify(res.body)}`).toBe(400);
      expect(res.body?.code, `${type}: ${JSON.stringify(res.body)}`).toBe('VALIDATION_ERROR');
    }
    expect((await pairAdjustmentRows()).length).toBe(3);
  }, 60_000);

  it('DELETE /packages/<pair> answers 200, removes every adjustment row and audits each removal', async () => {
    const res = await as('DELETE', `/packages/${PAIR}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    await packageSharingReconcileIdle();
    expect(await pairAdjustmentRows()).toEqual([]);
    for (const { type, name } of KINDS) {
      expect(await deleteAudits(type, name), `${type}/${name}`).toContain('allowed');
    }
  }, 60_000);

  it('a new ensure creates an empty pair: nothing re-attaches and the app\'s values apply', async () => {
    const ensured = await as('POST', `/packages/${BASE}/ensure-customization`);
    expect(ensured.status, JSON.stringify(ensured.body)).toBeLessThan(300);
    expect(await pairAdjustmentRows()).toEqual([]);

    const visibility = await as('GET', `/security/object-default-visibility/${OBJECT}`);
    expect(visibility.status, JSON.stringify(visibility.body)).toBe(200);
    expect(visibility.body.data.effective).toBe('private');
  }, 60_000);
});
