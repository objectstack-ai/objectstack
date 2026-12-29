// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0056 D10 — Authorization Conformance Matrix.
//
// The durable encoding of the ADR-0056 audit: one row per authorization
// primitive, each in EXACTLY ONE honest state (enforced / experimental /
// removed). `enforced` rows name their runtime enforcement site; high-risk
// enforced rows additionally reference an end-to-end dogfood proof. The
// companion test (`authz-conformance.test.ts`) asserts every referenced proof
// file exists and that the row ↔ proof pairing is MUTUAL (#7976 below), AND
// ratchets completeness at ROUTE-FAMILY AND DISPATCHER-DOMAIN granularity over
// the two route ledgers, plus a curated table of named gates and transport
// tripwires (`discover()`: 26 probes over 21 named source files) — a new REST
// route FAMILY or dispatcher DOMAIN is UNCLASSIFIED, a deleted named guard is
// STALE, and either breaks CI.
//
// ⭐ READ THAT GRANULARITY LITERALLY; it is the whole claim and there is no
// caveat hiding behind it. A route added inside an EXISTING family or domain
// mints no key and this gate stays green — measured, not assumed: injecting an
// ungated route into `registerUiEndpoints` leaves every assertion here passing,
// because `ui` is already a family. What is ratcheted is that no route family
// and no dispatcher domain can arrive unclassified, which is a strictly
// stronger claim than the one this sentence made while it was sourced from a
// hand-curated regex table reaching 1 of 17 REST registrars and 4 of 17
// dispatcher domain files.
//
// The population comes from `packages/rest/src/rest-route-ledger.ts` (20
// families) and `packages/runtime/src/route-ledger.ts` (31
// domains) because those two are enumerated from a RUNNING server and guarded
// in both directions by their own conformance tests — so a new family or
// domain cannot be silently absent from them, and therefore cannot be silently
// absent from here.
//
// [#17111] Those two figures are DERIVED, not hand-typed. The companion test
// parses THIS sentence and asserts each number against a scoped read of the
// ledger the sentence names, so a family or domain arriving or leaving reds CI
// here instead of rotting into a false present tense. ⛔ Row counts are not
// stated, on purpose (ruling 6433001130): a route added inside an existing
// family or domain changes nothing this claim depends on, and a stated row
// count made every such route edit this file or red `main`. That pin is the
// only reason the present tense above is safe to write at all; an undated
// hand-typed count in this position is what #17111 was filed about, and what
// #16307/#16954 were filed about before it.
//
// ⚠️ The pin folds the `//` continuations before it reads, because every
// figure in this docblock WRAPS mid-phrase — the row/family phrase above is
// split across two comment lines. A one-line literal search for it therefore
// matches NOTHING in this file, and a zero from one is not a reading, it is
// the instrument missing. ⛔ Do not re-flow these figures into a shape the
// parser cannot anchor: it keys on the backticked ledger path immediately
// followed by the parenthesised pair, and requires EXACTLY ONE of each, so a
// second unpinned copy of either figure is red rather than a fresh carrier.
//
// ⚠️ The REST row count read 94 here until #17111 corrected it, and the
// cause was NOT the route-guarding move (`cc837dbfec`) whose own stale figures
// sat seven lines below it: guarding a route never changes its ledger
// disposition, and reading this drift as the gate move's sends the next reader
// to the wrong change. It moved when #14503 took the three REST package
// read/delete rows out of the ledger — 94 rows → 91, `sdk` 84 → 81, with
// families unmoved at 19 because all three departing rows carried
// `family: packages`, which survives on the publish row. (91 → 83 rows and
// 19 → 18 families later, when #20102 retired the whole `reports` family;
// 81 → 80 rows, families unmoved, when #25104 retired the `/docs` viewer
// page, whose `openapi` family survives on the document row; 80 → 81 rows,
// families unmoved, when #26361 added the approval record-lock read, whose
// `approvals` family the other approval rows already carry; 19 → 20
// families when #30237 added the four recycle-bin doors as their own
// `recycle-bin` family.)
// Two stale figures in
// one docblock with two entirely different causes is the failure mode the pin
// above ends. Widening a regex instead was refused: it rots on the next
// added file, which is the mechanism this replaces. Deriving "gated" from
// source syntax was refused too, on a measurement — 22 of 29 apparently
// ungated `register(` sites in `rest-server.ts` are false, a 76% false-ungated
// rate — because that trades a visible gap for a written-down false assurance.
// The ledgers supply the POPULATION; the classification stays a reviewed row
// here.
//
// Of the 51 ledger keys, 27 are classified by rows below (re-derived when the
// `/ui` and `/data` domains arrived classified under ADR-0138 D2's second
// slice, after the `forms` family and the `/notifications`, `/keys` and
// `/share-links` domains did under its first, the `/personal-views` and
// `/attachments` domains did, #36506, the `/print` domain did, #36840, the `/comments` domain did, #36469, the `/webhooks/redeliver` domain did, #22755, `/approvals/act` did, #22576, `/webhooks/test` did, #40711, `/work` did, #40893, `/calendar-feeds` did, #39920, `/jobs/run-again` did, #45722, and `/i18n` left the baseline,
// #22432); the other 24 are enumerated one by one,
// dated, and pinned SHRINK-ONLY in `authz-ledger-population.baseline.ts`,
// whose MAX note dates every step down from the 34 of 40 it held on the
// 2026-08-31 adoption day. That list can only get shorter: growth, staleness,
// a classified entry left behind or a duplicate each fail CI. Before
// 2026-08-31 those surfaces minted no key at all, so nothing about them was
// visible in either direction.
//
// Each of the 26 probes DECLARES its instrument kind
// (ROUTE_ENUMERATION / GATE_PIN / TRIPWIRE — see the companion test), and a
// non-tripwire probe that mints ZERO keys fails as a DEAD PROBE. That closes a
// blind-spot mechanism neither UNCLASSIFIED nor STALE can reach: both are
// keyed on a KEY, so a probe whose population is deleted before any row
// covered it goes quiet without either firing.
//
// A ledger row may also DECLARE the authorization posture it has been reviewed
// to have, by naming the row here that classifies it (`authz:`, phased exactly
// like `responseSchema` in those same files: optional, filled only where
// conformance coverage exists, never mass-produced). The companion test
// refuses a name that is not a row id and refuses a row that is not
// `enforced`, so the declaration is a checked fact at the producer rather than
// a second place to write an unverified claim.
// [#9083] Classification itself is state-gated for the transport tripwires: a
// discovered TRANSPORT-WIRED key may be covered ONLY by an `enforced` row, so
// silencing that particular red costs an enforcement site rather than a
// `covers` append on a row that records an absence.
//
// [commit 2ce1eb41b] That completeness is over ROUTES, not over primitives: a primitive
// enforced by a predicate inside an existing resolver adds no entry point, so
// it can be neither UNCLASSIFIED nor STALE. Measured against the rows below:
// 51 of 69 carry no `covers` key at all (18 rows, 33 keys, every one an
// HTTP/transport pin), and 45 of the file's 62 `enforced` rows carry none:
// the in-resolver shape — the ADR-0049/#8613 `active` rows and the ADR-0091
// grant-validity-window row among them (see their own blocks further down)
// are the normal case, not an exception — plus five ADR-0138 D2 door-class
// rows whose admission their proof drives on a booted deployment. Of the
// 33 `covers` keys that DO exist, 12 are GATE pins tied to the enforcement call
// itself, not merely a function name — delete `shouldDenyAnonymous` from
// `/actions`, `/automation`, `/packages`, `/analytics`, `/i18n`,
// `/notifications`, `/keys`, `/share-links`, `/ui` or `/data`, or drop the MCP
// context-threading / stdio principal binding, and the pinned key vanishes from source, its row
// goes STALE, and CI catches the regression. That anti-regression property is
// real and is what this file mechanically delivers. Outside the curated
// table, "one row per primitive, each in EXACTLY ONE honest state" is a
// HAND-MAINTAINED invariant, not a checked one: a primitive added without its
// row is not something this ratchet can see (a primitive-discovery ratchet
// was measured unachievable in general form — there is no syntactic signature
// for "a predicate that decides a grant"; `isRowActive` looks exactly like any
// other `.filter()`).
//
// [#7976] Existence used to be the whole `proof` contract, which meant a row
// could cite a file exercising a NEIGHBOURING primitive and stay green forever:
// `rls-read` and `rls-by-id-write` cite the same file, and until PR #7975
// nothing could tell whether it exercised one, the other, or both. "Does this
// test prove this row" is not mechanically decidable and is deliberately NOT
// attempted. The checkable question it is converted into: each proof file NAMES
// the rows it is the proof for (a header `// authz-row: <id>` line), and the
// checker asserts both directions — a cited file must claim the citing row, and
// every claim must be reciprocated by the ledger. A shared proof file therefore
// has to SAY which rows it covers, and a row whose proof will not claim it
// loses the citation out loud instead of borrowing a sibling's credibility.

export type AuthzState = 'enforced' | 'experimental' | 'removed';

export interface AuthzPrimitive {
  id: string;
  summary: string;
  state: AuthzState;
  /** Runtime enforcement site (required when state === 'enforced'). */
  enforcement?: string;
  /** Dogfood proof filename in this directory (required for high-risk enforced). */
  proof?: string;
  /**
   * Ratchet keys this row accounts for (ADR-0060), matched against the test's
   * `discover()`. A discovered HTTP entry point with no covering row fails CI as
   * UNCLASSIFIED; a `covers` key no longer in source fails as STALE. See
   * authz-conformance.test.ts (#2567 anonymous-deny surface enumeration).
   *
   * [#9083] Covering is state-gated for one key family: a `TRANSPORT-WIRED`
   * key may appear here ONLY on a row whose `state` is `enforced` (which then
   * owes an `enforcement` site). Any other state is refused — see
   * `checkTransportWiredAdmission` in the companion test.
   */
  covers?: string[];
  /** Why it is experimental/removed, or a roadmap pointer. */
  note?: string;
}

export const AUTHZ_CONFORMANCE: AuthzPrimitive[] = [
  // ── Enforced + end-to-end proven ───────────────────────────────────────
  { id: 'rls-read', summary: 'RLS `using` read filter', state: 'enforced',
    enforcement: 'plugin-security/security-plugin.ts computeRlsFilter (AND-injected)', proof: 'rls-fixture.dogfood.test.ts' },
  { id: 'rls-by-id-write', summary: 'by-id write enforcement', state: 'enforced',
    enforcement: 'plugin-security/security-plugin.ts step 2.7 pre-image re-read, composed with computeRlsFilter\'s write-scope DERIVATION: when no update/delete-class policy applies, the write class is compiled from the caller\'s SELECT narrowing, so the pre-image gate has a predicate to enforce',
    proof: 'rls-fixture.dogfood.test.ts',
    note: 'Re-verified as `enforced`, both halves of the enforcement named because ONLY BOTH hold it. The pre-image re-read alone is a no-op under select-only authoring — that was the hole through which a contributor PATCHed records it could not read, and it is why the site had to be re-cited here: ablating the derivation while leaving the pre-image re-read fully in place turns 16 of 20 probed showcase objects into `rls-hole`. The proof is NOT vacuous for this row despite sharing `rls-fixture.dogfood.test.ts` with `rls-read`: since the fix that derives a missing write scope from the select narrowing, that file carries a dedicated select-only block whose member set grants FULL CRUD on `rls_note` (so a refusal is the record gate, never the object gate) asserting the by-id PATCH is refused with the row unchanged, plus that an in-scope write still lands. Second, independent measurement: `objectstack verify --rls`, whose probe persona holds object read+edit narrowed by select-only RLS and so reaches this class — 20/23 showcase and 6/6 crm objects PROVEN, 0 holes, and 16 holes under the same ablation.' },
  { id: 'rls-write-check', summary: 'RLS `check` write post-image validation (ADR-0058 D4)', state: 'enforced',
    enforcement: 'plugin-security/security-plugin.ts step 3.6 — compileCelToFilter + matchesFilterCondition against the post-image (fail-closed)',
    note: 'Unit-proven in plugin-security/security-plugin.test.ts (RLS check enforcement); see ADR-0058 D7 ledger.' },
  { id: 'owd-private', summary: 'OWD private (owner-only)', state: 'enforced',
    enforcement: 'plugin-sharing/sharing-service.ts effectiveSharingModel=private', proof: 'showcase-private-owd.dogfood.test.ts' },
  { id: 'owd-public-read', summary: 'OWD public_read (everyone reads, owner writes)', state: 'enforced',
    enforcement: 'plugin-sharing/sharing-service.ts (read model + canEdit)', proof: 'showcase-public-read-owd.dogfood.test.ts' },
  { id: 'controlled-by-parent', summary: 'master-detail controlled_by_parent', state: 'enforced',
    enforcement: 'plugin-security/security-plugin.ts computeControlledByParentFilter + assertControlledByParentWrite', proof: 'controlled-by-parent.dogfood.test.ts',
    note: 'Re-verified as `enforced` on its OWN evidence, not by association with `rls-by-id-write`. The cited proof is DEDICATED and non-vacuous: `fixtures/cbp-fixture.ts` grants the member full CRUD on BOTH `cbp_account` and `cbp_note`, so every refusal it asserts is the derived record gate rather than the object gate, and the detail carries no authored RLS at all — access is derived from the owner-scoped master. It asserts the derived READ denial, the derived by-id WRITE denial with the row unchanged as ground truth, and that a note under a master the member owns stays readable AND writable (so the guard is not over-blocking). Second measurement: `verify --rls` probes `showcase_invoice_line` — a real `controlled_by_parent` detail — as `rls-consistent`, and it flips to `rls-hole` when the select-derived write-scope derivation its master depends on is ablated.' },
  { id: 'multi-tenant', summary: 'organization isolation', state: 'enforced',
    enforcement: '@objectstack/organizations (enterprise) + Layer 0 tenant wall (plugin-security/tenant-layer.ts, AND-composed ahead of business RLS — ADR-0095 D1)', proof: 'rls-multitenant.dogfood.test.ts' },
  { id: 'multi-tenant-write-postimage', summary: 'Layer 0 tenant post-image check on INSERT + UPDATE (forged INSERT / Finding 1 re-point — a forged OR re-pointed organization_id cannot cross the tenant wall)', state: 'enforced',
    enforcement: 'plugin-security/security-plugin.ts step 3.7 — computeWriteTenantCheckFilter (reuses computeLayeredRlsFilter\'s Layer 0) matched against the write post-image (fail-closed) for BOTH insert and update; enterprise auto-stamp authoritatively overwrites a user-context organization_id (@objectstack/organizations Middleware A)',
    note: 'INSERT has no pre-image and UPDATE\'s pre-image (step 2.7) validates only the OLD organization_id, so the AND-composed Layer 0 wall never inspected the NEW value: a member could INSERT a forged cross-tenant organization_id or UPDATE a row to RE-POINT it into a victim tenant (Finding 1, BLOCKER). A supplied cross-tenant organization_id is now DENIED on both paths — organization_id is effectively immutable in non-platform user contexts (platform-admin posture on a posture-permitting object + single-mode exempt, same rule as the read side). Unit-proven in plugin-security/authz-matrix-gate.test.ts (the "Layer 0 insert post-image tenant guard" suite + the Finding 1 "Layer 0 update post-image tenant guard (cross-tenant re-point)" suite). Multi-org is enterprise-only so it is not in the open-core dogfood boot; see ADR-0095 D1.' },
  { id: 'multi-tenant-exemption-posture', summary: 'Layer 0 cross-tenant exemption requires the PLATFORM_ADMIN posture (Finding 2 — org_admin does not cross the wall)', state: 'enforced',
    enforcement: 'plugin-security/security-plugin.ts computeLayeredRlsFilter reads the carried ctx.posture rung (ADR-0099 D1) to gate the tenant-layer.ts Layer 0 exemption — PLATFORM_ADMIN crosses, everything below is walled; the hasPlatformAdminPosture capability probe is the resolver-less fallback; the superuser bit (viewAllRecords/modifyAllRecords) governs only the Layer 1 business-RLS short-circuit',
    note: 'An organization_admin holds the superuser bit via its `*` wildcard, so it used to also get the Layer 0 exemption and read/write EVERY tenant\'s rows on private tenant objects. Crossing now requires the carried PLATFORM_ADMIN rung (ADR-0099 P1), which derives only from an unscoped admin_full_access grant — org_admin resolves to TENANT_ADMIN and a scoped grant / piecemeal platform capability to MEMBER, so all are walled to their own org (SECURITY NARROWING; a true platform admin still crosses, the better-auth carve-out is untouched). Before P1 the gate keyed on a platform-exclusive capability probe, which a scoped admin_full_access grant or a piecemeal studio.access grant could satisfy — the divergence class the equivalence gate pinned and P1 closed (invariant I1: TENANT_ADMIN never crosses). Unit-proven in plugin-security/authz-matrix-gate.test.ts (the Finding 2 "Layer 0 cross-tenant exemption requires the platform posture" suite + "ADR-0099 P1 — Layer 0 exemption reads the carried rung").' },
  // ── ADR-0105 — group tenancy posture; organization scope as a first-class
  // authorization dimension. Phase 0 (F1/F2 correctness) + Phase 1 (the `group`
  // union wall). Multi-org is not in the open-core dogfood boot, so these are
  // unit-proven at the plugin-security layer, like the #2937 row above. ──
  { id: 'tenancy-posture-spectrum', summary: 'three tenancy postures — single | group | isolated (ADR-0105 D1/D2)', state: 'enforced',
    enforcement: 'plugin-auth/tenancy-service.ts resolves the posture in force; plugin-security/tenant-layer.ts computeTenantLayer0Filter switches the Layer 0 predicate on it — inert (single), `organization_id IN accessible_org_ids` (group, MOAC union), `organization_id = activeOrganizationId` (isolated); empty/absent scope → RLS_DENY_FILTER',
    note: 'Only the PREDICATE widens; composition is untouched — Layer 0 is still computed independently of the RLS compiler, AND-composed outermost, and crossable only by a true PLATFORM_ADMIN on a posture-permitting object, so ADR-0095 W1/W2 hold in every posture. BOTH walled postures require the @objectstack/organizations runtime to ACTIVATE and can resolve degraded without it (ADR-0105 D12 as amended by ADR-0132): the wall\'s IMPLEMENTATION is open AND, since ADR-0132, so is the registrar that activates it — the Apache-2.0 package entitles both walled postures by construction (ADR-0132 D4) and carries no licence check (D2). ONE NAME, TWO PACKAGES (D3): a commercial subclass resolved from the same name may narrow what IT entitles via `supportedPostures`. Cloud ADR-0016\'s 铁律 is satisfied by REFUSING to run an unwalled multi-org deployment (ADR-0093 D5), not by giving the posture away. Unit-proven in plugin-security/tenant-layer.test.ts and plugin-auth/tenancy-service.test.ts.' },
  { id: 'accessible-org-ids', summary: 'accessible_org_ids — core-resolved org access set (ADR-0105 D2)', state: 'enforced',
    enforcement: 'core/security/resolve-authz-context.ts resolveUserAuthzGrants reads every sys_member row for the user under ADR-0091 validity windows; carried on ExecutionContext by every transport (rest-server, runtime resolve-execution-context, mcp, hono) and read directly by the Layer 0 group wall',
    note: 'ONE read serves both the active-org position projection and the full membership set, so the two facts cannot disagree. A transport that fails to carry the set denies under `group` rather than falling back to the active org — the wall must not depend on which surface the request arrived through. Delegated (on-behalf-of) reads resolve the DELEGATOR\'s own set (explain-engine buildContextForUser), never inherit the live principal\'s.' },
  { id: 'org-write-validation', summary: 'bulk-aware organization_id write validation (ADR-0105 D5)', state: 'enforced',
    enforcement: 'plugin-security/security-plugin.ts step 3.7 — every SUPPLIED organization_id (single row AND bulk array) must satisfy the Layer 0 filter or the whole write is denied',
    note: 'The bulk path was a genuine hole: the pre-D5 check required a non-array payload, so an INSERT of an ARRAY could carry a forged organization_id per row — the forged-organization_id INSERT defect one call site down. STAMPING an absent value is deliberately NOT done here: it belongs to the @objectstack/organizations runtime (Middleware A), which is also what ACTIVATES every walled posture (ADR-0105 D12), so the stamper is always present wherever a wall is. Keeping the stamp there means a forged `org-scoping` registration produces NULL-org rows the wall hides — a broken deployment, not a working unlicensed one — while validation stays in plugin-security because it must hold under every posture, walled or not. Since ADR-0132 the stamper ships open as well, so this split is about WHERE each half runs and no longer about which edition ships it. Unit-proven in plugin-security/security-plugin.test.ts + authz-matrix-gate.test.ts.' },
  { id: 'authored-rls-policy-survival', summary: 'app-authored org-scoped RLS policies are never silently stripped (ADR-0105 D3 / F1)', state: 'enforced',
    enforcement: 'plugin-security/platform-tenant-policies.ts — collectRLSPolicies strips by PROVENANCE (identity against the shipped declaration), not by substring-matching `current_user.organization_id`; an authored policy is retained, warned about once, and fails closed at compile time',
    note: 'The substring match dropped ANY policy using the token, including app-authored ones — a declared security policy silently unenforced, the ADR-0049 class. getReadFilter shared the defect, so analytics/raw-SQL consumers got an UNSCOPED read. Unit-proven in plugin-security/platform-tenant-policies.test.ts + security-plugin.test.ts.' },
  { id: 'vama-bounded-by-org-scope', summary: 'viewAllRecords/modifyAllRecords never cross an organization boundary, in any posture (ADR-0105 D4 / F2)', state: 'enforced',
    enforcement: 'Layer 0 owns the wall in `group` exactly as in `isolated` (the superuser bit governs only the Layer 1 short-circuit); plugin-security/auto-org-admin-grant.ts grants the de-VAMA\'d `organization_admin_no_bypass` variant under a wall-less posture and revokes the superseded variant on any posture change',
    note: 'organization_admin carries wildcard viewAllRecords/modifyAllRecords, safe only because Layer 0 bounds it. Wall-less, nothing did: with personal-org creation on signup, every owner/admin was effectively an environment-wide superuser. Deliberate blanket visibility remains available via admin_full_access or an explicitly authored set — it just stops being a side effect of a better-auth membership role. The variant is DERIVED from organization_admin (deriveWallLessOrgAdmin), never a second literal, so the two cannot drift. Unit-proven in plugin-security/auto-org-admin-grant.test.ts + objects/rbac-objects.test.ts.' },
  { id: 'anonymous-deny', summary: 'secure-by-default anonymous posture (capability)', state: 'enforced',
    enforcement: 'rest/rest-server.ts enforceAuth (requireAuth)', proof: 'showcase-anonymous-deny.dogfood.test.ts' },
  // ── #2567 — the anonymous-deny posture is UNIFORM across HTTP surfaces, not
  // just REST `/data`. Each sibling surface that reaches ObjectQL consults the
  // same unconditional anonymous-deny (#2567); these rows pin every entry point
  // so a new ungated surface (or a silent regression) fails CI, not review.
  //
  // The raw-hono `/data` row was retired with its surface (#4073): those routes
  // were duplicate supply that this plugin no longer serves, so there is no
  // entry point left to gate there. The invariant is unchanged — it simply has
  // one fewer implementation to hold it in.
  { id: 'anonymous-deny-meta', summary: 'anonymous-deny on the metadata endpoints (uniform anonymous posture, surface 1)', state: 'enforced',
    enforcement: 'rest/rest-server.ts registerMetadataEndpoints guarded registrar (enforceAuth → shouldDenyAnonymous) — every /meta route inherits the gate; runtime/http-dispatcher.ts handleMetadata mirrors it for the dispatcher metadata catch-all',
    proof: 'showcase-anonymous-deny-surfaces.dogfood.test.ts',
    // [2026-08-31] The two ledger-sourced keys are NOT a new claim: they name
    // the same two surfaces the two probe keys beside them already pin, at the
    // granularity the ledger population uses. The enforcement text above is
    // family-wide by construction on both — a wrapping guarded registrar for
    // every REST /meta route, and one dispatcher handler body for the domain —
    // which is exactly the property a family/domain key needs and the reason
    // these two were classified while the other 34 keys were enumerated into
    // the shrink-only baseline instead.
    covers: [
      'meta:rest-server.ts:registerMetadataEndpoints', 'meta:http-dispatcher.ts:handleMetadata',
      'rest-family:rest-route-ledger.ts:metadata', 'dispatcher-domain:route-ledger.ts:/meta',
    ],
    note: 'For most of this row\'s life the cited proof drove ONE anonymous `GET /meta`, so the row read as covering a surface while only its read face was exercised. The mutating doors (`_migrate-stored`, the single save, the reset, publish, rollback — six when measured, five since the retirement of slash-bearing metadata item names un-mounted the compound save) are now driven there as real HTTP: measured 2026-08-23 on the booted showcase, every mounted door answers 401 UNAUTHENTICATED in the rest-flat envelope, nothing persists, and the same URL/method/body with a session answers 403 (member) or runs the door (admin) — so the 401 is the floor and not a broken probe; the retired compound spelling has its own case there pinning 404-for-everyone, since an auth floor only speaks for a door that exists. The write half was previously pinned only in `rest/src/meta-write-door-capability-enumeration.test.ts`, which invokes `route.handler` over a `vi.fn()` transport and therefore could not show that the composed app routes a real request into the guarded registrar at all.' },
  // #5519 — the two DISPATCHER-mounted execution surfaces. `@objectstack/rest`
  // gated `/data` and `/meta`; these routes are mounted by a SECOND
  // registration path (dispatcher-plugin.ts, straight onto the host
  // IHttpServer) and inherited none of it, so the "#2567 uniform posture"
  // claim above was false on them until PR #5569. The proof artifact was
  // silent too — #5570 is the evidence half, and these two rows are what make
  // the gate's removal fail CI instead of review.
  { id: 'anonymous-deny-actions', summary: 'anonymous-deny on the business-action dispatch surface (uniform anonymous posture, surface 2: refused 401 before dispatch, as `/data` and `/meta` are)', state: 'enforced',
    enforcement: 'runtime/domains/actions.ts handleActionsRequest — shouldDenyAnonymous as the handler\'s FIRST statement, ahead of the ADR-0066 D4 requiredPermissions gate and the ADR-0104 param contract; those keep their semantics and simply run after the auth baseline, so an anonymous caller never reaches action dispatch and never learns the route\'s shape',
    proof: 'showcase-anonymous-deny-surfaces.dogfood.test.ts',
    // [2026-08-31] Same surface as the gate pin beside it, at ledger
    // granularity: the enforcement above is DOMAIN-WIDE by construction (the
    // gate is the single handler body's first statement), so the domain key
    // adds no claim the pinned gate did not already carry.
    covers: ['actions:domains/actions.ts:anonymous-gate', 'dispatcher-domain:route-ledger.ts:/actions'],
    note: 'A `type: \'script\'` action body runs `isSystem: true` (elevated), so an ungated POST was an anonymous privilege-escalating WRITE, not merely an information leak — before the gate, an anonymous `POST /actions/showcase_task/showcase_mark_done/:id` was measured answering 200 with the update applied. Internal dispatch is unaffected: this handler is a pure HTTP seam (the MCP `run_action` bridge enters through action-execution.invokeBusinessAction, declarative endpoints through the transport fallback seam with their own `authRequired` gate), so `authRequired: false` public endpoints stay public.' },
  // #22773 — the one route the floor admits (ruling A on #22757): named in the
  // note's last sentences. ⛔ Ids stay in this comment, out of the row's strings.
  { id: 'anonymous-deny-automation', summary: 'anonymous-deny on the automation/flow surface (uniform anonymous posture, surface 3: refused 401 before dispatch, as `/data` and `/meta` are)', state: 'enforced',
    enforcement: 'runtime/domains/automation.ts handleAutomationRequest — shouldDenyAnonymous DOMAIN-WIDE at the top, and deliberately BEFORE the isServiceServeable probe so the 401/501 difference cannot be used to fingerprint whether a deployment mounts automation; per-route capability predicates run after this floor — `manage_metadata` for the four gated flow writes (update `PUT /:name` / deregister `DELETE /:name`, the definition writes on the metadata plane — the create door `POST /` is retired and unmounted, a new flow being created through `PUT /meta/flow/:name?package=` — plus enablement `POST /:name/toggle` since the 2026-08-23 ruling that enablement is an authoring write, which measured that the enabled bit is not a ROW and so reaches every organization on the deployment, plus the ADR-0126 §7.1 clone `POST /:name/clone`, which registers flow metadata exactly as a create does), all selected by the ONE `isFlowAuthoringWrite` predicate, fail-closed by construction (an absent executionContext, an absent `systemPermissions` or an empty one all refuse) and answering 403 `PERMISSION_DENIED`, with only engine `isSystem` bypassing; the run-state reads (the `sys_automation_run` read grant) and `resume` (keyed on the node the run is suspended on, fail-closed for a node that declares no resumeAuthority) carry their own separate per-route predicates, and the execution doors (trigger / execute) sit outside all of them — including `POST /trigger/:name` for a flow literally NAMED `toggle`, which the toggle arm deliberately excludes so a name cannot cost a member its run door',
    proof: 'showcase-anonymous-deny-surfaces.dogfood.test.ts',
    // [2026-08-31] Ledger granularity for the same DOMAIN-WIDE gate named
    // above — the property the note already relies on ("gating the DOMAIN
    // rather than each route is what keeps a newly added automation route from
    // arriving ungated").
    covers: ['automation:domains/automation.ts:anonymous-gate', 'dispatcher-domain:route-ledger.ts:/automation'],
    note: 'Ungated, an anonymous caller could start real flow runs (`POST /:name/trigger`), read the full flow inventory (`GET /automation`), and DEREGISTER a registered flow (`DELETE /:name` → `{deleted:true}`) — the destructive one, which the original anonymous-surface report did not record. Gating the DOMAIN rather than each route is what keeps a newly added automation route from arriving ungated. Engine-internal triggers (record-change, schedule) never speak HTTP and are untouched. ONE route is admitted past the floor, by declaration rather than by omission: the floor asks the shared decision with its path and method, and the ADR-0069 allow-list\'s parameterised rows (core/security/auth-gate.ts) admit exactly `POST /automation/hooks/:flowName/:hookId`, the inbound hook, and its qualified spelling `POST /automation/hooks/:ns/:flowName/:hookId` (ADR-0150 D5; `:ns` never `runs`, whose qualifier the door itself judges before the member runs, an unadmitted one answered with the bad-signature 401), whose only credential is the HMAC signature over its body, verified by the trigger-api service (ITriggerApiService.handleInboundHook) that the domain hands the route to on the statement after the floor (runtime/domains/automation-hooks.ts). Every other path and method under /automation, the hook path\'s own non-POST methods included, stays at this floor, pinned in runtime domains/automation-hooks.test.ts and core security/auth-gate.test.ts.' },
  // #7033 / #7023 — the SIXTH dispatcher domain to join the baseline. `/packages`
  // was the last routed domain with ZERO authorization predicates: a survey drove
  // a guest-principal caller to a 200 on the DESTRUCTIVE `discard-drafts` and the
  // whole-package `export`. Unlike `/meta` (two separate handler bodies — REST +
  // dispatcher — which is why #6603's gate had to be re-added by #7019), every
  // `/packages` transport (the dispatcher-plugin explicit mounts, the hono
  // catch-all, and the legacy `HttpDispatcher.handlePackages` method) converges on
  // ONE handler body, `handlePackagesRequest`, so a single domain-wide gate there
  // covers them all.
  { id: 'anonymous-deny-packages', summary: 'anonymous-deny on the package-management surface', state: 'enforced',
    enforcement: 'runtime/domains/packages.ts handlePackagesRequest — shouldDenyAnonymous DOMAIN-WIDE as the handler\'s FIRST statement, ahead of the ObjectQL registry probe so the 401-vs-503 difference cannot fingerprint whether the package service is mounted; per-route capability predicates run after this floor — `manage_metadata` for every state-changing route (install / enable / disable / publish / publish-drafts / discard-drafts / commit-revert / rollback / revert / move-in / duplicate / manifest-PATCH / DELETE), and the ADR-0106 D4 read set (`studio.access` / `setup.access`) for every read (list / detail / commits / export)',
    proof: 'showcase-anonymous-deny-surfaces.dogfood.test.ts',
    // [2026-08-31] The DISPATCHER domain only. ⛔ NOT the REST `packages`
    // family, which is a different registrar on a different server and stays
    // in the shrink-only baseline: every /packages TRANSPORT converging on one
    // handler body is a statement about the dispatcher domain, not about the
    // four routes @objectstack/rest mounts itself.
    covers: ['packages:domains/packages.ts:anonymous-gate', 'dispatcher-domain:route-ledger.ts:/packages'],
    note: 'Ungated, a guest-principal caller reached the whole domain: `GET /packages` (the id ENUMERATION face — first step of the chain), `GET /packages/:id/export` (27 metadata types read whole), and — destructively — `POST /packages/:id/discard-drafts` (drop every pending draft) and `POST /packages/:id/publish-drafts` (promote every draft to active + load seed rows + flip ADR-0045 visibility). Gating the DOMAIN rather than each route keeps a newly added package route from arriving ungated. Engine-internal / SDK internal calls never enter this HTTP handler. The per-route capability gates are unit-pinned in runtime/domains/packages-capability-gate.test.ts.' },
  // #21061 — the analytics dispatcher domain. Every face (cube read, SQL echo,
  // meta) converges on ONE handler body, `handleAnalyticsRequest`, so one
  // domain-wide floor there covers them all — the `/packages` shape above. Its
  // REST sibling, the analytics dataset door, already opened with `enforceAuth`;
  // this domain was the one data-serving dispatcher domain without the floor.
  { id: 'anonymous-deny-analytics', summary: 'anonymous-deny on the analytics dispatcher surface', state: 'enforced',
    enforcement: 'runtime/domains/analytics.ts handleAnalyticsRequest — shouldDenyAnonymous DOMAIN-WIDE as the handler\'s FIRST statement, ahead of the service-availability probe (so a 401-vs-404 difference cannot fingerprint whether the analytics capability is installed) and ahead of the AnalyticsQuery body validation (so an anonymous malformed body is a 401, never a 400 describing the contract); every face answers the dispatcher-wrapper 401 UNAUTHENTICATED, and object admission and the read scope for a signed-in caller stay with the security layer behind the service',
    proof: 'showcase-anonymous-deny-surfaces.dogfood.test.ts',
    // The DISPATCHER domain only, at ledger granularity, beside the gate pin —
    // the same pairing the `/packages` row makes. ⛔ NOT the REST `analytics`
    // family (the dataset door), a different registrar on a different server,
    // which stays in the shrink-only baseline.
    covers: ['analytics:domains/analytics.ts:anonymous-gate', 'dispatcher-domain:route-ledger.ts:/analytics'],
    note: 'Ungated, an unauthenticated caller — carried to the domain as the guest envelope — was answered 200 on every analytics face on a stock boot, with aggregates over arbitrary objects, while the record doors and the dataset door on the same boot answered it 401. Gating the DOMAIN rather than each face keeps a newly added analytics face from arriving ungated. This row is the door half only: a non-system caller who resolves NO permission set being granted object admission and an unscoped read by that absence is a security-layer question for every door at once, deliberately not copied into service-analytics; it is tracked on its own card. The per-face unit pins (anonymous 401 with the service never consulted, malformed body and empty slot still 401, signed-in control unchanged) live in runtime/domains/analytics-anonymous-deny.test.ts.' },
  // #22430 — the API-description endpoints, under the ruling recorded on #22146
  // (the API-description endpoints refuse an anonymous caller with 401).
  // #25104 — the document's `/docs` viewer page, the family's second route,
  // was retired with its handler; the row now covers the one route left.
  { id: 'anonymous-deny-api-description', summary: 'anonymous-deny on the API-description endpoint (the OpenAPI document)', state: 'enforced',
    enforcement: 'rest/discovery-routes.ts registerOpenApiEndpoints — the document handler (on every base the server mounts) opens with enforceAuth (→ shouldDenyAnonymous) as its first act, ahead of the bundled-artifact load and the protocol resolution, so a refused request does no work and does not reveal whether a document is bundled; an anonymous caller gets the REST seam\'s flat 401 UNAUTHENTICATED, a signed-in caller is served as before, and a session held by the ADR-0069 auth-policy gate gets that gate\'s 403',
    proof: 'showcase-anonymous-deny-surfaces.dogfood.test.ts',
    // The REST family at ledger granularity. The family is exactly this one
    // route and its handler opens with the floor, which is the property a
    // family key needs.
    covers: ['rest-family:rest-route-ledger.ts:openapi'],
    note: 'Measured on a booted showcase before the change: an unauthenticated caller was served the document (and its viewer page, since retired) with 200, just as a signed-in caller was, while the record doors on the same boot answered it 401 — ADR-0056 D2 is default-deny and no ADR-0138 D2 door class names this endpoint. The cited proof drives the document anonymously (401, the REST flat envelope, nothing of it served) and with a signed-in member (200, the document) on one boot. The environment-scoped twin mounts only under project scoping, which the showcase does not enable; it is the same handler closure, pinned per base in rest/src/rest-api-description-anonymous-deny.test.ts beside the gated-session 403 and the permission-store-outage 503. A deployment that publishes its API description to readers without an account publishes a static copy of the document instead.' },
  // #30205 — a user's assigned work, counted and handed over: a family that
  // arrives classified, the way `/approvals/act` did.
  { id: 'anonymous-deny-user-work', summary: 'anonymous-deny on the assigned-work count and hand-over', state: 'enforced',
    enforcement: 'rest/user-work-routes.ts registerUserWorkEndpoints — both handlers (GET assigned-work, POST assigned-work/transfer) open with enforceAuth (→ shouldDenyAnonymous) as their first act after resolving the caller, ahead of the query-parameter and body checks and of any engine read or write; an anonymous caller gets the REST seam\'s flat 401 UNAUTHENTICATED, and a signed-in caller counts and moves only what their own context can read and update',
    proof: 'showcase-anonymous-deny-surfaces.dogfood.test.ts',
    // The REST family at ledger granularity: the family is exactly these two
    // routes and both handlers open with the floor.
    covers: ['rest-family:rest-route-ledger.ts:user-work'],
    // Added by #30205.
    note: 'The cited proof drives both routes anonymously (401, the REST flat envelope, nothing counted or moved) and with a signed-in member on one boot (the count served 200; the hand-over reaching its own unknown-target refusal, 404, before any write). Row admission and the update of each moved record stay with the security layer behind the engine, because both routes run as the caller.' },
  // #30237 — the recycle bin's doors (ADR-0148): a family that arrives
  // classified, the way the assigned-work family did.
  // #39474 — the overview across objects joins the family, classified the same way.
  { id: 'anonymous-deny-recycle-bin', summary: 'anonymous-deny on the recycle bin\'s overview, listing, restore, purge and empty', state: 'enforced',
    enforcement: 'rest/recycle-bin-routes.ts registerRecycleBinEndpoints — all five handlers (GET {data}/recycle-bin, GET {data}/:object/recycle-bin, POST …/:entryId/restore, DELETE …/:entryId, DELETE {data}/:object/recycle-bin) open with enforceAuth (→ shouldDenyAnonymous) as their first act after resolving the caller, ahead of the query-parameter checks, the object\'s exposure gate and any engine read or write; an anonymous caller gets the REST seam\'s flat 401 UNAUTHENTICATED. A signed-in caller then meets the engine and the security layer: listing needs manageRecycleBin on the object (objectql recycle-bin/list.ts assertCallerManagesRecycleBin, fail closed), the overview reads only the objects whose manageRecycleBin the caller holds, built from its effective permissions before any bin read (list.ts callerManagedRecycleBinObjects, fail closed) and narrowed by each object\'s exposure gate, a restore needs allowRestoreOwnDeleted for the caller\'s own entry and manageRecycleBin for anyone else\'s (restore.ts assertCallerMayRestoreEntry), and purge and empty need manageRecycleBin through the purge verb; there is no cross-object empty',
    proof: 'showcase-anonymous-deny-surfaces.dogfood.test.ts',
    // The REST family at ledger granularity: the family is exactly these five
    // routes and every handler opens with the floor.
    covers: ['rest-family:rest-route-ledger.ts:recycle-bin'],
    // Added by #30237; the overview by #39474.
    note: 'The cited proof drives all five doors anonymously (401, the REST flat envelope, nothing listed, restored or removed) and with the admin on one boot (the overview and the listing served 200; the restore and purge of an entry no one holds reaching the engine\'s own 404; the empty answered 200). The grant checks behind the floor are pinned in objectql recycle-bin/list.test.ts and restore.test.ts and in rest recycle-bin-routes.test.ts, the overview\'s boundary (unmanaged and unreadable objects omitted, another organization absent, no resolver or a throwing one refused, masking by each row\'s object, no cross-object empty) among them.' },
  { id: 'recycle-bin-listing-read', summary: 'the recycle bin\'s listings show an object\'s entries, counts and stored values only to a caller who may read that object', state: 'enforced',
    enforcement: 'objectql recycle-bin/list.ts assertCallerManagesRecycleBin (the per-object listing, 403 PERMISSION_DENIED) and callerManagedRecycleBinObjects (the overview\'s object set, built before any bin read) — both fold manageRecycleBin over the caller\'s effective permissions with each object\'s requiredPermissions applied, so a capability the read asks for bounds the grant as allowRead does; fail closed when no resolver answers; rest/recycle-bin-routes.ts servedFieldsOf judges each row inside an entry by the row\'s own object (canReadObject, asked byGrant), and anything but a plain yes serves the row\'s id alone; servedEntries first asks a row of another object than the entry\'s for its object\'s API exposure as get (exposesRows, the spec\'s decision), and a refusal serves the row\'s id alone to every caller',
    proof: 'recycle-bin-listing-read-gate.dogfood.test.ts',
    note: 'The cited proof reads, lists and restores as five callers over HTTP on one boot, on objects gated in the list form and on read, update and delete each. Restore, purge and empty ask the object gate for their own verb and are not this row\'s.' },
  // #22432 — the `/i18n` dispatcher domain, under the ruling recorded on #22146
  // (the domain gains the domain-level anonymous refusal every other dispatcher
  // domain has, with an objectui companion for the Console's sign-in page).
  // Every face converges on ONE handler body, `handleI18nRequest`, so one
  // domain-wide floor there covers them all — the `/analytics` shape above.
  { id: 'anonymous-deny-i18n', summary: 'anonymous-deny on the translation dispatcher surface', state: 'enforced',
    enforcement: 'runtime/domains/i18n.ts handleI18nRequest — shouldDenyAnonymous DOMAIN-WIDE as the handler\'s FIRST statement, ahead of the provider probe (so a 401-vs-501 difference cannot fingerprint whether the deployment carries an i18n provider) and ahead of every face (so an anonymous request that leaves out its locale is a 401, never the 400 describing what a face reads); every face answers the dispatcher-wrapper 401 UNAUTHENTICATED and serves nothing of the bundle, and a signed-in caller is served as before',
    proof: 'showcase-anonymous-deny-surfaces.dogfood.test.ts',
    // The DISPATCHER domain at ledger granularity, beside the gate pin — the
    // pairing the `/packages` and `/analytics` rows make.
    covers: ['i18n:domains/i18n.ts:anonymous-gate', 'dispatcher-domain:route-ledger.ts:/i18n'],
    note: 'Ungated, an unauthenticated caller was served the application\'s translation bundle (the labels of its objects, fields, apps and pages) while the metadata read of the same objects answered it 401 on the same boot; ADR-0056 D2 is default-deny and no ADR-0138 D2 door class names this domain. Gating the DOMAIN rather than each face keeps a newly added face from arriving ungated. The Console renders its sign-in page from its built-in packs and reads this domain once signed in, so the console pin moved past that change in the same landing. The cited proof drives every mounted face anonymously (401, the dispatcher-wrapper envelope, nothing of the bundle served) and with a signed-in member (200, served) on one boot. The per-face unit pins (anonymous 401 with the provider never consulted, a missing locale and an empty slot still 401, signed-in control unchanged) live in runtime/domains/i18n-anonymous-deny.test.ts.' },
  // ── ADR-0138 D2 (card E2) — "the decision is taken once per domain, as the
  // domain's first statement, never surface by surface". These three domains
  // decided it per face — below a capability probe or a method check — until
  // the decision moved to their entry, the `/analytics` shape above: one
  // handler body, one domain-wide floor, a gate pin that goes STALE when the
  // floor is deleted, and the domain's ledger key classified beside it.
  { id: 'anonymous-deny-notifications', summary: 'anonymous-deny on the in-app notification inbox surface', state: 'enforced',
    enforcement: 'runtime/domains/notifications.ts handleNotificationRequest — shouldDenyAnonymous DOMAIN-WIDE as the handler\'s FIRST statement, ahead of the inbox capability probe (so a 401-vs-501 difference cannot fingerprint whether the deployment carries an inbox) and ahead of every face; every face, and every path the domain does not serve, answers the dispatcher-wrapper 401 UNAUTHENTICATED, and a signed-in caller is served as before',
    covers: ['notifications:domains/notifications.ts:anonymous-gate', 'dispatcher-domain:route-ledger.ts:/notifications'],
    note: 'Before the move the decision was the domain\'s own user-id check, written below the capability probe, so a deployment without an inbox answered an anonymous caller 501 while one with an inbox answered 401 — the booted showcase carries an inbox, which is why the sweep read 401 there. Gating the DOMAIN rather than each face keeps a newly added face from arriving ungated. Unit-proven in runtime/domains/domain-floor-anonymous-deny.test.ts (every face and an unserved path refused 401 before any service is resolved, both anonymous shapes the dispatcher produces, an empty slot still 401, the signed-in control unchanged); on the booted showcase the mounted faces are held to 401 by the anonymous door sweep\'s everything-else class.' },
  { id: 'anonymous-deny-keys', summary: 'anonymous-deny on the API-key mint surface', state: 'enforced',
    enforcement: 'runtime/domains/keys.ts handleKeysRequest — shouldDenyAnonymous DOMAIN-WIDE as the handler\'s FIRST statement, ahead of the method check (so an anonymous caller is never answered the 405 describing the route\'s shape) and ahead of the body whitelist and the data-service probe; every verb answers the dispatcher-wrapper 401 UNAUTHENTICATED, and a session-admitted caller reaches the mint exactly as before (a caller admitted by an API key is refused by the next row, `keys-mint-session-required`)',
    covers: ['keys:domains/keys.ts:anonymous-gate', 'dispatcher-domain:route-ledger.ts:/keys'],
    note: 'Before the move the decision was the domain\'s own user-id check, written below the method check, so an anonymous caller using any verb but POST was answered 405. The key is pinned to the caller and never read from the body; that rule is unchanged and runs after this floor. Unit-proven in runtime/domains/domain-floor-anonymous-deny.test.ts (the mint face and every unserved verb refused 401 before any service is resolved; a member still gets the 405 for a wrong verb and reaches the data service on POST); on the booted showcase the mounted face is held to 401 by the anonymous door sweep\'s everything-else class.' },
  { id: 'keys-mint-session-required', summary: 'the API-key mint surface admits only a signed-in session (an API-key-admitted caller cannot mint a key)', state: 'enforced',
    enforcement: 'runtime/domains/keys.ts handleKeysRequest — DOMAIN-WIDE, directly below the anonymous decision (`anonymous-deny-keys`) and ahead of the body read and the method check, the handler admits only `context.admission?.credential === \'session\'` (the credential resolveAuthzContext decided, handed to the request by the dispatcher\'s identity step); every other admission — an API key in any of its three header spellings, or no recorded admission at all — answers 403 PERMISSION_DENIED with nothing read and nothing written',
    note: 'Positive on purpose: the check names the one credential that may mint, so a credential the door was never told about is refused rather than admitted. A session cookie sent beside a key does not lift the refusal, because the key decides the admission. No `covers` key: this is a predicate inside a domain the `anonymous-deny-keys` row already classifies, so it adds no entry point for `discover()` to see. Unit-proven in runtime/domains/keys-mint-interactive-session.pin.test.ts (through dispatch: the session-admitted mint lands one row pinned to the session user; each API-key header spelling, a key beside a session cookie, and every other verb under a key answer 403 PERMISSION_DENIED with nothing written; a session-admitted wrong verb still answers 405 and an anonymous caller still 401. Through the handler: no admission and an `api_key` admission are refused before the body is read or any service is resolved, and a session admission mints).' },
  { id: 'anonymous-deny-share-links', summary: 'anonymous-deny on the share-link management surface of the dispatcher (the two token faces are ADR-0138 D2 class 2)', state: 'enforced',
    enforcement: 'runtime/domains/share-links.ts handleShareLinksRequest — shouldDenyAnonymous DOMAIN-WIDE as the domain\'s first decision, ahead of the share-link service probe and every face, with the ONE exception ADR-0138 D2 names for this domain: the two token faces (GET /:token/resolve, GET /:token/messages), selected by the same isPublicShareLinkRoute predicate that marks them public, which the capability token admits (class 2). Every other face, and every path or verb the domain does not serve, answers the dispatcher-wrapper 401 UNAUTHENTICATED',
    covers: ['share-links:domains/share-links.ts:anonymous-gate', 'dispatcher-domain:route-ledger.ts:/share-links'],
    note: 'The DISPATCHER domain only: the dispatcher twin of the plugin-sharing mount, the surface a per-environment kernel serves share links from, and unobservable on the standalone showcase boot, where plugin-sharing mounts its own routes. Before the move the decision was the management faces\' own user-id check, written inside the body below the service probe, so a deployment without the share-link service answered an anonymous caller 501. A new public face here is an amendment of ADR-0138, never an edit to the predicate alone. Unit-proven in runtime/domains/domain-floor-anonymous-deny.test.ts (each management face and every unserved path or verb refused 401 before any service is resolved, both anonymous shapes; the token faces still admitted and judged by the token; the signed-in control unchanged).' },
  // ── ADR-0138 D2 (card E2), the second slice — the two dispatcher domains
  // that made NO anonymous decision of their own: an unauthenticated caller
  // was answered by whichever face it named. Same shape as the three above:
  // the decision is the handler's first statement, a gate pin goes STALE when
  // it is deleted, and the domain's ledger key is classified beside it. No D2
  // door class runs through either domain (class 4 reaches the CRUD pipeline
  // from the transport's fallback seam, never through `/data`).
  { id: 'anonymous-deny-ui', summary: 'anonymous-deny on the rendered-view surface of the dispatcher', state: 'enforced',
    enforcement: 'runtime/domains/ui.ts handleUiRequest — shouldDenyAnonymous DOMAIN-WIDE as the handler\'s FIRST statement, ahead of the path parse, the type-parameter check and the protocol probe; every face, and every path the domain does not serve, answers the dispatcher-wrapper 401 UNAUTHENTICATED, and a signed-in caller is served as before',
    covers: ['ui:domains/ui.ts:anonymous-gate', 'dispatcher-domain:route-ledger.ts:/ui'],
    note: 'The DISPATCHER domain only: where @objectstack/rest is mounted, its guarded `ui` family serves the same paths and answers an anonymous caller 401, so the booted showcase never reaches this handler and its pins are unit pins. Before the move this domain made no anonymous decision of its own. Unit-proven in runtime/domains/domain-floor-anonymous-deny.test.ts (every spelling of the view face and every unserved path refused 401 before any service is resolved, both anonymous shapes; no protocol and a repeated type still 401; the signed-in control unchanged: served, 501 without a protocol, 400 for a repeated type); the registry route to the domain through dispatch() is pinned anonymous 401 and signed-in 200 in runtime/domain-handler-registry.test.ts.' },
  { id: 'anonymous-deny-data', summary: 'anonymous-deny on the CRUD data surface of the dispatcher', state: 'enforced',
    enforcement: 'runtime/domains/data.ts handleDataRequest — shouldDenyAnonymous DOMAIN-WIDE as the handler\'s FIRST statement, ahead of the path parse, the multi-tenant environment check and every read and write face; every face, and every path or verb the domain does not serve, answers the dispatcher-wrapper 401 UNAUTHENTICATED (a CORS preflight keeps its pass), and a signed-in caller reaches the CRUD pipeline exactly as before',
    covers: ['data:domains/data.ts:anonymous-gate', 'dispatcher-domain:route-ledger.ts:/data'],
    note: 'The DISPATCHER domain only: where @objectstack/rest is mounted, its `crud` family serves the same paths behind its own per-route check, so the booted showcase never reaches this handler and its pins are unit pins. Before the move this domain made no anonymous decision of its own, so an anonymous caller was answered by the face it named: the CRUD gate\'s refusal of the guest envelope (403), a validation answer (400) or the environment check (428). D2 class 4 is unaffected: a declared object_operation endpoint reaches callData from the fallback seam, not through this handler, and the anonymous door sweep keeps proving it. Unit-proven in runtime/domains/domain-floor-anonymous-deny.test.ts (every read and write face and every unserved path or verb refused 401 before any service is resolved, both anonymous shapes; the 400 and 428 answers behind the floor; the signed-in control unchanged) and through dispatch() in runtime/domains/data-permission-denied-envelope.test.ts (anonymous 401 before the engine is asked).' },

  // #22576 — the `/approvals/act` dispatcher domain (segment 2 of ruling A on
  // #22438, "token-only, aligned with self-hosted"). Unlike every
  // anonymous-deny row above, this surface is session-less BY DESIGN: the
  // holder of an e-mail / IM action link has no session, and the ADR-0043
  // action token IS the authorization. So the honest class is not "anonymous
  // is refused" but "the token is the only credential, and it is enforced":
  // the row names the token chain as its enforcement site, and the two
  // dispatcher preamble gates that were aligned to it for the exact path and
  // nothing wider. ⛔ Ids stay in this comment, out of the row's strings.
  //
  // Not HIGH_RISK, and the reason is the list's own definition: HIGH_RISK marks
  // a primitive guarding object DATA through a sibling HTTP entry point. This
  // door serves no record read or query — it renders one confirm page and
  // records one decision, as the approver the token binds — and its proofs are
  // the plugin's own redemption suite plus the two-door wire suite, neither of
  // which lives in this directory. The honest upgrade path is a dogfood proof
  // that drives the route at its literal wire path and claims this row back.
  { id: 'approval-action-token', summary: 'ADR-0043 approval action page (`/approvals/act`, GET renders / POST redeems) — session-less by design: the single-use, approver-bound action token is the ONLY credential; no session, cookie or Authorization header is read, and a signed-in caller is treated exactly as an anonymous one', state: 'enforced',
    enforcement: 'plugin-approvals/approval-service.ts resolveActionToken → peekActionToken (GET: validate WITHOUT consuming, never decides) / redeemActionToken (POST: consume FIRST, then decide AS the token\'s bound approver) — the ADR-0043 chain: SHA-256 token-hash lookup, not consumed, not expired, request still `pending`, approver still holding the slot; reached through IApprovalService.handleActionPage by runtime/domains/approvals.ts, which forwards the transport\'s request UNREAD and adds no credential of its own (an absent slot or member is a typed 501, never a route miss). The two dispatcher preamble gates are aligned to token-only for the EXACT path (unscoped or environment-scoped) and nothing wider: core/security/auth-gate.ts ALLOW_ROUTES [approvals, act] (ADR-0069) and runtime/http-dispatcher.ts enforceProjectMembership → isApprovalsActPath. The self-hosted raw-app mount (plugin-approvals approvals-plugin.ts mountActionPages) runs the same chain on the same token store',
    covers: ['dispatcher-domain:route-ledger.ts:/approvals/act'],
    note: 'The DISPATCHER domain only: on a self-hosted kernel the same path is served from the raw Hono app and never reaches the dispatcher, which is why the route-ledger rows are pinned unobservable on the showcase boot. Unit- and wire-proven, not dogfood-proven: plugin-approvals action-page-member.integration.test.ts drives the member on a real kernel and store (GET never decides; POST decides as the bound approver, audited as that approver; unknown, expired and consumed tokens told on the page with 200; no cookie or Authorization read); runtime domains/approvals-act.test.ts pins the domain on the real HttpDispatcher (the request forwarded unread, HEAD answered as a bodiless GET, 501 for an absent slot or member, a SIGNED-IN non-member reaching the member exactly as an anonymous caller does while /approvals/act/x, /approvals/actx, /approvals, /approvals/requests and /data/task stay membership-checked); core/security/auth-gate.test.ts pins the exact allow-list entry; http-conformance hono-approvals-act.conformance.test.ts drives the real plugin through createHonoApp and the self-hosted mount, where a form POST redeems a live token and HEAD answers identically at both doors.' },

  // #22755 — the `/webhooks/redeliver` dispatcher domain (segment 2 of #22564's
  // stage 2; ruling A on #22438). Unlike `approval-action-token` above, the
  // credential here IS the session: the member judges the caller from the
  // request's own credentials through the `auth` service, so the honest class
  // is "a signed-in caller, scoped to their active organization", and the
  // dispatcher's two preamble gates apply to the path unexempted. ⛔ Ids stay
  // in this comment, out of the row's strings.
  //
  // Not HIGH_RISK, for the list's own reason: it marks a primitive guarding
  // object DATA through a sibling HTTP entry point, and this door serves no
  // record read or query — it replays one outbox row the caller's organization
  // owns. Its proofs are the plugin's member suite and the two-door wire suite,
  // neither of which lives in this directory; a dogfood proof driving the route
  // at its literal wire path is the honest upgrade, and would claim this row.
  { id: 'webhook-redeliver-session', summary: 'Webhook redeliver door (`POST /webhooks/redeliver`, the operator button that replays a finished delivery) — a signed-in caller entitled to administer webhooks may press it, and only for a delivery row of their own active organization; a caller without that entitlement is refused 403 before any row-specific detail; an anonymous caller is refused by the member itself, exactly as the self-hosted mount refuses it', state: 'enforced',
    enforcement: 'plugin-webhooks/webhook-outbox-plugin.ts serveRedeliver — the ONE body both faces run: the caller resolved from the request\'s own credentials through the auth service (no signed-in user: 401 UNAUTHENTICATED), then the webhook-administration entitlement asked of the security service before the body is read (redeliver-entitlement.ts: update on sys_webhook; refused: 403 PERMISSION_DENIED, undecidable: 503 SERVICE_UNAVAILABLE), the caller\'s active organization threaded into messaging.redeliverHttp as the tenant (a row outside it: 404 RESOURCE_NOT_FOUND), and the redelivery veto installed with messaging before the slot is registered (a row whose subscription or signing secret is gone: 409 DELIVERY_NOT_ELIGIBLE); reached through IWebhookService.handleRedeliver by runtime/domains/webhooks.ts, which forwards the transport\'s request UNREAD, resolves the slot per request and adds no credential of its own (an absent slot or member is a typed 501, never a route miss). The two dispatcher preamble gates apply to the exact path with NO exemption: core/security/auth-gate.ts ALLOW_ROUTES does not list it (a session owing an authentication step is refused 403 first) and runtime/http-dispatcher.ts enforceProjectMembership does not skip it (a signed-in non-member of the environment is refused 403 PROJECT_MEMBERSHIP_REQUIRED first). The self-hosted raw-app mount (plugin-webhooks registerAdminRoutes) runs the same body on the same outbox',
    covers: ['dispatcher-domain:route-ledger.ts:/webhooks/redeliver'],
    note: 'The DISPATCHER domain only: on a self-hosted kernel the same path is served from the raw Hono app and never reaches the dispatcher, which is why the route-ledger row is pinned unobservable on the showcase boot. Unit- and wire-proven, not dogfood-proven: plugin-webhooks webhook-redeliver-member.test.ts drives the member on a real kernel, messaging service and outbox (every refusal the contract declares, the tenant scope, the veto, byte parity with the mount); runtime domains/webhooks-redeliver.test.ts pins the domain on the real HttpDispatcher (the request forwarded unread, POST alone claimed, 501 for an absent slot or member, the slot read per request, a signed-in non-member and a gated session stopped before the member while a member of the environment and an anonymous caller reach it); http-conformance hono-webhooks-redeliver.conformance.test.ts drives the real plugin through createHonoApp and the self-hosted mount, where a replay lands in the outbox and every refusal, anonymous first, answers the same bytes at both doors.' },

  // #45722 — the door behind the "Run Again" button on a failed background job.
  { id: 'jobs-run-again-session', summary: 'Run-a-failed-job-again door (`POST /jobs/run-again`, the Setup button on a job run and on a job) — a signed-in session holding `manage_platform_settings`; anonymous denied', state: 'enforced',
    enforcement: 'runtime/domains/jobs.ts handleJobsRunAgainRequest — shouldDenyAnonymous as the handler\'s FIRST statement (401 UNAUTHENTICATED), then only `context.admission?.credential === \'session\'` with no `onBehalfOf` and no agent principal, then the `manage_platform_settings` capability sys_job and sys_job_run require: every other caller answers 403 PERMISSION_DENIED ahead of the body read and of the job service lookup, so nothing tells it whether a job exists or whether the service can run one again',
    proof: 'run-failed-job-again-45722.dogfood.test.ts',
    covers: ['jobs:domains/jobs.ts:anonymous-gate', 'dispatcher-domain:route-ledger.ts:/jobs/run-again'],
    note: 'A job is the deployment\'s and carries no organization, so the capability is the whole rule: organization_admin does not hold it. Each refusal, and that the job service is never asked, is unit-proven in runtime/domains/jobs-run-again-45722.test.ts; the cited proof drives the door on a booted stack as an administrator, a member and an anonymous caller.' },
  // #40711 — the `/webhooks/test` dispatcher domain, the test-send door beside
  // redeliver on the same slot. Same class as `webhook-redeliver-session` and
  // the same admission body (the member shares it with redeliver); not
  // HIGH_RISK for the same reason: it reads no record for the caller, it
  // enqueues one synthetic delivery to a webhook the caller's organization
  // owns. ⛔ Ids stay in this comment, out of the row's strings.
  { id: 'webhook-test-session', summary: 'Webhook test-send door (`POST /webhooks/test`, the Setup button that sends one test delivery to a webhook\'s URL) — a signed-in caller entitled to administer webhooks may press it, and only for a webhook of their own active organization; a caller without that entitlement is refused 403 before the body is read; an anonymous caller is refused by the member itself, exactly as the self-hosted mount refuses it', state: 'enforced',
    enforcement: 'plugin-webhooks/webhook-outbox-plugin.ts serveTestSend — admitted by admitWebhookAdministrator, the same body serveRedeliver runs (no signed-in user: 401 UNAUTHENTICATED; the ADR-0069 auth gate; update on sys_webhook asked of the security service before the body is read: refused 403 PERMISSION_DENIED, undecidable 503 SERVICE_UNAVAILABLE), then webhook-test-send.ts sendWebhookTest refuses a caller admitted with no active organization (403 PERMISSION_DENIED, before anything is read or sent), reads the webhook with the caller\'s active organization as the tenant (a webhook outside it: 404 RESOURCE_NOT_FOUND) and enqueues one synthetic delivery through messaging.enqueueHttp, so the egress guard, signing and the delivery ledger apply as for any event; reached through IWebhookService.handleTest by runtime/domains/webhooks.ts, which forwards the transport\'s request UNREAD, resolves the slot per request and adds no credential of its own (an absent slot or member is a typed 501). The two dispatcher preamble gates apply to the exact path with NO exemption, as for /webhooks/redeliver',
    covers: ['dispatcher-domain:route-ledger.ts:/webhooks/test'],
    note: 'The DISPATCHER domain only: on a self-hosted kernel the same path is served from the raw Hono app and never reaches the dispatcher. Unit- and wire-proven, not dogfood-proven: plugin-webhooks webhook-test-send.test.ts drives the send on a real ObjectQL engine, SQL outbox and HTTP dispatcher (delivered, refused with status, tenant scope, a caller with no active organization refused, unsendable webhooks enqueue nothing); webhook-test-member.test.ts pins the member\'s refusals and its byte parity with the mount; runtime domains/webhooks-test.test.ts pins the domain on the real HttpDispatcher; http-conformance hono-webhooks-test.conformance.test.ts drives the real plugin through createHonoApp and the self-hosted mount.' },

  // #36469 — the `/comments` dispatcher domain (ruling A on #22438, applied to
  // the comment doors). As `webhook-redeliver-session`, the credential IS the
  // session: the member resolves the caller from the request's own
  // credentials, and the dispatcher's two preamble gates apply unexempted.
  // ⛔ Ids stay in this comment, out of the row's strings.
  //
  // The three doors are not HIGH_RISK: each writes one row the caller owns or
  // may resolve, after reading it AS THE CALLER (object grant, organization
  // wall, the comment read gate), so it is no sibling read path around a data
  // gate. Their proofs are the plugin-audit and plugin-security door suites
  // and the two-door wire suite, none of which lives in this directory.
  //
  // This row keeps the domain's ledger key: the population is minted per
  // dispatcher DOMAIN, one key is classified by one row, and the domain also
  // serves the threads read below, which is classified on its own row.
  { id: 'comment-doors-session', summary: 'Comment doors (`DELETE /comments/reactions/:id`, `PUT /comments/:id/resolution`, `DELETE /comments/:id`) — a signed-in member removes their own reaction, resolves or reopens a thread they can read and may post on, and removes a comment they wrote with no reply under it; a row the caller cannot read answers as unknown, another member\'s row is refused 403, and an anonymous caller is refused 401 by the door itself, exactly as the self-hosted mount refuses it. The domain\'s fourth shape, the comment threads read (`POST /comments/threads/query`), is classified by comment-threads-read-session', state: 'enforced',
    enforcement: 'core/security/own-row-delete-routes.ts (the unreact and own-comment delete doors) and plugin-audit/comment-routes.ts (the resolution door) — the caller resolved from the request\'s own credentials (ownRowDeleteCallerResolver: no signed-in user 401, a held sign-in 403), the row read AS THE CALLER (object grant, organization wall, comment read gate; unreadable = unknown 404), the owner column checked (403 PERMISSION_DENIED) or the posting gate asked (canWriteObject insert on sys_comment), then a system write attributed to the caller; reached through ICommentDoorsService.handleCommentDoor by runtime/domains/comments.ts, which claims exactly the four method and path shapes (the three doors and the threads read), forwards the transport\'s request UNREAD, resolves the slot per request and adds no credential of its own (an absent slot or member is a typed 501, never a route miss). The two dispatcher preamble gates apply with NO exemption: core/security/auth-gate.ts ALLOW_ROUTES does not list the paths and runtime/http-dispatcher.ts enforceProjectMembership does not skip them. The member runs the very registration the self-hosted mount runs (plugin-audit comment-doors-member.ts over registerCommentDoors in audit-plugin.ts)',
    covers: ['dispatcher-domain:route-ledger.ts:/comments'],
    note: 'The DISPATCHER domain only: on a self-hosted kernel the same paths are served from plugin-audit\'s mount on the kernel\'s http.server and never reach the dispatcher. Unit- and wire-proven, not dogfood-proven: runtime domains/comments.test.ts pins the domain on the real HttpDispatcher (the four shapes forwarded unread, every other method and path the ordinary miss, 501 for an absent slot or member, the slot read per request, the environment-scoped spelling forwarded at the wire path, a signed-in non-member and a gated session stopped before the member); http-conformance hono-comment-doors.conformance.test.ts drives the real AuditPlugin through createHonoApp on a kernel with no http.server (unreact, resolve and reopen, own-comment delete land in the store) and answers the anonymous refusal and refused bodies with the same bytes as the self-hosted mount; plugin-security comment-doors.integration.test.ts and comment-reaction-unreact-door.integration.test.ts hold the doors\' grants on the real stack. The threads read the domain also serves carries its own row and its own end-to-end proof (comment-threads-read-session).' },

  // #39134 — the comment threads read (`POST /comments/threads/query`), split
  // out of `comment-doors-session` by the maintainer's ruling recorded on
  // #39134 (card comment 7363771779, option B of analysis 7361405247): it is
  // its own HIGH_RISK row, proved end to end on the hosted door too. ⛔ Ids
  // stay in this comment, out of the row's strings.
  //
  // HIGH_RISK for the list's own reason: unlike the three doors above it
  // ANSWERS object data — the comments on, and the ids and display names of,
  // the records of any object a list filter selects — through a sibling HTTP
  // entry point, on the self-hosted mount and on the hosted dispatcher.
  //
  // No `covers`, on purpose. The ratchet discovers entry points per REST
  // route family and per dispatcher DOMAIN (plus the named probes), and this
  // read lives inside the `/comments` domain, whose one key stays classified
  // by `comment-doors-session` above (a key is classified by exactly one row,
  // and the classified-keys pin lists it there). A shape added inside a
  // classified domain mints no key, so the binding that holds this read is
  // the HIGH_RISK list plus the mutual row ↔ proof attribution, not `covers`.
  { id: 'comment-threads-read-session', summary: 'The comment threads read (`POST /comments/threads/query`), on the self-hosted mount and on the hosted dispatcher — a signed-in member is answered the top-level comments on the records a list filter selects and they may read, with each record\'s id and display name: a record outside the caller\'s row scope is not answered, a caller with no read on the object (or a filter naming a field they cannot read) gets that read\'s own 403 PERMISSION_DENIED, and an anonymous caller is refused 401 by the read itself; on the hosted dispatcher a signed-in caller who is not a member of the environment is refused 403 PROJECT_MEMBERSHIP_REQUIRED before the read runs', state: 'enforced',
    enforcement: 'plugin-audit/comment-threads-query.ts — the caller resolved as the comment doors resolve it (no signed-in user 401, a held sign-in 403), the strict body refused before any read (400 VALIDATION_ERROR), then every read AS THE CALLER and none as the system: ObjectQL planReadScope plans the caller\'s read of the object with the filter (row scope, field read, organization wall; refused: the read\'s own 403 PERMISSION_DENIED) and hands back the subquery that scopes sys_comment.record_id to it, the threads are one ordinary read of sys_comment under the comment read gate, and the records\' display names one read of the object for their ids. Self-hosted: served from plugin-audit\'s mount on the kernel\'s http.server (registerCommentDoors in audit-plugin.ts). Hosted: reached through ICommentDoorsService.handleCommentDoor by runtime/domains/comments.ts, which forwards the transport\'s request UNREAD, body and query string included, and adds no credential of its own, behind the two dispatcher preamble gates with NO exemption (core/security/auth-gate.ts ALLOW_ROUTES does not list the path; runtime/http-dispatcher.ts enforceProjectMembership does not skip it); the member runs the very registration the self-hosted mount runs (plugin-audit comment-doors-member.ts)',
    proof: 'comment-threads-query.dogfood.test.ts',
    note: 'HIGH-RISK, proven end to end on both faces by comment-threads-query.dogfood.test.ts, which boots a real org-bound stack with the real SecurityPlugin and AuditPlugin. Self-hosted mount, at HTTP: a row-scoped member is not answered the hidden record\'s thread, a member with no read on the object is refused 403 PERMISSION_DENIED, a filter on a field the caller cannot read 403 PERMISSION_DENIED, anonymous 401. Hosted (`[hosted]`): the same read through a runtime HttpDispatcher alone over the same stack, the way a hosted tenant kernel with no http.server is reached: a full reader and a row-scoped member each answered exactly their readable records\' threads, the member with no read 403 PERMISSION_DENIED, anonymous 401 UNAUTHENTICATED, and, behind a host whose kernel resolver places the request in an environment, a signed-in non-member 403 PROJECT_MEMBERSHIP_REQUIRED with the read never planned while a member of it is answered. The membership store there is a fixture standing in for the cloud-provided sys_environment_member; the judgment over it is the dispatcher\'s own. Unit and wire pins beside it: runtime domains/comments.test.ts (the read forwarded with its body and query string, a non-member stopped before the member) and http-conformance hono-comment-doors.conformance.test.ts (the read answers a page, and its own refusals answer the same bytes at both doors with a permission stand-in).' },

  // #36506 — the `/personal-views` and `/attachments` dispatcher domains (ruling
  // A on #22438, applied to the personal-view delete door and the attachment
  // removal and rename doors), through the shared bridge `own-door-bridge.ts`.
  // #40893 — the `/work` domain joins it: the task and note delete doors are the
  // same core own-row door (ruling 6879388034 on ADR-0090 D5).
  // As `comment-doors-session`, the credential IS the session: each member
  // resolves the caller from the request's own credentials, and the
  // dispatcher's two preamble gates apply unexempted.
  // ⛔ Ids stay in this comment, out of the row's strings.
  //
  // Not HIGH_RISK, for the reason `comment-doors-session` gives: each door
  // writes one row after reading it AS THE CALLER, so it is no sibling read
  // path around a data gate.
  { id: 'own-row-doors-session', summary: 'Own-row doors (`DELETE /personal-views/:id`, `DELETE /attachments/:id`, `PATCH /attachments/:id`, `GET /attachments/:id/versions`, `POST /attachments/:id/versions/:number/restore`, `DELETE /work/tasks/:id`, `DELETE /work/notes/:id`) — a signed-in member removes a personal view they saved, a task or note they own, and removes or renames an attachment they uploaded, lists the versions of an attachment they can read, and restores one where they may attach to the parent record; a row the caller cannot read answers as unknown, another member\'s row is refused 403, and an anonymous caller is refused 401 by the door itself, exactly as the self-hosted mount refuses it', state: 'enforced',
    enforcement: 'core/security/own-row-delete-routes.ts (the personal-view, attachment, task and note removal doors) and service-storage/attachment-removal-routes.ts and attachment-version-routes.ts (the rename and version doors) — the caller resolved from the request\'s own credentials (ownRowDeleteCallerResolver: no signed-in user 401, a held sign-in 403), the row read AS THE CALLER (object grant, organization wall, the owner-only scope of sys_personal_view, the attachment read-visibility gate, the private sharing of sys_task and sys_note; unreadable = unknown 404), the owner column checked (403 PERMISSION_DENIED; on sys_task and sys_note an agent principal is refused 403 even on its own row) or the update gate asked, then a system write attributed to the caller; reached through IPersonalViewDoorsService.handlePersonalViewDoor, IAttachmentDoorsService.handleAttachmentDoor and ITaskNoteDoorsService.handleTaskNoteDoor by runtime/domains/own-door-bridge.ts (personal-views.ts, attachments.ts, task-notes.ts), which claims exactly the door shapes, forwards the transport\'s request UNREAD, reads the REQUEST kernel\'s slot per request and adds no credential of its own (an absent slot or member is a typed 501, never a route miss). The two dispatcher preamble gates apply with NO exemption: core/security/auth-gate.ts ALLOW_ROUTES does not list the paths and runtime/http-dispatcher.ts enforceProjectMembership does not skip them. Each member runs the very registration its self-hosted mount runs (plugin-auth personal-view-door-member.ts and task-note-door-member.ts, service-storage attachment-door-member.ts, over plugin-hono-server createDoorTableMember)',
    covers: ['dispatcher-domain:route-ledger.ts:/personal-views', 'dispatcher-domain:route-ledger.ts:/attachments', 'dispatcher-domain:route-ledger.ts:/work'],
    note: 'The DISPATCHER domains only: on a self-hosted kernel the same paths are served from the plugins\' mounts on the kernel\'s http.server and never reach the dispatcher. Unit-, wire- and dogfood-proven: runtime domains/own-door-bridge.test.ts pins both domains on the real HttpDispatcher (the door shapes forwarded unread, every other method and path the ordinary miss, 501 for an absent slot or member, the slot read per request and only from the request kernel, the environment-scoped spelling forwarded at the wire path, a signed-in non-member and a gated session stopped before the member); personal-view-row-scope.dogfood.test.ts and member-attachment-baseline.dogfood.test.ts drive each door through a dispatcher alone over the real showcase and attachments stacks (`[hosted]`: the owner\'s removal and rename land, another member is refused as on the self-hosted door, anonymous is 401); http-conformance hono-task-note-doors.conformance.test.ts drives both `/work` doors through createHonoApp over a kernel with no http.server with real better-auth sessions (the owner\'s task and note removals land, the assignee 403, a non-reader 404, anonymous 401, each refusal byte-identical to the self-hosted mount).' },
  { id: 'print-door-session', summary: 'The print door (`POST /print/records`) on a kernel with no http.server — a signed-in member acting for themselves prints a record page they can read and receives the PDF as a download, nothing stored; an anonymous caller is refused 401 and an impersonation session 403 by the door itself, exactly as the self-hosted mount refuses them', state: 'enforced',
    enforcement: 'service-print/print-routes.ts registerPrintRoutes — the caller resolved from the request\'s own credentials (resolveCaller: no signed-in user 401 UNAUTHENTICATED, a held sign-in 403), an impersonation session refused 403 PERMISSION_DENIED (impersonatorOf reads session.impersonatedBy), then PrintService.printRecordToPdf runs AS THE CALLER (the record read — read access is the whole permission a print asks — and the per-print session minted for that user; no write, no attachment); reached through IPrintDoorService.handlePrintDoor by runtime/domains/own-door-bridge.ts (print.ts), which claims exactly `POST /print/records`, forwards the transport\'s request UNREAD, reads the REQUEST kernel\'s `print` slot per request and adds no credential of its own (an absent slot or member is a typed 501, never a route miss). The two dispatcher preamble gates apply with NO exemption: core/security/auth-gate.ts ALLOW_ROUTES does not list the path and runtime/http-dispatcher.ts enforceProjectMembership does not skip it. The member runs the very registration the self-hosted mount runs (service-print print-door-member.ts, over plugin-hono-server createDoorTableMember)',
    covers: ['dispatcher-domain:route-ledger.ts:/print'],
    note: 'The DISPATCHER domain only: on a self-hosted kernel the same path is served from PrintServicePlugin\'s mount on the kernel\'s http.server and never reaches the dispatcher. Unit- and wire-proven: runtime domains/own-door-bridge.test.ts pins the domain on the real HttpDispatcher (the door shape forwarded unread, every other method and path the ordinary miss, 501 for an absent slot or member, the slot read per request and only from the request kernel, a signed-in non-member and a gated session stopped before the member); http-conformance hono-print-door.conformance.test.ts drives createHonoApp over a kernel with no http.server with real better-auth sessions (anonymous 401 and a signed-in member with no engine 503, each byte-identical to the self-hosted mount; no plugin 501). The impersonation refusal is pinned on the self-hosted mount (print-door-impersonation.dogfood.test.ts); the bridged face runs the same handler.' },

  // #39920 — the `/calendar-feeds` dispatcher domain: three own-row doors
  // (make, reset and delete the caller's calendar subscription link) and the
  // feed a calendar app polls. The three doors take the session as their
  // credential, as `own-row-doors-session`; the feed takes the token in its
  // path and nothing else, as `approval-action-token` does. One domain mints
  // one key, so one row classifies both shapes. ⛔ Ids stay in this comment,
  // out of the row's strings.
  //
  // HIGH_RISK for the list's own reason: the feed ANSWERS object data (one
  // calendar view's events) through a sibling HTTP entry point, to a caller
  // with no session. It reads them as the link's owner, and the end-to-end
  // proof is calendar-feed.dogfood.test.ts. ADR-0138 D2's dated note of
  // 2026-12-21 admits it as a class-2-shaped door (#42448).
  { id: 'calendar-feed-doors', summary: 'Calendar subscription doors (`POST /calendar-feeds`, `POST /calendar-feeds/:id/reset`, `DELETE /calendar-feeds/:id`) and the feed (`GET /calendar-feeds/:token/calendar.ics`) on a kernel with no http.server — a signed-in member makes or resets a private read-only link to one calendar view they can read (an interactive session only, never an API key) and deletes their own link (the own-row delete door, which also admits the owner\'s API key); another member\'s link answers as unknown; the feed is served to whoever holds the token, with no session, as the owner\'s own read of that view, and every link that does not serve (unknown, reset or deleted, owner banned, no longer a member or held by an account-scope authentication policy, view gone or no longer a calendar view, organization switch off) answers the same 404', state: 'enforced',
    enforcement: 'plugin-auth/calendar-feed-routes.ts — make and reset resolve the caller from the request\'s own SESSION only (no signed-in session 401 UNAUTHENTICATED, an API key included: it resolves no session caller; a held sign-in refused 403 by the auth gate), reset reads the link AS THE CALLER (sys_calendar_feed is owner-only, so another member\'s link answers as unknown 404; a readable row of another user is refused 403 PERMISSION_DENIED), and both write only the caller\'s own rows in their active organization and store sha256(token) only; delete is the own-row delete door (core/security/own-row-delete-routes.ts: the caller resolved from the request\'s session or API key, no caller 401, the row read AS THE CALLER so another member\'s link is unknown 404, the owner column checked 403, then a system delete attributed to the caller); the feed door hashes the path token, looks the row up, then judges it on every read (the organization switch calendar_feeds.enabled, the owner present and not banned, still a member of the link\'s organization, held there by no account-scope authentication policy, the view still a calendar view) and reads the view\'s records AS THE OWNER through calendar-feed-source.ts (the owner\'s object grant, row scope, field read and organization wall; a refused read does not serve), every refusal the same 404. Reached through ICalendarFeedDoorsService.handleCalendarFeedDoor by runtime/domains/own-door-bridge.ts (calendar-feeds.ts), which claims exactly the four door shapes, forwards the transport\'s request UNREAD, reads the REQUEST kernel\'s calendar-feeds slot per request and adds no credential of its own (an absent slot or member is a typed 501, never a route miss). The dispatcher\'s preamble gates apply to the three management doors with NO exemption; runtime/http-dispatcher.ts enforceProjectMembership skips the feed path alone (isCalendarFeedReadPath), as it skips the public share-link resolve, so the token is judged as the self-hosted mount judges it. The member runs the very registration the self-hosted mount runs (plugin-auth calendar-feed-door-member)',
    covers: ['dispatcher-domain:route-ledger.ts:/calendar-feeds'],
    proof: 'calendar-feed.dogfood.test.ts',
    note: 'HIGH-RISK, proven end to end on the self-hosted mount by calendar-feed.dogfood.test.ts, which boots a real org-bound stack with the real SecurityPlugin and AuthPlugin: links made through the create door by a signed-in member, every feed read anonymous at the literal wire path; the owner\'s readable events served as text/calendar, a record the owner\'s row scope hides left out (an administrator\'s link over the same view is answered it), a field the owner cannot read left out, and a made-up token, the token a reset replaced and a deleted link\'s token each the same 404 while the reset\'s new token serves. The DISPATCHER domain is the same handler: on a self-hosted kernel the same paths are served from plugin-auth\'s mount on the kernel\'s http.server and never reach the dispatcher. Unit and integration pins beside it: plugin-auth calendar-feed.integration.test.ts drives a real ObjectQL engine with the real security stack (the owner\'s events served, a record or field the owner cannot read left out, the view filter followed, and each refusal — made-up token, deleted link, switch off and on, banned owner, owner who left, foreign organization, view no longer a calendar — the same 404; create refuses a named owner and a non-calendar view, reset of another member\'s link is unknown, an impersonation write names the administrator); calendar-feed-door-member.test.ts pins the member byte for byte against the mount; runtime domains/own-door-bridge.test.ts pins the domain on the real HttpDispatcher and domains/calendar-feeds.test.ts the membership-skip predicate (the feed path bare and environment-scoped, no other path).' },

  // ── ADR-0138 D2 — THE CLOSED LIST OF DOORS (card E2) ─────────────────────
  //
  // "An unauthenticated request is served by exactly these six door classes";
  // everything else answers 401, decided per domain (the `anonymous-deny-*`
  // rows above). Each row below is one class, and names its enforcing site as
  // D2's table does. Naming a seventh class is an amendment of ADR-0138, never
  // a row appended here alone.
  //
  // ONE proof claims all six: `anonymous-door-sweep.dogfood.test.ts`, the
  // in-tree evidence of the record's criterion 2. It boots the showcase, sends
  // one unauthenticated request per registered route, and judges each by its
  // closed classification (`anonymous-door-sweep.classification.ts`); and it
  // asserts each class on a REAL subject, ADMITTED and REFUSED — the refused
  // leg is each class's standing negative control (an undeclared form, a
  // revoked token, an `org`-audience book, a session-gated endpoint of the same
  // type, a private file). Remove a class's admission and its admitted leg
  // turns red; a class whose door stopped admitting cannot stay recorded here.
  //
  // ⚠️ What the sweep's legs cannot reach is stated where it applies: class 1
  // is the only class that owns a whole route family (both `forms` routes are
  // its doors), so it is the only one of the six that classifies a ledger key;
  // the other five ride families and domains whose other faces are the
  // everything-else class.
  { id: 'anonymous-door-public-form', summary: 'ADR-0138 D2 class 1 — the public form doors (resolve and submit), admitted by the form\'s own sharing declaration: enabled, anonymous, a public link naming the slug', state: 'enforced',
    enforcement: 'rest/rest-server.ts RestServer.registerFormEndpoints — which forms are open is the one anonymous-intake rule shared with publish (the form\'s sharing declaration, a withdrawal in any layer closing it), and an open form runs as the form grant; plugin-security/security-plugin.ts SecurityPlugin, the publicFormGrant branch — insert and read-back on that one object, nothing else, with the server-managed anchors stripped',
    proof: 'anonymous-door-sweep.dogfood.test.ts',
    covers: ['rest-family:rest-route-ledger.ts:forms'],
    note: 'The REST `forms` family is exactly these two routes and both are the class, which is the property a family key needs. The proof resolves and submits a form that declares anonymous sharing (200; the submit answers the created id and nothing it stored) and refuses a slug no form declares. The grant\'s strip is its own row (`public-form-managed-anchors`).' },
  { id: 'anonymous-door-share-link', summary: 'ADR-0138 D2 class 2 — share links, admitted by the capability token; after validation, a read of that one record', state: 'enforced',
    enforcement: 'plugin-sharing/share-link-routes.ts registerShareLinkRoutes — the two token faces validate the token (revoked, expired, unknown, password, audience and the object\'s standing publicSharing switch) and then read the one record it names; the dispatcher twin is runtime/domains/share-links.ts, whose every other face stands on the domain floor (`anonymous-deny-share-links`)',
    proof: 'anonymous-door-sweep.dogfood.test.ts',
    note: 'The proof mints a link signed in, resolves it anonymously to the one record it names, revokes it and is refused. No ledger key: the plugin mount is in neither of the two route ledgers this matrix reads, and the dispatcher twin\'s domain key is classified by its floor row, because that domain\'s other faces are everything-else.' },
  { id: 'anonymous-door-public-book', summary: 'ADR-0138 D2 class 3 — the public book and doc metadata reads, admitted by `book.audience: \'public\'`; reachability only, the ADR-0046 §6.7 audience gate authorizes the read', state: 'enforced',
    enforcement: 'rest/meta-item-read-gate.ts isPublicAudienceRead — the one exception the metadata floor makes: an anonymous GET of the book or doc list or item read skips the deny and the §6.7 audience gate inside that read decides (`public` only), on the REST registrar and on the dispatcher metadata domain alike; every other type, verb and route shape keeps the floor (`anonymous-deny-meta`)',
    proof: 'anonymous-door-sweep.dogfood.test.ts',
    note: 'No route of its own: the class rides the shared metadata read routes, so its ledger keys are the metadata floor\'s. The proof reads the public book, its tree and a doc it claims anonymously, and is refused 401 on an org-audience book, a doc only that book claims, and a write to the public book.' },
  { id: 'anonymous-door-endpoint-object-operation', summary: 'ADR-0138 D2 class 4 — `authRequired: false` endpoints of `type: \'object_operation\'`, admitted by the endpoint declaration with its armed rate limit; the request runs as the guest envelope under the guest\'s grants', state: 'enforced',
    enforcement: 'runtime/security/resolve-execution-context.ts resolveExecutionContext — the runtime face takes the explicit guest entry (ADR-0138 D9: principalKind guest, positions [guest], never isSystem, no user), so the CRUD gate judges the guest; with nothing bound to the guest, its empty grant set denies (ADR-0138 D3)',
    proof: 'anonymous-door-sweep.dogfood.test.ts',
    note: 'Declared endpoints are served from the transport\'s fallback seam and sit in no route table, so the class has no ledger key; the proof reads them from the metadata service. It asserts the engine is asked once, with the guest envelope, and the answer is D3\'s empty-state refusal, and that the showcase\'s own session-gated endpoint of the same type answers 401.' },
  { id: 'anonymous-door-endpoint-flow', summary: 'ADR-0138 D2 class 5 — `authRequired: false` endpoints of `type: \'flow\'`, admitted by the endpoint declaration with its armed rate limit; the guest envelope at the door, and inside the flow its own declared runAs', state: 'enforced',
    enforcement: 'runtime/security/resolve-execution-context.ts resolveExecutionContext (the guest envelope at the door), then @objectstack/service-automation, which runs the flow under its own declared runAs',
    proof: 'anonymous-door-sweep.dogfood.test.ts',
    note: 'No ledger key, for the reason class 4 states. The proof asserts the flow runs once, started with the guest envelope (positions [guest], no user, not system), and serves its output and nothing else, and that the showcase\'s own session-gated flow endpoint answers 401. The publish refusal of an anonymous flow door whose target runs as system is ADR-0138 D2b, a separate slice of the same card.' },
  { id: 'anonymous-door-public-read-file', summary: 'ADR-0138 D2 class 6 — the `acl: \'public_read\'` file download (ADR-0104 D3 wave 2), admitted by the file\'s own explicit opt-in; a read of that one file\'s bytes, no principal evaluated', state: 'enforced',
    enforcement: 'service-storage/storage-routes.ts registerStorageRoutes, at the download gate authorizeDownload that both download routes call — a file whose acl is public_read is served without a principal; the upload routes create every file private, so the door opens only by that explicit opt-in',
    proof: 'anonymous-door-sweep.dogfood.test.ts',
    note: 'The storage routes are service-storage\'s own mount, recorded in its own per-package ledger and in neither of the two route ledgers this matrix reads, so the class has no ledger key here. The proof uploads two files signed in, opts one into public_read, serves its own bytes anonymously at both download doors, and is refused 401 at both doors on the private one.' },

  // ── #2992 / ADR-0096 D4 — latent execution surfaces (pre-wiring identity
  // admission). Neither surface is reachable by a client today; these rows
  // register their identity posture NOW so the ratchet (see the probes +
  // transport tripwires in authz-conformance.test.ts) blocks wiring a client
  // transport without the identity story — in CI, not in an adversarial
  // review after the fact.
  //
  // [#9083] "Blocks" is load-bearing only since #9083. The ratchet made the
  // wired transport UNCLASSIFIED, but ANY row could then classify it — the
  // absence-recording row below included — so the identity story was one
  // `covers` append away from being optional. The admission rule in the
  // companion test now requires the classifying row to be `enforced`.
  { id: 'realtime-delivery-authz', summary: 'realtime delivery fan-out has NO per-recipient authorization — trusted server-internal subscribers only (a latent surface: identity admission is owed before any client transport ships)', state: 'experimental',
    covers: ['realtime:in-memory-realtime-adapter.ts:publish(trusted-fan-out)'],
    note: 'Surface posture: system (trusted-implicit), pre-wiring — no end-user transport exists (handleUpgrade unimplemented, no REST subscribe route, client RealtimeAPI is a placeholder); the only subscribers are server-internal plugins (webhook auto-enqueuer, knowledge sync). Structural defect: Subscription carries no principal, matchesSubscription filters only by object+eventTypes (RealtimeSubscriptionOptions.filter is declared but never read), and the engine publishes the FULL after-row — so any future external subscriber would receive record bodies cross-tenant that its own find would hide. ADMISSION REQUIREMENT before any WebSocket/SSE/subscribe transport ships: per-recipient RLS/FLS/tenant re-check on delivery (subscription carries the subscriber ExecutionContext) OR id-only payload + client re-fetch. The transport tripwire probes in authz-conformance.test.ts turn a wired transport into an UNCLASSIFIED surface → red CI. Clearing that red by classifying the new key HERE is refused: checkTransportWiredAdmission rejects a TRANSPORT-WIRED key covered by any row that is not `enforced`, and checkLedger separately requires an `enforced` row to name an enforcement site — the two compose into the admission requirement above. Before that admission rule landed, this note promised a gate that did not exist: appending the tripwire key to this row was measured green with ZERO authorization written (and the `removed` state admitted the identical exit), which is the quiet one-line exit that reads as compliance. The honest path out of the red is to write the per-recipient re-check FIRST, then classify the wired key on an `enforced` row naming that site — either this row upgraded (at which point its summary stops recording an absence and must be rewritten) or a new row beside it, leaving this one to carry the pre-wiring fan-out posture and its `publish(trusted-fan-out)` pin. Both are admissible; what the rule forbids is classifying the key while the classifying row still says no authorization exists.' },

  // ── ADR-0096 — MCP execution-surface identity admission (#3167). The MCP
  // server exposes ObjectStack tool execution over two transports with DIFFERENT
  // identity postures; both are pinned here so a refactor can't silently change
  // either. (Corrects #3167's premise that the HTTP admission was missing — it
  // is wired; the real gap is the opt-in stdio transport.)
  { id: 'mcp-http-identity', summary: 'MCP HTTP surface (/api/v1/mcp) admits the caller identity — anonymous denied, OAuth scope-gated, caller ExecutionContext threaded to every tool\'s data op', state: 'enforced',
    enforcement: 'runtime/http-dispatcher.ts handleMcp — requires ec.userId||ec.isSystem (401 else, RFC 9728 WWW-Authenticate advertised when the OAuth track is live); OAuth-token provenance narrows the exposed tool families to the granted MCP scopes (403 on none); buildMcpBridge(context) threads the caller ExecutionContext into every bridge op (callData(..., ec)), and mcp-server-runtime.ts handleHttpRequest builds a fresh per-request McpServer from that principal-bound bridge (registerObjectTools/registerActionTools) — so RLS / FLS / tenant apply exactly as on REST /data',
    // [2026-08-31] The dispatcher `/mcp` domain, at ledger granularity — the
    // same handler the two keys beside it already pin. ⛔ NOT `/mcp/skill`:
    // that is a second handler body (handleMcpSkillRequest) this row's
    // enforcement text does not name, so it stays in the shrink-only baseline.
    covers: [
      'mcp:http-dispatcher.ts:handleMcp', 'mcp:domains/mcp.ts:buildMcpBridge(context-threaded)',
      'dispatcher-domain:route-ledger.ts:/mcp',
    ],
    proof: 'showcase-mcp-http-identity.dogfood.test.ts',
    note: 'The per-request principal-bound tool server is isolated from the long-lived UNSCOPED stdio server (see mcp-stdio-authority). HIGH-RISK, proven end-to-end: the proof boots the real showcase + security + MCP plugin and drives POST /api/v1/mcp — an anonymous tools/call is 401 before any tool runs, and a member\'s query_records over the owner-private showcase_private_note returns ONLY their own rows (if the tool ran unscoped/system — the stdio posture — the other owner\'s rows would leak). Dropping the buildMcpBridge(context) threading (or building an unscoped/system bridge for HTTP) makes the context-threaded key STALE → red CI; a new sibling MCP data handler appears as an UNCLASSIFIED surface until a row covers it. Dispatcher-level unit coverage: http-dispatcher.mcp.test.ts (401, EC-to-bridge) + http-dispatcher.mcp-oauth.test.ts (scope 403). Knowledge passages are built under a system context, so a tool that serves IKnowledgeService.search cannot rely on the row re-check alone: the knowledge service itself asks the object exposure decision (disabled package, apiEnabled / apiMethods for search, the sys_* AI-read posture) and the caller\'s queryable fields per source before searching it, fail closed (service-knowledge knowledge-source-admission.ts, pinned by knowledge-source-admission.test.ts), so RLS / FLS hold for its hits as on REST /data.' },
  { id: 'mcp-stdio-authority', summary: 'MCP stdio transport admits an env-supplied API-key principal — RLS/FLS/tenant applied to record reads, fail-closed on a missing/invalid key, no `system` bypass (opt-in: autoStart / OS_MCP_STDIO_ENABLED=true + OS_MCP_STDIO_API_KEY)', state: 'enforced',
    enforcement: 'mcp/plugin.ts start() — when stdio auto-start is requested it resolves OS_MCP_STDIO_API_KEY through the SAME @objectstack/core chain as HTTP/REST (resolveStdioExecutionContext → resolveAuthzContext → resolveApiKeyPrincipal), builds the caller ExecutionContext, and threads it (re-resolved per call) into the record-reader passed to mcp-server-runtime.ts bridgeResources; record_by_id reads via ql.find(obj, { where:{id}, context }) so RLS/FLS/tenant apply exactly as on REST /data. FAIL-CLOSED: no key / no objectql / an unknown|revoked|expired|owner-less key throws and refuses to start stdio — there is no unscoped fallback and deliberately no OS_MCP_STDIO_IDENTITY=system bypass (full authority = a minted admin/service key; see ADR-0101).',
    covers: ['mcp:plugin.ts:stdio-principal-bound'],
    note: 'ADR-0101. Unlike the raw pre-ADR-0101 bridge (which fed the long-lived server the RAW metadata service + data engine with no ExecutionContext), record_by_id now reads only under a principal resolved from OS_MCP_STDIO_API_KEY, re-resolved per call so a revoked/expired key stops working live. Unit-proven in @objectstack/mcp plugin.test.ts (fail-closed: no key / no objectql / unresolvable key each refuse to start) + mcp-server-runtime.test.ts (record_by_id registered only with a principal-bound reader); the scoped read shares the exact ql.find({context}) enforcement path proven end-to-end by mcp-http-identity (showcase-mcp-http-identity.dogfood.test.ts) and the RLS fixtures. Dropping the principal binding (the resolveStdioExecutionContext threading) makes the stdio-principal-bound key STALE → red CI. NOT high-risk: driving a real stdio transport in-process is impractical, but the reader path is the same RLS-applying engine call the HTTP e2e already exercises.' },
  { id: 'default-profile', summary: 'app-declared default profile (isDefault)', state: 'enforced',
    enforcement: 'plugin-security/security-plugin.ts fallback resolution', proof: 'showcase-default-profile.dogfood.test.ts' },
  // The create-side bucket exclusion narrowed on 2026-09-05 (maintainer ruling,
  // objectstack#15719): it follows the buckets whose columns carry their own
  // ADR-0086 refusal, not the mere presence of `managedBy`. ⛔ The id stays in this
  // comment and out of the strings below — `check:doc-authoring` is right that a
  // runtime string reaches a reader with no tracker.
  { id: 'readonly-static-write', summary: 'static `readonly: true` stripped from non-system UPDATE AND INSERT (first at the data-write ingress; in-engine for every caller since the 2026-09-03 ruling) payloads — neither a direct PATCH nor a direct POST can forge approval/status/amount columns the UI never renders', state: 'enforced',
    enforcement: 'UPDATE: objectql/engine.ts stripReadonlyFields on the single-id + multi-row paths (caller-supplied VALUES only — the entry snapshot carries the caller payload, so a server stamp survives whether the hook ADDED the key or OVERWROTE one the caller also sent). INSERT: objectql/engine.ts runs the SAME stripReadonlyFields inside engine.insert (maintainer ruling 2026-09-03, option C — one semantics, one enforcement point; the metadata-protocol ingress copy that used to cover only the DataProtocol faces while a direct engine.insert caller bypassed it is deleted), after the beforeInsert hooks and before validation, over staticReadonlyInsertSubject (runtime-owned types keep their own pass; the sys_ namespace and the platform-internal managedBy buckets — engine-owned / append-only / better-auth — their own 403 guards — that exclusion was narrowed from managedBy set to anything, so a user-writable bucket is judged on create exactly as on update); the field re-derives its defaultValue. isSystem exempt on both. An internal writer that seeds a readonly column on create does so by one of exactly two mechanisms: (1) a system context — identity provisioning (plugin-auth objectql-adapter.ts wraps its engine in withSystemContext); (2) the platform-object carve-out in staticReadonlyInsertSubject (rule-validator.ts) — a sys_-prefixed object, or one in a platform-internal managedBy bucket, is outside the strip subject (a user-writable bucket is NOT), so the metadata repository (sys-metadata-repository.ts) seeds sys_metadata_history provenance (recorded_by, readonly lookup) and its event-log cursor (event_seq, readonly number) under the CALLER context, and those columns are policed by the object guards of that platform object rather than swallowed by the strip — as is every other platform-object seeder; symmetric with the readonlyWhen strip',
    proof: 'showcase-static-readonly.dogfood.test.ts',
    note: 'The originating field report: `readonly: true` used to be UI-only, so a logged-in non-admin self-approved a 4-stage approval (approval_status/approval_stage/confirmed_total) with one same-session REST PATCH on a draft record — RECORD_LOCKED only guards pending flows, and the draft never entered one. The INSERT face followed: the same non-admin could skip the draft entirely and POST a record already `approval_status:"approved"` — a step SHORTER than the draft-then-PATCH route, and one the UPDATE strip never reached. It was first enforced at the DATA-WRITE INGRESS (not the engine) so it covered every external caller — REST, the GraphQL/MCP dispatcher, bulk import — without stripping internal writers; the maintainer ruling of 2026-09-03 (option C) moved it INTO the engine, so a direct engine.insert caller is covered too. A writer that seeds a readonly column on create does so under a system context (identity provisioning) or, for a platform-internal object (sys_-prefixed, or a managedBy bucket that fails closed on a user write), under the carve-out in staticReadonlyInsertSubject that leaves such objects to their own guards — the metadata repository writing sys_metadata_history.recorded_by provenance and its event_seq event-log cursor under the caller context is that second mechanism, not a system context. The strip is SILENT on both paths (HTTP 2xx, forged value dropped; a stripped INSERT field falls back to its defaultValue). `readonlyWhen` stays INSERT-exempt (a conditional lock needs a prior record). System-context writes (import, seed replay, migration) still seed readonly columns. Engine proof in objectql engine-insert-static-readonly-strip.test.ts (forge stripped against a real ObjectQL, default re-seeded, system context allowed, hook stamps survive, strict refuses); delegation proof in metadata-protocol protocol.readonly-insert.test.ts (every create face forwards whole and surfaces the engine verdict as droppedFields where its contract carries one).' },

  // ── ADR-0057 — ERP authorization core (enforced + e2e proven) ──────────
  { id: 'scope-depth', summary: 'permission-grant access DEPTH (own/own_and_reports/unit/unit_and_below/org)', state: 'enforced',
    enforcement: 'plugin-security getEffectiveScope (stash) + plugin-sharing delegates HIERARCHY scopes to a pluggable IHierarchyScopeResolver (the one built into plugin-sharing (src/hierarchy), or one a distribution registers; none: fail-closed to own; reference resolver in this proof) — ADR-0057 D1', proof: 'showcase-scope-depth.dogfood.test.ts' },
  { id: 'company-depth', summary: 'permission-grant access DEPTH `company`: the records of the companies the granting post covers, whoever owns them', state: 'enforced',
    enforcement: 'plugin-security resolveRecordDepth asks CompanyDepth (company-depth.ts) and answers RecordDepth.companies; plugin-sharing applies them in the read and write filters, the by-id gates and share management (company-depth-arm.ts); both conditions come from core security/company-reach.ts — ADR-0117 D6', proof: 'company-depth-44094.dogfood.test.ts',
    note: 'An organization with fewer than two companies answers as `org`. View All, Modify All and `org` depth are organization-wide. The proof compares every person\'s list, count, read by id, bulk write and write by id with a plain calculation from the posts, on SQLite and PostgreSQL.' },
  { id: 'declarative-rbac-seeding', summary: 'stack-declared positions served by the security catalog + sharingRules served by the sharing-rule service (no row for either)', state: 'enforced',
    enforcement: 'core createSecurityCatalogReader (positions from the registry, ADR-0131 D2) + plugin-sharing createDeclaredSharingRuleSource (declared sharing rules from the registry at enforcement, ADR-0131 D2; the boot writes no sys_sharing_rule row) — ADR-0057 D6', proof: 'showcase-declarative-rbac-seeding.dogfood.test.ts' },
  { id: 'declarative-permission-seeding', summary: 'stack-declared permission sets served by the security catalog with their owning package (no row)', state: 'enforced',
    enforcement: 'core createSecurityCatalogReader (permission sets from the registry, `_packageId` the owner, ADR-0131 D3); the boot writes no sys_permission_set row (C3 stage 6b-2 retired ADR-0086 D5\'s seeding)', proof: 'showcase-permission-seeding.dogfood.test.ts',
    note: 'Was the ADR-0086 D5 seeding pin — declared sets materialized as managed_by:package records. ADR-0131 D3 gives the catalog one home, the registry, and the proof now pins that a declared set is served from it with its package while no row is written.' },
  { id: 'rbac-role-assignment', summary: 'platform-owned RBAC assignment (sys_user_position, decoupled from better-auth membership)', state: 'enforced',
    enforcement: 'runtime/resolve-execution-context.ts reads sys_user_position (union sys_member.role) — ADR-0057 D4' },

  // ── Enforced (unit-proven; e2e proof is a follow-on) ───────────────────
  { id: 'object-crud', summary: 'object CRUD permissions', state: 'enforced',
    enforcement: 'plugin-security/security-plugin.ts checkObjectPermission (fail-closed 403)' },
  { id: 'fls', summary: 'field-level security (read mask + write deny)', state: 'enforced',
    enforcement: 'plugin-security/field-masker.ts + detectForbiddenWrites' },
  { id: 'ownership-stamp', summary: 'owner_id auto-stamp on insert', state: 'enforced',
    enforcement: 'plugin-security/security-plugin.ts (insert owner_id inject)' },
  { id: 'ownership-anchor-guard', summary: 'owner_id is system-managed for non-privileged writers — no client forge (insert) / transfer (update) without the transfer grant', state: 'enforced',
    enforcement: 'plugin-security/security-plugin.ts step 3.5: insert forging a foreign owner is denied unless allowTransfer/modifyAllRecords (batch rows too); update carrying owner_id is a transfer/disown, denied without the grant — single-id no-op echo tolerated via pre-image compare, bulk change-set fails closed; isSystem exempt',
    proof: 'owner-anchor-and-bulk-writes.dogfood.test.ts' },
  { id: 'bulk-write-owner-scoping', summary: 'bulk (multi) update/delete are owner-scoped on OWD-private objects, not just single-id writes', state: 'enforced',
    enforcement: 'objectql/engine.ts seeds opCtx.ast for no-single-id update/delete BEFORE the middleware chain and hands the composed AST to driver.updateMany/deleteMany, so plugin-sharing buildWriteFilter (owner-match + shares) and plugin-security RLS write filters actually bind bulk writes',
    proof: 'owner-anchor-and-bulk-writes.dogfood.test.ts' },
  { id: 'public-form-managed-anchors', summary: 'anonymous public-form submit cannot supply server-managed anchors (owner_id / organization_id / audit / id)', state: 'enforced',
    enforcement: 'spec/security/public-form.ts PUBLIC_FORM_SERVER_MANAGED_FIELDS shared by rest/rest-server.ts form routes (allow-list + schema/section/lookup exposure) AND plugin-security publicFormGrant branch (strips every insert row before the grant admits the write — the data-layer boundary the grant otherwise bypasses; complements the step 3.5 owner-anchor guard, which the grant short-circuits)',
    proof: 'showcase-public-form.dogfood.test.ts',
    note: 'Proof file carries the forged owner_id/organization_id submit case; the route-level matrix is covered unit-side in rest public-form-routes.test.ts + plugin-security security-plugin.test.ts (publicFormGrant strip suite).' },
  { id: 'record-share', summary: 'manual record shares (sys_record_share)', state: 'enforced',
    enforcement: 'plugin-sharing/sharing-service.ts buildReadFilter/canEdit' },
  // The recipient enumeration below is re-synced with the authorable enum
  // `ShareRecipientType` after #15072 landed the `field` kind (card #15240;
  // maintainer ruling 2026-09-02 on #14103, B). ⛔ The ids stay in this
  // comment and out of the row's STRINGS: a ledger string reaches readers who
  // cannot resolve a tracker id (check:doc-authoring, whose baseline is
  // shrink-only), while the reader who can resolve one is already in the source.
  { id: 'sharing-rules', summary: 'criteria sharing rules (recipients: user/team/position/unit_and_subordinates/business_unit/queue/field — `field` expands per RECORD, and with `expandAs` names the record\'s business unit)', state: 'enforced',
    enforcement: 'plugin-sharing/sharing-rule-service.ts (materialized into sys_record_share). Where the deployment stores unit rows (plugin-sharing/unit-row-storage.ts: PostgreSQL, MySQL and SQLite), unit_and_subordinates and business_unit are not expanded: plugin-sharing/unit-rule-pass.ts and unit-rule-record-write.ts store one row that names the unit, and the UnitSharedRecordIds leaf matches the caller\'s units on each read. There alone, a `field` recipient with `expandAs` gives the same one row, naming the unit the record\'s own field holds (plugin-sharing/record-unit-rule.ts); everywhere else such a rule is refused at the write doors (rule-reference-refusal.ts) and gives nothing at a pass. Otherwise, and for every other kind, the six RULE-WIDE recipients expand in expandRecipient (`queue` through the ownership-queue service\'s one expander, re-materialised by queue-hooks.ts when the queue\'s membership moves); `field` deliberately does NOT — it has no rule-wide expansion, so expandRecipient THROWS for it rather than answering [] (answering [] is how a rule-wide caller turns "per record" into "nobody": reconcile would then revoke every grant, and revokeRuleGrantsForRetiredRecipients would retire every recipient). Its pairs are derived per record in desiredGrantsForRule (whole-rule pass) and expandRecipientForRecord (caller holding a record), re-materialising on the record\'s own write. The never-enforced owner-type rules + group/guest recipients were removed from the authoring spec (ADR-0078; group renamed → team)',
    proof: 'showcase-bu-hierarchy-sharing.dogfood.test.ts',
    note: 'Recipient list re-synced when the `field` kind became enforced. ⭐ These summaries are EXHAUSTIVE, not indicative — recorded here so the gap is not re-filed a third time. The parenthetical list is an order-faithful transcription of the AUTHORABLE enum `ShareRecipientType` (spec/security/sharing.zod.ts), and the file backs that reading: of the 49 `summary` strings, 0 hedge (none carries an `e.g.`, a `such as`, an `etc` or an ellipsis), and the closest structural twin — `scope-depth` — transcribes `ObjectAccessScopeSchema` member-for-member in declaration order. So the drift was a defect, not a stylistic gap, and declaring these summaries INDICATIVE was considered and REFUSED: it would retro-weaken the 16 rows that enumerate, to buy one row a caveat it does not need. `queue` joined the list when it became authorable (ADR-0142 D7): the authorable enum and the runtime `SharingRuleRecipientType` are now the same seven members, and the recipient grants the matched records to the queue\'s people — it confers no sitting-record access, which is the `ownership-queue` row\'s path. ⚠️ Nothing mechanical reads `summary` / `enforcement` / `note` — this row is hand-maintained, so re-check it against `ShareRecipientType` whenever that enum moves.' },
  { id: 'ownership-queue', summary: 'ownership queue — a record sitting in a queue (owner_id empty, queue set) is read and edited by the queue\'s members; claim, release and move are admissions of the owner gate', state: 'enforced',
    enforcement: 'plugin-sharing/sharing-service.ts buildReadFilter / buildWriteFilter update arm / checkEdit / explain carry the sitting-record disjunct through plugin-sharing/ownership-queue-service.ts (one expander, ADR-0142 D2/D3); plugin-security/security-plugin-authz-middleware.ts step 3.5 admits a claim (owner_id empty → self, by id, sharing verdict allow, written under the objectql/engine.ts writePrecondition so a lost race is 409 CONCURRENT_UPDATE), a release (self → empty with a home queue) and a move (transfer grant; 422 QUEUE_NOT_FOUND); objectql/registry.ts injects the queue column on ownership:user objects',
    note: 'Unit-proven in plugin-security/ownership-queue-gate.test.ts and plugin-sharing/ownership-queue.test.ts; the claim precondition and its readback in objectql/ownership-queue.test.ts. Delete is never conferred by sitting in a queue.' },
  { id: 'hierarchy-widening', summary: 'hierarchy widening — a unit + its subordinate units gain access', state: 'enforced',
    enforcement: 'on PostgreSQL, MySQL and SQLite the UnitSharedRecordIds leaf over a row that names the unit: unit_and_subordinates matches the caller\'s units and every unit above them, business_unit the caller\'s units alone. On a deployment that stores a row for each person, plugin-sharing/business-unit-graph.ts BusinessUnitGraphService.expandUsers subtree (unit_and_subordinates recipient) — ADR-0057 D5 re-homed off the never-existent sys_position.parent. The narrower business_unit recipient resolves through expandUnitMembers (exactly one unit, no descent) and is pinned by the same proof file: the runtime was narrowed to the declaration after both kinds shared one subtree walk',
    proof: 'showcase-bu-hierarchy-sharing.dogfood.test.ts' },
  { id: 'rls-compiler-fail-closed', summary: 'uncompilable RLS predicate is surfaced/denied, not dropped', state: 'enforced',
    enforcement: 'plugin-security/rls-compiler.ts compileFilter (drop + warn + RLS_DENY_FILTER) on the shape gate formula/rls-predicate.ts isSupportedRlsExpression — hoisted out of plugin-security so lint/validate-rls-predicate-enforceability.ts can REJECT the same predicate at authoring time (ADR-0056 D4), from the one definition' },
  { id: 'system-permissions', summary: 'systemPermissions / tab-app gating', state: 'enforced',
    enforcement: 'rest/rest-server.ts filterAppForUser' },
  { id: 'secure-by-default-posture', summary: 'ADR-0066 ④ — sensitive system objects opt out of the wildcard grant (access.default: private)', state: 'enforced',
    enforcement: 'plugin-security/permission-evaluator.ts resolveObjectPermission (plain wildcard does not cover a private object) + posture-gated superuser bypass; declarations in platform-objects (sys_secret, sys_jwks, sys_verification, sys_oauth_access_token, sys_oauth_refresh_token, sys_device_code) + sys_sso_provider D3 capability gate (the gate\'s other carrier, sys_scim_provider, retired once the stable SCIM line stopped deriving a provider model)',
    note: 'Primitive enforcement unit-proven in plugin-security/security-plugin.test.ts (ADR-0066 posture suite); the per-object declarations are pinned by platform-objects.test.ts "secure-by-default posture" so dropping the flag from a secret store fails CI, not review. Member self-service objects (sys_session, sys_api_key, sys_oauth_application, sys_two_factor) deliberately stay public-posture — the Account app reads them with a member context; row scoping (owner/tenant RLS + _self carve-outs) is their guard.' },
  { id: 'flow-run-as', summary: 'flow runAs — data nodes execute under the run\'s effective identity', state: 'enforced',
    enforcement: 'service-automation/engine.ts runAs authorization envelope → runtime-identity.ts → builtin/crud-nodes.ts (runAs:\'system\' → RLS-bypassing; runAs:\'user\' → trigger identity, RLS enforced as that user)',
    proof: 'flow-runas.dogfood.test.ts',
    note: 'ADR-0049 originally classified runAs as roadmap M2, but its enforce-or-remove decision chose ENFORCE and implemented it for flow data nodes (create/update/delete/query run under the chosen identity). Also proven for scheduled flows in flow-runas-schedule.dogfood.test.ts.' },

  // ── ADR-0049 / #8613 — the RBAC grant catalogues' `active` switch ──────
  //
  // `sys_permission_set` and `sys_position` each ship a Deactivate action whose
  // confirmation dialog promises, in four locales, that access stops. Until
  // #8613 nothing in the resolution chain read the column, so deactivation
  // moved a badge in Setup and the assignments kept granting — the ADR-0049
  // declared-≠-enforced class, on the grant itself rather than on a catalogue
  // entry. Both are now enforced at RESOLUTION time (the placement ADR-0091
  // chose for validity windows, for the same reason: a security flag honoured
  // only by a cleanup job is an unenforced security property).
  //
  // ONE shared predicate, `isRowActive` (@objectstack/core), backs all three
  // readers so they cannot drift: explicitly deactivated, never "explicitly
  // active" — an ABSENT column keeps granting (rows predating the field are not
  // mass-revoked) and the 0/1 storage shape the primary driver returns is
  // judged as well as a literal `false`.
  //
  // [commit 60ade586e] Both rows carry NO `covers`, and that is a statement about the
  // RATCHET, not an omission: `discover()` enumerates HTTP entry points from a
  // curated per-file probe table, and a predicate inside an existing resolver
  // adds no entry point — so neither flag could ever have surfaced as
  // UNCLASSIFIED during the whole period it was inert. These two rows restore
  // the ledger's stated invariant. [Resolved — maintainer ruling (commit 2ce1eb41b),
  // 2026-08-15] The invariant's advertised SCOPE is narrowed to what the
  // ratchet can check, not the ratchet widened to reach in-resolver
  // predicates like this one — widening was measured unachievable in general
  // form. See this file's header for the narrowed claim and the measured
  // numbers.
  { id: 'permission-set-active', summary: '`sys_permission_set.active` — a deactivated permission set grants nothing (ADR-0049)', state: 'enforced',
    enforcement: 'core/security/resolve-authz-context.ts step 6b — isRowActive drops the row BEFORE any derivation, so a deactivated set contributes no name to `grants.permissions`, no systemPermissions and no tabPermissions, AND `hasPlatformAdminGrant` cannot be read off a deactivated `admin_full_access`; plugin-security/security-plugin.ts dbLoader applies the SAME predicate, which is the only place a set reached by NAME is judged (position names are commonly reused as set names, so an ACTIVE position carries a DEACTIVATED set\'s name that far); plugin-auth/last-admin-guard.ts carries `active` in PERMISSION_SET_STANDING_KEYS so deactivating the last admin set is judged as an emptying rather than read as a bootstrap window',
    note: 'Unit-proven; an e2e dogfood proof is a follow-on, the same disposition as the ADR-0105 block above and for the same reason — the flag is a predicate inside the grant resolver, not an HTTP surface, so there is no route for a dogfood boot to drive at it directly. core/security/resolve-authz-context.test.ts "the `active` flag on the grant catalogues (ADR-0049)" covers the derivation half, including THE HIGH-BLAST-RADIUS CASE (a deactivated admin_full_access confers no PLATFORM_ADMIN) and that deactivating ONE set leaves the others granting; plugin-security/permission-set-active.test.ts covers the loader half, including THE REACHABILITY CASE (a position name reaching a deactivated set of the same name) plus its non-vacuous twin (the same request with the set ACTIVE does resolve); core/security/row-active.test.ts pins the predicate itself (absent grants, junk does not revoke, 0/1 deactivates). Deliberately NOT in HIGH_RISK: that list marks primitives guarding object data through a sibling HTTP entry point, and this one guards grant DERIVATION. The honest upgrade path is a real proof (seed a deactivated set, drive REST as its holder, observe the refusal), not re-citing a neighbouring file.' },
  { id: 'position-active', summary: '`sys_position.active` — a deactivated position grants nothing, and its name cannot resolve the grant one layer down (ADR-0049)', state: 'enforced',
    enforcement: 'core/security/resolve-authz-context.ts step 6a — isRowActive gates BOTH halves, and only both hold it: (i) only ACTIVE position ids collect their `sys_position_permission_set` linkage, so a deactivated position carries no bound set; (ii) the deactivated NAME is dropped from `grants.positions`, because resolvePermissionSetsForContext requests positions as permission-set NAMES and a name left standing resolves the same grant one layer down',
    note: 'Only a name whose `sys_position` row is EXPLICITLY deactivated is dropped — a name with no row at all (`org_owner`, a membership-derived role, the built-in `everyone` audience anchor) has no flag to read and is untouched. Deliberately NOT a blanket revocation of the sets themselves: a set held via BOTH a deactivated position AND a direct user grant still resolves, since the direct grant is a different grant (resolve-authz-context.test.ts pins exactly that case). Symmetrically, the WRITE gates and blast-radius reads in plugin-security (setsBoundToPosition, the delegated-admin surfaces; the audience-anchor binding gate retired with sys_position_permission_set in C3 stage 8) stay UNFILTERED on purpose — dropping a deactivated row there would make a refused binding permitted, narrow a delegate\'s boundary, and make a deactivated position unmanageable. Unit-proven in core/security/resolve-authz-context.test.ts (a deactivated position stops granting its sets; an active one still grants; an absent column grants; the 0/1 shape deactivates; deactivating ONE position leaves the others granting) + core/security/row-active.test.ts. Not HIGH_RISK for the same reason as `permission-set-active`.' },

  // ── ADR-0148 D2 / ADR-0090 D5 — deleting a record one owns ────────────
  //
  // `allowDeleteOwn` is a grant beside `allowDelete`, not a depth of it, and the
  // delete it admits takes rows the person holds no grant on. Three rows: whose
  // record it is, what goes with it, and what does not. No `covers`: the key is
  // read inside the by-id delete, which is no entry point of its own.
  { id: 'own-delete-owner-only', summary: '`allowDeleteOwn` admits the by-id delete of a record whose stored owner is the caller, and of no other', state: 'enforced',
    enforcement: 'plugin-security/own-delete-admission.ts ownDeleteAdmissionFor, asked by security-plugin-authz-middleware.ts step 2.65 on the stored `owner_id`, read as the platform before the delete opens its unit; objectql own-delete-set-judge.ts compares it again on the row read inside the unit, and engine-delete-and-aggregate.ts deletes the row only while it still has that owner, and refuses where the recycle bin would not keep it or the driver has no conditional delete',
    proof: 'own-record-delete.dogfood.test.ts',
    note: 'The cited proof deletes and restores an owned record, and is refused, with the row and the recycle bin read after each refusal: another owner\'s record at every write depth, a shared record, a record given away by its creator, a record without an owner, an object with no owner column, a delete by filter, a permanent delete, a stored `\'*\'` entry, and an admission claimed in a request or a context. An agent needs the right on both sides.' },
  { id: 'own-delete-lines', summary: 'the delete of an owned record takes its own `controlled_by_parent` lines, a colleague\'s included, all of them or none', state: 'enforced',
    enforcement: 'objectql own-delete-set-judge.ts judgeOwnDeleteSet — after the recycle bin has captured the set and before the first row is removed, every row is judged by the middlewares registered with `judgesDelete`, and every reference from outside that would refuse is asked; the lines carry the admission on the cascade\'s own token (`OperationContext.cascadeDelete`), which stands in for the object grant alone',
    proof: 'own-record-delete.dogfood.test.ts',
    note: 'The cited proof runs on a store that rolls back and on one that cannot: lines of lines go and come back in one entry; no edit on the record, a line a row rule keeps, the last of 501 lines, and a restrict or a required lookup from outside each refuse with nothing removed. What cannot be judged ahead is the exception, where the delete is not one unit of work: a hook that refuses half way, and the record given to somebody else during the delete (objectql own-delete-set-judge.test.ts), leave the lines already removed gone.' },
  { id: 'own-delete-not-a-line', summary: 'a detail line deleted on its own, and a record deleted along that is not a line of the owned record, still need `allowDelete`', state: 'enforced',
    enforcement: 'plugin-security/own-delete-admission.ts ownDeleteKeyOf (a `controlled_by_parent` object has no owner of its own, and a delete the cascade issued is never this question) and objectql own-delete-set-judge.ts linesOf (a line is a row whose one access master is the record or another of its lines)',
    proof: 'own-record-delete.dogfood.test.ts',
    note: 'The cited proof refuses the direct delete of a line, a record that follows another master, a lookup child with `deleteBehavior: \'cascade\'` even where the caller owns it, and a delete a hook makes as the person during the same delete.' },

  // ── ADR-0091 D1/D2 — grant validity windows (commit d6e793507) ────────
  //
  // The sibling of the `active` switch above, and enforced at the same seam
  // for the same stated reason: a grant that is supposed to lapse on a date,
  // but only lapses when a cleanup job runs, is an unenforced security
  // property (ADR-0049). `valid_from` / `valid_until` are therefore read at
  // RESOLUTION time by one shared predicate, `isGrantActive`
  // (@objectstack/core), so no reader can drift from another — the same
  // one-predicate discipline `isRowActive` gets above.
  //
  // The window is half-open `[from, until)` in UTC: absent/null bounds mean
  // unbounded (pre-ADR-0091 rows behave exactly as before), and a bound that
  // is PRESENT but unparseable DISABLES the grant — fail-closed, deliberately
  // unlike API-key `isExpired`, because a grant row is standing authority
  // rather than a single credential.
  { id: 'grant-validity-window', summary: '`valid_from` / `valid_until` on a grant row — a grant outside its half-open window resolves to nothing, at resolution time and with no cleanup job (ADR-0091 D1/D2)', state: 'enforced',
    enforcement: 'core/security/grant-validity.ts isGrantActive — ONE half-open [valid_from, valid_until) predicate (UTC; absent bound = unbounded; a PRESENT but unparseable bound fails CLOSED), applied by every reader that turns a window-carrying row into authority: core/security/resolve-authz-context.ts step 3 (sys_member — BOTH derivations off the one read: accessible_org_ids and the org-administration role projection), step 4 (sys_user_position) and step 6 (sys_user_permission_set, dropped BEFORE any derivation so an expired admin_full_access cannot yield platform_admin either); plugin-security/explain-engine.ts buildContextForUser (plus isGrantExpired for the dedicated "expired" contributor state); plugin-sharing/position-graph.ts PositionGraphService.expandPositionUsers; plugin-security/delegated-admin-gate.ts held-scope resolution; plugin-auth/last-admin-guard.ts administrator-standing reads; plugin-approvals/approval-service.ts lookupActiveDelegation (sys_approval_delegation); runtime/domains/keys.ts membership check',
    proof: 'delegation-of-duty.dogfood.test.ts',
    note: 'NO `covers`, and — exactly like the two `active` rows above — that is a statement about the RATCHET rather than an omission: `discover()` enumerates HTTP entry points from a curated per-file probe table, and a predicate inside an existing resolver adds no entry point, so this primitive could never have surfaced as UNCLASSIFIED or STALE during any period it was inert. Per the 2026-08-15 maintainer ruling the invariant\'s advertised SCOPE is narrowed to what the ratchet can check; this row is owed under the hand-maintained half the file header still states. WHAT IS AND IS NOT WINDOW-FILTERED — measured at the call sites, not taken from the filing: the columns are declared on exactly THREE objects (sys_user_position, sys_user_permission_set, sys_approval_delegation), and on all three EVERY authorization-resolution seam applies the predicate, which is what makes this row `enforced` rather than partial. Two reads deliberately do NOT filter and neither is a live hole: (i) the resolver\'s FELLOW-ORG read (step 5, `sys_member {organization_id}`) projects peer user_ids into `org_user_ids` for identity-table RLS — that is a collaborator roster, not a grant, and it is a different read from the principal\'s own memberships; (ii) plugin-approvals\' own expandPositionUsers projects user_id alone by the 2026-08-15 ruling that access-conferring paths filter and addressing paths do not, because approval ROUTING is not grant resolution — that note explicitly forbids "fixing" it with a filter. `sys_member` still carries no window columns, so every read of it stays FORWARD-LOOKING — but BOTH derivations off the principal\'s own membership read (step 3) now apply the predicate. Maintainer ruling, 2026-08-22 live session (item 2): a lapsed membership is NO MEMBERSHIP, not merely no org access, so the org-administration role projection is window-filtered BEFORE the derivation exactly as step 6 is. That closed a real defect IN the enforcement rather than in this ledger: the row\'s state was and remains `enforced`, and what changed is that the principal\'s own membership read is no longer one of the unfiltered ones listed above. last-admin-guard.ts\'s MEMBER standing-key notes (`valid_from`/`valid_until` in STANDING_KEY_EXCLUSIONS) were re-verified against the merged ref and rewritten to describe the role projection as window-filtered now; the exclusion decision itself was and is unaffected (that guard counts administrators by GRADE alone), and its note now names the move owed the day the columns land (the spellings shift into MEMBER_STANDING_KEYS and the member count adopts the same predicate). Predicate unit-pinned in core/security/grant-validity.test.ts (half-open boundaries, seconds-vs-ms epoch, fail-closed on garbage, camelCase spellings); the resolver halves in core/security/resolve-authz-context.test.ts "grant validity windows (ADR-0091 D1/D2)". Deliberately NOT in HIGH_RISK for the same reason as the `active` rows — that list marks primitives guarding object DATA through a sibling HTTP entry point, and this one guards grant DERIVATION. Unlike those rows an end-to-end proof EXISTS and is now cited: delegation-of-duty.dogfood.test.ts boots a real stack and asserts the delegate STOPS resolving the delegated sys_user_position at valid_until through the real resolveAuthzContext, and its header now claims this row back — the mutual-attribution contract (a cited proof file names the rows it proves) is satisfied.' },

  // ── Experimental — declared, NOT enforced (ADR-0049/0056 D8) ───────────
  { id: 'field-encryption', summary: 'at-rest field encryption', state: 'experimental',
    note: 'no crypto provider reads the config; marked [EXPERIMENTAL] (D8). Deliberately KEPT (2026-07 D8 disposition): at-rest encryption is a real enterprise roadmap item with a stable schema shape — removing and re-adding would cost more (ADR-0087) than carrying it marked.' },

  // ── Removed — by ADR-0056 D8 "design+enforce or remove" (2026-07) ──────
  { id: 'agent-visibility', summary: 'AI agent `visibility` listing scope', state: 'removed',
    note: 'REMOVED from spec (agent.zod.ts `visibility` deleted). Never enforced — the chat-access evaluator excluded it and the agent list route did not filter by it, so `private` never hid an agent. Unlike field-encryption it has NO stable schema shape to preserve: correct enforcement needs owner/org anchors that do not exist (agents carry no owner field; the `EXTERNAL` posture rung is never derived), so the semantics — not just the plumbing — are undesigned. Per D8 a security-shaped field that lies is dropped, not carried marked. Re-introduce `visibility` when the listing surface gains real owner/org semantics. `access`/`permissions` are retired too (ADR-0049): an agent carries no gate of its own and acts as the person who runs it.' },
  { id: 'compliance-configs', summary: 'GDPR/HIPAA/PCI configs', state: 'removed',
    note: 'REMOVED from spec (system/compliance.zod.ts deleted). Compliance-grade config must never merely look live: a parsed-but-dead `gdpr:` block is a liability in an audit. A real compliance subsystem will be designed top-down (data-subject rights engine, retention enforcer) when scheduled.' },
  { id: 'data-masking', summary: 'role-based data masking', state: 'removed',
    note: 'REMOVED from spec (system/masking.zod.ts deleted). FLS (plugin-security field-masker) is the enforced field-visibility path; a masking/deny layer would be redesigned with the ADR-0066 ⑦/⑧ muting work anyway, so the dead config was pure drift risk.' },
  { id: 'rls-config-global', summary: 'global RLSConfig / RLSAuditEvent', state: 'removed',
    note: 'REMOVED from spec (rls.zod.ts — RLSConfigSchema/RLSAuditEventSchema/RLSAuditConfigSchema deleted). The enforced RLS path (plugin-security computeRlsFilter) never read them; per-policy RowLevelSecurityPolicySchema is the live surface and is unchanged.' },
  { id: 'requireAuth-removed', summary: 'anonymous access to object data is denied unconditionally (no opt-out)', state: 'enforced',
    enforcement: 'core/security/anonymous-deny.ts shouldDenyAnonymous — no `requireAuth` input; every seam denies an anonymous, non-system caller outside the control-plane allowlist. spec tombstones `api.requireAuth` (retiredKey).',
    note: 'ADR-0056 D2, completed by deleting the switch once every session-less surface was declared: the `requireAuth: false` opt-out is RETIRED, not merely defaulted-on. Legitimate session-less surfaces survive by DECLARATION, not by posture: public-form submission (publicFormGrant), share-links (token → SYSTEM read), and public-book reads (audience:public, §6.7). A stack that mounts no auth now FAILS AT BOOT (cli/serve.ts, plugin-dev) instead of getting an explicit fail-open. The `showcase-anonymous-deny.dogfood.test.ts` CITATION WAS DROPPED under mutual attribution — that file drives the platform default and observes 401, which is precisely what the `anonymous-deny` row (same file) already claims; it never authors `requireAuth: false`, never reads the spec tombstone and never boots an auth-less stack, so it cannot prove the distinguishing half of THIS row (that there is no opt-out). The retirement is pinned elsewhere and unit-side: the spec tombstone + the ADR-0087 conversion entry `stack.api.requireAuth` (conversions/registry.ts, which strips a surviving key) and rest/rest-auth-gate.test.ts. Not high-risk, so the row is sound without a dogfood proof; writing a real one (author `api: { requireAuth: false }` → expect the boot/authoring rejection) is the honest upgrade path, not re-citing the posture proof.' },

  // ── Removed — by ADR-0049 (roadmap M2) ─────────────────────────────────
  { id: 'allow-transfer-restore-purge', summary: 'transfer/restore/purge ops (transfer bit enforced; restore/purge bits retired)', state: 'removed',
    note: 'ADR-0049 → roadmap M2, which builds the lifecycle ops and their RBAC bits as one batch: the ops still do not exist in ObjectQL. `transfer` stays pre-mapped (OPERATION_TO_PERMISSION transfer→allowTransfer, modifyAllRecords bypass) and `allowTransfer` is ENFORCED today through the insert/update owner_id door. `allowRestore`/`allowPurge` RETIRED 2026-08-26 (maintainer ruling: retire the two bits now rather than carry them unenforceable until M2): the bits are retiredKey tombstones and their pre-mapping rows retired with them — a dispatched restore/purge is denied unconditionally via the DESTRUCTIVE_OPERATIONS fail-closed backstop (not even modifyAllRecords reaches it), so there is still no ungated window; the keys + rows + ops return in one M2 batch. Unit-proven in plugin-security/security-plugin.test.ts.' },
];
