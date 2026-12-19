// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] The permission-set adjustment door answers OVER HTTP:
 * `PUT /api/v1/security/permission-sets/:name/adjustment`.
 *
 * The door's own suites (`domains/permission-set-adjustment*.test.ts`) drive
 * `HttpDispatcher` directly, so they never see the wire. The dispatcher's
 * `/security` arms are answered only where `dispatcher-plugin.ts` mounts them
 * (`registerSecurityActivationRoutes`); unmounted, the door answers
 * `404 ENDPOINT_NOT_FOUND`, as the object default visibility door did
 * (`object-default-visibility-door.http.pin.test.ts`). This file is the wire
 * reading.
 *
 * Composition: that file's plugin set (the one `@objectstack/verify`'s
 * `bootStack` uses), with an application that ships one object and one
 * permission set. The administrator is the dev-admin seed; the member is a
 * signed-up user with no `manage_metadata`. Every answer is read off the HTTP
 * app: `status` and the nested ADR-0112 `error.code`.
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
const SET = 'pin_seller';
const DOOR = `/security/permission-sets/${SET}/adjustment`;
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const MEMBER = { email: 'pin-psa-member@example.com', password: 'pin-psa-member-123' };
const OBJECT = 'pin_psa_deal';
const DEAL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true };

const PIN_APP: any = {
  // A namespace, so the door can ensure the app's `.custom` pair (ADR-0146 D3).
  manifest: { id: 'com.pin.psa', name: 'Permission-set adjustment door pins', version: '1.0.0', namespace: 'pin' },
  objects: [{ name: OBJECT, label: 'Pin deal', fields: { title: { type: 'text', label: 'Title' } } }],
  permissions: [{ name: SET, label: 'Pin seller', objects: { [OBJECT]: DEAL } }],
};

let kernel: any;
let httpServer: any;
let app: any;
let adminToken: string;
let memberToken: string;
let prevNodeEnv: string | undefined;

const req = (path: string, init?: RequestInit) => app.request(`${ORIGIN}${API}${path}`, init);
async function as(token: string, method: string, path: string, payload?: unknown): Promise<{ status: number; body: any }> {
  const res: Response = await req(path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
  });
  const text = await res.text();
  let body: any;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

async function signIn(who: { email: string; password: string }): Promise<string> {
  const res = await req('/auth/sign-in/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(who),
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
      body: JSON.stringify({ email: who.email, password: who.password, name: 'pin psa member', [AuthManager.OPERATOR_PROVISIONING_TICKET_FIELD]: ticket }),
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
  await kernel.use(new AuthPlugin({ secret: 'permission-set-adjustment-door-http-secret' }));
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

describe('[ADR-0168 D3.3] the permission-set adjustment door over HTTP', () => {
  it('a dry run answers the composed set and writes nothing (200)', async () => {
    const res = await as(adminToken, 'PUT', `${DOOR}?dryRun=true`, { permissionSet: { objects: { [OBJECT]: { ...DEAL, allowExport: false } } } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body?.data).toMatchObject({ permissionSet: SET, dryRun: true, outcome: 'saved', widened: [] });
    expect(res.body?.data?.composed?.objects?.[OBJECT]?.allowExport).toBe(false);
  });

  it('a narrowing saves (200); restoring it without confirmWidening is refused 400 VALIDATION_FAILED; confirmed, the row is deleted (200)', async () => {
    const save = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: { ...DEAL, allowExport: false } } }, note: 'pin: no export' });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    expect(save.body?.data).toMatchObject({ outcome: 'saved', extension: { extend: SET, objects: { [OBJECT]: { allowExport: false } } } });

    const unconfirmed = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: DEAL } } });
    expect(unconfirmed.status, JSON.stringify(unconfirmed.body)).toBe(400);
    expect(unconfirmed.body?.error?.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(unconfirmed.body?.error)).toContain('confirmWidening');

    const restored = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: DEAL } }, confirmWidening: true });
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body?.data).toMatchObject({ outcome: 'deleted', extension: null });
  });

  it('a signed-in caller without manage_metadata is refused 403 PERMISSION_DENIED', async () => {
    const res = await as(memberToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: { ...DEAL, allowExport: false } } } });
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body?.error?.code).toBe('PERMISSION_DENIED');
  });
});
