// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [objectstack-ai/cloud#3606, ruling A] An MCP access token is revoked through
 * the OAuth consent it was minted under (`mcp-token-revocation.ts`).
 *
 * Every reading is taken off a REAL `AuthManager` — the then-installed
 * `@better-auth/oauth-provider` 1.7.12 with this package's own options — on a
 * real `ObjectQL` over `@objectstack/driver-sql` + better-sqlite3, driven
 * through `handleRequest`, the seam the revoke answer lives on: DCR → sign-up
 * → authorize (PKCE S256, `resource` = the MCP URL) → consent → token →
 * revoke. The client is a DCR public client (`token_endpoint_auth_method:
 * none`), the shape the cloud tenant rig measured. The stored rows are read
 * at DRIVER level, below every read mask.
 *
 * What the ruling binds, and the leg that pins each:
 *
 *  - revoking the access token with `client_id` only answers 200, deletes the
 *    consent and the refresh family, and the same bearer is refused by
 *    `verifyMcpAccessToken` — which the MCP route answers with a 401
 *    (`@objectstack/runtime` `http-dispatcher.mcp-oauth.test.ts`, "invalid /
 *    expired JWT bearer → 401", pins that a refused bearer is a 401 there);
 *  - better-auth's own `delete-consent` (which the Console does not call; it
 *    withdraws through `authorized-clients-withdraw.ts`) refuses the same
 *    bearer, with no extra write;
 *  - a revoke sent by ANOTHER client answers 200 and the owner's token works;
 *  - a `token_type_hint` naming another token type does not end the search
 *    (RFC 7009 §2.1): the MCP access token is revoked all the same;
 *  - an unknown or invalid token answers 200 (RFC 7009 §2.2), while a request
 *    the provider refuses before it looks at the token keeps its refusal;
 *  - a store error in the consent read refuses (fail closed);
 *  - a store error while revoking is handed to the caller as a 503
 *    (RFC 7009 §2.2.1);
 *  - a token minted before its consent was granted again stays refused;
 *  - a server-only `skip_consent` client keeps the provider's honest
 *    `unsupported_token_type` and is admitted without a consent row;
 *  - one person, one client, consents in two organizations: revoking the
 *    grant of one deletes that organization's whole refresh family (every
 *    rotation of it) and leaves the other organization's family refreshing;
 *    a refresh row with no organization dies on every withdraw (fail closed);
 *    a rotation racing the revoke does not leave a live successor behind;
 *  - the password-change rule reads a token's issue time in milliseconds off
 *    the claim its authorization server signs in: in the second of a change,
 *    a token minted after it is admitted and one minted before it refused; a
 *    token with no claim, or an unreadable one, keeps the whole-second
 *    refusal, and a claim later than the second of `iat` (a mint that crossed
 *    a second boundary) reads as that second's last millisecond.
 */

import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AuthManager } from './auth-manager.js';
// The SSO discovery egress guard the source loads with a dynamic import, paid
// here, during collection (check-test-source-alias, "The source reach").
import '@objectstack/core/egress';
import { authIdentityObjects } from './manifest.js';
import { decodeJwt } from 'jose';
import {
  issuedAtMsAccessTokenClaim,
  MCP_ISSUED_AT_MS_CLAIM,
  mcpConsentAdmits,
  mcpTokenIssuedAtMs,
  revokeMcpGrant,
  UNKNOWN_TOKEN_DESCRIPTIONS,
  type OAuthGrantStore,
} from './mcp-token-revocation.js';
import { readCredentialChangedAt } from './credential-change-ends-prior-access.js';

const BASE = 'http://localhost:3000';
const AUTH = `${BASE}/api/v1/auth`;
const MCP_RESOURCE = `${BASE}/api/v1/mcp`;
const SECRET = 'test-secret-at-least-32-chars-long-30345';
const PASSWORD = 'S3cure!Passw0rd-30345';
const REDIRECT_URI = 'http://localhost:56789/callback';
const SCOPE = 'openid profile email offline_access data:read';
// RFC 7636 Appendix B verifier/challenge pair.
const PKCE_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const PKCE_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const SYS = { context: { isSystem: true } } as const;

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  while (engines.length) {
    try {
      await (engines.pop() as unknown as { destroy?(): Promise<void> })?.destroy?.();
    } catch {
      /* noop */
    }
  }
});

const cookiesOf = (res: Response): string =>
  (res.headers.getSetCookie?.() ?? [res.headers.get('set-cookie') ?? ''])
    .map((c) => c.split(';')[0]!)
    .filter(Boolean)
    .join('; ');

/** A real AuthManager with its embedded authorization server and DCR on, over a real engine. */
async function rig() {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const engine = new ObjectQL();
  engines.push(engine);
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of authIdentityObjects) {
    engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  }
  await engine.syncSchemas();
  vi.spyOn((engine as any).logger, 'info').mockImplementation(() => undefined);

  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: BASE,
    dataEngine: engine as never,
    plugins: { oidcProvider: true, dynamicClientRegistration: true },
  } as never);

  const send = (request: Request) => manager.handleRequest(request);
  const postJson = (path: string, body: unknown, cookie?: string) =>
    send(new Request(`${AUTH}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }));
  const postForm = (path: string, params: Record<string, string>, headers: Record<string, string> = {}) =>
    send(new Request(`${AUTH}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams(params).toString(),
    }));

  /** Every stored row of `object`, read at DRIVER level. */
  const rowsAtRest = async (object: string): Promise<Record<string, any>[]> => {
    const found = await (driver as any).find(object, { where: {} });
    return (Array.isArray(found) ? found : [found]).filter(Boolean);
  };

  async function registerClient(): Promise<string> {
    const res = await postJson('/oauth2/register', {
      client_name: 'Claude Code (test)',
      redirect_uris: [REDIRECT_URI],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      application_type: 'native',
      scope: SCOPE,
    });
    const body: any = await res.json().catch(() => null);
    expect(res.status, JSON.stringify(body)).toBe(201);
    return body.client_id as string;
  }

  async function signUp(email: string): Promise<string> {
    const res = await postJson('/sign-up/email', { email, password: PASSWORD, name: 'Mia' });
    expect(res.status, await res.clone().text()).toBe(200);
    return cookiesOf(res);
  }

  /** Authorize as the signed-in user; through the consent page when one is shown. Answers the code. */
  async function authorize(clientId: string, cookie: string): Promise<{ code: string; prompted: boolean }> {
    const url = new URL(`${AUTH}/oauth2/authorize`);
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', REDIRECT_URI);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', SCOPE);
    url.searchParams.set('state', 'st');
    url.searchParams.set('code_challenge', PKCE_CHALLENGE);
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('resource', MCP_RESOURCE);
    const res = await send(new Request(url.toString(), { headers: { cookie } }));
    let location = res.headers.get('location') ?? '';
    expect(location, `authorize answered ${res.status} with no redirect: ${await res.clone().text()}`).toBeTruthy();
    const prompted = location.includes('/oauth/consent');
    if (prompted) {
      const consent = await postJson('/oauth2/consent', { accept: true, oauth_query: location.slice(location.indexOf('?')) }, cookie);
      const body: any = await consent.json().catch(() => null);
      location = body?.redirect_uri ?? body?.url ?? '';
      expect(location, `consent did not produce a redirect: ${JSON.stringify(body)}`).toBeTruthy();
    }
    const code = new URL(location).searchParams.get('code');
    expect(code, `no authorization code: ${location}`).toBeTruthy();
    return { code: code!, prompted };
  }

  async function exchange(clientId: string, code: string) {
    const res = await postForm('/oauth2/token', {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      client_id: clientId,
      code_verifier: PKCE_VERIFIER,
      resource: MCP_RESOURCE,
    });
    const body: any = await res.json().catch(() => null);
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body?.access_token && body?.refresh_token, JSON.stringify(body)).toBeTruthy();
    return body as { access_token: string; refresh_token: string };
  }

  /** A DCR public client, a signed-up user, a first consent and the tokens it earns. */
  async function connect(email = 'mia@acme.example.com') {
    const clientId = await registerClient();
    const cookie = await signUp(email);
    const { code, prompted } = await authorize(clientId, cookie);
    expect(prompted, 'a first connect shows the consent page').toBe(true);
    return { clientId, cookie, ...(await exchange(clientId, code)) };
  }

  const revoke = (params: Record<string, string>, headers?: Record<string, string>) =>
    postForm('/oauth2/revoke', params, headers);

  /** A refresh-token grant: the provider's own answer, status and body. */
  const refresh = async (clientId: string, refreshToken: string) => {
    const res = await postForm('/oauth2/token', {
      grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, resource: MCP_RESOURCE,
    });
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };

  /**
   * Makes the signed-in user a member of a new organization and that
   * organization the session's active one, so the next consent binds it.
   * (`/organization/create` is refused under this rig's single posture, so the
   * organization and the membership are written directly; `set-active` is the
   * real door, and it checks the membership.)
   */
  async function enterOrganization(cookie: string, slug: string): Promise<string> {
    const [session]: any[] = (await rowsAtRest('sys_session')).filter((row) => cookie.includes(String(row.token)));
    const userId = session?.user_id ?? (await rowsAtRest('sys_user'))[0]?.id;
    const org: any = await (engine as any).insert('sys_organization', { name: slug, slug }, SYS);
    await (engine as any).insert('sys_member', { organization_id: org.id, user_id: userId, role: 'member' }, SYS);
    const res = await postJson('/organization/set-active', { organizationId: org.id }, cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    return String(org.id);
  }

  /** better-auth's storage adapter: the store every revoke door hands `revokeMcpGrant`. */
  const store = async (): Promise<OAuthGrantStore> => (await (manager as any).getAuthContext()).adapter;

  return {
    engine, driver, manager, send, postJson, postForm, rowsAtRest, registerClient, signUp, authorize, exchange, connect, revoke,
    refresh, enterOrganization, store,
  };
}

const bodyOf = async (res: Response) => ({ status: res.status, body: await res.clone().json().catch(() => res.clone().text()) });

describe('[ruling A] /oauth2/revoke revokes an MCP access token through its consent', () => {
  it('⭐ a DCR public client revokes its access token with `client_id` only → 200, and the same bearer is refused', async () => {
    const r = await rig();
    const { clientId, cookie, access_token, refresh_token } = await r.connect();
    expect(await r.manager.verifyMcpAccessToken(access_token), 'the control: the bearer verifies before the revoke')
      .toMatchObject({ clientId });
    expect(await r.rowsAtRest('sys_oauth_consent')).toHaveLength(1);
    expect(await r.rowsAtRest('sys_oauth_refresh_token')).toHaveLength(1);

    const res = await r.revoke({ token: access_token, token_type_hint: 'access_token', client_id: clientId });
    expect(await bodyOf(res)).toEqual({ status: 200, body: null });

    expect(await r.manager.verifyMcpAccessToken(access_token), 'the revoked bearer is refused').toBeNull();
    expect(await r.rowsAtRest('sys_oauth_consent'), 'the consent is deleted').toEqual([]);
    expect(await r.rowsAtRest('sys_oauth_refresh_token'), 'the refresh family is deleted').toEqual([]);
    // The refresh token minted under the grant mints nothing any more.
    const refreshed = await r.postForm('/oauth2/token', {
      grant_type: 'refresh_token', refresh_token, client_id: clientId, resource: MCP_RESOURCE,
    });
    expect(refreshed.status).toBe(400);
    // The accepted cost: the next connect asks for consent again.
    expect((await r.authorize(clientId, cookie)).prompted).toBe(true);
  }, 60_000);

  it('the hint is not needed, and a second revoke of the same token is a 200 that changes nothing', async () => {
    const r = await rig();
    const { clientId, access_token } = await r.connect();
    expect((await r.revoke({ token: access_token, client_id: clientId })).status).toBe(200);
    expect(await r.manager.verifyMcpAccessToken(access_token)).toBeNull();
    expect((await r.revoke({ token: access_token, client_id: clientId })).status).toBe(200);
  }, 60_000);

  it('a hint naming another token type does not end the search: the MCP access token is still revoked (RFC 7009 §2.1)', async () => {
    const r = await rig();
    const { clientId, access_token } = await r.connect();
    expect(await r.manager.verifyMcpAccessToken(access_token), 'the control').toMatchObject({ clientId });

    const res = await r.revoke({ token: access_token, token_type_hint: 'refresh_token', client_id: clientId });
    expect(await bodyOf(res)).toEqual({ status: 200, body: null });
    expect(await r.manager.verifyMcpAccessToken(access_token), 'the revoked bearer is refused').toBeNull();
    expect(await r.rowsAtRest('sys_oauth_consent'), 'the consent is deleted').toEqual([]);
    expect(await r.rowsAtRest('sys_oauth_refresh_token'), 'the refresh family is deleted').toEqual([]);
  }, 60_000);

  it('under that hint, ANOTHER client\'s revoke still answers 200 and changes nothing', async () => {
    const r = await rig();
    const { clientId, access_token } = await r.connect();
    const intruder = await r.registerClient();
    const res = await r.revoke({ token: access_token, token_type_hint: 'refresh_token', client_id: intruder });
    expect(await bodyOf(res)).toEqual({ status: 200, body: null });
    expect(await r.manager.verifyMcpAccessToken(access_token)).toMatchObject({ clientId });
    expect(await r.rowsAtRest('sys_oauth_consent')).toHaveLength(1);
  }, 60_000);

  it('better-auth\'s own `delete-consent` refuses the same bearer on the next request, with no extra write', async () => {
    const r = await rig();
    const { clientId, cookie, access_token } = await r.connect();
    const listed = await r.send(new Request(`${AUTH}/oauth2/get-consents`, { headers: { cookie } }));
    const consents: any[] = await listed.json();
    expect(consents.map((c) => c.clientId)).toEqual([clientId]);

    const res = await r.postJson('/oauth2/delete-consent', { id: consents[0].id }, cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await r.manager.verifyMcpAccessToken(access_token)).toBeNull();
  }, 60_000);

  it('a revoke sent by ANOTHER client answers 200 and the owner\'s token still works', async () => {
    const r = await rig();
    const { clientId, access_token } = await r.connect();
    const intruder = await r.registerClient();

    const res = await r.revoke({ token: access_token, token_type_hint: 'access_token', client_id: intruder });
    expect(await bodyOf(res)).toEqual({ status: 200, body: null });
    expect(await r.manager.verifyMcpAccessToken(access_token)).toMatchObject({ clientId });
    expect(await r.rowsAtRest('sys_oauth_consent')).toHaveLength(1);
    expect(await r.rowsAtRest('sys_oauth_refresh_token')).toHaveLength(1);
  }, 60_000);

  it('a token minted before its consent was granted again stays refused; the new grant\'s token works', async () => {
    const r = await rig();
    const { clientId, cookie, access_token } = await r.connect();
    expect((await r.revoke({ token: access_token, client_id: clientId })).status).toBe(200);

    // The person connects again a few seconds later: a NEW consent row.
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(Date.now() + 5_000);
    const { code, prompted } = await r.authorize(clientId, cookie);
    expect(prompted).toBe(true);
    const fresh = await r.exchange(clientId, code);
    expect(await r.rowsAtRest('sys_oauth_consent')).toHaveLength(1);

    expect(await r.manager.verifyMcpAccessToken(fresh.access_token)).toMatchObject({ clientId });
    expect(await r.manager.verifyMcpAccessToken(access_token), 'the old grant\'s token').toBeNull();
  }, 60_000);
});

describe('[ruling A] what /oauth2/revoke answers for a token it cannot act on', () => {
  it('an unknown or invalid token answers 200 (RFC 7009 §2.2), with any hint or none', async () => {
    const r = await rig();
    const clientId = await r.registerClient();
    for (const hint of ['access_token', 'refresh_token', undefined]) {
      for (const token of ['garbage', 'a.b.c', 'eyJhbGciOiJub25lIn0.e30.']) {
        const res = await r.revoke({ token, client_id: clientId, ...(hint ? { token_type_hint: hint } : {}) });
        expect(await bodyOf(res), `token ${token}, hint ${hint}`).toEqual({ status: 200, body: null });
      }
    }
  }, 60_000);

  it('every description it answers 200 for is one the installed provider still writes', async () => {
    // The closed list keys on the provider's own words. A bump that rewords
    // one must red here, not turn its refusal into a silent 400.
    const distDir = path.dirname(createRequire(import.meta.url).resolve('@better-auth/oauth-provider'));
    const files = fs.readdirSync(distDir).filter((f) => f.endsWith('.mjs'));
    expect(files.length, `no dist sources found under ${distDir}`).toBeGreaterThan(0);
    const dist = files.map((f) => fs.readFileSync(path.join(distDir, f), 'utf8')).join('\n');
    expect(dist.includes('JWT access tokens are self-contained and cannot be revoked server-side'), 'positive control').toBe(true);
    for (const description of UNKNOWN_TOKEN_DESCRIPTIONS) {
      expect(dist.includes(`error_description: "${description}"`), description).toBe(true);
    }
  });

  it('a request the provider refuses before it reads the token keeps its refusal', async () => {
    const r = await rig();
    const { access_token } = await r.connect();
    // No client at all: the provider's 401 stands.
    expect((await r.revoke({ token: access_token, token_type_hint: 'access_token' })).status).toBe(401);
    // An unknown client: refused as an invalid client, never answered 200.
    const unknown = await r.revoke({ token: access_token, token_type_hint: 'access_token', client_id: 'no-such-client' });
    expect(unknown.status).toBeGreaterThanOrEqual(400);
    expect((await bodyOf(unknown)).body).toMatchObject({ error: 'invalid_client' });
    // An empty token: a malformed request, still 400.
    const clientId = await r.registerClient();
    expect((await r.revoke({ token: '', client_id: clientId })).status).toBe(400);
    // And nothing was revoked by any of them.
    expect(await r.rowsAtRest('sys_oauth_consent')).toHaveLength(1);
  }, 60_000);
});

describe('[ruling A] store errors', () => {
  it('a store error in the consent read refuses the bearer (fail closed)', async () => {
    const r = await rig();
    const { clientId, access_token } = await r.connect();
    const original = (r.driver as any).find.bind(r.driver);
    const failing = vi.spyOn(r.driver as any, 'find').mockImplementation(async (object: unknown, ...rest: unknown[]) => {
      if (object === 'sys_oauth_consent') throw new Error('consent store unreachable');
      return original(object, ...rest);
    });
    expect(await r.manager.verifyMcpAccessToken(access_token)).toBeNull();
    failing.mockRestore();
    expect(await r.manager.verifyMcpAccessToken(access_token), 'the control: the store answers again').toMatchObject({ clientId });
  }, 60_000);

  it('a store error while revoking is handed to the caller as a 503 (RFC 7009 §2.2.1), and a retry completes the revoke', async () => {
    const r = await rig();
    const { clientId, access_token } = await r.connect();
    const failing = vi.spyOn(r.driver as any, 'delete').mockRejectedValue(new Error('store unreachable'));
    const res = await r.revoke({ token: access_token, token_type_hint: 'access_token', client_id: clientId });
    expect(await bodyOf(res)).toMatchObject({ status: 503, body: { error: 'server_error' } });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await r.manager.verifyMcpAccessToken(access_token), 'nothing was revoked, and the client was told').toMatchObject({ clientId });
    failing.mockRestore();
    expect((await r.revoke({ token: access_token, token_type_hint: 'access_token', client_id: clientId })).status).toBe(200);
    expect(await r.manager.verifyMcpAccessToken(access_token)).toBeNull();
  }, 60_000);
});

describe('[ruling A, step 5] a server-only `skip_consent` client', () => {
  it('has no consent row, is admitted without one, and keeps the honest `unsupported_token_type`', async () => {
    const r = await rig();
    const clientId = await r.registerClient();
    const [app] = (await r.rowsAtRest('sys_oauth_application')).filter((row) => row.client_id === clientId);
    await (r.engine as any).update('sys_oauth_application', { id: app!.id, skip_consent: true }, SYS);
    const cookie = await r.signUp('ops@acme.example.com');
    const { code, prompted } = await r.authorize(clientId, cookie);
    expect(prompted, 'a skip_consent client is never shown the consent page').toBe(false);
    const { access_token } = await r.exchange(clientId, code);
    expect(await r.rowsAtRest('sys_oauth_consent')).toEqual([]);

    expect(await r.manager.verifyMcpAccessToken(access_token)).toMatchObject({ clientId });
    const res = await r.revoke({ token: access_token, token_type_hint: 'access_token', client_id: clientId });
    const provider = await bodyOf(res);
    expect(provider).toMatchObject({ status: 400, body: { error: 'unsupported_token_type' } });
    // Under a hint naming another token type, the same honest answer, word for word.
    const hinted = await r.revoke({ token: access_token, token_type_hint: 'refresh_token', client_id: clientId });
    expect(await bodyOf(hinted)).toEqual(provider);
    expect(await r.manager.verifyMcpAccessToken(access_token)).toMatchObject({ clientId });
  }, 60_000);
});

describe("an MCP access token issued before the account's password changed", () => {
  it('is refused at the MCP door whatever its grant, and the token the app refreshes into admits', async () => {
    const r = await rig();
    // A client the person consented to, and a server-only one.
    const { clientId, cookie, access_token, refresh_token } = await r.connect();
    const serverOnly = await r.registerClient();
    const [app] = (await r.rowsAtRest('sys_oauth_application')).filter((row) => row.client_id === serverOnly);
    await (r.engine as any).update('sys_oauth_application', { id: app!.id, skip_consent: true }, SYS);
    const { code } = await r.authorize(serverOnly, cookie);
    const server = await r.exchange(serverOnly, code);
    expect(await r.manager.verifyMcpAccessToken(access_token)).toMatchObject({ clientId });
    expect(await r.manager.verifyMcpAccessToken(server.access_token)).toMatchObject({ clientId: serverOnly });

    // Two seconds on, past the sign-up's own write of the password, the person changes it.
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(Date.now() + 2_000);
    const changed = await r.postJson('/change-password', { currentPassword: PASSWORD, newPassword: `${PASSWORD}-changed` }, cookie);
    expect(changed.status, await changed.clone().text()).toBe(200);

    expect(await r.manager.verifyMcpAccessToken(access_token), 'issued before the change').toBeNull();
    expect(await r.manager.verifyMcpAccessToken(server.access_token), 'issued before the change').toBeNull();

    // The change keeps the grants: each app refreshes into a token issued after it.
    vi.setSystemTime(Date.now() + 1_000);
    for (const [client, refreshToken] of [[clientId, refresh_token], [serverOnly, server.refresh_token]] as const) {
      const refreshed = await r.refresh(client, refreshToken);
      expect(refreshed.status, JSON.stringify(refreshed.body)).toBe(200);
      expect(await r.manager.verifyMcpAccessToken(refreshed.body.access_token)).toMatchObject({ clientId: client });
    }
  }, 60_000);
});

describe("the password-change rule reads an MCP token's issue time in milliseconds (security#2, option (a))", () => {
  /**
   * One second, frozen per step: a token minted 100 ms into it, the password
   * changed 400 ms into it, a token minted 900 ms into it. Both tokens carry
   * the same whole-second `iat`; only the signed claim tells them apart.
   */
  async function sameSecond() {
    const r = await rig();
    const { clientId, cookie, refresh_token } = await r.connect();
    vi.useFakeTimers({ toFake: ['Date'] });
    const second = (Math.floor(Date.now() / 1000) + 3) * 1000;

    vi.setSystemTime(second + 100);
    const before = await r.refresh(clientId, refresh_token);
    expect(before.status, JSON.stringify(before.body)).toBe(200);

    vi.setSystemTime(second + 400);
    const changed = await r.postJson('/change-password', { currentPassword: PASSWORD, newPassword: `${PASSWORD}-changed` }, cookie);
    expect(changed.status, await changed.clone().text()).toBe(200);
    const auth: any = await (r.manager as any).getAuthContext();
    const userId = String(decodeJwt(before.body.access_token).sub);
    expect(await readCredentialChangedAt(auth.internalAdapter, userId), 'the change, in ms').toBe(second + 400);

    vi.setSystemTime(second + 900);
    const after = await r.refresh(clientId, before.body.refresh_token);
    expect(after.status, JSON.stringify(after.body)).toBe(200);

    /** The door's own read on `token`'s grant, with `claim` in place of the one it was signed with. */
    const admitsWithClaim = (token: string, claim: unknown) =>
      mcpConsentAdmits(auth.adapter, { clientId, userId }, decodeJwt(token).iat, auth.internalAdapter, claim);
    return { r, second, before: before.body.access_token as string, after: after.body.access_token as string, admitsWithClaim };
  }

  it('⭐ a token minted in the second of the change, AFTER it, is admitted', async () => {
    const { r, second, after } = await sameSecond();
    expect(decodeJwt(after)).toMatchObject({ iat: second / 1000, [MCP_ISSUED_AT_MS_CLAIM]: second + 900 });
    expect(await r.manager.verifyMcpAccessToken(after), 'minted after the change').not.toBeNull();
  }, 60_000);

  it('⭐ a token minted in the second of the change, BEFORE it, is refused', async () => {
    const { r, second, before } = await sameSecond();
    expect(decodeJwt(before)).toMatchObject({ iat: second / 1000, [MCP_ISSUED_AT_MS_CLAIM]: second + 100 });
    expect(await r.manager.verifyMcpAccessToken(before), 'minted before the change').toBeNull();
  }, 60_000);

  it('a token with no claim (minted before the claim shipped) keeps the whole-second refusal in the second of the change', async () => {
    const { after, admitsWithClaim } = await sameSecond();
    expect(await admitsWithClaim(after, decodeJwt(after)[MCP_ISSUED_AT_MS_CLAIM]), 'control: the claim it was signed with').toBe(true);
    expect(await admitsWithClaim(after, undefined), 'no claim').toBe(false);
  }, 60_000);

  it('an unreadable claim falls back to the whole-second refusal, never to an admit', async () => {
    const { second, after, admitsWithClaim } = await sameSecond();
    for (const claim of [
      String(second + 900), // not a number
      second + 900.5, // not whole milliseconds
      second + 1_900.5, // later than the second its `iat` names, and not whole milliseconds
      String(second + 1_900), // later than it, and not a number
      second - 100, // earlier than the second its `iat` names
      second - 1, // earlier by one millisecond
      Number.NaN,
      Number.POSITIVE_INFINITY,
      null,
      {},
    ]) {
      expect(await admitsWithClaim(after, claim), `claim ${JSON.stringify(claim)}`).toBe(false);
    }
  }, 60_000);

  /**
   * One refresh whose mint crosses a second boundary: the provider reads the
   * clock for `iat` at `iatMs`, and the clock moves to `claimMs` while it
   * awaits its read of the resource policy, before it asks for the claims.
   * `during` runs at that same await, before the clock moves.
   */
  async function refreshAcross(
    r: Awaited<ReturnType<typeof rig>>, clientId: string, refreshToken: string, iatMs: number, claimMs: number,
    during?: () => Promise<void>,
  ): Promise<{ access_token: string; refresh_token: string }> {
    const driver = r.driver as any;
    const findOne = driver.findOne;
    let crossed = 0;
    driver.findOne = async function (object: string, ...rest: unknown[]) {
      const row = await findOne.call(this, object, ...rest);
      if (object === 'sys_oauth_resource' && crossed++ === 0) {
        await during?.();
        vi.setSystemTime(claimMs);
      }
      return row;
    };
    try {
      vi.setSystemTime(iatMs);
      const refreshed = await r.refresh(clientId, refreshToken);
      expect(refreshed.status, JSON.stringify(refreshed.body)).toBe(200);
      expect(crossed, 'the provider read the resource policy').toBeGreaterThan(0);
      expect(decodeJwt(refreshed.body.access_token), 'the clock moved between the two reads')
        .toMatchObject({ iat: Math.floor(iatMs / 1000), [MCP_ISSUED_AT_MS_CLAIM]: claimMs });
      return refreshed.body;
    } finally {
      driver.findOne = findOne;
    }
  }

  /** A connected client, `Date` frozen, a whole second a little ahead, and the password change as a step. */
  async function frozen() {
    const r = await rig();
    const { clientId, cookie, refresh_token } = await r.connect();
    vi.useFakeTimers({ toFake: ['Date'] });
    const second = (Math.floor(Date.now() / 1000) + 3) * 1000;
    const changePasswordAt = async (ms: number) => {
      vi.setSystemTime(ms);
      const changed = await r.postJson('/change-password', { currentPassword: PASSWORD, newPassword: `${PASSWORD}-changed` }, cookie);
      expect(changed.status, await changed.clone().text()).toBe(200);
      const auth: any = await (r.manager as any).getAuthContext();
      const userId = String((await r.rowsAtRest('sys_user'))[0]!.id);
      expect(await readCredentialChangedAt(auth.internalAdapter, userId), 'the change, in ms').toBe(ms);
    };
    return { r, clientId, refresh_token, second, changePasswordAt };
  }

  it.each([
    ['just past the second of its `iat`', 1_000],
    ['several seconds past it, on a loaded server', 4_250],
  ])('⭐ a token minted after the change, whose claim is %s, is admitted', async (_where, claimOffset) => {
    const { r, clientId, refresh_token, second, changePasswordAt } = await frozen();
    await changePasswordAt(second + 289);
    const minted = await refreshAcross(r, clientId, refresh_token, second + 995, second + claimOffset);
    expect(await r.manager.verifyMcpAccessToken(minted.access_token), 'minted after the change').toMatchObject({ clientId });
  }, 60_000);

  it('⭐ the change in the last millisecond of the second still admits it, and a change one millisecond later refuses it', async () => {
    const last = await frozen();
    await last.changePasswordAt(last.second + 999);
    const after = await refreshAcross(last.r, last.clientId, last.refresh_token, last.second + 999, last.second + 1_000);
    expect(await last.r.manager.verifyMcpAccessToken(after.access_token), 'minted after the change').not.toBeNull();

    // The change is in the next second, before the claim was written: the
    // claim is never read as late as it is.
    const next = await frozen();
    const crossing = await refreshAcross(next.r, next.clientId, next.refresh_token, next.second + 995, next.second + 1_500,
      () => next.changePasswordAt(next.second + 1_000));
    expect(await next.r.manager.verifyMcpAccessToken(crossing.access_token), 'the change is in a later second than `iat`').toBeNull();
  }, 60_000);

  it('⭐ a token whose mint crossed a second BEFORE the change is refused', async () => {
    const { r, clientId, refresh_token, second, changePasswordAt } = await frozen();
    const minted = await refreshAcross(r, clientId, refresh_token, second + 995, second + 1_000);
    expect(await r.manager.verifyMcpAccessToken(minted.access_token), 'control: no change yet').toMatchObject({ clientId });
    await changePasswordAt(second + 1_001);
    expect(await r.manager.verifyMcpAccessToken(minted.access_token), 'minted before the change').toBeNull();
  }, 60_000);

  it('a mint already running when the password changed is judged on its claim, in one second or across two', async () => {
    for (const claimOffset of [900, 1_000]) {
      const { r, clientId, refresh_token, second, changePasswordAt } = await frozen();
      const minted = await refreshAcross(r, clientId, refresh_token, second + 100, second + claimOffset,
        () => changePasswordAt(second + 400));
      expect(await r.manager.verifyMcpAccessToken(minted.access_token), `claim at +${claimOffset} ms`).toMatchObject({ clientId });
    }
  }, 60_000);

  it('a token admitted without a consent row keeps the whole-second rule', async () => {
    const r = await rig();
    const { cookie } = await r.connect();
    const serverOnly = await r.registerClient();
    const [app] = (await r.rowsAtRest('sys_oauth_application')).filter((row) => row.client_id === serverOnly);
    await (r.engine as any).update('sys_oauth_application', { id: app!.id, skip_consent: true }, SYS);
    const { code } = await r.authorize(serverOnly, cookie);
    const { refresh_token } = await r.exchange(serverOnly, code);
    expect((await r.rowsAtRest('sys_oauth_consent')).some((row) => row.client_id === serverOnly), 'no consent row').toBe(false);

    vi.useFakeTimers({ toFake: ['Date'] });
    const second = (Math.floor(Date.now() / 1000) + 3) * 1000;
    vi.setSystemTime(second + 400);
    const changed = await r.postJson('/change-password', { currentPassword: PASSWORD, newPassword: `${PASSWORD}-changed` }, cookie);
    expect(changed.status, await changed.clone().text()).toBe(200);

    vi.setSystemTime(second + 900);
    const sameSecondAfter = await r.refresh(serverOnly, refresh_token);
    expect(sameSecondAfter.status, JSON.stringify(sameSecondAfter.body)).toBe(200);
    expect(decodeJwt(sameSecondAfter.body.access_token)).toMatchObject({ iat: second / 1000, [MCP_ISSUED_AT_MS_CLAIM]: second + 900 });
    expect(await r.manager.verifyMcpAccessToken(sameSecondAfter.body.access_token), 'minted after the change, in its second').toBeNull();

    // Control: the same grant's token from the next second is admitted.
    vi.setSystemTime(second + 1_100);
    const nextSecond = await r.refresh(serverOnly, sameSecondAfter.body.refresh_token);
    expect(nextSecond.status, JSON.stringify(nextSecond.body)).toBe(200);
    expect(await r.manager.verifyMcpAccessToken(nextSecond.body.access_token)).toMatchObject({ clientId: serverOnly });
  }, 60_000);

  it('the claim is contributed at a mint only, never at an opaque token\'s introspection', () => {
    expect(issuedAtMsAccessTokenClaim({ grantType: 'refresh_token' }, () => 1_700_000_000_123)).toEqual({ [MCP_ISSUED_AT_MS_CLAIM]: 1_700_000_000_123 });
    expect(issuedAtMsAccessTokenClaim({ grantType: undefined }, () => 1_700_000_000_123)).toEqual({});
    expect(mcpTokenIssuedAtMs(1_700_000_000, 1_700_000_000_123)).toBe(1_700_000_000_123);
    expect(mcpTokenIssuedAtMs(1_700_000_000, undefined)).toBe(1_700_000_000_000);
  });

  it.each([
    ['the first millisecond of the second', 1_700_000_000_000, 1_700_000_000_000],
    ['the last millisecond of the second', 1_700_000_000_999, 1_700_000_000_999],
    ['the next second', 1_700_000_001_000, 1_700_000_000_999],
    ['a much later second', 1_700_000_900_000, 1_700_000_000_999],
    ['one millisecond before the second', 1_699_999_999_999, 1_700_000_000_000],
    ['later, but not whole milliseconds', 1_700_000_001_000.5, 1_700_000_000_000],
    ['later, but a string', '1700000001000', 1_700_000_000_000],
    ['past the safe integers', Number.MAX_SAFE_INTEGER + 1, 1_700_000_000_000],
  ])('the claim is held inside the second its `iat` names: %s', (_claim, claim, readAs) => {
    expect(mcpTokenIssuedAtMs(1_700_000_000, claim)).toBe(readAs);
  });
});

describe('a grant is revoked in its own organization only', () => {
  /** One person, one client: consents in organizations A and B, and the tokens each earned. */
  async function twoOrganizations() {
    const r = await rig();
    const clientId = await r.registerClient();
    const cookie = await r.signUp('mia@acme.example.com');
    const userId = String((await r.rowsAtRest('sys_user'))[0]!.id);
    const orgA = await r.enterOrganization(cookie, 'org-a');
    const inA = await r.authorize(clientId, cookie);
    expect(inA.prompted, 'the first consent, in A').toBe(true);
    const a = await r.exchange(clientId, inA.code);
    const orgB = await r.enterOrganization(cookie, 'org-b');
    const inB = await r.authorize(clientId, cookie);
    expect(inB.prompted, 'B is a consent of its own').toBe(true);
    const b = await r.exchange(clientId, inB.code);
    expect((await r.manager.verifyMcpAccessToken(a.access_token))?.organizationId).toBe(orgA);
    expect((await r.manager.verifyMcpAccessToken(b.access_token))?.organizationId).toBe(orgB);
    const referencesOf = async (object: string) => (await r.rowsAtRest(object)).map((row) => row.reference_id).sort();
    expect(await referencesOf('sys_oauth_consent')).toEqual([orgA, orgB].sort());
    expect(await referencesOf('sys_oauth_refresh_token'), 'each refresh row records its organization').toEqual([orgA, orgB].sort());
    return { r, clientId, cookie, userId, orgA, orgB, a, b, referencesOf };
  }

  it('⭐ /oauth2/revoke in A deletes A\'s consent and refresh family; B\'s token still verifies and its refresh token still refreshes', async () => {
    const { r, clientId, orgB, a, b, referencesOf } = await twoOrganizations();

    const res = await r.revoke({ token: a.access_token, token_type_hint: 'access_token', client_id: clientId });
    expect(await bodyOf(res)).toEqual({ status: 200, body: null });

    expect(await r.manager.verifyMcpAccessToken(a.access_token), 'A\'s bearer is refused').toBeNull();
    expect((await r.refresh(clientId, a.refresh_token)).status, 'A\'s refresh token mints nothing').toBe(400);
    expect(await referencesOf('sys_oauth_consent')).toEqual([orgB]);
    expect(await referencesOf('sys_oauth_refresh_token')).toEqual([orgB]);

    expect((await r.manager.verifyMcpAccessToken(b.access_token))?.organizationId, 'B\'s bearer still verifies').toBe(orgB);
    const refreshed = await r.refresh(clientId, b.refresh_token);
    expect(refreshed.status, JSON.stringify(refreshed.body)).toBe(200);
    expect((await r.manager.verifyMcpAccessToken(refreshed.body.access_token))?.organizationId, 'and B refreshes in B').toBe(orgB);
  }, 60_000);

  it('the shared function deletes EVERY row of the withdrawn organization\'s family — a rotated row and its live successor — and only those', async () => {
    const { r, clientId, userId, orgA, orgB, a, b, referencesOf } = await twoOrganizations();
    // Rotate A once: the family now holds the rotated row and its successor.
    const rotated = await r.refresh(clientId, a.refresh_token);
    expect(rotated.status, JSON.stringify(rotated.body)).toBe(200);
    expect(await referencesOf('sys_oauth_refresh_token')).toEqual([orgA, orgA, orgB].sort());

    // The consent id's grant, as both console withdraws hand it over.
    await revokeMcpGrant(await r.store(), { clientId, userId, organizationId: orgA });

    expect(await referencesOf('sys_oauth_refresh_token'), 'no row of A survives').toEqual([orgB]);
    expect((await r.refresh(clientId, rotated.body.refresh_token)).status, 'A\'s live successor mints nothing').toBe(400);
    expect(await r.manager.verifyMcpAccessToken(rotated.body.access_token)).toBeNull();
    expect((await r.refresh(clientId, b.refresh_token)).status, 'B still refreshes').toBe(200);

    // CONTROL: with one organization left, its revoke leaves nothing at all.
    await revokeMcpGrant(await r.store(), { clientId, userId, organizationId: orgB });
    expect(await r.rowsAtRest('sys_oauth_refresh_token')).toEqual([]);
    expect(await r.rowsAtRest('sys_oauth_consent')).toEqual([]);
  }, 60_000);

  it('a refresh row with NO organization dies on EVERY withdraw of the client: revoking A deletes it, and B\'s row still refreshes', async () => {
    const r = await rig();
    const clientId = await r.registerClient();
    const cookie = await r.signUp('mia@acme.example.com');
    const userId = String((await r.rowsAtRest('sys_user'))[0]!.id);
    // A consent made with no active organization: its refresh row has no reference.
    const none = await r.exchange(clientId, (await r.authorize(clientId, cookie)).code);
    const orgA = await r.enterOrganization(cookie, 'org-a');
    await r.exchange(clientId, (await r.authorize(clientId, cookie)).code);
    const orgB = await r.enterOrganization(cookie, 'org-b');
    const inB = await r.exchange(clientId, (await r.authorize(clientId, cookie)).code);
    const references = async () =>
      (await r.rowsAtRest('sys_oauth_refresh_token')).map((row) => row.reference_id ?? '(none)').sort();
    expect(await references()).toEqual([orgA, orgB, '(none)'].sort());

    await revokeMcpGrant(await r.store(), { clientId, userId, organizationId: orgA });
    // Which grant a row with no reference was minted under cannot be read off
    // it, so it goes with any withdraw (fail closed); only a row naming
    // another organization stays.
    expect(await references(), 'the row with no organization went with A').toEqual([orgB]);
    expect((await r.refresh(clientId, none.refresh_token)).status, 'and mints nothing').toBe(400);
    expect((await r.refresh(clientId, inB.refresh_token)).status, 'B still refreshes').toBe(200);
  }, 60_000);

  it('a rotation racing the revoke leaves no live successor in the withdrawn organization', async () => {
    const { r, clientId, userId, orgA, orgB, a, referencesOf } = await twoOrganizations();
    const real = await r.store();
    let raced: { status: number; body: any } | undefined;
    // The client refreshes A between the revoke's read of the family and its
    // delete: the provider marks the row it started from and writes a successor.
    const racing: OAuthGrantStore = {
      findOne: (q) => real.findOne(q),
      findMany: (q) => real.findMany(q),
      delete: (q) => real.delete(q),
      deleteMany: async (q) => {
        if (!raced && q.model === 'oauthAccessToken') raced = await r.refresh(clientId, a.refresh_token);
        return real.deleteMany(q);
      },
    };
    await revokeMcpGrant(racing, { clientId, userId, organizationId: orgA });

    expect(raced?.status, 'the race happened: the rotation succeeded mid-revoke').toBe(200);
    expect(await referencesOf('sys_oauth_refresh_token'), 'its successor was deleted too').toEqual([orgB]);
    expect((await r.refresh(clientId, raced!.body.refresh_token)).status).toBe(400);
  }, 60_000);
});

describe('[objectstack-ai/cloud#3820, card 2] a disabled client\'s tokens are refused on their next call', () => {
  /**
   * The write `POST /auth/admin/oauth2/toggle-disabled` makes (`auth-plugin.ts`):
   * the `disabled` column of the client's `sys_oauth_application` row, in the
   * system context. The route's own gate and the `/mcp` door's 401 are pinned
   * over HTTP in `@objectstack/dogfood` `authorized-client-withdraw.dogfood.test.ts`.
   */
  async function setDisabled(r: Awaited<ReturnType<typeof rig>>, clientId: string, disabled: boolean): Promise<void> {
    const [app] = (await r.rowsAtRest('sys_oauth_application')).filter((row) => row.client_id === clientId);
    expect(app, `the client ${clientId} has a row`).toBeDefined();
    await (r.engine as any).update('sys_oauth_application', { id: app!.id, disabled }, SYS);
  }

  it('⭐ a token minted before the disable is refused; the provider refuses its refresh; enabling the client again serves the same grant', async () => {
    const r = await rig();
    const { clientId, refresh_token, access_token } = await r.connect();
    expect(await r.manager.verifyMcpAccessToken(access_token), 'the control: the bearer verifies before the disable')
      .toMatchObject({ clientId });

    await setDisabled(r, clientId, true);

    expect(await r.manager.verifyMcpAccessToken(access_token), 'the bearer minted before the disable is refused').toBeNull();
    const refused = await r.refresh(clientId, refresh_token);
    expect(refused, 'the provider refuses the disabled client a new token').toMatchObject({
      status: 400, body: { error: 'invalid_client', error_description: 'client is disabled' },
    });
    // A pause, not an end: the grant itself is untouched.
    expect(await r.rowsAtRest('sys_oauth_consent')).toHaveLength(1);
    expect(await r.rowsAtRest('sys_oauth_refresh_token')).toHaveLength(1);

    await setDisabled(r, clientId, false);

    expect(await r.manager.verifyMcpAccessToken(access_token), 'enabled again, the same grant is served').toMatchObject({ clientId });
    const renewed = await r.refresh(clientId, refresh_token);
    expect(renewed.status, JSON.stringify(renewed.body)).toBe(200);
    expect(await r.manager.verifyMcpAccessToken(renewed.body.access_token)).toMatchObject({ clientId });
  }, 60_000);

  it('a disabled `skip_consent` client is refused too: the client is read before the consent', async () => {
    const r = await rig();
    const clientId = await r.registerClient();
    const [app] = (await r.rowsAtRest('sys_oauth_application')).filter((row) => row.client_id === clientId);
    await (r.engine as any).update('sys_oauth_application', { id: app!.id, skip_consent: true }, SYS);
    const { code } = await r.authorize(clientId, await r.signUp('ops@acme.example.com'));
    const { access_token } = await r.exchange(clientId, code);
    expect(await r.manager.verifyMcpAccessToken(access_token), 'the control').toMatchObject({ clientId });

    await setDisabled(r, clientId, true);

    expect(await r.manager.verifyMcpAccessToken(access_token)).toBeNull();
  }, 60_000);

  it('a token whose client row is gone is refused', async () => {
    const r = await rig();
    const { clientId, access_token } = await r.connect();
    const [app] = (await r.rowsAtRest('sys_oauth_application')).filter((row) => row.client_id === clientId);

    await (r.engine as any).delete('sys_oauth_application', { where: { id: app!.id }, ...SYS });

    expect(await r.rowsAtRest('sys_oauth_application')).toEqual([]);
    expect(await r.rowsAtRest('sys_oauth_consent'), 'the consent alone does not admit the token').toHaveLength(1);
    expect(await r.manager.verifyMcpAccessToken(access_token)).toBeNull();
  }, 60_000);

  it('a store error in the client read refuses the bearer (fail closed)', async () => {
    const r = await rig();
    const { clientId, access_token } = await r.connect();
    const failOnClient = (method: 'find' | 'findOne') => {
      const original = (r.driver as any)[method].bind(r.driver);
      return vi.spyOn(r.driver as any, method).mockImplementation(async (object: unknown, ...rest: unknown[]) => {
        if (object === 'sys_oauth_application') throw new Error('client store unreachable');
        return original(object, ...rest);
      });
    };
    const failing = [failOnClient('find'), failOnClient('findOne')];

    expect(await r.manager.verifyMcpAccessToken(access_token)).toBeNull();
    for (const spy of failing) spy.mockRestore();
    expect(await r.manager.verifyMcpAccessToken(access_token), 'the control: the store answers again').toMatchObject({ clientId });
  }, 60_000);
});
