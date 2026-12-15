// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The runtime provider fields of an `oidcProviders` entry (ADR-0166 D2, D3,
 * D6 T4), over a REAL store: the manager, its hooks and gates, the vendor's
 * real routes (`/sign-in/social`, `/link-social`, `/callback/:id`), the
 * ObjectQL engine and `@objectstack/driver-sql` over better-sqlite3, rows read
 * back with raw SQL below the engine. Nothing here mocks the vendor: the
 * functions travel on the entry itself, through plugin-auth's forwarding.
 *
 *  ① `disableSignUp` is the stop on creating a person: an identity bound to no
 *    one creates nobody under each audience posture, and with an invitation
 *    pending for the address it carries (`error=signup_disabled`); a bound
 *    identity signs its person in.
 *  ② The tokens a function `getToken` answers are stored nowhere by default,
 *    on a first sign-in, a later one and a link, while `getUserInfo` and
 *    `accountSubject` still see the whole answer; `storeTokens: true` stores
 *    them; and a sign-in after the opt-in is withdrawn clears what it stored.
 *  ③ `authorizationUrlParams` reaches the authorization URL, and a request's
 *    own value wins for a name both carry.
 *  ④ An entry an `auth:configure` handler contributes is served through the
 *    real `AuthPlugin.init` boot path, each function called.
 *
 * The no-store halves (entry validation, what is not forwarded, direct
 * sign-in) are `../oidc-provider-entries.test.ts`. The S2 probe beside this
 * file keeps pinning the vendor's own token columns for an entry plugin-auth
 * did not see a `getToken` on.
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
import { AuthPlugin } from '../auth-plugin.js';
import { authIdentityObjects } from '../manifest.js';
import { inviteForAudienceGate } from '../audience-gate-test-support.js';
import type { OidcProviderEntry } from '../oidc-provider-entries.js';

const SECRET = 'test-secret-at-least-32-chars-long-runtime';
const ORIGIN = 'http://localhost:3000';
const AFTER = `${ORIGIN}/after-sign-in`;
const PROVIDER = 'corp-im';
const IDP = 'https://idp.example.test';
const PASSWORD = 'S3cure!Passw0rd-runtime';

const S = {
  accessToken: 'SENTINEL-access-token',
  refreshToken: 'SENTINEL-refresh-token',
  idToken: 'SENTINEL-id-token',
  raw: 'SENTINEL-raw-org-credential',
} as const;
const FULL_ANSWER = {
  accessToken: S.accessToken,
  refreshToken: S.refreshToken,
  idToken: S.idToken,
  accessTokenExpiresAt: new Date('2031-01-02T03:04:05.000Z'),
  refreshTokenExpiresAt: new Date('2032-01-02T03:04:05.000Z'),
  raw: { access_token: S.raw, userid: 'member-raw' },
};

// ── Real store ───────────────────────────────────────────────────────────────

const engines: ObjectQL[] = [];
afterEach(async () => {
  while (engines.length) {
    try {
      await (engines.pop() as unknown as { destroy?(): Promise<void> })?.destroy?.();
    } catch {
      /* noop */
    }
  }
});

async function store() {
  const engine = new ObjectQL();
  engines.push(engine);
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of authIdentityObjects) engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  await engine.syncSchemas();
  return { engine, knex: (driver as any).getKnex() };
}

/** What the provider's functions saw, per call. */
interface Seen {
  getToken: Array<Record<string, unknown>>;
  getUserInfo: Array<Record<string, unknown>>;
  accountSubject: Array<{ tokens: Record<string, unknown> }>;
}

/**
 * An entry whose functions are the exchange: `getToken` answers `answer`,
 * `getUserInfo` the member, `accountSubject` the member id. `member` is read
 * at call time, so a case can change who signs in between round trips.
 */
function entry(member: { id: string; email: string; emailVerified?: boolean }, over: Partial<OidcProviderEntry> = {}) {
  const seen: Seen = { getToken: [], getUserInfo: [], accountSubject: [] };
  const e: OidcProviderEntry = {
    providerId: PROVIDER,
    clientId: `${PROVIDER}-client`,
    clientSecret: `${PROVIDER}-secret`,
    authorizationUrl: `${IDP}/authorize`,
    pkce: false,
    getToken: async (data) => {
      seen.getToken.push(data as never);
      return { ...FULL_ANSWER } as never;
    },
    getUserInfo: async (tokens) => {
      seen.getUserInfo.push(tokens as never);
      return { id: member.id, email: member.email, name: 'Corp Member', emailVerified: member.emailVerified ?? false };
    },
    accountSubject: ({ tokens }) => {
      seen.accountSubject.push({ tokens: tokens as never });
      return member.id;
    },
    ...over,
  };
  return { entry: e, seen, member };
}

async function boot(oidc: OidcProviderEntry, config: Record<string, unknown> = {}) {
  const { engine, knex } = await store();
  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: ORIGIN,
    dataEngine: engine as never,
    oidcProviders: [oidc],
    ...config,
  } as never);
  return { manager, engine, knex };
}

const TOKEN_COLUMNS = ['access_token', 'refresh_token', 'id_token', 'access_token_expires_at', 'refresh_token_expires_at'] as const;
const accountRows = (knex: any) => knex('sys_account').where({ provider_id: PROVIDER }).select('*');
const userCount = async (knex: any) => Number((await knex('sys_user').count({ n: '*' }))[0].n);
const tokenColumns = (row: Record<string, unknown>) =>
  Object.fromEntries(TOKEN_COLUMNS.map((c) => [c, row[c] === null || row[c] === undefined || row[c] === '' ? null : '<set>']));
const ALL_NULL = Object.fromEntries(TOKEN_COLUMNS.map((c) => [c, null]));
const ALL_SET = Object.fromEntries(TOKEN_COLUMNS.map((c) => [c, '<set>']));

/** Every row of every table, one string per row, for the "nowhere in the store" scan. */
async function dumpStore(knex: any): Promise<Array<{ table: string; row: string }>> {
  const tables = (await knex.raw(`select name from sqlite_master where type = 'table'`)) as Array<{ name: string }>;
  const out: Array<{ table: string; row: string }> = [];
  for (const { name } of tables) {
    for (const row of await knex(name).select('*')) out.push({ table: name, row: JSON.stringify(row) });
  }
  return out;
}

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

async function begin(manager: AuthManager, start: 'sign-in/social' | 'link-social', session: string[] = [], extra = {}) {
  const res = await post(manager, start, { provider: PROVIDER, callbackURL: AFTER, disableRedirect: true, ...extra }, join(session));
  expect(res.status, await res.clone().text()).toBe(200);
  const { url } = (await res.json()) as { url: string };
  return { url: new URL(url), cookies: cookiesFrom(res) };
}

/** One round trip through the real callback; answers the redirect and the cookies it set. */
async function roundTrip(manager: AuthManager, start: 'sign-in/social' | 'link-social', session: string[] = []) {
  const started = await begin(manager, start, session);
  const state = started.url.searchParams.get('state');
  expect(state).toBeTruthy();
  const callback = await manager.handleRequest(
    new Request(`${ORIGIN}/api/v1/auth/callback/${PROVIDER}?code=code-1&state=${encodeURIComponent(state!)}`, {
      headers: { cookie: join(session, started.cookies) },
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

/** An existing local user, signed up by password; answers its id and session cookies. */
async function existingUser(manager: AuthManager, email: string) {
  const res = await post(manager, 'sign-up/email', { email, password: PASSWORD, name: 'Existing Person' });
  expect(res.status, await res.clone().text()).toBe(200);
  const { user } = (await res.json()) as { user: { id: string } };
  return { id: user.id, cookies: cookiesFrom(res) };
}

// ─────────────────────────────────────────────────────────────────────────────

describe('① disableSignUp: an identity bound to no one creates nobody (ADR-0166 D3)', () => {
  const POSTURES: Array<[string, Record<string, unknown>]> = [
    ['invite_only', { posture: 'invite_only' }],
    // The domain the identity's address carries is on the list: the posture itself would admit it.
    [
      'email_domain',
      { posture: 'email_domain', allowedEmailDomains: ['acme.example.test'], selfRegistrationPermissionSet: 'member_default' },
    ],
    ['open', { posture: 'open', selfRegistrationPermissionSet: 'member_default' }],
  ];

  for (const [label, audience] of POSTURES) {
    it(`under ${label}: error=signup_disabled, no sys_user and no sys_account row`, async () => {
      const { entry: e } = entry({ id: 'member-1', email: 'newcomer@acme.example.test', emailVerified: true }, { disableSignUp: true });
      const { manager, knex } = await boot(e, { audience });
      const before = await userCount(knex);

      const { location, cookies } = await roundTrip(manager, 'sign-in/social');
      expect(location.searchParams.get('error')).toBe('signup_disabled');
      expect(await sessionUser(manager, cookies)).toBeNull();
      expect(await userCount(knex)).toBe(before);
      expect(await accountRows(knex)).toEqual([]);
    });
  }

  it('with an invitation pending for the address the identity carries: still nobody', async () => {
    const INVITED = 'invited@acme.example.test';
    const { entry: e } = entry({ id: 'member-2', email: INVITED, emailVerified: true }, { disableSignUp: true });
    const { manager, engine, knex } = await boot(e, { audience: { posture: 'invite_only' } });
    await existingUser(manager, 'first-admin@acme.example.test');
    await inviteForAudienceGate(engine, INVITED);
    const before = await userCount(knex);

    const { location } = await roundTrip(manager, 'sign-in/social');
    expect(location.searchParams.get('error')).toBe('signup_disabled');
    expect(await userCount(knex)).toBe(before);
    expect(await knex('sys_user').where({ email: INVITED }).select('id')).toEqual([]);
    expect(await accountRows(knex)).toEqual([]);
  });

  it('control: the same entry without disableSignUp creates the person (the posture never gates an oidcProviders entry)', async () => {
    const { entry: e } = entry({ id: 'member-3', email: 'newcomer@acme.example.test', emailVerified: true });
    const { manager, knex } = await boot(e, { audience: { posture: 'invite_only' } });
    await existingUser(manager, 'first-admin@acme.example.test');
    const before = await userCount(knex);

    const { location } = await roundTrip(manager, 'sign-in/social');
    expect(location.href).toBe(AFTER);
    expect(await userCount(knex)).toBe(before + 1);
  });

  it('a bound identity signs its person in, and creates nobody', async () => {
    const OWNER = 'owner@acme.example.test';
    const { entry: e } = entry({ id: 'member-4', email: OWNER, emailVerified: true }, { disableSignUp: true });
    const { manager, knex } = await boot(e, { audience: { posture: 'invite_only' } });
    const user = await existingUser(manager, OWNER);

    const link = await roundTrip(manager, 'link-social', user.cookies);
    expect(link.location.href).toBe(AFTER);
    expect((await accountRows(knex)).map((r: any) => [r.user_id, r.account_id])).toEqual([[user.id, 'member-4']]);
    const before = await userCount(knex);

    const signIn = await roundTrip(manager, 'sign-in/social');
    expect(signIn.location.href).toBe(AFTER);
    expect(await sessionUser(manager, signIn.cookies)).toMatchObject({ id: user.id, email: OWNER });
    expect(await userCount(knex)).toBe(before);
  });
});

describe('② a function getToken\'s tokens are stored only when the entry asks (ADR-0166 D2, D6 T4)', () => {
  it('default: no token column holds anything after a first and a later sign-in; the functions saw the whole answer', async () => {
    const { entry: e, seen } = entry({ id: 'member-5', email: 'member-5-a1@placeholder.invalid' });
    const { manager, knex } = await boot(e);

    for (let i = 0; i < 2; i++) {
      const { location, cookies } = await roundTrip(manager, 'sign-in/social');
      expect(location.href).toBe(AFTER);
      expect(await sessionUser(manager, cookies)).toMatchObject({ email: 'member-5-a1@placeholder.invalid' });
      const rows = await accountRows(knex);
      expect(rows).toHaveLength(1);
      expect(rows[0].account_id).toBe('member-5');
      expect(tokenColumns(rows[0])).toEqual(ALL_NULL);
    }
    // The stop sits at the store, never around getToken: both readers got every token and raw.
    expect(seen.getToken[0]).toMatchObject({ code: 'code-1' });
    expect(seen.getUserInfo[0]).toMatchObject({ accessToken: S.accessToken, refreshToken: S.refreshToken, idToken: S.idToken });
    expect((seen.getUserInfo[0]!.raw as any).access_token).toBe(S.raw);
    expect(seen.accountSubject[0]!.tokens).toMatchObject({ accessToken: S.accessToken });
    const dump = await dumpStore(knex);
    for (const s of Object.values(S)) expect(dump.filter((r) => r.row.includes(s))).toEqual([]);
  });

  it('default: an explicit link stores no token either', async () => {
    const OWNER = 'linker@acme.example.test';
    const { entry: e } = entry({ id: 'member-6', email: OWNER, emailVerified: true });
    const { manager, knex } = await boot(e);
    const user = await existingUser(manager, OWNER);

    const { location } = await roundTrip(manager, 'link-social', user.cookies);
    expect(location.href).toBe(AFTER);
    const rows = await accountRows(knex);
    expect(rows.map((r: any) => r.user_id)).toEqual([user.id]);
    expect(tokenColumns(rows[0])).toEqual(ALL_NULL);
    const dump = await dumpStore(knex);
    for (const s of Object.values(S)) expect(dump.filter((r) => r.row.includes(s))).toEqual([]);
  });

  it('default: linking an already-bound identity again (the link update, not a create) stores no token', async () => {
    const OWNER = 'relinker@acme.example.test';
    const { entry: e, seen } = entry({ id: 'member-10', email: OWNER, emailVerified: true });
    const { manager, knex } = await boot(e);
    const user = await existingUser(manager, OWNER);

    await roundTrip(manager, 'link-social', user.cookies);
    const first = await accountRows(knex);
    expect(first).toHaveLength(1);

    // Same identity, same person: the vendor finds the binding and UPDATES it with the
    // answered tokens (link-account.mjs, the existingAccount branch), so only the
    // account.update.before stop keeps them out.
    const { location } = await roundTrip(manager, 'link-social', user.cookies);
    expect(location.href).toBe(AFTER);
    expect(seen.getToken).toHaveLength(2);
    const rows = await accountRows(knex);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(first[0].id);
    expect(rows[0].user_id).toBe(user.id);
    expect(tokenColumns(rows[0])).toEqual(ALL_NULL);
    const dump = await dumpStore(knex);
    for (const s of Object.values(S)) expect(dump.filter((r) => r.row.includes(s))).toEqual([]);
  });

  it('storeTokens: true: the answered tokens land, on the sign-in and on the link', async () => {
    const { entry: e } = entry({ id: 'member-7', email: 'member-7-b2@placeholder.invalid' }, { storeTokens: true });
    const { manager, knex } = await boot(e);
    await roundTrip(manager, 'sign-in/social');
    const rows = await accountRows(knex);
    expect(tokenColumns(rows[0])).toEqual(ALL_SET);
    expect(rows[0].access_token).toBe(S.accessToken);
    expect(rows[0].refresh_token).toBe(S.refreshToken);
    expect(rows[0].id_token).toBe(S.idToken);

    const OWNER = 'linker-2@acme.example.test';
    const linked = entry({ id: 'member-8', email: OWNER, emailVerified: true }, { storeTokens: true });
    const second = await boot(linked.entry);
    const user = await existingUser(second.manager, OWNER);
    await roundTrip(second.manager, 'link-social', user.cookies);
    const linkedRows = await accountRows(second.knex);
    expect(tokenColumns(linkedRows[0])).toEqual(ALL_SET);
  });

  it('withdrawing the opt-in: the next sign-in writes NULL over the tokens an earlier one stored', async () => {
    const { entry: e } = entry({ id: 'member-9', email: 'member-9-c3@placeholder.invalid' }, { storeTokens: true });
    const { manager, knex } = await boot(e);
    await roundTrip(manager, 'sign-in/social');
    expect(tokenColumns((await accountRows(knex))[0])).toEqual(ALL_SET);

    const { storeTokens: _optIn, ...withoutOptIn } = e;
    manager.applyConfigPatch({ oidcProviders: [withoutOptIn] });
    const { location } = await roundTrip(manager, 'sign-in/social');
    expect(location.href).toBe(AFTER);
    const rows = await accountRows(knex);
    expect(rows).toHaveLength(1);
    expect(tokenColumns(rows[0])).toEqual(ALL_NULL);
  });
});

describe('③ authorizationUrlParams on the authorization URL (ADR-0166 D2)', () => {
  it('reaches the URL, and a request\'s own value wins for a name both carry', async () => {
    const { entry: e } = entry(
      { id: 'member-10', email: 'member-10-d4@placeholder.invalid' },
      { authorizationUrlParams: { appid: 'corp-app', agentid: '1000002' } },
    );
    const { manager } = await boot(e);

    const plain = await begin(manager, 'sign-in/social');
    expect(`${plain.url.origin}${plain.url.pathname}`).toBe(`${IDP}/authorize`);
    expect(plain.url.searchParams.get('appid')).toBe('corp-app');
    expect(plain.url.searchParams.get('agentid')).toBe('1000002');

    const overridden = await begin(manager, 'sign-in/social', [], { additionalParams: { agentid: '1000003' } });
    expect(overridden.url.searchParams.get('appid')).toBe('corp-app');
    expect(overridden.url.searchParams.getAll('agentid')).toEqual(['1000003']);
  });
});

describe('④ an entry an auth:configure handler contributes is served through the real boot path (ADR-0166 D2)', () => {
  it('AuthPlugin.init sees the handler\'s entry: the start URL is the entry\'s, and each function is called', async () => {
    const { engine, knex } = await store();
    const { entry: contributed, seen } = entry({ id: 'member-11', email: 'member-11-e5@placeholder.invalid' });
    const ctx = {
      registerService: vi.fn(),
      getService: vi.fn((name: string) => {
        if (name === 'data') return engine;
        if (name === 'manifest') return { register: vi.fn() };
        return undefined;
      }),
      getServices: vi.fn(() => new Map()),
      hook: vi.fn(),
      // What a vendor package's handler does: add its entry to the draft, in place.
      trigger: vi.fn(async (name: string, draft: { oidcProviders?: OidcProviderEntry[] }) => {
        if (name === 'auth:configure') draft.oidcProviders = [...(draft.oidcProviders ?? []), contributed];
      }),
      logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
      getKernel: vi.fn(),
    };
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const plugin = new AuthPlugin({ secret: SECRET, baseUrl: ORIGIN, registerRoutes: false, dataEngine: engine } as never);
    await plugin.init(ctx as never);
    warnSpy.mockRestore();
    const manager = (plugin as unknown as { authManager: AuthManager }).authManager;
    expect(manager).toBeInstanceOf(AuthManager);

    const { location, cookies } = await roundTrip(manager, 'sign-in/social');
    expect(location.href).toBe(AFTER);
    expect(await sessionUser(manager, cookies)).toMatchObject({ email: 'member-11-e5@placeholder.invalid' });
    expect(seen.getToken).toHaveLength(1);
    expect(seen.getUserInfo).toHaveLength(1);
    expect(seen.accountSubject).toHaveLength(1);
    const rows = await accountRows(knex);
    expect(rows.map((r: any) => r.account_id)).toEqual(['member-11']);
    // The contributed entry carries a function getToken, so the stop applies on this path too.
    expect(tokenColumns(rows[0])).toEqual(ALL_NULL);
  });

  it('a handler that contributes a malformed entry stops the boot, naming the entry', async () => {
    const { engine } = await store();
    const ctx = {
      registerService: vi.fn(),
      getService: vi.fn((name: string) => (name === 'data' ? engine : name === 'manifest' ? { register: vi.fn() } : undefined)),
      getServices: vi.fn(() => new Map()),
      hook: vi.fn(),
      trigger: vi.fn(async (name: string, draft: { oidcProviders?: unknown[] }) => {
        if (name === 'auth:configure') {
          draft.oidcProviders = [
            { providerId: 'from-handler', clientId: 'c', clientSecret: 's', getUserInfo: 'return profile' },
          ];
        }
      }),
      logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
      getKernel: vi.fn(),
    };
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const plugin = new AuthPlugin({ secret: SECRET, baseUrl: ORIGIN, registerRoutes: false, dataEngine: engine } as never);
    await expect(plugin.init(ctx as never)).rejects.toThrow(/oidcProviders entry "from-handler": getUserInfo is string, not a function/);
    warnSpy.mockRestore();
  });
});
