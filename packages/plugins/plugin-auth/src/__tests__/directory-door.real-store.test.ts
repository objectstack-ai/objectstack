// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0166 D8 over a REAL store: the directory door of a real manager, the
 * vendor's real routes, the ObjectQL engine and `@objectstack/driver-sql` over
 * better-sqlite3, with the two engine hooks the plugin registers beside it.
 * Rows are read back with raw SQL from the driver, below the engine.
 *
 * `corp-im` is the directory's provider: bind-only (`linkByIdentity`,
 * `disableSignUp`). Nobody calls the door from a request here; that is the
 * point of it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import 'better-auth';
import 'better-auth/api';
import 'better-auth/plugins';
import 'better-auth/plugins/bearer';
import 'better-auth/plugins/custom-session';
import 'better-auth/plugins/generic-oauth';
import 'better-auth/plugins/organization';
import 'better-auth/plugins/organization/access';
import '@better-auth/oauth-provider';
import '@objectstack/core/egress';
import { AuthManager } from '../auth-manager.js';
import { registerDirectoryBanHistory } from '../directory-ban-history.js';
import type { DirectoryActor, DirectoryDoor, DirectoryRefusal } from '../directory-door.js';
import { setOperatorPassword } from '../operator-password-reset.js';
import { DIGEST_TIME_LIMIT_MS, registerRememberedIds } from '../directory-remembered-ids.js';
import { SIGN_IN_METHOD_HELD } from '../directory-hold.js';
import { resetCloudManagedForTesting } from '@objectstack/core';
import { bindTestSecurityCatalog } from './security-catalog.testkit.js';
import { registerLastAdminGuard } from '../last-admin-guard.js';
import { authIdentityObjects } from '../manifest.js';
import { runAdminUnlinkAccount } from '../admin-unlink-account.js';
import { revokeSessionsAndApiKeys } from '../forced-reset-revocation.js';
import { runInVendorEndpointScope } from '../vendor-endpoint-scope.js';
import { applyUserBan, applyUserUnban, engineUserBanWriter } from '../user-ban-write.js';

const SECRET = 'test-secret-at-least-32-chars-long-directory-door';
const ORIGIN = 'http://localhost:3000';
const AFTER = `${ORIGIN}/after-sign-in`;
const CORP = 'corp-im';
const IDP = 'https://idp.example.test';
const PASSWORD = 'S3cure!Passw0rd-directory';
const ADMIN_EMAIL = 'admin@acme.example.test';
const SECOND_ADMIN_EMAIL = 'second@acme.example.test';
const SYNC: DirectoryActor = { kind: 'sync' };
const ACTS_AS = 'svc:directory-sync:corp-im';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const identity = { id: '' };
const GRANTS = {
  sys_user_permission_set: ['user_id', 'permission_set', 'organization_id', 'valid_from', 'valid_until'],
  sys_user_position: ['user_id', 'position', 'organization_id', 'valid_from', 'valid_until'],
  sys_metadata_activation: ['metadata_type', 'name', 'active', 'package_id'],
};
const engines: ObjectQL[] = [];
const warnings: string[] = [];
const logger = { info() {}, debug() {}, warn: (m: string, meta?: unknown) => void warnings.push(`${m} ${JSON.stringify(meta ?? '')}`), error() {} };
beforeEach(() => {
  vi.stubEnv('OS_PLATFORM_OWNER_EMAIL', `${ADMIN_EMAIL},${SECOND_ADMIN_EMAIL}`);
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-04T08:00:00Z') });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  warnings.length = 0;
  while (engines.length) await (engines.pop() as unknown as { destroy?(): Promise<void> })?.destroy?.();
});
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);

interface Stack {
  manager: AuthManager;
  engine: ObjectQL;
  door: DirectoryDoor;
  knex: any;
  admin: { id: string; cookies: string[] };
}

const cookiesFrom = (response: Response): string[] =>
  (response.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]!).filter(Boolean);
const post = (manager: AuthManager, path: string, body: unknown, cookies: string[] = []) =>
  manager.handleRequest(
    new Request(`${ORIGIN}/api/v1/auth/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: cookies.join('; ') },
      body: JSON.stringify(body),
    }),
  );

/** A person with a password, whom an operator created, with a session. */
async function signUp(manager: AuthManager, knex: any, email: string) {
  const ctx = (await manager.getAuthContext()) as any;
  const id = await runInVendorEndpointScope(ctx, undefined, async () => {
    const user = await ctx.internalAdapter.createUser({ email, name: `Person ${email}`, emailVerified: true }, { method: 'admin' });
    await ctx.internalAdapter.createAccount({ userId: user.id, providerId: 'credential', accountId: user.id, password: await ctx.password.hash(PASSWORD) });
    return user.id as string;
  });
  await knex('sys_user').where({ id }).update({ email_verified: true });
  const res = await post(manager, 'sign-in/email', { email, password: PASSWORD });
  expect(res.status, await res.clone().text()).toBe(200);
  return { id, cookies: cookiesFrom(res) };
}

const crypto = {
  encrypt: async (plain: string) => ({ id: 's', kmsKeyId: 'local', alg: 'test', version: 1, ciphertext: plain }),
  decrypt: async (h: { ciphertext: string }) => h.ciphertext,
  rotateKey: async (h: unknown) => h,
  digest: (plain: string) => `d${plain.length}`,
  keyedDigest: async (plain: string) => {
    const { createHmac } = await import('node:crypto');
    return `hmac-sha256:${createHmac('sha256', 'test-key').update(plain).digest('hex')}`;
  },
};

async function boot(config: Record<string, unknown> = {}, opts: { admin?: boolean } = {}): Promise<Stack> {
  const engine = new ObjectQL();
  engines.push(engine);
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of authIdentityObjects) engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  engine.registry.registerObject({
    name: 'sys_audit_log',
    label: 'Audit log',
    fields: {
      action: { type: 'text' }, user_id: { type: 'text' }, actor: { type: 'text' }, object_name: { type: 'text' },
      record_id: { type: 'text' }, metadata: { type: 'textarea' },
    },
  } as never, 'test');
  // The grants the standing of a platform administrator is read from; the security plugin owns them.
  for (const [name, fields] of Object.entries(GRANTS)) {
    engine.registry.registerObject({ name, label: name, fields: Object.fromEntries(fields.map((f) => [f, { type: 'text' }])) } as never, 'test');
  }
  await engine.syncSchemas();
  bindTestSecurityCatalog(engine, { positions: [], permissions: [] } as never);
  // A single-organisation install holds its one organisation; audit rows are stamped with it.
  await engine.insert('sys_organization', { id: 'org_default', name: 'Default', slug: 'default' } as never, { context: { isSystem: true } } as never);
  engine.setCryptoProvider(crypto as never);
  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: ORIGIN,
    dataEngine: engine as never,
    plugins: { admin: true },
    oidcProviders: [{
      providerId: CORP,
      clientId: 'corp-client',
      clientSecret: 'corp-secret',
      authorizationUrl: `${IDP}/authorize`,
      pkce: false,
      linkByIdentity: true,
      disableSignUp: true,
      getToken: async () => ({}),
      getUserInfo: async () => ({ id: identity.id, email: `${identity.id}-7f3a9c@placeholder.invalid`, name: 'Member', emailVerified: false }),
    }],
    logger,
    ...config,
  } as never);
  registerLastAdminGuard(engine as never, { packageId: 'test.guard' });
  registerDirectoryBanHistory(engine as never, { packageId: 'test.ban-history' });
  registerRememberedIds(engine as never, { packageId: 'test.removed-ids', bindOnlyProviderIds: () => manager.bindOnlyProviderIds(), logger });
  const knex = (driver as any).getKnex();
  const admin = opts.admin === false ? { id: '', cookies: [] } : await signUp(manager, knex, ADMIN_EMAIL);
  return { manager, engine, door: manager.directoryDoor(), knex, admin };
}

const userRow = async (knex: any, id: string) => (await knex('sys_user').where({ id }))[0];
const binding = async (knex: any, accountId: string) => (await knex('sys_account').where({ provider_id: CORP, account_id: accountId }))[0];
const counts = async (knex: any) => ({
  users: Number((await knex('sys_user').count({ n: '*' }))[0].n),
  accounts: Number((await knex('sys_account').count({ n: '*' }))[0].n),
});
const audits = async (knex: any) => (expect(warnings.filter((w) => w.startsWith('[directory]'))).toEqual([]), true) &&
  (await knex('sys_audit_log').select('*')).map((r: any) => ({ ...r, metadata: JSON.parse(r.metadata) }));
const at = (v: unknown) => new Date(v as string | number).getTime();
const banned = (row: any) => Boolean(row.banned);

const person = (id: string, name = 'Zhang Wei', email?: string) => ({ providerId: CORP, accountId: id, name, ...(email ? { email } : {}), by: SYNC });
const target = (id: string, by: DirectoryActor = SYNC) => ({ providerId: CORP, accountId: id, by });

async function created(s: Stack, id: string, name?: string): Promise<string> {
  const made = await s.door.createPerson(person(id, name));
  if (!made.ok) throw new Error(made.message);
  return made.userId;
}

const removedIds = async (s: Stack, provider: string, ids: string[]) => {
  const answer = await s.door.removedIds(provider, ids);
  if (!answer.ok) throw new Error(answer.message);
  return answer.removed;
};
const owed = async (s: Stack): Promise<string | null> => {
  const answer = await s.door.removedIds(CORP, []);
  if (!answer.ok) throw new Error(answer.message);
  return answer.listOwed;
};
const boundPeople = async (s: Stack) => {
  const answer = await s.door.boundPeople(CORP);
  if (!answer.ok) throw new Error(answer.message);
  return answer.people;
};

async function expectRefused(answer: Promise<{ ok: boolean }>, refused: DirectoryRefusal) {
  expect(await answer).toMatchObject({ ok: false, refused });
}

/** A sign-in through the directory's provider; answers the redirect and the cookies. */
async function signIn(s: Stack, memberId: string) {
  identity.id = memberId;
  const begin = await post(s.manager, 'sign-in/social', { provider: CORP, callbackURL: AFTER, disableRedirect: true });
  const { url } = (await begin.json()) as { url: string };
  const state = new URL(url).searchParams.get('state')!;
  const back = await s.manager.handleRequest(
    new Request(`${ORIGIN}/api/v1/auth/callback/${CORP}?code=c&state=${encodeURIComponent(state)}`, {
      headers: { cookie: cookiesFrom(begin).join('; ') },
    }),
  );
  return { location: new URL(back.headers.get('location')!, ORIGIN), cookies: cookiesFrom(back) };
}

const ban = (s: Stack, id: string, expires: Date | null = null) =>
  applyUserBan(engineUserBanWriter(s.engine as never), id, { banReason: 'by hand', banExpires: expires, banCause: null });
const unban = (s: Stack, id: string) => applyUserUnban(engineUserBanWriter(s.engine as never), id);

/** A session for the person, minted below the doors. */
async function signInByRow(s: Stack, userId: string): Promise<string[]> {
  const ctx = (await s.manager.getAuthContext()) as any;
  const session = await runInVendorEndpointScope(ctx, undefined, () => ctx.internalAdapter.createSession(userId)) as { token: string };
  const { createHmac } = await import('node:crypto');
  const signature = createHmac('sha256', ctx.secret).update(session.token).digest('base64');
  return [`${ctx.authCookies.sessionToken.name}=${encodeURIComponent(`${session.token}.${signature}`)}`];
}

describe('a person and their first binding (rules 1 to 4, 6, 8, 9)', () => {
  it('a creation outside a request reaches the admission gate under its own name, and is stored whole', async () => {
    const s = await boot();
    const gate = vi.spyOn(s.manager as any, 'validateAudienceAdmission');
    const made = await s.door.createPerson(person('zhangwei', '  Zhang Wei '));
    expect(made).toEqual({ ok: true, created: true, userId: expect.any(String) });
    const { userId } = made as { userId: string };

    expect(gate).toHaveBeenCalledTimes(1);
    expect((gate.mock.calls[0]![0] as any).source).toMatchObject({ method: 'directory-sync' });

    const user = await userRow(s.knex, userId);
    expect(user.name).toBe('Zhang Wei');
    expect(user.email).toMatch(/@placeholder\.invalid$/);
    expect(Boolean(user.email_verified)).toBe(false);
    const row = await binding(s.knex, 'zhangwei');
    expect(row).toMatchObject({ user_id: userId, held_at: null });
    for (const token of ['access_token', 'refresh_token', 'id_token', 'password']) expect(row[token] ?? null).toBeNull();
    expect(await s.knex('sys_account').where({ user_id: userId })).toHaveLength(1);
    expect(await s.knex('sys_session').where({ user_id: userId })).toHaveLength(0);

    const [audit] = (await audits(s.knex)).filter((a: any) => a.metadata.event === 'user.directory_created');
    expect(audit).toMatchObject({ user_id: null, actor: ACTS_AS, record_id: userId });
    // The vendor's id and the person's name stay out of the ledger.
    expect(JSON.stringify(audit)).not.toMatch(/zhangwei|Zhang Wei/);

    expect((await signIn(s, 'zhangwei')).location.href).toBe(AFTER);
  });

  it('answers the bound person for an id that is bound, and for the loser of two runs at once', async () => {
    const s = await boot();
    const userId = await created(s, 'm-1');
    const before = await counts(s.knex);
    expect(await s.door.createPerson(person('m-1', 'Other'))).toEqual({ ok: true, created: false, userId });
    expect(await counts(s.knex)).toEqual(before);

    const two = await Promise.all([s.door.createPerson(person('m-2')), s.door.createPerson(person('m-2'))]);
    expect(two.every((a) => a.ok)).toBe(true);
    expect(new Set(two.map((a) => (a as any).userId)).size).toBe(1);
    expect(await counts(s.knex)).toEqual({ users: before.users + 1, accounts: before.accounts + 1 });
  });

  it('two people at once with one address: one is created, the other refused', async () => {
    const s = await boot();
    const two = await Promise.all([s.door.createPerson(person('m-1', 'Li', 'li@acme.example.test')), s.door.createPerson(person('m-2', 'Lu', 'li@acme.example.test'))]);
    expect(two.filter((a) => a.ok)).toHaveLength(1);
    expect(two.find((a) => !a.ok)).toMatchObject({ refused: 'address_taken' });
  });

  it('a binding that cannot be written takes the person with it', async () => {
    const s = await boot();
    const before = await counts(s.knex);
    (s.engine as any).registerHook('beforeInsert', async () => { throw new Error('store full'); }, { object: 'sys_account', packageId: 'test.fail' });
    await expect(s.door.createPerson(person('m-1'))).rejects.toThrow('store full');
    expect(await counts(s.knex)).toEqual(before);
  });

  it('stores an address as not verified; no implicit link reaches it', async () => {
    const s = await boot();
    const made = await s.door.createPerson(person('m-1', 'Li', 'Li.Na@acme.example.test'));
    expect(made.ok).toBe(true);
    const user = await userRow(s.knex, (made as any).userId);
    expect(user.email).toBe('li.na@acme.example.test');
    expect(Boolean(user.email_verified)).toBe(false);
    const { refuseImplicitAccountLink } = await import('../implicit-account-linking.js');
    const link = () => refuseImplicitAccountLink(
      // The platform identity provider, whose links need no verified address.
      { user: { id: user.id, email: user.email }, source: { action: 'link-account', method: 'oauth', oauth: { providerId: 'objectstack-cloud' } } as never },
      undefined,
      { requireLocalEmailVerified: false, provenDomain: { verificationEnabled: () => false } as never, resolveContext: async () => (await s.manager.getAuthContext()) as never },
    );
    expect(await link()).toMatchObject({ error: 'account_not_linked' });
    await s.knex('sys_user').where({ id: user.id }).update({ email_verified: true });
    expect(await link()).toBeUndefined();
  });

  it('refuses without a name, a usable or free address, or with a declared administrator\'s', async () => {
    const s = await boot();
    await signUp(s.manager, s.knex, 'taken@acme.example.test');
    const before = await counts(s.knex);
    await expectRefused(s.door.createPerson(person('m-1', ' \u3000 ')), 'no_name');
    await expectRefused(s.door.createPerson(person('zhangsan', ' zhangsan ')), 'no_name');
    await expectRefused(s.door.createPerson(person('m-1', 'Li', 'not an address')), 'address_unusable');
    await expectRefused(s.door.createPerson(person('m-1', 'Li', 'x@placeholder.invalid')), 'address_unusable');
    await expectRefused(s.door.createPerson(person('m-1', 'Li', 'Taken@acme.example.test')), 'address_taken');
    await expectRefused(s.door.createPerson(person('m-1', 'Li', SECOND_ADMIN_EMAIL)), 'address_of_declared_administrator');
    expect(await counts(s.knex)).toEqual(before);
  });

  it('a confirmed creation is the sync\'s act and names the administrator; anyone else\'s word is refused', async () => {
    const s = await boot();
    const member = await signUp(s.manager, s.knex, 'member@acme.example.test');
    await expectRefused(s.door.createPerson({ ...person('m-1'), by: { kind: 'administrator', userId: member.id } }), 'not_an_administrator');
    await expectRefused(s.door.createPerson({ ...person('m-1'), by: {} as never }), 'not_an_administrator');
    const made = await s.door.createPerson({ ...person('m-1'), by: { kind: 'administrator', userId: s.admin.id } });
    expect(made.ok).toBe(true);
    const [audit] = (await audits(s.knex)).filter((a: any) => a.metadata.event === 'user.directory_created');
    expect(audit).toMatchObject({ user_id: null, actor: ACTS_AS, metadata: { confirmedBy: s.admin.id } });
  });
});

describe('where the door does not run (rules 2, 7, 12)', () => {
  it('before a platform administrator exists', async () => {
    const s = await boot({}, { admin: false });
    await expectRefused(s.door.createPerson(person('m-1')), 'no_platform_administrator');
    expect(await counts(s.knex)).toEqual({ users: 0, accounts: 0 });
  });

  it('for a provider that is not bind-only, and on an environment whose people are managed', async () => {
    const s = await boot();
    await expectRefused(s.door.createPerson({ ...person('m-1'), providerId: 'other' }), 'not_bind_only');
    s.manager.setEnvironmentUserHost(() => ({}) as never);
    await expectRefused(s.door.createPerson(person('m-1')), 'host_managed');
    s.manager.setEnvironmentUserHost(() => { throw new Error('starting'); });
    await expectRefused(s.door.createPerson(person('m-1')), 'host_managed');
    s.manager.setEnvironmentUserHost(undefined);
    vi.stubEnv('OS_CLOUD_MANAGED', '1');
    resetCloudManagedForTesting();
    try {
      await expectRefused(s.door.createPerson(person('m-1')), 'host_managed');
      const by: DirectoryActor = { kind: 'administrator', userId: s.admin.id };
      await expectRefused(s.door.boundPeople(CORP), 'host_managed');
      await expectRefused(s.door.removedIds(CORP, ['m-1']), 'host_managed');
      await expectRefused(s.door.allowRemovedId(target('m-1', by)), 'host_managed');
      await expectRefused(s.door.dropRemovedIds({ providerId: CORP, which: 'all', by }), 'host_managed');
    } finally {
      vi.stubEnv('OS_CLOUD_MANAGED', undefined);
      resetCloudManagedForTesting();
    }
  });

  it('on a store that cannot write several rows as one', async () => {
    const s = await boot();
    vi.spyOn(s.engine as any, 'canRequireTransaction').mockReturnValue(false);
    const before = await counts(s.knex);
    await expectRefused(s.door.createPerson(person('m-1')), 'no_unit_of_work');
    expect(await counts(s.knex)).toEqual(before);
    expect(await s.knex('sys_verification').where({ id: 'directory-door-turn' })).toEqual([]);
  });

  it('on a store that can lock no row, which readiness says before a run starts', async () => {
    const s = await boot();
    const driver = (s.engine as any).getDriver('sys_user');
    vi.spyOn(driver, 'supports', 'get').mockReturnValue({ ...driver.supports, lockRows: false });
    expect(await s.door.readiness(CORP)).toMatchObject({ ready: false, reasons: [{ refused: 'unreadable', message: expect.stringContaining('lock') }] });
    await expectRefused(s.door.createPerson(person('m-1')), 'unreadable');
  });

  it('beside another source that creates people, which readiness names', async () => {
    const other = { providerId: 'open-idp', clientId: 'x', clientSecret: 'y', authorizationUrl: `${IDP}/o`, tokenUrl: `${IDP}/t` };
    const base = (await boot()).manager as any;
    const s = await boot({ oidcProviders: [...base.config.oidcProviders, other] });
    await expectRefused(s.door.createPerson(person('m-1')), 'creating_source');
    expect(await s.door.readiness(CORP)).toMatchObject({ ready: false, reasons: [{ refused: 'creating_source', sources: [{ kind: 'oidc', label: 'open-idp' }] }] });
  });

  it('is ready otherwise, and says whether a declared sync is on', async () => {
    const s = await boot();
    expect(await s.door.readiness(CORP)).toEqual({ ready: true });
    expect(await s.door.isAnySyncOn()).toBe(false);
    let on = false;
    s.door.declareSync(CORP, async () => on);
    expect(await s.door.isAnySyncOn()).toBe(false);
    on = true;
    expect(await s.door.isAnySyncOn()).toBe(true);
    s.door.declareSync(CORP, async () => { throw new Error('unreadable'); });
    expect(await s.door.isAnySyncOn()).toBe(true);
  });
});

describe('an id whose binding was removed here (rules 5 and 11)', () => {
  it('is not created for again after an unlink or a deletion, until an administrator allows it', async () => {
    const s = await boot();
    const userId = await created(s, 'secret-id');
    await s.engine.delete('sys_account', { where: { user_id: userId }, multi: true, context: { isSystem: true } } as never);
    await s.engine.delete('sys_user', { where: { id: userId }, context: { isSystem: true } } as never);
    expect(await s.door.createPerson(person('secret-id'))).toMatchObject({ ok: false, refused: 'remembered', removedAt: expect.any(Date) });
    expect([...(await removedIds(s, CORP, ['secret-id', 'other'])).keys()]).toEqual(['secret-id']);
    // Neither the vendor's id nor whose it was is stored.
    expect(JSON.stringify(await s.knex('sys_verification').select('*'))).not.toMatch(/secret-id/);

    await expectRefused(s.door.allowRemovedId(target('secret-id')), 'not_an_administrator');
    expect(await s.door.allowRemovedId(target('secret-id', { kind: 'administrator', userId: s.admin.id }))).toEqual({ ok: true });
    expect(await s.door.createPerson(person('secret-id'))).toMatchObject({ ok: true, created: true });
    expect((await removedIds(s, CORP, ['secret-id'])).size).toBe(0);
  });

  it('a deletion that is rolled back leaves no record; an administrator drops all of a provider\'s', async () => {
    const s = await boot();
    await created(s, 'm-1');
    await created(s, 'm-2');
    const row = await binding(s.knex, 'm-1');
    await expect((s.engine as any).transaction(async () => {
      await s.engine.delete('sys_account', { where: { id: row.id }, context: { isSystem: true } } as never);
      throw new Error('undo');
    }, undefined, { require: true })).rejects.toThrow('undo');
    expect((await removedIds(s, CORP, ['m-1'])).size).toBe(0);
    await s.engine.delete('sys_account', { where: { provider_id: CORP }, multi: true, context: { isSystem: true } } as never);
    expect((await removedIds(s, CORP, ['m-1', 'm-2'])).size).toBe(2);
    expect(await s.door.dropRemovedIds({ providerId: CORP, which: 'all', by: { kind: 'administrator', userId: s.admin.id } })).toEqual({ ok: true });
    expect((await removedIds(s, CORP, ['m-1', 'm-2'])).size).toBe(0);
  });

  it('after a drop the sync creates nobody by itself until an administrator has confirmed a list', async () => {
    const s = await boot();
    const by: DirectoryActor = { kind: 'administrator', userId: s.admin.id };
    for (const id of ['m-1', 'm-2']) await created(s, id);
    await s.engine.delete('sys_account', { where: { provider_id: CORP }, multi: true, context: { isSystem: true } } as never);
    await s.door.dropRemovedIds({ providerId: CORP, which: 'all', by });
    const before = await counts(s.knex);
    await expectRefused(s.door.createPerson(person('m-1')), 'list_unconfirmed');
    expect(await counts(s.knex)).toEqual(before);
    // The one an administrator confirmed by name is theirs to decide.
    expect(await s.door.createPerson({ ...person('m-1'), by })).toMatchObject({ ok: true, created: true });
    await expectRefused(s.door.confirmList({ providerId: CORP, listOwed: await owed(s), by: { kind: 'sync' } }), 'not_an_administrator');
    await expectRefused(s.door.createPerson(person('m-2')), 'list_unconfirmed');
    for (let i = 0; i < 2; i++) expect(await s.door.confirmList({ providerId: CORP, listOwed: await owed(s), by })).toEqual({ ok: true });
    expect(await s.door.createPerson(person('m-2'))).toMatchObject({ ok: true, created: true });
    const said = (await audits(s.knex)).filter((a: any) => /dropped|list_confirmed/.test(a.metadata?.event)).map((a: any) => [a.metadata.event, a.metadata.count]);
    expect(said).toEqual([['directory.removed_ids_dropped', 2], ['directory.list_confirmed', undefined]]);
  });

  it('a list made before a later drop does not settle that drop', async () => {
    const s = await boot();
    const by: DirectoryActor = { kind: 'administrator', userId: s.admin.id };
    const drop = () => s.door.dropRemovedIds({ providerId: CORP, which: 'all', by });
    expect(await owed(s)).toBeNull();
    await drop();
    const first = await owed(s);
    await drop();
    const second = await owed(s);
    expect(second).not.toBe(first);
    for (const listOwed of [first, null]) await expectRefused(s.door.confirmList({ providerId: CORP, listOwed, by }), 'list_unconfirmed');
    await expectRefused(s.door.createPerson(person('m-1')), 'list_unconfirmed');
    expect(await s.door.confirmList({ providerId: CORP, listOwed: second, by })).toEqual({ ok: true });
    expect(await owed(s)).toBeNull();
    expect(await s.door.createPerson(person('m-1'))).toMatchObject({ ok: true, created: true });
  });

  it('a drop that fails leaves the records and owes no list', async () => {
    const s = await boot();
    await created(s, 'm-1');
    await s.engine.delete('sys_account', { where: { provider_id: CORP }, multi: true, context: { isSystem: true } } as never);
    const remove = s.engine.delete.bind(s.engine);
    const spy = vi.spyOn(s.engine, 'delete').mockImplementation(async (object: string, ...rest: any[]) => {
      if (object === 'sys_verification') throw new Error('read-only');
      return (remove as any)(object, ...rest);
    });
    await expect(s.door.dropRemovedIds({ providerId: CORP, which: 'all', by: { kind: 'administrator', userId: s.admin.id } })).rejects.toThrow('read-only');
    spy.mockRestore();
    await expectRefused(s.door.createPerson(person('m-1')), 'remembered');
    expect(await s.door.createPerson(person('m-2'))).toMatchObject({ ok: true, created: true });
  });

  it('allowing one and dropping all are each in the audit log, without the id', async () => {
    const s = await boot();
    const by: DirectoryActor = { kind: 'administrator', userId: s.admin.id };
    await created(s, 'secret-id');
    await s.engine.delete('sys_account', { where: { provider_id: CORP }, multi: true, context: { isSystem: true } } as never);
    await s.door.allowRemovedId(target('secret-id', by));
    await s.door.dropRemovedIds({ providerId: CORP, which: 'all', by });
    const rows = (await audits(s.knex)).filter((a: any) => a.action === 'delete');
    expect(rows.map((a: any) => [a.metadata.event, a.actor, a.object_name, a.record_id]))
      .toEqual(['directory.removed_id_allowed', 'directory.removed_ids_dropped'].map((e) => [e, s.admin.id, 'sys_verification', null]));
    expect(JSON.stringify(rows)).not.toMatch(/secret-id/);
  });

  it('cannot be compared after the crypto key is replaced: nobody is created until an administrator drops the records', async () => {
    const s = await boot();
    await created(s, 'm-1');
    await s.engine.delete('sys_account', { where: { provider_id: CORP }, multi: true, context: { isSystem: true } } as never);
    const { createHmac } = await import('node:crypto');
    s.engine.setCryptoProvider({ ...crypto, keyedDigest: async (plain: string) => `hmac-sha256:${createHmac('sha256', 'the next key').update(plain).digest('hex')}` } as never);
    const before = await counts(s.knex);
    await expectRefused(s.door.createPerson(person('m-1')), 'unreadable');
    await expectRefused(s.door.createPerson(person('m-2')), 'unreadable');
    await expectRefused(s.door.removedIds(CORP, ['m-1']), 'unreadable');
    await expectRefused(s.door.allowRemovedId(target('m-1', { kind: 'administrator', userId: s.admin.id })), 'unreadable');
    expect(await counts(s.knex)).toEqual(before);
    expect(await s.door.dropRemovedIds({ providerId: CORP, which: 'unreadable', by: { kind: 'administrator', userId: s.admin.id } })).toEqual({ ok: true });
    expect(await s.door.confirmList({ providerId: CORP, listOwed: await owed(s), by: { kind: 'administrator', userId: s.admin.id } })).toEqual({ ok: true });
    expect(await s.door.createPerson(person('m-2'))).toMatchObject({ ok: true, created: true });
  });
});

const adminUnlink = (s: Stack, userId: string, accountId: string) => runAdminUnlinkAccount(
  { getAuthContext: () => s.manager.getAuthContext() as never, getDataEngine: () => s.engine, getAuditSink: () => undefined, getMessaging: () => undefined, providerDisplayName: (p) => p },
  { id: s.admin.id } as never,
  new Request(ORIGIN, { method: 'POST', body: JSON.stringify({ userId, accountId }) }),
);

describe('every removal leaves the record', () => {
  const removed = async (s: Stack, id: string) => (await removedIds(s, CORP, [id])).size;
  const bind = (s: Stack, userId: string, id: string) =>
    s.engine.insert('sys_account', { id: `row-${id}`, user_id: userId, provider_id: CORP, account_id: id } as never, { context: { isSystem: true } } as never);

  it('a person\'s own unlink, an administrator\'s, and a forced reset', async () => {
    const s = await boot();
    const member = await signUp(s.manager, s.knex, 'member@acme.example.test');
    await bind(s, member.id, 'own');
    expect((await post(s.manager, 'unlink-account', { accountId: 'row-own' }, member.cookies)).status).toBe(200);
    expect(await removed(s, 'own')).toBe(1);

    await bind(s, member.id, 'by-admin');
    const answer = await runAdminUnlinkAccount(
      { getAuthContext: () => s.manager.getAuthContext() as never, getDataEngine: () => s.engine, getAuditSink: () => undefined, getMessaging: () => undefined, providerDisplayName: (p) => p },
      { id: s.admin.id } as never,
      new Request(ORIGIN, { method: 'POST', body: JSON.stringify({ userId: member.id, accountId: 'row-by-admin' }) }),
    );
    expect(answer.status).toBe(200);
    expect(await removed(s, 'by-admin')).toBe(1);

    await bind(s, member.id, 'by-reset');
    await revokeSessionsAndApiKeys(s.engine as never, member.id, { auditActorId: s.admin.id });
    expect(await removed(s, 'by-reset')).toBe(1);
  });

  it('is refused when the store does not take its record', async () => {
    const s = await boot();
    await created(s, 'm-1');
    const insert = s.engine.insert.bind(s.engine);
    vi.spyOn(s.engine, 'insert').mockImplementation(async (object: string, ...rest: any[]) => {
      if (object === 'sys_verification') throw new Error('read-only');
      return (insert as any)(object, ...rest);
    });
    await expect(s.engine.delete('sys_account', { where: { provider_id: CORP }, multi: true, context: { isSystem: true } } as never)).rejects.toThrow('read-only');
    expect(await binding(s.knex, 'm-1')).toBeDefined();
  });

  it('is not refused for want of a key: every door still removes the link, and then nobody is created until an administrator drops the records', async () => {
    for (const keyedDigest of [undefined, async () => { throw new Error('no answer'); }]) {
      const s = await boot();
      const ids = ['own', 'by-admin', 'forced'];
      const people = await Promise.all(ids.map((id) => signUp(s.manager, s.knex, `${id}@acme.example.test`)));
      for (const [i, id] of ids.entries()) await bind(s, people[i]!.id, id);
      await created(s, 'removed-before');
      await s.engine.delete('sys_account', { where: { provider_id: CORP, account_id: 'removed-before' }, multi: true, context: { isSystem: true } } as never);
      const digest = vi.spyOn(s.engine as any, 'getKeyedDigest').mockReturnValue(keyedDigest);
      expect((await post(s.manager, 'unlink-account', { accountId: 'row-own' }, people[0]!.cookies)).status).toBe(200);
      expect(await adminUnlink(s, people[1]!.id, 'row-by-admin')).toMatchObject({ status: 200 });
      expect(await revokeSessionsAndApiKeys(s.engine as never, people[2]!.id, {})).toMatchObject({ signInAccounts: 1, complete: true });
      for (const id of ids) expect(await binding(s.knex, id)).toBeUndefined();
      // Said once, for whoever has to drop it; and with no key there is no telling which.
      expect((await audits(s.knex)).filter((row: any) => row.metadata?.event === 'directory.removed_id_unreadable')).toMatchObject([{ action: 'create', user_id: people[0]!.id }]);
      if (!keyedDigest) await expectRefused(s.door.dropRemovedIds({ providerId: CORP, which: 'unreadable', by: { kind: 'administrator', userId: s.admin.id } }), 'unreadable');
      digest.mockRestore();
      for (const id of ['own', 'somebody-else']) await expectRefused(s.door.createPerson(person(id)), 'unreadable');
      expect(await s.door.dropRemovedIds({ providerId: CORP, which: 'unreadable', by: { kind: 'administrator', userId: s.admin.id } })).toEqual({ ok: true });
      expect(await s.door.confirmList({ providerId: CORP, listOwed: await owed(s), by: { kind: 'administrator', userId: s.admin.id } })).toEqual({ ok: true });
      expect(await s.door.createPerson(person('somebody-else'))).toMatchObject({ ok: true, created: true });
      await expectRefused(s.door.createPerson(person('removed-before')), 'remembered');
    }
  });

  it('does not wait for a crypto provider that never answers, and repeats nothing it says', async () => {
    const s = await boot();
    await created(s, 'm-1');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      vi.spyOn(s.engine as any, 'getKeyedDigest').mockReturnValue(() => new Promise(() => {}));
      const removal = s.engine.delete('sys_account', { where: { provider_id: CORP }, multi: true, context: { isSystem: true } } as never);
      await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
      await vi.advanceTimersByTimeAsync(DIGEST_TIME_LIMIT_MS);
      await removal;
    } finally {
      vi.useRealTimers();
    }
    expect(await binding(s.knex, 'm-1')).toBeUndefined();
    const said = () => warnings.splice(0).filter((w) => /could not be recorded/.test(w));
    expect(said()).toEqual([expect.stringContaining('did not answer in time')]);

    vi.mocked((s.engine as any).getKeyedDigest).mockReturnValue(async (plain: string) => { throw new TypeError(`no digest of ${plain}`); });
    await s.engine.insert('sys_account', { id: 'again', user_id: s.admin.id, provider_id: CORP, account_id: 'secret-id' } as never, { context: { isSystem: true } } as never);
    await s.engine.delete('sys_account', { where: { id: 'again' }, multi: true, context: { isSystem: true } } as never);
    expect(warnings.join()).not.toContain('secret-id');
    expect(said()).toEqual([expect.stringContaining('could not make a digest (TypeError)')]);
  });

  it('no marker of a removal or a drop has a name a visitor could send', async () => {
    const s = await boot();
    await created(s, 'm-1');
    const digest = vi.spyOn(s.engine as any, 'getKeyedDigest').mockReturnValue(undefined);
    await s.engine.delete('sys_account', { where: { provider_id: CORP }, multi: true, context: { isSystem: true } } as never);
    digest.mockRestore();
    const named = async () => (await s.knex('sys_verification').select('identifier')).map((r: any) => String(r.identifier)).filter((i: string) => /^directory-(id|list)/.test(i));
    const random = /:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
    expect(await named()).toEqual([expect.stringMatching(random)]);
    await s.door.dropRemovedIds({ providerId: CORP, which: 'unreadable', by: { kind: 'administrator', userId: s.admin.id } });
    const left = await named();
    expect(left).toEqual([expect.stringMatching(random)]);
    expect(left[0]).toMatch(/^directory-list-owed:/);
    await s.knex('sys_verification').delete();
    await s.door.confirmList({ providerId: CORP, listOwed: null, by: { kind: 'administrator', userId: s.admin.id } });
    await created(s, 'm-2');
    const all = (await s.knex('sys_verification').select('identifier')).map((r: any) => String(r.identifier)).filter((i: string) => i.startsWith('directory-'));
    expect(all.map((i: string) => i.split(':')[0]).sort()).toEqual(['directory-door-turn', 'directory-door-write']);
    for (const identifier of all) expect(identifier).toMatch(random);
  });

  it('for want of its audit row neither, which is written once the removal is committed', async () => {
    const s = await boot();
    for (const id of ['m-1', 'm-2']) await created(s, id);
    vi.spyOn(s.engine as any, 'getKeyedDigest').mockReturnValue(undefined);
    const order: string[] = [];
    const insert = s.engine.insert.bind(s.engine);
    vi.spyOn(s.engine, 'insert').mockImplementation(async (object: string, ...rest: any[]) => {
      if (object === 'sys_audit_log' && String(rest[0]?.metadata).includes('removed_id_unreadable')) {
        order.push('audit');
        throw new Error('read-only');
      }
      return (insert as any)(object, ...rest);
    });
    const remove = (id: string, then: () => void) => s.engine.transaction(async () => {
      await s.engine.delete('sys_account', { where: { provider_id: CORP, account_id: id }, multi: true, context: { isSystem: true } } as never);
      then();
    }, undefined, { require: true });
    await expect(remove('m-1', () => { throw new Error('undo'); })).rejects.toThrow('undo');
    expect(order).toEqual([]);
    await remove('m-2', () => order.push('removed'));
    expect(order).toEqual(['removed', 'audit']);
    expect(await binding(s.knex, 'm-2')).toBeUndefined();
  });

  it('the operator\'s reset, in a process that reads no sign-in configuration', async () => {
    const s = await boot();
    const email = 'member@acme.example.test';
    const member = await signUp(s.manager, s.knex, email);
    await bind(s, member.id, 'by-operator');
    s.engine.unregisterHooksByPackage('test.removed-ids');
    expect(await setOperatorPassword(s.engine as never, { email, password: 'another-long-password' })).toMatchObject({ outcome: 'set', signInAccountsUnlinked: 1 });
    await expectRefused(s.door.createPerson(person('by-operator')), 'remembered');
    expect(await s.door.createPerson(person('m-3'))).toMatchObject({ ok: true, created: true });
    // Its hook stood for the reset alone.
    await s.engine.delete('sys_account', { where: { provider_id: CORP, account_id: 'm-3' }, multi: true, context: { isSystem: true } } as never);
    expect((await s.door.removedIds(CORP, ['by-operator', 'm-3']) as any).removed.size).toBe(1);
  });

  it('a person\'s own password reset', async () => {
    const s = await boot();
    const sent: any[] = [];
    s.manager.setEmailService({ sendTemplate: async (mail: unknown) => (sent.push(mail), { status: 'sent' }) } as never);
    const email = 'member@acme.example.test';
    const member = await signUp(s.manager, s.knex, email);
    await bind(s, member.id, 'by-own-reset');
    expect((await post(s.manager, 'request-password-reset', { email, redirectTo: `${ORIGIN}/reset` })).status).toBe(200);
    await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0));
    const reset = await post(s.manager, 'reset-password', { token: String(sent[0].data.token), newPassword: 'An0ther-Str0ng-Pass!' });
    expect(reset.status, await reset.clone().text()).toBe(200);
    expect(await binding(s.knex, 'by-own-reset')).toBeUndefined();
    expect(await removed(s, 'by-own-reset')).toBe(1);
  });

  it('a sign-in by an id nobody is bound to still creates no one', async () => {
    const s = await boot();
    const before = await counts(s.knex);
    expect((await signIn(s, 'stranger')).location.searchParams.get('error')).toBe('signup_disabled');
    expect(await counts(s.knex)).toEqual(before);
  });
});

describe('two acts at once', () => {
  it('each begins by holding the one row of this door, before it reads anything else', async () => {
    const s = await boot();
    await created(s, 'm-1');
    const reads: unknown[] = [];
    const find = s.engine.find.bind(s.engine);
    const transaction = s.engine.transaction.bind(s.engine);
    vi.spyOn(s.engine, 'transaction').mockImplementation(((work: any, ...rest: any[]) => (transaction as any)(async (...args: any[]) => {
      const before = reads.length;
      const spy = vi.spyOn(s.engine, 'find').mockImplementation((async (object: string, query: any, options: any) => {
        if (reads.length === before) reads.push([object, query.where, options?.lockRows]);
        return (find as any)(object, query, options);
      }) as never);
      try { return await work(...args); } finally { spy.mockRestore(); }
    }, ...rest)) as never);
    const admin: DirectoryActor = { kind: 'administrator', userId: s.admin.id };
    expect(await s.door.hold(target('m-1'))).toMatchObject({ ok: true });
    expect(await s.door.noticeGiven(target('m-1'))).toMatchObject({ ok: true });
    expect(await s.door.disable({ ...target('m-1'), kind: 'left' })).toMatchObject({ ok: true });
    expect(await s.door.restore(target('m-1'))).toMatchObject({ ok: true });
    expect(await s.door.releaseId(target('m-1', admin))).toMatchObject({ ok: true });
    expect(await s.door.createPerson(person('m-2'))).toMatchObject({ ok: true });
    expect(reads).toEqual(Array(6).fill(['sys_verification', { id: 'directory-door-turn' }, true]));
  });
});

describe('a hold (rule 10)', () => {
  it('signs nobody in and stops nothing else; a return ends it', async () => {
    const s = await boot();
    const userId = await created(s, 'm-1');
    const session = (await signIn(s, 'm-1')).cookies;
    expect(await s.door.hold(target('m-1'))).toMatchObject({ ok: true, alreadyHeld: false });
    pass(HOUR);
    expect(await s.door.hold(target('m-1'))).toMatchObject({ ok: true, alreadyHeld: true, heldAt: new Date(Date.now() - HOUR) });

    const refused = await signIn(s, 'm-1');
    expect(refused.location.searchParams.get('error')).toBe(SIGN_IN_METHOD_HELD);
    expect(refused.location.searchParams.get('error_description')).toMatch(/administrator/);
    expect(await s.knex('sys_session').where({ user_id: userId })).toHaveLength(1);
    const me = await s.manager.handleRequest(new Request(`${ORIGIN}/api/v1/auth/get-session`, { headers: { cookie: session.join('; '), origin: ORIGIN } }));
    expect(((await me.json()) as any).user.id).toBe(userId);
    expect(banned(await userRow(s.knex, userId))).toBe(false);

    expect(await s.door.restore(target('m-1'))).toEqual({ ok: true, holdEnded: true, disableLifted: false });
    expect((await signIn(s, 'm-1')).location.href).toBe(AFTER);
  });

  it('is refused where no platform administrator keeps another way in; a held one is none', async () => {
    const s = await boot();
    const userId = await created(s, 'm-1');
    // The administrator's only way in is this provider.
    await s.knex('sys_account').where({ user_id: s.admin.id }).update({ provider_id: CORP, account_id: 'admin-id' });
    await expectRefused(s.door.hold(target('m-1')), 'no_other_way_in');
    await expectRefused(s.door.hold(target('admin-id')), 'no_other_way_in');
    await expectRefused(s.door.disable({ ...target('m-1'), kind: 'left' }), 'no_other_way_in');
    expect(banned(await userRow(s.knex, userId))).toBe(false);
    expect((await binding(s.knex, 'm-1')).held_at).toBeNull();
  });

  it('counts an administrator\'s other link of a provider as no way in while one of them is held', async () => {
    const s = await boot();
    await created(s, 'm-1');
    await s.knex('sys_account').where({ user_id: s.admin.id }).update({ provider_id: 'other-im', account_id: 'a', held_at: new Date().toISOString() });
    await s.engine.insert('sys_account', { id: 'b', user_id: s.admin.id, provider_id: 'other-im', account_id: 'b' } as never, { context: { isSystem: true } } as never);
    await expectRefused(s.door.hold(target('m-1')), 'no_other_way_in');
  });

  it('closes the person\'s other link of that provider too, so that one is no way in either', async () => {
    const s = await boot();
    const userId = await created(s, 'm-1');
    for (const [id, provider] of [['again', CORP], ['gh', 'github']] as const) {
      await s.engine.insert('sys_account', { id, user_id: userId, provider_id: provider, account_id: id } as never, { context: { isSystem: true } } as never);
    }
    await s.door.hold(target('m-1'));
    expect((await signIn(s, 'again')).location.searchParams.get('error')).toBe('SIGN_IN_METHOD_HELD');
    expect(await adminUnlink(s, userId, 'gh')).toMatchObject({ status: 409 });
    await s.door.restore(target('m-1'));
    expect(await adminUnlink(s, userId, 'gh')).toMatchObject({ status: 200 });
  });

  it('a hold, a disable and a restore need one unit of work; a notice needs a hold', async () => {
    const s = await boot();
    await created(s, 'm-1');
    await expectRefused(s.door.noticeGiven(target('m-1') as never), 'not_held');
    const unit = vi.spyOn(s.engine as any, 'canRequireTransaction').mockReturnValue(false);
    await expectRefused(s.door.hold(target('m-1')), 'no_unit_of_work');
    await expectRefused(s.door.disable({ ...target('m-1'), kind: 'left' }), 'no_unit_of_work');
    expect((await binding(s.knex, 'm-1')).held_at).toBeNull();
    unit.mockRestore();
    await s.door.hold(target('m-1'));
    vi.spyOn(s.engine as any, 'canRequireTransaction').mockReturnValue(false);
    await expectRefused(s.door.restore(target('m-1')), 'no_unit_of_work');
  });

  it('is no way in for an unlink, nor for the guard of the last administrator', async () => {
    const s = await boot();
    const userId = await created(s, 'm-1');
    await s.engine.insert('sys_account', { id: 'acc-2', user_id: userId, provider_id: 'github', account_id: 'gh-1' } as never, { context: { isSystem: true } } as never);
    await s.door.hold(target('m-1'));
    const answer = await runAdminUnlinkAccount(
      { getAuthContext: () => s.manager.getAuthContext() as never, getDataEngine: () => s.engine, getAuditSink: () => undefined, getMessaging: () => undefined, providerDisplayName: (p) => p },
      { id: s.admin.id } as never,
      new Request(ORIGIN, { method: 'POST', body: JSON.stringify({ userId, accountId: 'acc-2' }) }),
    );
    expect(answer).toMatchObject({ status: 409, body: { error: { details: { reason: 'last_sign_in_method' } } } });
    const own = await post(s.manager, 'unlink-account', { accountId: 'acc-2' }, (await signInByRow(s, userId)));
    expect(own.status).toBe(400);
    expect(await s.knex('sys_account').where({ id: 'acc-2' })).toHaveLength(1);

    const second = await signUp(s.manager, s.knex, SECOND_ADMIN_EMAIL);
    await s.knex('sys_account').where({ user_id: second.id }).update({ held_at: new Date().toISOString() });
    await expect(ban(s, s.admin.id)).rejects.toThrow();
  });

  it('started by an administrator, or made theirs, is not the sync\'s to end; nobody ends their own', async () => {
    const s = await boot();
    await created(s, 'm-1');
    await s.door.hold(target('m-1'));
    const admin: DirectoryActor = { kind: 'administrator', userId: s.admin.id };
    expect(await s.door.hold(target('m-1', admin))).toMatchObject({ ok: true, alreadyHeld: true });
    await expectRefused(s.door.restore(target('m-1')), 'held_by_administrator');
    expect(await s.door.restore(target('m-1', admin))).toMatchObject({ ok: true, holdEnded: true });
    expect((await audits(s.knex)).filter((a: any) => a.actor === s.admin.id).map((a: any) => a.metadata.event))
      .toEqual(['user.directory_held', 'user.directory_restored']);

    await s.engine.insert('sys_account', { id: 'adm', user_id: s.admin.id, provider_id: CORP, account_id: 'admin-id' } as never, { context: { isSystem: true } } as never);
    await expectRefused(s.door.hold(target('admin-id', admin)), 'own_binding');
    expect(await s.door.hold(target('admin-id'))).toMatchObject({ ok: true });
    await expectRefused(s.door.restore(target('admin-id', admin)), 'own_binding');
    await expectRefused(s.door.restore(target('admin-id')), 'platform_administrator');
  });
});

describe('a disable (rule 10)', () => {
  it('decided by an administrator over a hold the sync placed is not the sync\'s to lift', async () => {
    const s = await boot();
    const leaver = await signUp(s.manager, s.knex, 'leaver@acme.example.test');
    await s.engine.insert('sys_account', { id: 'b1', user_id: leaver.id, provider_id: CORP, account_id: 'm-1' } as never, { context: { isSystem: true } } as never);
    const admin: DirectoryActor = { kind: 'administrator', userId: s.admin.id };
    await s.door.hold(target('m-1'));
    expect(await s.door.disable({ ...target('m-1', admin), kind: 'left' })).toMatchObject({ ok: true });
    await expectRefused(s.door.restore(target('m-1')), 'held_by_administrator');
    expect(banned(await userRow(s.knex, leaver.id))).toBe(true);
    expect(await s.door.restore(target('m-1', admin))).toMatchObject({ ok: true, disableLifted: true });
  });

  it('for "left": bans under the sync\'s cause, holds, ends the sessions, keeps the password; a return restores', async () => {
    const s = await boot();
    const leaver = await signUp(s.manager, s.knex, 'leaver@acme.example.test');
    await s.engine.insert('sys_account', { id: 'b1', user_id: leaver.id, provider_id: CORP, account_id: 'm-1' } as never, { context: { isSystem: true } } as never);
    const started = Date.now();
    expect(await s.door.disable({ ...target('m-1'), kind: 'left' })).toMatchObject({ ok: true, ended: { complete: true } });
    const row = await userRow(s.knex, leaver.id);
    expect(row).toMatchObject({ ban_cause: 'directory_sync_disabled', ban_reason: null, ban_expires: null });
    expect(banned(row)).toBe(true);
    expect(at((await binding(s.knex, 'm-1')).held_at)).toBe(started);
    expect(await s.knex('sys_session').where({ user_id: leaver.id })).toHaveLength(0);
    expect((await post(s.manager, 'sign-in/email', { email: 'leaver@acme.example.test', password: PASSWORD })).status).toBe(403);
    const [audit] = (await audits(s.knex)).filter((a: any) => a.metadata.event === 'user.directory_disabled');
    expect(audit).toMatchObject({ actor: ACTS_AS, user_id: null, metadata: { answer: 'left' } });

    pass(30 * DAY);
    expect(await s.door.restore(target('m-1'))).toEqual({ ok: true, holdEnded: true, disableLifted: true });
    const back = await userRow(s.knex, leaver.id);
    expect(banned(back)).toBe(false);
    // The door's own restore leaves no mark of a lift.
    expect(back).toMatchObject({ ban_ended_at: null, ban_lifted_at: null, directory_disable_lifted_at: null });
    expect((await post(s.manager, 'sign-in/email', { email: 'leaver@acme.example.test', password: PASSWORD })).status).toBe(200);
  });

  it('after 30 days a platform administrator restores', async () => {
    const s = await boot();
    await created(s, 'm-1');
    await s.door.disable({ ...target('m-1'), kind: 'disabled' });
    pass(30 * DAY + 1);
    await expectRefused(s.door.restore(target('m-1')), 'return_expired');
    expect(await s.door.restore(target('m-1', { kind: 'administrator', userId: s.admin.id }))).toMatchObject({ ok: true, disableLifted: true });
  });

  it('for "not found": only after a day of hold', async () => {
    const s = await boot();
    await created(s, 'm-1');
    const gone = { ...target('m-1'), kind: 'not_found' as const };
    await expectRefused(s.door.disable(gone), 'held_too_short');
    await s.door.hold(target('m-1'));
    pass(DAY - 1);
    await expectRefused(s.door.disable(gone), 'held_too_short');
    await expectRefused(s.door.disable({ ...target('m-1'), kind: 'anything' as never }), 'held_too_short');
    pass(1);
    expect(await s.door.disable(gone)).toMatchObject({ ok: true });
  });

  it('never of a platform administrator, the last local password, or anyone whose passwords cannot be read', async () => {
    const s = await boot();
    const second = await signUp(s.manager, s.knex, SECOND_ADMIN_EMAIL);
    await s.engine.insert('sys_account', { id: 'b2', user_id: second.id, provider_id: CORP, account_id: 'second' } as never, { context: { isSystem: true } } as never);
    const left = (id: string) => ({ ...target(id), kind: 'left' as const });
    await expectRefused(s.door.disable(left('second')), 'platform_administrator');
    await expectRefused(s.door.disable({ ...left('second'), by: { kind: 'administrator', userId: s.admin.id } }), 'platform_administrator');

    const last = await signUp(s.manager, s.knex, 'last@acme.example.test');
    await s.engine.insert('sys_account', { id: 'b3', user_id: last.id, provider_id: CORP, account_id: 'last' } as never, { context: { isSystem: true } } as never);
    // The administrators keep another way in, and no password.
    await s.knex('sys_account').whereIn('user_id', [s.admin.id, second.id]).where({ provider_id: 'credential' }).update({ provider_id: 'github' });
    await expectRefused(s.door.disable(left('last')), 'last_local_password');

    const find = s.engine.find.bind(s.engine);
    vi.spyOn(s.engine, 'find').mockImplementation((async (object: string, query: any, ...rest: any[]) => {
      if (object === 'sys_account' && query?.where?.provider_id === 'credential') throw new Error('unreachable');
      return (find as any)(object, query, ...rest);
    }) as never);
    await expectRefused(s.door.disable(left('last')), 'unreadable');
    expect(banned(await userRow(s.knex, last.id))).toBe(false);
  });

  it('never over a ban in force, and never of someone who holds no binding', async () => {
    const s = await boot();
    const userId = await created(s, 'm-1');
    await ban(s, userId, new Date(Date.now() + DAY));
    await expectRefused(s.door.disable({ ...target('m-1'), kind: 'left' }), 'ban_in_force');
    await expectRefused(s.door.disable({ ...target('nobody'), kind: 'left' }), 'not_bound');
    expect((await userRow(s.knex, userId)).ban_reason).toBe('by hand');
    // A hold of a banned person goes through, and the sync lifts no ban of someone else's.
    await s.door.hold(target('m-1'));
    expect(await s.door.restore(target('m-1'))).toEqual({ ok: true, holdEnded: true, disableLifted: false });
    expect(banned(await userRow(s.knex, userId))).toBe(true);
  });

  it('after an administrator\'s ban ran out: "left" disables, "not found" waits for a notice and a day', async () => {
    const s = await boot();
    const userId = await created(s, 'm-1');
    await s.door.hold(target('m-1'));
    const held = Date.now();
    pass(HOUR);
    await ban(s, userId, new Date(Date.now() + 2 * DAY));
    expect(await s.door.noticeGiven(target('m-1'))).toEqual({ ok: true, kept: false });
    pass(3 * DAY);
    const gone = { ...target('m-1'), kind: 'not_found' as const };
    await expectRefused(s.door.disable(gone), 'notice_due');
    // The next sign-in clears the row, which leaves it as an unban does; the record still tells.
    await unban(s, userId);
    const row = await userRow(s.knex, userId);
    expect(row.ban_ended_at).not.toBeNull();
    expect(row.ban_lifted_at).toBeNull();
    await expectRefused(s.door.disable(gone), 'notice_due');
    expect(await s.door.noticeGiven(target('m-1'))).toEqual({ ok: true, kept: true });
    pass(DAY - 1);
    await expectRefused(s.door.disable(gone), 'notice_due');
    pass(1);
    expect(await s.door.disable(gone)).toMatchObject({ ok: true });
    // The ban stood during the hold, so the 30 days of a return run from the hold.
    const [seen] = (await boundPeople(s)).filter((p) => p.userId === userId);
    expect(seen).toMatchObject({ disabledBySync: true, banInForce: true, hold: { automaticReturnUntil: new Date(held + 30 * DAY) } });
  });

  it('not by the sync after an administrator lifted a ban by hand; an administrator still may', async () => {
    const s = await boot();
    const userId = await created(s, 'm-1');
    await s.door.hold(target('m-1'));
    pass(HOUR);
    await ban(s, userId);
    pass(HOUR);
    await unban(s, userId);
    pass(2 * DAY);
    const left = { ...target('m-1'), kind: 'left' as const };
    await expectRefused(s.door.disable(left), 'ban_lifted_by_hand');
    expect((await boundPeople(s))[0]).toMatchObject({ hold: { banLiftedByHand: true } });
    expect(await s.door.disable({ ...left, by: { kind: 'administrator', userId: s.admin.id } })).toMatchObject({ ok: true });
  });

  it('reads a lift by hand at every door that lifts one, of a ban that ran out too', async () => {
    const s = await boot();
    const userId = await created(s, 'm-1');
    await s.door.hold(target('m-1'));
    // The vendor's own `/admin/*` gate reads the role column.
    await s.knex('sys_user').where({ id: s.admin.id }).update({ role: 'admin' });
    const asAdmin = (path: string, body: unknown) => post(s.manager, path, body, s.admin.cookies);
    for (const lift of [
      () => asAdmin('admin/update-user', { userId, data: { banned: false } }),
      () => asAdmin('admin/unban-user', { userId }),
    ]) {
      await ban(s, userId, new Date(Date.now() + HOUR));
      expect((await userRow(s.knex, userId)).ban_lifted_at).toBeNull();
      pass(2 * HOUR);
      const answer = await lift();
      expect(answer.status, await answer.clone().text()).toBe(200);
      expect(at((await userRow(s.knex, userId)).ban_lifted_at)).toBe(Date.now());
      await expectRefused(s.door.disable({ ...target('m-1'), kind: 'left' }), 'ban_lifted_by_hand');
    }
  });

  it('a mark from before the hold says nothing about it', async () => {
    const s = await boot();
    const userId = await created(s, 'm-1');
    await ban(s, userId);
    await unban(s, userId);
    pass(HOUR);
    await s.door.hold(target('m-1'));
    pass(DAY);
    expect(await s.door.disable({ ...target('m-1'), kind: 'not_found' })).toMatchObject({ ok: true });
  });

  it('after an administrator lifted the sync\'s own disable: "not found" needs a new notice and a day', async () => {
    const s = await boot();
    const userId = await created(s, 'm-1');
    await s.door.hold(target('m-1'));
    await s.door.noticeGiven(target('m-1'));
    pass(DAY);
    const gone = { ...target('m-1'), kind: 'not_found' as const };
    expect(await s.door.disable(gone)).toMatchObject({ ok: true });
    pass(HOUR);
    await unban(s, userId);
    expect((await boundPeople(s))[0]).toMatchObject({ banInForce: false, hold: { banLiftedByHand: false, disableLiftedAt: new Date() } });
    await expectRefused(s.door.disable(gone), 'notice_due');
    pass(HOUR);
    await s.door.noticeGiven(target('m-1'));
    pass(DAY);
    expect(await s.door.disable(gone)).toMatchObject({ ok: true });
  });

  it('a ban an administrator placed over the sync\'s own is theirs: a return does not lift it', async () => {
    const s = await boot();
    const userId = await created(s, 'm-1');
    await s.door.disable({ ...target('m-1'), kind: 'left' });
    await ban(s, userId);
    expect(await s.door.restore(target('m-1'))).toEqual({ ok: true, holdEnded: true, disableLifted: false });
    expect(await userRow(s.knex, userId)).toMatchObject({ ban_reason: 'by hand', ban_cause: null });
    // Nor one that carries the sync's cause and somebody's reason.
    await s.knex('sys_user').where({ id: userId }).update({ ban_cause: 'directory_sync_disabled' });
    expect(await s.door.restore(target('m-1'))).toMatchObject({ disableLifted: false });
    expect(banned(await userRow(s.knex, userId))).toBe(true);
  });

  it('a ban lands whole or not at all: a failed ban leaves no hold', async () => {
    const s = await boot();
    const userId = await created(s, 'm-1');
    (s.engine as any).registerHook('beforeUpdate', async () => { throw new Error('store full'); }, { object: 'sys_user', packageId: 'test.fail' });
    await expect(s.door.disable({ ...target('m-1'), kind: 'left' })).rejects.toThrow('store full');
    expect((await binding(s.knex, 'm-1')).held_at).toBeNull();
    expect(banned(await userRow(s.knex, userId))).toBe(false);
  });
});

describe('an id that is someone else\'s now (rule 10)', () => {
  it('an administrator releases it: the old account loses the binding and its keys, the id is free', async () => {
    const s = await boot();
    const userId = await created(s, 'm-1');
    await signIn(s, 'm-1');
    await expectRefused(s.door.releaseId(target('m-1')), 'not_an_administrator');
    expect(await s.door.releaseId(target('m-1', { kind: 'administrator', userId: s.admin.id }))).toMatchObject({ ok: true });
    expect(await binding(s.knex, 'm-1')).toBeUndefined();
    expect(await s.knex('sys_session').where({ user_id: userId, revoked_at: null })).toHaveLength(0);
    const next = await s.door.createPerson(person('m-1', 'Someone New'));
    expect(next).toMatchObject({ ok: true, created: true });
    expect((next as any).userId).not.toBe(userId);
  });
});

describe('the door\'s own ceiling (rule 10)', () => {
  it('counts what nobody decided, in an hour, and never a hold of a banned person', async () => {
    const s = await boot();
    const { createDirectoryDoor } = await import('../directory-door.js');
    const m = s.manager as any;
    const door = createDirectoryDoor({
      getDataEngine: () => s.engine, getAuthContext: () => s.manager.getAuthContext(), config: () => m.config, audience: () => ({ posture: 'invite_only' }) as never,
      isScimWired: () => false, isSsoEnabled: () => false, isSsoDomainVerificationEnabled: () => false, getAuditSink: () => undefined, undecidedWriteCeiling: 3,
    });
    expect((await door.createPerson(person('m-1'))).ok).toBe(true);
    expect((await door.createPerson(person('m-2'))).ok).toBe(true);
    expect((await door.hold(target('m-1'))).ok).toBe(true);
    await expectRefused(door.createPerson(person('m-3')), 'ceiling');
    await expectRefused(door.disable({ ...target('m-1'), kind: 'left' }), 'ceiling');
    const admin: DirectoryActor = { kind: 'administrator', userId: s.admin.id };
    expect((await door.createPerson({ ...person('m-3'), by: admin })).ok).toBe(true);
    await ban(s, (await binding(s.knex, 'm-2')).user_id);
    expect((await door.hold(target('m-2'))).ok).toBe(true);
    pass(HOUR + 1);
    expect((await door.createPerson(person('m-4'))).ok).toBe(true);
  });
});
