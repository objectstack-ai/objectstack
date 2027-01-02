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
 *
 * [#46658] A team whose name its organization already uses is refused here too:
 * better-auth never looks for one, so a create sent alone and a rename meet
 * the store's refusal as well.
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
import { duplicateVerdict, RESTATED_VENDOR_VERDICTS, TEAM_NAME_TAKEN, teamWriteUnlessNameTaken } from './create-recorded-first.js';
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

/**
 * One organization, its signed-in owner, and both kinds of door. `walled`: the
 * administrator's doors join a new user to the current organization, in one
 * unit of work with the account.
 */
async function deployment({ walled = false } = {}) {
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
      posture: 'isolated', requestedPosture: 'isolated', isolationActive: true, requested: true, degraded: false,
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
        return async () => ({ ...api, getSession: async () => ({ user: { id: owner.id, email: OWNER, isPlatformAdmin: true }, ...(walled ? { session: { id: 'ses_owner', activeOrganizationId: ORG } } : {}) }) });
      }
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  (plugin as unknown as { authManager: unknown }).authManager = gated;
  if (walled) {
    (plugin as unknown as { tenancy: unknown }).tenancy = {
      posture: 'isolated', requestedPosture: 'isolated', isolationActive: true, requested: true, degraded: false,
      defaultOrgId: async () => undefined,
    };
  }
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

  // PostgreSQL aborts the transaction at the refused insert, so a unit that ended in a
  // commit answered 500. SQLite would commit it: the row left behind shows that here.
  it('the same where the account and its membership are one unit of work, which is rolled back', async () => {
    const { engine, admin, rows } = await deployment({ walled: true });
    const user = { email: 'twin@acme.example', name: 'Twin', password: PASSWORD, mustChangePassword: false };
    // Another request's row, stored between this one's look for the address and its insert.
    let stored = false;
    engine.registerHook('beforeInsert', async () => {
      if (stored) return;
      stored = true;
      await engine.insert('sys_user', { email: user.email, name: 'First' }, SYSTEM);
    }, { object: 'sys_user' });
    const refused = await admin('/admin/create-user', user);
    expect(refused).toMatchObject({ status: 400, code: 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' });
    expect(await rows('sys_user', { email: user.email })).toEqual([]);

    expect((await admin('/admin/create-user', user)).status).toBe(200);
    expect(await admin('/admin/create-user', user)).toEqual(refused);
    const [made] = await rows('sys_user', { email: user.email });
    expect(await rows('sys_member', { user_id: made.id })).toHaveLength(1);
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

describe('a team name its organization already uses', () => {
  const REFUSED = { status: 400, code: 'TEAM_ALREADY_EXISTS', body: { code: 'TEAM_ALREADY_EXISTS', message: TEAM_NAME_TAKEN.message } };
  const twoTeams = async () => {
    const deployed = await deployment();
    const create = (name: string, organizationId = ORG) => deployed.asOwner('/organization/create-team', { name, organizationId });
    const [sales, support] = [await create('Sales'), await create('Support')];
    expect([sales.status, support.status]).toEqual([200, 200]);
    const rename = (teamId: string, data: Record<string, unknown>) => deployed.asOwner('/organization/update-team', { teamId, data });
    const names = async () => (await deployed.rows('sys_team', { organization_id: ORG })).map((team) => team.name).sort();
    return { ...deployed, create, rename, names, sales: sales.body, support: support.body };
  };

  it('is refused on a create, and nothing is stored', async () => {
    const { create, names } = await twoTeams();
    const before = await names();
    expect(await create('Sales')).toEqual(REFUSED);
    expect(await names()).toEqual(before);
  });

  it('is refused on a rename, and the team keeps its name; its own name is no obstacle', async () => {
    const { rename, names, support } = await twoTeams();
    const before = await names();
    expect(await rename(support.id, { name: 'Sales' })).toEqual(REFUSED);
    expect(await names()).toEqual(before);
    expect((await rename(support.id, { name: 'Support' })).status).toBe(200);
    expect(await rename(support.id, { name: 'Service' })).toMatchObject({ status: 200, body: { name: 'Service' } });
  });

  it('is free in another organization', async () => {
    const { asOwner, create } = await twoTeams();
    const other = await asOwner('/organization/create', { name: 'Other', slug: 'other' });
    expect(other.status).toBe(200);
    expect((await create('Sales', other.body.id)).status).toBe(200);
  });

  it('is given to one of several creates sent together', async () => {
    const { create, names } = await twoTeams();
    await oneRecorded(() => create('Twin'), 'TEAM_ALREADY_EXISTS');
    expect((await names()).filter((name) => name === 'Twin')).toHaveLength(1);
  });

  it('a duplicate a hook ran into on another table is not told as a taken name', async () => {
    const { engine, create, rename, rows, support } = await twoTeams();
    const again = async () => {
      const [member] = await rows('sys_member', { organization_id: ORG });
      await engine.insert('sys_member', { organization_id: ORG, user_id: member.user_id, role: 'member', created_at: new Date() }, SYSTEM);
    };
    engine.registerHook('afterInsert', again, { object: 'sys_team' });
    engine.registerHook('afterUpdate', again, { object: 'sys_team' });
    for (const answer of [await create('Fresh'), await rename(support.id, { name: 'Fresh too' })]) {
      expect(answer.status).toBe(500);
      expect(answer.code).not.toBe('TEAM_ALREADY_EXISTS');
    }
  });

  describe('which refusals of a team row are this one', () => {
    const row = { id: 't1', name: 'Sales', organization_id: ORG };
    const duplicate = (object: string, field?: string) => Object.assign(new Error('Duplicate'), { code: 'DUPLICATE_RECORD', status: 409, object, field });
    const taken = { body: { code: 'TEAM_ALREADY_EXISTS' } };
    const refusedWith = (error: unknown, holders: Array<{ id: string }>, objectName = 'sys_team') =>
      teamWriteUnlessNameTaken({ find: async () => holders }, objectName, row, async () => { throw error; });

    it('the name, by column, or with no column named (MySQL) when another team holds it', async () => {
      await expect(refusedWith(duplicate('sys_team', 'name'), [])).rejects.toMatchObject(taken);
      await expect(refusedWith(duplicate('sys_team'), [{ id: 't2' }])).rejects.toMatchObject(taken);
    });

    it.each([
      ['another column', duplicate('sys_team', 'id'), [{ id: 't2' }]],
      ['no column named, and no other team holds the name', duplicate('sys_team'), [{ id: 't1' }]],
      ['another table', duplicate('sys_member', 'name'), [{ id: 't2' }]],
      ['another failure', new Error('the database went away'), [{ id: 't2' }]],
    ])('not %s', async (_name, error, holders) => {
      await expect(refusedWith(error, holders)).rejects.toBe(error);
    });

    it('not a row of another table', async () => {
      const error = duplicate('sys_team', 'name');
      await expect(refusedWith(error, [], 'sys_member')).rejects.toBe(error);
    });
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

  it('the refused team name carries the vendor\'s code, with a sentence of ours', () => {
    expect(organization().$ERROR_CODES).toHaveProperty(TEAM_NAME_TAKEN.code);
  });
});
