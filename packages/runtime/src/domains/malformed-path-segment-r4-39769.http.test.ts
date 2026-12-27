// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39769] A path segment that is not valid percent-encoding, at the two places
 * `malformed-path-segment-39769.http.test.ts` leaves out:
 *
 *  - `/i18n`: a locale or an object name answers `400 VALIDATION_ERROR` naming
 *    the segment, never `500 INTERNAL_ERROR` "URI malformed".
 *  - `/data/:object` on a dispatcher host: the object segment is decoded inside
 *    `dispatch()`'s own `catch`, so the bare decode hid the refusal being
 *    answered. The refusal is answered now: `404 OBJECT_NOT_FOUND`, as the
 *    standalone server answers it, and a denial its `403`.
 *
 * One kernel with the real auth, security, sharing and protocol, asked over HTTP by an
 * administrator, a member and nobody, on two hosts:
 *
 *  - `standalone`: the server `os start` runs. Its `/data` routes are
 *    `RestServer`'s and never reach that `catch`: they are the control.
 *  - `catch-all`: a Node server doing what `createHonoApp`'s catch-all does,
 *    `dispatch()` with the raw path less its prefix, and
 *    `declaredEnvelopeForThrow` for a throw it lets out. This package cannot
 *    import `@objectstack/hono`, which depends on it.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { HonoServerPlugin, declaredEnvelopeForThrow } from '@objectstack/plugin-hono-server';
import { createRestApiPlugin } from '@objectstack/rest';
import { AuthManager, AuthPlugin } from '@objectstack/plugin-auth';
import { PermissionDeniedError, SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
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
const BASE = 'com.pin.segment.r4';
const OBJECT = 'pins_deal';

const PIN_APP: any = {
  manifest: { id: BASE, name: 'Segment pins', version: '1.0.0', namespace: 'pins' },
  objects: [{
    name: OBJECT, label: 'Deal', sharingModel: 'private',
    fields: { name: { type: 'text', label: 'Name' } },
  }],
  translations: [{ en: { objects: { [OBJECT]: { label: 'Deal', fields: { name: { label: 'Name' } } } } } }],
};

/** `:x` is replaced by the segment under test. */
type Door = readonly [method: string, path: string, segment: string];

const I18N_DOORS: readonly Door[] = [
  ['GET', '/i18n/translations/:x', 'locale'],
  ['GET', '/i18n/labels/:x/en', 'object name'],
  ['GET', `/i18n/labels/${OBJECT}/:x`, 'locale'],
];
/** The standalone server mounts no `/i18n/labels/:object`, so only the catch-all reaches this one. */
const LABELS_BY_QUERY: Door = ['GET', '/i18n/labels/:x?locale=en', 'object name'];

const DATA_DOORS: ReadonlyArray<readonly [method: string, path: string]> = [
  ['GET', '/data/:x'],
  ['POST', '/data/:x'],
  ['POST', '/data/:x/query'],
  ['GET', '/data/:x/r1'],
  ['PATCH', '/data/:x/r1'],
  ['DELETE', '/data/:x/r1'],
];

const MALFORMED = ['%zz', '%E0%A4%A', 'pins%'] as const;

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

const at = (door: readonly [string, string, ...string[]], segment: string) => door[1].replace(':x', segment);
const refusal = (door: Door) => ({
  code: 'VALIDATION_ERROR', message: `The ${door[2]} in the path is not a valid URL-encoded segment.`,
});

beforeAll(async () => {
  prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';

  kernel = new ObjectKernel();
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite-wasm', config: { filename: ':memory:' } }));
  await kernel.use(new HonoServerPlugin({ port: 0 }));
  await kernel.use(new AppPlugin(PIN_APP));
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new AuthPlugin({ secret: 'malformed-path-segment-r4-http-secret' }));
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

const HOSTS: ReadonlyArray<readonly [string, () => Ask, readonly Door[]]> = [
  ['standalone', () => standalone, I18N_DOORS],
  ['catch-all', () => catchAll, [...I18N_DOORS, LABELS_BY_QUERY]],
];

describe('[#39769] a malformed locale or object name at the /i18n doors', () => {
  for (const [host, ask, doors] of HOSTS) {
    it(`${host}: a signed-in caller is refused 400 VALIDATION_ERROR naming the segment, nobody 401`, async () => {
      for (const door of doors) {
        for (const segment of MALFORMED) {
          for (const [who, token] of [['administrator', admin], ['member', member]] as const) {
            const res = await ask()(door[0], at(door, segment), token);
            expect({ status: res.status, error: res.body.error }, `${who} ${at(door, segment)}`)
              .toEqual({ status: 400, error: expect.objectContaining(refusal(door)) });
          }
          const anonymous = await ask()(door[0], at(door, segment));
          expect([anonymous.status, anonymous.body.error.code], `nobody ${at(door, segment)}`).toEqual([401, 'UNAUTHENTICATED']);
        }
      }
    }, 60_000);

    it(`${host}: a valid segment is read as before, an encoded one included`, async () => {
      for (const locale of ['en', 'e%6E']) {
        const bundle = await ask()('GET', `/i18n/translations/${locale}`, member);
        expect([bundle.status, bundle.body.data?.locale, bundle.body.data?.translations.objects[OBJECT].label], locale)
          .toEqual([200, 'en', 'Deal']);
        for (const object of [OBJECT, OBJECT.replace('_', '%5F')]) {
          const labels = await ask()('GET', `/i18n/labels/${object}/${locale}`, member);
          expect([labels.status, labels.body.data], `${object} ${locale}`)
            .toEqual([200, { object: OBJECT, locale: 'en', labels: { name: { label: 'Name' } } }]);
        }
      }
    }, 60_000);
  }
});

describe('[#39769] a malformed object segment at the /data doors', () => {
  it('the refusal is answered on both hosts: 404 OBJECT_NOT_FOUND, as for any object that does not exist, and nobody 401', async () => {
    for (const door of DATA_DOORS) {
      for (const segment of [...MALFORMED, 'pins_nowhere']) {
        for (const [who, token] of [['administrator', admin], ['member', member]] as const) {
          const label = `${who} ${door[0]} ${at(door, segment)}`;
          const served = await catchAll(door[0], at(door, segment), token, { name: 'x' });
          expect([served.status, served.body.error.code], label).toEqual([404, 'OBJECT_NOT_FOUND']);
          const rest = await standalone(door[0], at(door, segment), token, { name: 'x' });
          expect([rest.status, rest.body.code], `standalone ${label}`).toEqual([404, 'OBJECT_NOT_FOUND']);
        }
        const anonymous = await catchAll(door[0], at(door, segment), undefined, { name: 'x' });
        expect([anonymous.status, anonymous.body.error.code], `nobody ${door[0]} ${at(door, segment)}`).toEqual([401, 'UNAUTHENTICATED']);
      }
    }
  }, 60_000);

  // The engine's own denial comes after the object is found, so none can be
  // raised for a malformed name on this kernel: the denial is injected.
  it('a denial is answered as the denial: 403, naming the object only when the path names one', async () => {
    const text = 'You do not have permission to perform this action.';
    const protocol: any = await kernel.getServiceAsync('protocol');
    for (const [segment, details] of [['%zz', undefined], [OBJECT, { object: OBJECT }]] as const) {
      const denied = vi.spyOn(protocol, 'findData')
        .mockRejectedValue(new PermissionDeniedError(text, { operation: 'find', object: 'pins_other' }));
      try {
        const res = await catchAll('GET', `/data/${segment}`, member);
        expect(denied, segment).toHaveBeenCalledTimes(1);
        expect({ status: res.status, error: res.body.error }, segment).toEqual({
          status: 403, error: { code: 'PERMISSION_DENIED', httpStatus: 403, message: text, ...(details ? { details } : {}) },
        });
      } finally {
        denied.mockRestore();
      }
    }
  }, 60_000);
});
