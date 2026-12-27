// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#32085] The SSO provider lifecycle — see `sso-provider-lifecycle.ts` and the
 * edit bridge in `register-sso-provider.ts` for the rules this file pins.
 *
 * Everything is real except the IdP, which no case needs: a real ObjectQL
 * engine over better-sqlite3, the real `AuthManager` with the real `sso()`
 * plugin, real sign-ups and session cookies, and the real `AuthPlugin` route
 * registration on a Hono app for the `/admin/sso/*` doors. The harness is the
 * one `sso-register-platform-admin-gate.test.ts` runs on (its RBAC objects
 * declared locally, the platform admin granted the ADR-0068 way), with the
 * grant table carrying the `reason` column the projection writes.
 *
 * Pinned:
 *
 *  1. Deleting a provider names what it removes, before (the delete action's
 *     preflight read) and after (the delete's own answer): the users it
 *     unlinks and those of them with no other sign-in method; and after a
 *     delete the vendor admitted, the provider's group mappings and the
 *     grants whose reason is exactly its projection marker are gone, while a
 *     grant by hand, another provider's, and another provider's mapping stay.
 *     A refused delete removes nothing; a count that cannot be read refuses
 *     the delete; a cleanup that fails is said in the answer and at `error`.
 *  2. One email domain, one provider: register (both doors) and a domain edit
 *     onto a served domain are refused `409 RESOURCE_CONFLICT` on `domain`,
 *     naming the holder to a platform administrator; a subdomain beside its
 *     parent is accepted. [#32308] So is refused a subdomain inside a list
 *     beside its parent, either way round, and an entry spelled another way
 *     (Unicode or punycode, a trailing dot); a list with no subdomain of the
 *     parent, and a look-alike name, stay accepted.
 *  3. The edit door: a SAML signing certificate rotates with users linked (and
 *     may overlap the current one), an identity change with users linked is
 *     refused with that reason, an OIDC client secret is replaced without ever
 *     being answered, and a field of the other protocol is refused naming the
 *     right action. [#32308] An OIDC provider with userinfo opted out keeps
 *     its stored endpoint through an edit (the parked member survives the
 *     vendor's merge).
 */

import { describe, it, expect, afterEach, vi, beforeAll } from 'vitest';
// The egress guard the SSO discovery reaches is loaded at module top, never inside a clocked case.
import '@objectstack/core/egress';
import 'better-auth/plugins/phone-number';
import 'better-auth/plugins/magic-link';
import { generateKeyPairSync, sign, X509Certificate, type KeyObject } from 'node:crypto';
import { Hono } from 'hono';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ADMIN_FULL_ACCESS } from '@objectstack/spec/identity';
import { ADMIN_FULL_ACCESS_CAPABILITIES } from '@objectstack/spec';
import { Field, MAX_BULK_PER_ROW_HOOK_ROWS, ObjectSchema } from '@objectstack/spec/data';
import { SysSecret } from '@objectstack/platform-objects';
import { SysSsoProvider } from '@objectstack/platform-objects/identity';
import type { PluginContext } from '@objectstack/core';
import type { CryptoHandle, ICryptoProvider } from '@objectstack/spec/contracts';
import { AuthManager } from './auth-manager.js';
import { AuthPlugin } from './auth-plugin.js';
import { authIdentityObjects, authObjectExtensions } from './manifest.js';
import { createTenancyService } from './tenancy-service.js';
import { inviteForAudienceGate } from './audience-gate-test-support';
import { bindTestSecurityCatalog } from './__tests__/security-catalog.testkit';
import { relaxTenantColumns } from './pre-18-tenant-column.testkit.js';
import { PLACEHOLDER_EMAIL_DOMAIN } from './placeholder-email.js';
import { ssoGroupProjectionReason } from './scim-group-projection.js';
import { createEngineSsoProviderConfigReader, runSsoProviderDeleteImpact } from './register-sso-provider.js';
import { providerDomains, reportSsoProviderAccessSweep, sweepDeletedSsoProviderAccess } from './sso-provider-lifecycle.js';
import { registerIdentityWriteGuard } from './identity-write-guard.js';
import { SSO_SIGN_IN_RENEWAL_REVOKE_REASON, runSsoSignInRenewal } from './sso-sign-in-renewal.js';

const BASE = 'http://localhost:3000';
const AUTH = `${BASE}/api/v1/auth`;
const SECRET = 'test-secret-at-least-32-chars-long-32085';
const PASSWORD = 'S3cure!Passw0rd-32085';
const SYSTEM = { context: { isSystem: true } } as const;
const ORG = 'org_acme_32085';
const ADMIN_EMAIL = 'platformadmin@example.com';

// ── Fixture objects (the `sso-register-platform-admin-gate.test.ts` set) ────

const sysPermissionSet = {
  name: 'sys_permission_set',
  label: 'Permission Set',
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    name: { name: 'name', type: 'text' as const },
  },
};

/** The grant table, with the `reason` column the SSO projection writes its marker to. */
const sysUserPermissionSet = {
  name: 'sys_user_permission_set',
  label: 'User Permission Set',
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    user_id: { name: 'user_id', type: 'text' as const },
    permission_set_id: { name: 'permission_set_id', type: 'text' as const },
    permission_set: { name: 'permission_set', type: 'text' as const },
    organization_id: { name: 'organization_id', type: 'text' as const },
    reason: { name: 'reason', type: 'text' as const },
  },
};

const sysPosition = {
  name: 'sys_position',
  label: 'Position',
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    name: { name: 'name', type: 'text' as const },
    active: { name: 'active', type: 'boolean' as const },
    organization_id: { name: 'organization_id', type: 'text' as const },
  },
};

const sysUserPosition = {
  name: 'sys_user_position',
  label: 'User Position',
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    user_id: { name: 'user_id', type: 'text' as const },
    position: { name: 'position', type: 'text' as const },
    organization_id: { name: 'organization_id', type: 'text' as const },
  },
};

/** An object with the fields plugin-auth's manifest adds to it (`authObjectExtensions`), e.g. `oidc_client_secret`. */
function withAuthExtensions(object: { name?: string; fields?: Record<string, unknown> }): unknown {
  const extension = authObjectExtensions.find((e) => e.extend === object.name);
  return extension ? { ...object, fields: { ...object.fields, ...extension.fields } } : object;
}

/** A stand-in `ICryptoProvider`: base64 is enough to round-trip the OIDC client secret column. */
function base64Crypto(): ICryptoProvider {
  let n = 0;
  return {
    async encrypt(plain: string): Promise<CryptoHandle> {
      n += 1;
      return { id: `sec_${n}`, kmsKeyId: 'local', alg: 'test-b64', version: 1, ciphertext: Buffer.from(plain, 'utf8').toString('base64') };
    },
    async decrypt(handle: CryptoHandle): Promise<string> { return Buffer.from(handle.ciphertext, 'base64').toString('utf8'); },
    async rotateKey(handle: CryptoHandle): Promise<CryptoHandle> { return { ...handle, version: handle.version + 1 }; },
    digest(plain: string): string { return `d:${plain.length}`; },
    async keyedDigest(plain: string): Promise<string> { return `k:${plain.length}`; },
  };
}

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) {
    const e = engines.pop();
    try {
      await (e as unknown as { destroy?(): Promise<void> })?.destroy?.();
    } catch {
      /* noop */
    }
  }
});

async function bootEngine(): Promise<ObjectQL> {
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  for (const object of [...authIdentityObjects, SysSecret]) {
    engine.registry.registerObject(withAuthExtensions(object) as never, '@objectstack/plugin-auth');
  }
  for (const object of [sysPermissionSet, sysUserPermissionSet, sysPosition, sysUserPosition]) {
    engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  }
  await engine.syncSchemas();
  await relaxTenantColumns(engine, ['sys_permission_set']);
  engine.setCryptoProvider(base64Crypto());
  return bindTestSecurityCatalog(engine, { permissions: [{ name: ADMIN_FULL_ACCESS, ...ADMIN_FULL_ACCESS_CAPABILITIES }] });
}

const mockCtx = (): PluginContext =>
  ({
    registerService: vi.fn(),
    getService: vi.fn((name: string) => (name === 'manifest' ? { register: vi.fn() } : undefined)),
    getServices: vi.fn(() => new Map()),
    hook: vi.fn(),
    trigger: vi.fn(),
    logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    getKernel: vi.fn(),
  }) as any;

const cookiesFrom = (res: Response): string =>
  (res.headers.get('set-cookie') ?? '')
    .split(',')
    .map((c) => c.split(';')[0].trim())
    .filter(Boolean)
    .join('; ');

interface Stage {
  engine: ObjectQL;
  manager: AuthManager;
  app: Hono;
  error: ReturnType<typeof vi.fn>;
  adminId: string;
  adminCookie: string;
  send: (r: Request) => Promise<Response>;
  signUp: (email: string) => Promise<string>;
  userIdOf: (email: string) => Promise<string>;
}

/** A deployment with SSO on, a signed-in platform administrator, and the real route registration. */
async function stage(config: Record<string, unknown> = {}): Promise<Stage> {
  const engine = await bootEngine();
  const error = vi.fn();
  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: BASE,
    dataEngine: engine as never,
    getTenancy: () => createTenancyService({ requested: 'isolated', probeIsolation: () => true }),
    plugins: { organization: true, sso: true },
    logger: { error, warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
    ...config,
  } as never);
  const send = (r: Request) => manager.handleRequest(r);
  const signUp = async (email: string): Promise<string> => {
    const invitationId = await inviteForAudienceGate(engine, email);
    const res = await send(
      new Request(`${AUTH}/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: BASE },
        body: JSON.stringify({ email, password: PASSWORD, name: email.split('@')[0], invitationId }),
      }),
    );
    expect(res.status, `sign-up ${email}: ${await res.clone().text()}`).toBeLessThan(400);
    return cookiesFrom(res);
  };
  const userIdOf = async (email: string): Promise<string> => {
    const row = (await engine.findOne('sys_user', { where: { email } }, SYSTEM as never)) as Record<string, unknown> | null;
    expect(row, `no sys_user row for ${email}`).toBeTruthy();
    return String(row!.id);
  };

  const adminCookie = await signUp(ADMIN_EMAIL);
  const adminId = await userIdOf(ADMIN_EMAIL);
  // ADR-0068 D2: an `admin_full_access` link owned by the Default Organization.
  await engine.insert('sys_organization', { id: 'org_default', name: 'Default Organization', slug: 'default' }, SYSTEM as never);
  await engine.insert('sys_organization', { id: ORG, name: 'Acme', slug: 'acme-32085' }, SYSTEM as never);
  await residue(engine, 'sys_permission_set', { id: 'ps_admin_full_access', name: ADMIN_FULL_ACCESS });
  await residue(engine, 'sys_user_permission_set', {
    id: 'ups_platform_admin',
    user_id: adminId,
    permission_set_id: 'ps_admin_full_access',
    permission_set: 'admin_full_access',
    organization_id: 'org_default',
  });

  const app = new Hono();
  const ctx = mockCtx();
  const plugin = new AuthPlugin({ secret: SECRET });
  await plugin.init(ctx);
  (plugin as any).authManager = manager;
  (plugin as any).registerAuthRoutes({ getRawApp: () => app, getPort: () => 0 }, ctx);

  return { engine, manager, app, error, adminId, adminCookie, send, signUp, userIdOf };
}

/** A fixture row written beneath the engine (no hooks), as the platform admin grant is. */
function residue(engine: ObjectQL, object: string, row: Record<string, unknown>): Promise<unknown> {
  return (engine as any).getDriver(object).create(object, row);
}

/** A provider stored through better-auth's own adapter, as the vendor's register writes it. */
async function storeProvider(
  s: Stage,
  provider: { providerId: string; domain: string; userId?: string; issuer?: string; oidcConfig?: Record<string, unknown>; samlConfig?: Record<string, unknown> },
): Promise<void> {
  const auth: any = await s.manager.getAuthInstance();
  const ctx = await auth.$context;
  const issuer = provider.issuer ?? `https://${provider.providerId}.idp.example`;
  await ctx.adapter.create({
    model: 'ssoProvider',
    data: {
      providerId: provider.providerId,
      issuer,
      domain: provider.domain,
      userId: provider.userId ?? s.adminId,
      ...(provider.samlConfig
        ? { samlConfig: JSON.stringify(provider.samlConfig) }
        : { oidcConfig: JSON.stringify(provider.oidcConfig ?? { issuer, clientId: `${provider.providerId}-client`, clientSecret: 'stored-secret', pkce: true }) }),
    },
  });
}

/** Link `userId` to `providerId` the way a sign-in through it does: an `account` row of that provider. */
async function link(s: Stage, userId: string, providerId: string, accountId: string): Promise<void> {
  const auth: any = await s.manager.getAuthInstance();
  const ctx = await auth.$context;
  await ctx.adapter.create({ model: 'account', data: { accountId, providerId, userId } });
}

/** A user with no password, who has only ever signed in through an identity provider. */
async function ssoOnlyUser(s: Stage, email: string): Promise<string> {
  const auth: any = await s.manager.getAuthInstance();
  const ctx = await auth.$context;
  const user = await ctx.adapter.create({ model: 'user', data: { email, name: email.split('@')[0], emailVerified: true } });
  return String(user.id);
}

const postJson = (s: Stage, path: string, body: unknown, cookie: string | undefined = s.adminCookie) =>
  s.send(
    new Request(`${AUTH}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  );

const bridge = (s: Stage, method: 'GET' | 'POST', path: string, body?: unknown, cookie: string = s.adminCookie) =>
  s.app.request(`${AUTH}${path}`, {
    method,
    headers: { 'content-type': 'application/json', origin: BASE, cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

async function rows(s: Stage, object: string, where: Record<string, unknown> = {}): Promise<Record<string, unknown>[]> {
  return (await s.engine.find(object, { where }, SYSTEM as never)) as Record<string, unknown>[];
}

/** Run every `kernel:ready` hook `AuthPlugin.start()` registers, over `engine`, each on its own. */
async function boot(engine: ObjectQL): Promise<ReturnType<typeof vi.fn>> {
  const handlers = new Map<string, Array<() => Promise<void>>>();
  const error = vi.fn();
  const ctx = {
    ...mockCtx(),
    getService: vi.fn((name: string) => (name === 'manifest' ? { register: vi.fn() } : name === 'objectql' ? engine : undefined)),
    hook: vi.fn((name: string, handler: () => Promise<void>) => {
      if (!handlers.has(name)) handlers.set(name, []);
      handlers.get(name)!.push(handler);
    }),
    logger: { info: vi.fn(), error, warn: vi.fn(), debug: vi.fn() },
  } as unknown as PluginContext;
  const plugin = new AuthPlugin({ secret: SECRET, baseUrl: BASE, registerRoutes: false });
  await plugin.init(ctx);
  await plugin.start(ctx);
  for (const handler of handlers.get('kernel:ready') ?? []) {
    try { await handler(); } catch { /* a sibling hook this harness cannot serve */ }
  }
  return error;
}

// ── 1. Deleting a provider ──────────────────────────────────────────────────

const PROVIDER = 'acme-okta';
const OTHER = 'globex-entra';
const MARKER = ssoGroupProjectionReason(PROVIDER);

describe('deleting an SSO provider names what it removes, and removes what the provider left behind', () => {
  /**
   * `acme-okta` with two linked users — Mia, who has only that sign-in, and
   * Ann, who also has a password — two group mappings, and the two grants
   * they projected; beside them a grant made by hand, a grant and a mapping of
   * another provider, and a SCIM mapping, none of which the delete may touch.
   */
  async function arrange() {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    await storeProvider(s, { providerId: OTHER, domain: 'globex.example' });
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    await s.signUp('ann@acme.example');
    const ann = await s.userIdOf('ann@acme.example');
    await link(s, mia, PROVIDER, 'idp-sub-mia');
    await link(s, ann, PROVIDER, 'idp-sub-ann');

    const mapping = (id: string, kind: string, source: string, set: string) =>
      residue(s.engine, 'sys_idp_group_mapping', {
        id, source_kind: kind, source_id: source, group_display_name: `${set} group`, permission_set: set, organization_id: ORG,
      });
    await mapping('map_acme_sales', 'sso', PROVIDER, 'sales_reader');
    await mapping('map_acme_support', 'sso', PROVIDER, 'support_agent');
    await mapping('map_globex_sales', 'sso', OTHER, 'sales_reader');
    await mapping('map_scim_sales', 'scim', 'scim_conn_1', 'sales_reader');

    const grant = (id: string, userId: string, set: string, reason: string | null) =>
      residue(s.engine, 'sys_user_permission_set', { id, user_id: userId, permission_set: set, organization_id: ORG, reason });
    await grant('ups_mia_sales', mia, 'sales_reader', MARKER);
    await grant('ups_ann_support', ann, 'support_agent', MARKER);
    await grant('ups_ann_by_hand', ann, 'sales_reader', null);
    await grant('ups_ann_globex', ann, 'sales_reader', ssoGroupProjectionReason(OTHER));
    return { s, mia, ann };
  }

  const remove = (s: Stage, providerId: string, cookie?: string) => postJson(s, '/sso/delete-provider', { providerId }, cookie);

  it('the preflight read names the users unlinked, those with no other sign-in method linked, and the mappings and grants removed', async () => {
    const { s } = await arrange();
    const res = await bridge(s, 'GET', `/admin/sso/delete-impact?providerId=${PROVIDER}`);
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body).toEqual({
      success: true,
      data: {
        providerId: PROVIDER,
        linkedUsers: 2,
        usersWithoutOtherSignIn: 1,
        apiKeysSuspended: 0,
        calendarLinksDeleted: 0,
        authorizedAppsSuspended: 0,
        groupMappings: 2,
        projectedGrants: 2,
        summary:
          "Deleting SSO provider 'acme-okta' unlinks 2 users from it; 1 of them has no other sign-in method linked (no password, no other provider). "
          + 'It also removes 2 IdP group mappings and the 2 permission-set grants they gave. '
          + 'Every live session signed in through it ends, your own included if you signed in through it, as does every live '
          + 'session that records no sign-in provider. For that user, every session ends, 0 API keys are suspended (their owners '
          + 'restore them after signing in again, or a platform administrator does), 0 calendar links are deleted and cannot be '
          + 'restored (their owners make new ones after signing in again), and the access of 0 authorized apps ends '
          + '(the next connect asks again). The SCIM credentials and OAuth applications that user registered are left as they are.',
      },
    });
    // A read: nothing moved.
    expect(await rows(s, 'sys_account', { provider_id: PROVIDER })).toHaveLength(2);
    expect(await rows(s, 'sys_user_permission_set', { reason: MARKER })).toHaveLength(2);
  }, 30_000);

  it('the preflight read refuses an unknown provider 404 and an unknown or repeated parameter 400', async () => {
    const { s } = await arrange();
    const unknown = await bridge(s, 'GET', '/admin/sso/delete-impact?providerId=nobody');
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as any).error.code).toBe('RESOURCE_NOT_FOUND');
    const extra = await bridge(s, 'GET', `/admin/sso/delete-impact?providerId=${PROVIDER}&userId=x`);
    expect(extra.status).toBe(400);
    expect(((await extra.json()) as any).error.code).toBe('VALIDATION_ERROR');
    const repeated = await bridge(s, 'GET', `/admin/sso/delete-impact?providerId=${PROVIDER}&providerId=${OTHER}`);
    expect(repeated.status).toBe(400);
    const missing = await bridge(s, 'GET', '/admin/sso/delete-impact');
    expect(missing.status).toBe(400);
  }, 30_000);

  it('the delete answers the counts, and removes the provider mappings and the grants carrying its marker only', async () => {
    const { s, ann } = await arrange();
    const res = await remove(s, PROVIDER);
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body).toEqual({
      success: true,
      data: {
        providerId: PROVIDER,
        unlinkedUsers: 2,
        usersWithoutOtherSignIn: 1,
        revokedSessions: 0,
        removedGroupMappings: 2,
        removedGrants: 2,
        suspendedUsers: 1,
        suspendedApiKeys: 0,
        deletedCalendarLinks: 0,
        endedAuthorizedApps: 0,
        dependentsRemoved: true,
        message:
          "Deleting SSO provider 'acme-okta' unlinked 2 users from it; 1 of them had no other sign-in method linked (no password, no other provider). "
          + 'It removed 2 IdP group mappings and the 2 permission-set grants they gave. It ended 0 live sessions signed in through it. '
          + 'For the 1 user left with no sign-in method, it ended 0 sessions, suspended 0 API keys (restored by the owner after '
          + 'signing in again, or by a platform administrator), deleted 0 calendar links (not restorable) and ended the access of 0 authorized apps.',
      },
    });

    // The vendor's half: the provider and its accounts are gone; Ann's password stays.
    expect(await rows(s, 'sys_sso_provider', { provider_id: PROVIDER })).toHaveLength(0);
    expect(await rows(s, 'sys_account', { provider_id: PROVIDER })).toHaveLength(0);
    expect((await rows(s, 'sys_account', { user_id: ann })).map((r) => r.provider_id)).toEqual(['credential']);

    // Ours: the provider's mappings and marker grants are gone; nothing else moved.
    expect((await rows(s, 'sys_idp_group_mapping')).map((r) => r.id).sort()).toEqual(['map_globex_sales', 'map_scim_sales']);
    expect((await rows(s, 'sys_user_permission_set')).map((r) => r.id).sort()).toEqual([
      'ups_ann_by_hand',
      'ups_ann_globex',
      'ups_platform_admin',
    ]);
    expect(s.error).not.toHaveBeenCalled();
  }, 30_000);

  it('a delete the vendor refuses removes nothing and carries no counts', async () => {
    const { s } = await arrange();
    const memberCookie = await s.signUp('member@example.com');
    const refused = await remove(s, PROVIDER, memberCookie);
    const body = (await refused.json()) as any;
    expect(refused.status, JSON.stringify(body)).toBe(403);
    expect(body.data).toBeUndefined();
    const unknown = await remove(s, 'nobody');
    expect(unknown.status).toBe(404);

    expect(await rows(s, 'sys_sso_provider', { provider_id: PROVIDER })).toHaveLength(1);
    expect(await rows(s, 'sys_account', { provider_id: PROVIDER })).toHaveLength(2);
    expect(await rows(s, 'sys_idp_group_mapping')).toHaveLength(4);
    expect(await rows(s, 'sys_user_permission_set', { reason: MARKER })).toHaveLength(2);
  }, 30_000);

  it('a count that cannot be read refuses the delete 503, and nothing is deleted', async () => {
    const { s } = await arrange();
    const find = s.engine.find.bind(s.engine);
    vi.spyOn(s.engine, 'find').mockImplementation(async (object: string, ...rest: unknown[]) => {
      if (object === 'sys_idp_group_mapping') throw new Error('mapping table unreachable');
      return (find as any)(object, ...rest);
    });
    const res = await remove(s, PROVIDER);
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(503);
    expect(body.code).toBe('SERVICE_UNAVAILABLE');
    expect(body.message).toContain('its IdP group mappings could not be counted');
    vi.restoreAllMocks();
    expect(await rows(s, 'sys_sso_provider', { provider_id: PROVIDER })).toHaveLength(1);
    expect(await rows(s, 'sys_account', { provider_id: PROVIDER })).toHaveLength(2);
  }, 30_000);

  it('a cleanup that fails after the delete is said in the answer and once at error', async () => {
    const { s } = await arrange();
    const del = s.engine.delete.bind(s.engine);
    vi.spyOn(s.engine, 'delete').mockImplementation(async (object: string, ...rest: unknown[]) => {
      if (object === 'sys_user_permission_set') throw new Error('grant table read-only');
      return (del as any)(object, ...rest);
    });
    const res = await remove(s, PROVIDER);
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.data).toMatchObject({ providerId: PROVIDER, unlinkedUsers: 2, dependentsRemoved: false, removedGrants: 0 });
    expect(body.data.message).toContain('could NOT be removed');
    expect(s.error).toHaveBeenCalledTimes(1);
    expect(String(s.error.mock.calls[0][0])).toContain(MARKER);
  }, 30_000);
});

describe('deleting an SSO provider ends the live sessions signed in through it', () => {
  it("revokes them; an ended one keeps its own reason, and another provider's and a password session stay", async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    await storeProvider(s, { providerId: OTHER, domain: 'globex.example' });
    // Mia keeps another sign-in method (a link to the other provider), so only
    // the sessions signed in through the deleted provider end.
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    await link(s, mia, PROVIDER, 'idp-sub-mia');
    await link(s, mia, OTHER, 'idp-sub-mia-globex');
    const later = new Date(Date.now() + 3_600_000);
    const session = (id: string, provider: string | null, extra: Record<string, unknown> = {}) =>
      // Rows as this version writes them: each records how it was signed in (the marker).
      residue(s.engine, 'sys_session', { id, user_id: mia, token: `tok_${id}`, expires_at: later, sso_provider_id: provider, sso_provider_recorded: true, ...extra });
    await session('ses_acme_1', PROVIDER);
    await session('ses_acme_2', PROVIDER);
    await session('ses_acme_ended', PROVIDER, { revoked_at: new Date(0), revoke_reason: 'user_revoked' });
    // Already past its expiry: not live, so not revoked (it stays an ordinary expired row the TTL sweep reaps).
    await session('ses_acme_expired', PROVIDER, { expires_at: new Date(Date.now() - 60_000) });
    await session('ses_globex', OTHER);
    await session('ses_password', null);

    const res = await postJson(s, '/sso/delete-provider', { providerId: PROVIDER });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.data).toMatchObject({ revokedSessions: 2, dependentsRemoved: true });

    const byId = new Map((await rows(s, 'sys_session', { user_id: mia })).map((r) => [r.id, r]));
    for (const id of ['ses_acme_1', 'ses_acme_2']) expect(byId.get(id)?.revoke_reason, id).toBe('sso_provider_deleted');
    expect(byId.get('ses_acme_ended')?.revoke_reason).toBe('user_revoked');
    for (const id of ['ses_globex', 'ses_password', 'ses_acme_expired']) expect(byId.get(id)?.revoked_at ?? null, id).toBeNull();
  });
});

describe('deleting an SSO provider suspends the access of every user it leaves with no other sign-in method', () => {
  /**
   * `acme-okta` with Mia, who signs in only through it, and Ann, who also has
   * a password. Each holds an API key, an authorized app (a consent and its
   * refresh token) and a live session signed in with something else; Mia
   * also registered an OAuth application and minted a SCIM credential, and
   * holds a key revoked earlier for another reason.
   */
  async function arrange(config: Record<string, unknown> = {}) {
    const s = await stage(config);
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    await s.signUp('ann@acme.example');
    const ann = await s.userIdOf('ann@acme.example');
    await link(s, mia, PROVIDER, 'idp-sub-mia');
    await link(s, ann, PROVIDER, 'idp-sub-ann');
    const later = new Date(Date.now() + 3_600_000);
    for (const [who, id] of [[mia, 'mia'], [ann, 'ann']] as const) {
      await residue(s.engine, 'sys_api_key', { id: `key_${id}`, name: `${id} key`, user_id: who, key: `hash_${id}`, revoked: false });
      await residue(s.engine, 'sys_oauth_consent', { id: `consent_${id}`, client_id: 'cli_reports', user_id: who, scopes: 'openid offline_access' });
      await residue(s.engine, 'sys_oauth_refresh_token', {
        id: `rt_${id}`, token: `rt_tok_${id}`, client_id: 'cli_reports', user_id: who, scopes: 'openid offline_access', expires_at: later,
      });
      // A live session signed in some other way (it records no provider, and records that it records none).
      await residue(s.engine, 'sys_session', {
        id: `ses_${id}_other`, user_id: who, token: `tok_${id}_other`, expires_at: later, sso_provider_id: null, sso_provider_recorded: true,
      });
    }
    await residue(s.engine, 'sys_api_key', {
      id: 'key_mia_reset', name: 'mia reset key', user_id: mia, key: 'hash_mia_reset', revoked: true, revoked_reason: 'admin_password_reset',
    });
    // Mia's calendar links in two organizations, and one of Ann's.
    await calendarLink(s, 'cal_mia_acme', mia, ORG);
    await calendarLink(s, 'cal_mia_globex', mia, 'org_globex_32085');
    await calendarLink(s, 'cal_ann', ann, ORG);
    await residue(s.engine, 'sys_oauth_application', { id: 'app_mia', client_id: 'cli_mia_app', redirect_uris: 'https://mia.example/cb', user_id: mia, disabled: false });
    await residue(s.engine, 'sys_scim_connection_credential', { id: 'cred_mia', token_digest: 'digest_mia', active: true, connection_id: 'scim_conn_1', user_id: mia, organization_id: ORG });
    return { s, mia, ann };
  }

  /** A calendar link `userId` owns in `org`, as the create door writes the row (a hash, never the token). */
  const calendarLink = (s: Stage, id: string, userId: string, org: string) =>
    residue(s.engine, 'sys_calendar_feed', {
      id, user_id: userId, label: id, object_name: 'task', view_source: 'package', view_name: 'calendar',
      token_prefix: 'osc_test00', token_hash: `hash_${id}`, organization_id: org,
    });
  const calendarLinks = async (s: Stage) => (await rows(s, 'sys_calendar_feed')).map((r) => String(r.id)).sort();

  const byId = async (s: Stage, object: string, id: string) => (await rows(s, object, { id }))[0];

  it('the preflight counts the calendar links the delete ends apart from the keys, and says they cannot be restored', async () => {
    const { s } = await arrange();
    const res = await bridge(s, 'GET', `/admin/sso/delete-impact?providerId=${PROVIDER}`);
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.data).toMatchObject({ apiKeysSuspended: 1, calendarLinksDeleted: 2 });
    expect(body.data.summary).toContain('2 calendar links are deleted and cannot be restored (their owners make new ones after signing in again)');
    // A read: nothing moved.
    expect(await calendarLinks(s)).toEqual(['cal_ann', 'cal_mia_acme', 'cal_mia_globex']);
  }, 30_000);

  it('the delete ends the calendar links of the stranded user in every organization; a user with a password keeps its own', async () => {
    const { s } = await arrange();
    const res = await postJson(s, '/sso/delete-provider', { providerId: PROVIDER });
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.data).toMatchObject({ suspendedApiKeys: 1, deletedCalendarLinks: 2, dependentsRemoved: true });
    expect(body.data.message).toContain('deleted 2 calendar links (not restorable)');
    expect(await calendarLinks(s)).toEqual(['cal_ann']);
    expect(s.error).not.toHaveBeenCalled();
  }, 30_000);

  it('a calendar link that could not be deleted is said in the answer and once at error, and the keys are suspended all the same', async () => {
    const { s, mia } = await arrange();
    const del = s.engine.delete.bind(s.engine);
    const spy = vi.spyOn(s.engine, 'delete').mockImplementation(async (object: string, ...rest: unknown[]) => {
      if (object === 'sys_calendar_feed') throw new Error('calendar link delete refused (test)');
      return (del as any)(object, ...rest);
    });
    try {
      const res = await postJson(s, '/sso/delete-provider', { providerId: PROVIDER });
      const body = (await res.json()) as any;
      expect(res.status, JSON.stringify(body)).toBe(200);
      expect(body.data).toMatchObject({ suspendedApiKeys: 1, deletedCalendarLinks: 0, dependentsRemoved: false });
      expect(body.data.message).toContain('did NOT complete');
    } finally {
      spy.mockRestore();
    }
    expect((await byId(s, 'sys_api_key', 'key_mia')).revoked_reason).toBe('sso_provider_deleted');
    expect(s.error).toHaveBeenCalledTimes(1);
    expect(String(s.error.mock.calls[0][0])).toContain(mia);
    expect(String(s.error.mock.calls[0][0])).toContain('sys_calendar_feed');
  }, 30_000);

  it('calendar links that cannot be counted refuse the delete 503, and nothing is deleted', async () => {
    const { s } = await arrange();
    const engine = s.engine as any;
    const refuse = (method: 'find' | 'count') => {
      const real = engine[method].bind(engine);
      return vi.spyOn(engine, method).mockImplementation(async (object: unknown, ...rest: unknown[]) => {
        if (object === 'sys_calendar_feed') throw new Error('calendar link table unreachable');
        return real(object, ...rest);
      });
    };
    const spies = [refuse('find'), refuse('count')];
    try {
      const res = await postJson(s, '/sso/delete-provider', { providerId: PROVIDER });
      expect(res.status, await res.clone().text()).toBe(503);
      expect(((await res.json()) as any).message).toContain('the calendar links of the users linked to it could not be counted');
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(await rows(s, 'sys_sso_provider', { provider_id: PROVIDER })).toHaveLength(1);
    expect(await calendarLinks(s)).toEqual(['cal_ann', 'cal_mia_acme', 'cal_mia_globex']);
  }, 30_000);

  /** `sys_user` columns written beneath the engine, on the row of `userId`. */
  const setUser = (s: Stage, userId: string, data: Record<string, unknown>) =>
    (s.engine as any).getDriver('sys_user').update('sys_user', userId, data);

  const PIA_PHONE = '+15550100001';
  /**
   * {@link arrange} on a deployment with texted codes and emailed links
   * switched as `on` says (`delivers`: whether mail and texts leave it), with
   * two more users who sign in only through the provider, each with a key and a
   * calendar link. Mia has an address of her own and no phone number; Pia a
   * placeholder address and a phone number nobody verified; Uma a placeholder
   * address and no phone number.
   */
  async function arrangeUnlinked(delivers: boolean, on: { phoneNumber: boolean; magicLink: boolean } = { phoneNumber: true, magicLink: true }) {
    const { s, mia } = await arrange({ plugins: { organization: true, sso: true, ...on } });
    const mails: any[] = [];
    const texts: any[] = [];
    s.manager.setEmailService({ isConfigured: () => delivers, sendTemplate: async (mail: unknown) => { mails.push(mail); return { status: 'sent' }; } } as never);
    if (delivers) s.manager.setSmsService({ isConfigured: () => true, send: async (sms: unknown) => { texts.push(sms); return { id: 'sms', status: 'sent' }; } } as never);
    const pia = await ssoOnlyUser(s, `pia@${PLACEHOLDER_EMAIL_DOMAIN}`);
    const uma = await ssoOnlyUser(s, `uma@${PLACEHOLDER_EMAIL_DOMAIN}`);
    await setUser(s, pia, { phone_number: PIA_PHONE, phone_number_verified: false });
    for (const [who, id] of [[pia, 'pia'], [uma, 'uma']] as const) {
      await link(s, who, PROVIDER, `idp-sub-${id}`);
      await residue(s.engine, 'sys_api_key', { id: `key_${id}`, name: `${id} key`, user_id: who, key: `hash_${id}`, revoked: false });
      await calendarLink(s, `cal_${id}`, who, ORG);
    }
    return { s, mia, pia, mails, texts };
  }

  it('a user who can still sign in by a texted code or an emailed link keeps its calendar links; its keys are suspended all the same', async () => {
    const { s, mia, pia, mails, texts } = await arrangeUnlinked(true);
    const preflight = (await (await bridge(s, 'GET', `/admin/sso/delete-impact?providerId=${PROVIDER}`)).json()) as any;
    expect(preflight.data).toMatchObject({ usersWithoutOtherSignIn: 3, apiKeysSuspended: 3, calendarLinksDeleted: 1 });

    const res = await postJson(s, '/sso/delete-provider', { providerId: PROVIDER });
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.data).toMatchObject({ suspendedUsers: 3, suspendedApiKeys: 3, deletedCalendarLinks: 1, dependentsRemoved: true });
    // Uma alone has no way left: no phone number, and a placeholder address.
    expect(await calendarLinks(s)).toEqual(['cal_ann', 'cal_mia_acme', 'cal_mia_globex', 'cal_pia']);

    // The real doors agree. Pia, whose number nobody verified, signs in by a texted code.
    const asked = await postJson(s, '/phone-number/send-otp', { phoneNumber: PIA_PHONE }, '');
    expect(asked.status, await asked.clone().text()).toBe(200);
    const verified = await postJson(s, '/phone-number/verify', { phoneNumber: PIA_PHONE, code: texts.at(-1).templateParams.code }, '');
    expect(verified.status, await verified.clone().text()).toBe(200);
    expect(((await verified.json()) as any).user.id).toBe(pia);
    expect((await rows(s, 'sys_session', { user_id: pia, revoked_at: null })).length).toBe(1);
    // Mia signs in by an emailed link.
    const mailed = await postJson(s, '/sign-in/magic-link', { email: 'mia@acme.example' }, '');
    expect(mailed.status, await mailed.clone().text()).toBe(200);
    const url = new URL(mails.find((m) => m?.data?.magicLinkUrl).data.magicLinkUrl);
    url.searchParams.delete('callbackURL');
    const opened = await s.send(new Request(url));
    expect(opened.status, await opened.clone().text()).toBe(200);
    expect(((await opened.json()) as any).user.id).toBe(mia);
  }, 30_000);

  it.each([
    { name: 'texted codes off', on: { phoneNumber: false, magicLink: true }, delivers: true, kept: ['cal_ann', 'cal_mia_acme', 'cal_mia_globex'] },
    { name: 'emailed links off', on: { phoneNumber: true, magicLink: false }, delivers: true, kept: ['cal_ann', 'cal_pia'] },
    { name: 'both off', on: { phoneNumber: false, magicLink: false }, delivers: true, kept: ['cal_ann'] },
    { name: 'both on and neither delivered', on: { phoneNumber: true, magicLink: true }, delivers: false, kept: ['cal_ann'] },
  ])('a way that is off or cannot be delivered is no way in: $name', async ({ on, delivers, kept }) => {
    const { s } = await arrangeUnlinked(delivers, on);
    const all = await calendarLinks(s);
    const deleted = all.length - kept.length;
    const preflight = (await (await bridge(s, 'GET', `/admin/sso/delete-impact?providerId=${PROVIDER}`)).json()) as any;
    expect(preflight.data).toMatchObject({ apiKeysSuspended: 3, calendarLinksDeleted: deleted });
    const res = await postJson(s, '/sso/delete-provider', { providerId: PROVIDER });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.json()) as any).data).toMatchObject({ suspendedApiKeys: 3, deletedCalendarLinks: deleted });
    expect(await calendarLinks(s)).toEqual(kept);
  }, 30_000);

  it('the exported delete-impact read answers without being told the ways, counting every stranded user as without one', async () => {
    const { s } = await arrangeUnlinked(true);
    const answer = await runSsoProviderDeleteImpact({ providerId: [PROVIDER] }, async () => ({}) as never, s.engine as never);
    expect(answer.status).toBe(200);
    expect((answer.body as any).data).toMatchObject({ usersWithoutOtherSignIn: 3, calendarLinksDeleted: 4 });
  }, 30_000);

  it('when whether a user can still sign in cannot be read once the provider is gone, its links are kept and the answer says so', async () => {
    const { s } = await arrangeUnlinked(true);
    const engine = s.engine as any;
    const find = engine.find.bind(engine);
    let gone = false;
    const del = engine.delete.bind(engine);
    const spies = [
      vi.spyOn(engine, 'delete').mockImplementation(async (object: unknown, ...rest: unknown[]) => {
        const out = await del(object, ...rest);
        if (object === 'sys_account') gone = true;
        return out;
      }),
      vi.spyOn(engine, 'find').mockImplementation(async (object: unknown, ...rest: unknown[]) => {
        if (gone && object === 'sys_user' && (rest[0] as any)?.fields?.includes('phone_number')) throw new Error('user table unreachable');
        return find(object, ...rest);
      }),
    ];
    try {
      const res = await postJson(s, '/sso/delete-provider', { providerId: PROVIDER });
      const body = (await res.json()) as any;
      expect(res.status, JSON.stringify(body)).toBe(200);
      expect(body.data).toMatchObject({ suspendedApiKeys: 3, deletedCalendarLinks: 0, dependentsRemoved: false });
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(await calendarLinks(s)).toEqual(['cal_ann', 'cal_mia_acme', 'cal_mia_globex', 'cal_pia', 'cal_uma']);
  }, 30_000);

  it('a database that never created the calendar link table still deletes the provider, counting no link', async () => {
    const { s } = await arrange();
    const engine = s.engine as any;
    const absent = (method: 'find' | 'count') => {
      const real = engine[method].bind(engine);
      return vi.spyOn(engine, method).mockImplementation(async (object: unknown, ...rest: unknown[]) => {
        if (object === 'sys_calendar_feed') throw Object.assign(new Error('no such table: sys_calendar_feed'), { code: 'SQLITE_ERROR' });
        return real(object, ...rest);
      });
    };
    const spies = [absent('find'), absent('count')];
    try {
      const res = await postJson(s, '/sso/delete-provider', { providerId: PROVIDER });
      const body = (await res.json()) as any;
      expect(res.status, JSON.stringify(body)).toBe(200);
      expect(body.data).toMatchObject({ suspendedApiKeys: 1, deletedCalendarLinks: 0, dependentsRemoved: true });
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  }, 30_000);

  it('the preflight counts the keys and the authorized apps the delete suspends, and says what ends and what is left', async () => {
    const { s } = await arrange();
    const res = await bridge(s, 'GET', `/admin/sso/delete-impact?providerId=${PROVIDER}`);
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.data).toMatchObject({ linkedUsers: 2, usersWithoutOtherSignIn: 1, apiKeysSuspended: 1, authorizedAppsSuspended: 1 });
    expect(body.data.summary).toContain('your own included if you signed in through it');
    expect(body.data.summary).toContain('For that user, every session ends, 1 API key is suspended (its owner restores it');
    expect(body.data.summary).toContain('the access of 1 authorized app ends');
    expect(body.data.summary).toContain('The SCIM credentials and OAuth applications that user registered are left as they are');
  }, 30_000);

  it("the delete ends every session of the stranded user, suspends its keys and ends its apps' grants; what it registered stays", async () => {
    const { s, mia } = await arrange();
    const res = await postJson(s, '/sso/delete-provider', { providerId: PROVIDER });
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.data).toMatchObject({ suspendedUsers: 1, suspendedApiKeys: 1, endedAuthorizedApps: 1, dependentsRemoved: true });

    const key = await byId(s, 'sys_api_key', 'key_mia');
    expect(Boolean(key.revoked)).toBe(true);
    expect(key.revoked_reason).toBe('sso_provider_deleted');
    // A key revoked earlier for another reason keeps that reason.
    expect((await byId(s, 'sys_api_key', 'key_mia_reset')).revoked_reason).toBe('admin_password_reset');
    expect(await rows(s, 'sys_oauth_consent', { user_id: mia })).toHaveLength(0);
    expect(await rows(s, 'sys_oauth_refresh_token', { user_id: mia })).toHaveLength(0);
    const session = await byId(s, 'sys_session', 'ses_mia_other');
    expect(session.revoke_reason).toBe('sso_provider_deleted');
    expect(session.revoked_at).toBeTruthy();

    // What Mia set up for others is left as it is.
    expect(Boolean((await byId(s, 'sys_oauth_application', 'app_mia')).disabled)).toBe(false);
    expect(Boolean((await byId(s, 'sys_scim_connection_credential', 'cred_mia')).active)).toBe(true);
    expect(s.error).not.toHaveBeenCalled();
  }, 30_000);

  it('CONTROL: a user with a password beside the provider keeps its keys, its authorized apps and its sessions', async () => {
    const { s, ann } = await arrange();
    const res = await postJson(s, '/sso/delete-provider', { providerId: PROVIDER });
    expect(res.status).toBe(200);
    const key = await byId(s, 'sys_api_key', 'key_ann');
    expect(Boolean(key.revoked)).toBe(false);
    expect(key.revoked_reason ?? null).toBeNull();
    expect(await rows(s, 'sys_oauth_consent', { user_id: ann })).toHaveLength(1);
    expect(await rows(s, 'sys_oauth_refresh_token', { user_id: ann })).toHaveLength(1);
    expect((await byId(s, 'sys_session', 'ses_ann_other')).revoked_at ?? null).toBeNull();
  }, 30_000);

  it('a user who holds a sign-in method again by the time the delete settles is left untouched', async () => {
    const { s, mia } = await arrange();
    // Between the count and the settle, Mia gets a password (as an administrator's set-user-password writes one).
    const del = s.engine.delete.bind(s.engine);
    let passwordSet = false;
    vi.spyOn(s.engine, 'delete').mockImplementation(async (object: string, ...rest: unknown[]) => {
      const out = await (del as any)(object, ...rest);
      if (object === 'sys_account' && !passwordSet) {
        passwordSet = true;
        await residue(s.engine, 'sys_account', { id: 'acc_mia_pw', user_id: mia, provider_id: 'credential', account_id: mia });
      }
      return out;
    });
    const res = await postJson(s, '/sso/delete-provider', { providerId: PROVIDER });
    expect(res.status).toBe(200);
    vi.restoreAllMocks();
    expect(Boolean((await byId(s, 'sys_api_key', 'key_mia')).revoked)).toBe(false);
    expect(await calendarLinks(s)).toEqual(['cal_ann', 'cal_mia_acme', 'cal_mia_globex']);
    expect((await byId(s, 'sys_session', 'ses_mia_other')).revoked_at ?? null).toBeNull();
  }, 30_000);

  it("an account row of the deleted provider still there when the delete settles is no way in: the user is suspended", async () => {
    const { s, mia } = await arrange();
    // The unlink of Mia's row does not hold: her account of the deleted provider is back by the settle.
    const del = s.engine.delete.bind(s.engine);
    let relinked = false;
    vi.spyOn(s.engine, 'delete').mockImplementation(async (object: string, ...rest: unknown[]) => {
      const out = await (del as any)(object, ...rest);
      if (object === 'sys_account' && !relinked) {
        relinked = true;
        await residue(s.engine, 'sys_account', { id: 'acc_mia_stale', user_id: mia, provider_id: PROVIDER, account_id: 'idp-sub-mia-stale' });
      }
      return out;
    });
    const res = await postJson(s, '/sso/delete-provider', { providerId: PROVIDER });
    expect(res.status).toBe(200);
    vi.restoreAllMocks();
    expect((await byId(s, 'sys_api_key', 'key_mia')).revoked_reason).toBe('sso_provider_deleted');
    expect((await byId(s, 'sys_session', 'ses_mia_other')).revoke_reason).toBe('sso_provider_deleted');
  }, 30_000);
});

// ── 1b. A projected grant whose provider no longer exists ──────────────────

describe('a projected grant whose provider no longer exists is removed at boot', () => {
  it("removes the grants of a provider deleted earlier; a live provider's, one by hand and SCIM's stay", async () => {
    const s = await stage();
    await storeProvider(s, { providerId: OTHER, domain: 'globex.example' });
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    const grant = (id: string, set: string, reason: string | null) =>
      residue(s.engine, 'sys_user_permission_set', { id, user_id: mia, permission_set: set, organization_id: ORG, reason });
    // `acme-okta` has no provider row: it was deleted before its grants were removed with it.
    await grant('ups_gone_sales', 'sales_reader', MARKER);
    await grant('ups_gone_support', 'support_agent', MARKER);
    await grant('ups_live_globex', 'sales_reader', ssoGroupProjectionReason(OTHER));
    await grant('ups_by_hand', 'support_agent', null);
    await grant('ups_scim', 'sales_reader', "scim-group-projection: provisioning domain 'acme-okta'");

    await boot(s.engine);

    const left = (await rows(s, 'sys_user_permission_set', { user_id: mia })).map((r) => r.id).sort();
    expect(left).toEqual(['ups_by_hand', 'ups_live_globex', 'ups_scim']);
  });

  it("revokes the live sessions signed in through a provider that is gone; another provider's, an unstamped one and an ended one stay as they are", async () => {
    const s = await stage();
    await storeProvider(s, { providerId: OTHER, domain: 'globex.example' });
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    const later = new Date(Date.now() + 3_600_000);
    const session = (id: string, provider: string | null, extra: Record<string, unknown> = {}) =>
      // Rows as this version writes them: each records how it was signed in (the marker).
      residue(s.engine, 'sys_session', { id, user_id: mia, token: `tok_${id}`, expires_at: later, sso_provider_id: provider, sso_provider_recorded: true, ...extra });
    await session('ses_gone', PROVIDER);
    await session('ses_live_globex', OTHER);
    await session('ses_password', null);
    await session('ses_gone_ended', PROVIDER, { revoked_at: new Date(0), revoke_reason: 'user_revoked' });

    await boot(s.engine);

    const byId = new Map((await rows(s, 'sys_session', { user_id: mia })).map((r) => [r.id, r]));
    expect(byId.get('ses_gone')?.revoke_reason).toBe('sso_provider_deleted');
    expect(byId.get('ses_gone')?.revoked_at).toBeTruthy();
    for (const id of ['ses_live_globex', 'ses_password']) expect(byId.get(id)?.revoked_at ?? null, id).toBeNull();
    expect(byId.get('ses_gone_ended')?.revoke_reason).toBe('user_revoked');
  });

  it('a provider registered while the sweep runs keeps what its sign-ins wrote', async () => {
    const s = await stage();
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    await residue(s.engine, 'sys_user_permission_set', { id: 'ups_late', user_id: mia, permission_set: 'sales_reader', organization_id: ORG, reason: MARKER });
    // The provider row lands between the sweep's first provider read and its candidate read.
    const engine = s.engine as any;
    const realFind = engine.find.bind(engine);
    const spy = vi.spyOn(engine, 'find').mockImplementation(async (object: unknown, ...rest: unknown[]) => {
      const answer = await realFind(object, ...rest);
      if (object === 'sys_user_permission_set') {
        spy.mockImplementation(realFind);
        await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
      }
      return answer;
    });
    try {
      expect(await sweepDeletedSsoProviderAccess(s.engine as never)).toEqual({ removedGrants: 0, revokedSessions: 0 });
    } finally {
      spy.mockRestore();
    }
    expect((await rows(s, 'sys_user_permission_set', { id: 'ups_late' })).length).toBe(1);
  });

  it('rows another node settled first (two nodes booting) are not reported as a failure, and keep their own reason', async () => {
    const s = await stage();
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    const later = new Date(Date.now() + 3_600_000);
    await residue(s.engine, 'sys_user_permission_set', { id: 'ups_both', user_id: mia, permission_set: 'sales_reader', organization_id: ORG, reason: MARKER });
    await residue(s.engine, 'sys_session', { id: 'ses_both', user_id: mia, token: 'tok_both', expires_at: later, sso_provider_id: PROVIDER });
    await residue(s.engine, 'sys_session', { id: 'ses_signed_out', user_id: mia, token: 'tok_out', expires_at: later, sso_provider_id: PROVIDER });
    // Between each page read and its write, the other node's sweep (and, for one session,
    // the user signing out) settles the rows first: the provider re-read after the grant
    // page is the 2nd provider read, after the session page the 3rd.
    const engine = s.engine as any;
    const realFind = engine.find.bind(engine);
    let providerReads = 0;
    const spy = vi.spyOn(engine, 'find').mockImplementation(async (object: unknown, ...rest: unknown[]) => {
      if (object === 'sys_sso_provider') {
        providerReads++;
        if (providerReads === 2) await engine.getDriver('sys_user_permission_set').delete('sys_user_permission_set', 'ups_both');
        if (providerReads === 3) {
          const sessions = engine.getDriver('sys_session');
          await sessions.update('sys_session', 'ses_both', { revoked_at: new Date(), revoke_reason: 'sso_provider_deleted' });
          await sessions.update('sys_session', 'ses_signed_out', { revoked_at: new Date(), revoke_reason: 'user_revoked' });
        }
      }
      return realFind(object, ...rest);
    });
    const error = vi.fn();
    const warn = vi.fn();
    try {
      const outer = await reportSsoProviderAccessSweep(s.engine as never, { warn, error });
      expect(error.mock.calls).toEqual([]);
      expect(outer).toEqual({ removedGrants: 0, revokedSessions: 0 });
    } finally {
      spy.mockRestore();
    }
    expect(providerReads).toBe(3);
    expect(warn).not.toHaveBeenCalled();
    expect(await rows(s, 'sys_user_permission_set', { id: 'ups_both' })).toEqual([]);
    expect((await rows(s, 'sys_session', { id: 'ses_both' }))[0]?.revoke_reason).toBe('sso_provider_deleted');
    expect((await rows(s, 'sys_session', { id: 'ses_signed_out' }))[0]?.revoke_reason).toBe('user_revoked');
  });

  it('[#46223] a grant sweep that fails is reported only once the slower session sweep has ended the sessions', async () => {
    const s = await stage();
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    const later = new Date(Date.now() + 3_600_000);
    await residue(s.engine, 'sys_session', { id: 'ses_slow', user_id: mia, token: 'tok_slow', expires_at: later, sso_provider_id: PROVIDER, sso_provider_recorded: true });
    const engine = s.engine as any;
    const realFind = engine.find.bind(engine);
    const spy = vi.spyOn(engine, 'find').mockImplementation(async (object: unknown, ...rest: unknown[]) => {
      if (object === 'sys_user_permission_set') throw new Error('driver unavailable');
      if (object === 'sys_session') await new Promise((resolve) => { setTimeout(resolve, 100); });
      return realFind(object, ...rest);
    });
    try {
      await expect(sweepDeletedSsoProviderAccess(s.engine as never)).rejects.toThrow('driver unavailable');
      // Read past the engine, at the moment the sweep answered.
      const [row] = await engine.getDriver('sys_session').find('sys_session', { where: { id: 'ses_slow' } });
      expect(row?.revoke_reason).toBe('sso_provider_deleted');
    } finally {
      spy.mockRestore();
    }
  });

  it('a sweep that cannot read is said once at error, naming what stays; boot goes on', async () => {
    const s = await stage();
    const engine = s.engine as any;
    const spy = vi.spyOn(engine, 'find').mockRejectedValue(new Error('driver unavailable'));
    const error = vi.fn();
    const warn = vi.fn();
    try {
      await expect(reportSsoProviderAccessSweep(s.engine as never, { warn, error })).resolves.toBeUndefined();
    } finally {
      spy.mockRestore();
    }
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]![0]).toContain('driver unavailable');
    // A host sink with no `error` gets the same line on `warn`.
    const spy2 = vi.spyOn(engine, 'find').mockRejectedValue(new Error('driver unavailable'));
    try {
      await reportSsoProviderAccessSweep(s.engine as never, { warn });
    } finally {
      spy2.mockRestore();
    }
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('with no provider object registered, the sweep judges nothing and removes nothing', async () => {
    const s = await stage();
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    await residue(s.engine, 'sys_user_permission_set', { id: 'ups_kept', user_id: mia, permission_set: 'sales_reader', organization_id: ORG, reason: MARKER });
    const engine = s.engine as any;
    const realGetSchema = engine.getSchema.bind(engine);
    const spy = vi.spyOn(engine, 'getSchema').mockImplementation((name: unknown) => (name === 'sys_sso_provider' ? undefined : realGetSchema(name)));
    try {
      expect(await sweepDeletedSsoProviderAccess(s.engine as never)).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
    expect((await rows(s, 'sys_user_permission_set', { id: 'ups_kept' })).length).toBe(1);
  });

  it('what a delete whose cleanup failed left behind is removed at the next boot', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    await link(s, mia, PROVIDER, 'idp-sub-mia');
    await residue(s.engine, 'sys_user_permission_set', { id: 'ups_mia', user_id: mia, permission_set: 'sales_reader', organization_id: ORG, reason: MARKER });
    // The cleanup after the vendor's delete fails: the provider is gone, its grant is not.
    const engine = s.engine as any;
    const realDelete = engine.delete.bind(engine);
    const spy = vi.spyOn(engine, 'delete').mockImplementation(async (object: unknown, ...rest: unknown[]) => {
      if (object === 'sys_user_permission_set') throw new Error('driver unavailable');
      return realDelete(object, ...rest);
    });
    const res = await postJson(s, '/sso/delete-provider', { providerId: PROVIDER });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ dependentsRemoved: false });
    spy.mockRestore();
    expect((await rows(s, 'sys_user_permission_set', { id: 'ups_mia' })).length).toBe(1);

    await boot(s.engine);

    expect(await rows(s, 'sys_user_permission_set', { id: 'ups_mia' })).toEqual([]);
  });
});

// ── 1c′. Sessions opened before this release ───────────────────────────────

describe('every session a single sign-on provider vouched for ends when the provider is deleted, including those opened before this release or during an upgrade', () => {
  const DAY = 86_400_000;
  /** The audit plugin's ledger, in the columns the check reads (`@objectstack/plugin-audit` is not a dependency here). */
  async function withAuditLog(s: Stage): Promise<void> {
    s.engine.registry.registerObject(
      ObjectSchema.create({
        name: 'sys_audit_log',
        label: 'Audit Log',
        fields: {
          object_name: Field.text({ label: 'Object' }),
          record_id: Field.text({ label: 'Record' }),
          action: Field.text({ label: 'Action' }),
        },
      }) as never,
      '@objectstack/plugin-audit',
    );
    await s.engine.syncSchemas();
  }
  /**
   * A session row as an earlier version writes it, straight to the driver: no
   * provider and no marker. An earlier release, or an earlier version's node
   * during a rolling upgrade.
   */
  const earlierSession = (s: Stage, id: string, userId: string, extra: Record<string, unknown> = {}) =>
    residue(s.engine, 'sys_session', {
      id, user_id: userId, token: `tok_${id}`, expires_at: new Date(Date.now() + 3 * DAY), created_at: new Date(Date.now() - DAY), ...extra,
    });
  const live = async (s: Stage, userId: string) =>
    (await rows(s, 'sys_session', { user_id: userId })).filter((r) => !r.revoked_at).map((r) => String(r.id)).sort();
  const reasonOf = async (s: Stage, id: string) => (await rows(s, 'sys_session', { id }))[0]?.revoke_reason;
  /** The marker, read under the system context (it is `internal`, so no row read carries it). */
  const marked = async (s: Stage, id: string) => (await rows(s, 'sys_session', { id, sso_provider_recorded: true })).length === 1;
  const signIn = async (s: Stage, email: string): Promise<string> => {
    const res = await s.send(
      new Request(`${AUTH}/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: BASE },
        body: JSON.stringify({ email, password: PASSWORD }),
      }),
    );
    expect(res.status, `sign-in ${email}: ${await res.clone().text()}`).toBe(200);
    return cookiesFrom(res);
  };

  it('every session this version opens carries the marker, and no read serves it', async () => {
    const s = await stage();
    await s.signUp('bob@example.com');
    const bob = await s.userIdOf('bob@example.com');
    const [bobSession] = await live(s, bob);
    expect(await marked(s, bobSession!)).toBe(true);
    expect(await marked(s, (await live(s, s.adminId))[0]!)).toBe(true);
    expect('sso_provider_recorded' in (await rows(s, 'sys_session', { id: bobSession }))[0]!).toBe(false);
    // An earlier version's row carries none.
    await earlierSession(s, 'ses_bob_earlier', bob);
    expect(await marked(s, 'ses_bob_earlier')).toBe(false);
  });

  it('on a deployment that uses single sign-on, a boot ends every live session with neither the marker nor a provider, however it was signed in; a marked one and one that records its provider stay', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    await link(s, mia, PROVIDER, 'idp-sub-mia');
    await earlierSession(s, 'ses_mia_earlier', mia);
    // An SSO sign-in whose provider was never written: marked false.
    await earlierSession(s, 'ses_mia_unsettled', mia, { sso_provider_recorded: false });
    const tom = await ssoOnlyUser(s, 'tom@acme.example');
    await link(s, tom, PROVIDER, 'idp-sub-tom');
    await earlierSession(s, 'ses_tom_stamped', tom, { sso_provider_id: PROVIDER });
    await s.signUp('bob@example.com');
    const bob = await s.userIdOf('bob@example.com');
    const bobMarked = await live(s, bob);
    await earlierSession(s, 'ses_bob_earlier', bob);

    await boot(s.engine);

    expect(await live(s, mia)).toEqual([]);
    expect(await reasonOf(s, 'ses_mia_earlier')).toBe(SSO_SIGN_IN_RENEWAL_REVOKE_REASON);
    expect(await reasonOf(s, 'ses_mia_unsettled')).toBe(SSO_SIGN_IN_RENEWAL_REVOKE_REASON);
    expect(await live(s, tom)).toEqual(['ses_tom_stamped']);
    expect(await live(s, bob)).toEqual(bobMarked);
    expect(await reasonOf(s, 'ses_bob_earlier')).toBe(SSO_SIGN_IN_RENEWAL_REVOKE_REASON);
    expect((await live(s, s.adminId)).length).toBe(1);

    // The delete rule: the stamped session ends with the provider; a password session stays.
    const adminCookie = await signIn(s, ADMIN_EMAIL);
    const res = await postJson(s, '/sso/delete-provider', { providerId: PROVIDER }, adminCookie);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await live(s, tom)).toEqual([]);
    expect(await reasonOf(s, 'ses_tom_stamped')).toBe('sso_provider_deleted');
    expect(await live(s, bob)).toEqual(bobMarked);
  });

  it('rolling upgrade: a session an earlier version opens after a new node booted is ended at the next boot, and at a provider delete', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    await storeProvider(s, { providerId: OTHER, domain: 'globex.example' });
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    await link(s, mia, PROVIDER, 'idp-sub-mia');
    await s.signUp('bob@example.com');
    const bob = await s.userIdOf('bob@example.com');
    const bobMarked = await live(s, bob);

    // A node on this version boots: nothing unmarked yet, nothing ended.
    await boot(s.engine);
    expect(await live(s, bob)).toEqual(bobMarked);

    // An old node, still serving, opens a session for mia, after the new node booted.
    await earlierSession(s, 'ses_mia_old_node_1', mia, { created_at: new Date() });
    await boot(s.engine);
    expect(await live(s, mia)).toEqual([]);
    expect(await reasonOf(s, 'ses_mia_old_node_1')).toBe(SSO_SIGN_IN_RENEWAL_REVOKE_REASON);

    // Again, and this time a provider is deleted before any boot: the delete ends it too, beside its own sessions.
    await earlierSession(s, 'ses_mia_old_node_2', mia, { created_at: new Date() });
    const adminCookie = await signIn(s, ADMIN_EMAIL);
    const res = await postJson(s, '/sso/delete-provider', { providerId: OTHER }, adminCookie);
    const body = await res.json() as { data?: { revokedSessions?: number; message?: string } };
    expect(res.status).toBe(200);
    expect(await live(s, mia)).toEqual([]);
    expect(await reasonOf(s, 'ses_mia_old_node_2')).toBe(SSO_SIGN_IN_RENEWAL_REVOKE_REASON);
    expect(body.data?.revokedSessions).toBe(0);
    expect(body.data?.message).toContain('1 live session that recorded no sign-in provider');
    // Marked sessions, a password one and the administrator's, are not the delete's.
    expect(await live(s, bob)).toEqual(bobMarked);

    // Idempotent: with every session marked, a further boot ends nothing.
    const before = await live(s, s.adminId);
    await boot(s.engine);
    expect(await live(s, s.adminId)).toEqual(before);
    expect(await live(s, bob)).toEqual(bobMarked);
  });

  // The deployment gate: each stored fact only single sign-on writes, alone, with no provider row left.
  const facts: Array<[string, (s: Stage) => Promise<void>]> = [
    ['an ended session that records a provider', async (s) => {
      const dan = await ssoOnlyUser(s, 'dan@acme.example');
      await earlierSession(s, 'ses_dan_sso_ended', dan, { sso_provider_id: PROVIDER, revoked_at: new Date(0), revoke_reason: 'sso_provider_deleted' });
    }],
    ["a group mapping of an SSO provider", async (s) => {
      await residue(s.engine, 'sys_idp_group_mapping', {
        id: 'map_gone_sales', source_kind: 'sso', source_id: PROVIDER, group_display_name: 'Sales', permission_set: 'sales_reader', organization_id: ORG,
      });
    }],
    ['an audit row about a provider row (its delete)', async (s) => {
      await withAuditLog(s);
      await residue(s.engine, 'sys_audit_log', { id: 'aud_provider_delete', object_name: 'sys_sso_provider', record_id: 'ssp_1', action: 'delete', organization_id: ORG });
    }],
  ];
  it.each(facts)('a deployment whose providers are all gone still counts by %s: every unmarked session ends, an ended one keeps its reason', async (_name, store) => {
    const s = await stage();
    await store(s);
    // No account row left: the delete of their provider removed it.
    const ann = await ssoOnlyUser(s, 'ann@acme.example');
    await earlierSession(s, 'ses_ann', ann);
    await earlierSession(s, 'ses_ann_ended', ann, { revoked_at: new Date(0), revoke_reason: 'user_revoked' });

    await boot(s.engine);

    expect(await live(s, ann)).toEqual([]);
    expect(await reasonOf(s, 'ses_ann_ended')).toBe('user_revoked');
    expect((await live(s, s.adminId)).length).toBe(1);
  });

  it('a deployment that never had single sign-on ends nothing at boot: a social link, an idp_provisioned person, a SCIM mapping and other audit rows do not count', async () => {
    const s = await stage();
    await withAuditLog(s);
    const ann = await ssoOnlyUser(s, 'ann@example.com');
    await earlierSession(s, 'ses_ann', ann);
    await link(s, ann, 'google', 'google-sub-ann');
    await (s.engine as any).getDriver('sys_user').update('sys_user', ann, { source: 'idp_provisioned' });
    await residue(s.engine, 'sys_idp_group_mapping', {
      id: 'map_scim_sales', source_kind: 'scim', source_id: 'scim_conn_1', group_display_name: 'Sales', permission_set: 'sales_reader', organization_id: ORG,
    });
    await residue(s.engine, 'sys_audit_log', { id: 'aud_user', object_name: 'sys_user', record_id: ann, action: 'update', organization_id: ORG });
    await residue(s.engine, 'sys_audit_log', { id: 'aud_provider_login', object_name: 'sys_sso_provider', record_id: 'ssp_1', action: 'login', organization_id: ORG });

    await boot(s.engine);
    await boot(s.engine);

    expect(await live(s, ann)).toEqual(['ses_ann']);
    expect((await runSsoSignInRenewal(s.engine as never, { warn: vi.fn() })).renewal).toEqual({ ssoSignIns: false, revokedSessions: 0 });
  });

  it('a check that fails is said at error and runs again at the next boot', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    await earlierSession(s, 'ses_mia_earlier', mia);
    const engine = s.engine as any;
    const realUpdate = engine.update.bind(engine);
    const spy = vi.spyOn(engine, 'update').mockImplementation(async (object: unknown, ...rest: unknown[]) => {
      if (object === 'sys_session') throw new Error('driver unavailable');
      return realUpdate(object, ...rest);
    });
    const error = vi.fn();
    const warn = vi.fn();
    try {
      expect((await runSsoSignInRenewal(s.engine as never, { warn, error })).status).toBe('failed');
    } finally {
      spy.mockRestore();
    }
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]![0]).toContain('driver unavailable');
    expect(await live(s, mia)).toEqual(['ses_mia_earlier']);

    expect((await runSsoSignInRenewal(s.engine as never, { warn, error })).status).toBe('ran');
    expect(await live(s, mia)).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('on an engine that cannot say which objects are registered, a kernel without the audit log runs the check and ends nothing', async () => {
    const s = await stage();
    const ann = await ssoOnlyUser(s, 'ann@example.com');
    await earlierSession(s, 'ses_ann', ann);
    const real = s.engine as any;
    // The same engine, minus `getSchema`: `sys_audit_log` is not registered here, and reading it fails.
    const bare = new Proxy(real, {
      get: (target, key) => (key === 'getSchema' ? undefined : typeof target[key] === 'function' ? target[key].bind(target) : target[key]),
    });
    const warn = vi.fn();
    const error = vi.fn();
    expect(await runSsoSignInRenewal(bare as never, { warn, error })).toEqual({ status: 'ran', renewal: { ssoSignIns: false, revokedSessions: 0 } });
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(await live(s, ann)).toEqual(['ses_ann']);
  });
});

// ── 1c. Above the engine's one-write row ceiling ───────────────────────────

describe('a provider with more sessions and grants than one write may touch still has every one ended', () => {
  /** One past the engine's ceiling on rows a single predicate write may touch on an object with per-row hooks. */
  const PAST_CEILING = MAX_BULK_PER_ROW_HOOK_ROWS + 1;

  /** `count` live sessions and projected grants of `provider`, written beneath the engine in driver-sized chunks. */
  async function seed(s: Stage, userId: string, provider: string, count: number) {
    const later = new Date(Date.now() + 3_600_000);
    const sessions = (s.engine as any).getDriver('sys_session');
    const grants = (s.engine as any).getDriver('sys_user_permission_set');
    for (let start = 0; start < count; start += 500) {
      const n = Math.min(500, count - start);
      await sessions.bulkCreate('sys_session', Array.from({ length: n }, (_, k) => ({
        id: `ses_many_${start + k}`, user_id: userId, token: `tok_many_${start + k}`, expires_at: later, sso_provider_id: provider,
      })));
      await grants.bulkCreate('sys_user_permission_set', Array.from({ length: n }, (_, k) => ({
        id: `ups_many_${start + k}`, user_id: userId, permission_set: 'sales_reader', organization_id: ORG, reason: ssoGroupProjectionReason(provider),
      })));
    }
  }
  /**
   * A served deployment binds per-row write hooks on every object (the ADR-0092 identity write guard's
   * unfiltered beforeUpdate / beforeDelete), which is what puts a predicate write under the ceiling.
   */
  const servedHooks = (s: Stage) => registerIdentityWriteGuard(s.engine, { packageId: 'test.sso-provider-past-ceiling' });

  const liveCount = async (s: Stage, provider: string) =>
    (await rows(s, 'sys_session', { sso_provider_id: provider })).filter((r) => !r.revoked_at).length;
  const grantCount = async (s: Stage, provider: string) =>
    (await rows(s, 'sys_user_permission_set', { reason: ssoGroupProjectionReason(provider) })).length;

  it('the delete ends every live session and removes every projected grant', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    await seed(s, mia, PROVIDER, PAST_CEILING);
    servedHooks(s);

    const res = await postJson(s, '/sso/delete-provider', { providerId: PROVIDER });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.data).toMatchObject({ revokedSessions: PAST_CEILING, removedGrants: PAST_CEILING, dependentsRemoved: true });
    expect(await liveCount(s, PROVIDER)).toBe(0);
    expect(await grantCount(s, PROVIDER)).toBe(0);
  }, 30_000);

  it('the boot sweep ends every live session and removes every projected grant of a provider that is gone', async () => {
    const s = await stage();
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    await seed(s, mia, PROVIDER, PAST_CEILING);
    servedHooks(s);
    const error = vi.fn();
    const warn = vi.fn();

    expect(await reportSsoProviderAccessSweep(s.engine as never, { warn, error })).toEqual({
      removedGrants: PAST_CEILING,
      revokedSessions: PAST_CEILING,
    });
    expect(error.mock.calls).toEqual([]);
    expect(await liveCount(s, PROVIDER)).toBe(0);
    expect(await grantCount(s, PROVIDER)).toBe(0);
  }, 30_000);
});

// ── 2. One domain, one provider ─────────────────────────────────────────────

describe('an email domain another provider serves is refused on register and on a domain edit', () => {
  const oidcRegister = (providerId: string, domain: string) => ({
    providerId,
    issuer: `https://${providerId}.idp.example`,
    domain,
    oidcConfig: { clientId: 'cid', clientSecret: 'csecret', mapping: { email: 'email', name: 'name' } },
  });

  it('direct /sso/register onto a served domain: 409 RESOURCE_CONFLICT on domain, naming the provider; nothing written', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example, acme.io' });
    for (const domain of ['acme.example', 'ACME.IO', 'acme.example.', 'other.example,acme.io']) {
      const res = await postJson(s, '/sso/register', oidcRegister('second', domain));
      const body = (await res.json()) as any;
      expect(res.status, `${domain}: ${JSON.stringify(body)}`).toBe(409);
      expect(body).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain', heldBy: PROVIDER });
      expect(body.message).toContain(`SSO provider '${PROVIDER}'`);
      expect(body.message).toContain('would not be reached by address');
      expect(body.message).toContain('Register it under its own domain entry');
    }
    expect((await rows(s, 'sys_sso_provider')).map((r) => r.provider_id)).toEqual([PROVIDER]);
  }, 30_000);

  it('the register bridge relays the located refusal as it came', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    const res = await bridge(s, 'POST', '/admin/sso/register-saml', {
      providerId: 'second-saml',
      issuer: 'https://saml.acme.example/entity',
      domain: 'acme.example',
      entryPoint: 'https://saml.acme.example/sso',
      cert: certificate(),
    });
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(409);
    expect(body.error).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain', heldBy: PROVIDER });
  }, 30_000);

  it('control: a subdomain beside its parent is a working configuration, and is registered', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    const res = await bridge(s, 'POST', '/admin/sso/register-saml', {
      providerId: 'eng-saml',
      issuer: 'https://saml.eng.acme.example/entity',
      domain: 'eng.acme.example',
      entryPoint: 'https://saml.eng.acme.example/sso',
      cert: certificate(),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await rows(s, 'sys_sso_provider')).map((r) => r.provider_id).sort()).toEqual([PROVIDER, 'eng-saml']);

    // And the other way round: a parent beside a provider for one of its subdomains.
    await storeProvider(s, { providerId: OTHER, domain: 'eng.globex.example' });
    const parent = await bridge(s, 'POST', '/admin/sso/register-saml', {
      providerId: 'globex-saml',
      issuer: 'https://saml.globex.example/entity',
      domain: 'globex.example',
      entryPoint: 'https://saml.globex.example/sso',
      cert: certificate(),
    });
    expect(parent.status, await parent.clone().text()).toBe(200);
  }, 30_000);

  it('a domain edit onto a served domain is refused; re-saving the provider own domain is not', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    await storeProvider(s, { providerId: OTHER, domain: 'globex.example' });
    const onto = await postJson(s, '/sso/update-provider', { providerId: OTHER, domain: 'acme.example' });
    const body = (await onto.json()) as any;
    expect(onto.status, JSON.stringify(body)).toBe(409);
    expect(body).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain', heldBy: PROVIDER });
    expect((await rows(s, 'sys_sso_provider', { provider_id: OTHER }))[0].domain).toBe('globex.example');

    const own = await postJson(s, '/sso/update-provider', { providerId: OTHER, domain: 'globex.example, globex.io' });
    expect(own.status, await own.clone().text()).toBe(200);
  }, 30_000);

  /** Register `domain` for a new OIDC provider on the direct door; the parsed answer and status. */
  const register = async (s: Stage, providerId: string, domain: string) => {
    const res = await postJson(s, '/sso/register', oidcRegister(providerId, domain));
    return { status: res.status, body: (await res.json()) as any };
  };

  /** Register `domain` for a new SAML provider through the console's register bridge (no IdP discovery to reach). */
  const registerSaml = (s: Stage, providerId: string, domain: string) =>
    bridge(s, 'POST', '/admin/sso/register-saml', {
      providerId,
      issuer: `https://saml.${providerId}.example/entity`,
      domain,
      entryPoint: `https://saml.${providerId}.example/sso`,
      cert: certificate(),
    });

  it('a subdomain inside a multi-entry list beside its parent is refused, either way round; nothing written', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    // The list's 'eng.acme.example' does not win the exact step, so the parent's list matches it too.
    for (const domain of ['eng.acme.example, foo.example', 'eng.acme.example.', 'Eng.Acme.example']) {
      const { status, body } = await register(s, 'eng-list', domain);
      expect(status, `${domain}: ${JSON.stringify(body)}`).toBe(409);
      expect(body).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain', heldBy: PROVIDER });
      expect(body.message).toContain("through its entry 'acme.example'");
    }

    // The other way round: a parent added beside a provider that lists the subdomain.
    await storeProvider(s, { providerId: OTHER, domain: 'eng.globex.example, globex.io' });
    const parent = await register(s, 'globex-parent', 'globex.example');
    expect(parent.status, JSON.stringify(parent.body)).toBe(409);
    expect(parent.body).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain', heldBy: OTHER });
    expect(parent.body.message).toContain("The email domain 'eng.globex.example' is served by SSO provider");
    expect((await rows(s, 'sys_sso_provider')).map((r) => r.provider_id).sort()).toEqual([PROVIDER, OTHER]);
  }, 30_000);

  it('a domain edit that lists a subdomain beside its parent is refused; the stored domain stays', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    await storeProvider(s, { providerId: OTHER, domain: 'globex.example' });
    const res = await postJson(s, '/sso/update-provider', { providerId: OTHER, domain: 'globex.example, eng.acme.example' });
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(409);
    expect(body).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain', heldBy: PROVIDER });
    expect((await rows(s, 'sys_sso_provider', { provider_id: OTHER }))[0].domain).toBe('globex.example');
  }, 30_000);

  it('control: a list beside a parent is registered when no entry is a subdomain of it', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    // 'xacme.example' ends with 'acme.example' but is not a subdomain of it.
    const res = await registerSaml(s, 'list-ok', 'xacme.example, foo.example');
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await rows(s, 'sys_sso_provider')).map((r) => r.provider_id).sort()).toEqual([PROVIDER, 'list-ok']);
  }, 30_000);

  it('an internationalised domain is one domain in Unicode and in punycode, either way round', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'bücher.example' });
    const ascii = await register(s, 'ascii', 'xn--bcher-kva.example');
    expect(ascii.status, JSON.stringify(ascii.body)).toBe(409);
    expect(ascii.body).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain', heldBy: PROVIDER });
    expect(ascii.body.message).toContain("'xn--bcher-kva.example' (bücher.example)");

    await storeProvider(s, { providerId: OTHER, domain: 'xn--mnchen-3ya.example' });
    const unicode = await register(s, 'unicode', 'MÜNCHEN.example');
    expect(unicode.status, JSON.stringify(unicode.body)).toBe(409);
    expect(unicode.body).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain', heldBy: OTHER });

    // A trailing root dot is the same domain too.
    const dotted = await register(s, 'dotted', 'xn--mnchen-3ya.example.');
    expect(dotted.status, JSON.stringify(dotted.body)).toBe(409);
    expect(dotted.body).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain', heldBy: OTHER });

    // And the other way round: the name requested bare beside a provider stored with the root dot.
    await storeProvider(s, { providerId: 'rooted', domain: 'globex.example.' });
    const bare = await register(s, 'bare', 'globex.example');
    expect(bare.status, JSON.stringify(bare.body)).toBe(409);
    expect(bare.body).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain', heldBy: 'rooted' });

    // Control: a different name that only looks alike is registered.
    const other = await registerSaml(s, 'bucher', 'bucher.example');
    expect(other.status, await other.clone().text()).toBe(200);
    expect((await rows(s, 'sys_sso_provider')).map((r) => r.provider_id).sort()).toEqual([PROVIDER, 'bucher', OTHER, 'rooted']);
  }, 30_000);

  it('a caller who is not a platform administrator is told the domain is served, not by which provider', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    const memberCookie = await s.signUp('owner@globex.example');
    await storeProvider(s, { providerId: OTHER, domain: 'globex.example', userId: await s.userIdOf('owner@globex.example') });
    const res = await postJson(s, '/sso/update-provider', { providerId: OTHER, domain: 'acme.example' }, memberCookie);
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(409);
    expect(body).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain' });
    expect(body.heldBy).toBeUndefined();
    expect(body.message).toContain('another SSO provider');
    expect(body.message).not.toContain(PROVIDER);
  }, 30_000);

  it('a parent beside a listed subdomain names that subdomain and its provider to a platform administrator only', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'eng.acme.example, acme.io' });
    const memberCookie = await s.signUp('owner@globex.example');
    await storeProvider(s, { providerId: OTHER, domain: 'globex.example', userId: await s.userIdOf('owner@globex.example') });

    // The organization administrator who owns OTHER: told only about the parent the request names.
    const member = await postJson(s, '/sso/update-provider', { providerId: OTHER, domain: 'acme.example' }, memberCookie);
    const memberBody = (await member.json()) as any;
    expect(member.status, JSON.stringify(memberBody)).toBe(409);
    expect(memberBody).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain' });
    expect(memberBody.heldBy).toBeUndefined();
    expect(memberBody.message).toContain("A subdomain of the email domain 'acme.example' is served by another SSO provider");
    expect(memberBody.message).not.toContain('eng.acme.example');
    expect(memberBody.message).not.toContain(PROVIDER);

    // A platform administrator, on the same request: the subdomain and the provider that lists it.
    const admin = await postJson(s, '/sso/update-provider', { providerId: OTHER, domain: 'acme.example' });
    const adminBody = (await admin.json()) as any;
    expect(admin.status, JSON.stringify(adminBody)).toBe(409);
    expect(adminBody).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain', heldBy: PROVIDER });
    expect(adminBody.message).toContain(`The email domain 'eng.acme.example' is served by SSO provider '${PROVIDER}'`);
    expect((await rows(s, 'sys_sso_provider', { provider_id: OTHER }))[0].domain).toBe('globex.example');
  }, 30_000);

  it('a single entry stored with surrounding whitespace does not win the exact step, so its parent is refused', async () => {
    const s = await stage();
    // The vendor stores `domain` as typed and its exact step is a plain equality, so ' eng.acme.example '
    // never equals an address's domain: only the list step reaches it, beside any parent.
    await storeProvider(s, { providerId: PROVIDER, domain: ' eng.acme.example ' });
    const parent = await register(s, 'acme-parent', 'acme.example');
    expect(parent.status, JSON.stringify(parent.body)).toBe(409);
    expect(parent.body).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain', heldBy: PROVIDER });
    expect(parent.body.message).toContain("The email domain 'eng.acme.example' is served by SSO provider");

    // The other way round: a padded subdomain requested beside a stored parent.
    await storeProvider(s, { providerId: OTHER, domain: 'globex.example' });
    const padded = await register(s, 'globex-eng', ' eng.globex.example ');
    expect(padded.status, JSON.stringify(padded.body)).toBe(409);
    expect(padded.body).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain', heldBy: OTHER });
    expect(padded.body.message).toContain("through its entry 'globex.example'");
    expect((await rows(s, 'sys_sso_provider')).map((r) => r.provider_id).sort()).toEqual([PROVIDER, OTHER]);
  }, 30_000);
});

describe('a domain longer than a provider holds, or than a host name, is refused before it is parsed', () => {
  /** A host name of exactly `SSO_DOMAIN_ENTRY_MAX` (253) characters, in labels of at most 63. */
  const host253 = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}.example`.slice(-253);
  const oidcRegister = (providerId: string, domain: string) => ({
    providerId,
    issuer: `https://${providerId}.idp.example`,
    domain,
    oidcConfig: { clientId: 'cid', clientSecret: 'csecret', mapping: { email: 'email', name: 'name' } },
  });

  it('a long dot run over the bound is refused 400 VALIDATION_FAILED on domain at both doors; nothing written', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    const dots = `a${'.'.repeat(300_000)}x`;
    const registered = await postJson(s, '/sso/register', oidcRegister('dots', dots));
    const body = (await registered.json()) as any;
    expect(registered.status, JSON.stringify(body).slice(0, 400)).toBe(400);
    expect(body).toMatchObject({ code: 'VALIDATION_FAILED', field: 'domain', fields: [{ field: 'domain', code: 'max_length' }] });
    expect(body.message).toContain('at most 255');

    const edited = await postJson(s, '/sso/update-provider', { providerId: PROVIDER, domain: dots });
    expect(edited.status).toBe(400);
    expect(await edited.json()).toMatchObject({ code: 'VALIDATION_FAILED', field: 'domain' });
    expect((await rows(s, 'sys_sso_provider')).map((r) => [r.provider_id, r.domain])).toEqual([[PROVIDER, 'acme.example']]);

    // Without a session the value is not read at all: the vendor answers as it does for any sessionless caller.
    const sessionless = await postJson(s, '/sso/register', oidcRegister('dots', dots), '');
    expect(sessionless.status).toBe(401);
  }, 30_000);

  it('an entry longer than a host name is refused; one of 253 characters, with or without a root dot, is registered', async () => {
    const s = await stage();
    expect(host253).toHaveLength(253);
    const over = await postJson(s, '/sso/register', oidcRegister('over', `e${host253}`));
    const overBody = (await over.json()) as any;
    expect(over.status, JSON.stringify(overBody)).toBe(400);
    expect(overBody).toMatchObject({ code: 'VALIDATION_FAILED', field: 'domain', fields: [{ field: 'domain', code: 'max_length' }] });
    expect(overBody.message).toContain('at most 253');

    // A SAML provider through the console's register bridge: no IdP discovery to reach.
    const exact = await bridge(s, 'POST', '/admin/sso/register-saml', {
      providerId: 'exact',
      issuer: 'https://saml.exact.example/entity',
      domain: host253,
      entryPoint: 'https://saml.exact.example/sso',
      cert: certificate(),
    });
    expect(exact.status, await exact.clone().text()).toBe(200);
    const rooted = await postJson(s, '/sso/update-provider', { providerId: 'exact', domain: `${host253}.` });
    expect(rooted.status, await rooted.clone().text()).toBe(200);
  }, 30_000);

  it('a trailing dot run is dropped by a linear scan: a 200 000-dot entry parses at once', () => {
    // A trailing-run pattern backtracks quadratically here (measured: 80 000 dots, about 5 s);
    // this case's own 5 s timeout is the bound, two orders of magnitude above the linear scan.
    const entries = providerDomains(`a${'.'.repeat(200_000)}x, acme.example${'.'.repeat(200_000)}`);
    expect(entries).toHaveLength(2);
    expect(entries[1]).toBe('acme.example');
  }, 5_000);
});

describe('[#32960] a domain entry that is not a bare host name is refused on register and on a domain edit', () => {
  const oidcRegister = (providerId: string, domain: string) => ({
    providerId,
    issuer: `https://${providerId}.idp.example`,
    domain,
    oidcConfig: { clientId: 'cid', clientSecret: 'csecret', mapping: { email: 'email', name: 'name' } },
  });
  const NOT_BARE = ['https://acme.example', 'acme.example:443', 'acme.example/sso', 'user@acme.example', 'acme%2eexample'];

  it('register: 400 VALIDATION_FAILED on domain naming the entry, at the direct door and the bridge; nothing written', async () => {
    const s = await stage();
    for (const entry of NOT_BARE) {
      const res = await postJson(s, '/sso/register', oidcRegister('shaped', `good.example, ${entry}`));
      const body = (await res.json()) as any;
      expect(res.status, `${entry}: ${JSON.stringify(body)}`).toBe(400);
      expect(body).toMatchObject({ code: 'VALIDATION_FAILED', field: 'domain', fields: [{ field: 'domain', code: 'invalid_value' }] });
      expect(body.message, entry).toContain(`'${entry}'`);
    }
    const bridged = await bridge(s, 'POST', '/admin/sso/register-saml', {
      providerId: 'shaped-saml',
      issuer: 'https://saml.shaped.example/entity',
      domain: 'https://acme.example',
      entryPoint: 'https://saml.shaped.example/sso',
      cert: certificate(),
    });
    const bridgedBody = (await bridged.json()) as any;
    expect(bridged.status, JSON.stringify(bridgedBody)).toBe(400);
    expect(JSON.stringify(bridgedBody)).toContain("'https://acme.example'");
    expect(await rows(s, 'sys_sso_provider')).toEqual([]);
  }, 30_000);

  it('a domain edit: 400 VALIDATION_FAILED naming the entry; the stored domain stays', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'acme.example' });
    for (const entry of NOT_BARE) {
      const res = await postJson(s, '/sso/update-provider', { providerId: PROVIDER, domain: `acme.example, ${entry}` });
      const body = (await res.json()) as any;
      expect(res.status, `${entry}: ${JSON.stringify(body)}`).toBe(400);
      expect(body).toMatchObject({ code: 'VALIDATION_FAILED', field: 'domain', fields: [{ field: 'domain', code: 'invalid_value' }] });
      expect(body.message, entry).toContain(`'${entry}'`);
    }
    expect((await rows(s, 'sys_sso_provider', { provider_id: PROVIDER }))[0].domain).toBe('acme.example');
  }, 30_000);

  it('CONTROL: bare host names are stored as before, at register and at an edit', async () => {
    const s = await stage();
    const res = await bridge(s, 'POST', '/admin/sso/register-saml', {
      providerId: 'bare-saml',
      issuer: 'https://saml.bare.example/entity',
      domain: 'Bare.Example, bücher.example',
      entryPoint: 'https://saml.bare.example/sso',
      cert: certificate(),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const edited = await postJson(s, '/sso/update-provider', { providerId: 'bare-saml', domain: 'bare.example., globex.io' });
    expect(edited.status, await edited.clone().text()).toBe(200);
    expect((await rows(s, 'sys_sso_provider', { provider_id: 'bare-saml' }))[0].domain).toBe('bare.example., globex.io');
  }, 30_000);

  it('a provider stored with a URL-shaped entry before the rule is not rewritten, and an edit that keeps no such entry passes', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: PROVIDER, domain: 'https://acme.example' });
    // An edit that writes no domain is not judged.
    const untouched = await postJson(s, '/sso/update-provider', { providerId: PROVIDER, oidcConfig: { scopes: ['openid', 'email'] } });
    expect(untouched.status, await untouched.clone().text()).toBe(200);
    expect((await rows(s, 'sys_sso_provider', { provider_id: PROVIDER }))[0].domain).toBe('https://acme.example');
    // The correction the docs prescribe: rewrite the entry as its bare host.
    const corrected = await postJson(s, '/sso/update-provider', { providerId: PROVIDER, domain: 'acme.example' });
    expect(corrected.status, await corrected.clone().text()).toBe(200);
    expect((await rows(s, 'sys_sso_provider', { provider_id: PROVIDER }))[0].domain).toBe('acme.example');
  }, 30_000);
});

// ── 3. The edit door ────────────────────────────────────────────────────────

/** DER, by hand: just enough of X.509 for a self-signed RSA certificate (the `sso-saml-refusal-landing.test.ts` builder). */
function der(tag: number, content: Buffer): Buffer {
  const n = content.length;
  const len = n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]);
  return Buffer.concat([Buffer.from([tag]), len, content]);
}
const seq = (...parts: Buffer[]) => der(0x30, Buffer.concat(parts));

function selfSignedCertificate(privateKey: KeyObject, publicKey: KeyObject, cn: string): string {
  const sha256WithRsa = seq(der(0x06, Buffer.from('2a864886f70d01010b', 'hex')), Buffer.from([0x05, 0x00]));
  const name = seq(der(0x31, seq(der(0x06, Buffer.from('550403', 'hex')), der(0x0c, Buffer.from(cn)))));
  const validity = seq(der(0x17, Buffer.from('200101000000Z')), der(0x17, Buffer.from('491231235959Z')));
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([0x02]))),
    der(0x02, Buffer.from([0x01, 0x23, 0x45])),
    sha256WithRsa,
    name,
    validity,
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
  );
  const signature = sign('sha256', tbs, privateKey);
  const cert = seq(tbs, sha256WithRsa, der(0x03, Buffer.concat([Buffer.from([0x00]), signature])));
  new X509Certificate(cert);
  return cert.toString('base64');
}

const certs: string[] = [];
beforeAll(() => {
  for (const cn of ['idp-current', 'idp-next', 'idp-after']) {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    certs.push(selfSignedCertificate(privateKey, publicKey, cn));
  }
});
const certificate = (i = 0) => certs[i]!;

describe('a registered provider is edited in place, without unlinking anyone', () => {
  const SAML = 'acme-saml';
  const ENTITY = 'https://saml.acme.example/entity';
  const SAML_MAPPING = { email: 'email', name: 'displayName', extraFields: { groups: 'memberOf', department: 'dept' } };

  async function samlStage(opts: { linked: boolean }) {
    const s = await stage();
    await storeProvider(s, {
      providerId: SAML,
      domain: 'acme.example',
      issuer: ENTITY,
      samlConfig: {
        issuer: ENTITY,
        entryPoint: 'https://saml.acme.example/sso',
        cert: certificate(0),
        callbackUrl: `${AUTH}/sso/saml2/sp/acs/${SAML}`,
        idpMetadata: { entityID: ENTITY },
        spMetadata: { entityID: `${AUTH}/sso/saml2/sp/metadata?providerId=${SAML}` },
        mapping: SAML_MAPPING,
      },
    });
    if (opts.linked) {
      const mia = await ssoOnlyUser(s, 'mia@acme.example');
      await link(s, mia, SAML, 'saml-nameid-mia');
    }
    const stored = async () => {
      const read = createEngineSsoProviderConfigReader(() => s.engine as never);
      const configs = await read(SAML);
      return { issuer: configs?.issuer, saml: JSON.parse(String(configs?.samlConfig)) as Record<string, any> };
    };
    const edit = (body: Record<string, unknown>) => bridge(s, 'POST', '/admin/sso/update-provider', { providerId: SAML, ...body });
    return { s, stored, edit };
  }

  it('a SAML signing certificate rotates while users are linked; the answer names the field, not the value', async () => {
    const { s, stored, edit } = await samlStage({ linked: true });
    const res = await edit({ cert: certificate(1), issuer: ENTITY, keepCurrentCert: false });
    const text = await res.clone().text();
    expect(res.status, text).toBe(200);
    expect(JSON.parse(text)).toEqual({
      success: true,
      data: { providerId: SAML, protocol: 'saml', updated: ['cert'], message: `SSO provider "${SAML}" updated: cert.` },
    });
    expect(text).not.toContain(certificate(1).slice(0, 40));
    expect((await stored()).saml.cert).toBe(certificate(1));
    // The attribute mapping is never sent by the edit door, so the stored one stands.
    expect((await stored()).saml.mapping).toEqual(SAML_MAPPING);
    // Nobody was unlinked.
    expect(await rows(s, 'sys_account', { provider_id: SAML })).toHaveLength(1);
  }, 30_000);

  it('keepCurrentCert trusts both certificates while the IdP switches over; a later edit without it drops the old one', async () => {
    const { stored, edit } = await samlStage({ linked: true });
    const overlap = await edit({ cert: certificate(1), keepCurrentCert: true });
    expect(overlap.status, await overlap.clone().text()).toBe(200);
    expect((await stored()).saml.cert).toEqual([certificate(0), certificate(1)]);

    const settle = await edit({ cert: certificate(1) });
    expect(settle.status, await settle.clone().text()).toBe(200);
    expect((await stored()).saml.cert).toBe(certificate(1));
  }, 30_000);

  it('the SSO URL, part of the provider identity, is refused while users are linked, with that reason; nothing changes', async () => {
    const { stored, edit } = await samlStage({ linked: true });
    const res = await edit({ entryPoint: 'https://saml.acme.example/sso-v2' });
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(409);
    expect(body.error.code).toBe('RESOURCE_CONFLICT');
    expect(body.error.message).toContain('only while no user is linked');
    expect((await stored()).saml.entryPoint).toBe('https://saml.acme.example/sso');
  }, 30_000);

  it('with no user linked, the entity ID and SSO URL change, on the row and in the IdP descriptor', async () => {
    const { stored, edit } = await samlStage({ linked: false });
    const next = 'https://saml.acme.example/entity-v2';
    const res = await edit({ issuer: next, entryPoint: 'https://saml.acme.example/sso-v2' });
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.data.updated).toEqual(['issuer', 'entryPoint']);
    const after = await stored();
    expect(after.issuer).toBe(next);
    expect(after.saml.idpMetadata.entityID).toBe(next);
    expect(after.saml.entryPoint).toBe('https://saml.acme.example/sso-v2');
    expect(after.saml.cert).toBe(certificate(0));
  }, 30_000);

  it('a certificate that is not X.509, an OIDC field, and an empty edit are refused 400 before anything is written', async () => {
    const { stored, edit } = await samlStage({ linked: true });
    const bad = await edit({ cert: 'not-a-certificate' });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as any).error.field).toBe('cert');

    const oidc = await edit({ clientSecret: 'oops' });
    const oidcBody = (await oidc.json()) as any;
    expect(oidc.status).toBe(400);
    expect(oidcBody.error).toMatchObject({ code: 'INVALID_REQUEST', field: 'clientSecret' });
    expect(oidcBody.error.message).toContain('Use "Edit SAML Settings"');

    const empty = await edit({ issuer: ENTITY });
    expect(empty.status).toBe(400);
    expect((await stored()).saml.cert).toBe(certificate(0));
  }, 30_000);

  it('an OIDC client secret is replaced while users are linked and is never answered; scopes are replaced', async () => {
    const s = await stage();
    const OIDC = 'acme-oidc';
    await storeProvider(s, {
      providerId: OIDC,
      domain: 'acme.example',
      oidcConfig: {
        issuer: `https://${OIDC}.idp.example`,
        clientId: 'acme-client',
        clientSecret: 'old-client-secret-32085',
        authorizationEndpoint: `https://${OIDC}.idp.example/authorize`,
        tokenEndpoint: `https://${OIDC}.idp.example/token`,
        jwksEndpoint: `https://${OIDC}.idp.example/jwks`,
        pkce: true,
        scopes: ['openid', 'email'],
        mapping: { email: 'email', name: 'name', extraFields: { groups: 'groups', department: 'dept' } },
      },
    });
    const mia = await ssoOnlyUser(s, 'mia@acme.example');
    await link(s, mia, OIDC, 'oidc-sub-mia');

    const res = await bridge(s, 'POST', '/admin/sso/update-provider', {
      providerId: OIDC,
      clientId: '',
      clientSecret: 'new-client-secret-32085',
      scopes: 'openid email profile groups',
    });
    const text = await res.clone().text();
    expect(res.status, text).toBe(200);
    expect(JSON.parse(text).data).toEqual({
      providerId: OIDC,
      protocol: 'oidc',
      updated: ['clientSecret', 'scopes'],
      message: `SSO provider "${OIDC}" updated: clientSecret, scopes.`,
    });
    expect(text).not.toContain('new-client-secret-32085');
    expect(text).not.toContain('old-client-secret-32085');

    // What sign-in reads back: the new secret, the new scopes, the client ID kept.
    const auth: any = await s.manager.getAuthInstance();
    const ctx = await auth.$context;
    const provider = await ctx.adapter.findOne({ model: 'ssoProvider', where: [{ field: 'providerId', value: OIDC }] });
    const oidc = JSON.parse(provider.oidcConfig);
    expect(oidc).toMatchObject({ clientId: 'acme-client', clientSecret: 'new-client-secret-32085', scopes: ['openid', 'email', 'profile', 'groups'] });
    expect(oidc.mapping).toEqual({ email: 'email', name: 'name', extraFields: { groups: 'groups', department: 'dept' } });
    expect(await rows(s, 'sys_account', { provider_id: OIDC })).toHaveLength(1);

    // The client ID is the provider identity: refused while Mia is linked.
    const identity = await bridge(s, 'POST', '/admin/sso/update-provider', { providerId: OIDC, clientId: 'another-client' });
    expect(identity.status, await identity.clone().text()).toBe(409);
    // A SAML field on an OIDC provider names the right action.
    const saml = await bridge(s, 'POST', '/admin/sso/update-provider', { providerId: OIDC, entryPoint: 'https://x.example/sso' });
    expect(saml.status).toBe(400);
    expect(((await saml.json()) as any).error.message).toContain('Use "Edit OIDC Settings"');
  }, 30_000);

  it('an OIDC provider with userinfo opted out keeps its stored userinfo endpoint through an edit', async () => {
    const s = await stage();
    const OIDC = 'acme-oidc-idtoken';
    const USERINFO = `https://${OIDC}.idp.example/userinfo`;
    await storeProvider(s, {
      providerId: OIDC,
      domain: 'acme.example',
      oidcConfig: {
        issuer: `https://${OIDC}.idp.example`,
        clientId: 'acme-client',
        clientSecret: 'client-secret-32308',
        authorizationEndpoint: `https://${OIDC}.idp.example/authorize`,
        tokenEndpoint: `https://${OIDC}.idp.example/token`,
        userInfoEndpoint: USERINFO,
        jwksEndpoint: `https://${OIDC}.idp.example/jwks`,
        pkce: true,
        scopes: ['openid', 'email'],
      },
    });
    const auth: any = await s.manager.getAuthInstance();
    const ctx = await auth.$context;
    await ctx.adapter.update({ model: 'ssoProvider', where: [{ field: 'providerId', value: OIDC }], update: { skipUserInfo: true } });
    // What is stored, read beneath the adapter (its read halves do not run here).
    const stored = async () => {
      const [row] = await rows(s, 'sys_sso_provider', { provider_id: OIDC });
      const configs = await createEngineSsoProviderConfigReader(() => s.engine as never)(OIDC);
      return { row, oidc: JSON.parse(String(configs?.oidcConfig)) as Record<string, unknown> };
    };
    expect((await stored()).oidc.userInfoEndpoint).toBe(USERINFO);
    // The vendor is handed the config with the endpoint parked, so its callback reads the ID token.
    const handed = await ctx.adapter.findOne({ model: 'ssoProvider', where: [{ field: 'providerId', value: OIDC }] });
    expect(JSON.parse(handed.oidcConfig).userInfoEndpoint).toBeUndefined();

    // The edit door sends the scopes alone; the vendor merges them into the config it read, member by member.
    const res = await bridge(s, 'POST', '/admin/sso/update-provider', { providerId: OIDC, scopes: 'openid email profile' });
    expect(res.status, await res.clone().text()).toBe(200);

    const after = await stored();
    expect(after.oidc.scopes).toEqual(['openid', 'email', 'profile']);
    expect(after.oidc.userInfoEndpoint).toBe(USERINFO);
    expect(after.oidc).not.toHaveProperty('osParkedUserInfoEndpoint');
    expect(Boolean(after.row.skip_user_info)).toBe(true);
    const again = await ctx.adapter.findOne({ model: 'ssoProvider', where: [{ field: 'providerId', value: OIDC }] });
    expect(JSON.parse(again.oidcConfig).userInfoEndpoint).toBeUndefined();
  }, 30_000);

  it('the two edit actions post the fields the bridge reads, and neither reads a secret back into its form', () => {
    const actions = (SysSsoProvider as any).actions as Array<Record<string, any>>;
    const saml = actions.find((a) => a.name === 'edit_saml_provider')!;
    const oidc = actions.find((a) => a.name === 'edit_oidc_provider')!;
    for (const action of [saml, oidc]) {
      expect(action.target).toBe('/api/v1/auth/admin/sso/update-provider');
      expect(action.visible).toMatchObject({ source: 'current_user.isPlatformAdmin == true' });
    }
    expect(saml.params.map((p: any) => p.name)).toEqual(['providerId', 'issuer', 'entryPoint', 'cert', 'keepCurrentCert', 'logoutUrl']);
    expect(oidc.params.map((p: any) => p.name)).toEqual(['providerId', 'clientId', 'clientSecret', 'scopes']);
    const secret = oidc.params.find((p: any) => p.name === 'clientSecret');
    expect(secret.type).toBe('password');
    expect(secret.defaultFromRow).toBeUndefined();

    const del = actions.find((a) => a.name === 'delete_sso_provider')!;
    expect(del.preflight.read.url).toBe('/api/v1/auth/admin/sso/delete-impact?providerId=${ctx.record.provider_id}');
    expect(del.preflight.fields.map((f: any) => f.path)).toEqual([
      'summary',
      'linkedUsers',
      'usersWithoutOtherSignIn',
      'apiKeysSuspended',
      'calendarLinksDeleted',
      'authorizedAppsSuspended',
    ]);
  });
});

describe('providers stored colliding before the rule stay, and are judged only when a request writes a domain', () => {
  it('no stored row is re-checked or touched; an edit without a domain passes; any domain write, even the unchanged value, is judged', async () => {
    const s = await stage();
    // Stored beneath the check, as a deployment that registered them before the rule holds them.
    await storeProvider(s, { providerId: 'p-parent', domain: 'acme.example' });
    await storeProvider(s, { providerId: 'q-list', domain: 'eng.acme.example, foo.example' });
    await storeProvider(s, { providerId: 'u-uni', domain: 'bücher.example' });
    await storeProvider(s, { providerId: 'u-puny', domain: 'xn--bcher-kva.example' });
    const domains = async () =>
      Object.fromEntries((await rows(s, 'sys_sso_provider')).map((r) => [String(r.provider_id), r.domain]));
    const stored = await domains();
    const answer = async (path: string, body: unknown) => {
      const res = await postJson(s, path, body);
      return { status: res.status, body: (await res.json()) as any };
    };

    // An edit that writes no domain is not judged.
    for (const providerId of ['q-list', 'u-uni']) {
      const edit = await answer('/sso/update-provider', { providerId, oidcConfig: { scopes: ['openid', 'email'] } });
      expect(edit.status, `${providerId}: ${JSON.stringify(edit.body)}`).toBe(200);
    }

    // A request that writes a domain is judged, even when it re-saves the stored value unchanged.
    for (const [providerId, domain, heldBy] of [
      ['q-list', 'eng.acme.example, foo.example', 'p-parent'],
      ['p-parent', 'acme.example', 'q-list'],
      ['u-puny', 'xn--bcher-kva.example', 'u-uni'],
      ['u-uni', 'bücher.example', 'u-puny'],
    ] as const) {
      const resave = await answer('/sso/update-provider', { providerId, domain });
      expect(resave.status, `${providerId}: ${JSON.stringify(resave.body)}`).toBe(409);
      expect(resave.body).toMatchObject({ code: 'RESOURCE_CONFLICT', field: 'domain', heldBy });
    }
    expect(await domains()).toEqual(stored);

    // The way out: edit the colliding entry off; the other provider then re-saves cleanly.
    expect((await answer('/sso/update-provider', { providerId: 'q-list', domain: 'foo.example' })).status).toBe(200);
    expect((await answer('/sso/update-provider', { providerId: 'p-parent', domain: 'acme.example' })).status).toBe(200);
    expect(await domains()).toEqual({ ...stored, 'q-list': 'foo.example' });
  }, 60_000);
});

// ── Sign out of the company sign-in too: saving the switch ─────────────────
//
// Ruling record 6866334319 (`sso-sign-out-of-idp.ts`). Saving the switch on is
// refused for a provider that cannot honour it, through the same
// `/sso/update-provider` the Edit Sign-In Options action posts to; the SAML
// IdP Logout URL is written through the register and edit doors.

describe('"sign out of the company sign-in too" is saved on only for a provider that can honour it', () => {
  const SAML = 'acme-saml';
  const OIDC = 'acme-okta';
  const IDP = 'https://idp.acme.example';
  const ENTITY = `${IDP}/entity`;
  const DISCOVERY = `${IDP}/.well-known/openid-configuration`;
  const SLO = `${IDP}/slo`;

  const samlConfig = (idpMetadata: Record<string, unknown> = { entityID: ENTITY }) => ({
    issuer: ENTITY,
    entryPoint: `${IDP}/sso`,
    cert: certificate(0),
    callbackUrl: `${AUTH}/sso/saml2/sp/acs/${SAML}`,
    idpMetadata,
    spMetadata: { entityID: `${AUTH}/sso/saml2/sp/metadata?providerId=${SAML}` },
    mapping: { email: 'email', name: 'displayName' },
  });
  const switchOf = async (s: Stage, providerId: string) =>
    (await rows(s, 'sys_sso_provider', { provider_id: providerId }))[0]?.sign_out_of_idp;
  const storedConfig = async (s: Stage, providerId: string, column: 'samlConfig' | 'oidcConfig') =>
    JSON.parse(String((await createEngineSsoProviderConfigReader(() => s.engine as never)(providerId))?.[column]));

  /** The IdP's discovery document, answered over `fetch`; every other request reaches the real one. */
  const stubDiscovery = (document: Record<string, unknown>) => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === DISCOVERY) return new Response(JSON.stringify(document), { headers: { 'content-type': 'application/json' } });
      return realFetch(input as never, init);
    }) as typeof globalThis.fetch;
    return () => {
      globalThis.fetch = realFetch;
    };
  };

  it('SAML with no IdP Logout URL: 400 VALIDATION_FAILED on signOutOfIdp, and the switch stays off', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: SAML, domain: 'acme.example', issuer: ENTITY, samlConfig: samlConfig() });
    const res = await postJson(s, '/sso/update-provider', { providerId: SAML, signOutOfIdp: true });
    const body = (await res.json()) as any;
    expect(res.status, JSON.stringify(body)).toBe(400);
    expect(body).toMatchObject({ code: 'VALIDATION_FAILED', field: 'signOutOfIdp' });
    expect(await switchOf(s, SAML)).toBeFalsy();

    // CONTROL: saving it off is never refused.
    const off = await postJson(s, '/sso/update-provider', { providerId: SAML, signOutOfIdp: false });
    expect(off.status, await off.clone().text()).toBe(200);
  }, 30_000);

  it('SAML: the edit door writes the IdP Logout URL under both bindings, and the switch then saves on', async () => {
    const s = await stage();
    await storeProvider(s, { providerId: SAML, domain: 'acme.example', issuer: ENTITY, samlConfig: samlConfig() });
    const edit = await bridge(s, 'POST', '/admin/sso/update-provider', { providerId: SAML, logoutUrl: SLO });
    const text = await edit.clone().text();
    expect(edit.status, text).toBe(200);
    expect(JSON.parse(text).data.updated).toEqual(['logoutUrl']);
    expect((await storedConfig(s, SAML, 'samlConfig')).idpMetadata.singleLogoutService.map((e: any) => e.Location)).toEqual([SLO, SLO]);

    const refused = await bridge(s, 'POST', '/admin/sso/update-provider', { providerId: SAML, logoutUrl: 'not a url' });
    expect(refused.status).toBe(400);

    const on = await postJson(s, '/sso/update-provider', { providerId: SAML, signOutOfIdp: true });
    expect(on.status, await on.clone().text()).toBe(200);
    expect(await switchOf(s, SAML)).toBe(true);
  }, 30_000);

  it('SAML: the register door stores the IdP Logout URL it is given', async () => {
    const s = await stage();
    const res = await bridge(s, 'POST', '/admin/sso/register-saml', {
      providerId: SAML,
      issuer: ENTITY,
      domain: 'acme.example',
      entryPoint: `${IDP}/sso`,
      cert: certificate(),
      logoutUrl: SLO,
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await storedConfig(s, SAML, 'samlConfig')).idpMetadata.singleLogoutService.map((e: any) => e.Binding)).toEqual([
      'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect',
      'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST',
    ]);
  }, 30_000);

  const oidcStage = async () => {
    const s = await stage({ trustedOrigins: [BASE, IDP] });
    await storeProvider(s, {
      providerId: OIDC,
      domain: 'acme.example',
      issuer: IDP,
      oidcConfig: { issuer: IDP, clientId: 'acme-client', clientSecret: 'stored-secret', pkce: true, discoveryEndpoint: DISCOVERY },
    });
    return s;
  };

  it('OIDC whose discovery publishes no end_session_endpoint: refused, and the switch stays off', async () => {
    const s = await oidcStage();
    const restore = stubDiscovery({ issuer: IDP, authorization_endpoint: `${IDP}/authorize`, token_endpoint: `${IDP}/token`, jwks_uri: `${IDP}/jwks` });
    try {
      const res = await postJson(s, '/sso/update-provider', { providerId: OIDC, signOutOfIdp: true });
      const body = (await res.json()) as any;
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(body).toMatchObject({ code: 'VALIDATION_FAILED', field: 'signOutOfIdp' });
    } finally {
      restore();
    }
    expect(await switchOf(s, OIDC)).toBeFalsy();
    expect(await storedConfig(s, OIDC, 'oidcConfig')).not.toHaveProperty('endSessionEndpoint');
  }, 30_000);

  it('OIDC whose discovery publishes one: saved on, and the endpoint is kept in the stored OIDC config', async () => {
    const s = await oidcStage();
    const restore = stubDiscovery({
      issuer: IDP,
      authorization_endpoint: `${IDP}/authorize`,
      token_endpoint: `${IDP}/token`,
      jwks_uri: `${IDP}/jwks`,
      end_session_endpoint: `${IDP}/oauth2/logout`,
    });
    try {
      const res = await postJson(s, '/sso/update-provider', { providerId: OIDC, signOutOfIdp: true });
      expect(res.status, await res.clone().text()).toBe(200);
    } finally {
      restore();
    }
    expect(await switchOf(s, OIDC)).toBe(true);
    expect((await storedConfig(s, OIDC, 'oidcConfig')).endSessionEndpoint).toBe(`${IDP}/oauth2/logout`);
  }, 30_000);
});
