// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A ban with no expiry is in force until it is lifted.
 *
 * Every door is driven for real: a real `AuthManager` (admin plugin on) over a
 * real `ObjectQL` engine (better-sqlite3, this plugin's own manifest), behind
 * `AuthPlugin.registerAuthRoutes` mounted on a Hono app, so the ban is written
 * by the doors a platform administrator calls: the `/admin/ban-user` mount, and
 * the general user update (`/admin/update-user`), which writes the same ban
 * fields and holds the same rule. The doors read:
 *
 *  - the API key, judged by the key-admission seam (`resolveApiKeyAdmission`);
 *  - password sign-in (`/sign-in/email`), the vendor's `BANNED_USER`;
 *  - an in-process session minted for the person (`mintPrincipalSession`).
 *
 * The directory's deactivation is pinned beside the SCIM faces it shares
 * (`scim-deactivation-reconcile-user.test.ts`, face (d)).
 */

import { describe, it, expect, afterAll, afterEach, vi } from 'vitest';
import { Hono } from 'hono';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { hashApiKey, resolveApiKeyAdmission } from '@objectstack/core';
import { AuthManager } from './auth-manager.js';
import { AuthPlugin } from './auth-plugin.js';
import { authIdentityObjects } from './manifest.js';
import { inviteForAudienceGate } from './audience-gate-test-support';
import { memoizeScrypt } from './__tests__/scrypt-memo.testkit';
import { sqliteEnginePool } from './__tests__/sqlite-engine-pool.testkit';
// better-auth's first module load is paid here, at module load, not inside the
// first case (AGENTS.md, Build & Test: clocked windows measure behaviour).
import 'better-auth';
import 'better-auth/api';
import 'better-auth/plugins';
// The SSO discovery egress guard the source loads with a dynamic import, paid
// here too, during collection (check-test-source-alias, "The source reach").
import '@objectstack/core/egress';

const ORIGIN = 'http://localhost:3000';
const BASE = '/api/v1/auth';
const SECRET = 'test-secret-at-least-32-chars-long-ban-no-expiry';
const ADMIN_EMAIL = 'ban-no-expiry-admin@example.com';
const EMAIL = 'ban-no-expiry-person@example.com';
const PASSWORD = 'F1rst!Password-BanNoExpiry';
const SYS = { context: { isSystem: true } } as never;
/** The fixture's timed ban, in seconds, and the clock step the fixture takes after it. */
const TIMED_BAN_SECONDS = 60;
const PAST_EXPIRY_MS = (TIMED_BAN_SECONDS + 60) * 1000;

/**
 * The columns of `sys_audit_log` the administrator's ledger row writes
 * (`writeAdminAudit`): the fixture the plugin-auth harness carries, as
 * plugin-audit, the object's owner, is not a dependency of this package.
 */
const sysAuditLog = {
  name: 'sys_audit_log',
  label: 'Audit Log',
  systemFields: { tenant: false },
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    action: { name: 'action', type: 'text' as const },
    user_id: { name: 'user_id', type: 'text' as const },
    actor: { name: 'actor', type: 'text' as const },
    object_name: { name: 'object_name', type: 'text' as const },
    record_id: { name: 'record_id', type: 'text' as const },
    metadata: { name: 'metadata', type: 'textarea' as const },
  },
};

const engines = sqliteEnginePool(async () => {
  const engine = new ObjectQL();
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of [...authIdentityObjects, sysAuditLog]) {
    engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  }
  await engine.syncSchemas();
  return { engine, driver };
});
afterEach(engines.release);
afterAll(engines.destroy);

const scrypt = memoizeScrypt();
afterAll(scrypt.restore);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const mockCtx = () =>
  ({
    registerService: vi.fn(),
    getService: vi.fn((name: string) => (name === 'manifest' ? { register: vi.fn() } : undefined)),
    getServices: vi.fn(() => new Map()),
    hook: vi.fn(),
    trigger: vi.fn(),
    logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    getKernel: vi.fn(),
  }) as any;

/** Status and the error code, in either envelope the auth doors answer with. */
async function answer(res: Response): Promise<{ status: number; code?: string }> {
  const body = (await res.clone().json().catch(() => null)) as { code?: unknown; error?: { code?: unknown } } | null;
  const code = body?.error?.code ?? body?.code;
  return { status: res.status, ...(typeof code === 'string' ? { code } : {}) };
}

/**
 * Move the wall clock `ms` ahead — the vendor's session hook and the key seam
 * both judge an expiry against `Date.now()`. Timers stay real and the clock
 * keeps running; the `afterEach` above puts the real one back.
 */
function passTime(ms: number): void {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(Date.now() + ms);
}

/**
 * One deployment: an administrator (the first account) and the person under
 * test (signed up through an invitation), both holding a password, the person
 * holding an API key. The fixture writes a timed ban of the person through the
 * mount and steps the clock past it; the key admits.
 */
async function bannedPersonDeployment() {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  const engine = await engines.take();
  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: ORIGIN,
    dataEngine: engine as never,
    plugins: { admin: true },
  } as never);
  manager.setEmailService({ sendTemplate: async () => ({ status: 'sent' }) } as never);

  const app = new Hono();
  const ctx = mockCtx();
  const plugin = new AuthPlugin({ secret: SECRET });
  await plugin.init(ctx);
  (plugin as any).authManager = manager;
  (plugin as any).registerAuthRoutes({ getRawApp: () => app, getPort: () => 0 }, ctx);

  const fire = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(`${ORIGIN}${BASE}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
      body: JSON.stringify(body),
    });

  const signUp = async (email: string, invited: boolean) => {
    const invitationId = invited ? await inviteForAudienceGate(engine, email) : undefined;
    const res = await fire('/sign-up/email', { email, password: PASSWORD, name: email, ...(invitationId ? { invitationId } : {}) });
    expect(res.status, `sign-up ${email}: ${await res.clone().text()}`).toBe(200);
  };
  await signUp(ADMIN_EMAIL, false);
  await signUp(EMAIL, true);
  const idOf = async (email: string) =>
    String(((await engine.find('sys_user', { where: { email }, limit: 1 }, SYS)) as Array<{ id: string }>)[0].id);
  await engine.update('sys_user', { id: await idOf(ADMIN_EMAIL), role: 'admin' }, SYS);
  const userId = await idOf(EMAIL);

  const signIn = async (email: string) => {
    const res = await fire('/sign-in/email', { email, password: PASSWORD });
    return { ...(await answer(res)), bearer: res.headers.get('set-auth-token') ?? undefined };
  };
  const admin = await signIn(ADMIN_EMAIL);
  expect(admin.bearer, 'the administrator signs in on the bearer lane').toBeTruthy();

  /** `POST /admin/ban-user` by the administrator, through the route mount. */
  const ban = async (banExpiresIn?: number) => {
    const res = await fire(
      '/admin/ban-user',
      { userId, banReason: 'Policy violation', ...(banExpiresIn !== undefined ? { banExpiresIn } : {}) },
      { authorization: `Bearer ${admin.bearer}` },
    );
    expect(res.status, `ban: ${await res.clone().text()}`).toBe(200);
  };

  /** `POST /admin/update-user` by the administrator, through the route mount. */
  const updateUser = async (data: Record<string, unknown>) => {
    const res = await fire('/admin/update-user', { userId, data }, { authorization: `Bearer ${admin.bearer}` });
    expect(res.status, `update-user: ${await res.clone().text()}`).toBe(200);
  };

  /** Mint a key the way `POST /api/v1/keys` writes the row (system context, hash only); answers the raw key. */
  const raw = `osk_ban_no_expiry_${'x'.repeat(24)}`;
  await engine.insert(
    'sys_api_key',
    { id: 'key_ban_no_expiry', name: 'ban-no-expiry', key: hashApiKey(raw), prefix: raw.slice(0, 12), user_id: userId, revoked: false },
    SYS,
  );
  /** The key door's verdict: `admitted`, or the refusal's reason. */
  const keyDoor = async (): Promise<string> => {
    const admission = await resolveApiKeyAdmission(engine, { 'x-api-key': raw }, Date.now(), undefined, undefined, undefined);
    if (admission.outcome === 'refused') return `refused:${admission.reason}`;
    if (admission.outcome === 'lifecycle') return admission.refusal.code;
    return admission.outcome;
  };
  const row = async () =>
    (await engine.findOne('sys_user', { where: { id: userId }, fields: ['id', 'banned', 'ban_expires'] }, SYS)) as {
      banned?: unknown;
      ban_expires?: unknown;
    } | null;

  // A timed ban through the mount, then a clock step past it.
  await ban(TIMED_BAN_SECONDS);
  expect(await keyDoor()).toBe('refused:owner_banned');
  passTime(PAST_EXPIRY_MS);
  expect(await keyDoor(), 'CONTROL: the key admits after the clock step').toBe('admitted');

  /** Stamp a platform cause on the person's row, as the platform's own ban writers record one. */
  const stampCause = async (cause: string) => {
    await engine.update('sys_user', { id: userId, ban_cause: cause }, SYS);
    expect(await causeOf(), 'CONTROL: the cause is stored before the write under test').toBe(cause);
  };
  /** The stored `ban_cause`, `null` when it carries none. */
  const causeOf = async () =>
    ((await engine.findOne('sys_user', { where: { id: userId }, fields: ['id', 'ban_cause'] }, SYS)) as {
      ban_cause?: unknown;
    } | null)?.ban_cause ?? null;

  return { manager, userId, ban, updateUser, keyDoor, row, signIn, stampCause, causeOf };
}

describe('a ban with no expiry is in force until it is lifted', () => {
  it('the ban is written with no expiry', async () => {
    const s = await bannedPersonDeployment();
    await s.ban();
    const row = await s.row();
    expect(row?.banned === true || row?.banned === 1).toBe(true);
    expect(row?.ban_expires ?? null).toBeNull();
  }, 60_000);

  it('the person\'s API key is refused on the owner\'s ban', async () => {
    const s = await bannedPersonDeployment();
    await s.ban();
    expect(await s.keyDoor()).toBe('refused:owner_banned');
  }, 60_000);

  it('password sign-in is refused as BANNED_USER, and the ban stays on the row', async () => {
    const s = await bannedPersonDeployment();
    await s.ban();
    const refused = await s.signIn(EMAIL);
    expect({ status: refused.status, code: refused.code }).toEqual({ status: 403, code: 'BANNED_USER' });
    expect(refused.bearer).toBeUndefined();
    const row = await s.row();
    expect(row?.banned === true || row?.banned === 1, 'no door lifted it').toBe(true);
  }, 60_000);

  it('no session is minted for the person', async () => {
    const s = await bannedPersonDeployment();
    await s.ban();
    const refusal = await s.manager
      .mintPrincipalSession({ userId: s.userId, principalKind: 'human' } as never, { ttlSeconds: 60 })
      .then(() => undefined, (e: { code?: string; status?: number }) => ({ code: e?.code, status: e?.status }));
    expect(refusal).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
  }, 60_000);

  it('CONTROL: a ban that names an expiry still lapses when it passes', async () => {
    const s = await bannedPersonDeployment();
    await s.ban(TIMED_BAN_SECONDS);
    expect(await s.keyDoor()).toBe('refused:owner_banned');
    passTime(PAST_EXPIRY_MS);
    expect(await s.keyDoor()).toBe('admitted');
  }, 60_000);
});

describe('a ban the administrator\'s user update writes is in force for exactly the expiry it names', () => {
  it('a ban that names no expiry is written with none, and the API key is refused', async () => {
    const s = await bannedPersonDeployment();
    await s.updateUser({ banned: true, banReason: 'Policy violation' });
    const row = await s.row();
    expect(row?.banned === true || row?.banned === 1).toBe(true);
    expect(row?.ban_expires ?? null).toBeNull();
    expect(await s.keyDoor()).toBe('refused:owner_banned');
  }, 60_000);

  it('password sign-in is refused as BANNED_USER, and the ban stays on the row', async () => {
    const s = await bannedPersonDeployment();
    await s.updateUser({ banned: true });
    const refused = await s.signIn(EMAIL);
    expect({ status: refused.status, code: refused.code }).toEqual({ status: 403, code: 'BANNED_USER' });
    expect(refused.bearer).toBeUndefined();
    const row = await s.row();
    expect(row?.banned === true || row?.banned === 1, 'no door lifted it').toBe(true);
  }, 60_000);

  it('a timed ban made one with no expiry stays in force past the old expiry', async () => {
    const s = await bannedPersonDeployment();
    await s.ban(TIMED_BAN_SECONDS);
    await s.updateUser({ banned: true });
    passTime(PAST_EXPIRY_MS);
    expect(await s.keyDoor()).toBe('refused:owner_banned');
  }, 60_000);

  it('CONTROL: a ban that names an expiry still lapses when it passes', async () => {
    const s = await bannedPersonDeployment();
    await s.updateUser({ banned: true, banExpires: new Date(Date.now() + TIMED_BAN_SECONDS * 1000).toISOString() });
    expect(await s.keyDoor()).toBe('refused:owner_banned');
    passTime(PAST_EXPIRY_MS);
    expect(await s.keyDoor()).toBe('admitted');
  }, 60_000);

  it('CONTROL: an update that names no ban field leaves a running ban\'s expiry as it was', async () => {
    const s = await bannedPersonDeployment();
    await s.ban(TIMED_BAN_SECONDS);
    await s.updateUser({ name: 'Renamed' });
    expect(await s.keyDoor()).toBe('refused:owner_banned');
    passTime(PAST_EXPIRY_MS);
    expect(await s.keyDoor()).toBe('admitted');
  }, 60_000);
});

describe('a cause never outlives the ban it was written with, on every writer of the ban state', () => {
  it('the administrator\'s user update that lifts the ban clears the cause', async () => {
    const s = await bannedPersonDeployment();
    await s.updateUser({ banned: true });
    await s.stampCause('scim_deactivated');
    await s.updateUser({ banned: false });
    expect(await s.causeOf()).toBeNull();
  }, 60_000);

  it('the administrator\'s user update that writes a ban clears the cause an earlier ban recorded', async () => {
    const s = await bannedPersonDeployment();
    await s.stampCause('scim_deactivated');
    await s.updateUser({ banned: true });
    expect(await s.causeOf()).toBeNull();
  }, 60_000);

  it('the administrator\'s user update that writes only a reason clears the cause', async () => {
    const s = await bannedPersonDeployment();
    await s.updateUser({ banned: true });
    await s.stampCause('scim_deactivated');
    await s.updateUser({ banReason: 'Policy violation' });
    expect(await s.causeOf()).toBeNull();
  }, 60_000);

  it('the vendor\'s lift of an expired ban at sign-in clears the cause', async () => {
    const s = await bannedPersonDeployment();
    await s.stampCause('scim_deactivated');
    const admitted = await s.signIn(EMAIL);
    expect(admitted.status, 'the expired ban is lifted as the session is admitted').toBe(200);
    expect(await s.causeOf()).toBeNull();
  }, 60_000);

  it('CONTROL: an update that names no ban-state column keeps the cause', async () => {
    const s = await bannedPersonDeployment();
    await s.updateUser({ banned: true });
    await s.stampCause('scim_deactivated');
    await s.updateUser({ name: 'Renamed' });
    expect(await s.causeOf()).toBe('scim_deactivated');
  }, 60_000);
});
