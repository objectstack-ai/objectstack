// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43341, ADR-0150 D3] `DELETE /api/v1/meta/:type/:name` naming no package,
 * over HTTP on a real server, of an item a disabled package stores.
 *
 * Every row here is written by the server's own doors:
 *
 *  - `skill`: save X into the package, delete it there, disable the package,
 *    roll X back naming no package (it comes back bound to none, because the
 *    package the version records cannot take it while disabled; an enabled one
 *    takes it back, #43600), enable the package, save X into it again. Both
 *    rows are stored. With the package disabled the read answers `404`, and
 *    the delete naming no package answered `200` and removed the package's
 *    row, which enabling the package did not bring back;
 *  - `view`: save X into the package and disable it. The same delete removed
 *    its only row.
 *
 * Both answer `409 RESOURCE_CONFLICT` now, and the package serves its item
 * again once enabled. Every other type and store order is pinned in process in
 * `meta-delete-disabled-stored-row-43341.integration.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
// Paid during collection, not inside a clocked case: `app-plugin.ts` loads it lazily.
import '@objectstack/metadata';

const ORIGIN = 'http://localhost:3000';
const API = '/api/v1';
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const FIN = 'com.pin.fin';
const APP: any = { manifest: { id: 'com.pin.baredelete', name: 'Bare delete pins', version: '1.0.0', namespace: 'pinbd' }, objects: [] };

const ITEMS = {
  skill: { name: 'fin_close_helper', body: { label: 'Close helper', description: 'p', instructions: 'do it', tools: [] } },
  view: {
    name: 'sys_user.fin_people',
    body: { label: 'People', object: 'sys_user', viewKind: 'list', config: { type: 'grid', data: { provider: 'object', object: 'sys_user' }, columns: ['name'] } },
  },
} as const;
type ItemType = keyof typeof ITEMS;

let kernel: any;
let httpServer: any;
let app: any;
let engine: any;
let token: string;
let home: string;
const before = { NODE_ENV: process.env.NODE_ENV, OS_HOME: process.env.OS_HOME };

async function call(method: string, path: string, payload?: unknown): Promise<{ status: number; body: any }> {
  const res: Response = await app.request(`${ORIGIN}${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
  });
  const text = await res.text();
  let body: any;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}
async function ok(method: string, path: string, payload?: unknown): Promise<void> {
  const res = await call(method, path, payload);
  expect(res.status, `${method} ${path}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
}
const at = (type: ItemType, query = '') => `/meta/${type}/${ITEMS[type].name}${query}`;
const save = (type: ItemType) => ok('PUT', at(type, `?package=${FIN}`), { name: ITEMS[type].name, ...ITEMS[type].body });
const rows = async (type: ItemType) => ((await engine.find('sys_metadata', {
  where: { type, name: ITEMS[type].name, state: 'active' }, context: { isSystem: true },
})) as any[]).map((row) => row.package_id ?? null).sort();

beforeAll(async () => {
  process.env.NODE_ENV = 'development'; // the dev-admin seed, as `objectstack dev` arms it
  home = mkdtempSync(join(tmpdir(), 'os-43341-http-'));
  process.env.OS_HOME = home; // which packages are disabled is kept there

  kernel = new ObjectKernel();
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite-wasm', config: { filename: ':memory:' } }));
  await kernel.use(new HonoServerPlugin({ port: 0 }));
  await kernel.use(new AppPlugin(APP));
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new AuthPlugin({ secret: 'meta-delete-disabled-stored-row-http-secret' }));
  await kernel.use(new SecurityPlugin(appSecurityPluginOptions(APP)));
  await kernel.use(new SharingServicePlugin());
  await kernel.use(createRestApiPlugin({}));
  await kernel.use(createDispatcherPlugin({}));
  await kernel.bootstrap();

  httpServer = await kernel.getServiceAsync('http-server');
  app = httpServer.getRawApp();
  engine = await kernel.getServiceAsync('objectql');
  const res = await app.request(`${ORIGIN}${API}/auth/sign-in/email`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN),
  });
  if (!res.ok) throw new Error(`pin signIn failed: ${res.status} ${await res.text()}`);
  token = ((await res.json()) as any).token;
  await ok('POST', '/packages', { manifest: { id: FIN, name: 'fin', version: '1.0.0', type: 'app', namespace: 'fin' } });
}, 180_000);

afterAll(async () => {
  try { await httpServer?.close?.(); } catch { /* best-effort */ }
  try { await kernel?.shutdown?.(); } catch { /* best-effort */ }
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(home, { recursive: true, force: true });
}, 60_000);

describe('[#43341] over HTTP, a delete naming no package leaves a disabled package\'s item stored', () => {
  const arrange: Record<ItemType, { state: string; stored: (string | null)[]; arrange: () => Promise<void> }> = {
    skill: {
      state: 'beside a row a rollback naming no package stored while the package was disabled',
      stored: [FIN, null],
      arrange: async () => {
        await save('skill');
        await ok('DELETE', at('skill', `?package=${FIN}`));
        // An enabled package would take its item back (#43600); a disabled one cannot.
        await ok('PATCH', `/packages/${FIN}/disable`);
        await ok('POST', `${at('skill')}/rollback`, { toVersion: 1 });
        await ok('PATCH', `/packages/${FIN}/enable`);
        await save('skill');
      },
    },
    view: { state: 'the only row', stored: [FIN], arrange: () => save('view') },
  };

  for (const type of ['skill', 'view'] as const) {
    const { state, stored, arrange: lay } = arrange[type];
    it(`${type}, ${state}: 409 RESOURCE_CONFLICT, the row stays, and enabling the package serves it again`, async () => {
      await lay();
      expect(await rows(type), 'precondition').toEqual([...stored].sort());
      await ok('PATCH', `/packages/${FIN}/disable`);
      expect((await call('GET', at(type))).status).toBe(404);

      const refused = await call('DELETE', at(type));
      expect([refused.status, refused.body?.error?.code ?? refused.body?.code], JSON.stringify(refused.body)).toEqual([409, 'RESOURCE_CONFLICT']);
      expect(await rows(type)).toEqual([...stored].sort());

      await ok('PATCH', `/packages/${FIN}/enable`);
      const read = await call('GET', at(type, `?package=${FIN}`));
      expect(read.status, JSON.stringify(read.body)).toBe(200);

      // CONTROL: the delete naming the package removes its row while it is disabled.
      await ok('PATCH', `/packages/${FIN}/disable`);
      await ok('DELETE', at(type, `?package=${FIN}`));
      expect(await rows(type)).toEqual(stored.filter((id) => id !== FIN));
      await ok('PATCH', `/packages/${FIN}/enable`);
    }, 60_000);
  }
});
