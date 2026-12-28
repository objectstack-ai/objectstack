// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// THE UNCLASSIFIED BASELINE for the route-ledger population — enumerated,
// dated, shrink-only.
//
// ── WHY IT EXISTS ─────────────────────────────────────────────────────────
//
// `authz-conformance.test.ts` sources its route population from the two route
// ledgers at FAMILY / DOMAIN granularity (2026-08-31). That mints 40 keys
// where the probe table alone minted 9, and 34 of the 40 name a surface no
// authorization row in `authz-conformance.matrix.ts` classifies today.
//
// Those 34 are a REAL, MEASURED gap and they are written down here one by one.
// The alternative shapes were both refused:
//
//   ⛔ CLASSIFYING THEM IN BULK. A `covers` append is a claim that a reviewed
//     enforcement site accounts for the surface. Writing 34 of them in one
//     change would manufacture 34 unreviewed claims — the exact "declared but
//     unverified" surface every ratchet in this repo exists to remove, and the
//     triage that opened this work forbade it explicitly when the number was
//     16.
//   ⛔ SILENCING THEM. A count, a pattern, a prefix skip or a "known gaps"
//     tolerance would make the gate see LESS than it does with the keys
//     enumerated. None of those can tell a NEW unclassified family from an old
//     one, which is the only thing this ratchet is for.
//
// ⭐ WHAT THIS SHAPE BUYS, and why it is not a weakening. Before this file the
// 34 surfaces below were not merely unclassified — they were UNMINTABLE: no
// key, no UNCLASSIFIED, no STALE, nothing to be silent about. Enumerating them
// converts an invisible absence into a written, dated, checked list that can
// only get shorter. A 41st family or domain is not on this list and fails CI
// as UNCLASSIFIED on the day it lands.
//
// ── THE FOUR RULES, ENFORCED BY `authz-conformance.test.ts` ───────────────
//
//  1. GROWTH IS RED. `LEDGER_POPULATION_BASELINE_MAX` pins the length. Adding
//     an entry needs that literal moved, which is a reviewed edit and not a
//     side effect of adding a route.
//  2. A STALE ENTRY IS RED. Every entry must still be a key the ledgers mint
//     today. A family that is renamed or retired takes its entry with it.
//  3. A CLASSIFIED ENTRY IS RED. The moment a matrix row `covers` one of these
//     keys, the entry here is a duplicate and must be deleted in the same
//     change. The list cannot silently outlive the gap it records.
//  4. A DUPLICATE ENTRY IS RED. The count has to mean what it says.
//
// ⛔ NOTHING HERE ASSERTS THAT ANY ROUTE IS UNGUARDED, UNAUTHENTICATED OR
// EXPLOITABLE. Route-level enforcement is mostly in-handler (`enforceAuth` /
// `shouldDenyAnonymous` / per-object permission checks) and is not measured
// here at all. What is recorded is what the RATCHET can SEE. That is a defect
// in a GUARANTEE, not a breach.
//
// ── HOW AN ENTRY LEAVES THIS LIST ─────────────────────────────────────────
//
// Write (or cite) the enforcement site, add a matrix row whose `covers` names
// the key, and delete the line below. Rule 3 makes that deletion mandatory
// rather than optional, so the list burns down instead of accreting.

/**
 * Ledger-sourced population keys with no classifying matrix row.
 *
 * MEASURED 2026-08-31 against `rest-route-ledger.ts` (94 rows / 19 families)
 * and `route-ledger.ts` (80 rows / 21 domains — 82 after the two operator
 * run-lifecycle rows landed, and 81 since #19543 retired the `GET /automation`
 * flow-list row, all three moves under the already-classified `/automation`
 * domain, so the key arithmetic below is unmoved): 40 keys minted, 6 classified
 * by rows that already pin the same surface through the probe table, 34 here.
 *
 * ⛔ SHRINK-ONLY. See rules 1–4 above; the test enforces all four.
 */
export const LEDGER_POPULATION_BASELINE: readonly string[] = [
  // ── REST families (`packages/rest/src/rest-route-ledger.ts`) ────────────
  // `metadata` is absent because it IS classified — `anonymous-deny-meta`
  // covers it through the guarded registrar — and so is `openapi`, classified
  // by `anonymous-deny-api-description` since #22430, and `forms`, classified
  // by `anonymous-door-public-form` (ADR-0138 D2 class 1: both of its routes
  // are the class). The other 15 families are here.
  'rest-family:rest-route-ledger.ts:analytics',
  'rest-family:rest-route-ledger.ts:approvals',
  'rest-family:rest-route-ledger.ts:batch',
  'rest-family:rest-route-ledger.ts:crud',
  'rest-family:rest-route-ledger.ts:data-actions',
  'rest-family:rest-route-ledger.ts:discovery',
  'rest-family:rest-route-ledger.ts:email',
  'rest-family:rest-route-ledger.ts:external-datasource',
  // ⚠️ NOT the same surface as `dispatcher-domain:route-ledger.ts:/packages`,
  // which IS classified: that key names the dispatcher domain whose single
  // handler body carries the domain-wide gate. This one names the four routes
  // `@objectstack/rest` mounts itself, through a different registrar.
  'rest-family:rest-route-ledger.ts:packages',
  'rest-family:rest-route-ledger.ts:record-shares',
  'rest-family:rest-route-ledger.ts:search',
  'rest-family:rest-route-ledger.ts:security',
  'rest-family:rest-route-ledger.ts:security-explain',
  'rest-family:rest-route-ledger.ts:sharing-rules',
  'rest-family:rest-route-ledger.ts:ui',

  // ── dispatcher domains (`packages/runtime/src/route-ledger.ts`) ─────────
  // Absent because classified: `/meta`, `/actions`, `/automation`,
  // `/packages`, `/mcp`, `/analytics`, `/i18n` (#22432), `/notifications`,
  // `/keys` and `/share-links` (ADR-0138 D2: each domain's anonymous decision
  // moved to its first statement), and `/ui` and `/data` (ADR-0138 D2's second
  // slice: each domain's anonymous decision became its first statement).
  // `/approvals/act`, `/webhooks/redeliver`, `/webhooks/test` (#40711),
  // `/comments` (#36469), `/personal-views` and `/attachments` (#36506), and
  // `/calendar-feeds` (#39920) and `/jobs/run-again` (#45722) were
  // never enumerated here: they arrived classified. The other 9 domains are here.
  'dispatcher-domain:route-ledger.ts:/.well-known/objectstack',
  'dispatcher-domain:route-ledger.ts:/ai',
  'dispatcher-domain:route-ledger.ts:/apps',
  'dispatcher-domain:route-ledger.ts:/auth',
  'dispatcher-domain:route-ledger.ts:/discovery',
  'dispatcher-domain:route-ledger.ts:/health',
  // ⚠️ Separate from `/mcp`, deliberately. The `/mcp` key is classified by
  // `mcp-http-identity`, whose enforcement site is `handleMcp`; `/mcp/skill`
  // is a different handler body (`handleMcpSkillRequest`) that the probe
  // table was already measured not to reach.
  'dispatcher-domain:route-ledger.ts:/mcp/skill',
  'dispatcher-domain:route-ledger.ts:/ready',
  'dispatcher-domain:route-ledger.ts:/security',
];

/**
 * The pinned ceiling. ⛔ SHRINK-ONLY — lower it as entries are classified
 * away; raising it is a reviewed decision, never a side effect of adding a
 * route family.
 *
 * 34 at 2026-08-31, the day the ledger population was adopted. 33 at
 * 2026-09-25 (#20102): `rest-family:rest-route-ledger.ts:reports` left with the
 * retired saved-report family — deleted, not classified. 32 at 2026-10-01
 * (#21061): `dispatcher-domain:route-ledger.ts:/analytics` left classified, by
 * the `anonymous-deny-analytics` row and its domain gate pin. 31 at 2026-10-09
 * (#22430): `rest-family:rest-route-ledger.ts:openapi` left classified, by the
 * `anonymous-deny-api-description` row and its booted-showcase proof. 30 at
 * 2026-10-09 (#22432): `dispatcher-domain:route-ledger.ts:/i18n` left
 * classified, by the `anonymous-deny-i18n` row and its domain gate pin. 26 at
 * 2026-10-13 (ADR-0138 card E2): `rest-family:rest-route-ledger.ts:forms` left
 * classified by `anonymous-door-public-form`, the D2 class 1 row and its
 * booted proof, and `dispatcher-domain:route-ledger.ts:/notifications`,
 * `/keys` and `/share-links` left classified by `anonymous-deny-notifications`,
 * `anonymous-deny-keys` and `anonymous-deny-share-links`, each with its domain
 * gate pin, once each domain's anonymous decision moved to its first statement.
 * 24 at 2026-10-14 (ADR-0138 card E2, second slice):
 * `dispatcher-domain:route-ledger.ts:/ui` and `/data` left classified by
 * `anonymous-deny-ui` and `anonymous-deny-data`, each with its domain gate pin,
 * once each domain's anonymous decision became its first statement.
 */
export const LEDGER_POPULATION_BASELINE_MAX = 24;
