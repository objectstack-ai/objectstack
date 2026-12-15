// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where a generic-OAuth provider's custom `getToken` answer lands in
 * `sys_account`, and what a placeholder `getUserInfo` address does to the
 * local user it is linked to — measured, over a REAL store.
 *
 * A login method for an IdP whose code exchange answers no per-user OAuth
 * token (the IdP hands back an organisation-wide credential and a member id)
 * is built as a `genericOAuth` entry with runtime `getToken` / `getUserInfo`
 * functions. The design rests on three facts this file pins:
 *
 *  ① Each field a `getToken` answers lands in ONE named `sys_account` column
 *    (`accessToken` → `access_token`, …), every column a field is omitted for
 *    stays empty, and nothing else the answer carries (`raw`, `tokenType`,
 *    any extra key) is written anywhere in the store. This is what keeps an
 *    organisation-wide credential out of every member's account row: it may
 *    travel inside the answer (so `getUserInfo` can use it) and is still
 *    never persisted.
 *  ② An answer that carries no token at all still completes the sign-in.
 *  ③ A placeholder address under `placeholder.invalid`, once the identity is
 *    linked to an existing user by an explicit link, never replaces that
 *    user's address — not on the link, not on any later sign-in — while the
 *    provider leaves `overrideUserInfo` unset.
 *
 * This file pins the VENDOR's own landing, so the runtime functions are
 * merged into the entry the manager builds, at the
 * `better-auth/plugins/generic-oauth` import, keyed by provider id — and
 * never put on the `oidcProviders` entry itself. plugin-auth therefore sees
 * no function `getToken` on the entry, and its token stop (ADR-0166 D2,
 * `oidc-provider-entries.ts`, which by default stores none of the tokens a
 * function `getToken` answers) does not apply: what lands here is what the
 * vendor writes, the token-column pin that stop is measured against. The
 * stop itself, the opt-in and the forwarding of functions written on the
 * entry are pinned by `oidc-provider-runtime-fields.test.ts` beside this
 * file. Everything else is real: the manager, its hooks and gates, the
 * better-auth routes (`/sign-in/social`, `/link-social`, `/callback/:id`),
 * the ObjectQL engine and `@objectstack/driver-sql` over better-sqlite3. The
 * rows are read back with raw SQL from the driver, below the engine.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
// better-auth's first module load is paid here, at module load, and never
// inside a clocked case: the manager reaches these through a lazy import.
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

/** The case's runtime functions for the `genericOAuth` entry of the same provider id. */
const runtime = vi.hoisted(() => ({ fields: {} as Record<string, Record<string, unknown>> }));

vi.mock('better-auth/plugins/generic-oauth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('better-auth/plugins/generic-oauth')>();
  return {
    ...actual,
    genericOAuth: (options: { config: Array<{ providerId: string }> }) =>
      actual.genericOAuth({
        ...options,
        // Delegates read the case's functions at CALL time: the manager builds the plugin once, on
        // its first request, and a case may change the answer between two round trips.
        config: options.config.map((entry) => ({
          ...entry,
          getToken: (data: unknown) => (runtime.fields[entry.providerId]!.getToken as (d: unknown) => unknown)(data),
          getUserInfo: (tokens: unknown) =>
            (runtime.fields[entry.providerId]!.getUserInfo as (t: unknown) => unknown)(tokens),
        })),
      } as never),
  };
});

const SECRET = 'test-secret-at-least-32-chars-long-getToken';
const ORIGIN = 'http://localhost:3000';
const AFTER = `${ORIGIN}/after-sign-in`;
const PROVIDER = 'member-idp';
const IDP = 'https://idp.example.test';
const PASSWORD = 'S3cure!Passw0rd-probe';

/** Sentinels: each names the field it was answered in, so a landing column is unambiguous. */
const S = {
  accessToken: 'SENTINEL-access-token',
  refreshToken: 'SENTINEL-refresh-token',
  idToken: 'SENTINEL-id-token',
  raw: 'SENTINEL-raw-org-credential',
  extra: 'SENTINEL-extra-key',
  tokenType: 'SENTINEL-token-type',
} as const;
const ACCESS_EXPIRES = new Date('2031-01-02T03:04:05.000Z');
const REFRESH_EXPIRES = new Date('2032-01-02T03:04:05.000Z');

const placeholderEmail = (memberId: string) => `${memberId}-7f3a9c@placeholder.invalid`;

// ── Real store ───────────────────────────────────────────────────────────────

const engines: ObjectQL[] = [];
afterEach(async () => {
  runtime.fields = {};
  while (engines.length) {
    try {
      await (engines.pop() as unknown as { destroy?(): Promise<void> })?.destroy?.();
    } catch {
      /* noop */
    }
  }
});

interface Stack {
  manager: AuthManager;
  knex: any;
}

async function boot(config: Record<string, unknown> = {}): Promise<Stack> {
  const engine = new ObjectQL();
  engines.push(engine);
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of authIdentityObjects) engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  await engine.syncSchemas();
  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: ORIGIN,
    dataEngine: engine as never,
    oidcProviders: [
      {
        providerId: PROVIDER,
        clientId: `${PROVIDER}-client`,
        clientSecret: `${PROVIDER}-secret`,
        authorizationUrl: `${IDP}/authorize`,
        // No tokenUrl / userInfoUrl: the runtime functions are the exchange.
        pkce: false,
      },
    ],
    ...config,
  } as never);
  return { manager, knex: (driver as any).getKnex() };
}

/** Every row of every table, as one string per row, for the "nowhere in the store" scan. */
async function dumpStore(knex: any): Promise<Array<{ table: string; row: string }>> {
  const tables = (await knex.raw(`select name from sqlite_master where type = 'table'`)) as Array<{ name: string }>;
  const out: Array<{ table: string; row: string }> = [];
  for (const { name } of tables) {
    for (const row of await knex(name).select('*')) out.push({ table: name, row: JSON.stringify(row) });
  }
  return out;
}

const TOKEN_COLUMNS = [
  'access_token',
  'refresh_token',
  'id_token',
  'access_token_expires_at',
  'refresh_token_expires_at',
  'scope',
  'password',
] as const;

const accountRows = (knex: any) => knex('sys_account').where({ provider_id: PROVIDER }).select('*');
const userById = async (knex: any, id: string) => (await knex('sys_user').where({ id }).select('*'))[0];

/** The token columns of a row, with a non-empty value reduced to the sentinel it carries (or `<set>`). */
const tokenColumns = (row: Record<string, unknown>) =>
  Object.fromEntries(
    TOKEN_COLUMNS.map((col) => {
      const v = row[col];
      if (v === null || v === undefined || v === '') return [col, null];
      const hit = Object.values(S).find((s) => String(v).includes(s));
      return [col, hit ?? '<set>'];
    }),
  );

const asDate = (v: unknown) => (v == null ? null : new Date(typeof v === 'number' ? v : String(v)).toISOString());

// ── HTTP ─────────────────────────────────────────────────────────────────────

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
  start: 'sign-in/social' | 'link-social',
  session: string[] = [],
): Promise<{ location: URL; cookies: string[] }> {
  const begin = await post(manager, start, { provider: PROVIDER, callbackURL: AFTER, disableRedirect: true }, join(session));
  expect(begin.status, await begin.clone().text()).toBe(200);
  const { url } = (await begin.json()) as { url: string };
  const state = new URL(url).searchParams.get('state');
  expect(state).toBeTruthy();
  const callback = await manager.handleRequest(
    new Request(`${ORIGIN}/api/v1/auth/callback/${PROVIDER}?code=code-1&state=${encodeURIComponent(state!)}`, {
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

/** The provider's runtime functions; `getToken` answers `tokens`, `getUserInfo` the member. */
const provide = (tokens: Record<string, unknown>, member: { id: string; email: string }) => {
  const seen: Array<Record<string, unknown>> = [];
  runtime.fields[PROVIDER] = {
    getToken: async () => ({ ...tokens }),
    getUserInfo: async (t: Record<string, unknown>) => {
      seen.push(t);
      return { id: member.id, email: member.email, name: 'Probe Member', emailVerified: false };
    },
  };
  return seen;
};

const FULL_ANSWER = {
  accessToken: S.accessToken,
  refreshToken: S.refreshToken,
  idToken: S.idToken,
  accessTokenExpiresAt: ACCESS_EXPIRES,
  refreshTokenExpiresAt: REFRESH_EXPIRES,
  scopes: ['scope_a', 'scope_b'],
  tokenType: S.tokenType,
  raw: { access_token: S.raw, userid: 'member-raw' },
  corpAccessToken: S.extra,
};

/** An existing local user, signed in by password; answers its id and session cookies. */
async function existingUser(manager: AuthManager, email: string) {
  const res = await post(manager, 'sign-up/email', { email, password: PASSWORD, name: 'Existing Person' });
  expect(res.status, await res.clone().text()).toBe(200);
  const { user } = (await res.json()) as { user: { id: string } };
  return { id: user.id, cookies: cookiesFrom(res) };
}

// The provider declares `linkByIdentity` (ADR-0166 D1): plugin-auth pins the vendor's global
// `allowDifferentEmails` on and refuses a host that sets it, and only a declaring provider's explicit
// link may carry another address. It is trusted automatically and must stop sign-up.
const LINK_CONFIG = {
  oidcProviders: [
    {
      providerId: PROVIDER,
      clientId: `${PROVIDER}-client`,
      clientSecret: `${PROVIDER}-secret`,
      authorizationUrl: `${IDP}/authorize`,
      pkce: false,
      linkByIdentity: true,
      disableSignUp: true,
    },
  ],
};

// ─────────────────────────────────────────────────────────────────────────────

describe('① a custom getToken answer: which sys_account column each field lands in', () => {
  it('new-user sign-in: each token field lands in its own column; raw, tokenType and extra keys land nowhere', async () => {
    const { manager, knex } = await boot();
    const seen = provide(FULL_ANSWER, { id: 'member-1', email: placeholderEmail('member-1') });

    const { location } = await roundTrip(manager, 'sign-in/social');
    expect(location.href).toBe(AFTER);
    // getUserInfo saw the whole answer, the org credential inside `raw` included.
    expect((seen[0]!.raw as any).access_token).toBe(S.raw);

    const rows = await accountRows(knex);
    expect(rows).toHaveLength(1);
    expect(rows[0].account_id).toBe('member-1');
    expect(tokenColumns(rows[0])).toEqual({
      access_token: S.accessToken,
      refresh_token: S.refreshToken,
      id_token: S.idToken,
      access_token_expires_at: '<set>',
      refresh_token_expires_at: '<set>',
      scope: '<set>',
      password: null,
    });
    expect(rows[0].scope).toBe('scope_a,scope_b');
    expect(asDate(rows[0].access_token_expires_at)).toBe(ACCESS_EXPIRES.toISOString());
    expect(asDate(rows[0].refresh_token_expires_at)).toBe(REFRESH_EXPIRES.toISOString());

    const store = await dumpStore(knex);
    // Positive control: the scan does see a value the store holds.
    expect(store.filter((r) => r.row.includes(S.accessToken)).map((r) => r.table)).toEqual(['sys_account']);
    for (const s of [S.raw, S.extra, S.tokenType]) expect(store.filter((r) => r.row.includes(s))).toEqual([]);
  });

  it('explicit link: same landing; the spread answer persists no raw, tokenType or extra key', async () => {
    const { manager, knex } = await boot(LINK_CONFIG);
    const user = await existingUser(manager, 'linker@acme.example.test');
    provide(FULL_ANSWER, { id: 'member-2', email: placeholderEmail('member-2') });

    const { location } = await roundTrip(manager, 'link-social', user.cookies);
    expect(location.href).toBe(AFTER);

    const rows = await accountRows(knex);
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(user.id);
    expect(tokenColumns(rows[0])).toEqual({
      access_token: S.accessToken,
      refresh_token: S.refreshToken,
      id_token: S.idToken,
      access_token_expires_at: '<set>',
      refresh_token_expires_at: '<set>',
      scope: '<set>',
      password: null,
    });
    const store = await dumpStore(knex);
    // Positive control: the scan does see a value the store holds.
    expect(store.filter((r) => r.row.includes(S.accessToken)).map((r) => r.table)).toEqual(['sys_account']);
    for (const s of [S.raw, S.extra, S.tokenType]) expect(store.filter((r) => r.row.includes(s))).toEqual([]);
  });

  it('omitted fields leave their columns empty, on create and on a later sign-in', async () => {
    const { manager, knex } = await boot();
    provide({ accessToken: S.accessToken }, { id: 'member-3', email: placeholderEmail('member-3') });
    await roundTrip(manager, 'sign-in/social');
    let rows = await accountRows(knex);
    expect(tokenColumns(rows[0])).toEqual({
      access_token: S.accessToken,
      refresh_token: null,
      id_token: null,
      access_token_expires_at: null,
      refresh_token_expires_at: null,
      scope: null,
      password: null,
    });

    // A later sign-in whose answer omits a field the row already holds leaves that column as it was
    // (the vendor's sign-in update drops undefined fields): omission is "keep", never "clear".
    provide({ refreshToken: S.refreshToken }, { id: 'member-3', email: placeholderEmail('member-3') });
    await roundTrip(manager, 'sign-in/social');
    rows = await accountRows(knex);
    expect(rows).toHaveLength(1);
    expect(tokenColumns(rows[0])).toMatchObject({ access_token: S.accessToken, refresh_token: S.refreshToken });
  });
});

describe('② an answer carrying no token still completes the sign-in', () => {
  for (const [label, answer] of [
    ['an empty answer', {}],
    ['the credential only inside raw', { raw: { access_token: S.raw, userid: 'member-raw' } }],
  ] as const) {
    it(`${label}: session issued, every token column empty`, async () => {
      const { manager, knex } = await boot();
      provide(answer, { id: 'member-4', email: placeholderEmail('member-4') });

      const { location, cookies } = await roundTrip(manager, 'sign-in/social');
      expect(location.href).toBe(AFTER);
      const who = await sessionUser(manager, cookies);
      expect(who?.email).toBe(placeholderEmail('member-4'));

      const rows = await accountRows(knex);
      expect(rows).toHaveLength(1);
      expect(rows[0].user_id).toBe(who!.id);
      expect(tokenColumns(rows[0])).toEqual({
        access_token: null,
        refresh_token: null,
        id_token: null,
        access_token_expires_at: null,
        refresh_token_expires_at: null,
        scope: null,
        password: null,
      });
      const store = await dumpStore(knex);
      expect(store.filter((r) => r.row.includes(S.raw))).toEqual([]);
    });
  }
});

describe('③ a placeholder address never replaces the linked user\'s address (overrideUserInfo unset)', () => {
  it('control: through a provider that does not declare linkByIdentity the link is refused and writes nothing', async () => {
    const { manager, knex } = await boot({ account: { accountLinking: { trustedProviders: [PROVIDER] } } });
    const user = await existingUser(manager, 'control@acme.example.test');
    provide({}, { id: 'member-6', email: placeholderEmail('member-6') });

    const link = await roundTrip(manager, 'link-social', user.cookies);
    expect(link.location.searchParams.get('error')).toBe('email_does_not_match');
    expect(await accountRows(knex)).toEqual([]);
    expect((await userById(knex, user.id)).email).toBe('control@acme.example.test');
  });

  it('not on the explicit link, not on two later sign-ins', async () => {
    const { manager, knex } = await boot(LINK_CONFIG);
    const REAL = 'owner@acme.example.test';
    const user = await existingUser(manager, REAL);
    provide({}, { id: 'member-5', email: placeholderEmail('member-5') });

    const link = await roundTrip(manager, 'link-social', user.cookies);
    expect(link.location.href).toBe(AFTER);
    expect((await userById(knex, user.id)).email).toBe(REAL);
    expect((await accountRows(knex)).map((r: any) => r.user_id)).toEqual([user.id]);

    for (let i = 0; i < 2; i++) {
      const signIn = await roundTrip(manager, 'sign-in/social');
      expect(signIn.location.href).toBe(AFTER);
      const who = await sessionUser(manager, signIn.cookies);
      expect(who).toMatchObject({ id: user.id, email: REAL });
      expect((await userById(knex, user.id)).email).toBe(REAL);
    }
    expect(await knex('sys_user').count({ n: '*' })).toEqual([{ n: 1 }]);
    const store = await dumpStore(knex);
    expect(store.filter((r) => r.table === 'sys_user' && r.row.includes('placeholder.invalid'))).toEqual([]);
  });
});
