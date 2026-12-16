// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0166 D5 (O5) — an administrator's unlink (`admin-unlink-account.ts`)
 * over a REAL store: the manager, its `sys_account` hooks, the vendor's real
 * routes for the binding and the person's own unlink, the ObjectQL engine and
 * `@objectstack/driver-sql` over better-sqlite3. Rows are read back with raw
 * SQL from the driver, below the engine. The harness is the one
 * `identity-link.real-store.test.ts` uses.
 *
 * Pinned: the administrator's unlink removes the one binding, leaves the
 * password row, writes the provider's unlink record, ends no session (the
 * person's cookie still reads their session), and records exactly one
 * `identity_unlinked` row naming the administrator: the vendor hook, which
 * keys its own record and row on `/unlink-account`, stays silent. The notice
 * is stamped with the person's organisation read from the real `sys_member`.
 * The vendor path itself is unchanged: a person's own unlink still writes the
 * same record through the hook (the path-free writer's other caller).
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
import { runAdminUnlinkAccount, type AdminUnlinkEndpointDeps } from '../admin-unlink-account.js';
import { unlinkTombstoneIdentifier } from '../implicit-account-linking.js';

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
const bindingEvents = (events: AuditEvent[]) => events.filter((e) => e.action.startsWith('identity_'));


const ADMIN = { id: 'usr_platform_admin', email: 'root@acme.example.test' };
const verificationRow = (knex: any, identifier: string) => knex('sys_verification').where({ identifier }).select('*');

function adminDeps(stack: Stack, emitted: Array<Record<string, unknown>>): AdminUnlinkEndpointDeps {
  return {
    getAuthContext: () => stack.manager.getAuthContext(),
    getDataEngine: () => stack.manager.getDataEngine(),
    getAuditSink: () => ({
      recordAuthEvent: async (event: AuditEvent) => {
        stack.events.push(event);
      },
    }),
    getMessaging: () => ({
      emit: async (input) => {
        emitted.push(input as never);
        return { delivered: 1, enqueued: 0 };
      },
    }),
    providerDisplayName: (providerId) => stack.manager.getProviderDisplayName(providerId),
  };
}

const adminPost = (body: unknown) =>
  new Request(`${ORIGIN}/api/v1/auth/admin/unlink-account`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe("an administrator removes another person's binding (ADR-0166 D5)", () => {
  it('removes the one binding, writes its unlink record, ends no session, audits once and tells the person', async () => {
    const stack = await boot();
    const { manager, knex, events } = stack;
    const user = await existingUser(manager, 'bound@acme.example.test');
    provide(PLAIN, { id: 'plain-admin-1', email: 'bound@acme.example.test', emailVerified: true });
    await roundTrip(manager, PLAIN, 'link-social', user.cookies);
    const [row] = await accountRows(knex, PLAIN);
    expect(row?.user_id).toBe(user.id);
    await knex('sys_member').insert({ id: 'mem_1', user_id: user.id, organization_id: 'org_acme', role: 'member', created_at: new Date().toISOString() });
    events.length = 0;

    const emitted: Array<Record<string, unknown>> = [];
    const res = await runAdminUnlinkAccount(adminDeps(stack, emitted), ADMIN, adminPost({ userId: user.id, accountId: row.id }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toEqual({ userId: user.id, accountId: row.id, providerId: PLAIN, notified: true });

    // The binding is gone, the password row stays.
    expect(await accountRows(knex, PLAIN)).toEqual([]);
    expect((await accountRows(knex, 'credential')).map((r: any) => r.user_id)).toEqual([user.id]);
    // The provider's unlink record, as a person's own unlink writes it.
    expect(await verificationRow(knex, unlinkTombstoneIdentifier(user.id, PLAIN))).toHaveLength(1);
    // No session ended: the person's cookie still reads their session.
    expect(await sessionUser(manager, user.cookies)).toMatchObject({ id: user.id });
    // Exactly one audit row, naming the administrator; the hook stayed silent.
    expect(bindingEvents(events)).toEqual([
      expect.objectContaining({
        action: 'identity_unlinked',
        userId: user.id,
        actor: ADMIN.id,
        context: { provider_id: PLAIN, endpoint: '/admin/unlink-account' },
      }),
    ]);
    // The notice: the person alone, in their organisation, naming the provider as its button does.
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      audience: [user.id],
      organizationId: 'org_acme',
      payload: { providerName: 'Plain-idp' },
    });
  });

  it("refuses the person's password row and their last sign-in way over the real rows; nothing is written", async () => {
    const stack = await boot();
    const { manager, knex, events } = stack;
    const user = await existingUser(manager, 'onlypw@acme.example.test');
    const [pw] = await accountRows(knex, 'credential');
    events.length = 0;
    const emitted: Array<Record<string, unknown>> = [];

    const password = await runAdminUnlinkAccount(adminDeps(stack, emitted), ADMIN, adminPost({ userId: user.id, accountId: pw.id }));
    expect(password.status).toBe(409);
    expect(password.body.error).toMatchObject({ code: 'RESOURCE_CONFLICT', details: { reason: 'password' } });

    // A person whose only row is a binding: delete the password row below the engine.
    provide(PLAIN, { id: 'plain-admin-2', email: 'onlypw@acme.example.test', emailVerified: true });
    await roundTrip(manager, PLAIN, 'link-social', user.cookies);
    await knex('sys_account').where({ id: pw.id }).delete();
    const [bound] = await accountRows(knex, PLAIN);
    events.length = 0;
    const last = await runAdminUnlinkAccount(adminDeps(stack, emitted), ADMIN, adminPost({ userId: user.id, accountId: bound.id }));
    expect(last.status).toBe(409);
    expect(last.body.error).toMatchObject({ code: 'RESOURCE_CONFLICT', details: { reason: 'last_sign_in_method' } });
    expect(await accountRows(knex, PLAIN)).toHaveLength(1);
    expect(await verificationRow(knex, unlinkTombstoneIdentifier(user.id, PLAIN))).toEqual([]);
    expect(bindingEvents(events)).toEqual([]);
    expect(emitted).toEqual([]);
  });

  it("the vendor path is unchanged: a person's own unlink still writes the same record through the hook", async () => {
    const { manager, knex } = await boot();
    const user = await existingUser(manager, 'own@acme.example.test');
    provide(PLAIN, { id: 'plain-admin-3', email: 'own@acme.example.test', emailVerified: true });
    await roundTrip(manager, PLAIN, 'link-social', user.cookies);
    const [row] = await accountRows(knex, PLAIN);
    expect(await verificationRow(knex, unlinkTombstoneIdentifier(user.id, PLAIN))).toEqual([]);

    const res = await post(manager, 'unlink-account', { accountId: row.id }, join(user.cookies));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await verificationRow(knex, unlinkTombstoneIdentifier(user.id, PLAIN))).toHaveLength(1);
  });
});
