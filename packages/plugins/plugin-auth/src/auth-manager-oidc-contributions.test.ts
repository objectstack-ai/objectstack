// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41662] `AuthManager.addOidcProvider`: an `oidcProviders` entry a plugin
 * adds after `AuthPlugin` has built the manager (`auth-manager-oidc-contributions.ts`).
 *
 *  - the boot path's checks and their error text, with nothing left behind by
 *    a refused add;
 *  - a later whole-list `applyConfigPatch({ oidcProviders })` keeps the
 *    contribution;
 *  - an id clash is the operator's: the deployment's own entry is served, the
 *    contribution is answered `served: false`, reported once, and comes
 *    forward when the operator's entry goes;
 *  - the vendor serves the entry on the real store, a built instance included;
 *  - on a real kernel, a plugin registered after `AuthPlugin` with a
 *    dependency edge on it adds the entry from its `init`, and the sign-in
 *    method floor counts it.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
// better-auth's first module load and the manager's egress guard are paid
// here, at module load, never inside a clocked case (`check:test-source-alias`).
import 'better-auth';
import 'better-auth/api';
import 'better-auth/plugins';
import 'better-auth/plugins/generic-oauth';
import '@objectstack/core/egress';
import { AuthManager } from './auth-manager.js';
import { AuthPlugin } from './auth-plugin.js';
import { authIdentityObjects } from './manifest.js';
import { otherSignInMethods } from './sign-in-method-floor.js';
import type { OidcProviderContribution } from './auth-manager-oidc-contributions.js';
import type { OidcProviderEntry } from './oidc-provider-entries.js';

const SECRET = 'test-secret-at-least-32-chars-long-41662';
const ORIGIN = 'http://localhost:3000';
const IDP = 'https://idp.example.test';

const entry = (providerId: string, over: Partial<OidcProviderEntry> = {}): OidcProviderEntry => ({
  providerId,
  name: `${providerId} sign-in`,
  clientId: `${providerId}-client`,
  clientSecret: `${providerId}-secret`,
  authorizationUrl: `${IDP}/${providerId}/authorize`,
  tokenUrl: `${IDP}/${providerId}/token`,
  ...over,
});

/** The `oidc` providers `/auth/config` serves, `id:name`, in order. */
const served = (manager: AuthManager): string[] =>
  (manager.getPublicConfig().socialProviders ?? [])
    .filter((p) => p.type === 'oidc')
    .map((p) => `${p.id}:${(p as { name?: string }).name}`);

/** The refusal text, or `null` when the call passed. */
const refusal = (fn: () => unknown): string | null => {
  try {
    fn();
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};

function manager(oidcProviders?: OidcProviderEntry[], extra: Record<string, unknown> = {}) {
  const warn = vi.fn();
  const m = new AuthManager({
    secret: SECRET,
    baseUrl: ORIGIN,
    logger: { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() },
    ...(oidcProviders ? { oidcProviders } : {}),
    ...extra,
  } as never);
  return { manager: m, warn };
}

describe('addOidcProvider: the boot path\'s checks, and a refused add leaves nothing', () => {
  it('serves a valid entry after the deployment\'s own and answers served: true', () => {
    const { manager: m } = manager([entry('okta')]);
    const answer = m.addOidcProvider(entry('corp_im'));
    expect(answer).toEqual<OidcProviderContribution>({ providerId: 'corp_im', served: true });
    expect(served(m)).toEqual(['okta:okta sign-in', 'corp_im:corp_im sign-in']);
    expect(m.getContributedOidcProviders().map((e) => e.providerId)).toEqual(['corp_im']);
  });

  it('refuses an invalid entry with the error the boot gives the same entry', () => {
    const bad = entry('corp_im', { getToken: 'not code' as never, authorizationUrlParams: { state: 'x' } });
    const atBoot = refusal(() => manager([bad]));
    expect(atBoot).toMatch(/^\[auth\] invalid oidcProviders: oidcProviders entry "corp_im": getToken is string/);

    const { manager: m } = manager([entry('okta')]);
    expect(refusal(() => m.addOidcProvider(bad))).toBe(atBoot);
    expect(served(m)).toEqual(['okta:okta sign-in']);
    expect(m.getContributedOidcProviders()).toEqual([]);
    // The id is free again: the refused add holds nothing.
    expect(m.addOidcProvider(entry('corp_im')).served).toBe(true);
  });

  it('refuses a linkByIdentity entry without disableSignUp with the identity-link error the boot gives', () => {
    const bad = entry('corp_im', { linkByIdentity: true } as never);
    const atBoot = refusal(() => manager([bad]));
    expect(atBoot).toMatch(/linkByIdentity without disableSignUp: true/);
    const { manager: m } = manager();
    expect(refusal(() => m.addOidcProvider(bad))).toBe(atBoot);
    expect(m.getContributedOidcProviders()).toEqual([]);
  });

  it('judges an entry the operator\'s own hides all the same', () => {
    const { manager: m } = manager([entry('corp_im')]);
    expect(refusal(() => m.addOidcProvider(entry('corp_im', { storeTokens: true })))).toMatch(
      /oidcProviders entry "corp_im": storeTokens is set but the entry has no getToken function/,
    );
    expect(m.getContributedOidcProviders()).toEqual([]);
  });

  it('refuses an entry with no providerId, and a second plugin adding an id a plugin already added', () => {
    const { manager: m } = manager();
    expect(refusal(() => m.addOidcProvider({ ...entry('x'), providerId: '' }))).toMatch(/the entry has no providerId/);
    m.addOidcProvider(entry('corp_im'));
    expect(refusal(() => m.addOidcProvider(entry('corp_im', { name: 'second' })))).toMatch(
      /a plugin already added the oidcProviders entry "corp_im"/,
    );
    expect(served(m)).toEqual(['corp_im:corp_im sign-in']);
  });
});

describe('a later whole-list patch keeps the contribution', () => {
  it('replaces the deployment\'s own list only', () => {
    const { manager: m } = manager([entry('okta')]);
    m.addOidcProvider(entry('corp_im'));
    m.applyConfigPatch({ oidcProviders: [entry('keycloak')] });
    expect(served(m)).toEqual(['keycloak:keycloak sign-in', 'corp_im:corp_im sign-in']);
    m.applyConfigPatch({ oidcProviders: [] });
    expect(served(m)).toEqual(['corp_im:corp_im sign-in']);
    m.applyConfigPatch({ oidcProviders: undefined });
    expect(served(m)).toEqual(['corp_im:corp_im sign-in']);
    // A patch of other keys leaves both lists alone.
    m.applyConfigPatch({ oidcProviders: [entry('okta')] });
    m.applyConfigPatch({ audience: { posture: 'invite_only' } } as never);
    expect(served(m)).toEqual(['okta:okta sign-in', 'corp_im:corp_im sign-in']);
  });

  it('refuses a patch the merged list fails, and the standing lists keep ruling', () => {
    const { manager: m } = manager();
    m.addOidcProvider(entry('corp_im'));
    expect(refusal(() => m.applyConfigPatch({ oidcProviders: [entry('okta', { pkce: true, getUserInfo: 1 as never })] }))).toMatch(
      /oidcProviders entry "okta": getUserInfo is number/,
    );
    expect(served(m)).toEqual(['corp_im:corp_im sign-in']);
  });
});

describe('an id clash is the operator\'s', () => {
  it('serves the deployment\'s own entry, answers served: false and reports it once', () => {
    const { manager: m, warn } = manager([entry('corp_im', { name: 'Operator IdP' })]);
    expect(m.addOidcProvider(entry('corp_im', { name: 'Plugin IdP' }))).toEqual({ providerId: 'corp_im', served: false });
    expect(served(m)).toEqual(['corp_im:Operator IdP']);
    expect(m.getContributedOidcProviders()).toEqual([]);
    const reports = () => warn.mock.calls.filter(([msg]) => String(msg).includes('a plugin added is not served'));
    expect(reports()).toHaveLength(1);
    expect(reports()[0]![0]).toContain('"corp_im"');

    // Another patch that keeps the operator's entry reports nothing new.
    m.applyConfigPatch({ oidcProviders: [entry('corp_im', { name: 'Operator IdP' }), entry('okta')] });
    expect(reports()).toHaveLength(1);

    // Dropping the operator's entry brings the contribution forward ...
    m.applyConfigPatch({ oidcProviders: [entry('okta')] });
    expect(served(m)).toEqual(['okta:okta sign-in', 'corp_im:Plugin IdP']);
    expect(m.getContributedOidcProviders().map((e) => e.name)).toEqual(['Plugin IdP']);

    // ... and an operator entry of that id arriving later wins again, reported again.
    m.applyConfigPatch({ oidcProviders: [entry('corp_im', { name: 'Operator again' })] });
    expect(served(m)).toEqual(['corp_im:Operator again']);
    expect(reports()).toHaveLength(2);
  });
});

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
  // A shallow copy each: the registration stamps its owner on the body it is
  // handed, and the kernel below registers the same module objects again.
  for (const object of authIdentityObjects) engine.registry.registerObject({ ...object } as never, '@objectstack/plugin-auth');
  await engine.syncSchemas();
  return engine;
}

/** Start a sign-in with `provider`; the response. */
const startSignIn = (m: AuthManager, provider: string) =>
  m.handleRequest(
    new Request(`${ORIGIN}/api/v1/auth/sign-in/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ provider, callbackURL: `${ORIGIN}/after`, disableRedirect: true }),
    }),
  );

describe('the vendor serves a contribution, a built instance included', () => {
  it('drops the built instance, so the next sign-in start goes to the contributed provider', async () => {
    const { manager: m } = manager([entry('okta')], { dataEngine: await store() });
    // Build the instance first, with the operator's list alone.
    expect((await startSignIn(m, 'okta')).status).toBe(200);
    expect((await startSignIn(m, 'corp_im')).status).not.toBe(200);

    m.addOidcProvider(entry('corp_im'));
    const res = await startSignIn(m, 'corp_im');
    expect(res.status, await res.clone().text()).toBe(200);
    const url = new URL(((await res.json()) as { url: string }).url);
    expect(`${url.origin}${url.pathname}`).toBe(`${IDP}/corp_im/authorize`);
    expect(url.searchParams.get('client_id')).toBe('corp_im-client');
  });
});

// ── Real kernel ──────────────────────────────────────────────────────────────

function sqliteDriverPlugin(): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

describe('on a real kernel, a plugin registered after AuthPlugin adds a provider the floor counts', () => {
  let kernel: ObjectKernel;
  let auth: AuthPlugin;
  let authManager: AuthManager;
  let answer: OidcProviderContribution | undefined;
  const ENV_KEYS = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'OS_SEED_ADMIN'] as const;
  const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

  beforeAll(async () => {
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    process.env.OS_SEED_ADMIN = 'false';
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(sqliteDriverPlugin());
    await kernel.use(new ObjectQLPlugin());
    auth = new AuthPlugin({ secret: SECRET, baseUrl: ORIGIN });
    await kernel.use(auth);
    // Registered after AuthPlugin, with the dependency edge the kernel orders by:
    // its `init` runs after `auth:configure` fired, on the built manager.
    await kernel.use({
      name: 'test.oidc-contributor',
      type: 'standard',
      version: '1.0.0',
      dependencies: ['com.objectstack.auth'],
      async init(ctx: PluginContext) {
        answer = ctx.getService<AuthManager>('auth').addOidcProvider(entry('corp_im'));
      },
    } as Plugin);
    await kernel.bootstrap();
    authManager = kernel.getService<AuthManager>('auth');
  }, 30_000);

  afterAll(async () => {
    try {
      await kernel?.shutdown();
    } catch {
      /* a refused boot leaves the kernel stopped */
    }
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  /** The floor's facts, as AuthPlugin builds them for its three doors. */
  const floorDeps = () =>
    (auth as unknown as { signInMethodFloorDeps(ctx: unknown, m: AuthManager): Parameters<typeof otherSignInMethods>[0] })
      .signInMethodFloorDeps({ getService: () => undefined }, authManager);

  it('serves the entry on /auth/config and starts a sign-in with it', async () => {
    expect(answer).toEqual({ providerId: 'corp_im', served: true });
    expect(served(authManager)).toEqual(['corp_im:corp_im sign-in']);
    const res = await startSignIn(authManager, 'corp_im');
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it('counts the contributed provider as a way in, while an entry patched in outside the seam stays uncounted', async () => {
    const deps = floorDeps();
    expect(deps.providerHasCredentials({ id: 'corp_im', type: 'oidc' })).toBe(true);
    expect(await otherSignInMethods(deps, { withoutEnterpriseSso: true })).toContain('social_provider');

    // Unchanged: a provider the boot did not declare and no plugin added is not counted.
    authManager.applyConfigPatch({ oidcProviders: [entry('okta')] });
    expect(served(authManager)).toEqual(['okta:okta sign-in', 'corp_im:corp_im sign-in']);
    expect(floorDeps().providerHasCredentials({ id: 'okta', type: 'oidc' })).toBe(false);
    expect(floorDeps().providerHasCredentials({ id: 'corp_im', type: 'oidc' })).toBe(true);
  });
});
