// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A completed password reset ends the account's other sessions
 * (`password-reset-ends-sessions.ts`).
 *
 * Driven end to end through `AuthManager.handleRequest` over a real `ObjectQL`
 * engine (better-sqlite3, this plugin's own manifest): sign in, request a
 * reset, complete it with the token the reset mail carries, then present the
 * session that was signed in before.
 *
 * Pinned:
 *  - the session signed in before a completed reset is refused afterwards
 *    (401 `UNAUTHENTICATED`, the declared answer for no session), and a fresh
 *    sign-in with the new password is served (the control: the account works);
 *  - the same through the phone OTP reset (`plugins.phoneNumber` with an SMS
 *    service): the session signed in before a reset completed with the texted
 *    code is refused afterwards, and a fresh sign-in is served;
 *  - a reset that does not complete (a token that does not match) ends nothing;
 *  - with no configuration at all, the auth instance asks better-auth to end
 *    sessions on every reset door;
 *  - the retired `revokeSessionsOnPasswordReset` is refused at any value, with
 *    the spec tombstone's prescription, at construction and on a
 *    configuration patch, where the standing configuration keeps ruling; an
 *    absent key passes;
 *  - a session a password reset ends leaves a revocation trail: on each reset
 *    door every session the account held is still a `sys_session` row
 *    afterwards, stamped `revoked_at` and `revoke_reason: password_reset`, and
 *    it still answers 401; the control, an administrator's forced reset over
 *    the same engine, stamps `admin_password_reset` instead;
 *  - a password-state write names the person who caused it: the forced
 *    reset's `must_change_password` set names the administrator (and the
 *    administrator at the keyboard of an impersonation session), the user's
 *    own `/change-password` clear names the user, both still as the system;
 *    the stamp is never credited to another session's holder, and the
 *    sign-in stamp and the emailed-link reset are unchanged;
 *  - every door that ends an account's sessions ends all of them, however many
 *    rows the account holds, with the tokens applications hold from them, and
 *    answers an error when it could not;
 *  - [#33203] on a cloud-managed environment both reset doors and both
 *    request doors refuse every request with the managed 409, a platform
 *    administrator included: no credential is created, a password held does
 *    not move and still signs in, and no link or code is sent.
 */

// Pays the first load of the egress module at collection, not inside a clocked test.
import '@objectstack/core/egress';
import { describe, it, expect, afterAll, afterEach, beforeEach, vi } from 'vitest';
import { Hono } from 'hono';
import { ObjectQL } from '@objectstack/objectql';
import { PENDING_SSO_MESSAGES, PENDING_SSO_SOURCE } from './pending-sso-marker';
import { SqlDriver } from '@objectstack/driver-sql';
import { AuthManager } from './auth-manager.js';
import { AuthPlugin } from './auth-plugin.js';
import { runAdminSetUserPassword, type AdminUserEndpointDeps } from './admin-user-endpoints.js';
import { authIdentityObjects } from './manifest.js';
import { REVOKE_SESSIONS_ON_PASSWORD_RESET_RETIRED } from '@objectstack/spec/system';
import { assertPasswordResetEndsSessions } from './password-reset-ends-sessions.js';
import { runAttributedToUser } from './auth-actor-attribution.js';
import { SSO_ONLY_REFUSAL_MESSAGES, SSO_ONLY_RESET_UNREADABLE_MESSAGE } from './sso-only-local-password.js';
import { CLOUD_MANAGED_REFUSAL_MESSAGES } from './cloud-managed.js';
import { resetCloudManagedForTesting } from '@objectstack/core';
import { memoizeScrypt } from './__tests__/scrypt-memo.testkit';
import { sqliteEnginePool } from './__tests__/sqlite-engine-pool.testkit';
// better-auth's first module load is paid here, at module load, not inside the
// first case (AGENTS.md, Build & Test: clocked windows measure behaviour).
import 'better-auth';
import 'better-auth/api';
import 'better-auth/plugins';

const BASE = 'http://localhost:3000';
const AUTH = `${BASE}/api/v1/auth`;
const SECRET = 'test-secret-at-least-32-chars-long-reset-ends-sessions';
const EMAIL = 'reset-ends-sessions@example.com';
const FIRST = 'F1rst!Password-For-Reset';
const SECOND = 'S3cond!Password-After-Reset';
const SYS = { context: { isSystem: true } } as never;
/** The retired configuration key, spelled once. */
const RETIRED = 'revokeSessionsOnPasswordReset';

const engines = sqliteEnginePool(async () => {
  const engine = new ObjectQL();
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of authIdentityObjects) {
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
  vi.restoreAllMocks();
});

const post = (manager: AuthManager, path: string, body: unknown, headers: Record<string, string> = {}) =>
  manager.handleRequest(
    new Request(`${AUTH}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin: BASE, ...headers },
      body: JSON.stringify(body),
    }),
  );

const getSession = (manager: AuthManager, cookie: string) =>
  manager.handleRequest(new Request(`${AUTH}/get-session`, { method: 'GET', headers: { origin: BASE, cookie } }));

const cookieFrom = (response: Response): string =>
  (response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie') ?? ''])
    .map((c) => c.split(';')[0])
    .filter(Boolean)
    .join('; ');

/** Status and the ADR-0112 envelope's code. */
async function answer(res: Response): Promise<{ status: number; code?: string; email?: string }> {
  const body = (await res.clone().json().catch(() => null)) as
    | { error?: { code?: unknown }; user?: { email?: unknown } }
    | null;
  return {
    status: res.status,
    ...(typeof body?.error?.code === 'string' ? { code: body.error.code } : {}),
    ...(typeof body?.user?.email === 'string' ? { email: body.user.email } : {}),
  };
}

interface Account {
  engine: ObjectQL;
  manager: AuthManager;
  /** The session signed in before any reset. */
  earlier: string;
  sent: Array<{ template: string; data: Record<string, unknown> }>;
}

async function signedInAccount(config: Record<string, unknown> = {}): Promise<Account> {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const engine = await engines.take();
  const manager = new AuthManager({ secret: SECRET, baseUrl: BASE, dataEngine: engine as never, ...config } as never);
  const sent: Account['sent'] = [];
  manager.setEmailService({
    sendTemplate: async (input: any) => {
      sent.push(input);
      return { status: 'sent' };
    },
  } as never);
  const signedUp = await post(manager, '/sign-up/email', { email: EMAIL, password: FIRST, name: 'Reset' });
  expect(signedUp.status, await signedUp.clone().text()).toBe(200);
  const signedIn = await post(manager, '/sign-in/email', { email: EMAIL, password: FIRST });
  expect(signedIn.status, await signedIn.clone().text()).toBe(200);
  const earlier = cookieFrom(signedIn);
  // Non-vacuity: the earlier session is served before any reset.
  expect(await answer(await getSession(manager, earlier))).toEqual({ status: 200, email: EMAIL });
  return { engine, manager, earlier, sent };
}

/** The token the reset mail carries, read the way its recipient reads it. */
async function requestResetToken(a: Account): Promise<string> {
  const requested = await post(a.manager, '/request-password-reset', { email: EMAIL, redirectTo: `${BASE}/reset` });
  expect(requested.status, await requested.clone().text()).toBe(200);
  await vi.waitFor(() => expect(a.sent.some((m) => m.template === 'auth.password_reset')).toBe(true));
  return String(a.sent.find((m) => m.template === 'auth.password_reset')!.data.token);
}

describe("a completed password reset ends the account's other sessions", () => {
  it('the session signed in before the reset is refused afterwards; a fresh sign-in with the new password is served', async () => {
    const a = await signedInAccount();
    const token = await requestResetToken(a);

    const reset = await post(a.manager, '/reset-password', { token, newPassword: SECOND });
    expect(reset.status, await reset.clone().text()).toBe(200);

    expect(await answer(await getSession(a.manager, a.earlier))).toEqual({ status: 401, code: 'UNAUTHENTICATED' });

    // The control: the account itself works, with the password just set.
    const fresh = await post(a.manager, '/sign-in/email', { email: EMAIL, password: SECOND });
    expect(fresh.status, await fresh.clone().text()).toBe(200);
    expect(await answer(await getSession(a.manager, cookieFrom(fresh)))).toEqual({ status: 200, email: EMAIL });
  }, 60_000);

  it('a reset that does not complete ends nothing', async () => {
    const a = await signedInAccount();
    await requestResetToken(a);

    const refused = await post(a.manager, '/reset-password', { token: 'not-the-issued-token', newPassword: SECOND });
    expect(refused.status).toBe(400);

    expect(await answer(await getSession(a.manager, a.earlier))).toEqual({ status: 200, email: EMAIL });
  }, 60_000);

  it('asks better-auth to end sessions on every reset door, with no configuration', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const engine = await engines.take();
    const manager = new AuthManager({ secret: SECRET, baseUrl: BASE, dataEngine: engine as never } as never);
    const auth = (await manager.getAuthInstance()) as unknown as {
      options: { emailAndPassword?: { revokeSessionsOnPasswordReset?: unknown } };
    };
    expect(auth.options.emailAndPassword?.revokeSessionsOnPasswordReset).toBe(true);
  });
});

describe("a completed phone OTP reset ends the account's other sessions", () => {
  const PHONE = '+15550142';

  it('the session signed in before the reset is refused afterwards; a fresh sign-in with the new password is served', async () => {
    const a = await signedInAccount({ plugins: { phoneNumber: true } });
    const texts: Array<{ to: string; templateParams?: { code?: string } }> = [];
    a.manager.setSmsService({
      async send(input: { to: string; templateParams?: { code?: string } }) {
        texts.push(input);
        return { id: `sms${texts.length}`, status: 'sent' };
      },
      isConfigured: () => true,
    } as never);
    const [user] = (await a.engine.find('sys_user', { where: { email: EMAIL }, limit: 1 }, SYS)) as Array<{ id: string }>;
    await a.engine.update('sys_user', { id: user.id, phone_number: PHONE, phone_number_verified: true }, SYS);

    const requested = await post(a.manager, '/phone-number/request-password-reset', { phoneNumber: PHONE });
    expect(requested.status, await requested.clone().text()).toBe(200);
    await vi.waitFor(() => expect(texts.map((t) => t.to)).toEqual([PHONE]));
    const otp = String(texts[0].templateParams?.code ?? '');
    expect(otp, 'the reset text carries its code').not.toBe('');

    const reset = await post(a.manager, '/phone-number/reset-password', { phoneNumber: PHONE, otp, newPassword: SECOND });
    expect(reset.status, await reset.clone().text()).toBe(200);

    expect(await answer(await getSession(a.manager, a.earlier))).toEqual({ status: 401, code: 'UNAUTHENTICATED' });

    // The control: the account itself works, with the password just set.
    const fresh = await post(a.manager, '/sign-in/email', { email: EMAIL, password: SECOND });
    expect(fresh.status, await fresh.clone().text()).toBe(200);
    expect(await answer(await getSession(a.manager, cookieFrom(fresh)))).toEqual({ status: 200, email: EMAIL });
  }, 60_000);
});

describe('a session a password reset ends leaves a revocation trail', () => {
  type SessionRow = { id: string; expires_at?: unknown; revoked_at?: unknown; revoke_reason?: unknown };

  /** The account's `sys_session` rows, read off the table the way an auditor reads them. */
  async function sessionRowsOf(engine: ObjectQL): Promise<SessionRow[]> {
    const [user] = (await engine.find('sys_user', { where: { email: EMAIL }, limit: 1 }, SYS)) as Array<{ id: string }>;
    return (await engine.find('sys_session', { where: { user_id: user.id } }, SYS)) as SessionRow[];
  }

  /** The sessions the account holds before the reset: at least one, none of them ended. */
  async function liveSessionsBefore(a: Account): Promise<SessionRow[]> {
    const before = await sessionRowsOf(a.engine);
    expect(before.length).toBeGreaterThan(0);
    expect(before.map((row) => row.revoked_at ?? null)).toEqual(before.map(() => null));
    return before;
  }

  /**
   * Every session in `before` is still a row, stamped with when and why it
   * ended, and the session signed in before the reset is refused.
   */
  async function expectTrail(a: Account, before: SessionRow[], reason: string, startedAt: number): Promise<void> {
    const after = new Map((await sessionRowsOf(a.engine)).map((row) => [row.id, row]));
    for (const { id } of before) {
      const row = after.get(id);
      expect({ id, kept: row !== undefined }).toEqual({ id, kept: true });
      expect(row!.revoke_reason).toBe(reason);
      const revokedAt = new Date(row!.revoked_at as string).getTime();
      expect(Number.isFinite(revokedAt)).toBe(true);
      // Whole-second storage may round the stamp down, never ahead of now.
      expect(revokedAt).toBeGreaterThanOrEqual(startedAt - 1000);
      expect(revokedAt).toBeLessThanOrEqual(Date.now());
      expect(new Date(row!.expires_at as string).getTime()).toBeLessThan(Date.now());
    }
    expect(await answer(await getSession(a.manager, a.earlier))).toEqual({ status: 401, code: 'UNAUTHENTICATED' });
  }

  it('the emailed-link reset (/reset-password) stamps every earlier session password_reset, and the session still answers 401', async () => {
    const a = await signedInAccount();
    const token = await requestResetToken(a);
    const before = await liveSessionsBefore(a);
    const startedAt = Date.now();

    const reset = await post(a.manager, '/reset-password', { token, newPassword: SECOND });
    expect(reset.status, await reset.clone().text()).toBe(200);

    await expectTrail(a, before, 'password_reset', startedAt);
  }, 60_000);

  it('the phone OTP reset (/phone-number/reset-password) stamps every earlier session password_reset, and the session still answers 401', async () => {
    const PHONE = '+15550143';
    const a = await signedInAccount({ plugins: { phoneNumber: true } });
    const texts: Array<{ to: string; templateParams?: { code?: string } }> = [];
    a.manager.setSmsService({
      async send(input: { to: string; templateParams?: { code?: string } }) {
        texts.push(input);
        return { id: `sms${texts.length}`, status: 'sent' };
      },
      isConfigured: () => true,
    } as never);
    const [user] = (await a.engine.find('sys_user', { where: { email: EMAIL }, limit: 1 }, SYS)) as Array<{ id: string }>;
    await a.engine.update('sys_user', { id: user.id, phone_number: PHONE, phone_number_verified: true }, SYS);
    const requested = await post(a.manager, '/phone-number/request-password-reset', { phoneNumber: PHONE });
    expect(requested.status, await requested.clone().text()).toBe(200);
    await vi.waitFor(() => expect(texts.map((t) => t.to)).toEqual([PHONE]));
    const otp = String(texts[0].templateParams?.code ?? '');
    expect(otp, 'the reset text carries its code').not.toBe('');
    const before = await liveSessionsBefore(a);
    const startedAt = Date.now();

    const reset = await post(a.manager, '/phone-number/reset-password', { phoneNumber: PHONE, otp, newPassword: SECOND });
    expect(reset.status, await reset.clone().text()).toBe(200);

    await expectTrail(a, before, 'password_reset', startedAt);
  }, 60_000);

  it("the control: an administrator's forced reset still stamps admin_password_reset, so the value says who ended the session", async () => {
    const a = await signedInAccount();
    const before = await liveSessionsBefore(a);
    const [user] = (await a.engine.find('sys_user', { where: { email: EMAIL }, limit: 1 }, SYS)) as Array<{ id: string }>;
    const m = a.manager;
    const quiet = { warn() {}, info() {}, error() {}, debug() {} };
    // The deps `auth-plugin.ts` hands the forced-reset door, built from the same manager.
    const deps = {
      getAuthApi: () => m.getApi(),
      getAuthContext: () => m.getAuthContext(),
      getDataEngine: () => m.getDataEngine(),
      assertPasswordComplexity: (pw: string) => m.checkPasswordComplexity(pw),
      noteMustChangePasswordIssued: () => m.noteMustChangePasswordIssued(),
      phoneNumberEnabled: () => m.isPhoneNumberEnabled(),
      getMembershipPolicy: () => m.getMembershipPolicy(),
      logger: quiet,
    } as unknown as AdminUserEndpointDeps;
    const startedAt = Date.now();

    const forced = await runAdminSetUserPassword(
      deps,
      new Request(`${AUTH}/admin/set-user-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', origin: BASE },
        body: JSON.stringify({ userId: user.id, newPassword: SECOND }),
      }),
      { id: 'admin-control', email: 'admin-control@example.com' },
    );
    expect(forced.status, JSON.stringify(forced.body)).toBe(200);

    await expectTrail(a, before, 'admin_password_reset', startedAt);
  }, 60_000);
});

describe('the retired revokeSessionsOnPasswordReset is refused at any value, never silently ignored', () => {
  // The manager takes its configuration unparsed, so the spec tombstone never
  // sees a host's object: this guard answers it with the tombstone's own text.
  const PRESCRIPTION =
    /^\[auth\] `emailAndPassword\.revokeSessionsOnPasswordReset` was removed in @objectstack\/spec 18 \(ADR-0049 enforce-or-remove\) — .*Delete the key; nothing replaces it\.$/s;

  it('the refusal is the spec tombstone\'s prescription, word for word', () => {
    expect(() => assertPasswordResetEndsSessions({ revokeSessionsOnPasswordReset: true })).toThrow(
      `[auth] ${REVOKE_SESSIONS_ON_PASSWORD_RESET_RETIRED}`,
    );
  });

  for (const value of [false, true, 'false', 0, null]) {
    it(`is refused at construction: ${JSON.stringify(value)}`, () => {
      expect(
        () =>
          new AuthManager({
            secret: SECRET,
            baseUrl: BASE,
            emailAndPassword: { enabled: true, revokeSessionsOnPasswordReset: value },
          } as never),
      ).toThrow(PRESCRIPTION);
    });
  }

  for (const value of [false, true]) {
    it(`is refused on a configuration patch, and the standing configuration keeps ruling: ${value}`, () => {
      const manager = new AuthManager({ secret: SECRET, baseUrl: BASE, emailAndPassword: { enabled: true, minPasswordLength: 10 } } as never);
      expect(() =>
        manager.applyConfigPatch({ emailAndPassword: { revokeSessionsOnPasswordReset: value, minPasswordLength: 20 } } as never),
      ).toThrow(PRESCRIPTION);
      const standing = (manager as unknown as { config: { emailAndPassword?: Record<string, unknown> } }).config.emailAndPassword;
      expect(standing?.minPasswordLength).toBe(10);
      expect(standing && RETIRED in standing).toBe(false);
    });
  }

  it('CONTROL: an absent key, an undefined one and no block at all pass, and the manager is built', () => {
    expect(() => assertPasswordResetEndsSessions({})).not.toThrow();
    expect(() => assertPasswordResetEndsSessions({ [RETIRED]: undefined })).not.toThrow();
    expect(() => assertPasswordResetEndsSessions(undefined)).not.toThrow();
    expect(
      () => new AuthManager({ secret: SECRET, baseUrl: BASE, emailAndPassword: { enabled: true, minPasswordLength: 10 } } as never),
    ).not.toThrow();
  });
});

describe('a completed password reset clears the sign-in lockout (ADR-0069 D2)', () => {
  const THRESHOLD = 3;
  const WRONG = 'Wr0ng!Guess-Zebra-7731';

  /** The account's lockout columns, read off the table. */
  async function lockoutRow(engine: ObjectQL): Promise<{ failed_login_count?: unknown; locked_until?: unknown }> {
    const [row] = (await engine.find(
      'sys_user',
      { where: { email: EMAIL }, fields: ['failed_login_count', 'locked_until'], limit: 1 },
      SYS,
    )) as Array<{ failed_login_count?: unknown; locked_until?: unknown }>;
    return row;
  }

  const signIn = (a: Account, password: string) => post(a.manager, '/sign-in/email', { email: EMAIL, password });

  /** A signed-in account, then locked by wrong passwords through the real engine. */
  async function lockedAccount(config: Record<string, unknown> = {}): Promise<Account> {
    const a = await signedInAccount({ lockoutThreshold: THRESHOLD, ...config });
    for (let i = 0; i < THRESHOLD; i++) expect((await signIn(a, WRONG)).status).toBe(401);
    const row = await lockoutRow(a.engine);
    expect(Number(row.failed_login_count)).toBe(THRESHOLD);
    expect(new Date(row.locked_until as string).getTime()).toBeGreaterThan(Date.now());
    // Non-vacuity: the lock holds against the correct password.
    expect((await signIn(a, FIRST)).status).toBe(401);
    return a;
  }

  it('the emailed link: the counter and the lock are cleared, and the new password signs in at once', async () => {
    const a = await lockedAccount();
    const token = await requestResetToken(a);

    const reset = await post(a.manager, '/reset-password', { token, newPassword: SECOND });
    expect(reset.status, await reset.clone().text()).toBe(200);

    const row = await lockoutRow(a.engine);
    expect(Number(row.failed_login_count ?? 0)).toBe(0);
    expect(row.locked_until ?? null).toBeNull();
    const fresh = await signIn(a, SECOND);
    expect(fresh.status, await fresh.clone().text()).toBe(200);
  }, 60_000);

  it('the phone OTP reset clears it too', async () => {
    const PHONE = '+15550143';
    const a = await lockedAccount({ plugins: { phoneNumber: true } });
    const texts: Array<{ to: string; templateParams?: { code?: string } }> = [];
    a.manager.setSmsService({
      async send(input: { to: string; templateParams?: { code?: string } }) {
        texts.push(input);
        return { id: `sms${texts.length}`, status: 'sent' };
      },
      isConfigured: () => true,
    } as never);
    const [user] = (await a.engine.find('sys_user', { where: { email: EMAIL }, limit: 1 }, SYS)) as Array<{ id: string }>;
    await a.engine.update('sys_user', { id: user.id, phone_number: PHONE, phone_number_verified: true }, SYS);

    const requested = await post(a.manager, '/phone-number/request-password-reset', { phoneNumber: PHONE });
    expect(requested.status, await requested.clone().text()).toBe(200);
    await vi.waitFor(() => expect(texts.map((t) => t.to)).toEqual([PHONE]));
    const otp = String(texts[0].templateParams?.code ?? '');
    const reset = await post(a.manager, '/phone-number/reset-password', { phoneNumber: PHONE, otp, newPassword: SECOND });
    expect(reset.status, await reset.clone().text()).toBe(200);

    const row = await lockoutRow(a.engine);
    expect(Number(row.failed_login_count ?? 0)).toBe(0);
    expect(row.locked_until ?? null).toBeNull();
    expect((await signIn(a, SECOND)).status).toBe(200);
  }, 60_000);

  it('a reset that does not complete leaves the lock where it stands', async () => {
    const a = await lockedAccount();
    await requestResetToken(a);
    const before = await lockoutRow(a.engine);

    const refused = await post(a.manager, '/reset-password', { token: 'not-the-issued-token', newPassword: SECOND });
    expect(refused.status).toBe(400);

    const row = await lockoutRow(a.engine);
    expect(new Date(row.locked_until as string).getTime()).toBe(new Date(before.locked_until as string).getTime());
    expect((await signIn(a, FIRST)).status).toBe(401);
  }, 60_000);
});

describe('ADR-0069 D2: an account whose failed_login_count is NULL is counted and cleared through ObjectQL + SqlDriver', () => {
  const THRESHOLD = 3;
  const WRONG = 'Wr0ng!Guess-Zebra-7731';
  const signIn = (a: Account, password: string) => post(a.manager, '/sign-in/email', { email: EMAIL, password });

  /** The account's id and lockout columns, read off the table. */
  async function lockoutRow(engine: ObjectQL): Promise<{ id: string; failed_login_count?: unknown; locked_until?: unknown }> {
    const [row] = (await engine.find(
      'sys_user',
      { where: { email: EMAIL }, fields: ['id', 'failed_login_count', 'locked_until'], limit: 1 },
      SYS,
    )) as Array<{ id: string; failed_login_count?: unknown; locked_until?: unknown }>;
    return row;
  }

  /** A signed-in account whose counter column is then written NULL, read back NULL. */
  async function nullCounterAccount(): Promise<Account> {
    const a = await signedInAccount({ lockoutThreshold: THRESHOLD });
    const { id } = await lockoutRow(a.engine);
    await a.engine.update('sys_user', { id, failed_login_count: null, locked_until: null }, SYS);
    // Non-vacuity: the column really is NULL, so the compare-and-set compares against NULL.
    expect((await lockoutRow(a.engine)).failed_login_count).toBeNull();
    return a;
  }

  it('the correct password signs in, and the counter is cleared to 0', async () => {
    const a = await nullCounterAccount();
    const res = await signIn(a, FIRST);
    expect(res.status, await res.clone().text()).toBe(200);
    const row = await lockoutRow(a.engine);
    expect(Number(row.failed_login_count)).toBe(0);
    expect(row.locked_until ?? null).toBeNull();
  }, 60_000);

  it('a wrong password counts to 1, and the correct one still signs in after it', async () => {
    const a = await nullCounterAccount();
    expect((await signIn(a, WRONG)).status).toBe(401);
    const row = await lockoutRow(a.engine);
    expect(Number(row.failed_login_count)).toBe(1);
    expect(row.locked_until ?? null).toBeNull();
    const res = await signIn(a, FIRST);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(Number((await lockoutRow(a.engine)).failed_login_count)).toBe(0);
  }, 60_000);
});

describe('a password-state write names the person who caused it', () => {
  // The `sys_user` writes that set and clear `must_change_password` reach the
  // engine as the system (their authorization, unchanged) and name their
  // caller on the attribution seam (`auth-actor-attribution.ts`): the
  // execution context's `attributedUserId`, and `impersonatedBy` from an
  // impersonation session. plugin-audit's ledger writer turns that channel
  // into `sys_audit_log.user_id` and `actor` (its own `audit-writers.test.ts`
  // pins the `provenance.attributedUserId` read), the way the sign-in stamp
  // is already attributed. Observed on the raw engine, beneath every caller,
  // so the context is the one the audit writer's hooks are built from.
  const THIRD = 'Th1rd!Password-After-Change';
  const ADMIN = 'admin_password_state';

  interface UserWrite {
    patch: Record<string, unknown>;
    context: Record<string, unknown>;
  }

  /** Every `sys_user` update with the context it reached the engine with. Call-through. */
  function observeUserUpdates(engine: ObjectQL): UserWrite[] {
    const writes: UserWrite[] = [];
    const original = engine.update.bind(engine);
    vi.spyOn(engine, 'update').mockImplementation((async (object: string, data: Record<string, unknown>, options?: { context?: Record<string, unknown> }) => {
      if (object === 'sys_user') writes.push({ patch: { ...data }, context: { ...(options?.context ?? {}) } });
      return original(object as never, data as never, options as never);
    }) as never);
    return writes;
  }

  /** The one write that touched `field`. */
  const writeOf = (writes: UserWrite[], field: string): UserWrite => {
    const hits = writes.filter((w) => field in w.patch);
    expect(hits, JSON.stringify(writes.map((w) => Object.keys(w.patch)))).toHaveLength(1);
    return hits[0];
  };

  /** The authorization half and the attribution half of a write's context. */
  const credit = (w: UserWrite) => ({
    isSystem: w.context.isSystem,
    userId: w.context.userId ?? null,
    attributedUserId: w.context.attributedUserId ?? null,
    impersonatedBy: w.context.impersonatedBy ?? null,
  });

  async function userOf(a: Account): Promise<{ id: string; must_change_password: unknown }> {
    const [user] = (await a.engine.find('sys_user', { where: { email: EMAIL }, limit: 1 }, SYS)) as Array<{
      id: string;
      must_change_password: unknown;
    }>;
    return user;
  }

  /** An administrator's forced reset through the door `auth-plugin.ts` mounts, with the deps it hands it. */
  function forcedReset(a: Account, userId: string, actor: { id: string; email?: string; impersonatedBy?: string }) {
    const m = a.manager;
    const deps = {
      getAuthApi: () => m.getApi(),
      getAuthContext: () => m.getAuthContext(),
      getDataEngine: () => m.getDataEngine(),
      assertPasswordComplexity: (pw: string) => m.checkPasswordComplexity(pw),
      noteMustChangePasswordIssued: () => m.noteMustChangePasswordIssued(),
      phoneNumberEnabled: () => m.isPhoneNumberEnabled(),
      getMembershipPolicy: () => m.getMembershipPolicy(),
      logger: { warn() {}, info() {}, error() {}, debug() {} },
    } as unknown as AdminUserEndpointDeps;
    return runAdminSetUserPassword(
      deps,
      new Request(`${AUTH}/admin/set-user-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', origin: BASE },
        body: JSON.stringify({ userId, newPassword: SECOND }),
      }),
      actor as never,
    );
  }

  it("the administrator's forced reset: the must_change_password write names the administrator, and still runs as the system", async () => {
    const a = await signedInAccount();
    const user = await userOf(a);
    const writes = observeUserUpdates(a.engine);

    const forced = await forcedReset(a, user.id, { id: ADMIN, email: 'admin@example.com' });

    // CONTROL: the door's answer and the value it writes are unchanged.
    expect(forced.status, JSON.stringify(forced.body)).toBe(200);
    expect(forced.body.data?.mustChangePassword).toBe(true);
    const flag = writeOf(writes, 'must_change_password');
    expect(flag.patch).toEqual({ id: user.id, must_change_password: true });
    expect((await userOf(a)).must_change_password).toBeTruthy();
    // The authorization half is the system's, as before; the attribution half names the administrator.
    expect(flag.context).toMatchObject({ isSystem: true, positions: [], permissions: [] });
    expect(credit(flag)).toEqual({ isSystem: true, userId: null, attributedUserId: ADMIN, impersonatedBy: null });
  }, 60_000);

  it('from an impersonation session, the administrator at the keyboard rides beside the admitted actor', async () => {
    const a = await signedInAccount();
    const user = await userOf(a);
    const writes = observeUserUpdates(a.engine);

    const forced = await forcedReset(a, user.id, { id: ADMIN, impersonatedBy: 'admin_at_keyboard' });

    expect(forced.status, JSON.stringify(forced.body)).toBe(200);
    expect(credit(writeOf(writes, 'must_change_password'))).toEqual({
      isSystem: true,
      userId: null,
      attributedUserId: ADMIN,
      impersonatedBy: 'admin_at_keyboard',
    });
  }, 60_000);

  it("the user's own change-password: the clear names the user; the sign-in stamp before it is unchanged", async () => {
    const a = await signedInAccount();
    const user = await userOf(a);
    expect((await forcedReset(a, user.id, { id: ADMIN })).status).toBe(200);
    const writes = observeUserUpdates(a.engine);

    const signedIn = await post(a.manager, '/sign-in/email', { email: EMAIL, password: SECOND });
    expect(signedIn.status, await signedIn.clone().text()).toBe(200);
    // CONTROL: the sign-in stamp is the user's, as it already was.
    expect(credit(writeOf(writes, 'last_login_at'))).toEqual({
      isSystem: true,
      userId: null,
      attributedUserId: user.id,
      impersonatedBy: null,
    });

    const changed = await post(
      a.manager,
      '/change-password',
      { currentPassword: SECOND, newPassword: THIRD },
      { cookie: cookieFrom(signedIn) },
    );
    // CONTROL: the door's answer and the values it writes are unchanged.
    expect(changed.status, await changed.clone().text()).toBe(200);
    const clear = writeOf(writes, 'must_change_password');
    expect(Object.keys(clear.patch).sort()).toEqual(['id', 'must_change_password', 'password_changed_at']);
    expect(clear.patch).toMatchObject({ id: user.id, must_change_password: false });
    expect((await userOf(a)).must_change_password).toBeFalsy();
    expect(clear.context).toMatchObject({ isSystem: true, positions: [], permissions: [] });
    expect(credit(clear)).toEqual({ isSystem: true, userId: null, attributedUserId: user.id, impersonatedBy: null });
  }, 60_000);

  it("a stamp is credited only to the account's own holder: another session's holder, or none, leaves it the system's", async () => {
    const a = await signedInAccount();
    const user = await userOf(a);
    const stamp = (a.manager as never as { stampPasswordChangedAt(u: string): Promise<void> }).stampPasswordChangedAt.bind(a.manager);
    const writes = observeUserUpdates(a.engine);

    await runAttributedToUser('someone_else', () => stamp(user.id));
    await runAttributedToUser(user.id, () => stamp(user.id));
    expect(writes.map(credit)).toEqual([
      { isSystem: true, userId: null, attributedUserId: null, impersonatedBy: null },
      { isSystem: true, userId: null, attributedUserId: user.id, impersonatedBy: null },
    ]);

    // CONTROL: the emailed-link reset carries no session, so its stamp stays the system's.
    writes.length = 0;
    const token = await requestResetToken(a);
    const reset = await post(a.manager, '/reset-password', { token, newPassword: SECOND });
    expect(reset.status, await reset.clone().text()).toBe(200);
    expect(credit(writeOf(writes, 'must_change_password'))).toEqual({
      isSystem: true,
      userId: null,
      attributedUserId: null,
      impersonatedBy: null,
    });
  }, 60_000);
});

describe('SSO-only mode keeps IdP-provisioned users off local passwords at the reset doors', () => {
  const SSO_ONLY_ENV = 'OS_AUTH_SSO_ONLY';
  const PHONE = '+15550177';
  let savedSsoOnly: string | undefined;

  beforeEach(() => {
    savedSsoOnly = process.env[SSO_ONLY_ENV];
    delete process.env[SSO_ONLY_ENV];
  });
  afterEach(() => {
    if (savedSsoOnly === undefined) delete process.env[SSO_ONLY_ENV];
    else process.env[SSO_ONLY_ENV] = savedSsoOnly;
  });

  const ssoOnly = () => {
    process.env[SSO_ONLY_ENV] = 'true';
  };

  /**
   * The refusal a reset door answers. These doors are better-auth's own, so
   * the refusal leaves in the vendor's flat `{ code, message }` body, the shape
   * its other refusals on these doors (`INVALID_TOKEN`, `INVALID_OTP`) take.
   */
  async function expectSsoOnlyRefusal(res: Response): Promise<void> {
    const text = await res.clone().text();
    const body = JSON.parse(text) as { code?: unknown; message?: unknown };
    expect({ status: res.status, code: body.code, message: body.message }, text).toEqual({
      status: 409,
      code: 'RESOURCE_CONFLICT',
      message: SSO_ONLY_REFUSAL_MESSAGES.resetPassword,
    });
  }

  /** Status and code of a vendor answer, in its flat body. */
  async function vendorAnswer(res: Response): Promise<{ status: number; code?: unknown }> {
    const body = (await res.clone().json().catch(() => null)) as { code?: unknown } | null;
    return { status: res.status, code: body?.code };
  }

  /** Status, code and message of a reset door's fail-closed answer, in the vendor's flat body. */
  async function expectFailClosed(res: Response): Promise<void> {
    const text = await res.clone().text();
    const body = JSON.parse(text) as { code?: unknown; message?: unknown };
    expect({ status: res.status, code: body.code, message: body.message }, text).toEqual({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      message: SSO_ONLY_RESET_UNREADABLE_MESSAGE,
    });
  }

  /** Make every read of the reset records throw while `run` is in flight. */
  async function withVerificationReadsDown<T>(engine: ObjectQL, run: () => Promise<T>): Promise<T> {
    const down = (object: unknown) => object === 'sys_verification';
    const target = engine as unknown as Record<'find' | 'findOne', (object: string, ...rest: unknown[]) => Promise<unknown>>;
    const spies = (['find', 'findOne'] as const).map((method) => {
      const real = target[method].bind(engine);
      return vi.spyOn(target, method).mockImplementation(async (object: string, ...rest: unknown[]) => {
        if (down(object)) throw new Error('verification store down');
        return real(object, ...rest);
      });
    });
    try {
      return await run();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  }

  /** Who the reset doors judge a platform administrator: pinned per case, not inferred from staging. */
  const platformAdmin = (standing: boolean) =>
    vi
      .spyOn(AuthManager.prototype as unknown as { isPlatformAdminUserId(id: string): Promise<boolean> }, 'isPlatformAdminUserId')
      .mockResolvedValue(standing);

  async function userIdOf(engine: ObjectQL): Promise<string> {
    const [user] = (await engine.find('sys_user', { where: { email: EMAIL }, limit: 1 }, SYS)) as Array<{ id: string }>;
    return user.id;
  }

  async function credentialOf(engine: ObjectQL): Promise<{ id: string; password?: unknown } | undefined> {
    const rows = (await engine.find(
      'sys_account',
      { where: { user_id: await userIdOf(engine), provider_id: 'credential' } },
      SYS,
    )) as Array<{ id: string; password?: unknown }>;
    return rows[0];
  }

  /**
   * The staged account as the identity provider leaves one: `source`
   * stamped `idp_provisioned` and, unless it is a holder, no local credential.
   */
  async function provisionedByIdp(a: Account, opts: { holdsPassword?: boolean } = {}): Promise<void> {
    const id = await userIdOf(a.engine);
    await a.engine.update('sys_user', { id, source: 'idp_provisioned' }, SYS);
    if (!opts.holdsPassword) {
      const credential = await credentialOf(a.engine);
      await a.engine.delete('sys_account', { where: { id: credential!.id }, context: { isSystem: true } } as never);
      expect(await credentialOf(a.engine), 'fixture invariant: the managed user holds no credential').toBeUndefined();
    }
  }

  describe('the emailed reset link', () => {
    it('refuses an idp_provisioned user with 409 RESOURCE_CONFLICT and writes no credential', async () => {
      const a = await signedInAccount();
      await provisionedByIdp(a);
      platformAdmin(false);
      const token = await requestResetToken(a);
      ssoOnly();

      const reset = await post(a.manager, '/reset-password', { token, newPassword: SECOND });
      await expectSsoOnlyRefusal(reset);
      expect(await credentialOf(a.engine)).toBeUndefined();
    }, 60_000);

    it('an idp_provisioned user holding a password is refused too, and the password they hold still signs in', async () => {
      const a = await signedInAccount();
      await provisionedByIdp(a, { holdsPassword: true });
      platformAdmin(false);
      const token = await requestResetToken(a);
      ssoOnly();

      const reset = await post(a.manager, '/reset-password', { token, newPassword: SECOND });
      await expectSsoOnlyRefusal(reset);
      const signIn = await post(a.manager, '/sign-in/email', { email: EMAIL, password: FIRST });
      expect(signIn.status, await signIn.clone().text()).toBe(200);
    }, 60_000);

    it('admits an idp_provisioned platform administrator resetting their own break-glass password', async () => {
      const a = await signedInAccount();
      await provisionedByIdp(a);
      platformAdmin(true);
      const token = await requestResetToken(a);
      ssoOnly();

      const reset = await post(a.manager, '/reset-password', { token, newPassword: SECOND });
      expect(reset.status, await reset.clone().text()).toBe(200);
      expect(await credentialOf(a.engine)).toBeDefined();
    }, 60_000);

    it('answers an environment-native user as before', async () => {
      const a = await signedInAccount();
      platformAdmin(false);
      const token = await requestResetToken(a);
      ssoOnly();

      const reset = await post(a.manager, '/reset-password', { token, newPassword: SECOND });
      expect(reset.status, await reset.clone().text()).toBe(200);
    }, 60_000);

    it('a token that does not match answers exactly as it does with SSO-only mode off', async () => {
      const a = await signedInAccount();
      await provisionedByIdp(a);
      platformAdmin(false);
      await requestResetToken(a);

      const off = await vendorAnswer(await post(a.manager, '/reset-password', { token: 'not-the-issued-token', newPassword: SECOND }));
      ssoOnly();
      const on = await vendorAnswer(await post(a.manager, '/reset-password', { token: 'not-the-issued-token', newPassword: SECOND }));
      expect(off.status).toBe(400);
      expect(typeof off.code, 'the vendor names its refusal').toBe('string');
      expect(on).toEqual(off);
    }, 60_000);

    it('a reset record that cannot be read fails closed with 503 and writes no credential', async () => {
      const a = await signedInAccount();
      await provisionedByIdp(a);
      platformAdmin(false);
      const token = await requestResetToken(a);
      ssoOnly();

      const reset = await withVerificationReadsDown(a.engine, () =>
        post(a.manager, '/reset-password', { token, newPassword: SECOND }),
      );
      await expectFailClosed(reset);
      expect(await credentialOf(a.engine)).toBeUndefined();
    }, 60_000);

    it('CONTROL: SSO-only off, the idp_provisioned user resets as before', async () => {
      const a = await signedInAccount();
      await provisionedByIdp(a);
      platformAdmin(false);
      const token = await requestResetToken(a);

      const reset = await post(a.manager, '/reset-password', { token, newPassword: SECOND });
      expect(reset.status, await reset.clone().text()).toBe(200);
      expect(await credentialOf(a.engine)).toBeDefined();
    }, 60_000);
  });

  describe('the texted reset code', () => {
    /** A phone-reset account: the SMS service records each text; returns the code a fresh request sends. */
    async function phoneAccount(): Promise<{ a: Account; requestCode: () => Promise<string> }> {
      const a = await signedInAccount({ plugins: { phoneNumber: true } });
      const texts: Array<{ to: string; templateParams?: { code?: string } }> = [];
      a.manager.setSmsService({
        async send(input: { to: string; templateParams?: { code?: string } }) {
          texts.push(input);
          return { id: `sms${texts.length}`, status: 'sent' };
        },
        isConfigured: () => true,
      } as never);
      await a.engine.update('sys_user', { id: await userIdOf(a.engine), phone_number: PHONE, phone_number_verified: true }, SYS);
      const requestCode = async () => {
        const before = texts.length;
        const requested = await post(a.manager, '/phone-number/request-password-reset', { phoneNumber: PHONE });
        expect(requested.status, await requested.clone().text()).toBe(200);
        await vi.waitFor(() => expect(texts.length).toBe(before + 1));
        const code = String(texts[before].templateParams?.code ?? '');
        expect(code, 'the reset text carries its code').not.toBe('');
        return code;
      };
      return { a, requestCode };
    }

    it('refuses an idp_provisioned user presenting the right code with 409 and writes no credential', async () => {
      const { a, requestCode } = await phoneAccount();
      await provisionedByIdp(a);
      platformAdmin(false);
      const otp = await requestCode();
      ssoOnly();

      const reset = await post(a.manager, '/phone-number/reset-password', { phoneNumber: PHONE, otp, newPassword: SECOND });
      await expectSsoOnlyRefusal(reset);
      expect(await credentialOf(a.engine)).toBeUndefined();
    }, 60_000);

    it('a wrong code answers exactly as it does with SSO-only mode off', async () => {
      const { a, requestCode } = await phoneAccount();
      await provisionedByIdp(a);
      platformAdmin(false);
      const otp = await requestCode();
      const wrong = otp === '000000' ? '111111' : '000000';

      const off = await vendorAnswer(
        await post(a.manager, '/phone-number/reset-password', { phoneNumber: PHONE, otp: wrong, newPassword: SECOND }),
      );
      ssoOnly();
      const on = await vendorAnswer(
        await post(a.manager, '/phone-number/reset-password', { phoneNumber: PHONE, otp: wrong, newPassword: SECOND }),
      );
      expect(off.status).toBe(400);
      expect(typeof off.code, 'the vendor names its refusal').toBe('string');
      expect(on).toEqual(off);
      expect(await credentialOf(a.engine)).toBeUndefined();
    }, 60_000);

    it('admits an idp_provisioned platform administrator resetting their own break-glass password', async () => {
      const { a, requestCode } = await phoneAccount();
      await provisionedByIdp(a);
      platformAdmin(true);
      const otp = await requestCode();
      ssoOnly();

      const reset = await post(a.manager, '/phone-number/reset-password', { phoneNumber: PHONE, otp, newPassword: SECOND });
      expect(reset.status, await reset.clone().text()).toBe(200);
      expect(await credentialOf(a.engine)).toBeDefined();
    }, 60_000);

    it('a reset record that cannot be read fails closed with 503 and writes no credential', async () => {
      const { a, requestCode } = await phoneAccount();
      await provisionedByIdp(a);
      platformAdmin(false);
      const otp = await requestCode();
      ssoOnly();

      const reset = await withVerificationReadsDown(a.engine, () =>
        post(a.manager, '/phone-number/reset-password', { phoneNumber: PHONE, otp, newPassword: SECOND }),
      );
      await expectFailClosed(reset);
      expect(await credentialOf(a.engine)).toBeUndefined();
    }, 60_000);

    it('CONTROL: SSO-only off, the idp_provisioned user resets with the code as before', async () => {
      const { a, requestCode } = await phoneAccount();
      await provisionedByIdp(a);
      platformAdmin(false);
      const otp = await requestCode();

      const reset = await post(a.manager, '/phone-number/reset-password', { phoneNumber: PHONE, otp, newPassword: SECOND });
      expect(reset.status, await reset.clone().text()).toBe(200);
      expect(await credentialOf(a.engine)).toBeDefined();
    }, 60_000);
  });
});

describe('[#33203] a cloud-managed environment sets no local password at the reset doors', () => {
  const MANAGED_ENV = 'OS_CLOUD_MANAGED';
  const PHONE = '+15550188';
  let savedManaged: string | undefined;

  beforeEach(() => {
    savedManaged = process.env[MANAGED_ENV];
    delete process.env[MANAGED_ENV];
    resetCloudManagedForTesting();
  });
  afterEach(() => {
    if (savedManaged === undefined) delete process.env[MANAGED_ENV];
    else process.env[MANAGED_ENV] = savedManaged;
    resetCloudManagedForTesting();
  });

  /** Turned on after the account is staged and its reset is requested, as the cloud's containers set it. */
  const managed = () => {
    process.env[MANAGED_ENV] = '1';
    resetCloudManagedForTesting();
  };

  /** The managed refusal, in the vendor's flat `{ code, message }` body these doors answer in. */
  async function expectManagedRefusal(res: Response, door: 'resetPassword' | 'requestPasswordReset'): Promise<void> {
    const text = await res.clone().text();
    const body = JSON.parse(text) as { code?: unknown; message?: unknown };
    expect({ status: res.status, code: body.code, message: body.message }, text).toEqual({
      status: 409,
      code: 'RESOURCE_CONFLICT',
      message: CLOUD_MANAGED_REFUSAL_MESSAGES[door],
    });
  }

  async function credentialsOf(engine: ObjectQL): Promise<Array<{ id: string; password?: unknown }>> {
    const [user] = (await engine.find('sys_user', { where: { email: EMAIL }, limit: 1 }, SYS)) as Array<{ id: string }>;
    return (await engine.find('sys_account', { where: { user_id: user.id, provider_id: 'credential' } }, SYS)) as Array<{
      id: string;
      password?: unknown;
    }>;
  }

  it('the emailed link refuses a user with no local password and creates none', async () => {
    const a = await signedInAccount();
    const token = await requestResetToken(a);
    const [credential] = await credentialsOf(a.engine);
    await a.engine.delete('sys_account', { where: { id: credential.id }, context: { isSystem: true } } as never);
    expect(await credentialsOf(a.engine), 'fixture invariant: no local credential').toEqual([]);
    managed();

    await expectManagedRefusal(await post(a.manager, '/reset-password', { token, newPassword: SECOND }), 'resetPassword');
    expect(await credentialsOf(a.engine)).toEqual([]);
  }, 60_000);

  it('the emailed link refuses a platform administrator holding a password; the password held still signs in', async () => {
    const a = await signedInAccount();
    vi.spyOn(AuthManager.prototype as unknown as { isPlatformAdminUserId(id: string): Promise<boolean> }, 'isPlatformAdminUserId')
      .mockResolvedValue(true);
    const token = await requestResetToken(a);
    const [before] = await credentialsOf(a.engine);
    managed();

    await expectManagedRefusal(await post(a.manager, '/reset-password', { token, newPassword: SECOND }), 'resetPassword');
    expect((await credentialsOf(a.engine))[0]?.password).toBe(before.password);
    const signIn = await post(a.manager, '/sign-in/email', { email: EMAIL, password: FIRST });
    expect(signIn.status, await signIn.clone().text()).toBe(200);
  }, 60_000);

  it('every request is refused alike: a token that matches nothing gets the same answer, so nothing is told', async () => {
    const a = await signedInAccount();
    await requestResetToken(a);
    managed();

    await expectManagedRefusal(
      await post(a.manager, '/reset-password', { token: 'not-the-issued-token', newPassword: SECOND }),
      'resetPassword',
    );
  }, 60_000);

  it('the link request sends no mail', async () => {
    const a = await signedInAccount();
    managed();

    const requested = await post(a.manager, '/request-password-reset', { email: EMAIL, redirectTo: `${BASE}/reset` });
    await expectManagedRefusal(requested, 'requestPasswordReset');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(a.sent.filter((m) => m.template === 'auth.password_reset')).toEqual([]);
  }, 60_000);

  it('the texted code: the right code is refused and the password does not move; the code request sends no text', async () => {
    const a = await signedInAccount({ plugins: { phoneNumber: true } });
    const texts: Array<{ templateParams?: { code?: string } }> = [];
    a.manager.setSmsService({
      async send(input: { templateParams?: { code?: string } }) {
        texts.push(input);
        return { id: `sms${texts.length}`, status: 'sent' };
      },
      isConfigured: () => true,
    } as never);
    const [user] = (await a.engine.find('sys_user', { where: { email: EMAIL }, limit: 1 }, SYS)) as Array<{ id: string }>;
    await a.engine.update('sys_user', { id: user.id, phone_number: PHONE, phone_number_verified: true }, SYS);
    const requested = await post(a.manager, '/phone-number/request-password-reset', { phoneNumber: PHONE });
    expect(requested.status, await requested.clone().text()).toBe(200);
    await vi.waitFor(() => expect(texts.length).toBe(1));
    const otp = String(texts[0].templateParams?.code ?? '');
    expect(otp, 'the reset text carries its code').not.toBe('');
    const [before] = await credentialsOf(a.engine);
    managed();

    await expectManagedRefusal(
      await post(a.manager, '/phone-number/reset-password', { phoneNumber: PHONE, otp, newPassword: SECOND }),
      'resetPassword',
    );
    expect((await credentialsOf(a.engine))[0]?.password).toBe(before.password);

    await expectManagedRefusal(
      await post(a.manager, '/phone-number/request-password-reset', { phoneNumber: PHONE }),
      'requestPasswordReset',
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(texts.length).toBe(1);
  }, 60_000);

  it('no reset refusal sentence promises a local or break-glass password', () => {
    for (const door of ['resetPassword', 'requestPasswordReset'] as const) {
      expect(CLOUD_MANAGED_REFUSAL_MESSAGES[door]).not.toMatch(/break-glass/i);
    }
  });

  // CONTROL, unmanaged: both doors set the password with the same staging —
  // "a completed password reset ends the account's other sessions" and "a
  // completed phone OTP reset ..." above.
});

// ─────────────────────────────────────────────────────────────────────────────
// [#33181] A pending person gets no password at the reset doors
// ─────────────────────────────────────────────────────────────────────────────

describe('a pending, SSO-only person is refused at the reset doors', () => {
  const PHONE = '+15550181';

  async function userIdOf(engine: ObjectQL): Promise<string> {
    const [user] = (await engine.find('sys_user', { where: { email: EMAIL }, limit: 1 }, SYS)) as Array<{ id: string }>;
    return user.id;
  }

  async function credentialOf(engine: ObjectQL): Promise<{ id: string } | undefined> {
    const rows = (await engine.find(
      'sys_account',
      { where: { user_id: await userIdOf(engine), provider_id: 'credential' } },
      SYS,
    )) as Array<{ id: string }>;
    return rows[0];
  }

  /** The staged account as `admin/add-sso-user` leaves one: `idp_pending`, no local credential. */
  async function markedPending(a: Account): Promise<void> {
    const id = await userIdOf(a.engine);
    await a.engine.update('sys_user', { id, source: PENDING_SSO_SOURCE }, SYS);
    const credential = await credentialOf(a.engine);
    await a.engine.delete('sys_account', { where: { id: credential!.id }, context: { isSystem: true } } as never);
    expect(await credentialOf(a.engine), 'fixture invariant: the pending person holds no credential').toBeUndefined();
  }

  async function expectPendingRefusal(res: Response): Promise<void> {
    const text = await res.clone().text();
    const body = JSON.parse(text) as { code?: unknown; message?: unknown };
    expect({ status: res.status, code: body.code, message: body.message }, text).toEqual({
      status: 409,
      code: 'RESOURCE_CONFLICT',
      message: PENDING_SSO_MESSAGES.resetPassword,
    });
  }

  it('the emailed reset link refuses a pending person with 409 and writes no credential', async () => {
    const a = await signedInAccount();
    const token = await requestResetToken(a);
    await markedPending(a);

    await expectPendingRefusal(await post(a.manager, '/reset-password', { token, newPassword: SECOND }));
    expect(await credentialOf(a.engine)).toBeUndefined();
  }, 60_000);

  it('the texted reset code refuses a pending person with 409 and writes no credential', async () => {
    const a = await signedInAccount({ plugins: { phoneNumber: true } });
    const texts: Array<{ templateParams?: { code?: string } }> = [];
    a.manager.setSmsService({
      async send(input: { templateParams?: { code?: string } }) {
        texts.push(input);
        return { id: `sms${texts.length}`, status: 'sent' };
      },
      isConfigured: () => true,
    } as never);
    await a.engine.update('sys_user', { id: await userIdOf(a.engine), phone_number: PHONE, phone_number_verified: true }, SYS);
    const requested = await post(a.manager, '/phone-number/request-password-reset', { phoneNumber: PHONE });
    expect(requested.status, await requested.clone().text()).toBe(200);
    await vi.waitFor(() => expect(texts.length).toBe(1));
    const otp = String(texts[0].templateParams?.code ?? '');
    await markedPending(a);

    await expectPendingRefusal(
      await post(a.manager, '/phone-number/reset-password', { phoneNumber: PHONE, otp, newPassword: SECOND }),
    );
    expect(await credentialOf(a.engine)).toBeUndefined();
  }, 60_000);

  it('CONTROL: the same reset for an env_native person who holds no password writes one, as before', async () => {
    const a = await signedInAccount();
    const token = await requestResetToken(a);
    const id = await userIdOf(a.engine);
    await a.engine.update('sys_user', { id, source: 'env_native' }, SYS);

    const reset = await post(a.manager, '/reset-password', { token, newPassword: SECOND });
    expect(reset.status, await reset.clone().text()).toBe(200);
    expect(await credentialOf(a.engine)).toBeDefined();
  }, 60_000);
});

describe("a door that ends an account's sessions ends every one, however many rows the account holds", () => {
  const ADMIN = 'ends-every-session-admin@example.com';
  /** Many rows, of each kind. */
  const MANY = 130;
  const LOGOUT = 'https://app-last.example.com/logout';
  type Row = Record<string, any>;

  interface Seeded extends Account {
    userId: string;
    rows: (object: string) => Promise<Row[]>;
  }

  /**
   * An account signed in once, holding `ended` sessions that ended earlier and,
   * stored after them, `held` sessions still in force. Each of those has
   * `tokens` access tokens issued to applications; the last token of the last
   * one belongs to an application of its own.
   */
  async function seeded(ended: number, held: number, tokens: number): Promise<Seeded> {
    const a = await signedInAccount({ plugins: { admin: true, oidcProvider: true } });
    const [user] = (await a.engine.find('sys_user', { where: { email: EMAIL }, limit: 1 }, SYS)) as Row[];
    const now = Date.now();
    const seq = (i: number) => String(i).padStart(4, '0');
    const past = new Date(now - 60_000);
    const future = new Date(now + 3_600_000);
    const heldIds = Array.from({ length: held }, (_, i) => `ses_held_${seq(i)}`);
    await a.engine.insert('sys_session', [
      ...Array.from({ length: ended }, (_, i) => ({
        id: `ses_ended_${seq(i)}`, token: `tok_ended_${i}`, user_id: user.id,
        expires_at: past, revoked_at: past, revoke_reason: 'user_revoked',
      })),
      ...heldIds.map((id) => ({ id, token: `tok_${id}`, user_id: user.id, expires_at: future })),
    ] as never, SYS);
    await a.engine.insert('sys_oauth_application', [
      { id: 'app_first', client_id: 'client_first', name: 'First', redirect_uris: '["https://app-first.example.com/cb"]' },
      {
        id: 'app_last', client_id: 'client_last', name: 'Last', redirect_uris: '["https://app-last.example.com/cb"]',
        backchannel_logout_uri: LOGOUT,
      },
    ] as never, SYS);
    const issued = heldIds.flatMap((id) => Array.from({ length: tokens }, (_, k) => ({
      id: `at_${id}_${seq(k)}`, token: `hash_${id}_${k}`, client_id: 'client_first', session_id: id,
      user_id: user.id, expires_at: future, scopes: '["openid"]',
    })));
    issued[issued.length - 1].client_id = 'client_last';
    await a.engine.insert('sys_oauth_access_token', issued as never, SYS);
    const rows = async (object: string) =>
      (await a.engine.find(object, { where: { user_id: user.id }, limit: 5_000 }, SYS)) as Row[];
    return { ...a, userId: String(user.id), rows };
  }

  const stillHeld = async (s: Seeded) => (await s.rows('sys_session'))
    .filter((r) => String(r.id).startsWith('ses_held_') && !r.revoked_at).map((r) => r.id);
  const unrevokedTokens = async (s: Seeded) => (await s.rows('sys_oauth_access_token')).filter((r) => !r.revoked).map((r) => r.id);

  /** The cookie of an administrator signed in for the administrator's doors. */
  async function administrator(s: Seeded): Promise<string> {
    await s.engine.insert('sys_user', { id: 'usr_admin', email: ADMIN, name: 'Admin', role: 'admin', email_verified: true } as never, SYS);
    const auth = (await s.manager.getAuthInstance()) as unknown as { $context: Promise<any> };
    const ctx = await auth.$context;
    await ctx.internalAdapter.createAccount({
      userId: 'usr_admin', providerId: 'credential', accountId: 'usr_admin', password: await ctx.password.hash(FIRST),
    });
    const signedIn = await post(s.manager, '/sign-in/email', { email: ADMIN, password: FIRST });
    expect(signedIn.status, await signedIn.clone().text()).toBe(200);
    return cookieFrom(signedIn);
  }

  /**
   * `POST` through the routes the plugin mounts, as a served deployment answers:
   * some of an administrator's doors are the platform's own there, mounted ahead
   * of better-auth's.
   */
  async function postMounted(s: Seeded, path: string, body: unknown, cookie: string): Promise<Response> {
    const app = new Hono();
    const ctx = {
      registerService: vi.fn(),
      getService: vi.fn((name: string) => (name === 'manifest' ? { register: vi.fn() } : undefined)),
      getServices: vi.fn(() => new Map()),
      hook: vi.fn(),
      trigger: vi.fn(),
      logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
      getKernel: vi.fn(),
    } as any;
    const plugin = new AuthPlugin({ secret: SECRET });
    await plugin.init(ctx);
    (plugin as any).authManager = s.manager;
    (plugin as any).registerAuthRoutes({ getRawApp: () => app, getPort: () => 0 }, ctx);
    return app.request(`${AUTH}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, cookie },
      body: JSON.stringify(body),
    });
  }

  const DOORS: Array<{ door: string; run: (s: Seeded) => Promise<Response>; keepsTheCaller?: boolean }> = [
    { door: '/revoke-other-sessions', keepsTheCaller: true, run: (s) => post(s.manager, '/revoke-other-sessions', {}, { cookie: s.earlier }) },
    { door: '/revoke-sessions', run: (s) => post(s.manager, '/revoke-sessions', {}, { cookie: s.earlier }) },
    {
      door: '/change-password',
      run: (s) => post(
        s.manager, '/change-password',
        { currentPassword: FIRST, newPassword: SECOND, revokeOtherSessions: true }, { cookie: s.earlier },
      ),
    },
    { door: '/reset-password', run: async (s) => post(s.manager, '/reset-password', { token: await requestResetToken(s), newPassword: SECOND }) },
    {
      door: '/admin/revoke-user-sessions',
      run: async (s) => post(s.manager, '/admin/revoke-user-sessions', { userId: s.userId }, { cookie: await administrator(s) }),
    },
    {
      door: '/admin/ban-user',
      run: async (s) => postMounted(s, '/admin/ban-user', { userId: s.userId }, await administrator(s)),
    },
  ];

  /** Every application told a session ended, by the address it is told at. */
  function toldApplications(): string[] {
    const told: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      told.push(String(input instanceof Request ? input.url : input));
      return new Response(null, { status: 200 });
    });
    return told;
  }

  it.each(DOORS)('$door, for an account with a long history of ended sessions', async ({ run, keepsTheCaller }) => {
    const told = toldApplications();
    const s = await seeded(MANY, 2, 1);
    const res = await run(s);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await stillHeld(s)).toEqual([]);
    expect(await unrevokedTokens(s)).toEqual([]);
    expect(told).toEqual([LOGOUT]);
    expect((await getSession(s.manager, s.earlier)).status).toBe(keepsTheCaller ? 200 : 401);
  }, 60_000);

  it.each(DOORS)('$door, for an account with many sessions in force', async ({ run }) => {
    const told = toldApplications();
    const s = await seeded(0, MANY, 1);
    const res = await run(s);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await stillHeld(s)).toEqual([]);
    expect(await unrevokedTokens(s)).toEqual([]);
    expect(told).toEqual([LOGOUT]);
  }, 60_000);

  it('a session that ends takes every token issued in it, and tells every application holding one', async () => {
    const told = toldApplications();
    const s = await seeded(0, 1, MANY);
    const res = await DOORS[0].run(s);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await s.rows('sys_oauth_access_token')).toHaveLength(MANY);
    expect(await unrevokedTokens(s)).toEqual([]);
    expect(told).toEqual([LOGOUT]);
  }, 60_000);

  it('an administrator ending one session by its id takes its tokens and tells its applications, and no other session', async () => {
    const told = toldApplications();
    const s = await seeded(0, 2, 1);
    const res = await postMounted(s, '/sys-session/revoke', { sessionId: 'ses_held_0001' }, await administrator(s));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await stillHeld(s)).toEqual(['ses_held_0000']);
    const row = (await s.rows('sys_session')).find((r) => r.id === 'ses_held_0001');
    expect(row?.revoke_reason).toBe('admin');
    expect(await unrevokedTokens(s)).toEqual(['at_ses_held_0000_0000']);
    expect(told).toEqual([LOGOUT]);
  }, 60_000);

  it('the concurrent-session limit counts every session in force, however many ended ones the account holds', async () => {
    const s = await seeded(250, 5, 1);
    (s.manager as any).config.maxConcurrentSessions = 1;
    const res = await post(s.manager, '/sign-in/email', { email: EMAIL, password: FIRST });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await stillHeld(s)).toEqual([]);
    expect((await getSession(s.manager, cookieFrom(res))).status).toBe(200);
  }, 60_000);

  it('the list of sessions in force names every one of them', async () => {
    const s = await seeded(3, MANY, 1);
    const res = await s.manager.handleRequest(new Request(`${AUTH}/list-sessions`, { headers: { origin: BASE, cookie: s.earlier } }));
    expect(res.status, await res.clone().text()).toBe(200);
    const ids = ((await res.json()) as Row[]).map((r) => r.id);
    expect(ids.filter((id) => String(id).startsWith('ses_held_'))).toHaveLength(MANY);
    expect(ids.filter((id) => String(id).startsWith('ses_ended_'))).toEqual([]);
  }, 60_000);

  it.each(['find', 'update'] as const)('answers an error when a session could not be read or ended (%s)', async (verb) => {
    const s = await seeded(0, 3, 1);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const real = (s.engine as any)[verb].bind(s.engine);
    const refused = vi.spyOn(s.engine as any, verb).mockImplementation(async (...args: any[]) => {
      const [object, second] = args;
      const hit = verb === 'find' ? second?.where?.user_id === s.userId : second?.id === 'ses_held_0002';
      if (object === 'sys_session' && hit) throw new Error('store unavailable');
      return real(...args);
    });
    const res = await DOORS[0].run(s);
    refused.mockRestore();
    expect(res.status).toBe(500);
    expect(await stillHeld(s)).toContain('ses_held_0002');
  }, 60_000);
});
