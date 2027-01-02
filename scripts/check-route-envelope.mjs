#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Response-envelope guard for the REST route modules (#3843).
 *
 * ## What it guards
 *
 * `BaseResponseSchema` (`packages/spec/src/api/contract.zod.ts`) declares ONE
 * envelope for every REST body the platform emits:
 *
 *     { success: true,  data }
 *     { success: false, error: { code, message } }
 *
 * The route *ledgers* (#3563 → #3656) audit which routes exist and whether the
 * SDK can address them — never what comes back. That is how six route modules
 * carried green `sdk` rows while emitting something else, including an `error`
 * that was a bare string, so `body.error.message` read `undefined`
 * (#3636 → #3675 → #3689 → #3843).
 *
 * ## Two surfaces
 *
 * The platform answers REST from two kinds of file, and this audits both:
 *
 *   1. **Route modules** (`*-routes.ts`) — write to a response object. Since
 *      #3973 every one of them writes through ONE shared pair — `sendOk` /
 *      `sendError` in `@objectstack/types` — so a converted module calls
 *      `res.json` zero times itself. Counted below in `MODULES`; the shared
 *      pair is pinned separately in `SHARED_BUILDER`.
 *   2. **Dispatcher domains** (`runtime/src/domains/*.ts`) — RETURN
 *      `{ status, body }` for a central sender, so they never call `res.json`
 *      and the first scan cannot see them. Counted in `DISPATCHER_DOMAINS`.
 *
 * Surface 2 was added after that blind spot cost something real: `/share-links`
 * emitted its payload under both `data` and a legacy `link` / `links` for as
 * long as nothing looked, and it was found by hand while sweeping consumers for
 * #3983 rather than by any guard (#4038).
 *
 * ## Why a whole-repo scan rather than a per-module test
 *
 * The load-bearing check is structural, not per-route: it COUNTS the sites where
 * a response gets built. A module that routes every body through the shared
 * `sendOk` / `sendError` builds none itself, so that count is fixed at ZERO and
 * does not grow with the route list — a *new* route that hand-rolls a body moves
 * it off zero and fails here, which is the one thing a driven-body test can never
 * cover (it can only drive the routes that existed the day it was written). The
 * domain table applies the same idea from the other end: a domain that answers
 * only through the `deps.*` helpers hand-builds zero responses, so any hand-built
 * one has to be classified.
 *
 * Until #3973 each module carried its own copy of the pair and so declared a
 * fixed `2 / 1 / 1`. That proved the seven copies agreed — it could not stop an
 * eighth module from copying the pair again, which is what moving them onto one
 * writer does. So what the count asserts per module is now strictly
 * stronger: not "your two builders are the enveloped ones" but "you have no
 * builders". The two write sites that remain in the whole surface are the shared
 * pair itself, pinned by `SHARED_BUILDER` below.
 *
 * #3675 / #3689 shipped this as a regex block copied into each converted
 * package. Three copies was the signal it wanted lifting (#3843 option 3), and
 * lifting it to a repo-wide scan buys the thing per-package copies structurally
 * cannot: **a module nobody thought to convert still gets audited.** Two modules
 * in the table below were found exactly that way, neither of them in #3843's
 * hand-written survey — `share-link-routes.ts` (ratcheted on discovery, converted
 * by #3983) and `hmr-routes.ts` (exempt). The first turned out to be the one where
 * the drift had actually broken SDK methods, which is the case for scanning rather
 * than surveying.
 *
 * A module discovered by the scan but absent from the table is an ERROR, not a
 * default: silently applying `0 / 0 / 0` to an unknown module would let a new
 * one pass by coincidence.
 *
 * ## Two ways to be held: full counts, or dialect facts only
 *
 * `responses` counts WRITE SITES, and that only works where the honest
 * declaration is zero: a module routing every body through the shared pair has
 * no write sites to gain or lose, so the number cannot move under an edit that
 * is not the drift being guarded.
 *
 * `packages/rest/src/rest-server.ts` is the one file where that is false, and
 * that is why it sat outside `discover()` until #7295. It is by a wide margin
 * the largest response-emitting file in the repo (#5949) — 208 write sites,
 * changing several times a day — so pinning `responses` there would go red for
 * every route added or removed, and the pressure would be to raise the ratchet
 * rather than fix anything. That is #7295's option 2, and the maintainer ruling
 * of 2026-08-10 rejected it for exactly that reason.
 *
 * What it takes instead is `dialectOnly`: the file IS audited, but only for the
 * two non-conforming error DIALECTS it emits — never for how many bodies it
 * builds.
 *
 *     { error: 'some message' }         → stringError  (the pre-#3675 dialect)
 *     { error: someMessage, code }      → siblingCode  (the second one, #7035)
 *
 * Both are the same failure one key apart: the declared envelope nests the code
 * and the message INSIDE `error`, so a consumer reading `body.error.message`
 * (#3843) or `body.error.code` reads `undefined`. And both counts move only when
 * an error SHAPE is added or removed, which is the thing being guarded — so an
 * ordinary edit to this file cannot move them, and the gate stays quiet until it
 * has something to say.
 *
 * The baselines below were measured on the file, not chosen, and the rule is
 * one-directional: they only ever tick DOWN. A higher count is a new
 * non-conforming body — fix the body. A lower one is progress, and banking it by
 * lowering the declared number is what stops ground already won from being given
 * back.
 *
 * Leaving `responses` unasserted is a deliberately narrower guarantee, not an
 * oversight, and `dialectOnly` refuses to be declared beside it. This file is
 * NOT held to "you build no bodies" — only to "you add no new dialects". The
 * `exempt` state would have said less (nothing asserted at all); a full ratchet
 * would have claimed more than a hot write-site count can honestly carry.
 * Converting the file onto the shared pair (#7035 option 1) is the end state
 * that retires this entry into an ordinary `0 / 0 / 0`.
 *
 * ## Why AST, not regex
 *
 * The three copied blocks stripped comments with two `String.replace` calls and
 * then counted `.json(` textually. That is wrong twice over:
 *
 *   1. the line-comment regex also ate `//` inside string literals, truncating
 *      the rest of that line — response writes included. A guard that
 *      under-counts passes while drift ships.
 *   2. `.json(` does not mean "write a response". `hmr-routes.ts` calls
 *      `c.req.json()` twice to READ a request body; a textual count reports it
 *      as two unenveloped responses.
 *
 * Parsing with the TypeScript AST makes both disappear: comments and literals
 * are not tokens, and the request/response distinction is a property of the
 * callee. No stripping pass is needed at all.
 *
 * ## Usage
 *
 *     node scripts/check-route-envelope.mjs              # audit (CI)
 *     node scripts/check-route-envelope.mjs --self-test  # verify the checker
 *
 * The nine sibling `check:*` scripts carry no self-test. This one does, because
 * the two bugs above were found by hand AFTER the regex version had shipped and
 * been reviewed — a guard nobody tests is a guard that silently stops guarding.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireDefaultExport } from './import-prerequisite.mjs';
const ts = await requireDefaultExport('typescript', () => import('typescript'), import.meta.url);
import { parseSourceFile } from './ts-parse.mjs';
import { isEntrypoint } from './invoked-as.mjs';

// ── The self-test's own battery roster and floor (#13489) ──────────────────
//
// `failures.length === 0` used to be this self-test's ONLY success condition, so
// "every case held" and "the cases never ran" printed the same line. Closed the
// way PR #13487 validated on check-doc-authoring: what is pinned is the
// registered NAMES, not a number. Every section opens with `battery('<name>')`,
// every assertion is attributed to the battery most recently opened, and the
// floor requires the OPENED set to equal the DECLARED set with each battery at
// or above its own count.
//
// ⛔ A pinned TOTAL is not the repair: a battery dropping from 9 cases to 3
// keeps a total "right" the moment a sibling grows.
//
// The counts are a FLOOR, not an equality — adding cases is ordinary work and
// must not red. A battery BELOW its floor means cases stopped running; the
// remedy is to find what stopped registering.
const SELF_TEST_BATTERIES = Object.freeze({
  '(1) A `//` inside a string truncated the rest of the line for the regex': 4,
  '(2) `c.req.json()` READS a request. The regex version counted it as two': 3,
  'The sibling-`code` dialect (#7035, counted since #7295)': 11,
  'Dispatcher domains': 5,
  'Dispatcher shared files (#31923)': 5,
  'Plugin-mounted Hono routes (#9267)': 13,
  'Surface 4 (#9813): the same grammar under express receivers': 4,
  'The #9389 ruling: an exemption is a CLOSED list': 1,
  '(1) A NEW FILE carrying one. Undeclared is an ERROR, never a default — the': 1,
  '(2) …and the same body added INSIDE a file that is already ruled exempt.': 2,
  '(3) At exactly the ruled count it is green — the exemption does its job.': 1,
  '(4) BELOW the count is red too. An enumeration that over-counts describes a': 1,
  '(5) Tracked drift and a ruled boundary are exclusive claims about one': 1,
  '(6) An exemption with nothing to exempt is the file-level waiver again,': 1,
  '(7) NEGATIVE: the ordinary tracked-drift path is untouched by all of the': 1,
  'The vendor-wire state (maintainer ruling 2026-08-21, #10554)': 1,
  '(1) Accepted at the pinned count, with the conforming three-part note.': 1,
  '(2) REJECTED without a note — the ruling makes the note mandatory.': 1,
  '(3) REJECTED with a note that does not name all three parties — free prose': 1,
  '(4) REJECTED beside `ratchet` — a conversion that can never happen is not': 1,
  '(5) REJECTED beside `exempt` — one body sits on exactly ONE ruled boundary': 1,
  '(6) WIDENING carries the authority marker (#8435): a second vendor-shaped': 2,
  '(7) BELOW the count is red in the shrink direction, and shrinking needs': 1,
  '(8) A vendor-wire declaration over NOTHING is the standing-waiver shape,': 1,
  '(9) NEGATIVE: the #9389 exempt diagnostics are untouched by the new state —': 1,
  'The read/write discriminator (#9937) — BOTH directions': 8,
  'The walk (#9937): reproduce before believing': 8,
  'The declared-vs-discovered correspondence (#11920)': 12,
});

// DELETING an entry silences that battery's floor exactly as effectively as
// zeroing it, so the roster's own size is pinned too.
const SELF_TEST_BATTERY_FLOOR = 27;

// The key an assertion is filed under when no battery is open. It is not a
// declared battery, so it reds by the same set difference rather than silently
// inflating whichever battery happened to run last.
const UNATTRIBUTED_BATTERY = '(no battery open)';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');

// dispatch-gates: wide-population -- discover() and discoverResponseWriters() (the two walks behind MODULES and the Hono/Express surfaces) both root at join(ROOT, 'packages') and admit every non-test .ts file there before an AST pass decides which of them write a response -- a file-KIND filter, not a filename one, so no glob spells the population short of the whole subtree. Measured fresh on this tree: 2403 of 6491 tracked packages/ files are non-test .ts source (37.0%), corroborating the independent fs-trace in scripts/pm/bare-root-worklist.mjs's CENSUS_REFUSE_WIDE ("check:route-envelope packages", 2181/5837 = 37.4% at 2aa8456cf, verdict REFUSE-WIDE) -- the same width trade that table already recorded for this gate, now acted on here (#16828). The MODULES table's own keys stay as exact-file hints below, so a card touching an ALREADY-declared module still MATCHES precisely; this marker only stops a file the walk discovers but MODULES does not yet list -- the #16730 case -- from reading as Silent. packages/runtime/src/domains (DISPATCHER_DOMAIN_DIR) is a second, separately audited surface: discoverDomains() enumerates it exhaustively against DISPATCHER_DOMAINS below, independent of the response-writer population this marker is about.

/**
 * Every route module in the repo, with the envelope structure it is DECLARED to
 * have. A module the scan finds that is not listed here fails — see the header.
 *
 *   responses  — response write sites (`res.json(…)`); one per envelope builder
 *   ok / err   — literal `success: true` / `success: false` (one builder each)
 *   privateOk  — literal `ok: true|false` at the TOP of a response body, i.e. a
 *                sibling of where `success` belongs: a second word for it (#3689).
 *                Inside `data` the same literal is payload, not a flag (#3983).
 *   stringError— bodies whose `error` is a bare string (the pre-#3675 dialect)
 *   siblingCode— bodies with a top-level `code` NEXT TO `error` rather than
 *                inside it (the second dialect, #7035). Nested is conformant:
 *                `{ error: { code, message } }` is what the envelope declares.
 *   ratchet    — set ONLY for a module with outstanding drift. It pins the
 *                CURRENT numbers so nothing gets worse, and names the issue that
 *                will drive them to the conformant 2 / 1 / 1 / 0 / 0 / 0.
 *   exempt     — a REASON string for a module the envelope does not govern. The
 *                counts are then not asserted at all.
 *   dialectOnly— a REASON string for a module whose write-site count is too hot
 *                to pin (see the header). Only `stringError` and `siblingCode`
 *                are asserted, both tick DOWN only, and declaring any write-site
 *                key beside it is an error. Requires a `ratchet`.
 *
 * Four states, deliberately — conformant / ratcheted / dialect-only / exempt —
 * because that is the honest classification ADR-0049 requires: a module is
 * either held to the contract, tracked as failing it, held to the part of it a
 * stable number can carry, or declared outside it *with a reason*. There is no
 * fifth state where nobody looked.
 */
const MODULES = {
  // ── Conformant (#3675, #3689, #3843, #3983 — consolidated by #3973) ──────
  //
  // All zero: every body these seven emit is written by the shared pair, so
  // none of them builds a response itself. They each declared `2 / 1 / 1` while
  // they carried their own copy of that pair.
  'packages/services/service-storage/src/storage-routes.ts': { responses: 0, ok: 0, err: 0 },
  'packages/services/service-settings/src/settings-routes.ts': { responses: 0, ok: 0, err: 0 },
  'packages/services/service-datasource/src/admin-routes.ts': { responses: 0, ok: 0, err: 0 },
  'packages/rest/src/external-datasource-routes.ts': { responses: 0, ok: 0, err: 0 },
  'packages/rest/src/package-routes.ts': { responses: 0, ok: 0, err: 0 },
  // [#30205] The assigned-work count and hand-over: born on the shared pair.
  'packages/rest/src/user-work-routes.ts': { responses: 0, ok: 0, err: 0 },
  // #30237: the recycle-bin doors answer only through the shared writers.
  'packages/rest/src/recycle-bin-routes.ts': { responses: 0, ok: 0, err: 0 },
  // #35402: the Change Owner doors answer only through the shared writers (and
  // `handleRouteError`, the `/data` write door's own classification of a throw).
  'packages/rest/src/change-owner-routes.ts': { responses: 0, ok: 0, err: 0 },
  // #44086: the company doors, through the same writers.
  'packages/rest/src/move-company-routes.ts': { responses: 0, ok: 0, err: 0 },
  // #37770 (ADR-0162 D9): the record lock read's two doors answer only through
  // the shared writers and `handleRouteError`.
  'packages/rest/src/record-lock-routes.ts': { responses: 0, ok: 0, err: 0 },
  // #48394: the record history read, through the same writers.
  'packages/rest/src/record-history-routes.ts': { responses: 0, ok: 0, err: 0 },
  // #3636 put the right envelope on this module's three read routes but built it
  // inline in four places, so it carried a ratchet at 5 / 4 / 1 until those
  // collapsed behind a local `sendOk` — and then onto the shared one.
  'packages/services/service-i18n/src/i18n-service-plugin.ts': { responses: 0, ok: 0, err: 0 },
  // Converted by #3983, the last ratchet. This module was never emitting a
  // `success` flag at all, which broke `client.shareLinks.create()`/`.list()`
  // through `unwrapResponse`; it converged onto the shapes its dispatcher twin
  // (`runtime/src/domains/share-links.ts`) had always returned.
  'packages/plugins/plugin-sharing/src/share-link-routes.ts': { responses: 0, ok: 0, err: 0 },

  // [#15169] The host door. `mountStorageRoutes` composes `/api/v1/storage/*`
  // onto an HTTP surface the HOST owns, for a hosted kernel that registers no
  // `http-server` service. It matches the `*-routes.ts` convention and so is
  // discovered, but it answers nothing itself: it binds the three package-internal
  // seams and hands the surface to `registerStorageRoutes`, so every body on that
  // prefix is still written by `storage-routes.ts` above, through the shared pair.
  // Zero is therefore structural rather than measured-and-hoped: a write site
  // appearing here would mean the door started building bodies of its own, which is
  // exactly the review this number exists to force. Declared in the same PR that
  // created the module so the gap never exists.
  'packages/services/service-storage/src/mount-storage-routes.ts': { responses: 0, ok: 0, err: 0 },

  // The print door (`POST /api/v1/print/records`), mounted by `PrintServicePlugin`
  // straight on `IHttpServer`. Its success body is the PDF's bytes (`sendPdf`),
  // not an envelope, and every refusal and fault is written by the shared pair
  // (`sendError` / `sendServerFault`), so it builds no envelope itself.
  // Declared in the same PR that created the module.
  'packages/services/service-print/src/print-routes.ts': { responses: 0, ok: 0, err: 0 },

  // [#30208] The preference options door (`GET /api/v1/messaging/preference-options`),
  // mounted by `MessagingServicePlugin` straight on `IHttpServer`. Every body it
  // answers is written by the shared pair (`sendOk` / `sendError` /
  // `sendServerFault`), so it builds none itself.
  'packages/services/service-messaging/src/preference-options-routes.ts': { responses: 0, ok: 0, err: 0 },

  // [#32445] The in-app message door (`POST /api/v1/messaging/in-app-messages`),
  // mounted by `MessagingServicePlugin` beside the preference options door.
  // Every body it answers is written by the shared pair (`sendOk` /
  // `sendError` / `sendServerFault`), so it builds none itself. Declared in
  // the same PR that created the module.
  'packages/services/service-messaging/src/in-app-message-routes.ts': { responses: 0, ok: 0, err: 0 },

  // [#34728] The caller's own notification preferences door
  // (`GET /api/v1/messaging/me/preferences`), mounted by `MessagingServicePlugin`
  // beside the preference options door. Every body it answers is written by the
  // shared pair (`sendOk` / `sendError` / `sendServerFault`), so it builds none
  // itself. Declared in the same PR that created the module.
  'packages/services/service-messaging/src/my-preferences-routes.ts': { responses: 0, ok: 0, err: 0 },

  // [#34730] The Slack link doors (`/api/v1/messaging/me/slack-link` and its
  // proposal / confirm, `/api/v1/messaging/slack/account`,
  // `/api/v1/messaging/slack/links`), mounted by `MessagingServicePlugin`
  // beside the preference options door. Every body they answer is written by
  // the shared pair (`sendOk` / `sendError` / `sendServerFault`), so the module
  // builds none itself. Declared in the same PR that created the module.
  'packages/services/service-messaging/src/slack-link-routes.ts': { responses: 0, ok: 0, err: 0 },

  // [#39565] The notification template preview door
  // (`POST /api/v1/messaging/notification-templates/:id/preview`), mounted by
  // `MessagingServicePlugin` beside the preference options door. Every body it
  // answers is written by the shared pair (`sendOk` / `sendError` /
  // `sendServerFault`), so it builds none itself. Declared in the same PR that
  // created the module.
  'packages/services/service-messaging/src/notification-template-preview-routes.ts': { responses: 0, ok: 0, err: 0 },

  // [#30209] The shareable-objects door (`GET /api/v1/sharing/shareable-objects`),
  // mounted by `SharingServicePlugin` straight on `IHttpServer`. Every body it
  // answers is written by the shared pair (`sendOk` / `sendError` /
  // `sendServerFault`), so it builds none itself.
  'packages/plugins/plugin-sharing/src/shareable-objects-routes.ts': { responses: 0, ok: 0, err: 0 },

  // The unreact door (`DELETE /api/v1/comments/reactions/:id`), mounted by
  // `AuditPlugin` straight on `IHttpServer`. It supplies its part of the shared
  // own-row delete door below and answers nothing itself, so it builds no body.
  'packages/plugins/plugin-audit/src/comment-reaction-routes.ts': { responses: 0, ok: 0, err: 0 },

  // The comment doors (`PUT /api/v1/comments/:id/resolution`, the resolution
  // door, and `DELETE /api/v1/comments/:id`, the own-comment delete door),
  // mounted by `AuditPlugin` beside the unreact door. Every body they answer is
  // written by the shared pair (`sendOk` / `sendError` / `sendServerFault`) or
  // by the shared own-row delete door below, so the module builds none itself.
  // Declared in the same PR that created the module.
  'packages/plugins/plugin-audit/src/comment-routes.ts': { responses: 0, ok: 0, err: 0 },

  // The owner's delete door for a personal view (`DELETE /api/v1/personal-views/:id`),
  // mounted by `AuthPlugin` straight on `IHttpServer`. It supplies its part of the
  // shared own-row delete door below and answers nothing itself, so it builds no body.
  'packages/plugins/plugin-auth/src/personal-view-routes.ts': { responses: 0, ok: 0, err: 0 },
  // [#39920] The calendar feed doors: every JSON answer through sendOk / sendError;
  // the feed's own 200 is an iCal body, not an envelope.
  'packages/plugins/plugin-auth/src/calendar-feed-routes.ts': { responses: 0, ok: 0, err: 0 },
  // [#40893] The task and note delete doors, the personal-view door's shape: core's own-row delete door answers.
  'packages/plugins/plugin-auth/src/task-note-routes.ts': { responses: 0, ok: 0, err: 0 },

  // The uploader's removal door for an attachment (`DELETE /api/v1/attachments/:id`),
  // mounted by `StorageServicePlugin` straight on `IHttpServer`. It supplies its part
  // of the shared own-row delete door below and answers nothing itself, so it builds
  // no body.
  'packages/services/service-storage/src/attachment-removal-routes.ts': { responses: 0, ok: 0, err: 0 },
  // The attachment's version doors (list, restore), mounted by that registrar.
  // Every body through `sendOk` / `sendError` / `sendServerFault`; none of its own.
  'packages/services/service-storage/src/attachment-version-routes.ts': { responses: 0, ok: 0, err: 0 },

  // The shared own-row delete door every door above is served by
  // (`registerOwnRowDeleteRoute`). Every body it answers is written by the shared
  // pair (`sendOk` / `sendError` / `sendServerFault`), so it builds none itself.
  // Declared in the same PR that created the module.
  'packages/core/src/security/own-row-delete-routes.ts': { responses: 0, ok: 0, err: 0 },

  // ── Exempt ──────────────────────────────────────────────────────────────

  // A dev-only SSE endpoint (`GET|POST /api/v1/dev/metadata-events`) that closes
  // the "agent edits a source file → Studio preview refreshes" loop. Not on the
  // SDK surface and not a CRUD/metadata API, so `BaseResponseSchema` — the
  // contract for what `ObjectStackClient` unwraps — does not govern it.
  //
  // Recorded here rather than skipped, because it does emit a third shape the
  // scan should not silently pass over: it bypasses `.json()` entirely, writing
  // `new Response(JSON.stringify({ ok: true, … }))` / `{ ok: false, error: '…' }`
  // directly. If this endpoint is ever promoted to a product API, that is the
  // conversion, and deleting this entry is what surfaces it.
  'packages/metadata/src/routes/hmr-routes.ts': {
    exempt: 'dev-only SSE endpoint (/api/v1/dev/*), not on the SDK surface',
  },

  // ── Ratchet: real, tracked, NOT blessed ─────────────────────────────────
  //
  // The mechanism is how a drifting module gets recorded honestly instead of
  // being either fixed on the spot or quietly skipped. Declare current counts
  // plus a `ratchet` naming the issue.

  // Dialect-only (#7295, maintainer ruling of 2026-08-10 — option 3). The file
  // this gate was written about and never looked at: `discover()` collected
  // `*-routes.ts` plus one named exception, and the repo's largest
  // response-emitting file matched neither, so 208 hand-built write sites sat
  // outside the surface whose own header says "a module nobody thought to
  // convert still gets audited".
  //
  // `responses` is deliberately NOT declared — see the header. What is pinned
  // is the two dialects, measured on this file at branch point:
  //
  //   stringError 44 — the ~44 bodies #7035 / PR #7293 deliberately left when it
  //                    converged three `/meta` 501 sites.
  //   siblingCode 77 — invisible to every counter this gate had, which is the
  //                    half of #7035 that "add the file to the table" would have
  //                    passed in silence. Not a subset of the 44: most of these
  //                    carry a computed message (`String(err)`, `.replace(…)`),
  //                    so `stringError` cannot see them.
  //
  // Both only ever tick down. The end state is #7035 option 1 — route the file
  // through the shared sendOk/sendError — at which point this entry becomes
  // `{ responses: 0, ok: 0, err: 0 }` like every other module above.
  'packages/rest/src/rest-server.ts': {
    dialectOnly:
      'the repo\'s hottest response file (208 write sites, edited several times a day) — a `responses` ratchet would go red for edits that are not envelope drift',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    // 44 → 43 (#20102): the saved-report `/reports` family was retired whole,
    // and one of its arms spelled a literal string `error`. Deleted, not
    // converted — banked per the ratchet's own rule.
    //
    // 43 → 39 (#21180): the anonymous public-form lookup picker route
    // (`GET /forms/:slug/lookup/:field`) was retired whole by ruling E on
    // #21079 — its four `{ code, error }` answers (400 `INVALID_REQUEST`, 404
    // `FORM_NOT_FOUND`, 403 `LOOKUP_NOT_PUBLIC`, 500 `LOOKUP_TARGET_MISSING`)
    // left with the handler. Deleted, not converted; banked per the same rule.
    //
    // 39 → 26 (#23050 slice 1): NOT progress — a MOVE. The thirteen literal
    // string `error` bodies of `registerDataActionEndpoints`' handlers left this
    // file with that body for `data-action-routes.ts`, which declares them
    // below at the count they had here; the sum is unchanged (26 + 13 = 39).
    //
    // 26 → 18 (#23050 slice 2): NOT progress — the same MOVE. The eight literal
    // string `error` bodies of `registerBatchEndpoints`' handlers left this file
    // with that body for `batch-routes.ts`, declared below at the count they had
    // here; the sum is unchanged (18 + 13 + 8 = 39).
    //
    // 18 → 17 (#23050 slice 3): NOT progress — the same MOVE. The one literal
    // string `error` body of `registerApprovalsEndpoints`' handlers left this
    // file with that body for `approvals-routes.ts`, declared below at the count
    // it had here; the sum is unchanged (17 + 13 + 8 + 1 = 39).
    //
    // 17 → 17 (#23050 slice 4): the record-sharing and sharing-rule bodies left
    // this file for `sharing-routes.ts` carrying NO literal string `error` body
    // (every arm there computes its message), so this count does not move and
    // that module declares 0 below; the sum is unchanged (17 + 13 + 8 + 1 + 0 = 39).
    //
    // 17 → 17 (#23050 slice 5): the analytics dataset body left this file for
    // `analytics-routes.ts` carrying NO literal string `error` body (its one
    // `{ code, error }` arm sends the computed `outward`), so this count does
    // not move and that module declares 0 below; the sum is unchanged
    // (17 + 13 + 8 + 1 + 0 + 0 = 39).
    //
    // 17 → 17 (#23050 slice 6): the security-explain and suggested-binding
    // bodies left this file for `security-routes.ts` carrying NO literal string
    // `error` body (every arm there emits the nested `{ error: { code, message } }`
    // through its family's one emitter), so this count does not move and that
    // module declares 0 below; the sum is unchanged (17 + 13 + 8 + 1 + 0 + 0 + 0 = 39).
    //
    // 17 → 17 (#23050 slice 7): the discovery and OpenAPI bodies left this file
    // for `discovery-routes.ts` carrying NO literal string `error` body (the
    // discovery handler's one refusal path is the shared `handleRouteError`, and
    // the OpenAPI document's one hand-built refusal is the nested
    // `{ error: { code, message } }`), so this count does not move and that
    // module declares 0 below; the sum is unchanged
    // (17 + 13 + 8 + 1 + 0 + 0 + 0 + 0 = 39).
    //
    // 17 → 16 (#23050 slice 8): NOT progress — the same MOVE as slices 1–3.
    // The email send body's one literal string `error` body (the non-object
    // body's 400 `INVALID_REQUEST`, `'JSON body required'`) left this file with
    // that body for `email-routes.ts`, declared below at the count it had here;
    // the sum is unchanged (16 + 13 + 8 + 1 + 0 + 0 + 0 + 0 + 1 = 39).
    //
    // 16 → 16 (#23050 slice 9): the global search body left this file for
    // `search-routes.ts` carrying NO literal string `error` body (its one
    // hand-built refusal, the 501 `{ code, message }`, has no `error` key, and
    // its catch sends `mapDataError`'s computed body), so this count does not
    // move and that module declares 0 below; the sum is unchanged
    // (16 + 13 + 8 + 1 + 0 + 0 + 0 + 0 + 1 + 0 = 39).
    //
    // 16 → 15 (#23050 slice 10): NOT progress — the same MOVE as slices 1–3 and 8.
    // The UI view body's one literal string `error` body (its 501
    // `NOT_IMPLEMENTED`, `'UI View resolution not supported by protocol
    // implementation'`) left this file with that body for `ui-routes.ts`,
    // declared below at the count it had here; the sum is unchanged
    // (15 + 13 + 8 + 1 + 0 + 0 + 0 + 0 + 1 + 0 + 1 = 39).
    //
    // 15 → 11 (#23050 slice 11): NOT progress — the same MOVE as slices 1–3, 8
    // and 10. The public form doors' four literal string `error` bodies (each
    // door's 400 `INVALID_REQUEST`, `'slug is required'`, and each door's 404
    // `FORM_NOT_FOUND`) left this file with `registerFormEndpoints`' body for
    // `form-routes.ts`, declared below at the count they had here; the sum is
    // unchanged (11 + 13 + 8 + 1 + 0 + 0 + 0 + 0 + 1 + 0 + 1 + 4 = 39).
    //
    // 11 → 8 (#23050 slice 12): NOT progress — the same MOVE as slices 1–3, 8,
    // 10 and 11. The CRUD doors' three literal string `error` bodies (the 400
    // `VALIDATION_FAILED` answers of the create, QueryAST query and update
    // request gates: `'Invalid create request'`, `'Invalid query request'`,
    // `'Invalid update request'`) left this file with `registerCrudEndpoints`'
    // body for `crud-routes.ts`, declared below at the count they had here; the
    // sum is unchanged (8 + 13 + 8 + 1 + 0 + 0 + 0 + 0 + 1 + 0 + 1 + 4 + 3 = 39).
    //
    // 8 → 8 (#23050 slice 13a): the first three `/meta` groups of
    // `registerMetadataEndpointsInner` left this file for
    // `meta-collection-routes.ts` carrying NO literal string `error` body (their
    // refusals are nested `{ error: { code, message } }` bodies and their catches
    // go through `handleRouteError`), so this count does not move and that module
    // declares 0 below; the sum is unchanged
    // (8 + 13 + 8 + 1 + 0 + 0 + 0 + 0 + 1 + 0 + 1 + 4 + 3 + 0 = 39).
    //
    // 8 → 7 (#23050 slice 13b): NOT progress — the same MOVE as slices 1–3, 8 and
    // 10–12. The fourth `/meta` group, the per-item reads, left this file for
    // `meta-item-read-routes.ts` with its one literal string `error` body (the
    // `/layers` door's 501 `NOT_IMPLEMENTED`, `'Layered metadata view not
    // supported by protocol implementation'`), declared below at the count it had
    // here; the sum is unchanged
    // (7 + 13 + 8 + 1 + 0 + 0 + 0 + 0 + 1 + 0 + 1 + 4 + 3 + 0 + 1 = 39).
    //
    // 7 → 2 (#23050 slice 13d): NOT progress — the same MOVE as slices 1–3, 8, 10–12
    // and 13b. The sixth `/meta` group, the history family, left this file for
    // `meta-item-history-routes.ts` with its five literal string `error` bodies (the
    // 501 `NOT_IMPLEMENTED` of `/history`, `/publish`, `/rollback` and `/diff`, and
    // the rollback's 400 `INVALID_REQUEST` on a missing or invalid `toVersion`),
    // declared below at the count they had here. The two left here are class-head
    // sites; the sum is unchanged, `meta-item-write-routes.ts`' 0 included
    // (2 + 13 + 8 + 1 + 0 + 0 + 0 + 0 + 1 + 0 + 1 + 4 + 3 + 0 + 1 + 0 + 5 = 39).
    stringError: 2,
    // 77 → 75 (#7981): registerSecurityEndpoints' two `handleError` arms moved
    // off the `{ code, error }` sibling-code literal onto the shared
    // `respondError` helper, banking that progress per the ratchet's own rule.
    //
    // 75 → 73 (#8073): the ADJACENT registrar, `registerSecurityExplainEndpoints`,
    // followed — its two 500 arms (`EXPLAIN_FAILED`, `DELEGABLE_SCOPE_FAILED`)
    // now emit through the shared `sendError` from `@objectstack/types`.
    // Measured: merge-base (6ceffe0ac) siblingCode=75, branch head=73; the two
    // vanished sites are merge-base lines 9332/9390, both inside that function,
    // and every surviving site maps 1:1 onto a head line by the edit's own line
    // shift. `stringError` is unmoved at 44 by construction: both arms carried a
    // COMPUTED message (`msg.slice(0, 500)`), which that counter cannot see —
    // the six flat `{ code, message }` arms converted alongside them were never
    // counted by either dialect, having no `error` key at all.
    //
    // 73 → 69 (#8111): `registerSharingEndpoints` — the record-sharing family —
    // followed. Its four `{ code, error }` sites (the shared `respondSharingError`
    // literal feeding 400/403/404/409/422, plus the three verb-specific 500s
    // `SHARES_LIST_FAILED` / `SHARE_GRANT_FAILED` / `SHARE_REVOKE_FAILED`) now
    // emit through the shared `sendError` from `@objectstack/types`.
    // Measured: merge-base (2473cd2d3) siblingCode=73, branch head=69; the four
    // vanished sites are merge-base lines 9480, 9507, 9541, 9570, all inside
    // that one function, and the head has NO site left in that range while all
    // 69 survivors map 1:1 onto a head line by the edit's own line shift (0
    // before the emitter, +37 after it). `stringError`
    // is unmoved at 44 by construction: all four arms carried a COMPUTED message
    // (`msg.replace(…)`, `String(…).slice(0, 500)`), which that counter cannot
    // see — and `respond501`, converted alongside them, was never counted by
    // either dialect, having no `error` key at all.
    //
    // 69 → 58 (#20102): the saved-report `/reports` family was retired whole
    // with the saved-report stack — its eleven `{ code, error }` sites (the
    // `*_FAILED` 500s and `SCHEDULE_DELETE_FAILED`) left with the eight routes.
    // Deleted rather than converted, so no wire answer that still exists moved.
    //
    // 58 → 54 (#21180): the same four picker-route answers as `stringError`
    // above, counted again here — the route was deleted, not converted.
    //
    // 54 → 39 (#23050 slice 1): NOT progress — the same MOVE as `stringError`
    // above. Fifteen `{ code, error }` bodies left with the data-action body for
    // `data-action-routes.ts`, declared below; the sum is unchanged (39 + 15 = 54).
    //
    // 39 → 31 (#23050 slice 2): NOT progress — the same MOVE as `stringError`
    // above. Eight `{ code, error }` bodies left with the batch body for
    // `batch-routes.ts`, declared below; the sum is unchanged (31 + 15 + 8 = 54).
    //
    // 31 → 22 (#23050 slice 3): NOT progress — the same MOVE as `stringError`
    // above. Nine `{ code, error }` bodies left with the approvals body for
    // `approvals-routes.ts`, declared below; the sum is unchanged
    // (22 + 15 + 8 + 9 = 54).
    //
    // 22 → 18 (#23050 slice 4): NOT progress — the same MOVE as `stringError`
    // above. The four `{ code, error }` bodies of the sharing-rule family's
    // `handleError` (`VALIDATION_FAILED`, `PERMISSION_DENIED`, `RULE_NOT_FOUND`
    // and its 500 terminal) left with that body for `sharing-routes.ts`,
    // declared below; the sum is unchanged (18 + 15 + 8 + 9 + 4 = 54).
    //
    // 18 → 17 (#23050 slice 5): NOT progress — the same MOVE as `stringError`
    // above. The analytics dataset door's one `{ code, error }` body (its
    // undeclared-fault 500, `ANALYTICS_QUERY_FAILED`) left with that body for
    // `analytics-routes.ts`, declared below; the sum is unchanged
    // (17 + 15 + 8 + 9 + 4 + 1 = 54).
    //
    // 17 → 17 (#23050 slice 6): the security-explain and suggested-binding
    // bodies left this file for `security-routes.ts` carrying NO `{ code, error }`
    // body — the four arms #7981 and #8073 converted are the ones counted above
    // as 77 → 73 — so this count does not move and that module declares 0 below;
    // the sum is unchanged (17 + 15 + 8 + 9 + 4 + 1 + 0 = 54).
    //
    // 17 → 17 (#23050 slice 7): the discovery and OpenAPI bodies left this file
    // for `discovery-routes.ts` carrying NO `{ code, error }` body, so this
    // count does not move and that module declares 0 below; the sum is
    // unchanged (17 + 15 + 8 + 9 + 4 + 1 + 0 + 0 = 54).
    //
    // 17 → 14 (#23050 slice 8): NOT progress — the same MOVE as `stringError`
    // above. The email send body's three `{ code, error }` bodies (the 400s
    // `INVALID_REQUEST` and `VALIDATION_FAILED`, and its 500 `EMAIL_SEND_FAILED`)
    // left with that body for `email-routes.ts`, declared below; the sum is
    // unchanged (14 + 15 + 8 + 9 + 4 + 1 + 0 + 0 + 3 = 54).
    //
    // 14 → 14 (#23050 slice 9): the global search body left this file for
    // `search-routes.ts` carrying NO `{ code, error }` body, so this count does
    // not move and that module declares 0 below; the sum is unchanged
    // (14 + 15 + 8 + 9 + 4 + 1 + 0 + 0 + 3 + 0 = 54).
    //
    // 14 → 13 (#23050 slice 10): NOT progress — the same MOVE as `stringError`
    // above. The UI view body's one `{ code, error }` body (that same 501
    // `NOT_IMPLEMENTED`) left with that body for `ui-routes.ts`, declared below;
    // the sum is unchanged (13 + 15 + 8 + 9 + 4 + 1 + 0 + 0 + 3 + 0 + 1 = 54).
    //
    // 13 → 7 (#23050 slice 11): NOT progress — the same MOVE as `stringError`
    // above. The public form doors' six `{ code, error }` bodies (each door's
    // 400 `INVALID_REQUEST` and 404 `FORM_NOT_FOUND`, the resolve door's 500
    // `FORM_RESOLVE_FAILED` and the submit door's 400 `VALIDATION_ERROR`) left
    // with that body for `form-routes.ts`, declared below; the sum is unchanged
    // (7 + 15 + 8 + 9 + 4 + 1 + 0 + 0 + 3 + 0 + 1 + 6 = 54).
    //
    // 7 → 4 (#23050 slice 12): NOT progress — the same MOVE as `stringError`
    // above. Those same three `{ error, code }` bodies (each request gate's 400
    // `VALIDATION_FAILED`) left with that body for `crud-routes.ts`, declared
    // below; the sum is unchanged (4 + 15 + 8 + 9 + 4 + 1 + 0 + 0 + 3 + 0 + 1 + 6 + 3 = 54).
    //
    // 4 → 4 (#23050 slice 13a): those same three `/meta` groups carried NO
    // `{ code, error }` body either, so this count does not move and
    // `meta-collection-routes.ts` declares 0 below; the sum is unchanged
    // (4 + 15 + 8 + 9 + 4 + 1 + 0 + 0 + 3 + 0 + 1 + 6 + 3 + 0 = 54).
    //
    // 4 → 3 (#23050 slice 13b): NOT progress — the same MOVE as `stringError`
    // above. That same `{ error, code }` body left with the per-item reads for
    // `meta-item-read-routes.ts`, declared below; the sum is unchanged
    // (3 + 15 + 8 + 9 + 4 + 1 + 0 + 0 + 3 + 0 + 1 + 6 + 3 + 0 + 1 = 54).
    //
    // 3 → 2 (#23050 slice 13d): NOT progress — the same MOVE as `stringError`
    // above. The rollback's one `{ error, code }` body (its 400 `INVALID_REQUEST`)
    // left with the history family for `meta-item-history-routes.ts`, declared
    // below; the two left here are class-head sites, and the sum is unchanged,
    // `meta-item-write-routes.ts`' 0 included
    // (2 + 15 + 8 + 9 + 4 + 1 + 0 + 0 + 3 + 0 + 1 + 6 + 3 + 0 + 1 + 0 + 1 = 54).
    siblingCode: 2,
  },

  // [#8850] The ADR-0112 error/fault-classification prologue, extracted from
  // `rest-server.ts` above. A MOVE — no wire answer changed — but the two response
  // write sites it took with it (`sendError`, `handleRouteError`) left an audited
  // file for a brand-new one, and a new module outside the `*-routes.ts` convention
  // is invisible until it is named (see OFF_CONVENTION_MODULES). Declared in the
  // same PR that created it so the gap never exists.
  //
  // `responses: 2` is the first non-zero write-site count in this table, and it is
  // pinned rather than waived because this module is the OPPOSITE of `rest-server.ts`
  // on the one axis that made that file `dialectOnly`: its write sites are the two
  // doors themselves, so the count is structurally stable — it moves only if a THIRD
  // door is added, which is precisely what deserves a review.
  //
  // The `0 / 0` on both dialects is a real statement and not a formality, but read
  // it for what it is: both sites write `resolved.body`, an IDENTIFIER, and the
  // dialect counters only see object literals. So the flat `{ error, code }` shapes
  // that `mapDataError` builds are not counted here — nor were they counted in
  // `rest-server.ts` before the move, for the same reason. What these zeros pin is
  // that no NEW literal body gets written at this boundary without a reviewer
  // seeing the number change. Measured at extraction, not chosen.
  //
  // `ratchet` for the same reason `rest-server.ts` carries one: `responses: 2` IS
  // outstanding drift by this table's own definition (the conformant state is 0 —
  // every body through the shared pair), and #7035 option 1 is its end state. When
  // that lands, this entry becomes `{ responses: 0, ok: 0, err: 0 }` like the seven
  // above and the ratchet goes.
  'packages/rest/src/error-response.ts': {
    responses: 2,
    ok: 0,
    err: 0,
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
  },

  // [#27627] The record page payload (`POST /data/:object/:id/page`), declared
  // in the PR that created it. The answer is `sendOk` and the two request
  // refusals are `sendError`. The one write site is the catch, which relays
  // `mapDataError`'s `{ status, body }` exactly as `GET /data/:object/:id`
  // (`crud-routes.ts`) does, because a record the caller cannot read must
  // refuse this request with the record read's own answer, byte for byte
  // (`record-page.dogfood.test.ts` compares the two). It moves to the shared
  // pair with the rest of the data family under #9559 option 1, never alone.
  'packages/rest/src/record-page-routes.ts': {
    responses: 1,
    ok: 0,
    err: 0,
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
  },

  // [#27627] The app metadata bundle (`GET {metaPath}/app/:appId/bundle`),
  // declared in the PR that created it. It builds no body itself: the bundle is
  // sent by the `/meta` reads' shared `sendMetaRepresentation`
  // (`meta-representation-validator.ts`), answered BARE like the item reads whose
  // envelopes are its members, and every refusal goes through an existing
  // emitter (the item read's own `sendMetaReadRefusal`, the shared absence and
  // field-visibility emitters, `handleRouteError`).
  'packages/rest/src/meta-app-bundle-routes.ts': { responses: 0, ok: 0, err: 0 },

  // [#23050 slice 1] `RestServer#registerDataActionEndpoints`' body — record
  // clone, the import doors and import-job reads, the export — moved out of
  // `rest-server.ts` whole. A MOVE, no wire answer changed, so it is held to
  // EXACTLY what it was held to inside `rest-server.ts`: the two dialect facts
  // and no write-site count. `dialectOnly` here is that inheritance, not a new
  // waiver — pinning `responses` would be a guarantee these bodies never
  // carried, added by a PR whose contract is to move nothing.
  //
  // Both counts were measured on the moved file and equal what left
  // `rest-server.ts` above in the same PR (stringError 39 → 26, siblingCode
  // 54 → 39), so each sum is unchanged. Both only ever tick down, as there.
  // Discovered by the `*-routes.ts` convention and declared in the same PR that
  // created the module, so the gap never exists.
  'packages/rest/src/data-action-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 1 and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 13,
    siblingCode: 15,
  },

  // [#23050 slice 2] `RestServer#registerBatchEndpoints`' body — the
  // cross-object transactional batch and the four per-object bulk doors —
  // moved out of `rest-server.ts` whole, on exactly slice 1's terms above: a
  // MOVE, no wire answer changed, so it inherits `dialectOnly` and the two
  // dialect facts, and no write-site count. Both counts were measured on the
  // moved file and equal what left `rest-server.ts` in the same PR (stringError
  // 26 → 18, siblingCode 39 → 31), so each sum is unchanged. Both only ever tick
  // down. Discovered by the `*-routes.ts` convention and declared in the same PR
  // that created the module, so the gap never exists.
  'packages/rest/src/batch-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 2 and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 8,
    siblingCode: 8,
  },

  // [#23050 slice 3] `RestServer#registerApprovalsEndpoints`' body — the
  // approval request list and read, the decisions, recall, the flow moves, the
  // thread interactions and the audit trail — moved out of `rest-server.ts`
  // whole, on exactly slice 1's terms above: a MOVE, no wire answer changed, so
  // it inherits `dialectOnly` and the two dialect facts, and no write-site
  // count. Both counts were measured on the moved file and equal what left
  // `rest-server.ts` in the same PR (stringError 18 → 17, siblingCode 31 → 22),
  // so each sum is unchanged. Both only ever tick down. Discovered by the
  // `*-routes.ts` convention and declared in the same PR that created the
  // module, so the gap never exists.
  'packages/rest/src/approvals-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 3 and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 1,
    siblingCode: 9,
  },

  // [#23050 slice 4] `RestServer#registerSharingEndpoints`' and
  // `#registerSharingRuleEndpoints`' bodies — the per-record share family and
  // the sharing-rule family — moved out of `rest-server.ts` whole, into ONE
  // module, on exactly slice 1's terms above: a MOVE, no wire answer changed,
  // so it inherits `dialectOnly` and the two dialect facts, and no write-site
  // count. Both counts were measured on the moved file and equal what left
  // `rest-server.ts` in the same PR (stringError 17 → 17, siblingCode 22 → 18),
  // so each sum is unchanged. Both only ever tick down. Discovered by the
  // `*-routes.ts` convention and declared in the same PR that created the
  // module, so the gap never exists.
  'packages/rest/src/sharing-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 4 and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 0,
    siblingCode: 4,
  },

  // [#23050 slice 5] `RestServer#registerAnalyticsEndpoints`' body — the
  // analytics dataset preview/query door, `POST {basePath}/analytics/dataset/query`
  // — moved out of `rest-server.ts` whole, on exactly slice 1's terms above: a
  // MOVE, no wire answer changed, so it inherits `dialectOnly` and the two
  // dialect facts, and no write-site count. Both counts were measured on the
  // moved file and equal what left `rest-server.ts` in the same PR (stringError
  // 17 → 17, siblingCode 18 → 17), so each sum is unchanged. Both only ever
  // tick down. Discovered by the `*-routes.ts` convention and declared in the
  // same PR that created the module, so the gap never exists.
  //
  // [#32200] siblingCode 1 → 0 is NOT progress on the wire. The door's one
  // `{ code, error }` body (its undeclared-fault 500, `ANALYTICS_QUERY_FAILED`)
  // still ships, byte for byte (`analytics-dataset-single-door-bytes.test.ts`,
  // the ③b cases): the per-body judgment the single door now shares with the
  // batch door RETURNS it as `{ status, body }` data from
  // `datasetQueryFaultAnswer`, and the door writes it through a variable, a
  // spelling this walk does not read as a response body. The batch door maps
  // the same answer into the house envelope. The count is lowered because the
  // ratchet holds found === declared, not because a body was converted.
  'packages/rest/src/analytics-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 5 and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 0,
    siblingCode: 0,
  },

  // [#23050 slice 6] `RestServer#registerSecurityExplainEndpoints`' and
  // `#registerSecurityEndpoints`' bodies — the access-explanation family
  // (`/security/explain` and `/security/my-delegable-scope`) and the
  // suggested audience bindings (`/security/suggested-bindings` and its
  // confirm / dismiss) — moved out of `rest-server.ts` whole, into ONE module,
  // on exactly slice 1's terms above: a MOVE, no wire answer changed, so it
  // inherits `dialectOnly` and the two dialect facts, and no write-site count.
  // Both counts were measured on the moved file and equal what left
  // `rest-server.ts` in the same PR (stringError 17 → 17, siblingCode 17 → 17:
  // none), so each sum is unchanged. Both only ever tick down. Discovered by
  // the `*-routes.ts` convention and declared in the same PR that created the
  // module, so the gap never exists.
  'packages/rest/src/security-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 6 and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 0,
    siblingCode: 0,
  },

  // [#23050 slice 7] `RestServer#registerDiscoveryEndpoints`' and
  // `#registerOpenApiEndpoints`' bodies — the discovery document (the API root
  // and `/discovery`) and the OpenAPI pair (`/openapi.json` and the `/docs`
  // viewer) — moved out of `rest-server.ts` whole, into ONE module, on exactly
  // slice 1's terms above: a MOVE, no wire answer changed, so it inherits
  // `dialectOnly` and the two dialect facts, and no write-site count. Both
  // counts were measured on the moved file and equal what left `rest-server.ts`
  // in the same PR (stringError 17 → 17, siblingCode 17 → 17: none), so each
  // sum is unchanged. Both only ever tick down. Discovered by the `*-routes.ts`
  // convention and declared in the same PR that created the module, so the gap
  // never exists.
  'packages/rest/src/discovery-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 7 and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 0,
    siblingCode: 0,
  },

  // [#23050 slice 8] `RestServer#registerEmailEndpoints`' body — the
  // transactional send door, `POST /email/send` — moved out of `rest-server.ts`
  // whole, on exactly slice 1's terms above: a MOVE, no wire answer changed, so
  // it inherits `dialectOnly` and the two dialect facts, and no write-site
  // count. Both counts were measured on the moved file and equal what left
  // `rest-server.ts` in the same PR (stringError 17 → 16, siblingCode 17 → 14),
  // so each sum is unchanged. Both only ever tick down. Discovered by the
  // `*-routes.ts` convention and declared in the same PR that created the
  // module, so the gap never exists.
  'packages/rest/src/email-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 8 and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 1,
    siblingCode: 3,
  },

  // [#23050 slice 9] `RestServer#registerSearchEndpoints`' body — the global
  // cross-object search door, `GET /search` — moved out of `rest-server.ts`
  // whole, on exactly slice 1's terms above: a MOVE, no wire answer changed, so
  // it inherits `dialectOnly` and the two dialect facts, and no write-site
  // count. Both counts were measured on the moved file and equal what left
  // `rest-server.ts` in the same PR (stringError 16 → 16, siblingCode 14 → 14:
  // none), so each sum is unchanged. Both only ever tick down. Discovered by
  // the `*-routes.ts` convention and declared in the same PR that created the
  // module, so the gap never exists.
  'packages/rest/src/search-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 9 and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 0,
    siblingCode: 0,
  },

  // [#23050 slice 10] `RestServer#registerUiEndpoints`' body — the UI view
  // door, `GET /ui/view/:object/:type` — moved out of `rest-server.ts` whole, on
  // exactly slice 1's terms above: a MOVE, no wire answer changed, so it
  // inherits `dialectOnly` and the two dialect facts, and no write-site count.
  // Both counts were measured on the moved file and equal what left
  // `rest-server.ts` in the same PR (stringError 16 → 15, siblingCode 14 → 13:
  // the one 501 `{ error, code }` body), so each sum is unchanged. Both only
  // ever tick down. Discovered by the `*-routes.ts` convention and declared in
  // the same PR that created the module, so the gap never exists.
  'packages/rest/src/ui-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 10 and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 1,
    siblingCode: 1,
  },

  // [#23050 slice 11] `RestServer#registerFormEndpoints`' body — the public
  // (anonymous) form doors, `GET /forms/:slug` and `POST /forms/:slug/submit` —
  // moved out of `rest-server.ts` whole, on exactly slice 1's terms above: a
  // MOVE, no wire answer changed, so it inherits `dialectOnly` and the two
  // dialect facts, and no write-site count. Both counts were measured on the
  // moved file and equal what left `rest-server.ts` in the same PR (stringError
  // 15 → 11, siblingCode 13 → 7), so each sum is unchanged. Both only ever tick
  // down. Discovered by the `*-routes.ts` convention and declared in the same
  // PR that created the module, so the gap never exists.
  'packages/rest/src/form-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 11 and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 4,
    siblingCode: 6,
  },

  // [#23050 slice 12] `RestServer#registerCrudEndpoints`' body — the six record
  // doors under `{basePath}{crud.dataPrefix}` (list, read, create, the QueryAST
  // query, update, delete) — moved out of `rest-server.ts` whole, on exactly
  // slice 1's terms above: a MOVE, no wire answer changed, so it inherits
  // `dialectOnly` and the two dialect facts, and no write-site count. Both
  // counts were measured on the moved file and equal what left
  // `rest-server.ts` in the same PR (stringError 11 → 8, siblingCode 7 → 4), so
  // each sum is unchanged. Both only ever tick down. Discovered by the
  // `*-routes.ts` convention and declared in the same PR that created the
  // module, so the gap never exists.
  'packages/rest/src/crud-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 12 and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 3,
    siblingCode: 3,
  },

  // [#23050 slice 13a] The first three `/meta` groups of
  // `RestServer#registerMetadataEndpointsInner`' body — the type list, the
  // whole-store maintenance family and the per-type list — moved out of
  // `rest-server.ts` on exactly slice 1's terms above: a MOVE, no wire answer
  // changed, so it inherits `dialectOnly` and the two dialect facts, and no
  // write-site count. Both counts were measured on the moved file at 0 and
  // `rest-server.ts` keeps its 8 / 4, so each sum is unchanged. Both only ever
  // tick down. Discovered by the `*-routes.ts` convention and declared in the
  // same PR that created the module, so the gap never exists.
  'packages/rest/src/meta-collection-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 13a and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 0,
    siblingCode: 0,
  },

  // [#23050 slice 13b] The fourth `/meta` group of
  // `RestServer#registerMetadataEndpointsInner`' body — the per-item reads
  // (`/references`, `/layers`, the book tree and the item read) — moved out of
  // `rest-server.ts` on exactly slice 1's terms above: a MOVE, no wire answer
  // changed, so it inherits `dialectOnly` and the two dialect facts, and no
  // write-site count. Both counts were measured on the moved file and equal what
  // left `rest-server.ts` in the same PR (stringError 8 → 7, siblingCode 4 → 3:
  // the `/layers` door's one 501 body), so each sum is unchanged. Both only ever
  // tick down. Discovered by the `*-routes.ts` convention and declared in the same
  // PR that created the module, so the gap never exists.
  'packages/rest/src/meta-item-read-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 13b and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 1,
    siblingCode: 1,
  },

  // [#23050 slice 13c] The fifth `/meta` group of
  // `RestServer#registerMetadataEndpointsInner`' body — the per-item writes (the
  // item save and the reset, `PUT` and `DELETE {metaPath}/:type/:name`) — moved
  // out of `rest-server.ts` on exactly slice 1's terms above: a MOVE, no wire
  // answer changed, so it inherits `dialectOnly` and the two dialect facts, and no
  // write-site count. Both counts were measured on the moved file at 0 (each door's
  // 403 and 501 bodies, and the save's 400, are the nested `{ error: { code,
  // message } }`) and `rest-server.ts` keeps its 7 / 3, so each sum is unchanged. Both
  // only ever tick down. Discovered by the `*-routes.ts` convention and declared in
  // the same PR that created the module, so the gap never exists.
  'packages/rest/src/meta-item-write-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 13c and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 0,
    siblingCode: 0,
  },

  // [#23050 slice 13d] The sixth `/meta` group of
  // `RestServer#registerMetadataEndpointsInner`' body — the history family (the
  // change log, the audit trail, the publish, the rollback and the version
  // comparison, `{metaPath}/:type/:name/history`, `/audit`, `/publish`, `/rollback`
  // and `/diff`) — moved out of `rest-server.ts` on exactly slice 1's terms above: a
  // MOVE, no wire answer changed, so it inherits `dialectOnly` and the two dialect
  // facts, and no write-site count. Both counts were measured on the moved file and
  // equal what left `rest-server.ts` in the same PR (stringError 7 → 2, siblingCode
  // 3 → 2: the four 501 bodies and the rollback's 400, which is also the one
  // sibling-`code` body), so each sum is unchanged. Both only ever tick down.
  // Discovered by the `*-routes.ts` convention and declared in the same PR that
  // created the module, so the gap never exists.
  // [#23050 slice 13e] The eighth and last `/meta` group, the published read
  // (`{metaPath}/:type/:name/published`), joined this module on the same terms. Its
  // three response bodies are all nested ADR-0112 envelopes or the served document
  // (stringError 0, siblingCode 0, measured on the moved text), so both counts here
  // are unchanged and `rest-server.ts`' row does not move.
  'packages/rest/src/meta-item-history-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 13d and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 5,
    siblingCode: 1,
  },

  // [#23050 slice 13e] The seventh `/meta` group of
  // `RestServer#registerMetadataEndpointsInner`' body — the object state-machine
  // read (`{metaPath}/object/:name/state/:field`) — moved out of `rest-server.ts` on
  // exactly slice 1's terms above: a MOVE, no wire answer changed, so it inherits
  // `dialectOnly` and the two dialect facts, and no write-site count. Both counts
  // were measured on the moved file at 0 (its three response bodies are the nested
  // ADR-0112 `404 NOT_FOUND` and `501 NOT_IMPLEMENTED` envelopes and the served
  // answer), which is what left `rest-server.ts` (its row stays 2 / 2), so each sum
  // is unchanged. Both only ever tick down. Discovered by the `*-routes.ts`
  // convention and declared in the same PR that created the module, so the gap
  // never exists.
  'packages/rest/src/meta-object-state-routes.ts': {
    dialectOnly:
      'moved out of `rest-server.ts` by #23050 slice 13e and held to exactly the guarantee it had there — the two dialect facts, never a write-site count',
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    stringError: 0,
    siblingCode: 0,
  },
};

/** Identifiers whose `.json()` READS a request rather than writing a response. */
const REQUEST_RECEIVERS = new Set(['req', 'request']);

/**
 * The one file that writes the envelope for surface 1, and the counts that make
 * it that file (#3973).
 *
 * Every zero in `MODULES` above is only meaningful because these two write sites
 * exist somewhere: a module can reach `0 / 0 / 0` either by routing everything
 * through the shared pair, or by answering nothing at all. Pinning the pair here
 * keeps the invariant total rather than per-module — two write sites, one
 * `success: true`, one `success: false`, for every REST body the route modules
 * emit.
 *
 * It also makes deleting or relocating the builders a loud failure instead of a
 * silent one: the path is asserted to exist, so moving it without updating this
 * line fails the gate rather than quietly leaving nothing pinned.
 */
const SHARED_BUILDER = {
  file: 'packages/types/src/response-envelope.ts',
  counts: { responses: 2, ok: 1, err: 1 },
};

// ── The dispatcher's OTHER surface ───────────────────────────────────────────

/**
 * `packages/runtime/src/domains/*.ts` — the dispatcher domain handlers.
 *
 * These serve REST paths too, but they never call `res.json(...)`: they RETURN
 * `{ status, body }` for a central sender. So the scan above cannot see them, by
 * construction — which is not a theoretical gap. `/share-links` emitted the
 * payload under both `data` and a legacy `link` / `links` for as long as that
 * blind spot existed, and it was found by hand while sweeping consumers for
 * #3983, not by any guard (#4038).
 *
 * The structural fact here is the mirror of `responses` above. A domain that
 * routes every answer through the `deps.success` / `deps.error` /
 * `deps.routeNotFound` / `deps.errorFromThrown` helpers hand-builds **zero**
 * response literals, and cannot drift: the envelope lives in one place for all
 * of them. So this counts hand-built `response: { … }` object literals per file,
 * and a new one has to be classified rather than merged quietly.
 *
 *   handBuilt — `response:` assigned an object literal instead of a `deps.*` call
 *   note      — why those exist. REQUIRED whenever handBuilt > 0.
 *   ratchet   — set when one of them is real, tracked drift.
 *
 * Hand-building is not automatically wrong. Four kinds show up, and only the
 * last is drift:
 *
 *   1. Enveloped, but the helper cannot express the response. `deps.success`
 *      hardcodes status 200, so a 201 must be built by hand, and `deps.error`
 *      carries no headers, so a 405 with `Allow:` must be too. These emit the
 *      declared envelope — they just assemble it themselves.
 *   2. Passthrough of a body this dispatcher does not own (an upstream Web
 *      Response, another service's result). The envelope does not govern bytes
 *      we are only relaying.
 *   3. A foreign wire format a client library requires — `/auth` answers
 *      better-auth's shapes because better-auth's client parses them.
 *   4. Drift.
 */
const DISPATCHER_DOMAIN_DIR = 'packages/runtime/src/domains';

const DISPATCHER_DOMAINS = {
  // Was 0, then 1. Kind 1, three times: the handler's one 405 (every verb but
  // POST) must carry `Allow:` — RFC 9110 requires it — and `deps.error` takes
  // no headers, the same reason `mcp.ts`, `meta.ts` and `ai.ts` hand-roll
  // theirs; and the two answers of the `type: 'api'` forward (#27506) must
  // carry the TARGET's credential-rotation headers (`Set-Cookie` lines,
  // `set-auth-token`, `set-admin-session-token`) — neither `deps.success` nor
  // `deps.error` takes headers, so each spreads the helper's own envelope and
  // adds `headers` (since #27738 an enveloped non-2xx refusal is built by
  // `apiErrorResponse`, which takes none either, and is spread the same way).
  //
  // [#31923] 3 → 1: the two api-forward relays moved, with the rest of the
  // admitted sequence, to `src/action-dispatch.ts` (`restAnswerOf`), which
  // the REST door, MCP `run_action` and `dispatchAction` share. They are
  // still spreads of `deps.success` / `apiErrorResponse` / `deps.error`.
  'actions.ts': {
    handBuilt: 1,
    note: 'one 405 for every verb but POST, which must carry an `Allow:` header (`deps.error` takes none); the api-forward relays live in `src/action-dispatch.ts` since #31923; every body is the helper\'s own declared envelope',
  },
  // [#12160] Not a domain either — the ADR-0126 §5 activation write-authority
  // gates, shared by the `/automation` toggle door, the `/actions` activation
  // door and the `/security` catalog activation door so one security policy
  // has one implementation. Like `unavailable.ts` it answers refusals through
  // `deps.error`, which is this check's own thesis applied to a refusal that
  // three domains emit.
  'activation-gate.ts': { handBuilt: 0 },
  'analytics.ts': { handBuilt: 0 },
  // [#22576] The `/approvals/act` bridge: the approvals member's own HTML
  // `Response` is handed back as `result` (the `/auth` shape), and every
  // refusal it makes itself goes through `deps.error`: the sanitised 500s
  // directly, the two 501s through `own-door-bridge.ts`'s
  // `catalogNotImplemented` (#37737), which adds their `Vary`.
  'approvals.ts': { handBuilt: 0 },
  // [#36506] The `/attachments` bridge: two lines naming what
  // `own-door-bridge.ts` forwards; it builds no answer of its own.
  'attachments.ts': { handBuilt: 0 },
  // [ADR-0150 D5] Kind 1: the `405` for a shape the domain serves under
  // another verb must carry an `Allow:` header (`deps.error` takes none), as
  // `/actions`' does; its body is `buildApiError`'s declared envelope.
  'automation.ts': {
    handBuilt: 1,
    note: 'one 405 for a served shape under another verb, which must carry an `Allow:` header (`deps.error` takes none); the body is `buildApiError`\'s declared envelope',
  },
  // [ADR-0150 D5] Not a domain: the `/automation` address read and admission
  // the domain calls. It answers nothing itself — its refusals are values the
  // domain hands to `deps.error`.
  'automation-address.ts': { handBuilt: 0 },
  // [#22773] The inbound-hook door the `/automation` domain hands its one
  // admitted route to: the trigger-api member's own JSON `Response` is handed
  // back as `result` (the `/webhooks/redeliver` shape), and every refusal it
  // makes itself goes through `deps.error`: the sanitised 500s directly, the
  // two 501s through `own-door-bridge.ts`'s `catalogNotImplemented` (#37737).
  'automation-hooks.ts': { handBuilt: 0 },
  // [ADR-0153 D4, D7] Who may use the synced-data doors below; every refusal is a `deps.*` answer.
  'automation-sync-gate.ts': { handBuilt: 0 },
  // [ADR-0153 D7] The door that starts one pull job (`POST /automation/_sync-run`).
  'automation-sync-run.ts': {
    handBuilt: 1,
    note: 'a status the helper cannot express: the `deps.success` answer, its envelope untouched, sent as 202 because the pull goes on in the background',
  },
  // [ADR-0153] The test read of a connector source (`POST /automation/_source-trial`); every answer is a `deps.*` answer.
  'automation-source-trial.ts': { handBuilt: 0 },
  // [ADR-0153 D4] The synced-row purge door (`POST /automation/_sync-purge`).
  'automation-sync-purge.ts': {
    handBuilt: 1,
    note: 'a status the helper cannot express: the `deps.success` answer, its envelope untouched, sent as 202 because the rows go in the background',
  },
  // The `/security` domain's catalog activation door (ADR-0126 §3 regime C,
  // ADR-0131 D6), split out of `security.ts` beside the gate it calls. Every
  // answer it gives goes through `deps.success` / `deps.error`.
  'catalog-activation.ts': { handBuilt: 0 },
  // [ADR-0164 point 4] The door's `agent` arm: the platform-agent refusal goes
  // through `deps.error`; the declaration lookup builds no answer.
  'catalog-activation-agent.ts': { handBuilt: 0 },
  'catalog-activation-webhook.ts': { handBuilt: 0 },
  // [#45722] The door that runs a failed background job once more (`POST /jobs/run-again`).
  'jobs.ts': {
    handBuilt: 1,
    note: 'a status the helper cannot express: the `deps.success` answer, its envelope untouched, sent as 202 because the job goes on in the background',
  },
  // [#36469] The `/comments` bridge: the comments member's own JSON `Response`
  // is handed back as `result` (the `/webhooks/redeliver` shape), and every
  // answer the domain makes itself — the ordinary miss for a shape it does not
  // serve, the sanitised 500s — goes through `deps.routeNotFound` /
  // `deps.error`, and the two 501s through `own-door-bridge.ts`'s
  // `catalogNotImplemented` (#37737).
  'comments.ts': { handBuilt: 0 },
  'data.ts': { handBuilt: 0 },
  // [#25785] Was 0. Kind 1: the translation bundle is the one `/i18n` face a
  // browser revalidates. Its `200` must carry `ETag` and `Cache-Control` and
  // `deps.success` takes no headers, so the answer is `deps.success`'s envelope
  // spread with them; a matching `If-None-Match` is a `304`, which has no body
  // at all and so no envelope a helper could build.
  'i18n.ts': {
    handBuilt: 2,
    note: 'the translations 200, which must carry `ETag` and `Cache-Control: private, no-cache` (`deps.success` takes none) and whose body is `deps.success`\'s envelope spread; and the body-less 304 a matching `If-None-Match` is answered, carrying the same two headers',
  },
  // [#42678] Not a domain: the object-level edit check `list_actions` marks an
  // `operation: 'update'` action with. Its refusal is a value; it answers nothing.
  'mcp-action-edit-gate.ts': { handBuilt: 0 },
  'mcp-authoring.ts': { handBuilt: 0 },
  'mcp-door-locale.ts': { handBuilt: 0 },
  'mcp-package-docs.ts': { handBuilt: 0 },
  // The "new similar" target rule both clone doors share (ADR-0146 D3/D6):
  // its one answer, `newSimilarTargetRefusalAnswer`, goes through `deps.error`.
  'new-similar-target.ts': { handBuilt: 0 },
  'notifications.ts': { handBuilt: 0 },
  // [#36506] Not a domain: the shared bridge `/personal-views`,
  // `/attachments` and `/print` call. The member's own JSON `Response` is handed back as
  // `result`, and every answer the bridge makes itself — the ordinary miss,
  // the two 501s, the sanitised 500s — goes through `deps.routeNotFound` /
  // `deps.error`. [#37737] The 501s, and the other doors' localized 501s,
  // gain one header on top of `deps.error`'s envelope, the one hand-built site.
  'own-door-bridge.ts': {
    handBuilt: 1,
    note: 'the localized 501 (`localizedNotImplemented`, #37737), which must carry `Vary: Accept-Language` (`deps.error` takes no headers); the body is `deps.error`\'s declared envelope spread, and every door that answers a 501 in the request\'s language answers through it',
  },
  // [#39576] The `PATCH /packages/:id` body-key check, a pure function that
  // returns the refusal sentence; `packages.ts` answers it through `deps.error`.
  'package-patch-body-keys.ts': { handBuilt: 0 },
  // Not a domain: the move-in door's one announcement for `packages.ts`. It
  // answers nothing.
  'package-move-in-announce.ts': { handBuilt: 0 },
  // [#40333] Not a domain: the organization customization package's helpers
  // for `packages.ts` (ADR-0146 D3) — its `409` per refused act and its ensure
  // door's body refusal, both through `deps.error`.
  // The `/security` domain's object default visibility door (ADR-0168 D3.1),
  // beside the clone door. Every answer goes through `deps.success` /
  // `deps.error` / `deps.errorFromThrown`.
  'object-default-visibility.ts': { handBuilt: 0 },
  'package-organization-customization.ts': { handBuilt: 0 },
  'package-sharing-reconcile.ts': { handBuilt: 0 },
  // [#42129] Not a domain: `GET /packages/summary`'s answer for `packages.ts`.
  // Kind 1, the `/i18n` translations shape: the slim list's `200` must carry
  // `ETag` and `Cache-Control` and `deps.success` takes no headers, so it is
  // `deps.success`'s envelope spread with them; a matching `If-None-Match` is
  // a `304`, which has no body and so no envelope a helper could build.
  'package-summary-read.ts': {
    handBuilt: 2,
    note: 'the package summary 200, which must carry `ETag` and `Cache-Control: private, no-cache` (`deps.success` takes none) and whose body is `deps.success`\'s envelope spread; and the body-less 304 a matching `If-None-Match` is answered, carrying the same two headers',
  },
  'packages.ts': { handBuilt: 0 },
  // The `/security` domain's permission-set clone door (ADR-0126 §7.1), beside
  // the activation door. Every answer goes through `deps.success` /
  // `deps.error` / `deps.errorFromThrown`.
  'permission-set-clone.ts': { handBuilt: 0 },
  // The `/security` domain's permission-set adjustment door (ADR-0168 D3.3),
  // beside the clone door. Every answer goes through `deps.success` /
  // `deps.error` / `deps.errorFromThrown`.
  'permission-set-adjustment.ts': { handBuilt: 0 },
  // The `/security` domain's position adjustment door (ADR-0168 D3.2), the
  // twin of the permission-set adjustment door. Every answer goes through
  // `deps.success` / `deps.error` / `deps.errorFromThrown`.
  'position-adjustment.ts': { handBuilt: 0 },
  // The `/security` domain's access-impact door (ADR-0168, epic phase 2),
  // beside the adjustment door. Every answer goes through `deps.success` /
  // `deps.error` / `deps.errorFromThrown`.
  'access-impact.ts': { handBuilt: 0 },
  // The `/security` domain's access adjustment findings door (ADR-0168 D2),
  // beside the access-impact door. Every answer goes through `deps.success` /
  // `deps.error` / `deps.errorFromThrown`.
  'access-adjustment-findings.ts': { handBuilt: 0 },
  // The `/security` domain's package access census door (ADR-0168 R8),
  // beside the findings door. Every answer goes through `deps.success` /
  // `deps.error` / `deps.errorFromThrown`.
  'package-access-census.ts': { handBuilt: 0 },
  // [#36506] The `/personal-views` bridge, as `attachments.ts`.
  'personal-views.ts': { handBuilt: 0 },
  // [#40893] The `/work` bridge (task and note delete doors), as `attachments.ts`.
  'task-notes.ts': { handBuilt: 0 },
  // [#39920] The `/calendar-feeds` bridge (calendar subscription doors), as `attachments.ts`.
  'calendar-feeds.ts': { handBuilt: 0 },
  // [#36840] The `/print` bridge, as `attachments.ts`.
  'print.ts': { handBuilt: 0 },
  'security.ts': { handBuilt: 0 },
  // No `storage.ts` — the `/storage` domain was retired in #4087 (it called
  // the storage contract with the wrong arity and read a Buffer as a
  // descriptor). `/api/v1/storage` is service-storage's surface; its envelope
  // is audited in that package's own routes, not here.
  'ui.ts': { handBuilt: 0 },

  // [#4093 follow-up] Not a domain — the shared 501 every mounted-but-
  // unimplemented domain answers with. It exists precisely so that refusal is
  // built in ONE place instead of once per domain, which is this check's own
  // thesis; it answers through `deps.error` like any domain body.
  'unavailable.ts': { handBuilt: 0 },
  // [#22755] The `/webhooks/redeliver` bridge: the webhooks member's own JSON
  // `Response` is handed back as `result` (the `/approvals/act` shape), and
  // every refusal it makes itself goes through `deps.error`: the sanitised
  // 500s directly, the two 501s through `own-door-bridge.ts`'s
  // `catalogNotImplemented` (#37737).
  'webhooks.ts': { handBuilt: 0 },

  // Kind 1 — enveloped, hand-built only because the helper cannot say it.
  // Was 1. The 405 for every verb but POST must carry `Allow:` (RFC 9110), and
  // `deps.error` takes no headers — the same reason `actions.ts` above and
  // `mcp.ts`, `meta.ts` and `ai.ts` below hand-roll theirs.
  'keys.ts': {
    handBuilt: 2,
    note: 'POST /keys is a 201 and `deps.success` hardcodes 200; one 405 for every other verb, which must carry an `Allow:` header (`deps.error` takes none); both bodies are the declared envelope, the 405 code derived from the status',
  },
  'share-links.ts': {
    handBuilt: 1,
    note: 'POST /share-links is a 201, same reason as /keys (#4038 removed the duplicate key it also carried)',
  },
  // [#8848] Was 0. `/metadata/:type/:name` used to answer EVERY non-PUT verb
  // with the ordinary metadata read — a DELETE came back `200` plus the
  // document while nothing was deleted. The restored guard answers 405, and it
  // must carry `Allow:` to name what is allowed to a machine, which
  // `deps.error` cannot express — the same reason `mcp.ts` hand-rolls its 405.
  //
  // [#20320] Was 1. The `/meta/:type` list answer now varies by
  // `Accept-Language` — the list chain it shares with `RestServer` translates
  // it and collapses each doc to the request's locale — so it must carry
  // `Vary: Accept-Language`, as `RestServer`'s list does, and `deps.success`
  // takes no headers. Its body is still `deps.success`'s envelope, spread.
  'meta.ts': {
    handBuilt: 2,
    note: 'one 405 on /metadata/:type/:name that must carry an `Allow:` header (`deps.error` takes none), and the /meta/:type list answer that must carry `Vary: Accept-Language` (`deps.success` takes none); both bodies are the declared envelope, the 405 code derived from the status',
  },

  // Kinds 1 and 2 together.
  'mcp.ts': {
    handBuilt: 2,
    note: 'one 405 that must carry an `Allow:` header (`deps.error` takes none) and emits the declared envelope; one passthrough of the upstream MCP Web Response',
  },

  // Kind 3 — a foreign wire format, all four in the mock/fallback path.
  // [#4113] Was 4, for the mock fallback's better-auth-shaped bodies
  // (`{ user, session }`, `{ session: null, user: null }`, `{ success: true }`).
  // That mock is deleted — it fabricated a 200 + a 24h session for any
  // credentials — so the exemption it needed is gone with it. What remains is
  // the real service's own `Response`, returned as `result` rather than built
  // here, plus one `deps.error` 501.
  'auth.ts': { handBuilt: 0 },

  // Kinds 1 and 2 together. Kind 2 — the `{ agents: [] }` fallback moved onto
  // `deps.success` in #4053; what remains is the passthrough of the AI
  // service's own result. [#21806] Was 1. The route table's method-mismatch
  // miss answers 405 and must carry `Allow:` — the same reason `mcp.ts` and
  // `meta.ts` hand-roll theirs.
  'ai.ts': {
    handBuilt: 2,
    note: "passthrough of the AI service result (status and body are the service's, streaming included); one 405 for a method the AI route table does not declare on a path it does, which must carry an `Allow:` header (`deps.error` takes none) and emits the declared envelope, the code derived from the status",
  },
};

// ── The plugin-mounted Hono routes: the THIRD surface ────────────────────────

/**
 * Surface 3 — a plugin that mounts its OWN Hono routes and answers with
 * `c.json(body, status)` (#9267).
 *
 * Neither scan above can see these. They do not write to a response object
 * (surface 1) and they do not return `{ status, body }` for a central sender
 * (surface 2): they call the Hono context directly, from a plugin entry point
 * that is not named `*-routes.ts`. So they were outside this gate for as long as
 * it has existed — `cloud-connection` appeared nowhere in this file — while
 * `packages/cloud-connection` alone hand-builds ~80 response bodies.
 *
 * That blind spot cost something real, twice. `UNIQUE_SCOPE_CONFIRMATION_REQUIRED`
 * reached a wire unregistered for as long as the gate was green, because the
 * body passed through neither the dispatcher's `errorFromThrown` nor
 * `packages/rest`'s responders (#9223 named the door, #9246 registered the
 * code). And eight refusals on `/api/v1/cloud-connection/*` emitted
 * `error: { code }` with no `message` at all — `ApiErrorSchema.message` is
 * REQUIRED — until #9267 measured them. The Console had already grown the
 * consumer-side accommodation that produces: it displays
 * `body?.error?.message ?? body?.error?.code`, showing a machine code to a human
 * because the readable half was never sent.
 *
 * ## What is counted, and what is deliberately NOT
 *
 * The `rest-server.ts` lesson (#7295, maintainer ruling 2026-08-10) applies here
 * in full: these files are hot — `marketplace-install-local-plugin.ts` changed
 * twice in one day — so pinning how many bodies they build would go red for
 * every route added, and the pressure would be to raise the number rather than
 * fix anything. So the TOTAL write-site count is reported and never asserted.
 *
 * What IS pinned is the count of bodies that DEPART from the declared envelope.
 * Those numbers move only when a non-conforming body is added or removed — which
 * is precisely the guarded event — so an ordinary edit cannot move them, and
 * every one of them ticks DOWN only, like the dialect ratchets above.
 *
 *   unenveloped         — a literal body with no `success` key at all. The whole
 *                         body is off-envelope, so its stray keys are NOT also
 *                         counted below: one defect, one number.
 *   errorWithoutMessage — `success: false` whose `error` literal has no
 *                         `message`, so `body.error.message` reads `undefined`.
 *                         The #3843 class, one key in from the bare string.
 *   errorCodeNotString  — `error.code` is a NUMERIC literal (the HTTP status
 *                         written into the semantic slot). `ApiErrorSchema.code`
 *                         is a string enum, so such a body fails its own
 *                         contract while looking nested and correct.
 *   strayKeys           — a body that DOES carry `success` but also a top-level
 *                         key outside `success`/`data`/`error`/`meta` — the
 *                         general form of the duplicate-payload drift (#4038).
 *   stringError         — `error` is a bare string (the pre-#3675 dialect).
 *   siblingCode         — `code` beside `error` rather than inside it (#7035).
 *
 * ## Relayed bodies are not counted, on purpose
 *
 * Every counter reads an OBJECT LITERAL. A `c.json(upstreamBody, status)` that
 * relays a control plane's own answer is invisible to all six, which is the
 * correct answer rather than a gap: this gate governs the bodies this repo
 * BUILDS, not the bytes it passes through — the same reasoning that makes a
 * dispatcher domain's passthrough "kind 2" rather than drift.
 *
 * ## Discovery is by BEHAVIOUR, not by filename
 *
 * `discoverHonoRoutes()` parses every non-test file under `packages/` and keeps
 * the ones that actually write a Hono context response. That is deliberate and
 * it is the lesson of this gate's own history: surface 1 discovers by the
 * `*-routes.ts` convention, and so `rest-server.ts` — the largest
 * response-emitting file in the repo — sat unaudited for as long as the gate
 * existed, until it was named by hand (#7295); #8884 closed the same
 * "module outside the naming convention" gap. A plugin mounting Hono routes
 * follows no naming convention at all, so a name-based surface here would have
 * to be extended by hand for every new plugin — and the one nobody remembered to
 * add is exactly the one that drifts.
 *
 * A discovered file absent from the table is an ERROR, never a default.
 *
 * ## Three ways to be held here: tracked drift, or one of two RULED boundaries
 *
 * `ratchet` is the first. It is a measured count of bodies that depart from the
 * envelope plus the issue that will drive it to zero, and it says nothing about
 * whether the shape is acceptable — only that somebody is counting.
 *
 * `exempt` is the second, and it arrived with a maintainer ruling: 2026-08-17,
 * on #9389, option B of that card. **Pre-auth discovery/bootstrap payloads are
 * outside `BaseResponseSchema` by design.** The boundary the ruling drew is not
 * about age and not about taste — it is about WHO reads the body and WHEN:
 * these are read before authentication, by our own shells, before an envelope
 * reader exists. The SPA fetching `/api/v1/runtime/config` is deciding what to
 * boot; there is no `unwrapResponse` in the page yet, and after the flip there
 * would still be none, because the code that would do the unwrapping is what the
 * payload is being read to choose. `/bootstrap-status` is polled to decide
 * between `/login` and first-run `/setup`, by a caller that by construction has
 * no credential to authenticate with.
 *
 * Say what this is NOT, because both misreadings are available and both are
 * wrong. It is not "these are legacy" — the payloads are current and correct.
 * It is not "bare bodies are fine here" — the other entries on this surface
 * (`plugin-hono-server/src/adapter.ts`, `adapters/hono/src/index.ts`,
 * `cli/src/commands/serve.ts`) are ordinary refusals at ordinary doors, and the
 * ruling never reached them. #9364 converted them instead, which is what a
 * ratchet is FOR and the visible contrast with this block: all three are
 * conformant above. `adapters/hono/src/index.ts`'s last two counters — its
 * `{ data }` discovery bodies, pre-auth like this block but read by SDKs and
 * codegen rather than by our own shells — carried the SAME fork on a different
 * consumer population, and the maintainer ruled it the OTHER way (#9436,
 * 2026-08-18, option A: envelope them). The two rulings are one boundary read
 * from both sides: WHO reads the body decides. Our own shells, pre-auth, high
 * migration cost → exempt (here); SDKs/codegen/AI clients, one-key migration →
 * envelope (#9436). The option #9389 rejected (A: envelope the SPA surfaces,
 * flip objectui's readers, carry a skew window on the least versionable seam
 * in the product) is on record in #9389 rather than lost.
 *
 * The reason is the deliverable. The entry is only where it is written down.
 *
 * `vendorWire` is the third state, and it arrived with its own maintainer
 * ruling: 2026-08-21, on #10554 — option A of the escalation recorded on
 * PR #10352. **A body this repo BUILDS whose shape is a VENDOR's wire format —
 * required by that vendor's own client library — is outside
 * `BaseResponseSchema` because the vendor owns the shape.** Surface 2 already
 * names this class kind 3 ("a foreign wire format a client library requires")
 * and treats RELAYED instances as by-design invisible to the counters;
 * `vendorWire` is kind 3's counterpart for the case where such a body becomes
 * VISIBLE because the handler was reimplemented in-repo, turning a relay into
 * a built literal. The adjudicated instance is better-auth's
 * `{ session, user }`: the endpoint passes through the vendor's published
 * OpenAPI schema declaring exactly that body, the vendor client
 * (`authClient.admin.impersonateUser`) parses that shape, and the contract
 * partner (`/admin/stop-impersonating`) — entirely vendor-side, unreachable
 * from this repo — answers the same bare shape. Enveloping such a body is not
 * progress: it contradicts the endpoint's own published schema, breaks the
 * vendor reader, and forks from a partner endpoint this repo cannot convert.
 * That is also why `vendorWire` is exclusive with `ratchet`: a ratchet asserts
 * a conversion that is coming, and here the conversion can never honestly
 * happen.
 *
 * Keep the three ruled directions distinct, because each was decided on its
 * own facts and none is a precedent for the others:
 *
 *   #9389 `exempt`   — pre-auth bootstrap, read by OUR OWN SHELLS before any
 *                      credential exists. The vendor-wire population is the
 *                      opposite — the adjudicated body serves authenticated
 *                      platform admins — which is exactly why #9389's closed
 *                      class could not honestly cover it.
 *   #9436 (envelope) — discovery bodies READ BY SDKs and codegen, where THIS
 *                      repo owns the shape and the migration is one additive
 *                      key. Ruled INTO the envelope. A vendor-wire body fails
 *                      both conditions: the vendor owns the shape, and no
 *                      one-key migration exists that the vendor's reader
 *                      would survive.
 *   `vendorWire`     — the VENDOR owns the shape and the vendor's client
 *                      reads it. WHO owns and WHO reads the body decide, the
 *                      same axis the other two rulings turned on; age and
 *                      taste decide nothing.
 *
 * A `vendorWire` entry is held exactly the way an `exempt` one is: the same
 * counters, asserted the same way — the boundary is closed at exactly N bodies
 * in exactly these files, a new vendor-shaped body fails the gate until it is
 * declared, and adding or widening an entry in this state is ⛔ MAINTAINER-ONLY
 * (#8435), because it amends a ruling rather than applies one. The `note` is
 * mandatory and structured, not decoration: it must carry the labelled fields
 * `vendor:` (whose wire format this is), `reader:` (the vendor client code
 * that requires the shape) and `partner:` (the vendor-side contract-partner
 * endpoint(s) that answer the same shape). Labels rather than free prose, so
 * every claim names something a later reader can go and re-verify still
 * exists — a vendor-wire entry whose vendor stopped reading the shape is an
 * entry to delete, and the note is what makes that checkable.
 *
 * ## The `const` hoist is the named forbidden move, not a fix
 *
 * Every counter on this surface reads the OBJECT LITERAL at the call site, so
 * hoisting a built body into a `const` and passing the identifier —
 *
 *     const BODY = { session, user };   // the same wire bytes
 *     return c.json(BODY);              // now invisible to every counter
 *
 * — turns the gate green with ZERO wire change. For a body this repo only
 * relays, that invisibility is the design (see above). For a body this repo
 * BUILDS it is the exact state this gate exists to prevent: the repo still
 * owns the shape, and the hoist's only effect is to hide it from the auditor.
 * The move was found, named and refused on PR #10352 (2026-08-21), and the
 * #10554 ruling writes it down here so the next author who hits this class of
 * red finds the prohibition before rediscovering the evasion as a fix: when
 * the red body is a vendor's wire format, the honest paths are the
 * `vendorWire` state (⛔ MAINTAINER-ONLY — stop and escalate, never
 * self-serve) or a byte-clean stop-and-report. The hoist is neither.
 *
 * ## An `exempt` on THIS surface stays COUNTED — unlike surface 1's
 *
 * `hmr-routes.ts` (surface 1) is a whole file that is one dev-only endpoint, so
 * exempting the file and exempting the surface are the same act there, and its
 * counts are not asserted at all.
 *
 * Here they are not the same act. `plugin-auth/src/auth-plugin.ts` builds 49
 * bodies, of which THREE are the ruled `/bootstrap-status` payloads; among the
 * other 46 is the conformant `{ success: true, data: config }` of
 * `/auth/public-config`. A file-level waiver there would stop asserting anything
 * about any of them, so the next bare body added to that file — pre-auth or not
 * — would land in silence. That is precisely the state the ruling exists to end
 * ("neither enveloped nor ruled exempt"), re-entered one file at a time.
 *
 * So an `exempt` entry declares the same counters a `ratchet` does and they are
 * asserted the same way: the boundary is closed at exactly N bodies, in exactly
 * these files. A new pre-auth bare surface fails the gate until it carries its
 * own exempt-with-reason — by being declared at all if it is a new file, or by
 * moving a number and amending a reason if it is inside one of these. That
 * second path widens a ruled boundary and is therefore not an author's to take;
 * the diagnostics mark it `⛔ MAINTAINER-ONLY` (#8435).
 *
 * `ratchet`, `exempt` and `vendorWire` are pairwise exclusive. A count is
 * tracked drift heading for zero, a pre-auth boundary somebody ruled, or a
 * vendor-owned shape somebody ruled; an entry declaring two of them at once
 * says neither, and one body sits on exactly one ruled boundary.
 *
 * Where the rulings are recorded: HERE. This gate names no doc location of its
 * own — the `hmr-routes.ts` precedent's reasoning lives in this file's prose
 * and nowhere else, `content/docs/references/` is generated and must not be
 * hand-edited, and the rulings govern this table rather than the wire format
 * docs. #9389 carries the pre-auth four-prism analysis and the maintainer's
 * acceptance; #10554 and the escalation comment on PR #10352 carry the
 * vendor-wire ruling's.
 */
const HONO_CONTEXT_RECEIVERS = new Set(['c', 'ctx']);

const PLUGIN_ROUTE_MODULES = {
  // ── Conformant ──────────────────────────────────────────────────────────
  //
  // Every hand-built body these emit is the declared envelope. They still build
  // their own — there is no shared Hono sender to route through — so the zeros
  // here mean "nothing you build departs from the contract", not "you build
  // nothing". That is a weaker claim than surface 1's `responses: 0`, and it is
  // the strongest one a hot, sender-less surface can honestly carry.
  'packages/cloud-connection/src/cloud-connection-plugin.ts': {},
  'packages/cloud-connection/src/marketplace-install-local-plugin.ts': {},
  'packages/cloud-connection/src/marketplace-proxy-plugin.ts': {},
  'packages/plugins/plugin-webhooks/src/webhook-outbox-plugin.ts': {},

  // Converted by #9364: the four refusals now answer the declared envelope,
  // `{ success: false, error: { code, message } }`, with the 405's
  // `method`/`path`/`allowed` moved into `error.details`. Conformant, so it
  // joins the zero-entries above — and `@objectstack/http-conformance`'s
  // `NodeHttpServer` mirrors these bodies byte-for-byte, locked cross-adapter
  // by `fallback-seam.conformance.test.ts`.
  'packages/plugins/plugin-hono-server/src/adapter.ts': {},
  // The request-body limit's 413 answer: `requestBodyTooLargeEnvelope`, the
  // declared envelope with the registered `PAYLOAD_TOO_LARGE` code.
  'packages/plugins/plugin-hono-server/src/body-limit.ts': {},

  // Converted by #9364: `{ error: 'environment_not_found', message, hostname }`
  // became the declared envelope with `ENVIRONMENT_NOT_FOUND` in the semantic
  // slot and `hostname` under `error.details`.
  'packages/cli/src/commands/serve.ts': {},

  // Converted by #9436 (maintainer ruling 2026-08-18, option A): the two
  // `{ data }` discovery bodies gained `success: true`. This file's
  // `errorCodeNotString 1` had already been removed by #9364 (the shared
  // `errorJson` wrote the HTTP status into `error.code` and now derives the
  // ADR-0112 member from it through `resolveThrownHttpError`), so this was the
  // file's last counter. The ruling deliberately did NOT extend #9389's
  // pre-auth exemption here: these bodies are read by SDKs and codegen, not by
  // our own shells, and the migration was one key.
  'packages/adapters/hono/src/index.ts': {},

  // [#16569] FIRST AUDIT — swept in by the walk, verdict conformant. The module
  // rebuilds better-auth's `/organization/list-user-invitations` endpoint in place
  // so the listing's verified-address rule is plugin-auth's own, and it
  // BUILDS exactly ONE body: `return ctx.json(pendingInvitations)`. The argument
  // is an IDENTIFIER, so the counters read it as relayed — the same deliberate
  // blindness `inbound-rate-limit.ts` sits behind on surface 4 — and what it names
  // is better-auth's own rows: the vendor's exported
  // `getOrgAdapter(ctx.context, options).listUserInvitations(email)` produces them
  // and the vendor's `status === 'pending'` post-filter narrows them. No shape is
  // minted here, so there is no literal for a counter to read and none to hoist.
  // The three refusals are `throw APIError.*` — the vendor's flat
  // `{ message, code }`, RAISED rather than written — which this surface does not
  // count either; the single countable write is therefore the file's whole visible
  // departure, not a sample of it.
  //
  // Worth keeping distinct from its twin: `admin-impersonate-endpoint.ts` below
  // takes the SAME in-place-rebuild door in this same package and needed the
  // `vendorWire` ruling, because reimplementing that handler turned a relay into a
  // BUILT literal (`ctx.json({ session, user })`) and made a vendor-owned shape
  // visible to the counters. Here the rebuild never re-shapes the body, so nothing
  // became visible and no ruled state applies. Read this `{}` for what it is:
  // nothing this file BUILDS departs from the envelope.
  'packages/plugins/plugin-auth/src/list-user-invitations-verification.ts': {},

  // [#34257] FIRST AUDIT — the one-step invitation acceptance, a better-auth
  // endpoint this repo defines (`POST /organization/accept-invitation-one-step`).
  // Every body it BUILDS is the envelope, `{ success: true, data: { outcome, … } }`;
  // its refusals are `throw APIError.*`, raised rather than written.
  'packages/plugins/plugin-auth/src/invitation-mailbox-proof.ts': {},

  // ── Ratchet: real, tracked, NOT blessed ─────────────────────────────────
  //
  // Measured by #9267 when this surface was added, not chosen. Each entry names
  // the issue that will drive it to zero; every number ticks DOWN only. These
  // are the finding this surface was worth adding for — none of them was
  // visible to any check in the repo before it. #9436 graduated the last
  // ratcheted member (`adapters/hono`, above); the section stays because the
  // next measured drift lands here. `trigger-api` below was measured clean
  // when the surface was added and is a pinned zero, not a ratchet.
  'packages/triggers/trigger-api/src/plugin.ts': {},

  // ── Ruled exempt: the pre-auth bootstrap seam (#9389) ────────────────────
  //
  // Maintainer ruling of 2026-08-17, option B. These three entries were
  // `ratchet`ed under #9364 until that ruling: measured as drift, tracked as
  // drift, and heading for an envelope flip that was never going to be worth its
  // skew window. The ruling settled the direction instead of the schedule, so
  // the classification changes and the NUMBERS DO NOT — the count is what keeps
  // the boundary a closed list rather than a waiver. See the header on why an
  // `exempt` here stays counted where surface 1's does not, and on what the
  // ruling does and does not say.
  //
  // ⛔ No route behaviour changed with this classification, by design: the
  // payloads stay bare and the SPAs keep reading them bare. This is the gate
  // learning a ruled boundary, not the boundary moving.

  // ONE body — `GET|POST /api/v1/runtime/config`, at line 521. objectui's
  // `app-shell/src/runtime-config.ts` reads `body.cloudUrl` / `body.features` /
  // `body.branding` straight off the top level.
  'packages/cloud-connection/src/runtime-config-plugin.ts': {
    unenveloped: 1,
    exempt:
      'pre-auth discovery, ruled outside BaseResponseSchema by design (2026-08-17, #9389 option B): /api/v1/runtime/config is read by the app shell before first paint and before any credential exists, to decide what to boot — at that moment no envelope reader exists in the page to unwrap anything, and the payload is what selects the code that would be it',
  },

  // NINE bodies across three shell-bootstrap routes. Measured here, and NOT what
  // the pre-ruling note said: SIX are `{ authenticated, … }` (`/auth/me/permissions`
  // at 732/802/908/921, `/auth/me/localization` at 934/936) and THREE are
  // `{ apps }` (`/me/apps` at 958/1050/1053). What puts the whole family on the
  // pre-auth side of the boundary is that each route answers an unauthenticated
  // caller in the SAME bare shape it answers an authenticated one — a
  // `{ authenticated: false }` / `{ apps: [] }` body rather than a refusal — so
  // the anonymous case is a first-class answer here, not an error arm.
  'packages/plugins/plugin-hono-server/src/current-user-endpoints.ts': {
    unenveloped: 9,
    exempt:
      'pre-auth bootstrap, ruled outside BaseResponseSchema by design (2026-08-17, #9389 option B): the shell reads /auth/me/permissions, /auth/me/localization and /me/apps to decide what to render, and each answers an unauthenticated caller a bare `{ authenticated: false }` / `{ apps: [] }` instead of refusing — our own shells branch on that top-level field with no unwrap step in between',
  },

  // TWO bodies, both `{ hasOwner: … }` from `/bootstrap-status`, whose own
  // comment states the boundary: "Public, unauthenticated; only returns a
  // boolean so it can be polled before the user has any credentials."
  //
  // [#14157] It was THREE until the handler stopped counting `sys_user` rows.
  // The third body was its no-engine early return, which existed only because
  // the handler resolved the data engine itself; asking
  // `AuthManager.hasBootstrapWindow()` — the same question the admission gate
  // answers, which reports "no window" without an engine — folds that branch
  // into the ordinary answer. Shrinking a ruled exemption needs nobody's leave;
  // it is the widening direction that is MAINTAINER-ONLY.
  //
  // The count is also what keeps this file's OTHER 46 bodies audited — the
  // conformant `{ success: true, data: config }` of `/auth/public-config`
  // among them — instead of one waiver retiring the lot.
  'packages/plugins/plugin-auth/src/auth-plugin.ts': {
    unenveloped: 2,
    exempt:
      'pre-auth bootstrap, ruled outside BaseResponseSchema by design (2026-08-17, #9389 option B): /bootstrap-status is polled by the Account SPA to choose between /login and first-run /setup, by a caller that has no credential to authenticate with yet. What is left is the ordinary answer and the catch-all fallback; the third body — a no-engine early return — went away with #14157 when the handler stopped resolving the engine itself. The rest of this file (~46 bodies) is better-auth\'s own wire format, relayed rather than built, and stays invisible to these counters by design',
  },

  // ── Ruled vendor wire format (2026-08-21, #10554) ────────────────────
  //
  // The state's first and only entry, landing WITH the file it was ruled on
  // (PR #10352) — the machinery arrived from `main` ahead of it because an
  // entry for a file the walk cannot find is an ERROR here (the
  // declared-but-not-found reconciliation in `audit()`). The ruling authorized
  // exactly this one entry; adding or widening any other is
  // ⛔ MAINTAINER-ONLY (#8435) — see the header.

  // ONE body — the success return of `POST /admin/impersonate-user`, at line
  // 254: `ctx.json({ session, user })`. It is the ONLY body this file BUILDS
  // that any counter here reads; the four refusals are
  // `throw APIError.from(…)`, which this surface does not count — so the
  // number is the whole visible departure, not a sample of it.
  //
  // The shape is not this repo's to change. The endpoint replaces
  // better-auth's own handler in place on the `admin` plugin's `endpoints`
  // record and passes the vendor's OpenAPI `metadata` through untouched — a
  // published schema declaring exactly `{ session, user }` — so enveloping
  // the body would contradict the schema this same endpoint serves, on top of
  // breaking the vendor client that parses it and forking from a
  // contract partner that lives entirely on the vendor's side.
  'packages/plugins/plugin-auth/src/admin-impersonate-endpoint.ts': {
    unenveloped: 1,
    vendorWire:
      "better-auth's wire format, ruled outside BaseResponseSchema (2026-08-21, #10554 option A)",
    note:
      'vendor: better-auth (1.7.1) — the body is byte-identical to that release\'s own handler return; ' +
      'reader: authClient.admin.impersonateUser — the vendor client that parses this shape; ' +
      'partner: /admin/stop-impersonating — the contract partner answering the same bare shape, entirely vendor-side',
  },
};

const EXPRESS_RESPONSE_RECEIVERS = new Set(['res']);

/**
 * Surface 4 (#9813, discovered by #9937): modules that write express-style
 * `res.json(…)` responses — the dialect none of the other three surfaces can
 * see. `dispatcher-plugin.ts` served the exact `{ data }` discovery shape #9436
 * was ruled on for a day with no counter anywhere, because it writes through
 * `res` rather than a Hono context and returns nothing to a central sender.
 *
 * ## Discovered, not enumerated — and what that took
 *
 * #9813 shipped this population ENUMERATED, one file named by hand, because a
 * discovery walk needs something the other three surfaces never did: a
 * read/write discriminator. `res.json` is the same spelling in two opposite
 * roles, and the reading one is the majority of it in this repo —
 *
 *     res.json({ success: true, data })      // express WRITE, one argument
 *     const body = await res.json();         // fetch READ, zero arguments
 *
 * — so `discoverExpressRoutes()` keys on TWO facts. The false-positive surface
 * of each was MEASURED on `origin/main` (736cfb14) before this population was
 * widened, because the cost of being wrong here is a gate that reddens on
 * innocent files:
 *
 *   argument count ≥ 1   83 of the 301 `res` `.json(…)` calls under `packages/`
 *                        take no argument, and every one of them is a fetch
 *                        read (`@objectstack/client` alone carries 68). Dropping
 *                        this half sweeps in 13 pure-reader files — 65% of the
 *                        20 files that touch the spelling at all.
 *   receiver `res`       argument count alone is no better: 11 further files
 *                        call `Field.json({ … })`, `t.json(c.name)` or
 *                        `table.json(name)` — object and column DSLs that answer
 *                        no HTTP request, 15 calls of pure noise.
 *
 * Together the two partition the repo cleanly: 218 write calls in 7 files, 83
 * read calls in 13 others, and NOT ONE file mixes them. Zero false positives,
 * measured rather than assumed — which is what made widening this population
 * affordable at all, and what the enumerated table was holding the place for.
 *
 * BOTH express spellings are writes, because the second is where the refusals
 * live: `res.json(body)` (81 calls) and the chained `res.status(400).json(body)`
 * (137). A walk seeing only the bare form would leave the majority of the
 * express ERROR surface invisible while reporting itself green — this gate's own
 * recurring failure, one dialect at a time (#7295, #8884, #9267).
 *
 * ## One population, not two
 *
 * #9937 asked whether `IHttpServer` route modules and generic express-style
 * writers are one population or two. ONE — and not as a preference. This is a
 * source scan, and the repo types its handlers `any` at exactly the seam that
 * would tell the two apart; `query-allowlist.ts` says so in its own signature
 * ("`IHttpRequest`-shaped; `any` because `rest-server.ts` types its handlers
 * that way"). A split by mounting mechanism is not decidable from the source, so
 * a table claiming it would be claiming something nobody checked. The DIALECT is
 * the population instead: whoever writes `res.json(…)` is audited, whether that
 * is a route module, a middleware, or a refusal helper the routes delegate to —
 * and the first walk found one of each. The table is named for the dialect for
 * that reason; it was `IHTTP_ROUTE_MODULES` while it held one hand-named
 * IHttpServer module (#9813).
 *
 * Files already audited as surface 1 are excluded, and so is `SHARED_BUILDER`:
 * both are held there by write-site counts that see these same calls, and no
 * module is governed by two tables at once. That exclusion is why
 * `rest-server.ts` (137 of the write calls), `error-response.ts` and
 * `response-envelope.ts` are absent below rather than unaudited.
 *
 * Entries carry the same counters, `ratchet`/`exempt`/`vendorWire`/`note`
 * grammar and audit (`auditPluginRouteModule`) as PLUGIN_ROUTE_MODULES — one
 * grammar, two receiver dialects. As on every other discovered surface, a file the walk finds and the
 * table does not name is an ERROR, never a default.
 */
const EXPRESS_RESPONSE_MODULES = {
  // ── Conformant ──────────────────────────────────────────────────────────

  // Nine bodies. The two discovery bodies (`/.well-known/objectstack`,
  // unconditional, and the REST-less `${prefix}/discovery` fallback) were
  // enveloped by #9813 under the #9436 maintainer ruling (2026-08-18, option
  // A, inherited with its reason intact: machine-read discovery bodies are
  // the envelope's core constituency and the migration is one additive key —
  // deliberately NOT #9389's pre-auth exemption, whose closed SPA-read list
  // these sites are not on). The two `{ success: false, error: buildApiError(…) }`
  // exits are conformant, and five relayed bodies (`result.body`,
  // `ANONYMOUS_DENY_BODY`, …) are deliberately invisible, as everywhere.
  //
  // The tenth body — the SSE-fallback `res.json({ events })` this entry
  // ratcheted at `unenveloped: 1` — was resolved by #9936 (2026-08-19, option
  // B): the count went to 0 because the JSON literal CEASED TO EXIST, not
  // because it moved to a spelling this scanner cannot count. The fallback
  // now implements the IHttpResponse contract's own prescription (#3607,
  // ADR-0076 OQ#10): the same SSE frames, buffered and delivered through
  // `send()` under the streaming headers — a body outside JSON entirely,
  // pinned byte-identical to the streamed branch by
  // `dispatcher-plugin.streaming-fallback.test.ts`. The sibling dispatch-
  // result writer's write-less fallback (#9961) took the same shape; its old
  // body was a RELAYED `res.json(result.result)` and thus never counted here.
  'packages/runtime/src/dispatcher-plugin.ts': {},

  // [#9937] FIRST AUDIT — swept in by the walk, verdict conformant. Not a route
  // module at all: the inbound rate-limit MIDDLEWARE, which answers 429 itself
  // rather than calling `next()`. Its one hand-built body is
  // `{ success: false, error: buildApiError({ … }) }` — the same door
  // `dispatcher-plugin.ts`'s two conformant exits use, so `error` carries the
  // ADR-0112 `code`/`message` pair by construction. That the counters cannot see
  // INSIDE `buildApiError(…)` (a call, not a literal) is the deliberate
  // relayed-body blindness, so read this `{}` for what it is: nothing this file
  // BUILDS departs from the envelope. It is also the entry that proves the
  // population is a dialect rather than a mounting mechanism — a name-based or
  // route-module-based walk would never have reached a middleware.
  'packages/runtime/src/security/inbound-rate-limit.ts': {},

  // [#27627] FIRST AUDIT, verdict conformant. Not a route module: the send
  // half of the `/meta` reads' body-hash validator, called by
  // `meta-collection-routes.ts` and `meta-item-read-routes.ts`. It BUILDS no
  // body. Its one `res.json(body)` relays the answer the calling route already
  // built (relayed, so invisible here, and still counted in that route's own
  // entry), and its revalidation exit is a bodiless `304` (`status(304).send()`).
  'packages/rest/src/meta-representation-validator.ts': {},

  // [#44544] FIRST AUDIT. Not a route module: the key of a save that may be sent
  // twice, for the two batch doors in `batch-routes.ts`. Its own refusals go
  // through `sendError`. Its two `res.json(…)` relay the error body that
  // `handleRouteError` built (invisible here), the second with the retry fields
  // or `failedOperation` added beside `error` and `code`. That body is the flat
  // dialect tracked under #9559: converting it must take this file along.
  'packages/rest/src/save-once.ts': {},

  // ── Ratchet: real, tracked, NOT blessed ─────────────────────────────────
  //
  // [#9937] FIRST AUDIT, both entries. The two shared query-parameter refusal
  // helpers `rest-server.ts` delegates to. They are the reason this surface had
  // to grow a walk rather than a longer hand-written list: neither is a route
  // module, neither follows the `*-routes.ts` convention, both were invisible to
  // every one of this gate's four surfaces, and both write a REST body a client
  // reads. Nobody would have thought to enumerate them — which is the whole
  // argument of #9267 and #7295, arriving a third time.
  //
  // What is counted is one body each, and it is one key from conformant: the
  // 400 they write is ADR-0112-NESTED already (`error: { code, message }`, the
  // reference shape `security-suggested-bindings-envelope.test.ts` pins the rest
  // of the family onto) but carries no `success`, so `unwrapResponse` hands it
  // to callers raw. Measured at first audit, not chosen, and it ticks DOWN only.
  'packages/rest/src/query-allowlist.ts': {
    unenveloped: 1,
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    note: 'the one 400 `refuseUnknownQueryParams` writes — `{ error: { code: VALIDATION_ERROR, message } }`, nested per ADR-0112 but with no `success` flag above it',
  },
  'packages/rest/src/query-multiplicity.ts': {
    unenveloped: 1,
    ratchet: '#9559 (option 1: convert onto the shared sendOk/sendError)',
    note: 'the one 400 `refuseRepeatedQueryParams` writes — `{ error: { code: VALIDATION_ERROR, message } }`, nested per ADR-0112 but with no `success` flag above it',
  },
};

/**
 * Count the ways one plugin-route module's hand-built Hono bodies depart from
 * the declared envelope.
 *
 * Only `<ctx>.json(<objectLiteral>, …)` is judged — see the header on why
 * relayed bodies are deliberately invisible here.
 *
 * `receivers` names the identifiers that count as a response receiver. The
 * default is the Hono pair; passing `EXPRESS_RESPONSE_RECEIVERS` reads the
 * express-style `res.json(…)` dialect instead (#9813) — same body grammar,
 * different receiver, so the counters and their meanings are shared.
 *
 * A zero-argument call on one of those receivers is a READ (`await res.json()`),
 * counted as `reads` and judged as nothing — the discriminator that let surface
 * 4 become a walk (#9937). See it inline below for what the argument count buys
 * and why nothing else can decide it.
 *
 * @param {string} source TypeScript source text.
 * @param {string} fileName reported in sites.
 * @param {Set<string>} receivers identifiers judged as response receivers.
 * @returns {{bodies: number, reads: number, unenveloped: number, errorWithoutMessage: number, errorCodeNotString: number, strayKeys: number, stringError: number, siblingCode: number, sites: Record<string, string[]>, readSites: string[]}}
 */
export function scanHonoRouteSource(source, fileName = 'plugin.ts', receivers = HONO_CONTEXT_RECEIVERS) {
  const sf = parseSourceFile(fileName, source);
  const found = {
    bodies: 0,
    // Zero-argument `.json()` calls on the SAME receivers: reads, never writes.
    // Reported so the discriminator's REJECT direction is positively observable
    // — `bodies: 0` alone cannot tell "this file only reads" from "this receiver
    // never appears", and a discriminator only ever checked in the accept
    // direction is the vacuity this gate keeps finding in others (#9937).
    reads: 0,
    unenveloped: 0, errorWithoutMessage: 0, errorCodeNotString: 0,
    strayKeys: 0, stringError: 0, siblingCode: 0,
    sites: {
      unenveloped: [], errorWithoutMessage: [], errorCodeNotString: [],
      strayKeys: [], stringError: [], siblingCode: [],
    },
    readSites: [],
  };
  const line = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const hit = (key, node) => { found[key] += 1; found.sites[key].push(`${fileName}:${line(node)}`); };

  /**
   * The receiver identifier a `.json(…)` call is written on, or `undefined`.
   *
   * Two spellings, and the second is not optional: `res.status(400).json(body)`
   * is where the express refusals live (137 of the 218 express write calls under
   * `packages/` — see the surface-4 header), so a scanner that saw only the bare
   * receiver would count the successes and miss the errors.
   *
   *   `res.json(body)`              — the receiver IS the identifier
   *   `res.status(400).json(body)`  — one chained setter stands between them
   *
   * The chained form is matched on shape rather than on a list of setter names:
   * over-matching here can only add a call on a receiver this dialect already
   * claims, and under-matching is the failure this whole surface exists to end.
   */
  const receiverName = (expr) => {
    if (ts.isIdentifier(expr)) return expr.text;
    if (
      ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression) &&
      ts.isIdentifier(expr.expression.expression)
    ) return expr.expression.expression.text;
    return undefined;
  };

  /** `res.status(404).json(body)` names its status in the chain, not as arg 2. */
  const chainedStatusArg = (expr) => (
    ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression) &&
    expr.expression.name.text === 'status'
  ) ? expr.arguments[0] : undefined;

  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'json' &&
      receivers.has(receiverName(node.expression.expression))
    ) {
      // ── The read/write discriminator (#9937) ──────────────────────────────
      //
      // `res.json` is one spelling for two opposite acts, and the identifiers
      // are byte-identical:
      //
      //     res.json({ success: true, data })   // express WRITE, one argument
      //     const body = await res.json();      // fetch READ, zero arguments
      //
      // ARGUMENT COUNT decides, and nothing else can: the receiver name is the
      // same, `await` is optional on the read (14 of the repo's reads are not
      // awaited in place), and a type-directed answer is not available to a
      // source scan whose subjects are typed `any`. Measured across `packages/`
      // before this surface was widened to a walk: 83 zero-argument calls, every
      // one of them a fetch read, and no file mixing the two.
      if (node.arguments.length === 0) {
        found.reads += 1;
        found.readSites.push(`${fileName}:${line(node)}`);
        ts.forEachChild(node, visit);
        return;
      }
      found.bodies += 1;
      const arg = node.arguments[0];
      // A relayed body (an identifier, a call, a member access) is not one this
      // repo built — see the header.
      if (arg && ts.isObjectLiteralExpression(arg)) {
        const topKeys = new Set();
        let errorInit;
        let successInit;
        for (const prop of arg.properties) {
          if (ts.isShorthandPropertyAssignment(prop)) { topKeys.add(prop.name.text); continue; }
          if (ts.isSpreadAssignment(prop)) continue;
          if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) continue;
          topKeys.add(prop.name.text);
          if (prop.name.text === 'error') errorInit = prop.initializer;
          if (prop.name.text === 'success') successInit = prop.initializer;
        }

        // A body with no `success` at all is wholly off-envelope. Counted ONCE
        // here rather than again per stray key: one defect, one number.
        if (!topKeys.has('success')) {
          hit('unenveloped', node);
        } else if ([...topKeys].some((k) => !['success', 'data', 'error', 'meta'].includes(k))) {
          hit('strayKeys', node);
        }

        if (errorInit) {
          // The pre-#3675 dialect: `error` is a bare string.
          if (
            ts.isStringLiteral(errorInit) || ts.isTemplateExpression(errorInit) ||
            ts.isNoSubstitutionTemplateLiteral(errorInit)
          ) hit('stringError', node);

          // The #7035 dialect: `code` beside `error` rather than inside it.
          if (topKeys.has('code')) hit('siblingCode', node);

          if (ts.isObjectLiteralExpression(errorInit)) {
            const errKeys = new Map();
            for (const p of errorInit.properties) {
              // A shorthand `{ code }` stands for `code: code` — record the
              // implied identifier, or the status-carrying form below is
              // invisible in exactly the spelling that ships it.
              if (ts.isShorthandPropertyAssignment(p)) { errKeys.set(p.name.text, p.name); continue; }
              if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name)) errKeys.set(p.name.text, p.initializer);
            }
            // `message` is REQUIRED by ApiErrorSchema. Only judged where the
            // producer declared a failure — a conditional `error` on a body
            // whose `success` is computed is not a failure body statically.
            const declaresFailure = successInit && successInit.kind === ts.SyntaxKind.FalseKeyword;
            if (declaresFailure && !errKeys.has('message')) hit('errorWithoutMessage', node);

            // `error.code` carrying the HTTP STATUS rather than a semantic code.
            // Two syntactically decidable forms, and no others — a guess about
            // what an arbitrary expression evaluates to is not something a
            // source scan can honestly make:
            //   1. a numeric literal:  `error: { code: 404 }`
            //   2. the SAME identifier that is passed as this call's status
            //      argument: `c.json({ error: { message, code } }, code)`. That
            //      one is the shape `packages/adapters/hono` ships, and the
            //      shorthand is why a value-blind scan sees nothing wrong.
            const codeInit = errKeys.get('code');
            // `c.json(body, code)` puts the status second; the express chain
            // puts it in `res.status(code)`. Same defect, two spellings.
            const statusArg = node.arguments[1] ?? chainedStatusArg(node.expression.expression);
            if (codeInit && ts.isNumericLiteral(codeInit)) {
              hit('errorCodeNotString', node);
            } else if (
              codeInit && ts.isIdentifier(codeInit) &&
              statusArg && ts.isIdentifier(statusArg) &&
              statusArg.text === codeInit.text
            ) {
              hit('errorCodeNotString', node);
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** The counters a plugin-route module is held to. All tick DOWN only. */
const PLUGIN_ROUTE_COUNTERS = {
  unenveloped: 'the body carries no `success` flag at all — `unwrapResponse` hands it to callers raw',
  errorWithoutMessage: '`error` has no `message`, so `body.error.message` reads `undefined`',
  errorCodeNotString: '`error.code` is a number — ApiErrorSchema declares a string enum there',
  strayKeys: 'a top-level key outside `success`/`data`/`error`/`meta` — the payload belongs under `data`',
  stringError: '`error` is a bare string, so `body.error.message` reads `undefined`',
  siblingCode: '`code` sits beside `error` rather than inside it, so `body.error.code` reads `undefined`',
};

/**
 * What a diagnostic has to say differently per receiver dialect: the table the
 * author must edit, and the write the walk saw. Everything else about the audit
 * — the counters, the ratchet/exempt grammar, the #8435 authority rule — is one
 * mechanism over both, which is why `auditPluginRouteModule` takes this rather
 * than being copied per surface (#9937).
 */
const HONO_SURFACE = {
  table: 'PLUGIN_ROUTE_MODULES',
  writes: 'Hono responses (`c.json(…)`)',
  kind: 'plugin-route module',
};

const EXPRESS_SURFACE = {
  table: 'EXPRESS_RESPONSE_MODULES',
  writes: 'express-style responses (`res.json(…)` / `res.status(…).json(…)`)',
  kind: 'express-style response module',
};

/**
 * The #8435 authority token. Byte-identical to every instrumented gate's const.
 *
 * Widening a `ratchet` and widening an `exempt` are both remedies that EXPAND a
 * registry which only ever shrinks, and the second is the sharper case: an
 * `exempt` boundary is a maintainer's ruling, so an author who raises its number
 * has amended the ruling rather than applied it.
 */
const RATCHET_AUTHORITY_MARKER = '⛔ MAINTAINER-ONLY';

/**
 * The three labelled fields a `vendorWire` note must carry (2026-08-21 ruling,
 * #10554): whose wire format this is, which vendor client code requires the
 * shape, and which vendor-side endpoint(s) answer the same shape. Labels
 * rather than free prose, so each claim names something a later reader can go
 * and re-verify still exists — see the surface-3 header.
 */
const VENDOR_WIRE_NOTE_FIELDS = ['vendor:', 'reader:', 'partner:'];

/** Does a `vendorWire` note name all three parties the ruling requires? */
const vendorWireNoteConforms = (note) =>
  VENDOR_WIRE_NOTE_FIELDS.every((label) => note.toLowerCase().includes(label));

/**
 * Classify one plugin-route module against its declaration.
 *
 * Pure on purpose — it takes the declaration and the scan result rather than
 * reading the filesystem, and that is what lets the self-test drive the property
 * this table exists to hold. The closed-list guarantee the #9389 ruling names
 * ("any NEW pre-auth bare surface must carry its own exempt-with-reason entry to
 * pass") is a property of the TABLE, not of the scanner: `scanHonoRouteSource`
 * will happily count a new bare body, and whether that is a failure depends
 * entirely on what is declared for the file. A self-test that only drove the
 * scanner would be asserting the easy half.
 *
 * @param {string} file      repo-relative path
 * @param {object|undefined} declared its declaring table's entry, if any
 * @param {object} got       `scanHonoRouteSource` output for it
 * @param {{table: string, writes: string, kind: string}} surface which receiver
 *        dialect's table is speaking — see `HONO_SURFACE` / `EXPRESS_SURFACE`.
 * @returns {string[]} problems, empty when the module is in order
 */
export function auditPluginRouteModule(file, declared, got, surface = HONO_SURFACE) {
  const problems = [];

  if (!declared) {
    problems.push(
      `${file}\n    NOT DECLARED. This file writes ${surface.writes}, so it is a\n` +
      `    ${surface.kind} — add it to ${surface.table} in\n` +
      `    scripts/check-route-envelope.mjs. If every body it BUILDS is the declared\n` +
      `    envelope, declare {}. If some are not, declare the CURRENT counts plus a\n` +
      `    \`ratchet\` naming the issue that will fix them, and a \`note\` saying what they\n` +
      `    are — never leave a response-emitting module unaudited.\n` +
      `    A pre-auth discovery/bootstrap payload is the one class that is ruled rather\n` +
      `    than tracked (#9389, 2026-08-17). It is a CLOSED list of files, so a new one\n` +
      `    does not inherit the ruling by resembling it: declaring the counts plus an\n` +
      `    \`exempt\` reason is how it joins, and that is ${RATCHET_AUTHORITY_MARKER} —\n` +
      `    a maintainer widens a ruled boundary, an author enveloping the body does not\n` +
      `    need anyone's leave.\n` +
      `    A body this repo BUILDS whose shape is a VENDOR's wire format — required by\n` +
      `    that vendor's own client library — is the other ruled class (2026-08-21,\n` +
      `    #10554): it joins by declaring the counts plus a \`vendorWire\` reason and a\n` +
      `    \`note\` naming \`vendor:\` / \`reader:\` / \`partner:\`, and that too is\n` +
      `    ${RATCHET_AUTHORITY_MARKER}. Hoisting the body literal into a \`const\` so\n` +
      `    these counters read it as relayed is the named forbidden move, not a third\n` +
      `    path — see the header of scripts/check-route-envelope.mjs.`,
    );
    return problems;
  }

  // Tracked drift and a ruled boundary are different claims about the same
  // number, and an entry asserting both asserts neither. The three states are
  // pairwise exclusive — see the header.
  if (declared.ratchet && declared.exempt) {
    problems.push(
      `${file}\n    declares both \`ratchet\` and \`exempt\` — those are exclusive.\n` +
      `    A ratchet says "this is drift and it is heading for zero"; an exempt says\n` +
      `    "this was ruled outside the envelope and is staying". Pick the one that is\n` +
      `    true. See the header of scripts/check-route-envelope.mjs.`,
    );
  }
  if (declared.vendorWire && declared.ratchet) {
    problems.push(
      `${file}\n    declares both \`vendorWire\` and \`ratchet\` — those are exclusive.\n` +
      `    A ratchet asserts a conversion that is coming; a vendor-wire declaration\n` +
      `    (2026-08-21, #10554) asserts the vendor owns the shape and a conversion can\n` +
      `    never honestly happen — enveloping it would break the vendor client that\n` +
      `    reads it. Pick the one that is true. See the header of\n` +
      `    scripts/check-route-envelope.mjs.`,
    );
  }
  if (declared.vendorWire && declared.exempt) {
    problems.push(
      `${file}\n    declares both \`vendorWire\` and \`exempt\` — those are exclusive.\n` +
      `    They are different rulings over different populations: \`exempt\` is #9389's\n` +
      `    pre-auth bootstrap boundary (2026-08-17, our own shells before any credential\n` +
      `    exists), \`vendorWire\` is the vendor wire-format boundary (2026-08-21,\n` +
      `    #10554, a vendor-owned shape a vendor client requires). One body sits on\n` +
      `    exactly one ruled boundary — cite the ruling that actually covers it.`,
    );
  }

  for (const [key, what] of Object.entries(PLUGIN_ROUTE_COUNTERS)) {
    const want = declared[key] ?? 0;
    if (got[key] === want) continue;
    const sites = got.sites[key].map((s) => s.slice(s.lastIndexOf(':') + 1)).join(', ') || '(none)';

    if (got[key] > want) {
      problems.push(
        declared.vendorWire
          ? `${file}\n    ${key}: found ${got[key]}, declared ${want} — a NEW body outside the envelope\n` +
            `    in a module whose departures are RULED vendor wire format.\n` +
            `    ${what}.\n` +
            `    A vendor-wire declaration is a CLOSED list of the bodies that were measured\n` +
            `    when the ruling was made (2026-08-21, #10554), not a standing waiver over\n` +
            `    this file. If this body is NOT a shape a vendor's client library requires,\n` +
            `    the ruling does not reach it: emit\n` +
            `    { success: false, error: { code, message } } with an ADR-0112 code, and no\n` +
            `    number here moves. If it IS one, widening the boundary to cover it is\n` +
            `    ${RATCHET_AUTHORITY_MARKER}, NOT a co-equal option — raising this count\n` +
            `    amends a maintainer ruling, so it is a decision to take to the maintainer\n` +
            `    rather than a fix to apply. And hoisting the body literal into a \`const\`\n` +
            `    so these counters read it as relayed is not a third path: it turns the\n` +
            `    gate green with zero wire change, and it is the named forbidden move —\n` +
            `    see the header of scripts/check-route-envelope.mjs.\n` +
            `    (vendorWire: ${declared.vendorWire})\n` +
            `    Lines: ${sites}`
          : declared.exempt
          ? `${file}\n    ${key}: found ${got[key]}, declared ${want} — a NEW body outside the envelope\n` +
            `    in a module whose departures are RULED rather than tracked.\n` +
            `    ${what}.\n` +
            `    A ruled exemption is a CLOSED list of the bodies that were measured when the\n` +
            `    ruling was made, not a standing waiver over this file. If this body is NOT a\n` +
            `    pre-auth discovery/bootstrap payload, the ruling does not reach it: emit\n` +
            `    { success: false, error: { code, message } } with an ADR-0112 code, and no\n` +
            `    number here moves. If it IS one, widening the boundary to cover it is\n` +
            `    ${RATCHET_AUTHORITY_MARKER}, NOT a co-equal option — raising this count and\n` +
            `    amending the reason amends a maintainer ruling (#9389, 2026-08-17), so it is\n` +
            `    a decision to take to the maintainer rather than a fix to apply.\n` +
            `    (exempt: ${declared.exempt})\n` +
            `    Lines: ${sites}`
          : `${file}\n    ${key}: found ${got[key]}, declared ${want} — a NEW non-conforming body.\n` +
            `    ${what}.\n` +
            `    Emit the envelope BaseResponseSchema declares —\n` +
            `    { success: false, error: { code, message } } — with \`code\` a member of the\n` +
            `    ADR-0112 vocabulary. Raising the declared number is not the fix.\n` +
            (declared.ratchet ? `    (ratchet for ${declared.ratchet})\n` : '') +
            `    Lines: ${sites}`,
      );
      continue;
    }

    problems.push(
      declared.vendorWire
        ? `${file}\n    ${key}: found ${got[key]}, declared ${want} — ${want - got[key]} fewer than pinned.\n` +
          `    A vendor-wire declaration is an exact enumeration, so this is a body the\n` +
          `    reason still describes and the file no longer emits. Lower the count to\n` +
          `    ${got[key]} and amend the \`vendorWire\` reason and \`note\` to match what is left` +
          (got[key] === 0 ? `, or drop the entry entirely — nothing departs from the envelope here any more` : '') + `.\n` +
          `    Shrinking a ruled boundary needs nobody's leave; it is the widening\n` +
          `    direction that is ${RATCHET_AUTHORITY_MARKER}.\n` +
          `    Lines: ${sites}`
        : declared.exempt
        ? `${file}\n    ${key}: found ${got[key]}, declared ${want} — ${want - got[key]} fewer than pinned.\n` +
          `    A ruled exemption is an exact enumeration, so this is a body the reason still\n` +
          `    describes and the file no longer emits. Lower the count to ${got[key]} and amend\n` +
          `    the \`exempt\` reason to match what is left` +
          (got[key] === 0 ? `, or drop the entry entirely — nothing departs from the envelope here any more` : '') + `.\n` +
          `    Shrinking a ruled boundary needs nobody's leave; it is the widening direction\n` +
          `    that is ${RATCHET_AUTHORITY_MARKER}.\n` +
          `    Lines: ${sites}`
        : `${file}\n    ${key}: found ${got[key]}, declared ${want} — ${want - got[key]} fewer than pinned.\n` +
          `    That is progress, and banking it is the other half of the ratchet: lower the\n` +
          `    declared number to ${got[key]} in ${surface.table} so the ground cannot be\n` +
          `    given back` + (got[key] === 0 ? ` (and drop the \`ratchet\`/\`note\` if this was the last one)` : ``) + `.\n` +
          (declared.ratchet ? `    (ratchet for ${declared.ratchet})\n` : '') +
          `    Lines: ${sites}`,
    );
  }

  const pinned = Object.keys(PLUGIN_ROUTE_COUNTERS).reduce((n, k) => n + (declared[k] ?? 0), 0);

  if (pinned > 0 && !declared.ratchet && !declared.exempt && !declared.vendorWire) {
    problems.push(
      `${file}\n    pins ${pinned} non-conforming body/bodies with neither a \`ratchet\` nor a\n` +
      `    ruled \`exempt\`/\`vendorWire\` reason.\n` +
      `    A pinned count is tracked drift or a ruled boundary — never a blessing that\n` +
      `    arrived by itself. Name the issue that will drive it to zero, or write the\n` +
      `    reason it is outside the envelope.`,
    );
  }
  if (pinned > 0 && declared.ratchet && !declared.note) {
    problems.push(
      `${file}\n    pins ${pinned} non-conforming body/bodies with no \`note\`.\n` +
      `    Say what they are, so the next reader can tell tracked drift from a shape\n` +
      `    somebody decided was fine.`,
    );
  }
  // The vendor-wire note is the ruling's own mandate (2026-08-21, #10554), and
  // it is structured so the claim stays re-checkable: each labelled party is
  // something a later reader can go and verify still exists.
  if (declared.vendorWire && !declared.note) {
    problems.push(
      `${file}\n    declares \`vendorWire\` with no \`note\`.\n` +
      `    The ruling (2026-08-21, #10554) makes the note mandatory: it must name the\n` +
      `    vendor, the vendor client reader that requires the shape, and the\n` +
      `    contract-partner endpoint(s), as \`vendor: …; reader: …; partner: …\`.\n` +
      `    A vendor-wire body with none of the three named is unverifiable — nobody\n` +
      `    can re-check that the vendor's client still reads this shape.`,
    );
  } else if (declared.vendorWire && !vendorWireNoteConforms(declared.note)) {
    problems.push(
      `${file}\n    declares \`vendorWire\` with a \`note\` that does not name all three parties.\n` +
      `    The note must carry the labelled fields \`vendor:\` (whose wire format this\n` +
      `    is), \`reader:\` (the vendor client code that requires the shape) and\n` +
      `    \`partner:\` (the vendor-side contract-partner endpoint(s) answering the same\n` +
      `    shape). Labels, not free prose, so the triple stays greppable and\n` +
      `    re-checkable.\n` +
      `    (note: ${declared.note})`,
    );
  }
  // An exemption with nothing to exempt reads as a standing waiver over whatever
  // this file emits next — which is the file-level shape the #9389 ruling was
  // deliberately not given (see the header).
  if (declared.exempt && pinned === 0) {
    problems.push(
      `${file}\n    declares \`exempt\` but pins no non-conforming body.\n` +
      `    An exemption over nothing is a waiver over whatever this file emits next: the\n` +
      `    counters would stop meaning anything here the moment a bare body appeared. A\n` +
      `    module that departs from the envelope in no way these counters can see is\n` +
      `    conformant — declare {}.`,
    );
  }
  // The same standing-waiver shape, spelled with the other ruled state.
  if (declared.vendorWire && pinned === 0) {
    problems.push(
      `${file}\n    declares \`vendorWire\` but pins no non-conforming body.\n` +
      `    A vendor-wire declaration over nothing is a waiver over whatever this file\n` +
      `    emits next: the counters would stop meaning anything here the moment a bare\n` +
      `    body appeared. A module that departs from the envelope in no way these\n` +
      `    counters can see is conformant — declare {}.`,
    );
  }

  return problems;
}

/**
 * Files that write a response in one receiver dialect, found by PARSING rather
 * than by name — see the header on why.
 *
 * One walk serves surfaces 3 and 4 (#9937). That is not tidiness: the express
 * population spent #9813 enumerated, and the argument for widening it was that
 * it should be protected the way the Hono one already was. Two copies of the
 * walk would let those two claims drift apart silently — the first divergence
 * being a blind spot in whichever copy nobody edited.
 *
 * `governedElsewhere` names the files another table already holds, so no module
 * is governed by two tables at once.
 *
 * `readers` is the discriminator's REJECT side, reported rather than discarded.
 * A walk can only ever show its accept side in a green run — the files it swept
 * in — and a discriminator seen from one side is the vacuity this gate exists to
 * refuse. These are the files where the same receiver calls `.json()` with NO
 * argument: fetch readers, deliberately not swept in. If the discriminator ever
 * stopped telling the two apart, they would arrive as undeclared modules and the
 * gate would go red naming them, so the number is a live control and not a
 * decoration.
 *
 * @param {Set<string>} receivers the receiver identifiers this dialect writes on
 * @param {(rel: string) => boolean} governedElsewhere files to leave out
 * @returns {{writers: string[], readers: string[], readCalls: number}}
 */
function discoverResponseWriters(receivers, governedElsewhere) {
  const writers = [];
  const readers = [];
  let readCalls = 0;
  const skip = new Set(['node_modules', 'dist', 'build', '.turbo', '.next', 'coverage']);
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      if (skip.has(entry)) continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) { walk(full); continue; }
      if (!entry.endsWith('.ts') || entry.endsWith('.d.ts')) continue;
      if (entry.includes('.test.') || entry.includes('.conformance.')) continue;
      const rel = relative(ROOT, full).split(sep).join('/');
      if (governedElsewhere(rel)) continue;
      const source = readFileSync(full, 'utf8');
      // Cheap text pre-filter, then the AST decides. The pre-filter can only
      // over-select (a mention in a comment), never under-select a real call.
      if (!source.includes('.json(')) continue;
      const got = scanHonoRouteSource(source, rel, receivers);
      if (got.bodies > 0) writers.push(rel);
      else if (got.reads > 0) { readers.push(rel); readCalls += got.reads; }
    }
  };
  walk(join(ROOT, 'packages'));
  return { writers: writers.sort(), readers: readers.sort(), readCalls };
}

/** Surface 3: the plugin-mounted Hono routes (#9267). */
function discoverHonoRoutes() {
  return discoverResponseWriters(
    HONO_CONTEXT_RECEIVERS,
    (rel) => declarationFor(MODULES, rel) !== undefined,
  ).writers;
}

/**
 * Surface 4: the express-style `res.json(…)` writers (#9813 enumerated, #9937
 * walked). `SHARED_BUILDER` is excluded alongside surface 1's modules — its two
 * write sites are pinned there exactly, and they are `res.status(…).json(…)`
 * calls this dialect would otherwise claim a second time.
 */
function discoverExpressRoutes() {
  return discoverResponseWriters(
    EXPRESS_RESPONSE_RECEIVERS,
    (rel) => declarationFor(MODULES, rel) !== undefined || rel === SHARED_BUILDER.file,
  );
}

/**
 * Count the envelope-relevant facts in one module's source.
 *
 * @param {string} source TypeScript source text.
 * @returns {{responses: number, ok: number, err: number, privateOk: number, stringError: number, siblingCode: number, sites: string[], stringErrorSites: string[], siblingCodeSites: string[]}}
 */
export function scanSource(source, fileName = 'module.ts') {
  const sf = parseSourceFile(fileName, source);
  const found = {
    responses: 0, ok: 0, err: 0, privateOk: 0, stringError: 0, siblingCode: 0,
    sites: [], stringErrorSites: [], siblingCodeSites: [],
  };

  /** `req.json()` / `c.req.json()` read a request body — not a response write. */
  const isRequestRead = (expr) => {
    const recv = expr.expression;
    if (ts.isIdentifier(recv)) return REQUEST_RECEIVERS.has(recv.text);
    // `c.req.json()` — the receiver is itself a property access ending in `req`.
    if (ts.isPropertyAccessExpression(recv)) return REQUEST_RECEIVERS.has(recv.name.text);
    return false;
  };

  const line = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  const visit = (node) => {
    // Response write sites: `<something>.json(...)`, excluding request reads.
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'json' &&
      !isRequestRead(node.expression)
    ) {
      found.responses += 1;
      found.sites.push(`${fileName}:${line(node)}`);

      // Facts that only mean something at the ROOT of a response body, so they
      // are read off this call's own object literal rather than the whole module.
      const arg = node.arguments[0];
      if (arg && ts.isObjectLiteralExpression(arg)) {
        // Every key written at the TOP of this body. Shorthand counts: the
        // dialect `{ error: msg, code: 'X' }` and the dialect `{ error, code }`
        // are the same body written two ways, and rest-server.ts writes both.
        const topKeys = new Set();
        for (const prop of arg.properties) {
          if (ts.isShorthandPropertyAssignment(prop)) {
            topKeys.add(prop.name.text);
            continue;
          }
          if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) continue;
          const key = prop.name.text;
          topKeys.add(key);
          const init = prop.initializer;
          // `error` as a bare string — the pre-#3675 dialect.
          if (
            key === 'error' &&
            (ts.isStringLiteral(init) || ts.isTemplateExpression(init) ||
              ts.isNoSubstitutionTemplateLiteral(init))
          ) {
            found.stringError += 1;
            found.stringErrorSites.push(`${fileName}:${line(node)}`);
          }
          // A literal `ok` is a second word for `success` only where it could BE
          // the flag: a sibling of `success` at the top of the body. The same
          // literal inside `data` is payload — `data: { ok: true }` is what a
          // revoke endpoint legitimately returns, and the dispatcher twin
          // (`runtime/src/domains/share-links.ts`) has always returned it (#3983).
          if (key === 'ok' && (init.kind === ts.SyntaxKind.TrueKeyword || init.kind === ts.SyntaxKind.FalseKeyword)) {
            found.privateOk += 1;
          }
        }

        // The second dialect (#7035): `code` as a SIBLING of `error` instead of
        // a key inside it. Read off this body's own top level for the same
        // reason `ok` is — the envelope puts the code inside `error`, so a
        // `code` one level down (`data: { code }`, or the conformant
        // `error: { code, message }`) is not this dialect at all. What makes it
        // worth a counter of its own is that `stringError` cannot stand in for
        // it: most of these carry a computed message, so the pair is invisible
        // to every count this gate had before #7295.
        if (topKeys.has('error') && topKeys.has('code')) {
          found.siblingCode += 1;
          found.siblingCodeSites.push(`${fileName}:${line(node)}`);
        }
      }
    }

    // The `success` flag counts ANYWHERE in the module, unlike `ok` above: it is
    // the envelope's own flag wherever the body gets built, including the
    // `const body = { success: true, data }; res.json(body)` form that a
    // call-local scan cannot see.
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === 'success') {
      if (node.initializer.kind === ts.SyntaxKind.TrueKeyword) found.ok += 1;
      if (node.initializer.kind === ts.SyntaxKind.FalseKeyword) found.err += 1;
    }

    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/**
 * Count hand-built response literals in one dispatcher domain's source.
 *
 * `response: { … }` is hand-built; `response: deps.success(…)` is not. Comments
 * and strings are not tokens, so quoting either form in prose cannot move the
 * count.
 *
 * Only a `response` that is a sibling of `handled` counts — that pair IS the
 * `HttpDispatcherResult`. A payload field that happens to be named `response`
 * (`deps.success({ response: … })`) is data, not a response, and the self-test
 * pins the difference: matching the key alone counted it.
 *
 * @param {string} source TypeScript source text.
 * @returns {{handBuilt: number, sites: string[]}}
 */
export function scanDomainSource(source, fileName = 'domain.ts') {
  const sf = parseSourceFile(fileName, source);
  const found = { handBuilt: 0, sites: [] };

  const isDispatcherResult = (obj) =>
    ts.isObjectLiteralExpression(obj) &&
    obj.properties.some(
      (p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === 'handled',
    );

  const visit = (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'response' &&
      ts.isObjectLiteralExpression(node.initializer) &&
      isDispatcherResult(node.parent)
    ) {
      found.handBuilt += 1;
      found.sites.push(`${fileName}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** Domain handler files, by basename. */
function discoverDomains() {
  return readdirSync(join(ROOT, DISPATCHER_DOMAIN_DIR))
    .filter((n) => n.endsWith('.ts') && !n.endsWith('.d.ts') && !n.includes('.test.') && !n.includes('.conformance.'))
    .sort();
}

/**
 * Files that answer REST but are not named `*-routes.ts`, by basename.
 *
 * The convention is the discovery surface, so anything outside it is invisible
 * until it is named here — which is not a hypothetical cost. `rest-server.ts`
 * was outside for as long as this gate has existed (#7295), while being the
 * largest response-emitting file in the repo; the header's promise that "a
 * module nobody thought to convert still gets audited" only holds over the
 * files the walk can see. Adding a name here is cheap; the module then has to
 * appear in `MODULES` or the audit fails, which is the point.
 */
const OFF_CONVENTION_MODULES = new Set([
  // Registers its routes from a plugin entry point rather than a route module.
  'i18n-service-plugin.ts',
  // The dispatcher's own server. Audited `dialectOnly` — see the header.
  'rest-server.ts',
  // [#8850] `rest-server.ts`'s ADR-0112 error/fault-classification prologue, moved
  // to its own module. It answers no route itself, but it owns the two doors every
  // route catch exits through (`sendError` / `handleRouteError`), so it emits REST
  // bodies and belongs in the audit. Named here the same day the module was created
  // — the extraction is exactly the event this list exists to survive.
  'error-response.ts',
]);

/** Recursively collect candidate route-module paths under `packages/`. */
function discover() {
  const out = [];
  const skip = new Set(['node_modules', 'dist', 'build', '.turbo', '.next', 'coverage']);
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      if (skip.has(entry)) continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) { walk(full); continue; }
      if (!entry.endsWith('.ts') || entry.endsWith('.d.ts')) continue;
      if (entry.includes('.test.') || entry.includes('.conformance.')) continue;
      // The repo's naming convention for a route registrar, plus the files that
      // emit REST bodies without following it.
      if (entry.endsWith('-routes.ts') || OFF_CONVENTION_MODULES.has(entry)) {
        out.push(relative(ROOT, full).split(sep).join('/'));
      }
    }
  };
  walk(join(ROOT, 'packages'));
  return out.sort();
}

/**
 * The two non-conforming error dialects, and what each one costs a consumer.
 *
 * These are the only keys a `dialectOnly` module is held to, and the only ones
 * that ratchet in one direction — see the header.
 */
const DIALECTS = {
  stringError: {
    sites: 'stringErrorSites',
    what: '`error` is a bare string, so `body.error.message` reads `undefined`',
  },
  siblingCode: {
    sites: 'siblingCodeSites',
    what: '`code` sits beside `error` rather than inside it, so `body.error.code` reads `undefined`',
  },
};

/** Keys a `dialectOnly` module must NOT declare — every one of them moves with the write-site list. */
const NON_DIALECT_KEYS = ['responses', 'ok', 'err', 'privateOk'];

/**
 * Audit a module held to dialect facts only: a one-directional ratchet on
 * `stringError` and `siblingCode`, and nothing else.
 *
 * @param {string} file            repo-relative path
 * @param {object} declared        its `MODULES` entry
 * @param {object} got             `scanSource` output for it
 * @param {string[]} problems      collector, appended in place
 */
function auditDialectOnly(file, declared, got, problems) {
  // A `dialectOnly` entry that also pins write sites is the ratchet #7295
  // rejected, re-entered one key at a time. Refuse it here rather than let the
  // table drift back into a number nobody can keep green.
  for (const key of NON_DIALECT_KEYS) {
    if (declared[key] !== undefined) {
      problems.push(
        `${file}\n    declares dialectOnly AND \`${key}\` — those are exclusive.\n` +
        `    dialectOnly exists because this module's write-site count moves under\n` +
        `    edits that are not envelope drift. Pin the dialects or convert the module;\n` +
        `    do not pin both. See the header of scripts/check-route-envelope.mjs.`,
      );
    }
  }
  if (!declared.ratchet) {
    problems.push(
      `${file}\n    declares dialectOnly with no \`ratchet\`.\n` +
      `    A pinned dialect count is tracked drift, not a blessing — name the issue\n` +
      `    that will drive it to zero.`,
    );
  }

  for (const [key, dialect] of Object.entries(DIALECTS)) {
    const want = declared[key];
    if (want === undefined) {
      problems.push(
        `${file}\n    dialectOnly but declares no \`${key}\` baseline.\n` +
        `    Both dialects are asserted for such a module; a missing one is a dialect\n` +
        `    nobody is counting. Measure it and enter the number.`,
      );
      continue;
    }
    if (got[key] === want) continue;

    // Line numbers only: the file is named on the line above, and a dialect
    // ratchet lists tens of sites where `responses` lists one or two.
    const sites = got[dialect.sites].map((s) => s.slice(s.lastIndexOf(':') + 1)).join(', ') || '(none)';
    problems.push(
      got[key] > want
        ? `${file}\n    ${key}: found ${got[key]}, declared ${want} — a NEW non-conforming body.\n` +
          `    ${dialect.what}.\n` +
          `    This ratchet only ticks DOWN: build the body through sendOk/sendError from\n` +
          `    @objectstack/types (packages/types/src/response-envelope.ts), or put the code\n` +
          `    and message inside \`error\`. Raising the declared number is not the fix.\n` +
          `    (ratchet for ${declared.ratchet})\n` +
          `    Lines: ${sites}`
        : `${file}\n    ${key}: found ${got[key]}, declared ${want} — ${want - got[key]} fewer than pinned.\n` +
          `    That is progress, and banking it is the other half of the ratchet: lower the\n` +
          `    declared number to ${got[key]} in MODULES so the ground cannot be given back.\n` +
          `    (ratchet for ${declared.ratchet})\n` +
          `    Lines: ${sites}`,
    );
  }
}

/**
 * ── The declared-vs-discovered correspondence (#11920) ───────────────────────
 *
 * Every surface below reconciles what the walk DISCOVERED against what a table
 * DECLARES, in both directions, and both directions turn on one question: does
 * this discovered key correspond to that declared key? The answer is EXACT
 * equality, and these two functions are the only place that is decided.
 *
 * They are extracted rather than inlined because a correspondence rule cannot
 * be watched by the production run. Green here means the finding set is empty;
 * loosening the correspondence can only SHRINK that set; and the empty set is
 * the fixed point of shrinking. So on a clean tree — where every discovered
 * module already has an exact declaration — the live verdict is identical
 * before and after the rule breaks. Measured on `f7b25c546`, one ablation per
 * site, each mutation confirmed on disk (anchor 1→0, marker 0→1) before any
 * reading was taken, every one loosening exact equality to a basename credit:
 *
 *   MODULES[file]                    production 0 GREEN   --self-test 0 GREEN
 *   PLUGIN_ROUTE_MODULES[file]       production 0 GREEN   --self-test 0 GREEN
 *   EXPRESS_RESPONSE_MODULES[file]   production 0 GREEN   --self-test 0 GREEN
 *   DISPATCHER_DOMAINS[name]         production 0 GREEN   --self-test 0 GREEN
 *   the three reverse `includes`     production 0 GREEN   --self-test 0 GREEN
 *   MODULES[rel] (surface routing)   production 0 GREEN   --self-test 0 GREEN
 *
 * Positive control, same harness, same gate, a different mutation: narrowing
 * `discover()`'s convention so some modules stop being discovered reddens the
 * production run (exit 1) while `--self-test` stays green. So the double-greens
 * above are a property of THIS rule, not of a harness that cannot red.
 *
 * The future failure they let through is not hypothetical: a route module that
 * MOVES to another package keeping its file name. Under a loosened
 * correspondence the old declaration's counts are silently credited to the new
 * path, and both findings — `NOT DECLARED` for the new path and `declared …
 * but not found` for the old one — disappear at the same moment, each one
 * covering for the other's absence. That is #10534's defect class (a census
 * scoring `/admin/sso/register` accounted-for on the strength of
 * `/admin/sso/register-saml`) one level up: a correspondence with no right
 * boundary. `--self-test` supplies the adversarial population a clean tree by
 * construction cannot contain, and is the only instrument this rule has.
 */

/**
 * The declaration a discovered key is credited with — by EXACT key.
 *
 * `Object.hasOwn` rather than a bare index read: a table is data, so a key that
 * happens to name something on `Object.prototype` must answer `undefined` and
 * not a truthy inherited function. No route path can be spelled `constructor`,
 * which is precisely why the boundary is pinned in `--self-test` instead of
 * being left to the shape of today's population.
 *
 * @param {Record<string, object>} table  a declaration table
 * @param {string} key                    repo-relative path, or a basename for the domain table
 * @returns {object | undefined}
 */
/**
 * [#31923] Files OUTSIDE `DISPATCHER_DOMAIN_DIR` that build a dispatcher
 * domain's responses, by repo-relative path. The `/actions` door's admitted
 * sequence moved to `packages/runtime/src/action-dispatch.ts` (shared with MCP
 * `run_action` and the `dispatchAction` export), and with it the door's two
 * api-forward relays. A file listed here is scanned with the domain scanner and
 * held to its declared count exactly as a domain is, so moving a body out of
 * `domains/` cannot move it out of this census. ⛔ A path that disappears is an
 * error, never a silent skip.
 */
const DISPATCHER_SHARED_FILES = {
  'packages/runtime/src/action-dispatch.ts': {
    handBuilt: 2,
    note: 'the two answers of the `/actions` same-origin api forward (#27506), moved here from `domains/actions.ts`: the 2xx relay (`deps.success` spread) and the non-2xx relay (`apiErrorResponse` for an enveloped refusal, else `deps.error`, spread), which must carry the target\'s Set-Cookie / set-auth-token / set-admin-session-token headers (neither helper takes any); every body is the helper\'s own declared envelope',
  },
};

/**
 * Problems for the shared files a dispatcher domain's responses are built in.
 * `read(path)` answers the source text, or `null` when the path is not there.
 *
 * @param {Record<string, {handBuilt: number, note?: string}>} table
 * @param {(path: string) => string | null} read
 * @returns {string[]}
 */
export function auditDispatcherSharedFiles(table, read) {
  const problems = [];
  for (const [file, declared] of Object.entries(table)) {
    const source = read(file);
    if (source === null) {
      problems.push(`${file}\n    declared in DISPATCHER_SHARED_FILES but not found — moved or deleted? Update the table.`);
      continue;
    }
    const got = scanDomainSource(source, file);
    if (got.handBuilt !== declared.handBuilt) {
      problems.push(
        `${file}\n    handBuilt: found ${got.handBuilt}, declared ${declared.handBuilt}` +
        (got.handBuilt > declared.handBuilt
          ? `\n    A dispatcher response is being assembled by hand in this shared file instead of\n` +
            `    returned as a \`deps.*\` envelope. If that is deliberate, raise the count and say\n` +
            `    which kind in \`note\`. Sites: ${got.sites.join(', ')}`
          : `\n    Fewer than declared — if a hand-built response moved onto \`deps.*\`, lower the count.`),
      );
    }
    if (declared.handBuilt > 0 && !declared.note) {
      problems.push(`${file}\n    declares handBuilt: ${declared.handBuilt} with no \`note\`.`);
    }
  }
  return problems;
}

export function declarationFor(table, key) {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/**
 * The other direction: declared keys the walk did not find, by EXACT key.
 *
 * Order follows the table's own key order, so a diagnostic reads in the order
 * the table is written.
 *
 * @param {Record<string, object>} table
 * @param {string[]} discovered
 * @returns {string[]}
 */
export function unfoundDeclarations(table, discovered) {
  const found = new Set(discovered);
  return Object.keys(table).filter((key) => !found.has(key));
}

function audit() {
  const problems = [];
  const discovered = discover();

  for (const file of discovered) {
    const declared = declarationFor(MODULES, file);
    if (!declared) {
      problems.push(
        `${file}\n    NOT DECLARED. Add it to MODULES in scripts/check-route-envelope.mjs.\n` +
        `    If it emits the envelope through the shared sendOk/sendError from\n` +
        `    @objectstack/types, declare { responses: 0, ok: 0, err: 0 }. If it still\n` +
        `    drifts, declare its CURRENT counts plus a \`ratchet\` naming the issue that\n` +
        `    will fix it — never leave a route module unaudited.`,
      );
      continue;
    }
    if (declared.exempt) continue;

    const got = scanSource(readFileSync(join(ROOT, file), 'utf8'), file);

    if (declared.dialectOnly) {
      auditDialectOnly(file, declared, got, problems);
      continue;
    }

    const want = { privateOk: 0, stringError: 0, siblingCode: 0, ...declared };

    for (const key of ['responses', 'ok', 'err', 'privateOk', 'stringError', 'siblingCode']) {
      if (got[key] !== want[key]) {
        problems.push(
          `${file}\n    ${key}: found ${got[key]}, declared ${want[key]}` +
          (key === 'responses' && got[key] > want[key]
            ? `\n    A route is building its own body instead of calling the shared envelope` +
              `\n    helper. Import { sendOk, sendError } from '@objectstack/types' rather than` +
              `\n    writing the shape again — see packages/types/src/response-envelope.ts.` +
              `\n    Write sites: ${got.sites.join(', ')}`
            : '') +
          (want.ratchet ? `\n    (ratchet for ${want.ratchet} — the declared numbers pin current drift)` : ''),
        );
      }
    }
  }

  for (const file of unfoundDeclarations(MODULES, discovered)) {
    problems.push(`${file}\n    declared in MODULES but not found — moved or deleted? Update the table.`);
  }

  // ── The shared builder every zero above depends on ────────────────────────
  let sharedSource;
  try {
    sharedSource = readFileSync(join(ROOT, SHARED_BUILDER.file), 'utf8');
  } catch {
    problems.push(
      `${SHARED_BUILDER.file}\n    the shared envelope builder is MISSING. Every route module declares\n` +
      `    0 write sites because this file holds them; without it nothing pins the\n` +
      `    envelope's shape at all. Restore it, or update SHARED_BUILDER if it moved.`,
    );
  }
  if (sharedSource !== undefined) {
    const got = scanSource(sharedSource, SHARED_BUILDER.file);
    for (const [key, want] of Object.entries(SHARED_BUILDER.counts)) {
      if (got[key] !== want) {
        problems.push(
          `${SHARED_BUILDER.file}\n    ${key}: found ${got[key]}, declared ${want}\n` +
          `    This is the ONE writer for every route module's bodies. A third write site\n` +
          `    here is a third dialect for all of them at once; a missing one means a half\n` +
          `    of the envelope nobody emits. Sites: ${got.sites.join(', ') || '(none)'}`,
        );
      }
    }
  }

  // ── The dispatcher domains ────────────────────────────────────────────────
  const domains = discoverDomains();

  for (const name of domains) {
    const declared = declarationFor(DISPATCHER_DOMAINS, name);
    if (!declared) {
      problems.push(
        `${DISPATCHER_DOMAIN_DIR}/${name}\n    NOT DECLARED. Add it to DISPATCHER_DOMAINS in\n` +
        `    scripts/check-route-envelope.mjs. A domain that answers only through the\n` +
        `    \`deps.*\` helpers declares { handBuilt: 0 }; any hand-built response needs a\n` +
        `    \`note\` saying which of the four kinds it is.`,
      );
      continue;
    }
    const got = scanDomainSource(readFileSync(join(ROOT, DISPATCHER_DOMAIN_DIR, name), 'utf8'), name);
    if (got.handBuilt !== declared.handBuilt) {
      problems.push(
        `${DISPATCHER_DOMAIN_DIR}/${name}\n    handBuilt: found ${got.handBuilt}, declared ${declared.handBuilt}` +
        (got.handBuilt > declared.handBuilt
          ? `\n    A handler is assembling its own response instead of returning a \`deps.*\`\n` +
            `    envelope. If that is deliberate (a status or header the helper cannot\n` +
            `    express, or a body this dispatcher only relays), raise the count and say\n` +
            `    which in \`note\`. Sites: ${got.sites.join(', ')}`
          : `\n    Fewer than declared — if a hand-built response moved onto \`deps.*\`, lower\n` +
            `    the count (and drop the \`ratchet\` if that was the drift it named).`) +
        (declared.ratchet ? `\n    (ratchet for ${declared.ratchet} — the declared count pins current drift)` : ''),
      );
    }
    if (declared.handBuilt > 0 && !declared.note) {
      problems.push(
        `${DISPATCHER_DOMAIN_DIR}/${name}\n    declares handBuilt: ${declared.handBuilt} with no \`note\`.\n` +
        `    A hand-built response has to say why it is not a \`deps.*\` call.`,
      );
    }
  }

  for (const name of unfoundDeclarations(DISPATCHER_DOMAINS, domains)) {
    problems.push(
      `${DISPATCHER_DOMAIN_DIR}/${name}\n    declared in DISPATCHER_DOMAINS but not found — moved or deleted?`,
    );
  }

  // [#31923] The shared files a domain's responses are built in.
  problems.push(...auditDispatcherSharedFiles(DISPATCHER_SHARED_FILES, (file) => {
    try { return readFileSync(join(ROOT, file), 'utf8'); } catch { return null; }
  }));

  // ── The plugin-mounted Hono routes (#9267) ────────────────────────────────
  const honoRoutes = discoverHonoRoutes();

  for (const file of honoRoutes) {
    const declared = declarationFor(PLUGIN_ROUTE_MODULES, file);
    // An `exempt` module is still SCANNED and still COUNTED — the ruling closed
    // a list of bodies, not a list of files. See the header.
    const got = declared
      ? scanHonoRouteSource(readFileSync(join(ROOT, file), 'utf8'), file)
      : null;
    problems.push(...auditPluginRouteModule(file, declared, got));
  }

  for (const file of unfoundDeclarations(PLUGIN_ROUTE_MODULES, honoRoutes)) {
    problems.push(
      `${file}\n    declared in PLUGIN_ROUTE_MODULES but no longer writes a Hono response —\n` +
      `    moved, deleted, or converted? Update the table.`,
    );
  }

  // ── The express-style `res.json(…)` writers (#9813, walked by #9937) ──────
  const expressWalk = discoverExpressRoutes();
  const expressRoutes = expressWalk.writers;
  const expressScans = {};

  for (const file of expressRoutes) {
    const declared = declarationFor(EXPRESS_RESPONSE_MODULES, file);
    const got = declared
      ? scanHonoRouteSource(readFileSync(join(ROOT, file), 'utf8'), file, EXPRESS_RESPONSE_RECEIVERS)
      : null;
    if (got) expressScans[file] = got;
    problems.push(...auditPluginRouteModule(file, declared, got, EXPRESS_SURFACE));
  }

  for (const file of unfoundDeclarations(EXPRESS_RESPONSE_MODULES, expressRoutes)) {
    problems.push(
      `${file}\n    declared in EXPRESS_RESPONSE_MODULES but no longer writes an express-style\n` +
      `    response (\`res.json(…)\` / \`res.status(…).json(…)\`) — moved, deleted, or\n` +
      `    converted? Update the table. A zero-argument \`res.json()\` is a fetch READ and\n` +
      `    never counted, so a file that became a client rather than a server lands here.`,
    );
  }

  if (problems.length) {
    console.error('✗ Route-envelope conformance (#3843)\n');
    for (const p of problems) console.error('  ' + p + '\n');
    console.error(
      'Every REST body must be built in ONE place per surface, in the envelope\n' +
      'BaseResponseSchema declares — the shared sendOk / sendError in\n' +
      '@objectstack/types for route modules, or a dispatcher domain\'s deps.* helpers.\n' +
      'See scripts/check-route-envelope.mjs.',
    );
    process.exit(1);
  }

  const entries = Object.entries(MODULES);
  const exempt = entries.filter(([, m]) => m.exempt);
  const ratcheted = entries.filter(([, m]) => m.ratchet);
  const conformant = discovered.length - exempt.length - ratcheted.length;
  console.log(
    `✓ Route-envelope conformance — ${discovered.length} route module(s) audited: ` +
    `${conformant} conformant, ${ratcheted.length} ratcheted, ${exempt.length} exempt`,
  );
  console.log(
    `  all bodies written by ${SHARED_BUILDER.file} ` +
    `(${SHARED_BUILDER.counts.responses} write sites, pinned)`,
  );
  for (const [file, m] of ratcheted) {
    console.log(
      `  ⚠ ratchet ${m.ratchet}: ${file} ` +
      (m.dialectOnly
        ? `(dialect facts only — stringError ${m.stringError}, siblingCode ${m.siblingCode}; ticks down only, write sites NOT pinned)`
        : '(pinned at current drift, not conformant)'),
    );
  }
  for (const [file, m] of exempt) {
    console.log(`  – exempt: ${file} — ${m.exempt}`);
  }

  const dEntries = Object.entries(DISPATCHER_DOMAINS);
  const dRatcheted = dEntries.filter(([, m]) => m.ratchet);
  const helperOnly = dEntries.filter(([, m]) => m.handBuilt === 0);
  console.log(
    `✓ Dispatcher domains — ${domains.length} audited: ` +
    `${helperOnly.length} helper-only, ${dEntries.length - helperOnly.length} with declared hand-built responses ` +
    `(${dRatcheted.length} ratcheted)`,
  );
  for (const [name, m] of dRatcheted) {
    console.log(`  ⚠ ratchet ${m.ratchet}: ${DISPATCHER_DOMAIN_DIR}/${name} — ${m.note}`);
  }

  const pEntries = Object.entries(PLUGIN_ROUTE_MODULES);
  const pRatcheted = pEntries.filter(([, m]) => m.ratchet);
  const pExempt = pEntries.filter(([, m]) => m.exempt);
  const pVendor = pEntries.filter(([, m]) => m.vendorWire);
  const totalBodies = honoRoutes.reduce(
    (n, f) => n + scanHonoRouteSource(readFileSync(join(ROOT, f), 'utf8'), f).bodies, 0,
  );
  console.log(
    `✓ Plugin-mounted Hono routes — ${honoRoutes.length} module(s) audited, ` +
    `${totalBodies} hand-built body/bodies (count reported, NOT pinned): ` +
    `${honoRoutes.length - pRatcheted.length - pExempt.length - pVendor.length} conformant, ` +
    `${pRatcheted.length} ratcheted, ${pExempt.length} exempt, ${pVendor.length} vendor-wire`,
  );
  const pCounts = (m) => Object.keys(PLUGIN_ROUTE_COUNTERS)
    .filter((k) => m[k]).map((k) => `${k} ${m[k]}`).join(', ');
  for (const [file, m] of pRatcheted) {
    console.log(`  ⚠ ratchet ${m.ratchet}: ${file} (${pCounts(m)}; ticks down only) — ${m.note}`);
  }
  // The counts belong in the exempt line too: an exemption here is a closed
  // enumeration, and printing it without its number would report the ruling as
  // the file-level waiver it deliberately is not. Same for vendor-wire below.
  for (const [file, m] of pExempt) {
    console.log(`  – exempt, closed at ${pCounts(m)}: ${file} — ${m.exempt}`);
  }
  for (const [file, m] of pVendor) {
    console.log(`  – vendor wire, closed at ${pCounts(m)}: ${file} — ${m.vendorWire} (${m.note})`);
  }

  const iEntries = Object.entries(EXPRESS_RESPONSE_MODULES);
  const iRatcheted = iEntries.filter(([, m]) => m.ratchet);
  const iExempt = iEntries.filter(([, m]) => m.exempt);
  const iVendor = iEntries.filter(([, m]) => m.vendorWire);
  const iBodies = Object.values(expressScans).reduce((n, s) => n + s.bodies, 0);
  console.log(
    `✓ Express-style response modules — ${expressRoutes.length} module(s) discovered and audited ` +
    `(walked, not enumerated — #9937), ` +
    `${iBodies} hand-built body/bodies (count reported, NOT pinned): ` +
    `${iEntries.length - iRatcheted.length - iExempt.length - iVendor.length} conformant, ` +
    `${iRatcheted.length} ratcheted, ${iExempt.length} exempt, ${iVendor.length} vendor-wire`,
  );
  for (const [file, m] of iRatcheted) {
    console.log(`  ⚠ ratchet ${m.ratchet}: ${file} (${pCounts(m)}; ticks down only) — ${m.note}`);
  }
  for (const [file, m] of iExempt) {
    console.log(`  – exempt, closed at ${pCounts(m)}: ${file} — ${m.exempt}`);
  }
  for (const [file, m] of iVendor) {
    console.log(`  – vendor wire, closed at ${pCounts(m)}: ${file} — ${m.vendorWire} (${m.note})`);
  }
  // The reject side of the discriminator, printed because a walk can otherwise
  // only ever show what it swept IN — see `discoverResponseWriters`.
  console.log(
    `  read/write discriminator: ${expressWalk.readers.length} file(s) skipped as fetch readers ` +
    `(${expressWalk.readCalls} zero-argument \`res.json()\` call(s), none swept in)`,
  );
}

// ── Self-test ────────────────────────────────────────────────────────────────
// Both cases below are regressions the regex predecessor actually had.

// Returned by `selfTest()` only after its verdict is printed. The dispatch
// refuses anything else: a `return` that leaves the function above that line
// prints nothing and still exits 0 — a self-test that never finished, reported
// as one that passed (#13798).
const SELF_TEST_VERDICT = 'check-route-envelope self-test reached its verdict';

function selfTest() {
  // The battery ledger this self-test's floor is evaluated against (#13489).
  // `battery()` opens a battery; every assertion below is attributed to the one
  // most recently opened, so a section that stops running stops registering and
  // names ITSELF at the floor rather than going quiet.
  const batterySeen = new Map();
  let openBattery = null;
  const battery = (name) => {
    openBattery = name;
  };
  const registerCase = () => {
    const b = openBattery ?? UNATTRIBUTED_BATTERY;
    batterySeen.set(b, (batterySeen.get(b) ?? 0) + 1);
  };
  battery('(1) A `//` inside a string truncated the rest of the line for the regex');

  const assert = (cond, msg) => { registerCase(); if (!cond) { console.error('✗ self-test: ' + msg); process.exit(1); } };

  const sound = `
    function sendError(res, s, code, message) { res.status(s).json({ success: false, error: { code, message } }); }
    function sendOk(res, data) { res.json({ success: true, data }); }
    http.get('/a', (q, res) => sendOk(res, { a: 1 }));
    http.get('/b', (q, res) => sendError(res, 404, 'NOPE', 'gone'));
  `;
  let r = scanSource(sound);
  assert(r.responses === 2 && r.ok === 1 && r.err === 1, `sound module → ${JSON.stringify(r)}`);

  // The shape every route module has had since #3973: the builders live in
  // @objectstack/types, so the module itself writes NOTHING. This is the state
  // the MODULES table now declares, and the reason it declares zeros.
  r = scanSource(`
    import { sendOk, sendError } from '@objectstack/types';
    http.get('/a', (q, res) => sendOk(res, { a: 1 }));
    http.post('/b', (q, res) => sendOk(res, { b: 2 }, 201));
    http.get('/c', (q, res) => sendError(res, 404, 'RESOURCE_NOT_FOUND', 'gone'));
  `);
  assert(
    r.responses === 0 && r.ok === 0 && r.err === 0,
    `a fully consolidated module must scan to zero → ${JSON.stringify(r)}`,
  );

  // …and a module that consolidated MOST of its bodies is exactly what the
  // zeros are for: one hand-rolled body moves the count off zero and fails.
  r = scanSource(`
    import { sendOk } from '@objectstack/types';
    http.get('/a', (q, res) => sendOk(res, { a: 1 }));
    http.get('/b', (q, res) => res.status(200).json({ success: true, data: { b: 2 } }));
  `);
  assert(
    r.responses === 1 && r.ok === 1,
    `one hand-rolled body among helper calls must be seen → ${JSON.stringify(r)}`,
  );

  // (1) A `//` inside a string truncated the rest of the line for the regex
  // version, hiding the response write after it.
  r = scanSource(`const base = 'http://local'; res.json({ success: true, data });`);
  assert(r.responses === 1, `url-in-string must not hide the write site → ${JSON.stringify(r)}`);

  // (2) `c.req.json()` READS a request. The regex version counted it as two
  // unenveloped responses in hmr-routes.ts.
  battery('(2) `c.req.json()` READS a request. The regex version counted it as two');
  r = scanSource(`const body = await c.req.json(); const b2 = await req.json();`);
  assert(r.responses === 0, `request reads must not count as responses → ${JSON.stringify(r)}`);

  // Comments quoting both dialects are not code paths.
  r = scanSource(`
    /* Was: res.status(404).json({ error: 'not_found' }); and { ok: true } */
    // res.json({ success: true, data });
    ${sound}
  `);
  assert(r.responses === 2 && r.privateOk === 0 && r.stringError === 0, `comments counted → ${JSON.stringify(r)}`);

  // The pre-#3675 bare-string error.
  r = scanSource(`res.status(503).json({ error: 'datasource_admin_unavailable' });`);
  assert(r.stringError === 1, `bare-string error not caught → ${JSON.stringify(r)}`);

  // ── The sibling-`code` dialect (#7035, counted since #7295) ───────────────
  // A top-level `code` NEXT TO `error` instead of inside it. Same failure as
  // the bare string one key over: `body.error.code` reads `undefined`.
  battery('The sibling-`code` dialect (#7035, counted since #7295)');
  r = scanSource(`res.status(400).json({ error: 'Batch too large', code: 'BATCH_TOO_LARGE' });`);
  assert(
    r.siblingCode === 1 && r.stringError === 1,
    `sibling code not caught → ${JSON.stringify(r)}`,
  );
  // Order is not the fact — rest-server.ts writes the pair both ways round —
  // and a COMPUTED message is the common case, which is exactly why
  // `stringError` cannot stand in for this counter.
  r = scanSource(`res.status(403).json({ code: 'PERMISSION_DENIED', error: msg.replace(/^X:/, '') });`);
  assert(
    r.siblingCode === 1 && r.stringError === 0,
    `a computed message must not hide the sibling code → ${JSON.stringify(r)}`,
  );
  // Shorthand is the same dialect written shorter — the form #7295 quoted.
  r = scanSource(`res.status(500).json({ error, code });`);
  assert(r.siblingCode === 1, `shorthand sibling code not caught → ${JSON.stringify(r)}`);
  // NEGATIVE: the declared envelope nests both keys inside `error`, so the
  // conformant body — the one the shared sendError writes — is not this dialect.
  // If this ever counted, every module in the table would fail at once.
  r = scanSource(`res.status(404).json({ success: false, error: { code: 'GONE', message: 'gone' } });`);
  assert(r.siblingCode === 0, `the conformant nested code counted → ${JSON.stringify(r)}`);
  // NEGATIVE: one level down is payload, not the envelope — the same reasoning
  // that keeps `ok` inside `data` from counting as a second success word.
  r = scanSource(`res.json({ success: true, data: { error: 'row 3 failed', code: 'BAD_ROW' } });`);
  assert(r.siblingCode === 0, `a code inside data counted → ${JSON.stringify(r)}`);
  // NEGATIVE: `code` on its own is an ordinary payload key (a locale, a status,
  // a country). Only the PAIR is the dialect.
  r = scanSource(`res.json({ success: true, code: 'en-GB' });`);
  assert(r.siblingCode === 0, `a lone code counted → ${JSON.stringify(r)}`);
  // NEGATIVE: prose quoting the dialect is not a code path — the table above
  // quotes it, and must not move anyone's count.
  r = scanSource(`
    /* Was: res.status(400).json({ error: 'nope', code: 'NOPE' }); */
    // res.json({ error, code });
    ${sound}
  `);
  assert(r.siblingCode === 0, `commented-out sibling code counted → ${JSON.stringify(r)}`);

  // A literal `ok` at the top of a body is a second success word.
  r = scanSource(`res.json({ ok: true, key });`);
  assert(r.privateOk === 1, `literal ok not caught → ${JSON.stringify(r)}`);
  // A COMPUTED one is a domain verdict that happens to share the name —
  // `POST /external/validate` reports `ok: results.every(r => r.ok)`.
  r = scanSource(`sendOk(res, { ok: results.every((x) => x.ok), results });`);
  assert(r.privateOk === 0, `computed ok must be left alone → ${JSON.stringify(r)}`);
  // …and a literal one INSIDE `data` is payload, not a competing flag. Both
  // forms below are what a conformant revoke endpoint returns (#3983); the
  // `responses`/`ok`/`err` counts stay the real guarantee that the two writers
  // are the enveloped ones.
  r = scanSource(`res.json({ success: true, data: { ok: true } });`);
  assert(r.privateOk === 0 && r.ok === 1, `nested ok is payload → ${JSON.stringify(r)}`);
  r = scanSource(`${sound}\nhttp.delete('/c', (q, res) => sendOk(res, { ok: true }));`);
  assert(
    r.privateOk === 0 && r.responses === 2 && r.ok === 1 && r.err === 1,
    `ok passed as a helper's data must not count → ${JSON.stringify(r)}`,
  );

  // ── Dispatcher domains ────────────────────────────────────────────────────
  // A domain that answers only through the helpers hand-builds nothing.
  battery('Dispatcher domains');
  let d = scanDomainSource(`
    if (m === 'GET') return { handled: true, response: deps.success(rows) };
    if (m === 'DELETE') return { handled: true, response: deps.success({ ok: true }) };
    return { handled: true, response: deps.routeNotFound('/x') };
  `);
  assert(d.handBuilt === 0, `helper-only domain → ${JSON.stringify(d)}`);

  // An assembled literal is what the count is for — this is how /share-links
  // carried a duplicate `link` beside `data` unseen (#4038).
  d = scanDomainSource(`return { handled: true, response: { status: 201, body: { success: true, data: link, link } } };`);
  assert(d.handBuilt === 1, `hand-built response not caught → ${JSON.stringify(d)}`);

  // Both forms in one file, counted once each.
  d = scanDomainSource(`
    if (a) return { handled: true, response: deps.success(x) };
    if (b) return { handled: true, response: { status: 405, headers: { Allow: 'GET' }, body } };
    return { handled: true, response: { status: 200, body: { agents: [] } } };
  `);
  assert(d.handBuilt === 2, `mixed domain miscounted → ${JSON.stringify(d)}`);

  // Prose quoting either form is not code — the note fields in the table above
  // quote both, and must not move anyone's count.
  d = scanDomainSource(`
    /* was: response: { status: 200, body: { agents: [] } } — see #4053 */
    // return { handled: true, response: { status: 201, body } };
    return { handled: true, response: deps.success(x) };
  `);
  assert(d.handBuilt === 0, `commented-out responses counted → ${JSON.stringify(d)}`);

  // A nested `response` key inside a payload is not a response assignment.
  d = scanDomainSource(`return { handled: true, response: deps.success({ response: { status: 'queued' } }) };`);
  assert(d.handBuilt === 0, `a data field named response must not count → ${JSON.stringify(d)}`);

  // ── Plugin-mounted Hono routes (#9267) ────────────────────────────────────
  // Every case below is a shape measured in the repo when this surface was
  // added, not an invented one.
  // ── Dispatcher shared files (#31923) ──────────────────────────────────────
  // A response body moved out of `domains/` is still counted where it went.
  battery('Dispatcher shared files (#31923)');
  assert(
    Object.prototype.hasOwnProperty.call(DISPATCHER_SHARED_FILES, 'packages/runtime/src/action-dispatch.ts'),
    'the /actions sequence file is not in the shared-file census',
  );
  {
    const RELAY = `return { handled: true, response: { ...deps.success(x), ...relayed } };`;
    const one = { 'pkg/shared.ts': { handBuilt: 0 } };
    let p = auditDispatcherSharedFiles(one, () => RELAY);
    assert(p.length === 1 && /handBuilt: found 1, declared 0/.test(p[0]), `an undeclared relay in a shared file must red → ${JSON.stringify(p)}`);
    p = auditDispatcherSharedFiles({ 'pkg/shared.ts': { handBuilt: 1, note: 'a relay' } }, () => RELAY);
    assert(p.length === 0, `a declared relay must be green → ${JSON.stringify(p)}`);
    p = auditDispatcherSharedFiles({ 'pkg/shared.ts': { handBuilt: 1 } }, () => RELAY);
    assert(p.length === 1 && /with no `note`/.test(p[0]), `a count without a note must red → ${JSON.stringify(p)}`);
    p = auditDispatcherSharedFiles(one, () => null);
    assert(p.length === 1 && /not found/.test(p[0]), `a declared path that is gone must red, never skip → ${JSON.stringify(p)}`);
  }

  battery('Plugin-mounted Hono routes (#9267)');

  // The conformant body: nothing to report, and the write site is still seen.
  let p = scanHonoRouteSource(`
    return c.json({ success: false, error: { code: 'UNAUTHENTICATED', message: 'Sign in.' } }, 401);
  `);
  assert(
    p.bodies === 1 && p.unenveloped === 0 && p.errorWithoutMessage === 0 &&
    p.strayKeys === 0 && p.stringError === 0 && p.siblingCode === 0 && p.errorCodeNotString === 0,
    `a conformant Hono body must report nothing → ${JSON.stringify(p)}`,
  );

  // The #9267 finding itself: `error` with no `message`. ApiErrorSchema requires
  // it, so `body.error.message` read `undefined` on eight cloud-connection exits.
  p = scanHonoRouteSource(`return c.json({ success: false, error: { code: 'ENVIRONMENT_NOT_FOUND' } }, 404);`);
  assert(p.errorWithoutMessage === 1, `a message-less error not caught → ${JSON.stringify(p)}`);

  // A body with no `success` at all — counted ONCE, not again per stray key.
  p = scanHonoRouteSource(`return c.json({ cloudUrl, features, branding });`);
  assert(
    p.unenveloped === 1 && p.strayKeys === 0,
    `a bare payload must count once as unenveloped → ${JSON.stringify(p)}`,
  );

  // …while a body that IS trying to be an envelope and leaks a key counts as
  // strayKeys, not unenveloped. The two are exclusive on purpose.
  p = scanHonoRouteSource(`return c.json({ success: true, data: link, link });`);
  assert(
    p.strayKeys === 1 && p.unenveloped === 0,
    `a leaked payload key must count as strayKeys → ${JSON.stringify(p)}`,
  );

  // Both pre-existing dialects reach this door too.
  p = scanHonoRouteSource(`return c.json({ error: 'Not found' }, 404);`);
  assert(p.stringError === 1 && p.unenveloped === 1, `bare-string error at this door → ${JSON.stringify(p)}`);
  p = scanHonoRouteSource(`return c.json({ error: 'Method Not Allowed', code: 'METHOD_NOT_ALLOWED', method }, 405);`);
  assert(p.siblingCode === 1, `sibling code at this door → ${JSON.stringify(p)}`);

  // `error.code` carrying the HTTP STATUS. The literal form…
  p = scanHonoRouteSource(`return c.json({ success: false, error: { message, code: 404 } }, 404);`);
  assert(p.errorCodeNotString === 1, `a numeric error.code not caught → ${JSON.stringify(p)}`);
  // …and the SHORTHAND form that actually ships (packages/adapters/hono). This
  // is the case a value-blind scan misses: `code` reads like a semantic code and
  // is the status argument. Pinned because dropping the shorthand handling in
  // `errKeys` silently returns this counter to zero.
  p = scanHonoRouteSource(`
    const errorJson = (c, message, code = 500) => c.json({ success: false, error: { message, code } }, code);
  `);
  assert(p.errorCodeNotString === 1, `the shorthand status-as-code not caught → ${JSON.stringify(p)}`);
  // NEGATIVE: a `code` identifier that is NOT this call's status is an ordinary
  // semantic code passed in a variable — the common conformant spelling.
  p = scanHonoRouteSource(`return c.json({ success: false, error: { message, code } }, 400);`);
  assert(p.errorCodeNotString === 0, `a semantic code in a variable counted → ${JSON.stringify(p)}`);

  // NEGATIVE: a RELAYED body is not one this repo built — see the header.
  p = scanHonoRouteSource(`return c.json(upstreamJson, resp.status);`);
  assert(
    p.bodies === 1 && p.unenveloped === 0,
    `a relayed body must be counted as a site but judged as nothing → ${JSON.stringify(p)}`,
  );

  // NEGATIVE: `c.req.json()` READS a request — the bug the regex predecessor had.
  p = scanHonoRouteSource(`const body = await c.req.json();`);
  assert(p.bodies === 0, `a request read must not count as a body → ${JSON.stringify(p)}`);

  // NEGATIVE: prose quoting any of these is not a code path. The table above
  // quotes several, and must not move anyone's count.
  p = scanHonoRouteSource(`
    /* was: c.json({ error: 'Not found' }, 404) — see #9267 */
    // return c.json({ hasOwner: true });
    return c.json({ success: true, data });
  `);
  assert(
    p.bodies === 1 && p.stringError === 0 && p.unenveloped === 0,
    `commented-out Hono bodies counted → ${JSON.stringify(p)}`,
  );

  // NEGATIVE: `res.json(...)` is surface 1's shape, not this one — the two
  // scans must not both claim the same write site.
  p = scanHonoRouteSource(`res.status(404).json({ error: 'nope' });`);
  assert(p.bodies === 0, `a res.json write must not enter surface 3 → ${JSON.stringify(p)}`);

  // ── Surface 4 (#9813): the same grammar under express receivers ───────────
  //
  // The receiver set is the load-bearing difference: identical source reads as
  // zero bodies under the default (Hono) receivers and as a bare body under
  // EXPRESS_RESPONSE_RECEIVERS — which is exactly how dispatcher-plugin.ts's
  // discovery bodies sat invisible beside a green surface 3.
  battery('Surface 4 (#9813): the same grammar under express receivers');
  const expressBare = `res.json({ data: await dispatcher.getDiscoveryInfo(prefix) });`;
  p = scanHonoRouteSource(expressBare, 'x.ts', EXPRESS_RESPONSE_RECEIVERS);
  assert(
    p.bodies === 1 && p.unenveloped === 1,
    `a bare express body must count under express receivers → ${JSON.stringify(p)}`,
  );
  assert(
    scanHonoRouteSource(expressBare, 'x.ts').bodies === 0,
    'the same express body must stay invisible to the default (Hono) receivers',
  );
  p = scanHonoRouteSource(`res.json({ success: true, data: await x() });`, 'x.ts', EXPRESS_RESPONSE_RECEIVERS);
  assert(
    p.bodies === 1 && p.unenveloped === 0,
    `the enveloped flip must read conformant under express receivers → ${JSON.stringify(p)}`,
  );
  // Relayed bodies are counted but never judged, in this dialect like the others.
  p = scanHonoRouteSource(`res.json(result.body); res.json(ANONYMOUS_DENY_BODY);`, 'x.ts', EXPRESS_RESPONSE_RECEIVERS);
  assert(
    p.bodies === 2 && p.unenveloped === 0,
    `relayed express bodies must count as bodies, never as counters → ${JSON.stringify(p)}`,
  );

  // ── The #9389 ruling: an exemption is a CLOSED list ───────────────────────
  //
  // The ruling's own load-bearing clause is that the boundary stays enumerated:
  // a NEW pre-auth bare surface must carry its own exempt-with-reason to pass.
  // That is a property of the TABLE, not of the scanner — the scanner counts a
  // new bare body either way, and whether that is a failure is decided by what
  // is declared. So these cases drive `auditPluginRouteModule`, which is why it
  // is a pure function; asserting only that `scanHonoRouteSource` still sees a
  // bare body would be pinning the half that was never in doubt.
  battery('The #9389 ruling: an exemption is a CLOSED list');

  // The shape the ruling covers, so every case below is the real one.
  const preAuth = `rawApp.get('/bootstrap-status', async (c) => c.json({ hasOwner: true }));`;
  const ruled = {
    unenveloped: 1,
    exempt: 'pre-auth bootstrap, ruled outside BaseResponseSchema by design (2026-08-17, #9389 option B)',
  };
  const scanOf = (src) => scanHonoRouteSource(src, 'x.ts');
  assert(scanOf(preAuth).unenveloped === 1, 'the fixture must be a bare pre-auth body');

  // (1) A NEW FILE carrying one. Undeclared is an ERROR, never a default — the
  // closed list at file granularity. A new pre-auth surface does not inherit the
  // ruling by resembling the three files it named.
  battery('(1) A NEW FILE carrying one. Undeclared is an ERROR, never a default — the');
  let probs = auditPluginRouteModule('packages/plugins/plugin-new/src/plugin.ts', undefined, scanOf(preAuth));
  assert(
    probs.length === 1 && probs[0].includes('NOT DECLARED'),
    `an unlisted bare pre-auth route must fail the gate → ${JSON.stringify(probs)}`,
  );

  // (2) …and the same body added INSIDE a file that is already ruled exempt.
  // This is the case a file-level waiver would have passed in silence, and the
  // reason `exempt` stays counted on this surface.
  battery('(2) …and the same body added INSIDE a file that is already ruled exempt.');
  probs = auditPluginRouteModule('x.ts', ruled, scanOf(`${preAuth}\n${preAuth}`));
  assert(
    probs.length === 1 && probs[0].includes('CLOSED list'),
    `a second bare body on a ruled-exempt module must fail → ${JSON.stringify(probs)}`,
  );
  // …and it must send the author to the envelope, naming the widening path as
  // the maintainer's (#8435). A diagnostic offering "raise the number" as a
  // co-equal fix would let the ruling grow by author fiat.
  assert(
    probs[0].includes(RATCHET_AUTHORITY_MARKER),
    `widening a ruled boundary must be marked ${RATCHET_AUTHORITY_MARKER} → ${JSON.stringify(probs)}`,
  );

  // (3) At exactly the ruled count it is green — the exemption does its job.
  battery('(3) At exactly the ruled count it is green — the exemption does its job.');
  probs = auditPluginRouteModule('x.ts', ruled, scanOf(preAuth));
  assert(probs.length === 0, `a ruled-exempt module at its pinned count must pass → ${JSON.stringify(probs)}`);

  // (4) BELOW the count is red too. An enumeration that over-counts describes a
  // body the file no longer emits, and the reason is the deliverable here — a
  // reason nobody has to keep true decays into the waiver this is not.
  battery('(4) BELOW the count is red too. An enumeration that over-counts describes a');
  probs = auditPluginRouteModule('x.ts', ruled, scanOf(`c.json({ success: true, data });`));
  assert(
    probs.length === 1 && probs[0].includes('fewer than pinned'),
    `a ruled-exempt module below its pinned count must fail → ${JSON.stringify(probs)}`,
  );

  // (5) Tracked drift and a ruled boundary are exclusive claims about one
  // number. The fixture carries a `note` so this asserts the exclusivity rule
  // alone rather than tripping the ratchet's own note requirement as well.
  battery('(5) Tracked drift and a ruled boundary are exclusive claims about one');
  probs = auditPluginRouteModule('x.ts', { ...ruled, ratchet: '#9364', note: 'n' }, scanOf(preAuth));
  assert(
    probs.length === 1 && probs[0].includes('exclusive'),
    `ratchet + exempt must be refused → ${JSON.stringify(probs)}`,
  );

  // (6) An exemption with nothing to exempt is the file-level waiver again,
  // spelled as an empty one: it would sit dormant until the next bare body made
  // it retroactively cover something nobody ruled on.
  battery('(6) An exemption with nothing to exempt is the file-level waiver again,');
  probs = auditPluginRouteModule('x.ts', { exempt: 'because' }, scanOf(`c.json({ success: true, data });`));
  assert(
    probs.length === 1 && probs[0].includes('pins no non-conforming body'),
    `an exemption over nothing must be refused → ${JSON.stringify(probs)}`,
  );

  // (7) NEGATIVE: the ordinary tracked-drift path is untouched by all of the
  // above — a ratchet gaining a body still says "raising the declared number is
  // not the fix", not the ruling's text.
  battery('(7) NEGATIVE: the ordinary tracked-drift path is untouched by all of the');
  probs = auditPluginRouteModule('y.ts', { unenveloped: 1, ratchet: '#9364', note: 'n' }, scanOf(`${preAuth}\n${preAuth}`));
  assert(
    probs.length === 1 && probs[0].includes('Raising the declared number is not the fix') &&
    !probs[0].includes('CLOSED list'),
    `a ratchet must keep its own diagnostic → ${JSON.stringify(probs)}`,
  );

  // ── The vendor-wire state (maintainer ruling 2026-08-21, #10554) ──────────
  //
  // Surface 2 names this class kind 3 ("a foreign wire format a client library
  // requires") and treats RELAYED instances as by-design invisible; this state
  // is kind 3's counterpart for a vendor-shaped body the repo BUILDS. It has
  // the same closed-list property as the #9389 cases above and is driven
  // through the same pure function; the fixture is the adjudicated body itself
  // (better-auth's `{ session, user }`, escalated on PR #10352).
  battery('The vendor-wire state (maintainer ruling 2026-08-21, #10554)');
  const vendorBody = `rawApp.post('/admin/impersonate-user', async (ctx) => ctx.json({ session, user }));`;
  const vendorRuled = {
    unenveloped: 1,
    vendorWire: "better-auth's wire format, ruled outside BaseResponseSchema (2026-08-21, #10554 option A)",
    note: 'vendor: better-auth; reader: authClient.admin.impersonateUser; partner: /admin/stop-impersonating',
  };
  assert(scanOf(vendorBody).unenveloped === 1, 'the fixture must be a bare vendor-shaped body');

  // (1) Accepted at the pinned count, with the conforming three-part note.
  battery('(1) Accepted at the pinned count, with the conforming three-part note.');
  probs = auditPluginRouteModule('x.ts', vendorRuled, scanOf(vendorBody));
  assert(probs.length === 0, `a vendor-wire module at its pinned count must pass → ${JSON.stringify(probs)}`);

  // (2) REJECTED without a note — the ruling makes the note mandatory.
  battery('(2) REJECTED without a note — the ruling makes the note mandatory.');
  probs = auditPluginRouteModule('x.ts', { unenveloped: 1, vendorWire: vendorRuled.vendorWire }, scanOf(vendorBody));
  assert(
    probs.length === 1 && probs[0].includes('no `note`'),
    `vendorWire without a note must fail → ${JSON.stringify(probs)}`,
  );

  // (3) REJECTED with a note that does not name all three parties — free prose
  // naming nobody re-checkable is the empty gesture the labels exist to refuse.
  battery('(3) REJECTED with a note that does not name all three parties — free prose');
  probs = auditPluginRouteModule('x.ts', { ...vendorRuled, note: 'better-auth needs this shape' }, scanOf(vendorBody));
  assert(
    probs.length === 1 && probs[0].includes('all three parties'),
    `a label-less vendorWire note must fail → ${JSON.stringify(probs)}`,
  );

  // (4) REJECTED beside `ratchet` — a conversion that can never happen is not
  // tracked drift, and an entry claiming both claims neither.
  battery('(4) REJECTED beside `ratchet` — a conversion that can never happen is not');
  probs = auditPluginRouteModule('x.ts', { ...vendorRuled, ratchet: '#9559' }, scanOf(vendorBody));
  assert(
    probs.length === 1 && probs[0].includes('exclusive') && probs[0].includes('vendorWire'),
    `vendorWire + ratchet must be refused → ${JSON.stringify(probs)}`,
  );

  // (5) REJECTED beside `exempt` — one body sits on exactly ONE ruled boundary
  // (#9389's pre-auth class and this one were ruled on opposite populations).
  battery('(5) REJECTED beside `exempt` — one body sits on exactly ONE ruled boundary');
  probs = auditPluginRouteModule('x.ts', { ...vendorRuled, exempt: 'pre-auth' }, scanOf(vendorBody));
  assert(
    probs.length === 1 && probs[0].includes('exclusive') && probs[0].includes('exempt'),
    `vendorWire + exempt must be refused → ${JSON.stringify(probs)}`,
  );

  // (6) WIDENING carries the authority marker (#8435): a second vendor-shaped
  // body on a ruled entry is a decision for the maintainer, never a number to
  // raise — and the diagnostic must name the const-hoist as the forbidden move
  // rather than leave the next author to rediscover it as a fix.
  battery('(6) WIDENING carries the authority marker (#8435): a second vendor-shaped');
  probs = auditPluginRouteModule('x.ts', vendorRuled, scanOf(`${vendorBody}\n${vendorBody}`));
  assert(
    probs.length === 1 && probs[0].includes('CLOSED list') && probs[0].includes(RATCHET_AUTHORITY_MARKER),
    `widening a vendor-wire boundary must be ${RATCHET_AUTHORITY_MARKER} → ${JSON.stringify(probs)}`,
  );
  assert(
    probs[0].includes('hoisting'),
    `the widening diagnostic must name the const-hoist evasion → ${JSON.stringify(probs)}`,
  );

  // (7) BELOW the count is red in the shrink direction, and shrinking needs
  // nobody's leave — the marker guards only the widening direction.
  battery('(7) BELOW the count is red in the shrink direction, and shrinking needs');
  probs = auditPluginRouteModule('x.ts', vendorRuled, scanOf(`c.json({ success: true, data });`));
  assert(
    probs.length === 1 && probs[0].includes('fewer than pinned'),
    `a vendor-wire module below its pinned count must fail → ${JSON.stringify(probs)}`,
  );

  // (8) A vendor-wire declaration over NOTHING is the standing-waiver shape,
  // refused the same way an empty exempt is.
  battery('(8) A vendor-wire declaration over NOTHING is the standing-waiver shape,');
  probs = auditPluginRouteModule(
    'x.ts',
    { vendorWire: vendorRuled.vendorWire, note: vendorRuled.note },
    scanOf(`c.json({ success: true, data });`),
  );
  assert(
    probs.length === 1 && probs[0].includes('pins no non-conforming body'),
    `a vendor-wire declaration over nothing must be refused → ${JSON.stringify(probs)}`,
  );

  // (9) NEGATIVE: the #9389 exempt diagnostics are untouched by the new state —
  // an exempt widening still speaks the pre-auth ruling's text, not this one's.
  battery('(9) NEGATIVE: the #9389 exempt diagnostics are untouched by the new state —');
  probs = auditPluginRouteModule('x.ts', ruled, scanOf(`${preAuth}\n${preAuth}`));
  assert(
    probs.length === 1 && probs[0].includes('#9389') && !probs[0].includes('vendorWire'),
    `the exempt diagnostic must be unchanged by vendorWire → ${JSON.stringify(probs)}`,
  );

  // ── The read/write discriminator (#9937) — BOTH directions ────────────────
  //
  // `res.json` is one spelling for two opposite acts. A discriminator checked
  // only in the accept direction is a discriminator nobody has tested: it would
  // pass identically if it accepted EVERYTHING, and this surface's population is
  // 83 fetch reads to 218 writes, so "accepts everything" means a gate that
  // reddens on `@objectstack/client`. Both directions, and the reject direction
  // asserted POSITIVELY — `reads: 1`, not merely `bodies: 0`, which a scanner
  // that had simply stopped matching the receiver would also produce.
  battery('The read/write discriminator (#9937) — BOTH directions');

  // ACCEPT — the bare express write.
  p = scanHonoRouteSource(`res.json({ success: true, data });`, 'x.ts', EXPRESS_RESPONSE_RECEIVERS);
  assert(
    p.bodies === 1 && p.reads === 0,
    `a one-argument res.json must read as a WRITE → ${JSON.stringify(p)}`,
  );

  // ACCEPT — the chained express write. 137 of the repo's 218 express write
  // calls are spelled this way, and every refusal among them; a scanner that saw
  // only the bare form would count the successes and miss the errors.
  p = scanHonoRouteSource(
    `res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: m } });`,
    'x.ts', EXPRESS_RESPONSE_RECEIVERS,
  );
  assert(
    p.bodies === 1 && p.unenveloped === 1 && p.reads === 0,
    `res.status(n).json(body) must read as a WRITE and be judged → ${JSON.stringify(p)}`,
  );

  // REJECT — the fetch read, in the shape the repo actually writes it. Asserted
  // as `reads: 1`: the call was SEEN and classified, not missed.
  p = scanHonoRouteSource(
    `const r = await fetch(url); const body = await res.json();`,
    'x.ts', EXPRESS_RESPONSE_RECEIVERS,
  );
  assert(
    p.bodies === 0 && p.reads === 1,
    `a zero-argument res.json() must read as a READ, seen and skipped → ${JSON.stringify(p)}`,
  );

  // REJECT — and not because of `await`: the unawaited read (14 of the repo's
  // 83 are written this way, `res.json().then(…)` and friends) is the same call.
  p = scanHonoRouteSource(`const p2 = res.json().then((b) => b.data);`, 'x.ts', EXPRESS_RESPONSE_RECEIVERS);
  assert(
    p.bodies === 0 && p.reads === 1,
    `an unawaited zero-argument res.json() is still a READ → ${JSON.stringify(p)}`,
  );

  // REJECT — the OTHER half of the discriminator, measured to be load-bearing:
  // 11 files call `Field.json({ … })` / `t.json(c.name)` / `table.json(name)`,
  // object and column DSLs answering no HTTP request. Argument count alone would
  // sweep every one of them in. The positive control is the same body one line
  // down: identical source, express receiver, counted.
  p = scanHonoRouteSource(`Field.json({ label: 'Config', required: true });`, 'x.ts', EXPRESS_RESPONSE_RECEIVERS);
  assert(
    p.bodies === 0 && p.reads === 0,
    `a non-response receiver must not enter this surface → ${JSON.stringify(p)}`,
  );
  p = scanHonoRouteSource(`res.json({ label: 'Config', required: true });`, 'x.ts', EXPRESS_RESPONSE_RECEIVERS);
  assert(p.bodies === 1, 'the same body on `res` MUST be counted — otherwise the case above proves nothing');

  // REJECT — a chained zero-argument read (`req.clone().json()`) is neither a
  // write nor this receiver's read.
  p = scanHonoRouteSource(`const b = await req.clone().json();`, 'x.ts', EXPRESS_RESPONSE_RECEIVERS);
  assert(
    p.bodies === 0 && p.reads === 0,
    `a chained request read must stay outside this surface → ${JSON.stringify(p)}`,
  );

  // The discriminator is dialect-wide, not express-only: a Hono context never
  // spells a zero-argument write either, and surface 3's counts are unmoved by
  // it (measured: no `c.json()` takes zero arguments anywhere under packages/).
  p = scanHonoRouteSource(`const b = await c.json();`);
  assert(p.bodies === 0 && p.reads === 1, `zero-argument c.json() must not be a body → ${JSON.stringify(p)}`);

  // ── The walk (#9937): reproduce before believing ──────────────────────────
  //
  // The enumerated table is now the DECLARED side of a walk, so the first thing
  // to prove is that the walk still finds what the hand-written list named — on
  // the real tree, not a fixture. Everything the walk adds beyond that rests on
  // this: a walk that could not re-find the file somebody had already audited is
  // not one to trust on the files nobody has.
  battery('The walk (#9937): reproduce before believing');
  const walked = discoverExpressRoutes();
  for (const file of Object.keys(EXPRESS_RESPONSE_MODULES)) {
    assert(
      walked.writers.includes(file),
      `the walk must re-find every declared express module — missed ${file} (found: ${walked.writers.join(', ')})`,
    );
  }
  // …and the reject side on the real tree too: the walk must be SKIPPING fetch
  // readers, not merely failing to find them. Zero here would mean the reject
  // direction is untested against anything real.
  assert(
    walked.readers.length > 0 && walked.readCalls > 0,
    `the walk must classify real fetch readers, not just miss them → ${JSON.stringify({ readers: walked.readers.length, calls: walked.readCalls })}`,
  );
  // The two sets are disjoint by construction — assert it, because the whole
  // population argument is that no file is both.
  assert(
    walked.writers.every((f) => !walked.readers.includes(f)),
    'no file may be both an express writer and a skipped fetch reader',
  );

  // An undeclared express writer fails, and the diagnostic must name THIS
  // surface's table — surface 3's text would send an author to edit the wrong
  // one, and "the failure text mirrors surface 3's" is the acceptance shape.
  probs = auditPluginRouteModule(
    'packages/plugins/plugin-new/src/http.ts',
    undefined,
    scanHonoRouteSource(`res.json({ data });`, 'x.ts', EXPRESS_RESPONSE_RECEIVERS),
    EXPRESS_SURFACE,
  );
  assert(
    probs.length === 1 && probs[0].includes('NOT DECLARED') &&
    probs[0].includes('EXPRESS_RESPONSE_MODULES') && !probs[0].includes('PLUGIN_ROUTE_MODULES'),
    `an undeclared express writer must fail naming its own table → ${JSON.stringify(probs)}`,
  );
  // NEGATIVE: the Hono surface keeps its own text, unchanged by the parameter.
  probs = auditPluginRouteModule('x.ts', undefined, scanOf(preAuth));
  assert(
    probs.length === 1 && probs[0].includes('PLUGIN_ROUTE_MODULES') &&
    !probs[0].includes('EXPRESS_RESPONSE_MODULES'),
    `the Hono surface's diagnostic must be unchanged → ${JSON.stringify(probs)}`,
  );

  // ── The declared-vs-discovered correspondence (#11920) ────────────────────
  //
  // Four surfaces reconcile a discovered population against a declaration
  // table, and every one of them was measured to have NO instrument: loosening
  // exact equality to a basename credit left both the production run and this
  // self-test green, at all four forward lookups, all three reverse ones, and
  // the two `MODULES[rel]` predicates that route a file to its surface. The
  // reason is structural — green means the finding set is empty, loosening only
  // shrinks that set, and on a clean tree every discovered module already has
  // an exact declaration, so the fallback never fires and the verdict cannot
  // move. The cases below supply the population a clean tree by construction
  // cannot: they are the only thing watching this rule.
  //
  // The fixture is the real future failure — a route module MOVED to another
  // package keeping its file name. `plugin-b` holds the file; the table still
  // declares `plugin-a`. Under exact equality that is two findings at once.
  // Under a basename credit it is silently zero, each missing finding covering
  // for the other.
  battery('The declared-vs-discovered correspondence (#11920)');
  const movedTo = 'packages/plugins/plugin-b/src/thing-routes.ts';
  const declaredAt = 'packages/plugins/plugin-a/src/thing-routes.ts';
  const moveTable = { [declaredAt]: { responses: 0, ok: 0, err: 0 } };

  assert(
    declarationFor(moveTable, movedTo) === undefined,
    'a discovered path was credited to a same-named declaration at ANOTHER path — ' +
    'the basename fallback this gate must not have (#11920)',
  );
  // CONTROL: without this the case above would also pass for a lookup that had
  // simply stopped resolving anything at all.
  assert(
    declarationFor(moveTable, declaredAt) === moveTable[declaredAt],
    'control — the exact path must still resolve to its own declaration',
  );

  // Both directions of the SAME move, together. A loosened correspondence makes
  // these two disappear at the same moment, which is why they are asserted as a
  // pair rather than one at a time.
  const movedUndeclared = [movedTo].filter((f) => declarationFor(moveTable, f) === undefined);
  assert(
    movedUndeclared.length === 1 && movedUndeclared[0] === movedTo,
    `the moved module must be NOT DECLARED → ${JSON.stringify(movedUndeclared)}`,
  );
  assert(
    JSON.stringify(unfoundDeclarations(moveTable, [movedTo])) === JSON.stringify([declaredAt]),
    `the abandoned declaration must read as not found → ${JSON.stringify(unfoundDeclarations(moveTable, [movedTo]))}`,
  );

  // CONTROL: the aligned population — the clean tree's own shape — produces
  // neither finding. This is the state the live run is always in, and it is
  // exactly why the live run can never see the rule break.
  assert(
    [declaredAt].filter((f) => declarationFor(moveTable, f) === undefined).length === 0 &&
    unfoundDeclarations(moveTable, [declaredAt]).length === 0,
    'control — an aligned population must produce neither finding',
  );

  // Right boundary, the #10534 defect class: a declaration must not be credited
  // to a path it is merely a PREFIX of, nor to a longer sibling. `register` /
  // `register-saml` is the census that scored accounted-for this way.
  const siblings = { 'packages/rest/src/user-routes.ts': { responses: 0, ok: 0, err: 0 } };
  assert(
    declarationFor(siblings, 'packages/rest/src/user-routes-v2.ts') === undefined,
    'a longer sibling path was credited to a declaration it only shares a prefix with (#10534)',
  );
  assert(
    declarationFor(siblings, 'packages/rest/src/user-routes.ts') !== undefined,
    'control — the exact sibling must still resolve, or the case above tests nothing',
  );
  // …and the reverse direction has the same boundary: a declared key is "found"
  // only by an exactly equal discovered path.
  assert(
    unfoundDeclarations(siblings, ['packages/rest/src/user-routes-v2.ts']).length === 1,
    'a declared key was counted as found on the strength of a longer sibling',
  );

  // A table is DATA. A key naming something on `Object.prototype` must answer
  // `undefined`, not a truthy inherited function that would read as a
  // declaration nobody wrote.
  assert(
    declarationFor({}, 'constructor') === undefined && declarationFor({}, 'toString') === undefined,
    'a declaration table answered from Object.prototype',
  );
  assert(
    unfoundDeclarations({}, []).length === 0,
    'control — an empty table has no unfound declarations',
  );

  // The synthetic cases prove nothing about the LIVE run unless the helper is
  // the one the live run reconciles through. So: the real surface-1 population
  // must be non-degenerate, and must actually resolve through this function.
  // Asserted as "some real path resolves", not "every one does" — the latter
  // would make this self-test red whenever a genuinely undeclared module exists,
  // duplicating the production verdict instead of instrumenting the rule.
  const liveDiscovered = discover();
  assert(
    liveDiscovered.length > 0 && Object.keys(MODULES).length > 0,
    `the live surface-1 population is empty — a broken walk, not a clean tree → ${liveDiscovered.length}`,
  );
  assert(
    liveDiscovered.some((f) => declarationFor(MODULES, f) !== undefined),
    'no real discovered module resolves through declarationFor — the helper is not wired to the live table',
  );

  // ── The floor: every declared battery RAN, and ran its cases (#13489) ───
  //
  // Evaluated after every battery has had its chance and BEFORE the verdict, so
  // the success line below can only be printed by a run in which the set of
  // batteries that registered assertions EQUALS the set declared. A set
  // difference names WHICH battery stopped; a count says only that something did.
  const floorFailure = (message) => {
    console.error('✗ self-test: ' + message);
  };
  const declaredBatteries = Object.keys(SELF_TEST_BATTERIES);
  let floorBreached = false;
  if (declaredBatteries.length < SELF_TEST_BATTERY_FLOOR) {
    floorBreached = true;
    floorFailure(
      `SELF_TEST_BATTERIES declares ${declaredBatteries.length} batteries, below the pinned ` +
        `${SELF_TEST_BATTERY_FLOOR} — a battery deleted from the roster takes its own floor with it.`,
    );
  }
  for (const [name, count] of batterySeen) {
    if (declaredBatteries.includes(name)) continue;
    floorBreached = true;
    floorFailure(
      `self-test battery "${name}" registered ${count} case(s) but is not declared in ` +
        'SELF_TEST_BATTERIES — an assertion attributed to no declared battery is one nothing floors.',
    );
  }
  for (const name of declaredBatteries) {
    const count = batterySeen.get(name) ?? 0;
    if (count >= SELF_TEST_BATTERIES[name]) continue;
    floorBreached = true;
    floorFailure(
      count === 0
        ? `self-test battery "${name}" DID NOT RUN — 0 cases registered, ${SELF_TEST_BATTERIES[name]} pinned. ` +
          'The verdict below would have claimed those cases hold.'
        : `self-test battery "${name}" registered ${count} case(s), below its pinned floor of ` +
          `${SELF_TEST_BATTERIES[name]} — cases that used to run no longer do.`,
    );
  }
  if (floorBreached) {
    floorFailure(
      'A battery at or below its floor means cases STOPPED RUNNING — the battery is the bug, not the ' +
        'number. Find what stopped registering (an early return, a deleted block, a guard that now ' +
        'skips) and restore it.',
    );
    process.exit(1);
  }

  console.log('✓ check-route-envelope self-test passed');

  return SELF_TEST_VERDICT;
}

// Exports bindings, so an import for those exports alone must run nothing (#10667).
const invokedDirectly = isEntrypoint(import.meta.url);

if (!invokedDirectly) {
  // imported as a module — expose the exports and do nothing else
} else if (process.argv.includes('--self-test')) {
  if (selfTest() !== SELF_TEST_VERDICT) {
    console.error(
      '\n✗ check-route-envelope self-test: selfTest() returned without reaching its verdict,\n'
        + 'so no success line was printed. Exiting 0 here would report a self-test\n'
        + 'that never finished as a self-test that passed.\n',
    );
    process.exit(1);
  }
}
else audit();
