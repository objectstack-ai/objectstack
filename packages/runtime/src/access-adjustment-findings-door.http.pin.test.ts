// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D2, #41803 scope 8] The access adjustment findings door answers
 * OVER HTTP: `GET /api/v1/security/access-adjustment-findings`.
 *
 * The dispatcher's `/security` arms are answered only where
 * `dispatcher-plugin.ts` mounts them (`registerSecurityActivationRoutes`);
 * unmounted, the door answers `404 ENDPOINT_NOT_FOUND`. The composition is the
 * access-impact door's HTTP pin (`access-impact-door.http.pin.test.ts`). The
 * administrator adjusts an app's position through its Setup door, then reads
 * the finding; a member without `manage_metadata` and an anonymous caller are
 * refused.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { createRestApiPlugin } from '@objectstack/rest';
import { AuthManager, AuthPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { AppPlugin } from './app-plugin.js';
import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';
import { createDispatcherPlugin } from './dispatcher-plugin.js';
// Paid during collection, not inside a clocked case: `app-plugin.ts` loads it lazily.
import '@objectstack/metadata';

const BOOT_TIMEOUT = 180_000;
const ORIGIN = 'http://localhost:3000';
const API = '/api/v1';
const DOOR = '/security/access-adjustment-findings';
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const MEMBER = { email: 'pin-findings-member@example.com', password: 'pin-findings-member-123' };

const PIN_APP: any = {
  // A namespace, so an adjustment can be saved to the app's `.custom` pair (ADR-0146 D3).
  manifest: { id: 'com.pin.findings', name: 'Findings door pins', version: '1.0.0', namespace: 'pinf' },
  objects: [{ name: 'pinf_account', label: 'Account', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } }],
  permissions: [
    { name: 'pinf_sales_user', label: 'Sales user', objects: { pinf_account: { allowRead: true, allowEdit: true } } },
    { name: 'pinf_reader', label: 'Reader', objects: { pinf_account: { allowRead: true } } },
  ],
  positions: [{ name: 'pinf_sales_rep', label: 'Sales rep', permissionSets: ['pinf_sales_user'] }],
};

let kernel: any;
let httpServer: any;
let app: any;
let adminToken: string;
let memberToken: string;
let prevNodeEnv: string | undefined;

const req = (path: string, init?: RequestInit) => app.request(`${ORIGIN}${API}${path}`, init);
async function as(token: string | undefined, method: string, path: string, payload?: unknown): Promise<{ status: number; body: any }> {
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

async function signUpMember(who: { email: string; password: string }): Promise<string> {
  const auth: any = await kernel.getServiceAsync('auth');
  const ticket = auth.stageOperatorProvisioning(who.email);
  let res: Response;
  try {
    res = await req('/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: who.email, password: who.password, name: 'pin findings member', [AuthManager.OPERATOR_PROVISIONING_TICKET_FIELD]: ticket }),
    });
  } finally {
    auth.clearOperatorProvisioning(who.email);
  }
  if (!res.ok) throw new Error(`pin signUp failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as any).token;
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
  await kernel.use(new AuthPlugin({ secret: 'access-adjustment-findings-door-http-secret' }));
  await kernel.use(new SecurityPlugin(appSecurityPluginOptions(PIN_APP)));
  await kernel.use(new SharingServicePlugin());
  await kernel.use(createRestApiPlugin({}));
  await kernel.use(createDispatcherPlugin({}));
  await kernel.bootstrap();

  httpServer = await kernel.getServiceAsync('http-server');
  app = httpServer.getRawApp();
  adminToken = await signIn(ADMIN);
  memberToken = await signUpMember(MEMBER);
}, BOOT_TIMEOUT);

afterAll(async () => {
  try { await httpServer?.close?.(); } catch { /* best-effort */ }
  try { await kernel?.shutdown?.(); } catch { /* best-effort */ }
  if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = prevNodeEnv;
}, 60_000);

describe('[ADR-0168 D2] the access adjustment findings door over HTTP', () => {
  it('lists a position adjustment saved through its Setup door, the fail-open class flagged', async () => {
    const empty = await as(adminToken, 'GET', DOOR);
    expect(empty.status, JSON.stringify(empty.body)).toBe(200);
    expect(empty.body.data.findings).toEqual([]);

    const saved = await as(adminToken, 'PUT', '/security/positions/pinf_sales_rep/adjustment', {
      addSets: [{ name: 'pinf_reader', package: 'com.pin.findings' }],
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);

    const res = await as(adminToken, 'GET', DOOR);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.findings).toEqual([expect.objectContaining({
      class: 'in_force_wider_than_app', type: 'position_extension', name: 'pinf_sales_rep',
      package: 'com.pin.findings', cell: 'addSets.pinf_reader', requiresAcknowledgement: true,
    })]);
    expect(res.body.data.apps).toEqual([{ package: 'com.pin.findings', customizationPackage: 'com.pin.findings.custom', version: '1.0.0' }]);
  }, 60_000);

  it('a cell on a field a customer added to the app\'s object is judged against the object as it is served', async () => {
    const PAIR = 'com.pin.findings.custom';
    const field = await as(adminToken, 'PUT', `/meta/object_extension/pinf_account?package=${PAIR}`, {
      extend: 'pinf_account', fields: { region__c: { type: 'text', label: 'Region' } },
    });
    expect(field.status, JSON.stringify(field.body)).toBe(200);
    const saved = await as(adminToken, 'PUT', '/security/permission-sets/pinf_sales_user/adjustment?package=com.pin.findings', {
      permissionSet: {
        objects: { pinf_account: { allowRead: true, allowEdit: true } },
        fields: { 'pinf_account.region__c': { readable: false, editable: false } },
      },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);

    const res = await as(adminToken, 'GET', DOOR);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.findings.filter((f: any) => f.type === 'permission_extension').map((f: any) => [f.class, f.cell, f.value, f.appValue])).toEqual([
      ['in_force_narrower_than_app', 'fields.pinf_account.region__c.editable', false, true],
      ['in_force_narrower_than_app', 'fields.pinf_account.region__c.readable', false, true],
    ]);
  }, 60_000);

  it('refuses a member without manage_metadata (403) and an anonymous caller (401)', async () => {
    expect((await as(memberToken, 'GET', DOOR)).status).toBe(403);
    expect((await as(undefined, 'GET', DOOR)).status).toBe(401);
  }, 60_000);
});
