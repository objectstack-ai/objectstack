// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39366 (ruling 7439454729 「非生产环境放行 http 回调」): a `web` OAuth client's
 * plain-`http:` loopback redirect is accepted on a development boot only.
 *
 * Since `@better-auth/oauth-provider` 1.7.29 the provider refuses every `http:`
 * redirect for a `web` client, loopback included, unless the
 * `allowInsecureRedirectUri` option accepts it. The cloud seeds every
 * platform-SSO client as `web` with an `http://<env>.localhost` callback on a
 * local stack, so local platform-SSO sign-in broke.
 *
 * Every door reading below is taken from the REAL provider, booted from the
 * exact options AuthManager hands it under the `NODE_ENV` named in the test,
 * never from that options object alone:
 *
 * 1. Development boot (`NODE_ENV=development`): a `web` client registers with
 *    `http://acme.localhost:…`, `http://localhost:…`, `http://127.0.0.1:…`
 *    and `http://[::1]:…` callbacks, and `/oauth2/authorize` with PKCE reaches
 *    consent for it.
 * 2. Production boot (`NODE_ENV=production`), and every other non-development
 *    value (`test`, unset): no callback is passed at all, the same registration
 *    is refused, and a `web` client already stored with an `http://*.localhost`
 *    callback (as the cloud seeds them) is refused at `/oauth2/authorize`.
 * 3. A non-loopback `http:` callback (`http://evil.example`,
 *    `http://localhost.evil.example`, `http://127.0.0.1.nip.io`, a private
 *    address) is refused on both boots.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
// Paid at collection, not inside a clocked case: the sign-in chain reaches
// `@objectstack/core/egress` lazily (check:test-source-alias).
import '@objectstack/core/egress';

import { AuthManager } from './auth-manager';
import { buildJwtPluginSchema } from './auth-schema-config.js';
import { insecureRedirectAllowanceForBoot } from './oauth-insecure-redirect-allowance.js';

// Same pattern as auth-manager.mcp-oauth-dcr-infer.test.ts: better-auth is
// mocked so AuthManager's own instance build stays cheap, and the options it
// hands `oauthProvider()` are captured. The server every door assertion runs
// against is a SEPARATE, REAL one booted from those options.
vi.mock('better-auth', () => ({
  betterAuth: vi.fn(() => ({ handler: vi.fn(), api: {} })),
}));
vi.mock('@better-auth/oauth-provider', () => ({
  oauthProvider: vi.fn((opts: any) => ({ id: 'oauth-provider', _opts: opts })),
}));

import { oauthProvider } from '@better-auth/oauth-provider';

const BASE_URL = 'https://acme.example.com';
const AUTH_BASE_PATH = '/api/v1/auth';
const ISSUER = `${BASE_URL}${AUTH_BASE_PATH}`;
const MCP_RESOURCE = `${BASE_URL}/api/v1/mcp`;
// RFC 7636 Appendix B challenge.
const PKCE_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

/** The cloud's local platform-SSO callback shape: an env host under `localhost`. */
const ENV_LOCALHOST = 'http://acme.localhost:3000/api/v1/auth/oauth2/callback/objectstack-cloud';
const LOOPBACK_CALLBACKS = [
  ENV_LOCALHOST,
  'http://localhost:5173/callback',
  'http://127.0.0.1:5000/callback',
  'http://127.9.9.9:5000/callback',
  'http://[::1]:5000/callback',
];
const NON_LOOPBACK_CALLBACKS = [
  'http://evil.example/cb',
  'http://localhost.evil.example/cb',
  'http://127.0.0.1.nip.io/cb',
  'http://acme.localhost.evil.example/cb',
  'http://192.168.1.50:8000/cb',
  'http://10.0.0.1/cb',
];

const ENV_KEYS = ['NODE_ENV', 'OS_MCP_SERVER_ENABLED', 'OS_OIDC_PROVIDER_ENABLED', 'OS_OIDC_DCR_ENABLED'] as const;
type EnvKey = (typeof ENV_KEYS)[number];

/** Runs `fn` with exactly `env` set for these keys (others deleted), then restores. */
async function withEnv<T>(env: Partial<Record<EnvKey, string>>, fn: () => Promise<T> | T): Promise<T> {
  const saved: Record<string, string | undefined> = {};
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  Object.assign(process.env, env);
  try {
    return await fn();
  } finally {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

/** The options AuthManager actually hands `oauthProvider()` on a `nodeEnv` boot. */
async function captureProviderOptions(nodeEnv: string | undefined): Promise<any> {
  const env: Partial<Record<EnvKey, string>> = { OS_MCP_SERVER_ENABLED: 'true' };
  if (nodeEnv !== undefined) env.NODE_ENV = nodeEnv;
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await withEnv(env, async () => {
      const manager = new AuthManager({ secret: 'test-secret-at-least-32-chars-long', baseUrl: BASE_URL });
      await manager.getAuthInstance();
    });
  } finally {
    warnSpy.mockRestore();
  }
  const opts = (oauthProvider as any).mock.calls.at(-1)?.[0];
  expect(opts, 'AuthManager must register the oauthProvider plugin').toBeDefined();
  return opts;
}

type Db = Record<string, any[]>;

/**
 * Boots a REAL better-auth server carrying the REAL provider configured with
 * `opts`, on the in-memory adapter over `db` (shared when given, so a client
 * stored through one boot can be read by another).
 */
async function bootRealAuthorizationServer(opts: any, shared?: Db): Promise<{ auth: any; db: Db }> {
  const [{ betterAuth }, { memoryAdapter }, { jwt }, { oauthProvider: realOauthProvider }] = await Promise.all([
    vi.importActual<typeof import('better-auth')>('better-auth'),
    import('better-auth/adapters/memory'),
    import('better-auth/plugins'),
    vi.importActual<typeof import('@better-auth/oauth-provider')>('@better-auth/oauth-provider'),
  ]);
  const plugin = realOauthProvider(opts);
  const pluginSchema = (plugin as any).schema as Record<string, { modelName?: string }>;
  const db: Db = shared ?? {};
  for (const m of ['user', 'session', 'account', 'verification', 'jwks']) db[m] = db[m] ?? [];
  for (const [model, def] of Object.entries(pluginSchema ?? {})) {
    const name = def.modelName ?? model;
    db[name] = db[name] ?? [];
  }
  const jwtPlugin = jwt({ schema: buildJwtPluginSchema() as any });
  const jwksModel = (jwtPlugin as any).schema?.jwks?.modelName ?? 'jwks';
  db[jwksModel] = db[jwksModel] ?? [];
  const auth = betterAuth({
    baseURL: BASE_URL,
    basePath: AUTH_BASE_PATH,
    secret: 'test-secret-at-least-32-chars-long',
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    plugins: [jwtPlugin, plugin as any],
  });
  await auth.$context;
  return { auth, db };
}

/** A `web` client registration with `redirectUri`, the type the cloud seeds platform-SSO clients with. */
async function registerWeb(auth: any, redirectUri: string): Promise<{ status: number; body: any }> {
  const res = await auth.handler(
    new Request(`${ISSUER}/oauth2/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'platform-sso-probe',
        application_type: 'web',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }),
    }),
  );
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}

let signUpCounter = 0;
async function signUp(auth: any): Promise<string> {
  signUpCounter += 1;
  const res = await auth.handler(
    new Request(`${ISSUER}/sign-up/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: `dev${signUpCounter}@acme.example.com`, password: 'password-12345', name: 'Dev' }),
    }),
  );
  return String(res.headers.get('set-cookie') ?? '')
    .split(',')
    .map((c: string) => c.split(';')[0]!.trim())
    .join('; ');
}

/** GET /oauth2/authorize with S256 PKCE. */
async function authorize(auth: any, cookie: string, clientId: string, redirectUri: string): Promise<string> {
  const url = new URL(`${ISSUER}/oauth2/authorize`);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid profile email');
  url.searchParams.set('state', 'st');
  url.searchParams.set('resource', MCP_RESOURCE);
  url.searchParams.set('code_challenge', PKCE_CHALLENGE);
  url.searchParams.set('code_challenge_method', 'S256');
  const res = await auth.handler(new Request(url.toString(), { method: 'GET', headers: { cookie } }));
  return res.headers.get('location') ?? '';
}

function expectRefusedRegistration(reg: { status: number; body: any }): void {
  expect(reg.status, JSON.stringify(reg.body)).toBe(400);
  expect(reg.body?.error, JSON.stringify(reg.body)).toBe('invalid_redirect_uri');
  expect(reg.body?.client_id, 'a refused registration has no client id').toBeUndefined();
}

afterEach(() => {
  (oauthProvider as any).mockClear();
});

describe('insecureRedirectAllowanceForBoot: the boot signal and the host matcher', () => {
  it('a development boot gets a callback that accepts loopback hosts only', async () => {
    await withEnv({ NODE_ENV: 'development' }, () => {
      const allow = insecureRedirectAllowanceForBoot();
      expect(allow, 'a development boot passes a callback').toBeTypeOf('function');
      for (const uri of LOOPBACK_CALLBACKS) expect(allow!(new URL(uri)), uri).toBe(true);
      for (const uri of NON_LOOPBACK_CALLBACKS) expect(allow!(new URL(uri)), uri).toBe(false);
    });
  });

  it.each([['production'], ['test'], ['staging'], ['Development'], [undefined]])(
    'NODE_ENV=%s passes no callback at all',
    async (nodeEnv) => {
      const env: Partial<Record<EnvKey, string>> = {};
      if (nodeEnv !== undefined) env.NODE_ENV = nodeEnv;
      await withEnv(env, () => {
        expect(insecureRedirectAllowanceForBoot()).toBeUndefined();
      });
    },
  );
});

describe('on the real provider: development boot accepts a web client’s http loopback callback', () => {
  it('AuthManager hands the provider the callback on a development boot', async () => {
    const opts = await captureProviderOptions('development');
    expect(opts.allowInsecureRedirectUri).toBeTypeOf('function');
  });

  it.each(LOOPBACK_CALLBACKS.map((u) => [u]))('%s registers as a web client and reaches consent', async (uri) => {
    const server = await bootRealAuthorizationServer(await captureProviderOptions('development'));
    const reg = await registerWeb(server.auth, uri);
    expect(reg.status, JSON.stringify(reg.body)).toBe(201);
    expect(reg.body.application_type).toBe('web');
    const cookie = await signUp(server.auth);
    const location = await authorize(server.auth, cookie, reg.body.client_id, uri);
    expect(location, 'the authorize step reaches consent').toContain('/oauth/consent');
    expect(location).not.toContain('error=');
  });

  it.each(NON_LOOPBACK_CALLBACKS.map((u) => [u]))('%s stays refused', async (uri) => {
    const server = await bootRealAuthorizationServer(await captureProviderOptions('development'));
    expectRefusedRegistration(await registerWeb(server.auth, uri));
  });
});

describe('on the real provider: production keeps the vendor refusal', () => {
  it.each([['production'], ['test'], [undefined]])('NODE_ENV=%s hands the provider no callback', async (nodeEnv) => {
    const opts = await captureProviderOptions(nodeEnv);
    expect(opts.allowInsecureRedirectUri).toBeUndefined();
  });

  it.each([...LOOPBACK_CALLBACKS, ...NON_LOOPBACK_CALLBACKS].map((u) => [u]))(
    '%s is refused at registration',
    async (uri) => {
      const server = await bootRealAuthorizationServer(await captureProviderOptions('production'));
      expectRefusedRegistration(await registerWeb(server.auth, uri));
    },
  );

  it('a web client already stored with an http *.localhost callback is refused at /oauth2/authorize', async () => {
    // The cloud seeds platform-SSO clients straight into storage, past the
    // registration door. Store one through a development boot, then read the
    // same storage through a production boot: only the authorize door is left.
    const db: Db = {};
    const dev = await bootRealAuthorizationServer(await captureProviderOptions('development'), db);
    const reg = await registerWeb(dev.auth, ENV_LOCALHOST);
    expect(reg.status, JSON.stringify(reg.body)).toBe(201);

    const prod = await bootRealAuthorizationServer(await captureProviderOptions('production'), db);
    const cookie = await signUp(prod.auth);
    const location = await authorize(prod.auth, cookie, reg.body.client_id, ENV_LOCALHOST);
    expect(location, 'production never reaches consent for it').not.toContain('/oauth/consent');
    expect(location, 'no authorization code is issued').not.toMatch(/[?&]code=/);
    const refusal = new URL(location, BASE_URL).searchParams;
    expect(refusal.get('error'), location).toBe('invalid_request');
    // The Console's login page tells this refusal from any other `invalid_request`
    // by how its description begins (`isRefusedAddress`, ssoCallbackRefusal.ts).
    expect(refusal.get('error_description'), location).toMatch(/^Redirect URI must use HTTPS/);

    // Differential: the same stored client through a development boot reaches consent.
    const devCookie = await signUp(dev.auth);
    const devLocation = await authorize(dev.auth, devCookie, reg.body.client_id, ENV_LOCALHOST);
    expect(devLocation, 'the same client on a development boot reaches consent').toContain('/oauth/consent');
  });
});
