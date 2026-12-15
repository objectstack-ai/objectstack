// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0166 D1 and D5 over a REAL store: the manager, its hooks and gates,
 * the vendor's real routes (`/sign-in/social`, `/link-social`,
 * `/callback/:id`, `/unlink-account`), the ObjectQL engine and
 * `@objectstack/driver-sql` over better-sqlite3. Rows are read back with raw
 * SQL from the driver, below the engine.
 *
 * Two generic-OAuth providers: `plain-idp`, which does not declare
 * `linkByIdentity`, and `corp-im`, which does (with `disableSignUp: true`).
 * Each entry carries its runtime `getToken` / `getUserInfo` (ADR-0166 D2),
 * which plugin-auth forwards to the vendor as it does for a host's entry;
 * each case sets what they answer.
 *
 * The OAuth state the gate reads is the vendor's `getOAuthState`, reached
 * through `better-auth/api`; the cases that make it unreadable, or strip the
 * link from it so that the explicit-link recognition fails, wrap that export.
 * The vendor's own callback reads its parsed state directly, so the link it
 * performs is untouched.
 *
 * Pinned (D6 T3, for a provider that does not declare `linkByIdentity`):
 * a different address refused on the redirect form and the id-token form
 * refused; still refused when the recognition of an explicit link fails; a
 * link whose state cannot be read refused; a link whose identity carries no
 * address refused. And for a declaring provider: an explicit link with a
 * placeholder binds and leaves the address alone, and the binding then signs
 * that person in; an implicit link with a vouched, matching address is
 * refused; an identity bound to no one creates nobody, whatever address it
 * carries. The audit of a link and of a person's unlink.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
// better-auth's first module load is paid here, at module load, and never
// inside a case: the manager reaches these through a lazy import.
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
import { authIdentityObjects } from '../manifest.js';
import { LINK_SOCIAL_ID_TOKEN_REFUSED } from '../identity-link.js';

const runtime = vi.hoisted(() => ({
  /** What each provider's runtime functions answer, set per case by `provide`. */
  fields: {} as Record<string, Record<string, unknown>>,
  /** How the gate's `getOAuthState` answers: as the vendor does, without the link, or by throwing. */
  state: 'vendor' as 'vendor' | 'strip-link' | 'throw',
}));

vi.mock('better-auth/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('better-auth/api')>();
  return {
    ...actual,
    getOAuthState: async () => {
      if (runtime.state === 'throw') throw new Error('No request state found.');
      const state = await actual.getOAuthState();
      if (runtime.state === 'strip-link' && state) {
        const { link: _link, ...rest } = state as Record<string, unknown>;
        return rest as never;
      }
      return state;
    },
  };
});

const SECRET = 'test-secret-at-least-32-chars-long-identity-link';
const ORIGIN = 'http://localhost:3000';
const AFTER = `${ORIGIN}/after-sign-in`;
const PLAIN = 'plain-idp';
const DECLARING = 'corp-im';
const IDP = 'https://idp.example.test';
const PASSWORD = 'S3cure!Passw0rd-identity';

const placeholderEmail = (memberId: string) => `${memberId}-7f3a9c@placeholder.invalid`;

const engines: ObjectQL[] = [];
afterEach(async () => {
  runtime.fields = {};
  runtime.state = 'vendor';
  while (engines.length) {
    try {
      await (engines.pop() as unknown as { destroy?(): Promise<void> })?.destroy?.();
    } catch {
      /* noop */
    }
  }
});

type AuditEvent = { action: string; userId?: string; actor?: string; context?: Record<string, unknown> };

interface Stack {
  manager: AuthManager;
  knex: any;
  events: AuditEvent[];
}

const provider = (providerId: string, extra: Record<string, unknown> = {}) => ({
  providerId,
  clientId: `${providerId}-client`,
  clientSecret: `${providerId}-secret`,
  authorizationUrl: `${IDP}/${providerId}/authorize`,
  pkce: false,
  getToken: (data: unknown) => (runtime.fields[providerId]!.getToken as (d: unknown) => unknown)(data),
  getUserInfo: (tokens: unknown) => (runtime.fields[providerId]!.getUserInfo as (t: unknown) => unknown)(tokens),
  ...extra,
});

async function boot(): Promise<Stack> {
  const engine = new ObjectQL();
  engines.push(engine);
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of authIdentityObjects) engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  await engine.syncSchemas();
  const events: AuditEvent[] = [];
  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: ORIGIN,
    dataEngine: engine as never,
    oidcProviders: [provider(PLAIN), provider(DECLARING, { linkByIdentity: true, disableSignUp: true })],
    getAuditSink: () => ({
      recordAuthEvent: async (event: AuditEvent) => {
        events.push(event);
      },
    }),
  } as never);
  return { manager, knex: (driver as any).getKnex(), events };
}

const cookiesFrom = (response: Response): string[] =>
  (response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie') ?? ''])
    .map((c) => c.split(';')[0]!)
    .filter(Boolean);
const join = (...sets: string[][]) => sets.flat().filter(Boolean).join('; ');

const post = (manager: AuthManager, path: string, body: unknown, cookie = '') =>
  manager.handleRequest(
    new Request(`${ORIGIN}/api/v1/auth/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  );

/** One round trip through the real callback; answers the redirect and the cookies it set. */
async function roundTrip(
  manager: AuthManager,
  providerId: string,
  start: 'sign-in/social' | 'link-social',
  session: string[] = [],
): Promise<{ location: URL; cookies: string[] }> {
  const begin = await post(manager, start, { provider: providerId, callbackURL: AFTER, disableRedirect: true }, join(session));
  expect(begin.status, await begin.clone().text()).toBe(200);
  const { url } = (await begin.json()) as { url: string };
  const state = new URL(url).searchParams.get('state');
  expect(state).toBeTruthy();
  const callback = await manager.handleRequest(
    new Request(`${ORIGIN}/api/v1/auth/callback/${providerId}?code=code-1&state=${encodeURIComponent(state!)}`, {
      headers: { cookie: join(session, cookiesFrom(begin)) },
    }),
  );
  expect(callback.status).toBe(302);
  return { location: new URL(callback.headers.get('location')!, ORIGIN), cookies: cookiesFrom(callback) };
}

const sessionUser = async (manager: AuthManager, cookies: string[]) => {
  const res = await manager.handleRequest(
    new Request(`${ORIGIN}/api/v1/auth/get-session`, { headers: { cookie: join(cookies), origin: ORIGIN } }),
  );
  const body = (await res.json()) as { user?: { id: string; email: string } } | null;
  return body?.user ?? null;
};

/** The provider's runtime functions: no token, and `member` as the identity. */
const provide = (providerId: string, member: { id: string; email?: string; emailVerified?: boolean }) => {
  runtime.fields[providerId] = {
    getToken: async () => ({}),
    getUserInfo: async () => ({
      id: member.id,
      ...(member.email !== undefined ? { email: member.email } : {}),
      name: 'Member',
      emailVerified: member.emailVerified ?? false,
    }),
  };
};

async function existingUser(manager: AuthManager, email: string) {
  const res = await post(manager, 'sign-up/email', { email, password: PASSWORD, name: 'Existing Person' });
  expect(res.status, await res.clone().text()).toBe(200);
  const { user } = (await res.json()) as { user: { id: string } };
  return { id: user.id, cookies: cookiesFrom(res) };
}

const accountRows = (knex: any, providerId: string) => knex('sys_account').where({ provider_id: providerId }).select('*');
const userById = async (knex: any, id: string) => (await knex('sys_user').where({ id }).select('*'))[0];
const bindingEvents = (events: AuditEvent[]) => events.filter((e) => e.action.startsWith('identity_'));

// ─────────────────────────────────────────────────────────────────────────────

describe('a provider that does not declare linkByIdentity keeps the same-address rule (D1 rule 4, D6 T3)', () => {
  it('control: an explicit link of the same address binds, and is audited as identity_linked', async () => {
    const { manager, knex, events } = await boot();
    const user = await existingUser(manager, 'same@acme.example.test');
    // Vouched: the vendor itself refuses an untrusted provider that does not vouch for the address.
    provide(PLAIN, { id: 'plain-1', email: 'SAME@acme.example.test', emailVerified: true });

    const link = await roundTrip(manager, PLAIN, 'link-social', user.cookies);
    expect(link.location.href).toBe(AFTER);
    expect((await accountRows(knex, PLAIN)).map((r: any) => r.user_id)).toEqual([user.id]);
    expect(bindingEvents(events)).toEqual([
      expect.objectContaining({
        action: 'identity_linked',
        userId: user.id,
        context: expect.objectContaining({ provider_id: PLAIN }),
      }),
    ]);
    // The row carries no address, token or provider answer.
    expect(JSON.stringify(bindingEvents(events))).not.toMatch(/@acme|placeholder/i);
  });

  it('refuses a different address on the redirect form and writes nothing', async () => {
    const { manager, knex, events } = await boot();
    const user = await existingUser(manager, 'owner@acme.example.test');
    provide(PLAIN, { id: 'plain-2', email: 'someone@else.example.test', emailVerified: true });

    const link = await roundTrip(manager, PLAIN, 'link-social', user.cookies);
    expect(link.location.searchParams.get('error')).toBe('email_does_not_match');
    expect(await accountRows(knex, PLAIN)).toEqual([]);
    expect((await userById(knex, user.id)).email).toBe('owner@acme.example.test');
    expect(bindingEvents(events)).toEqual([]);
  });

  it('still refuses when the recognition of an explicit link fails (the gate never asks it)', async () => {
    const { manager, knex } = await boot();
    const user = await existingUser(manager, 'owner2@acme.example.test');
    provide(PLAIN, { id: 'plain-3', email: 'someone@else.example.test', emailVerified: true });
    runtime.state = 'strip-link';

    const link = await roundTrip(manager, PLAIN, 'link-social', user.cookies);
    expect(link.location.searchParams.get('error')).toBe('email_does_not_match');
    expect(await accountRows(knex, PLAIN)).toEqual([]);
  });

  it('refuses a link whose OAuth state cannot be read, the same address included', async () => {
    const { manager, knex } = await boot();
    const user = await existingUser(manager, 'owner3@acme.example.test');
    provide(PLAIN, { id: 'plain-4', email: 'owner3@acme.example.test' });
    runtime.state = 'throw';

    const link = await roundTrip(manager, PLAIN, 'link-social', user.cookies);
    expect(link.location.searchParams.get('error')).toBe('validation_failed');
    expect(await accountRows(knex, PLAIN)).toEqual([]);
  });

  it('refuses a link whose identity carries no address', async () => {
    const { manager, knex } = await boot();
    const user = await existingUser(manager, 'owner4@acme.example.test');
    provide(PLAIN, { id: 'plain-5' });

    const link = await roundTrip(manager, PLAIN, 'link-social', user.cookies);
    expect(link.location.searchParams.get('error')).toBe('email_does_not_match');
    expect(await accountRows(knex, PLAIN)).toEqual([]);
  });
});

describe('the id-token form of /link-social is refused for every provider (D1 rule 5)', () => {
  for (const providerId of [PLAIN, DECLARING]) {
    it(`over HTTP, ${providerId}: 400 ${LINK_SOCIAL_ID_TOKEN_REFUSED}, nothing written`, async () => {
      const { manager, knex } = await boot();
      const user = await existingUser(manager, `idtoken-${providerId}@acme.example.test`);
      const res = await post(
        manager,
        'link-social',
        { provider: providerId, idToken: { token: 'header.payload.signature' } },
        join(user.cookies),
      );
      expect(res.status).toBe(400);
      const body = (await res.json()) as { code?: string; error?: { code?: string } };
      expect(body.error?.code ?? body.code).toBe(LINK_SOCIAL_ID_TOKEN_REFUSED);
      expect(await accountRows(knex, providerId)).toEqual([]);
    });
  }

  it('on a server-side auth.api call too', async () => {
    const { manager } = await boot();
    const user = await existingUser(manager, 'idtoken-api@acme.example.test');
    const auth = await manager.getAuthInstance();
    const err = await (auth.api as any)
      .linkSocialAccount({
        body: { provider: PLAIN, idToken: { token: 'header.payload.signature' } },
        headers: new Headers({ cookie: join(user.cookies), origin: ORIGIN }),
      })
      .then(() => undefined, (e: unknown) => e);
    expect((err as { body?: { code?: string } })?.body?.code).toBe(LINK_SOCIAL_ID_TOKEN_REFUSED);
  });
});

describe('a provider that declares linkByIdentity (D1 rules 1, 2, 6)', () => {
  it('an explicit link with a placeholder binds; the address stays; the binding signs that person in', async () => {
    const { manager, knex, events } = await boot();
    const REAL = 'person@acme.example.test';
    const user = await existingUser(manager, REAL);
    provide(DECLARING, { id: 'member-1', email: placeholderEmail('member-1') });

    const link = await roundTrip(manager, DECLARING, 'link-social', user.cookies);
    expect(link.location.href).toBe(AFTER);
    expect((await accountRows(knex, DECLARING)).map((r: any) => r.user_id)).toEqual([user.id]);
    expect((await userById(knex, user.id)).email).toBe(REAL);
    expect(bindingEvents(events)).toEqual([
      expect.objectContaining({ action: 'identity_linked', userId: user.id, context: expect.objectContaining({ provider_id: DECLARING }) }),
    ]);

    const signIn = await roundTrip(manager, DECLARING, 'sign-in/social');
    expect(signIn.location.href).toBe(AFTER);
    expect(await sessionUser(manager, signIn.cookies)).toMatchObject({ id: user.id, email: REAL });
    expect((await userById(knex, user.id)).email).toBe(REAL);
    expect(await knex('sys_user').count({ n: '*' })).toEqual([{ n: 1 }]);
  });

  it('an implicit link is refused even with a vouched address that is the verified account\'s own', async () => {
    const { manager, knex } = await boot();
    const SAME = 'verified@acme.example.test';
    const user = await existingUser(manager, SAME);
    await knex('sys_user').where({ id: user.id }).update({ email_verified: true });
    provide(DECLARING, { id: 'member-2', email: SAME, emailVerified: true });

    const signIn = await roundTrip(manager, DECLARING, 'sign-in/social');
    expect(signIn.location.searchParams.get('error')).toBe('account_not_linked');
    expect(await accountRows(knex, DECLARING)).toEqual([]);
  });

  it('an identity bound to no one creates nobody: a placeholder address, error=signup_disabled', async () => {
    const { manager, knex, events } = await boot();
    provide(DECLARING, { id: 'member-4', email: placeholderEmail('member-4') });

    const signIn = await roundTrip(manager, DECLARING, 'sign-in/social');
    expect(signIn.location.searchParams.get('error')).toBe('signup_disabled');
    expect(await sessionUser(manager, signIn.cookies)).toBeNull();
    expect(await knex('sys_user').count({ n: '*' })).toEqual([{ n: 0 }]);
    expect(await accountRows(knex, DECLARING)).toEqual([]);
    expect(bindingEvents(events)).toEqual([]);
  });

  it('an identity bound to no one creates nobody: a vouched address that matches no person, error=signup_disabled', async () => {
    const { manager, knex } = await boot();
    const user = await existingUser(manager, 'someone-else@acme.example.test');
    provide(DECLARING, { id: 'member-5', email: 'newcomer@acme.example.test', emailVerified: true });

    const signIn = await roundTrip(manager, DECLARING, 'sign-in/social');
    expect(signIn.location.searchParams.get('error')).toBe('signup_disabled');
    expect((await knex('sys_user').select('id')).map((r: any) => r.id)).toEqual([user.id]);
    expect(await accountRows(knex, DECLARING)).toEqual([]);
  });

  it('a binding signs in only its own person: another member of the same provider is not let in by it', async () => {
    const { manager, knex } = await boot();
    const user = await existingUser(manager, 'bound@acme.example.test');
    provide(DECLARING, { id: 'member-6', email: placeholderEmail('member-6') });
    await roundTrip(manager, DECLARING, 'link-social', user.cookies);

    provide(DECLARING, { id: 'member-7', email: placeholderEmail('member-6') });
    const other = await roundTrip(manager, DECLARING, 'sign-in/social');
    expect(other.location.searchParams.get('error')).toBe('signup_disabled');
    expect(await sessionUser(manager, other.cookies)).toBeNull();

    provide(DECLARING, { id: 'member-6', email: placeholderEmail('member-6') });
    const bound = await roundTrip(manager, DECLARING, 'sign-in/social');
    expect(await sessionUser(manager, bound.cookies)).toMatchObject({ id: user.id });
    expect((await accountRows(knex, DECLARING)).map((r: any) => r.account_id)).toEqual(['member-6']);
    expect(await knex('sys_user').count({ n: '*' })).toEqual([{ n: 1 }]);
  });

  it('a person unlinking their own binding is audited as identity_unlinked, the person as actor', async () => {
    const { manager, knex, events } = await boot();
    const user = await existingUser(manager, 'unlinker@acme.example.test');
    provide(DECLARING, { id: 'member-3', email: placeholderEmail('member-3') });
    await roundTrip(manager, DECLARING, 'link-social', user.cookies);
    const [row] = await accountRows(knex, DECLARING);

    const res = await post(manager, 'unlink-account', { accountId: row.id }, join(user.cookies));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await accountRows(knex, DECLARING)).toEqual([]);
    const unlinked = bindingEvents(events).filter((e) => e.action === 'identity_unlinked');
    expect(unlinked).toEqual([
      expect.objectContaining({
        userId: user.id,
        context: expect.objectContaining({ provider_id: DECLARING, endpoint: '/unlink-account' }),
      }),
    ]);
    expect(unlinked[0]!.actor).toBeUndefined();
  });
});
