// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * REST route ledger — the audited disposition of every HTTP route
 * `@objectstack/rest` mounts, against what `@objectstack/client` can express
 * (#3587, tranche 2 of the #3563 audit).
 *
 * WHY THIS EXISTS. The dispatcher tranche (#3569…#3579) closed its 27 gaps and
 * guards them; but the REST server mounts a second, LARGER surface the client
 * also reaches, and until this file it had never been audited — the exact
 * structural risk that shipped #3528 (a working route the SDK could not call,
 * with nothing failing). `rest-route-ledger.conformance.test.ts` fails when a
 * REST route appears with no ledger entry, and when an entry claims a client
 * method that does not exist (client half:
 * `packages/client/src/rest-route-ledger-coverage.test.ts`). A new REST route
 * therefore lands with an explicit, reviewed disposition or not at all.
 *
 * SCOPE & SHAPE. Rows carry full wire paths at the DEFAULT unscoped base
 * (`/api/v1`), exactly as `RestServer.getRoutes()` reports them — unlike the
 * dispatcher ledger, which uses dispatcher-internal cleanPath patterns. When
 * project scoping is on, every row but one is additionally mirrored under
 * `/api/v1/environments/:environmentId` (rest-server.ts registerRoutes); the
 * mirror is a mechanical duplication and is deliberately not re-ledgered. The
 * one row with no mirror is the restriction profile, which is mounted on the
 * unscoped base only (#36198; its row says so).
 *
 * SOURCES. Both are enumerable through `RestServer.getRoutes()`, and since
 * #5822 that is the ONLY enumeration the conformance test runs. `route-manager`
 * rows are the ones this server registered itself; `direct-mount` rows come
 * from the two registrars that bypass RouteManager and register straight on
 * `IHttpServer` (`package-routes.ts`, `external-datasource-routes.ts`), which
 * now return what they mounted so the composition step can record it (see
 * `direct-mount.ts`). Each mounted route reports its own `source`, so the two
 * halves of this ledger stay audited separately from one table. Before that,
 * the direct-mount half was enumerated by capturing a mock server's
 * registration calls — a second enumeration that guarded the ledger but left
 * the routes out of `/openapi.json` and every other runtime introspection.
 *
 * NOT COVERED HERE (the third surface): services that autonomously mount
 * routes on the host `IHttpServer` — `service-storage` (`storage-routes.ts`,
 * the SDK's whole storage surface) and `service-i18n`. Those live outside
 * `@objectstack/rest` and carry their own per-package ledgers + guards since
 * #3636 (tranche 3): `packages/services/service-storage/src/storage-route-ledger.ts`
 * and `packages/services/service-i18n/src/i18n-route-ledger.ts`. All three
 * surfaces the SDK reaches are now ledgered.
 *
 * This module is package-internal (not exported from the index): it is the
 * guard's data, not public API. It must stay import-free — the client-side
 * guard imports it as a relative SOURCE file.
 */

/** Disposition of a single REST route. Same vocabulary as the dispatcher ledger. */
export type RestRouteDisposition =
  /** Expressed by the SDK — `client` names the method (dotted path). */
  | 'sdk'
  /** Should be in the SDK and is not — an open, acknowledged gap. */
  | 'gap'
  /** Deliberately not SDK surface (machine-readable spec, aliases). */
  | 'server-only'
  /** Public, unauthenticated browser-facing route (anonymous forms etc.). */
  | 'public'
  /** Server and client disagree on the shape — needs reconciliation. */
  | 'mismatch';

export interface RestRouteLedgerEntry {
  /** `VERB /api/v1/...` — full wire path at the default unscoped base. */
  route: string;
  /** Registrar family, for grouping and diff messages. */
  family: string;
  /** How the route is registered — determines which enumeration guards it. */
  source: 'route-manager' | 'direct-mount';
  disposition: RestRouteDisposition;
  /** Dotted method path on `ObjectStackClient` — required when disposition is `sdk`. */
  client?: string;
  /**
   * Name of the `@objectstack/spec/api` export declaring this route's response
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
   * every name written here against the live `@objectstack/spec/api` exports,
   * so a typo or a retired schema fails loudly rather than rotting.
   *
   * A NAME rather than a live schema object, deliberately: this module stays
   * import-free — the client-side guards compile it as a relative SOURCE file,
   * and `zod` is not a dependency of every package that owns a ledger. The
   * resolution belongs in the guard that can import the spec, not in the data.
   */
  responseSchema?: string;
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
   * `this.routeManager.register(` sites plus 8 `registerPerItemRoute(` calls (9 today, measured
   * on #29035: 1 bundle + 2 writes + 6 history, now living in
   * `meta-app-bundle-routes.ts`, `meta-item-write-routes.ts` and
   * `meta-item-history-routes.ts`; `rest-server.ts` holds only the helper's
   * definition. The 80/51/29 reading below is the original measurement and
   * was not re-taken)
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

export const REST_ROUTE_LEDGER: readonly RestRouteLedgerEntry[] = [
  // ── discovery ─────────────────────────────────────────────────────────────
  // The alias carries NO `responseSchema` on purpose (#5791). It shares the
  // very `discoveryHandler` closure the row below names, so the body is the
  // same object — but `discovery-schema-conformance.test.ts` resolves the
  // handler at `/api/v1/discovery` and drives only that mount, so this row has
  // no conformance coverage of its own. The field's rule is "no coverage, no
  // fill", and "same handler, therefore same shape" is an argument about the
  // code rather than a measurement of it — exactly the substitution #3877 was
  // opened about. Fill it in the PR that drives this mount, not before.
  { route: 'GET /api/v1', family: 'discovery', source: 'route-manager', disposition: 'server-only',
    note: 'bare-base discovery alias; the SDK connects via /api/v1/discovery' },
  { route: 'GET /api/v1/discovery', family: 'discovery', source: 'route-manager', disposition: 'sdk', client: 'connect',
    responseSchema: 'DiscoverySchema',
    note: 'duplicate mount with the dispatcher /discovery branch — REST registers first and wins. Answers BARE (res.json(discovery), no envelope), so `DiscoverySchema` names the whole body here while the dispatcher row names its envelope `data`; discovery-schema-conformance.test.ts drives THIS handler through the double assertion: the live body parses against `DiscoverySchema`, and it carries no key the protocol does not declare' },
  // [#34774] Read by the CLI (`os validate --target <url>`, `RESTRICTION_PROFILE_ROUTE`), not by `@objectstack/client`.
  { route: 'GET /api/v1/discovery/restriction-profile', family: 'discovery', source: 'route-manager', disposition: 'server-only',
    note: 'the restriction profile `os validate --target <url>` reads: `{ success, data }`, `data` a `RestrictionProfileSchema` value; the open runtime restricts nothing and states the spec/skills versions it runs. Mounted on the unscoped base ONLY: project scoping does not mirror it under `/api/v1/environments/:environmentId`, where the same constant would answer for any environment id' },

  // ── openapi ───────────────────────────────────────────────────────────────
  // [#25104] The document's HTML viewer page (`GET /api/v1/docs`) is retired
  // and left this ledger with its route.
  { route: 'GET /api/v1/openapi.json', family: 'openapi', source: 'route-manager', disposition: 'server-only',
    note: 'machine-readable OpenAPI 3.1 (503 when not bundled); docs tooling, not SDK surface' },

  // ── metadata ──────────────────────────────────────────────────────────────
  // [2026-08-31] SEEDED under the field's fill rule: `anonymous-deny-meta` is
  // `enforced`, its enforcement text names both the REST guarded registrar and
  // the dispatcher mirror, and its cited proof
  // (`showcase-anonymous-deny-surfaces.dogfood.test.ts`) drives THIS wire path
  // literally on a booted showcase — anonymous 401, authenticated not-401 as
  // the positive control. ⛔ The sibling rows in this family are deliberately
  // left blank: the family-wide gate is a real property, but writing it onto
  // 19 rows in one change is the mass production the field's rule forbids.
  { route: 'GET /api/v1/meta', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.getTypes',
    authz: 'anonymous-deny-meta' },
  // [#7526] The same `listMetaTypes` closure as the row above, at the spelling
  // the dispatcher branch and `route-ledger.ts` have always used. It is
  // `server-only` for the reason that ledger's row gives — Studio tooling
  // calls this path directly and the SDK goes to `GET /meta` — and NOT `gap`:
  // the gap ratchet is pinned at zero and a new `gap` row needs its own
  // reviewed decision, which mounting a route the SDK already reaches by
  // another path does not carry.
  //
  // MUST stay registered before `GET /api/v1/meta/:type`. It was absent
  // entirely until #7526, so `/meta/types` answered from the `:type` catch-all
  // with `{"type":"types","items":[]}` — a 200 indistinguishable from
  // `/meta/zzz_not_a_type`.
  { route: 'GET /api/v1/meta/types', family: 'metadata', source: 'route-manager', disposition: 'server-only',
    note: 'richer types listing consumed by Studio tooling directly; the SDK reads the same body from GET /meta (meta.getTypes). Mirrors the `GET /meta/types` row in runtime/src/route-ledger.ts' },
  { route: 'GET /api/v1/meta/diagnostics', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.getDiagnostics',
    responseSchema: 'GetMetaDiagnosticsResponseSchema',
    note: 'REST-only route; this server answers the payload BARE (`res.json(result)`, no envelope), so the named schema is the whole body on this surface. Describe-only transcription of `getMetaDiagnostics`\'s declared return; conformance: spec `api/protocol.test.ts`' },
  { route: 'GET /api/v1/meta/_drafts', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.listDrafts',
    responseSchema: 'ListDraftsResponseSchema',
    note: 'On THIS surface the payload is answered BARE (`res.json(result)`); the dispatcher twin (runtime ledger row) answers the same payload through the `{ success, data }` envelope — the named schema is the PAYLOAD, true on both surfaces. Describe-only transcription of `listDrafts`\'s declared return; conformance: spec `api/protocol.test.ts`' },
  // [2026-08-31] SEEDED — same rule as `GET /api/v1/meta` above; this door is
  // one of the five mutating /meta seams that proof drives by literal path.
  { route: 'POST /api/v1/meta/_migrate-stored', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.migrateStored',
    authz: 'anonymous-deny-meta',
    note: 'ADR-0087 stored-row canonicalization, the route form of `os migrate meta --stored`: it rewrites stored `sys_metadata` rows in place to their canonical form; gated on `manage_metadata`, preview unless { apply: true }. DELIBERATELY UNBOUND — this row would name the schema, but the report\'s only named type, `StoredMigrationReport`, lives in `@objectstack/metadata-protocol` (unreachable from the spec/api namespace this field resolves against); a second declaration in spec would drift against the CLI rendering the same report. Answered BARE on this surface, enveloped on the dispatcher twin' },
  // [ADR-0144, ruling 6670707546 item B] The tenant-admin twin of the CLI backfill.
  { route: 'POST /api/v1/meta/_migrate-record-currency-codes', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.migrateRecordCurrencyCodes',
    note: 'ADR-0144 record-currency code backfill, the route form of `os migrate record-currency-codes`: writes the one given code into the codeless rows of a record-mode amount in the CALLER\'S CURRENT ORGANIZATION only (no environment-wide form, no organization in the body); gated on `setup.write`, preview unless { apply: true }, behind `metadata.endpoints.maintenance`. DELIBERATELY UNBOUND for `migrateStored`\'s reason — the report\'s named type, `RecordCurrencyBackfillReport`, lives in `@objectstack/objectql`, unreachable from the spec/api namespace this field resolves against. REST-only: the dispatcher has no twin. Answered in the shared envelope, the report as `data`' },
  // [ADR-0158 U7 R1] The tenant-admin twin of `os migrate unit-codes`. `server-only`, and NOT `gap`, for the
  // `/layers` row's reason: the gap ratchet is pinned at zero and a new `gap` row needs its own reviewed
  // decision; whether the SDK should express this door, as it does the currency one, is a separate product call.
  { route: 'POST /api/v1/meta/_migrate-unit-codes', family: 'metadata', source: 'route-manager', disposition: 'server-only',
    note: 'ADR-0158 unit code backfill, the route form of `os migrate unit-codes`: rewrites the stored free text of a unit code field into unit codes from the caller\'s mapping, in the CALLER\'S CURRENT ORGANIZATION only; gated on `setup.write`, preview unless { apply: true }, behind `metadata.endpoints.maintenance`, as `_migrate-record-currency-codes` is. Not in the SDK yet. Answered in the shared envelope, the report as `data`' },
  // [#42690] MUST stay registered before `GET /api/v1/meta/:type`. `server-only`, and NOT `gap`: the
  // console asks this path itself, and an SDK method for it is a separate product call.
  { route: 'GET /api/v1/meta/_loose-counts', family: 'metadata', source: 'route-manager', disposition: 'server-only',
    responseSchema: 'GetLooseItemCountsResponseSchema',
    note: 'per metadata type, how many of the items the caller may list belong to no package, for the console\'s installed-apps banner; behind `metadata.endpoints.maintenance`. REST-only: the dispatcher has no twin. Answered in the shared envelope; the named schema is its `data`' },
  { route: 'GET /api/v1/meta/:type', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.getItems' },
  { route: 'GET /api/v1/meta/:type/:name/references', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.getReferences',
    responseSchema: 'FindReferencesToMetaResponseSchema',
    note: 'REST-only route; payload answered BARE, so the named schema is the whole body. Describe-only transcription of `findReferencesToMeta`\'s declared return; conformance: spec `api/protocol.test.ts`' },
  { route: 'GET /api/v1/meta/book/:name/tree', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.getBookTree',
    responseSchema: 'ResolvedBookSchema',
    note: 'REST-only route; payload answered BARE — `resolveBookTree()`\'s `ResolvedBook`, verbatim. The schema is declared beside its interfaces in spec `system/book.zod.ts` and re-exported into `/api`, never declared there a second time; conformance: spec `system/book.test.ts`' },
  // [#27627] The app metadata bundle — see meta-app-bundle-routes.ts.
  { route: 'GET /api/v1/meta/app/:appId/bundle', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.getAppBundle',
    responseSchema: 'AppMetadataBundleResponseSchema',
    note: 'The app metadata bundle: the app and the objects, views, pages and dashboards its navigation reaches (objects: navigation plus one hop of inbound relationships, in object-list order), each member the item chain\'s answer of its own GET /meta/:type/:name as the same caller (createMetaItemAnswer, the uncached arm\'s fetch), a refused member absent, a refused app the whole answer. Answers BARE, so the named schema is the whole body; per-caller weak ETag over the served body (the /meta reads\' shared validator), private, no-cache, 304 on If-None-Match. meta-app-bundle-routes.test.ts parses the body against the named schema on the mount' },
  // [#5882] The three-layer diagnostic projection, promoted from the
  // `?layers=true` flag on the row below to a path of its own so that one path
  // answers one response shape. `responseSchema` is filled because this mount
  // HAS conformance coverage of its own: `meta-item-layered-route.test.ts`
  // drives this handler and parses the body it answers against the named
  // schema — not "same handler, therefore same shape".
  //
  // `server-only`, and NOT `gap`: the gap ratchet is pinned at zero and a new
  // `gap` row is defined to need its own reviewed decision, which this PR does
  // not carry. The disposition is accurate on its own terms — the SDK has never
  // expressed a layered read, the `?layers=` spelling this path replaces was
  // equally unreachable through `@objectstack/client`, and Studio consumes it
  // straight over HTTP. So this row opens no gap and closes none; it records the
  // status quo under a new path. Whether the SDK SHOULD express it is a separate
  // product call.
  { route: 'GET /api/v1/meta/:type/:name/layers', family: 'metadata', source: 'route-manager', disposition: 'server-only',
    responseSchema: 'GetMetaItemLayeredResponseSchema',
    note: 'three-layer diagnostic read (code / overlay / effective) powering the Studio editor comparison tabs; consumed by objectui over plain HTTP, and the SDK expressed no layered read under the `?layers=` spelling either. Answers BARE, so the named schema is the whole body' },
  { route: 'GET /api/v1/meta/:type/:name', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.getItem',
    responseSchema: 'GetMetaItemResponseSchema',
    note: 'Answers BARE, so the named schema is the whole body. Filled now that meta-item-layered-route.test.ts parses BOTH branches of this mount (cached and uncached) against it — the uncached branch carries the ADR-0010 protection envelope this schema now declares, every key optional because the cached branch never publishes it' },
  { route: 'GET /api/v1/meta/:type/:ns/:name', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.getItem',
    note: '[ADR-0150 D5] The qualified by-name read, answered by the `GET /api/v1/meta/:type/:name` handler itself (`meta-qualified-item-route.ts`): an installed namespace reads as `?package=` its holder (the exact qualifier: that package\'s item, or 409 `RESOURCE_CONFLICT` naming every holder), `_env` as the environment\'s own item (or 409). Registered LAST among the `/meta` routes so every literal three-segment sibling (`/history`, `/audit`, `/diff`, `/published`, `/references`, `/layers`, `/publish`, `/rollback`, `book/:name/tree`) keeps its route (ADR-0150 D5: a literal first); a literal last segment with no such route, or a middle segment that is no installed namespace, answers the host\'s unmatched 404 (`ENDPOINT_NOT_FOUND`) as before, and `?package=` beside it 400. The SDK builds it from `meta.getItem(type, name, { namespace })`; `{ packageId }` reaches the same item on the bare path. Same answer as the dispatcher twin (`route-ledger.ts`). Pinned in `meta-qualified-item-route.test.ts`' },
  { route: 'PUT /api/v1/meta/:type/:name', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.saveItem',
    note: 'Gated on `manage_metadata` (ADR-0066 D1), same mechanism as POST /meta/_migrate-stored — a session alone is no longer enough. The write-side answer to ADR-0106 D1: a masked read PUT back verbatim used to delete the fields the caller could not see. The gate is the shared `metaWriteCapabilityVerdict`. The write names no organization and lands environment-wide (ADR-0131 D6); the org-scoped `manage_org_presentation` admission retired with it' },
  { route: 'DELETE /api/v1/meta/:type/:name', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.deleteItem',
    note: 'REST-only: the dispatcher /meta branch has no DELETE handling — it falls into the read path. Gated on `manage_metadata` (ADR-0066 D1), same mechanism as the PUT twins — but NOT for the ADR-0106 reason: nothing is masked or round-tripped here, this discards a customization overlay outright, and `?dropStorage=true` takes the object table with it. Same shared verdict as the PUT door; the reset names no organization (ADR-0131 D6), so it discards the environment-wide row' },
  // The response schema POSTDATES this row: the row was written when the door
  // had no declaration, and `HistoryMetaItemResponseSchema` was authored later
  // by the card that declared the history protocol member. That is why this was
  // the one row of the metadata family left unfilled while its `audit`,
  // `rollback` and `diff` siblings were bound. The tracker anchors for both
  // halves live in git history and in this comment's own PR, deliberately not
  // in the `note` string below — that string reaches authors and operators
  // through generated surfaces, where an issue id resolves to nothing.
  { route: 'GET /api/v1/meta/:type/:name/history', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.getHistory',
    responseSchema: 'HistoryMetaItemResponseSchema',
    note: 'REST-only: the dispatcher /meta branch swallows /history as a compound name and 404s. Payload answered BARE, so the named schema is the whole body — a describe-only transcription of `historyMetaItem`\'s declared return. Conformance: the history capture suite in spec `api/protocol.test.ts`, which parses a real two-event body (an update carrying every optional member, and the delete tombstone with `hash: null` and a `null` system actor) and pins the closed `op` vocabulary against the deliberately open `ref.type`' },
  { route: 'GET /api/v1/meta/:type/:name/audit', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.getAudit',
    responseSchema: 'AuditMetaItemResponseSchema',
    note: 'REST-only route; payload answered BARE, so the named schema is the whole body. The schema predates this row: it joined the spec when `MetadataProtocol` gained its optional `auditMetaItem` member, an exact field-for-field match of that member\'s declared return; conformance: the audit-door capture suite in spec `api/protocol.test.ts`' },
  { route: 'POST /api/v1/meta/:type/:name/publish', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.publishItem',
    note: 'per-item ADR-0033 publish; packages.publishDrafts remains the package-scoped flow. Gated by the shared `metaWriteCapabilityVerdict`, the save door\'s: the second half of the save→publish loop, promoting the environment-wide draft (ADR-0131 D6: no organization)' },
  { route: 'POST /api/v1/meta/:type/:name/rollback', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.rollbackItem',
    responseSchema: 'RollbackMetaItemResponseSchema',
    note: 'Gated by the shared `metaWriteCapabilityVerdict`; restores a version of the environment-wide row (ADR-0131 D6: no organization). REST-only route; payload answered BARE, so the named schema is the whole body — describe-only transcription of `rollbackMetaItem`\'s declared return; conformance: spec `api/protocol.test.ts`' },
  { route: 'GET /api/v1/meta/:type/:name/diff', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.diffItem',
    responseSchema: 'DiffMetaItemResponseSchema',
    note: 'REST-only route; payload answered BARE, so the named schema is the whole body. Describe-only transcription of `diffMetaItem`\'s declared return; conformance: spec `api/protocol.test.ts`' },
  // [#7526] The two routes that were ledgered in `runtime/src/route-ledger.ts`
  // and implemented in the dispatcher, but which no registrar ever mounted —
  // so the SDK guard (#3642) certified them off a DECLARATION while they died
  // at runtime. Both are `route-manager` mounts here now.
  //
  // [commit 7986d973f] The ordering constraint this note used to carry is DISCHARGED,
  // not merely unstated: the compound `/:type/:section/:name` arities are
  // retired (stage 3, commit 7986d973f), and they were the three-segment catch-all
  // that every literal three-segment sibling had to be registered above. The
  // four-segment `/state/:field` collision with the compound `/published`
  // twin is gone with it. `meta-route-registration-order.test.ts` still pins
  // the surviving constraint — a literal-prefixed route above the
  // `:type`-parameterised route it shares a segment count with.
  { route: 'GET /api/v1/meta/object/:name/state/:field', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.getLegalNextStates',
    note: 'ADR-0020 D3.3 legal-next-state introspection. `next: null` = no state_machine governs the field, `next: []` = a declared dead end. Step 2 of the singular-segment ruling retired the plural `/api/v1/meta/objects/:name/state/:field` twin that used to carry this `sdk` disposition, and the SDK now spells the segment `object` — the `/meta` type segment is singular, always. The retired twin was a DECLARED registration, not a `META_URL_TO_SINGULAR` fold tolerance (this route matches a literal segment and never consulted the fold), so the boundary accept set is unchanged. ⚠ What the retirement did NOT make universal, because an author reading only this row would assume it did: the legacy dispatcher `/meta` if-chain in `packages/runtime/src/domains/meta.ts` still matches BOTH literals, so the plural is refused HERE and still answered wherever `dispatch()` fronts the request instead of this server. That is deliberate, by the maintainer re-weigh of 2026-08-17 (item 3: no new refusals beyond step 1; the external break deferred with no scheduled window), and it is recorded with its provenance on the dispatcher ledger row plus `runtime/src/domains/meta-state-plural-tolerance.test.ts`, which pins both halves as behaviour so this note cannot quietly stop being true' },
  { route: 'GET /api/v1/meta/:type/:name/published', family: 'metadata', source: 'route-manager', disposition: 'sdk', client: 'meta.getPublished',
    responseSchema: 'GetPublishedMetaItemResponseSchema',
    note: 'ADR-0033 published snapshot; 404s for a name that does not exist, which the fall-through into the compound-name route, before this path had a registration of its own, structurally could not do (it answered a protection-envelope stub identical before publish and for a bogus name). The named schema is DELIBERATELY OPAQUE (`z.unknown()`): the route answers an arbitrary metadata item body, BARE on this surface (enveloped on the dispatcher twin) — never a union frozen against the type registry' },

  // [commit 7986d973f] THREE ROWS RETIRED HERE — `GET /api/v1/meta/:type/:section/:name`,
  // `PUT` on the same path, and `GET …/:section/:name/published`. They were the
  // compound-name arities: `section` and `name` folded back into one
  // slash-bearing key the protocol layer treated as a single opaque string.
  // Stage 1 (commit 311433f6b) made every such name unwritable at the publish door, so
  // the arities addressed only names that can no longer be created.
  //
  // No `client:` disposition moved to `absent` as a result: `meta.getItem`,
  // `meta.saveItem` and `meta.getPublished` are all still ledgered above on
  // their single-segment rows, which is the door the SDK now uses for EVERY
  // name — it percent-encodes, and `%2F` matches the single-segment pattern
  // with the parameter decoded back to the stored spelling. That is what keeps
  // a pre-grammar residue row readable, writable and deletable after the
  // removal, per commit 311433f6b's "any stored junk name remains listable and
  // clearable".

  // ── ui ────────────────────────────────────────────────────────────────────
  { route: 'GET /api/v1/ui/view/:object/:type', family: 'ui', source: 'route-manager', disposition: 'sdk', client: 'meta.getView',
    note: 'was mismatch — meta.getView spoke the ?type= query dialect this pattern cannot match; the client was moved to the path form both surfaces accept, rather than this server registering the query dialect as a second spelling' },

  // ── data CRUD ─────────────────────────────────────────────────────────────
  { route: 'GET /api/v1/data/:object', family: 'crud', source: 'route-manager', disposition: 'sdk', client: 'data.find' },
  { route: 'GET /api/v1/data/:object/:id', family: 'crud', source: 'route-manager', disposition: 'sdk', client: 'data.get' },
  { route: 'POST /api/v1/data/:object', family: 'crud', source: 'route-manager', disposition: 'sdk', client: 'data.create' },
  { route: 'POST /api/v1/data/:object/query', family: 'crud', source: 'route-manager', disposition: 'sdk', client: 'data.query' },
  { route: 'PATCH /api/v1/data/:object/:id', family: 'crud', source: 'route-manager', disposition: 'sdk', client: 'data.update' },
  { route: 'DELETE /api/v1/data/:object/:id', family: 'crud', source: 'route-manager', disposition: 'sdk', client: 'data.delete' },

  // ── data actions (clone / import / import jobs / export) ──────────────────
  //
  // THERE IS NO ACTION-INVOKE ROUTE IN THIS FAMILY, AND ITS ABSENCE IS
  // DELIBERATE (#7680). This family is the built-in DATA operations only. No
  // route on this server invokes a declared object/record action: not
  // `POST /api/v1/data/:object/actions/:name`, nor `/api/v1/actions/:name`,
  // `/api/v1/action/:name`, `/api/v1/objects/:object/actions/:name`. A QA probe
  // (#7637) measured all four spellings 404 against a booted showcase, which is
  // the state this table records — a missing row here, not a missing entry.
  //
  // WHERE `requiredPermissions` IS ACTUALLY ENFORCED. ADR-0066 D4's capability
  // gate is `actionPermissionError` (packages/runtime/src/action-execution.ts),
  // and every caller that reaches it does so on a PLATFORM path: the runtime
  // dispatcher's `/actions` domain (runtime/src/domains/actions.ts, which
  // dispatches through `ql.executeAction`) and the MCP `run_action` bridge
  // (runtime/src/domains/mcp.ts). Those routes are ledgered in
  // `packages/runtime/src/route-ledger.ts`, not here. Read
  // `actionPermissionError`'s own docstring with that split in mind: the "REST
  // `/actions/...` route" it names is the DISPATCHER's HTTP surface, not a
  // route `@objectstack/rest` mounts. So "`requiredPermissions` is not enforced
  // over REST" is not a defect on this build — it is a surface that does not
  // exist, and a 404 from the probes above is evidence of nothing else.
  //
  // IF YOU ARE THE AUTHOR ADDING AN ACTION-INVOKE ROUTE HERE: server-side
  // `requiredPermissions` enforcement is a DAY-ONE requirement of that route,
  // not a follow-up you file behind it. `Action.requiredPermissions` is
  // authored metadata the Console ALSO gates on client-side; a REST invoke door
  // that ships without calling the same gate resurrects precisely the
  // client-side fail-open #3923 reported — the action greyed out in the UI and
  // wide open on the wire, which is the worst of both, because the UI's refusal
  // reads as proof the rule is being kept. Call `actionPermissionError` rather
  // than re-deriving the check: it is single-sourced so that every invoke
  // surface enforces the SAME declaration, and a second implementation is a
  // second thing to drift. Then ledger the new route with that gate named in
  // its `note`, and re-point the platform-checklist item that this comment's
  // counterpart clause sends to the platform path
  // (`access-security.capability-declaration-lifecycle`).
  { route: 'POST /api/v1/data/:object/:id/clone', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.clone',
    responseSchema: 'CloneDataResponseSchema',
    note: 'Answers BARE with 201 (res.status(201).json(result), no envelope), so the named schema is the whole body. Filled with its conformance coverage: search-clone-route-schema-conformance.test.ts drives this mount, and metadata-protocol\'s search-clone-schema-conformance.test.ts parses the real cloneData producer' },
  // [#35402] The Change Owner doors (`change-owner-routes.ts`): no response schema
  // yet — the answers are core's `ChangeOwnerResult` / `ChangeOwnerReport`, enveloped.
  { route: 'POST /api/v1/data/:object/change-owner', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.changeOwnerMany' },
  { route: 'POST /api/v1/data/:object/:id/change-owner', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.changeOwner' },
  { route: 'GET /api/v1/data/:object/change-owner/cascades', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.changeOwnerCascades' },
  // [#44086] The company doors (`move-company-routes.ts`): no response schema yet,
  // like the Change Owner doors above. The answers are core's `MoveCompanyReport`
  // and `MoveCompanyPreview`, and `{ companyId, companies }`, enveloped.
  { route: 'POST /api/v1/data/:object/move-company', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.moveToCompany' },
  { route: 'POST /api/v1/data/:object/move-company/preview', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.previewMoveToCompany' },
  { route: 'POST /api/v1/data/:object/move-company/default', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.defaultCompany' },
  { route: 'POST /api/v1/data/sys_business_unit/company-change/preview', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.previewUnitCompanyChange' },
  { route: 'GET /api/v1/data/:object/:id/field-access', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.fieldAccess',
    responseSchema: 'GetRecordFieldAccessResponseSchema',
    note: 'The field projection of ONE record, for its edit form: `editable` is the write gate\'s own verdict (SecurityPlugin computeForbiddenFieldWrites) on an update of the stored row, so a row-conditioned field permission (`when`) locks only the rows it names; `/auth/me/permissions` stays row-less. Reads the record through getData first, so an absent or unreadable row answers the record read\'s 404. Enveloped ({ success, data }); record-field-access-when.dogfood.test.ts parses `data` against the named schema on the real mount' },
  // [ADR-0162 D9] The one lock read the data layer owns (`record-lock-routes.ts`).
  { route: 'GET /api/v1/data/:object/:id/lock', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.getRecordLock',
    responseSchema: 'RecordLockSchema',
    note: 'One record\'s lock: { locked, lockSource?, lockReason? }, the engine\'s closed-state judgement and the approvals plugin\'s (when it binds its lock) composed by ObjectQL#getRecordLock as the caller. Told to every reader, field permissions on the state field notwithstanding; an unreadable or missing record answers the by-id read\'s 404. Enveloped ({ success, data }); record-lock-routes.test.ts parses `data` against the named schema on the mount' },
  { route: 'POST /api/v1/data/:object/locks', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.getRecordLocks',
    responseSchema: 'GetRecordLocksResponseSchema',
    note: 'The page form of the lock read: body { recordIds } (at most 200, refused whole above), entry i answers recordIds[i], `locked: null` for an unreadable or missing record. Enveloped ({ success, data }); record-lock-routes.test.ts parses `data` against the named schema on the mount' },
  // [#48394] The `history` operation's door (`record-history-routes.ts`).
  { route: 'GET /api/v1/data/:object/:id/history', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.getRecordHistory',
    responseSchema: 'RecordHistoryResponseSchema',
    note: 'One record\'s create, update, delete and restore entries, newest first, read from sys_audit_log by the server for a caller who can read the record and the activity stream; the caller needs no right to the ledger. Fields the caller is not served unmasked are left out. 405 unless the object declares enable.trackHistory: true, and on every platform-shipped object; an absent or unreadable record answers the by-id read\'s 404. Enveloped ({ success, data }); record-history-routes.test.ts parses `data` against the named schema on the mount' },
  { route: 'POST /api/v1/data/:object/:id/page', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.recordPage',
    responseSchema: 'RecordPageResponseSchema',
    note: 'The record page payload: the record, the count and first rows of each related list the body names, the field projection, record-grained explain decisions, the approval state and what lets the caller read the record, each part the answer of the read it replaces asked as the same caller (getData, findData with count on the child, getRecordFieldAccess, explain, listRequests + getRecordLock, getRecordReadBasis). A refused record read refuses the whole request; a refused part carries its refusal and no answer. Enveloped ({ success, data }); record-page-routes.test.ts parses `data` against the named schema on the mount' },
  { route: 'POST /api/v1/data/:object/import', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.import' },
  { route: 'POST /api/v1/data/:object/import/jobs', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.createImportJob' },
  { route: 'POST /api/v1/data/import/jobs/:jobId/cancel', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.cancelImportJob' },
  { route: 'POST /api/v1/data/import/jobs/:jobId/undo', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.undoImportJob' },
  { route: 'GET /api/v1/data/import/jobs/:jobId/results', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.getImportJobResults' },
  { route: 'GET /api/v1/data/import/jobs/:jobId', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.getImportJobProgress' },
  { route: 'GET /api/v1/data/import/jobs', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.listImportJobs' },
  { route: 'GET /api/v1/data/:object/export', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.export',
    note: 'file-stream response; the SDK returns the raw Response rather than a JSON envelope' },
  { route: 'POST /api/v1/data/:object/export', family: 'data-actions', source: 'route-manager', disposition: 'sdk', client: 'data.export',
    note: 'the same export with the GET\'s parameters in a JSON body, for a filter too long for an address; the SDK picks it by length. One handler behind both' },

  // ── recycle bin (#30237, ADR-0148; the overview #39474) ───────────────────
  { route: 'GET /api/v1/data/recycle-bin', family: 'recycle-bin', source: 'route-manager', disposition: 'sdk', client: 'recycleBin.overview' },
  { route: 'GET /api/v1/data/:object/recycle-bin', family: 'recycle-bin', source: 'route-manager', disposition: 'sdk', client: 'recycleBin.list' },
  { route: 'DELETE /api/v1/data/:object/recycle-bin', family: 'recycle-bin', source: 'route-manager', disposition: 'sdk', client: 'recycleBin.empty' },
  { route: 'POST /api/v1/data/:object/recycle-bin/:entryId/restore', family: 'recycle-bin', source: 'route-manager', disposition: 'sdk', client: 'recycleBin.restore' },
  { route: 'DELETE /api/v1/data/:object/recycle-bin/:entryId', family: 'recycle-bin', source: 'route-manager', disposition: 'sdk', client: 'recycleBin.purge' },

  // ── search ────────────────────────────────────────────────────────────────
  // #13216 — the body's `pages` member (published-page hits) landed with the
  // command-palette page indexing; the note below describes it without the id
  // (doc-authoring rule: tracker ids stay out of runtime string prose).
  { route: 'GET /api/v1/search', family: 'search', source: 'route-manager', disposition: 'sdk', client: 'search',
    responseSchema: 'SearchAllResponseSchema',
    note: 'Answers BARE (res.json(result), no envelope), so the named schema is the whole body. ⚠️ NOT `SearchResult` — that exported contract types the per-object ISearchService.search (hits of score/document), a near miss that would compile here and be false. Filled with its conformance coverage: search-clone-route-schema-conformance.test.ts drives this mount, and metadata-protocol\'s search-clone-schema-conformance.test.ts parses the real searchAll producer. The body additionally carries `pages` — published-page hits swept by the same producer through the caller\'s own meta read verb; still this one named schema, no handler change (bare relay)' },

  // ── email ─────────────────────────────────────────────────────────────────
  { route: 'POST /api/v1/email/send', family: 'email', source: 'route-manager', disposition: 'sdk', client: 'email.send' },
  // [#39566] `server-only`, and NOT `gap`: the gap ratchet is pinned at zero and a new `gap` row needs its own
  // reviewed decision; Studio's email-template pane is the one consumer filed today.
  { route: 'POST /api/v1/email/render', family: 'email', source: 'route-manager', disposition: 'server-only',
    note: 'Render-only email template preview (ruling 7407899642): the send-time renderer over a saved template and the caller\'s sample values, the pending draft when the caller asks and the draft admission admits; gated on the mail capability; delivers nothing and writes no row. Answered in the shared envelope' },

  // ── public forms ──────────────────────────────────────────────────────────
  { route: 'GET /api/v1/forms/:slug', family: 'forms', source: 'route-manager', disposition: 'public',
    note: 'anonymous public-form spec resolution — browser form runner, not authenticated SDK surface' },
  { route: 'POST /api/v1/forms/:slug/submit', family: 'forms', source: 'route-manager', disposition: 'public',
    responseSchema: 'PublicFormSubmitResponseSchema',
    note: 'anonymous public-form submission. Answers BARE (201, no envelope), so the named schema is the whole body: the created id, plus the stored values of the engine-generated fields the form\'s thank-you panel names. Conformance: public-form-submit-answer.test.ts parses the registered handler\'s answer with this schema and pins this row' },

  // ── analytics (semantic layer) ────────────────────────────────────────────
  { route: 'POST /api/v1/analytics/dataset/query', family: 'analytics', source: 'route-manager', disposition: 'sdk', client: 'analytics.queryDataset' },
  // [#32200] The batch dataset-query door.
  { route: 'POST /api/v1/analytics/dataset/query/batch', family: 'analytics', source: 'route-manager', disposition: 'sdk', client: 'analytics.queryDatasetBatch',
    note: 'several single-door bodies in one request, each judged by the single door\'s own per-body judgment as the same caller; answers the `{ success, data: { results } }` envelope (`DatasetQueryBatchResponseSchema`, the whole body, so not named as `responseSchema`, which names a payload), one entry per query in request order. Pinned in `analytics-dataset-batch-door.test.ts`' },

  // ── security explain (ADR-0090 D6) ────────────────────────────────────────
  { route: 'GET /api/v1/security/explain', family: 'security-explain', source: 'route-manager', disposition: 'sdk', client: 'security.explain',
    note: 'query transport of the same ExplainRequestSchema contract; the SDK speaks the POST form' },
  { route: 'POST /api/v1/security/explain', family: 'security-explain', source: 'route-manager', disposition: 'sdk', client: 'security.explain' },

  // ── delegable scope (ADR-0090 D12 / ADR-0105 D8) ──────────────────────────
  { route: 'GET /api/v1/security/my-delegable-scope', family: 'security-explain', source: 'route-manager', disposition: 'sdk', client: 'security.describeDelegableScope',
    note: "read half of the delegated-admin gate; strictly self-scoped (no target-user parameter), so a scoped-invitation picker can narrow to what the caller may actually delegate" },

  // ── effective access (ADR-0090 D6/D12) ────────────────────────────────────
  { route: 'GET /api/v1/security/users/:id/effective-access', family: 'security-explain', source: 'route-manager', disposition: 'sdk', client: 'security.describeEffectiveAccess',
    note: "one user's effective permission sets with their origins; explain's caller gate in the service, an unknown id refused as a forbidden one" },
  { route: 'POST /api/v1/security/company-coverage', family: 'security-explain', source: 'route-manager', disposition: 'sdk', client: 'security.describeCompanyCoverage',
    note: 'which companies the posts of the caller\'s organization cover, by unit and by person (ADR-0117 D6); a read, POST for its lists of ids. Who is told what is decided in the service, and what is not told answers null' },

  // ── position object access (#41279, #41282 ruling ①) ───────────────────────
  { route: 'GET /api/v1/security/positions/:name/object-access', family: 'security-explain', source: 'route-manager', disposition: 'sdk', client: 'security.describePositionObjectAccess',
    note: "what a holder of one position alone is granted, per object; admits only studio.access holders (the Setup access pages' capability), others 403 from the service" },
  { route: 'GET /api/v1/security/access-overview', family: 'security-explain', source: 'route-manager', disposition: 'sdk', client: 'security.describeAccessOverview',
    note: "per object, the positions that read it and how many others read it through their own grants; admits only studio.access holders, others 403 from the service; each count is also served only to a caller who may read the rows it counts" },

  // ── per-record shares ─────────────────────────────────────────────────────
  { route: 'GET /api/v1/data/:object/:id/shares', family: 'record-shares', source: 'route-manager', disposition: 'sdk', client: 'shares.list' },
  { route: 'POST /api/v1/data/:object/:id/shares', family: 'record-shares', source: 'route-manager', disposition: 'sdk', client: 'shares.grant' },
  { route: 'DELETE /api/v1/data/:object/:id/shares/:shareId', family: 'record-shares', source: 'route-manager', disposition: 'sdk', client: 'shares.revoke' },

  // ── sharing rules ─────────────────────────────────────────────────────────
  { route: 'GET /api/v1/sharing/rules', family: 'sharing-rules', source: 'route-manager', disposition: 'sdk', client: 'shares.rules.list' },
  { route: 'POST /api/v1/sharing/rules', family: 'sharing-rules', source: 'route-manager', disposition: 'sdk', client: 'shares.rules.save' },
  { route: 'GET /api/v1/sharing/rules/:idOrName', family: 'sharing-rules', source: 'route-manager', disposition: 'sdk', client: 'shares.rules.get' },
  { route: 'DELETE /api/v1/sharing/rules/:idOrName', family: 'sharing-rules', source: 'route-manager', disposition: 'sdk', client: 'shares.rules.delete' },
  { route: 'POST /api/v1/sharing/rules/:idOrName/evaluate', family: 'sharing-rules', source: 'route-manager', disposition: 'sdk', client: 'shares.rules.evaluate' },

  // ── security suggested-bindings (ADR-0090 D5/D9) ──────────────────────────
  { route: 'GET /api/v1/security/suggested-bindings', family: 'security', source: 'route-manager', disposition: 'sdk', client: 'security.suggestedBindings.list',
    note: 'duplicate mount with the dispatcher /security domain — REST registers first and wins' },
  { route: 'POST /api/v1/security/suggested-bindings/:id/confirm', family: 'security', source: 'route-manager', disposition: 'sdk', client: 'security.suggestedBindings.confirm',
    note: 'duplicate mount with the dispatcher /security domain' },
  { route: 'POST /api/v1/security/suggested-bindings/:id/dismiss', family: 'security', source: 'route-manager', disposition: 'sdk', client: 'security.suggestedBindings.dismiss',
    note: 'duplicate mount with the dispatcher /security domain' },
  { route: 'POST /api/v1/security/suggested-bindings/:id/reopen', family: 'security', source: 'route-manager', disposition: 'sdk', client: 'security.suggestedBindings.reopen',
    note: 'duplicate mount with the dispatcher /security domain' },
  // ── a user's assigned work (#30205) ───────────────────────────────────────
  { route: 'GET /api/v1/security/users/:id/assigned-work', family: 'user-work', source: 'route-manager', disposition: 'sdk', client: 'security.assignedWork.count' },
  { route: 'POST /api/v1/security/users/:id/assigned-work/transfer', family: 'user-work', source: 'route-manager', disposition: 'sdk', client: 'security.assignedWork.transfer' },
  // RETIRED (ADR-0131 cutover): `POST /api/v1/security/permission-sets/:id/
  // discard-overlay` left with the "Discard Overlay" Setup action. No door
  // creates an environment overlay of a packaged permission set any more, and
  // a database holding one is refused at cold boot (ADR-0048), so the offline
  // `os migrate security-catalog-overlays` is its remedy; no row, no route.

  // ── reports ── RETIRED (#20102): the eight saved-report rows left with
  // their routes and the SDK's `reports` namespace; no row, no route, no method.

  // ── approvals ─────────────────────────────────────────────────────────────
  { route: 'GET /api/v1/approvals/requests', family: 'approvals', source: 'route-manager', disposition: 'sdk', client: 'approvals.listRequests' },
  { route: 'GET /api/v1/approvals/requests/:id', family: 'approvals', source: 'route-manager', disposition: 'sdk', client: 'approvals.getRequest' },
  { route: 'GET /api/v1/approvals/records/:object/:recordId/lock', family: 'approvals', source: 'route-manager', disposition: 'sdk', client: 'approvals.getRecordLock' },
  { route: 'POST /api/v1/approvals/records/:object/locks', family: 'approvals', source: 'route-manager', disposition: 'sdk', client: 'approvals.getRecordLocks' },
  { route: 'POST /api/v1/approvals/requests/:id/approve', family: 'approvals', source: 'route-manager', disposition: 'sdk', client: 'approvals.approve' },
  { route: 'POST /api/v1/approvals/requests/:id/reject', family: 'approvals', source: 'route-manager', disposition: 'sdk', client: 'approvals.reject' },
  { route: 'POST /api/v1/approvals/requests/:id/recall', family: 'approvals', source: 'route-manager', disposition: 'sdk', client: 'approvals.recall' },
  { route: 'POST /api/v1/approvals/requests/:id/revise', family: 'approvals', source: 'route-manager', disposition: 'sdk', client: 'approvals.revise' },
  { route: 'POST /api/v1/approvals/requests/:id/resubmit', family: 'approvals', source: 'route-manager', disposition: 'sdk', client: 'approvals.resubmit' },
  { route: 'POST /api/v1/approvals/requests/:id/reassign', family: 'approvals', source: 'route-manager', disposition: 'sdk', client: 'approvals.reassign' },
  { route: 'POST /api/v1/approvals/requests/:id/remind', family: 'approvals', source: 'route-manager', disposition: 'sdk', client: 'approvals.remind' },
  { route: 'POST /api/v1/approvals/requests/:id/request-info', family: 'approvals', source: 'route-manager', disposition: 'sdk', client: 'approvals.requestInfo' },
  { route: 'POST /api/v1/approvals/requests/:id/comment', family: 'approvals', source: 'route-manager', disposition: 'sdk', client: 'approvals.comment' },
  { route: 'GET /api/v1/approvals/requests/:id/actions', family: 'approvals', source: 'route-manager', disposition: 'sdk', client: 'approvals.listActions' },

  // ── batch ─────────────────────────────────────────────────────────────────
  { route: 'POST /api/v1/batch', family: 'batch', source: 'route-manager', disposition: 'sdk', client: 'data.batchTransaction' },
  { route: 'POST /api/v1/data/:object/batch', family: 'batch', source: 'route-manager', disposition: 'sdk', client: 'data.batch' },
  { route: 'POST /api/v1/data/:object/createMany', family: 'batch', source: 'route-manager', disposition: 'sdk', client: 'data.createMany' },
  { route: 'POST /api/v1/data/:object/updateMany', family: 'batch', source: 'route-manager', disposition: 'sdk', client: 'data.updateMany' },
  { route: 'POST /api/v1/data/:object/deleteMany', family: 'batch', source: 'route-manager', disposition: 'sdk', client: 'data.deleteMany' },

  // ── packages (direct-mount registrar) ──────────────────────────────────────
  // ONE row since #14503: the three read/delete twins the registrar used to
  // mount beside `publish` are gone, and `packages/runtime`'s `/packages`
  // domain is the single implementation of `GET /packages`,
  // `GET /packages/:id` and `DELETE /packages/:id` — their rows live in
  // `packages/runtime/src/route-ledger.ts`.
  { route: 'POST /api/v1/packages/publish', family: 'packages', source: 'direct-mount', disposition: 'server-only',
    note: 'marketplace registry publish ({manifest, metadata}) — publisher tooling, not app-SDK surface. Moved off the bare POST /packages to this path: that verb+path is the dispatcher install route, and REST registering it first swallowed every packages.install call with a 400. Mounted UNCONDITIONALLY — it has no dispatcher twin, so while it was service-gated the path was absorbed by /packages/:id and answered 405 with THAT route\'s Allow set; it now resolves the `package` service per request and answers an honest 404 on a deployment that composes none.' },

  // ── external datasource federation (ADR-0015 §6.2, direct-mount) ──────────
  { route: 'GET /api/v1/datasources/:name/external/tables', family: 'external-datasource', source: 'direct-mount', disposition: 'sdk', client: 'datasources.external.listTables' },
  { route: 'POST /api/v1/datasources/:name/external/tables/:remote/draft', family: 'external-datasource', source: 'direct-mount', disposition: 'sdk', client: 'datasources.external.draft' },
  { route: 'POST /api/v1/datasources/:name/external/tables/:remote/import', family: 'external-datasource', source: 'direct-mount', disposition: 'sdk', client: 'datasources.external.import' },
  { route: 'POST /api/v1/datasources/:name/external/refresh-catalog', family: 'external-datasource', source: 'direct-mount', disposition: 'sdk', client: 'datasources.external.refreshCatalog' },
  { route: 'POST /api/v1/datasources/:name/external/validate', family: 'external-datasource', source: 'direct-mount', disposition: 'sdk', client: 'datasources.external.validate' },
];
