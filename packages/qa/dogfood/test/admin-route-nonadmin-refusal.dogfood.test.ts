// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// C9 of `identity-auth.admin-lifecycle-operations` (#9482) — every `/admin/`
// route refuses a non-admin, over a population DERIVED from the running stack.
//
// ── Why the population is derived and not listed ─────────────────────────────
//
// The clause this file pins is "the gate holds both ways for EVERY admin
// operation". A test that hardcodes today's routes cannot pin that: it passes
// forever while route N+1 ships unguarded, which is the failure this repo has
// already paid for twice (a tripwire aimed at the wrong file, and one keyed off
// a single path spelling rather than the mechanics). So the route set is read
// off the LIVE stack, from the two places admin routes can actually come from:
//
//   HALF A — `honoApp.routes`, the ObjectStack raw mounts. `auth-plugin.ts`
//     registers these directly on the Hono app AHEAD of better-auth's catch-all
//     (`rawApp.all(`${basePath}/*`)`), so they shadow the vendor's handler and
//     may or may not also appear in `auth.api` — `ban-user` / `unban-user`
//     (#9652) shadow a vendor route of the same name and so appear in BOTH
//     halves, which the union deduplicates. Measured here: 11 routes.
//
//   HALF B — `auth.api`, the better-auth endpoint table. The catch-all publishes
//     whatever the vendor registers, so there are no per-route registration
//     calls to capture; every endpoint object carries `.path` and
//     `.options.method`, which is why `auth-route-ledger.conformance.test.ts`
//     uses the same seam. Measured here: 24 routes.
//
// Union: 31 routes at the configuration this file boots (11 + 9 + 2 + 9). Both halves are
// asserted non-empty, and the union is cross-checked against a small ANCHOR set,
// so a derivation that silently returns nothing cannot make the sweep vacuous.
//
// ⛔ The item's own C9 text names SIX routes (ban-user, list-users, create-user,
// set-role, remove-user, revoke-user-sessions). That enumeration is a fifth of
// the real surface. It is left alone here — correcting checklist prose is not
// this file's job — but the re-scoped `automated.ref` records the measured count
// so the next runner does not tick 31 routes off a 6-route reading.
//
// ── A new route fails until it is CLASSIFIED, not merely until it is guarded ──
//
// `EXPECTED` is checked against the derived set in BOTH directions: a route the
// stack serves with no entry fails, and an entry the stack no longer serves
// fails as stale. That is the mechanism that puts route N+1 in scope
// automatically — it cannot be added without someone writing down what its
// non-admin answer is supposed to be.
//
// ── The payloads are load-bearing, and this is the file's sharpest edge ───────
//
// MEASURED: better-auth validates the request body BEFORE it reaches the admin
// check, and so do the ObjectStack `/admin/unlock-user` and
// `/admin/oauth2/toggle-disabled` mounts (their handlers read and shape-check
// `body` before calling `getSession`; the `/admin/sso/*` bridges gate FIRST
// since #9653, but their payloads stay valid so the admin-side probe reaches
// the semantic answer). Fire an EMPTY body at
// `/admin/ban-user` and a plain member receives:
//
//     400 {"message":"[body.userId] Invalid input: …","code":"VALIDATION_ERROR"}
//
// — byte-identical to what the platform admin receives. A route-walk built on
// empty bodies therefore asserts NOTHING about authorization while looking
// exactly like a passing security sweep: every response is non-2xx, every
// assertion green, and the gate is never consulted. So every route below is
// fired with a payload valid enough to reach the authorization check, and the
// refusal assertions carry the `code` as well as the status.
//
// ── Both sides, and the one place this file cannot have them ─────────────────
//
// A refusal-only suite stays green if a route starts refusing EVERYONE, so each
// bucket that can carry an allowed side does:
//
//   `objectstack-gate` (11 routes) — the full contrast. A plain member is refused
//     403 PERMISSION_DENIED, an anonymous caller 401 UNAUTHENTICATED, and the
//     platform admin is NOT refused: the same request reaches the handler and
//     comes back 2xx (unlock-user) or a SEMANTIC error (404 RESOURCE_NOT_FOUND
//     for a missing OAuth client; the capability errors on the `/admin/sso/*`
//     bridges while SSO is off). That is what proves the member's 403 is a
//     gate verdict and not a payload the server rejects for everyone.
//
//   `shaded-vendor-gate` (1 route: `remove-user`) — the two halves belong to
//     DIFFERENT layers, which is why it is neither of its neighbours. Commit 6dd3e6968
//     gave the route the raw-mount shading `ban-user` already had, so an
//     ObjectStack gate answers the refusal (member 403 PERMISSION_DENIED, anon
//     401 UNAUTHENTICATED) — but the mount DELEGATES rather than
//     re-implementing, so admission is still better-auth's `adminMiddleware` on
//     the legacy `role` scalar and a platform admin is still refused
//     `403 YOU_ARE_NOT_ALLOWED_TO_DELETE_USERS` (#9969, closed `not_planned`:
//     consumer-less vendor routes are not re-implemented).
//
//     The both-sides contrast is therefore not a 2xx but a DIFFERENCE: the
//     member and the admin hear two different refusals, which is what proves
//     the member's 403 is an authorization verdict and not a blanket refusal.
//     The bucket also carries commit 6dd3e6968's negative — a member must never again
//     see the break-glass guard's `409 LAST_LOCAL_CREDENTIAL`, which before the
//     shading was answered ahead of every authorization layer and VARIED WITH
//     THE TARGET, disclosing per-record state to a caller entitled to none.
//
//   `better-auth-gate` (8 routes) — refusal side only, DELIBERATELY. The
//     ANONYMOUS half is now the full ADR-0112 pin, identical to the bucket
//     above — `401` and `code: 'UNAUTHENTICATED'`. It was `[401, 403].includes(
//     status)` until #10349, because the vendor's `adminMiddleware` answered an
//     anonymous caller with a bodyless 401 and there was no code to assert;
//     `AuthManager.handleRequest` now envelopes that refusal at the one seam
//     every vendor route passes through, so the asymmetry this file used to
//     DOCUMENT is closed and this bucket pins the closure.
//
//     The signed-in-non-admin half stays the vendor's own vocabulary. On this
//     stack the platform admin is refused these routes too, with the same
//     `YOU_ARE_NOT_ALLOWED_TO_*` code as the member. That is not a harness
//     artifact: better-auth's admin plugin authorizes on the legacy
//     `user.role === 'admin'` scalar (constructed at `auth-manager.ts` with
//     `schema` only, so the vendor default `adminRoles: ['admin']` applies),
//     while ADR-0068 D2 deliberately STOPPED synthesizing that scalar —
//     `auth-manager.ts` says so in as many words, and contributes
//     `platform_admin` to `positions[]` instead. Measured on the seeded dev
//     admin: `sys_user.role` is `'user'` and `positions` is
//     `['user','platform_admin']`. It is also why `create-user` and
//     `set-user-password` exist as ObjectStack mounts at all —
//     `admin-user-endpoints.ts` states the reason: the stock endpoint's
//     adminMiddleware "would 403 a platform admin whose legacy `role` scalar was
//     never synthesized".
//
//     The refusal half is still a real security assertion and is pinned. The
//     ALLOWED half is not asserted here, in either direction: pinning today's
//     admin-is-also-refused behaviour would turn the fix red, and pinning the
//     fixed behaviour would be red today. #9482's report carries the finding.
//
//     #9652 measured the vendor's option surface at the installed 1.7.1 and
//     found nothing that can express ObjectStack's predicate — `adminUserIds`
//     is frozen at plugin construction, `adminRoles` matches only the
//     persisted scalar, and `adminMiddleware` re-reads the session from the DB
//     (`getAuthoritativeSessionFromCtx` nulls `ctx.context.session` first), so
//     a session-scoped synthesis is discarded before the check runs. It moved
//     the two routes `sys_user` actions call — `ban-user` / `unban-user` —
//     onto ObjectStack mounts, where the allowed side IS pinned above. The
//     eight below — and `remove-user`, one bucket up — still answer the
//     platform admin with the vendor's own `YOU_ARE_NOT_ALLOWED_*`; that is a
//     known, filed state (#9969, closed `not_planned`), not drift.
//
//   `self-scoped` (2 routes) — `has-permission` and `stop-impersonating` answer
//     a non-admin without a refusal BY DESIGN, and the invariant is asserted in
//     the shape that actually holds: they must not leak a privileged result.
//     `has-permission` answers 200 with `success:false` (a permission QUERY, and
//     the answer is "no"); `stop-impersonating` answers 400 "You are not
//     impersonating anyone" (it ends the CALLER's own impersonation, so it is
//     self-scoped, not an admin operation). Asserting a 403 on these would be
//     asserting a bug.
//
//   (`capability-disabled` — RETIRED by #9653.) The four `/admin/sso/*` bridges
//     used to carry no ObjectStack-side gate, so with SSO off every caller got
//     the identical capability error and authorization was not observable here;
//     this bucket held a member-vs-admin-must-match tripwire for exactly that.
//     #9653 put the inline ADR-0068 platform-admin gate in front of all four
//     (before the bridge delegates into better-auth), which is the transition
//     the tripwire existed to force: the routes now live in `objectstack-gate`,
//     where anon 401 / member 403 / admin-not-refused IS asserted. The member's
//     refusal no longer depends on the capability at all — the gate answers
//     first — and the SSO-ENABLED member-refusal assertion lives in
//     `plugin-auth/src/admin-sso-bridge-gate.test.ts`, beside the measured
//     vendor posture that makes the gate load-bearing.
//
//   `not-mounted` (9 routes) — better-auth publishes the `/admin/oauth2/*`
//     resource and client endpoints from the oidcProvider plugin, which this
//     boot does not enable, so they answer 404 to everyone. A 404 discloses
//     nothing, and the universal invariant below still covers them: no
//     non-admin gets a 2xx.
//
// ── The universal invariant ─────────────────────────────────────────────────
//
// Independent of bucket, and asserted over the WHOLE derived set: neither an
// anonymous caller nor a plain member ever receives a 2xx from any `/admin/`
// route, with the single classified exception of `has-permission`, whose 200
// body is checked to be the negative answer. That is the assertion a newly
// added, silently unguarded route trips.
//
// @proof: admin-route-nonadmin-refusal

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const SYS = { isSystem: true };
const AUTH_BASE = '/api/v1/auth';

/** How a non-admin must be answered by one derived route. */
type Bucket =
  | 'objectstack-gate'
  | 'shaded-vendor-gate'
  | 'better-auth-gate'
  | 'self-scoped'
  | 'not-mounted';

interface RouteExpectation {
  bucket: Bucket;
  /** Body valid enough to reach the AUTHORIZATION check. */
  body?: Record<string, unknown>;
  /** Query string for GET routes, for the same reason. */
  query?: string;
  /** Why this route is in its bucket, when that is not obvious. */
  note?: string;
}

/**
 * Anchors — a derivation that returns an empty or truncated table cannot make
 * this suite pass. Deliberately the six routes the item's C9 names, so the
 * clause's own surface is provably inside the swept set.
 */
const ANCHORS = [
  'POST /api/v1/auth/admin/ban-user',
  'GET /api/v1/auth/admin/list-users',
  'POST /api/v1/auth/admin/create-user',
  'POST /api/v1/auth/admin/set-role',
  'POST /api/v1/auth/admin/remove-user',
  'POST /api/v1/auth/admin/revoke-user-sessions',
] as const;

/**
 * Every `/admin/` route this stack serves, and what a non-admin must get from
 * it. Checked for EXACT agreement with the derived set in both directions — a
 * new route with no entry here fails the suite by name.
 */
function expectationsFor(targetUserId: string): Record<string, RouteExpectation> {
  return {
    // ── ObjectStack raw mounts (ADR-0068 platform-admin gate) ──────────────
    'POST /api/v1/auth/admin/create-user': {
      bucket: 'objectstack-gate',
      body: { email: 'refusal.probe.created@example.com', name: 'Refusal Probe', password: 'Explicit-Pass-123' },
    },
    'POST /api/v1/auth/admin/set-user-password': {
      bucket: 'objectstack-gate',
      body: { userId: targetUserId, newPassword: 'Rotated-By-Probe-456' },
    },
    'POST /api/v1/auth/admin/import-users': {
      bucket: 'objectstack-gate',
      body: { format: 'json', rows: [{ email: 'refusal.probe.imported@example.com', name: 'Imported Probe' }] },
    },
    'POST /api/v1/auth/admin/unlock-user': {
      bucket: 'objectstack-gate',
      body: { userId: targetUserId },
    },
    'POST /api/v1/auth/admin/oauth2/toggle-disabled': {
      bucket: 'objectstack-gate',
      body: { client_id: 'refusal-probe-client', disabled: true },
      note: 'admin passes the gate and lands on RESOURCE_NOT_FOUND for the unknown client',
    },
    // ── #16678 — the admin write surface for `sys_user.manager_id` ──────────
    //
    // MEASURED against the running stack rather than assumed, because this
    // file's sharpest edge cuts the OTHER way here and that difference is what
    // makes the entry trustworthy. `unlock-user` and `oauth2/toggle-disabled`
    // read and shape-check `body` BEFORE calling `getSession`; this mount runs
    // `gateAdmin(c)` as its first statement and only then imports and calls the
    // handler, so authorization is answered ahead of every body read. Fired
    // three ways at the live stack:
    //
    //   EMPTY body            anon 401 UNAUTHENTICATED
    //                         member 403 PERMISSION_DENIED
    //                         admin 400 INVALID_REQUEST "userId is required"
    //   { userId, null }      anon 401 UNAUTHENTICATED
    //                         member 403 PERMISSION_DENIED
    //                         admin 200 {"success":true,...,"managerId":null}
    //
    // ⇒ the member's 403 is a gate verdict on ANY body here, and the admin is
    // not turned away: the full `objectstack-gate` contrast.
    //
    // The payload CLEARS rather than sets, for two reasons. The clear is
    // idempotent, so the sweep leaves `manager_id` exactly as it found it
    // (measured null on the freshly signed-up target); and it still reaches a
    // 2xx, so the allowed side is a real reading rather than a semantic error.
    // ⛔ Not a self-assignment body: the admin would get 400 INVALID_FIELD —
    // still not a gate refusal, but a weaker reading and a worse example.
    'POST /api/v1/auth/admin/set-user-manager': {
      bucket: 'objectstack-gate',
      body: { userId: targetUserId, managerId: null },
      note: 'the gate runs ahead of any body read, so the member 403 holds even on an empty body; the admin gets 200 from the idempotent clear',
    },
    // ── #33181 — add pending, SSO-only people (cloud-managed environments) ──
    // ObjectStack raw mounts whose FIRST statement is the ADR-0068 gate. This
    // stack is not cloud-managed, so the admin passes the gate and lands on
    // `409 RESOURCE_CONFLICT` (the doors answer only on a managed
    // environment): a semantic answer, not a gate verdict.
    'POST /api/v1/auth/admin/add-sso-user': {
      bucket: 'objectstack-gate',
      body: { email: 'refusal.probe.pending@example.com', name: 'Pending Probe' },
      note: 'the gate runs first; off a managed environment the admin gets 409 RESOURCE_CONFLICT and no one is added',
    },
    'POST /api/v1/auth/admin/import-sso-users': {
      bucket: 'objectstack-gate',
      body: { rows: [{ email: 'refusal.probe.pending.import@example.com', name: 'Pending Import Probe' }] },
      note: 'the gate runs first; off a managed environment the admin gets 409 RESOURCE_CONFLICT and no one is imported',
    },
    // The pending-person remove door: the same gate first, the same 409 off a
    // managed environment. The probe names a person who is not pending, so a
    // managed boot would refuse it 409 too and remove no one.
    'POST /api/v1/auth/admin/remove-sso-user': {
      bucket: 'objectstack-gate',
      body: { userId: targetUserId },
      note: 'the gate runs first; off a managed environment the admin gets 409 RESOURCE_CONFLICT and no one is removed',
    },
    // ── ADR-0166 D5 — an administrator removes another person's binding ────
    // An ObjectStack raw mount whose FIRST statement is the ADR-0068 gate,
    // then the `{ userId, accountId }` body. The probe names a binding the
    // target does not hold, so the admin reaches the handler and gets 404
    // RESOURCE_NOT_FOUND and nothing moves; the unlink's effect is pinned in
    // plugin-auth's `admin-unlink-account.real-store.test.ts`.
    'POST /api/v1/auth/admin/unlink-account': {
      bucket: 'objectstack-gate',
      body: { userId: targetUserId, accountId: 'refusal-probe-account' },
      note: 'the gate runs first; the admin gets 404 RESOURCE_NOT_FOUND for a binding the target does not hold, and nothing is removed',
    },
    // ── #41302 — the roster states the host reports (a read) ───────────────
    // An ObjectStack raw mount whose FIRST statement is the ADR-0068 gate,
    // then the closed `{ userIds }` body. Off a managed environment no host is
    // asked and the admin gets 200 with `{ states: {} }`.
    'POST /api/v1/auth/admin/roster-states': {
      bucket: 'objectstack-gate',
      body: { userIds: [targetUserId] },
      note: 'a read: the gate runs first; off a managed environment no host is asked and the admin gets 200 with no states',
    },
    // ── ADR-0095 D3 — the platform-admin roster (a read; no body is read) ───
    'POST /api/v1/auth/admin/list-platform-admins': {
      bucket: 'objectstack-gate',
      body: {},
      note: 'a read: the gate runs first, then the handler confirms the caller\'s own standing; the admin gets 200 with the roster',
    },
    // ── #30398 — the address the Allowed IP ranges save check judges (a read) ──
    'GET /api/v1/auth/admin/client-address': {
      bucket: 'objectstack-gate',
      note: 'a read: the gate runs first and the handler reads no body and no query parameter; the admin gets 200 { clientAddress, trustProxy }',
    },
    // ── #30918 — another person's authorized AI assistants (a read) ─────────
    'GET /api/v1/auth/admin/authorized-clients': {
      bucket: 'objectstack-gate',
      query: `?userId=${targetUserId}`,
      note: 'a read: the gate runs before the query is read, so anon and member are refused whoever userId names; the admin gets 200 { clients, truncated } for the target',
    },
    // ── #31048 — withdraw one of another person's authorized AI assistants ──
    'POST /api/v1/auth/admin/authorized-clients/withdraw': {
      bucket: 'objectstack-gate',
      body: { userId: targetUserId, id: 'refusal-probe-consent' },
      note: 'the gate runs ahead of any body read, so anon and member are refused whoever the body names; the admin passes it and lands on 404 RESOURCE_NOT_FOUND for the consent the target does not hold',
    },
    // ── #30958 — the SCIM connection-credential door (mint + revoke) ────────
    //
    // Both mounts run `gateAdmin(c)` as their first statement, ahead of any body
    // read, so anon 401 / member 403 hold on any body. The admin side on these
    // payloads: SCIM is on in this boot (OS_SCIM_ENABLED, beforeAll), so the
    // mint answers 200 with a fresh credential for a probe connection nothing
    // provisions through (the sweep's own stack, discarded at teardown), and
    // the revoke lands on 404 RESOURCE_NOT_FOUND for the unknown credential.
    'POST /api/v1/auth/admin/scim/mint-credential': {
      bucket: 'objectstack-gate',
      body: { connectionId: 'refusal-probe-scim' },
      note: 'the gate runs ahead of any body read; the admin gets 200 and a credential for the probe connection, since SCIM is on in this boot',
    },
    'POST /api/v1/auth/admin/scim/revoke-credential': {
      bucket: 'objectstack-gate',
      body: { credentialId: 'refusal-probe-credential' },
      note: 'the gate runs ahead of any body read; the admin passes it and lands on 404 RESOURCE_NOT_FOUND for the unknown credential',
    },
    // The identity-provider group mapping door beside it: the same gate first.
    // The save names a connection with no credential and the delete a mapping
    // that does not exist, so nothing moves for the admin either.
    'POST /api/v1/auth/admin/scim/set-group-mapping': {
      bucket: 'objectstack-gate',
      body: { connectionId: 'refusal-probe-unminted', groupExternalId: 'refusal-probe-group', permissionSet: 'refusal_probe_set' },
      note: 'the gate runs ahead of any body read; the admin passes it and lands on 400 VALIDATION_FAILED on connectionId, since the probe connection has no credential',
    },
    'POST /api/v1/auth/admin/scim/delete-group-mapping': {
      bucket: 'objectstack-gate',
      body: { mappingId: 'refusal-probe-mapping' },
      note: 'the gate runs ahead of any body read; the admin passes it and lands on 404 RESOURCE_NOT_FOUND for the unknown mapping',
    },
    // ── #9653: the /admin/sso/* bridges, gated ahead of their delegation ────
    //
    // The ADR-0068 gate runs BEFORE the bridge re-dispatches into better-auth,
    // so anon/member get the gate's 401/403 whether or not SSO is enabled. The
    // platform admin passes the gate and lands on the capability answer (SSO
    // is off in this boot) — a semantic error, exactly like toggle-disabled's
    // RESOURCE_NOT_FOUND, and NOT a [401,403] gate refusal.
    'POST /api/v1/auth/admin/sso/register': {
      bucket: 'objectstack-gate',
      body: {
        providerId: 'refusal-probe-oidc',
        issuer: 'https://issuer.example',
        domain: 'refusal-probe.example',
        clientId: 'probe-client',
        clientSecret: 'probe-secret',
      },
      note: 'admin passes the gate and lands on 404 SSO_REGISTER_FAILED while SSO is off',
    },
    'POST /api/v1/auth/admin/sso/register-saml': {
      bucket: 'objectstack-gate',
      body: {
        providerId: 'refusal-probe-saml',
        issuer: 'https://saml-issuer.example',
        domain: 'refusal-probe-saml.example',
        entryPoint: 'https://saml-issuer.example/sso',
        cert: 'PROBE-CERT',
      },
      note: 'admin passes the gate and lands on 404 SAML_REGISTER_FAILED while SSO is off',
    },
    'POST /api/v1/auth/admin/sso/request-domain-verification': {
      bucket: 'objectstack-gate',
      body: { providerId: 'refusal-probe-oidc' },
      note: 'admin passes the gate and lands on 400 DOMAIN_VERIFICATION_DISABLED while SSO is off',
    },
    'POST /api/v1/auth/admin/sso/verify-domain': {
      bucket: 'objectstack-gate',
      body: { providerId: 'refusal-probe-oidc' },
      note: 'admin passes the gate and lands on 400 DOMAIN_VERIFICATION_DISABLED while SSO is off (#10859 — it answered 404 DOMAIN_VERIFICATION_FAILED before, out of step with the sibling above)',
    },
    // #31666 — the SSO Providers form's groups claim, show and set: the same
    // gate first, ahead of any body read. Neither delegates before reading the
    // stored provider, so the admin lands on the unknown probe provider.
    'POST /api/v1/auth/admin/sso/get-groups-claim': {
      bucket: 'objectstack-gate',
      body: { providerId: 'refusal-probe-groups-claim' },
      note: 'admin passes the gate and lands on 404 RESOURCE_NOT_FOUND for the unknown provider',
    },
    'POST /api/v1/auth/admin/sso/set-groups-claim': {
      bucket: 'objectstack-gate',
      body: { providerId: 'refusal-probe-groups-claim', groupsClaim: 'groups' },
      note: 'admin passes the gate and lands on 404 RESOURCE_NOT_FOUND for the unknown provider; nothing is written',
    },
    // #42821 — the edit dialog's own read of that claim.
    'GET /api/v1/auth/admin/sso/groups-claim': {
      bucket: 'objectstack-gate',
      query: '?providerId=refusal-probe-groups-claim',
      note: 'a read: the gate runs before the query is read; the admin lands on 404 RESOURCE_NOT_FOUND for the unknown provider',
    },
    // #32085 — the SSO Providers edit door and the delete preview: the same
    // gate first, ahead of any body or query read. Neither delegates before
    // reading the stored provider, so the admin lands on the unknown probe.
    'POST /api/v1/auth/admin/sso/update-provider': {
      bucket: 'objectstack-gate',
      body: { providerId: 'refusal-probe-edit', clientSecret: 'probe-secret' },
      note: 'admin passes the gate and lands on 404 RESOURCE_NOT_FOUND for the unknown provider; nothing is written',
    },
    'GET /api/v1/auth/admin/sso/delete-impact': {
      bucket: 'objectstack-gate',
      query: '?providerId=refusal-probe-edit',
      note: 'a read: the gate runs before the query is read; the admin lands on 404 RESOURCE_NOT_FOUND for the unknown provider',
    },
    // #32086 — the SSO Providers form's attribute mapping, show and set: the
    // same gate first, ahead of any body read, and the same unknown probe
    // provider for the admin.
    'POST /api/v1/auth/admin/sso/get-attribute-mapping': {
      bucket: 'objectstack-gate',
      body: { providerId: 'refusal-probe-attribute-mapping' },
      note: 'admin passes the gate and lands on 404 RESOURCE_NOT_FOUND for the unknown provider',
    },
    'POST /api/v1/auth/admin/sso/set-attribute-mapping': {
      bucket: 'objectstack-gate',
      body: { providerId: 'refusal-probe-attribute-mapping', name: 'displayName' },
      note: 'admin passes the gate and lands on 404 RESOURCE_NOT_FOUND for the unknown provider; nothing is written',
    },

    // ── #9652: ban / unban moved from the vendor to an ObjectStack mount ────
    //
    // These two carried the `better-auth-gate` bucket — refusal side only,
    // because the platform admin was refused too and pinning EITHER side would
    // have been wrong. #9652 mounts them as ObjectStack raw routes with the
    // ADR-0068 gate, so the allowed side now exists and IS pinned: this is the
    // assertion that goes red if the gate ever stops admitting a platform
    // admin whose `sys_user.role` is `'user'` — the identity a real deployment
    // produces and the one the vendor plugin refuses.
    //
    // ORDER MATTERS and is load-bearing: the bucket loop walks its routes
    // sorted, so `ban-user` fires before `unban-user` and the admin-side probe
    // leaves the target unbanned again. The target holds a local credential
    // and is not the only holder (the seeded admin and the probe member hold
    // one each), so the break-glass guard permits the ban.
    'POST /api/v1/auth/admin/ban-user': {
      bucket: 'objectstack-gate',
      body: { userId: targetUserId, banReason: 'probe' },
    },
    'POST /api/v1/auth/admin/unban-user': {
      bucket: 'objectstack-gate',
      body: { userId: targetUserId },
    },

    // ── Commit 6dd3e6968 — shaded for ORDERING, still admitted by the vendor ─
    //
    // The only member of its bucket, and the bucket exists because this route
    // genuinely has a third shape rather than because the other two did not
    // fit. Its raw mount runs `gateAdmin` and then RE-DISPATCHES into
    // better-auth instead of re-implementing removal, so the two halves are
    // owned by different layers:
    //
    //   refusal   → ObjectStack's gate (403 PERMISSION_DENIED), because the
    //               mount answers first. That is commit 6dd3e6968's whole point: the
    //               break-glass `hooks.before` guard used to answer an
    //               authenticated non-admin BEFORE any authorization ran, and
    //               its 409 differed per target — a per-record disclosure.
    //   admission → still better-auth's `adminMiddleware` on the legacy `role`
    //               scalar, so a platform admin is still refused
    //               403 YOU_ARE_NOT_ALLOWED_TO_DELETE_USERS. #9969 closed
    //               `not_planned`: consumer-less vendor routes are not
    //               re-implemented, and that refusal is intended.
    //
    // ⛔ Do not "simplify" this into either neighbouring bucket. In
    // `objectstack-gate` the admin-is-not-refused assertion would be red (the
    // vendor still refuses); in `better-auth-gate` the member's code assertion
    // would be red (`PERMISSION_DENIED` is not `YOU_ARE_NOT_ALLOWED_*`).
    // Forcing either one would mean weakening a live security assertion.
    'POST /api/v1/auth/admin/remove-user': {
      bucket: 'shaded-vendor-gate',
      body: { userId: targetUserId },
      note: '#11477 — ObjectStack gate answers the refusal, better-auth still owns admission (#9969)',
    },

    // ── better-auth admin plugin (legacy `role` scalar gate) ────────────────
    //
    // Still refusal-side only, and still for the reason in the header: the
    // platform admin is refused these too. #9652 fixed the two routes above
    // (the ones `sys_user` actions call and whose handlers are faithfully
    // re-implementable); the rest stay on the vendor's gate pending the
    // maintainer's call on the remaining surface.
    'POST /api/v1/auth/admin/set-role': { bucket: 'better-auth-gate', body: { userId: targetUserId, role: 'admin' } },
    'POST /api/v1/auth/admin/impersonate-user': { bucket: 'better-auth-gate', body: { userId: targetUserId } },
    'POST /api/v1/auth/admin/revoke-user-sessions': { bucket: 'better-auth-gate', body: { userId: targetUserId } },
    'POST /api/v1/auth/admin/revoke-user-session': { bucket: 'better-auth-gate', body: { sessionToken: 'probe-session-token' } },
    'POST /api/v1/auth/admin/list-user-sessions': { bucket: 'better-auth-gate', body: { userId: targetUserId } },
    'POST /api/v1/auth/admin/update-user': { bucket: 'better-auth-gate', body: { userId: targetUserId, data: { name: 'Renamed By Probe' } } },
    'GET /api/v1/auth/admin/list-users': { bucket: 'better-auth-gate', query: '?limit=1' },
    'GET /api/v1/auth/admin/get-user': { bucket: 'better-auth-gate', query: `?id=${targetUserId}` },

    // ── answered without a refusal, by design ──────────────────────────────
    'POST /api/v1/auth/admin/has-permission': {
      bucket: 'self-scoped',
      body: { permissions: { user: ['list'] } },
      note: 'a permission QUERY — 200 with success:false is the negative answer, not a leak',
    },
    'POST /api/v1/auth/admin/stop-impersonating': {
      bucket: 'self-scoped',
      body: {},
      note: 'ends the CALLING session\'s own impersonation; a non-impersonating member gets 400',
    },

    // ── published by the catch-all, not mounted at this configuration ───────
    'GET /api/v1/auth/admin/oauth2/resources': { bucket: 'not-mounted' },
    'POST /api/v1/auth/admin/oauth2/resources': { bucket: 'not-mounted' },
    'GET /api/v1/auth/admin/oauth2/resources/:identifier': { bucket: 'not-mounted' },
    'PATCH /api/v1/auth/admin/oauth2/resources/:identifier': { bucket: 'not-mounted' },
    'DELETE /api/v1/auth/admin/oauth2/resources/:identifier': { bucket: 'not-mounted' },
    'POST /api/v1/auth/admin/oauth2/resources/:identifier/clients/:client_id': { bucket: 'not-mounted' },
    'DELETE /api/v1/auth/admin/oauth2/resources/:identifier/clients/:client_id': { bucket: 'not-mounted' },
    'POST /api/v1/auth/admin/oauth2/create-client': { bucket: 'not-mounted' },
    'PATCH /api/v1/auth/admin/oauth2/update-client': { bucket: 'not-mounted' },
  };
}

/** `VERB /wire/path` for every `/admin/` route the RUNNING stack serves. */
async function deriveAdminRoutes(stack: VerifyStack): Promise<{
  half: { objectstack: string[]; betterAuth: string[] };
  all: string[];
}> {
  // HALF A — raw Hono mounts registered ahead of the catch-all.
  const http = await stack.kernel.getServiceAsync<{ getRawApp(): { routes?: Array<{ method?: string; path?: string }> } }>(
    'http-server',
  );
  const honoRoutes = http.getRawApp().routes ?? [];
  const objectstack = [
    ...new Set(
      honoRoutes
        .filter((r) => typeof r?.path === 'string' && r.path.includes('/auth/admin/'))
        .map((r) => `${String(r.method).toUpperCase()} ${r.path}`),
    ),
  ];

  // HALF B — better-auth's own endpoint table, the seam the route ledger uses.
  const authManager = await stack.kernel.getServiceAsync<{
    getAuthInstance(): Promise<{ api?: Record<string, { path?: string; options?: { method?: string | string[] } }> }>;
  }>('auth');
  const auth = await authManager.getAuthInstance();
  const betterAuth = new Set<string>();
  for (const endpoint of Object.values(auth?.api ?? {})) {
    if (typeof endpoint?.path !== 'string' || !endpoint.path.startsWith('/admin/')) continue;
    const method = endpoint.options?.method;
    for (const verb of Array.isArray(method) ? method : [method ?? 'POST']) {
      betterAuth.add(`${String(verb).toUpperCase()} ${AUTH_BASE}${endpoint.path}`);
    }
  }

  return {
    half: { objectstack, betterAuth: [...betterAuth] },
    all: [...new Set([...objectstack, ...betterAuth])].sort(),
  };
}

/** Concrete request path for a derived route (path params filled with a miss). */
const wireOf = (route: string, query = ''): string =>
  route.split(' ')[1].replace(/:[A-Za-z_]+/g, 'nonexistent-probe-id').replace('/api/v1', '') + query;

interface Answer {
  status: number;
  code: string | undefined;
  body: string;
}

describe('#9482 C9: every derived /admin/ route refuses a non-admin', () => {
  let stack: VerifyStack;
  let adminToken: string;
  let memberToken: string;
  let targetUserId: string;
  let derived: Awaited<ReturnType<typeof deriveAdminRoutes>>;
  let expectations: Record<string, RouteExpectation>;
  let priorScim: string | undefined;

  beforeAll(async () => {
    // The `/admin/` surface 501s unless better-auth's admin plugin is on, and
    // `bootStack` exposes no auth-plugin override. `OS_SCIM_ENABLED` is the one
    // env knob that reaches it — `AuthManager.buildPluginList` resolves
    // `admin: pluginConfig.admin ?? scimEffective` (ADR-0134, SCIM forces admin
    // on), the same derivation `admin-identity-audit-trail.dogfood.test.ts`
    // uses. Read when the auth manager is constructed, so it must precede boot.
    priorScim = process.env.OS_SCIM_ENABLED;
    process.env.OS_SCIM_ENABLED = 'true';
    stack = await bootShowcase();
    adminToken = await stack.signIn(); // seeded dev admin (platform admin)
    memberToken = await stack.signUp('refusal.probe.member@example.com', 'Member-Pass-123');

    // A disposable target the payloads can name. Authored at runtime — the
    // stock showcase seeds no second loginable member (#9308), and inventing
    // one in committed metadata would change what the stock app means.
    await stack.signUp('refusal.probe.target@example.com', 'Target-Pass-123');
    const ql = await stack.kernel.getServiceAsync<{
      find(o: string, q: unknown, c: unknown): Promise<Array<Record<string, unknown>>>;
    }>('objectql');
    const [target] = await ql.find(
      'sys_user',
      { where: { email: 'refusal.probe.target@example.com' }, limit: 1 },
      { context: SYS },
    );
    targetUserId = String(target.id);

    derived = await deriveAdminRoutes(stack);
    expectations = expectationsFor(targetUserId);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (priorScim === undefined) delete process.env.OS_SCIM_ENABLED;
    else process.env.OS_SCIM_ENABLED = priorScim;
  });

  /** Fire one derived route as `token` (or anonymously when undefined). */
  async function fire(route: string, token: string | undefined): Promise<Answer> {
    const [verb] = route.split(' ');
    const spec = expectations[route];
    const path = wireOf(route, spec?.query ?? '');
    const res = token
      ? await stack.apiAs(token, verb, path, spec?.body)
      : await stack.api(path, {
          method: verb,
          headers: { 'Content-Type': 'application/json' },
          ...(spec?.body ? { body: JSON.stringify(spec.body) } : {}),
        });
    const body = await res.text();
    let code: string | undefined;
    try {
      const parsed = JSON.parse(body);
      // Two envelopes meet on this surface: ObjectStack's ADR-0112
      // `{success,error:{code}}` and better-auth's flat `{message,code}`.
      code = parsed?.error?.code ?? parsed?.code;
    } catch {
      code = undefined;
    }
    return { status: res.status, code, body: body.slice(0, 300) };
  }

  // ── Guard the guard ────────────────────────────────────────────────────

  it('the derivation reads a real route table from both halves', () => {
    expect(
      derived.half.objectstack.length,
      'no ObjectStack raw /admin/ mounts found — honoApp.routes did not resolve, and every ' +
        'assertion over the derived set would be vacuous',
    ).toBeGreaterThan(0);
    expect(
      derived.half.betterAuth.length,
      'no better-auth /admin/ endpoints found — auth.api did not resolve (a construction ' +
        'failure or a mocked module), and the sweep would assert nothing',
    ).toBeGreaterThan(0);
    // A floor, not an equality: this must not need editing when the vendor adds
    // an endpoint. The EXACT set is pinned by the coverage test below.
    expect(derived.all.length, 'the derived /admin/ surface collapsed').toBeGreaterThanOrEqual(20);

    const missingAnchors = ANCHORS.filter((a) => !derived.all.includes(a));
    expect(
      missingAnchors,
      `routes the checklist item names by hand are absent from the derived set — either the ` +
        `derivation broke or these were renamed:\n${missingAnchors.join('\n')}`,
    ).toEqual([]);
  });

  it('every derived route is classified, and every classification is still served', () => {
    const classified = new Set(Object.keys(expectations));
    const unclassified = derived.all.filter((r) => !classified.has(r)).sort();
    const stale = [...classified].filter((r) => !derived.all.includes(r)).sort();

    expect(
      unclassified,
      'the stack serves /admin/ route(s) this suite does not classify. A new admin route is ' +
        'IN SCOPE the moment it is mounted: add it to EXPECTED with the answer a non-admin ' +
        'must get, and it will be swept from then on.\n' + unclassified.join('\n'),
    ).toEqual([]);
    expect(
      stale,
      `classified route(s) the stack no longer serves — the entries are stale:\n${stale.join('\n')}`,
    ).toEqual([]);

    // The allowed-side contrast has to have somewhere to run, or the both-sides
    // half of this file is quietly empty.
    const gated = Object.values(expectations).filter((e) => e.bucket === 'objectstack-gate');
    expect(gated.length, 'no route carries the allowed-side contrast').toBeGreaterThan(0);
  });

  // ── The universal invariant, over the WHOLE derived set ────────────────

  it('no anonymous caller and no plain member ever gets a 2xx from an /admin/ route', async () => {
    const leaks: string[] = [];
    for (const route of derived.all) {
      for (const [who, token] of [
        ['anonymous', undefined],
        ['member', memberToken],
      ] as const) {
        const answer = await fire(route, token);
        const is2xx = answer.status >= 200 && answer.status < 300;
        if (!is2xx) continue;
        // The one classified exception: a permission QUERY answering "no".
        if (expectations[route]?.bucket === 'self-scoped' && route.endsWith('/has-permission')) {
          expect(
            answer.body,
            `${route} as ${who}: has-permission answered 2xx but not with the negative result`,
          ).toContain('"success":false');
          continue;
        }
        leaks.push(`${route} as ${who} -> ${answer.status} ${answer.body}`);
      }
    }
    expect(
      leaks,
      `an /admin/ route answered a non-admin with success. This is the highest-severity ` +
        `shape this suite exists to catch:\n${leaks.join('\n')}`,
    ).toEqual([]);
  }, 600_000);

  // ── Per-bucket refusal shape, with the allowed side where it exists ────

  it('the ObjectStack-mounted admin routes refuse both ways and admit the platform admin', async () => {
    const routes = derived.all.filter((r) => expectations[r]?.bucket === 'objectstack-gate');
    expect(routes.length, 'no objectstack-gate routes were derived').toBeGreaterThan(0);

    for (const route of routes) {
      const anon = await fire(route, undefined);
      expect(anon.status, `${route} anonymous: ${anon.body}`).toBe(401);
      expect(anon.code, `${route} anonymous code`).toBe('UNAUTHENTICATED');

      const member = await fire(route, memberToken);
      expect(member.status, `${route} member: ${member.body}`).toBe(403);
      expect(member.code, `${route} member code`).toBe('PERMISSION_DENIED');

      // The allowed side on the SAME route and payload: the platform admin is
      // not turned away by the gate. The handler may still answer a SEMANTIC
      // error once past it — measured: 200 for unlock-user, 404
      // RESOURCE_NOT_FOUND for toggle-disabled's unknown client — and that is
      // fine. What must not happen is the member's refusal.
      const admin = await fire(route, adminToken);
      expect(
        [401, 403].includes(admin.status),
        `${route} platform admin was refused by the gate (${admin.status} ${admin.body}) — ` +
          `the member's 403 above therefore proves nothing about authorization`,
      ).toBe(false);
      expect(admin.code, `${route} platform admin`).not.toBe('PERMISSION_DENIED');
    }
  }, 600_000);

  it('the shaded vendor route refuses a non-admin from the ObjectStack gate, before the break-glass guard', async () => {
    // Commit 6dd3e6968. The both-sides contrast here is NOT a 2xx — it is that the two
    // callers hear DIFFERENT refusals. A member is turned away by ObjectStack's
    // gate (`PERMISSION_DENIED`) and a platform admin gets past it only to be
    // turned away by the vendor's (`YOU_ARE_NOT_ALLOWED_*`, #9969). Two
    // distinct codes on the same route and payload is what proves the member's
    // 403 is an authorization verdict rather than a blanket refusal — the same
    // job the 2xx does in the `objectstack-gate` bucket above.
    const routes = derived.all.filter((r) => expectations[r]?.bucket === 'shaded-vendor-gate');
    expect(routes.length, 'no shaded-vendor-gate routes were derived').toBeGreaterThan(0);

    for (const route of routes) {
      const anon = await fire(route, undefined);
      expect(anon.status, `${route} anonymous: ${anon.body}`).toBe(401);
      expect(anon.code, `${route} anonymous code: ${anon.body}`).toBe('UNAUTHENTICATED');

      const member = await fire(route, memberToken);
      expect(member.status, `${route} member: ${member.body}`).toBe(403);
      expect(member.code, `${route} member code: ${member.body}`).toBe('PERMISSION_DENIED');

      // ⛔ The load-bearing negative. Before commit 6dd3e6968 the break-glass
      // `hooks.before` guard answered an authenticated non-admin ahead of every
      // authorization layer, and its answer varied with the TARGET — a
      // per-record disclosure to a caller entitled to nothing. A member must
      // never see the guard's verdict on this route again.
      expect(member.code, `${route} member must not reach the break-glass guard`).not.toBe(
        'LAST_LOCAL_CREDENTIAL',
      );
      expect(member.status, `${route} member must not reach the break-glass guard`).not.toBe(409);

      const admin = await fire(route, adminToken);
      expect(
        admin.code,
        `${route} platform admin: the vendor gate still owns admission (#9969), ` +
          `so this must be the vendor's own code, got ${admin.status} ${admin.body}`,
      ).toMatch(/^YOU_ARE_NOT_ALLOWED/);
      expect(
        admin.code,
        `${route} platform admin was refused by the OBJECTSTACK gate — the member's ` +
          `403 above therefore proves nothing about authorization`,
      ).not.toBe('PERMISSION_DENIED');
    }
  }, 600_000);

  it('the better-auth admin routes refuse a non-admin with a named vendor code', async () => {
    const routes = derived.all.filter((r) => expectations[r]?.bucket === 'better-auth-gate');
    expect(routes.length, 'no better-auth-gate routes were derived').toBeGreaterThan(0);

    for (const route of routes) {
      // ── #10349: this used to be `[401, 403].includes(anon.status)` ────────
      //
      // It had to be, because there was no code to assert: the vendor's
      // `adminMiddleware` refused an anonymous caller with a bodyless 401 —
      // `content-type: application/json` and the EMPTY STRING — so this suite
      // DOCUMENTED the asymmetry against the `objectstack-gate` bucket above
      // rather than closing it, and nothing tracked closing it.
      //
      // `AuthManager.handleRequest` now gives the vendor lane's `/admin/`
      // refusals the ADR-0112 envelope (`vendor-admin-refusal-envelope.ts`),
      // so the two buckets answer an anonymous caller identically and this
      // assertion is the FIX'S OWN falsifiable pin: status AND code, exactly
      // as the ObjectStack bucket asserts them thirty lines up. Loosening it
      // back re-opens the gap silently.
      const anon = await fire(route, undefined);
      expect(anon.status, `${route} anonymous: ${anon.body}`).toBe(401);
      expect(anon.code, `${route} anonymous code: ${anon.body}`).toBe('UNAUTHENTICATED');

      const member = await fire(route, memberToken);
      expect(
        [401, 403].includes(member.status),
        `${route} member should be refused, got ${member.status} ${member.body}`,
      ).toBe(true);
      // When the vendor answers with a body, it must be its own denial
      // vocabulary — not a validation error, which would mean the request died
      // before the gate and this assertion measured nothing.
      //
      // ⚠️ #10792 CLOSED — `remove-user` used to be carved out here, accepting
      // `UNAUTHENTICATED` as an additional code. It was the one erasure-wrapped
      // route in this bucket, and inside that transaction the privileged read
      // behind the vendor's session re-read asked a `pool max=1` datasource for
      // a SECOND connection, blocked until knex's acquire timeout fired, and
      // degraded into `401` for a SIGNED-IN member while its unwrapped siblings
      // `set-role` and `update-user` answered the same bearer
      // `403 YOU_ARE_NOT_ALLOWED_*`. The privileged read now joins the ambient
      // transaction, so this route answers the authorization question like
      // every other member of the bucket and needs no exception.
      //
      // ⚠️ Commit 6dd3e6968 moved `remove-user` OUT of this bucket entirely — its raw
      // mount now answers a member from ObjectStack's gate
      // (`403 PERMISSION_DENIED`) before better-auth is reached at all, so the
      // vendor-vocabulary rule below no longer describes it. It lives in
      // `shaded-vendor-gate`, which asserts that code exactly. This is the
      // reverse of re-widening: the vocabulary here stayed narrow and the route
      // that stopped matching it was reclassified.
      //
      // ⛔ Do not re-widen the vocabulary — for this route or for all of them.
      // A route that answers `UNAUTHENTICATED` to a signed-in caller is
      // announcing that authentication ran where authorization should have, and
      // that is precisely the state this arm exists to catch.
      const denialCodes = /^YOU_ARE_NOT_ALLOWED/;
      if (member.code !== undefined) {
        expect(
          member.code,
          `${route} member: refused with ${member.code}, which is not a denial code. A ` +
            `VALIDATION_ERROR here means the payload never reached the gate.`,
        ).toMatch(denialCodes);
      }
    }
    // ⛔ No allowed-side assertion in this bucket — see the header: the platform
    // admin is currently refused these routes too (ADR-0068 D2 vs better-auth's
    // `adminRoles: ['admin']`), and pinning EITHER side of that would be wrong.
  }, 600_000);

  // (The `capability-disabled` tripwire that used to sit here is retired: #9653
  // gated the four /admin/sso/* bridges, which now carry the objectstack-gate
  // bucket's full three-way contrast above — see the header.)

  it('the self-scoped admin routes answer a non-admin without leaking a privileged result', async () => {
    const hasPermission = 'POST /api/v1/auth/admin/has-permission';
    const stopImpersonating = 'POST /api/v1/auth/admin/stop-impersonating';

    const member = await fire(hasPermission, memberToken);
    expect(member.status, `has-permission member: ${member.body}`).toBe(200);
    expect(
      member.body,
      'has-permission must answer a plain member "no" — a true answer would be the leak',
    ).toContain('"success":false');

    const stop = await fire(stopImpersonating, memberToken);
    expect(
      stop.status >= 200 && stop.status < 300,
      `stop-impersonating answered a non-impersonating member with success: ${stop.body}`,
    ).toBe(false);
  }, 300_000);
});
