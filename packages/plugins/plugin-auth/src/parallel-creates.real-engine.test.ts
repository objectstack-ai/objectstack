// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42847] Creates that arrive together: one is recorded, and every other one
 * is answered what it would have been answered a moment later.
 *
 * Real `ObjectQL` over `@objectstack/driver-sql` + better-sqlite3 with the
 * identity objects of this plugin's manifest, so the unique indexes are the
 * declared ones, and a real `AuthManager`. `POST /organization/create` and
 * `/organization/invite-member` go through the manager's request handling; the
 * two administrator doors through the plugin's own mounts, where only the
 * platform-admin gate's session read is a stand-in.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Paid at collection, not inside a clocked case: the source reaches it through a dynamic import.
import '@objectstack/core/egress';
import { BASE_ERROR_CODES } from 'better-auth';
import { organization } from 'better-auth/plugins/organization';
import { Hono } from 'hono';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { PluginContext } from '@objectstack/core';
import { AuthManager } from './auth-manager.js';
import { AuthPlugin } from './auth-plugin.js';
import { authIdentityObjects } from './manifest.js';
import { duplicateVerdict, RESTATED_VENDOR_VERDICTS } from './create-recorded-first.js';
import { memoizeScrypt } from './__tests__/scrypt-memo.testkit';

const BASE = 'http://localhost:3000';
const AUTH = `${BASE}/api/v1/auth`;
const SECRET = 'test-secret-at-least-32-chars-long-parallel-creates';
const PASSWORD = 'S3cure!Passw0rd-parallel-creates';
const SYSTEM = { context: { isSystem: true } } as never;
const ORG = 'org_partner';
const OWNER = 'owner@acme.example';

const scrypt = memoizeScrypt();
afterAll(scrypt.restore);

const engines: ObjectQL[] = [];
beforeEach(() => {
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) await (engines.pop() as unknown as { destroy?(): Promise<void> })?.destroy?.();
});

interface Answer { status: number; code: unknown; body: any }

const answerOf = async (res: Response): Promise<Answer> => {
  const text = await res.text();
  const body = text ? JSON.parse(text) : undefined;
  return { status: res.status, code: body?.code ?? body?.error?.code, body };
};

const mockCtx = (): PluginContext =>
  ({
    registerService: vi.fn(),
    getService: vi.fn((name: string) => (name === 'manifest' ? { register: vi.fn() } : undefined)),
    getServices: vi.fn(() => new Map()),
    hook: vi.fn(),
    trigger: vi.fn(),
    logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    getKernel: vi.fn(),
  }) as unknown as PluginContext;

/** One organization, its signed-in owner, and both kinds of door. */
async function deployment() {
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  for (const object of authIdentityObjects) engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  await engine.syncSchemas();
  await engine.insert('sys_organization', { id: ORG, name: 'Partner', slug: 'partner' }, SYSTEM);

  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: BASE,
    dataEngine: engine as never,
    plugins: { admin: true },
    getTenancy: () => ({
      posture: 'group', requestedPosture: 'group', isolationActive: true, requested: true, degraded: false,
      defaultOrgId: async () => ORG,
    }),
  } as never);
  const mails: unknown[] = [];
  manager.setEmailService({ isConfigured: () => true, sendTemplate: async (mail: unknown) => { mails.push(mail); return { id: 'mail', status: 'sent' }; } } as never);

  const post = async (path: string, body: unknown, cookie?: string): Promise<Answer> =>
    answerOf(await manager.handleRequest(new Request(`${AUTH}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    })));
  const rows = async (object: string, where: Record<string, unknown>) =>
    (await engine.find(object, { where, limit: 100 }, SYSTEM)) as Array<Record<string, any>>;

  expect((await post('/sign-up/email', { email: OWNER, password: PASSWORD, name: 'Owner' })).status).toBe(200);
  const [owner] = await rows('sys_user', { email: OWNER });
  await engine.update('sys_user', { id: owner.id, email_verified: true }, SYSTEM);
  if ((await rows('sys_member', { user_id: owner.id, organization_id: ORG })).length === 0) {
    await engine.insert('sys_member', { organization_id: ORG, user_id: owner.id, role: 'owner', created_at: new Date() }, SYSTEM);
  } else {
    const [m] = await rows('sys_member', { user_id: owner.id, organization_id: ORG });
    await engine.update('sys_member', { id: m.id, role: 'owner' }, SYSTEM);
  }
  const signIn = await manager.handleRequest(new Request(`${AUTH}/sign-in/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: OWNER, password: PASSWORD }),
  }));
  expect(signIn.status).toBe(200);
  const cookie = signIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

  const app = new Hono();
  const ctx = mockCtx();
  const plugin = new AuthPlugin({ secret: SECRET, plugins: { oidcProvider: false } });
  await plugin.init(ctx);
  const api = await manager.getApi();
  const gated = new Proxy(manager, {
    get(target, key) {
      if (key === 'getApi') {
        return async () => ({ ...api, getSession: async () => ({ user: { id: owner.id, email: OWNER, isPlatformAdmin: true } }) });
      }
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  (plugin as unknown as { authManager: unknown }).authManager = gated;
  (plugin as unknown as { registerAuthRoutes(server: unknown, ctx: PluginContext): void })
    .registerAuthRoutes({ getRawApp: () => app, getPort: () => 0 }, ctx);
  const admin = async (path: string, body: unknown): Promise<Answer> =>
    answerOf(await app.request(`${AUTH}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify(body),
    }));

  mails.length = 0;
  const signUp = (email: string) => post('/sign-up/email', { email, password: PASSWORD, name: 'Public' });
  return { engine, rows, mails, signUp, asOwner: (path: string, body: unknown) => post(path, body, cookie), admin };
}

const together = <T,>(times: number, call: () => Promise<T>): Promise<T[]> =>
  Promise.all(Array.from({ length: times }, call));

/** One answer says recorded; every other one is, whole, what the same request is answered afterwards. */
async function oneRecorded(send: () => Promise<Answer>, code: string): Promise<void> {
  const answers = await together(4, send);
  const later = await send();
  expect(later).toMatchObject({ status: 400, code });
  expect(answers.map((a) => a.status).sort()).toEqual([200, 400, 400, 400]);
  expect(answers.filter((a) => a.status !== 200)).toEqual([later, later, later]);
}

describe('creates that arrive together: one is recorded, the others hear what they would have heard later', () => {
  it('an organization, by slug', async () => {
    const { asOwner, rows } = await deployment();
    await oneRecorded(() => asOwner('/organization/create', { name: 'Twin', slug: 'twin' }), 'ORGANIZATION_ALREADY_EXISTS');
    const made = await rows('sys_organization', { slug: 'twin' });
    expect(made).toHaveLength(1);
    expect(await rows('sys_member', { organization_id: made[0].id })).toHaveLength(1);
  });

  it('an invitation, by person and organization: one row and one mail', async () => {
    const { asOwner, rows, mails } = await deployment();
    const invite = { email: 'New@acme.example', role: 'member', organizationId: ORG };
    await oneRecorded(() => asOwner('/organization/invite-member', invite), 'USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION');
    expect(await rows('sys_invitation', { email: 'new@acme.example' })).toHaveLength(1);
    expect(mails).toHaveLength(1);
  });

  it('invitations for two people sent together are both recorded, and an expired one is no obstacle', async () => {
    const { engine, asOwner, rows } = await deployment();
    const invite = (email: string) => asOwner('/organization/invite-member', { email, role: 'member', organizationId: ORG });
    expect((await Promise.all([invite('a@acme.example'), invite('b@acme.example')])).map((a) => a.status)).toEqual([200, 200]);
    const [row] = await rows('sys_invitation', { email: 'a@acme.example' });
    await engine.update('sys_invitation', { id: row.id, expires_at: new Date(Date.now() - 1000) }, SYSTEM);
    expect((await invite('a@acme.example')).status).toBe(200);
  });

  it('a user an administrator creates, by email', async () => {
    const { admin, rows } = await deployment();
    const user = { email: 'twin@acme.example', name: 'Twin', password: PASSWORD, mustChangePassword: false };
    await oneRecorded(() => admin('/admin/create-user', user), 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL');
    expect(await rows('sys_user', { email: user.email })).toHaveLength(1);
  });

  it('a member an administrator adds', async () => {
    const { engine, admin, rows } = await deployment();
    await admin('/admin/create-user', { email: 'joins@acme.example', name: 'Joins', password: PASSWORD, mustChangePassword: false });
    const [user] = await rows('sys_user', { email: 'joins@acme.example' });
    await engine.delete('sys_member', { where: { user_id: user.id }, multi: true, context: { isSystem: true } });
    await oneRecorded(
      () => admin('/organization/add-member', { userId: user.id, role: 'member', organizationId: ORG }),
      'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION',
    );
    expect(await rows('sys_member', { user_id: user.id })).toHaveLength(1);
  });

  it('a member added while another request for them is under way: the first role stays', async () => {
    const { engine, admin, rows } = await deployment();
    await admin('/admin/create-user', { email: 'late@acme.example', name: 'Late', password: PASSWORD, mustChangePassword: false });
    const [user] = await rows('sys_user', { email: 'late@acme.example' });
    await engine.delete('sys_member', { where: { user_id: user.id }, multi: true, context: { isSystem: true } });
    // The order a networked database gives: every request has looked for a member, and each
    // later look, the one before the insert included, comes after an earlier request stored its row.
    let looks = 0;
    engine.registerHook('beforeFind', async () => {
      looks += 1;
      if (looks > 3) await new Promise((resolve) => setTimeout(resolve, (looks - 3) * 15));
    }, { object: 'sys_member' });
    const answers = await Promise.all(['member', 'admin', 'admin'].map((role) =>
      admin('/organization/add-member', { userId: user.id, role, organizationId: ORG })));
    expect(answers.map((a) => [a.status, a.code])).toEqual([
      [200, undefined],
      [400, 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION'],
      [400, 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION'],
    ]);
    expect((await rows('sys_member', { user_id: user.id })).map((m) => m.role)).toEqual(['member']);
  });

  it('a duplicate a hook ran into on another table is not told as a taken slug', async () => {
    const { engine, asOwner, rows } = await deployment();
    engine.registerHook('afterInsert', async () => {
      const [member] = await rows('sys_member', { organization_id: ORG });
      await engine.insert('sys_member', { organization_id: ORG, user_id: member.user_id, role: 'member', created_at: new Date() }, SYSTEM);
    }, { object: 'sys_organization' });
    const answer = await asOwner('/organization/create', { name: 'Fresh', slug: 'fresh' });
    expect(answer.status).toBe(500);
    expect(answer.code).not.toBe('ORGANIZATION_ALREADY_EXISTS');
  });

  it('public sign-up is not told that an address has an account', async () => {
    const { signUp } = await deployment();
    const answers = await together(3, () => signUp('public@acme.example'));
    expect(answers.map((a) => a.code)).not.toContain('USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL');
  });
});

describe('which refused duplicates are a verdict', () => {
  const duplicate = (object: string, field?: string) => Object.assign(new Error('Duplicate'), { code: 'DUPLICATE_RECORD', status: 409, object, field });

  it.each([
    ['a user, by email', duplicate('sys_user', 'email'), 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL'],
    ['a user, no column named (MySQL)', duplicate('sys_user'), 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL'],
    ['a member', duplicate('sys_member', 'user_id'), 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION'],
    ['a user, by phone number', duplicate('sys_user', 'phone_number'), undefined],
    ['another table', duplicate('sys_account'), undefined],
    ['another failure', new Error('the database went away'), undefined],
  ])('%s', (_name, error, code) => {
    expect(duplicateVerdict(error)?.code).toBe(code);
  });
});

describe('the restated verdicts are better-auth\'s own', () => {
  it('each code and message equals the installed vendor\'s entry (a vendor rename turns this red)', () => {
    const vendor = { ...BASE_ERROR_CODES, ...organization().$ERROR_CODES } as Record<string, { code: string; message: string } | undefined>;
    expect(RESTATED_VENDOR_VERDICTS).toHaveLength(4);
    for (const { code, message } of RESTATED_VENDOR_VERDICTS) {
      expect({ code: vendor[code]?.code, message: vendor[code]?.message }, code).toEqual({ code, message });
    }
  });
});
