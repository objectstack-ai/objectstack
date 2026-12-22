// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Auth route-ledger conformance (#3656) — the guard over the one surface the
 * #3642 capstone could only cover with a wildcard.
 *
 * The route table here belongs to better-auth, and the plugin mounts it with a
 * single catch-all, so there are no registration calls to capture the way
 * tranche 3 captured `registerStorageRoutes`. The enumeration seam is
 * `auth.api`: every better-auth endpoint carries `.path` and `.options.method`,
 * so a live instance IS the route table. Still a real enumeration — nothing
 * here is a list someone maintains by hand and hopes is current.
 *
 * Two directions, checked differently on purpose (see the ledger header):
 *
 *  1. STRICT — every reviewed `better-auth` row must exist upstream. This is
 *     the rename detector: `auth.me` targets `/get-session`, and if better-auth
 *     renames it, 26 `auth.*` SDK methods start 404-ing. Today nothing notices.
 *  2. EXACT — the mounted-surface inventory must equal the live enumeration in
 *     both directions. The catch-all publishes whatever upstream adds, so a
 *     version bump that introduces endpoints has to surface as a reviewable
 *     diff rather than as silently-exposed auth surface.
 */

// Pays the first load of the egress module at collection, not inside a clocked test.
import '@objectstack/core/egress';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { AuthManager } from './auth-manager';
import { AUTH_ROUTE_LEDGER, BETTER_AUTH_MOUNTED_SURFACE } from './auth-route-ledger';

const BASE_PATH = '/api/v1/auth';

/**
 * The configuration the inventory is pinned at: every better-auth plugin the
 * SDK targets, turned on explicitly. The maximal surface, so no route the SDK
 * can reach is missing from the enumeration.
 */
const LEDGERED_PLUGIN_CONFIG = {
  organization: true,
  twoFactor: true,
  admin: true,
  oidcProvider: true,
  passkeys: true,
  magicLink: true,
  deviceAuthorization: true,
};

/** Registered app schemes: mounts the mobile sign-in hand-off's `one-time-token` plugin. */
const LEDGERED_APP_SCHEMES = ['com.example.ledger'];

/**
 * `buildPluginList` reads env vars that can flip plugins on top of the config
 * above (`OS_SSO_ENABLED`, `OS_SCIM_ENABLED`, …). A developer with any of them
 * exported would enumerate a different surface and see a spurious diff, so they
 * are cleared for the duration of the suite.
 */
const ENV_KEYS = [
  'OS_SSO_ENABLED', 'OS_SSO_DOMAIN_VERIFICATION', 'OS_SCIM_ENABLED',
  'OS_AUTH_TWO_FACTOR', 'OS_AUTH_PASSWORD_REJECT_BREACHED',
  'OS_OIDC_PROVIDER_ENABLED', 'OS_MCP_SERVER_ENABLED',
];
const savedEnv: Record<string, string | undefined> = {};

let live: Set<string>;
/**
 * The options object better-auth was actually constructed with — the same one
 * its handlers read as `ctx.context.options`, so a capability switch read here
 * is the switch the runtime enforces, not a restatement of the ledger.
 */
let liveOptions: {
  user?: {
    changeEmail?: { enabled?: boolean };
    deleteUser?: { enabled?: boolean };
  };
};

beforeAll(async () => {
  for (const k of ENV_KEYS) { savedEnv[k] = process.env[k]; delete process.env[k]; }

  const manager = new AuthManager({
    secret: 'route-ledger-conformance-secret-32-chars',
    baseUrl: 'http://localhost:9',
    plugins: LEDGERED_PLUGIN_CONFIG,
    // The one-time-token plugin is switched by a registered app scheme, not
    // by a `plugins` flag: one is registered so the maximal surface carries
    // its two vendor routes.
    trustedAppSchemes: LEDGERED_APP_SCHEMES,
  } as never);
  // No dataEngine: createDatabaseConfig() falls back to better-auth's in-memory
  // adapter. Route registration does not touch the database — only request
  // handling would — so the table enumerates identically.
  const auth = (await manager.getAuthInstance()) as unknown as {
    api: Record<string, { path?: string; options?: { method?: string | string[] } }>;
    options: typeof liveOptions;
  };
  liveOptions = auth.options;

  live = new Set<string>();
  for (const endpoint of Object.values(auth.api ?? {})) {
    if (typeof endpoint?.path !== 'string') continue;
    // The OIDC/OAuth discovery documents are mounted at the app ROOT by
    // auth-plugin.ts (RFC 8414 and OpenID Discovery both require well-known to
    // sit on the origin), not under the auth base path.
    const wire = endpoint.path.startsWith('/.well-known/')
      ? endpoint.path
      : `${BASE_PATH}${endpoint.path}`;
    const method = endpoint.options?.method;
    for (const verb of Array.isArray(method) ? method : [method ?? 'POST']) {
      live.add(`${verb} ${wire}`);
    }
  }
}, 60_000);

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe('auth route ledger ↔ the live better-auth route table', () => {
  it('enumeration produced a real table (guard the guard)', () => {
    // An empty or tiny `auth.api` — a construction failure, a mocked module —
    // would make every assertion below vacuously pass.
    expect(live.size).toBeGreaterThan(100);
  });

  it('every reviewed better-auth row still exists upstream', () => {
    const missing = AUTH_ROUTE_LEDGER
      .filter((e) => e.source === 'better-auth')
      .map((e) => e.route)
      .filter((r) => !live.has(r));
    expect(
      missing,
      'ledgered auth routes better-auth no longer serves — the SDK methods naming them are ' +
        `now wire-level 404s:\n${missing.join('\n')}`,
    ).toEqual([]);
  });

  it('the mounted-surface inventory matches what the catch-all actually publishes', () => {
    const pinned = new Set(BETTER_AUTH_MOUNTED_SURFACE);
    const added = [...live].filter((r) => !pinned.has(r)).sort();
    const removed = [...pinned].filter((r) => !live.has(r)).sort();

    expect(
      added,
      'better-auth now publishes auth endpoints the ledger does not list. These are mounted ' +
        'PUBLICLY by the catch-all, so review them before pinning — then add them to ' +
        `BETTER_AUTH_MOUNTED_SURFACE:\n${added.join('\n')}`,
    ).toEqual([]);

    expect(
      removed,
      'pinned auth endpoints better-auth no longer publishes — anything depending on them ' +
        `is now a 404:\n${removed.join('\n')}`,
    ).toEqual([]);
  });
});

describe('auth route ledger hygiene', () => {
  it('every `sdk` entry names its client method; every non-sdk entry carries a rationale', () => {
    // PRESENCE only — `!e.client` is falsy-on-absent, so this cannot tell a
    // real method name from a typo'd or renamed one, and nothing here can:
    // resolving the name needs an ObjectStackClient, and plugin-auth has no
    // dependency on the client (nor should it — the edge would be backwards).
    // That half is the client-side guard added by #11359 —
    // `packages/client/src/auth-route-ledger-coverage.test.ts` — which imports
    // this ledger as a relative source file and asserts every name resolves to
    // a real function. Read the two together before trusting this test's title.
    const sdkWithout = AUTH_ROUTE_LEDGER.filter((e) => e.disposition === 'sdk' && !e.client).map((e) => e.route);
    expect(sdkWithout, 'sdk-disposition entries missing a client method name').toEqual([]);

    const bareNonSdk = AUTH_ROUTE_LEDGER.filter((e) => e.disposition !== 'sdk' && !e.note).map((e) => e.route);
    expect(bareNonSdk, 'non-sdk entries must say WHY they are not SDK surface').toEqual([]);
  });

  it('no route is ledgered twice, and every row is under the auth base path', () => {
    const seen = new Set<string>();
    const dupes = AUTH_ROUTE_LEDGER.map((e) => e.route).filter((r) => !seen.add(r));
    expect(dupes, `duplicate auth-route-ledger rows: ${dupes.join(', ')}`).toEqual([]);

    const stray = AUTH_ROUTE_LEDGER
      .filter((e) => !e.route.includes(` ${BASE_PATH}/`))
      .map((e) => e.route);
    expect(stray, `rows outside ${BASE_PATH}: ${stray.join(', ')}`).toEqual([]);
  });

  it('the objectstack-mounted rows are the ones auth-plugin.ts serves itself', () => {
    // These are mounted on the raw app AHEAD of the catch-all, so they are
    // absent from `auth.api`'s wire table by construction (organization/
    // add-member exists on `auth.api` but carries NO path — server-only — so
    // the enumeration, which reads `.path`, never sees it either). Pinned so
    // the `source` split stays honest rather than becoming a place to park a
    // row that failed the upstream check.
    //
    // [#10534] Grew from 3 to 11, and to 12 with #10974/#10975. A census of
    // `auth-plugin.ts` found 17 such
    // mounts, of which nine were in NEITHER half of the ledger; eight are
    // ledgered now. This pin is the thing that makes the enlarged set
    // reviewable: an ObjectStack mount added or removed without a matching
    // row fails HERE, naming the route. It is not a substitute for the
    // mount-vs-ledger gate, because this list is still hand-written: it
    // catches a row that disappears, not a mount that never got one.
    //
    // That other half now EXISTS — `scripts/check-auth-mount-ledger.mjs`
    // (`pnpm check:auth-mount-ledger`, #10534 follow-up 4). It enumerates the
    // `rawApp` mounts from `auth-plugin.ts` SOURCE and diffs them against both
    // halves of the ledger, so a mount added with no row fails THERE. The two
    // are complements rather than duplicates, and both are worth keeping: this
    // pin is a reviewed, hand-written statement of what the objectstack-sourced
    // set IS, and the gate is a reading of what the plugin actually serves.
    // The ninth mount, `POST /api/v1/auth/set-initial-password`, was
    // deliberately absent while its disposition was escalated on #10534 rather
    // than guessed. It is present now, and it got here by ADDITION on this
    // pin's own terms — not by loosening the assertion, deleting the pin, or
    // computing the list. Both terms hold for it: `auth-plugin.ts` mounts it
    // itself (a `rawApp.post` on the `${basePath}/set-initial-password`
    // template, ahead of the catch-all), and the `live.has(route)` loop below
    // holds it to the same proof as the other eleven — better-auth does not
    // publish it. Its `sdk` disposition names `auth.setInitialPassword`, which
    // exists in the same change (#10974 / #10975, combined by the maintainer
    // ruling of 2026-08-23).
    const own = AUTH_ROUTE_LEDGER.filter((e) => e.source === 'objectstack').map((e) => e.route).sort();
    expect(own).toEqual([
      // [#30918] Both authorized-clients reads, on this pin's own terms:
      // `auth-plugin.ts` mounts each itself (a `rawApp.get` on the
      // `${basePath}/admin/authorized-clients` and
      // `${basePath}/authorized-clients` templates, ahead of the catch-all),
      // and the `live.has(route)` loop below holds them to the same proof —
      // better-auth's own consent read is `/oauth2/get-consents`, a different
      // path.
      'GET /api/v1/auth/admin/authorized-clients',
      // [#30398] On this pin's own terms: `auth-plugin.ts` mounts it itself (a
      // `rawApp.get` on the `${basePath}/admin/client-address` template, ahead
      // of the catch-all), and the `live.has(route)` loop below holds it to the
      // same proof — better-auth serves no address read.
      'GET /api/v1/auth/admin/client-address',
      // [#32085] The delete action's preflight, on this pin's own terms:
      // `auth-plugin.ts` mounts it itself (a `rawApp.get` on the
      // `${basePath}/admin/sso/delete-impact` template, ahead of the
      // catch-all), and the `live.has(route)` loop below holds it to the same
      // proof — `@better-auth/sso` serves no delete-impact read.
      'GET /api/v1/auth/admin/sso/delete-impact',
      // [#42821] The groups-claim edit dialog's preflight, on this pin's own
      // terms: a `rawApp.get` on the `${basePath}/admin/sso/groups-claim`
      // template, ahead of the catch-all; `@better-auth/sso` serves no
      // groups-claim read.
      'GET /api/v1/auth/admin/sso/groups-claim',
      'GET /api/v1/auth/authorized-clients',
      'GET /api/v1/auth/bootstrap-status',
      // On this pin's own terms: `auth-plugin.ts` mounts it itself (a
      // `rawApp.get` on the `${basePath}/client-address` template, ahead of
      // the catch-all), the organization administrator's twin of the
      // platform-admin read above, and the `live.has(route)` loop below holds
      // it to the same proof — better-auth serves no address read.
      'GET /api/v1/auth/client-address',
      'GET /api/v1/auth/config',
      // The sign-in hand-off's application name, on this pin's own terms:
      // `auth-plugin.ts` mounts it itself (a `rawApp.get` on the
      // `${basePath}/oauth2/client-name` template, ahead of the catch-all),
      // and the `live.has(route)` loop below holds it to the same proof —
      // the vendor serves no route on that path.
      'GET /api/v1/auth/oauth2/client-name',
      // On this pin's own terms: `auth-plugin.ts` mounts it itself (a
      // `rawApp.get` on the `${basePath}/one-time-token/handoff`
      // template, ahead of the catch-all), and the `live.has(route)` loop
      // below holds it to the same proof — the vendor plugin publishes only
      // `/one-time-token/generate` and `/one-time-token/verify`.
      'GET /api/v1/auth/one-time-token/handoff',
      // [#26020] On this pin's own terms: `auth-plugin.ts` mounts it itself (a
      // `rawApp.get` on the `${basePath}/organization/invitation-preview`
      // template, ahead of the catch-all), and the `live.has(route)` loop below
      // holds it to the same proof — better-auth's own read is
      // `/organization/get-invitation`, a different path.
      'GET /api/v1/auth/organization/invitation-preview',
      // Direct sign-in's start door, on this pin's own terms: `auth-plugin.ts`
      // mounts it itself (a `rawApp.get` on the `${basePath}/sign-in/direct`
      // template, ahead of the catch-all, while the setting is on), and the
      // `live.has(route)` loop below holds it to the same proof — better-auth's
      // own starts are `/sign-in/social` and `/sign-in/sso`, POSTs.
      'GET /api/v1/auth/sign-in/direct',
      // [#31048] Both withdraws, on this pin's own terms: `auth-plugin.ts`
      // mounts each itself (a `rawApp.post` on the
      // `${basePath}/admin/authorized-clients/withdraw` and
      // `${basePath}/authorized-clients/withdraw` templates, ahead of the
      // catch-all), and the `live.has(route)` loop below holds them to the same
      // proof — better-auth's own withdraw is `/oauth2/delete-consent`, a
      // different path.
      // [#33181] Both pending-person doors, on this pin's own terms:
      // `auth-plugin.ts` mounts each itself (a `rawApp.post` on the
      // `${basePath}/admin/add-sso-user` and `${basePath}/admin/import-sso-users`
      // templates), and the `live.has(route)` loop below holds them to the same
      // proof — better-auth serves neither.
      'POST /api/v1/auth/admin/add-sso-user',
      'POST /api/v1/auth/admin/authorized-clients/withdraw',
      'POST /api/v1/auth/admin/import-sso-users',
      'POST /api/v1/auth/admin/import-users',
      // On this pin's own terms: `auth-plugin.ts` mounts it itself (a
      // `rawApp.post` on the `${basePath}/admin/list-platform-admins`
      // template, ahead of the catch-all), and the `live.has(route)` loop
      // below holds it to the same proof — better-auth serves no roster.
      'POST /api/v1/auth/admin/list-platform-admins',
      'POST /api/v1/auth/admin/oauth2/toggle-disabled',
      // The pending-person remove door, on the same terms as the two above:
      // `auth-plugin.ts` mounts it itself (a `rawApp.post` on the
      // `${basePath}/admin/remove-sso-user` template); better-auth serves none.
      'POST /api/v1/auth/admin/remove-sso-user',
      // [#41302] The roster-state read, on the same terms: `auth-plugin.ts`
      // mounts it itself (a `rawApp.post` on the
      // `${basePath}/admin/roster-states` template); better-auth serves none.
      'POST /api/v1/auth/admin/roster-states',
      // [#30958] On this pin's own terms: `auth-plugin.ts` mounts both itself
      // (`rawApp.post` on the `${basePath}/admin/scim/mint-credential` and
      // `${basePath}/admin/scim/revoke-credential` templates, ahead of the
      // catch-all), and the `live.has(route)` loop below holds them to the
      // same proof — stable `@better-auth/scim` serves no credential endpoint.
      // The identity-provider group mapping door (delete and set), on the
      // same terms: two `rawApp.post` templates `auth-plugin.ts` mounts beside
      // the credential door; the vendor serves no mapping endpoint.
      'POST /api/v1/auth/admin/scim/delete-group-mapping',
      'POST /api/v1/auth/admin/scim/mint-credential',
      'POST /api/v1/auth/admin/scim/revoke-credential',
      'POST /api/v1/auth/admin/scim/set-group-mapping',
      // [#16678] The thirteenth, added on this pin's own terms exactly as the
      // set-initial-password row below was: `auth-plugin.ts` mounts it itself
      // (a `rawApp.post` on the `${basePath}/admin/set-user-manager`
      // template, ahead of the catch-all), and the `live.has(route)` loop
      // below holds it to the same proof as the other twelve — better-auth
      // publishes no manager endpoint at all.
      'POST /api/v1/auth/admin/set-user-manager',
      // [#31666] The groups-claim show and edit of the SSO Providers form, on
      // this pin's own terms: `auth-plugin.ts` mounts both itself (a
      // `rawApp.post` on the `${basePath}/admin/sso/get-groups-claim` and
      // `${basePath}/admin/sso/set-groups-claim` templates, ahead of the
      // catch-all), and the `live.has(route)` loop below holds them to the same
      // proof — `@better-auth/sso` serves no groups-claim endpoint. The set row
      // sorts below, after request-domain-verification.
      // [#32086] The attribute-mapping show and edit of the SSO Providers form,
      // on the same terms as the groups-claim pair: `auth-plugin.ts` mounts
      // both itself (`${basePath}/admin/sso/get-attribute-mapping` and
      // `${basePath}/admin/sso/set-attribute-mapping`, ahead of the
      // catch-all), and `@better-auth/sso` serves no mapping endpoint. Each
      // sorts just above its groups-claim sibling.
      'POST /api/v1/auth/admin/sso/get-attribute-mapping',
      'POST /api/v1/auth/admin/sso/get-groups-claim',
      'POST /api/v1/auth/admin/sso/register',
      'POST /api/v1/auth/admin/sso/register-saml',
      'POST /api/v1/auth/admin/sso/request-domain-verification',
      'POST /api/v1/auth/admin/sso/set-attribute-mapping',
      'POST /api/v1/auth/admin/sso/set-groups-claim',
      // [#32085] The provider edit of the SSO Providers form, on this pin's
      // own terms: `auth-plugin.ts` mounts it itself (a `rawApp.post` on the
      // `${basePath}/admin/sso/update-provider` template, ahead of the
      // catch-all, a different path from the vendor's `/sso/update-provider`
      // it re-dispatches to), and the `live.has(route)` loop below holds it to
      // the same proof.
      'POST /api/v1/auth/admin/sso/update-provider',
      'POST /api/v1/auth/admin/sso/verify-domain',
      // [ADR-0166 D5] The administrator's unlink, on this pin's own terms:
      // `auth-plugin.ts` mounts it itself (a `rawApp.post` on the
      // `${basePath}/admin/unlink-account` template, ahead of the catch-all);
      // the vendor's `/unlink-account` is the person's own.
      'POST /api/v1/auth/admin/unlink-account',
      'POST /api/v1/auth/admin/unlock-user',
      'POST /api/v1/auth/authorized-clients/withdraw',
      // On this pin's own terms: `auth-plugin.ts` mounts it itself (a
      // `rawApp.post` on the `${basePath}/oauth-consent/request` template,
      // ahead of the catch-all), and the `live.has(route)` loop below holds it
      // to the same proof — better-auth's consent door is `/oauth2/consent`.
      'POST /api/v1/auth/oauth-consent/request',
      'POST /api/v1/auth/organization/add-member',
      // [ADR-0093 D1 amendment] The platform administrator's admit door, on
      // this pin's own terms: `auth-plugin.ts` mounts it itself (a
      // `rawApp.post` on the `${basePath}/organization/admit-invitation`
      // template, ahead of the catch-all), and better-auth publishes no such
      // path.
      'POST /api/v1/auth/organization/admit-invitation',
      // [ADR-0151 D1/D4/D6] The AI service account's registration, key mint
      // and lifecycle, on this pin's own terms: `auth-plugin.ts` mounts all
      // eight itself (a `rawApp.post` on each `${basePath}/service-account/…`
      // template, ahead of the catch-all), and the `live.has(route)` loop
      // below holds them to the same proof — better-auth serves no
      // service-account endpoint.
      'POST /api/v1/auth/service-account/create-key',
      'POST /api/v1/auth/service-account/register',
      'POST /api/v1/auth/service-account/restore-key',
      'POST /api/v1/auth/service-account/resume',
      'POST /api/v1/auth/service-account/retire',
      'POST /api/v1/auth/service-account/revoke-key',
      'POST /api/v1/auth/service-account/set-owner',
      'POST /api/v1/auth/service-account/suspend',
      'POST /api/v1/auth/set-initial-password',
      'POST /api/v1/auth/sys-oauth-application/register',
      // The fourteenth, on this pin's own terms: `auth-plugin.ts` mounts it
      // itself (a `rawApp.post` on the `${basePath}/sys-session/revoke`
      // template, ahead of the catch-all), and the `live.has(route)` loop
      // below holds it to the same proof — better-auth serves no by-id revoke.
      'POST /api/v1/auth/sys-session/revoke',
    ]);
    for (const route of own) {
      expect(live.has(route), `${route} should NOT come from better-auth`).toBe(false);
    }
  });

  it('gap and mismatch counts only shrink', () => {
    // The surface audited clean at #3656: every SDK-reachable auth route
    // resolves against the live better-auth table.
    expect(AUTH_ROUTE_LEDGER.filter((e) => e.disposition === 'gap').length).toBeLessThanOrEqual(0);
    expect(AUTH_ROUTE_LEDGER.filter((e) => e.disposition === 'mismatch').length).toBeLessThanOrEqual(0);
  });
});

// ───────────────────────────────────────────────────────────────────────────
/**
 * #7735 — the ledger's disposition for a capability-gated route must agree with
 * the SWITCH THE RUNTIME READS.
 *
 * This is the check whose absence was the whole defect. `change-email` and
 * `delete-user` are published by the catch-all unconditionally, so every guard
 * that asks "does better-auth serve this path" was green while one route
 * answered 400 `CHANGE_EMAIL_DISABLED` and the other 404 — mounted, ledgered as
 * live SDK surface, and dead. Path existence cannot see a feature switch.
 *
 * Both sides here are read independently: the left from `auth.options`, the
 * object better-auth's own handlers consult (`ctx.context.options.user
 * ?.changeEmail?.enabled`), the right from the ledger row. Deleting the config
 * in auth-manager.ts turns this red without touching the ledger, and re-booking
 * a `disabled` row as `sdk` turns it red without touching the config — a pin
 * that derived both sides from the ledger could do neither.
 */
describe('#7735 — capability switches ↔ ledger disposition', () => {
  /** The routes whose liveness is a better-auth `user.*` feature switch. */
  const CAPABILITY_GATED = [
    {
      route: 'POST /api/v1/auth/change-email',
      switchName: 'user.changeEmail.enabled',
      isOn: () => liveOptions?.user?.changeEmail?.enabled === true,
    },
    {
      route: 'POST /api/v1/auth/delete-user',
      switchName: 'user.deleteUser.enabled',
      isOn: () => liveOptions?.user?.deleteUser?.enabled === true,
    },
  ] as const;

  it.each(CAPABILITY_GATED)(
    'the row for $route matches the live $switchName',
    ({ route, switchName, isOn }) => {
      const row = AUTH_ROUTE_LEDGER.find((e) => e.route === route);
      expect(row, `${route} is missing from AUTH_ROUTE_LEDGER`).toBeDefined();

      const on = isOn();
      expect(
        row!.disposition,
        on
          ? `${switchName} is ON, so ${route} really is a live SDK surface and the ledger must book it as \`sdk\`.`
          : `${switchName} is OFF, so ${route} is refused at runtime. Booking it as \`sdk\` is the #7735 defect: `
            + 'either wire the capability, or leave the row `disabled` with the reason.',
      ).toBe(on ? 'sdk' : 'disabled');
    },
  );

  it('every `disabled` row names its refused capability, and the set is the reviewed one', () => {
    const disabled = AUTH_ROUTE_LEDGER.filter((e) => e.disposition === 'disabled');

    // Pinned, not counted: a second withheld capability is a product decision,
    // so it must arrive as a diff someone reads — the same reason
    // BETTER_AUTH_MOUNTED_SURFACE is checked for equality rather than growth.
    expect(
      disabled.map((e) => e.route).sort(),
      'the `disabled` set changed. A route may only sit here with a ruling behind it (#7735); '
        + 'wiring one up means moving it back to `sdk` in the same PR as the config.',
    ).toEqual(['POST /api/v1/auth/delete-user']);

    for (const row of disabled) {
      // `note` is what makes the state honest rather than merely quiet — the
      // hygiene test above requires one; this requires it to say something.
      expect(row.note ?? '', `${row.route} must say WHICH switch is off`).toMatch(/deleteUser|changeEmail/);
    }
  });
});
