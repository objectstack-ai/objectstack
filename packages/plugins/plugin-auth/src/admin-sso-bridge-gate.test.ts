// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #9653 — the four `/admin/sso/*` bridges carry the ADR-0068 D4 platform-admin
 * gate BEFORE delegating into better-auth.
 *
 * ── Why the gate is ObjectStack's to run, not the vendor's ──────────────────
 *
 * The bridges re-dispatch into `@better-auth/sso` "so all of its gates run"
 * (register-sso-provider.ts). The premise this file pins is that the vendor's
 * gates are NOT a platform-admin gate. Measured on the THEN-INSTALLED
 * `@better-auth/sso` 1.7.1 (dist/index.mjs, `registerSSOProvider`):
 *
 *   • `/sso/register` requires a session — and nothing more — when the body
 *     carries no `organizationId`: the org owner/admin check sits inside
 *     `if (ctx.body.organizationId) { … }`, so an org-less registration is
 *     admitted for ANY authenticated user (up to `providersLimit`, default 10).
 *   • `/sso/{request-domain-verification,verify-domain}` authorize per
 *     provider (`checkProviderAccess`): the registrar, or an org admin for an
 *     org-scoped provider. A member who registered an org-less provider can
 *     drive its domain verification end to end.
 *
 *   The `auth-manager.ts` before-hook on `/sso/register` (ADR-0135 D6) narrows
 *   the first bullet on ObjectStack deployments, but it admits org
 *   owners/admins — who are NOT platform admins under ADR-0068 — and until
 *   this card nothing pinned any of it: with SSO off (the stock boot) every
 *   caller got the identical capability error, so the authorization answer
 *   was unobservable.
 *
 * The SSO capability is ON in every fixture here (`sso()` really mounted, with
 * `domainVerification.enabled`), so the refusals asserted below are
 * authorization verdicts — not capability errors masking the question.
 *
 * ── Hook-detach check (the #9970 hazard class) ──────────────────────────────
 *
 * The gate WRAPS the existing mounts: paths are unchanged and the admitted
 * path still re-dispatches through `authManager.handleRequest`, so better-auth
 * hooks keyed on the INNER paths (`/sso/register` — the ADR-0135 D6 before-hook
 * in auth-manager.ts) keep firing exactly as before. No better-auth hook is
 * keyed on `/admin/sso/*` itself (better-auth never serves those paths). The
 * "platform admin is delegated" cases below pin that delegation survives.
 */

import { describe, it, expect, vi, beforeAll } from 'vitest';
import { Hono } from 'hono';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { sso } from '@better-auth/sso';
// The egress guard the SSO discovery reaches is loaded at module top, never inside a clocked case.
import '@objectstack/core/egress';
import { AuthPlugin } from './auth-plugin';
import type { PluginContext } from '@objectstack/core';

const BASE = '/api/v1/auth';
const ORIGIN = 'http://localhost:3000';

/** The flat form bodies the metadata actions post — valid per the bridges. */
const BRIDGE_BODIES: Record<string, Record<string, unknown>> = {
  [`${BASE}/admin/sso/register`]: {
    providerId: 'acme',
    issuer: 'https://idp.acme.example',
    domain: 'acme.example',
    clientId: 'cid',
    clientSecret: 'csecret',
  },
  [`${BASE}/admin/sso/register-saml`]: {
    providerId: 'acme-saml',
    issuer: 'https://idp.acme.example/entity',
    domain: 'acme.example',
    entryPoint: 'https://idp.acme.example/sso',
    cert: 'PROBE-CERT',
  },
  [`${BASE}/admin/sso/request-domain-verification`]: { providerId: 'acme' },
  [`${BASE}/admin/sso/verify-domain`]: { providerId: 'acme' },
};
const BRIDGE_PATHS = Object.keys(BRIDGE_BODIES);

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

/**
 * Mount the plugin's REAL route registration on a real Hono app (the
 * auth-catchall-fallthrough.test.ts harness), with the auth manager reduced to
 * the seams the bridges read: `getApi().getSession` (what the gate judges),
 * `handleRequest` (where the bridge delegates) and, after the gate, the two
 * domain-verification mounts' `isSsoDomainVerificationEnabled()` [#22463] —
 * ON here, as in `makeSsoVendor` below.
 */
async function mountBridges(deps: {
  getSession: (headers: Headers) => unknown | Promise<unknown>;
  handleRequest: (req: Request) => Promise<Response>;
  /** What the two groups-claim bridges read the stored provider through. */
  getDataEngine?: () => unknown;
}) {
  const app = new Hono();
  const ctx = mockCtx();
  // [#21078] Discovery off: the OIDC `.well-known` routes now mount
  // synchronously from `registerAuthRoutes` and read the manager while they
  // do, and this stand-in carries only the bridges' two seams. The discovery
  // mount has its own file (`oidc-discovery-sync-mount.test.ts`).
  const plugin = new AuthPlugin({
    secret: 'test-secret-at-least-32-chars-long!!',
    plugins: { oidcProvider: false },
  });
  await plugin.init(ctx);
  (plugin as any).authManager = {
    // [#32637] The bridges delegate through the manager's vendor entry.
    handleVendorRequest: deps.handleRequest,
    getApi: async () => ({
      getSession: async ({ headers }: { headers: Headers }) => deps.getSession(headers),
    }),
    isSsoDomainVerificationEnabled: () => true,
    getDataEngine: deps.getDataEngine ?? (() => undefined),
    // No sign-in without a linked account here (`unlinked-sign-in.ts`, asked by the delete-impact read).
    isPhoneNumberEnabled: () => false,
    isPhoneOtpDeliverable: () => false,
    isMagicLinkEnabled: () => false,
    isEmailDeliveryLive: () => false,
  };
  (plugin as any).registerAuthRoutes({ getRawApp: () => app, getPort: () => 0 }, ctx);
  return app;
}

const fire = (app: Hono, path: string, opts: { session?: string; cookie?: string } = {}) =>
  app.request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: ORIGIN,
      ...(opts.session ? { 'x-test-session': opts.session } : {}),
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
    },
    body: JSON.stringify(BRIDGE_BODIES[path]),
  });

/** A REAL better-auth instance with the REAL sso plugin — SSO capability ON. */
const makeSsoVendor = () =>
  betterAuth({
    baseURL: ORIGIN,
    basePath: BASE,
    secret: 'admin-sso-bridge-gate-test-secret-0123456789',
    // The memory adapter reads only the tables the DB object declares.
    database: memoryAdapter({ user: [], session: [], account: [], verification: [], ssoProvider: [] }),
    emailAndPassword: { enabled: true },
    plugins: [sso({ domainVerification: { enabled: true } })],
  });

describe('#9653 the /admin/sso/* bridges run the ADR-0068 platform-admin gate before delegating', () => {
  // Session shapes are the exact ones platform-admin-gate.ts is unit-tested
  // for; here they drive the MOUNTED routes so the pin is on the wiring.
  //
  // [#15136] MIGRATED. The platform-admin shape used to be
  // `positions: ['user','platform_admin']` with no `isPlatformAdmin` — it stood
  // for a real payload back when the gate admitted on that NAME. It no longer
  // does, and deliberately: `positions[]` is now the security axis, so the name
  // can arrive from a tenant-writable ADR-0057 D4 `sys_user_position` row, and
  // admitting on it would hand these operator routes to a tenant admin. The
  // payload a real deployment produces carries the derived alias, which is the
  // ADR-0095 D3 posture rung; that is what the gate reads, so that is what the
  // fixture must carry. `positions` keeps the name because a genuine platform
  // admin really does have it projected — which is exactly why the name alone
  // cannot be the signal.
  const SESSIONS: Record<string, unknown> = {
    member: { user: { id: 'usr_member', positions: ['user'], role: 'user' } },
    'org-admin': { user: { id: 'usr_orgadmin', positions: ['user', 'org_admin', 'org_owner'], role: 'user' } },
    'platform-admin': {
      user: {
        id: 'usr_admin',
        positions: ['user', 'platform_admin'],
        isPlatformAdmin: true,
        role: 'user',
      },
    },
    // The escalation shape, refused: the built-in NAME with no rung behind it.
    // Without this, restoring the array leg would turn these bridges back into
    // an open door and every case above would still pass.
    'position-named-platform-admin': {
      user: { id: 'usr_tenant', positions: ['org_member', 'platform_admin'], role: 'user' },
    },
  };

  let app: Hono;
  let vendor: ReturnType<typeof makeSsoVendor>;
  let delegated: ReturnType<typeof vi.fn>;

  beforeAll(async () => {
    vendor = makeSsoVendor();
    delegated = vi.fn(async (req: Request) => vendor.handler(req));
    app = await mountBridges({
      getSession: (headers) => SESSIONS[headers.get('x-test-session') ?? ''] ?? null,
      handleRequest: delegated as any,
    });
  });

  for (const path of BRIDGE_PATHS) {
    it(`${path}: anonymous → 401 UNAUTHENTICATED, and better-auth is never consulted`, async () => {
      delegated.mockClear();
      const res = await fire(app, path);
      const body: any = await res.json();
      // ADR-0112 envelope — code AND status. This replaces the old masked
      // answer (the capability error, e.g. 404 SSO_REGISTER_FAILED for anon).
      expect(res.status).toBe(401);
      expect(body.error?.code).toBe('UNAUTHENTICATED');
      expect(body.success).toBe(false);
      expect(delegated).not.toHaveBeenCalled();
    });

    it(`${path}: signed-in plain member → 403 PERMISSION_DENIED, never delegated`, async () => {
      delegated.mockClear();
      const res = await fire(app, path, { session: 'member' });
      const body: any = await res.json();
      expect(res.status).toBe(403);
      expect(body.error?.code).toBe('PERMISSION_DENIED');
      expect(delegated).not.toHaveBeenCalled();
    });

    it(`${path}: an ORG admin is not a platform admin — 403 PERMISSION_DENIED`, async () => {
      // The deliberate tightening this card lands (ADR-0068 D4: platform-
      // operator actions gate on isPlatformAdmin, sole operator). Before the
      // gate, the auth-manager /sso/register before-hook admitted org
      // owners/admins to the two register bridges.
      delegated.mockClear();
      const res = await fire(app, path, { session: 'org-admin' });
      const body: any = await res.json();
      expect(res.status).toBe(403);
      expect(body.error?.code).toBe('PERMISSION_DENIED');
      expect(delegated).not.toHaveBeenCalled();
    });

    it(`${path}: a \`platform_admin\` POSITION NAME with no rung → 403, never delegated`, async () => {
      // [#15136] The escalation shape. `sys_user_position` is `apiEnabled`, so a
      // tenant admin can put this exact name in their own `positions[]` now that
      // the array is the security axis. The gate reads the rung-derived alias,
      // which is absent here, so these operator routes stay shut.
      delegated.mockClear();
      const res = await fire(app, path, { session: 'position-named-platform-admin' });
      const body: any = await res.json();
      expect(res.status).toBe(403);
      expect(body.error?.code).toBe('PERMISSION_DENIED');
      expect(delegated).not.toHaveBeenCalled();
    });

    it(`${path}: a platform admin passes the gate and IS delegated into better-auth`, async () => {
      delegated.mockClear();
      const res = await fire(app, path, { session: 'platform-admin' });
      const body: any = await res.json();
      // The gate did not refuse — whatever comes back is the vendor's own
      // judgment of the INNER request (here 401/unauthenticated, because the
      // fabricated platform-admin session has no real better-auth cookie for
      // the re-dispatch to carry). The pin is on delegation surviving the
      // gate: hooks keyed on the inner paths still run (see header). The
      // register bridges also probe `/get-session` for the caller's active
      // org before dispatching, so count the non-probe dispatches.
      expect(body.error?.code).not.toBe('UNAUTHENTICATED');
      expect(body.error?.code).not.toBe('PERMISSION_DENIED');
      const dispatches = delegated.mock.calls
        .map((call) => new URL((call[0] as Request).url).pathname)
        .filter((p) => !p.endsWith('/get-session'));
      expect(dispatches).toHaveLength(1);
      expect(dispatches[0].startsWith(`${BASE}/sso/`)).toBe(true);
    });
  }
});

describe('#9653 the card’s assertion: on an SSO-ENABLED fixture a real plain member cannot register an SSO provider', () => {
  let vendor: ReturnType<typeof makeSsoVendor>;
  let memberCookie: string;

  /** First `name=value` pair of every Set-Cookie the response carries. */
  const cookiesOf = (res: Response): string =>
    (res.headers.getSetCookie?.() ?? [])
      .map((c) => c.split(';')[0])
      .join('; ');

  beforeAll(async () => {
    vendor = makeSsoVendor();
    const signUp = await vendor.handler(
      new Request(`${ORIGIN}${BASE}/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({
          email: 'plain.member@example.com',
          password: 'Member-Pass-123!',
          name: 'Plain Member',
        }),
      }),
    );
    expect(signUp.status, await signUp.clone().text()).toBe(200);
    memberCookie = cookiesOf(signUp);
    expect(memberCookie, 'sign-up returned no session cookie').toContain('session_token');
  });

  it('the member (REAL session, capability ON) is refused 403 PERMISSION_DENIED at the bridge, and the vendor is never consulted', async () => {
    const delegated = vi.fn(async (req: Request) => vendor.handler(req));
    const app = await mountBridges({
      // The REAL better-auth session resolution — the same seam the shipped
      // gate reads (`authApi.getSession({ headers })`).
      getSession: (headers) => vendor.api.getSession({ headers }),
      handleRequest: delegated as any,
    });

    const res = await fire(app, `${BASE}/admin/sso/register`, { cookie: memberCookie });
    const body: any = await res.json();
    expect(res.status).toBe(403);
    expect(body.error?.code).toBe('PERMISSION_DENIED');
    expect(delegated).not.toHaveBeenCalled();
  });

  // ── The premise measurement, kept live ────────────────────────────────────
  //
  // The vendor's own authorization for an ORG-LESS registration is a session
  // and nothing else (see header). Pinned network-free by aiming the same
  // member at the vendor's reserved-providerId refusal, which sits AFTER every
  // authorization check (session → providersLimit → organizationId block) and
  // BEFORE any endpoint-URL validation or discovery fetch: reaching it proves
  // the member cleared the vendor's whole authorization prologue.
  //
  // If a vendor bump turns this red with a 401/403 instead, better-auth has
  // started refusing non-admins itself — the ObjectStack gate then stands as
  // pure ADR-0068 D4 defense-in-depth; re-measure and update the posture notes
  // rather than deleting the gate.
  it('measured vendor posture (then-installed 1.7.1): an org-less /sso/register admits any authenticated user', async () => {
    const registerBody = {
      providerId: 'credential', // always in the vendor's reserved set
      issuer: 'https://idp.example.com',
      domain: 'example.com',
      oidcConfig: {
        clientId: 'cid',
        clientSecret: 'csecret',
        scopes: ['openid', 'email', 'profile'],
        mapping: { email: 'email', name: 'name' },
      },
    };
    const post = (cookie?: string) =>
      vendor.handler(
        new Request(`${ORIGIN}${BASE}/sso/register`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: ORIGIN,
            ...(cookie ? { cookie } : {}),
          },
          body: JSON.stringify(registerBody),
        }),
      );

    // Anonymous: the vendor's session gate refuses.
    const anon = await post();
    expect(anon.status).toBe(401);

    // The authenticated PLAIN MEMBER sails past authorization into business
    // validation — the reserved-id 422, not a 401/403 refusal.
    const member = await post(memberCookie);
    const memberBody = await member.clone().text();
    expect(member.status, memberBody).toBe(422);
    expect(memberBody).toMatch(/reserved/i);
  });
});

describe('the groups-claim and attribute-mapping bridges run the same platform-admin gate as every /admin/sso bridge, before they read or write the provider', () => {
  // Same session shapes as the matrix above. These two bridges read the stored
  // provider through the data engine before (show) or ahead of (set) any
  // delegation, so "never consulted" is asserted on BOTH seams: the engine read
  // and better-auth.
  const SESSIONS: Record<string, unknown> = {
    member: { user: { id: 'usr_member', positions: ['user'], role: 'user' } },
    'org-admin': { user: { id: 'usr_orgadmin', positions: ['user', 'org_admin', 'org_owner'], role: 'user' } },
    'position-named-platform-admin': { user: { id: 'usr_tenant', positions: ['org_member', 'platform_admin'], role: 'user' } },
    'platform-admin': { user: { id: 'usr_admin', positions: ['user', 'platform_admin'], isPlatformAdmin: true, role: 'user' } },
  };
  const GROUPS_CLAIM_BODIES: Record<string, Record<string, unknown>> = {
    [`${BASE}/admin/sso/get-groups-claim`]: { providerId: 'acme' },
    [`${BASE}/admin/sso/set-groups-claim`]: { providerId: 'acme', groupsClaim: 'groups' },
    // [#32086] The attribute mapping, show and set: the same gate, ahead of
    // the same engine read.
    [`${BASE}/admin/sso/get-attribute-mapping`]: { providerId: 'acme' },
    [`${BASE}/admin/sso/set-attribute-mapping`]: { providerId: 'acme', name: 'displayName' },
  };
  const STORED = {
    provider_id: 'acme',
    oidc_config: JSON.stringify({ clientId: 'cid', mapping: { email: 'email', name: 'name' } }),
  };

  let app: Hono;
  let delegated: ReturnType<typeof vi.fn>;
  let engineRead: ReturnType<typeof vi.fn>;

  beforeAll(async () => {
    delegated = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    engineRead = vi.fn(async () => ({ ...STORED }));
    app = await mountBridges({
      getSession: (headers) => SESSIONS[headers.get('x-test-session') ?? ''] ?? null,
      handleRequest: delegated as any,
      getDataEngine: () => ({ findOne: engineRead }),
    });
  });

  const send = (path: string, session?: string) =>
    app.request(`${ORIGIN}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, ...(session ? { 'x-test-session': session } : {}) },
      body: JSON.stringify(GROUPS_CLAIM_BODIES[path]),
    });

  for (const path of Object.keys(GROUPS_CLAIM_BODIES)) {
    it(`${path}: anonymous → 401 UNAUTHENTICATED; the provider is neither read nor written`, async () => {
      delegated.mockClear();
      engineRead.mockClear();
      const res = await send(path);
      const body: any = await res.json();
      expect(res.status).toBe(401);
      expect(body.error?.code).toBe('UNAUTHENTICATED');
      expect(engineRead).not.toHaveBeenCalled();
      expect(delegated).not.toHaveBeenCalled();
    });

    for (const session of ['member', 'org-admin', 'position-named-platform-admin']) {
      it(`${path}: ${session} → 403 PERMISSION_DENIED; the provider is neither read nor written`, async () => {
        delegated.mockClear();
        engineRead.mockClear();
        const res = await send(path, session);
        const body: any = await res.json();
        expect(res.status).toBe(403);
        expect(body.error?.code).toBe('PERMISSION_DENIED');
        expect(engineRead).not.toHaveBeenCalled();
        expect(delegated).not.toHaveBeenCalled();
      });
    }

    it(`${path}: a platform admin passes the gate and the bridge runs`, async () => {
      delegated.mockClear();
      engineRead.mockClear();
      const res = await send(path, 'platform-admin');
      const body: any = await res.json();
      expect(res.status, JSON.stringify(body)).toBe(200);
      expect(engineRead).toHaveBeenCalled();
    });
  }
});

describe('[#32085] the provider edit, the delete-impact read and the groups-claim read run the same platform-admin gate, before they read or write the provider', () => {
  const SESSIONS: Record<string, unknown> = {
    member: { user: { id: 'usr_member', positions: ['user'], role: 'user' } },
    'org-admin': { user: { id: 'usr_orgadmin', positions: ['user', 'org_admin', 'org_owner'], role: 'user' } },
    'position-named-platform-admin': { user: { id: 'usr_tenant', positions: ['org_member', 'platform_admin'], role: 'user' } },
    'platform-admin': { user: { id: 'usr_admin', positions: ['user', 'platform_admin'], isPlatformAdmin: true, role: 'user' } },
  };
  const STORED = {
    provider_id: 'acme',
    oidc_config: JSON.stringify({ clientId: 'cid', mapping: { email: 'email', name: 'name' } }),
  };
  /** Each door, as its action sends it. */
  const DOORS: Array<{ name: string; method: 'GET' | 'POST'; path: string; body?: Record<string, unknown> }> = [
    { name: 'POST /admin/sso/update-provider', method: 'POST', path: `${BASE}/admin/sso/update-provider`, body: { providerId: 'acme', clientSecret: 'rotated' } },
    { name: 'GET /admin/sso/delete-impact', method: 'GET', path: `${BASE}/admin/sso/delete-impact?providerId=acme` },
    // [#42821] The groups-claim edit dialog's preflight.
    { name: 'GET /admin/sso/groups-claim', method: 'GET', path: `${BASE}/admin/sso/groups-claim?providerId=acme` },
  ];

  let app: Hono;
  let delegated: ReturnType<typeof vi.fn>;
  let engineRead: ReturnType<typeof vi.fn>;

  beforeAll(async () => {
    delegated = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    engineRead = vi.fn(async () => ({ ...STORED }));
    const find = vi.fn(async () => []);
    app = await mountBridges({
      getSession: (headers) => SESSIONS[headers.get('x-test-session') ?? ''] ?? null,
      handleRequest: delegated as any,
      getDataEngine: () => ({ findOne: engineRead, find }),
    });
  });

  const send = (door: (typeof DOORS)[number], session?: string) =>
    app.request(`${ORIGIN}${door.path}`, {
      method: door.method,
      headers: { 'content-type': 'application/json', origin: ORIGIN, ...(session ? { 'x-test-session': session } : {}) },
      ...(door.body ? { body: JSON.stringify(door.body) } : {}),
    });

  for (const door of DOORS) {
    it(`${door.name}: anonymous → 401 UNAUTHENTICATED; the provider is neither read nor written`, async () => {
      delegated.mockClear();
      engineRead.mockClear();
      const res = await send(door);
      const body: any = await res.json();
      expect(res.status).toBe(401);
      expect(body.error?.code).toBe('UNAUTHENTICATED');
      expect(engineRead).not.toHaveBeenCalled();
      expect(delegated).not.toHaveBeenCalled();
    });

    for (const session of ['member', 'org-admin', 'position-named-platform-admin']) {
      it(`${door.name}: ${session} → 403 PERMISSION_DENIED; the provider is neither read nor written`, async () => {
        delegated.mockClear();
        engineRead.mockClear();
        const res = await send(door, session);
        const body: any = await res.json();
        expect(res.status).toBe(403);
        expect(body.error?.code).toBe('PERMISSION_DENIED');
        expect(engineRead).not.toHaveBeenCalled();
        expect(delegated).not.toHaveBeenCalled();
      });
    }

    it(`${door.name}: a platform admin passes the gate and the bridge runs`, async () => {
      delegated.mockClear();
      engineRead.mockClear();
      const res = await send(door, 'platform-admin');
      const body: any = await res.json();
      expect(res.status, JSON.stringify(body)).toBe(200);
      expect(engineRead).toHaveBeenCalled();
    });
  }
});
