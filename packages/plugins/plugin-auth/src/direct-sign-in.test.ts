// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Direct sign-in (`direct-sign-in.ts`): the setting, the return path it keeps,
 * the provider it starts, and the start door as `AuthPlugin` mounts it.
 *
 * Three layers:
 *
 *  1. PURE — `resolveDirectSignIn`, `keptReturnPath`, `chooseDirectSignInProvider`.
 *  2. THE DOOR over a fake host — `runDirectSignIn`: its closed query set, what
 *     it hands the vendor's start, and where it lands when it cannot start.
 *  3. THE MOUNT — the REAL `registerAuthRoutes` on a REAL Hono app over a REAL
 *     `AuthManager` with a generic-OAuth provider (the platform identity
 *     provider's shape): the door answers 302 to the provider through the
 *     vendor's own start; with the setting off the path and `/auth/config` are
 *     what they are on `main`; and no API, `/mcp`, API-key or bearer request is
 *     ever redirected.
 *
 * The full round trip (start → identity provider → callback → the kept path)
 * is pinned in `implicit-account-linking.test.ts`, whose stubbed identity
 * provider and engine it shares.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { PluginContext } from '@objectstack/core';
import { AuthPlugin } from './auth-plugin';
import { AuthManager } from './auth-manager';
import { repeatedQueryParamMessage, unknownQueryParamRefusalMessage } from '@objectstack/rest';
import { createMemoryEngine } from './impersonation-bearer-rotation.test';
import {
  DIRECT_SIGN_IN_ENV,
  DIRECT_SIGN_IN_LINK_PARAM,
  DIRECT_SIGN_IN_NETWORK_REFUSED,
  DIRECT_SIGN_IN_PROMPT_SAML_REFUSAL,
  DIRECT_SIGN_IN_PROMPT_VALUE_REFUSAL,
  DIRECT_SIGN_IN_QUERY_PARAMS,
  DIRECT_SIGN_IN_RATE_LIMITED,
  DIRECT_SIGN_IN_UNAVAILABLE,
  chooseDirectSignInProvider,
  keptReturnPath,
  resolveDirectSignIn,
  runDirectSignIn,
  VENDOR_SAML_ADDITIONAL_PARAMS_REFUSAL,
  type DirectSignInHost,
} from './direct-sign-in';
import type { DirectSignInOptions } from './direct-sign-in';
// better-auth's first module load is paid at module load, never inside a
// clocked case (AGENTS.md, Build & Test): `AuthManager` reaches these through
// a lazy `await import()`.
import 'better-auth';
import 'better-auth/api';
import 'better-auth/plugins';
import 'better-auth/plugins/generic-oauth';
import 'better-auth/plugins/organization';
import '@better-auth/sso';
// The egress guard the SSO discovery reaches is loaded at module top, never inside a clocked case.
import '@objectstack/core/egress';

const ORIGIN = 'http://localhost:3000';
const SECRET = 'test-secret-at-least-32-chars-long!!';
const IDP = 'https://idp.example.test';
const PLATFORM_IDP = 'objectstack-cloud';

/** Every open-redirect spelling the door must drop, never follow. */
const FOREIGN_RETURN_PATHS = [
  'https://evil.example/x',
  'http://evil.example',
  '//evil.example',
  '//evil.example/_console/login',
  '/\\evil.example',
  '\\\\evil.example',
  '/%5cevil.example',
  '/%5Cevil.example',
  '/%2f%2fevil.example',
  '/%2F%2Fevil.example',
  '/%252f%252fevil.example',
  'https%3A%2F%2Fevil.example',
  '%2F%2Fevil.example',
  'javascript:alert(1)',
  '/_console/\tlogin',
  '/_console/\nlogin',
  '/\t/evil.example',
  '/%09/evil.example',
  '/%0a/evil.example',
  '/%E0%A4%A',
  '/..//evil.example',
  '/%2e%2e//evil.example',
  '',
  `/${'a'.repeat(2048)}`,
];

describe('resolveDirectSignIn: the setting in force', () => {
  it('is off when neither the option nor the environment sets it', () => {
    expect(resolveDirectSignIn(undefined, {})).toEqual({ enabled: false });
  });

  it('is on with the option, the local sign-in path hidden and the sign-out return held by default', () => {
    expect(resolveDirectSignIn({}, {})).toEqual({ enabled: true, localSignIn: 'hidden', afterSignOut: 'hold' });
    expect(resolveDirectSignIn({ provider: PLATFORM_IDP, localSignIn: 'off', afterSignOut: 'identity-provider' }, {})).toEqual({
      enabled: true,
      provider: PLATFORM_IDP,
      localSignIn: 'off',
      afterSignOut: 'identity-provider',
    });
  });

  it('lets the environment win field by field', () => {
    const env = {
      [DIRECT_SIGN_IN_ENV.enabled]: 'true',
      [DIRECT_SIGN_IN_ENV.provider]: 'corp-oidc',
      [DIRECT_SIGN_IN_ENV.localSignIn]: 'off',
    };
    expect(resolveDirectSignIn(undefined, env)).toEqual({ enabled: true, provider: 'corp-oidc', localSignIn: 'off', afterSignOut: 'hold' });
    expect(resolveDirectSignIn({ provider: PLATFORM_IDP }, { [DIRECT_SIGN_IN_ENV.enabled]: 'false' })).toEqual({
      enabled: false,
    });
    expect(resolveDirectSignIn({ provider: PLATFORM_IDP, localSignIn: 'hidden' }, env)).toEqual({
      enabled: true,
      provider: 'corp-oidc',
      localSignIn: 'off',
      afterSignOut: 'hold',
    });
    expect(
      resolveDirectSignIn({ afterSignOut: 'hold' }, { [DIRECT_SIGN_IN_ENV.afterSignOut]: 'identity-provider' }),
    ).toEqual({ enabled: true, localSignIn: 'hidden', afterSignOut: 'identity-provider' });
    expect(
      resolveDirectSignIn({ afterSignOut: 'identity-provider' }, { [DIRECT_SIGN_IN_ENV.afterSignOut]: 'hold' }),
    ).toEqual({ enabled: true, localSignIn: 'hidden', afterSignOut: 'hold' });
  });

  it('refuses an off-vocabulary local sign-in path loudly, from the option or the environment', () => {
    expect(() => resolveDirectSignIn({ localSignIn: 'of' as never }, {})).toThrow(/OS_AUTH_DIRECT_SIGN_IN_LOCAL_PATH/);
    expect(() => resolveDirectSignIn(undefined, { [DIRECT_SIGN_IN_ENV.localSignIn]: 'none' })).toThrow(/hidden/);
  });

  it('refuses an off-vocabulary sign-out return loudly, from the option or the environment', () => {
    expect(() => resolveDirectSignIn({ afterSignOut: 'idp' as never }, {})).toThrow(/OS_AUTH_DIRECT_SIGN_IN_AFTER_SIGN_OUT/);
    expect(() => resolveDirectSignIn(undefined, { [DIRECT_SIGN_IN_ENV.afterSignOut]: 'login' })).toThrow(/identity-provider/);
  });
});

describe('keptReturnPath: only a same-origin path is kept', () => {
  it.each([
    '/_console/',
    '/_console/apps/crm/accounts?view=all',
    '/_console/login?redirect=%2Fapps%2Fcrm&direct=returned',
    '/_console/apps/crm#section-2',
  ])('keeps %s', (path) => {
    expect(keptReturnPath(path)).toBe(path);
  });

  it.each(FOREIGN_RETURN_PATHS)('drops %j', (path) => {
    expect(keptReturnPath(path)).toBeUndefined();
  });

  it('drops a value that is not a string', () => {
    expect(keptReturnPath(undefined)).toBeUndefined();
    expect(keptReturnPath(null)).toBeUndefined();
    expect(keptReturnPath(['/_console/'])).toBeUndefined();
  });
});

describe('chooseDirectSignInProvider: which identity provider a visit goes to', () => {
  it('starts a named oidcProviders entry through the OAuth start, and a named SSO row through the SSO start', () => {
    expect(chooseDirectSignInProvider({ provider: PLATFORM_IDP, oauthProviderIds: [PLATFORM_IDP], ssoProviderIds: [] })).toEqual({
      kind: 'oauth',
      providerId: PLATFORM_IDP,
    });
    expect(chooseDirectSignInProvider({ provider: 'acme', oauthProviderIds: [PLATFORM_IDP], ssoProviderIds: ['acme'] })).toEqual({
      kind: 'sso',
      providerId: 'acme',
    });
  });

  it('misses a named provider that is not configured', () => {
    expect(chooseDirectSignInProvider({ provider: 'nope', oauthProviderIds: [PLATFORM_IDP], ssoProviderIds: [] })).toEqual({
      miss: 'provider_not_found',
    });
  });

  it('unnamed: the one candidate, and no redirect for none or several', () => {
    expect(chooseDirectSignInProvider({ oauthProviderIds: [], ssoProviderIds: ['acme'] })).toEqual({ kind: 'sso', providerId: 'acme' });
    expect(chooseDirectSignInProvider({ oauthProviderIds: [], ssoProviderIds: [] })).toEqual({ miss: 'no_provider' });
    expect(chooseDirectSignInProvider({ oauthProviderIds: [PLATFORM_IDP], ssoProviderIds: ['acme'] })).toEqual({
      miss: 'several_providers',
    });
  });
});

// ── The door over a fake host ────────────────────────────────────────────────

const fakeHost = (overrides: Partial<DirectSignInHost> = {}) => {
  const dispatched: Array<{ url: string; body: any; headers: Headers }> = [];
  const host: DirectSignInHost = {
    setting: () => ({ enabled: true, provider: PLATFORM_IDP, localSignIn: 'hidden', afterSignOut: 'hold' }),
    chooseProvider: async () => ({ kind: 'oauth', providerId: PLATFORM_IDP }),
    origin: () => ORIGIN,
    consolePageUrl: (path) => `${ORIGIN}/_console${path}`,
    startUrl: (kind) => `${ORIGIN}/api/v1/auth${kind === 'oauth' ? '/sign-in/social' : '/sign-in/sso'}`,
    dispatch: async (request) => {
      dispatched.push({ url: request.url, body: await request.json(), headers: request.headers });
      return new Response(JSON.stringify({ url: `${IDP}/authorize?state=s1`, redirect: true }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'set-cookie': 'state=abc; Path=/; HttpOnly' },
      });
    },
    logger: { warn: vi.fn(), debug: vi.fn() },
    ...overrides,
  };
  return { host, dispatched };
};

const door = (query: string, init?: RequestInit) =>
  new Request(`${ORIGIN}/api/v1/auth/sign-in/direct${query}`, init);

describe('runDirectSignIn: the start door', () => {
  it('answers 302 to the identity provider with the vendor state cookie, returning to the kept path', async () => {
    const { host, dispatched } = fakeHost();
    const res = await runDirectSignIn(door('?callbackURL=%2F_console%2Fapps%2Fcrm%3Fview%3Dall'), host);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${IDP}/authorize?state=s1`);
    expect(res.headers.getSetCookie()).toEqual(['state=abc; Path=/; HttpOnly']);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0].url).toBe(`${ORIGIN}/api/v1/auth/sign-in/social`);
    expect(dispatched[0].body).toEqual({
      provider: PLATFORM_IDP,
      callbackURL: `${ORIGIN}/_console/apps/crm?view=all`,
      errorCallbackURL: `${ORIGIN}/_console/login?link=${PLATFORM_IDP}`,
      disableRedirect: true,
    });
    // The vendor's start reads and renews no session.
    expect(dispatched[0].headers.get('cookie')).toBeNull();
    expect(dispatched[0].headers.get('authorization')).toBeNull();
  });

  it('starts an SSO row through the SSO start with its providerId', async () => {
    const { host, dispatched } = fakeHost({ chooseProvider: async () => ({ kind: 'sso', providerId: 'acme' }) });
    const res = await runDirectSignIn(door('?callbackURL=%2F_console%2F'), host);
    expect(res.status).toBe(302);
    expect(dispatched[0].url).toBe(`${ORIGIN}/api/v1/auth/sign-in/sso`);
    expect(dispatched[0].body).toEqual({
      providerId: 'acme',
      callbackURL: `${ORIGIN}/_console/`,
      errorCallbackURL: `${ORIGIN}/_console/login`,
    });
  });

  // ADR-0166 D3 — a refused social start (`signup_disabled`) lands on the
  // sign-in page naming the provider, so the console can offer to link it.
  it('names an OAuth provider as ?link= on the error address, and an SSO row not at all', async () => {
    const oauth = fakeHost({ chooseProvider: async () => ({ kind: 'oauth', providerId: 'wecom' }) });
    await runDirectSignIn(door('?callbackURL=%2F_console%2F'), oauth.host);
    const errorUrl = new URL(oauth.dispatched[0].body.errorCallbackURL);
    expect(`${errorUrl.origin}${errorUrl.pathname}`).toBe(`${ORIGIN}/_console/login`);
    expect(errorUrl.searchParams.getAll(DIRECT_SIGN_IN_LINK_PARAM)).toEqual(['wecom']);
    expect(errorUrl.searchParams.has('error')).toBe(false);

    const sso = fakeHost({ chooseProvider: async () => ({ kind: 'sso', providerId: 'acme' }) });
    await runDirectSignIn(door('?callbackURL=%2F_console%2F'), sso.host);
    expect(new URL(sso.dispatched[0].body.errorCallbackURL).searchParams.has(DIRECT_SIGN_IN_LINK_PARAM)).toBe(false);
  });

  it.each(FOREIGN_RETURN_PATHS)('drops the foreign return path %j and returns to the Console root', async (path) => {
    const { host, dispatched } = fakeHost();
    const res = await runDirectSignIn(door(`?callbackURL=${encodeURIComponent(path)}`), host);
    expect(res.status).toBe(302);
    expect(dispatched[0].body.callbackURL).toBe(`${ORIGIN}/_console/`);
    expect(dispatched[0].body.callbackURL).not.toContain('evil');
  });

  it('returns to the Console root when no return path is sent', async () => {
    const { host, dispatched } = fakeHost();
    await runDirectSignIn(door(''), host);
    expect(dispatched[0].body.callbackURL).toBe(`${ORIGIN}/_console/`);
  });

  it('refuses an unknown query parameter and a repeated callbackURL with 400, starting nothing', async () => {
    for (const query of ['?returnTo=%2F', '?callbackURL=%2F&callbackURL=%2Fx', '?callbackURL=%2F&next=%2F']) {
      const { host, dispatched } = fakeHost();
      const res = await runDirectSignIn(door(query), host);
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
      expect(dispatched).toHaveLength(0);
    }
  });

  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf'])(
    'refuses a parameter named like an object member (%s) with 400, starting nothing',
    async (name) => {
      const { host, dispatched } = fakeHost();
      const res = await runDirectSignIn(door(`?${name}=1`), host);
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.code).toBe('VALIDATION_ERROR');
      expect(body.error.message).toContain(name);
      expect(dispatched).toHaveLength(0);
    },
  );

  it('answers the two refusals with the shared sentences every route uses', async () => {
    const unknown = await (await runDirectSignIn(door('?returnTo=%2F'), fakeHost().host)).json();
    expect(unknown.error.message).toBe(unknownQueryParamRefusalMessage({ returnTo: ['/'] }, DIRECT_SIGN_IN_QUERY_PARAMS));
    const repeated = await (await runDirectSignIn(door('?callbackURL=%2F&callbackURL=%2Fx'), fakeHost().host)).json();
    expect(repeated.error.message).toBe(repeatedQueryParamMessage('callbackURL', 2));
  });

  it('tells a start the vendor\'s rate limit refused apart: wait and retry, not a configuration problem', async () => {
    const { host } = fakeHost({ dispatch: async () => new Response('{"message":"Too many requests"}', { status: 429 }) });
    const res = await runDirectSignIn(door('?callbackURL=%2F_console%2F'), host);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${ORIGIN}/_console/login?error=${DIRECT_SIGN_IN_RATE_LIMITED}`);
    expect(host.logger!.warn).toHaveBeenCalledTimes(1);
    expect((host.logger!.warn as any).mock.calls[0][1]).toMatchObject({ reason: 'rate_limited' });
  });

  // The page hands the door its own path and query; its `?redirect=` survives every landing back on `/login`.
  const PAGE_WITH_REDIRECT = `?callbackURL=${encodeURIComponent('/_console/login?redirect=%2Fapps%2Fcrm%3Fview%3Dall&direct=returned')}`;

  it('hands the vendor a sign-in page error address that keeps the page\'s ?redirect=', async () => {
    const { host, dispatched } = fakeHost();
    await runDirectSignIn(door(PAGE_WITH_REDIRECT), host);
    expect(dispatched[0].body.errorCallbackURL).toBe(`${ORIGIN}/_console/login?redirect=%2Fapps%2Fcrm%3Fview%3Dall&link=${PLATFORM_IDP}`);
    expect(new URL(dispatched[0].body.errorCallbackURL).searchParams.get('redirect')).toBe('/apps/crm?view=all');
  });

  it('lands a rate-limited start on the sign-in page with the page\'s ?redirect= kept', async () => {
    const { host } = fakeHost({ dispatch: async () => new Response('{"message":"Too many requests"}', { status: 429 }) });
    const res = await runDirectSignIn(door(PAGE_WITH_REDIRECT), host);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location')!);
    expect(`${location.origin}${location.pathname}`).toBe(`${ORIGIN}/_console/login`);
    expect(location.searchParams.get('error')).toBe(DIRECT_SIGN_IN_RATE_LIMITED);
    expect(location.searchParams.get('redirect')).toBe('/apps/crm?view=all');
  });

  it('CONTROL: with no ?redirect= on the page, both landings are the bare sign-in page as before', async () => {
    const plain = `?callbackURL=${encodeURIComponent('/_console/login?direct=returned')}`;
    const { host, dispatched } = fakeHost();
    await runDirectSignIn(door(plain), host);
    expect(dispatched[0].body.errorCallbackURL).toBe(`${ORIGIN}/_console/login?link=${PLATFORM_IDP}`);
    const limited = fakeHost({ dispatch: async () => new Response('{}', { status: 429 }) });
    const res = await runDirectSignIn(door(plain), limited.host);
    expect(res.headers.get('location')).toBe(`${ORIGIN}/_console/login?error=${DIRECT_SIGN_IN_RATE_LIMITED}`);
  });

  it.each(FOREIGN_RETURN_PATHS)('drops the foreign ?redirect= %j, the return path\'s own rule, and still lands on the page', async (foreign) => {
    const page = `/_console/login?redirect=${encodeURIComponent(foreign)}&direct=returned`;
    const { host, dispatched } = fakeHost();
    await runDirectSignIn(door(`?callbackURL=${encodeURIComponent(page)}`), host);
    expect(dispatched[0].body.errorCallbackURL).toBe(`${ORIGIN}/_console/login?link=${PLATFORM_IDP}`);
    const limited = fakeHost({ dispatch: async () => new Response('{}', { status: 429 }) });
    const res = await runDirectSignIn(door(`?callbackURL=${encodeURIComponent(page)}`), limited.host);
    expect(res.headers.get('location')).toBe(`${ORIGIN}/_console/login?error=${DIRECT_SIGN_IN_RATE_LIMITED}`);
  });

  it('lands on the sign-in page with an error, never a retry, when no provider resolves or the start is refused', async () => {
    const cases: Array<Partial<DirectSignInHost>> = [
      { chooseProvider: async () => ({ miss: 'several_providers' }) },
      { chooseProvider: async () => ({ miss: 'no_provider' }) },
      { dispatch: async () => new Response('{"message":"refused"}', { status: 400 }) },
      { dispatch: async () => new Response(JSON.stringify({ url: 'javascript:alert(1)' }), { status: 200 }) },
      { dispatch: async () => { throw new Error('vendor down'); } },
    ];
    for (const overrides of cases) {
      const { host } = fakeHost(overrides);
      const res = await runDirectSignIn(door('?callbackURL=%2F_console%2F'), host);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe(`${ORIGIN}/_console/login?error=${DIRECT_SIGN_IN_UNAVAILABLE}`);
      expect(host.logger!.warn).toHaveBeenCalledTimes(1);
    }
  });

  it('answers 404 with the setting off', async () => {
    const { host, dispatched } = fakeHost({ setting: () => ({ enabled: false }) });
    const res = await runDirectSignIn(door('?callbackURL=%2F'), host);
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe('RESOURCE_NOT_FOUND');
    expect(dispatched).toHaveLength(0);
  });
});

// ── The mount ────────────────────────────────────────────────────────────────

const savedEnv: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const name of Object.values(DIRECT_SIGN_IN_ENV)) {
    savedEnv[name] = process.env[name];
    delete process.env[name];
  }
});
afterEach(() => {
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function mount(directSignIn?: DirectSignInOptions, extra: Record<string, unknown> = {}) {
  const app = new Hono();
  const ctx = {
    registerService: vi.fn(),
    getService: vi.fn(),
    getServices: vi.fn(() => new Map()),
    hook: vi.fn(),
    trigger: vi.fn(),
    logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
    getKernel: vi.fn(),
  } as unknown as PluginContext;
  const options = {
    secret: SECRET,
    baseUrl: ORIGIN,
    oidcProviders: [
      {
        providerId: PLATFORM_IDP,
        clientId: `${PLATFORM_IDP}-client`,
        clientSecret: `${PLATFORM_IDP}-secret`,
        authorizationUrl: `${IDP}/${PLATFORM_IDP}/authorize`,
        tokenUrl: `${IDP}/${PLATFORM_IDP}/token`,
        userInfoUrl: `${IDP}/${PLATFORM_IDP}/userinfo`,
        pkce: false,
      },
    ],
    ...(directSignIn ? { directSignIn } : {}),
    ...extra,
  };
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const plugin = new AuthPlugin(options as any);
  (plugin as any).authManager = new AuthManager(options as any);
  warnSpy.mockRestore();
  (plugin as any).registerAuthRoutes({ getRawApp: () => app, getPort: () => 0 }, ctx);
  // What a composition mounts beside the auth routes: the API and `/mcp`
  // answer 401 to an anonymous caller.
  app.all('/api/v1/data/*', (c) => c.json({ success: false, error: { code: 'UNAUTHORIZED' } }, 401));
  app.all('/mcp', (c) => c.json({ success: false, error: { code: 'UNAUTHORIZED' } }, 401));
  return { app };
}

const config = async (app: Hono) => {
  const res = await app.request(`${ORIGIN}/api/v1/auth/config`);
  expect(res.status).toBe(200);
  return (await res.json()).data;
};

describe('the mounted start door (setting on)', () => {
  it('answers 302 to the platform identity provider with state, and /auth/config advertises it', async () => {
    const { app } = mount({ provider: PLATFORM_IDP });
    const res = await app.request(
      `${ORIGIN}/api/v1/auth/sign-in/direct?callbackURL=${encodeURIComponent('/_console/login?redirect=%2Fapps%2Fcrm&direct=returned')}`,
    );
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location')!);
    expect(`${location.origin}${location.pathname}`).toBe(`${IDP}/${PLATFORM_IDP}/authorize`);
    expect(location.searchParams.get('state')).toBeTruthy();
    expect(location.searchParams.get('client_id')).toBe(`${PLATFORM_IDP}-client`);
    expect(res.headers.getSetCookie().length).toBeGreaterThan(0);

    const data = await config(app);
    expect(data.features.directSignIn).toBe(true);
    expect(data.features.localSignIn).toBe('hidden');
    expect(data.features.afterSignOut).toBe('hold');
  });

  it('advertises false when the named provider is not configured, and the door lands on the sign-in page', async () => {
    const { app } = mount({ provider: 'not-configured' });
    expect((await config(app)).features.directSignIn).toBe(false);
    const res = await app.request(`${ORIGIN}/api/v1/auth/sign-in/direct`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${ORIGIN}/_console/login?error=${DIRECT_SIGN_IN_UNAVAILABLE}`);
  });

  it('serves localSignIn off when the deployment closes the local path', async () => {
    const { app } = mount({ provider: PLATFORM_IDP, localSignIn: 'off' });
    expect((await config(app)).features.localSignIn).toBe('off');
  });

  it('serves afterSignOut identity-provider when the deployment returns sign-out through the identity provider', async () => {
    const { app } = mount({ provider: PLATFORM_IDP, afterSignOut: 'identity-provider' });
    expect((await config(app)).features.afterSignOut).toBe('identity-provider');
    process.env[DIRECT_SIGN_IN_ENV.afterSignOut] = 'hold';
    expect((await config(mount({ provider: PLATFORM_IDP, afterSignOut: 'identity-provider' }).app)).features.afterSignOut).toBe('hold');
  });

  it('a sign-out return through the door starts a fresh identity provider sign-in: never the door again, never the sign-in page', async () => {
    // The return the Console sends under `identity-provider` is the bare door,
    // with no cookie (the session has ended) and no query. The door asks the
    // identity provider to start a new sign-in; the provider, whose session
    // the sign-out has just ended, shows its own sign-in page.
    const { app } = mount({ provider: PLATFORM_IDP, afterSignOut: 'identity-provider' });
    const res = await app.request(`${ORIGIN}/api/v1/auth/sign-in/direct`);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location')!);
    expect(`${location.origin}${location.pathname}`).toBe(`${IDP}/${PLATFORM_IDP}/authorize`);
    // Off this origin: neither the door again nor the sign-in page.
    expect(location.origin).not.toBe(new URL(ORIGIN).origin);
    expect(res.headers.get('location')).not.toContain('/sign-in/direct');
    expect(res.headers.get('location')).not.toContain('/login');
  });

  it('CONTROL: the API, /mcp, API-key and bearer requests are never redirected', async () => {
    const { app } = mount({ provider: PLATFORM_IDP });
    const requests: Array<[string, Record<string, string>]> = [
      ['/api/v1/data/account', {}],
      ['/api/v1/data/account', { authorization: 'Bearer not-a-session' }],
      ['/api/v1/data/account', { 'x-api-key': 'osk_not_a_key' }],
      ['/mcp', {}],
      ['/mcp', { authorization: 'Bearer not-a-token' }],
      ['/api/v1/auth/get-session', { authorization: 'Bearer not-a-session' }],
    ];
    for (const [path, headers] of requests) {
      const res = await app.request(`${ORIGIN}${path}`, { headers });
      expect(res.status, path).not.toBe(302);
      expect(res.headers.get('location'), path).toBeNull();
    }
  });
});

// ── The IP allow-list in front of the door (ADR-0069 D5) ─────────────────────

describe('a client the IP allow-list refuses lands on the sign-in page, and the door still starts nothing for it', () => {
  /** Documentation ranges (RFC 5737): one allowed, one not. */
  const RANGE = '203.0.113.0/24';
  const INSIDE = '203.0.113.7';
  const OUTSIDE = '198.51.100.9';
  const fromPeer = (app: Hono, path: string, peer: string, init: RequestInit = {}) =>
    app.request(`${ORIGIN}${path}`, init, { incoming: { socket: { remoteAddress: peer } } });
  const DOOR = '/api/v1/auth/sign-in/direct';
  const RETURN = `?callbackURL=${encodeURIComponent('/_console/login?redirect=%2Fapps%2Fcrm&direct=returned')}`;

  it('a blocked navigation to the door answers 302 to /login?error=IP_NOT_ALLOWED with the page\'s ?redirect= kept, and no vendor state', async () => {
    const { app } = mount({ provider: PLATFORM_IDP }, { allowedIpRanges: [RANGE] });
    const res = await fromPeer(app, `${DOOR}${RETURN}`, OUTSIDE);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(
      `${ORIGIN}/_console/login?error=${DIRECT_SIGN_IN_NETWORK_REFUSED}&redirect=%2Fapps%2Fcrm`,
    );
    expect(res.headers.getSetCookie()).toEqual([]);

    // No ?redirect= on the page, or a foreign one: the bare landing with the code.
    for (const query of ['', `?callbackURL=${encodeURIComponent('/_console/login?redirect=https%3A%2F%2Fevil.test')}`]) {
      const bare = await fromPeer(app, `${DOOR}${query}`, OUTSIDE);
      expect(bare.status).toBe(302);
      expect(bare.headers.get('location')).toBe(`${ORIGIN}/_console/login?error=${DIRECT_SIGN_IN_NETWORK_REFUSED}`);
    }
  });

  it('the page it lands on can still read /auth/config, which says direct sign-in is on, while every sign-in door stays refused 403', async () => {
    const { app } = mount({ provider: PLATFORM_IDP }, { allowedIpRanges: [RANGE] });
    const cfg = await fromPeer(app, '/api/v1/auth/config', OUTSIDE);
    expect(cfg.status).toBe(200);
    expect((await cfg.json()).data.features.directSignIn).toBe(true);
    for (const [path, init] of [
      ['/api/v1/auth/get-session', {}],
      ['/api/v1/auth/sign-in/social', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ provider: PLATFORM_IDP }) }],
      [DOOR, { method: 'POST' }],
      // Only the door's exact path is the navigation that lands on the page: a trailing slash is not it.
      [`${DOOR}/${RETURN}`, {}],
    ] as const) {
      const res = await fromPeer(app, path, OUTSIDE, init as RequestInit);
      expect(res.status, path).toBe(403);
      expect((await res.json()).error.code, path).toBe('IP_NOT_ALLOWED');
    }
  });

  it('CONTROL: an allowed client still starts the identity provider through the door', async () => {
    const { app } = mount({ provider: PLATFORM_IDP }, { allowedIpRanges: [RANGE] });
    const res = await fromPeer(app, `${DOOR}${RETURN}`, INSIDE);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location')!);
    expect(`${location.origin}${location.pathname}`).toBe(`${IDP}/${PLATFORM_IDP}/authorize`);
    expect(res.headers.getSetCookie().length).toBeGreaterThan(0);
  });

  it('CONTROL: with direct sign-in off (no door), the same blocked request is the 403 body as before', async () => {
    const { app } = mount(undefined, { allowedIpRanges: [RANGE] });
    const res = await fromPeer(app, `${DOOR}${RETURN}`, OUTSIDE);
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('IP_NOT_ALLOWED');
    expect(res.headers.get('location')).toBeNull();
  });
});

describe('CONTROL: with the setting off, the door and /auth/config are what they are on main', () => {
  it('does not mount the door: the path answers what an unclaimed auth path answers', async () => {
    const off = mount();
    const res = await off.app.request(`${ORIGIN}/api/v1/auth/sign-in/direct?callbackURL=%2F`);
    const unclaimed = await off.app.request(`${ORIGIN}/api/v1/auth/sign-in/not-a-door?callbackURL=%2F`);
    expect(res.status).toBe(404);
    expect(res.status).toBe(unclaimed.status);
    expect(await res.text()).toBe(await unclaimed.text());
    expect(res.headers.get('location')).toBeNull();
  });

  it('serves directSignIn false and no localSignIn; every other key is unchanged by the option', async () => {
    const off = await config(mount().app);
    expect(off.features.directSignIn).toBe(false);
    expect('localSignIn' in off.features).toBe(false);
    expect('afterSignOut' in off.features).toBe(false);
    const on = await config(mount({ provider: PLATFORM_IDP }).app);
    const strip = (data: any) => {
      const { directSignIn: _d, localSignIn: _l, afterSignOut: _a, ...features } = data.features;
      return { ...data, features };
    };
    expect(strip(on)).toEqual(strip(off));
  });

  it('the environment turns it off over the option', async () => {
    process.env[DIRECT_SIGN_IN_ENV.enabled] = 'false';
    const { app } = mount({ provider: PLATFORM_IDP });
    expect((await config(app)).features.directSignIn).toBe(false);
    expect((await app.request(`${ORIGIN}/api/v1/auth/sign-in/direct`)).status).toBe(404);
  });
});

describe('one source: the door is mounted exactly when /auth/config advertises it', () => {
  /** `AuthPlugin.init()` with an `auth:configure` handler that contributes the setting. */
  async function composeThroughConfigure(contribute: Record<string, unknown> | undefined) {
    const engine = createMemoryEngine();
    const ctx = {
      registerService: vi.fn(),
      getService: vi.fn((name: string) => {
        if (name === 'data') return engine;
        if (name === 'manifest') return { register: vi.fn() };
        return undefined;
      }),
      getServices: vi.fn(() => new Map()),
      hook: vi.fn(),
      // What a package's `auth:configure` handler does: mutate the draft.
      trigger: vi.fn(async (name: string, draft: Record<string, unknown>) => {
        if (name === 'auth:configure' && contribute) Object.assign(draft, contribute);
      }),
      logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
      getKernel: vi.fn(),
    } as unknown as PluginContext;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const plugin = new AuthPlugin({
      secret: SECRET,
      baseUrl: ORIGIN,
      registerRoutes: false,
      oidcProviders: [
        {
          providerId: PLATFORM_IDP,
          clientId: `${PLATFORM_IDP}-client`,
          clientSecret: `${PLATFORM_IDP}-secret`,
          authorizationUrl: `${IDP}/${PLATFORM_IDP}/authorize`,
          tokenUrl: `${IDP}/${PLATFORM_IDP}/token`,
          userInfoUrl: `${IDP}/${PLATFORM_IDP}/userinfo`,
          pkce: false,
        },
      ],
    } as never);
    await plugin.init(ctx);
    warnSpy.mockRestore();
    const app = new Hono();
    (plugin as any).registerAuthRoutes({ getRawApp: () => app, getPort: () => 0 }, ctx);
    return { app };
  }

  it('a setting an auth:configure handler contributes mounts the door it advertises', async () => {
    const { app } = await composeThroughConfigure({ directSignIn: { provider: PLATFORM_IDP, localSignIn: 'off' } });
    const data = await config(app);
    expect(data.features.directSignIn).toBe(true);
    expect(data.features.localSignIn).toBe('off');
    const res = await app.request(`${ORIGIN}/api/v1/auth/sign-in/direct?callbackURL=%2F_console%2F`);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location')!);
    expect(`${location.origin}${location.pathname}`).toBe(`${IDP}/${PLATFORM_IDP}/authorize`);
  });

  it('CONTROL: with no contribution there is no door and nothing is advertised', async () => {
    const { app } = await composeThroughConfigure(undefined);
    expect((await config(app)).features.directSignIn).toBe(false);
    expect((await app.request(`${ORIGIN}/api/v1/auth/sign-in/direct`)).status).toBe(404);
  });

  it('a setting turned on after the routes were registered is not advertised until the door exists', async () => {
    const { app } = mount();
    process.env[DIRECT_SIGN_IN_ENV.enabled] = 'true';
    process.env[DIRECT_SIGN_IN_ENV.provider] = PLATFORM_IDP;
    expect((await config(app)).features.directSignIn).toBe(false);
    expect((await app.request(`${ORIGIN}/api/v1/auth/sign-in/direct`)).status).toBe(404);
  });
});

describe('the post-logout return: the state an identity provider echoes on the door is accepted and never read', () => {
  // Under `afterSignOut: 'identity-provider'` the door is the post-logout
  // redirect URI, and the provider appends the `state` the `/sign-out` body
  // carried to its logout (OpenID Connect RP-Initiated Logout 1.0 §3).
  it('starts the same sign-in with or without the echoed state, and forwards none of it', async () => {
    const plain = fakeHost();
    const echoed = fakeHost();
    const without = await runDirectSignIn(door('?callbackURL=%2Fx'), plain.host);
    const withState = await runDirectSignIn(door('?callbackURL=%2Fx&state=rp-opaque-abc'), echoed.host);
    expect(withState.status).toBe(302);
    expect(withState.headers.get('location')).toBe(without.headers.get('location'));
    expect(echoed.dispatched).toHaveLength(1);
    expect(echoed.dispatched[0].body).toEqual(plain.dispatched[0].body);
    expect(JSON.stringify(echoed.dispatched[0].body)).not.toContain('rp-opaque-abc');
  });

  it('the bare return the Console registers, with only the echoed state, starts the identity provider', async () => {
    const { app } = mount({ provider: PLATFORM_IDP, afterSignOut: 'identity-provider' });
    const res = await app.request(`${ORIGIN}/api/v1/auth/sign-in/direct?state=rp-opaque-abc`);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location')!);
    expect(`${location.origin}${location.pathname}`).toBe(`${IDP}/${PLATFORM_IDP}/authorize`);
    // A fresh start carries the vendor's own state, never the echoed one.
    expect(location.searchParams.get('state')).toBeTruthy();
    expect(res.headers.get('location')).not.toContain('rp-opaque-abc');
  });

  it('refuses a repeated state with 400 VALIDATION_ERROR, starting nothing', async () => {
    const { host, dispatched } = fakeHost();
    const res = await runDirectSignIn(door('?callbackURL=%2Fx&state=a&state=b'), host);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toEqual({ code: 'VALIDATION_ERROR', message: repeatedQueryParamMessage('state', 2) });
    expect(dispatched).toHaveLength(0);
  });

  it('CONTROL: an unknown name beside the state is still refused 400, starting nothing', async () => {
    const { host, dispatched } = fakeHost();
    const res = await runDirectSignIn(door('?state=a&next=%2F'), host);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    expect(dispatched).toHaveLength(0);
  });
});

// ── prompt=login: the identity provider asks for the sign-in again ──────────

describe('prompt=login: forwarded to the identity provider, and nothing else in the start changes', () => {
  const headersOf = (headers: Headers) => Object.fromEntries([...headers.entries()].sort());

  /** The same door request with and without `prompt=login`, over two fresh fake hosts. */
  async function startBoth(chooseProvider: DirectSignInHost['chooseProvider']) {
    const plain = fakeHost({ chooseProvider });
    const prompted = fakeHost({ chooseProvider });
    const init = { headers: { 'x-forwarded-for': '203.0.113.7' } };
    const without = await runDirectSignIn(door('?callbackURL=%2F_console%2Fapps%2Fcrm', init), plain.host);
    const withPrompt = await runDirectSignIn(door('?callbackURL=%2F_console%2Fapps%2Fcrm&prompt=login', init), prompted.host);
    return { plain, prompted, without, withPrompt };
  }

  it('an oidcProviders entry: the OAuth start carries additionalParams.prompt=login, and every other part of it is the same', async () => {
    const { plain, prompted, without, withPrompt } = await startBoth(async () => ({ kind: 'oauth', providerId: PLATFORM_IDP }));
    expect(withPrompt.status).toBe(302);
    expect(withPrompt.headers.get('location')).toBe(without.headers.get('location'));
    expect(withPrompt.headers.getSetCookie()).toEqual(without.headers.getSetCookie());
    expect(prompted.dispatched).toHaveLength(1);
    const [sent] = prompted.dispatched;
    const [base] = plain.dispatched;
    expect(sent.url).toBe(`${ORIGIN}/api/v1/auth/sign-in/social`);
    expect(sent.url).toBe(base.url);
    expect(sent.body).toEqual({ ...base.body, additionalParams: { prompt: 'login' } });
    expect(base.body).not.toHaveProperty('additionalParams');
    expect(headersOf(sent.headers)).toEqual(headersOf(base.headers));
  });

  it('an SSO row: the SSO start carries additionalParams.prompt=login, and every other part of it is the same', async () => {
    const { plain, prompted, withPrompt } = await startBoth(async () => ({ kind: 'sso', providerId: 'acme' }));
    expect(withPrompt.status).toBe(302);
    const [sent] = prompted.dispatched;
    const [base] = plain.dispatched;
    expect(sent.url).toBe(`${ORIGIN}/api/v1/auth/sign-in/sso`);
    expect(sent.body).toEqual({ ...base.body, additionalParams: { prompt: 'login' } });
    expect(headersOf(sent.headers)).toEqual(headersOf(base.headers));
  });

  it('accepts prompt=login beside the echoed state, and still forwards none of the state', async () => {
    const { host, dispatched } = fakeHost();
    const res = await runDirectSignIn(door('?callbackURL=%2Fx&state=rp-opaque-abc&prompt=login'), host);
    expect(res.status).toBe(302);
    expect(dispatched[0].body.additionalParams).toEqual({ prompt: 'login' });
    expect(JSON.stringify(dispatched[0].body)).not.toContain('rp-opaque-abc');
  });

  it.each(['none', 'select_account', 'consent', 'login consent', 'LOGIN', 'Login', ' login', 'login ', ''])(
    'refuses prompt=%j with 400 VALIDATION_ERROR, choosing and starting nothing',
    async (value) => {
      const chooseProvider = vi.fn(async () => ({ kind: 'oauth' as const, providerId: PLATFORM_IDP }));
      const { host, dispatched } = fakeHost({ chooseProvider });
      const res = await runDirectSignIn(door(`?callbackURL=%2Fx&prompt=${encodeURIComponent(value)}`), host);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toEqual({ code: 'VALIDATION_ERROR', message: DIRECT_SIGN_IN_PROMPT_VALUE_REFUSAL });
      expect(chooseProvider).not.toHaveBeenCalled();
      expect(dispatched).toHaveLength(0);
    },
  );

  it('refuses a repeated prompt, even prompt=login twice, with the shared sentence, starting nothing', async () => {
    const { host, dispatched } = fakeHost();
    const res = await runDirectSignIn(door('?prompt=login&prompt=login'), host);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toEqual({ code: 'VALIDATION_ERROR', message: repeatedQueryParamMessage('prompt', 2) });
    expect(dispatched).toHaveLength(0);
  });

  it('still refuses an unknown name beside prompt=login, and the refusal lists prompt among the supported names', async () => {
    const { host, dispatched } = fakeHost();
    const res = await runDirectSignIn(door('?prompt=login&max_age=0'), host);
    expect(res.status).toBe(400);
    const { error } = await res.json();
    expect(error).toEqual({
      code: 'VALIDATION_ERROR',
      message: unknownQueryParamRefusalMessage({ prompt: ['login'], max_age: ['0'] }, DIRECT_SIGN_IN_QUERY_PARAMS),
    });
    expect(error.message).toContain('Supported parameters: callbackURL, prompt, state.');
    expect(dispatched).toHaveLength(0);
  });

  it('a SAML provider: the vendor refuses the forwarded prompt, and the door answers 400 saying why, not a landing', async () => {
    const { host, dispatched } = fakeHost({
      chooseProvider: async () => ({ kind: 'sso', providerId: 'acme-saml' }),
      dispatch: async (request) => {
        dispatched.push({ url: request.url, body: await request.json(), headers: request.headers });
        return Response.json({ message: `${VENDOR_SAML_ADDITIONAL_PARAMS_REFUSAL}; the SAML AuthnRequest is signed.` }, { status: 400 });
      },
    });
    const res = await runDirectSignIn(door('?callbackURL=%2Fx&prompt=login'), host);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toEqual({ code: 'VALIDATION_ERROR', message: DIRECT_SIGN_IN_PROMPT_SAML_REFUSAL });
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(host.logger!.warn).not.toHaveBeenCalled();
  });

  it('CONTROL: any other refused start lands on the sign-in page as before, prompt or not', async () => {
    const refusedWith = (message: string) => async () => Response.json({ message }, { status: 400 });
    const cases: Array<[DirectSignInHost['chooseProvider'], string, string]> = [
      // Another vendor 400 on an SSO start with the prompt.
      [async () => ({ kind: 'sso', providerId: 'acme' }), 'Invalid OIDC configuration. Authorization URL not found.', '&prompt=login'],
      // The SAML sentence on an SSO start WITHOUT the prompt: the door sent nothing to refuse.
      [async () => ({ kind: 'sso', providerId: 'acme' }), VENDOR_SAML_ADDITIONAL_PARAMS_REFUSAL, ''],
      // The SAML sentence on the OAuth start: only the SSO start reads the protocol.
      [async () => ({ kind: 'oauth', providerId: PLATFORM_IDP }), VENDOR_SAML_ADDITIONAL_PARAMS_REFUSAL, '&prompt=login'],
    ];
    for (const [chooseProvider, message, prompt] of cases) {
      const { host } = fakeHost({ chooseProvider, dispatch: refusedWith(message) });
      const res = await runDirectSignIn(door(`?callbackURL=%2Fx${prompt}`), host);
      expect(res.status, message).toBe(302);
      expect(res.headers.get('location')).toBe(`${ORIGIN}/_console/login?error=${DIRECT_SIGN_IN_UNAVAILABLE}`);
    }
  });
});

describe('prompt=login through the real vendor starts', () => {
  const SSO_SECRET = 'test-secret-at-least-32-chars-long-direct-prompt';
  const SSO_IDP = 'https://idp.acme.example';
  const SSO_AUTH = `${ORIGIN}/api/v1/auth`;
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    // No case reaches an identity provider over the network: the start only builds its URL.
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
      if (url.startsWith(SSO_IDP)) throw new Error(`unexpected IdP fetch: ${url}`);
      return realFetch(input as any, init);
    }) as typeof globalThis.fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  /** A real `AuthManager` with the real `sso()` plugin and one provider row, the door's named provider. */
  async function ssoManager(protocol: 'oidc' | 'saml') {
    const engine = createMemoryEngine();
    (engine as any).resolveSecretField = async () => 'acme-client-secret';
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const manager = new AuthManager({
      secret: SSO_SECRET,
      baseUrl: ORIGIN,
      dataEngine: engine,
      trustedOrigins: [ORIGIN, SSO_IDP],
      plugins: { sso: true },
      directSignIn: { provider: 'acme' },
      logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
    } as unknown as ConstructorParameters<typeof AuthManager>[0]);
    const auth: any = await manager.getAuthInstance();
    warnSpy.mockRestore();
    const ctx = await auth.$context;
    await ctx.adapter.create({
      model: 'ssoProvider',
      data: {
        providerId: 'acme',
        issuer: SSO_IDP,
        domain: 'acme.com',
        ...(protocol === 'saml'
          ? {
              samlConfig: JSON.stringify({
                issuer: SSO_IDP,
                entryPoint: `${SSO_IDP}/sso`,
                cert: 'MIIB',
                callbackUrl: `${SSO_AUTH}/sso/saml2/sp/acs/acme`,
                identifierFormat: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
                idpMetadata: { entityID: SSO_IDP },
                spMetadata: { entityID: `${SSO_AUTH}/sso/saml2/sp/metadata?providerId=acme` },
              }),
            }
          : {
              oidcConfig: JSON.stringify({
                issuer: SSO_IDP,
                clientId: 'acme-client',
                clientSecret: 'acme-client-secret',
                authorizationEndpoint: `${SSO_IDP}/authorize`,
                tokenEndpoint: `${SSO_IDP}/token`,
                jwksEndpoint: `${SSO_IDP}/jwks`,
                discoveryEndpoint: `${SSO_IDP}/.well-known/openid-configuration`,
                pkce: true,
                scopes: ['openid', 'email', 'profile'],
              }),
            }),
      },
    });
    return manager;
  }

  const start = (manager: AuthManager, query: string) =>
    manager.startDirectSignIn(new Request(`${SSO_AUTH}/sign-in/direct${query}`));

  /** The authorization URL's query without the per-start values (state, PKCE challenge). */
  const stableQuery = (location: string) => {
    const params = new URL(location).searchParams;
    for (const name of ['state', 'code_challenge']) params.delete(name);
    return Object.fromEntries([...params.entries()].sort());
  };

  it('an oidcProviders entry (the platform identity provider\'s shape): the authorization URL asks prompt=login, and is otherwise the same', async () => {
    const { app } = mount({ provider: PLATFORM_IDP });
    const plain = await app.request(`${ORIGIN}/api/v1/auth/sign-in/direct?callbackURL=%2F_console%2F`);
    const prompted = await app.request(`${ORIGIN}/api/v1/auth/sign-in/direct?callbackURL=%2F_console%2F&prompt=login`);
    expect(prompted.status).toBe(302);
    const location = prompted.headers.get('location')!;
    expect(`${new URL(location).origin}${new URL(location).pathname}`).toBe(`${IDP}/${PLATFORM_IDP}/authorize`);
    expect(new URL(location).searchParams.getAll('prompt')).toEqual(['login']);
    expect(new URL(plain.headers.get('location')!).searchParams.has('prompt')).toBe(false);
    expect(stableQuery(location)).toEqual({ ...stableQuery(plain.headers.get('location')!), prompt: 'login' });
  });

  it('an OpenID Connect SSO row: the authorization URL asks prompt=login, and is otherwise the same', async () => {
    const manager = await ssoManager('oidc');
    const plain = await start(manager, '?callbackURL=%2F_console%2F');
    const prompted = await start(manager, '?callbackURL=%2F_console%2F&prompt=login');
    expect(plain.status).toBe(302);
    expect(prompted.status).toBe(302);
    const location = prompted.headers.get('location')!;
    expect(`${new URL(location).origin}${new URL(location).pathname}`).toBe(`${SSO_IDP}/authorize`);
    expect(new URL(location).searchParams.getAll('prompt')).toEqual(['login']);
    expect(new URL(plain.headers.get('location')!).searchParams.has('prompt')).toBe(false);
    expect(stableQuery(location)).toEqual({ ...stableQuery(plain.headers.get('location')!), prompt: 'login' });
  });

  it('a SAML SSO row: prompt=login is refused 400 with the sentence that says why, and nothing is started', async () => {
    const manager = await ssoManager('saml');
    const prompted = await start(manager, '?callbackURL=%2F_console%2F&prompt=login');
    expect(prompted.status).toBe(400);
    expect((await prompted.json()).error).toEqual({ code: 'VALIDATION_ERROR', message: DIRECT_SIGN_IN_PROMPT_SAML_REFUSAL });
    expect(prompted.headers.getSetCookie()).toEqual([]);
  });

  it('CONTROL: the same SAML row without prompt still starts the SAML sign-in', async () => {
    const manager = await ssoManager('saml');
    const plain = await start(manager, '?callbackURL=%2F_console%2F');
    expect(plain.status).toBe(302);
    const location = new URL(plain.headers.get('location')!);
    expect(`${location.origin}${location.pathname}`).toBe(`${SSO_IDP}/sso`);
    expect(location.searchParams.get('SAMLRequest')).toBeTruthy();
    expect(location.searchParams.has('prompt')).toBe(false);
  });
});
