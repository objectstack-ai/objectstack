// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1] The object default visibility door answers OVER HTTP:
 * `GET /api/v1/security/object-default-visibility[/:object]` and
 * `PUT /api/v1/security/object-default-visibility/:object`.
 *
 * The door's own suite (`domains/object-default-visibility.test.ts`) drives
 * `HttpDispatcher` directly, so it never saw the wire. On the wire the door
 * was unreachable: the dispatcher's `/security` arms are answered only where
 * `dispatcher-plugin.ts` mounts them (`registerSecurityActivationRoutes`),
 * and nothing mounted this one, so all three routes answered
 * `404 ENDPOINT_NOT_FOUND` and Setup's Access overview could neither read
 * nor change an object's default visibility. This file is the wire reading.
 *
 * Composition: the plugin set `@objectstack/verify`'s `bootStack` uses (it
 * mirrors `objectstack dev` / `serve`), as the declared-rule-name pin
 * assembles it, with an application that ships one owned object. The
 * administrator is the dev-admin seed; the member is a signed-up user with
 * no `manage_metadata`. Every answer is read off the HTTP app: `status` and
 * the nested ADR-0112 `error.code`.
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
const DOOR = '/security/object-default-visibility';
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const MEMBER = { email: 'pin-odv-member@example.com', password: 'pin-odv-member-123' };
const OBJECT = 'pin_odv_deal';

const PIN_APP: any = {
  // A namespace, so the door can ensure the app's `.custom` pair (ADR-0146 D3).
  manifest: { id: 'com.pin.odv', name: 'Default visibility door pins', version: '1.0.0', namespace: 'pin' },
  objects: [
    {
      name: OBJECT,
      label: 'Pin deal',
      sharingModel: 'public_read',
      fields: { title: { type: 'text', label: 'Title' } },
    },
  ],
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
      body: JSON.stringify({ email: who.email, password: who.password, name: 'pin odv member', [AuthManager.OPERATOR_PROVISIONING_TICKET_FIELD]: ticket }),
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
  await kernel.use(new AuthPlugin({ secret: 'object-default-visibility-door-http-secret' }));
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

describe('[ADR-0168 D3.1] the default visibility door over HTTP', () => {
  it('GET lists the installed app\'s object for an administrator (200)', async () => {
    const res = await as(adminToken, 'GET', DOOR);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const entries = res.body?.data?.objects as Array<Record<string, unknown>>;
    expect(entries.find((e) => e.object === OBJECT)).toMatchObject({
      effective: 'public_read', appDefault: 'public_read', adjusted: false, adjustable: true,
    });

    const one = await as(adminToken, 'GET', `${DOOR}/${OBJECT}`);
    expect(one.status, JSON.stringify(one.body)).toBe(200);
    expect(one.body?.data).toMatchObject({ object: OBJECT, effective: 'public_read' });
  });

  it('PUT a tighter value lands without confirmation (200) and reads back adjusted', async () => {
    const res = await as(adminToken, 'PUT', `${DOOR}/${OBJECT}`, { sharingModel: 'private' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body?.data).toMatchObject({ object: OBJECT, effective: 'private', appDefault: 'public_read', adjusted: true });

    const read = await as(adminToken, 'GET', `${DOOR}/${OBJECT}`);
    expect(read.status).toBe(200);
    expect(read.body?.data).toMatchObject({ effective: 'private', adjusted: true });
  });

  it('PUT a wider value without confirmWidening is refused 400 VALIDATION_FAILED on confirmWidening, nothing saved', async () => {
    const res = await as(adminToken, 'PUT', `${DOOR}/${OBJECT}`, { sharingModel: 'public_read_write' });
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body?.success).toBe(false);
    expect(res.body?.error?.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(res.body?.error)).toContain('confirmWidening');

    const read = await as(adminToken, 'GET', `${DOOR}/${OBJECT}`);
    expect(read.body?.data).toMatchObject({ effective: 'private' });
  });

  it('a signed-in caller without manage_metadata is refused 403 PERMISSION_DENIED on GET and PUT', async () => {
    const read = await as(memberToken, 'GET', DOOR);
    expect(read.status, JSON.stringify(read.body)).toBe(403);
    expect(read.body?.error?.code).toBe('PERMISSION_DENIED');

    const write = await as(memberToken, 'PUT', `${DOOR}/${OBJECT}`, { sharingModel: 'public_read' });
    expect(write.status, JSON.stringify(write.body)).toBe(403);
    expect(write.body?.error?.code).toBe('PERMISSION_DENIED');

    const after = await as(adminToken, 'GET', `${DOOR}/${OBJECT}`);
    expect(after.body?.data).toMatchObject({ effective: 'private' });
  });
});
