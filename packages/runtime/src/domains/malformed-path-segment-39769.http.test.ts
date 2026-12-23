// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39769] A path segment that is not valid percent-encoding, at the package
 * doors, the two adjustment doors, the suggestion doors and the share-link
 * doors: `400 VALIDATION_ERROR` naming the segment, never
 * `500 INTERNAL_ERROR` "URI malformed".
 *
 * One kernel with the real auth, security, sharing and protocol, asked over
 * HTTP by an administrator, a member and nobody, on two hosts:
 *
 *  - `standalone`: the server `os start` runs, whose router decodes a path
 *    parameter first and keeps a bad escape as literal text. The package
 *    mounts hand that text on, so the door sees it. The adjustment mounts
 *    encode it again, and the share-link and suggestion routes are other
 *    packages', so a bad escape never reaches those doors here.
 *  - `catch-all`: a Node server doing what `createHonoApp`'s catch-all does,
 *    `dispatch()` with the raw path less its prefix. This package cannot
 *    import `@objectstack/hono`, which depends on it.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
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
const BASE = 'com.pin.segment';
const OBJECT = 'pins_deal';
const SET = 'pins_seller';
const POSITION = 'pins_rep';

const PIN_APP: any = {
  manifest: { id: BASE, name: 'Segment pins', version: '1.0.0', namespace: 'pins' },
  objects: [{
    name: OBJECT, label: 'Deal', sharingModel: 'private', publicSharing: { enabled: true },
    fields: { name: { type: 'text', label: 'Name' } },
  }],
  permissions: [{ name: SET, label: 'Seller', objects: { [OBJECT]: { allowRead: true } } }],
  positions: [{ name: POSITION, label: 'Rep', permissionSets: [SET] }],
};

/** `:x` is replaced by the segment under test. */
type Door = readonly [method: string, path: string, segment: string];

const PACKAGE_DOORS: readonly Door[] = [
  ['GET', '/packages/:x', 'package id'],
  ['PATCH', '/packages/:x', 'package id'],
  ['DELETE', '/packages/:x', 'package id'],
  ['PATCH', '/packages/:x/enable', 'package id'],
  ['PATCH', '/packages/:x/disable', 'package id'],
  ['POST', '/packages/:x/publish', 'package id'],
  ['POST', '/packages/:x/publish-drafts', 'package id'],
  ['POST', '/packages/:x/discard-drafts', 'package id'],
  ['GET', '/packages/:x/commits', 'package id'],
  ['POST', '/packages/:x/commits/c1/revert', 'package id'],
  ['POST', `/packages/${BASE}/commits/:x/revert`, 'commit id'],
  ['POST', '/packages/:x/rollback', 'package id'],
  ['POST', '/packages/:x/revert', 'package id'],
  ['GET', '/packages/:x/export', 'package id'],
  ['GET', '/packages/:x/customizations', 'package id'],
  ['POST', '/packages/:x/move-in', 'package id'],
  ['POST', '/packages/:x/duplicate', 'package id'],
  ['POST', '/packages/:x/ensure-customization', 'package id'],
];
const ADJUSTMENT_DOORS: readonly Door[] = [
  ['PUT', '/security/permission-sets/:x/adjustment', 'permission set name'],
  ['PUT', '/security/positions/:x/adjustment', 'position name'],
];
/** The service asks the deployment authority itself, with the decoded id, so only the sign-in comes before the decode. */
const SUGGESTION_DOORS: readonly Door[] = ['confirm', 'dismiss', 'reopen']
  .map((verb) => ['POST', `/security/suggested-bindings/:x/${verb}`, 'suggestion id'] as const);
const REVOKE_DOOR: Door = ['DELETE', '/share-links/:x', 'share link id or token'];
/** Reached without signing in. */
const TOKEN_DOORS: readonly Door[] = [
  ['GET', '/share-links/:x/resolve', 'share link token'],
  ['GET', '/share-links/:x/messages', 'share link token'],
];

const MALFORMED = ['%zz', '%E0%A4%A', 'com.pin%'] as const;

interface Answer { status: number; body: any; cacheControl: string | null }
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
  return { status: res.status, body: await res.json(), cacheControl: res.headers.get('cache-control') };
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
    })().catch((err: unknown) => { res.writeHead(599); res.end(JSON.stringify({ uncaught: String(err) })); });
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

/** Everything a door of the tables above can write, and what the registry serves. */
async function stored(): Promise<unknown> {
  const engine = await kernel.getServiceAsync('objectql');
  const tables: Record<string, unknown> = {};
  for (const table of [
    'sys_metadata', 'sys_metadata_history', 'sys_metadata_commit', 'sys_share_link', 'sys_audience_binding_suggestion',
  ]) {
    tables[table] = await engine.find(table, { where: {}, orderBy: [{ field: 'id', order: 'asc' }], context: { isSystem: true } });
  }
  return JSON.parse(JSON.stringify({
    tables, packages: engine.registry.getAllPackages().map((p: any) => [p.manifest.id, p.manifest.version, p.enabled]),
  }));
}

const at = (door: Door, segment: string) => door[1].replace(':x', segment);
const refusal = (door: Door) => ({
  code: 'VALIDATION_ERROR', httpStatus: 400, message: `The ${door[2]} in the path is not a valid URL-encoded segment.`,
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
  await kernel.use(new AuthPlugin({ secret: 'malformed-path-segment-http-secret' }));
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

const FAMILIES: ReadonlyArray<readonly [string, () => Ask, readonly Door[]]> = [
  ['standalone', () => standalone, PACKAGE_DOORS],
  ['catch-all', () => catchAll, [...PACKAGE_DOORS, ...ADJUSTMENT_DOORS, ...SUGGESTION_DOORS, REVOKE_DOOR]],
];

describe('[#39769] a path segment that is not valid percent-encoding', () => {
  for (const [host, ask, doors] of FAMILIES) {
    it(`${host}: an administrator is refused 400 VALIDATION_ERROR naming the segment, and nothing is written`, async () => {
      const before = await stored();
      for (const door of doors) {
        for (const segment of MALFORMED) {
          const res = await ask()(door[0], at(door, segment), admin, {});
          expect({ status: res.status, error: res.body.error }, `${door[0]} ${at(door, segment)}`)
            .toEqual({ status: 400, error: refusal(door) });
        }
      }
      expect(await stored()).toEqual(before);
    }, 60_000);

    it(`${host}: sign-in and authority are still asked before the segment is judged`, async () => {
      for (const door of doors) {
        const anonymous = await ask()(door[0], at(door, '%zz'), undefined, {});
        expect([anonymous.status, anonymous.body.error.code], `anonymous ${door[0]} ${door[1]}`).toEqual([401, 'UNAUTHENTICATED']);
        if (!PACKAGE_DOORS.includes(door) && !ADJUSTMENT_DOORS.includes(door)) continue;
        // The member's answer is the one a well-formed name gets.
        const malformed = await ask()(door[0], at(door, '%zz'), member, {});
        const wellFormed = await ask()(door[0], at(door, 'com.pin.nowhere'), member, {});
        expect(malformed.status, `member ${door[0]} ${door[1]}`).toBe(403);
        expect(malformed.body).toEqual(wellFormed.body);
      }
    }, 60_000);
  }

  it('the public share-link doors refuse it 400 for everyone, and the answer tells nothing about a stored link', async () => {
    const engine = await kernel.getServiceAsync('objectql');
    const deal = await engine.insert(OBJECT, { name: 'Acme' }, { context: { isSystem: true } });
    const link = await catchAll('POST', '/share-links', admin, { object: OBJECT, recordId: deal.id });
    expect(link.status, JSON.stringify(link.body)).toBe(201);
    const token: string = link.body.data.token;
    expect((await catchAll('GET', `/share-links/${token}/resolve`)).status).toBe(200);
    // Control: an unknown token keeps its own answer.
    expect((await catchAll('GET', '/share-links/unknown/resolve')).body.error).toMatchObject({ code: 'INVALID_OR_EXPIRED', httpStatus: 404 });
    for (const door of TOKEN_DOORS) {
      for (const segment of [...MALFORMED, `${token}%zz`]) {
        const res = await catchAll(door[0], at(door, segment));
        expect(res, `${door[0]} ${door[1]}`).toMatchObject({ status: 400, cacheControl: 'no-store' });
        expect(res.body.error).toEqual(refusal(door));
      }
    }
  }, 60_000);

  it('a valid segment is read as before, an encoded one included', async () => {
    const encoded = BASE.replaceAll('.', '%2E');
    for (const ask of [standalone, catchAll]) {
      for (const id of [BASE, encoded]) {
        const read = await ask('GET', `/packages/${id}`, admin);
        expect([read.status, read.body.data?.manifest?.id], id).toEqual([200, BASE]);
      }
    }
    const scoped = await catchAll('GET', '/packages/%40acme%2Fcrm', admin);
    expect([scoped.status, scoped.body.error.message]).toEqual([404, "Package '@acme/crm' not found"]);
    // The clearing request over nothing stored: each door found its name and has nothing to write.
    for (const [path, body] of [
      [`/security/permission-sets/${SET.replace('_', '%5F')}/adjustment`, { permissionSet: { objects: { [OBJECT]: { allowRead: true } } } }],
      [`/security/positions/${POSITION.replace('_', '%5F')}/adjustment`, {}],
    ] as const) {
      const res = await catchAll('PUT', path, admin, body);
      expect([res.status, res.body.data?.outcome], JSON.stringify(res.body)).toEqual([200, 'unchanged']);
    }
  }, 60_000);
});
