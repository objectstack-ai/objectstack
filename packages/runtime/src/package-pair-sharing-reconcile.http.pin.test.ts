// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1, R7, M1] Disabling, enabling or deleting an app's paired
 * `.custom` package moves the default visibility it served; the sharing rules
 * of each object it moved are reconciled, queued behind the door's answer
 * (`domains/package-sharing-reconcile.ts`).
 *
 * Measured on the showcase app before the fix (`showcase_inquiry`, its declared
 * rule to the Field Operations subtree plus an administrator-authored rule):
 * widened in Setup to `public_read_write`, two records written while public got
 * no rule grant; after `PATCH /packages/com.example.showcase.custom/disable` the
 * rule recipient read 4 of the 6 matching records, and after
 * `DELETE /packages/com.example.showcase.custom` 4 of 7. This file pins the
 * same shapes over HTTP on a real server: an object the pair WIDENS (private
 * app value, the pair `public_read_write`) and one it TIGHTENS (the reverse),
 * each with a declared rule and an authored rule to one position. After every
 * act the recipient reads exactly the records the two rules match on the
 * object now served private.
 *
 * Composition: the plugin set of the default-visibility door's HTTP pin.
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
import { packageSharingReconcileIdle } from './domains/package-sharing-reconcile.js';
// Paid during collection, not inside a clocked case: `app-plugin.ts` loads it lazily.
import '@objectstack/metadata';

const BOOT_TIMEOUT = 180_000;
const ORIGIN = 'http://localhost:3000';
const API = '/api/v1';
const DOOR = '/security/object-default-visibility';
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const MEMBER = { email: 'pin-pair-reconcile@example.com', password: 'pin-pair-reconcile-123' };
const PAIR = 'com.pin.pairrec.custom';
const WIDENED = 'pin_inquiry';
const TIGHTENED = 'pin_brief';
const POSITION = 'pin_field_ops';
const SHARED = ['new', 'contacted'];

const declaredRule = (object: string) => ({
  type: 'criteria', name: `pin_share_new_${object}`, label: `New ${object} to field ops`,
  object, condition: "record.status == 'new'", accessLevel: 'read',
  sharedWith: { type: 'position', value: POSITION }, active: true,
});

const PIN_APP: any = {
  // A namespace, so the Setup door can ensure the app's `.custom` pair (ADR-0146 D3).
  manifest: { id: 'com.pin.pairrec', name: 'Pair act sharing reconcile pins', version: '1.0.0', namespace: 'pin' },
  objects: [
    { name: WIDENED, label: 'Inquiry', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' }, status: { type: 'text', label: 'Status' } } },
    { name: TIGHTENED, label: 'Brief', sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' }, status: { type: 'text', label: 'Status' } } },
  ],
  permissions: [{
    name: 'pin_member_default', label: 'Member default', isDefault: true,
    objects: { [WIDENED]: { allowRead: true }, [TIGHTENED]: { allowRead: true } },
  }],
  positions: [{ name: POSITION, label: 'Field operations', permissionSets: ['pin_member_default'] }],
  sharingRules: [declaredRule(WIDENED), declaredRule(TIGHTENED)],
};

let kernel: any;
let httpServer: any;
let app: any;
let engine: any;
let adminToken: string;
let memberToken: string;
let prevNodeEnv: string | undefined;
const sys = { context: { isSystem: true } } as any;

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
      body: JSON.stringify({ email: who.email, password: who.password, name: 'pin pair member', [AuthManager.OPERATOR_PROVISIONING_TICKET_FIELD]: ticket }),
    });
  } finally {
    auth.clearOperatorProvisioning(who.email);
  }
  if (!res.ok) throw new Error(`pin signUp failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as any).token;
}

/** The ids a caller reads on `object`, sorted. */
async function readIds(token: string, object: string): Promise<string[]> {
  const res = await as(token, 'GET', `/data/${object}?limit=500`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const records: any[] = res.body?.records ?? res.body?.data?.records ?? [];
  return records.map((r) => String(r.id)).sort();
}

/** The ids of the records the two rules match on `object`, read by the administrator. */
async function sharedIds(object: string): Promise<string[]> {
  const res = await as(adminToken, 'GET', `/data/${object}?limit=500`);
  const records: any[] = res.body?.records ?? res.body?.data?.records ?? [];
  return records.filter((r) => SHARED.includes(r.status)).map((r) => String(r.id)).sort();
}

/** Records written by the administrator: one each rule matches, and one neither does. */
async function writeRecords(object: string, tag: string): Promise<void> {
  for (const status of ['new', 'contacted', 'closed']) {
    const res = await as(adminToken, 'POST', `/data/${object}`, { name: `${tag} ${status}`, status });
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  }
}

async function served(object: string): Promise<string> {
  const res = await as(adminToken, 'GET', `${DOOR}/${object}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.data.effective;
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
  await kernel.use(new AuthPlugin({ secret: 'package-pair-sharing-reconcile-http-secret' }));
  await kernel.use(new SecurityPlugin(appSecurityPluginOptions(PIN_APP)));
  await kernel.use(new SharingServicePlugin());
  await kernel.use(createRestApiPlugin({}));
  await kernel.use(createDispatcherPlugin({}));
  await kernel.bootstrap();

  httpServer = await kernel.getServiceAsync('http-server');
  app = httpServer.getRawApp();
  engine = await kernel.getServiceAsync('objectql');
  adminToken = await signIn(ADMIN);
  memberToken = await signUpMember(MEMBER);

  // The member holds the rules' position in the administrator's organization, and acts there.
  const admin = await engine.findOne('sys_user', { where: { email: ADMIN.email }, ...sys });
  const adminSessions = await engine.find('sys_session', { where: { user_id: admin.id }, ...sys });
  let org: string | undefined = adminSessions.map((x: any) => x.active_organization_id).find((o: unknown) => typeof o === 'string' && o !== '');
  if (!org) org = (await engine.find('sys_organization', { limit: 1, ...sys }))[0]?.id;
  if (!org) throw new Error('precondition: no organization');
  const member = await engine.findOne('sys_user', { where: { email: MEMBER.email }, ...sys });
  if (!(await engine.findOne('sys_member', { where: { organization_id: org, user_id: member.id }, ...sys }))) {
    await engine.insert('sys_member', { organization_id: org, user_id: member.id, role: 'member' }, sys);
  }
  await engine.insert('sys_user_position', { user_id: member.id, position: POSITION, organization_id: org }, sys);
  for (const x of await engine.find('sys_session', { where: { user_id: member.id }, ...sys })) {
    await engine.update('sys_session', { active_organization_id: org }, { where: { id: x.id }, ...sys });
  }

  // The administrator-authored rule on each object, beside the declared one.
  for (const object of [WIDENED, TIGHTENED]) {
    const rule = await as(adminToken, 'POST', '/sharing/rules', {
      name: `pin_auth_contacted_${object}`, label: `Contacted ${object} to field ops`, object,
      criteria: { status: 'contacted' }, accessLevel: 'read', recipientType: 'position', recipientId: POSITION, active: true,
    });
    expect(rule.status, JSON.stringify(rule.body)).toBeLessThan(300);
  }
}, BOOT_TIMEOUT);

afterAll(async () => {
  try { await httpServer?.close?.(); } catch { /* best-effort */ }
  try { await kernel?.shutdown?.(); } catch { /* best-effort */ }
  if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = prevNodeEnv;
}, 60_000);

describe('[ADR-0168 R7] a pair act that moves a default visibility reconciles its sharing rules', () => {
  it('setup: the widened object is read through its two rules while private, then widened and tightened in Setup', async () => {
    await writeRecords(WIDENED, 'before');
    expect(await readIds(memberToken, WIDENED)).toEqual(await sharedIds(WIDENED));
    expect((await sharedIds(WIDENED)).length).toBe(2);

    const widen = await as(adminToken, 'PUT', `${DOOR}/${WIDENED}`, { sharingModel: 'public_read_write', confirmWidening: true, changeNote: 'pin' });
    expect(widen.status, JSON.stringify(widen.body)).toBe(200);
    const tighten = await as(adminToken, 'PUT', `${DOOR}/${TIGHTENED}`, { sharingModel: 'private' });
    expect(tighten.status, JSON.stringify(tighten.body)).toBe(200);
    expect(widen.body.data.package).toBe(PAIR);

    // Written while public: no rule grant is written for them.
    await writeRecords(WIDENED, 'while-public');
  });

  it('disable: the widened object returns to private and the recipient reads every record its rules match', async () => {
    const res = await as(adminToken, 'PATCH', `/packages/${PAIR}/disable`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    await packageSharingReconcileIdle();
    expect(await served(WIDENED)).toBe('private');
    expect(await served(TIGHTENED)).toBe('public_read_write');
    const shared = await sharedIds(WIDENED);
    expect(shared.length).toBe(4);
    expect(await readIds(memberToken, WIDENED)).toEqual(shared);

    // Written while the tightened object is public again.
    await writeRecords(TIGHTENED, 'while-public');
  });

  it('enable: the tightened object returns to private and the recipient reads every record its rules match', async () => {
    const res = await as(adminToken, 'PATCH', `/packages/${PAIR}/enable`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    await packageSharingReconcileIdle();
    expect(await served(TIGHTENED)).toBe('private');
    expect(await served(WIDENED)).toBe('public_read_write');
    const shared = await sharedIds(TIGHTENED);
    expect(shared.length).toBe(2);
    expect(await readIds(memberToken, TIGHTENED)).toEqual(shared);

    await writeRecords(WIDENED, 'while-public-again');
  });

  it('delete: the widened object returns to private and the recipient reads every record its rules match', async () => {
    const res = await as(adminToken, 'DELETE', `/packages/${PAIR}`);
    // The answer is not pinned here: the door's partial-delete answer on a pair
    // holding a Setup adjustment is a separate question. What is pinned is what
    // the running process serves once the registry has withdrawn the pair.
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(500);
    await packageSharingReconcileIdle();
    expect(await served(WIDENED)).toBe('private');
    const shared = await sharedIds(WIDENED);
    expect(shared.length).toBe(6);
    expect(await readIds(memberToken, WIDENED)).toEqual(shared);
  });
});
