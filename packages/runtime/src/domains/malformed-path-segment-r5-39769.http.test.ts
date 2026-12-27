// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39769] A permission set name in the path that is not valid percent-encoding, at
 * the clone door, the place `malformed-path-segment-39769.http.test.ts` and
 * `malformed-path-segment-r4-39769.http.test.ts` leave out:
 * `POST /security/permission-sets/:name/clone` answers `400 VALIDATION_ERROR`
 * naming the segment, never `500 INTERNAL_ERROR` "URI malformed", and only to a
 * caller who may clone.
 *
 * One kernel with the real auth, security, sharing and protocol, asked over HTTP by an
 * administrator, a member and nobody, on two hosts:
 *
 *  - `standalone`: the server `os start` runs. Its router decodes the parameter and
 *    keeps a bad escape as literal text, which the mount encodes again, so the
 *    door reads a name no set has. It is the control.
 *  - `catch-all`: a Node server doing what `createHonoApp`'s catch-all does,
 *    `dispatch()` with the raw path less its prefix, and
 *    `declaredEnvelopeForThrow` for a throw it lets out. This package cannot
 *    import `@objectstack/hono`, which depends on it.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { HonoServerPlugin, declaredEnvelopeForThrow } from '@objectstack/plugin-hono-server';
import { createRestApiPlugin } from '@objectstack/rest';
import { AuthManager, AuthPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { AppPlugin } from '../app-plugin.js';
import { DefaultDatasourcePlugin } from '../default-datasource-plugin.js';
import { createDispatcherPlugin } from '../dispatcher-plugin.js';
import { HttpDispatcher } from '../http-dispatcher.js';
// Paid during collection, not inside a clocked case: `app-plugin.ts` loads it lazily.
import '@objectstack/metadata';

const BOOT_TIMEOUT = 180_000;
const ORIGIN = 'http://localhost:3000';
const API = '/api/v1';
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const MEMBER = { email: 'member@pin.test', password: 'Pin-member-39769' };
const BASE = 'com.pin.segment.r5';
const OBJECT = 'pins_deal';
const SET = 'pins_seller';

const PIN_APP: any = {
  manifest: { id: BASE, name: 'Segment pins', version: '1.0.0', namespace: 'pins' },
  objects: [{
    name: OBJECT, label: 'Deal', sharingModel: 'private',
    fields: { name: { type: 'text', label: 'Name' } },
  }],
  permissions: [{ name: SET, label: 'Seller', objects: { [OBJECT]: { allowRead: true } } }],
};

const MALFORMED = ['%zz', '%E0%A4%A', 'pins%'] as const;
const REFUSED = { code: 'VALIDATION_ERROR', message: 'The permission set name in the path is not a valid URL-encoded segment.' };

interface Answer { status: number; body: any }
type Ask = (method: string, path: string, token?: string, payload?: unknown) => Promise<Answer>;

let kernel: any;
let httpServer: any;
let catchAllServer: Server;
let admin: string;
let member: string;
let prevNodeEnv: string | undefined;

function init(method: string, token?: string, payload?: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(method === 'GET' || payload === undefined ? {} : { body: JSON.stringify(payload) }),
  };
}
async function answerOf(res: Response): Promise<Answer> {
  return { status: res.status, body: await res.json() };
}
const standalone: Ask = async (method, path, token, payload) =>
  answerOf(await httpServer.getRawApp().request(`${ORIGIN}${API}${path}`, init(method, token, payload)));
const catchAll: Ask = async (method, path, token, payload) =>
  answerOf(await fetch(`http://127.0.0.1:${(catchAllServer.address() as AddressInfo).port}${API}${path}`, init(method, token, payload)));

function listenCatchAll(): Promise<Server> {
  const dispatcher = new HttpDispatcher(kernel);
  const server = createServer((req, res) => {
    void (async () => {
      const [path, search] = req.url!.split('?');
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const text = Buffer.concat(chunks).toString('utf8');
      const request = new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string> });
      const result = await dispatcher.dispatch(
        req.method!, path.substring(API.length), text ? JSON.parse(text) : undefined,
        Object.fromEntries(new URLSearchParams(search)), { request }, API,
      );
      res.writeHead(result.response?.status ?? 404, { 'content-type': 'application/json', ...result.response?.headers });
      res.end(JSON.stringify(result.response?.body ?? null));
    })().catch((err: unknown) => {
      const declared = declaredEnvelopeForThrow(err)
        ?? { status: 500, body: { success: false, error: { code: 'INTERNAL_ERROR', message: String(err), httpStatus: 500 } } };
      res.writeHead(declared.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(declared.body));
    });
  });
  return new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(server)); });
}

async function signIn(who: { email: string; password: string }): Promise<string> {
  const res = await standalone('POST', '/auth/sign-in/email', undefined, who);
  if (res.status !== 200) throw new Error(`pin signIn failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.token;
}
async function signUpMember(): Promise<string> {
  const auth: any = await kernel.getServiceAsync('auth');
  const ticket = auth.stageOperatorProvisioning(MEMBER.email);
  try {
    const res = await standalone('POST', '/auth/sign-up/email', undefined, {
      ...MEMBER, name: 'pin segment member', [AuthManager.OPERATOR_PROVISIONING_TICKET_FIELD]: ticket,
    });
    if (res.status !== 200) throw new Error(`pin signUp failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.token;
  } finally {
    auth.clearOperatorProvisioning(MEMBER.email);
  }
}

const clone = (ask: Ask, segment: string, token: string | undefined, payload: unknown) =>
  ask('POST', `/security/permission-sets/${segment}/clone`, token, payload);

beforeAll(async () => {
  prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';

  kernel = new ObjectKernel();
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite-wasm', config: { filename: ':memory:' } }));
  await kernel.use(new HonoServerPlugin({ port: 0 }));
  await kernel.use(new AppPlugin(PIN_APP));
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new AuthPlugin({ secret: 'malformed-path-segment-r5-http-secret' }));
  await kernel.use(new SecurityPlugin(appSecurityPluginOptions(PIN_APP)));
  await kernel.use(new SharingServicePlugin());
  await kernel.use(createRestApiPlugin({}));
  await kernel.use(createDispatcherPlugin({}));
  await kernel.bootstrap();

  httpServer = await kernel.getServiceAsync('http-server');
  catchAllServer = await listenCatchAll();
  admin = await signIn(ADMIN);
  member = await signUpMember();
}, BOOT_TIMEOUT);

afterAll(async () => {
  await new Promise<void>((resolve) => { if (catchAllServer) catchAllServer.close(() => resolve()); else resolve(); });
  try { await httpServer?.close?.(); } catch { /* best-effort */ }
  try { await kernel?.shutdown?.(); } catch { /* best-effort */ }
  if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = prevNodeEnv;
}, 60_000);

const HOSTS: ReadonlyArray<readonly [string, Ask]> = [['standalone', standalone], ['catch-all', catchAll]];

describe('[#39769] a malformed permission set name at the clone door', () => {
  it('catch-all: an administrator is refused 400 VALIDATION_ERROR naming the segment, before the body is read', async () => {
    for (const segment of MALFORMED) {
      for (const payload of [{ name: 'pins_copy_never', label: 'Copy' }, { surprise: true }]) {
        const res = await clone(catchAll, segment, admin, payload);
        expect({ status: res.status, error: res.body.error }, `${segment} ${JSON.stringify(payload)}`)
          .toEqual({ status: 400, error: expect.objectContaining(REFUSED) });
      }
    }
  }, 60_000);

  it('standalone: the bad escape is a name no set has, 404', async () => {
    for (const segment of MALFORMED) {
      const res = await clone(standalone, segment, admin, { name: 'pins_copy_never', label: 'Copy' });
      expect(res.status, segment).toBe(404);
    }
  }, 60_000);

  for (const [host, ask] of HOSTS) {
    it(`${host}: a caller without the right is refused before the name is read: a member 403, nobody 401`, async () => {
      for (const segment of [...MALFORMED, SET]) {
        const res = await clone(ask, segment, member, { name: 'pins_copy_never', label: 'Copy' });
        expect([res.status, res.body.error.code], `member ${segment}`).toEqual([403, 'PERMISSION_DENIED']);
        const anonymous = await clone(ask, segment, undefined, { name: 'pins_copy_never', label: 'Copy' });
        expect([anonymous.status, anonymous.body.error.code], `nobody ${segment}`).toEqual([401, 'UNAUTHENTICATED']);
      }
    }, 60_000);

    it(`${host}: a valid name is cloned as before, an encoded one included`, async () => {
      for (const [index, segment] of [SET, SET.replace('_', '%5F')].entries()) {
        const name = `pins_copy_${host.replace('-', '_')}_${index}`;
        const res = await clone(ask, segment, admin, { name, label: 'Copy' });
        expect({ status: res.status, set: res.body.data?.permissionSet }, `${segment} ${JSON.stringify(res.body)}`).toEqual({
          status: 200, set: expect.objectContaining({ name, objects: { [OBJECT]: expect.objectContaining({ allowRead: true }) } }),
        });
      }
    }, 60_000);
  }
});
