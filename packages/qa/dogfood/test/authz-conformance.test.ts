// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0056 D10 — the authorization conformance matrix is a CHECKED artifact,
// within the scope the mechanism can see: routes are ratcheted, primitives are
// hand-maintained (see the matrix's own header for the narrowed claim and the
// measured numbers — commit 2ce1eb41b). Refactored onto the reusable ADR-0060
// `checkLedger` helper: one call asserts every shared invariant (valid state,
// enforced-has-site, experimental/removed-has-note, proof-file-exists,
// high-risk-has-proof). A row that regresses one of THOSE invariants, or a
// deleted proof, breaks the build.
//
// #2567 Phase 2 — the anonymous-deny SURFACES are additionally pinned by the
// `discover()` ratchet: this test STATICALLY enumerates the HTTP/transport
// entry points named in the curated `PROBES` table below and asserts each is
// classified by a matrix row. A new ungated route (or a removed/stale
// `covers` key) then fails CI as UNCLASSIFIED / STALE — the surface can't
// silently regress.
//
// #9083 — classification is not unconditional. `checkLedger` asks a
// non-`enforced` row for nothing but a `note`, so a row in ANY state could
// classify a discovered surface and clear the red. For the transport
// tripwires that made the gate's stated promise false: a wired realtime
// transport could be signed off by the very row recording that no
// per-recipient authorization exists. `checkTransportWiredAdmission` closes
// it, and `checkAuthzLedger` — not `checkLedger` — is what every assertion in
// this file drives.

import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import { checkLedger } from '@objectstack/verify';
import { AUTHZ_CONFORMANCE, type AuthzPrimitive } from './authz-conformance.matrix.js';
import {
  LEDGER_POPULATION_BASELINE,
  LEDGER_POPULATION_BASELINE_MAX,
} from './authz-ledger-population.baseline.js';
// [#23050 slice 3] THE list of the files `RestServer`'s registrars live in —
// see the two `rest-server.ts` realtime tripwires below.
import {
  REST_SERVER_REGISTRAR_DIR,
  REST_SERVER_REGISTRAR_FILES,
} from '../../../rest/src/rest-server-registrar-files.js';

const HERE = dirname(fileURLToPath(import.meta.url));
// packages/qa/dogfood/test → repo root.
const REPO_ROOT = join(HERE, '../../../..');

// [#23050 slice 3] Every file on the registrar list, repo-relative, and the ones
// beyond `rest-server.ts` that the realtime tripwires read WITH it.
const REST_SERVER_FILE = 'packages/rest/src/rest-server.ts';
const REST_SERVER_REGISTRAR_PATHS: readonly string[] =
  REST_SERVER_REGISTRAR_FILES.map((file) => `${REST_SERVER_REGISTRAR_DIR}/${file}`);
const REST_SERVER_REGISTRAR_ALSO_READS: readonly string[] =
  REST_SERVER_REGISTRAR_PATHS.filter((file) => file !== REST_SERVER_FILE);

// ── #7976 — mutual row ↔ proof attribution ────────────────────────────────
// A proof file self-declares the rows it is the proof FOR with header
// `// authz-row: <id>` lines, and `checkLedger` asserts the pairing both ways.
// The keyword is deliberately NOT `@proof:` — that channel carries ADR-0054
// LIVENESS ids, a different vocabulary from matrix row ids (the same file is
// `@proof: cbp-controlled-by-parent` and `authz-row: controlled-by-parent`), and
// collapsing them would make one gate's rename silently re-point the other's.
const ATTRIBUTION_MARKER = 'authz-row';
// Scanned so a claim can never rot unnoticed: a claim living in a dogfood file
// NO row cites is invisible to the citation walk by construction, and is exactly
// what a renamed row or a re-pointed proof leaves behind.
const scanProofCandidates = (): string[] =>
  readdirSync(HERE).filter((f) => f.endsWith('.dogfood.test.ts'));
const ATTRIBUTION = { marker: ATTRIBUTION_MARKER, scan: scanProofCandidates } as const;

// ── #9083 — the TRANSPORT-WIRED vocabulary ────────────────────────────────
//
// A transport tripwire mints a key carrying this marker. The marker is the
// channel `checkTransportWiredAdmission` (below) keys on, so it is spelled in
// exactly ONE place and every tripwire key is built through `tripwireKey` — a
// probe that hand-rolled the suffix could drift out of the rule's sight
// silently, which is the failure mode a source-scanned vocabulary always has.
//
// ⚠️ Adding a transport tripwire? Mint its key with `tripwireKey`. A tripwire
// whose key does not carry the marker is NOT held to the admission rule.
const TRANSPORT_WIRED_MARKER = 'TRANSPORT-WIRED';
const tripwireKey = (surface: string): string => `${surface}(${TRANSPORT_WIRED_MARKER})`;

// ── #2567 ratchet — static enumeration of anonymous-deny HTTP entry points ──
//
// A CURATED per-file probe table (not a blind repo grep): scoped to the
// source files and route families named in PROBES below, so control-plane
// routes (/health, /auth, /ready, /discovery) are never enumerated as data
// surfaces. But each probe is pattern-based WITHIN its file, so a genuinely
// new route or handler matching an existing probe's pattern is auto-discovered
// → new key → a missing `covers` fails CI. Keys are derived from source
// CONTENT (route literals / handler names), never line numbers, so they don't
// churn on edits.
// ── the three INSTRUMENT KINDS, declared per probe ────────────────────────
//
// The table mixes three instruments with three different promises, and reading
// them with one number is the mistake this declaration exists to prevent: it
// reads working tripwires as holes and gate pins as route enumerations. The
// taxonomy was established by the reach census
// (`authz-probe-blind-spot.census.ts`, retired after commit 67461403) and
// lived there as PROSE; it lives here
// now, as data on the probe it describes, because a comment cannot be checked
// and a `kind` can.
//
//   ROUTE_ENUMERATION — pattern-based over a route/handler population. Its
//     stated promise is auto-discovery: "ANY new route matching this pattern
//     mints a new key". For these, entry points outside every mintable key
//     ARE the blind spot.
//   GATE_PIN — the key exists only while a NAMED gate call still exists in the
//     file (`shouldDenyAnonymous(`, `buildMcpBridge(deps, context)`,
//     `resolveStdioExecutionContext(`). It mints exactly one key by
//     construction; the promise is ANTI-REGRESSION on that one gate, never
//     route completeness. Zero keys here means "this file funnels through the
//     pinned gate", NOT "every route here is enumerated".
//   TRIPWIRE — deliberately matches nothing today. Zero keys is the CORRECT
//     reading, not a gap; armed alarms are not holes.
//
// What the declaration BUYS, beyond saying so: `checkProbeInstrumentIntegrity`
// below turns it into a checked claim. A ROUTE_ENUMERATION or GATE_PIN probe
// that mints ZERO keys has lost the population it promises to watch, and that
// is now RED instead of silent — the second, independent blind-spot mechanism
// (see that function's header for the measured instance).
type ProbeKind = 'ROUTE_ENUMERATION' | 'GATE_PIN' | 'TRIPWIRE';

interface Probe {
  /** Which instrument this is. DECLARED, never inferred from the pattern. */
  kind: ProbeKind;
  file: string;
  re: RegExp;
  /**
   * Narrow the scan to ONE exported array literal, named here (`export const
   * <within>` up to the closing `\n];`). Only the two ledger probes use it,
   * and they need it: their patterns (`family: '...'` / `domain: '...'`) are
   * the ledger's OWN row vocabulary, so a doc-comment or a future type
   * declaration spelling the same tokens outside the table would mint a
   * phantom key. Scoping the read to the table is what makes the key set a
   * reading OF the table rather than of the file that carries it.
   */
  within?: string;
  /**
   * [#23050 slice 3] More files read WITH `file`, as one text. Only the two
   * `rest-server.ts` realtime tripwires declare it: they watch the code
   * `RestServer`'s registrars run, and the split of `rest-server.ts` moves
   * registrar bodies into modules of their own, so they read every file on the
   * registrar list (`packages/rest/src/rest-server-registrar-files.ts`,
   * imported above) and a transport wired in a moved body still trips them.
   * `file` stays the one file the entry NAMES — what `authz-probe-blind-spot.test.ts` and
   * the matrix header count — and the minted key is unchanged.
   */
  alsoReads?: readonly string[];
  key: (m: RegExpExecArray) => string;
}

const PROBES: readonly Probe[] = [
  // ── THE POPULATION SOURCE: the two route ledgers, at FAMILY / DOMAIN
  //    granularity (2026-08-31 ruling) ─────────────────────────────────────
  //
  // Everything below these two entries is a hand-curated pattern aimed at a
  // hand-chosen file, and that is the mechanism this pair replaces as the
  // COMPLETENESS instrument. A probe table naming 11 files cannot notice a
  // 12th; it reaches 1 of the 17 registrars in `rest-server.ts` and 4 of the
  // 17 files in `runtime/src/domains/`. A file nobody named emitted no key,
  // no UNCLASSIFIED and no STALE — its absence was structurally unobservable.
  //
  // The ledgers do not have that property, and that is the whole reason they
  // are the source. Both are enumerated from a RUNNING server and guarded in
  // both directions by their own conformance tests: every mounted REST route
  // must have a ledger row (`RestServer.getRoutes()`), and every registered
  // dispatcher domain must have a ledger row while every ledger domain must be
  // a live registry prefix (`domainRegistry.list()`). A new family or a new
  // domain therefore cannot be silently absent from them, so it cannot be
  // silently absent from HERE.
  //
  // ⭐ WHAT THIS PAIR PROMISES, stated at exactly the granularity delivered:
  // ANY NEW ROUTE FAMILY or DISPATCHER DOMAIN mints a key. That key is
  // UNCLASSIFIED — and red — until a matrix row covers it or it is written
  // into the dated, shrink-only `authz-ledger-population.baseline.ts`.
  //
  // ⛔ WHAT IT DOES NOT PROMISE, measured and accepted rather than papered
  // over: a route added INSIDE an existing family or domain mints NOTHING. An
  // ungated route injected into `registerUiEndpoints` leaves this gate GREEN,
  // exactly as it did before this change — `ui` is already a family, so no key
  // appears. That bound is stated in the matrix header too, with no caveat
  // attached to a wider claim, because the claim itself is the narrow one.
  //
  // ⛔ AND IT IS NOT A GATE READING. A ledger row grades SDK expressibility,
  // never authorization: `sdk` / `server-only` / `public` / `gap` / `mismatch`
  // say nothing about whether a caller is authenticated. Deriving "gated" from
  // source syntax instead was measured and rejected — scanning all 80
  // registration sites in `rest-server.ts` for `enforceAuth` (TWO spellings: 72
  // direct `this.routeManager.register(` sites plus 8 `registerPerItemRoute(`
  // calls through the per-item family's switch-carrying helper) reads 51/29 and
  // 22 of the 29 ungated are FALSE (a wrapping `guardedRouteManager` for 19 of
  // them, a shared handler const for 3), a 76% false-ungated rate concentrated
  // on the largest registrar.
  //
  // ⚠️ RE-MEASURED 2026-09-08. The 22 = 19 + 3 decomposition did NOT move when
  // the per-item helper landed — the same 19 routes, 11 still direct and 8 now
  // helper-routed through the same wrapping registrar — and the population
  // stayed 80. Only the headline split moved, earlier and unrelatedly: 50/30
  // became 51/29 when `registerUiEndpoints`, the one route in that file
  // resolving no identity, was guarded. Recorded so the next reader does not
  // re-derive a figure that has now been checked; the full reading is in
  // `authz-probe-blind-spot.census.ts` at commit 67461403 (the census was
  // retired after it; its derived successor is `authz-probe-blind-spot.test.ts`).
  //
  // What these two probes supply is the POPULATION; the classification stays a
  // reviewed row.
  {
    kind: 'ROUTE_ENUMERATION',
    file: 'packages/rest/src/rest-route-ledger.ts',
    within: 'REST_ROUTE_LEDGER',
    re: /family: '([^']+)'/g,
    key: (m) => `rest-family:rest-route-ledger.ts:${m[1]}`,
  },
  {
    kind: 'ROUTE_ENUMERATION',
    file: 'packages/runtime/src/route-ledger.ts',
    within: 'ROUTE_LEDGER',
    re: /domain: '([^']+)'/g,
    key: (m) => `dispatcher-domain:route-ledger.ts:${m[1]}`,
  },

  // REST /meta umbrella registrar — one guarded registrar covers all ~17 routes.
  {
    kind: 'ROUTE_ENUMERATION',
    file: 'packages/rest/src/rest-server.ts',
    re: /private\s+registerMetadataEndpoints\s*\(/g,
    key: () => 'meta:rest-server.ts:registerMetadataEndpoints',
  },
  // Dispatcher meta handler — curated NAME only (NOT handleAI /
  // handleData / handleSecurity, which are separate surfaces/rows).
  {
    kind: 'ROUTE_ENUMERATION',
    file: 'packages/runtime/src/http-dispatcher.ts',
    re: /async\s+(handleMetadata)\s*\(/g,
    key: (m) => `meta:http-dispatcher.ts:${m[1]}`,
  },
  // ── #5519 — the two dispatcher-mounted execution surfaces ──────────────
  // These are GATE pins, in the shape the MCP rows below already use: the key
  // exists only while the domain handler still consults `shouldDenyAnonymous`.
  // Delete the gate (the #5519 regression, in either domain) and the key
  // vanishes → the covering row goes STALE → red CI. `/actions` and
  // `/automation` are mounted by dispatcher-plugin.ts, a separate registration
  // path from the `@objectstack/rest` one that gates `/data` and `/meta`, which
  // is exactly why they diverged unnoticed.
  {
    kind: 'GATE_PIN',
    file: 'packages/runtime/src/domains/actions.ts',
    re: /shouldDenyAnonymous\s*\(/g,
    key: () => 'actions:domains/actions.ts:anonymous-gate',
  },
  {
    kind: 'GATE_PIN',
    file: 'packages/runtime/src/domains/automation.ts',
    re: /shouldDenyAnonymous\s*\(/g,
    key: () => 'automation:domains/automation.ts:anonymous-gate',
  },
  // #7033 / #7023 — the /packages domain gate. Same GATE-pin shape: the key
  // exists only while `handlePackagesRequest` still consults
  // `shouldDenyAnonymous`. Delete the domain floor and the key vanishes → the
  // covering `anonymous-deny-packages` row goes STALE → red CI.
  {
    kind: 'GATE_PIN',
    file: 'packages/runtime/src/domains/packages.ts',
    re: /shouldDenyAnonymous\s*\(/g,
    key: () => 'packages:domains/packages.ts:anonymous-gate',
  },
  // #21061 — the /analytics domain gate. Same GATE-pin shape: the key exists
  // only while `handleAnalyticsRequest` still consults `shouldDenyAnonymous`.
  // Delete the domain floor and the key vanishes → the covering
  // `anonymous-deny-analytics` row goes STALE → red CI.
  {
    kind: 'GATE_PIN',
    file: 'packages/runtime/src/domains/analytics.ts',
    re: /shouldDenyAnonymous\s*\(/g,
    key: () => 'analytics:domains/analytics.ts:anonymous-gate',
  },
  // #22432 — the /i18n domain gate. Same GATE-pin shape: the key exists only
  // while `handleI18nRequest` still consults `shouldDenyAnonymous`. Delete the
  // domain floor and the key vanishes → the covering `anonymous-deny-i18n` row
  // goes STALE → red CI.
  {
    kind: 'GATE_PIN',
    file: 'packages/runtime/src/domains/i18n.ts',
    re: /shouldDenyAnonymous\s*\(/g,
    key: () => 'i18n:domains/i18n.ts:anonymous-gate',
  },
  // ADR-0138 D2 (card E2) — the three domains whose anonymous decision moved
  // from a face to the domain's first statement. Same GATE-pin shape: the key
  // exists only while the handler still consults `shouldDenyAnonymous`. Delete
  // a domain floor and its key vanishes → the covering `anonymous-deny-*` row
  // goes STALE → red CI.
  {
    kind: 'GATE_PIN',
    file: 'packages/runtime/src/domains/notifications.ts',
    re: /shouldDenyAnonymous\s*\(/g,
    key: () => 'notifications:domains/notifications.ts:anonymous-gate',
  },
  {
    kind: 'GATE_PIN',
    file: 'packages/runtime/src/domains/keys.ts',
    re: /shouldDenyAnonymous\s*\(/g,
    key: () => 'keys:domains/keys.ts:anonymous-gate',
  },
  {
    kind: 'GATE_PIN',
    file: 'packages/runtime/src/domains/share-links.ts',
    re: /shouldDenyAnonymous\s*\(/g,
    key: () => 'share-links:domains/share-links.ts:anonymous-gate',
  },
  // ADR-0138 D2 (card E2), the second slice — the two domains that made no
  // anonymous decision of their own until it became their first statement.
  // Same GATE-pin shape: delete a floor and its key vanishes → the covering
  // `anonymous-deny-ui` / `anonymous-deny-data` row goes STALE → red CI.
  {
    kind: 'GATE_PIN',
    file: 'packages/runtime/src/domains/ui.ts',
    re: /shouldDenyAnonymous\s*\(/g,
    key: () => 'ui:domains/ui.ts:anonymous-gate',
  },
  {
    kind: 'GATE_PIN',
    file: 'packages/runtime/src/domains/data.ts',
    re: /shouldDenyAnonymous\s*\(/g,
    key: () => 'data:domains/data.ts:anonymous-gate',
  },
  // #45722 — the run-a-failed-job-again door. Same GATE-pin shape: delete its
  // floor and the covering `jobs-run-again-session` row goes STALE → red CI.
  {
    kind: 'GATE_PIN',
    file: 'packages/runtime/src/domains/jobs.ts',
    re: /shouldDenyAnonymous\s*\(/g,
    key: () => 'jobs:domains/jobs.ts:anonymous-gate',
  },

  // ── a probe whose POPULATION WAS DELETED, re-declared for what it is ────
  //
  // This probe once read as ROUTE_ENUMERATION and its comment claimed live
  // discovery: "ANY new `rawApp.<verb>(`${prefix}/data...`)` mints a new key".
  // That spelling occurs ZERO times in the file and has since 2026-07-31, when
  // commit e5a4d26901 deleted the plugin CRUD/discovery surface — 3 matching
  // mounts before, 0 after. The probe stayed behind and has minted nothing
  // since, IN SILENCE, because STALE fires only for a key some matrix row
  // `covers` and no row ever covered a `data:hono-plugin.ts` key.
  //
  // ⚠️ It is re-declared TRIPWIRE, NOT deleted, and the difference matters:
  // deleting it would make this gate see LESS. As a declared tripwire its zero
  // is a CHECKED reading rather than an accident — `authz-probe-blind-spot.test.ts`
  // holds a positive control from this same file so a zero from a moved or emptied
  // file cannot pass as "nothing found" — and the day a `/data` route is
  // mounted here again the key appears and the surface is UNCLASSIFIED, which
  // is exactly a tripwire's promise.
  //
  // ⛔ Its key deliberately carries NO `TRANSPORT-WIRED` marker, so the
  // admission rule below does NOT apply to it. That rule is the realtime
  // vocabulary's, and it demands a per-recipient DELIVERY authorization site;
  // a re-mounted `/data` route is an ordinary data surface, and holding it to
  // a realtime remedy would be the wrong checklist on a red.
  //
  // ⚠️ The live spelling this pattern watches for exists one file away, in
  // `current-user-endpoints.ts` (3 mounts, none of them `/data`), which this
  // table does not name. Naming it is a POPULATION decision and is deliberately
  // not taken here — see the retired census's population-source record
  // (`authz-probe-blind-spot.census.ts` at commit 67461403).
  {
    kind: 'TRIPWIRE',
    file: 'packages/plugins/plugin-hono-server/src/hono-plugin.ts',
    re: /rawApp\.(get|post|put|patch|delete)\(\s*`\$\{prefix\}(\/data[^`]*)`/g,
    key: (m) => `data:hono-plugin.ts:${m[1].toUpperCase()} ${m[2]}`,
  },

  // ── #2992 / ADR-0096 D4 — latent-surface identity pins ─────────────────
  // Realtime delivery fan-out: pins the trusted-internal-only posture of the
  // in-memory adapter's publish loop (`realtime-delivery-authz` row).
  {
    kind: 'GATE_PIN',
    file: 'packages/services/service-realtime/src/in-memory-realtime-adapter.ts',
    re: /async\s+publish\s*\(/g,
    key: () => 'realtime:in-memory-realtime-adapter.ts:publish(trusted-fan-out)',
  },

  // ── #2992 transport TRIPWIRES — deliberately covered by NO row ──────────
  // Delivery today is a pure fan-out with no per-recipient authorization
  // (subscriptions carry no principal, payload is the full record), which is
  // safe ONLY while every subscriber is server-internal. These patterns match
  // nothing today; the moment someone wires an end-user realtime transport
  // (WebSocket handshake, SSE, a client transport) a NEW key appears →
  // UNCLASSIFIED surface → red CI with this checklist: add per-recipient
  // RLS/FLS/tenant re-check on delivery (or switch to id-only payloads),
  // THEN register the enforcement site in a matrix row covering the new key.
  //
  // [#9083] That last step is now MECHANICAL, not merely written down here:
  // `checkTransportWiredAdmission` below refuses a TRANSPORT-WIRED key
  // classified by a row that is not `enforced`, so the shortest path from red
  // back to green runs through an enforcement site rather than around it.
  {
    kind: 'TRIPWIRE',
    file: 'packages/services/service-realtime/src/in-memory-realtime-adapter.ts',
    re: /handleUpgrade\s*\(/g,
    key: () => tripwireKey('realtime:in-memory-realtime-adapter.ts:handleUpgrade'),
  },
  {
    kind: 'TRIPWIRE',
    file: 'packages/services/service-realtime/src/realtime-service-plugin.ts',
    re: /handleUpgrade\s*\(|new\s+WebSocketServer|text\/event-stream/g,
    key: () => tripwireKey('realtime:realtime-service-plugin.ts:transport'),
  },
  {
    kind: 'TRIPWIRE',
    file: 'packages/runtime/src/http-dispatcher.ts',
    re: /async\s+handle(Realtime|Upgrade|Subscribe)\w*\s*\(/g,
    key: (m) => tripwireKey(`realtime:http-dispatcher.ts:handle${m[1]}`),
  },
  {
    kind: 'TRIPWIRE',
    file: 'packages/client/src/realtime-api.ts',
    re: /new\s+WebSocket\b|new\s+EventSource\b/g,
    key: () => tripwireKey('realtime:client/realtime-api.ts:transport'),
  },
  // ── #9084 — the rest-server tripwire, keyed off MECHANICS ──────────────
  //
  // packages/rest/src has ZERO realtime refs today (#2992). The original
  // single probe here watched for a route literal containing `/realtime`,
  // and that spelling is one the project's own documentation contradicts:
  // `content/docs/protocol/kernel/realtime-protocol.mdx` names the planned
  // transports as WebSocket (`/ws`) and SSE (`/api/v1/stream`), NEITHER of
  // which contains `/realtime`. That page is a declared input of this package
  // (see the dogfood entry in the cross-package-test-inputs gate),
  // deliberately: these probes are only correct for as long as they cover what
  // that page documents as the planned transports, so an edit adding a third
  // spelling there must re-run this test — the coupling this card is fixing.
  // Mounting either transport produced no key, no
  // UNCLASSIFIED surface and no red CI, while the one documented path the
  // pattern did match — `/api/v1/realtime/events` — is the debug/event-log
  // endpoint that carries no subscription fan-out. The guard was aimed at the
  // least dangerous of the three documented paths and blind to the two that
  // actually deliver events to end users.
  //
  // Two probes, because the two channels were MEASURED to be complementary
  // rather than alternatives (the `#9084` block at the bottom of this file
  // pins the measurement; on the sample there, neither arm catches a single
  // spelling the other does):
  //
  //  (1) MECHANICS — the act of wiring, regardless of naming. This is the
  //      property the other four tripwires already have and this one lacked:
  //      they watch `handleUpgrade`, `new WebSocketServer`,
  //      `text/event-stream`, `new WebSocket` / `new EventSource`. A transport
  //      mounted at `/live`, `/events` or any other unforeseen spelling still
  //      has to perform one of these acts somewhere.
  //  (2) PATHS — retained and widened, NOT traded away. Mechanics alone has
  //      its own blind spot: a route mounted here whose handler delegates the
  //      SSE write or the upgrade to a helper in another module shows no
  //      mechanical marker in THIS file at all, and only the path names it.
  //      `/realtime` is kept verbatim so no coverage the incumbent had is
  //      lost, and `/ws` + `/stream` (plus the neighbouring spellings a router
  //      realistically takes) are added.
  //
  // ⚠️ The path arm keys on the route SUFFIX, never on the documented full
  // path. Measured: every `path:` value in rest-server.ts is composed
  // (`` `${basePath}/discovery` ``, `` `${metaPath}/types` ``) and every
  // verbatim `/api/v1/...` string in the file lives in a COMMENT — so a probe
  // widened to the documented literal `/api/v1/stream` would have stayed just
  // as blind as the one it replaced.
  {
    kind: 'TRIPWIRE',
    file: 'packages/rest/src/rest-server.ts',
    alsoReads: REST_SERVER_REGISTRAR_ALSO_READS,
    re: /handleUpgrade\s*\(|new\s+WebSocketServer\b|new\s+WebSocket\b|new\s+EventSource\b|upgradeWebSocket\b|WebSocketPair\b|Sec-WebSocket-|text\/event-stream|streamSSE\s*\(/g,
    key: () => tripwireKey('realtime:rest-server.ts:transport'),
  },
  {
    kind: 'TRIPWIRE',
    file: 'packages/rest/src/rest-server.ts',
    alsoReads: REST_SERVER_REGISTRAR_ALSO_READS,
    // Word-boundary lookaheads on `ws`/`stream` keep the file's 31 unrelated
    // response-streaming references (and paths like `/workspaces`) out: they
    // are matched only as a whole route segment, never as a prefix.
    re: /['"`][^'"`]*(?:\/realtime|\/(?:websockets?|ws)(?![\w-])|\/(?:streams?|sse)(?![\w-]))[^'"`]*['"`]/g,
    key: () => tripwireKey('realtime:rest-server.ts:route'),
  },

  // ── #9410 — the tripwire population's DELIBERATE boundary ─────────────
  //
  // `packages/runtime/src/dispatcher-plugin.ts` is NOT in the list above, and
  // that is a decision on record rather than an oversight — read this before
  // concluding it was simply missed. It has both properties that make a file a
  // plausible landing site for a realtime transport: it mounts routes
  // (`/actions`, `/automation`, `/packages` — the separate registration path
  // named in the #5519 note above, which is a DIFFERENT point about anonymous
  // gates, not this one), and it already writes SSE — content type,
  // `no-cache`, `keep-alive` and all.
  //
  // Its two `text/event-stream` sites are nevertheless outside the #2992
  // tripwire set, because they are per-request AI response streaming, not
  // realtime subscription fan-out: each drains one `AsyncIterable` that the
  // route handler itself returned into that same request's response body, then
  // calls `res.end()`. No subscriber is registered, no event is delivered to a
  // SET of recipients, and the file carries no upgrade handler, no subscribe
  // registration and no realtime-service call. Watching them with the mechanics
  // pattern would mint a TRANSPORT-WIRED key on day one for a surface that is
  // not the hazard #2992 is about, and the only exits from that red would be to
  // classify two non-realtime sites in the matrix vocabulary or to weaken the
  // pattern — so this record adds no probe, no key and no matrix row.
  //
  // ⚠️ The boundary is drawn on FAN-OUT, not on the SSE content type. Wire an
  // actual subscription transport into that file — an upgrade handler, a
  // subscribe registration, a realtime-service call — and it is back inside the
  // hazard while this paragraph still says otherwise: nothing here will fail
  // for you. Promoting the file into the population with a fan-out-specific
  // marker (NOT the bare content type, which is precisely what would over-match
  // the two sites above) is written into #8347's acceptance as a precondition
  // of the WS/SSE transport landing. The twin record, for a reader arriving
  // from the docs side, is the identity-admission callout in
  // `content/docs/protocol/kernel/realtime-protocol.mdx`.

  // ── ADR-0096 / #3167 — MCP execution-surface identity pins ─────────────
  // (1) The HTTP `/mcp` handler must stay classified (a new sibling MCP data
  // handler → UNCLASSIFIED). (2) Its caller-identity threading: handleMcp must
  // build the tool bridge FROM the request context (carrying the caller EC).
  // Drop the threading (or build a system/unscoped bridge for HTTP) → the
  // context-threaded key vanishes → the mcp-http-identity row goes STALE → red CI.
  {
    kind: 'ROUTE_ENUMERATION',
    file: 'packages/runtime/src/http-dispatcher.ts',
    re: /async\s+handleMcp\s*\(/g,
    key: () => 'mcp:http-dispatcher.ts:handleMcp',
  },
  // [#30892] The request context stays the bridge's SECOND argument; a trailing
  // seams object literal (the per-request file seam) is admitted beside it, so
  // a bridge built from anything but the request context still vanishes here.
  {
    kind: 'GATE_PIN',
    file: 'packages/runtime/src/domains/mcp.ts',
    re: /buildMcpBridge\(deps, context(?:, \{[^}]*\})?\)/g,
    key: () => 'mcp:domains/mcp.ts:buildMcpBridge(context-threaded)',
  },
  // (3) The stdio transport's PRINCIPAL binding (ADR-0101): the long-lived
  // server reads record data only under an OS_MCP_STDIO_API_KEY identity,
  // resolved via resolveStdioExecutionContext and threaded into the record
  // reader. Dropping that resolution (reverting to a raw/unscoped bridge) makes
  // this key vanish → the mcp-stdio-authority row goes STALE → red CI.
  {
    kind: 'GATE_PIN',
    file: 'packages/mcp/src/plugin.ts',
    re: /resolveStdioExecutionContext\s*\(/g,
    key: () => 'mcp:plugin.ts:stdio-principal-bound',
  },
];

/**
 * The text ONE probe reads: the whole file, or — when the probe declares
 * `within` — only the body of that exported array literal.
 *
 * ⛔ A `within` that matches nothing returns the EMPTY string, not the whole
 * file. Falling back to the file would turn a renamed export into a silently
 * WIDER scan that still mints keys, which is the failure shape this project
 * keeps paying for; an empty scope mints zero keys and the DEAD PROBE check
 * says so out loud.
 */
function probeSource(probe: Probe): string {
  const src = readFileSync(join(REPO_ROOT, probe.file), 'utf8');
  if (probe.within) return scopedSource(src, probe.within);
  // [#23050 slice 3] `alsoReads` widens the read, never the scope: no probe
  // declares both, and `within` above returns before it.
  return [src, ...(probe.alsoReads ?? []).map((file) => readFileSync(join(REPO_ROOT, file), 'utf8'))].join('\n');
}

/**
 * The body of ONE exported array literal in `src` — `export const <within>`
 * up to the closing `\n];` — or the EMPTY string when that export is not
 * there, per the rule above.
 *
 * Extracted so the probe reader and the #17111 docblock-figure pin read the
 * ledger tables through ONE scoping rule: two copies would let a rename widen
 * one of them while the other stayed correct, and the wider one would still
 * mint plausible numbers.
 */
function scopedSource(src: string, within: string): string {
  const from = src.indexOf(`export const ${within}`);
  if (from < 0) return '';
  const to = src.indexOf('\n];', from);
  return to < 0 ? '' : src.slice(from, to);
}

/**
 * Keys ONE probe mints against today's source.
 *
 * Split out from the walk below so per-probe reach is measurable on its own.
 * The union is what the ratchet classifies; the per-probe count is what says
 * whether an instrument is still pointed at anything, and a union cannot
 * answer that — a probe that has gone blind contributes nothing to the union
 * and is indistinguishable, there, from a probe that never existed.
 */
function keysMintedBy(probe: Probe): Set<string> {
  const src = probeSource(probe);
  // Fresh lastIndex per read (the RegExp is shared, `g`-flagged).
  probe.re.lastIndex = 0;
  const found = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = probe.re.exec(src)) !== null) found.add(probe.key(m));
  return found;
}

/**
 * Every key the table mints today — the RAW population, baseline included.
 *
 * Kept separate from what the ratchet classifies (below) because the baseline
 * rules are checked against THIS set: an entry that has stopped being minted
 * is stale and must go, and that question cannot be asked of a set the entry
 * was already filtered out of.
 */
function mintAllSurfaceKeys(): Set<string> {
  const found = new Set<string>();
  for (const probe of PROBES) for (const k of keysMintedBy(probe)) found.add(k);
  return found;
}

/**
 * The population this ratchet CLASSIFIES: every minted key except the ones
 * enumerated in `authz-ledger-population.baseline.ts`.
 *
 * ⚠️ The subtraction is not a tolerance and it is not a pattern. Each excluded
 * key is written out by hand in a dated file, the list is pinned shrink-only,
 * and `checkLedgerPopulationBaseline` reds if it grows, if an entry stops
 * being minted, if an entry becomes classified, or if one is duplicated. The
 * keys it excludes were UNMINTABLE before 2026-08-31 — no key, no
 * UNCLASSIFIED, no STALE — so the net effect on what this gate can see is
 * strictly positive: a family or domain that is NOT on that list is red the
 * day it lands.
 */
function discoverAnonymousDenySurfaces(): Set<string> {
  const baseline = new Set(LEDGER_POPULATION_BASELINE);
  return new Set([...mintAllSurfaceKeys()].filter((k) => !baseline.has(k)));
}

// ── the baseline is shrink-only, and every rule of it is checked ──────────
//
// The four rules the baseline file states, made mechanical. Written as its own
// checker rather than folded into `checkAuthzLedger` for the same reason
// `checkProbeInstrumentIntegrity` is: it reads the REAL ledgers, and every
// controlled-input case in this file hands `checkAuthzLedger` a synthetic
// `discover`.
function checkLedgerPopulationBaseline(
  rows: readonly AuthzPrimitive[],
  minted: ReadonlySet<string>,
): string[] {
  return checkLedgerPopulationBaselineWith(LEDGER_POPULATION_BASELINE, rows, minted);
}

/**
 * The same four rules over an ARBITRARY list, so each can be driven to red
 * without editing the real baseline file. `checkLedgerPopulationBaseline` is
 * this function bound to the real list — which is what CI runs — so no case
 * can pass against a weaker rule than the shipped one.
 */
function checkLedgerPopulationBaselineWith(
  baseline: readonly string[],
  rows: readonly AuthzPrimitive[],
  minted: ReadonlySet<string>,
): string[] {
  const problems: string[] = [];
  const covered = new Set(rows.flatMap((r) => r.covers ?? []));

  // Rule 1 — growth is red. The literal is the reviewed decision.
  if (baseline.length > LEDGER_POPULATION_BASELINE_MAX) {
    problems.push(
      `BASELINE GREW — ${baseline.length} entries against a pinned ceiling of ` +
        `${LEDGER_POPULATION_BASELINE_MAX}. This list is shrink-only. A new route family or dispatcher ` +
        'domain is UNCLASSIFIED until a matrix row covers it; adding it here instead needs the ceiling ' +
        'moved deliberately, which is a reviewed edit and not a side effect of adding a route.',
    );
  }
  // Rule 4 — a duplicate makes the count lie.
  const seen = new Set<string>();
  for (const k of baseline) {
    if (seen.has(k)) problems.push(`DUPLICATE BASELINE ENTRY — ${k}. The pinned count has to mean what it says.`);
    seen.add(k);
  }
  for (const k of baseline) {
    // Rule 2 — a stale entry is red. A retired or renamed family takes its
    // line with it, so the list cannot describe a table that moved on.
    if (!minted.has(k)) {
      problems.push(
        `STALE BASELINE ENTRY — ${k} is no longer minted by any probe. Delete the line: a baseline that ` +
          'outlives its surface is a record of nothing, and it hides the fact that the list is shorter ' +
          'than it claims.',
      );
    }
    // Rule 3 — once classified, the entry is a duplicate of the row and must
    // go in the same change. This is the burn-down that makes it shrink.
    if (covered.has(k)) {
      problems.push(
        `BASELINE SHADOWS A CLASSIFICATION — ${k} is now covered by a matrix row. Delete it from the ` +
          'baseline in the same change and lower LEDGER_POPULATION_BASELINE_MAX. Leaving it here would ' +
          'let the list keep taking credit for a gap that is closed.',
      );
    }
  }
  return problems;
}

// ── a probe whose POPULATION was deleted must not fail SILENTLY ───────────
//
// The second, independent blind-spot mechanism — and the one the surface
// ratchet structurally cannot catch. UNCLASSIFIED fires on a key that APPEARS;
// STALE fires on a `covers` key that DISAPPEARS. Both are keyed on a KEY. A
// probe that stops minting a key it never had a `covers` row for produces
// neither signal: no key appears, no `covers` goes stale, and the table keeps
// a dead instrument that reads exactly like a healthy one.
//
// Measured instance: the raw-hono `/data` probe above watched a spelling that
// commit e5a4d26901 (2026-07-31) deleted — 3 matching mounts before, 0 after —
// and said nothing for the entire time since, because no row had ever covered
// a `data:hono-plugin.ts` key.
//
// The check is the declared `kind`, applied:
//
//   ROUTE_ENUMERATION / GATE_PIN — both promise a population that EXISTS. One
//     promises to enumerate a route family, the other to hold a named gate in
//     place. Either minting zero keys means the thing it watches is gone from
//     the file, and that is now a failure rather than silence.
//   TRIPWIRE — exempt BY DECLARATION, because matching nothing is its whole
//     job. That exemption is exactly why the kind is declared per probe rather
//     than guessed from the pattern: it must be a written, reviewable claim,
//     not something an instrument infers about itself.
//
// ⛔ The exemption is not an escape hatch for a probe that has gone blind.
// Re-declaring a ROUTE_ENUMERATION probe as TRIPWIRE to clear a red is only
// honest when its population really is gone AND the zero is backed by a
// positive control from that same file (`authz-probe-blind-spot.test.ts` holds
// one per TRIPWIRE file) —
// the hono probe above is written that way, dated evidence and all.
function checkProbeInstrumentIntegrity(probes: readonly Probe[]): string[] {
  const problems: string[] = [];
  for (const probe of probes) {
    if (probe.kind === 'TRIPWIRE') continue;
    if (keysMintedBy(probe).size > 0) continue;
    problems.push(
      `DEAD PROBE — ${probe.file}: a ${probe.kind} probe minting ZERO keys. ` +
        'Its population is gone from that file, and neither UNCLASSIFIED nor STALE can say so ' +
        '(both are keyed on a key: one that appears, one that disappears). ' +
        'Three honest exits, and no fourth: repoint the probe at the surface that replaced the ' +
        'deleted one; re-declare it TRIPWIRE if the population really is gone, with the dated ' +
        'evidence and a positive control from that same file; or delete the probe TOGETHER WITH ' +
        'the surface it watched. Silence is what this check exists to remove.',
    );
  }
  return problems;
}

// ── the producer-side `authz` declaration resolves, or it is not written ──
//
// The 2026-08-31 ruling's DIRECTION half: a route ledger row may declare the
// authorization posture it has been REVIEWED to have, by naming the
// `authz-conformance.matrix.ts` row that classifies it. The field is phased
// exactly like `responseSchema` in those same two files — optional, filled
// only where conformance coverage already exists, and burnt down incrementally
// rather than mass-produced.
//
// This is the guard that makes the declaration a CHECKED fact rather than a
// second place to write an unverified claim. It is the direct transposition of
// `responseSchema`'s rule ("a name written ahead of the test it points at
// would BE the declared-but-unverified surface the programme exists to
// remove") and of its resolution strategy: the ledgers stay import-free data,
// and the resolution lives in the guard that can import the vocabulary.
//
// Two refusals, and they are the whole rule:
//   • a name that is not a row id — a typo, or a row that was renamed or
//     retired out from under the declaration;
//   • a row that is not `enforced` — an `experimental` or `removed` row
//     records an ABSENCE, and pointing a route at one would declare "reviewed"
//     while the reviewed answer is "there is nothing here". That is the same
//     silent exit `checkTransportWiredAdmission` closes for tripwire keys.
//
// ⛔ It deliberately does NOT check that the named row's enforcement site
// covers this exact route. That is not mechanically decidable and pretending
// otherwise would be the syntactic gate-reading this design already measured
// and rejected. What is mechanical is that the declaration points at a real,
// enforced, reviewed row — and that a route landing WITHOUT one is visible at
// the ledger review point, which is where the question belongs.
function checkAuthzDeclaration(id: string, rows: readonly AuthzPrimitive[], where = ''): string[] {
  const row = rows.find((r) => r.id === id);
  if (!row) {
    return [
      `${where}authz: '${id}' names no row in authz-conformance.matrix.ts. Fill this field only with ` +
        'the id of a row that classifies this route, and move it when the row is renamed.',
    ];
  }
  if (row.state !== 'enforced') {
    return [
      `${where}authz: '${id}' names a '${row.state}' row. Only an \`enforced\` row — which owes an ` +
        'enforcement site — can back a declared authorization posture; a non-enforced row records an ' +
        'absence, so pointing a route at it declares "reviewed" over "there is nothing here".',
    ];
  }
  return [];
}

function checkLedgerAuthzDeclarations(rows: readonly AuthzPrimitive[]): string[] {
  const problems: string[] = [];
  for (const probe of PROBES.filter((pr) => pr.within)) {
    for (const m of probeSource(probe).matchAll(/authz: '([^']*)'/g)) {
      problems.push(...checkAuthzDeclaration(m[1], rows, `${probe.file}: `));
    }
  }
  return problems;
}

// ── #9083 — a wired transport is admitted ONLY by an `enforced` row ───────
//
// The defect this closes, measured on `origin/main` before the fix: the
// tripwire note promised the gate "holds out for the enforcement site", and it
// did not. `checkLedger` requires an `enforcement` site only when
// `state === 'enforced'`, while a row's `covers` keys classify a discovered
// surface REGARDLESS of state. So wiring a real client transport
// (`new EventSource(...)` in packages/client/src/realtime-api.ts) went red as
// UNCLASSIFIED — and appending that one tripwire key to the EXPERIMENTAL
// `realtime-delivery-authz` row, whose own summary records that there is NO
// per-recipient authorization, turned CI green again with zero authorization
// written. Measured both ways: `experimental` and `removed` each admitted the
// exit identically (15/15 green), because the only thing `checkLedger` asks of
// a non-enforced row is a `note`.
//
// The rule, deliberately narrow (it keys on the TRANSPORT-WIRED marker, not on
// `covers` in general): a tripwire key may be classified ONLY by an `enforced`
// row. `checkLedger`'s existing enforced-has-site invariant then supplies the
// second half for free — an `enforced` row with no `enforcement` string is
// already a problem — so this rule and that one COMPOSE into the promise the
// note makes, rather than restating it.
//
// Why here and not in `checkLedger`: TRANSPORT-WIRED is this ledger's OWN
// vocabulary, minted by the probe table 40 lines up. `checkLedger` is the
// shared ADR-0060 helper backing five other conformance ledgers, none of which
// has transport tripwires; teaching it this marker would leak one ledger's
// vocabulary into all of them.
function checkTransportWiredAdmission(rows: readonly AuthzPrimitive[]): string[] {
  const problems: string[] = [];
  for (const r of rows) {
    for (const c of r.covers ?? []) {
      if (!c.includes(TRANSPORT_WIRED_MARKER) || r.state === 'enforced') continue;
      problems.push(
        `${r.id}: a ${TRANSPORT_WIRED_MARKER} surface cannot be classified by a '${r.state}' row — ${c}. ` +
          'A wired end-user transport is admitted only by an `enforced` row naming its per-recipient ' +
          'delivery authorization site (RLS/FLS/tenant re-check with the subscriber ExecutionContext, or ' +
          'id-only payloads + client re-fetch). Write that enforcement FIRST, then classify the key on the ' +
          'enforced row — classifying it here silences the tripwire with no authorization written (#9083).',
      );
    }
  }
  return problems;
}

/**
 * This ledger's full gate: the shared ADR-0060 invariants plus the #9083
 * TRANSPORT-WIRED admission rule. Every assertion in this file drives THIS,
 * not `checkLedger` directly, so no case can pass against a weaker gate than
 * the one CI runs.
 */
function checkAuthzLedger(
  rows: readonly AuthzPrimitive[],
  opts: Parameters<typeof checkLedger>[1],
): string[] {
  return [...checkLedger(rows, opts), ...checkTransportWiredAdmission(rows)];
}

/**
 * ADR-0138 D2's six door classes, in the record's order, as the matrix rows
 * that record them (card E2). The list is CLOSED: "an unauthenticated request
 * is served by exactly these six door classes", and naming a seventh is an
 * amendment of the record — so a row added beside these without one, or one of
 * these removed, is red below.
 */
const ADR_0138_D2_DOOR_CLASS_ROWS = [
  'anonymous-door-public-form',
  'anonymous-door-share-link',
  'anonymous-door-public-book',
  'anonymous-door-endpoint-object-operation',
  'anonymous-door-endpoint-flow',
  'anonymous-door-public-read-file',
] as const;

/** The proof every door-class row cites: the record's criterion-2 sweep. */
const ADR_0138_D2_DOOR_PROOF = 'anonymous-door-sweep.dogfood.test.ts';

const HIGH_RISK = [
  'owd-private', 'owd-public-read', 'controlled-by-parent', 'anonymous-deny', 'default-profile',
  // #2567 — every anonymous-deny HTTP surface is high-risk: it guards the
  // same object data as REST `/data` through a sibling entry point.
  // (the raw-hono `/data` row retired with its surface — #4073 deleted the
  // entry point rather than gating it, so there is nothing left to mark
  // high-risk there)
  'anonymous-deny-meta',
  // #5519 — the dispatcher-mounted execution surfaces. `/actions` reaches a
  // `script` body that runs `isSystem: true` elevated and `/automation` starts,
  // lists and deregisters flows, so both guard the same object data as REST
  // `/data` through sibling entry points. Proven end-to-end by the same
  // surfaces proof (#5570).
  'anonymous-deny-actions',
  'anonymous-deny-automation',
  // #7033 / #7023 — the package-management surface guards destructive writes
  // (discard-drafts / publish-drafts / delete / rollback) and the whole-package
  // export/enumeration read face through a sibling dispatcher entry point, the
  // last routed domain that had no authorization at all.
  'anonymous-deny-packages',
  // #2948/#3003 — write-integrity face: without the strip, `readonly: true`
  // is false compliance (declared ≠ enforced) and approval/status columns are
  // one direct PATCH away from self-approval.
  'readonly-static-write',
  // #3167 — the MCP HTTP surface guards the same object data as REST /data
  // through a sibling execution surface (tool dispatch); proven e2e that a
  // member's MCP tools/call is RLS-scoped and anonymous is denied.
  'mcp-http-identity',
  // #39134 — the comment threads read answers object data (the comments on,
  // and the ids and display names of, the records of any object a list filter
  // selects) through a sibling entry point on both faces; proven e2e on the
  // real SecurityPlugin at the self-hosted mount and on the hosted dispatcher.
  'comment-threads-read-session',
  // #39920 — the calendar feed answers object data (one calendar view's
  // events, read as the link's owner) to a caller with no session, through a
  // sibling entry point; proven e2e at the wire path on the real SecurityPlugin.
  'calendar-feed-doors',
  // ADR-0138 D2 — the six door classes. Each SERVES object data, or a file's
  // bytes, to a caller with no session, so each owes the end-to-end proof
  // that it admits exactly its declared subject and refuses the rest.
  ...ADR_0138_D2_DOOR_CLASS_ROWS,
];

describe('ADR-0056 D10 — authorization conformance matrix', () => {
  it('is a sound conformance ledger (ADR-0060 checkLedger) + the #2567 surface ratchet holds', () => {
    const problems = checkAuthzLedger(AUTHZ_CONFORMANCE, {
      proofRoot: HERE, // proofs are dogfood test files alongside this one
      highRisk: HIGH_RISK,
      // The ratchet: every discovered PROBES entry point must be classified
      // by exactly one row's `covers`, and no `covers` key may be stale (no
      // longer in source).
      discover: () => discoverAnonymousDenySurfaces(),
      // #7976 — and the cited proofs must NAME the rows they prove.
      attribution: ATTRIBUTION,
    });
    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('every non-tripwire probe is still pointed at a population that exists', () => {
    // The dead-probe check, on the REAL table and the REAL sources. It is a
    // separate `it` rather than a member of `checkAuthzLedger` on purpose:
    // `checkAuthzLedger` grades ROWS against a supplied `discover`, and every
    // controlled-input case below hands it a synthetic one. Folding a
    // source-reading probe check into it would make those cases depend on the
    // repo's real files for a property none of them is about.
    const problems = checkProbeInstrumentIntegrity(PROBES);
    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('the ledger-sourced population baseline is shrink-only, current and non-shadowing', () => {
    // All four baseline rules on the REAL ledgers and the REAL matrix. Same
    // reason as the case above for living outside `checkAuthzLedger`: it reads
    // source, and every controlled-input case in this file supplies a
    // synthetic `discover`.
    const problems = checkLedgerPopulationBaseline(AUTHZ_CONFORMANCE, mintAllSurfaceKeys());
    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('every producer-side `authz` declaration resolves to an `enforced` matrix row', () => {
    const problems = checkLedgerAuthzDeclarations(AUTHZ_CONFORMANCE);
    expect(problems, problems.join('\n')).toEqual([]);
  });
});

// ── the ledger population, and the two new rules over it, BITE ────────────
//
// Same discipline as every other block here: a check never shown to fail is
// not evidence, and a zero with no positive control beside it is not a
// reading. The cases below drive the real ledgers (so a moved or emptied file
// is caught) and synthetic baselines / rows (so they are deterministic and
// need no source edits).
describe('the ledger-sourced population and its baseline bite', () => {
  const clone = (): AuthzPrimitive[] => JSON.parse(JSON.stringify(AUTHZ_CONFORMANCE));
  const REST_LEDGER = PROBES.find((p) => p.file === 'packages/rest/src/rest-route-ledger.ts')!;
  const RUN_LEDGER = PROBES.find((p) => p.file === 'packages/runtime/src/route-ledger.ts')!;

  it('CONTROL — both ledgers are readable and mint a real key set (the zeros below are readings)', () => {
    // Without this, every assertion in this block would be satisfied just as
    // well by two probes pointed at files that no longer exist.
    const restKeys = keysMintedBy(REST_LEDGER);
    const runKeys = keysMintedBy(RUN_LEDGER);
    expect(restKeys.size).toBeGreaterThan(10);
    expect(runKeys.size).toBeGreaterThan(10);
    // Named anchors, not just counts: a key set of the right SIZE from the
    // wrong table would pass a count check.
    expect(restKeys).toContain('rest-family:rest-route-ledger.ts:metadata');
    expect(runKeys).toContain('dispatcher-domain:route-ledger.ts:/meta');
    // …and the two key spaces do not collide, so a family can never be
    // silently classified by a domain's row or the reverse.
    expect([...restKeys].filter((k) => runKeys.has(k))).toEqual([]);
  });

  it('the `within` scope is load-bearing: it reads the TABLE, not the file', () => {
    // The probe patterns are the ledger's own row vocabulary. Scoped to the
    // exported array they read the table; unscoped they would also read any
    // doc-comment or type declaration that spells the same tokens. This case
    // is what keeps the scope from being dropped as redundant.
    const scoped = keysMintedBy(REST_LEDGER);
    const unscoped = keysMintedBy({ ...REST_LEDGER, within: undefined });
    expect(scoped.size).toBeGreaterThan(0);
    for (const k of scoped) expect(unscoped).toContain(k);
    // A `within` naming an export that is not there mints NOTHING — it does
    // not silently fall back to the whole file.
    expect(keysMintedBy({ ...REST_LEDGER, within: 'NO_SUCH_EXPORT' }).size).toBe(0);
  });

  it('a NEW route family in the ledger is UNCLASSIFIED — the rot the probe table had is closed', () => {
    // The point of the whole change, executable: nobody has to remember to add
    // a probe when a family lands.
    const fresh = 'rest-family:rest-route-ledger.ts:webhooks';
    expect(mintAllSurfaceKeys().has(fresh)).toBe(false);
    const problems = checkAuthzLedger(AUTHZ_CONFORMANCE, {
      proofRoot: HERE,
      highRisk: HIGH_RISK,
      discover: () => new Set([...discoverAnonymousDenySurfaces(), fresh]),
      attribution: ATTRIBUTION,
    });
    expect(problems.some((p) => p.includes('UNCLASSIFIED surface') && p.includes(fresh))).toBe(true);
  });

  it('a NEW dispatcher domain is UNCLASSIFIED too — the file-selection layer', () => {
    // A domain file no probe names used to emit NOTHING: no key, no STALE, no
    // UNCLASSIFIED. Its absence was structurally unobservable. It is not now.
    const fresh = 'dispatcher-domain:route-ledger.ts:/webhooks';
    expect(mintAllSurfaceKeys().has(fresh)).toBe(false);
    const problems = checkAuthzLedger(AUTHZ_CONFORMANCE, {
      proofRoot: HERE,
      highRisk: HIGH_RISK,
      discover: () => new Set([...discoverAnonymousDenySurfaces(), fresh]),
      attribution: ATTRIBUTION,
    });
    expect(problems.some((p) => p.includes('UNCLASSIFIED surface') && p.includes(fresh))).toBe(true);
  });

  it('rule 1 — a baseline over its pinned ceiling is RED', () => {
    const minted = mintAllSurfaceKeys();
    const over = [...LEDGER_POPULATION_BASELINE, ...[...minted].filter((k) => !LEDGER_POPULATION_BASELINE.includes(k))];
    expect(over.length).toBeGreaterThan(LEDGER_POPULATION_BASELINE_MAX);
    // Driven through the same rule the real check uses, with the length as the
    // only thing changed.
    const problems = checkLedgerPopulationBaselineWith(over, AUTHZ_CONFORMANCE, minted);
    expect(problems.some((p) => /BASELINE GREW/.test(p))).toBe(true);
  });

  it('rule 2 — a baseline entry no probe mints any more is RED', () => {
    const problems = checkLedgerPopulationBaselineWith(
      [...LEDGER_POPULATION_BASELINE, 'rest-family:rest-route-ledger.ts:retired-family'],
      AUTHZ_CONFORMANCE,
      mintAllSurfaceKeys(),
    );
    expect(problems.some((p) => /STALE BASELINE ENTRY/.test(p) && p.includes('retired-family'))).toBe(true);
  });

  it('rule 3 — classifying a baselined key without deleting the line is RED', () => {
    // The burn-down rule. Without it the list would keep taking credit for a
    // gap somebody closed, and would never shrink.
    const key = LEDGER_POPULATION_BASELINE[0];
    const m = clone();
    m.find((r) => r.id === 'anonymous-deny-meta')!.covers!.push(key);
    const problems = checkLedgerPopulationBaseline(m, mintAllSurfaceKeys());
    expect(problems.some((p) => /BASELINE SHADOWS A CLASSIFICATION/.test(p) && p.includes(key))).toBe(true);
  });

  it('rule 4 — a duplicated baseline entry is RED', () => {
    const problems = checkLedgerPopulationBaselineWith(
      [...LEDGER_POPULATION_BASELINE, LEDGER_POPULATION_BASELINE[0]],
      AUTHZ_CONFORMANCE,
      mintAllSurfaceKeys(),
    );
    expect(problems.some((p) => /DUPLICATE BASELINE ENTRY/.test(p))).toBe(true);
  });

  it('every baselined key IS minted, and none of them is classified (non-vacuity)', () => {
    // The two rules above are only meaningful if the real list is currently in
    // the state they describe. This is what says so out loud.
    const minted = mintAllSurfaceKeys();
    const covered = new Set(AUTHZ_CONFORMANCE.flatMap((r) => r.covers ?? []));
    for (const k of LEDGER_POPULATION_BASELINE) {
      expect(minted.has(k), `${k} is baselined but not minted`).toBe(true);
      expect(covered.has(k), `${k} is baselined AND classified`).toBe(false);
    }
    expect(LEDGER_POPULATION_BASELINE.length).toBe(LEDGER_POPULATION_BASELINE_MAX);
  });

  it('the classified ledger keys really are classified — the baseline is not the whole population', () => {
    // A baseline that swallowed everything would make this gate say nothing
    // about the ledgers at all, and would still pass every rule above.
    const covered = new Set(AUTHZ_CONFORMANCE.flatMap((r) => r.covers ?? []));
    const ledgerKeys = [...keysMintedBy(REST_LEDGER), ...keysMintedBy(RUN_LEDGER)];
    const classified = ledgerKeys.filter((k) => covered.has(k));
    expect(classified.length).toBeGreaterThan(0);
    expect(classified.sort()).toEqual([
      'dispatcher-domain:route-ledger.ts:/actions',
      'dispatcher-domain:route-ledger.ts:/analytics',
      // [#22576] classified by `approval-action-token`.
      'dispatcher-domain:route-ledger.ts:/approvals/act',
      // [#36506] classified by `own-row-doors-session`.
      'dispatcher-domain:route-ledger.ts:/attachments',
      'dispatcher-domain:route-ledger.ts:/automation',
      // [#39920] classified by `calendar-feed-doors`: it arrived classified.
      'dispatcher-domain:route-ledger.ts:/calendar-feeds',
      // [#36469] classified by `comment-doors-session`.
      'dispatcher-domain:route-ledger.ts:/comments',
      // [ADR-0138 D2, second slice] classified by `anonymous-deny-data`.
      'dispatcher-domain:route-ledger.ts:/data',
      // [#22432] classified by `anonymous-deny-i18n`.
      'dispatcher-domain:route-ledger.ts:/i18n',
      // [#45722] classified by `jobs-run-again-session`: it arrived classified.
      'dispatcher-domain:route-ledger.ts:/jobs/run-again',
      // [ADR-0138 D2] classified by `anonymous-deny-keys`.
      'dispatcher-domain:route-ledger.ts:/keys',
      'dispatcher-domain:route-ledger.ts:/mcp',
      'dispatcher-domain:route-ledger.ts:/meta',
      // [ADR-0138 D2] classified by `anonymous-deny-notifications`.
      'dispatcher-domain:route-ledger.ts:/notifications',
      'dispatcher-domain:route-ledger.ts:/packages',
      // [#36506] classified by `own-row-doors-session`.
      'dispatcher-domain:route-ledger.ts:/personal-views',
      // [#36840] classified by `print-door-session`.
      'dispatcher-domain:route-ledger.ts:/print',
      // [ADR-0138 D2] classified by `anonymous-deny-share-links`.
      'dispatcher-domain:route-ledger.ts:/share-links',
      // [ADR-0138 D2, second slice] classified by `anonymous-deny-ui`.
      'dispatcher-domain:route-ledger.ts:/ui',
      // [#22755] classified by `webhook-redeliver-session`.
      'dispatcher-domain:route-ledger.ts:/webhooks/redeliver',
      // [#40711] classified by `webhook-test-session`.
      'dispatcher-domain:route-ledger.ts:/webhooks/test',
      // [#40893] classified by `own-row-doors-session`.
      'dispatcher-domain:route-ledger.ts:/work',
      // [ADR-0138 D2] classified by `anonymous-door-public-form` (class 1).
      'rest-family:rest-route-ledger.ts:forms',
      'rest-family:rest-route-ledger.ts:metadata',
      // [#22430] classified by `anonymous-deny-api-description`.
      'rest-family:rest-route-ledger.ts:openapi',
      // [#30237] classified by `anonymous-deny-recycle-bin`: it arrived classified.
      'rest-family:rest-route-ledger.ts:recycle-bin',
      // [#30205] classified by `anonymous-deny-user-work`: it arrived classified.
      'rest-family:rest-route-ledger.ts:user-work',
    ]);
    // …and the two halves partition the population exactly: nothing minted by
    // a ledger probe is both, and nothing is neither.
    expect(classified.length + LEDGER_POPULATION_BASELINE.length).toBe(new Set(ledgerKeys).size);
  });

  it('a producer `authz` naming no row is RED, and a non-enforced row is RED too', () => {
    const m = clone();
    // Drive the checker's two refusals through synthetic rows rather than by
    // editing the ledgers: the real declarations are asserted clean above, and
    // a check that has only ever seen the clean case is not evidence.
    expect(checkAuthzDeclaration('no-such-row', m).some((p) => /names no row/.test(p))).toBe(true);
    const experimental = m.find((r) => r.state === 'experimental')!;
    expect(
      checkAuthzDeclaration(experimental.id, m).some((p) => /names a 'experimental' row/.test(p)),
    ).toBe(true);
    // …and the positive control: a real enforced row is accepted.
    const enforced = m.find((r) => r.state === 'enforced')!;
    expect(checkAuthzDeclaration(enforced.id, m)).toEqual([]);
  });

  it('the `authz` field is actually IN USE — the guard is not passing for lack of subjects', () => {
    // A resolver over zero declarations is green forever. This is the case
    // that fails when the seed rows are deleted or the field is never filled.
    const declared = [...PROBES.filter((p) => p.within)].flatMap((p) =>
      [...probeSource(p).matchAll(/authz: '([^']+)'/g)].map((mm) => mm[1]),
    );
    expect(declared.length).toBeGreaterThan(0);
    for (const id of declared) {
      const row = AUTHZ_CONFORMANCE.find((r) => r.id === id);
      expect(row, `authz: '${id}' must name a real row`).toBeDefined();
      expect(row!.state).toBe('enforced');
    }
  });
});

// ── the dead-probe check BITES, and is not vacuous ────────────────────────
//
// Same discipline as every other block here: a check that has never been shown
// to fail is not evidence. Each case drives `checkProbeInstrumentIntegrity`
// with synthetic probes, so it is deterministic and needs no source edits.
describe('a probe that has lost its population is caught, not silent', () => {
  const REAL_FILE = 'packages/rest/src/rest-server.ts';
  // A pattern certain to be absent from that file, standing in for a spelling
  // whose surface was deleted. Paired with a live pattern below, so a zero here
  // is a reading about the PATTERN and not about a missing file.
  const ABSENT = /zzz_no_such_spelling_zzz/g;
  const PRESENT = /private\s+registerMetadataEndpoints\s*\(/g;

  it('CONTROL — the file is readable and the live pattern fires (the zero is a reading)', () => {
    expect(keysMintedBy({ kind: 'ROUTE_ENUMERATION', file: REAL_FILE, re: PRESENT, key: () => 'k' }).size)
      .toBeGreaterThan(0);
    expect(keysMintedBy({ kind: 'ROUTE_ENUMERATION', file: REAL_FILE, re: ABSENT, key: () => 'k' }).size)
      .toBe(0);
  });

  it('a ROUTE_ENUMERATION probe minting zero keys is a DEAD PROBE', () => {
    const problems = checkProbeInstrumentIntegrity([
      { kind: 'ROUTE_ENUMERATION', file: REAL_FILE, re: ABSENT, key: () => 'k' },
    ]);
    expect(problems.some((p) => /DEAD PROBE/.test(p) && p.includes(REAL_FILE))).toBe(true);
  });

  it('a GATE_PIN whose named gate vanished is caught even when NO row covers it', () => {
    // The exact hole: STALE needs a `covers` key to fire against. A gate pin
    // nobody classified loses its gate in total silence under the old gate,
    // and this is the check that speaks instead.
    const key = 'gate:no-row-covers-this-one';
    expect(AUTHZ_CONFORMANCE.flatMap((r) => r.covers ?? [])).not.toContain(key);
    const problems = checkProbeInstrumentIntegrity([
      { kind: 'GATE_PIN', file: REAL_FILE, re: ABSENT, key: () => key },
    ]);
    expect(problems.some((p) => /DEAD PROBE/.test(p))).toBe(true);
  });

  it('a TRIPWIRE minting zero keys is CORRECT and stays silent', () => {
    // The other direction, and the one a uniform count gets wrong: six armed
    // alarms are not six holes.
    expect(checkProbeInstrumentIntegrity([
      { kind: 'TRIPWIRE', file: REAL_FILE, re: ABSENT, key: () => 'k' },
    ])).toEqual([]);
  });

  it('the real table is all three kinds — the check is not passing for lack of subjects', () => {
    const kinds = new Set(PROBES.map((p) => p.kind));
    expect([...kinds].sort()).toEqual(['GATE_PIN', 'ROUTE_ENUMERATION', 'TRIPWIRE']);
    // …and it really is grading something: the exempt kind is not the whole table.
    expect(PROBES.filter((p) => p.kind !== 'TRIPWIRE').length).toBeGreaterThan(0);
  });
});

// #2567 — prove the ratchet actually BITES. Drives `checkLedger` with controlled
// inputs (deep-cloned matrix / synthetic discover) so it's deterministic and
// needs no source edits. If these ever pass vacuously, the ratchet is asleep.
describe('#2567 — anonymous-deny surface ratchet bites', () => {
  const clone = (): AuthzPrimitive[] => JSON.parse(JSON.stringify(AUTHZ_CONFORMANCE));
  const opts = (discover: () => Iterable<string>) => ({
    proofRoot: HERE,
    highRisk: HIGH_RISK,
    discover,
    attribution: ATTRIBUTION,
  });

  it('the real matrix + real discover is sound (baseline lock)', () => {
    const problems = checkAuthzLedger(AUTHZ_CONFORMANCE, opts(() => discoverAnonymousDenySurfaces()));
    expect(problems).toEqual([]);
  });

  it('(a) a row that DROPS its covers → UNCLASSIFIED surface failure', () => {
    // Fixture moved off the raw-hono `/data` row when #4073 deleted that
    // surface. `anonymous-deny-meta` covers a live one, so the ratchet still
    // has a real classification to lose.
    const m = clone();
    const row = m.find((r) => r.id === 'anonymous-deny-meta')!;
    row.covers = [];
    const problems = checkAuthzLedger(m, opts(() => discoverAnonymousDenySurfaces()));
    expect(problems.some((p) => /UNCLASSIFIED surface/.test(p) && /meta:/.test(p))).toBe(true);
  });

  it('(b) a NEW ungated route appearing in source → UNCLASSIFIED surface failure', () => {
    const fake = 'data:hono-plugin.ts:DELETE /data/fake';
    const problems = checkAuthzLedger(
      AUTHZ_CONFORMANCE,
      opts(() => new Set([...discoverAnonymousDenySurfaces(), fake])),
    );
    expect(problems.some((p) => p.includes('UNCLASSIFIED surface') && p.includes(fake))).toBe(true);
  });

  it('(c) a covers key no longer in source → STALE covers failure', () => {
    const m = clone();
    const row = m.find((r) => r.id === 'anonymous-deny-meta')!;
    row.covers = [...(row.covers ?? []), 'meta:http-dispatcher.ts:handleRemovedThing'];
    const problems = checkAuthzLedger(m, opts(() => discoverAnonymousDenySurfaces()));
    expect(problems.some((p) => /STALE covers/.test(p) && /handleRemovedThing/.test(p))).toBe(true);
  });

  // ── #2992 — the latent-surface pins bite too ──────────────────────────
  it('(d) wiring a realtime transport (tripwire key appears) → UNCLASSIFIED surface failure (#2992)', () => {
    const fake = 'realtime:in-memory-realtime-adapter.ts:handleUpgrade(TRANSPORT-WIRED)';
    const problems = checkAuthzLedger(
      AUTHZ_CONFORMANCE,
      opts(() => new Set([...discoverAnonymousDenySurfaces(), fake])),
    );
    expect(problems.some((p) => p.includes('UNCLASSIFIED surface') && p.includes(fake))).toBe(true);
  });

  // ── ADR-0096 / #3167 — the MCP identity pins bite too ──────────────────
  it('(f) dropping the MCP HTTP context-thread → STALE covers failure (#3167)', () => {
    const threaded = 'mcp:domains/mcp.ts:buildMcpBridge(context-threaded)';
    // Baseline sanity: the HTTP `/mcp` handler threads the caller EC today.
    expect(discoverAnonymousDenySurfaces().has(threaded)).toBe(true);
    const problems = checkAuthzLedger(
      AUTHZ_CONFORMANCE,
      opts(() => new Set([...discoverAnonymousDenySurfaces()].filter((k) => k !== threaded))),
    );
    expect(problems.some((p) => /STALE covers/.test(p) && p.includes(threaded))).toBe(true);
  });

  it('(g) the stdio principal binding is pinned; dropping it goes STALE (ADR-0101)', () => {
    const stdio = 'mcp:plugin.ts:stdio-principal-bound';
    // Baseline sanity: the stdio path resolves an API-key principal today.
    expect(discoverAnonymousDenySurfaces().has(stdio)).toBe(true);
    const problems = checkAuthzLedger(
      AUTHZ_CONFORMANCE,
      opts(() => new Set([...discoverAnonymousDenySurfaces()].filter((k) => k !== stdio))),
    );
    expect(problems.some((p) => /STALE covers/.test(p) && p.includes(stdio))).toBe(true);
  });

  // ── #5519 — the dispatcher execution-surface gates bite too ────────────
  it('(h) deleting either /actions or /automation anonymous gate → STALE covers failure (#5519)', () => {
    for (const gate of [
      'actions:domains/actions.ts:anonymous-gate',
      'automation:domains/automation.ts:anonymous-gate',
    ]) {
      // Baseline sanity: the gate is in source TODAY. If this ever goes false
      // the surface has regressed to its pre-#5569 state, which is the whole
      // point of the pin.
      expect(discoverAnonymousDenySurfaces().has(gate), `${gate} must be in source`).toBe(true);
      const problems = checkAuthzLedger(
        AUTHZ_CONFORMANCE,
        opts(() => new Set([...discoverAnonymousDenySurfaces()].filter((k) => k !== gate))),
      );
      expect(problems.some((p) => /STALE covers/.test(p) && p.includes(gate))).toBe(true);
    }
  });
});

// ── ADR-0138 D2 (card E2) — the closed list of doors, and denial by domain ──
//
// The record: "An unauthenticated request is served by exactly these six door
// classes … Everything else answers 401. The decision is taken once per
// domain, as the domain's first statement … A new surface is therefore 401
// until this list names it." Enforced by "the authorization conformance
// matrix, whose rows already fail on a deleted deny call or an unclassified
// route. Card E2 records the six classes there."
//
// What this block holds, and at which granularity:
//
//  - THE LIST. Exactly six door-class rows, each `enforced`, each naming its
//    D2 enforcing site, each proven end to end by the sweep, which claims
//    exactly those six. A seventh row, a missing one, or a row that stops
//    citing its proof is red.
//  - A NEW ROUTE IN A GOVERNED DOMAIN ANSWERS 401, by the two mechanisms the
//    matrix has. A new route FAMILY or dispatcher DOMAIN mints a ledger key and
//    is UNCLASSIFIED until a row covers it (pinned in the population block
//    above, for both ledgers). A route added INSIDE an existing domain mints no
//    key (the matrix header's own measured bound) and is held instead by the
//    domain's floor being its first statement: deleting that floor makes the
//    domain's gate pin STALE (pinned here, for every gate-pinned domain), and
//    each moved domain's unit suite asserts that a path no face serves yet is
//    refused 401 before route selection
//    (`runtime/src/domains/domain-floor-anonymous-deny.test.ts`). On a booted
//    deployment, the sweep's everything-else class turns red for any route
//    that serves an anonymous caller without a door class.

/**
 * D2's enforcing site for each class, by function name, as the record's table
 * names it. A row whose enforcement text stops naming these has stopped
 * describing the door D2 lists.
 */
const ADR_0138_D2_ENFORCING_SITES: Readonly<Record<(typeof ADR_0138_D2_DOOR_CLASS_ROWS)[number], readonly string[]>> = {
  'anonymous-door-public-form': ['RestServer.registerFormEndpoints', 'publicFormGrant'],
  'anonymous-door-share-link': ['registerShareLinkRoutes'],
  'anonymous-door-public-book': ['isPublicAudienceRead'],
  'anonymous-door-endpoint-object-operation': ['resolveExecutionContext', 'CRUD gate'],
  'anonymous-door-endpoint-flow': ['resolveExecutionContext', '@objectstack/service-automation'],
  'anonymous-door-public-read-file': ['registerStorageRoutes', 'authorizeDownload'],
};

/** The gate-pinned dispatcher domains: deleting any one floor goes STALE. */
const DOMAIN_FLOOR_GATE_KEYS = [
  'actions:domains/actions.ts:anonymous-gate',
  'automation:domains/automation.ts:anonymous-gate',
  'packages:domains/packages.ts:anonymous-gate',
  'analytics:domains/analytics.ts:anonymous-gate',
  'i18n:domains/i18n.ts:anonymous-gate',
  'notifications:domains/notifications.ts:anonymous-gate',
  'keys:domains/keys.ts:anonymous-gate',
  'share-links:domains/share-links.ts:anonymous-gate',
  'ui:domains/ui.ts:anonymous-gate',
  'data:domains/data.ts:anonymous-gate',
  'jobs:domains/jobs.ts:anonymous-gate',
] as const;

/** Every row recording a door class carries this id prefix, and no other row may. */
const DOOR_CLASS_ROW_PREFIX = 'anonymous-door-';

function checkDoorClassList(rows: readonly AuthzPrimitive[], highRisk: readonly string[]): string[] {
  const problems: string[] = [];
  const listed: readonly string[] = ADR_0138_D2_DOOR_CLASS_ROWS;
  for (const r of rows) {
    if (r.id.startsWith(DOOR_CLASS_ROW_PREFIX) && !listed.includes(r.id)) {
      problems.push(
        `${r.id}: a door-class row ADR-0138 D2 does not list. The list is closed; naming a new door class is an ` +
          'amendment of ADR-0138, and the row follows that amendment, never the reverse.',
      );
    }
  }
  for (const id of ADR_0138_D2_DOOR_CLASS_ROWS) {
    const row = rows.find((r) => r.id === id);
    if (!row) {
      problems.push(`${id}: ADR-0138 D2 lists this door class and no matrix row records it.`);
      continue;
    }
    if (row.state !== 'enforced') problems.push(`${id}: a door class is recorded \`enforced\`, not '${row.state}'.`);
    if (row.proof !== ADR_0138_D2_DOOR_PROOF) {
      problems.push(
        `${id}: cites ${row.proof ? `\`${row.proof}\`` : 'no proof'}; a door class is proven by ${ADR_0138_D2_DOOR_PROOF}.`,
      );
    }
    if (!highRisk.includes(id)) problems.push(`${id}: a door class serves data with no session and must be HIGH_RISK.`);
    for (const site of ADR_0138_D2_ENFORCING_SITES[id]) {
      if (!(row.enforcement ?? '').includes(site)) {
        problems.push(`${id}: the enforcement site no longer names \`${site}\`, which ADR-0138 D2's table names for this class.`);
      }
    }
  }
  return problems;
}

describe('ADR-0138 D2 — the closed list of doors is recorded, and denial is by domain', () => {
  const clone = (): AuthzPrimitive[] => JSON.parse(JSON.stringify(AUTHZ_CONFORMANCE));
  const opts = (discover: () => Iterable<string>) => ({
    proofRoot: HERE,
    highRisk: HIGH_RISK,
    discover,
    attribution: ATTRIBUTION,
  });

  it('records exactly the six door classes, each enforced, named as D2 names it, high-risk and proven by the sweep', () => {
    expect(ADR_0138_D2_DOOR_CLASS_ROWS).toHaveLength(6);
    expect(checkDoorClassList(AUTHZ_CONFORMANCE, HIGH_RISK)).toEqual([]);
  });

  it('the sweep claims exactly the six door-class rows, and nothing else', () => {
    // Mutuality is `checkLedger`'s; this pins the SET, so the proof cannot
    // quietly start or stop speaking for a class.
    const sweep = readFileSync(join(HERE, ADR_0138_D2_DOOR_PROOF), 'utf8');
    const claims = [...sweep.matchAll(/^\/\/ authz-row: (\S+)$/gm)].map((m) => m[1]).sort();
    expect(claims).toEqual([...ADR_0138_D2_DOOR_CLASS_ROWS].sort());
  });

  it('NEGATIVE CONTROL — a seventh door-class row is red, and so is a missing one', () => {
    const seventh = clone();
    seventh.push({
      id: `${DOOR_CLASS_ROW_PREFIX}unlisted`, summary: 'a door ADR-0138 D2 does not list', state: 'enforced',
      enforcement: 'somewhere', proof: ADR_0138_D2_DOOR_PROOF,
    });
    expect(checkDoorClassList(seventh, HIGH_RISK).some((p) => p.includes('does not list'))).toBe(true);

    const missing = clone().filter((r) => r.id !== 'anonymous-door-public-read-file');
    expect(checkDoorClassList(missing, HIGH_RISK).some((p) => p.includes('no matrix row records it'))).toBe(true);
    // …and the ledger itself reds on the same edit: the sweep's claim is orphaned.
    expect(
      checkAuthzLedger(missing, opts(() => discoverAnonymousDenySurfaces())).some((p) => /orphaned claim/.test(p)),
    ).toBe(true);
  });

  it('NEGATIVE CONTROL — a door class that stops citing its proof, or stops naming its site, is red', () => {
    const unproven = clone();
    unproven.find((r) => r.id === 'anonymous-door-endpoint-flow')!.proof = undefined;
    expect(checkDoorClassList(unproven, HIGH_RISK).some((p) => p.includes('cites no proof'))).toBe(true);
    const ledger = checkAuthzLedger(unproven, opts(() => discoverAnonymousDenySurfaces()));
    expect(ledger.some((p) => p.includes('high-risk anonymous-door-endpoint-flow must carry a proof'))).toBe(true);
    expect(ledger.some((p) => /attribution is not mutual/.test(p))).toBe(true);

    const reworded = clone();
    reworded.find((r) => r.id === 'anonymous-door-public-book')!.enforcement = 'a reworded site';
    expect(checkDoorClassList(reworded, HIGH_RISK).some((p) => p.includes('isPublicAudienceRead'))).toBe(true);
  });

  it('NEGATIVE CONTROL — deleting ANY gate-pinned domain floor goes STALE (a route inside it would arrive ungated)', () => {
    for (const gate of DOMAIN_FLOOR_GATE_KEYS) {
      // Baseline sanity: each floor is in source TODAY.
      expect(discoverAnonymousDenySurfaces().has(gate), `${gate} must be in source`).toBe(true);
      const problems = checkAuthzLedger(
        AUTHZ_CONFORMANCE,
        opts(() => new Set([...discoverAnonymousDenySurfaces()].filter((k) => k !== gate))),
      );
      expect(problems.some((p) => /STALE covers/.test(p) && p.includes(gate)), gate).toBe(true);
    }
  });

  it('every domain-floor gate pin the table mints is one of the pinned floors above — none is left out', () => {
    const minted = [...mintAllSurfaceKeys()].filter((k) => k.endsWith(':anonymous-gate')).sort();
    expect(minted).toEqual([...DOMAIN_FLOOR_GATE_KEYS].sort());
  });
});

// ── #9083 — the TRANSPORT-WIRED admission rule bites ──────────────────────
//
// This block is the filer's two-leg reverse verification, mechanised: leg 1
// (wiring a transport reds CI as UNCLASSIFIED) is case (i); leg 2 (appending
// the key to the absence-recording row turns it green again) is case (j),
// which must now STAY red. Each case that asserts a refusal also asserts that
// bare `checkLedger` — the gate as it shipped before #9083 — accepts the very
// same ledger, so none of them can pass for an unrelated reason. If that
// paired assertion ever inverts, this rule has stopped being the thing that
// holds and these cases are testing something else.
describe('#9083 — a wired transport is admitted only by an `enforced` row', () => {
  const clone = (): AuthzPrimitive[] => JSON.parse(JSON.stringify(AUTHZ_CONFORMANCE));
  const opts = (discover: () => Iterable<string>) => ({
    proofRoot: HERE,
    highRisk: HIGH_RISK,
    discover,
    attribution: ATTRIBUTION,
  });
  // The exact key the filer's `new EventSource('/api/v1/stream')` minted.
  const WIRED = tripwireKey('realtime:client/realtime-api.ts:transport');
  const wiredDiscover = () => new Set([...discoverAnonymousDenySurfaces(), WIRED]);

  it('the real matrix declares no TRANSPORT-WIRED key today (non-vacuity)', () => {
    // Every case below is about a key that does not exist yet. If the ledger
    // ever legitimately classifies one, this expectation is the place that
    // says so out loud rather than letting the block quietly go vacuous.
    const declared = AUTHZ_CONFORMANCE.flatMap((r) => r.covers ?? []).filter((c) =>
      c.includes(TRANSPORT_WIRED_MARKER),
    );
    expect(declared).toEqual([]);
    expect(checkTransportWiredAdmission(AUTHZ_CONFORMANCE)).toEqual([]);
  });

  it('(i) leg 1 — wiring a transport is an UNCLASSIFIED surface (unchanged by #9083)', () => {
    // The tripwire's original property must survive the new rule: a wired
    // transport nobody has classified is still red, for the same reason.
    const problems = checkAuthzLedger(AUTHZ_CONFORMANCE, opts(wiredDiscover));
    expect(problems.some((p) => p.includes('UNCLASSIFIED surface') && p.includes(WIRED))).toBe(true);
  });

  it('(j) leg 2 — appending the key to the EXPERIMENTAL realtime row stays red', () => {
    const m = clone();
    const row = m.find((r) => r.id === 'realtime-delivery-authz')!;
    expect(row.state).toBe('experimental');
    row.covers = [...(row.covers ?? []), WIRED];

    // The defect, pinned: the pre-#9083 gate accepted exactly this ledger —
    // a live client transport, "NO per-recipient authorization" in the row's
    // own summary, and a green build.
    expect(checkLedger(m, opts(wiredDiscover))).toEqual([]);

    // …and the composed gate refuses it, naming the row and the remedy.
    const problems = checkAuthzLedger(m, opts(wiredDiscover));
    expect(
      problems.some(
        (p) => p.startsWith('realtime-delivery-authz:') && p.includes(TRANSPORT_WIRED_MARKER),
      ),
      problems.join('\n'),
    ).toBe(true);
  });

  it('(k) the `removed` state admits no exit either — all three states measured', () => {
    // `removed` is the third AuthzState and was measured to admit the identical
    // exit (green, zero authorization written), so the rule keys on "not
    // enforced" rather than on "experimental".
    const m = clone();
    const row = m.find((r) => r.id === 'agent-visibility')!;
    expect(row.state).toBe('removed');
    row.covers = [...(row.covers ?? []), WIRED];

    expect(checkLedger(m, opts(wiredDiscover))).toEqual([]);
    expect(
      checkAuthzLedger(m, opts(wiredDiscover)).some((p) => p.startsWith('agent-visibility:')),
    ).toBe(true);
  });

  it('(l) an `enforced` row naming its enforcement site DOES admit the key', () => {
    // The rule makes the gate stricter, not impassable: the admission path the
    // note promises has to actually work, or the next author has no way out
    // except deleting the tripwire.
    const m = clone();
    m.push({
      id: 'realtime-delivery-recipient-authz',
      summary: 'per-recipient RLS/FLS/tenant re-check on realtime delivery',
      state: 'enforced',
      enforcement:
        'service-realtime/in-memory-realtime-adapter.ts — delivery re-checks each subscriber ExecutionContext before fan-out',
      covers: [WIRED],
    });
    expect(checkAuthzLedger(m, opts(wiredDiscover))).toEqual([]);
  });

  it('(m) an `enforced` row with NO enforcement site does not admit it (composition)', () => {
    // The second half comes from `checkLedger`'s own enforced-has-site
    // invariant. This case is what proves the two rules COMPOSE into the
    // note's promise — flipping the state alone must not be a way through.
    const m = clone();
    m.push({
      id: 'realtime-delivery-recipient-authz',
      summary: 'per-recipient re-check — state flipped, site never written',
      state: 'enforced',
      covers: [WIRED],
    });
    const problems = checkAuthzLedger(m, opts(wiredDiscover));
    expect(
      problems.some((p) => /enforced but names no enforcement site/.test(p)),
      problems.join('\n'),
    ).toBe(true);
  });
});

// ── #9084 — the rest-server tripwire catches what it was widened for ──────
//
// The reverse verification, mechanised. A widened guard never shown to catch
// the thing it was widened for is not a fix, and "it reads zero on the real
// file" is worth nothing on its own — a pattern that matches NOTHING reads
// zero too. So every zero asserted here is paired with a planted control that
// proves the same pattern fires, and the defect itself is pinned by running
// the INCUMBENT pattern over the identical sample.
//
// Each spelling below is written the way rest-server.ts really registers a
// route (`path: `${basePath}/x``) or writes a content type
// (`res.header('Content-Type', ...)`), not as an idealised literal.
describe('#9084 — the rest-server.ts transport tripwire keys off mechanics', () => {
  const REST_SERVER = 'packages/rest/src/rest-server.ts';
  const restProbes = PROBES.filter((p) => p.file === REST_SERVER && p.key({} as RegExpExecArray).includes(TRANSPORT_WIRED_MARKER));
  const MECHANICS = restProbes.find((p) => p.key({} as RegExpExecArray).includes(':transport('))!;
  const ROUTES = restProbes.find((p) => p.key({} as RegExpExecArray).includes(':route('))!;

  // The pattern as it shipped before #9084 — a route literal containing
  // `/realtime`, and nothing else. Restated here (not imported) because it is
  // the DEFECT being pinned, not a thing this file should keep using.
  const INCUMBENT = /['"`][^'"`]*\/realtime[^'"`]*['"`]/g;

  const hits = (re: RegExp, text: string): string[] => {
    re.lastIndex = 0;
    const out: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) out.push(m[0]);
    return out;
  };
  const fires = (text: string): boolean =>
    hits(MECHANICS.re, text).length > 0 || hits(ROUTES.re, text).length > 0;

  // The two transports the protocol page documents as planned, plus the
  // neighbouring spellings a router realistically takes, plus the mechanical
  // acts a transport cannot avoid performing.
  const DOCUMENTED = {
    'WebSocket route (/ws)': "this.routeManager.register({ method: 'GET', path: `${basePath}/ws`, handler: h });",
    'SSE route (/api/v1/stream)': "this.routeManager.register({ method: 'GET', path: `${basePath}/stream`, handler: h });",
  };
  const NEIGHBOURING = {
    'plural /streams': 'path: `${basePath}/streams`,',
    '/sse': 'path: `${basePath}/sse`,',
    '/websocket': 'path: `${basePath}/websocket`,',
    "single-quoted '/ws'": "app.get('/ws', handler);",
    'the incumbent /realtime, still covered': 'path: `${basePath}/realtime/events`,',
  };
  const MECHANICAL = {
    'SSE content-type write': "res.header('Content-Type', 'text/event-stream');",
    'WS handshake': 'this.realtime.handleUpgrade(req, socket, head);',
    'ws server': 'const wss = new WebSocketServer({ noServer: true });',
    'hono upgradeWebSocket': "app.get('/live', upgradeWebSocket(() => ({})));",
    'Workers WebSocketPair': 'const pair = new WebSocketPair();',
    'hono streamSSE helper': 'return streamSSE(c, async (stream) => {});',
    'raw handshake header': "res.setHeader('Sec-WebSocket-Accept', accept);",
    'client-side constructor': 'const es = new EventSource(url);',
  };

  it('reads ZERO on the real rest-server.ts today (the pre-wiring baseline)', () => {
    const src = readFileSync(join(REPO_ROOT, REST_SERVER), 'utf8');
    expect(hits(MECHANICS.re, src)).toEqual([]);
    expect(hits(ROUTES.re, src)).toEqual([]);
    // [#23050 slice 3] …and on every file `RestServer`'s registrars live in:
    // 0 over the list. The control is that both probes really READ the list — their
    // text is every file on it, in order — so the zero is not a list ignored.
    // [#23050 slice 4] Length 4 → 5 (`sharing-routes.ts`), still 0 over it.
    // [#23050 slice 5] Length 5 → 6 (`analytics-routes.ts`), still 0 over it.
    // [#23050 slice 6] Length 6 → 7 (`security-routes.ts`), still 0 over it.
    // [#23050 slice 7] Length 7 → 8 (`discovery-routes.ts`), still 0 over it.
    // [#23050 slice 8] Length 8 → 9 (`email-routes.ts`), still 0 over it.
    // [#23050 slice 9] Length 9 → 10 (`search-routes.ts`), still 0 over it.
    // [#23050 slice 10] Length 10 → 11 (`ui-routes.ts`), still 0 over it.
    // [#23050 slice 11] Length 11 → 12 (`form-routes.ts`), still 0 over it.
    // [#23050 slice 12] Length 12 → 13 (`crud-routes.ts`), still 0 over it.
    // [#23050 slice 13a] Length 13 → 14 (`meta-collection-routes.ts`), still 0 over it.
    // [#23050 slice 13b] Length 14 → 15 (`meta-item-read-routes.ts`), still 0 over it.
    // [#23050 slice 13c] Length 15 → 16 (`meta-item-write-routes.ts`), still 0 over it.
    // [#23050 slice 13d] Length 16 → 17 (`meta-item-history-routes.ts`), still 0 over it.
    // [#23050 slice 13e] Length 17 → 18 (`meta-object-state-routes.ts`), still 0 over it.
    // [#26524] The length pin is gone: the list is the authority, and a module
    // added to it is read by both probes with no edit here.
    expect(REST_SERVER_REGISTRAR_PATHS[0]).toBe(REST_SERVER);
    const listed = REST_SERVER_REGISTRAR_PATHS.map((file) => readFileSync(join(REPO_ROOT, file), 'utf8'));
    for (const probe of [MECHANICS, ROUTES]) {
      expect(probe.alsoReads).toEqual(REST_SERVER_REGISTRAR_PATHS.slice(1));
      expect(probeSource(probe)).toBe(listed.join('\n'));
    }
    expect(listed.reduce((n, text) => n + hits(MECHANICS.re, text).length + hits(ROUTES.re, text).length, 0)).toBe(0);
    // …and the surface walk agrees: no rest-server tripwire key is minted.
    const discovered = [...discoverAnonymousDenySurfaces()].filter((k) =>
      k.startsWith('realtime:rest-server.ts:'),
    );
    expect(discovered).toEqual([]);
  });

  it('CONTROL — that zero is meaningful: every documented transport fires', () => {
    // Without this case the zero above is unfalsifiable. A pattern matching
    // nothing at all would satisfy it just as well.
    for (const [label, line] of Object.entries({ ...DOCUMENTED, ...NEIGHBOURING, ...MECHANICAL })) {
      expect(fires(line), `${label} must mint a tripwire key: ${line}`).toBe(true);
    }
  });

  it('the DEFECT is pinned: the incumbent /realtime-only pattern is blind to both documented transports', () => {
    // This is the card's finding, kept executable. If someone narrows the
    // probes back toward a single path spelling, this case is what says so.
    for (const [label, line] of Object.entries(DOCUMENTED)) {
      expect(hits(INCUMBENT, line), `incumbent was blind to ${label}`).toEqual([]);
      expect(fires(line), `widened probe must catch ${label}`).toBe(true);
    }
    // The only documented path it did match is the debug/event-log endpoint,
    // which carries no subscription fan-out — and that coverage is retained.
    const debugEndpoint = 'path: `${basePath}/realtime/events`,';
    expect(hits(INCUMBENT, debugEndpoint).length).toBe(1);
    expect(fires(debugEndpoint)).toBe(true);
  });

  it('the two arms are COMPLEMENTARY, not alternatives (why both are kept)', () => {
    // Measured, not assumed: on this sample neither arm catches a single
    // spelling the other does. Dropping either one re-opens a blind spot.
    for (const line of Object.values({ ...DOCUMENTED, ...NEIGHBOURING })) {
      expect(hits(ROUTES.re, line).length).toBeGreaterThan(0);
      expect(hits(MECHANICS.re, line)).toEqual([]);
    }
    for (const line of Object.values(MECHANICAL)) {
      expect(hits(MECHANICS.re, line).length).toBeGreaterThan(0);
      expect(hits(ROUTES.re, line)).toEqual([]);
    }
  });

  it('does not fire on the unrelated response-streaming code already in the file', () => {
    // rest-server.ts carries ~31 occurrences of the substring "stream" (xlsx
    // export piping, chunked responses). A tripwire that reddened CI on those
    // would be pressure to weaken it back, so the boundaries are pinned.
    for (const line of [
      "const { PassThrough } = await import('node:stream');",
      "res.header('Content-Type', 'text/csv; charset=utf-8');",
      'new ExcelJS.stream.xlsx.WorkbookWriter({ stream: passthrough });',
      'path: `${basePath}/workspaces`,',
      'path: `${basePath}/streaming-imports`,',
      '// on this route the streaming CHUNK size, not the page number',
      'path: `${basePath}/data/:object`,',
    ]) {
      expect(fires(line), `must not fire on: ${line}`).toBe(false);
    }
  });

  it('a wired transport still lands as an UNCLASSIFIED surface under the #9083 rule', () => {
    // The widening has to reach the OUTCOME, not just mint a string: both new
    // keys must still be refused admission by the composed gate.
    for (const surface of ['realtime:rest-server.ts:transport', 'realtime:rest-server.ts:route']) {
      const wired = tripwireKey(surface);
      const problems = checkAuthzLedger(AUTHZ_CONFORMANCE, {
        proofRoot: HERE,
        highRisk: HIGH_RISK,
        discover: () => new Set([...discoverAnonymousDenySurfaces(), wired]),
        attribution: ATTRIBUTION,
      });
      expect(
        problems.some((p) => p.includes('UNCLASSIFIED surface') && p.includes(wired)),
        problems.join('\n'),
      ).toBe(true);
    }
  });
});

// ── #7976 — the row ↔ proof ATTRIBUTION bites ─────────────────────────────
// Existence was the whole `proof` contract before this: a row could cite a file
// that exercises a neighbouring primitive and stay green forever. These cases
// drive `checkLedger` with controlled inputs (deep-cloned matrix) so they are
// deterministic and need no source edits — the same shape as the #2567 block
// above. If they ever pass vacuously, the attribution gate is asleep and the
// ledger is back to vouching for citations nobody checked.
describe('#7976 — row ↔ proof attribution is mutual', () => {
  const clone = (): AuthzPrimitive[] => JSON.parse(JSON.stringify(AUTHZ_CONFORMANCE));
  const opts = () => ({ proofRoot: HERE, highRisk: HIGH_RISK, attribution: ATTRIBUTION });

  it('every row that cites a proof is CLAIMED by it (baseline lock)', () => {
    // Baseline sanity: the walk has real work to do — this must never become a
    // vacuous pass because the rows stopped carrying proofs.
    const cited = AUTHZ_CONFORMANCE.filter((r) => r.proof);
    expect(cited.length, 'the matrix must still cite proofs').toBeGreaterThanOrEqual(20);
    expect(checkAuthzLedger(AUTHZ_CONFORMANCE, opts())).toEqual([]);
  });

  it('a row re-pointed at a proof that does NOT claim it fails, NAMING the row', () => {
    // The exact defect #7976 filed: `flow-runas.dogfood.test.ts` exists, so the
    // pre-#7976 existence check was perfectly happy with this citation.
    const m = clone();
    m.find((r) => r.id === 'rls-read')!.proof = 'flow-runas.dogfood.test.ts';
    const problems = checkAuthzLedger(m, opts());
    expect(problems.some((p) => p.startsWith('rls-read:') && /does not claim this row/.test(p))).toBe(true);
  });

  it('a shared proof file must claim BOTH rows — dropping one is not covered by the other', () => {
    // `rls-fixture.dogfood.test.ts` proves `rls-read` AND `rls-by-id-write`
    // (PR #7975). Borrowing the sibling's credibility is the thing that must fail.
    const m = clone();
    m.find((r) => r.id === 'rls-by-id-write')!.proof = 'controlled-by-parent.dogfood.test.ts';
    const problems = checkAuthzLedger(m, opts());
    expect(problems.some((p) => p.startsWith('rls-by-id-write:') && /does not claim this row/.test(p))).toBe(true);
  });

  it('a claim naming a row the ledger does not have is an ORPHAN', () => {
    const m = clone().filter((r) => r.id !== 'flow-run-as');
    const problems = checkAuthzLedger(m, opts());
    expect(
      problems.some((p) => p.includes('flow-runas.dogfood.test.ts') && /orphaned claim/.test(p)),
    ).toBe(true);
  });

  it('a claim the row does not reciprocate fails (attribution is not one-way)', () => {
    // The row still exists and its proof still exists — only the pairing broke.
    const m = clone();
    m.find((r) => r.id === 'flow-run-as')!.proof = undefined;
    const problems = checkAuthzLedger(m, opts());
    expect(problems.some((p) => /attribution is not mutual/.test(p) && p.includes('flow-run-as'))).toBe(true);
  });

  it('scanning is what catches a claim no row cites at all', () => {
    // Without `scan`, a file nothing cites is never read — so a renamed row
    // leaves its stale claim behind, silently. With it, the same edit is loud.
    const m = clone();
    m.find((r) => r.id === 'owd-private')!.proof = undefined;
    const unscanned = checkAuthzLedger(m, { proofRoot: HERE, attribution: { marker: ATTRIBUTION_MARKER } });
    expect(unscanned.some((p) => p.includes('showcase-private-owd.dogfood.test.ts'))).toBe(false);
    const scanned = checkAuthzLedger(m, opts());
    expect(
      scanned.some((p) => p.includes('showcase-private-owd.dogfood.test.ts') && /not mutual/.test(p)),
    ).toBe(true);
  });
});

// ── #17111 — the docblock's ledger figures are DERIVED, not hand-typed ──────
//
// The matrix docblock states the size of BOTH route ledgers in the present
// tense. It read "94 rows / 19 families" for the nine days after #14503 took
// three REST package read/delete rows out of the ledger, and it was UNDATED —
// so nothing in the sentence told a reader it described a past state, and
// nothing in CI could tell either. It was the sixth hand-typed count to go
// stale in one triage round, which is why the deliverable here is the
// derivation and not the corrected constant.
//
// ⛔ This pin reads the PROSE, deliberately — not an exported constant. The
// defect is a sentence that went false; lifting the number out of the sentence
// into a symbol would leave the sentence free to rot again while the symbol
// stayed green, which is the same trade that produced the card.
//
// ⚠️ It folds the `//` continuations before matching, and that fold is
// load-bearing rather than tidying: every figure in that docblock WRAPS
// mid-phrase, so a line-at-a-time literal search for the row/family phrase
// reads ZERO against the very file that carries it. The control leg below
// pins that failure, because a zero from an instrument that cannot see the
// shape is not a reading of absence.
//
// ⛔ ONLY THE GROUP COUNT IS STATED AND PINNED (ruling 6433001130 on #26410).
// The docblock used to state each ledger's ROW count too, and this pin held it:
// every route added inside an existing family or domain then had to edit the
// matrix docblock or red `main`, though the claim the docblock makes is at
// family / domain granularity and a new row changes nothing it says. A new
// family or domain still moves the stated figure here, alongside the
// `discover()` classification it needs anyway.

const MATRIX_FILE = 'authz-conformance.matrix.ts';

/** One figure the matrix docblock states, and how its ledger spells a row. */
interface DocblockLedgerClaim {
  /** Repo-relative ledger path, exactly as the docblock backticks it. */
  file: string;
  /** The exported table inside it — the read is SCOPED, never the whole file. */
  within: string;
  /** The noun the docblock groups by. */
  groupNoun: 'families' | 'domains';
  /** The grouping field — one occurrence per row, counted DISTINCT. */
  groupRe: RegExp;
}

const DOCBLOCK_LEDGER_CLAIMS: readonly DocblockLedgerClaim[] = [
  {
    file: 'packages/rest/src/rest-route-ledger.ts',
    within: 'REST_ROUTE_LEDGER',
    groupNoun: 'families',
    groupRe: /family: '([^']+)'/g,
  },
  {
    file: 'packages/runtime/src/route-ledger.ts',
    within: 'ROUTE_LEDGER',
    groupNoun: 'domains',
    groupRe: /domain: '([^']+)'/g,
  },
];

/** Both ledgers open every row with `route:`, so counting it counts rows. */
const LEDGER_ROW_RE = /route: '([^']+)'/g;

function allMatches(body: string, re: RegExp): string[] {
  re.lastIndex = 0; // Fresh lastIndex per read (module-level, `g`-flagged).
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) out.push(m[1]!);
  return out;
}

/**
 * What one ledger table holds TODAY.
 *
 * `groupOccurrences` is returned alongside `rows` on purpose: both fields are
 * one-per-row, so the two counts disagreeing means the scope has swallowed
 * something that is not a row (a doc-comment spelling `route:`, a type
 * declaration) and NEITHER number is trustworthy. The check refuses that
 * instead of reporting the plausible one.
 */
function measureLedgerTable(claim: DocblockLedgerClaim): {
  rows: number;
  groups: number;
  groupOccurrences: number;
} {
  const body = scopedSource(readFileSync(join(REPO_ROOT, claim.file), 'utf8'), claim.within);
  const groupValues = allMatches(body, claim.groupRe);
  return {
    rows: allMatches(body, LEDGER_ROW_RE).length,
    groups: new Set(groupValues).size,
    groupOccurrences: groupValues.length,
  };
}

/** `//` continuations folded away, so a phrase split across two comment lines reads as one. */
function flattenLineComments(src: string): string {
  return src.replace(/\n[ \t]*\/\/ ?/g, ' ').replace(/[ \t]+/g, ' ');
}

/**
 * Every figure the (already-folded) docblock states for one ledger.
 *
 * Anchored on the backticked ledger PATH immediately followed by the
 * parenthesised group count — not on the bare numbers, which also appear in the dated
 * drift note one paragraph down and must not be pinned as present-tense
 * claims. Every match is returned so the caller can refuse a SECOND copy: an
 * unpinned duplicate is exactly how a third carrier of a stale figure appears.
 */
function claimedFigures(flat: string, claim: DocblockLedgerClaim): { groups: number }[] {
  const path = claim.file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('`' + path + '` \\((\\d+) ' + claim.groupNoun + '\\)', 'g');
  return allMatches(flat, re).map((n) => ({ groups: Number(n) }));
}

/** Disagreements between the docblock's stated figures and the ledgers, on folded text. */
function checkFoldedDocblockFigures(flat: string): string[] {
  const problems: string[] = [];
  for (const claim of DOCBLOCK_LEDGER_CLAIMS) {
    const claimed = claimedFigures(flat, claim);
    if (claimed.length === 0) {
      problems.push(
        `${claim.file}: the docblock states no (N ${claim.groupNoun}) figure for it — the pin has lost its subject`,
      );
      continue;
    }
    if (claimed.length > 1) {
      problems.push(
        `${claim.file}: ${claimed.length} present-tense figures state its size; exactly ONE pinned copy is allowed`,
      );
    }
    const actual = measureLedgerTable(claim);
    if (actual.rows !== actual.groupOccurrences) {
      problems.push(
        `${claim.file}: the scoped table yields ${actual.rows} \`route:\` but ${actual.groupOccurrences} \`${claim.groupNoun.slice(0, -3)}\`-field occurrences — the scope is reading non-rows, so neither count is a reading`,
      );
      continue;
    }
    for (const c of claimed) {
      if (c.groups !== actual.groups) {
        problems.push(
          `${claim.file}: docblock says ${c.groups} ${claim.groupNoun}, the table holds ${actual.groups}`,
        );
      }
    }
  }
  return problems;
}

/** Disagreements, from the raw file text. */
function checkDocblockFigures(text: string): string[] {
  return checkFoldedDocblockFigures(flattenLineComments(text));
}

describe("#17111 — the matrix docblock's ledger figures are pinned to the ledgers", () => {
  const matrixText = (): string => readFileSync(join(HERE, MATRIX_FILE), 'utf8');
  const REST = DOCBLOCK_LEDGER_CLAIMS[0]!;

  it('CONTROL — both ledger tables are readable and non-trivial (the counts below are readings)', () => {
    // Without this, every assertion here would be satisfied just as well by
    // two claims pointed at files that no longer carry the table.
    for (const claim of DOCBLOCK_LEDGER_CLAIMS) {
      const { rows, groups, groupOccurrences } = measureLedgerTable(claim);
      expect(rows, `${claim.file} rows`).toBeGreaterThan(10);
      expect(groups, `${claim.file} ${claim.groupNoun}`).toBeGreaterThan(1);
      // One grouping field per row, so these must agree exactly.
      expect(groupOccurrences, `${claim.file} group-field occurrences`).toBe(rows);
      expect(groups).toBeLessThanOrEqual(rows);
    }
    // …and the scope is what makes those readings OF the table: a renamed
    // export reads EMPTY rather than falling back to the whole file.
    const src = readFileSync(join(REPO_ROOT, REST.file), 'utf8');
    expect(scopedSource(src, 'NO_SUCH_EXPORT')).toBe('');
    expect(scopedSource(src, REST.within).length).toBeGreaterThan(0);
  });

  it('CONTROL — the figures WRAP, so folding is the instrument, not decoration', () => {
    // The card's own instrument failure, pinned: read line-at-a-time, the
    // claim is not in the file at all. Any future reader reaching for
    // `git grep -F` on these phrases gets a zero that means nothing.
    const raw = matrixText();
    for (const claim of DOCBLOCK_LEDGER_CLAIMS) {
      expect(claimedFigures(raw, claim), `${claim.file} unfolded`).toEqual([]);
      expect(claimedFigures(flattenLineComments(raw), claim).length, `${claim.file} folded`).toBe(1);
    }
  });

  it('every figure the docblock states equals what its ledger holds TODAY', () => {
    expect(checkDocblockFigures(matrixText())).toEqual([]);
  });

  it('a stale GROUP count is RED — the #20102 drift (a family leaving), replayed', () => {
    // Doctored from the MEASURED value, so this case hand-types no count of
    // its own — the thing the card was filed about.
    const { groups } = measureLedgerTable(REST);
    const flat = flattenLineComments(matrixText());
    const doctored = flat.replace(`\`${REST.file}\` (${groups} families)`, `\`${REST.file}\` (${groups + 1} families)`);
    expect(doctored, 'the doctoring must land, or this case proves nothing').not.toBe(flat);
    expect(
      checkFoldedDocblockFigures(doctored).some((p) =>
        p.includes(`docblock says ${groups + 1} families, the table holds ${groups}`),
      ),
    ).toBe(true);
  });

  it('DELETING the figure is RED — the pin cannot be silenced by dropping its subject', () => {
    // Otherwise the cheapest way to green this gate would be to remove the
    // sentence, which is the claim, not the defect.
    const { groups } = measureLedgerTable(REST);
    const flat = flattenLineComments(matrixText());
    const doctored = flat.replace(`\`${REST.file}\` (${groups} families)`, `\`${REST.file}\``);
    expect(doctored).not.toBe(flat);
    expect(
      checkFoldedDocblockFigures(doctored).some((p) => p.includes('the pin has lost its subject')),
    ).toBe(true);
  });

  it('a SECOND present-tense copy of a figure is RED — a new carrier cannot arrive unpinned', () => {
    const { groups } = measureLedgerTable(REST);
    const one = `\`${REST.file}\` (${groups} families)`;
    const flat = flattenLineComments(matrixText());
    const doctored = flat.replace(one, `${one} and again ${one}`);
    expect(doctored).not.toBe(flat);
    expect(
      checkFoldedDocblockFigures(doctored).some((p) => /present-tense figures state its size/.test(p)),
    ).toBe(true);
  });

  it('the anchor is the PATH, so the dated drift note is NOT pinned as a present-tense claim', () => {
    // The docblock records "94 rows → 91" as the #14503 transition. That is a
    // dated attribution, not a claim about today, and a pin keyed on bare
    // numbers would have to treat it as one.
    const flat = flattenLineComments(matrixText());
    expect(flat).toContain('#14503');
    expect(claimedFigures(flat, REST).length).toBe(1);
    expect(checkFoldedDocblockFigures(flat)).toEqual([]);
  });
});
