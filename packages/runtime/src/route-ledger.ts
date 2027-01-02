// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Route ledger — the audited disposition of every HTTP route the dispatcher
 * serves, against what `@objectstack/client` can express (#3563).
 *
 * WHY THIS EXISTS. #3528 shipped because a route could exist, work, and be
 * documented while the SDK had no way to call it (`resume` — fixed in #3552).
 * That was one instance of a class: at audit time, six whole domains had zero
 * client expression. This ledger makes the class visible and ratchets it —
 * `route-ledger.conformance.test.ts` fails when a dispatcher domain appears
 * with no ledger entry, and (#26513) when a route the dispatcher plugin mounts
 * has no row; the client-side guards fail when an entry claims a client method
 * that does not exist. A new route therefore lands with an explicit, reviewed
 * disposition or not at all.
 *
 * SCOPE. Dispatcher (`http-dispatcher.ts`) routes, expressed as
 * dispatcher-internal `cleanPath` patterns (prepend `/api/v1` for the wire
 * path) — plus, since #5090, the surfaces `dispatcher-plugin.ts` mounts on the
 * host `IHttpServer` WITHOUT going through `dispatch()`, pinned in
 * {@link NON_DISPATCH_MOUNT_PREFIXES}. There is exactly one of those (the
 * declarative-endpoint fallback seam) and it is listed for the same reason
 * everything else here is: a route surface this package serves and nobody
 * reviewed the SDK disposition of is precisely what #3528 was.
 * The REST server (`@objectstack/rest`) mounts a second, larger surface
 * (search, forms, reports, sharing rules, …) that the client also reaches;
 * that surface has its own ledger + guard since #3587 —
 * `packages/rest/src/rest-route-ledger.ts`. A third surface — services that
 * mount autonomously on the host `IHttpServer` (`service-storage`,
 * `service-i18n`) — carries per-package ledgers since #3636. Background:
 * `docs/audits/2026-07-dispatcher-client-route-coverage.md`.
 *
 * A ROW HERE IS NOT A WIRE GUARANTEE. This ledger pairs a dispatcher-internal
 * path pattern with a client method that exists; it does not check that the
 * client builds a URL any server actually mounts. The three `/i18n` rows below
 * looked healthy for exactly that reason while two of the three SDK methods
 * spoke a `?locale=` dialect nothing routed (#3636). That direction is covered
 * since #3642 by `packages/client/src/client-url-conformance.test.ts`, which
 * drives every SDK method and matches the URL it builds against the UNION of
 * all four ledgers — so the `route` strings below are now load-bearing for the
 * client half too, not just for dispatcher enumeration. Note what that guard
 * can and cannot do with a `dynamic` row: a `**` row claims a prefix family,
 * not a resolvable route. `* /auth/**` was the worst of it — 54 SDK methods
 * resting on a prefix claim — until #3656 enumerated better-auth's real table
 * into `plugin-auth/src/auth-route-ledger.ts`, dropping the guard's
 * wildcard-only count 60 → 3.
 *
 * The last 3 were the `ai.*` methods on `* /ai/**`, and enumerating THAT
 * family settled the question of how much a `**` row is worth: not "weaker
 * evidence" but, in this case, WRONG evidence. `service-ai` (a Cloud/EE
 * package in the `cloud` repo) mounts 12 routes and not one of them was the
 * `/nlq` `/suggest` `/insights` the SDK called — the wildcard had been
 * certifying three URLs that nothing anywhere serves (#3718). Those three
 * methods are gone and the SDK now expresses the real table instead. The
 * capstone exempts `/api/v1/ai/` by prefix like the control plane — bounded to
 * the `ai.*` namespace, with the reachability check living in `cloud` next to
 * the routes — and the wildcard-only bound is **0**: every matched call rests
 * on an exact enumerated route.
 *
 * This module is runtime-internal (not exported from the package index): it is
 * the guard's data, not public API. Promotion to `@objectstack/spec` is a
 * deliberate later step if other packages need it.
 */

/** Disposition of a single dispatcher route. */
export type RouteDisposition =
  /** Expressed by the SDK — `client` names the method (dotted path). */
  | 'sdk'
  /** Should be in the SDK and is not — an open, acknowledged gap. */
  | 'gap'
  /** Deliberately not SDK surface (ops probes, agent/protocol endpoints). */
  | 'server-only'
  /** Public, unauthenticated browser-facing route (token links etc.). */
  | 'public'
  /** Route set is built at runtime (plugins/metadata) — not statically enumerable. */
  | 'dynamic'
  /** Dispatcher and client disagree on the shape — needs reconciliation. */
  | 'mismatch';

export interface RouteLedgerEntry {
  /** `VERB /cleanPath/:param` (or `* /prefix/**` for wildcard families). */
  route: string;
  /**
   * `true` when {@link route} is already an ABSOLUTE wire path and must NOT
   * have the `/api/v1` prefix prepended to it.
   *
   * Every other row here is a dispatcher-internal `cleanPath`, and both
   * consumers (`client-url-conformance.test.ts` and the live-mount parity
   * gate) reconstruct the wire path by prepending the prefix. `/.well-known/*`
   * is mounted at the site root by definition — a well-known URI under a
   * versioned API prefix is not a well-known URI — so prefixing it would
   * compile a pattern nothing serves. Rather than let a guard carry a quietly
   * wrong pattern (the #5078 failure), the row says so and the guards honour
   * it. [#7526]
   */
  absolute?: boolean;
  /**
   * The mounted pattern that ANSWERS this row, when the row deliberately
   * describes a SPECIALIZATION of a broader mount rather than a pattern of its
   * own.
   *
   * One row uses it: `POST /actions/global/:action` names the global-action
   * calling convention the SDK's `actions.invokeGlobal` builds, and it is
   * served by `POST /actions/:object/:action` with `:object` bound to the
   * literal `global`. There is no `/actions/global/:action` registration and
   * there should not be one.
   *
   * This is NOT an escape hatch for "the route is missing". The live-mount
   * parity gate does not take the field's word for anything — it probes a
   * concrete path and asserts the LIVE ROUTER answers with exactly this
   * pattern, so a wrong `servedBy` fails as loudly as a missing route. What the
   * field buys is that the shadowing becomes a written, reviewable claim
   * instead of an unexplained mismatch a future reader would "fix" by deleting
   * the row. [#7526]
   */
  servedBy?: string;
  /** Owning domain — a registry prefix (e.g. `/automation`) or legacy-chain prefix. */
  domain: string;
  disposition: RouteDisposition;
  /** Dotted method path on `ObjectStackClient` — required when disposition is `sdk`. */
  client?: string;
  /**
   * Name of the API-protocol export declaring this route's response PAYLOAD —
   * an export of `@objectstack/spec/api`, or of its sibling entry
   * `@objectstack/spec/api-assembled`, which carries the API declarations whose
   * payload embeds the assembled package body (the two package READ responses;
   * the #18576 ruling moved them off the browser-facing `/api`). The
   * PAYLOAD — the `data` of the shared `{ success, data }` envelope where the
   * route emits one, the whole body where it does not. The envelope itself is
   * not this field's business; `pnpm check:route-envelope` guards it
   * structurally, and a single field cannot describe both halves honestly.
   *
   * ABSENT MEANS "UNDECLARED", and that is the state of most of the mounted
   * surface: at the #3877 audit, 0 of 237 ledgered routes carried a schema
   * reference. #3877 ruled that authoring the ~190 missing ones is NOT
   * scheduled — a response schema is a product decision about what an endpoint
   * promises, and mass-producing them is precisely how declarations nobody
   * validated come to exist (the four defects #3676/#3833/#3847/#3870 fixed).
   * So this field is filled incrementally, as a family lands conformance
   * coverage or a route is touched for other reasons; a blank one changes no
   * behaviour and is not a defect.
   *
   * ⛔ DO NOT FILL A ROW THAT HAS NO CONFORMANCE COVERAGE. The field exists to
   * make "what does this route declare" queryable so #3877's Stage D ratchet
   * can demand coverage for it; a name written ahead of the test it points at
   * would BE the "declared but unverified" surface the programme exists to
   * remove. `packages/client/src/route-ledger-response-schema.test.ts` resolves
   * every name written here against the live exports of those two entries, so a
   * typo or a retired schema fails loudly rather than rotting.
   *
   * A NAME rather than a live schema object, deliberately: this module stays
   * import-free — the client-side guards compile it as a relative SOURCE file,
   * and `zod` is not a dependency of every package that owns a ledger. The
   * resolution belongs in the guard that can import the spec, not in the data.
   */
  responseSchema?: string;
  /**
   * Name of the `@objectstack/spec/api` export declaring the JSON BODY this
   * route READS — the request-side twin of {@link responseSchema}, under the
   * same rules: a NAME (this module stays import-free), resolved against the
   * live spec exports by `packages/client/src/route-ledger-response-schema.test.ts`,
   * and ABSENT MEANS "UNDECLARED", never a defect.
   *
   * What a filled row claims: the named schema's members are exactly the body
   * members the handler reads, with the shapes it reads them in. It does NOT
   * by itself claim the handler REFUSES a body the schema refuses — whether
   * and where a violating body is refused is a per-member fact, pinned by the
   * row's conformance suite. (This is NOT the REST catalog's `requestSchema`
   * in `@objectstack/spec/api` `plugin-rest-api.zod.ts`, whose ratchet demands
   * the route refuse every violating body; the dispatcher's `/packages`
   * family is not in that catalog.)
   *
   * ⛔ DO NOT FILL A ROW THAT HAS NO CONFORMANCE COVERAGE: a suite that drives
   * THIS handler, shows each declared member reaching the producer as sent and
   * an undeclared member not reaching it, and asserts this row names the
   * schema it parses with.
   */
  requestSchema?: string;
  /**
   * The AUTHORIZATION posture this route has been REVIEWED to have, named by
   * the `authz-conformance.matrix.ts` row that classifies it (ADR-0056 D10).
   *
   * WHY A DECLARED FACT AND NOT A DERIVED ONE. Every other field here grades
   * SDK expressibility; none of them says whether a caller must be
   * authenticated, and `public` states INTENT for a handful of browser-facing
   * routes rather than measuring a gate. Deriving the answer from source
   * syntax instead was measured and rejected: scanning all 80 registration
   * sites in `rest-server.ts` for `enforceAuth` — TWO spellings, 72 direct
   * `this.routeManager.register(` sites plus 8 `registerPerItemRoute(` calls
   * through the per-item family's switch-carrying helper — reads 51 gated / 29
   * ungated, and 22 of those 29 are FALSE: a wrapping `guardedRouteManager`
   * gates 19 of them with no `enforceAuth` at the call site, and one registrar
   * shares a handler const across its 3 mounts. A 76% false-ungated rate,
   * concentrated on the largest registrar, is a written-down false assurance,
   * which is strictly worse than an honest blank. So the posture is DECLARED at
   * the producer, where a new route is already reviewed, instead of guessed at
   * the consumer.
   *
   * ⚠️ RE-MEASURED 2026-09-08, and the two halves moved differently. The
   * 22 = 19 + 3 decomposition did NOT move when the per-item helper landed —
   * the same 19 routes, 11 still direct and 8 now helper-routed, all through
   * the same wrapping registrar — and the population stayed 80. Only the
   * headline split moved, earlier and for an unrelated reason: 50/30 became
   * 51/29 when `registerUiEndpoints`, the one route in that file resolving no
   * identity, was guarded. Recorded so the next reader does not re-derive a
   * figure that has now been checked. ⛔ The rejection stands either way, and
   * the second spelling strengthens it — a syntactic scanner has to know both
   * before it can read the file even this badly. The full reading is in
   * `packages/qa/dogfood/test/authz-probe-blind-spot.census.ts` at commit
   * 67461403; that census was retired after it for a reach check derived
   * from this ledger (`authz-probe-blind-spot.test.ts` beside it).
   *
   * ABSENT MEANS "UNDECLARED", and that is the state of nearly the whole
   * surface. This field is filled INCREMENTALLY, exactly like `responseSchema`
   * above and for the same ruled reason: mass-producing declarations nobody
   * validated is how "declared but unverified" surfaces come to exist. A blank
   * one changes no behaviour and is not a defect.
   *
   * ⛔ DO NOT FILL A ROW THAT HAS NO CONFORMANCE COVERAGE. The rule the seeded
   * rows were chosen by, and the one to keep applying: the matrix row named
   * here must be `enforced`, its cited dogfood proof must DRIVE this route at a
   * literal wire path (no parameter binding inferred from a sibling), and its
   * enforcement text must name the site that serves it. A name written ahead of
   * the test it points at would BE the surface this programme exists to remove.
   *
   * A NAME rather than a live reference, deliberately — this module stays
   * import-free, and the resolution belongs in the guard that can import the
   * vocabulary. `packages/qa/dogfood/test/authz-conformance.test.ts` resolves
   * every name written here against the live matrix and refuses two things: a
   * name that is not a row id (a typo, or a row renamed out from under it), and
   * a row that is not `enforced` (an `experimental` or `removed` row records an
   * ABSENCE, so pointing a route at one would declare "reviewed" over "there is
   * nothing here").
   */
  authz?: string;
  /** One-line rationale. Required for every non-`sdk` disposition. */
  note?: string;
}

/**
 * Legacy `dispatch()` if-chain prefixes — branches not yet lifted into the
 * `DomainHandlerRegistry` (ADR-0076 D11 step ③ is still extracting them).
 * The conformance test asserts this list matches the ledger's `domain` set
 * minus the live registry prefixes; when a branch is extracted or added,
 * this list — and the ledger — must move with it.
 */
export const LEGACY_CHAIN_PREFIXES = [
  '/discovery',
  '/meta',
  '/data',
  '/mcp/skill',
  '/mcp',
  '/actions',
  // `/openapi.json` was REMOVED in #5093 (closing #5078). It was pinned here
  // for a `dispatch()` branch that duck-typed a `generateOpenApi` method
  // nothing implements, over a path nothing routes into `dispatch()` — dead
  // twice over, and deleted with the branch. The route is real and healthy;
  // `packages/rest` owns it end to end (`rest-server.ts`, and the row in
  // `rest-route-ledger.ts` that describes it truthfully). Leaving the prefix
  // pinned here would have made THIS list say "a branch of the if-chain"
  // about something that is not one — the same way the row's note said the
  // route "falls through when metadata service lacks a generator" when in
  // fact no generator has ever existed. That is the failure #5078 was filed
  // about; a list is not allowed to lie in the same PR that stops one.
  // `/__api-endpoint` (the `handleApiEndpoint` catch-all for metadata-declared
  // `apis:`) was REMOVED in #4936. It never named a mounted route: the branch
  // it stood for resolved a `matchEndpoint` method no implementation in this
  // repo ever provided, so it returned "not handled" on every request, and the
  // declared paths were never mounted for it to see in the first place. A
  // non-empty `apis:` is now rejected at publish/validate instead. When the
  // executor lands (#5040) it re-enters this file as a REAL mount, not a
  // catch-all placeholder.
] as const;

/**
 * Prefixes this package serves from OUTSIDE `dispatch()` — mounted by
 * `dispatcher-plugin.ts` straight onto the host `IHttpServer`, so neither the
 * domain registry nor {@link LEGACY_CHAIN_PREFIXES} can enumerate them.
 *
 * One member, and it is a seam rather than a route table: `/apps` is the
 * platform's reserved carve-out for metadata-declared endpoints (ADR-0121 D1),
 * reached through the `setFallbackHandler` seam — see the ledger row.
 * Deliberately NOT folded into `LEGACY_CHAIN_PREFIXES`: that list means
 * "branches of the `dispatch()` if-chain not yet lifted into the registry", and
 * this is not one. A pinned list whose name stops describing its contents is
 * how a ledger note goes quietly false (#5078).
 */
export const NON_DISPATCH_MOUNT_PREFIXES = [
  '/apps',
  // [#7526] `GET /.well-known/objectstack` — the platform's own discovery
  // document, mounted by `dispatcher-plugin.ts` straight on the host
  // `IHttpServer` and UNCONDITIONALLY owned by this plugin (no other
  // registrar may claim it; the `${prefix}/discovery` twin next to it IS
  // ceded to `@objectstack/rest`, this one never is). It was reachable,
  // documented and in NO ledger until the live-mount parity gate read it off
  // a booted server — the plain unledgered-mount case, and it sat directly
  // beside the routes this list already exists to name.
  '/.well-known/objectstack',
] as const;

/**
 * The ledger.
 *
 * CENSUS (generated): this list holds 180 rows.
 *
 * ⛔ THAT NUMBER IS WRITTEN BY A TOOL — never by hand.
 * `pnpm check:route-ledger-census` counts the rows below and fails when the two
 * disagree; `node scripts/check-route-ledger-census.mjs --fix` rewrites the
 * digits and nothing else. It exists because this list is CENSUS-SHAPED: its
 * value is its completeness, and a WRONG row fails a gate that reads rows while
 * a MISSING row fails only a gate that knows how many rows there should be.
 * Commit 6e9bee640 gated the second kind, after an index-slice edit meant to add two rows
 * removed 105 lines — route rows plus the whole `/actions` section — and exited
 * 0, caught only because an unrelated gate happened to redden.
 *
 * So a PR that really adds two rows moves this number by two, in the same diff
 * as the rows; one that claims to and removes twenty-six cannot. ⛔ Do not
 * "correct" the digits to make a build green — regenerate them, and read what
 * they moved by.
 *
 * It is a DELETION detector, not a route-granularity check. That check lives
 * in `route-ledger.conformance.test.ts` since #26513: every route
 * `dispatcher-plugin.ts` mounts must have a row, so deleting a mounted route's
 * row reds there. It sees only what the plugin mounts, so a row with no mount
 * of its own spelling (a route only `dispatch()` answers behind a catch-all
 * host, a `servedBy` specialization, a raw-app door) is still guarded per row
 * by this census alone. Whether the ledger should be checked per route beyond
 * the mount is an open maintainer question, left open and tracked at #26513
 * (the issue it was first filed under no longer resolves). A census stays
 * correct whichever way that is ruled; whether it retires is #26431's call.
 */
export const ROUTE_LEDGER: readonly RouteLedgerEntry[] = [
  // ── well-known ────────────────────────────────────────────────────────────
  { route: 'GET /.well-known/objectstack', domain: '/.well-known/objectstack', absolute: true,
    disposition: 'server-only',
    note: 'RFC 8615 discovery document at the SITE ROOT (hence `absolute`), answering the same getDiscoveryInfo() body as GET /api/v1/discovery. Dispatcher-owned unconditionally — unlike the /discovery twin, which is ceded when @objectstack/rest is mounted. Consumed by tooling probing an unknown host, not by the SDK, which connects through /discovery' },

  // ── ops probes ────────────────────────────────────────────────────────────
  { route: 'GET /health', domain: '/health', disposition: 'server-only', note: 'liveness probe for orchestrators, not app traffic' },
  { route: 'GET /ready', domain: '/ready', disposition: 'server-only', note: 'readiness probe for orchestrators, not app traffic' },

  // ── discovery ─────────────────────────────────────────────────────────────
  // First filled `responseSchema` in this ledger (#5791), and the reason it is
  // fillable at all: #5682 gave this producer the double assertion (safeParse
  // for VALUES, key-set for undeclared KEYS) in
  // `discovery-schema-conformance.test.ts`, which is the coverage the field is
  // forbidden to be written without.
  { route: 'GET /discovery', domain: '/discovery', disposition: 'sdk', client: 'connect',
    responseSchema: 'DiscoverySchema',
    note: 'dispatch() returns this one through the { success, data } envelope, so `DiscoverySchema` names the `data` — which is exactly the value getDiscoveryInfo() produces and discovery-schema-conformance.test.ts holds to the double assertion: the value parses against `DiscoverySchema`, and it carries no key the protocol does not declare' },

  // ── analytics ─────────────────────────────────────────────────────────────
  // Capability-conditional (#3891 follow-through): the plugin mounts these
  // only when an `analytics` service is registered (or on a multi-tenant
  // host). The ledger row is the SDK-expressibility claim, not a mount
  // guarantee — see the header's "A ROW HERE IS NOT A WIRE GUARANTEE".
  { route: 'POST /analytics/query', domain: '/analytics', disposition: 'sdk', client: 'analytics.query' },
  { route: 'GET /analytics/meta', domain: '/analytics', disposition: 'sdk', client: 'analytics.meta',
    note: 'optional ?cube= filter honored server-side; was mismatch — the client called /meta/:cube, a shape no server ever mounted, so the client moved to this route rather than the dispatcher growing an alias' },
  { route: 'POST /analytics/sql', domain: '/analytics', disposition: 'sdk', client: 'analytics.explain',
    note: 'client keeps the explain name but calls /sql; the /explain route it used to call was served by nothing, so the client aligned to the dispatcher rather than the dispatcher growing an alias' },

  // ── i18n ──────────────────────────────────────────────────────────────────
  { route: 'GET /i18n/locales', domain: '/i18n', disposition: 'sdk', client: 'i18n.getLocales' },
  { route: 'GET /i18n/translations/:locale', domain: '/i18n', disposition: 'sdk', client: 'i18n.getTranslations' },
  { route: 'GET /i18n/labels/:object/:locale', domain: '/i18n', disposition: 'sdk', client: 'i18n.getFieldLabels' },

  // ── notifications ─────────────────────────────────────────────────────────
  { route: 'GET /notifications', domain: '/notifications', disposition: 'sdk', client: 'notifications.list' },
  { route: 'POST /notifications/read', domain: '/notifications', disposition: 'sdk', client: 'notifications.markRead' },
  { route: 'POST /notifications/read/all', domain: '/notifications', disposition: 'sdk', client: 'notifications.markAllRead' },
  // [#24024] Refusal-only mounts. Each face serves one verb, but the v18 text
  // (changeset `23225-domain-floor-anonymous-deny`) answers an anonymous caller
  // `401 UNAUTHENTICATED` on every face, and the domain's floor answers only a
  // verb that is mounted. Exact rows, as for `/keys`, deliberately not a
  // `* /notifications/**` family: no sub-path the three faces do not name is
  // mounted on the standalone server.
  { route: 'POST /notifications', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 (or its 501 with no inbox)' },
  { route: 'PUT /notifications', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 (or its 501 with no inbox)' },
  { route: 'PATCH /notifications', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 (or its 501 with no inbox)' },
  { route: 'DELETE /notifications', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 (or its 501 with no inbox)' },
  { route: 'GET /notifications/read', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 (or its 501 with no inbox)' },
  { route: 'PUT /notifications/read', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 (or its 501 with no inbox)' },
  { route: 'PATCH /notifications/read', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 (or its 501 with no inbox)' },
  { route: 'DELETE /notifications/read', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 (or its 501 with no inbox)' },
  { route: 'GET /notifications/read/all', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 (or its 501 with no inbox)' },
  { route: 'PUT /notifications/read/all', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 (or its 501 with no inbox)' },
  { route: 'PATCH /notifications/read/all', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 (or its 501 with no inbox)' },
  { route: 'DELETE /notifications/read/all', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 (or its 501 with no inbox)' },
  // Push devices (ADR-0012 §6): the device registry's two faces and their
  // refusal-only verbs, mounted for the same every-face anonymous floor.
  { route: 'POST /notifications/devices', domain: '/notifications', disposition: 'sdk', client: 'notifications.registerDevice' },
  { route: 'DELETE /notifications/devices/:deviceId', domain: '/notifications', disposition: 'sdk', client: 'notifications.unregisterDevice' },
  { route: 'GET /notifications/devices', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 with or without an inbox (its 501 only when no notification service is registered)' },
  { route: 'PUT /notifications/devices', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 with or without an inbox (its 501 only when no notification service is registered)' },
  { route: 'PATCH /notifications/devices', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 with or without an inbox (its 501 only when no notification service is registered)' },
  { route: 'DELETE /notifications/devices', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 with or without an inbox (its 501 only when no notification service is registered)' },
  { route: 'GET /notifications/devices/:deviceId', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 with or without an inbox (its 501 only when no notification service is registered)' },
  { route: 'POST /notifications/devices/:deviceId', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 with or without an inbox (its 501 only when no notification service is registered)' },
  { route: 'PUT /notifications/devices/:deviceId', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 with or without an inbox (its 501 only when no notification service is registered)' },
  { route: 'PATCH /notifications/devices/:deviceId', domain: '/notifications', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-face anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the notifications domain\'s 404 with or without an inbox (its 501 only when no notification service is registered)' },

  // ── security (ADR-0090 suggested audience bindings) ───────────────────────
  { route: 'GET /security/suggested-bindings', domain: '/security', disposition: 'sdk', client: 'security.suggestedBindings.list' },
  { route: 'POST /security/suggested-bindings/:id/confirm', domain: '/security', disposition: 'sdk', client: 'security.suggestedBindings.confirm' },
  { route: 'POST /security/suggested-bindings/:id/dismiss', domain: '/security', disposition: 'sdk', client: 'security.suggestedBindings.dismiss' },
  { route: 'POST /security/suggested-bindings/:id/reopen', domain: '/security', disposition: 'sdk', client: 'security.suggestedBindings.reopen' },
  { route: 'POST /security/_activation/:type/:name', domain: '/security', disposition: 'server-only',
    note: 'ADR-0126 §3 regime C, as ADR-0131 D6 amends it — switch ONE position (`:type` = `position`), permission set '
      + '(`:type` = `permission`) or declared sharing rule (`:type` = `sharing_rule`, resolved by the `sharingRules` service; '
      + 'its grants reconcile on the ledger write) or declared webhook (`:type` = `webhook`, resolved by the `declaredWebhooks` '
      + 'reader; the webhook dispatcher refreshes its subscriptions on the ledger write) or declared ownership queue (`:type` = `queue`, '
      + 'resolved by the `ownership-queue` service; the queue-recipient sharing rules naming it recompute on the ledger write) or '
      + 'declared assignment rule (`:type` = `assignment_rule`, resolved in the engine\'s metadata registry, which the insert-time '
      + 'evaluator reads) or customer agent (`:type` = `agent`, ADR-0164 point 4: resolved in the engine\'s metadata registry, '
      + 'packaged or authored; the platform\'s own `ask` / `build` and their retired spellings are refused 400 '
      + '`PLATFORM_AGENT_NOT_SWITCHABLE` in either direction; a name two packages hold is refused 409 by its bare name and addressed `?package=PKG`, one `(package, name)` row per holder, '
      + 'and the run route consults the switch through `agentSwitchedOff` once it is wired) on/off for this deployment. Writes one `sys_metadata_activation` row through the engine and '
      + 'nothing else (⛔ no definition write, ⛔ no catalog row `active`: ADR-0131 D3 moved the switch into the ledger, and '
      + '`resolveUserAuthzGrants` reads only the ledger for these two types). Body `ActivationRequestSchema` (`{ enabled: boolean }`, closed, `enabled` required: a body without it is refused 400 `VALIDATION_FAILED` on `enabled`), the same reader as '
      + 'the action door. The same two authority tiers as `POST /automation/:name/toggle` and `POST /actions/_activation/:object/:action`: '
      + '`manage_metadata`, then the ADR-0126 §5 posture rule requiring the platform operator in `group`/`isolated` — one shared '
      + 'implementation in `domains/activation-gate.ts`. The name must resolve in the security catalog the resolver reads (404 '
      + 'otherwise, 503 when no catalog is bound), and the audience anchors `everyone` / `guest` are refused 400 in either direction; switching `admin_full_access` off is refused 403 by the last-admin guard\'s '
      + 'ledger hook. One of the two `/security` routes the dispatcher mounts on the wire (`registerSecurityActivationRoutes`, '
      + 'beside the permission-set clone door below); the rest of `/security` is the REST server\'s. NOT JS-SDK surface, for the action door\'s reason: its caller is the Setup console '
      + '(Deactivate on the position and permission-set pages), which calls the platform API directly; adding a client method '
      + 'reclassifies this row to `sdk`. Pinned in `domains/catalog-activation-door.test.ts`, `domains/catalog-activation-agent.test.ts` and '
      + '`qa/dogfood/test/catalog-activation-door.dogfood.test.ts`' },
  // #31699 PR 2: the namespace address of a declared webhook's activation door.
  { route: 'POST /security/_activation/webhook/:ns/:name', domain: '/security', disposition: 'server-only',
    note: '[ADR-0150 D5] The row above, for ONE namespace\'s declared webhook: two packages of two namespaces may '
      + 'declare a webhook of one name, and the bare `webhook/:name` refuses that name 409 naming both. `:ns` names the holder '
      + 'among the packages of that namespace (the registry\'s `getNamespaceOwners`); two co-owners holding the name are 409 '
      + '`ambiguous-in-namespace`, none is 409 `not-held-by-qualifier` naming the holders, or 404 when nothing declares it. '
      + 'Writes that holder\'s own `(webhook, package_id, name)` row and no other. Two holders `:ns` cannot tell apart (two '
      + 'co-owners of one namespace, or a package that declares no namespace beside another holder) are each switched by the row '
      + 'above with `?package=PKG`, the exact qualifier and the one query parameter of the webhook\'s bare address (a PKG that '
      + 'does not hold the name is 409 naming the holders); this address takes none. Same body, gates and caller as the row above, '
      + 'whose arm it is (`domains/catalog-activation.ts`). Pinned in `domains/catalog-activation-door.test.ts` and '
      + '`qa/dogfood/test/bare-name-one-holder-flow-family.dogfood.test.ts`' },
  { route: 'POST /security/permission-sets/:name/clone', domain: '/security', disposition: 'server-only',
    note: "ADR-0126 §7.1 — copy a permission set's whole definition under a NEW machine name: the sanctioned way to customize a "
      + "packaged set whose base is locked (the lock-and-clone rule), and the clone that keeps working once no `sys_permission_set` "
      + "row exists. Body `{ name, label, package?, description? }`, `name` and `label` mandatory, closed; the name must meet the metadata name rule (snake_case), else 400; "
      + "`description` absent keeps the source's, blank removes it, a non-string is 400. "
      + "The SOURCE is read through the security catalog the resolver reads (registry first, then the metadata service) — ⛔ never a "
      + "`sys_permission_set` row; unknown 404, no catalog bound or an unreadable one 503. A target name the catalog holds (the "
      + "source's own included) answers 409 `RESOURCE_CONFLICT`, and the save is create-only (`parentVersion: null`), so a row "
      + "written in between is refused rather than overwritten. The copy is saved through the metadata protocol's `saveMetaItem` as a "
      + "`permission` item with no organization, so `/meta`'s schema, gates and hooks judge it, in ONE package (ADR-0146 D3/D6, \"new similar\"): "
      + "a given `package` must be installed and writable (else 422 `WRITABLE_PACKAGE_REQUIRED`) and reach the source's package and every "
      + "object the set grants on (else 409 `RESOURCE_CONFLICT`) — the rule the flow clone door shares, `domains/new-similar-target.ts`; "
      + "omitted, a source shipped by a read-only package X lands in `<X>.custom` through the ensure door's body "
      + "(`ensureCustomizationPackage`, the pair's only creation path), a source in a writable package lands there, and an "
      + "environment-authored source stays environment-wide. The package is the save's own `packageId`, never a key of the item. "
      + "Whole-definition copy minus ONE server-declared list, `PERMISSION_SET_CLONE_DROPPED_KEYS` (`domains/permission-set-clone.ts`): "
      + "the provenance envelope (derived from the spec), `packageId` / `managedBy` / `protection`, and the two privilege decisions "
      + "`adminScope` and `isDefault`; the response `{ permissionSet, package, notice, noticeCode }` names the landing package (`null` "
      + "environment-wide) and what was not copied, and `noticeCode` names the notice's variant (one code per landing, "
      + "`PERMISSION_SET_CLONE_NOTICE_CODES`) so a console can translate it, `notice` staying the English fallback. ⛔ No ancestry on the "
      + "definition or the response (ADR-0126 §9). ⚑ `manage_metadata` — the metadata door's own verdict "
      + "(`metaWriteCapabilityVerdict`), because the clone is a metadata save; fail-closed, only `isSystem` bypassing; the domain-wide "
      + "anonymous floor answers 401 first. ⛔ NOT the ADR-0126 §5 activation gate: a clone takes nothing away from any tenant. NOT "
      + "JS-SDK surface, for the flow clone door's reason: its caller is the Setup console's Clone on the permission-set page, which "
      + "calls the platform API directly; adding a client method reclassifies this row to `sdk`. Pinned in "
      + "`domains/permission-set-clone.test.ts` and over HTTP in `qa/dogfood/test/permission-set-clone-door.dogfood.test.ts`" },
  // [ADR-0168 D3.1, #41795] The object default visibility door, mounted beside the clone door
  // (`registerSecurityActivationRoutes`); before the mount all three answered 404 on the wire.
  { route: 'GET /security/object-default-visibility', domain: '/security', disposition: 'server-only',
    note: 'ADR-0168 D3.1 — every installed app\'s object, one entry each: `{ objects: [{ object, label, effective, appDefault, '
      + 'adjusted, adjustable, reason?, unreadable?, package? }] }` (`domains/object-default-visibility.ts`). ⚑ `manage_metadata` '
      + '(`metaWriteCapabilityVerdict`, for the read as for the write; only `isSystem` bypasses) and the walled catalog refusal under '
      + '`isolated` / `group`, both 403; the domain-wide anonymous floor answers 401 first. The query set is closed and empty. NOT '
      + 'JS-SDK surface: its caller is Setup\'s Access overview, which calls the platform API directly; adding a client method '
      + 'reclassifies this row to `sdk`. Pinned in `domains/object-default-visibility.test.ts` and over HTTP in '
      + '`object-default-visibility-door.http.pin.test.ts`' },
  { route: 'GET /security/object-default-visibility/:object', domain: '/security', disposition: 'server-only',
    note: 'ADR-0168 D3.1 — the row above, for one object: its entry, or 404 when no installed package ships it (its default '
      + 'visibility is then its own declaration). Same authority, query set and caller as the row above' },
  { route: 'PUT /security/object-default-visibility/:object', domain: '/security', disposition: 'server-only',
    note: 'ADR-0168 D3.1 — set an installed app\'s object\'s default visibility. Body `{ sharingModel, confirmWidening? }`, '
      + '`sharingModel` one of `CUSTOM_SHARING_MODELS`, or `null` to restore the app\'s value. Writes ONE key, '
      + '`sharingModel`, of the object extension row of the app\'s paired `.custom` package through the metadata protocol\'s '
      + '`saveMetaItem` (the pending draft too, when one exists; ⛔ never publishes it); a value equal to the app\'s takes the key '
      + 'off. A value wider than the app\'s without `confirmWidening: true` is 400 `VALIDATION_FAILED` on `confirmWidening`, nothing '
      + 'saved; a platform object, a `controlled_by_parent` detail (the sentence names its master) or an object with no owner field '
      + 'is 400 `VALIDATION_ERROR` with `reason`. After the write the object\'s sharing rules are reconciled (`reconciledRules`). '
      + '`{ acknowledge: true, changeNote? }` (「保持」) writes the stored value again with the app\'s current version as its '
      + '`basedOn` and no confirmation; nothing stored, or beside `sharingModel` / `confirmWidening`, is 400 `VALIDATION_FAILED`. '
      + 'Same authority and caller as the GET rows above' },
  // [ADR-0168 D3.3] The permission-set adjustment door, beside the clone door.
  { route: 'PUT /security/permission-sets/:name/adjustment', domain: '/security', disposition: 'server-only',
    note: 'ADR-0168 D3.3 — an installed app\'s permission set as the administrator edited it. Body `{ permissionSet: { objects?, '
      + 'fields?, systemPermissions?, tabPermissions? }, confirmWidening?, note?, acknowledge? }` (`PermissionSetAdjustmentRequestSchema`; '
      + '`acknowledge: true` with the set as in force re-stamps the row\'s `basedOn` and changes no cell), the '
      + 'content WHOLE; `?package=` names the set\'s package (the exact qualifier) and `?dryRun=true` writes nothing; the query set is '
      + 'closed. The server reads the app\'s own set (`getArtifactItem`), stores only the cells that differ as the set\'s '
      + '`permission_extension` row in the app\'s paired `.custom` package (saved as a draft and published with `note` and the caller, '
      + 'so the history version carries both), and deletes the row when nothing differs. 400 `VALIDATION_ERROR` with `reason`: a '
      + 'composed entry the set\'s shape check refuses, a platform object entry the app\'s set does not carry, content left out, a set '
      + 'no adjustment targets, and `audience_floor` for a set bound to everyone or guest (or requested by a guest door) whose '
      + 'composed content that audience may not hold. Any other widening without `confirmWidening: true` is 400 `VALIDATION_FAILED` '
      + 'on `confirmWidening` with `widened` and `holders`, nothing saved. Answer `PermissionSetAdjustmentAnswerSchema`, with '
      + '`advisories` when the save breaks an approval flow\'s step. ⚑ '
      + '`manage_metadata` (`metaWriteCapabilityVerdict`; a delegated administrator is refused 403) and the walled catalog '
      + 'refusal; the anonymous floor answers 401 first. NOT JS-SDK surface: its caller is Setup\'s permission-set editor. Pinned in '
      + '`domains/permission-set-adjustment*.test.ts`' },
  // [ADR-0168 D3.2] The position adjustment door, beside the permission-set adjustment door.
  { route: 'PUT /security/positions/:name/adjustment', domain: '/security', disposition: 'server-only',
    note: 'ADR-0168 D3.2 — an installed app\'s position as the administrator adjusted it. Body `{ addSets?, removeSets?, '
      + 'parentVersion?, note? }`: the permission sets added to the app\'s position (each `{ name, package? }`) and the app\'s own '
      + 'sets left out, WHOLE; any other key is 400 `VALIDATION_FAILED`; the query set is closed and empty. The server finds the app '
      + 'that ships the position (`adjustablePositionOwner`) and stores the difference as the position\'s `position_extension` row in '
      + 'the app\'s paired `.custom` package through the protocol\'s `writePositionAdjustment` (saved active in one write carrying '
      + '`note` and the caller), the ONLY write of the row: the generic item doors refuse any change of it. Both lists empty deletes '
      + 'the row; a difference equal to the stored row writes nothing (`outcome: \'unchanged\'`). 400 `VALIDATION_ERROR` for what the '
      + 'row\'s save gate refuses (asked before the pair is ensured, so a refused first adjustment installs no pair), and with `reason: \'not_adjustable\'` for an audience, built-in, platform or environment-authored '
      + 'position; 404 for no position of the name; 409 `RESOURCE_CONFLICT` (`reason: \'changed_meanwhile\'`) when `parentVersion` (`null`: no row) is not the stored '
      + 'row\'s version; 409 `RESOURCE_CONFLICT` over a pending draft the door did not write. Answer `{ position, package, '
      + 'customizationPackage, outcome, extension, advisories? }`. ⚑ `manage_metadata` (`metaWriteCapabilityVerdict`) and the walled catalog '
      + 'refusal; the anonymous floor answers 401 first. NOT JS-SDK surface: its caller is Setup\'s position page. Pinned in '
      + '`domains/position-adjustment.test.ts` and over HTTP in `position-extension-generic-doors.http.pin.test.ts`' },
  // [ADR-0168, epic phase 2] The access-impact door, beside the adjustment door.
  { route: 'POST /security/access-impact', domain: '/security', disposition: 'server-only',
    note: 'ADR-0168 epic phase 2 — who a proposed access change takes something from or gives something to, per person, before it '
      + 'is saved. Body `AccessImpactRequestSchema`: exactly one of `positionExtension` (a proposed `position_extension` body), '
      + '`permissionSet: { name, package?, content }` (the set as edited, whole — the adjustment door\'s `permissionSet` body) or '
      + '`sharingModel: { object, sharingModel }`, and the page `limit` (default 50, at most 200) / `offset`. Answer '
      + '`AccessImpactAnswerSchema`: `total` people changed, `counts`, the page of `people` (lost, gained, remaining sources), '
      + '`truncated`, `holdersComplete`, `notices`, `rowLevelRules`. READ-ONLY: POST only because the proposal is a body; it writes '
      + 'no metadata row, history row or cache entry. 400 `VALIDATION_ERROR` with `reason` for a proposal no saving door would take, '
      + 'and for a default visibility that says "own company"; '
      + '404 for an unknown position, set or object. ⚑ `manage_metadata` (`metaWriteCapabilityVerdict`) and the walled catalog '
      + 'refusal, both 403; the anonymous floor answers 401 first. The query set is closed and empty. NOT JS-SDK surface: its caller '
      + 'is Setup\'s save dialogs. Pinned over HTTP in `access-impact-door.http.pin.test.ts`' },
  // [ADR-0168 D2, #41803 scope 8] The access adjustment findings door, beside the access-impact door.
  { route: 'GET /security/access-adjustment-findings', domain: '/security', disposition: 'server-only',
    note: 'ADR-0168 D2 — every cell of every access adjustment row of every app\'s paired `.custom` package (`object_extension` '
      + '`sharingModel`, `position_extension`, `permission_extension`) but a permission cell on an object the pair itself created '
      + '(`objectsOwnedByPair`), classified by the one classification the upgrade plan and the '
      + 'boot report read (`classifyAccessAdjustments`) against the app body installed now and the fields its '
      + 'objects carry beside it (`fieldsBesideApp`). Answer `{ findings, apps }`: findings in '
      + 'listing order, the fail-open classes first with `requiresAcknowledgement`; `apps` names each app with an adjustment and the '
      + 'version judged against. READ-ONLY: writes, cleans and re-targets nothing. 503 '
      + '`SERVICE_UNAVAILABLE` when the registry is absent or its read throws. ⚑ `manage_metadata` (`metaWriteCapabilityVerdict`) and '
      + 'the walled catalog refusal, both 403; the anonymous floor answers 401 first. The query set is closed and empty. NOT JS-SDK '
      + 'surface: its caller is Setup\'s upgrade notices. Pinned in `domains/access-adjustment-findings.test.ts` and over '
      + 'HTTP in `access-adjustment-findings-door.http.pin.test.ts`' },
  // [ADR-0168 R8, #41806] The package access census door, beside the findings door.
  { route: 'GET /security/package-access-census', domain: '/security', disposition: 'server-only',
    note: 'ADR-0168 R8 — what disabling or uninstalling the package `?package=ID` does to access. For an app\'s paired `.custom` '
      + 'package: each adjusted cell in force, classified by `classifyAccessAdjustments` against the app as installed and the '
      + 'fields its objects carry beside it but for the pair\'s own (`fieldsBesideApp`), with its '
      + 'direction (`tightening` stops applying and access returns to the app default; `widening` is taken back), labelled; counts '
      + 'of the other adjustments and of the custom fields; `packageDisabled` for a pair already disabled. For an app, and for a pair '
      + 'about its app: every place outside them that names one of the app\'s permission sets (`references`). READ-ONLY. 400 '
      + '`VALIDATION_ERROR` for no `package`, another query parameter, another method or a deeper path; 404 for a package not '
      + 'installed; 503 `SERVICE_UNAVAILABLE` when the registry is absent or its read throws. ⚑ `manage_metadata` '
      + '(`metaWriteCapabilityVerdict`) and the walled catalog refusal, both 403; the anonymous floor answers 401 first. NOT JS-SDK '
      + 'surface: its caller is the Disable and Delete package confirmations. Pinned in `domains/package-access-census.test.ts` and '
      + 'over HTTP in `domains/package-access-census.http.pin.test.ts`' },

  // ── keys ──────────────────────────────────────────────────────────────────
  { route: 'POST /keys', domain: '/keys', disposition: 'sdk', client: 'keys.create',
    note: 'raw secret returned once; user_id pinned server-side' },
  // [#23909] Refusal-only mounts. `POST` is the one verb `/keys` serves, but the
  // v18 text (changeset `23225-domain-floor-anonymous-deny`) answers an anonymous
  // caller `401 UNAUTHENTICATED` for EVERY verb, and the domain's floor answers
  // only a verb that is mounted. Exact rows, deliberately not a `* /keys/**`
  // family: no `/keys` sub-path is mounted on the standalone server.
  { route: 'GET /keys', domain: '/keys', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-verb anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the keys domain\'s 405' },
  { route: 'PUT /keys', domain: '/keys', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-verb anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the keys domain\'s 405' },
  { route: 'PATCH /keys', domain: '/keys', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-verb anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the keys domain\'s 405' },
  { route: 'DELETE /keys', domain: '/keys', disposition: 'server-only',
    note: 'refusal-only, mounted for the v18 every-verb anonymous floor (changeset 23225): anonymous 401 UNAUTHENTICATED, signed-in the keys domain\'s 405' },

  // ── storage ───────────────────────────────────────────────────────────────
  // RETIRED (#4087) — deliberately no rows, and the `/storage` domain is gone
  // from the registry with them. #3584 kept `POST /storage/upload` and
  // `GET /storage/file/:id` as a "low-level redirect/stream compat surface"
  // outside the SDK; re-verification found that surface never existed. The
  // upload branch called `upload(key, data, options?)` as `upload(file,
  // { request })` — a TypeError against every implementation — and the
  // download branch switched on a `{ url | redirect | stream | mimeType }`
  // result no implementation returns (`download(key)` resolves a Buffer).
  // Two routes ledgered as a compat path, neither of which could serve one
  // request. `/api/v1/storage` is service-storage's protocol, enumerated in
  // `packages/services/service-storage/src/storage-route-ledger.ts` — the
  // surface the SDK actually speaks. A dispatcher `/storage` row coming back
  // means a bridge is being rebuilt; make it speak the contract or don't
  // build it.

  // ── ui ────────────────────────────────────────────────────────────────────
  { route: 'GET /ui/view/:object/:type?', domain: '/ui', disposition: 'sdk', client: 'meta.getView',
    note: 'the one ui-route call in the SDK is filed under client.meta, not a ui surface' },

  // ── share-links ───────────────────────────────────────────────────────────
  { route: 'POST /share-links', domain: '/share-links', disposition: 'sdk', client: 'shareLinks.create' },
  { route: 'GET /share-links', domain: '/share-links', disposition: 'sdk', client: 'shareLinks.list' },
  { route: 'DELETE /share-links/:idOrToken', domain: '/share-links', disposition: 'sdk', client: 'shareLinks.revoke' },
  { route: 'GET /share-links/:token/resolve', domain: '/share-links', disposition: 'public', note: 'unauthenticated token resolution for shared-record pages' },
  { route: 'GET /share-links/:token/messages', domain: '/share-links', disposition: 'public', note: 'unauthenticated shared-conversation messages' },
  // [#24024] The refusal-only catch-all, a family row on purpose. The v18 text
  // (changeset `23225-domain-floor-anonymous-deny`) answers an anonymous caller
  // `401 UNAUTHENTICATED` "on every path the domain does not serve", which is a
  // sub-path claim, not a verb list: the dispatcher domain matches the whole
  // `/share-links` segment, and on the standalone server `plugin-sharing`'s
  // `registerShareLinkRoutes` mounts `${base}/*` for every verb, after the five
  // rows above, so the family's door answers every request under the base. The
  // rows above stay exact and keep their own dispositions.
  { route: '* /share-links/**', domain: '/share-links', disposition: 'server-only',
    note: 'refusal-only catch-all for every verb and every path the five routes do not serve: anonymous 401 UNAUTHENTICATED, signed-in 404' },

  // ── packages ──────────────────────────────────────────────────────────────
  // [#17431] The `/packages` READ rows carry a `responseSchema` again: the
  // #14242 authoring-vs-assembled manifest stage mismatch that kept `GET
  // /packages` blank through #16781 is declared rather than widened, and both
  // directions are covered in
  // `domains/packages-read-delete-response-conformance.test.ts`. Each row's
  // note records what its declaration does NOT carry.
  { route: 'GET /packages', domain: '/packages', disposition: 'sdk', client: 'packages.list',
    responseSchema: 'ListInstalledPackagesResponseSchema',
    note: 'The schema names the WHOLE BODY here, envelope included (`BaseResponseSchema.extend({ data })`), not the `data` alone its lifecycle siblings above declare. This row was blank until now as a MEASURED verdict: an earlier contract review had added `hasMore`, but every row was still typed `InstalledPackageSchema`, whose `manifest` is the AUTHORING-stage `ManifestSchema` (`objects` = glob patterns), while a `defineStack()` host installs the ASSEMBLED body (`objects` = object definitions) — the stage mismatch the comment above names. It is filled by following that ruling one layer up: the API protocol declares `AssembledInstalledPackageSchema` and binds both read responses to `InstalledPackageAtEitherStageSchema`, a union over the two whole CLOSED stage declarations — neither stage widened, and a row belonging to neither still refused. Fillable because `domains/packages-read-delete-response-conformance.test.ts` drives THIS handler and parses the payload it answers on BOTH authoring paths. ⚠️ The declaration is a strict SUBSET of the wire: each row also carries `writable`, this door\'s own computed verdict and not a declared record field, which a declared parse therefore strips — asserted by name in the same file rather than fixed' },
  { route: 'POST /packages', domain: '/packages', disposition: 'sdk', client: 'packages.install' },
  { route: 'GET /packages/:id', domain: '/packages', disposition: 'sdk', client: 'packages.get',
    responseSchema: 'GetInstalledPackageResponseSchema',
    note: 'Same schema shape as the list row above (WHOLE BODY, envelope included) over the same projection — `toPackageResponse` + `withWritableVerdict`, one expression serving two doors. Bound to the same two-stage declaration and covered in `domains/packages-read-delete-response-conformance.test.ts`, which drives THIS handler on both authoring paths. ⚠️ Same measured residue: the door also serves `writable`, which the schema does not carry and a declared parse strips — asserted by name' },
  { route: 'DELETE /packages/:id', domain: '/packages', disposition: 'sdk', client: 'packages.uninstall',
    responseSchema: 'UninstallPackageApiResponseSchema',
    note: 'The schema names the WHOLE BODY here, envelope included (`BaseResponseSchema.extend({ data })`), not the `data` alone its lifecycle siblings above declare. Fillable because `domains/packages-read-delete-response-conformance.test.ts` drives THIS handler and parses the payload it answers, on both authoring paths — the row carries no manifest, so the authoring-vs-assembled manifest stage mismatch that kept `GET /packages` blank never reached it. ⚠️ The declaration is a strict SUBSET of the wire: the door also serves `registryRemoved` and `persisted`, which the schema does not carry and a declared parse therefore strips. That residue is asserted by name in the same file rather than fixed — deleting live keys from a published payload is a wire removal, and widening the schema is a `packages/spec` change. See the `GET /packages` row above for the stage mismatch and its ruling' },
  { route: 'PATCH /packages/:id/enable', domain: '/packages', disposition: 'sdk', client: 'packages.enable' },
  { route: 'PATCH /packages/:id/disable', domain: '/packages', disposition: 'sdk', client: 'packages.disable' },
  { route: 'PATCH /packages/:id', domain: '/packages', disposition: 'sdk', client: 'packages.update' },
  { route: 'POST /packages/:id/publish', domain: '/packages', disposition: 'sdk', client: 'packages.publish',
    responseSchema: 'PackagePublishResultSchema',
    note: 'dispatch() answers through the { success, data } envelope, so the named schema is the `data` — `MetadataManager.publishPackage`\'s declared return, whose exact schema already existed in spec `system/metadata-persistence.zod.ts` and is re-exported into `/api`, never declared there a second time. Conformance: spec `api/package-lifecycle.test.ts`' },
  { route: 'POST /packages/:id/publish-drafts', domain: '/packages', disposition: 'sdk', client: 'packages.publishDrafts',
    requestSchema: 'PublishPackageDraftsRequestSchema',
    responseSchema: 'PublishPackageDraftsResponseSchema',
    note: 'dispatch() answers through the { success, data } envelope, so the named schema is the `data` — the protocol result AFTER the door\'s own mutations (seedApplied back-fill, ADR-0045 unhiddenApps/unhideError, rebindError). Fillable because packages-publish-drafts-response-conformance.test.ts drives THIS handler and parses the payload it answers; the producer half is pinned in objectql\'s publish-package-drafts-response-conformance.test.ts. `probes` is modeled in the declaration (`BuildProbeReportSchema`), since the console\'s publish-health line reads fields of it. `requestSchema` is the body the door reads (a present body that is not a JSON object is refused 400 VALIDATION_ERROR with the schema\'s own whole-body issue, an absent one publishes with no note; `message`, parsed with the schema\'s own member so a non-string note is refused 400 VALIDATION_ERROR before anything is published; `backfill`, judged by the protocol; a body `actor` is ignored, so the schema strips unknown keys rather than refusing them), filled because packages-publish-drafts-request-conformance.test.ts drives THIS handler and pins what each body member does' },
  { route: 'POST /packages/:id/discard-drafts', domain: '/packages', disposition: 'sdk', client: 'packages.discardDrafts',
    responseSchema: 'DiscardPackageDraftsResponseSchema',
    note: 'Enveloped — the named schema is the `data`: `discardPackageDrafts`\'s declared return, transcribed describe-only. Conformance: spec `api/package-lifecycle.test.ts`' },
  { route: 'GET /packages/:id/commits', domain: '/packages', disposition: 'sdk', client: 'packages.listCommits',
    responseSchema: 'ListPackageCommitsResponseSchema',
    note: 'Enveloped — the named schema is the `data`. The producer (`listCommits`) returns a BARE array; the `{ commits }` wrapper is minted at THIS handler (`domains/packages.ts`) and the schema declares it as the handler\'s own. Conformance: spec `api/package-lifecycle.test.ts`' },
  { route: 'POST /packages/:id/commits/:commitId/revert', domain: '/packages', disposition: 'sdk', client: 'packages.revertCommit',
    requestSchema: 'RevertPackageCommitRequestSchema',
    responseSchema: 'RevertPackageCommitResponseSchema',
    note: 'Enveloped — the named schema is the `data`: `revertCommit`\'s declared return, transcribed describe-only. Conformance: spec `api/package-lifecycle.test.ts`. `requestSchema` is the body the door reads (ADR-0067 D3): `laterEdits` and `findingSet`, each handed to the producer as sent and refused 400 `VALIDATION_ERROR` when it is not what the schema declares; a body that is no object and every other member are not read (a body `actor` is ignored), so the schema strips unknown keys. The producer\'s `409 COMMIT_REVERT_CONFIRMATION_REQUIRED` is answered with `CommitRevertConfirmationDetailsSchema` as `error.details`. Pinned in `domains/packages-commit-revert-request.test.ts`, which drives THIS handler' },
  { route: 'POST /packages/:id/rollback', domain: '/packages', disposition: 'sdk', client: 'packages.rollback',
    responseSchema: 'RollbackToPackageCommitResponseSchema',
    note: 'Enveloped — the named schema is the `data`: `rollbackToPackageCommit`\'s declared return, the ADR-0067 COMMIT rollback. Fillable only after the retirement of `PackageRollbackResponseSchema` + `PackageApiContracts.rollbackPackage`, the VERSION-rollback declaration the spec had falsely bound to this exact path. Conformance: spec `api/package-lifecycle.test.ts`' },
  { route: 'POST /packages/:id/revert', domain: '/packages', disposition: 'sdk', client: 'packages.revert' },
  // [#28914] The whole-deployment export: every installed package as installable packages, in one read.
  { route: 'GET /packages/export', domain: '/packages', disposition: 'sdk', client: 'packages.exportAll',
    responseSchema: 'PackageExportBundleSchema',
    note: 'Enveloped — the named schema is the `data`: `{ packages }`, each entry exactly what `GET /packages/:id/export` answers (`assemblePackageManifest`, the one producer), for every registry row whose `source` is not `code`, disabled ones included, in ADR-0141 D5 dependency order (`orderHydrationBatch`, so a `.custom` pair follows its base). Same read gate as the per-package export; closed query set (none: a parameter is refused 400 `VALIDATION_ERROR` naming it); whole or absent (a package whose export cannot be assembled fails the read, naming it). Matched ahead of `GET /packages/:id`; `export` is never a package id. Pinned in `domains/packages-export-bundle.test.ts`, which drives THIS handler and parses the payload through the response schema; the round trip onto a fresh runtime is the dogfood `package-export-bundle-round-trip.dogfood.test.ts`' },
  // [#42129] The package list slimmed to what the Console's entry gate and Studio's pages read, with its validator.
  { route: 'GET /packages/summary', domain: '/packages', disposition: 'server-only',
    responseSchema: 'ListPackageSummariesResponseSchema',
    note: 'Slim listing consumed by the Console\'s app → Studio entry gate and Studio\'s and Setup\'s pages directly (the `GET /meta/types` precedent); SDK callers read `packages.list`, whose rows carry these members and more. Enveloped — the named schema is the `data`: every registry row the full list carries, kernel packages included, each projected onto `manifest.{id,name,scope,namespace,version}`, the `writable` verdict and, where the package restricts its types, `admittedTypes`. Served `Cache-Control: private, no-cache` with a weak `ETag` hashed from the answer sent (`representationEtag`), a matching `If-None-Match` answered `304` with no body; never a registry counter (ADR-0156 D2). Same read gate as `GET /packages`, asked first (a refused caller is 403 with or without a validator); closed query set (none). Mounted ahead of `GET /packages/:id` (literal segment, the `GET /packages/export` precedent), and the domain matches it ahead of `:id` too; `summary` is never a package id. Pinned in `domains/packages-summary-read-42129.test.ts`, which drives THIS handler and parses the payload through the response schema' },
  { route: 'GET /packages/:id/export', domain: '/packages', disposition: 'sdk', client: 'packages.export',
    responseSchema: 'PackageExportManifestSchema',
    note: 'Enveloped — the named schema is the `data`: the ADR-0070 portable manifest. Four fixed keys (`id`, `name`, `version`, `label?`) plus an OPEN catch-all — the remaining keys are registry-derived per metadata type present, deliberately not enumerated (freezes nothing). Conformance: spec `api/package-lifecycle.test.ts`' },
  // [#28411, ADR-0146 D8 item 4] The per-package customization read.
  { route: 'GET /packages/:id/customizations', domain: '/packages', disposition: 'sdk', client: 'packages.customizations',
    responseSchema: 'GetPackageCustomizationsResponseSchema',
    note: 'Enveloped — the named schema is the `data`. A new route whose declaration is its contract, not a transcription: for an installed base, its `.custom` pair\'s served overrides (the served-override predicate the effective read asks, never re-derived), the fields, validations and indexes the pair\'s object extensions add to objects the base owns, each whole arrangement those extensions write (`fieldGroups`, `relatedLists`, `actionLayout`: one entry per object and key, named, never copied), the base\'s `active: false` activation-ledger rows, and every field and flow another package contributes to the base\'s objects, each entry naming its package, with each list\'s length. Same read gate and 404 wording as `GET /packages/:id`; closed query set (none), declared with the path id in `GetPackageCustomizationsRequestSchema` (no `requestSchema` here: that field names a JSON body, and a GET reads none); a `.custom` id refused 400 `VALIDATION_ERROR` naming its base; no pair answers empty lists and never creates one. Pinned in `domains/packages-customizations.test.ts`, which drives THIS handler over the real protocol and parses the payload through the response schema' },
  // [ADR-0084 amendment of 2026-11-26] The move door: a selection of loose items into one package.
  { route: 'POST /packages/:id/move-in', domain: '/packages', disposition: 'sdk', client: 'packages.moveIn',
    requestSchema: 'MoveIntoPackageRequestSchema',
    responseSchema: 'MoveIntoPackageResponseSchema',
    note: 'Enveloped — the named schema is the `data`. A new route whose declaration is its contract: the body is parsed with `MoveIntoPackageRequestSchema` (strict; a body it refuses answers 400 VALIDATION_ERROR naming the member, nothing moved), the query set is closed and empty. Whole or nothing: every item goes through the delete door (storage kept, the version the judgement read named) and the save door into the target; items other than objects run inside one transaction, objects one by one just before it, outside it, because an object\'s save syncs its storage. A refusal moves back what had moved (the registry and the mutation signal replayed at both addresses) and answers 422 with the first item\'s own save-door code in `error.code` and the whole answer (`outcome: refused`, every item\'s refusal) in `error.details`; a failure that is not a refusal, or an undo that does not complete, answers a 500 fault instead. `dryRun` answers the judgement made before any door runs, calling no door, with `outcome: would_move`. Gates as the package write doors: manage-metadata, the wall, the knowledge-source gate on the target, a read-only package refused 422 before the protocol; and each selected item\'s type is judged as a write of that type (403 for `datasource` without manage-platform-settings, `knowledge_source` without manage-knowledge-sources, and the stored knowledge source\'s own admission). Pinned in `qa/dogfood/test/package-move-in.dogfood.test.ts`, which drives THIS route and parses the payload through the response schema' },
  { route: 'POST /packages/:id/duplicate', domain: '/packages', disposition: 'sdk', client: 'packages.duplicate',
    responseSchema: 'DuplicatePackageResponseSchema',
    note: 'Enveloped — the named schema is the `data`: `duplicatePackage`\'s declared return, transcribed describe-only. ⚠ `data.success` is the operation\'s verdict; the envelope `success` is transport-level and true even for a partial/empty duplicate (a console that read the envelope `success` reported a partial or empty duplicate as done). The SOURCE must be a writable base: a code-loaded or platform/marketplace source is refused 422 `DUPLICATE_SOURCE_NOT_A_BASE` (`requireDuplicableSource`, `domains/packages.ts`), BEFORE the protocol call and therefore before the target package record is minted — `duplicatePackage` installs that record ahead of its copy loop, so refusing any later still left a real, listed, empty shell package behind. ADR-0070 D4 is declared-and-not-built and its object is a BASE, so cloning a code package\'s items would EXTEND D4 rather than implement it; the unbuilt case refuses loudly instead of answering 200 with `copiedCount: 0`, which no caller could tell from a base that really is empty. An empty WRITABLE base still answers 200 / `copiedCount: 0` — that read happened and found nothing. Pinned in `domains/packages-readonly-gate.test.ts`. Conformance: spec `api/package-lifecycle.test.ts`' },
  { route: 'POST /packages/:id/ensure-customization', domain: '/packages', disposition: 'sdk', client: 'packages.ensureCustomization',
    responseSchema: 'EnsureCustomizationPackageResponseSchema',
    note: 'ADR-0146 D3 — the ONE creation path of a base\'s paired customization package `<id>.custom`. Enveloped — the named schema is the `data`: `ensureCustomizationPackage`\'s declared return; `201` when the call created the pair, `200` when it was already installed (returned unchanged). The route reads NO body (the base is the path\'s `:id`; a body carrying keys is refused 400) and no query parameter, so no `requestSchema` is named here: `EnsureCustomizationPackageRequestSchema` is the PROTOCOL verb\'s request, parsed by its producer. Gated as the install door is — `manage_metadata`, then the walled refusal (a tenant administrator under `group` / `isolated` is refused 403). Conformance: `domains/packages-ensure-customization.test.ts` drives THIS handler over the real protocol and registry and parses each answer through the schema; spec `api/package-lifecycle.test.ts`' },
  { route: 'POST /packages/ensure-organization-customization', domain: '/packages', disposition: 'sdk', client: 'packages.ensureOrganizationCustomization',
    responseSchema: 'EnsureOrganizationCustomizationPackageResponseSchema',
    note: 'ADR-0146 D3 (as amended 2026-12-09) — the ONE creation path of the deployment\'s organization customization package (`com.objectstack.organization-customization`, namespace `org_customization`, one per deployment). Enveloped — the named schema is the `data`: `ensureOrganizationCustomizationPackage`\'s declared return; `201` when the call created the package, `200` when it was already installed (returned unchanged). The route reads NO body (a body carrying keys is refused 400) and no query parameter, so no `requestSchema` is named here: `EnsureOrganizationCustomizationPackageRequestSchema` is the PROTOCOL verb\'s request, parsed by its producer. A package under the id that does not declare the namespace is refused 409 and never adopted; the namespace held by another package 422 `NAMESPACE_CONFLICT`. Gated as the install door is — `manage_metadata`, then the walled refusal (a tenant administrator under `group` / `isolated` is refused 403). Conformance: `domains/packages-ensure-organization-customization.test.ts` drives THIS handler over the real protocol and registry and parses each answer through the schema; spec `api/package-lifecycle.test.ts`' },

  // ── automation ────────────────────────────────────────────────────────────
  { route: 'POST /automation/trigger/:name', domain: '/automation', disposition: 'sdk', client: 'automation.trigger',
    note: 'legacy verb-first shape; duplicates execute() against a different URL — candidates for consolidation' },
  // `GET /automation` (flow list, `automation.list`) — RETIRED by #19543 (door ④):
  // unmounted, and the flow list is `GET /meta/flow`. No row, because nothing serves it.
  // `POST /automation` (flow create, `automation.create`) — RETIRED by #38174
  // (ruling 7234518908, Q-g C): unmounted; a new flow is created by
  // `PUT /meta/flow/:name?package=` (ADR-0070 D1). No row, because nothing serves it.
  { route: 'GET /automation/actions', domain: '/automation', disposition: 'sdk', client: 'automation.listActions' },
  { route: 'GET /automation/connectors', domain: '/automation', disposition: 'sdk', client: 'automation.listConnectors' },
  // [#27237] The connector credential door (ruling A on #27230): an administrator
  // fills the value a declarative connector's `auth.credentialRef` names. The
  // store's `value` is a #7799 `Field.secret`; the posture refusal is S1 on #27230.
  { route: 'GET /automation/connectors/credential-refs', domain: '/automation', disposition: 'server-only',
    note: "Every `credentialRef` a declared provider-bound connector instance names, plus every stored reference no installed package declares any more, each with its `status` (`set` / `missing` / `rejected`), its `source` (`env` / `object` / `vault` / null), whether this door may write it, and the instances naming it with their registry state. ⛔ Never a value: the store is `sys_connector_credential`, whose `value` is a `Field.secret`, and this listing reads only its bookkeeping columns. ⚑ `manage_metadata`, the gate the flow definition writes ask, fail-closed, only `isSystem` bypassing; then, under the `group` / `isolated` postures, refused 403 naming the posture for every caller — environment-level credentials only. Closed query set: none. NOT JS-SDK surface on this leg: the driver is the Console's connector credential page, a console surface that calls the platform API directly. Adding a client method reclassifies this row to `sdk`. Pinned in `domains/automation-connector-credential-door.test.ts`" },
  { route: 'PUT /automation/connectors/credential-refs/:ref', domain: '/automation', disposition: 'server-only',
    note: "Store the value for one declared reference, then reconcile: every instance naming it re-materializes without a restart. Body is the closed `{ value }`. Answers the reference's listing entry after the reconcile, never the value. Refused, before anything is written: an undeclared reference 404 `RESOURCE_NOT_FOUND`, one an environment variable of the same name supplies 409 `RESOURCE_CONFLICT` (env wins in the chain, so a stored value would never be read), an empty or oversized value, one starting with `secret:` (the data engine would store it as a handle to another secret) or an unknown body key 400 `VALIDATION_ERROR`, and no crypto provider 503 `SERVICE_UNAVAILABLE`. Writes in one process run one at a time, with their reconcile; a concurrent first write from another replica answers 409 `RESOURCE_CONFLICT`. Same gates and SDK posture as the GET row above. Pinned in `domains/automation-connector-credential-door.test.ts`" },
  { route: 'DELETE /automation/connectors/credential-refs/:ref', domain: '/automation', disposition: 'server-only',
    note: "Remove the stored value for one reference, then reconcile: every instance naming it is torn down and registered degraded, naming the reference. 404 `RESOURCE_NOT_FOUND` when nothing is stored for it. Same gates and SDK posture as the GET row above. Pinned in `domains/automation-connector-credential-door.test.ts`" },
  // ADR-0143 D5 — the connector connection door: a holder of the organization-
  // scoped `manage_connector_connections` connects an `oauth2`
  // `authorization_code` instance for their organization (Q1 = A). The
  // store is `sys_connector_connection`, whose refresh token is a `Field.secret`.
  { route: 'GET /automation/connectors/:name/connection', domain: '/automation', disposition: 'server-only',
    note: "The caller's organization's connection of one declared `oauth2` `authorization_code` instance: `status` (`not_connected` / `connected` / `reconnect_required`), its reason, the granted scopes, the access token's expiry, who connected it and, for an instance declaring `clientSource: 'installer'`, `client: { source, clientId, hasSecret }`. ⛔ Never a token or a client secret. Refused: an undeclared instance 404 `RESOURCE_NOT_FOUND`; one whose auth is not that grant, or a caller with no organization, 400 `VALIDATION_ERROR`. ⚑ `manage_connector_connections`, the organization-scoped capability (ADR-0143 D5), fail-closed, only `isSystem` bypassing; the platform-scoped `manage_metadata` does not admit a caller. No walled refusal, since a connection belongs to its organization. Closed query set: none. NOT JS-SDK surface on this leg: the driver is the Console's Connect / Reconnect flow (ADR-0143 S4). Pinned in `domains/automation-connector-connection-door.test.ts`" },
  { route: 'POST /automation/connectors/:name/connection', domain: '/automation', disposition: 'server-only',
    note: "Begin connecting (or reconnecting) the instance for the caller's organization: answers `{ authorizationUrl, expiresAt }`, the vendor URL carrying a fresh `state` and an `S256` PKCE challenge. Nothing is written to the connection record until the callback completes; the pending authorization (verifier included) waits ten minutes in the cluster KV, or in process on a single node, sealed (AES-256-GCM) under a key derived from the raw `state`, which the server keeps only as a digest. The redirect URI is the deployment's (`OS_AUTH_URL` / `OS_BASE_URL`, or the plugin option), never the request's — 503 `SERVICE_UNAVAILABLE` when there is none. Closed body set: `{ clientId, clientSecret? }`, the OAuth client an administrator registered with the vendor for an instance declaring `clientSource: 'installer'` (ADR-0143 D2.1); no body, or `{}`, begins with no client. Refused 400 `VALIDATION_ERROR`, naming keys only and never repeating a value: a body key other than `clientId` / `clientSecret` (or a non-object body, or a `clientSecret` without its `clientId`); an installer instance begun with no client (the message names the vendor registration step and the redirect URI to register); a client offered to an instance that declares its own or leaves it to MCP dynamic registration. The secret is kept only encrypted in the connection record, never answered back. Same refusals, gates and SDK posture as the GET row above. Pinned in `domains/automation-connector-connection-door.test.ts`" },
  { route: 'DELETE /automation/connectors/:name/connection', domain: '/automation', disposition: 'server-only',
    note: "Revoke the caller's organization's connection: the row is removed, the cached access token dropped, and the instance re-judged — its next dispatch there is refused 'not connected'. ⚑ Local only: no RFC 7009 revocation is sent to the vendor, because no revocation endpoint is known for the instance (the auth declares none; ADR-0143 S2 discovery would supply one), so the refresh token stays valid at the vendor until it expires or is revoked there. 404 `RESOURCE_NOT_FOUND` when it was not connected; 503 `SERVICE_UNAVAILABLE` when the connection store cannot be read. Same gates and SDK posture as the GET row above. Pinned in `domains/automation-connector-connection-door.test.ts`" },
  { route: 'GET /automation/connectors/oauth/callback', domain: '/automation', disposition: 'server-only',
    note: "The authorization server's redirect (ADR-0143 D5). Closed query set: `code`, `state`, `error`, `error_description`, `error_uri`, `iss`; an unknown or repeated one is 400 `VALIDATION_ERROR`. The `state` is taken once and must have been begun by the same user in the same organization, else 400 before any code is exchanged; an `error` answer is 400 naming its registered code only. The code is exchanged with the PKCE verifier and the connection stored; answers the connection's status. 503 when the token endpoint cannot be reached. Same capability gate as the rows above (`manage_connector_connections`): the browser landing here is the administrator's. Pinned in `domains/automation-connector-connection-door.test.ts`" },
  { route: 'GET /automation/_status', domain: '/automation', disposition: 'sdk', client: 'automation.getRuntimeStatus' },
  // [#35928] The record-update preview: which flows a proposed update of one record would start.
  { route: 'POST /automation/_record-starts', domain: '/automation', disposition: 'sdk', client: 'automation.listRecordUpdateStarts',
    requestSchema: 'RecordUpdateStartsRequestSchema',
    responseSchema: 'RecordUpdateStartsResponseSchema',
    note: "Ruling record 7073655354: a caller who can READ the record is answered the flows the proposed update would start, each as `{ name, label, startsApproval }` — no description, condition, node or link; hooks are never listed (ADR-0077 §2); no new capability. Body `RecordUpdateStartsRequestSchema` (`{ object, recordId, changes }`, closed; 400 `VALIDATION_FAILED` on the member). No query parameter is read, so any is refused 400 `VALIDATION_ERROR`. The record is read AS THE CALLER through the `/data` door's own `get` (`callData`), so an object the caller may not address or a record they cannot read answers that read's refusal (404 `RECORD_NOT_FOUND`, the same as an absent id) and the engine is never asked; a read that answers no record is refused the same 404. Every `changes` key must be a declared field of the object (the registry object's own `fields` key; the request schema also holds each key to the field-name grammar), else 400 `VALIDATION_FAILED` on `changes.KEY` and the engine is never asked. The engine (`IAutomationService.listRecordUpdateStarts`) lists enabled flows armed on a record-change trigger of the object whose token binds an update (the spec's `recordChangeTriggerFiresOnUpdate`) and whose start condition holds — the ONE start-condition gate a run passes — for the stored row with `changes` applied against the stored row; a condition it cannot evaluate is not listed; nothing runs or is written. An engine without the optional member answers 501. The domain-wide anonymous floor answers 401 first. Pinned in `domains/automation-record-update-starts.test.ts`" },
  // [ADR-0153 D4] The purge of one mapping's synced rows, step 2 of an organization's deletion.
  { route: 'POST /automation/_sync-purge', domain: '/automation', disposition: 'sdk', client: 'automation.purgeSyncedRows',
    requestSchema: 'PurgeSyncedRowsRequestSchema',
    responseSchema: 'PurgeSyncedRowsResponseSchema',
    note: "Removes, for good, the rows one mapping wrote into a `synced` object, in the CALLER'S CURRENT organization only: the organization is the execution context's `tenantId`, never a request member, and a request with none is refused 403 `PERMISSION_DENIED`. Gate, ahead of the service probe and of any body check: the `setup.write` capability (403 `PERMISSION_DENIED`, fail-closed, a system context included), a delegated caller (agent, AI service account, OAuth token, API key) is refused by name whatever it holds, and so is a request no session admitted. Body `PurgeSyncedRowsRequestSchema` (closed: `{ object, mapping }` and exactly one of `package`, a package id or `_env`, and `withoutPackage: true`, the rows that name no package; or `{ object, withoutSource: true }`, the rows that name no mapping; 400 `VALIDATION_FAILED` on the member); no query parameter is read. Answers 202 with the `sys_sync_run` id once nothing can refuse the start; the rows go in the background, in batches. Refused with nothing removed: 404 `RESOURCE_NOT_FOUND` for an unregistered object, 400 `VALIDATION_ERROR` for one that is not `synced`, has no organization column or is bound to an external table, 409 `RESOURCE_CONFLICT` while a pull or another purge of the mapping is open, 409 `DELETE_RESTRICTED` naming the rows a record still references, 503 `SERVICE_UNAVAILABLE` with no run record to write. With plugin-audit, a start writes one run-level `sys_audit_log` row; a write that fails is logged, not retried. An engine without the optional member answers 501. The domain-wide anonymous floor answers 401 first. Pinned in `domains/automation-sync-purge.test.ts` and `services/service-automation/src/sync-purge.test.ts`" },
  // [ADR-0153 D7] One pull job, started outside its schedule.
  { route: 'POST /automation/_sync-run', domain: '/automation', disposition: 'sdk', client: 'automation.runPullJob',
    requestSchema: 'RunPullJobRequestSchema',
    responseSchema: 'RunPullJobResponseSchema',
    note: "Starts one job that declares a `pull`, now, in the CALLER'S CURRENT organization: the organization is the job's own and must be the execution context's `tenantId`, never a request member; a job of another organization is refused 403 `PERMISSION_DENIED` without naming it. Gate, ahead of the service probe and of any body check: the one `POST /automation/_sync-purge` has (`domains/automation-sync-gate.ts`). Body `RunPullJobRequestSchema` (closed: `{ package, job }`, `package` a package id or `_env`; 400 `VALIDATION_FAILED` on the member); no query parameter is read. Answers 202 with the `sys_sync_run` id once every check ahead of the first read of the source passed; the pull goes on in the background. It runs where the deployment runs nothing on a schedule, and `data.scheduled` says so; where the HOST turned scheduled work off it is refused 409 `RESOURCE_CONFLICT` with the host's reason (`details.reason` `sync_off_by_host`). Refused with nothing read: 404 `RESOURCE_NOT_FOUND` for a job no switched-on package or environment holds, 400 `VALIDATION_ERROR` for one with no `pull`, 409 `RESOURCE_CONFLICT` for a disabled one, a name its package declares twice, or while a pull or a purge of its mapping runs, 422 for one that is not valid or declares no organization under a walled posture, and the pull's own refusals. An engine without the optional member answers 501. The domain-wide anonymous floor answers 401 first. Pinned in `domains/automation-sync-run.test.ts`" },
  // The test read of a connector source, before a mapping is saved.
  { route: 'POST /automation/_source-trial', domain: '/automation', disposition: 'sdk', client: 'automation.trialConnectorSource',
    requestSchema: 'ConnectorSourceTrialRequestSchema',
    responseSchema: 'ConnectorSourceTrialResponseSchema',
    note: "Reads the first page of one declared `rest` or `openapi` connector and tries its second, for a builder who has not saved a mapping yet, in the CALLER'S CURRENT organization (the execution context's `tenantId`, never a request member). Gate, ahead of the service probe and of any body check: the one `POST /automation/_sync-run` has (`domains/automation-sync-gate.ts`) with `manage_metadata` beside `setup.write`, then the walled refusal of a metadata write: whoever may test may also save and start the sync. Body `ConnectorSourceTrialRequestSchema` (closed: no method, header or body member; 400 `VALIDATION_FAILED` on the member); no query parameter is read. Only a read is sent: `GET` on a `rest` connector, an action declared `effect: 'read'` on an `openapi` one (else 400, `details.reason` `action_not_read`). At most 2 calls, each of which the connector may send again after a 429, a 5xx or a network failure, 30 seconds in all, and 20 sample records with long text cut. Writes one log line, never a value: no record, no `sys_sync_run` row, no read position. Answers 200 whenever the source was asked, whatever it answered (`data.outcome`); an error means it was not: a connector the package does not reach or a pull could not read, an input the action refuses, or 409 `RESOURCE_CONFLICT` (`trial_running`) while the same person's last test of the connector still waits. An engine without the optional member answers 501. The domain-wide anonymous floor answers 401 first. Pinned in `domains/automation-source-trial.test.ts` and `services/service-automation/src/connector-source-trial.test.ts`" },
  { route: 'POST /automation/:name/trigger', domain: '/automation', disposition: 'sdk', client: 'automation.execute' },
  { route: 'POST /automation/:name/toggle', domain: '/automation', disposition: 'sdk', client: 'automation.toggle',
    note: "enablement, and since the 2026-08-23 ruling that enablement is an authoring write, `manage_metadata` gates it — the same `isFlowAuthoringWrite` door as `PUT /automation/:name` below, NOT a fourth copy of the policy. The definition-write gate deliberately left this one out as engine state and filed the question; the measurement is what settled it. No organization wall scopes the enabled bit: `toggleFlow` writes the ADR-0126 §7.2 activation ledger first — one deployment-wide `sys_metadata_activation` row per flow, keyed by `(metadata_type, name)`, carrying the flow's package id and no organization column — and only then updates the engine's in-process projection, which `getFlowRuntimeStates()` reads with no caller and no organization; the automation service is ONE instance per environment — so an unentitled tenant org owner switched a shipped flow off and an unrelated tenant in a different organization, plus the platform admin, read it off, in both directions. Disabling a shipped flow is equivalent to deleting it for as long as it stays off, and DELETE was already gated. ⚠️ BREAKING: 200 → 403 for callers without the capability. Fail-closed on an absent executionContext, an absent `systemPermissions` or an empty one, refusing 403 `PERMISSION_DENIED`, with only `isSystem` bypassing; the domain-wide anonymous floor still answers 401 first. The predicate excludes `POST /automation/trigger/:name` so a flow literally NAMED `toggle` keeps its execution door. Pinned in `domains/automation-write-capability-gate.test.ts` and `qa/dogfood/test/automation-toggle-tenant-scope.dogfood.test.ts`" },
  // [#20676, #28149] The ADR-0126 §7.1 clone door. Its domain arm landed with #12156 and
  // nothing mounted it until #20676, so the row and the mount arrive together.
  { route: 'POST /automation/:name/clone', domain: '/automation', disposition: 'sdk', client: 'automation.clone',
    requestSchema: 'CloneFlowRequestSchema',
    responseSchema: 'CloneFlowResponseSchema',
    note: "[ADR-0146 D4] \"New similar\" — copy a flow's whole definition under a NEW machine name, INTO A PACKAGE, switched off. Body `CloneFlowRequestSchema`: `{ name, label }` mandatory, `package` optional, closed (an undeclared key is refused 400 on that key; the door reads the member set off the schema). `package` given: an installed, writable package whose dependency closure holds the source's package (`newSimilarTargetRefusal`, `domains/new-similar-target.ts`: unknown or read-only 422 `WRITABLE_PACKAGE_REQUIRED`, outside the closure 409 `RESOURCE_CONFLICT`). Omitted: the source's paired customization package `<base>.custom`, `<base>` being the package the loader's set says ships the source, ensured through the protocol's `ensureCustomizationPackage` — the body of `POST /packages/:id/ensure-customization`, called in process, never re-implemented; a source no package ships has no pair and is refused 400 on `package`. ⛔ Never a package-less copy (ADR-0070 D5/D6). The copy is written `status: 'obsolete'`, so it never runs beside its original; its save is a first write (a row the target already holds under the name is refused 409, never overwritten). An unknown source answers 404, a taken name 409 `RESOURCE_CONFLICT`, a source holding a credential 409, a definition the engine refuses 400. The schema names the WHOLE BODY, envelope included (as the uninstall row's does): `data` is `{ flow, packageId, notice, noticeCode }`, `packageId` the package the copy landed in, the notice saying the copy is switched off and that references are not re-pointed, and `noticeCode` (`FLOW_CLONE_NOTICE_CODE`) naming that sentence so a console can translate it, `notice` staying the English fallback. ⛔ No ancestry on the definition or the response (ADR-0126 §9). ⚑ `manage_metadata` — the same `isFlowAuthoringWrite` door as `PUT /automation/:name` below, then the walled refusal (the gates the ensure door asks, so the in-process ensure creates nothing a caller could not create there); fail-closed, only `isSystem` bypassing, and the domain-wide anonymous floor answers an unidentified caller 401 first. ⛔ NOT the ADR-0126 §5 activation gate: a clone takes nothing away from any tenant. Conformance: `domains/automation-flow-clone-custom-package.test.ts` drives THIS handler over the real protocol, registry and store, parses each answer through `CloneFlowResponseSchema` and pins this row; the copy itself in `domains/automation-flow-clone.test.ts`; over HTTP in `qa/dogfood/test/automation-flow-clone-door.dogfood.test.ts`, the environment-scoped mount in `dispatcher-plugin.automation-clone-mount.integration.test.ts`" },
  { route: 'POST /automation/:name/runs/:runId/resume', domain: '/automation', disposition: 'sdk', client: 'automation.resume',
    note: "generic, so the SUSPENDED NODE gates it: a pause whose descriptor declares resumeAuthority:'service' — today `approval` / `approval_revise` — answers 403 here and continues only through its owning service (ApprovalService.decide), which authorizes and records the decision first. A node type that declares NO resumeAuthority answers 403 too, fail-closed: this door is an opt-in a descriptor states with 'any'. Screen/wait pauses are unaffected because they declare it; this route is the screen-flow runner's door. The node gate asks WHAT the run is parked on, never WHO is resuming, so the route also gates the CALLER on the screen read's own question: the run's own trigger identity, or the `sys_automation_run` read grant as the operator override — one predicate, `pausedRunStanding` in `domains/automation.ts`. Refused 403 `PERMISSION_DENIED` before the engine is reached, so nothing is consumed. Pinned in `domains/automation-resume-caller-gate.test.ts`" },
  { route: 'GET /automation/:name/runs/:runId/screen', domain: '/automation', disposition: 'sdk', client: 'automation.getScreen' },
  // [#13953] Cancel a suspended run (ADR-0044) — the maintainer ruling of 2026-09-05
  // (option A) on the two operator run-lifecycle verbs. The engine has carried both for
  // as long as either has existed with no way for an operator to reach them: no REST
  // route, no CLI command, and until the contract half landed (PR #16563, card #16495)
  // not on `IAutomationService` either. #15981 is the correction this gate is built on
  // at birth: the platform-operator test is the ADR-0095 rung, never the `positions[]`
  // name. #13909 is the parent card the repair verb belongs to; commit 266436a7f / #12156 are the
  // toggle and clone arms whose `trigger` exclusion this predicate copies; #5519 is the
  // anonymous floor that answers first.
  { route: 'POST /automation/:name/runs/:runId/cancel', domain: '/automation', disposition: 'server-only',
    note: "Cancel a suspended run (ADR-0044) — the maintainer ruling of 2026-09-05 (option A) gave the engine's two operator run-lifecycle verbs a door, because until the contract half landed neither was reachable by an operator at all: no REST route, no CLI command, and not on `IAutomationService`. Body is the closed `{ reason? }` envelope, relayed VERBATIM to the engine, which lands it on the terminal `cancelled` log's `error`. ⚑ ONE authority tier and it is the strictest one this domain has: the ADR-0095 D2/D3 posture RUNG (`posture === 'PLATFORM_ADMIN'` — NEVER `positions.includes('platform_admin')`, which `sys_user_position` lets a tenant mint), required UNCONDITIONALLY. ⛔ Not posture-conditional like the ADR-0126 §5 activation gate: that one falls open under `single` because `manage_metadata` still gates it there, and this door has no capability tier in front of it, so the same conditionality would open an operator verb to any authenticated caller on every single-organization deployment — looser than `resume`, whose `resumeAuthority` gate is fail-closed on every deployment. Fail-closed by construction: an absent executionContext, an absent posture or any other rung all reach the refusal, 403 `PERMISSION_DENIED` (ADR-0112); only `isSystem` bypasses, which is how plugin-approvals' in-process revise-window recall keeps working. The anonymous floor answers an unidentified caller 401 first. WHICH routes is one predicate, `isRunLifecycleWrite` in `domains/automation.ts`, read by the gate AND by both route arms so they cannot drift; it excludes `parts[0] === 'trigger'` so a flow literally NAMED `runs` keeps its legacy execution door. ⚠️ `:name` is READ, never VERIFIED — the existing, deliberate convention `resume` / `screen` / `getRun` already use on this domain: both arms dispatch the verb with `parts[2]` (the run id) alone and never check that the run recorded under it belongs to flow `parts[0]`, so any flow name reaches any run id by design, not by omission; the flow-scoped URL shape is not a scoping guarantee this door enforces. Answers 200 both ways — `cancelled: false` is idempotent success per the contract — but ⛔ never a BARE success: `false` is also what an UNREADABLE durable store answers, so the response carries a `notice` naming both readings (never a door that returns success while hiding the condition). The `true` notice states that `true` is NOT exclusive — the engine has no cancel-side compare-and-set, so overlapping cancels each answer `true` and each record the terminal log; this door keys no once-only side effect off it and says so on the wire. A service not declaring `cancelRun` (an OPTIONAL member) answers 501 `NOT_IMPLEMENTED`, ⛔ never a 200 and ⛔ never `{ handled: false }`. NOT JS-SDK surface on this leg, and that is stated rather than left as an open gap: the ruling charters a REST door for a platform operator holding only HTTP and explicitly declines a CLI command for want of pull, so this card declares no client method and implies none. ⚑ DECIDED, not merely deferred: https://github.com/objectstack-ai/objectstack/issues/16896#issuecomment-5595099733 rules that `client.automation.cancelRun` stays unadded because no operator has asked and an SDK method is a published surface that cannot be withdrawn cheaply — an inert method is worse than an absent one (ADR-0078) — reopening only when an operator or app repo asks for programmatic cancel, at which point this row reclassifies to `sdk`. Pinned in `domains/automation-run-lifecycle-door.test.ts`" },
  // [#13953] The repair verb's door — the exit from the `'stranded'` state #13937
  // shape 4 named and #13909 exists to measure. Its result is the inline structural
  // type PR #16563 landed in spec (card #16495 route (i)), whose `refusal?: string` is
  // the covariant widening the non-exhaustive status switch is a consequence of.
  { route: 'POST /automation/:name/runs/:runId/restore-suspension', domain: '/automation', disposition: 'server-only',
    note: "Put back the suspension a failed resume consumed — the repair verb for `AutomationResult.status: 'stranded'`, re-arming a run the platform recorded as terminally failed. Same gate, same predicate and same fail-closed absent-member 501 as the cancel row above; see it for the authority and why the rung is unconditional. Same `:name` convention too — this arm dispatches with `parts[2]` alone and never checks the run against flow `parts[0]`; not a defect, the same deliberate `resume` / `screen` / `getRun` shape the cancel row's note explains. The card's own reason this needed a permission model rather than a line of routing: a repair verb re-arms a terminally-failed run, so 'who may do this' is a real question and NOT the same answer as 'who may resume'. Body is the closed `{ reason? }` envelope; ⭐ `requestedBy` is filled from the AUTHENTICATED CALLER and is refused BY NAME in the body, so no operator can write another's name into the trace that records who re-armed the run. Refusals are answered as refusals — `RUN_NOT_FOUND` 404, `STORE_UNAVAILABLE` 503, and the run-state conflicts (`RESUME_IN_PROGRESS`, `RESTORE_IN_PROGRESS`, `RUN_SUSPENDED`, `RUN_COMPLETED`, `RUN_CANCELLED`, `NO_CONSUMED_SUSPENSION`) 409 — matching the statuses this same door already answers those conditions with on `resume`, ⛔ never a 200 carrying `restored: false`. ⚠️ The contract types the refusal as `refusal?: string`, a covariant widening of the engine's closed eight-member union, so that mapping is a NON-EXHAUSTIVE string switch by construction: an unrecognised code — or a `restored: false` carrying none — answers 500, ⛔ deliberately not one of the 409s, which would claim a diagnosis this door did not make. ⛔ The vocabulary is neither narrowed nor extended at this call site; closing it is a `packages/spec` card. The engine's code rides `details.refusal`, ⛔ never `details.code`, which would promote an unregistered member into the ADR-0112-closed `error.code`. NOT JS-SDK surface on this leg, for the cancel row's reason. ⚑ DECIDED there too: https://github.com/objectstack-ai/objectstack/issues/16896#issuecomment-5595099733 rules `client.automation.restoreSuspension` stays unadded until an operator or app repo asks for programmatic restore — only then does this row reclassify to `sdk`. Pinned in `domains/automation-run-lifecycle-door.test.ts`" },
  { route: 'GET /automation/:name/runs/:runId', domain: '/automation', disposition: 'sdk', client: 'automation.getRun' },
  { route: 'GET /automation/:name/runs', domain: '/automation', disposition: 'sdk', client: 'automation.listRuns' },
  { route: 'GET /automation/:name', domain: '/automation', disposition: 'sdk', client: 'automation.get' },
  { route: 'PUT /automation/:name', domain: '/automation', disposition: 'sdk', client: 'automation.update',
    note: "authored metadata, so `manage_metadata` gates it: a flow definition lives on the metadata plane (ADR-0106), and this door asks the capability every other door onto that plane asks. Fail-closed by construction — an absent executionContext, an absent `systemPermissions` or an empty one all fall through to the refusal, 403 with code `PERMISSION_DENIED` (ADR-0112); only engine self-invocation (`isSystem`, never settable from the wire) bypasses. WHICH routes is one predicate, `isFlowAuthoringWrite` in `domains/automation.ts` — this row, DELETE `/:name` below and `POST /:name/toggle`, with the execution doors (trigger / execute / resume) deliberately outside it. Updates a flow that exists: a new name answers 422 `WRITABLE_PACKAGE_REQUIRED` naming `PUT /meta/flow/:name?package=` (the create door `POST /automation` is retired). Pinned in `domains/automation-write-capability-gate.test.ts`" },
  { route: 'DELETE /automation/:name', domain: '/automation', disposition: 'sdk', client: 'automation.delete',
    note: "authored metadata, so `manage_metadata` gates it — the same `isFlowAuthoringWrite` door as `PUT /automation/:name` below, and the destructive member of the family: before the gate a tenant org owner WITHOUT the capability deregistered a registered flow, 200, and flow metadata is registered at ENVIRONMENT scope so the write crossed the tenant wall. Fail-closed on an absent executionContext, an absent `systemPermissions` or an empty one, refusing 403 `PERMISSION_DENIED`, with only `isSystem` bypassing" },
  // [#22773] The inbound hook's hosted door (segment 2 of ruling A on #22757).
  { route: 'POST /automation/hooks/:flowName/:hookId', domain: '/automation', disposition: 'public',
    note: 'the inbound hook a third-party sender posts a signed event through to start an `api` flow (ADR-0041 Tier 1). Session-less by design: the HMAC signature over the raw body, under the hook\'s own secret, is the only credential, and the trigger-api slot\'s ITriggerApiService.handleInboundHook verifies it before anything is enqueued. With its qualified spelling (the row below), the one route under /automation the domain\'s anonymous floor admits: the ADR-0069 allow-list\'s parameterised row (core auth-gate.ts, exactly these four segments, POST only) is read by the floor, the ADR-0069 gate and the membership gate\'s skip through one reading, and the domain hands the route to `domains/automation-hooks.ts` on the statement after the floor, ahead of every other /automation gate. Forwarded with its body UNREAD, the two path parameters decoded, the slot resolved per request, and the member\'s Response returned as it is. An absent slot or member answers 501 NOT_IMPLEMENTED, never ROUTE_NOT_FOUND; a body consumed before it got here is a transport fault, answered 500 and logged. Every other method on the path stays an ordinary /automation request at the floor. This is the door for a kernel with no raw app; a self-hosted kernel serves the same path from the trigger\'s raw-app mount, which never passes through the dispatcher. NOT JS-SDK surface: a sender is a third-party service, not a client of this SDK. Pinned in `domains/automation-hooks.test.ts`' },
  { route: 'POST /automation/hooks/:ns/:flowName/:hookId', domain: '/automation', disposition: 'public',
    note: '[ADR-0150 D5] The inbound hook named by its flow\'s namespace, or `_env`: the hosted door of the row above, admitted at the floor by the allow-list\'s second parameterised row (core auth-gate.ts, exactly these five segments, POST only, `:ns` never `runs`, whose verb and arity are the run-lifecycle doors of a flow named `hooks`), read through the same one reading and handed to `domains/automation-hooks.ts` as the bare route is. Served as that route once core\'s `admitInboundHookAddress` admits the qualifier (it names the package that ships the flow, from the engine\'s `packagedFlowOwner` and the registry\'s namespace table; `_env` a flow no package ships), judged before the signature is read. An address it does not admit gets the door\'s one refusal, `401 INVALID_SIGNATURE`, rendered by core as the trigger renders a bad signature, so the same bytes, answered only once its body has been read in full, as the member reads every post\'s body, so its timing is an admitted address\'s too (a consumed body is the same 500 on both, asked first); its cause goes to the server log only. NOT JS-SDK surface, as the row above. Pinned in `domains/automation-hooks.test.ts`' },
  { route: 'GET /automation/:ns/:name', domain: '/automation', disposition: 'sdk', client: 'automation.get',
    note: '[ADR-0150 D5] The addressed flow: `:ns` is an installed namespace or `_env`, read in the router\'s order (the grammar\'s literals, then `_env`, then an installed namespace; a sub-resource literal in the name position keeps its bare route, so `/automation/crm/runs` is the runs of the flow `crm`). The qualifier is stripped before every gate, so each gate judges the bare shape, and judged after them: served as the bare path when the bare name resolves to the namespace\'s one holder (its environment overlay included), else 404 when nothing there holds the name, or 409 `RESOURCE_CONFLICT` naming every candidate (two holders in the namespace, a name held only elsewhere, a bare name two packages hold). `_env` addresses the environment\'s own flow, or a name no package holds. Logic in `domains/automation-address.ts`. The SDK builds it from the bare row\'s method with a trailing `{ namespace }` (`automation.get(name, { namespace })`), and so every addressed flow row below that names a `client`.' },
  { route: 'PUT /automation/:ns/:name', domain: '/automation', disposition: 'sdk', client: 'automation.update',
    note: '[ADR-0150 D5] The addressed definition update, as the `GET /automation/:ns/:name` row; the bare `PUT /automation/:name` row\'s gates judge it.' },
  { route: 'DELETE /automation/:ns/:name', domain: '/automation', disposition: 'sdk', client: 'automation.delete',
    note: '[ADR-0150 D5] The addressed definition delete, as the `GET /automation/:ns/:name` row; the bare `DELETE /automation/:name` row\'s gates judge it.' },
  { route: 'POST /automation/:ns/:name/trigger', domain: '/automation', disposition: 'sdk', client: 'automation.execute',
    note: '[ADR-0150 D5] The addressed run, as the `GET /automation/:ns/:name` row.' },
  { route: 'POST /automation/:ns/:name/toggle', domain: '/automation', disposition: 'sdk', client: 'automation.toggle',
    note: '[ADR-0150 D5] The addressed enablement, as the `GET /automation/:ns/:name` row; the bare toggle row\'s gates judge it.' },
  { route: 'POST /automation/:ns/:name/clone', domain: '/automation', disposition: 'sdk', client: 'automation.clone',
    note: '[ADR-0150 D5] The addressed clone source, as the `GET /automation/:ns/:name` row; the bare clone row\'s gates and body judge it.' },
  { route: 'GET /automation/:ns/:name/runs', domain: '/automation', disposition: 'sdk', client: 'automation.listRuns',
    note: '[ADR-0150 D5] The addressed run list, as the `GET /automation/:ns/:name` row.' },
  { route: 'GET /automation/:ns/:name/runs/:runId', domain: '/automation', disposition: 'sdk', client: 'automation.getRun',
    note: '[ADR-0150 D5] The addressed run read, as the `GET /automation/:ns/:name` row.' },
  { route: 'POST /automation/:ns/:name/runs/:runId/resume', domain: '/automation', disposition: 'sdk', client: 'automation.resume',
    note: '[ADR-0150 D5] The addressed resume, as the `GET /automation/:ns/:name` row; the bare resume row\'s gates judge it.' },
  { route: 'POST /automation/:ns/:name/runs/:runId/cancel', domain: '/automation', disposition: 'server-only',
    note: '[ADR-0150 D5] The addressed cancel, as the `GET /automation/:ns/:name` row; the bare cancel row\'s gate judges it. server-only like the bare cancel row: the SDK has no cancel method.' },
  { route: 'POST /automation/:ns/:name/runs/:runId/restore-suspension', domain: '/automation', disposition: 'server-only',
    note: '[ADR-0150 D5] The addressed repair, as the `GET /automation/:ns/:name` row; the bare restore row\'s gate judges it. server-only like the bare restore row: the SDK has no restore method.' },
  { route: 'GET /automation/:ns/:name/runs/:runId/screen', domain: '/automation', disposition: 'sdk', client: 'automation.getScreen',
    note: '[ADR-0150 D5] The addressed screen read, as the `GET /automation/:ns/:name` row.' },
  { route: 'POST /automation/trigger/:ns/:name', domain: '/automation', disposition: 'sdk', client: 'automation.trigger',
    note: '[ADR-0150 D5] The legacy trigger door\'s addressed form, as the `GET /automation/:ns/:name` row.' },
  { route: 'GET /automation/connectors/:ns/:name/connection', domain: '/automation', disposition: 'server-only',
    note: '[ADR-0150 D5] The addressed connector connection: `:ns` an installed namespace or `_env`, judged as the `GET /automation/:ns/:name` row over the `connector` holders; served as the bare connection row, whose gates judge it.' },
  { route: 'POST /automation/connectors/:ns/:name/connection', domain: '/automation', disposition: 'server-only',
    note: '[ADR-0150 D5] The addressed begin, as the row above.' },
  { route: 'DELETE /automation/connectors/:ns/:name/connection', domain: '/automation', disposition: 'server-only',
    note: '[ADR-0150 D5] The addressed revoke, as the row above.' },

  // ── auth (better-auth passthrough) ────────────────────────────────────────
  { route: '* /auth/**', domain: '/auth', disposition: 'sdk', client: 'auth.me',
    note: 'wholesale delegate to the auth service. Not enumerable route-by-route HERE, but no longer unenumerated: plugin-auth/src/auth-route-ledger.ts carries the 55 SDK-reached routes plus the full mounted inventory, read off better-auth\'s live auth.api table' },
  // [#28709] Not a better-auth endpoint, so neither half of plugin-auth's ledger
  // can carry it: that ledger is held to better-auth's live table and to the
  // routes auth-plugin.ts mounts. Without this exact row the SDK method rests on
  // the `* /auth/**` family above, which `client-url-conformance` refuses.
  { route: 'GET /auth/me/permissions', domain: '/auth', disposition: 'sdk', client: 'auth.mePermissions',
    responseSchema: 'MePermissionsResponseSchema',
    note: "The caller's effective permissions, the body the console reads once per session for its whole permission layer: the whole body (no `{ success, data }` envelope), discriminated on `authenticated` (an anonymous caller is `{ authenticated: false }` at 200). ⚠️ Served by plugin-hono-server, NOT by `dispatch()`: `registerCurrentUserEndpoints` mounts it with `rawApp.get()` on the Hono app, ahead of plugin-auth's `/auth/*` catch-all, and the `/auth` domain here only relays a request to the auth service, which does not serve this path. So it never passes through the `IHttpServer` port and the live-mount parity gate pins it as unobservable. Conformance: `plugin-hono-server/src/current-user-endpoints-has-any-queue.test.ts` drives THIS handler and parses every body it provokes (full, degraded, closed, anonymous) through the strict `MePermissionsResponseSchema`; the client method over the real handler in `packages/client/src/auth-me-permissions.test.ts`" },

  // ── approvals action page (ADR-0043, the hosted door) ─────────────────────
  { route: 'GET /approvals/act', domain: '/approvals/act', disposition: 'public',
    note: 'the session-less ADR-0043 action page an e-mail / IM approve or reject link opens: renders the confirm page for the `token` query parameter and never decides. Forwarded unread to the approvals slot\'s IApprovalService.handleActionPage and its Response returned as it is; HEAD is answered as this GET with no body, as the self-hosted mount answers it. The token is the only credential (the ADR-0069 gate allow-lists the exact path, the membership gate skips it), and an absent slot or member answers 501 NOT_IMPLEMENTED, never ROUTE_NOT_FOUND. This is the door for a kernel with no raw app; a self-hosted kernel serves the same path from plugin-approvals\' raw-app mount, which never passes through the dispatcher. Pinned in `domains/approvals-act.test.ts`' },
  { route: 'POST /approvals/act', domain: '/approvals/act', disposition: 'public',
    note: 'the redemption half of the ADR-0043 action page: the `token` rides in the form body, so the request is forwarded with its body UNREAD (the @objectstack/hono catch-all leaves the raw request readable) to IApprovalService.handleActionPage, which decides as the approver the token binds. A body consumed before it got here is a transport fault, answered 500 and logged rather than shown to the approver as an invalid link. Same credential, absence and door notes as the GET row' },

  // ── background jobs (#45722) ──────────────────────────────────────────────
  { route: 'POST /jobs/run-again', domain: '/jobs/run-again', disposition: 'server-only',
    note: "the Setup button that runs a background job once more because its last run failed (`run_again` on sys_job and sys_job_run). First statement: the anonymous 401. Then a signed-in session only (an agent, an OAuth token and an API key are refused whatever they hold) with `manage_platform_settings`, the capability of both objects, 403 `PERMISSION_DENIED`, ahead of the body and the service. Body `{ job }` or `{ run }`, exactly one and closed (400 `VALIDATION_FAILED`); no query parameter is read. Bridged to the job slot's optional IJobService.runAgain on the request's own kernel: 202 with the new sys_job_run id once the run is on record, 404 / 409 / 503 with `details.reason` for a refusal (`details.newestRun` when the named run is not its job's newest), 501 where the service has no such member. No SDK method: code calls `replay()`." },
  // ── webhooks redeliver (the hosted door) ──────────────────────────────────
  { route: 'POST /webhooks/redeliver', domain: '/webhooks/redeliver', disposition: 'server-only',
    note: 'the operator button that sends a finished webhook delivery again. Forwarded with its JSON body UNREAD to the webhooks slot\'s IWebhookService.handleRedeliver, resolved per request (plugin-webhooks registers the slot at kernel:ready, only once its redelivery veto is installed), and the member\'s Response returned as it is: the member judges the caller from the request\'s own credentials through the auth service (401 UNAUTHENTICATED with no signed-in user, exactly as the self-hosted mount answers it), scopes the row to the caller\'s active organization and answers every refusal itself. No preamble-gate exemption: unlike /approvals/act the credential is the session, so the ADR-0069 auth gate and the project-membership gate both apply, which makes this door stricter than the self-hosted mount, never looser. An absent slot or member answers 501 NOT_IMPLEMENTED, never ROUTE_NOT_FOUND; a body consumed before it got here is a transport fault, answered 500 and logged. POST only: the member does not match the method, so no other method is claimed and the member never runs for one. This is the door for a kernel with no raw app; a self-hosted kernel serves the same path from plugin-webhooks\' raw-app mount, which never passes through the dispatcher. NOT JS-SDK surface: the self-hosted route it bridges has never been, and this door declares no client method. Pinned in `domains/webhooks-redeliver.test.ts`' },
  // ── webhooks test send (the hosted door, #40711) ─────────────────────────
  { route: 'POST /webhooks/test', domain: '/webhooks/test', disposition: 'server-only',
    note: 'the Setup button that sends one test delivery to a webhook\'s URL. Forwarded with its JSON body UNREAD to the webhooks slot\'s optional IWebhookService.handleTest, resolved per request, and the member\'s Response returned as it is: the member admits the same caller as redeliver (signed-in, ADR-0069 auth gate, update on sys_webhook), scopes the webhook to the caller\'s active organization and enqueues the test on the HTTP outbox, so the egress guard, signing and retry ledger all apply. Same gates as /webhooks/redeliver (no preamble-gate exemption). An absent slot or member answers 501 NOT_IMPLEMENTED, never ROUTE_NOT_FOUND; a body consumed before it got here is answered 500 and logged. POST only. A self-hosted kernel serves the same path from plugin-webhooks\' raw-app mount. NOT JS-SDK surface. Pinned in `domains/webhooks-test.test.ts`' },

  // ── comment doors (the hosted door) ───────────────────────────────────────
  { route: 'DELETE /comments/reactions/:id', domain: '/comments', disposition: 'server-only',
    note: 'the unreact door: a member removes their own comment reaction, and only theirs, with no object delete grant. Forwarded with its body UNREAD to the comments slot\'s ICommentDoorsService.handleCommentDoor, resolved per request (plugin-audit registers the slot in init), and the member\'s Response returned as it is: the member runs the very registration the self-hosted mount runs, so the caller (resolved from the request\'s own credentials, 401 with none), every refusal and every answer are the mount\'s. No preamble-gate exemption: the credential is the session, so the ADR-0069 auth gate and the project-membership gate both apply, which makes this door stricter than the self-hosted mount, never looser. An absent slot or member answers 501 NOT_IMPLEMENTED, never the dispatcher\'s 404 ROUTE_NOT_FOUND; a body consumed before it got here is a transport fault, answered 500 and logged. This is the door for a kernel with no http.server; a self-hosted kernel serves the same path from plugin-audit\'s own mount on its http.server, which never passes through the dispatcher. NOT JS-SDK surface here: the console\'s comment panel is the consumer, and the SDK gap is acknowledged once, on the mount\'s own ledger rows (plugin-audit comment-reaction-route-ledger.ts / comment-route-ledger.ts). Pinned in `domains/comments.test.ts`' },
  { route: 'PUT /comments/:id/resolution', domain: '/comments', disposition: 'server-only',
    note: 'the resolution door: whoever can read a thread (and may post on it) resolves or reopens it, body exactly { resolved: boolean }. Same forwarding, credential, absence and door notes as the unreact row' },
  { route: 'DELETE /comments/:id', domain: '/comments', disposition: 'server-only',
    note: 'the own-comment delete door: a member removes a comment they wrote, with no object delete grant. Same forwarding, credential, absence and door notes as the unreact row' },
  // [#39134] The comment threads read, on the hosted door too.
  { route: 'POST /comments/threads/query', domain: '/comments', disposition: 'sdk', client: 'comments.queryThreads',
    note: 'the comment threads read: the threads on the records a list filter selects, read as the caller, the list page\'s comment panel\'s one request. Same forwarding, credential, absence and door notes as the unreact row: the member runs the very registration the self-hosted mount runs, so the strict body, the refusal of any query parameter and every refusal (400 VALIDATION_ERROR, 401, 403, PERMISSION_DENIED, FEEDS_DISABLED, INVALID_FILTER) are the mount\'s. The SDK method is the one the mount\'s own ledger row names (plugin-audit comment-route-ledger.ts): one URL, two deployment shapes. Pinned in `domains/comments.test.ts`' },

  // ── personal-view and attachment doors (the hosted doors) ────────────────
  { route: 'DELETE /personal-views/:id', domain: '/personal-views', disposition: 'server-only',
    note: 'the personal-view delete door: a member removes a personal view they saved, and only theirs, with no object delete grant. Forwarded with its body UNREAD to the REQUEST kernel\'s personal-views slot (IPersonalViewDoorsService.handlePersonalViewDoor; plugin-auth registers it in init, whatever registerRoutes says), read per request and never from the host kernel\'s scoped fallback, and the member\'s Response returned as it is: the member runs the very registration the self-hosted mount runs, so the caller (resolved from the request\'s own credentials, 401 with none), every refusal and every answer are the mount\'s. No preamble-gate exemption: the credential is the session, so the ADR-0069 auth gate and the project-membership gate both apply, which makes this door stricter than the self-hosted mount, never looser. An absent slot or member answers 501 NOT_IMPLEMENTED, never the dispatcher\'s 404 ROUTE_NOT_FOUND; a body consumed before it got here is a transport fault, answered 500 and logged. This is the door for a kernel with no http.server; a self-hosted kernel serves the same path from plugin-auth\'s own mount on its http.server, which never passes through the dispatcher. NOT JS-SDK surface here: the SDK gap is acknowledged once, on the mount\'s own ledger row (plugin-auth personal-view-route-ledger.ts). Pinned in `domains/own-door-bridge.test.ts`' },
  { route: 'DELETE /attachments/:id', domain: '/attachments', disposition: 'server-only',
    note: 'the uploader\'s removal door: a member removes an attachment they uploaded, and only theirs, with no object delete grant. Forwarded with its body UNREAD to the REQUEST kernel\'s file-attachments service (IAttachmentDoorsService.handleAttachmentDoor; service-storage builds it in init), read per request and never from the host kernel\'s scoped fallback, and the member\'s Response returned as it is: the member runs the very mount the self-hosted kernel runs, so the caller, every refusal and every answer are the mount\'s. Same credential, preamble-gate, absence and body notes as the personal-view row. This is the door for a kernel with no http.server; a self-hosted kernel serves the same path from service-storage\'s own mount on its http.server, and a hosted host\'s storage bridge covers /api/v1/storage only. NOT JS-SDK surface here: the mount\'s own ledger rows (service-storage attachment-removal-route-ledger.ts) carry the disposition. Pinned in `domains/own-door-bridge.test.ts`' },
  { route: 'PATCH /attachments/:id', domain: '/attachments', disposition: 'server-only',
    note: 'the rename door: rename an attachment from the Attachments panel, body exactly { file_name }. Same forwarding, credential, absence and door notes as the removal row' },
  { route: 'GET /attachments/:id/versions', domain: '/attachments', disposition: 'server-only',
    note: 'the version list door: the versions of one attachment the caller can read, newest first. The same slot, member, credential, preamble gates, absence, NOT-JS-SDK disposition and pins as the DELETE row; the list is service-storage\'s attachment-version-history.ts' },
  { route: 'POST /attachments/:id/versions/:number/restore', domain: '/attachments', disposition: 'server-only',
    note: 'the version restore door: makes an old version of one attachment the current one again, by the caller rule of a new version\'s upload; the body (optional note and expectedFileId) is forwarded UNREAD for the door to read. The same slot, member, credential, preamble gates, absence, NOT-JS-SDK disposition and pins as the DELETE row' },
  // [#40893] The task and note delete doors (plugin-auth's task-note-routes.ts).
  { route: 'DELETE /work/tasks/:id', domain: '/work', disposition: 'server-only',
    note: 'the task delete door: a member removes a task they own (owner_id), and only theirs, with no object delete grant; the assignee is refused 403. Forwarded with its body UNREAD to the REQUEST kernel\'s task-notes slot (ITaskNoteDoorsService.handleTaskNoteDoor; plugin-auth registers it in init). Same credential, preamble-gate, absence and body notes as the personal-view row. NOT JS-SDK surface here: the mount\'s own ledger rows (plugin-auth task-note-route-ledger.ts) carry the disposition. Pinned in `domains/own-door-bridge.test.ts`' },
  { route: 'DELETE /work/notes/:id', domain: '/work', disposition: 'server-only',
    note: 'the note delete door: a member removes a note they own (owner_id), and only theirs, with no object delete grant. Same forwarding, credential, absence and door notes as the task row' },
  // [#39920] The calendar subscription doors (plugin-auth's calendar-feed-routes.ts).
  { route: 'POST /calendar-feeds', domain: '/calendar-feeds', disposition: 'server-only',
    note: 'make the caller\'s private calendar subscription link for one calendar view (interactive session only; the raw link answered once). Forwarded with its body UNREAD to the REQUEST kernel\'s calendar-feeds slot (ICalendarFeedDoorsService.handleCalendarFeedDoor; plugin-auth registers it in init). Same credential, preamble-gate, absence and body notes as the personal-view row. NOT JS-SDK surface here: the mount\'s own ledger rows (plugin-auth calendar-feed-route-ledger.ts) carry the disposition' },
  { route: 'POST /calendar-feeds/:id/reset', domain: '/calendar-feeds', disposition: 'server-only',
    note: 'replace the secret of the caller\'s own link, so the old link answers 404 at once. Same forwarding, credential, absence and door notes as the create row' },
  { route: 'DELETE /calendar-feeds/:id', domain: '/calendar-feeds', disposition: 'server-only',
    note: 'delete the caller\'s own link with no object delete grant (the own-row delete door). Same forwarding, credential, absence and door notes as the create row' },
  { route: 'GET /calendar-feeds/:token/calendar.ics', domain: '/calendar-feeds', disposition: 'public',
    note: 'the iCal feed a calendar app polls: no session and no key, the token in the path is the whole credential, judged by the member; the membership gate skips exactly this GET path (as the share-link resolve). Every link that does not serve answers the same 404. Same forwarding and absence notes as the create row' },

  // ── print door (the hosted door) ──────────────────────────────────────────
  { route: 'POST /print/records', domain: '/print', disposition: 'server-only',
    note: 'the print door: print a record\'s print page to a PDF as the caller and answer the PDF itself as a download, storing nothing. A declared type:\'api\' action that targets it is forwarded in-process by the /actions door, which relays the PDF byte for byte as an attachment (MCP run_action and the host door dispatchAction carry no file and answer it 502). Forwarded with its body UNREAD to the REQUEST kernel\'s print service (IPrintDoorService.handlePrintDoor; service-print builds it in init), read per request and never from the host kernel\'s scoped fallback, and the member\'s Response returned as it is: the member runs the very registration the self-hosted mount runs, so the caller, every refusal (an unconfigured print engine is the door\'s own 503 SERVICE_UNAVAILABLE) and every answer are the mount\'s. Same credential, preamble-gate, absence and body notes as the personal-view row: a kernel that composes no print service answers 501 NOT_IMPLEMENTED, never the dispatcher\'s 404 ROUTE_NOT_FOUND. This is the door for a kernel with no http.server; a self-hosted kernel serves the same path from service-print\'s own mount on its http.server. NOT JS-SDK surface here: the mount\'s own ledger row (service-print print-route-ledger.ts) carries the disposition. Pinned in `domains/own-door-bridge.test.ts`' },

  // ── ai (dynamic route table, owned by another repo) ───────────────────────
  { route: '* /ai/**', domain: '/ai', disposition: 'dynamic',
    note: 'routes come from service-ai buildAIRoutes() at plugin start — service-ai is a Cloud/EE package in the `cloud` repo, so this repo cannot enumerate them and the dispatcher only proxies. With the service absent the mount stays, so the answer is 501 carrying the shared serviceUnavailableMessage (the sentence discovery reports for the slot), NOT 404 — with two narrower arms: an anonymous caller is refused 401 first, and GET /ai/agents answers 200 with an empty list as a console courtesy. Enumerated on the other side of that boundary: cloud packages/service-ai/src/ai-route-ledger.ts, whose conformance test drives client.ai.* against the table buildAIRoutes() really returns. The client now expresses that table — ai.chat / ai.chatStream / ai.complete / ai.models / ai.conversations.* — but do NOT read a `sdk` disposition into this row: it stays `dynamic` because THIS repo still cannot see the routes. An earlier note here claimed the client "expresses nlq/suggest/insights against the REST AI routes"; that was never verified and was FALSE — nothing has ever mounted those three paths, and both they and the methods calling them are gone' },

  // ── meta (legacy chain) ───────────────────────────────────────────────────
  // [2026-08-31] SEEDED under the field's fill rule: `anonymous-deny-meta` is
  // `enforced`, its enforcement text names both the REST guarded registrar and
  // the dispatcher mirror, and its cited proof
  // (`showcase-anonymous-deny-surfaces.dogfood.test.ts`) drives THIS wire path
  // literally on a booted showcase — anonymous 401, authenticated not-401 as
  // the positive control. ⛔ The sibling rows in this family are deliberately
  // left blank: the family-wide gate is a real property, but writing it onto
  // 19 rows in one change is the mass production the field's rule forbids.
  { route: 'GET /meta', domain: '/meta', disposition: 'sdk', client: 'meta.getTypes',
    authz: 'anonymous-deny-meta' },
  { route: 'GET /meta/types', domain: '/meta', disposition: 'server-only', note: 'richer types listing consumed by Studio tooling directly; client uses GET /meta' },
  { route: 'GET /meta/:type', domain: '/meta', disposition: 'sdk', client: 'meta.getItems' },
  { route: 'GET /meta/:type/:name', domain: '/meta', disposition: 'sdk', client: 'meta.getItem' },
  { route: 'GET /meta/:type/:ns/:name', domain: '/meta', disposition: 'sdk', client: 'meta.getItem',
    note: '[ADR-0150 D5] The qualified by-name read: `GET /meta/:type/:name` with its holder named exactly — an installed namespace (the read is `?package=` the namespace\'s holder, the exact qualifier: its item with its bound overlay, or 409 `RESOURCE_CONFLICT` naming every holder) or `_env` (the environment\'s own item, or 409). Read once at the top of `domains/meta.ts`, before every gate, and answered by the item read itself; GET only. D5\'s order: a sub-resource literal in the last position keeps its route (`/meta/app/crm/published` is the app `crm`\'s published read, D5: a literal first; an item so named is reached by `?package=`), then `_env`, then an installed namespace, else the path answers what it did (404 `ROUTE_NOT_FOUND`); `?package=` beside it is refused 400. The SDK builds it from `meta.getItem(type, name, { namespace })`; `{ packageId }` reaches the same item on the bare path. Pinned in `domains/meta-qualified-item-read.test.ts`' },
  { route: 'PUT /meta/:type/:name', domain: '/meta', disposition: 'sdk', client: 'meta.saveItem',
    note: 'Gated on `manage_metadata` (ADR-0066 D1) — the dispatcher transport of the REST save door. The gate is the shared `metaWriteCapabilityVerdict` (`@objectstack/metadata-core`); the write names no organization and lands environment-wide (ADR-0131 D6), so the org-scoped `manage_org_presentation` admission retired with it; refusals answer 403 `PERMISSION_DENIED`, this transport\'s pinned spelling' },
  { route: 'GET /meta/:type/:name/published', domain: '/meta', disposition: 'sdk', client: 'meta.getPublished',
    responseSchema: 'GetPublishedMetaItemResponseSchema',
    note: 'Enveloped on THIS surface — the named schema is the `data`, and it is DELIBERATELY OPAQUE (`z.unknown()`): the route answers an arbitrary metadata item body, never a union frozen against the type registry. The REST twin (`rest-route-ledger.ts`) answers the same payload BARE' },
  { route: 'GET /meta/_drafts', domain: '/meta', disposition: 'sdk', client: 'meta.listDrafts',
    responseSchema: 'ListDraftsResponseSchema',
    note: 'Enveloped on THIS surface — the named schema is the `data`; the REST twin answers the same payload BARE. Describe-only transcription of `listDrafts`\'s declared return; conformance: spec `api/protocol.test.ts`' },
  // [2026-08-31] SEEDED — same rule as `GET /meta` above.
  { route: 'POST /meta/_migrate-stored', domain: '/meta', disposition: 'sdk', client: 'meta.migrateStored',
    authz: 'anonymous-deny-meta',
    note: 'ADR-0087 stored-row canonicalization, the route form of `os migrate meta --stored`: it rewrites stored `sys_metadata` rows in place to their canonical form; gated on `manage_metadata`, preview unless { apply: true }. DELIBERATELY UNBOUND — this row would name the schema, but the report\'s only named type, `StoredMigrationReport`, lives in `@objectstack/metadata-protocol` (unreachable from the spec/api namespace this field resolves against); a second declaration in spec would drift against the CLI rendering the same report. Enveloped on this surface, BARE on the REST twin' },
  { route: 'GET /meta/object/:name/state/:field', domain: '/meta', disposition: 'sdk', client: 'meta.getLegalNextStates',
    note: 'Step 2 of the singular-segment ruling moved the SDK to the singular spelling and retired the plural REST registration; this row follows the client. DELIBERATE ASYMMETRY, not residue nobody has got to yet: the legacy if-chain branch in `domains/meta.ts` still matches BOTH literals (`objects` and `object`), so `/meta/objects/:name/state/:field` is REFUSED by a REST-fronted deployment (transport 404 — no registration left to match it) and ANSWERED wherever `dispatch()` is the front door (the `createHonoApp` catch-all, the documented embed shape). It stays by the maintainer re-weigh of the singular-segment ruling, 2026-08-17 item 3: the tolerance is kept for external callers, no new refusals beyond what step 1 shipped, the external break deferred with no scheduled window — narrowing this arm is a NEW refusal on a SECOND surface and is the maintainer call, not a step of the ruling. ⛔ It is NOT the `META_URL_TO_SINGULAR` fold whose retirement was deferred: that is a map consulted for `/meta/:type`, this is a literal `||` that no request reaches through the fold — separate mechanisms under separate decisions, and conflating them is the specific error to avoid. So this row lists the canonical spelling of a branch that answers two, and `domains/meta-state-plural-tolerance.test.ts` pins BOTH halves as behaviour so this note cannot quietly stop being true' },

  // ── data (legacy chain) ───────────────────────────────────────────────────
  { route: 'POST /data/:object/query', domain: '/data', disposition: 'sdk', client: 'data.query' },
  { route: 'GET /data/:object', domain: '/data', disposition: 'sdk', client: 'data.find' },
  { route: 'GET /data/:object/:id', domain: '/data', disposition: 'sdk', client: 'data.get' },
  { route: 'POST /data/:object', domain: '/data', disposition: 'sdk', client: 'data.create' },
  { route: 'PATCH /data/:object/:id', domain: '/data', disposition: 'sdk', client: 'data.update' },
  { route: 'DELETE /data/:object/:id', domain: '/data', disposition: 'sdk', client: 'data.delete' },

  // ── mcp ───────────────────────────────────────────────────────────────────
  { route: 'GET /mcp/skill', domain: '/mcp/skill', disposition: 'server-only', note: 'public SKILL.md for agents; not JS-SDK surface' },
  // [2026-08-31] SEEDED, and the cleanest case in either ledger: `/mcp` is a
  // one-row domain, so the family-granular classification is route-granular
  // here with nothing inferred from a sibling. `mcp-http-identity` is
  // `enforced`, names `handleMcp` as its enforcement site, and its cited proof
  // drives POST /api/v1/mcp end to end (anonymous 401 before any tool runs; a
  // member's tool call RLS-scoped as the positive control).
  { route: '* /mcp/**', domain: '/mcp', disposition: 'server-only',
    authz: 'mcp-http-identity',
    note: 'MCP Streamable HTTP transport — consumed by MCP clients, not this SDK' },

  // ── actions ───────────────────────────────────────────────────────────────
  { route: 'POST /actions/:object/:action', domain: '/actions', disposition: 'sdk', client: 'actions.invoke' },
  { route: 'POST /actions/:object/:action/:recordId', domain: '/actions', disposition: 'sdk', client: 'actions.invoke',
    note: 'client sends recordId in the body — both server shapes honor it' },
  { route: 'POST /actions/global/:action', domain: '/actions', disposition: 'sdk', client: 'actions.invokeGlobal',
    servedBy: '/api/v1/actions/:object/:action',
    note: 'A CALLING CONVENTION, not a registration: `global` is bound to `:object` on the row above, and handleActionsRequest routes that literal to the global-action table. Written as `servedBy` because the live-mount gate found no `/actions/global/:action` pattern and the honest answer is which pattern answers it — the gate re-derives that from the live router rather than believing this string' },
  // [#7526] The OBJECT-LESS shape, mounted since #3913 and ledgered by
  // nothing until the parity gate read it off a booted server. The empty
  // segment is deliberate and load-bearing: it is the URL an SDK with no
  // object to name emits, `:object` cannot match an empty segment, and
  // before #3913 it fell to Hono's `notFound`. Ugly on the wire and correct;
  // what was wrong was that no ledger said it existed.
  { route: 'POST /actions//:action', domain: '/actions', disposition: 'sdk', client: 'actions.invokeGlobal',
    note: 'the object-less spelling of the global-action call, routed rather than refused — same handler and same `global` key as the row above, reached without naming an object' },
  // [ADR-0150 D5] The addressed calls: an installed namespace, or `_env`, in the
  // namespace position. Read once at the top of `handleActionsRequest`.
  { route: 'POST /actions/:ns/:object/:action', domain: '/actions', disposition: 'sdk', client: 'actions.invoke',
    servedBy: '/api/v1/actions/:object/:action/:recordId',
    note: '[ADR-0150 D5] The addressed action call: `:ns` is an installed namespace (the call resolves among that namespace\'s packages only, by the resolution the MCP `run_action` qualified call reads, and runs the holder\'s handler; a namespace two packages co-own answers 409 `RESOURCE_CONFLICT` naming both) or `_env` (the environment\'s own declaration only). On an object, the holder\'s declaration bound to it first and its object-less one after, as the bare call. A first segment that is a literal or no installed namespace reads as the bare grammar, unchanged. `servedBy`: the 3-segment `:recordId` mount, whose rebuilt path is byte-identical. The SDK builds it from `actions.invoke(object, action, { namespace })`.' },
  { route: 'POST /actions/:ns/global/:action', domain: '/actions', disposition: 'sdk', client: 'actions.invokeGlobal',
    servedBy: '/api/v1/actions/:object/:action/:recordId',
    note: '[ADR-0150 D5] The addressed object-less call, as the row above: the namespace\'s (or `_env`\'s) object-less declaration. `servedBy` as above.' },
  { route: 'POST /actions/:ns/:object/:action/:recordId', domain: '/actions', disposition: 'server-only',
    note: '[ADR-0150 D5] The addressed record-scoped call, as the `/actions/:ns/:object/:action` row with the record id in the path; mounted in `dispatcher-plugin.ts`. An addressed `_activation` path has no form and answers 404.' },
  { route: 'POST /actions/_activation/:object/:action', domain: '/actions', disposition: 'server-only',
    servedBy: '/api/v1/actions/:object/:action/:recordId',
    note: 'ADR-0126 §8 item 2 — enable/disable ONE packaged action, the only non-invocation shape this domain serves. '
      + '⚠️ `servedBy`, and MEASURED on a real boot (the live-mount parity gate, which asks the running router, caught it): no pattern of this spelling is registered. The '
      + 'dispatcher mounts three bare `/actions` patterns, and a 3-segment activation path is matched by the `:recordId` one with '
      + '`_activation` bound to `:object` — but that mount rebuilds the dispatch path from the matched params '
      + '(`/actions/${object}/${action}/${recordId}`), so the path `handleActionsRequest` parses is byte-identical to the '
      + 'one the caller sent and the `_activation` arm still fires. Probed against a booted showcase: the 2-segment shape '
      + 'answers this door\'s own 400 (`Path must be /actions/_activation/:object/:action`) and a 3-segment undeclared '
      + 'action answers this door\'s own 404 (`nothing to switch off`), neither of which the invocation path can produce. '
      + 'A 4-segment path reaches the door through the addressed call\'s fourth mount and is declined behind the two gates: 403 to a caller they refuse, else the dispatcher\'s no-route 404. Pinned end-to-end through the real mount in '
      + '`qa/dogfood/test/action-params-contract.dogfood.test.ts`, so if that reconstruction ever stops being faithful the '
      + 'pin reddens rather than this note going quietly stale. '
      + 'Body `ActivationRequestSchema` (`{ enabled: boolean }`, closed, `enabled` required: a body without it is refused 400 `VALIDATION_FAILED` on `enabled`); it writes a `sys_metadata_activation` row and nothing else (⛔ no definition write, ⛔ no clone: '
      + 'the action-clone half is unchartered). Two authority tiers, the same pair `POST /automation/:name/toggle` carries: '
      + '`manage_metadata`, then the ADR-0126 §5 posture rule requiring the platform operator in `group`/`isolated` — one shared '
      + 'implementation in `domains/activation-gate.ts`, not a second copy. The `_activation` segment is RESERVED rather than a deeper '
      + 'path segment because machine names cannot begin with `_` (`SnakeCaseIdentifierSchema`), so it can collide with no object, action '
      + 'or record id. NOT JS-SDK surface on this leg, and that is stated rather than left as an open gap: the operational driver '
      + 'ADR-0126 §7.4 charters is the Setup page for packaged metadata — a console surface that calls the platform API directly, the '
      + 'posture `GET /meta/types` already carries. ⚠️ Read it as scope, not as a closed question: this card declares no client method '
      + 'and implies none (`automation.toggle` is the flow analog, so a later card may well want one); adding one reclassifies this row '
      + 'to `sdk`. Pinned in `domains/action-activation-posture-gate.test.ts`' },

  // ── apps (declarative endpoints — the mount seam, NOT a dispatch() route) ──
  // Read this row literally; it describes what is WIRED, not what is planned.
  { route: '* /apps/**', domain: '/apps', disposition: 'dynamic',
    note: 'ADR-0121 D1 reserved carve-out for metadata-declared `apis:` endpoints, whose paths are '
      + '`<prefix>/apps/<namespace>/<subpath>` and therefore not enumerable here. Served by neither '
      + 'the domain registry nor the dispatch() if-chain: dispatcher-plugin installs an '
      + '`IHttpServer.setFallbackHandler` (Hono `app.notFound`) that runs only after every registered '
      + 'route has missed, and for paths under this prefix resolves the request\'s environment + '
      + 'identity, probes `metadata.matchEndpoint`, and on a match runs the full chain: '
      + 'the policy keys authRequired / rateLimit / cacheTtlSeconds, then target delegation — '
      + '`object_operation` through the same `callData` as /data, `flow` through the automation '
      + 'service. `script` / `proxy` targets and the inputMapping / outputMapping keys are NOT '
      + 'executed and answer 501. A miss (or an occupant of the metadata slot with no matchEndpoint, '
      + 'or a multi-tenant request that resolves to no environment) writes nothing, leaving the '
      + 'transport\'s 404/405 answer untouched. LIVE since publish flipped from refusing to executing: a non-empty '
      + '`apis:` no longer fails wholesale, it is gated shape by shape '
      + '(`packages/spec/src/api/endpoint-publish-gate.ts`), so declarations exist and a real boot '
      + 'reaches this seam — the showcase serves two of them '
      + '(`packages/qa/dogfood/test/showcase-declarative-endpoints.dogfood.test.ts`). '
      + 'No SDK surface — app-declared endpoints are an external-integration channel '
      + '(ADR-0121 D3), called by the integrator\'s own client, not by `@objectstack/client`',
  },

  // ── misc legacy ───────────────────────────────────────────────────────────
  // `GET /openapi.json` removed in #5093 (closing #5078). This ledger
  // enumerates the routes THIS package's dispatcher serves, and after the dead
  // `generateOpenApi` branch was deleted it serves none at that path. The route
  // itself is alive and owned by `packages/rest` — see the `GET
  // /api/v1/openapi.json` row in `packages/rest/src/rest-route-ledger.ts`,
  // which is the one place that describes it. The removed note here claimed the
  // path "falls through when metadata service lacks a generator", implying a
  // generator sometimes exists; none ever has, in this repo or its two
  // siblings, so the row was 100% fall-through wearing a conditional. Per
  // ADR-0076 §4 a machine-readable surface must not lie, and per §1 a path has
  // one owner: do not re-add a row (or a dispatcher branch) for this path.
  // `* (unmatched)` / `/__api-endpoint` removed in #4936 — see LEGACY_CHAIN_PREFIXES
  // above. It was the ledger's only row for a surface nothing served; an
  // unmatched path now falls to the semantic 404 with no pretence otherwise.
];
