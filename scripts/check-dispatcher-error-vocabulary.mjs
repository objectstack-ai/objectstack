#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Dispatcher error-code vocabulary gate (#8087, ADR-0112).
 *
 *   node scripts/check-dispatcher-error-vocabulary.mjs
 *   node scripts/check-dispatcher-error-vocabulary.mjs --self-test
 *   node scripts/check-dispatcher-error-vocabulary.mjs --report   # print the derivation
 *
 * ## What it guards
 *
 * `ApiErrorSchema.code` parses against `ErrorCode` = `StandardErrorCode` ∪
 * `ERROR_CODE_LEDGER`, and the ledger's own note says an unregistered code
 * "fails schema parse — which fails the envelope conformance suites — which
 * fails CI. That friction is the point."
 *
 * The dispatcher door had no such friction. `HttpDispatcher.errorFromThrown`
 * put `resolveThrownHttpError(e).declaredCode` — the producer's own string,
 * un-narrowed — into `error.code`, and its conformance suite parsed only the
 * handful of cases it drove. Three suites pinned bodies `ApiErrorSchema` would
 * reject and CI stayed green. Since #9106 the door NARROWS (`error.code` takes
 * the resolver's closed `code`; an unregistered spelling rides the wire's
 * `declaredCode`), so the failure this gate catches changed shape without
 * getting smaller: an unswept producer's semantic code no longer breaks the
 * schema — it silently DEMOTES off `error.code` until registered, which is
 * still a real emitter hiding, and still this gate's job to report.
 *
 * The maintainer ruling of 2026-08-12 chose option B **delivered as a gate**:
 * parse every body the door emits, then register what the gate reports. This is
 * the finding half. `packages/runtime/src/dispatcher-error-vocabulary.ts` is the
 * declaration half; `error-envelope.conformance.test.ts` drives every code this
 * gate classifies as dispatcher-reachable through the real builder and parses
 * the body.
 *
 * ## Why a scan plus a declared table, rather than either alone
 *
 * A scan alone cannot answer the question that matters. Whether a stamped code
 * reaches an HTTP response envelope is REACHABILITY, and the two ends of that
 * question are written identically in source: `MEMORY_MULTI_TENANT_UNSUPPORTED`
 * and `FLOW_FAILED` are both `code` on a thrown value, and one of them is a boot
 * refusal the CLI rethrows before any HTTP boundary exists. Inferring a default
 * for an unknown site is exactly how a real emitter hides.
 *
 * A table alone is a snapshot that starts decaying the moment it lands — the
 * card's own objection to a one-time sweep ("an unswept producer just re-opens
 * the hole").
 *
 * So: the scan finds sites, the table records verdicts with evidence, and the
 * two are reconciled in BOTH directions. A site the table does not carry fails.
 * A table row whose site is gone fails. A `pending-registration` row whose code
 * has since been registered fails — which is how #8846 landing ratchets this
 * list down instead of leaving stale rows promising work already done.
 *
 * ## The published face — every published package's `src/` (#16649, was #16449)
 *
 * The #16404 ruling (director seat, decision batch #62, 2026-09-07, option D)
 * settled what "the published contract face" means for an error code: the
 * ledger, door or no door — every code that ships in `dist` is registered
 * there, because a thrown value's `code` is what a consumer pins. #16449 gave
 * that rule teeth over the one package it had been measured on, `packages/spec`;
 * #16649 (director seat, decision batch #95, 2026-09-08) widened it to the
 * population the ruling actually names. A stamp site under ANY published
 * package's `src/` may be classified `foreign-vocabulary` (not an ADR-0112 code
 * at all) or `runtime-pinned` (a template whose pin parses every member against
 * the closed union), and NOTHING ELSE — any other verdict there is a finding,
 * and the only way out is the ledger row (which makes the site disappear from
 * the scan, as any registration does).
 *
 * ⚠️ "Published" is read from each member's manifest, never from its path: a
 * `private: true` member ships no `dist`, so the ruling's premise — the code a
 * consumer pins arrives in a package they installed — does not hold there and
 * the face does not reach it. Measured on the tree this landed on: 80 workspace
 * members, 70 of them published, 69 of those with a `src/` on disk, all under
 * `packages/`; the ten private members are five `examples/*`, `apps/docs` and
 * four `packages/qa/*`, and only the last four are inside this scan at all. See
 * `derivePublishedFaces`, `PUBLISHED_SOURCE_FACE_FLOOR` and `SPEC_SOURCE_FACE`
 * below.
 *
 * ## The one exception, named and dated: `pending-registration` (#8846)
 *
 * The widened face refuses exactly what the spec face refuses, with ONE carve-out
 * that is written down rather than silent, because a silent one cannot be dated
 * and so can never be collected:
 *
 *   GRANTED  2026-09-08, with the #16649 widening (decision batch #95).
 *   SCOPE    `pending-registration` rows OUTSIDE `packages/spec/src/`.
 *   OWED TO  #8846 — the ledger batch that registers what those rows record.
 *   WHY      The widening landed on a card that is not #8846's and not #9460's.
 *            Applied without this, it would have reddened two rows whose
 *            disposition is another card's to make: `AMBIGUOUS_METADATA_STEM`
 *            (`packages/metadata`) and `owd_widening_forbidden`
 *            (`packages/plugins/plugin-security`).
 *   ENDS     When #8846 lands. Registration is already the ratchet: a
 *            `pending-registration` row whose code is registered REDS as
 *            `now-registered`, so the rows leave on their own and the allowance
 *            is discharged when the count below reaches zero. Deleting it then
 *            is the follow-up this paragraph exists to make collectable.
 *
 * ⛔ It is an allowance, NOT an allowlist. The distinction was ruled: an
 * allowlist naming the two rows would have made this card the place where their
 * dispositions get decided, and they belong to #8846 / #9460. The run's own
 * report prints how many rows are standing on the allowance today, so a reader
 * six months from now answers "is this still owed" from the output rather than
 * from this comment. Inside `packages/spec/src/` there is NO allowance —
 * `pending-registration` is refused there exactly as it was before the widening.
 *
 * ## Why textual, not AST
 *
 * The same reasoning `check-error-code-casing` records: the failure mode is a
 * string literal in one of a handful of syntactic positions, and the positions
 * are more varied than an AST shape for "the value of an error's code property"
 * would cover (class field, constructor-side object literal, post-hoc
 * assignment, a constant one module over). The eight shapes below are published
 * rather than left inside the implementation, and `--self-test` pins each one —
 * because the price of a source scan is that it sees only the spellings it
 * knows, and an unrecognised one produces no finding, SILENTLY. Reaching for a
 * spelling that is not here? Extend `SHAPES` and add a `--self-test` case in the
 * same edit.
 *
 * [#9223] That price was being paid, by this gate, in the shape it scans most.
 * `objlit` demanded a QUOTED literal, so `code: SOME_CONST` and a
 * template-generated `` code: `A_${x}_B` `` in an object literal matched
 * nothing — not reported as unresolved, not reported at all. The bound below
 * ("REPORTED as unresolved, never dropped") held for `classconst` and for
 * nothing else, and #8885 had already paid for the gap once: it could not lean
 * on this gate for the template-generated `APPROVAL_*_FAILED` family and wrote
 * a bespoke runtime pin instead. `objlitconst` and `objlittemplate` close it.
 *
 * ## Declared bounds — printed on every run, so a partial gate cannot read as a
 * ## complete one
 *
 *   - Scanned: `packages/**` non-test TypeScript source. Not `apps/`, not
 *     `examples/`, not tests — a test that CONSTRUCTS a code is not a producer
 *     (the ledger's own rule, and #4984's phantom-check family).
 *   - Reported: only codes the registered vocabulary does NOT contain. A
 *     registered code is by construction parseable, whatever door it reaches.
 *   - [#9460] Lowercase and mixed-case codes are REPORTED, except in the two
 *     positions where a better-equipped gate already sees the identical text.
 *     ADR-0112 D1 rules the value space `^[A-Z][A-Z0-9_]*$`, so a lowercase
 *     code is outside the vocabulary by definition and the only real question
 *     is WHICH gate reports it. `check:error-code-casing` owns the lowercase
 *     sweep, and every pattern it has needs a QUOTED lowercase literal beside
 *     the token `code` — `code: 'x'`, `.code = 'x'`, `code === 'x'`,
 *     `code?: 'x' | 'y'`, [#10760] `code: parsed?.code || 'x'` /
 *     `.code = e?.code ?? 'x'` — the OUR-DEFAULT slot of a `||`/`??`
 *     fallback chain, that gate's `fallback` pattern — and [#10897] the same
 *     our-default slot one indirection earlier, in a `code`-named local's
 *     initializer (`const code = parsed?.code || 'x'`, typed or not), that
 *     gate's `local-fallback` pattern. Both still capture only a string
 *     literal, and a literal in our source is by construction the default WE
 *     author. Those last two are positions this gate has NO shape for rather
 *     than ones it hands over: an intervening expression leaves `objlit` and
 *     `assign` with no quote to match, and the local's chain is declined here
 *     by the ALL-OR-NOTHING rule below.
 *     In those positions (`objlit`, `assign`) the
 *     delegation is real: that gate reads the same characters and carries the
 *     D6/D6b/D6c discrimination — field-addressed catalogs, persisted audit
 *     columns, diagnostics payloads, Zod's own issue codes — that decides which
 *     lowercase literals are legitimate. Reporting them here would duplicate a
 *     gate that answers better and would call Zod's `code: 'custom'` an
 *     unregistered ObjectStack error code, which is false. Measured, not
 *     assumed: reporting every lowercase stamp took this gate from 12 sites to
 *     94, and 82 of the 82 new findings were D6/D6b/D6c or Zod.
 *
 *     Everywhere else the delegation was a HOLE, not a hand-off. A code
 *     arriving through a constant, a template, or a helper parameter has no
 *     quoted literal at the stamp site, so `check:error-code-casing` is
 *     structurally blind to it — and this gate dropping it for its casing meant
 *     NOBODY reported it. Two gates, each assuming the other. `plugin-security`
 *     threw a live 403 `owd_widening_forbidden` through both for two vocabulary
 *     batches. Those shapes carry `lowercase: 'here'` and are reported.
 *
 *     So what is measured is "outside the vocabulary AND unowned by the gate we
 *     delegate lowercase to", never "is it SCREAMING_SNAKE".
 *   - [#9460] A code assembled from RUNTIME values in a local variable
 *     (`const code = readFrom(x); err.code = code`) is out of reach for the
 *     same reason an interpolated template is, and — unlike a template, which
 *     at least has a stable family identity — has nothing to report under. It
 *     contributes no site.
 *   - [#9568] But "in a local variable" was doing too much work in that bound.
 *     A local whose initializer is a TERNARY, or a `||`/`??` chain, OF LITERALS
 *     is not a runtime value at all — every branch is right there in the
 *     source, and `sys-metadata-repository.ts` stamped two live 403s
 *     (`NOT_CREATABLE` / `NOT_OVERRIDABLE`) through one such local while both
 *     this gate and `check:error-code-casing` reported nothing. `resolveConstant`
 *     now reduces those to a SET of values, so the bound is what it always
 *     meant: a value a source scan cannot evaluate is out of reach; a value
 *     spelled out in every branch is not, whichever shape it arrives through.
 *     Reduction is ALL-OR-NOTHING — a chain with one runtime limb reduces to
 *     nothing rather than to its literal half, since half an expression's
 *     values is a finding that is wrong in both directions at once.
 *     [#10762] WHO owns a runtime-limbed chain then depends on WHERE it sits,
 *     and the two answers differ — measured against both gates' recognizers,
 *     not inferred from either one's prose. At the STAMP SITE
 *     (`{ code: parsed?.code || 'lit' }`, `err.code = e?.code ?? 'lit'`) no
 *     reduction is involved at all: `objlit`/`assign` need the quote
 *     immediately, so this gate never had a shape there — and since #10760
 *     `check:error-code-casing`'s `fallback` pattern reads that literal, so
 *     the shape is DELEGATED, not dropped. That is the position the two live
 *     SSO codes in `register-sso-provider.ts` shipped through. In a LOCAL'S
 *     INITIALIZER (`const code = parsed?.code || 'lit'; err.code = code`) it
 *     was owned by NOBODY: the ALL-OR-NOTHING rule above declines it here, and
 *     that gate's `fallback` pattern anchored on `code:`/`code?:`/`.code =`,
 *     so a `const code =` was out of ITS reach too. [#10897] closed the second
 *     half — that gate now carries a `local-fallback` pattern for exactly this
 *     position — so the local initializer is DELEGATED as well, on the same
 *     reasoning: the capture is a literal, and where we WRITE the chain does
 *     not change whose default it is. This side is unchanged and stays so; the
 *     ALL-OR-NOTHING bound is the deliberate half and closing the hole there
 *     would have moved the defect rather than fixed it.
 *     Not symmetric, and the asymmetry is the point: a local whose initializer
 *     is ALL literals (a bare literal, a ternary, a chain) IS reducible, so it
 *     stays THIS gate's site under `assignconst`, lowercase included, and that
 *     gate's pattern deliberately does not reach it. Measured on both sides,
 *     not inferred — one literal, one reporter.
 *   - [#10918] "Local" meant `const` alone, though — `declaredInitializers`
 *     anchored on that keyword, so a code held in a `let` or a `var` reduced to
 *     NOTHING and the `codehelper` branch read the `null` as the runtime-value
 *     bound: no site AND no unresolved, even when every branch was a literal
 *     spelled out in the source. `let code = 'A'; if (x) code = 'B';
 *     err.code = code` stamps two unregistered codes past both gates in
 *     silence. That is not the bound #9568 wrote — the value was out of reach
 *     only because of how the anchor was spelled. The anchor now reads
 *     `const|let|var`, and the mutability it lets in is handled rather than
 *     ignored, in three states:
 *       · a `let`/`var` this file never reassigns holds exactly its
 *         initializer, so it reduces like a `const` and produces SITES;
 *       · a `let`/`var` this file DOES reassign does not reduce at all — the
 *         initializer is not the value set, and claiming it would report a
 *         value the program may never stamp, which is the ALL-OR-NOTHING
 *         wrongness above. When an initializer is nonetheless a literal, the
 *         name is REPORTED as unresolved (reason `reassigned`), never dropped:
 *         a code is visibly spelled out and only the reassignment stops us
 *         claiming the set. The remedy is in the source — spell it `const`.
 *       · a mutable local with NO literal anywhere (`let code: unknown = null;
 *         code = read(x)`) is untouched by all of this. It is the #9460
 *         runtime-value bound exactly as before: nothing to report, nothing to
 *         fix, and reporting it would be the "every domain field named `code`
 *         is a finding" pressure this gate refuses.
 *     Only the DECLARATOR half is closed. A bare reassignment with no
 *     declarator (`code = p?.code || 'lit'` where `code` is declared
 *     elsewhere) has nothing to anchor on and no scopes to read, and
 *     `check:error-code-casing`'s `local-fallback` deliberately requires a
 *     declarator too — so that shape remains unowned by both gates, on record
 *     and not closed here.
 *   - A constant this gate cannot resolve is REPORTED as unresolved, never
 *     dropped: a deriver that goes quietly blind is the same failure one layer
 *     down. [#9223] A constant imported from a WORKSPACE package is resolved
 *     rather than reported — `packages/` is inside the scan by construction —
 *     but only to a unique value within that package; an ambiguous one is
 *     reported. A third-party dependency's constant stays out of reach.
 *   - [#9223] A code built by TEMPLATE INTERPOLATION cannot be evaluated by any
 *     source scan, so it is reported under its family identity (`${…}` → `*`)
 *     and must be classified like any other site. Its verdict may be
 *     `runtime-pinned` — the one verdict that names a test doing at runtime
 *     what this scan cannot do statically — and that verdict is refused on any
 *     other shape and requires a `pin:` file that EXISTS.
 *   - The sandbox limb is OUT of this scan's reach by construction — a metadata
 *     app's action code is authored at runtime, not in this repo. Ruled by
 *     #9106: demoted to the wire's `declaredCode` at the door. See
 *     `SANDBOX_AUTHORED_LIMB` in the declaration file.
 *   - [#9098] The scan answers "is this code registered", never "could an
 *     unregistered one be written here tomorrow". The second question is the
 *     DOOR TYPING half — see `checkDoorTyping` below, which is structural
 *     rather than vocabulary and is why this gate's name now undersells it: it
 *     guards both HTTP doors, not only the dispatcher.
 *   - [#15723] A code can reach the wire with NO `code` token near it at all.
 *     `APIError.from(status, record)` copies `record.code` onto the body, so
 *     the ARGUMENT is the stamp — and when the record is a member expression on
 *     an imported code table (`BASE_ERROR_CODES.X`, better-auth's own
 *     documented idiom) the member NAME is the code. Every `code`-anchored
 *     pattern in BOTH gates is structurally blind there: no quote, no `code:`,
 *     no `.code =`. So the position produced no site AND no unresolved, which
 *     is the one way the "REPORTED as unresolved, never dropped" bound cannot
 *     notice itself failing — a fourth instance after #9223's, #13233's and
 *     #13790's, and this one was measured rather than reasoned: with the live
 *     member's ledger entry deleted from disk, this gate exited 0.
 *     `apierrorarg` closes it, per emitted member and NOT by importing the
 *     vendor's table — registering a vendor's whole vocabulary would make this
 *     repo's accept set follow a table it does not own. What it costs and what
 *     it found is `APIERROR_ARGUMENT_POSITION_CENSUS`.
 *     ⚠️ Still bounded, and the bound is stated so nobody reads the shape as
 *     covering the vendor's own lanes: a code the VENDOR emits from inside its
 *     own routes (the `invite_only` lane the card measured) is not written in
 *     this repo at all, so no source scan reaches it. Closing that needs a
 *     declared, audited list of vendor members — a separate decision about the
 *     accept set, deliberately not taken here.
 */

import { readFileSync, readdirSync, statSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
// [#15487] The SHARED half of the regex-literal recogniser: the 14-word
// `REGEX_AFTER_KEYWORD` set, `IDENT_CHAR`, and the literal WALK (character
// class, backslash sequences, line-terminator refusal, flags) live ONCE, in
// `js-comment-mask.mjs`, which already owns "which bytes are literal". What
// stays in this file is `regexMayBeginAt` — the POSITION RULE, the one half the
// two consumers answer differently and on purpose. See `walkRegexBody`'s
// docblock for why that is the line, and `makeRegexRecogniser`'s for why the
// rule is bound once here rather than passed at each of this file's call sites.
import {
  IDENT_CHAR,
  REGEX_AFTER_KEYWORD,
  makeRegexRecogniser,
  maskComments,
  scanSource,
} from './js-comment-mask.mjs';
// [#12925] The OTHER gate's detector, imported so the kebab declaration below is
// pinned against its real recognizers rather than a paraphrase of them. That gate
// imports nothing from here, so this is a one-way edge.
import { findViolations } from './check-error-code-casing.mjs';
import { join, relative, dirname, resolve } from 'node:path';
import { isEntrypoint } from './invoked-as.mjs';
// [#16649] The ONE parse of `pnpm-workspace.yaml`'s `packages:` block, so the
// published face below enumerates members the same way the other nine callers
// do. That module deliberately declares no path population of its own, so
// importing it hands this gate no watch hints it did not already have — see its
// header, which prices the alternative.
import {
  expandWorkspaceGlob,
  isExclusionGlob,
  readWorkspaceGlobs,
  workspacePackageDirs,
} from './workspace-enumerator.mjs';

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
  '[#14626] THE NESTED TEMPLATE, across all FOUR shared textual primitives.': 242,
  '[#13790] The INLINE literal EXPRESSION at an object-literal `code:`.': 40,
  '[#14742] THE REGEX LITERAL, across all FOUR shared textual primitives.': 39,
  "[#16649] Every published package's src/ is a ledger member, never classified away.": 25,
  '[#15723] THE APIError ARGUMENT POSITION: the record is the stamp.': 44,
});

// DELETING an entry silences that battery's floor exactly as effectively as
// zeroing it, so the roster's own size is pinned too.
const SELF_TEST_BATTERY_FLOOR = 2;

// The key an assertion is filed under when no battery is open. It is not a
// declared battery, so it reds by the same set difference rather than silently
// inflating whichever battery happened to run last.
const UNATTRIBUTED_BATTERY = '(no battery open)';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const SCAN_ROOT = 'packages';
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.turbo', 'coverage', 'build']);

const LEDGER_ZOD = 'packages/spec/src/api/error-code-ledger.zod.ts';
// `StandardErrorCode` (`api/errors.zod.ts`) is built from this array (`z.enum(STANDARD_ERROR_CODES, …)`,
// #40029's enum twins), so its members are read where they are declared.
const STANDARD_CODES = 'packages/spec/src/api/standard-error-codes.ts';
const DECLARATION = 'packages/runtime/src/dispatcher-error-vocabulary.ts';

/**
 * [#16449] The SPEC FACE — now the STRICTEST sub-face of the published one
 * (#16649). `packages/spec/src/**` ships in `@objectstack/spec`'s `dist`, and
 * the #16404 ruling (director seat, decision batch #62, 2026-09-07, option D)
 * makes `ERROR_CODE_LEDGER` / `StandardErrorCode` the published contract face:
 * every code that ships in `dist` is registered there, door or no door. So a
 * stamp site under this prefix is a ledger member or it is a finding — the
 * verdicts that classify a site AWAY from registration (`pending-registration`,
 * `sandbox-authored`) are refused there, as `spec-face-unregistered`. Two
 * verdicts survive: `foreign-vocabulary` (a different vocabulary that merely
 * spells itself `code` — a driver errno, a conversion outcome, a conformance
 * fixture) and `runtime-pinned` (a template whose named pin parses every member
 * against the closed union — the registration proof, done where a scan cannot).
 * Pinned by `--self-test`.
 *
 * ⚠️ This prefix stays a LITERAL and stays separate from the enumeration below,
 * because it is the one place `pending-registration` has no allowance. Folding
 * it into the general face would delete that difference silently.
 */
const SPEC_SOURCE_FACE = 'packages/spec/src/';
const SPEC_FACE_VERDICTS = Object.freeze(new Set(['foreign-vocabulary', 'runtime-pinned']));

/**
 * [#16649] The PUBLISHED FACE's verdict set: the spec face's two, plus the
 * dated `pending-registration` allowance the header records. ⛔ Read the
 * allowance's paragraph before adding a third member — the header's exception
 * is the reason this set differs from `SPEC_FACE_VERDICTS` at all, and a member
 * added without one would be the silent carve-out that exception exists to
 * refuse.
 */
const PUBLISHED_FACE_VERDICTS = Object.freeze(
  new Set([...SPEC_FACE_VERDICTS, 'pending-registration']),
);

/**
 * [#16649] The allowance itself, as data rather than only as prose, so the
 * report can print whether it is still owed instead of asking a reader to date
 * a comment. See the header's "The one exception, named and dated" paragraph —
 * that is the authority, this is what the run prints from.
 */
const PENDING_REGISTRATION_ALLOWANCE = Object.freeze({
  granted: '2026-09-08',
  grantedBy: 'director seat, decision batch #95 (#16649)',
  owedTo: '#8846',
  scope: `'pending-registration' rows OUTSIDE ${SPEC_SOURCE_FACE}`,
  // What stood on it the day it was granted. A COUNT, not a list: an allowlist
  // would make this file the place the two rows' dispositions get decided, and
  // #8846 / #9460 own those. The live count is derived on every run below, and
  // the pair only has to move in one direction for the allowance to end.
  grantedFor: 2,
});

/**
 * [#16649] The published face's FLOOR. `derivePublishedFaces` reads manifests
 * off disk, and every read is a way for the enumeration to come back short —
 * a moved workspace glob, a manifest that stops parsing, a `src/` that moves.
 * A face list that comes back short turns this refusal off for the packages it
 * dropped, and a gate that guards part of a population reads exactly like one
 * that guards all of it: green.
 *
 * A FLOOR, not an equality — publishing a new package is ordinary work and must
 * not red — set well below the 70 measured when this landed.
 *
 * ⚠️ ⛔ THE FLOOR ALONE CANNOT CATCH A LOST GLOB, and saying otherwise would be
 * the same false comfort this gate exists to refuse. ⭐ The numbers below are
 * the PUBLISHED population — the one this floor is a floor ON. An earlier
 * revision of this paragraph counted DIRECTORIES (`packages/*` 31, 88 in all),
 * which is a different quantity from the one the floor reads, so the margin it
 * reported flattered the floor by ten. Measured on this tree, per workspace
 * glob: `packages/*` 23, `packages/services/*` 16, `packages/plugins/*` 15,
 * `packages/drivers/*` 5, `packages/connectors/*` 4, `packages/apps/*` 3,
 * `packages/triggers/*` 3, `packages/adapters/*` 1, and `packages/qa/*`,
 * `apps/*`, `examples/*` 0 each (every member under those three is private) —
 * 70 published members, out of 80 manifest-carrying member directories and 88
 * directories before the manifest filter. Losing the LARGEST glob entirely
 * still leaves 47 — comfortably over any floor low enough not to red on
 * ordinary churn, but a margin of 7, not the 17 the directory count implied. And
 * `expandWorkspaceGlob` returns `[]` for a glob whose parent directory is gone,
 * SILENTLY. So `packages/*` could vanish, taking `packages/spec` with it, and a
 * floor of 40 would not notice.
 *
 * That is what {@link emptyWorkspaceGlobs} is for: the floor catches a
 * collapse, the per-glob presence pin catches a vanished parent, and neither is
 * a completeness claim about the members inside a glob that still resolves.
 */
const PUBLISHED_SOURCE_FACE_FLOOR = 40;

/**
 * [#17145] The expansion this pin means by "member": the directories a glob
 * resolves to that actually carry a `package.json`.
 *
 * ⛔ NOT `expandWorkspaceGlob` raw. Eight of this workspace's 88 directories are
 * CATEGORY directories holding no manifest at all — all eight under `packages/`:
 * adapters, apps, connectors, drivers, plugins, qa, services, triggers. So a raw
 * expansion counts a thing that is not a member and the pin's own message ("NO
 * member") says something the pin did not measure. The failure that hides in
 * the gap is the realistic one: members move one level deeper,
 * `pnpm-workspace.yaml` does not follow, the parent still exists, the glob
 * still resolves to category directories — and the pin stays quiet while every
 * member under it has left the published face. Measured before this filter
 * landed: `content/*` (two directories, neither a member) was accepted silently.
 *
 * ⛔ And NOT the PUBLISHED filter either, which would be the wrong correction in
 * the other direction: three live globs (`packages/qa/*`, `apps/*`,
 * `examples/*`) enumerate real members of which none is published, so a
 * published-filtered pin reds on a healthy tree. "Member" is pnpm's word and
 * the manifest is pnpm's test; publication is the FLOOR's question, below.
 *
 * @param {string} root
 * @param {string} glob
 * @returns {string[]} repo-relative member directories, unsorted
 */
function expandWorkspaceMembers(root, glob) {
  return expandWorkspaceGlob(root, glob).filter((dir) => existsSync(join(root, dir, 'package.json')));
}

/**
 * [#16649] Every non-exclusion workspace glob that expands to NO MEMBER.
 *
 * Zero on this tree, and that is the whole point: a glob expanding to nothing
 * is either a directory that moved without `pnpm-workspace.yaml` following it,
 * or a category deliberately emptied whose glob nobody deleted. The first turns
 * this gate's refusal off for everything under it; the second is a one-line
 * cleanup. Both are worth a red, and neither is visible in a member COUNT.
 *
 * `readGlobs` / `expand` are injected so `--self-test` can drive a workspace
 * this repo does not have. ⚠️ Every caller that drives it over the LIVE tree
 * passes {@link expandWorkspaceMembers} — production and `--self-test` reading
 * two different populations is the defect #17145 carded, not a spare knob.
 */
export function emptyWorkspaceGlobs({ readGlobs, expand, awaiting = new Set() }) {
  return readGlobs()
    .filter((glob) => !isExclusionGlob(glob))
    .filter((glob) => !awaiting.has(glob))
    .filter((glob) => expand(glob).length === 0);
}

/**
 * Workspace globs `pnpm-workspace.yaml` declares AHEAD of the tree they match:
 * the objectui import under `ui/` (objectstack#25677, wired by #25697). Each
 * is excused from the empty-glob refusal above ONLY while
 * {@link AWAITING_IMPORT_MARKER} is absent; the moment the import lands, every
 * one of them must expand to members or it is the finding it always was. The
 * self-test holds the map against the live workspace (every key is a declared
 * glob) and against both states of the marker. Retire the map with the import.
 */
export const WORKSPACE_GLOBS_AWAITING_IMPORT = Object.freeze({
  ui: 'objectui import (objectstack#25677): the `ui` root manifest itself (`object-ui-monorepo`)',
  'ui/packages/*': 'objectui import (objectstack#25677): the @object-ui/* packages',
  'ui/apps/*': 'objectui import (objectstack#25677): the Console and the docs site',
  'ui/examples/*': 'objectui import (objectstack#25677): objectui example apps',
});

/** The file whose presence ends the excuse: the imported tree's root manifest. */
export const AWAITING_IMPORT_MARKER = 'ui/package.json';

/**
 * The globs excused from the empty-glob refusal on the tree at `root`: the
 * whole {@link WORKSPACE_GLOBS_AWAITING_IMPORT} key set while the marker is
 * absent, nothing once it exists.
 *
 * @param {string} root
 * @returns {Set<string>}
 */
export function awaitingImportGlobs(root) {
  return existsSync(join(root, AWAITING_IMPORT_MARKER))
    ? new Set()
    : new Set(Object.keys(WORKSPACE_GLOBS_AWAITING_IMPORT));
}

/**
 * [#16649] Every published workspace member's `src/`, as repo-relative prefixes.
 *
 * "Published" is `name && private !== true` — the same test
 * `check-published-files.mjs` applies, and the reason is the ruling's own: the
 * face is about what a consumer INSTALLS, so a member that npm never publishes
 * is outside it however its path is spelled.
 *
 * ⚠️ It emits one prefix per published MEMBER and does not probe the disk for
 * `src/`. A member that has none (today exactly one, `packages/console`, which
 * ships a built console) contributes a prefix that matches nothing — inert, and
 * cheaper than the `existsSync` it would take to drop it. So the count below is
 * published MEMBERS, not members-with-sources, and the report says so; on the
 * tree this landed against the two numbers are 70 and 69.
 *
 * `readManifest` is injected so `--self-test` can drive this over a fixture
 * workspace instead of the repo's own.
 */
export function derivePublishedFaces({ dirs, readManifest }) {
  const faces = [];
  for (const dir of dirs) {
    let manifest;
    try {
      manifest = JSON.parse(readManifest(`${dir}/package.json`));
    } catch {
      continue;
    }
    if (!manifest?.name || manifest.private === true) continue;
    faces.push(`${dir}/src/`);
  }
  return faces.sort();
}

/**
 * [#16649] Which face a site sits in, and therefore which verdict set answers
 * for it. `null` means no published face reaches the file at all — a private
 * member's `src/`, or anything outside a `src/` — and no face finding is owed.
 */
export function faceFor(file, publishedFaces) {
  if (file.startsWith(SPEC_SOURCE_FACE)) return 'spec';
  return publishedFaces.some((prefix) => file.startsWith(prefix)) ? 'published' : null;
}

// ---------------------------------------------------------------------------
// The registered vocabulary — read from spec SOURCE, never from a build
// ---------------------------------------------------------------------------

/**
 * `ERROR_CODE_LEDGER`'s members. Anchored on the declaration and its
 * `} as const` terminator rather than scanning the whole file, so the prose
 * above it (which quotes retired codes by name) cannot leak in.
 */
export function parseLedgerCodes(source) {
  const start = source.indexOf('export const ERROR_CODE_LEDGER');
  if (start < 0) throw new Error(`${LEDGER_ZOD}: ERROR_CODE_LEDGER not found — the deriver's anchor moved.`);
  const body = source.slice(start);
  const end = body.indexOf('\n} as const');
  if (end < 0) throw new Error(`${LEDGER_ZOD}: ERROR_CODE_LEDGER terminator not found — the deriver's anchor moved.`);
  return new Set([...body.slice(0, end).matchAll(/'([A-Z][A-Z0-9_]*)'/g)].map((m) => m[1]));
}

/** `StandardErrorCode`'s members: the `STANDARD_ERROR_CODES` array it is built from, up to its own closing bracket. */
export function parseStandardCodes(source) {
  const block = /export const STANDARD_ERROR_CODES = \[([\s\S]*?)\n\]/.exec(source);
  if (!block) throw new Error(`${STANDARD_CODES}: STANDARD_ERROR_CODES not found — the deriver's anchor moved.`);
  return new Set([...block[1].matchAll(/'([A-Z][A-Z0-9_]*)'/g)].map((m) => m[1]));
}

// ---------------------------------------------------------------------------
// The scan
// ---------------------------------------------------------------------------



/**
 * The recognised ways this repo stamps a semantic code onto a value.
 * PUBLISHED, and each pinned by `--self-test`. See the header on why.
 */
export const SHAPES = [
  // `err.code = 'X'` — stamped onto a value about to be thrown.
  // [#9460] The left-hand side is no longer required to be a BARE identifier.
  // The old anchor (`[^\w.$][\w$]+\.code`) demanded a word character where
  // `(err as any).code = 'X'` puts a `)`, so the single most common way this
  // repo stamps a code onto a caught-or-constructed value — through a cast —
  // was invisible in the very shape named for it.
  { name: 'assign', re: /\.code\s*=\s*'([A-Za-z][A-Za-z0-9_]*)'/g, resolve: 'literal', lowercase: 'casing-gate' },
  // `readonly code = 'X'` / `readonly code: T = 'X'` — an error class's identity.
  { name: 'classfield', re: /\breadonly\s+code\s*(?::[^=;\n]+)?=\s*'([A-Za-z][A-Za-z0-9_]*)'/g, resolve: 'literal', lowercase: 'here' },
  // `readonly code = CONST` — the same, one indirection away.
  { name: 'classconst', re: /\breadonly\s+code\s*(?::[^=;\n]+)?=\s*([A-Z][A-Z0-9_]*)\s*[;,\n]/g, resolve: 'constant', lowercase: 'here' },
  // `code: 'X'` in an object literal (constructor options, Object.assign, a
  // returned envelope). The broadest shape, and the reason verdicts exist:
  // plenty of these are not wire codes at all.
  { name: 'objlit', re: /\bcode:\s*'([A-Za-z][A-Za-z0-9_]*)'/g, resolve: 'literal', lowercase: 'casing-gate' },
  // [#9223] `code: CONST` in an object literal — the SAME indirection
  // `classconst` already follows, in the shape that stamps most of this repo's
  // codes. Left out of the original four, it was the gate's own blind spot:
  // `objlit` required a quoted literal, so a constant in an object literal
  // matched nothing at all and was never even reported as unresolved.
  { name: 'objlitconst', re: /\bcode:\s*([A-Z][A-Z0-9_]*)\s*[,;}\n]/g, resolve: 'constant', lowercase: 'here' },
  // [#9223] A template-literal `code:`. Evaluating one needs the RUNTIME values
  // of its interpolations, which a source scan does not have — so it is
  // reported as unresolved, which is what the header's bound requires of any
  // value this gate cannot reduce to a literal. A template with no
  // interpolation is just a literal wearing backticks and is treated as one.
  { name: 'objlittemplate', re: /\bcode:\s*`([^`]*)`/g, resolve: 'template', lowercase: 'here' },
  // [#9460] `x.code = ident` — the assign position's INDIRECT sibling, and the
  // last of the four stamp positions to get one. `objlitconst` (#9223) closed
  // this exact gap for object literals; the assign position kept it, so
  // `err.code = DENY_CODE` and `err.code = code` both matched nothing at all.
  //
  // Two different indirections arrive through one regex, so it emits two shape
  // names rather than pretending they are one thing:
  //   - `assignconst` — the identifier is a constant `resolveConstant` can
  //     reduce to a literal, exactly as in the object-literal position.
  //     [#9568] "Constant" is the resolver's question, not the casing's: a
  //     lower-case LOCAL `const code = cond ? 'A' : 'B'` reduces to both of
  //     its branches and is emitted under this same name (from the branch
  //     below, since this regex reads the SCREAMING_SNAKE convention).
  //   - `codehelper`  — the identifier is a PARAMETER of the enclosing function
  //     or constructor, which makes that function a code-carrying helper
  //     (`postureError(code, message)`, `makeError(status, code, message)`).
  //     The literal then lives at the CALL SITES, at that parameter's index,
  //     and nowhere near a `code` token — so no `code`-anchored pattern in
  //     either this gate or `check:error-code-casing` can see it. See
  //     `helperCodesFor`.
  { name: 'assignconst', re: /\.code\s*=\s*([A-Z][A-Z0-9_]*)\s*[;,\n)]/g, resolve: 'constant', lowercase: 'here' },
  // [#9460] `x.code = param` inside a CODE-CARRYING HELPER — the one stamp
  // position whose literal is nowhere near the token `code`. Structural, not
  // textual: it fires only when the assigned identifier is a PARAMETER of the
  // enclosing function or constructor, which is what makes that declaration a
  // helper and its call sites the place the codes live. See `helperCodesFor`.
  // [#9568] When it is NOT a parameter, this shape hands the identifier to
  // `resolveConstant` before giving up on it — that is where a local ternary
  // of literals is reduced, and it reports under `assignconst`.
  { name: 'codehelper', re: /\.code\s*=\s*([A-Za-z_$][\w$]*)\s*[;,\n)]/g, resolve: 'helper', lowercase: 'here' },
  // [#13233] The SAME helper reasoning as `codehelper`, in the OBJECT-LITERAL
  // stamp position: `return { severity, code, message }` (shorthand) and
  // `{ code: code }` / `{ code: errCode }` (longhand). `codehelper` was
  // anchored on the assignment operator, but "the identifier is a PARAMETER,
  // so the literals live at the CALL SITES" is a property of the HELPER, not
  // of `=`. Until this shape landed, no pattern in either gate fired here at
  // all — no site AND no unresolved, the one way this gate's "reported, never
  // dropped" bound cannot notice itself failing.
  //
  // The regex is a CANDIDATE generator, not the shape. Two structural guards
  // in `deriveSites` decide, and both are load-bearing:
  //   · the innermost enclosing bracket at the `code` token must be `{`, which
  //     is what separates an object literal from the argument list
  //     `f(a, code, b)` and the array `[a, code]`. A regex cannot earn that —
  //     measured on this tree: the naive `[{,]` anchor alone reports 19
  //     helpers where the structural guard reports 13, and not one of the six
  //     extras is an object-literal stamp (`onChildExit(sig, code)` and
  //     `findBareAny(code)` are argument lists; `postureError` is already a
  //     `codehelper` site read through its own call). This is the same
  //     over-match that made #13131 discard a regex instrument for the census.
  //   · the identifier must be a PARAMETER of the enclosing declaration
  //     (`helperCodesFor`), exactly as in the assignment position.
  // ⛔ Named `objlithelper` rather than folded into `codehelper` on purpose:
  // SHAPES is a PUBLISHED list whose price is that an unrecognised spelling
  // reports nothing, so a new recognizer that hides under an existing name
  // cannot be counted, pinned or ratcheted separately from the one it borrows.
  { name: 'objlithelper', re: /(?:\bcode\s*:\s*|[{,]\s*(?=code\s*[,;}\n]))([A-Za-z_$][\w$]*)\s*[,;}\n]/g, resolve: 'objlithelper', lowercase: 'here' },
  // [#13790] `code: <an INLINE expression of literals>` in an object literal —
  // a ternary, or a `||`/`??` chain, written AT THE STAMP with every branch
  // already a literal. The FIFTH object-literal position, and the one each of
  // the other four declines for its own reason: `objlit` wants the quote
  // IMMEDIATELY after the colon and the condition comes first; `objlitconst`
  // wants a SCREAMING_SNAKE identifier there; `objlittemplate` wants backticks;
  // and `objlithelper`'s candidate regex captures the CONDITION's identifier
  // (`isProvisioning`), which is not a parameter, so it declines. Reached by no
  // shape at all is no site AND no unresolved — the one way this gate's
  // "REPORTED as unresolved, never dropped" bound cannot notice itself failing,
  // in a third position after #9223's and #13233's.
  //
  // ⭐ Unlike every other indirect shape here, this one needs NO resolver.
  // `literalCodeValues` already reduces the expression, so the shape is exactly
  // "reduce the value text between `code:` and the property's terminating
  // top-level comma". `resolveIdent` is deliberately left at its default
  // (answer nothing): an identifier limb then makes the whole expression
  // unreducible under the ALL-OR-NOTHING rule, which is what keeps this shape
  // out of the lower-case-LOCAL position #13478 censused rather than quietly
  // annexing it — and it is also what makes the widening cheap (see
  // INLINE_LITERAL_EXPRESSION_CENSUS: 218 of the 222 candidates on this tree
  // cost nothing because a type annotation reduces to nothing by the same rule).
  //
  // ⛔ The anchor is the STRICT `code:` of its three literal siblings, not
  // `objlithelper`'s `code\s*:\s*`. Measured, not preferred: the loose spelling
  // matches the COLON OF A TERNARY — `typeof issue.code === 'string' ? issue.code
  // : 'unknown'` in `thrown-cause-diagnostics.ts` reads as a `code :` stamp of
  // `'unknown'` — which is a false position this shape would have no structural
  // way to reject. `objlithelper` can afford the loose anchor because its
  // parameter guard rejects it; this shape's guard is the reduction, and the
  // reduction succeeds on that text.
  //
  // The regex is a CANDIDATE generator, not the shape. Three guards in
  // `deriveSites` decide, and each one's cost on the real tree is a row in
  // INLINE_LITERAL_EXPRESSION_CENSUS.
  //
  // ⛔ Named separately rather than folded into `objlit` for the reason
  // `objlithelper` records: SHAPES is a PUBLISHED list whose price is that an
  // unrecognised spelling reports nothing, so a recognizer hiding under an
  // existing name cannot be counted, pinned or ratcheted apart from it.
  //
  // ⛔ The negative lookahead is NOT an optimisation, and removing it reds the
  // kebab pin. #12925 declares the kebab DIAGNOSTIC vocabulary outside BOTH
  // gates and pins that declaration by counting RECOGNIZER MATCHES rather than
  // findings — precisely because a shape can match a value and still report
  // nothing. A bare `code:` anchor MATCHES `code: 'unknown-component'` even
  // though every guard below then declines it, which would read as this gate
  // adopting that vocabulary. A bare quoted literal is `objlit`'s anyway (or,
  // for a kebab one, nobody's by declaration), so refusing it in the regex
  // costs this shape nothing and keeps the published population honest.
  { name: 'objlitexpr', re: /\bcode:(?!\s*'[^']*'\s*[,;}\n])\s*/g, resolve: 'objlitexpr', lowercase: 'here' },
  // [#15723] The ARGUMENT POSITION of `APIError.from(status, record)` and
  // `new APIError(status, record)` — the FIFTH stamp position, and the first
  // one with no `code` token anywhere near the value.
  //
  // `APIError.from` copies `record.code` onto the body it constructs, so the
  // record IS the stamp. When that record is a MEMBER EXPRESSION on a binding
  // this file imports — `BASE_ERROR_CODES.USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL`,
  // better-auth's own documented idiom, live in `auth-manager-before-hook.ts` — the member
  // NAME is the code: a vendor code table built by `defineErrorCodes` maps each
  // KEY to `{ code: <that key>, message }`, and the repo's own restated records
  // (`admin-impersonate-endpoint.ts`'s `USER_NOT_FOUND`) carry the same shape.
  //
  // No shape in either gate reached here. `objlit` / `objlitconst` /
  // `objlitexpr` need a `code:` anchor and there is none; `assign*` need a
  // `.code =`; `check:error-code-casing` needs a QUOTED literal beside the
  // token `code` and the argument carries neither quote nor token. So the
  // position produced no site AND no unresolved — the silence this gate's
  // "REPORTED as unresolved, never dropped" bound cannot notice, in a fourth
  // position after #9223's, #13233's and #13790's. Controlled measurement, not
  // inference: with the one live member's ledger entry deleted from disk, this
  // gate still exited 0.
  //
  // The regex is a CANDIDATE generator, not the shape. Four guards in
  // `deriveSites` decide, and what each costs on the real tree is a row in
  // APIERROR_ARGUMENT_POSITION_CENSUS:
  //   ① argument ONE, never argument zero — argument zero is the HTTP status
  //      NAME (`'UNPROCESSABLE_ENTITY'`), better-call's vocabulary and not an
  //      ADR-0112 code. Reading it would invent a finding at every one of the
  //      30 candidate calls on this tree.
  //   ② a MEMBER EXPRESSION, nothing else. An object literal at this position
  //      carries its own `code:` and is `objlit` / `objlitconst`'s (24 of the
  //      30); a bare identifier names a local record whose own object literal
  //      those shapes already read (5 of the 30). Annexing either would derive
  //      one site twice under two names.
  //   ③ the OBJECT must be a binding this file IMPORTS (`importedBindings`):
  //      static, `await import()` destructuring, or the `Promise.all([import…])`
  //      form this repo's own plugin-auth uses. This is the guard the ruling
  //      names, and it is what makes "the member name is the code" an inference
  //      about a CODE TABLE rather than about any dotted expression.
  //   ④ the MEMBER must be spelled in ADR-0112 D1's value space
  //      (`^[A-Z][A-Z0-9_]*$`). A table whose keys are not codes cannot have a
  //      key read as one.
  //
  // ⭐ Guards ③ and ④ fail LOUD, not silent: a member expression this shape
  // cannot turn into a code goes to `unresolved` (reason `vendor-member`), so
  // an import spelling `importedBindings` does not know REDS this gate instead
  // of going quiet. That is the opposite of every other shape's failure
  // direction and it is deliberate — the price a published recogniser normally
  // pays is silence, and at THIS position silence is the entire defect.
  //
  // ⛔ Named separately rather than folded into an existing shape, for the
  // reason `objlithelper` and `objlitexpr` both record: SHAPES is a PUBLISHED
  // list whose price is that an unrecognised spelling reports nothing, so a
  // recogniser hiding under an existing name cannot be counted, pinned or
  // ratcheted apart from the one it borrows.
  //
  // `lowercase: 'here'` for the reason every indirect shape carries it: there
  // is no quoted literal beside a `code` token for `check:error-code-casing` to
  // match, so delegating would be a hole rather than a hand-off. Guard ④ means
  // this shape never hands `keep` a lower-case value at all — it reports one as
  // unresolved instead.
  {
    name: 'apierrorarg',
    re: /\b(?:new\s+APIError|APIError\s*\.\s*from)\s*\(/g,
    resolve: 'apierrorarg',
    lowercase: 'here',
  },
];

/**
 * [#13790] The object-literal shapes `objlitexpr` is the REMAINDER of, anchored
 * so a candidate token can be asked "are you already theirs?".
 *
 * Built from their own published regexes rather than re-derived as a private
 * copy of "a quoted literal, a SCREAMING_SNAKE identifier or a template": a
 * paraphrase drifts from what it paraphrases, and a drift in THIS direction
 * makes two shapes report one position — the double-count that a published,
 * ratcheted shape list has no way to notice.
 */
const OBJECT_LITERAL_SIBLING_ANCHORS = ['objlit', 'objlitconst', 'objlittemplate'].map(
  (name) => new RegExp(`^(?:${SHAPES.find((sh) => sh.name === name).re.source})`),
);

/**
 * ## [#12925] Kebab-case DIAGNOSTIC codes are a SEPARATE VOCABULARY — declared
 * ## out of BOTH gates' population, once, here
 *
 * This repo authors two families of code-shaped string. `error.code` is one:
 * ADR-0112 D1 rules its value space `^[A-Z][A-Z0-9_]*$`, this gate reports what
 * is outside the registered set, and `check:error-code-casing` owns the
 * lowercase sweep. The other is the AUTHOR-TIME DIAGNOSTIC code — `{ severity,
 * code, message, tag }` records that describe an ARTIFACT rather than a
 * request, carry a severity that can be a warning, and never reach `error.code`.
 * That is the D6c genre, and `@objectstack/sdui-parser` spells its whole
 * diagnostic vocabulary in KEBAB: `unknown-component`, `forbidden-tag`,
 * `missing-required-prop`, …
 *
 * Neither gate has ever covered that family, and until this declaration NOTHING
 * said so. Not one of the published grammars admits a hyphen — `assign`,
 * `classfield`, `objlit`, `literalCodeValues` and the template shape here, and
 * every pattern in `check:error-code-casing`, whose grammar is `[a-z][a-z0-9_]*`
 * — so a kebab literal matches NO pattern in EITHER gate. Both run green over
 * the file, both count it in "files scanned", and neither has anything to say.
 *
 * ⭐ This declaration is NOT a weakening. Coverage of this family is already
 * zero and this changes no verdict; what changes is that the silence is now
 * DECLARED rather than accidental. The bound this gate states for itself — a
 * value it cannot reduce is REPORTED, never dropped — was being honoured for
 * the constant form and quietly violated for the literal form, because a value
 * outside every grammar fires no pattern and so cannot report itself.
 *
 * ## Why the declaration is here and not in each gate
 *
 * Two gates each carrying half of a boundary is what produced the hole: this
 * one delegates a lowercase literal in `objlit`/`assign` to that one, that one
 * defers a value with no literal at the position back to this one, and a kebab
 * literal is in the seam — it HAS a literal, and it is lowercase, and neither
 * grammar spells it. So the boundary is stated ONCE, in the file that already
 * documents the pair's division of labour, and `--self-test` below pins it
 * against BOTH gates' recognizers by importing the other gate's detector rather
 * than paraphrasing it.
 *
 * ## The measurement behind it (re-measured on this tree, not relayed)
 *
 *   packages/sdui-parser, non-test source, 7 files in this gate's population:
 *     24 distinct diagnostic codes — 8 stamped as `code: '…'` directly,
 *        16 through the code-carrying helper `Parser#error(code, …)`
 *     24 of 24 kebab-shaped; 0 non-kebab code VALUES in the package
 *     this gate's SHAPES: 0 hits   ·   check:error-code-casing: 0 findings
 *   The zeros are readings, not dead instruments: on independent populations
 *   the same two instruments return 6 and 6 (`metadata-protocol/build-probes.ts`,
 *   snake_case diagnostics) and 25 and 0 (`runtime/dispatcher-error-vocabulary.ts`,
 *   SCREAMING_SNAKE). And the subject file IS inside the scanned set — it is
 *   read and matches nothing, which is the whole defect.
 *
 * ⚠️ And matching is not the same as seeing. Ablated while pinning this:
 * widening `objlit` alone to admit a hyphen makes the literal MATCH and still
 * reports nothing, because `objlit` carries `lowercase: 'casing-gate'` and that
 * delegation hands the value to the gate whose grammar excludes the hyphen —
 * back into the same seam, one layer deeper. So the boundary this declares, and
 * the boundary `--self-test` pins, is the RECOGNIZER population, not the finding
 * list: a pin watching findings sits green through that widening.
 *
 * ## ⛔ What this declaration deliberately does NOT do
 *
 * ⛔ It does not widen any grammar to admit a hyphen. Widening would newly
 * resolve other constants across the repo into SITES, and every new site then
 * needs a declaration row in the table this gate reconciles against. That blast
 * radius is UNMEASURED. Measuring it is a gate-POPULATION change, which is a
 * maintainer decision on its own card — never a rider on a declaration.
 *
 * ⛔ It does not rename the diagnostic family to SCREAMING_SNAKE so a regex can
 * see it. Kebab is that vocabulary's established convention across all 24 of
 * them; renaming bends a vocabulary to fit a pattern.
 *
 * ⛔ And it does not become a general licence: this covers the kebab DIAGNOSTIC
 * shape only. A hyphen in a value that reaches `error.code` is still outside
 * ADR-0112 D1 and still a defect — there is simply no gate that can see one, and
 * that is now on the record instead of in the gap between two regexes.
 */
export const KEBAB_DIAGNOSTIC_VOCABULARY = Object.freeze({
  /** The shape declared out of both gates' population. */
  shape: /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/,
  /** A member, used by `--self-test` as the probe. */
  sample: 'unknown-component',
  /**
   * Its non-kebab TWIN — the same characters with the hyphens spelled `_`.
   * `--self-test` runs both through every recognizer, so the pin isolates the
   * HYPHEN as the only reason the sample is unseen, rather than asserting a
   * zero that a broken harness would also produce.
   */
  twin: 'unknown_component',
  /** The package that owns this vocabulary, and the witness for the pin. */
  owner: 'packages/sdui-parser',
  /** Governed by: NEITHER gate. Stated so a run can print it. */
  governedBy: 'neither — an author-time diagnostic vocabulary, ADR-0112 D6c genre',
});

/**
 * ## [#13233] The OBJECT-LITERAL stamp position — CLOSED, and what it cost
 *
 * `codehelper` was anchored on an ASSIGNMENT: its regex is `.code = ident`.
 * The reasoning it implements — "the identifier is a PARAMETER, so the literals
 * live at the CALL SITES" — is a property of the HELPER, not of the assignment
 * operator, and it holds just as well for the equally ordinary helper that
 * builds an object literal:
 *
 *     function postureError(code: string, message: string) {
 *       return { severity: 'error', code, message };   // <- nothing matched
 *     }
 *
 * No shape in either gate anchored there. `objlit` needs a quote, `objlitconst`
 * needs a SCREAMING_SNAKE identifier after the colon (and the conventional
 * parameter name is `code`), `objlittemplate` needs backticks, and `codehelper`
 * needs the `.code =`. So it was worse than a wrong verdict: no pattern fired
 * at all, which means there was no site AND no unresolved entry — nothing
 * reported, and nothing saying so. That is precisely the bound this gate states
 * for itself ("a value it cannot reduce is REPORTED, never dropped") failing in
 * the one way the bound cannot notice. `objlithelper` in SHAPES closes it.
 *
 * ## TWO blindnesses, and BOTH are now closed
 *
 * ① POSITION. The object-literal stamp position had no shape. [#13233] CLOSED —
 *    `objlithelper`, guarded structurally by `enclosingOpeners` (the enclosing
 *    bracket must be `{`) and by `helperCodesFor` (the identifier must be a
 *    parameter).
 * ② DECLARATION FORM. `enclosingDeclaration`'s `DECL_HEADER_RE` recognised
 *    `function f(`, `constructor(` and `const|let|var f = (` — and NO class
 *    method. [#13226] CLOSED — see `METHOD_HEADER` below.
 *
 * They were independent, and the card's own live instance needed BOTH:
 * `Parser#error(code, message, start?, tag?)` in `packages/sdui-parser` is a
 * class method that stamps through an object literal. ⭐ It is reached now, and
 * `--self-test`'s boundary case — which asserted for one round that a
 * class-method-through-object-literal helper derives NOTHING — is the
 * assertion that flipped to say so.
 *
 * ## What each closure cost, measured on `packages/**` non-test source
 *
 * ② moved NOTHING: sites and `unresolved` were byte-identical before and after,
 * for two reasons, and the second is the one that carried forward. No class-
 * method helper stamps in the ASSIGNMENT position today (of the 17 `.code =
 * ident` matches, 5 are true helpers and every one is a `function` or a
 * `constructor`). And the 4 helpers ② unblocked all stamp through an OBJECT
 * literal, so ① still dropped them — their cost was ①'s to pay, and ① has now
 * paid it.
 *
 * ① is the expensive one:
 *
 *   helpers reached              13 (all named; see `invisibleDeclarationForms`)
 *   (a) call sites newly reached 117  — 76 reduce to a literal, 41 do not
 *   (b) NEW verdict rows          29  — 0 of them already carried a row
 *   (c) helpers that reduce to NOTHING  5
 *
 * (b) is one genre end to end: 29 lowercase ADR-0114 D2 `FieldErrorCode`
 * members (`required`, `invalid_type`, `min_value`, …) in four files, every one
 * stamped by a helper whose `code` parameter is TYPED to that closed enum. They
 * land at `ApiError.details.fields[].code`, never at `error.code` — ADR-0112 D6
 * genre — and they are declared `foreign-vocabulary` in `UNREGISTERED_CODE_SITES`.
 *
 * (c) was the card's declared BLOCKER, and it is answered by mechanism rather
 * than by suppression: an `unresolved` entry with reason `helper` is now
 * DISCHARGEABLE by a row in `UNRESOLVED_CODE_HELPERS`, reconciled in both
 * directions like any site row. Every other unresolved reason stays an
 * unconditional red, because every other reason names a remedy the author can
 * carry out. See `reconcile`.
 *
 * ## ⚠️ The precision this position does NOT have — measured, not conceded
 *
 * `.code = ident` needs a property called `code` on a value being MUTATED,
 * which in this repo is almost always an error. `{ code }` is simply how any
 * record carries any field named `code`, and the widening reaches all of them.
 * Of the 13 helpers, TWO carry no error code whatsoever:
 * `auth-manager.deliverPhoneOtp(phone, code)` stamps an SMS one-time password,
 * and `check-yaml-examples.block(code, decl)` stamps a raw YAML fence body.
 *
 * ⛔ And there is no sibling-key test that separates them, which was measured
 * rather than assumed. The obvious candidate — require the stamping literal to
 * carry a `message` sibling, the ADR-0112 envelope shape this record's own
 * `shorthand` spells — FAILS on the largest true positive: `record-validator`'s
 * `fail` stamps `{ field, code, def, constraint, messageKey, options, value }`
 * with no `message` at all, and alone contributes 15 of the 29 rows.
 * `share-links.sendErr` stamps `{ code }` and nothing else. A narrowing that
 * dropped the two false positives would drop 25 of the 29 rows with them.
 *
 * ⇒ the two are CLASSIFIED in `UNRESOLVED_CODE_HELPERS`, not filtered out. A
 * predicate drawn around the cases one finds inconvenient is an exemption
 * wearing a predicate's clothes, and it would have been drawn where no
 * principle could later re-derive it.
 *
 * ## No victim today — verified, not assumed
 *
 * Of the 33 SCREAMING_SNAKE values reached, 33 are already registered; the
 * count of values BOTH ADR-0112 D1 shaped AND unregistered — a real wire code
 * hiding behind this blindness — is ZERO. `check:error-code-casing` likewise
 * reports nothing on any file involved. So closing this prevented a future
 * defect; it fixed no present one. ⛔ It is a property of the TREE, not of the
 * gate, so it expires: re-measure rather than citing this line.
 *
 * ⚠️ One bound none of these numbers has. `helperCodesFor` scans only the
 * DECLARING file, so every count is over IN-FILE call sites. An exported helper
 * called from other packages contributes 0 — `sendError` in
 * `packages/types/src/response-envelope.ts` has 0 in-file calls and is one of
 * the five in (c). That figure is a LOWER bound on (a), never an upper one.
 *
 * ## ⛔ What this closure deliberately does NOT do
 *
 * ⛔ It does not widen the literal grammar to admit a hyphen so that
 * `Parser#error`'s kebab call sites reduce. That family is declared out of BOTH
 * gates by `KEBAB_DIAGNOSTIC_VOCABULARY` above, and reducing it here would move
 * that boundary under cover of a position change.
 * ⛔ It does not reach a `code:` fed by a lower-case LOCAL in an object literal
 * (`const c = x ? 'A' : 'B'; return { code: c }`) — the object-literal twin of
 * the `assignconst` local #9568 closed for the assign position. `objlithelper`
 * declines it (the identifier is not a parameter), `objlitconst` needs
 * SCREAMING_SNAKE, and `objlit` needs a quote. Still UNCLOSED — but no longer
 * UNCENSUSED: [#13478] measured it at CENSUSED-AND-EMPTY, zero live instances,
 * so the widening is PREVENTIVE and not a live defect. See `localTwinCensus`.
 * ⛔ It does not admit the ANONYMOUS ARROW, for the reason below: a nameless
 * helper offers nothing for a call scan to anchor on.
 */
export const OBJECT_LITERAL_CODE_HELPER_BLINDNESS = Object.freeze({
  /**
   * The two spellings of the position, now RECOGNISED. Each is a complete
   * helper whose only difference from `SAME_GENRE_CONTROL` is the stamping
   * line, and `--self-test` drives all three: the assignment control and both
   * object-literal spellings must now derive the SAME site, which is how a
   * closure that only half-works is caught.
   */
  shorthand: `  return { severity: 'error', code, message };`,
  longhand: `  return { severity: 'error', code: code, message };`,
  /**
   * The SAME-GENRE control: the identical helper stamping through the
   * assignment `codehelper` implements. It was the witness that the zero on the
   * object-literal spellings was a READING rather than a broken harness; it is
   * now the EQUIVALENCE partner, and it is still checked on every run, because
   * "both derive the same thing" reads identically when both are broken.
   */
  control: `  const e = new Error(message);\n  (e as any).code = code;\n  return e;`,
  /** Unregistered in both `StandardErrorCode` and the ledger, in both casings. */
  probe: 'HELPER_SCREAMING',
  probeLowercase: 'helper_lowercase',
  /**
   * Declaration forms `enclosingDeclaration` still cannot see.
   *
   * [#13226] `class method` came off this list — `METHOD_HEADER` recognises it.
   * The anonymous arrow stays, and stays for a reason that is not laziness: it
   * has no NAME, and every one of `helperCodesFor`'s call scans is built from
   * the declaration's name. A nameless helper can therefore produce neither a
   * site nor an `unresolved` — there is nothing to search for — so admitting it
   * to `DECL_HEADER_RE` would buy exactly nothing and would cost the header
   * regex its anchor. Reaching it needs call-graph resolution this textual scan
   * does not have; it is a DIFFERENT card, not a loose end of this one.
   *
   * ⛔ Also still unrecognised, and never on this list because no census has
   * been run on it: a class PROPERTY holding an arrow, `private fail = (code) =>`.
   */
  invisibleDeclarationForms: Object.freeze(['anonymous arrow']),
  /** [#13226] Declaration forms that ARE recognised, in `DECL_HEADER_RE` order. */
  recognisedDeclarationForms: Object.freeze(['function', 'constructor', 'const/let/var arrow', 'class method']),
  /** The live instance the two closures together made reachable. */
  liveInstance: 'packages/sdui-parser/src/parse.ts  Parser#error(code, message, start?, tag?)',
  /**
   * [#13233] What closing the POSITION actually moved, re-derived on this tree
   * through the real `deriveSites` rather than through a separate instrument.
   */
  /**
   * [#14626] RE-CHECKED against the primitive change rather than assumed: with
   * the template-literal mode in, `objlithelper` derives the SAME 29 sites and
   * the SAME 5 `unresolved` entries over the same helper positions as it did
   * before (diffed key-by-key, both directions empty). These figures record
   * what #13233's POSITION closure moved on its own tree and are a historical
   * delta rather than a census of today's; nothing here moved.
   */
  measured: Object.freeze({
    helpers: 13,
    callSitesNewlyReached: 117,
    newVerdictRows: 29,
    unresolvedHelpers: 5,
    unresolvedHelpersDischarged: 5,
    unregisteredWireCodesHiding: 0,
    /**
     * Helpers whose `code` parameter carries no error code at all — an SMS
     * one-time password and a YAML fence body. The precision the object-literal
     * position cannot have, kept as a NUMBER so that "the widening is clean"
     * cannot quietly become the story.
     */
    nonErrorCodeHelpersReached: 2,
  }),
  /**
   * [#13478] THE CENSUS the sibling card was closed on, and this one was opened
   * for. Question: what would admitting a `code:` fed by a lower-case LOCAL in
   * an object literal — the twin of `assignconst`, above — newly reach?
   *
   * Measured on this tree through the gate's OWN primitives (`SHAPES`,
   * `enclosingOpeners`, `helperCodesFor`, `resolveConstant`), with the
   * `objlithelper` branch replicated and ONE line changed: where it declines a
   * non-parameter identifier, the replica falls back to `resolveConstant`
   * exactly as the assignment position's `codehelper` branch does. Two
   * instrument checks, because a zero from a broken instrument and a zero from
   * a clean corpus are the same number:
   *   · CONFORMANCE — with the fallback OFF the replica reproduced the real
   *     `deriveSites` objlithelper output EXACTLY (29 sites, 5 unresolved).
   *   · POSITIVE CONTROL — a synthetic corpus carrying this very shape yielded
   *     5 emissions (2 SCREAMING, 2 lowercase, 1 shorthand) with the fallback
   *     ON and 0 with it OFF; a same-name-shadowing negative control yielded 0.
   *
   * ⚠️ The headline zero is NOT "the position is empty". The position is
   * populated — [#14742] 29 value-position candidates feed a `code:` through a
   * local or a destructured binding. Every one of them holds a RUNTIME value, which is
   * the #9460 bound this gate declares rather than a hole. What is empty is the
   * REDUCIBLE subclass: not one local in this tree holds the ternary-or-chain
   * of literals that the widening would newly admit.
   *
   * ⇒ Nothing reduces ⇒ nothing is emitted ⇒ no verdict row is owed, and the
   * bidirectional reconciliation that locks widening-vs-row ordering has
   * nothing to order. The widening would be PREVENTIVE. Re-run the census
   * before spending a round on it; do not read this zero as permission to
   * assume the next tree is also empty.
   */
  localTwinCensus: Object.freeze({
    /**
     * Every position where `objlithelper` declines a non-parameter identifier.
     *
     * [#14742] RE-DERIVED again, the two deltas separated as #14626 separated
     * them, because they are different facts. Against the pinned 136 this tree
     * reads 144, of which 136 → 142 is TREE DRIFT (measured by running the
     * PRE-fix primitives over today's sources) and 142 → 144 is the
     * regex-literal fix newly placing two positions `enclosingOpeners` used to
     * skip. The reducible subclass is still EMPTY at both ends, so no verdict
     * row moves — but the numbers below describe today's tree.
     *
     * Both readings carry the instrument checks the census was built with: the
     * replica with its fallback OFF reproduces the real `deriveSites`
     * `objlithelper` output EXACTLY (29 sites, 5 unresolved) on the pre-fix and
     * post-fix primitives alike.
     */
    candidatePositions: 144,
    /**
     * Of those, the ones another object-literal shape ALREADY matches at the
     * same `code` token — SCREAMING_SNAKE module constants, which `objlitconst`
     * resolves or reports today. Not newly reached, and counting them as such
     * is the easiest way to inflate this census.
     */
    alreadyCoveredByObjlitconst: 43,
    /** Genuinely newly reached: no other shape matches that token. */
    newlyReached: 101,
    newlyReachedDistinctFileIdent: 79,
    newlyReachedDistinctFiles: 52,
    /** ⭐ Of the newly reached, how many reduce to a literal set. */
    reduce: 0,
    /** ⇒ nothing to emit ⇒ no rows owed in the declaration file. */
    newVerdictRows: 0,
    /**
     * ⭐⭐ THE ROW THAT DECIDES IT. Unregistered wire codes the widening would
     * surface: none. That is what makes this a preventive card rather than a
     * live defect — the opposite reading was the escalation the card reserved.
     */
    unregisteredWireCodesHiding: 0,
    /**
     * Entries reducing to NOTHING, counted as their OWN class rather than
     * folded into the zero: each would be a red with no verdict available
     * unless it can be classified, so each IS classified. The four classes sum
     * to `newlyReached`, and the first two are not value stamps at all — the
     * candidate regex reads `code: Ident`, and in a TYPE literal that Ident is
     * a type name. That imprecision is the reason a widening here would cost
     * more than the assignment position's did.
     */
    reduceToEmptyByClass: Object.freeze({
      typeKeywordPosition: 56, // `code: string` / `number` / `undefined`
      namedTypePosition: 16, // `code: FieldErrorCode` / `ErrorCode` / `FlowRefusalCode` / …
      runtimeValueLocal: 18, // `const code = e?.body?.code ?? …` — the #9460 bound
      bindingWithoutDeclarator: 11, // destructured `const { code } = resolveThrownHttpError(…)`
    }),
    /**
     * The card's EXACT shape — a lower-case local reducible to a literal SET,
     * stamped through an object-literal `code:`. The number the whole card
     * turned on.
     */
    cardsExactClassLiveInstances: 0,
  }),
  /**
   * [#13226] What closing blindness ② moved on the tree: NOTHING.
   * Kept as a number because "the fix changed no output" is the kind of claim
   * that rots into "the fix did nothing" — the positive control in `--self-test`
   * is what says the recognizer fires.
   */
  declarationFormClosure: Object.freeze({
    newSites: 0,
    newUnresolved: 0,
    methodHelpersInAssignmentPositionToday: 0,
    helpersNowVisibleToEnclosingDeclaration: 13,
    helpersStillInvisible: 1,
  }),
});

/**
 * ## [#13790] The INLINE literal EXPRESSION at an object-literal `code:`
 *
 * The third stamp position this gate reached with NO shape at all — after
 * #9223's `code: CONST` and #13233's `{ code }` helper — and the third time the
 * failure wore the same clothes: no site AND no unresolved, which is the one
 * way the "REPORTED, never dropped" bound above cannot notice itself failing.
 *
 * ```ts
 * body: {
 *     code: isProvisioning
 *         ? 'PROJECT_PROVISIONING'
 *         : isFailed
 *             ? 'PROJECT_PROVISIONING_FAILED'
 *             : 'PROJECT_NOT_FOUND',
 * }
 * ```
 *
 * ⭐ The cheap part, and the reason this widening is not `objlithelper`-shaped
 * work: the position needs NO resolver. Every branch is already a literal, so
 * `literalCodeValues` reduces the value text directly.
 *
 * ## ⚠️ THE MEASUREMENT THE CARD DEMANDED FIRST — precision, not reach
 *
 * `objlithelper` pays 65 type-annotation positions for every value stamp it
 * finds, and the card refused to authorise a fifth object-literal shape until
 * the same cost was measured HERE. It was measured before the shape was
 * written, over the same population the gate scans (`packages/**` non-test
 * source, 2186 files), with the gate's own primitives, and the numbers below
 * are that sweep. The finding: the ALL-OR-NOTHING reduction IS the guard. A
 * type annotation (`code: string | undefined`, `code: FieldErrorCode`,
 * `code?: 'a' | 'b'`) reduces to nothing for the same reason a runtime
 * expression does, so it costs a `continue` and no verdict row — 218 of the 222
 * candidates that reach the reduction, and every one of the ~155 of those that
 * are type annotations.
 *
 * ## The three guards, and why each is not the reduction
 *
 *   ⓪ THE REGEX itself refuses a bare quoted literal (see the SHAPES entry): of
 *     the 929 `code:` tokens in the population it reaches 358.
 *   ① STRUCTURAL (`enclosingOpeners`) — the innermost enclosing bracket must be
 *     `{`. 64 of the 358 fail it: 44 are `(`, a function PARAMETER LIST where
 *     `code: number | null` is an annotation, and 20 are bytes GENUINELY inside
 *     a string literal (the correct answer). [#14742] The third number — the
 *     positions in a file whose scan is not health-certified — is now ZERO;
 *     #14626 split it out of the second so that closing it would be visible,
 *     and this is that column going to nought.
 *   ② OWNERSHIP — 51 of the survivors are already `objlit`'s (5, the
 *     `code: 'X' as const` spelling the lookahead cannot refuse, plus a union
 *     of literal TYPES), `objlitconst`'s (43) or `objlittemplate`'s (3) at that
 *     same `code` token, and 10 more are a bare identifier, which is
 *     `objlithelper`'s candidate and — when it is not a parameter — the
 *     lower-case-LOCAL remainder #13478 censused and deliberately left open.
 *     Tested against those shapes' own published regexes, so this partition
 *     cannot drift from what it partitions.
 *   ③ CONDITIONAL TYPE — `code: T extends X ? 'A' : 'B'`. The one type form the
 *     reduction would accept, because its branches really are literals and only
 *     the POSITION is a type. Zero on this tree; the guard is against the class.
 *
 * ## ⚠️ Two readings that are NOT what this census says
 *
 * ⚠️ The 9 values behind the 4 live positions are NOT 9 new verdict rows. The
 * three in the REST door file are already in `ERROR_CODE_LEDGER`, so the scan
 * derives no site for them — the shape's value there is prospective, and the
 * door file is precisely where prospective matters: those three are stamped
 * straight into an HTTP error envelope's `body.code`. Two rows are owed, both
 * for the D6 field-addressed validation catalog in `domains/automation.ts`, and
 * [#14626]'s two newly reached positions in that same file owe NO further rows:
 * they are the identical catalog ternary with the identical values, so they
 * derive the site keys the instance at line 1125 of that file already derives.
 *
 * ## [#14742] What moved this census, separated from what merely drifted
 *
 * ⚠️ Two different deltas land in the same numbers, and reading them as one is
 * how a census stops being a measurement. #14626 established the two-ended
 * re-derivation; this card repeats it for the REGEX-literal mode, on the tree
 * as it stands today:
 *
 *   · TREE DRIFT (nothing to do with the fix): the population grew from 2187
 *     files / 906 `code:` tokens / 349 anchor hits to 2232 / 929 / 358, and the
 *     reduction bucket with it (222 → 224 candidates, 218 → 220 declined) —
 *     measured by running the PRE-fix primitives over today's tree.
 *   · THE FIX: 358 → 358 anchor hits (the regex did not move), 30 → 20
 *     positions guard ① cannot place, 224 → 233 reaching the reduction, and
 *     4 → 4 live positions. All 12 positions that sat behind the regex class
 *     at this anchor now get an ANSWER — 9 reach the reduction, 1 is a
 *     parameter list, 2 are certified genuinely inside a string — and none of
 *     them reduces, so no verdict row moves and no site appears. The
 *     `deriveSites` diff across the change is EMPTY in both directions.
 *
 * ⚠️ `livePositions` is still a lower bound in principle, but the reason this
 * census carried since #13790 is now GONE rather than replaced. The
 * nested-template class is closed (#14626) and the REGEX-LITERAL class is
 * closed here: `skipStringLiteral` recognises `/…/` from the preceding
 * significant token, so `/\brelation\s+["'`][^"'`]+["'`]\s+does not exist/i` in
 * `packages/rest/src/error-response.ts` no longer opens a literal the source
 * does not have. 0 positions at this shape's anchor sit behind a desync, and 0
 * across the whole population. What is left is not a literal class at all — it
 * is the handful of `/` bytes whose goal symbol the preceding character cannot
 * decide, read conservatively as DIVISION and counted in
 * `SCANNER_LITERAL_BLIND_SPOTS.regexRecogniser`, together with the standing
 * caveat that a desync which re-balances by luck is invisible to any of this.
 */
/**
 * ## [#14742] What the shared textual scanners CAN now read, and what is left
 *
 * #14626 closed the NESTED-TEMPLATE class and measured a second one on the way
 * past. This block was that measurement; it is now the record of the second
 * class being closed too, re-derived end to end rather than edited in place.
 *
 * ## The class this card closed
 *
 * A REGEX LITERAL whose character class carries a quote or a backtick. The live
 * one on this tree is in `packages/rest/src/error-response.ts`:
 *
 * ```ts
 * const RELATION_DOES_NOT_EXIST = /\brelation\s+["'`][^"'`]+["'`]\s+does not exist/i;
 * ```
 *
 * A textual walk that opens a string on any quote sees the `"` inside the
 * character class and opens a literal the source does not have. Everything
 * after it in that file is read inside out — the same symptom the nested
 * template had, from a different cause. 69 of 2232 files were being read that
 * way; today it is 0.
 *
 * ## Why this is not the heuristic #14626 refused to bolt on
 *
 * That refusal was right and this block keeps its reasoning: telling `/re/`
 * from division needs the PRECEDING token's grammatical class, and trading a
 * COUNTED blind spot for an UNCOUNTED one is the wrong direction. What changed
 * is that the rule is now taken from the grammar and its residue is counted:
 *
 *   · the rule is `regexMayBeginAt`, written from ECMA-262's two lexical goal
 *     symbols rather than from a guess about which characters "look like" an
 *     operator (see its docblock);
 *   · the three preceding tokens the rule genuinely cannot decide — `)`, `}`
 *     and a bare `<`/`>` — are classified as DIVISION, which SKIPS NOTHING and
 *     so can only leave a regex unread, never invent a literal. Reading them
 *     the other way would be this card's own defect in a new spelling;
 *   · the residue is measured against an INDEPENDENT instrument rather than
 *     asserted: `regexRecogniser` below is a two-direction diff against the
 *     TypeScript compiler's own parser, which carries the real
 *     `InputElementDiv` / `InputElementRegExp` goal state.
 *
 * This is still not an AST. The recogniser reads one character backwards and
 * matches one production forwards; the file's "Why textual, not AST" note
 * stands unchanged.
 *
 * ## What makes the count trustworthy
 *
 * `enclosingOpeners` certifies a walk as healthy only when no literal ran to
 * EOF, no bracket underflowed and the stack ended empty. Comments are masked
 * and every bracket inside a real literal is skipped, so a correct walk of
 * well-formed source ENDS EMPTY; not ending empty is proof it did not.
 * ⚠️ Necessary, not sufficient: a desync that re-balances by luck is invisible,
 * which is why these are floors — and it is why `regexRecogniser`'s control is
 * a parser diff and not the health certificate a second time.
 */
export const SCANNER_LITERAL_BLIND_SPOTS = Object.freeze({
  /** The class this card CLOSED. */
  fixedClass: "regex literal whose character class carries a quote or a backtick — /[\"'`]/",
  /** The class the card before it closed, kept so the sequence reads. */
  previouslyFixedClass: 'nested template literal — `a ${xs.map((k) => `<k>`).join()} b`',
  /**
   * ⚠️ What is left is NOT a literal class. It is the `/` bytes whose lexical
   * goal symbol the preceding character cannot decide, read as division and
   * counted in `regexRecogniser`. On this tree none of them is a regex.
   */
  residualClass: 'a `/` whose goal symbol the preceding token cannot decide — see `regexRecogniser`',
  residualExample: 'packages/client-react/src/context.tsx — the `/` of JSX `</ObjectStackContext.Provider>`',
  /** `packages/**` non-test source files swept, both readings on the same sweep. */
  filesScanned: 2232,
  /** Files whose whole-file walk ends health-certified, PRE-fix and POST-fix. */
  scansHealthyBefore: 2163,
  scansHealthyAfter: 2232,
  filesRecovered: 69,
  filesStillDesynchronised: 0,
  /** Over the whole `code:` token population, not just one shape's anchor. */
  codePositions: 929,
  unplacedBefore: 70,
  /** ⭐ Positions the regex-literal mode newly PLACED. */
  newlyPlaced: 47,
  /** Of the rest: the answer that is CORRECT, now certified as such. */
  genuinelyInsideAString: 23,
  /** Of the rest: the answer that is a BLIND SPOT. Now none. */
  behindScannerDesync: 0,
  /** The same split, restricted to `objlitexpr`'s anchor — see the census below. */
  atThisShapesAnchor: Object.freeze({
    genuinelyInsideAString: 20,
    behindScannerDesync: 0,
  }),
  /**
   * ⭐⭐ THE ROW THAT DECIDES IT, on the standard #13478 and #13790 were closed
   * on: unregistered WIRE codes the 47 newly placed positions surfaced. None —
   * verified by diffing `deriveSites` key-by-key across the change, both
   * directions empty (63 sites, 5 unresolved, before and after). So this card
   * moved a MEASUREMENT, not a verdict, and the card's own "not knowable until
   * the class closes" row resolves to zero rather than to a registration
   * decision.
   */
  unregisteredWireCodesSurfaced: 0,
  /**
   * ## [#14742] The recogniser's residue, measured against an INDEPENDENT parser
   *
   * A scanner cannot certify its own literal spans — that is the caveat above,
   * and re-reading the health certificate would just be the same walk agreeing
   * with itself. So every `/` the LANGUAGE calls code (the TypeScript compiler's
   * parse, minus comment and literal ranges) is classified by both instruments
   * and the two answers are diffed in both directions.
   *
   * `fabricated` is the number that matters: a span claimed as a regex that is
   * really division is a literal the source does not have, which is this card's
   * defect wearing new clothes. `missed` is the opposite direction and is only
   * the status quo — harmful just when the body carries a quote.
   */
  regexRecogniser: Object.freeze({
    control: 'typescript 6.0.3 — ts.createSourceFile, RegularExpressionLiteral nodes',
    slashesInCodePosition: 1615,
    /** Agreed to be a regex literal, closing `/` included. */
    regexLiteralsAgreed: 1496,
    /** ⭐⭐ Division read as a regex — a fabricated span. */
    fabricated: 0,
    /** ⭐ A real regex read as division. */
    missed: 0,
    missedCarryingAQuote: 0,
    /** The recogniser's closing `/` differing from the compiler's. */
    closingSlashMismatches: 0,
    /**
     * The undecidable positions, read as division by rule. Counted so the
     * conservative choice is a FLOOR a reader can act on rather than a caveat:
     * every one of them is a real division on this tree, which is why `missed`
     * above is zero.
     */
    ambiguousReadAsDivision: 47,
    ambiguousByPrecedingToken: Object.freeze({
      /** `(a + b) / 2` — all 45 are arithmetic on this tree. */
      closeParen: 45,
      /** `{ … } / 2` versus a statement starting with a regex. None today. */
      closeBrace: 0,
      /** Both are JSX closing tags in `packages/client-react/src/context.tsx`. */
      bareAngleBracket: 2,
    }),
    /** ⭐ Of those, how many the compiler says really were regex literals. */
    ambiguousThatWereRegexLiterals: 0,
  }),
});

export const INLINE_LITERAL_EXPRESSION_CENSUS = Object.freeze({
  /** `packages/**` non-test source files swept. [#14742] re-derived. */
  filesScanned: 2232,
  /**
   * Every `code:` token in the population, the denominator the split below is
   * read against. The shape's own anchor reaches fewer, by the negative
   * lookahead the SHAPES entry explains: a bare quoted literal is `objlit`'s
   * (or, kebab-spelled, nobody's by declaration) and must not even MATCH here.
   */
  objectLiteralCodeTokens: 929,
  /** What the shipped regex reaches, before any guard. */
  anchorHits: 358,
  /** ① rejected: the enclosing bracket is not a `{`. */
  notObjectLiteral: 64,
  /**
   * [#14626] THREE classes where there used to be two, because the third used
   * to be indistinguishable from the second. `insideAString` is now asserted
   * only for a walk that ends health-certified (no unterminated literal, no
   * bracket underflow, an empty stack at EOF); everything else the walk skipped
   * is `behindScannerDesync` — "cannot place this, and cannot certify why".
   * ⛔ Do not merge these two back into one number to make the sum tidier: one
   * of them is a correct answer and the other is a blind spot, and the whole
   * card is that they used to be printed as the same figure.
   *
   * ⭐ [#14742] `behindScannerDesync` is now ZERO, and keeping the class here
   * with a zero in it is the point: the split is what made closing it visible,
   * and folding it away would leave the next such class arriving as the same
   * single number this pair was separated out of.
   */
  notObjectLiteralByClass: Object.freeze({
    parameterList: 44, // `(code: number | null, signal) => void`
    insideAString: 20, // certified: the byte really is inside a string literal
    behindScannerDesync: 0, // [#14742] the regex-literal class is closed — see SCANNER_LITERAL_BLIND_SPOTS
  }),
  /**
   * ② rejected: an existing object-literal shape owns that same token. Small
   * for `objlit` only because the lookahead already refused the plain
   * `code: 'X'` spelling; what is left here is `code: 'X' as const`, which
   * `objlit`'s regex matches and this one must not double-count.
   */
  ownedBySibling: Object.freeze({ objlit: 5, objlitconst: 43, objlittemplate: 3 }),
  /** ② rejected: a bare identifier — `objlithelper`'s candidate, #13478's remainder. */
  bareIdentifier: 10,
  /** ③ rejected: a conditional TYPE, whose branches are literals. */
  conditionalType: 0,
  /** What actually reaches `literalCodeValues`. */
  candidatesReachingReduction: 233,
  /** Of those, declined by ALL-OR-NOTHING — no site, no unresolved. */
  declinedByReduction: 229,
  /**
   * The declined bucket, split by a REPORTING heuristic (a single `|`, a
   * top-level `;`, or a bare type expression reads as an annotation). The SUM
   * is exact and pinned; the split is colour, and it is what answers the card's
   * question directly: the type-annotation noise `objlithelper` pays per value
   * stamp is reached here too, and all of it costs a `continue`.
   */
  declinedTypeAnnotation: 163,
  declinedRuntimeValue: 66,
  /** ⭐ Positions that reduce — the shape's whole output on this tree. */
  livePositions: 4,
  /** Values behind them, summed over `liveSites`. */
  distinctValues: 9,
  /**
   * ⭐ Type-annotation positions that SURVIVE every guard and become a site.
   * Not a heuristic: both live positions are printed in `liveSites` below and
   * both are value positions.
   */
  typeAnnotationsSurviving: 0,
  /** Verdict rows the widening owes in the declaration file. */
  newVerdictRows: 2,
  /**
   * ⭐⭐ THE ROW THAT DECIDES IT, on the same evidence standard #13478 and
   * #13233 were closed on: unregistered WIRE codes the widening surfaces.
   */
  unregisteredWireCodesHiding: 0,
  /** The positions, so the pinned counts above can be read against real text. */
  liveSites: Object.freeze([
    Object.freeze({
      file: 'packages/rest/src/error-response.ts',
      what: "code: isProvisioning ? 'PROJECT_PROVISIONING' : isFailed ? 'PROJECT_PROVISIONING_FAILED' : 'PROJECT_NOT_FOUND'",
      values: 3,
      rowsOwed: 0, // all three are registered
      note: 'the REST door file — stamped straight into an HTTP error envelope body.code',
    }),
    Object.freeze({
      file: 'packages/runtime/src/domains/automation.ts',
      what: "code: body.name === undefined ? 'required' : 'invalid_type'",
      values: 2,
      rowsOwed: 2,
      note: 'ADR-0112 D6 field-addressed validation catalog; reaches details.fields[].code, never error.code',
    }),
    // [#14626] The two the card predicted, recovered by the template-literal
    // mode. Same file, same genre, same two values — so they derive the site
    // keys the instance at line 1125 of that file already derives, and owe NO
    // further verdict rows. That is the
    // measurement, not a convenience: `rowsOwed: 0` here is what says the
    // recovered positions surfaced nothing unregistered.
    Object.freeze({
      file: 'packages/runtime/src/domains/automation.ts',
      what: "code: targetName === undefined ? 'required' : 'invalid_type'",
      values: 2,
      rowsOwed: 0,
      note: '[#14626] clone door `name` check, behind the nested template at :1285 until the scanners were fixed',
    }),
    Object.freeze({
      file: 'packages/runtime/src/domains/automation.ts',
      what: "code: targetLabel === undefined ? 'required' : 'invalid_type'",
      values: 2,
      rowsOwed: 0,
      note: '[#14626] clone door `label` check, same class as the row above',
    }),
  ]),
  /**
   * [#14626] Positions of the same genre this scan still cannot place. The
   * NESTED-TEMPLATE class this field was opened for is CLOSED — the two it
   * counted are the two `liveSites` rows above. [#14742] The REGEX-LITERAL
   * class it counted next is closed too, so this field is ZERO. ⛔ It is kept
   * rather than deleted: it is the field that would have to go back above zero
   * for the next literal class, and a census that drops a row the moment it
   * reads nought cannot show a class re-opening.
   */
  positionsBehindScannerDesync: 0,
  /** [#14626] Positions the template-literal mode RECOVERED — the card's own prediction. */
  positionsRecoveredByTemplateMode: 2,
  /**
   * [#14742] Positions the REGEX-literal mode gave an answer to at this anchor:
   * all 12 that sat behind the class. 9 reach the reduction, 1 is a parameter
   * list and 2 are certified genuinely inside a string. ⭐ None reduces, so
   * `livePositions` did not move and no verdict row is owed — which is what
   * `SCANNER_LITERAL_BLIND_SPOTS.unregisteredWireCodesSurfaced: 0` says from
   * the other end, over the whole population rather than this anchor.
   */
  positionsRecoveredByRegexMode: 12,
  /**
   * ⚠️ Why the lowercase catalog above is reported HERE and not delegated to
   * `check:error-code-casing`, measured rather than assumed. That gate needs a
   * QUOTED literal beside the token `code`; at an inline ternary there is none,
   * so `findViolations()` returns ZERO for `domains/automation.ts` — while the
   * literally-spelled `code: 'invalid_type'` a few lines up it DOES see and
   * correctly skips as D6. A `casing-gate` delegation would be the seam the
   * header describes ("two gates, each assuming the other"), not a hand-off, so
   * the shape carries `lowercase: 'here'`. Pinned by `--self-test` against that
   * gate's real detector rather than against this sentence.
   */
  casingGateFindingsAtTheLivePosition: 0,
  /**
   * ⚠️ The DECLARED BOUNDARY of guard ②, counted rather than left to be
   * discovered. `objlit` matches on the quote alone, so a chain whose FIRST
   * operand is a bare quoted literal — `code: 'A' || 'B'` — is handed to
   * `objlit`, which reports 'A' and not 'B'. Partial reporting, not silence,
   * and the deliberate price of a partition in which one stamp can never be
   * reported under two shape names and owe two verdict rows. Live instances of
   * the spelling on this tree: none. The five positions the guard does hand to
   * `objlit` are three `code: 'X' as const` (a whole-value literal wearing
   * decoration, correctly `objlit`'s) and two unions of literal TYPES. [#14742]
   * Re-derived: four became five with tree drift, not with the fix.
   */
  chainWhoseFirstOperandIsABareLiteral: 0,
  /**
   * The anchor is the STRICT `code:`, not `objlithelper`'s `code\s*:\s*`, and
   * this is the measurement that decided it: the loose spelling matches the
   * COLON OF A TERNARY, so `typeof issue.code === 'string' ? issue.code :
   * 'unknown'` reads as a `code :` stamp of `'unknown'` — a false position with
   * no structural tell. `objlithelper` can afford the loose anchor because its
   * parameter guard rejects that; this shape's guard is the reduction, which
   * accepts it.
   */
  falsePositionsUnderTheLooseAnchor: 1,
});

/**
 * ## [#15723] What the `apierrorarg` widening costs and what it found
 *
 * Measured through this gate's OWN primitives (`SHAPES`, `sliceBalanced`,
 * `splitTopLevel`, `importedBindings`, `walkSources`) over the scanned
 * population, so the numbers are the shape's, not a paraphrase of it.
 *
 * ⭐ Read `newSites: 0` with `siteWhenDeregistered: 1` beside it, or it reads as
 * "nothing here". The one live member expression on this tree —
 * `BASE_ERROR_CODES.USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL` in `auth-manager-before-hook.ts`
 * — IS registered, by #15587, which is why the widening derives no site today.
 * What was missing was never the registration; it was anything that would have
 * REQUIRED it. `siteWhenDeregistered` is the controlled measurement of exactly
 * that: delete the ledger entry from disk and this shape derives the site, so
 * the gate that exited 0 on the parent commit now reds. Both directions are
 * pinned by `--self-test`.
 *
 * ⚠️ A reading is a count plus the tree it was taken against — see `measuredOn`.
 */
export const APIERROR_ARGUMENT_POSITION_CENSUS = Object.freeze({
  measuredOn: 'objectstack-ai/objectstack @ 2d3d1c969',
  anchor: 'new APIError( … ) and APIError.from( … )',
  /** Calls the anchor reaches in the scanned population, and the files holding them. */
  candidateCalls: 30,
  files: 5,
  /**
   * What sits in ARGUMENT ONE at each of those calls. `objectLiteral` and
   * `bareIdentifier` are guard ②'s cost — both are already read by `objlit` /
   * `objlitconst`, at the object literal itself in the first case and at the
   * local record's declaration in the second, so annexing them here would
   * derive one site under two names. Verified per call, not assumed: of the 24
   * object literals, 15 carry a literal or constant `code:` those shapes
   * resolve, 1 carries a runtime-valued one (`code: refusal.error`, the #9460
   * out-of-reach bound) and 8 carry no `code` key at all (the vendor's default
   * for the status); each of the 5 bare identifiers names a local record whose
   * own `{ code: 'X', … }` object literal `objlit` already reads.
   */
  secondArgumentByClass: Object.freeze({
    objectLiteral: 24,
    bareIdentifier: 5,
    memberExpression: 1,
    absent: 0,
    other: 0,
  }),
  /** Of the member expressions, how many pass guard ③ and how many do not. */
  memberOnImportedBinding: 1,
  memberOnUnknownObject: 0,
  /** Of those passing guard ③, how many pass guard ④. */
  memberOutsideTheValueSpace: 0,
  /** The live one, named — a count with no subject cannot be re-derived. */
  liveMember: 'BASE_ERROR_CODES.USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL',
  // [#25224 cut 13] The member moved, unedited, with `createAuthInstance`'s
  // `hooks.before` body; the counts above stay the reading at `measuredOn`.
  liveMemberFile: 'packages/plugins/plugin-auth/src/auth-manager-before-hook.ts',
  /** Sites, verdict rows and unresolved entries this widening adds TODAY. */
  newSites: 0,
  newVerdictRows: 0,
  newUnresolved: 0,
  /**
   * Sites it derives with the live member's ledger entry deleted from disk —
   * the teeth the `newSites: 0` above does not show. Before this shape existed
   * that same deletion left the gate at EXIT=0.
   */
  siteWhenDeregistered: 1,
  /**
   * Unregistered WIRE codes hiding at this position on this tree: none, because
   * #15587 registered the one. The widening is therefore ENFORCEMENT, not a
   * live-defect fix — the defect it fixes is that nothing required #15587's
   * registration and nothing would require the next one.
   */
  unregisteredWireCodesHiding: 0,
});

const isTestFile = (rel) =>
  /\.(test|spec)\.[cm]?tsx?$/.test(rel) || /(^|\/)(__tests__|__mocks__|fixtures)\//.test(rel);

/**
 * The declaration file is a TABLE ABOUT producers, not a producer: every row
 * spells `code: 'X'` for a code stamped somewhere else, so scanning it makes the
 * gate rediscover its own contents as thirteen brand-new findings in the file
 * that classifies them. Excluded by path, and pinned by `--self-test` so the
 * exclusion cannot be widened into a blanket ignore that hides a real emitter.
 */
const isDeclarationFile = (rel) => rel === DECLARATION;

/** [#9223] Every workspace `package.json` under the scan root. */
export function* walkManifests(dir, root) {
  for (const entry of readdirSync(dir).sort()) {
    if (SKIP_DIRS.has(entry)) continue;
    const abs = join(dir, entry);
    if (statSync(abs).isDirectory()) {
      yield* walkManifests(abs, root);
      continue;
    }
    if (entry !== 'package.json') continue;
    yield { rel: relative(root, abs).replace(/\\/g, '/'), abs };
  }
}

export function* walkSources(dir, root) {
  for (const entry of readdirSync(dir).sort()) {
    if (SKIP_DIRS.has(entry)) continue;
    const abs = join(dir, entry);
    if (statSync(abs).isDirectory()) {
      yield* walkSources(abs, root);
      continue;
    }
    if (!/\.[cm]?tsx?$/.test(entry) || /\.d\.[cm]?ts$/.test(entry)) continue;
    const rel = relative(root, abs).replace(/\\/g, '/');
    if (isTestFile(rel) || isDeclarationFile(rel)) continue;
    yield { rel, abs };
  }
}

/**
 * `@objectstack/spec/api` → `@objectstack/spec`; `node:path` → `node:path`.
 * The subpath is dropped because the package's export map, not the subpath,
 * decides which file actually declares a name — and this gate reads source.
 */
export function packageOfSpecifier(spec) {
  const m = /^(@[^/]+\/[^/]+|[^./][^/]*)/.exec(spec);
  return m ? m[1] : null;
}

/**
 * `name` → repo-relative directory, read from each workspace `package.json`.
 * Derived rather than assumed: `@objectstack/plugin-auth` lives at
 * `packages/plugins/plugin-auth`, so name-to-path arithmetic answers wrongly.
 */
export function parsePackageDirs(manifests) {
  const dirs = new Map();
  for (const { rel, source } of manifests) {
    let name;
    try { name = JSON.parse(source).name; } catch { continue; }
    if (typeof name === 'string' && name) dirs.set(name, rel.replace(/\/package\.json$/, ''));
  }
  return dirs;
}

/**
 * [#9568] The literal values an initializer EXPRESSION can hold, or `null` when
 * any limb of it is something a source scan cannot reduce.
 *
 * ## Why a SET of values rather than one
 *
 * `const code = intent === 'runtime-only' ? 'NOT_CREATABLE' : 'NOT_OVERRIDABLE'`
 * is a live 403 in `sys-metadata-repository.ts` that stamps TWO codes through
 * one identifier. A resolver that answers with one string has to pick a branch,
 * and picking is exactly what this gate refuses to do elsewhere (see the
 * two-drivers hazard below) — so resolution is value-SET valued end to end and
 * a ternary contributes both of its branches as sites.
 *
 * ## Why it stops where it does
 *
 * Reduction is ALL-OR-NOTHING per expression. `asSemanticCode(a) ?? asSemanticCode(b)`
 * (`packages/client`) has no literal in it at all, and a rule that harvested
 * the literal limbs of a partly-runtime expression would report a code the
 * program may never stamp while staying silent about the limb it cannot see —
 * a finding that is wrong in both directions at once. So: every limb reduces,
 * or the expression does not, and an unreducible one keeps the treatment its
 * shape already had (reported as unresolved where a constant was expected, out
 * of reach where a runtime local was).
 *
 * Reduced: a quoted literal · a ternary of reducible branches (nested, and the
 * CONDITION is never evaluated — only the branches must reduce) · a `||` / `??`
 * chain whose every operand reduces · either wearing parentheses or `as const`.
 * An identifier limb is handed to `resolveIdent`, which is how a ternary of two
 * named constants reduces; `depth` bounds a self-referential one rather than
 * spinning on it.
 */
export function literalCodeValues(expr, resolveIdent = () => null, depth = 0) {
  if (depth > 8) return null;
  const e = unwrapExpression(expr);
  if (!e) return null;

  const lit = /^'([A-Za-z][A-Za-z0-9_]*)'$/.exec(e) ?? /^`([A-Za-z][A-Za-z0-9_]*)`$/.exec(e);
  if (lit) return [lit[1]];

  const ternary = splitTernary(e);
  if (ternary) {
    const whenTrue = literalCodeValues(ternary[0], resolveIdent, depth + 1);
    const whenFalse = literalCodeValues(ternary[1], resolveIdent, depth + 1);
    if (!whenTrue || !whenFalse) return null;
    return [...new Set([...whenTrue, ...whenFalse])];
  }

  const chain = splitChain(e);
  if (chain) {
    const out = new Set();
    for (const operand of chain) {
      const vals = literalCodeValues(operand, resolveIdent, depth + 1);
      if (!vals) return null;
      for (const v of vals) out.add(v);
    }
    return out.size ? [...out] : null;
  }

  if (/^[A-Za-z_$][\w$]*$/.test(e)) {
    const via = resolveIdent(e, depth + 1);
    return via && via.length ? via : null;
  }
  return null;
}

/** `('A')` and `'A' as const` are the same value wearing decoration. */
function unwrapExpression(expr) {
  let e = String(expr ?? '').trim();
  for (let i = 0; i < 8; i += 1) {
    const undecorated = e.replace(/\s+as\s+const$/, '').trim();
    if (undecorated !== e) { e = undecorated; continue; }
    if (e.startsWith('(') && sliceBalanced(e, 0) === e.slice(1, -1) && e.endsWith(')')) {
      e = e.slice(1, -1).trim();
      continue;
    }
    break;
  }
  return e;
}

/**
 * [#14742] Where a `/` opens a RegularExpressionLiteral rather than a division
 * operator — stated FROM THE GRAMMAR, because the approximation is the defect.
 *
 * ## The grammar, and why a textual scan needs this at all
 *
 * ECMA-262's lexical grammar has TWO goal symbols, `InputElementDiv` and
 * `InputElementRegExp`, and it is the SYNTACTIC grammar that decides which one
 * applies at each point: `InputElementRegExp` where a RegularExpressionLiteral
 * is permitted — anywhere an expression may BEGIN — and `InputElementDiv` where
 * `/` and `/=` are, which is only after an expression has ENDED. `a / b / c`
 * and `x = /b/` differ in nothing but that state.
 *
 * That state is what this deliberately textual scan does not carry (the file's
 * "Why textual, not AST" note stands, and this is not an AST). What it CAN read
 * is the preceding significant character, which decides the goal symbol for
 * every token the enumeration below covers — and, for the three that it does
 * not, the class is stated and COUNTED rather than guessed. See
 * `SCANNER_LITERAL_BLIND_SPOTS.regexRecogniser`.
 *
 * The productions this recogniser implements, verbatim in effect:
 *
 *   RegularExpressionLiteral :: `/` RegularExpressionBody `/` RegularExpressionFlags
 *   RegularExpressionFirstChar :: RegularExpressionNonTerminator but not one of
 *       `*` or `\` or `/` or `[` | RegularExpressionBackslashSequence | RegularExpressionClass
 *   RegularExpressionNonTerminator :: SourceCharacter but not LineTerminator
 *   RegularExpressionClass :: `[` RegularExpressionClassChars `]`
 *   RegularExpressionClassChar :: RegularExpressionNonTerminator but not one of `]` or `\`
 *   RegularExpressionFlags :: [empty] | RegularExpressionFlags IdentifierPartChar
 *
 * Three consequences are load-bearing here rather than incidental:
 *   · `*` and `/` are excluded as a FIRST char, which is exactly why `/*` and
 *     `//` are unambiguously comments and never a regex. Not a special case.
 *   · a RegularExpressionClass is where `/`, `'`, `"` and `` ` `` are ORDINARY
 *     CHARACTERS. That is this card's whole defect: `/["'`][^"'`]+["'`]/` in
 *     `packages/rest/src/error-response.ts` opened a string the source does not
 *     have, and every byte after it in that file was read with the string/code
 *     polarity reversed.
 *   · a regex literal cannot cross a LineTerminator, so a `/` whose body runs
 *     to the end of the line was never a regex.
 *
 * ## The three positions the preceding character cannot decide
 *
 * ⛔ Not approximated, and not silently resolved in the convenient direction.
 * Reading a `/` as a regex SKIPS a span; if the `/` was division, that span is
 * a literal the source does not contain — the identical failure this card
 * exists to close, in a new spelling and one the count would not show. So each
 * undecidable case is classified as DIVISION, which skips nothing and can only
 * leave a regex unread (the status quo, already counted), never invent one:
 *
 *   · after `)` — `(a + b) / 2` is division, `if (x) /re/.test(y)` is a regex.
 *   · after `}` — `{ a: 1 } / 2` is division (NaN, but it parses), `if (x) { f() }`
 *     followed by `/re/.test(y)` is a regex.
 *   · after a bare `<` or `>` — `a > b / c` and `a > /re/.test(s)` are both
 *     legal, and in `.tsx` (this population includes it) `</div>` and `<X/>`
 *     put a `/` after `<` and after an identifier in JSX rather than in an
 *     expression at all. `=>` and `>=`/`<=` are NOT this case — the character
 *     before the `>` decides them, and both are expression positions.
 *
 * `SCANNER_LITERAL_BLIND_SPOTS.regexRecogniser` counts what each of those costs
 * on this tree, so the residue is a floor a reader can act on rather than a
 * caveat.
 *
 * ## Its sibling, and where the two deliberately disagree
 *
 * `scripts/js-comment-mask.mjs` carries the same question for a different
 * consumer. It agrees with this module that a `/` after `)` or `]` is
 * division, and DIFFERS on the rest of the undecidable set: it reads `}` and a
 * bare `<`/`>` as regex positions. That is right THERE and wrong here, because
 * the two modules fail in opposite directions by design — a masker that
 * over-masks under-reports loudly, while a scanner that skips a span it
 * invented desynchronises silently, which is this card. The keyword set below
 * is the same set, and `--self-test` pins the two recognisers against each
 * other on every fixture where they are supposed to agree AND on the
 * divergence itself, so neither the copy nor the deliberate difference can
 * drift unnoticed.
 */
// `REGEX_AFTER_KEYWORD` and `IDENT_CHAR` are IMPORTED (#15487). They used to be
// byte-identical copies of the two constants in `scripts/js-comment-mask.mjs`,
// and that module's own header records what a drifting copy costs: dropping
// `return` from the set passes all 23 of its self-test cases and is caught only
// by the corpus sweep, on a file this tree writes today. A copy that can drift
// silently in exactly the direction its owner warns about is not one to keep.
// The LineTerminator test went with the walk, which is the only thing that
// consulted it.

/**
 * [#14742] Is the `/` at `at` in a position where an expression may BEGIN?
 *
 * Reads backwards to the preceding significant character. Comments are already
 * blanked to spaces by `maskComments` (it blanks, never deletes, so offsets
 * survive), so skipping whitespace skips them too.
 */
function regexMayBeginAt(src, at) {
  let i = at - 1;
  while (i >= 0 && /\s/.test(src[i])) i -= 1;
  if (i < 0) return true; // start of input: an expression may begin
  const prev = src[i];

  // An expression just ENDED — `InputElementDiv`. The first group is decided;
  // the second is the undecidable one the docblock enumerates, read
  // conservatively as division so that nothing is skipped.
  if (prev === "'" || prev === '"' || prev === '`') return false; // a literal closed
  if (prev === '/') return false; // a regex's closing `/`, or a division operator
  if (prev === ')' || prev === '}') return false; // undecidable — see the docblock
  if (prev === ']') return false; // `arr[0] / n`
  if (prev === '<') return false; // undecidable, and JSX `</div>` in `.tsx`
  if (prev === '>') {
    // `=>` and `>=`/`<=` are expression positions; a bare `>` is the
    // undecidable comparison/generic/JSX close.
    return src[i - 1] === '=';
  }
  // `x++ / y` and `x-- / y` are division: an UpdateExpression is a value.
  if ((prev === '+' || prev === '-') && src[i - 1] === prev) return false;

  if (!IDENT_CHAR.test(prev)) return true; // `(`, `,`, `=`, `:`, `[`, `!`, `&`, `|`, `?`, `{`, `;`, an operator

  // An identifier, a numeric literal, or a keyword. Only a keyword can leave an
  // expression position open, and only when it IS the keyword rather than a
  // property name spelled the same (`map.delete / 2` is division).
  let j = i;
  while (j >= 0 && IDENT_CHAR.test(src[j])) j -= 1;
  const word = src.slice(j + 1, i + 1);
  if (src[j] === '.' || src[j] === '#') return false; // a member name, never a keyword
  return REGEX_AFTER_KEYWORD.has(word);
}

/**
 * [#14742] The index of the CLOSING `/` of the regex literal opening at `at`,
 * or `-1` when there is no regex literal there.
 *
 * `-1` is returned for every reason: the byte is not a `/`, the position is a
 * division position, the first character is one the grammar excludes, or the
 * body ran to a LineTerminator or to EOF without closing. That last one is
 * deliberate — an unterminated regex cannot exist in source TypeScript compiles,
 * so a `/` whose body does not close on its line was a division operator, and
 * answering "not a regex" skips nothing.
 */
export const regexLiteralAt = makeRegexRecogniser({ mayBeginAt: regexMayBeginAt });

/**
 * [#14742] Does a literal OPEN at `at`? The dispatch the four primitives share,
 * so that "which bytes are literal content" is answered in ONE place rather
 * than in four conditions that can drift — the same reason `skipStringLiteral`
 * exists.
 */
export function opensLiteralAt(src, at) {
  const c = src[at];
  if (c === "'" || c === '"' || c === '`') return true;
  return c === '/' && regexLiteralAt(src, at) !== -1;
}

/**
 * [#14626] THE ONE literal-skipper the four textual primitives share.
 *
 * [#14742] Four literal forms now, not three: `'…'`, `"…"`, `` `…` `` and
 * `/…/`. Which BYTES open one is `opensLiteralAt`'s question and not each
 * caller's, for the same reason this function exists at all.
 *
 * ## What it replaced, and why one helper rather than four
 *
 * `scanTopLevel`, `enclosingOpeners`, `sliceBalanced` and `splitTopLevel` each
 * carried the SAME six lines: on a quote character, seek forward to the next
 * occurrence of that same character, honouring `\\`. Four copies of one
 * algorithm is four places for a fix to be applied three times, which is how a
 * primitive's behaviour drifts from its sibling's without a single edit looking
 * wrong. They now all call this.
 *
 * ## The defect the seek could not survive
 *
 * A NESTED TEMPLATE LITERAL. In
 *
 * ```ts
 * `Unknown key${n > 1 ? 's' : ''} ${keys.map((k) => `\\`${k}\\``).join(', ')}`
 * ```
 *
 * the seek enters at the OUTER backtick and leaves at the first INNER one, so
 * from there on it reads string bytes as code and code bytes as string. The
 * bracket stack desynchronises and stays desynchronised for the rest of the
 * file: measured, every `code:` position after such a template in
 * `packages/runtime/src/domains/automation.ts` came back unplaced, and every
 * shape guarded by `enclosingOpeners` silently declined them.
 *
 * ## The state machine
 *
 *   · `/` — [#14742] REGEX mode, delegated whole to `regexLiteralAt`: it cannot
 *     nest and cannot cross a line, so it matches or it does not.
 *   · `'` / `"` — walk to the matching quote, `\\` escapes the next byte.
 *   · `` ` `` — TEMPLATE mode: `\\` escapes, a bare `` ` `` closes, and `${`
 *     pushes an INTERPOLATION frame.
 *   · `${ … }` — CODE mode: `{` and `}` move a brace depth (so `${ {a:1}.a }`
 *     closes where it should), and a quote there opens a NEW literal, which
 *     recurses through this same stack to any depth.
 *
 * ## Why it reports `closed`
 *
 * The second half of #14626. Running off the end with a frame still open is the
 * ONLY self-evident signature of a scan that has lost its place, and before
 * this the primitives had no way to say it: "the byte is genuinely inside a
 * string" and "the scanner desynchronised 400 lines ago" both came back as
 * `undefined`, and the caller could not tell which answer it was being given.
 *
 * ⚠️ `closed: false` is a SUFFICIENT signal, not a complete one. A desync that
 * happens to re-synchronise before EOF still returns `closed: true`; what this
 * flag buys is that the class is now REPORTABLE at all, and that the census
 * below can publish the two answers as separate numbers instead of one.
 *
 * @param {string} src
 * @param {number} at index of the opening quote / backtick
 * @returns {{ end: number, closed: boolean }} `end` is the index of the CLOSING
 *   quote — the same post-condition the four seek loops had, so each caller
 *   still advances past it with its own `i += 1` — or `src.length` when the
 *   literal never closes.
 */
export function skipStringLiteral(src, at) {
  const opener = src[at];
  // [#14742] A REGEX literal is the fourth form, and it has no closing-quote
  // ambiguity to track: it cannot nest and cannot cross a line, so it is
  // matched whole or not at all. `regexLiteralAt` answering `-1` means "no
  // literal opens here" — the same `{ end: at }` no-op this function has always
  // returned for a byte that opens nothing.
  if (opener === '/') {
    const close = regexLiteralAt(src, at);
    return { end: close === -1 ? at : close, closed: true };
  }
  if (opener !== "'" && opener !== '"' && opener !== '`') return { end: at, closed: true };
  // A STACK of open frames, not a single mode: `quote` and `template` are
  // string modes, `interp` is a code mode, and a quote inside an interpolation
  // opens a new frame rather than closing the template that contains it.
  const stack = [opener === '`' ? { kind: 'template', quote: '`' } : { kind: 'quote', quote: opener }];
  let i = at + 1;
  while (i < src.length && stack.length > 0) {
    const frame = stack[stack.length - 1];
    const c = src[i];
    if (frame.kind === 'interp') {
      if (c === '{') { frame.depth += 1; i += 1; continue; }
      if (c === '}') { frame.depth -= 1; if (frame.depth === 0) stack.pop(); i += 1; continue; }
      if (c === "'" || c === '"' || c === '`') {
        stack.push(c === '`' ? { kind: 'template', quote: '`' } : { kind: 'quote', quote: c });
        i += 1;
        continue;
      }
      // [#14742] `${ ... }` is CODE, so a regex literal can open here — and a
      // quote inside its character class would otherwise push a frame this
      // template never closes.
      if (c === '/') {
        const close = regexLiteralAt(src, i);
        if (close !== -1) { i = close + 1; continue; }
      }
      i += 1;
      continue;
    }
    if (c === '\\') { i += 2; continue; }
    if (c === frame.quote) { stack.pop(); i += 1; continue; }
    if (frame.kind === 'template' && c === '$' && src[i + 1] === '{') {
      stack.push({ kind: 'interp', depth: 1 });
      i += 2;
      continue;
    }
    i += 1;
  }
  if (stack.length > 0) return { end: src.length, closed: false };
  return { end: i - 1, closed: true };
}

/**
 * [#14626] A scanner's account of its OWN state — the second half of this card,
 * and the half that outlives the nested-template fix.
 *
 * `sliceBalanced` answers `null` for "the brackets never balanced";
 * `scanTopLevel` simply stops; `splitTopLevel` returns however many parts it
 * found; `enclosingOpeners` answered `undefined` both for "that byte really is
 * inside a string" and for "I lost my place 400 lines ago". None of them could
 * say which. Pass a report and ask.
 *
 * The three signals, and why each is evidence rather than a guess:
 *   · `unterminated` — a literal ran to EOF with a frame still open. Nothing
 *     after its opening byte can be placed.
 *   · `underflow` — a `)`/`]`/`}` closed a bracket that was never opened, so
 *     the walk is reading closer bytes it did not read the openers for.
 *   · `unbalanced` — brackets left open at EOF. Comments are masked and every
 *     bracket inside a real literal is skipped, so a correct walk of
 *     well-formed source ENDS EMPTY; not ending empty is proof it did not.
 *
 * ⚠️ Healthy is NECESSARY, not sufficient: a desync that happens to re-balance
 * is invisible to all three. That is why the class this card fixed
 * (nested templates) is fixed rather than merely reported, and why the class it
 * does NOT fix is reported rather than assumed away — see
 * `SCANNER_LITERAL_BLIND_SPOTS`.
 */
export function scanReport() {
  return { desynchronised: false, unterminatedAt: -1, underflow: false, unbalanced: false };
}

/** Record an unterminated literal on an optional report. */
function noteDesync(report, at) {
  if (!report) return;
  if (!report.desynchronised) {
    report.desynchronised = true;
    report.unterminatedAt = at;
  }
}

/**
 * Walk `src` calling `visit(char, index)` only at TOP level — inside no bracket,
 * no string and no template. Brackets only: `<` and `>` are comparison operators
 * far more often than generics inside a value expression, and counting them as
 * depth reads `a < b ? 'A' : 'B'` as unbalanced and gives up on a reducible one.
 *
 * [#14626] Strings and templates are skipped by `skipStringLiteral`, so a nested
 * template no longer ends the walk early; [#14742] so are regex literals, so a
 * quote inside a character class no longer opens one. Pass a `scanReport()` to
 * learn whether it ran off the end with a literal open.
 */
export function scanTopLevel(src, visit, report = null) {
  let depth = 0;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (c === '(' || c === '[' || c === '{') { depth += 1; continue; }
    if (c === ')' || c === ']' || c === '}') { depth -= 1; continue; }
    if (opensLiteralAt(src, i)) {
      const skipped = skipStringLiteral(src, i);
      if (!skipped.closed) noteDesync(report, i);
      i = skipped.end;
      continue;
    }
    if (depth === 0 && visit(c, i) === false) return;
  }
}

/** `cond ? A : B` → `[A, B]`, or `null`. Nested ternaries keep their own colon. */
export function splitTernary(expr) {
  let question = -1;
  scanTopLevel(expr, (c, i) => {
    if (c !== '?' || question >= 0) return;
    // `??` and `?.` are not the conditional operator.
    if (expr[i + 1] === '?' || expr[i + 1] === '.' || expr[i - 1] === '?') return;
    question = i;
    return false;
  });
  if (question < 0) return null;

  let nested = 0;
  let colon = -1;
  scanTopLevel(expr.slice(question + 1), (c, i) => {
    if (c === '?' ) {
      const rest = expr.slice(question + 1);
      if (rest[i + 1] === '?' || rest[i + 1] === '.' || rest[i - 1] === '?') return;
      nested += 1;
      return;
    }
    if (c !== ':') return;
    if (nested === 0) { colon = question + 1 + i; return false; }
    nested -= 1;
  });
  if (colon < 0) return null;
  return [expr.slice(question + 1, colon), expr.slice(colon + 1)];
}

/** `A ?? B ?? C` / `A || B` → the operands, or `null` when there is no chain. */
export function splitChain(expr) {
  const cuts = [];
  scanTopLevel(expr, (c, i) => {
    if ((c === '|' && expr[i + 1] === '|') || (c === '?' && expr[i + 1] === '?')) {
      if (cuts.length && i === cuts[cuts.length - 1] + 1) return; // the second char of the pair
      cuts.push(i);
    }
  });
  if (!cuts.length) return null;
  const parts = [];
  let start = 0;
  for (const cut of cuts) {
    parts.push(expr.slice(start, cut));
    start = cut + 2;
  }
  parts.push(expr.slice(start));
  return parts;
}

/**
 * [#13790] The text of the object-literal property whose value starts at `from`
 * inside `body` — up to that property's own terminating TOP-LEVEL comma, or to
 * the end of the object when it is the last property. A multi-line ternary
 * survives intact, which is the whole point: the live instance in
 * `error-response.ts` spells its three branches over six lines.
 *
 * ⚠️ `splitTopLevel` is deliberately NOT reused here even though it splits an
 * argument list on the same commas: it counts `<` and `>` as depth, so
 * `code: a < b ? 'A' : 'B'` reads as unterminated and swallows every property
 * after it. `scanTopLevel` counts brackets and strings only, for the reason its
 * own comment gives — inside a VALUE expression those characters are
 * comparison operators far more often than generics.
 */
function propertyValueText(body, from) {
  const rest = body.slice(from);
  let end = rest.length;
  scanTopLevel(rest, (c, i) => {
    if (c !== ',') return;
    end = i;
    return false;
  });
  return rest.slice(0, end);
}

/**
 * [#13790] `s` with the BODY of every string and template literal emptied, so a
 * keyword search cannot be answered by the same word sitting inside a code
 * value — `code: x ? 'EXTENDS_BASE' : 'B'` is a value ternary, not a
 * conditional type.
 */
function withoutStringBodies(s) {
  return s.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''");
}

/**
 * [#9568] Every `const NAME = …` in `source`, as raw initializer text — the
 * declaration's own `;` terminates it, so a multi-line ternary survives intact.
 *
 * [#10918] `let` and `var` too. The anchor read `const` alone, so a code held
 * in a `let` reduced to nothing — `resolveConstant` answered `null`, the
 * `codehelper` branch read that as the runtime-value bound and contributed NO
 * site and NO unresolved, even when the value was a plain literal sitting right
 * there in the source. That is not the bound #9568 wrote ("a value spelled out
 * in every branch is not out of reach, whichever shape it arrives through"); it
 * was out of reach only because of how the anchor was spelled.
 *
 * This function stays purely syntactic — it answers "what initializers are
 * written for this name", not "what values does the name hold". Those differ
 * for a mutable binding, and the difference is `reassignedInFile`'s job below;
 * `inFileValues` is where the two are combined.
 */
export function declaredInitializers(name, source, { exported = false } = {}) {
  const head = new RegExp(
    `\\b${exported ? 'export\\s+' : '(?:export\\s+)?'}(?:const|let|var)\\s+${name}\\s*(?::[^=;\\n]+)?=\\s*`,
    'g',
  );
  const inits = [];
  for (const m of source.matchAll(head)) {
    const from = m.index + m[0].length;
    let end = -1;
    scanTopLevel(source.slice(from, from + 2000), (c, i) => {
      if (c !== ';') return;
      end = i;
      return false;
    });
    if (end < 0) continue; // no terminator in reach — not something to reduce
    inits.push(source.slice(from, from + end));
  }
  return inits;
}

/**
 * [#10918] Is `name` declared MUTABLE (`let`/`var`, WITH an initializer) in
 * `source`?
 *
 * The initializer is required deliberately. `let code;` followed by
 * `code = compute()` has nothing spelled out to read and is the runtime-value
 * bound #9460 states, not a value this scan declined to reduce — treating it as
 * the latter is how "report what you cannot reduce" turns into "report every
 * domain field named `code`", which this gate already refuses to do.
 */
export function declaredMutably(name, source, { exported = false } = {}) {
  return new RegExp(
    `\\b${exported ? 'export\\s+' : '(?:export\\s+)?'}(?:let|var)\\s+${name}\\s*(?::[^=;\\n]+)?=`,
  ).test(source);
}

/**
 * [#10918] Does `source` ASSIGN to `name` somewhere other than its declaration?
 *
 * This is the whole difficulty of widening the anchor above. A `let` can be
 * reassigned, so the set of values it holds is NOT its initializer — reducing
 * it to the initializer alone would report a value the program may never stamp,
 * which is the same wrongness the ALL-OR-NOTHING rule (#9568) exists to refuse.
 *
 * Deliberately biased toward OVER-detection, because the two errors are not
 * symmetric: a false "reassigned" costs a reduction we could have made (the
 * value is reported as unresolved instead — loud, and discharged by fixing the
 * source), while a missed reassignment costs a site asserted out of a value the
 * program may never stamp — silent, and wrong in the direction #9568 named. So
 * a destructuring default (`const { code = 'X' } = p`) and a `code` inside a
 * template string both read as reassignment here, and that is the safe answer.
 *
 * File-local is COMPLETE, not an approximation: a local cannot be assigned from
 * another file, and ES modules forbid an importer assigning to an imported
 * binding — only the declaring module can reassign an `export let`.
 *
 * Compound forms count (`code += x`, `code ||= x`, `code ??= x`); comparisons
 * and arrows do not (`==`, `===`, `>=`, `=>`), nor does a property of the same
 * name (`err.code = x`, `p?.code = x`) — that is a stamp, not a rebinding.
 */
export function reassignedInFile(name, source) {
  const re = new RegExp(
    `(^|[^\\w$.])${name}\\s*(?:\\|\\||&&|\\?\\?|[-+*/%&|^])?=(?![=>])`,
    'g',
  );
  for (const m of source.matchAll(re)) {
    // The declaration's own `=` is not a reassignment.
    if (/\b(?:const|let|var)\s+$/.test(source.slice(0, m.index + m[1].length))) continue;
    return true;
  }
  return false;
}

/**
 * [#10918] `name` is declared mutable in this file, this file reassigns it, AND
 * at least one of its written initializers reduces to literal code values.
 *
 * That conjunction is the reportable class, and each conjunct earns its place:
 *
 *   - mutable + reassigned ⇒ the initializer is not the value set, so
 *     `inFileValues` refuses to reduce it (below). Correct, but on its own it
 *     is SILENT in the `codehelper` position — the same silence this widening
 *     exists to end.
 *   - a reducible initializer ⇒ there IS a code spelled out in the source that
 *     we can see and are declining to claim. That is exactly what "reported as
 *     unresolved, never dropped" is for.
 *
 * Without the third conjunct this would report every runtime-valued mutable
 * local named `code` — `let code: unknown | null = null; code = read(x)` is the
 * live shape in `packages/metadata-protocol` — and turning those into a red
 * gate is the silencing pressure this family keeps re-learning (#9460, #9568).
 * There is no literal there, so there is nothing to report and nothing to fix.
 */
export function reassignedMutableLiteral(name, source, opts = {}) {
  if (!declaredMutably(name, source, opts)) return false;
  if (!reassignedInFile(name, source)) return false;
  return declaredInitializers(name, source, opts).some((init) =>
    literalCodeValues(init, (id, d) => (id === name ? null : inFileValues(id, source, opts, d))),
  );
}

/**
 * [#9568] The values `name` can hold according to THIS source, or `null`.
 *
 * Two declarations of one name that reduce differently answer `null` rather
 * than first-wins: a file-wide textual lookup has no scopes, so "the first
 * `const code = …` in the file" is a guess exactly like the repo-wide lookup
 * the two-drivers hazard rules out. Identifier limbs resolve within this same
 * source only — following an import from inside a ternary would need the
 * importing file's scope for each limb, and the shape that needs it has not
 * appeared.
 *
 * [#10918] A name this file declares MUTABLY and also reassigns answers `null`
 * for the same reason two differently-reducing declarations do: the written
 * initializers are not the value set, and half a value set is a finding wrong
 * in both directions at once. The refusal is file-wide rather than per
 * declaration — dropping just the mutable declarator and reducing the rest
 * would be the first-wins guess the two-drivers hazard rules out.
 */
function inFileValues(name, source, opts = {}, depth = 0) {
  const inits = declaredInitializers(name, source, opts);
  if (!inits.length) return null;
  if (declaredMutably(name, source, opts) && reassignedInFile(name, source)) return null;
  const sets = [];
  for (const init of inits) {
    const vals = literalCodeValues(init, (id, d) => (id === name ? null : inFileValues(id, source, opts, d)), depth);
    if (!vals) return null;
    sets.push(vals);
  }
  const distinct = new Set(sets.map((s) => [...s].sort().join('|')));
  return distinct.size === 1 ? sets[0] : null;
}

/**
 * Resolve `NAME` to the string values it can hold: the declaring file first,
 * then the module it is imported from. Two packages export a
 * `MULTI_TENANT_UNSUPPORTED_CODE` with DIFFERENT values, so a repo-wide name
 * lookup would answer confidently and wrongly — the in-file declaration has to
 * win, and the import has to be followed to its own file rather than guessed.
 *
 * [#9223] A bare specifier is followed too, but ONLY when it names a workspace
 * package: `import { ANONYMOUS_DENY_CODE } from '@objectstack/core'` points at
 * `packages/core/`, which is inside this scan by construction, so treating it
 * as out of reach reported eight resolvable constants as unresolvable. The
 * lookup is scoped to THAT package's sources and requires a UNIQUE value — the
 * two-drivers-one-constant-name hazard above is a repo-wide lookup's failure,
 * and the same hazard inside one package (two spellings, two values) resolves
 * to `null` and is reported rather than guessed. A genuine third-party
 * dependency has no workspace directory and stays out of reach.
 *
 * [#9568] Returns an ARRAY — a constant whose initializer is a ternary or a
 * `||`/`??` chain of literals holds more than one code, and every branch is a
 * real stamp. `null` when it cannot be resolved; the caller reports that, never
 * drops it.
 */
export function resolveConstant(name, fileSource, fileRel, readFile, ctx = {}) {
  const local = inFileValues(name, fileSource);
  if (local) return local;

  // `import { A, NAME, B } from './x.js'` — find the specifier that names it.
  const imports = [...fileSource.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'([^']+)'/g)];
  for (const [, clause, spec] of imports) {
    const named = clause.split(',').map((s) => s.trim().split(/\s+as\s+/)[0].trim());
    if (!named.includes(name)) continue;
    if (!spec.startsWith('.')) return resolveFromWorkspacePackage(name, spec, ctx);
    const base = join(dirname(fileRel), spec.replace(/\.[cm]?js$/, ''));
    for (const cand of [`${base}.ts`, `${base}.mts`, `${base}/index.ts`]) {
      const abs = join(ROOT, cand);
      if (!existsSync(abs)) continue;
      const target = maskComments(readFile(abs));
      const hit = inFileValues(name, target, { exported: true });
      if (hit) return hit;
    }
    return null;
  }
  return null;
}

/**
 * [#9223] A template's FAMILY identity: every `${…}` becomes `*`, so
 * `` `APPROVAL_${action.toUpperCase()}_FAILED` `` is `APPROVAL_*_FAILED`.
 *
 * Why an identity rather than an unresolved note. The gate's declared bound is
 * that a value it cannot reduce to a literal is REPORTED, never dropped — and
 * the strongest available report is the one the rest of this gate already uses:
 * a SITE, which the declaration table must classify with evidence and which
 * reconciles in BOTH directions (the row goes stale when the template moves).
 * An "unresolved" note would be reported once and could never be discharged,
 * which in practice means a permanently red gate or a deleted check.
 *
 * The family is also the right grain: the three approvals routes differ only in
 * how they spell the interpolation, one runtime pin covers all three, and a
 * NEW family (`BILLING_*_FAILED`) is a new identity and a new finding.
 */
export function templateFamily(raw) {
  return raw.replace(/\$\{[^}]*\}/g, '*');
}

/**
 * [#9223] The workspace half of the resolver. Scoped to the named package's
 * own scanned sources, and unique-or-nothing: two different values for one
 * name inside one package is exactly the ambiguity this gate must report
 * rather than pick a side of.
 */
function resolveFromWorkspacePackage(name, spec, { scanned, packageDirs } = {}) {
  if (!scanned || !packageDirs) return null;
  const dir = packageDirs.get(packageOfSpecifier(spec) ?? '');
  if (!dir) return null; // a genuine third-party dependency — out of scan reach
  // [#9568] Unique-or-nothing over the VALUE SETS, not over single values: a
  // ternary-valued export is one answer with two codes in it, and two files
  // answering the same pair is still one answer.
  const answers = new Map();
  for (const f of scanned) {
    if (!f.rel.startsWith(`${dir}/`)) continue;
    const values = inFileValues(name, f.stripped, { exported: true });
    if (values) answers.set([...values].sort().join('|'), values);
  }
  return answers.size === 1 ? [...answers.values()][0] : null;
}

/**
 * [#9460] The code-carrying-helper resolver.
 *
 * ## The shape, and why no `code`-anchored pattern can see it
 *
 * A file declares one small factory and throws through it everywhere:
 *
 *     function postureError(code: string, message: string): Error {
 *       const err = new Error(`[${code}] ${message}`);
 *       (err as any).code = code;                 // ← the stamp
 *       return err;
 *     }
 *     throw postureError('owd_widening_forbidden', '…');   // ← the value
 *
 * The stamp knows the token `code` but not the value; the call site knows the
 * value but never writes the token `code`. Every pattern in this gate AND every
 * pattern in `check:error-code-casing` anchors on the token — so both gates
 * read this file and both report nothing, each leaving it to the other. That is
 * how a live 403 refusal carrying a lowercase code sat unswept through two
 * vocabulary batches: not a missing table row, and not a case-sensitive regex,
 * but a stamp position with no `code` token next to its literal.
 *
 * The join is the PARAMETER: the assigned identifier is one of the enclosing
 * declaration's parameters, so its INDEX names the argument to read at each
 * call site. The index is derived, never assumed to be zero —
 * `makeError(status, code, message)` and `exposureError(message, code, status)`
 * both put it second, and a first-argument rule would have read a number and an
 * English sentence as error codes.
 *
 * Bounds, stated because a resolver that goes quietly blind is this gate's own
 * failure mode one layer down:
 *   - IN-FILE call sites only. These factories are file-local by construction
 *     (none is exported); an exported one resolves to no literals and is
 *     REPORTED as unresolved rather than passed.
 *   - An argument is read as a quoted literal, or as a CONSTANT put through the
 *     same `resolveConstant` the other indirect shapes use — the MCP bridge
 *     throws `exposureError(msg, OBJECT_API_DISABLED, 404)`, so a literals-only
 *     rule would have found the helper, seen no literal, and reported an
 *     unresolvable it could in fact resolve. An argument that reduces to
 *     neither contributes no site, and a helper that yields NOTHING at all is
 *     reported, never dropped.
 */

/**
 * [#13233] The innermost enclosing OPEN BRACKET for each offset in `indices`,
 * as `{ ch, at }` — or `null` where the offset is at bracket depth zero, and
 * ABSENT from the map where the offset is inside a string, a template or a
 * regex literal.
 *
 * This is the guard that lets a textual scan say "object literal" rather than
 * guess it. `objlithelper`'s regex has to admit a leading `,` to reach a
 * property that is not the first one, and that same `,` is what separates
 * arguments (`f(a, code, b)`) and array elements (`[a, code]`) — three
 * positions written identically, distinguished only by which bracket is open.
 *
 * ⚠️ Absent-not-null for a match inside a string is DELIBERATE and is the one
 * place this shape is stricter than its siblings. Every other SHAPE regex runs
 * over the `maskComments`ed source, which by contract leaves STRINGS standing,
 * so `'{ code, message }'` written inside a string literal matches them. The
 * quote-skipping pass below never visits those offsets, so the caller sees no
 * opener and declines. Declining is right — a brace inside a string opens
 * nothing — and it is stated here rather than discovered, because a shape that
 * silently sees less than the list it belongs to is exactly the class of
 * defect this gate keeps paying for.
 *
 * One pass per file, so the cost is linear in the source rather than in
 * matches × source, which a per-match backward walk would be.
 */
export const AT_TOP_LEVEL = Object.freeze({ kind: 'top-level' });
export const INSIDE_STRING = Object.freeze({ kind: 'inside-string' });
export const SCANNER_DESYNC = Object.freeze({ kind: 'desync' });

export function enclosingOpeners(src, indices, report = null) {
  const want = new Set(indices);
  const out = new Map();
  const stack = [];
  const health = report ?? scanReport();
  for (let i = 0; i < src.length; i += 1) {
    if (want.has(i)) out.set(i, stack.length ? stack[stack.length - 1] : AT_TOP_LEVEL);
    const c = src[i];
    if (c === '(' || c === '[' || c === '{') stack.push({ kind: 'bracket', ch: c, at: i });
    else if (c === ')' || c === ']' || c === '}') {
      if (stack.length === 0) health.underflow = true;
      else stack.pop();
    } else if (opensLiteralAt(src, i)) {
      const skipped = skipStringLiteral(src, i);
      if (!skipped.closed) noteDesync(health, i);
      i = skipped.end;
    }
  }
  if (stack.length > 0) health.unbalanced = true;
  // [#14626] Every requested index now gets an ANSWER, and the two that used to
  // arrive as one `undefined` are separated by EVIDENCE rather than by
  // assumption. An index the walk never visited was jumped over by a literal
  // skip; whether that skip was a real literal is exactly what the health
  // signals above decide.
  //
  // ⛔ `inside-string` is asserted ONLY for a walk that ends healthy. In a walk
  // that does not, a skipped span may be a span the scan invented, so the
  // honest answer for every unvisited index there is `desync` — "cannot place
  // this, and cannot certify why". Tagging those `inside-string` would be the
  // same over-claim in a new spelling, one layer up.
  const certified = !health.desynchronised && !health.underflow && !health.unbalanced;
  for (const idx of want) {
    if (out.has(idx)) continue;
    out.set(idx, certified ? INSIDE_STRING : SCANNER_DESYNC);
  }
  return out;
}

/**
 * The substring inside the parentheses opening at `open`, brackets balanced.
 *
 * [#14626] `null` used to mean two things at once — "the brackets never
 * balanced" and "a nested template ate the rest of the file". Pass a
 * `scanReport()` as `report` to tell them apart.
 */
export function sliceBalanced(src, open, report = null) {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    const c = src[i];
    if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(open + 1, i);
    } else if (opensLiteralAt(src, i)) {
      const skipped = skipStringLiteral(src, i);
      if (!skipped.closed) noteDesync(report, i);
      i = skipped.end;
    }
  }
  return null;
}

/**
 * Split on TOP-LEVEL commas — a nested call, generic or template keeps its own.
 *
 * ⚠️ [#14626] That sentence was the sharpest evidence in the card that filed
 * this: it asserted template-awareness ("or template") over a seek-to-matching-
 * backtick that a NESTED template desynchronises, so a reader checking whether
 * templates were handled found a "yes". The claim is now true — `skipStringLiteral`
 * tracks `${ … }` nesting, and [#14742] a regex literal keeps its own commas
 * and quotes too — and both halves are pinned by `--self-test` rather than
 * asserted here, because a comment is exactly what failed last time.
 *
 * Pass a `scanReport()` as `report` to learn whether the walk ran off the end
 * with a literal still open, which is the one case where the split it returns
 * is not the split the source has.
 */
export function splitTopLevel(args, report = null) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < args.length; i += 1) {
    const c = args[i];
    if (c === '(' || c === '[' || c === '{' || c === '<') depth += 1;
    else if (c === ')' || c === ']' || c === '}' || c === '>') depth -= 1;
    else if (opensLiteralAt(args, i)) {
      const skipped = skipStringLiteral(args, i);
      if (!skipped.closed) noteDesync(report, i);
      i = skipped.end;
    } else if (c === ',' && depth === 0) {
      out.push(args.slice(start, i));
      start = i + 1;
    }
  }
  out.push(args.slice(start));
  return out;
}

/**
 * [#15723] The first TOP-LEVEL `:` of a binding element — the rename colon of
 * `{ code: local }` — or `-1`. Depth-tracked so a nested pattern, a type
 * argument or a parenthesised default keeps its own colons.
 */
function topLevelColon(text) {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '(' || c === '[' || c === '{' || c === '<') depth += 1;
    else if (c === ')' || c === ']' || c === '}' || c === '>') depth -= 1;
    else if (opensLiteralAt(text, i)) i = skipStringLiteral(text, i).end;
    else if (c === ':' && depth === 0) return i;
  }
  return -1;
}

/**
 * [#15723] The LOCAL NAMES a binding pattern or an import clause introduces.
 *
 * Published rather than left inside `importedBindings`, and pinned by
 * `--self-test`, because it is the half that decides guard ③ of `apierrorarg`:
 * a name this function does not extract is a name the shape will not call
 * imported.
 *
 * Recognised, each with a `--self-test` case: a bare identifier (`d`) · an
 * object pattern (`{ a, b }`) · an array pattern (`[a, b]`) · a rename, in both
 * the pattern spelling (`{ a: b }`) and the import spelling (`a as b`,
 * `* as ns`) · a rest element (`...rest`) · a default (`{ a = 1 }`) · and any
 * of those nested inside another.
 *
 * ⚠️ The failure direction is the safe one, and that is the whole reason this
 * is allowed to be a textual recogniser at all: a spelling it misses does not
 * silence `apierrorarg`, it makes the member expression UNRESOLVED and reds the
 * gate. Extend it and add a case in the same edit — ⛔ never route around it.
 */
export function bindingNames(pattern, depth = 0) {
  const out = new Set();
  if (depth > 8) return out;
  const text = String(pattern ?? '').trim();
  if (!text) return out;
  // `a as b` / `* as ns` — the import clause's rename. The LOCAL is the right
  // half, which is the only half a member expression can be written against.
  const renamed = /^(?:\*|[A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(text);
  if (renamed) return new Set([renamed[1]]);
  if (/^[A-Za-z_$][\w$]*$/.test(text)) return new Set([text]);
  if (!/^[{[]/.test(text) || !/[}\]]$/.test(text)) return out;
  for (const rawPart of splitTopLevel(text.slice(1, -1))) {
    let part = rawPart.trim();
    if (!part) continue;
    // A rest element binds its own name; a default binds the left half. `=` is
    // cut at its first top-level occurrence that is not `==`, `>=` or `=>`,
    // because a default VALUE may contain any of those.
    part = part.replace(/^\.\.\./, '').trim();
    let depthAt = 0;
    for (let i = 0; i < part.length; i += 1) {
      const c = part[i];
      if (c === '(' || c === '[' || c === '{' || c === '<') depthAt += 1;
      else if (c === ')' || c === ']' || c === '}') depthAt -= 1;
      else if (c === '>' && part[i - 1] !== '=') depthAt -= 1;
      else if (opensLiteralAt(part, i)) i = skipStringLiteral(part, i).end;
      else if (c === '=' && depthAt === 0 && part[i + 1] !== '=' && part[i + 1] !== '>' && !'!<>='.includes(part[i - 1])) {
        part = part.slice(0, i);
        break;
      }
    }
    part = part.trim();
    if (!part) continue;
    // `{ code: local }` — the local is the RIGHT half, and it may itself be a
    // nested pattern.
    const colonAt = topLevelColon(part);
    const inner = colonAt >= 0 ? part.slice(colonAt + 1) : part;
    for (const name of bindingNames(inner, depth + 1)) out.add(name);
  }
  return out;
}

/**
 * [#15723] Every local name this FILE binds through an import — the object half
 * of `apierrorarg`'s guard ③.
 *
 * Three declared spellings, each pinned by `--self-test`:
 *
 *   ① `import <clause> from '<spec>'` — the static form, in all of its clause
 *      shapes. `import type` is excluded: a type binding cannot be the object
 *      of a value member expression.
 *   ② `const <pattern> = await import('<spec>')` (and the `require` and
 *      non-awaited spellings) — the DYNAMIC form, which is how `auth-manager-before-hook.ts`
 *      binds `BASE_ERROR_CODES` and therefore the spelling the card is about.
 *   ③ `const [<patterns>] = await Promise.all([ import(…), … ])` — the batched
 *      dynamic form, live in `admin-impersonate-endpoint.ts`. Confirmed by
 *      reading the `Promise.all` argument list for an `import(` rather than by
 *      trusting the array pattern alone, so an ordinary `Promise.all` of
 *      non-imports binds nothing here.
 *
 * ⚠️ FILE-scoped, not lexically scoped: a binding introduced inside one
 * function counts for the whole file. That over-approximates on purpose. The
 * under-approximating alternative — resolving scopes textually — fails by
 * declining, and declining at this position means an unresolved red on correct
 * code; over-approximating can at worst read a same-named local as the vendor
 * table, which is a finding an author can answer by renaming or registering.
 * The direction is chosen, not accidental.
 *
 * ⚠️ Give it the `maskComments`ed source: an import written in a comment binds
 * nothing.
 */
export function importedBindings(source) {
  const names = new Set();
  const add = (pattern) => {
    for (const name of bindingNames(pattern)) names.add(name);
  };
  // ① static
  for (const m of source.matchAll(/\bimport\s+(?!type[\s{])([^;'"]+?)\s+from\s*['"]/g)) {
    for (const part of splitTopLevel(m[1])) add(part);
  }
  // ② dynamic, directly destructured or bound whole
  for (const m of source.matchAll(
    /\b(?:const|let|var)\s+(\{[^{}=]*\}|\[[^[\]=]*\]|[A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?(?:import|require)\s*\(/g,
  )) {
    add(m[1]);
  }
  // ③ dynamic, batched through Promise.all
  for (const m of source.matchAll(/\b(?:const|let|var)\s+(\[[^=]*?\])\s*=\s*(?:await\s+)?Promise\s*\.\s*all\s*\(/g)) {
    const inner = sliceBalanced(source, m.index + m[0].length - 1);
    if (inner !== null && /\bimport\s*\(/.test(inner)) add(m[1]);
  }
  return names;
}

/**
 * [#13227] The leading MODIFIER RUN of a TypeScript parameter, enumerated from
 * the grammar rather than approximated.
 *
 * A parameter property admits an accessibility modifier, then `override`, then
 * `readonly` — in that fixed order, up to THREE of them, and the compiler
 * rejects any other order (`readonly public x` → "'public' modifier must
 * precede 'readonly' modifier"; `readonly override x` → "'override' modifier
 * must precede 'readonly' modifier"). Measured against the repo's own
 * TypeScript 6.0.3 on a derived class, because `override` is only legal where a
 * base class exists and a check on a standalone class reports it as a class
 * error rather than as a parameter one. `static` and `abstract` are rejected on
 * a parameter outright, and `in`/`out` are TYPE-parameter modifiers, which
 * never appear in the value-parameter slice `enclosingDeclaration` hands over.
 *
 * The order is encoded rather than looped deliberately: a "strip any word in
 * this set, repeatedly" loop accepts spellings TypeScript does not, which is
 * the match-everything direction this gate has paid for before.
 */
const PARAM_MODIFIER_RUN = /^(?:(?:public|private|protected)\s+)?(?:override\s+)?(?:readonly\s+)?/;

/**
 * Parameter NAMES, in order: `readonly a: T = x` → `a`,
 * [#13227] `private readonly code: string` → `code`.
 *
 * The strip used to be a single anchored alternation carrying a `g` flag. The
 * flag reads as "strip them all", but `^` with no `m` matches at position 0
 * once, so exactly ONE modifier came off: `private readonly code: string`
 * parsed as a parameter literally named `readonly`, and `helperCodesFor`'s
 * `indexOf(ident)` then answered -1 — no site, no unresolved, the whole helper
 * dropped in silence, one layer inside the same failure class as #9223 /
 * #9460 / #10918 / #13131.
 *
 * ⚠️ A modifier word is only a modifier when a NAME follows it. `readonly`,
 * `override` and the accessibility words are not reserved, so each is a legal
 * parameter name in its own right — `override: MetricsRegistry | undefined` is
 * live in this tree three times over. `override:` / `override?:` never enter
 * the run (no whitespace follows the word), and the guard below covers the
 * spaced spelling `readonly : T`, where the run would otherwise eat the
 * parameter's own name and report nothing.
 *
 * ⛔ Textual on purpose, and the reason is measured rather than inherited.
 * `enclosingDeclaration`'s `DECL_HEADER_RE` also matches `const x = someCall(`,
 * so of the 7646 slices this function is handed on `packages/**` non-test
 * source, 1218 are not a valid parameter list at all — they are ARGUMENT
 * lists — and on 1072 of those a recovering TypeScript parse invents MORE THAN
 * ONE parameter: `authService as any` becomes three confident parameters named
 * `authService`, `as` and `any`; `await res.json()` becomes `await`, `res`,
 * `json`. Those names are exactly what `helperCodesFor` searches with
 * `indexOf(ident)`, so an AST route would MANUFACTURE the wrong-INDEX hazard
 * this card only warns about — a finding that reads as ordinary while naming a
 * value from another argument position — across a thousand slices. A textual
 * reader degrades to one bad name instead of several. The over-matching header
 * regex is #13226's subject and is deliberately untouched here.
 */
export function parseParamNames(params) {
  if (!params.trim()) return [];
  return splitTopLevel(params).map((raw) => {
    const rest = raw.trim().replace(/^\.\.\.\s*/, '');
    const run = PARAM_MODIFIER_RUN.exec(rest)[0];
    const tail = rest.slice(run.length);
    const cleaned = /^[A-Za-z_$]/.test(tail) ? tail : rest;
    const m = /^([A-Za-z_$][\w$]*)/.exec(cleaned);
    return m ? m[1] : '';
  });
}

/**
 * [#13226] Words that open a parenthesised head but are NOT a method name.
 *
 * The list lives INSIDE the regex as a lookahead rather than in a post-match
 * `continue`, and the difference is real: a consumed match moves `matchAll`'s
 * cursor past it, so rejecting a word in JavaScript eats the text a LATER
 * alternative would have matched at a position further right. Failing the
 * alternative inside the regex lets the engine advance and try the others.
 *
 * ⚠️ `constructor` is in the list DEFENSIVELY, and the honest reason is worth
 * recording because the obvious one is wrong. On `  public constructor(` the
 * method alternative does start earlier in the line and does win the position —
 * but nothing breaks, because `isConstructor` is read off the matched TEXT
 * rather than off which alternative fired, so the header is still classified as
 * a constructor and still gets the `new Name(` call scan. Measured by ablation:
 * removing `constructor` from this list leaves `--self-test` fully GREEN. It is
 * kept so the alternation means what it looks like it means, NOT because a
 * caller depends on it — ⛔ do not cite this entry as load-bearing, and ⛔ do
 * not add a pin claiming an ablation that does not fail.
 *
 * Only words that actually produce the `NAME(...) {` shape are listed —
 * `if (x) {`, `return (a) => {`, `} catch (e) {`. `type`, `interface`, `enum`
 * and `declare` are NOT here: they never take that shape, and each is a legal
 * method name a blanket keyword list would silently make unreachable.
 */
const NOT_A_METHOD_NAME =
  'if|for|while|switch|catch|do|else|case|return|throw|new|delete|void|typeof|await|yield|super|function|constructor|class|import|export|const|let|var';

/**
 * [#13226] A class-method HEADER, and why it is spelled as a header SHAPE
 * rather than as "directly inside a class body".
 *
 * The other three forms carry their own keyword (`function`, `constructor`,
 * `const|let|var`). A method header does not — it is bare `NAME(` — so the
 * discriminator the card names is CONTEXT: being directly inside a class body.
 * A textual scan has to earn that, and the honest reading is that it cannot,
 * for a measured reason rather than a squeamish one. Brace depth is the only
 * textual route to "inside a class body", and the source this gate scans is
 * `maskComments`ed, which by contract leaves STRINGS, TEMPLATES and REGEX
 * LITERALS standing — so a `{` inside a string flips the depth of everything
 * after it. Masking literals too (`scanSource` exposes the flags) fixes that
 * half and leaves the other: finding where a class BODY opens means walking
 * `class X extends Y<{ a: string }>` past a brace that sits inside a type
 * argument, and telling a type argument from a comparison textually is the
 * problem TypeScript wrote a parser for. An AST route was weighed and refused
 * on the evidence already in `parseParamNames` above: over-matching headers
 * hand this scan 1218 argument lists a recovering parse turns into confident
 * wrong parameter names, so a parser here MANUFACTURES the wrong-INDEX hazard
 * across a thousand slices to close one blindness.
 *
 * So the discriminator implemented is the header's own shape, which a textual
 * scan CAN earn:
 *
 *   line start · optional modifier run · NAME · balanced `(...)` · optional
 *   return-type annotation · `{`
 *
 * The trailing `{` is the half that does the work. It is what separates a
 * method from a line-initial CALL (`sendError(res, 400);` — a `;` follows) and
 * from an interface or `abstract` SIGNATURE (`error(code: string): void;` — no
 * body, so no stamp can be inside it either). The keyword lookahead above
 * removes the statement forms that share the shape.
 *
 * ⚠️ DECLARED, not accidental: this shape also admits an OBJECT-LITERAL method
 * (`const handlers = { fail(code, message) { … } }`). That is the same helper
 * genre — a named parameter list with a body — and admitting it is a widening
 * beyond the card's `class method`, so it is stated here rather than left to be
 * discovered. It costs nothing today (measured: zero object-literal methods in
 * `packages/**` non-test source stamp a code in the assignment position) and it
 * cannot produce a WRONG site if one appears: `helperCodesFor` admits only a
 * `this.` receiver, so an `obj.fail(…)` caller matches nothing, the helper
 * reduces to no literals, and it is REPORTED as `unresolved` — the bound this
 * gate states, degrading in the safe direction.
 *
 * ⛔ Still NOT recognised, and deliberately: a class PROPERTY holding an arrow
 * (`private fail = (code) => { … }`). It is a fourth declaration form, not this
 * one, and no census has been run on it.
 */
const METHOD_HEADER = String.raw`(?:^|\n)[ \t]*(?:(?:public|private|protected)\s+)?(?:static\s+)?(?:abstract\s+)?(?:override\s+)?(?:async\s+)?(?:\*\s*)?(?:(?:get|set)\s+)?(?!(?:${NOT_A_METHOD_NAME})\s*\()([A-Za-z_$][\w$]*)\s*\(`;

/** A method header owns a BODY: `): void {`, `) {` — never `): void;` or `);`. */
const METHOD_BODY_FOLLOWS_RE = /^[ \t]*(?::[^\n{;]*)?\{/;

/** Declaration headers that own a parameter list, with the offset of their `(`. */
const DECL_HEADER_RE = new RegExp(
  [
    String.raw`\bfunction\s+([A-Za-z_$][\w$]*)\s*\(`,
    String.raw`\bconstructor\s*\(`,
    String.raw`\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=\s*(?:async\s+)?(?:function\s*[A-Za-z_$][\w$]*\s*)?\(`,
    METHOD_HEADER,
  ].join('|'),
  'g',
);

/**
 * The declaration enclosing `offset`: `{ name, params, isConstructor, isMethod }`,
 * or `null`. Nearest-preceding-header, which is what a textual scan can honestly
 * offer — a helper is a handful of lines and its stamp sits inside it.
 */
export function enclosingDeclaration(src, offset) {
  DECL_HEADER_RE.lastIndex = 0;
  let best = null;
  for (const m of src.matchAll(DECL_HEADER_RE)) {
    if (m.index >= offset) break;
    const open = m.index + m[0].length - 1;
    const params = sliceBalanced(src, open);
    if (params === null) continue;
    const isConstructor = /\bconstructor\s*\($/.test(m[0]);
    // [#13226] Read off the matched TEXT, not off which alternative fired, so
    // the two flags cannot both be true: `public constructor(` is matched by
    // the METHOD alternative (it starts earlier in the line) and is still a
    // constructor. Every consumer branches on `isConstructor` first, and this
    // keeps that branch reachable however the header was recognised.
    const isMethod = m[3] !== undefined && !isConstructor;
    // [#13226] The header must own a BODY. Checked here rather than in the
    // regex because it reads past the balanced parameter list, which is
    // `sliceBalanced`'s job and not a regex's.
    if (isMethod && !METHOD_BODY_FOLLOWS_RE.test(src.slice(open + params.length + 2))) continue;
    let name = m[1] ?? m[2] ?? m[3] ?? null;
    if (isConstructor) {
      const before = src.slice(0, m.index);
      // The LAST class declared before this constructor, not the first — a
      // greedy `[\s\S]*$` anchor answers with the file's first class and
      // silently mis-names every helper in a multi-class file.
      let cls = null;
      for (const c of before.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)/g)) cls = c[1];
      name = cls;
    }
    if (!name) continue;
    best = { name, params, isConstructor, isMethod, open, end: open + params.length + 2 };
  }
  return best;
}

/**
 * Literal codes a code-carrying helper is called with, or `null` when the
 * assigned identifier is not one of the enclosing declaration's parameters
 * (so the site is an ordinary unresolvable constant, reported as such).
 */
export function helperCodesFor(ident, offset, src, resolveIdent = () => null) {
  const decl = enclosingDeclaration(src, offset);
  if (!decl) return null;
  const index = parseParamNames(decl.params).indexOf(ident);
  if (index < 0) return null;

  // [#13226] A METHOD is reached through a RECEIVER. The plain form below
  // excludes a preceding `.` on purpose — without that, a property access
  // `err.fail(` would read as a call to a free function named `fail` — so a
  // method needs the receiver spelled back in, or every method helper reduces
  // to nothing and lands as `unresolved` no matter how literal its callers are.
  // `this.` and only `this.`: the scan is IN-FILE, so a method helper's callers
  // here are its own siblings. Any other receiver stays unmatched, which is the
  // safe direction — the helper reports as `unresolved` rather than borrowing
  // an argument list from a same-named method on some other object.
  const callRe = decl.isConstructor
    ? new RegExp(`\\bnew\\s+${decl.name}\\s*\\(`, 'g')
    : decl.isMethod
      ? new RegExp(`(?:^|[^\\w.$])(?:this\\.)?${decl.name}\\s*\\(`, 'g')
      : new RegExp(`(?:^|[^\\w.$])${decl.name}\\s*\\(`, 'g');
  const codes = new Set();
  for (const call of src.matchAll(callRe)) {
    const open = call.index + call[0].length - 1;
    // The declaration's own header is not a call to itself. Checked by OFFSET
    // as well as by text: [#13226] a method header is preceded by a modifier or
    // by nothing at all, so the textual guard below cannot see it, and the
    // header's own parameter list would otherwise be read as an argument list.
    if (open === decl.open) continue;
    if (/\b(?:function|const|let|var)\s*$/.test(src.slice(Math.max(0, call.index - 12), call.index + call[0].length - decl.name.length - 1))) continue;
    const args = sliceBalanced(src, open);
    if (args === null) continue;
    const parts = splitTopLevel(args);
    const arg = (parts[index] ?? '').trim();
    // [#9568] One value-level reducer for all three argument spellings: a
    // quoted literal, a constant (the MCP bridge's `exposureError(msg, CONST,
    // 404)`), and — the class this widening adds — a ternary or `||`/`??`
    // chain of literals handed straight to the helper.
    const values = literalCodeValues(arg, resolveIdent);
    if (values) for (const v of values) codes.add(v);
  }
  return [...codes];
}

/**
 * One entry per (file, shape, value). The same constant stamped six times in
 * one file is one unresolved value to go and fix, not six lines of noise —
 * but the file is part of the key, so the same name in two files (the
 * two-drivers-one-constant-name case) stays two findings.
 */
function addUnresolved(list, entry) {
  // [#13233] `helper` joins the key rather than replacing part of it. A file
  // can declare TWO helpers whose code parameter is spelled `code` — the
  // object-literal position reaches both — and folding them into one entry
  // would hand the declaration table a row that discharges a helper nobody
  // classified. Every pre-existing caller leaves `helper` undefined on both
  // sides, so this is identity for them.
  if (
    list.some(
      (u) => u.file === entry.file && u.shape === entry.shape && u.value === entry.value && u.helper === entry.helper,
    )
  ) {
    return;
  }
  list.push(entry);
}

/**
 * Every site in scanned source that stamps a code the registered vocabulary
 * does not contain.
 */
export function deriveSites({ registered, files, readFile, packageDirs = new Map() }) {
  const sites = [];
  const unresolved = [];
  // Stripped once: the workspace resolver reads these same sources, and a
  // comment naming a constant must not resolve one either.
  const scanned = files.map(({ rel, source }) => ({ rel, stripped: maskComments(source) }));
  const ctx = { scanned, packageDirs };

  /**
   * [#9460] Is this value this gate's to report?
   *
   * A SCREAMING_SNAKE code always is. A lowercase or mixed-case one is outside
   * the ADR-0112 value space (D1) by definition, so the only question is WHICH
   * gate reports it — and the answer is the one that can actually see it.
   *
   * `check:error-code-casing` owns the lowercase sweep, and every pattern it
   * has requires a QUOTED lowercase literal sitting next to the token `code`:
   * `code: 'x'`, `.code = 'x'`, `code === 'x'`, `code?: 'x' | 'y'`,
   * [#10760] `code: parsed?.code || 'x'` / `.code = e?.code ?? 'x'`, the
   * OUR-DEFAULT slot of a `||`/`??` fallback chain (that gate's `fallback`
   * pattern), and [#10897] the same slot in a `code`-named local's
   * initializer, `const code = parsed?.code || 'x'` (its `local-fallback`
   * pattern). Each still captures only a literal, which in our source is the
   * default we author. Where this
   * gate finds a lowercase code in one of those same positions — `objlit`,
   * `assign` — the delegation is real: that gate sees the identical text, and
   * it carries the D6/D6b/D6c discrimination (field-addressed catalogs,
   * persisted audit columns, diagnostics payloads, Zod's own issue codes) that
   * decides which lowercase literals are legitimate. Reporting those here would
   * duplicate a gate that answers better, and would call Zod's `code: 'custom'`
   * an unregistered ObjectStack error code, which is simply false.
   *
   * But a code that arrives through a CONSTANT, a TEMPLATE, or a HELPER
   * PARAMETER has no quoted literal at the stamp site for a `code`-anchored
   * pattern to match, so that gate is structurally blind to it — and this gate
   * dropping it for its casing meant NOBODY reported it. That is not a
   * delegation; it is a hole between two gates, each assuming the other. Those
   * shapes are marked `lowercase: 'here'` and are reported.
   *
   * So the measured question is "is this code outside the vocabulary and unowned
   * by the gate we hand lowercase to", never "is it SCREAMING_SNAKE".
   */
  const keep = (value, shapeName, isFamily = false) => {
    const screaming = isFamily ? /^[A-Z*][A-Z0-9_*]*$/ : /^[A-Z][A-Z0-9_]*$/;
    if (!screaming.test(value)) {
      const shape = SHAPES.find((sh) => sh.name === shapeName);
      const owner = shapeName === 'codehelper' ? 'here' : shape?.lowercase ?? 'here';
      if (owner === 'casing-gate') return false;
    }
    return !registered.has(value);
  };

  for (const { rel, stripped } of scanned) {
    for (const shape of SHAPES) {
      shape.re.lastIndex = 0;
      const matches = [...stripped.matchAll(shape.re)];
      // [#13233] The object-literal helper position needs to know WHICH bracket
      // is open at each candidate, which is a per-file fact — computed once for
      // the whole match set rather than per match.
      // [#13790] `objlitexpr` needs the same per-file fact for the same reason.
      const openers =
        shape.resolve === 'objlithelper' || shape.resolve === 'objlitexpr'
          ? enclosingOpeners(
              stripped,
              matches.map((m) => m.index + m[0].indexOf('code')),
            )
          : null;
      // [#15723] `apierrorarg`'s guard ③ asks the FILE which names it imports —
      // one pass per file, and only when the shape that needs it has candidates.
      const imported =
        shape.resolve === 'apierrorarg' && matches.length ? importedBindings(stripped) : null;
      for (const m of matches) {
        let code = m[1];
        let emitAs = shape.name;
        const emit = (value, shapeName) => {
          if (!keep(value, shapeName)) return;
          if (sites.some((s) => s.code === value && s.file === rel && s.shape === shapeName)) return;
          sites.push({ code: value, file: rel, shape: shapeName });
        };
        if (shape.resolve === 'constant') {
          // [#9568] A constant holds a SET of values — `const X = c ? 'A' : 'B'`
          // stamps both, and each is its own site to classify.
          const values = resolveConstant(code, stripped, rel, readFile, ctx);
          if (values === null || values.length === 0) {
            addUnresolved(unresolved, { file: rel, shape: shape.name, value: code, reason: 'constant' });
            continue;
          }
          for (const value of values) emit(value, shape.name);
          continue;
        } else if (shape.resolve === 'helper') {
          // [#9460] Structural: the identifier must be a PARAMETER of the
          // enclosing declaration. Anything else — a module constant, a local
          // holding a runtime value — is not this shape, and `null` here means
          // "not a helper", not "a code I dropped": the constant case is
          // `assignconst`'s, and the runtime case is a declared bound above.
          const helperCodes = helperCodesFor(code, m.index, stripped, (arg) =>
            resolveConstant(arg, stripped, rel, readFile, ctx),
          );
          if (helperCodes === null) {
            // [#9568] Not a parameter — so this is the OTHER indirection the
            // assign position carries: an identifier holding a constant. It
            // reaches here rather than `assignconst` only because that shape's
            // regex reads the SCREAMING_SNAKE module-constant convention, and
            // the live case is a lower-case LOCAL: `const code = intent === 'x'
            // ? 'NOT_CREATABLE' : 'NOT_OVERRIDABLE'; err.code = code`, two live
            // 403s in `sys-metadata-repository.ts` that both gates were blind
            // to. Reduced by the same resolver and emitted under the same shape
            // name, because it is the same thing: the assign position, one
            // constant indirection away.
            //
            // Unreducible keeps its old treatment — no site, no unresolved.
            // That is the header's RUNTIME-VALUE bound, not a silencing: a
            // `const code = readFrom(x)` has no value to report and no family
            // to report it under, and turning every domain field named `code`
            // into a finding is what this branch already refuses to do.
            //
            // [#10918] With ONE class carved out of it. A local this file
            // declares `let`/`var` and also REASSIGNS, whose initializer is a
            // literal, is not a runtime value: a code is spelled out right
            // there, and only the reassignment stops us claiming it is the
            // whole set. Dropping that silently is the hole this card found —
            // `let code = 'A'; if (x) code = 'B'; err.code = code` stamped two
            // unregistered literals and NO gate said a word. It is reported as
            // unresolved, under `assignconst` for the same reason the reduced
            // path emits there: it is the assign position, one indirection
            // away. Reported, never reduced — the ALL-OR-NOTHING rule is what
            // forbids picking the initializer out of the set (#9568).
            const localValues = resolveConstant(code, stripped, rel, readFile, ctx);
            if (localValues === null) {
              if (reassignedMutableLiteral(code, stripped)) {
                addUnresolved(unresolved, { file: rel, shape: 'assignconst', value: code, reason: 'reassigned' });
              }
              continue;
            }
            for (const value of localValues) emit(value, 'assignconst');
            continue;
          }
          if (helperCodes.length === 0) {
            // A helper this scan CAN see but whose callers all pass variables.
            // Reported, never dropped — the bound this gate states for every
            // value it cannot reduce to a literal.
            // [#13233] The helper's NAME rides along so the discharge table can
            // key on the declaration rather than on the parameter's spelling —
            // two helpers in one file both taking a `code` are one entry
            // otherwise, and one row would then discharge both.
            addUnresolved(unresolved, {
              file: rel,
              shape: shape.name,
              value: code,
              reason: 'helper',
              helper: enclosingDeclaration(stripped, m.index)?.name,
            });
            continue;
          }
          for (const hc of helperCodes) {
            if (!keep(hc, shape.name)) continue;
            if (sites.some((x) => x.code === hc && x.file === rel && x.shape === shape.name)) continue;
            sites.push({ code: hc, file: rel, shape: shape.name });
          }
          continue;
        } else if (shape.resolve === 'objlithelper') {
          // [#13233] The same join as `helper` above — a PARAMETER at the
          // stamp, its literals at the call sites — one stamp position over.
          // Two structural guards, in the order that makes the cheap one first.
          const codeAt = m.index + m[0].indexOf('code');
          const opener = openers.get(codeAt);
          // Not inside a `{`: an argument list, an array, or a position the
          // scan could not place — [#14626] `inside-string` (correct: a brace
          // inside a string opens nothing) or `desync` (a defect, and now
          // SAYS so instead of arriving as the same `undefined`). The regex has
          // to admit `,` to reach a non-first property, so this is what makes
          // the shape mean what it is named.
          if (!opener || opener.kind !== 'bracket' || opener.ch !== '{') continue;
          // `${code}` inside a template — a brace that opens an interpolation,
          // not a literal. Belt and braces: the pass above already skips
          // template bodies, so this fires only if a backtick was itself
          // consumed as part of a skipped span.
          if (opener.at > 0 && stripped[opener.at - 1] === '$') continue;
          const objHelperCodes = helperCodesFor(code, codeAt, stripped, (arg) =>
            resolveConstant(arg, stripped, rel, readFile, ctx),
          );
          // NOT a parameter — so this is not a code-carrying helper at all, and
          // it is NOT this shape's to report. `code: CONST` is `objlitconst`'s
          // (it resolves or reports there), `code: 'X'` is `objlit`'s, and a
          // `code:` fed by a lower-case LOCAL in an object literal is reached
          // by NEITHER — the object-literal twin of the `assignconst` local
          // that #9568 closed for the assign position. That remainder is on
          // the record in OBJECT_LITERAL_CODE_HELPER_BLINDNESS, unclosed and
          // uncensused, rather than swallowed here.
          if (objHelperCodes === null) continue;
          if (objHelperCodes.length === 0) {
            // A helper this scan CAN see whose callers all pass values it
            // cannot reduce. Reported, never dropped — and, unlike every other
            // unresolved reason, DISCHARGEABLE by a declaration row, because
            // the author has no source-side remedy for it. See `reconcile`.
            addUnresolved(unresolved, {
              file: rel,
              shape: shape.name,
              value: code,
              reason: 'helper',
              helper: enclosingDeclaration(stripped, codeAt)?.name,
            });
            continue;
          }
          for (const hc of objHelperCodes) emit(hc, shape.name);
          continue;
        } else if (shape.resolve === 'objlitexpr') {
          // [#13790] The INLINE literal expression at an object-literal `code:`
          // — a ternary or a `||`/`??` chain written at the stamp itself. No
          // resolver is involved: `literalCodeValues` reduces the value text
          // directly. Four guards, cheapest first; what each one costs and
          // rejects on the real tree is a row in
          // INLINE_LITERAL_EXPRESSION_CENSUS.
          const codeAt = m.index + m[0].indexOf('code');
          const opener = openers.get(codeAt);
          // ① STRUCTURAL — the same guard `objlithelper` carries, for the same
          // reason. Split into its two questions rather than written as one
          // condition, so that ablating the bracket TEST leaves the null check
          // standing and `--self-test` answers with its named finding instead
          // of a TypeError. (Measured: joined, the ablation crashed.)
          // [#14626] No bracket to read, and the map now says WHICH of the two:
          // `inside-string` is the correct answer for a `code:` written inside a
          // string literal, `desync` is the scanner admitting it lost its place.
          // Both decline — the census publishes them as separate numbers.
          if (!opener || opener.kind !== 'bracket') continue;
          // A `(` is a function PARAMETER LIST, where `code: number | null` is
          // an annotation and not a stamp at all — 41 such positions on this
          // tree; a `[` is an array.
          if (opener.ch !== '{') continue;
          // `${code}` — a brace that opens a template interpolation rather than
          // an object literal. Belt and braces, exactly as above.
          if (opener.at > 0 && stripped[opener.at - 1] === '$') continue;
          const objectBody = sliceBalanced(stripped, opener.at);
          if (objectBody === null) continue;
          const valueStart = m.index + m[0].length - (opener.at + 1);
          if (valueStart < 0 || valueStart > objectBody.length) continue;
          const raw = propertyValueText(objectBody, valueStart).trim();
          if (!raw) continue;
          // ② OWNERSHIP. This shape is the REMAINDER of the object-literal
          // position, never a second reporter for a position that already has
          // one: if a sibling object-literal shape matches at this very `code`
          // token, the value is theirs and reporting it here would derive the
          // same site twice under two names.
          if (OBJECT_LITERAL_SIBLING_ANCHORS.some((anchor) => anchor.test(stripped.slice(codeAt)))) continue;
          // A BARE IDENTIFIER is `objlithelper`'s candidate — and, when it is
          // not a parameter, the lower-case-LOCAL remainder #13478 censused and
          // left declared. Annexing it here would close that card's position by
          // accident and without its census.
          //
          // ⚠️ Honest about what this line does TODAY: nothing an ablation can
          // see. With `resolveIdent` left at its default an identifier answers
          // nothing, so the reduction below declines it anyway — removing this
          // line changes no site, no unresolved and no finding (measured). It is
          // kept because it states the partition where a reader looks for it,
          // and because it is the line that would have to be deliberately
          // deleted the day someone hands this shape a resolver — which is
          // exactly the moment #13478's position would be annexed in silence.
          if (/^[A-Za-z_$][\w$]*$/.test(raw)) continue;
          // ③ CONDITIONAL TYPE — `code: T extends X ? 'A' : 'B'`. The one
          // type-annotation form the reduction below would happily reduce,
          // because its branches really ARE literals; what is a type here is
          // the POSITION. `extends` is not legal in a value expression, so the
          // keyword outside a string literal settles it. Zero on this tree — a
          // guard against the CLASS, not against today's count, and the reason
          // the type-annotation noise that costs `objlithelper` 65 positions
          // per value stamp costs this shape none.
          if (/\bextends\b/.test(withoutStringBodies(raw))) continue;
          // ④ REDUCTION, and no resolver — see the shape's comment. An
          // identifier limb answers nothing, so ALL-OR-NOTHING declines the
          // whole expression: no site AND no unresolved. That is the #9460
          // runtime-value bound rather than a silencing (`code: typeof x.code
          // === 'string' ? x.code : 'unknown'` has a limb no scan can read),
          // and it is the same rule that declines every ordinary type
          // annotation — `code: string | undefined`, `code: FieldErrorCode` —
          // without a single position-specific test.
          const inlineValues = literalCodeValues(raw);
          if (!inlineValues || !inlineValues.length) continue;
          for (const value of inlineValues) emit(value, shape.name);
          continue;
        } else if (shape.resolve === 'apierrorarg') {
          // [#15723] `APIError.from(status, record)` / `new APIError(status,
          // record)`. The four guards the SHAPES entry publishes, cheapest
          // first; what each costs on this tree is a row in
          // APIERROR_ARGUMENT_POSITION_CENSUS.
          const argsText = sliceBalanced(stripped, m.index + m[0].length - 1);
          // An argument list that never closes is the scanner losing its place,
          // not a call with no arguments. Nothing to read, and nothing to claim.
          if (argsText === null) continue;
          const args = splitTopLevel(argsText);
          // ① ARGUMENT ONE. Argument zero is the HTTP status name and argument
          // two onwards is `headers` — neither is an ADR-0112 code. A missing
          // or empty argument one is `APIError.fromStatus`-shaped: no record,
          // no stamp.
          const record = (args[1] ?? '').trim();
          if (!record) continue;
          // ② A MEMBER EXPRESSION, nothing else. An object literal here carries
          // its own `code:` and belongs to `objlit`/`objlitconst`; a bare
          // identifier names a local record whose object literal those shapes
          // already read. Reporting either here would derive one site twice
          // under two names — the double-count a published shape list cannot
          // notice.
          const member = /^([A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)$/.exec(record);
          if (!member) continue;
          const [, objectName, memberName] = member;
          // ③ The OBJECT is a binding this file IMPORTS, and ④ the MEMBER is
          // spelled in ADR-0112 D1's value space. Both failures are REPORTED,
          // never dropped: at this position there is no `code` token for any
          // other pattern in either gate to fall back on, so a silent decline
          // here is the exact blindness this shape exists to end.
          if (!imported?.has(objectName) || !/^[A-Z][A-Z0-9_]*$/.test(memberName)) {
            addUnresolved(unresolved, {
              file: rel,
              shape: shape.name,
              value: record,
              reason: 'vendor-member',
            });
            continue;
          }
          emit(memberName, shape.name);
          continue;
        } else if (shape.resolve === 'template' && !/^[A-Za-z][A-Za-z0-9_]*$/.test(code)) {
          // Interpolated: no literal exists to check against the registry. It
          // becomes a site under its FAMILY identity (`${…}` → `*`) rather than
          // being dropped — see `templateFamily`.
          code = templateFamily(code);
          if (!/^[A-Za-z*][A-Za-z0-9_*]*$/.test(code)) continue;
          if (!keep(code, shape.name, true)) continue;
          if (!sites.some((s) => s.code === code && s.file === rel && s.shape === shape.name)) {
            sites.push({ code, file: rel, shape: shape.name });
          }
          continue;
        }
        if (!keep(code, emitAs)) continue;
        if (sites.some((s) => s.code === code && s.file === rel && s.shape === emitAs)) continue;
        sites.push({ code, file: rel, shape: emitAs });
      }
    }
  }
  sites.sort((a, b) => a.code.localeCompare(b.code) || a.file.localeCompare(b.file));
  return { sites, unresolved };
}

// ---------------------------------------------------------------------------
// The declaration
// ---------------------------------------------------------------------------

/**
 * Read the declared table out of the TypeScript source. Textual for the same
 * reason the rest of this file is, and anchored on the array so the doc prose
 * (which names codes) cannot leak in.
 */
export function parseDeclaration(source) {
  const start = source.indexOf('export const UNREGISTERED_CODE_SITES');
  if (start < 0) throw new Error(`${DECLARATION}: UNREGISTERED_CODE_SITES not found — the anchor moved.`);
  const body = maskComments(source).slice(start);
  const end = body.indexOf('\n];');
  if (end < 0) throw new Error(`${DECLARATION}: UNREGISTERED_CODE_SITES terminator not found — the anchor moved.`);
  const rows = [];
  for (const entry of body.slice(0, end).split(/\}\s*,/)) {
    const code = /\bcode:\s*'([^']+)'/.exec(entry);
    const file = /\bfile:\s*'([^']+)'/.exec(entry);
    const shape = /\bshape:\s*'([^']+)'/.exec(entry);
    const door = /\bdoor:\s*'([^']+)'/.exec(entry);
    const verdict = /\bverdict:\s*'([^']+)'/.exec(entry);
    const pin = /\bpin:\s*'([^']+)'/.exec(entry);
    if (!code || !file || !shape || !door || !verdict) continue;
    rows.push({
      code: code[1],
      file: file[1],
      shape: shape[1],
      door: door[1],
      verdict: verdict[1],
      pin: pin ? pin[1] : undefined,
    });
  }
  return rows;
}

/**
 * [#13233] The second declared list: helpers this scan can SEE but cannot
 * reduce, classified.
 *
 * Read textually and anchored on its own array, for the same reasons
 * `parseDeclaration` is.
 */
export function parseUnresolvedHelpers(source) {
  const start = source.indexOf('export const UNRESOLVED_CODE_HELPERS');
  if (start < 0) {
    throw new Error(`${DECLARATION}: UNRESOLVED_CODE_HELPERS not found — the anchor moved.`);
  }
  const body = maskComments(source).slice(start);
  const end = body.indexOf('\n];');
  if (end < 0) {
    throw new Error(`${DECLARATION}: UNRESOLVED_CODE_HELPERS terminator not found — the anchor moved.`);
  }
  const rows = [];
  for (const entry of body.slice(0, end).split(/\}\s*,/)) {
    const file = /\bfile:\s*'([^']+)'/.exec(entry);
    const helper = /\bhelper:\s*'([^']+)'/.exec(entry);
    const param = /\bparam:\s*'([^']+)'/.exec(entry);
    const shape = /\bshape:\s*'([^']+)'/.exec(entry);
    const door = /\bdoor:\s*'([^']+)'/.exec(entry);
    const verdict = /\bverdict:\s*'([^']+)'/.exec(entry);
    if (!file || !helper || !param || !shape || !door || !verdict) continue;
    rows.push({
      file: file[1],
      helper: helper[1],
      param: param[1],
      shape: shape[1],
      door: door[1],
      verdict: verdict[1],
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Reconciliation
// ---------------------------------------------------------------------------

const key = (s) => `${s.code}@${s.file}#${s.shape}`;

/**
 * [#13233] A helper's identity for the discharge table: WHICH declaration, and
 * which of its parameters carries the code. Not the code itself — that is the
 * one thing an unresolved helper does not have.
 */
const helperKey = (h) => `${h.helper ?? ''}(${h.param ?? h.value})@${h.file}#${h.shape}`;

export function reconcile({
  sites,
  declared,
  registered,
  unresolved,
  declaredHelpers = [],
  // [#16649] The published face, INJECTED rather than derived here, and
  // defaulting to none. `reconcile` is a pure function over data the caller
  // assembled; `main` passes the live enumeration (floor-checked before it gets
  // here) and every `--self-test` case passes the population it means to test,
  // so no case can be read as covering a face it never declared.
  publishedFaces = [],
}) {
  const findings = [];
  const declaredByKey = new Map(declared.map((d) => [key(d), d]));
  const siteKeys = new Set(sites.map(key));

  for (const site of sites) {
    const row = declaredByKey.get(key(site));
    if (row) {
      // [#16449, widened #16649] A site under a PUBLISHED package's src/ is a
      // ledger member, a foreign vocabulary or a runtime-pinned template — no
      // verdict may park it between (see the header's published-face section).
      // `packages/spec/src/` keeps the stricter set: no `pending-registration`
      // allowance there, which is the one difference between the two faces and
      // the reason they are asked separately rather than merged.
      const face = faceFor(site.file, publishedFaces);
      const allowed = face === 'spec' ? SPEC_FACE_VERDICTS : PUBLISHED_FACE_VERDICTS;
      if (face && !allowed.has(row.verdict)) {
        findings.push({
          kind: face === 'spec' ? 'spec-face-unregistered' : 'published-face-unregistered',
          text:
            `${site.file} stamps unregistered code '${site.code}' (${site.shape}) and ${DECLARATION} ` +
            `classifies it '${row.verdict}' — a verdict refused under ` +
            `${face === 'spec' ? SPEC_SOURCE_FACE : "a published package's src/"}.\n` +
            `      That tree ships in the package's dist, and the #16404 ruling makes ERROR_CODE_LEDGER ` +
            `the published face: every code shipped in dist is registered there, door or no door. Register ` +
            `'${site.code}' in ${LEDGER_ZOD} (this row then ratchets out as stale), or — only if it is not an ` +
            `ADR-0112 error code at all — classify it 'foreign-vocabulary' with the evidence.` +
            (face === 'spec'
              ? `\n      ⛔ Under ${SPEC_SOURCE_FACE} there is no 'pending-registration' allowance: the ` +
                `#8846 carve-out the header dates is scoped OUTSIDE this prefix.`
              : ''),
        });
      }
      continue;
    }
    if (site.shape === 'objlittemplate') {
      findings.push({
        kind: 'unclassified-site',
        text:
          `${site.file} stamps its code from a TEMPLATE of the family '${site.code}' and ${DECLARATION} ` +
          `does not classify it.\n` +
          `      This gate cannot evaluate an interpolation, so it cannot tell you whether what the ` +
          `template produces is registered — reported rather than dropped, per the header's bounds.\n` +
          `      Two ways out: stamp a LITERAL code per branch (then the scan checks it like any other, ` +
          `and the door can narrow it), or add a row whose verdict is 'runtime-pinned' naming the ` +
          `\`pin:\` that enumerates the family's codes and parses each against the closed union.`,
      });
      continue;
    }
    // [#16649] The remedy named here has to be a remedy the FACE will accept.
    // Inside the published face the ways out are the ledger row,
    // `foreign-vocabulary` with evidence, or `runtime-pinned` on a template —
    // and outside `packages/spec/src/` also `pending-registration`, on the
    // dated #8846 allowance. Naming `pending-registration` unconditionally, as
    // this text did before the widening, would send a spec-tree author to write
    // the one verdict that reds there.
    const siteFace = faceFor(site.file, publishedFaces);
    findings.push({
      kind: 'unclassified-site',
      text:
        `${site.file} stamps unregistered code '${site.code}' (${site.shape}) and ` +
        `${DECLARATION} does not classify it.\n` +
        (siteFace
          ? `      That file is inside the published face, so the way out is the LEDGER: register ` +
            `'${site.code}' in ${LEDGER_ZOD} under its stamping package (#16404 — every code shipped in ` +
            `dist is registered, door or no door), and the site leaves this scan. Failing that, a row here ` +
            `carrying 'foreign-vocabulary' WITH the evidence that it is not an ADR-0112 code at all` +
            (siteFace === 'published'
              ? `, or 'pending-registration' if it reaches a wire and belongs in #8846's ledger batch.`
              : `. ⛔ Not 'pending-registration' — ${SPEC_SOURCE_FACE} has no allowance for it.`)
          : `      Add a row with a verdict and its evidence. If it reaches a wire, the verdict is ` +
            `'pending-registration' and the code belongs in #8846's ledger batch.`),
    });
  }

  for (const row of declared) {
    if (!siteKeys.has(key(row))) {
      findings.push({
        kind: 'stale-row',
        text:
          `${DECLARATION} declares '${row.code}' at ${row.file} (${row.shape}) but the scan no longer ` +
          `finds it. The producer moved or went away — delete the row.`,
      });
    }
    // [#9223] `runtime-pinned` exists for the one case a source scan cannot
    // decide — an interpolated code. On any other shape it would be a way to
    // declare a literal exempt from the registry check, which is the hole this
    // gate is, so it is refused there. The pin must also still EXIST: an
    // evidence file that has been deleted is the same silent blindness one
    // layer out, and the header's anchor rule already says so.
    if (row.verdict === 'runtime-pinned') {
      if (row.shape !== 'objlittemplate') {
        findings.push({
          kind: 'misused-verdict',
          text:
            `${DECLARATION} declares '${row.code}' at ${row.file} (${row.shape}) as 'runtime-pinned', but ` +
            `that verdict is only for an interpolated \`code:\` this gate cannot evaluate. A ${row.shape} ` +
            `site spells a literal — check it against the registry instead of exempting it.`,
        });
      } else if (!row.pin) {
        findings.push({
          kind: 'missing-pin',
          text:
            `${DECLARATION} declares '${row.code}' at ${row.file} as 'runtime-pinned' without a \`pin:\` ` +
            `naming the test that enumerates the family. The verdict IS the pin — without it the row ` +
            `only says the gate gave up.`,
        });
      } else if (!existsSync(join(ROOT, row.pin))) {
        findings.push({
          kind: 'missing-pin',
          text:
            `${DECLARATION} declares '${row.code}' at ${row.file} as 'runtime-pinned' by '${row.pin}', but ` +
            `that file does not exist. The runtime half is what makes this verdict honest — restore it, ` +
            `point the row at its replacement, or make the site stamp literal codes.`,
        });
      }
    }
    if (row.verdict === 'pending-registration' && registered.has(row.code)) {
      findings.push({
        kind: 'now-registered',
        text:
          `'${row.code}' is registered now — the row in ${DECLARATION} has done its job and must come ` +
          `out. (This is the ratchet: #8846 landing a registration turns its row stale.)`,
      });
    }
  }

  // [#13233] The DISCHARGE half, and the one place this gate lets a declaration
  // answer an `unresolved` instead of the source.
  //
  // ⚠️ Restricted to `reason: 'helper'`, and the restriction is the whole
  // argument. The other two reasons name a remedy the author can carry out —
  // `constant` says resolve it or teach the resolver the spelling, `reassigned`
  // says spell it `const` — so a row there would buy an exemption from work
  // that is possible. A HELPER whose callers pass values this scan cannot
  // reduce has no such remedy: the callers may be in another package
  // (`sendError` has 0 in-file calls), or they may pass a vocabulary this gate
  // has declared out of its own population (`Parser#error`'s 16 kebab
  // diagnostics), or they may pass a genuine runtime value (`http-dispatcher`'s
  // `thrown.code`). Left undischargeable, each of those is a RED with no
  // verdict available — not a row somebody forgot, but a red nobody CAN clear.
  //
  // It is a WIDENING, not a weakening, and the baseline is what says so: on the
  // parent commit these helpers produced no site AND no unresolved, because no
  // shape reached them at all. After it they are seen, recorded with evidence,
  // and reconciled in BOTH directions — a row whose helper stops being
  // unresolved goes stale and REDS, exactly like a site row. ⛔ What it must
  // never become is a place to park a helper nobody looked at: the row carries
  // a door and a verdict on the same closed vocabularies every site row uses.
  const helperRowByKey = new Map(declaredHelpers.map((r) => [helperKey(r), r]));
  const unresolvedHelperKeys = new Set(
    unresolved.filter((u) => u.reason === 'helper').map((u) => helperKey(u)),
  );
  for (const row of declaredHelpers) {
    if (unresolvedHelperKeys.has(helperKey(row))) continue;
    findings.push({
      kind: 'stale-helper-row',
      text:
        `${DECLARATION} declares the code helper '${row.helper}(${row.param})' at ${row.file} ` +
        `(${row.shape}) as unresolvable, but the scan no longer reports it. Either the helper moved or ` +
        `went away, or its call sites now reduce to literals — in which case the codes are ordinary ` +
        `sites and want ordinary rows. Delete this one.`,
    });
  }

  for (const u of unresolved) {
    if (u.reason === 'helper' && helperRowByKey.has(helperKey(u))) continue;
    // [#10918] A reassigned mutable local has a literal in it — the reduction
    // is refused for a reason the author can act on, so the remedy named is the
    // one that applies. Telling them to "teach resolveConstant() the spelling"
    // would point at the resolver when the fix is in their source.
    findings.push({
      kind: 'unresolved-constant',
      text:
        u.reason === 'helper'
          ? `${u.file}: the code helper '${u.helper ?? '?'}(${u.value})' (${u.shape}) is visible to this ` +
            `scan, but none of its in-file call sites passes a value that reduces to a literal, so the ` +
            `codes it stamps are unknown. Reported rather than dropped. This is the one unresolved ` +
            `reason a DECLARATION can answer, because the source may hold no remedy: add a row to ` +
            `UNRESOLVED_CODE_HELPERS in ${DECLARATION} with a door, a verdict and the evidence — or, if ` +
            `the callers can spell literals, make them and let it become ordinary sites.`
          : u.reason === 'vendor-member'
          ? `${u.file}: '${u.value}' (${u.shape}) is handed to APIError as the error RECORD, and this ` +
            `scan cannot read a code out of it. Either its object is not a binding this file imports — ` +
            `so the table it reads is out of reach, and a third-party constant stays out of reach by ` +
            `this gate's declared bounds — or the member is not spelled in ADR-0112 D1's value space, ` +
            `so the member name is not the code. Reported rather than dropped: at this position there ` +
            `is no \`code\` token for any other pattern in either gate to see, so declining quietly is ` +
            `the blindness this shape exists to end. Three ways out: restate the record locally as a ` +
            `\`{ code: 'X', message }\` const (which \`objlit\` then reads — the practice ` +
            `admin-impersonate-endpoint.ts already follows), import the table so the member resolves, ` +
            `or teach importedBindings() the import spelling and add a --self-test case in the same edit.`
          : u.reason === 'reassigned'
          ? `${u.file}: '${u.value}' (${u.shape}) is a \`let\`/\`var\` this file also REASSIGNS, so its ` +
            `initializer is not the set of codes it stamps and reducing it would report a value the ` +
            `program may never send. Reported rather than dropped. Make it a \`const\` (a ternary or a ` +
            `\`||\`/\`??\` chain of literals reduces fine), or stamp the literals at the site.`
          : `${u.file}: the code constant '${u.value}' (${u.shape}) could not be resolved to a literal. ` +
            `Reported rather than dropped — see the header's bounds. Resolve it, or teach ` +
            `resolveConstant() the spelling.`,
    });
  }

  findings.sort((a, b) => a.kind.localeCompare(b.kind) || a.text.localeCompare(b.text));
  return findings;
}

// ---------------------------------------------------------------------------
// The REST door's TYPING (#9098)
// ---------------------------------------------------------------------------

/**
 * [#9098] The vocabulary half of this gate answers "is this code registered".
 * It cannot answer "could an unregistered one be written here tomorrow" — and
 * that second question is what the REST door failed.
 *
 * The history, because it is the whole argument for these three assertions:
 * `packages/rest` exported a `sendError(res, error: any)` whose name collided
 * with `@objectstack/types`' strict `sendError(res, status, code: ErrorCode,
 * message)`. A cross-door parity note cited the strict one's closed parameter
 * as the reason the REST door was safe; route modules used the loose one. The
 * door read as closed for as long as anyone cared to look, and the hole was
 * eventually found by this scan (`FIELD_VISIBILITY_UNRESOLVED`) rather than by
 * the door. #9098 split the two responsibilities by name and typed the
 * author-side one.
 *
 * Typing alone does not stay put — it is three keystrokes from `any`, and the
 * scan above would go on passing because a code that IS registered is invisible
 * to it. So the structure is pinned here:
 *
 *   ① the author-side door exists and narrows `code` to the closed `ErrorCode`;
 *   ② nothing in that file re-exports the name `sendError`, so the collision
 *      that hid the hole cannot be reintroduced;
 *   ③ no author-declared literal is handed to the CLASSIFICATION door — that
 *      parameter is `any` by design (narrowing a caught error's `code` is an
 *      ADR-0112 contract decision, not this gate's), which is exactly why a
 *      decided refusal must not travel through it.
 *
 * ⛔ An anchor this cannot find is a FINDING, never a pass — the same rule the
 * header states for unresolvable constants. A structural gate that silently
 * matches nothing is the failure it exists to prevent, one layer down.
 */
export const REST_DOOR_FILE = 'packages/rest/src/error-response.ts';

/** Author-declared literal handed to the classification door. Flat object literal on purpose. */
const DECIDED_THROUGH_THROWN_RE =
  /\bsendThrownError\s*\(\s*[A-Za-z_$][\w$]*\s*,\s*\{[^{}]*\bcode\s*:\s*'([A-Za-z][A-Za-z0-9_]*)'/g;

export function checkDoorTyping({ doorSource, files }) {
  const findings = [];
  const add = (text) => findings.push({ kind: 'door-typing', text });

  if (doorSource === null || doorSource === undefined) {
    add(`${REST_DOOR_FILE} could not be read — this gate's door-typing anchor moved. ` +
        `Point REST_DOOR_FILE at the file that now owns the REST error doors.`);
    return findings;
  }
  const stripped = maskComments(doorSource);

  // ① the author-side door narrows to the closed vocabulary
  const decl = /export\s+function\s+sendDeclaredFault\s*\(([\s\S]*?)\)\s*:\s*void/.exec(stripped);
  if (!decl) {
    add(`${REST_DOOR_FILE}: no \`export function sendDeclaredFault(...): void\` found. ` +
        `That is the REST door's typed author-side responder (#9098); without it a decided ` +
        `refusal has no narrowed door and an unregistered code reaches the wire silently.`);
  } else if (!/\bcode\s*:\s*ErrorCode\b/.test(decl[1])) {
    add(`${REST_DOOR_FILE}: \`sendDeclaredFault\` no longer types its \`code\` as \`ErrorCode\`. ` +
        `The closed ADR-0112 union is the only thing making an unregistered code a BUILD failure ` +
        `at this door — widening it re-opens #9098 while every test here stays green.`);
  }

  // ② the collision that hid the hole cannot come back
  if (/export\s+(?:function|const)\s+sendError\b/.test(stripped)) {
    add(`${REST_DOOR_FILE} exports \`sendError\` again. That name belongs to the SHARED strict ` +
        `writer in \`@objectstack/types\`; a second one here is the #9098 collision, which is how ` +
        `the door's own looseness came to be documented as strictness. Name the local doors ` +
        `\`sendThrownError\` (caught values) and \`sendDeclaredFault\` (decided refusals).`);
  }

  // ③ decided refusals do not travel through the `any` door
  for (const { rel, source } of files) {
    if (!rel.startsWith('packages/rest/')) continue;
    const s = maskComments(source);
    DECIDED_THROUGH_THROWN_RE.lastIndex = 0;
    for (const m of s.matchAll(DECIDED_THROUGH_THROWN_RE)) {
      add(`${rel}: hands the author-declared code '${m[1]}' to \`sendThrownError\`, whose \`error\` ` +
          `parameter is \`any\` by design (it takes CAUGHT values). A refusal this repo decides must ` +
          `go through \`sendDeclaredFault\`, which narrows \`code\` to the closed union. Same wire ` +
          `answer, checked at compile time.`);
    }
  }

  findings.sort((a, b) => a.text.localeCompare(b.text));
  return findings;
}

// ---------------------------------------------------------------------------
// Self-test
// ---------------------------------------------------------------------------

// Set by `selfTest()` only after its verdict is printed, and read at the
// dispatch: a `return` that leaves the function above that line prints nothing
// and still exits 0 — a self-test that never finished, reported as one that
// passed (#13798). The self-test's own exit code stays load-bearing, so the
// handshake is a flag rather than a returned sentinel.
let selfTestReachedVerdict = false;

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
  battery('[#14626] THE NESTED TEMPLATE, across all FOUR shared textual primitives.');

  const fail = [];
  let cases = 0;
  const ok = (cond, what) => { registerCase(); cases += 1; if (!cond) fail.push(what); };

  // Each published SHAPE matches what it claims to.
  const samples = {
    assign: `const err = new Error('x'); err.code = 'FLOW_FAILED'; throw err;`,
    classfield: `class E extends Error { readonly code = 'ERR_X' as const; }`,
    classconst: `const ERR_CONST = 'RESOLVED_ONE';\nclass E { readonly code = ERR_CONST; }`,
    objlit: `throw Object.assign(new Error('x'), { code: 'OBJ_LIT_ONE' });`,
    // [#9223] the two shapes that used to match nothing at all.
    objlitconst: `const OBJ_CONST = 'OBJ_CONST_ONE';\nthrow Object.assign(new Error('x'), { code: OBJ_CONST });`,
    objlittemplate: 'send(res, { code: `TEMPLATE_${action.toUpperCase()}_FAILED`, status: 500 });',
    // [#9460] the two shapes in the ASSIGN position that used to match nothing.
    assignconst: `const ASSIGN_CONST = 'ASSIGN_CONST_ONE';\nconst err = new Error('x'); err.code = ASSIGN_CONST;`,
    codehelper:
      `function fail(code: string, msg: string): Error {\n` +
      `  const e = new Error(msg);\n  (e as any).code = code;\n  return e;\n}\n` +
      `throw fail('HELPER_ONE', 'x');`,
    // [#13233] the same helper, one stamp position over.
    objlithelper:
      `function diag(code: string, msg: string) {\n` +
      `  return { severity: 'error', code, message: msg };\n}\n` +
      `report(diag('OBJ_HELPER_ONE', 'x'));`,
    // [#13790] the inline literal expression, written at the stamp.
    objlitexpr: `send(res, { code: down ? 'INLINE_ONE' : 'INLINE_TWO', status: 503 });`,
    // [#15723] the APIError argument position — a vendor code table member,
    // with no `code` token anywhere near the value.
    apierrorarg:
      `import { APIError, BASE_ERROR_CODES } from '@better-auth/core/error';\n` +
      `throw APIError.from('UNPROCESSABLE_ENTITY', BASE_ERROR_CODES.VENDOR_MEMBER_ONE);`,
  };
  // [#13233] Every PUBLISHED shape carries a sample, checked rather than
  // assumed. The per-shape loop below iterates `samples`, not `SHAPES`, so a
  // shape added without one is simply never pinned — and the run still prints a
  // confident "N shapes OK" with N one too small. That is this file's own
  // recurring defect (a published list whose price is that an unrecognised
  // member reports nothing, SILENTLY) turned on the pin harness itself, and it
  // was live: `objlithelper` landed unpinned and the count read 8 of 9.
  ok(
    SHAPES.every((s) => s.name in samples),
    `SHAPES publishes ${SHAPES.map((s) => s.name).filter((n) => !(n in samples)).join(', ')} with no ` +
      '--self-test sample, so nothing pins it. Add one in the same edit that adds the shape.',
  );
  const registered = new Set(['ALREADY_REGISTERED']);
  for (const [name, source] of Object.entries(samples)) {
    const { sites } = deriveSites({
      registered,
      files: [{ rel: 'packages/x/src/a.ts', source }],
      readFile: () => '',
    });
    ok(sites.some((s) => s.shape === name), `SHAPE '${name}' matched nothing in its own sample`);
  }

  // A resolved constant reports its VALUE, not the constant's name.
  {
    const { sites } = deriveSites({
      registered,
      files: [{ rel: 'packages/x/src/a.ts', source: samples.classconst }],
      readFile: () => '',
    });
    ok(
      sites.some((s) => s.code === 'RESOLVED_ONE'),
      'classconst resolved to the constant name instead of its value',
    );
  }

  // The in-file declaration WINS over an import of the same name — the
  // two-drivers-one-constant-name case that a repo-wide lookup gets wrong.
  {
    const source = `import { MULTI_TENANT_UNSUPPORTED_CODE } from './other.js';\nexport const MULTI_TENANT_UNSUPPORTED_CODE = 'MEMORY_ONE';\nclass G { readonly code = MULTI_TENANT_UNSUPPORTED_CODE; }`;
    const { sites } = deriveSites({
      registered,
      files: [{ rel: 'packages/x/src/a.ts', source }],
      readFile: () => `export const MULTI_TENANT_UNSUPPORTED_CODE = 'MONGO_ONE';`,
    });
    ok(sites.some((s) => s.code === 'MEMORY_ONE'), 'in-file constant did not win over the imported one');
    ok(!sites.some((s) => s.code === 'MONGO_ONE'), 'resolved through the import when a local declaration existed');
  }

  // An unresolvable constant is REPORTED, never silently dropped.
  {
    const { sites, unresolved } = deriveSites({
      registered,
      files: [{ rel: 'packages/x/src/a.ts', source: `class E { readonly code = SOME_UNKNOWN_CONST; }` }],
      readFile: () => '',
    });
    ok(unresolved.length === 1, 'an unresolvable code constant produced no finding');
    ok(sites.length === 0, 'an unresolvable constant leaked into the site list');
  }

  // A registered code produces no finding; comments never do.
  {
    const { sites } = deriveSites({
      registered: new Set(['ALREADY_REGISTERED']),
      files: [
        { rel: 'packages/x/src/a.ts', source: `err.code = 'ALREADY_REGISTERED';` },
        { rel: 'packages/x/src/b.ts', source: `// err.code = 'IN_A_COMMENT';\n/* code: 'BLOCK_COMMENT' */` },
      ],
      readFile: () => '',
    });
    ok(sites.length === 0, `registered/commented codes produced findings: ${JSON.stringify(sites)}`);
  }

  // Lowercase belongs to check:error-code-casing, not here.
  {
    const { sites } = deriveSites({
      registered,
      files: [{ rel: 'packages/x/src/a.ts', source: `err.code = 'lowercase_thing';` }],
      readFile: () => '',
    });
    ok(sites.length === 0, 'a lowercase literal was claimed by this gate');
  }

  // [#9223] The two new shapes, in both directions. Each is pinned on the
  // property that was missing: a constant in an object literal RESOLVES (it
  // used to match nothing), and an interpolated code becomes a reportable
  // site (it used to match nothing either).
  {
    const one = (source, extra = {}) =>
      deriveSites({ registered, files: [{ rel: 'packages/x/src/a.ts', source }], readFile: () => '', ...extra });

    // A constant in an object literal reports its VALUE, like `classconst`.
    const resolved = one(samples.objlitconst);
    ok(
      resolved.sites.some((s) => s.code === 'OBJ_CONST_ONE' && s.shape === 'objlitconst'),
      'objlitconst reported the constant name instead of its value',
    );
    ok(
      !resolved.sites.some((s) => s.code === 'OBJ_CONST'),
      'objlitconst leaked the constant NAME into the site list',
    );

    // …and an unresolvable one is reported, not dropped — the bound that did
    // not hold for object literals before this shape existed.
    const blind = one(`throw Object.assign(new Error('x'), { code: SOME_UNKNOWN_CONST });`);
    ok(blind.unresolved.length === 1, 'an unresolvable constant in an object literal produced no finding');
    ok(blind.sites.length === 0, 'an unresolvable objlit constant leaked into the site list');

    // The same constant stamped many times in one file is ONE thing to fix.
    const repeated = one(
      `f({ code: UNKNOWN_ONE });\ng({ code: UNKNOWN_ONE });\nh({ code: UNKNOWN_ONE });`,
    );
    ok(repeated.unresolved.length === 1, `repeated unresolvable constants were not deduped: ${repeated.unresolved.length}`);

    // A template becomes a site under its FAMILY identity.
    const tpl = one(samples.objlittemplate);
    ok(
      tpl.sites.some((s) => s.code === 'TEMPLATE_*_FAILED' && s.shape === 'objlittemplate'),
      `a template code did not report its family: ${JSON.stringify(tpl.sites)}`,
    );
    ok(templateFamily('APPROVAL_${a.b()}_FAILED') === 'APPROVAL_*_FAILED', 'templateFamily did not collapse the interpolation');

    // Three spellings of one family in one file are ONE finding — which is the
    // grain a runtime pin covers.
    const family = one(
      'a({ code: `AP_${x.toUpperCase()}_FAILED` });\n' +
      "b({ code: `AP_${y.toUpperCase().replace('-', '_')}_FAILED` });",
    );
    ok(
      family.sites.filter((s) => s.shape === 'objlittemplate').length === 1,
      `one template family produced ${family.sites.length} sites instead of one`,
    );

    // A template with NO interpolation is a literal wearing backticks.
    const plain = one('a({ code: `PLAIN_BACKTICK_ONE` });');
    ok(plain.sites.some((s) => s.code === 'PLAIN_BACKTICK_ONE'), 'a non-interpolated template was not read as a literal');
    ok(
      one('a({ code: `ALREADY_REGISTERED` });').sites.length === 0,
      'a registered code in backticks was still reported',
    );

    // [#9460] A lowercase TEMPLATE family is now claimed here, and that flip is
    // the point: `check:error-code-casing` has no pattern for a backtick, so
    // leaving it "to that gate" left it to nobody.
    ok(
      one('a({ code: `lower_${x}_thing` });').sites.some((s) => s.code === 'lower_*_thing'),
      'a lowercase template family was still delegated to a gate that cannot see a backtick',
    );
    // `objlitconst` reads SCREAMING constant NAMES only, so a lowercase-named
    // one is not this shape at all — unchanged by #9460, and stated so the
    // bound is not mistaken for the casing rule above.
    ok(
      one(`const lc = 'lower_thing';\na({ code: lc });`).sites.length === 0,
      'a lowercase-NAMED constant was read as an objlitconst',
    );
  }

  // [#9460] The lowercase ownership rule, in BOTH directions — the whole point
  // of the widening, so a regression must fail here rather than go quiet.
  {
    const one = (source) =>
      deriveSites({ registered, files: [{ rel: 'packages/x/src/a.ts', source }], readFile: () => '' });

    // Delegated: `check:error-code-casing` reads these exact characters and
    // carries the D6/D6b/D6c discrimination this gate does not have.
    ok(one(`err.code = 'lowercase_thing';`).sites.length === 0, 'a quoted lowercase assign was claimed by this gate');
    ok(one(`f({ code: 'lowercase_thing' });`).sites.length === 0, 'a quoted lowercase objlit was claimed by this gate');
    ok(one(`ctx.addIssue({ code: 'custom' });`).sites.length === 0, "Zod's own `custom` was called an ObjectStack code");

    // Owned here: no quoted literal sits at the stamp site, so that gate is
    // structurally blind and dropping it reported the code to NOBODY.
    ok(
      one(`const LC = 'lower_const';\nclass E { readonly code = LC; }`).sites.some((s) => s.code === 'lower_const'),
      'a lowercase value reached through a constant was delegated to a gate that cannot see it',
    );
    ok(
      one(`class E extends Error { readonly code = 'lower_field'; }`).sites.some((s) => s.code === 'lower_field'),
      'a lowercase classfield was delegated — that gate has no pattern for `readonly code =`',
    );

    // The card's own producer, reduced to its shape: the stamp knows the token
    // `code` and not the value; the call site knows the value and never writes
    // the token. Both gates read it and both reported nothing.
    const posture =
      `function postureError(code: string, message: string): Error {\n` +
      `  const err = new Error(message);\n  (err as any).code = code;\n  return err;\n}\n` +
      `throw postureError('owd_widening_forbidden', 'x');`;
    ok(
      one(posture).sites.some((s) => s.code === 'owd_widening_forbidden' && s.shape === 'codehelper'),
      'the code-carrying-helper producer this widening exists for was not reported',
    );
  }

  // [#9460] The helper resolver's own machinery.
  {
    const one = (source) =>
      deriveSites({ registered, files: [{ rel: 'packages/x/src/a.ts', source }], readFile: () => '' });

    // The parameter INDEX is derived, never assumed to be zero: two live
    // helpers put `code` second, and a first-argument rule reads a number and
    // an English sentence as error codes.
    const second =
      `function makeError(status: number, code: string, message: string): Error {\n` +
      `  const err = new Error(message);\n  err.code = code;\n  return err;\n}\n` +
      `throw makeError(422, 'SECOND_ARG_ONE', 'x');`;
    const secondSites = one(second);
    ok(secondSites.sites.some((s) => s.code === 'SECOND_ARG_ONE'), 'the helper read the wrong argument index');
    ok(!secondSites.sites.some((s) => s.code === '422'), 'the helper read argument zero regardless of the parameter');

    // A CONSTRUCTOR is a helper too, and its call sites are `new Class(...)`.
    const ctor =
      `class Refusal extends Error {\n  readonly code: string;\n` +
      `  constructor(code: string, message: string) {\n    super(message);\n    this.code = code;\n  }\n}\n` +
      `throw new Refusal('CTOR_ONE', 'x');`;
    ok(one(ctor).sites.some((s) => s.code === 'CTOR_ONE'), 'a code-carrying constructor was not resolved');

    // …and it must name the ENCLOSING class, not the file's first one.
    const twoClasses = `class Unrelated { constructor(x: string) {} }\n${ctor}`;
    ok(one(twoClasses).sites.some((s) => s.code === 'CTOR_ONE'), 'the constructor resolved against the wrong class');

    // An argument that is a CONSTANT resolves through the same machinery the
    // indirect shapes use — the MCP bridge throws `exposureError(msg, CONST, 404)`.
    const viaConst =
      `const BRIDGE_CODE = 'VIA_CONST_ONE';\n` +
      `function boom(message: string, code: string): Error {\n` +
      `  const e = new Error(message);\n  e.code = code;\n  return e;\n}\n` +
      `throw boom('x', BRIDGE_CODE);`;
    ok(one(viaConst).sites.some((s) => s.code === 'VIA_CONST_ONE'), 'a constant argument to a helper did not resolve');

    // A helper this scan CAN see but whose callers all pass runtime values is
    // REPORTED, never dropped — the bound the header states.
    const opaque =
      `function boom(code: string, message: string): Error {\n` +
      `  const e = new Error(message);\n  e.code = code;\n  return e;\n}\n` +
      `throw boom(pickCode(), 'x');`;
    ok(one(opaque).unresolved.length === 1, 'a helper with no resolvable argument produced no finding');

    // An identifier that is NOT a parameter is not this shape — it is either
    // `assignconst`'s (a module constant) or a runtime value, and calling it a
    // helper would invent a call site that does not exist.
    ok(
      one(`for (const rec of rows) { slot.code = rec; }`).sites.length === 0,
      'a plain domain field named `code` was read as a code stamp',
    );
    ok(
      one(`for (const rec of rows) { slot.code = rec; }`).unresolved.length === 0,
      'a plain domain field named `code` was reported as an unresolvable code',
    );

    // The declaration's own header is not a call to itself.
    ok(
      one(`function boom(code: string): Error { const e = new Error('x'); e.code = code; return e; }`)
        .sites.length === 0,
      'the helper declaration was read as its own call site',
    );

    // The argument splitter keeps nested commas out of the count.
    ok(
      splitTopLevel(`a, f(b, c), \`t${'${x}'}\`, d`).length === 4,
      'splitTopLevel counted a nested or templated comma as a separator',
    );
    // ------------------------------------------------------------------
    // [#14626] THE NESTED TEMPLATE, across all FOUR shared textual primitives.
    //
    // ⚠️ Every case is PAIRED with a POSITIVE CONTROL run through
    // `legacySeekQuote` — the pre-fix skip, verbatim, kept here in test scope.
    // "The fixture passes" and "the fixture could never have failed" are the
    // same green, and the control is the half that separates them: it asserts
    // the SAME fixture through the OLD algorithm gives the WRONG answer. A
    // fixture that both algorithms answer correctly is measuring nothing.
    // ------------------------------------------------------------------
    {
      // The card's shape. The outer template's interpolation contains an INNER
      // template, so a seek-to-matching-backtick leaves the outer literal at
      // the first inner backtick and reads the rest of the input inside out.
      const NESTED =
        "const msg = `Unknown key${n > 1 ? 's' : ''} " +
        "${keys.map((k) => `\\`${k}\\``).join(', ')} — the clone body is { name, label }`;\n";

      /** The pre-fix skip, verbatim: seek the next occurrence of the same quote. */
      const legacySeekQuote = (src, at) => {
        const quote = src[at];
        let i = at + 1;
        while (i < src.length && src[i] !== quote) i += src[i] === '\\' ? 2 : 1;
        return i;
      };
      // The four primitives as they were, differing from the shipped ones in
      // exactly the skip. Anything else here would make the control a straw man.
      const legacyScanTopLevel = (src) => {
        const hits = [];
        let depth = 0;
        for (let i = 0; i < src.length; i += 1) {
          const c = src[i];
          if (c === '(' || c === '[' || c === '{') { depth += 1; continue; }
          if (c === ')' || c === ']' || c === '}') { depth -= 1; continue; }
          if (c === "'" || c === '"' || c === '`') { i = legacySeekQuote(src, i); continue; }
          if (depth === 0 && c === ';') hits.push(i);
        }
        return hits;
      };
      const legacyEnclosingOpeners = (src, indices) => {
        const want = new Set(indices);
        const out = new Map();
        const stack = [];
        for (let i = 0; i < src.length; i += 1) {
          if (want.has(i)) out.set(i, stack.length ? stack[stack.length - 1] : null);
          const c = src[i];
          if (c === '(' || c === '[' || c === '{') stack.push({ ch: c, at: i });
          else if (c === ')' || c === ']' || c === '}') stack.pop();
          else if (c === "'" || c === '"' || c === '`') i = legacySeekQuote(src, i);
        }
        return out;
      };
      const legacySliceBalanced = (src, open) => {
        let depth = 0;
        for (let i = open; i < src.length; i += 1) {
          const c = src[i];
          if (c === '(' || c === '[' || c === '{') depth += 1;
          else if (c === ')' || c === ']' || c === '}') { depth -= 1; if (depth === 0) return src.slice(open + 1, i); }
          else if (c === "'" || c === '"' || c === '`') i = legacySeekQuote(src, i);
        }
        return null;
      };
      const legacySplitTopLevel = (args) => {
        const out = [];
        let depth = 0;
        let start = 0;
        for (let i = 0; i < args.length; i += 1) {
          const c = args[i];
          if (c === '(' || c === '[' || c === '{' || c === '<') depth += 1;
          else if (c === ')' || c === ']' || c === '}' || c === '>') depth -= 1;
          else if (c === "'" || c === '"' || c === '`') i = legacySeekQuote(args, i);
          else if (c === ',' && depth === 0) { out.push(args.slice(start, i)); start = i + 1; }
        }
        out.push(args.slice(start));
        return out;
      };

      // ① scanTopLevel — the walk must come back OUT of the template and see
      //   both top-level `;`. The legacy walk sees NEITHER: it re-enters an
      //   unterminated literal and runs to the end of the input.
      {
        const src = NESTED + 'const done = 1;\n';
        const semis = [];
        scanTopLevel(src, (c, i) => { if (c === ';') semis.push(i); });
        ok(
          semis.length === 2,
          `scanTopLevel saw ${semis.length} top-level \`;\` past a nested template, not 2 — the walk did not ` +
            'come back out of the template, so every top-level token after one is invisible to `splitTernary`, ' +
            '`splitChain` and `propertyValueText`',
        );
        ok(
          legacyScanTopLevel(src).length === 0,
          '⭐ POSITIVE CONTROL: the pre-fix seek-to-matching-quote walk now answers the nested-template ' +
            'fixture CORRECTLY, so this fixture no longer exercises the defect #14626 fixed. Rewrite the ' +
            'fixture; do not delete the control.',
        );
      }

      // ② enclosingOpeners — the position after the template must be PLACED,
      //   and the two answers that used to arrive as one `undefined` must be
      //   distinguishable. This is the primitive the card was filed against.
      {
        const src = NESTED + "const body = { code: down ? 'NT_ONE' : 'NT_TWO' };\n";
        const at = src.indexOf('code:', NESTED.length);
        const tag = enclosingOpeners(src, [at]).get(at);
        ok(
          tag.kind === 'bracket' && tag.ch === '{',
          `enclosingOpeners answered ${JSON.stringify(tag)} for a \`code:\` after a nested template instead ` +
            'of the object-literal `{` that encloses it. That is the defect itself: every shape guarded by ' +
            'this primitive (`objlithelper`, `objlitexpr`) silently declines the position',
        );
        ok(
          legacyEnclosingOpeners(src, [at]).get(at) === undefined,
          '⭐ POSITIVE CONTROL: the pre-fix scan now places this position too, so the fixture is no longer ' +
            'the shape that desynchronised it.',
        );
        // The two `undefined`s, told apart — and told apart by EVIDENCE.
        const inAString = "const s = 'a { code: X } b';\nconst t = 1;\n";
        const inAt = inAString.indexOf('code:');
        ok(
          enclosingOpeners(inAString, [inAt]).get(inAt).kind === 'inside-string',
          'a `code:` written INSIDE a string literal is no longer reported as `inside-string`. That answer ' +
            'is CORRECT — a brace inside a string opens nothing — and collapsing it back into the ' +
            'desynchronised answer is what made this class invisible for as long as `objlithelper` existed',
        );
        const unterminated = "const s = `open\nconst body = { code: 'X' };\n";
        const unAt = unterminated.indexOf('code:');
        ok(
          enclosingOpeners(unterminated, [unAt]).get(unAt).kind === 'desync',
          'a position the scan could not place because a literal ran to EOF is no longer reported as ' +
            '`desync`. The whole point of #14626 is that "genuinely in a string" and "the scanner lost its ' +
            'place" stop arriving as the same answer',
        );
      }

      // ③ sliceBalanced — the argument slice must survive a nested template in
      //   an argument, or `enclosingDeclaration` and `helperCodesFor` read a
      //   truncated parameter/argument list.
      const nestedArgs = "`a${xs.map((k) => `\\`${k}\\``).join(', ')}b`, 'TAIL'";
      {
        const call = `f(${nestedArgs})`;
        ok(
          sliceBalanced(call, 1) === nestedArgs,
          `sliceBalanced returned ${JSON.stringify(sliceBalanced(call, 1))} for an argument list containing ` +
            'a nested template — a truncated slice is what `parseParamNames` and `helperCodesFor` then read',
        );
        ok(
          legacySliceBalanced(call, 1) !== nestedArgs,
          '⭐ POSITIVE CONTROL: the pre-fix slice now returns the whole argument list, so this fixture no ' +
            'longer carries the defect.',
        );
      }

      // ④ splitTopLevel — the primitive whose DOCBLOCK claimed the property it
      //   lacked ("a nested call, generic or template keeps its own"). The
      //   comma after the template is a separator; the ones inside it are not.
      {
        ok(
          splitTopLevel(nestedArgs).length === 2,
          `splitTopLevel cut a nested-template argument list into ${splitTopLevel(nestedArgs).length} parts, ` +
            'not 2. Its docblock asserts template-awareness; this is the assertion that makes the sentence ' +
            'true rather than aspirational',
        );
        ok(
          legacySplitTopLevel(nestedArgs).length !== 2,
          '⭐ POSITIVE CONTROL: the pre-fix splitter now answers 2 as well, so the fixture no longer ' +
            'separates the two algorithms.',
        );
      }

      // ⑤ The skipper itself, at the two places a template-unaware walk breaks:
      //   an interpolation carrying its own braces, and one carrying its own
      //   quotes. Both are CODE, not string bytes.
      ok(
        skipStringLiteral('x = `${ {a: 1}.a }` + 1', 4).end === 18,
        'skipStringLiteral mis-placed the close of a template whose interpolation carries an object literal ' +
          '— the `}` of `{a: 1}` is not the end of the interpolation',
      );
      ok(
        skipStringLiteral("x = `${ f('`') }` + 1", 4).closed === true,
        'skipStringLiteral lost a template whose interpolation carries a STRING containing a backtick — ' +
          'inside `${ … }` the bytes are code, and a quote there opens a new literal',
      );

      // ⑥ The scan REPORT — the same distinction for the three primitives whose
      //   return value has no room for a per-position tag.
      {
        const healthy = scanReport();
        sliceBalanced(`f(${nestedArgs})`, 1, healthy);
        ok(!healthy.desynchronised, 'sliceBalanced reported a desync on a well-formed argument list');
        const lost = scanReport();
        sliceBalanced('f(`never closed', 1, lost);
        ok(
          lost.desynchronised && lost.unterminatedAt === 2,
          'sliceBalanced no longer reports the unterminated literal that made its `null` ambiguous — ' +
            '"the brackets never balanced" and "I lost my place" are the two answers this report exists to ' +
            'separate',
        );
        const split = scanReport();
        splitTopLevel('`never closed', split);
        ok(split.desynchronised, 'splitTopLevel no longer reports running off the end with a literal open');
        const walked = scanReport();
        scanTopLevel('`never closed', () => {}, walked);
        ok(walked.desynchronised, 'scanTopLevel no longer reports running off the end with a literal open');
      }
    }

    ok(parseParamNames('readonly a: Map<string, number> = x, b?: string').join(',') === 'a,b', 'parseParamNames mis-read a parameter list');

    // [#13227] The MODIFIER RUN, pinned at every length TypeScript admits and
    // in the order it admits them. `private readonly code: string` parsed as a
    // parameter named `readonly` because the strip was anchored-plus-`g`,
    // which takes exactly ONE modifier off. The run is up to three long
    // (accessibility → `override` → `readonly`), measured against the repo's
    // own TypeScript rather than assumed from the card's two-modifier example.
    for (const [params, expected, note] of [
      ['code: string, msg: string', 'code,msg', 'no modifier'],
      ['readonly code: string', 'code', 'one modifier'],
      ['private code: string', 'code', 'one modifier, accessibility'],
      ['private readonly code: string, private readonly msg: string', 'code,msg', 'two modifiers, both parameters'],
      ['public readonly code: string, msg: string', 'code,msg', 'two modifiers, mixed list'],
      ['protected readonly code: string', 'code', 'two modifiers, protected'],
      ['override readonly code: string', 'code', 'two modifiers, no accessibility'],
      ['private override readonly code: string', 'code', 'THREE modifiers — the maximum'],
      ['public override readonly code: string, msg: string', 'code,msg', 'three modifiers, mixed list'],
      ['private readonly code: Map<string, number> = x, b?: string', 'code,b', 'modifier run plus a generic default'],
      ['...rest: string[]', 'rest', 'rest parameter, unchanged by the run'],
    ]) {
      ok(
        parseParamNames(params).join(',') === expected,
        `parseParamNames mis-read a parameter list (${note}): ${JSON.stringify(params)} → ` +
          `${JSON.stringify(parseParamNames(params))}, expected ${JSON.stringify(expected.split(','))}`,
      );
    }

    // ⛔ The NEGATIVE half — the strip must not become a match-everything.
    // None of these words is reserved, so each is a legal parameter name, and
    // `override` is one THREE TIMES in this repo's own `packages/**` source
    // (`observability-service-plugin.ts`, `cache-service-plugin.ts`,
    // `storage-service-plugin.ts`). A run that ate them would rename a real
    // parameter and hand `helperCodesFor` a wrong INDEX — a finding that reads
    // as ordinary while naming a value from another argument position.
    for (const [params, expected, note] of [
      ['ctx: PluginContext, override?: ErrorReporter', 'ctx,override', 'a parameter named `override`'],
      ['override: MetricsRegistry | undefined', 'override', '`override` alone'],
      ['readonly: string, message: string', 'readonly,message', 'a parameter named `readonly`'],
      ['public: number', 'public', 'a parameter named `public`'],
      ['readonly : string', 'readonly', '`readonly` spaced off its own colon — no name follows the run'],
      ['private: string, readonly: string', 'private,readonly', 'two modifier-WORDS used as names'],
    ]) {
      ok(
        parseParamNames(params).join(',') === expected,
        `parseParamNames ate a real parameter name (${note}): ${JSON.stringify(params)} → ` +
          `${JSON.stringify(parseParamNames(params))}, expected ${JSON.stringify(expected.split(','))}`,
      );
    }

    // [#13227] End to end through the real `deriveSites`, because the parse is
    // only interesting for what it costs downstream: the whole helper was
    // DROPPED — no site AND no unresolved — which is the silent-drop class this
    // gate exists to refuse. Paired with the single-modifier POSITIVE CONTROL,
    // so the zero on `main` was a reading rather than a dead harness.
    {
      const helper = (params, arg) =>
        `class E {\n  constructor(${params}) {\n    (this as any).code = code;\n  }\n}\n` +
        `throw new E('${arg}', 'x');\n`;
      const derive = (source) =>
        deriveSites({ registered: new Set(['ALREADY_REGISTERED']), files: [{ rel: 'packages/x/src/a.ts', source }], readFile: () => '' });
      for (const [params, probe, note] of [
        ['readonly code: string, readonly message: string', 'ONE_MODIFIER_HELPER', 'the single-modifier positive control'],
        ['private readonly code: string, readonly message: string', 'PARAM_PROPERTY_HELPER', 'the two-modifier parameter property'],
      ]) {
        const { sites, unresolved } = derive(helper(params, probe));
        ok(
          sites.some((s) => s.shape === 'codehelper' && s.code === probe),
          `a constructor code helper was dropped — ${note} derived ${sites.length} site(s) and ` +
            `${unresolved.length} unresolved, neither naming ${probe}`,
        );
      }
    }
  }

  // [#9568] The value-level reduction: a constant holding a TERNARY or a
  // `||`/`??` chain of literals. Every assertion here is pinned on the property
  // that was missing, and the block as a whole is what fails if the reduction
  // is reverted — the widening's own regression test.
  {
    const one = (source) =>
      deriveSites({ registered, files: [{ rel: 'packages/x/src/a.ts', source }], readFile: () => '' });
    const codesOf = (r) => r.sites.map((s) => s.code).sort().join(',');

    // The card's live producer, reduced to its shape: two 403 codes reaching
    // the stamp through ONE lower-case local, which is neither a helper
    // parameter nor a module constant, so before this widening the site
    // contributed nothing at all.
    const specimen =
      `const code = intent === 'runtime-only' ? 'NOT_CREATABLE_ONE' : 'NOT_OVERRIDABLE_ONE';\n` +
      `const err: any = new Error(\`[\${code}] x\`);\nerr.code = code;\nerr.status = 403;\nthrow err;`;
    const reduced = one(specimen);
    ok(
      codesOf(reduced) === 'NOT_CREATABLE_ONE,NOT_OVERRIDABLE_ONE',
      `a local ternary of literals did not reduce to BOTH branches: ${JSON.stringify(reduced.sites)}`,
    );
    ok(
      reduced.sites.every((s) => s.shape === 'assignconst'),
      'a reduced local reported under a shape other than the assign position it is stamped in',
    );

    // The same reduction in the other constant-resolving positions — it lives
    // in `resolveConstant`, so every shape that routes through it gets it.
    ok(
      codesOf(one(`const PAIR = flag ? 'OBJ_TERNARY_A' : 'OBJ_TERNARY_B';\nthrow Object.assign(new Error('x'), { code: PAIR });`))
        === 'OBJ_TERNARY_A,OBJ_TERNARY_B',
      'objlitconst did not reduce a ternary constant to both branches',
    );
    ok(
      codesOf(one(`const CHAIN = A ?? 'CHAIN_A';\nclass E { readonly code = CHAIN; }`)) === '',
      'a chain with a runtime operand was harvested for its literal half',
    );
    ok(
      codesOf(one(`const CHAIN = 'CHAIN_A' || 'CHAIN_B';\nerr.code = CHAIN;`)) === 'CHAIN_A,CHAIN_B',
      'a `||` chain of literals did not reduce to its operands',
    );
    ok(
      codesOf(one(`const N = a ? 'NEST_A' : b ? 'NEST_B' : 'NEST_C';\nerr.code = N;`)) === 'NEST_A,NEST_B,NEST_C',
      'a nested ternary lost a branch',
    );
    ok(
      codesOf(one(`const A_CODE = 'VIA_A';\nconst B_CODE = 'VIA_B';\nconst PICK = f ? A_CODE : B_CODE;\nerr.code = PICK;`))
        === 'VIA_A,VIA_B',
      'a ternary of two named constants did not resolve through the identifier limb',
    );

    // A ternary handed straight to a code-carrying helper is the same class.
    ok(
      codesOf(one(
        `function boom(code: string, message: string): Error {\n` +
        `  const e = new Error(message);\n  e.code = code;\n  return e;\n}\n` +
        `throw boom(flag ? 'ARG_TERNARY_A' : 'ARG_TERNARY_B', 'x');`,
      )) === 'ARG_TERNARY_A,ARG_TERNARY_B',
      'a ternary argument to a helper did not reduce',
    );

    // ALL-OR-NOTHING, in both directions. `packages/client` builds its code as
    // `asSemanticCode(a) ?? asSemanticCode(b)` — no literal anywhere — and a
    // genuinely runtime local is the bound #9460 stated. Neither may become a
    // site, and neither may become an `unresolved` finding either: turning
    // every runtime-valued local named `code` into a red gate is the silencing
    // pressure this family keeps re-learning.
    for (const [what, source] of [
      ['a chain of calls', `const errorCode = asSemanticCode(a) ?? asSemanticCode(b);\nerror.code = errorCode;`],
      ['a runtime local', `const code = readFrom(x);\nerr.code = code;`],
      ['a ternary of runtime values', `const code = flag ? readA() : readB();\nerr.code = code;`],
    ]) {
      const r = one(source);
      ok(r.sites.length === 0, `${what} produced a site out of values no scan can see: ${JSON.stringify(r.sites)}`);
      ok(r.unresolved.length === 0, `${what} was reported as an unresolvable code constant`);
    }

    // Two declarations of one name that reduce differently: REPORTED, never
    // first-wins. A file-wide textual lookup has no scopes, so picking the
    // first is the same guess the two-drivers hazard rules out repo-wide.
    const twice = one(`const DUP = a ? 'DUP_A' : 'DUP_B';\nfunction g() { const DUP = 'DUP_C'; }\nerr.code = DUP;`);
    ok(twice.sites.length === 0, `two declarations of one constant were resolved to one of them: ${JSON.stringify(twice.sites)}`);
    ok(twice.unresolved.length === 1, 'an ambiguous in-file constant was not reported');

    // The splitters' own hazards, pinned because both are silent when wrong.
    ok(
      JSON.stringify(splitTernary(`a < b ? 'LT' : 'GE'`)) === JSON.stringify([` 'LT' `, ` 'GE'`]),
      'splitTernary read a comparison operator as a bracket and gave up on a reducible ternary',
    );
    ok(splitTernary(`a?.b ?? c`) === null, 'splitTernary read `?.` or `??` as the conditional operator');
    ok(splitChain(`f(a || b) ?? 'X'`).length === 2, 'splitChain cut inside a nested call');
    ok(literalCodeValues(`('WRAPPED' as const)`).join(',') === 'WRAPPED', 'a parenthesised / `as const` literal did not reduce');
    ok(literalCodeValues(`x ? 'A' : y`) === null, 'a ternary with one runtime branch reduced to half its values');
  }

  // [#10918] The DECLARATOR widening: `let` / `var`, and the reassignment that
  // makes a mutable binding's initializer not its value set. Three states, and
  // the `const` path pinned alongside them — a widening whose test does not
  // also hold the path it must NOT disturb proves only half of what it claims.
  {
    const one = (source) =>
      deriveSites({ registered, files: [{ rel: 'packages/x/src/a.ts', source }], readFile: () => '' });
    const codesOf = (r) => r.sites.map((s) => s.code).sort().join(',');
    const stamp = (decl) => `${decl}\nconst err: any = new Error('x');\nerr.code = code;\nthrow err;`;

    // STATE 1 — a `let`/`var` the file never reassigns holds exactly its
    // initializer, so it reduces like a `const`. Before this, it reduced to
    // NOTHING and the codehelper branch dropped it in silence.
    ok(
      codesOf(one(stamp(`let code = 'LET_DIRECT_ONE';`))) === 'LET_DIRECT_ONE',
      'an unreassigned `let` holding a literal produced no site',
    );
    ok(
      codesOf(one(stamp(`var code = 'VAR_DIRECT_ONE';`))) === 'VAR_DIRECT_ONE',
      'an unreassigned `var` holding a literal produced no site',
    );
    ok(
      codesOf(one(stamp(`let code = flag ? 'LET_TERN_A' : 'LET_TERN_B';`))) === 'LET_TERN_A,LET_TERN_B',
      'an unreassigned `let` holding a ternary did not reduce to both branches',
    );
    // …and it reduces to EXACTLY what the same source spelled `const` does.
    // The reduction lives in one resolver; the declarator must not change it.
    ok(
      codesOf(one(stamp(`let code = flag ? 'SAME_A' : 'SAME_B';`)))
        === codesOf(one(stamp(`const code = flag ? 'SAME_A' : 'SAME_B';`))),
      'the `let` and `const` spellings of one initializer reduced differently',
    );
    // The SCREAMING module-constant spelling routes through `assignconst`'s own
    // regex rather than the codehelper branch — the widening is in the shared
    // resolver, so both arrive.
    ok(
      codesOf(one(`let ERR_CODE = 'LET_CONSTNAME_ONE';\nerr.code = ERR_CODE;`)) === 'LET_CONSTNAME_ONE',
      'an unreassigned `let` in the SCREAMING spelling produced no site',
    );
    // …including across a package boundary, where the resolver reads the OTHER
    // file's source. The `exported` half of the anchor is widened too.
    ok(
      declaredInitializers('LET_EXPORTED', `export let LET_EXPORTED = 'X';`, { exported: true }).length === 1,
      'the exported half of the anchor did not read an `export let`',
    );
    ok(
      deriveSites({
        registered,
        files: [
          { rel: 'packages/runtime/src/x.ts', source: `import { LET_EXPORTED } from '@objectstack/core';\nerr.code = LET_EXPORTED;` },
          { rel: 'packages/core/src/deny.ts', source: `export let LET_EXPORTED = 'LET_EXPORTED_ONE';` },
        ],
        readFile: () => '',
        packageDirs: parsePackageDirs([{ rel: 'packages/core/package.json', source: '{"name":"@objectstack/core"}' }]),
      }).sites.some((s) => s.code === 'LET_EXPORTED_ONE'),
      'an unreassigned exported `let` did not resolve across the package boundary',
    );

    // STATE 2 — reassigned. The initializer is NOT the value set, so it does
    // not reduce; and because a literal IS spelled out, it is reported rather
    // than dropped. This is the card's row 1: two unregistered literals that
    // reached the stamp with no gate saying a word.
    const reassigned = one(stamp(`let code = 'REASSIGN_FALLBACK';\nif (x) code = 'REASSIGN_OTHER';`));
    ok(
      reassigned.unresolved.length === 1 && reassigned.unresolved[0].reason === 'reassigned',
      `a reassigned \`let\` holding a literal was not reported: ${JSON.stringify(reassigned.unresolved)}`,
    );
    // ⛔ The wrong patch. Reducing a reassigned `let` to its initializer would
    // report a value the program may never stamp — the ALL-OR-NOTHING wrongness
    // #9568 exists to refuse. Neither branch may become a site.
    ok(
      reassigned.sites.length === 0,
      `a reassigned \`let\` was reduced to a value the program may never stamp: ${JSON.stringify(reassigned.sites)}`,
    );
    // The card's row 2 — the reassignment RHS is a fallback chain rather than a
    // bare literal. Same answer: reported, not reduced. (Reading the RHS is the
    // card's half 2, and is deliberately NOT closed here.)
    const rowTwo = one(stamp(`let code = 'REASSIGN_FALLBACK';\nif (x) code = p?.code || 'reassigned_lower_failed';`));
    ok(rowTwo.sites.length === 0, 'a reassigned `let` with a chain RHS produced a site');
    ok(rowTwo.unresolved.length === 1, 'a reassigned `let` with a chain RHS was dropped in silence');

    // STATE 3 — a mutable local with NO literal anywhere is the #9460
    // runtime-value bound, untouched. `packages/metadata-protocol` holds this
    // exact shape; reporting it would be the "every domain field named `code`
    // is a finding" pressure this gate keeps refusing.
    for (const [what, decl] of [
      ['a null-initialized mutable local', `let code: unknown | null = null;\ncode = readFrom(x);`],
      ['a mutable local read at runtime', `let code = readFrom(x);\nif (y) code = readFrom(z);`],
      ['a mutable local with no initializer', `let code;\ncode = readFrom(x);`],
    ]) {
      const r = one(stamp(decl));
      ok(r.sites.length === 0, `${what} produced a site out of values no scan can see: ${JSON.stringify(r.sites)}`);
      ok(r.unresolved.length === 0, `${what} was reported as an unresolvable code`);
    }

    // THE CONTROL — the `const` path this widening must leave exactly as it
    // was. These are the card's rows 3-5, and they are what makes the rows
    // above readable as a gap rather than a broken probe.
    ok(
      codesOf(one(stamp(`const code = 'local_direct_failed';`))) === 'local_direct_failed',
      'the `const` control lost its site (lowercase locals are THIS gate\'s, #9460)',
    );
    ok(
      codesOf(one(stamp(`const code = flag ? 'tern_lower_a' : 'tern_lower_b';`))) === 'tern_lower_a,tern_lower_b',
      'the `const` ternary control lost a branch',
    );
    const rowFive = one(stamp(`const code = p?.code || 'reassigned_lower_failed';`));
    ok(
      rowFive.sites.length === 0 && rowFive.unresolved.length === 0,
      "the `const` runtime-chain control moved — it is check:error-code-casing's `local-fallback`, not this gate's",
    );

    // Two declarations that reduce differently are REPORTED, whatever their
    // declarators — the same refusal #9568 pinned for two `const`s. Dropping
    // the mutable one and reducing the rest would be the first-wins guess the
    // two-drivers hazard rules out.
    const shadowed = one(`const DUP = 'DUP_A';\nfunction g() { let DUP = 'DUP_B'; }\nerr.code = DUP;`);
    ok(shadowed.sites.length === 0, `a shadowing \`let\` was resolved to one declaration: ${JSON.stringify(shadowed.sites)}`);
    ok(shadowed.unresolved.length === 1, 'a name declared both `const` and `let` was not reported');

    // The reassignment scan's own hazards, pinned because every one of them is
    // SILENT when wrong: a missed reassignment reduces a value the program may
    // never stamp, and a spurious one costs a reduction.
    ok(!reassignedInFile('code', `let code = 'A';`), "the declaration's own `=` was read as a reassignment");
    ok(!reassignedInFile('code', `let code = 'A';\nerr.code = code;`), 'stamping `.code =` was read as rebinding the local');
    ok(!reassignedInFile('code', `let code = 'A';\nif (code === 'A') f();\nif (code >= b) g();`), 'a comparison was read as a reassignment');
    ok(!reassignedInFile('code', `let code = 'A';\nconst f = (code) => code;`), 'an arrow `=>` was read as a reassignment');
    ok(!reassignedInFile('code', `let code = 'A';\np?.code = 'B';`), 'an optional-chained property stamp was read as rebinding');
    ok(!reassignedInFile('code', `let code = 'A';\nlet decoded = 'B';`), 'a longer identifier ending in the name matched');
    for (const op of ['=', '+=', '||=', '&&=', '??=']) {
      ok(reassignedInFile('code', `let code = 'A';\ncode ${op} 'B';`), `\`code ${op}\` was not seen as a reassignment`);
    }
    // An initializer is required before a mutable declaration counts: `let
    // code;` has nothing spelled out to decline, so it stays the #9460 bound.
    ok(declaredMutably('code', `let code = 'A';`), '`let code = …` was not seen as a mutable declaration');
    ok(declaredMutably('code', `var code: string = 'A';`), 'an annotated `var` was not seen as a mutable declaration');
    ok(!declaredMutably('code', `let code;`), 'an uninitialized `let` was counted as a reducible mutable declaration');
    ok(!declaredMutably('code', `const code = 'A';`), '`const` was read as mutable');
    ok(
      reassignedMutableLiteral('code', `let code = 'A';\ncode = 'B';`),
      'a reassigned mutable local holding a literal was not the reportable class',
    );
    ok(
      !reassignedMutableLiteral('code', `let code = readFrom(x);\ncode = readFrom(y);`),
      'a reassigned mutable local with NO literal was made reportable',
    );
    ok(
      declaredInitializers('code', `let code = 'A';`).join(',') === ` 'A'`.trim(),
      'declaredInitializers did not read a `let` initializer',
    );

    // The finding TEXT names the remedy that applies. A reassigned local is not
    // a spelling `resolveConstant` has to learn — the fix is in the source.
    const text = reconcile({
      sites: [],
      declared: [],
      registered: new Set(),
      unresolved: [{ file: 'packages/x/src/a.ts', shape: 'assignconst', value: 'code', reason: 'reassigned' }],
    })[0].text;
    ok(/REASSIGNS/.test(text) && /const/.test(text), `the reassigned finding did not name its remedy: ${text}`);
  }

  // [#9223] Workspace-package resolution: `packages/` is inside the scan, so a
  // sibling package's constant resolves rather than being reported.
  {
    const consumer = {
      rel: 'packages/runtime/src/x.ts',
      source: `import { DENY_CODE } from '@objectstack/core';\nf({ code: DENY_CODE });`,
    };
    const declarer = { rel: 'packages/core/src/deny.ts', source: `export const DENY_CODE = 'WORKSPACE_ONE';` };
    const packageDirs = parsePackageDirs([
      { rel: 'packages/core/package.json', source: '{"name":"@objectstack/core"}' },
      { rel: 'packages/plugins/plugin-auth/package.json', source: '{"name":"@objectstack/plugin-auth"}' },
    ]);
    ok(
      packageDirs.get('@objectstack/plugin-auth') === 'packages/plugins/plugin-auth',
      'parsePackageDirs assumed name-to-path arithmetic instead of reading the manifest',
    );
    ok(packageOfSpecifier('@objectstack/spec/api') === '@objectstack/spec', 'a subpath import lost its package name');

    const resolved = deriveSites({ registered, files: [consumer, declarer], readFile: () => '', packageDirs });
    ok(
      resolved.sites.some((s) => s.code === 'WORKSPACE_ONE'),
      `a workspace constant did not resolve: ${JSON.stringify(resolved)}`,
    );
    ok(resolved.unresolved.length === 0, 'a resolvable workspace constant was still reported unresolved');

    // Two values for one name inside one package: reported, never guessed —
    // the two-drivers hazard, one package in.
    const ambiguous = deriveSites({
      registered,
      files: [consumer, declarer, { rel: 'packages/core/src/other.ts', source: `export const DENY_CODE = 'OTHER_ONE';` }],
      readFile: () => '',
      packageDirs,
    });
    ok(ambiguous.unresolved.length === 1, 'an ambiguous workspace constant was resolved to one of its two values');
    ok(!ambiguous.sites.some((s) => s.code === 'OTHER_ONE' || s.code === 'WORKSPACE_ONE'), 'an ambiguous constant produced a site');

    // A genuine third-party dependency stays out of reach, and says so.
    const thirdParty = deriveSites({
      registered,
      files: [{ rel: 'packages/x/src/a.ts', source: `import { CODE } from 'better-auth';\nf({ code: CODE });` }],
      readFile: () => '',
      packageDirs,
    });
    ok(thirdParty.unresolved.length === 1, "a third-party dependency's constant was not reported as unresolved");
  }

  // [#9223] `runtime-pinned` is narrow by construction: template shapes only,
  // and only with a pin file that exists. Otherwise it is a way to declare a
  // literal exempt from the registry — the hole this gate is.
  {
    const tplSite = { code: 'AP_*_FAILED', file: 'packages/rest/src/r.ts', shape: 'objlittemplate' };
    const row = (over = {}) => ({ ...tplSite, door: 'rest', verdict: 'runtime-pinned', pin: DECLARATION, ...over });

    ok(
      reconcile({ sites: [tplSite], declared: [row()], registered: new Set(), unresolved: [] }).length === 0,
      'a template row pinned by an existing file still failed',
    );
    ok(
      reconcile({ sites: [tplSite], declared: [row({ pin: undefined })], registered: new Set(), unresolved: [] })
        .some((f) => f.kind === 'missing-pin'),
      'a runtime-pinned row with no pin passed',
    );
    ok(
      reconcile({
        sites: [tplSite],
        declared: [row({ pin: 'packages/rest/src/deleted-pin.test.ts' })],
        registered: new Set(),
        unresolved: [],
      }).some((f) => f.kind === 'missing-pin'),
      'a runtime-pinned row whose pin file is gone passed — the runtime half can vanish silently',
    );
    const literalSite = { code: 'LITERAL_ONE', file: 'packages/x/src/a.ts', shape: 'objlit' };
    ok(
      reconcile({
        sites: [literalSite],
        declared: [{ ...literalSite, door: 'rest', verdict: 'runtime-pinned', pin: DECLARATION }],
        registered: new Set(),
        unresolved: [],
      }).some((f) => f.kind === 'misused-verdict'),
      'runtime-pinned exempted a LITERAL code from the registry check',
    );
  }

  // Reconciliation: both directions, plus the now-registered ratchet.
  {
    const sites = [{ code: 'NEW_ONE', file: 'packages/x/src/a.ts', shape: 'assign' }];
    const findings = reconcile({ sites, declared: [], registered: new Set(), unresolved: [] });
    ok(findings.some((f) => f.kind === 'unclassified-site'), 'an unclassified site did not fail');
  }
  {
    const declared = [{ code: 'GONE', file: 'packages/x/src/a.ts', shape: 'assign', door: 'dispatcher', verdict: 'pending-registration' }];
    const findings = reconcile({ sites: [], declared, registered: new Set(), unresolved: [] });
    ok(findings.some((f) => f.kind === 'stale-row'), 'a stale declared row did not fail');
  }
  {
    const site = { code: 'FLOW_FAILED', file: 'packages/x/src/a.ts', shape: 'assign' };
    const declared = [{ ...site, door: 'dispatcher', verdict: 'pending-registration' }];
    const findings = reconcile({
      sites: [site],
      declared,
      registered: new Set(['FLOW_FAILED']),
      unresolved: [],
    });
    ok(findings.some((f) => f.kind === 'now-registered'), 'a registered pending row did not ratchet down');
  }
  {
    const site = { code: 'STILL_PENDING', file: 'packages/x/src/a.ts', shape: 'assign' };
    const findings = reconcile({
      sites: [site],
      declared: [{ ...site, door: 'dispatcher', verdict: 'pending-registration' }],
      registered: new Set(),
      unresolved: [],
    });
    ok(findings.length === 0, `a matched declaration still failed: ${JSON.stringify(findings)}`);
  }

  // The two path exclusions are exactly as narrow as they claim to be — a
  // blanket directory ignore is what lets a real emitter hide.
  {
    ok(isTestFile('packages/x/src/a.test.ts'), 'a .test.ts file was not treated as a test');
    ok(isTestFile('packages/x/src/__tests__/a.ts'), 'a __tests__/ file was not treated as a test');
    ok(!isTestFile('packages/x/src/testing-helpers.ts'), 'a source file with "test" in its name was skipped');
    ok(isDeclarationFile(DECLARATION), 'the declaration file is not excluded from its own scan');
    ok(
      !isDeclarationFile('packages/runtime/src/dispatcher-error-vocabulary-extra.ts'),
      'the declaration exclusion matched by prefix instead of exactly',
    );
    ok(!isDeclarationFile('packages/runtime/src/http-dispatcher.ts'), 'the declaration exclusion is too wide');
  }

  // The spec anchors still parse — a moved anchor must throw, not return empty.
  {
    const ledger = parseLedgerCodes(readFileSync(join(ROOT, LEDGER_ZOD), 'utf8'));
    ok(ledger.size > 100, `ledger parse returned ${ledger.size} codes — the anchor probably moved`);
    ok(ledger.has('DESTRUCTIVE_CHANGE'), 'ledger parse missed a known member');
    const standard = parseStandardCodes(readFileSync(join(ROOT, STANDARD_CODES), 'utf8'));
    ok(standard.size > 20, `StandardErrorCode parse returned ${standard.size} codes — the anchor probably moved`);
    ok(standard.has('INTERNAL_ERROR'), 'StandardErrorCode parse missed a known member');
    let threw = false;
    try { parseLedgerCodes('export const SOMETHING_ELSE = {};'); } catch { threw = true; }
    ok(threw, 'a missing ledger anchor returned quietly instead of throwing');
  }

  // The declaration file parses into rows with every field present.
  {
    const rows = parseDeclaration(readFileSync(join(ROOT, DECLARATION), 'utf8'));
    ok(rows.length > 0, 'the declaration parsed to zero rows');
    ok(
      rows.every((r) => r.code && r.file && r.shape && r.door && r.verdict),
      'a declaration row parsed with a missing field',
    );
  }

  // [#9098] Door typing. Each assertion is pinned in BOTH directions: the
  // healthy shape passes, and the specific regression it names fails. A
  // structural gate that only ever ran against a healthy tree would be a
  // phantom check — it must be shown capable of failing.
  {
    const healthy = `
      import type { ErrorCode } from '@objectstack/spec/api';
      export function sendThrownError(res: any, error: any, object?: string): void {}
      export function sendDeclaredFault(
          res: any,
          fault: { code: ErrorCode; status: number; message: string },
      ): void { sendThrownError(res, fault); }
      export function sendFieldVisibilityFault(res: any, o: string): void {
          sendDeclaredFault(res, { code: 'FIELD_VISIBILITY_UNRESOLVED', message: o, status: 503 });
      }`;
    ok(
      checkDoorTyping({ doorSource: healthy, files: [] }).length === 0,
      'the healthy door shape produced a door-typing finding',
    );

    const widened = healthy.replace('code: ErrorCode;', 'code: string;');
    ok(
      checkDoorTyping({ doorSource: widened, files: [] }).some((f) => /no longer types/.test(f.text)),
      'widening sendDeclaredFault\'s `code` to string did not fail',
    );

    const missing = healthy.replace(/export function sendDeclaredFault[\s\S]*?\): void \{[^}]*\}/, '');
    ok(
      checkDoorTyping({ doorSource: missing, files: [] }).some((f) => /no .*sendDeclaredFault/.test(f.text)),
      'deleting the typed author-side door did not fail',
    );

    const collided = `${healthy}\nexport function sendError(res: any, error: any): void {}`;
    ok(
      checkDoorTyping({ doorSource: collided, files: [] }).some((f) => /collision/.test(f.text)),
      'reintroducing the `sendError` collision did not fail',
    );

    // ③ both directions, and the CAUGHT-value call must stay legal.
    const bypass = `sendThrownError(res, { code: 'SOMETHING_NEW', message: 'x', status: 400 });`;
    ok(
      checkDoorTyping({
        doorSource: healthy,
        files: [{ rel: 'packages/rest/src/some-routes.ts', source: bypass }],
      }).some((f) => /SOMETHING_NEW/.test(f.text)),
      'an author-declared literal sent through the `any` door did not fail',
    );
    ok(
      checkDoorTyping({
        doorSource: healthy,
        files: [{ rel: 'packages/rest/src/some-routes.ts', source: `sendThrownError(res, error, object);` }],
      }).length === 0,
      'passing a CAUGHT error through the classification door was flagged — that is its job',
    );
    ok(
      checkDoorTyping({
        doorSource: healthy,
        files: [{ rel: 'packages/rest/src/x.ts', source: `// sendThrownError(res, { code: 'IN_A_COMMENT' });` }],
      }).length === 0,
      'a commented-out bypass produced a door-typing finding',
    );

    // A missing door file is a FINDING, never a quiet pass.
    ok(
      checkDoorTyping({ doorSource: null, files: [] }).some((f) => /anchor moved/.test(f.text)),
      'an unreadable door file passed quietly instead of failing',
    );

    // And the real file on disk satisfies all three.
    ok(
      existsSync(join(ROOT, REST_DOOR_FILE)),
      `${REST_DOOR_FILE} does not exist — the door-typing anchor moved`,
    );
  }


  // [#12925] The kebab-case DIAGNOSTIC vocabulary is declared OUT of BOTH
  // gates' population — `KEBAB_DIAGNOSTIC_VOCABULARY` above. It is pinned HERE,
  // in the one place the declaration lives, so a later widening of ANY grammar
  // in EITHER gate cannot adopt that family silently: something fails, and what
  // fails names the decision.
  //
  // ⚠️ Both gates are green over the kebab family TODAY, so "still green" would
  // prove nothing. Nothing below asserts a bare zero: every case runs the kebab
  // sample AND its non-kebab TWIN — the same characters, hyphens spelled `_` —
  // through the same recognizer. A harness that stopped working fails on the
  // twin instead of passing on the sample, which is what makes the zero a
  // reading. The other gate's detector is IMPORTED rather than paraphrased, so
  // widening `check:error-code-casing` trips this too.
  {
    const K = KEBAB_DIAGNOSTIC_VOCABULARY;
    const DECISION =
      'a grammar now admits a hyphen, so the kebab DIAGNOSTIC vocabulary that ' +
      'KEBAB_DIAGNOSTIC_VOCABULARY (#12925) declares OUT of both gates is being adopted into a ' +
      "gate's population. That is a gate-POPULATION change — measure the blast radius (how many " +
      'constants repo-wide newly resolve into sites that then need declaration rows) and route it ' +
      'to the maintainer on its own card. Do not widen quietly, and do not adjust this pin to match.';

    // The population question is whether any published RECOGNIZER MATCHES the
    // value — not whether a run ends up REPORTING it. ⚠️ Measured, not assumed:
    // widening `objlit` alone makes a kebab literal match and still reports
    // nothing, because `objlit` carries `lowercase: 'casing-gate'` and that
    // delegation hands the value to a gate whose grammar still excludes the
    // hyphen — straight back into the same seam, one layer deeper. A pin that
    // watched FINDINGS sat green through exactly that widening when this was
    // ablated. So both sides are counted by MATCHES.
    const matched = (source) => {
      let n = 0;
      for (const shape of SHAPES) n += [...source.matchAll(new RegExp(shape.re.source, shape.re.flags))].length;
      return n + findViolations(source, 'packages/x/src/a.ts').length;
    };

    // ① The declared shape discriminates: it admits the sample and refuses the twin.
    ok(K.shape.test(K.sample), `KEBAB_DIAGNOSTIC_VOCABULARY.shape rejects its own sample — ${DECISION}`);
    ok(!K.shape.test(K.twin), 'KEBAB_DIAGNOSTIC_VOCABULARY.shape admits its non-kebab twin — the pin below cannot isolate the hyphen');

    // ② In each literal STAMP POSITION: the kebab value is seen by NEITHER gate,
    //    and its twin is seen by ONE of them. Same text, same position, one byte
    //    class apart — so the hyphen is the only thing that puts it outside.
    const positions = {
      objlit: `throw Object.assign(new Error('x'), { code: '%CODE%' });`,
      assign: `const e = new Error('x'); e.code = '%CODE%'; throw e;`,
      classfield: `class E extends Error { readonly code = '%CODE%' as const; }`,
    };
    for (const [name, tmpl] of Object.entries(positions)) {
      const kebab = matched(tmpl.replace('%CODE%', K.sample));
      const twin = matched(tmpl.replace('%CODE%', K.twin));
      ok(
        kebab === 0,
        `a kebab diagnostic code in the '${name}' position is now MATCHED by a recognizer — ${DECISION}`,
      );
      ok(
        twin > 0,
        `the non-kebab twin in the '${name}' position matches nothing either — the '${name}' probe ` +
          'measures nothing, so the zero beside it is not a reading. Fix the probe before trusting either.',
      );
    }

    // ③ The reducer itself: a kebab literal does not reduce, its twin does.
    ok(
      literalCodeValues(`'${K.sample}'`) === null,
      `literalCodeValues now reduces a kebab literal — ${DECISION}`,
    );
    ok(
      (literalCodeValues(`'${K.twin}'`) ?? []).includes(K.twin),
      'literalCodeValues no longer reduces the non-kebab twin — the check above is vacuous',
    );

    // ④ The CONSTANT form is UNDISCHARGEABLE, which is why the inline literal
    //    is the form this gate pair currently rewards. `objlitconst` matches the
    //    constant NAME, the reducer refuses the kebab VALUE, and the resulting
    //    `unresolved-constant` is pushed unconditionally — no declaration row
    //    classifies it. Pinned because the declaration's argument rests on it.
    {
      const source =
        `const SOME_DIAGNOSTIC = '${K.sample}';\n` +
        `emit({ code: SOME_DIAGNOSTIC, message: 'x' });`;
      const { sites, unresolved } = deriveSites({
        registered,
        files: [{ rel: 'packages/x/src/a.ts', source }],
        readFile: () => '',
      });
      ok(sites.length === 0, `a kebab constant now resolves to a site — ${DECISION}`);
      ok(unresolved.length === 1, 'a kebab code constant produced no unresolved finding — the bound this gate states for itself');
      const undischarged = (declared) =>
        reconcile({ sites, declared, registered, unresolved }).filter((f) => f.kind === 'unresolved-constant').length;
      ok(undischarged([]) === 1, 'the unresolved kebab constant produced no finding');
      ok(
        undischarged([
          { code: K.sample, file: 'packages/x/src/a.ts', shape: 'objlitconst', door: 'none', verdict: 'not-dispatcher-reachable', evidence: 'x' },
        ]) === 1,
        'a declaration row now discharges an unresolved kebab constant — the escape hatch this card ' +
          'declared absent exists after all; the declaration above must be rewritten, not the pin',
      );
    }

    // ⑤ The declared WITNESS is real and still homogeneous. This is what stops
    //    the declaration outliving its subject: it fails if the owning package
    //    moves, and it fails the moment that vocabulary stops being all-kebab —
    //    at which point the family is no longer what was declared out.
    {
      const ownerDir = join(ROOT, K.owner);
      ok(existsSync(ownerDir), `${K.owner} does not exist — KEBAB_DIAGNOSTIC_VOCABULARY.owner moved`);
      let kebab = 0;
      const foreign = [];
      for (const f of walkSources(ownerDir, ROOT)) {
        const src = maskComments(readFileSync(f.abs, 'utf8'));
        for (const m of src.matchAll(/\bcode:\s*'([^']*)'/g)) {
          if (K.shape.test(m[1])) kebab += 1;
          else foreign.push(`${f.rel}: '${m[1]}'`);
        }
      }
      ok(kebab > 0, `${K.owner} stamps no kebab diagnostic code at all — the declared witness is empty`);
      ok(
        foreign.length === 0,
        `${K.owner} now stamps a NON-kebab code value (${foreign.join(', ')}) — the vocabulary declared ` +
          'out of both gates is no longer homogeneous, so the declaration no longer describes it.',
      );
    }
  }

  // [#13233] The OBJECT-LITERAL stamp position inside a code-carrying helper is
  // now IN this gate's population, and these are the pins that say so. They
  // were a set of ZEROS for two rounds — the position measured and declared out
  // while the measuring card's scope forbade widening — and flipping them is
  // the deliberate act that records the widening. ⛔ Do not soften one back
  // into a zero to make a change pass: the zero meant "declared blind" and the
  // assertion now means "reached", and those are different claims about the
  // tree.
  //
  // ⚠️ Nothing below asserts a bare number. Every assertion is paired with the
  // SAME-GENRE POSITIVE CONTROL — the identical helper stamping through the
  // assignment this gate has always implemented — because "the object-literal
  // spellings derive what the assignment spelling derives" reads exactly the
  // same when BOTH have stopped working.
  {
    const B = OBJECT_LITERAL_CODE_HELPER_BLINDNESS;
    const REGRESSION =
      'the object-literal stamp position is UNREACHED again. #13233 closed it (shape `objlithelper`, ' +
      `guarded by enclosingOpeners + helperCodesFor) at a measured cost of ` +
      `${B.measured.newVerdictRows} verdict rows and ${B.measured.unresolvedHelpers} classified helpers in ` +
      `${DECLARATION}. If that closure is being reverted, the rows and UNRESOLVED_CODE_HELPERS go with ` +
      'it — a half-revert leaves the table asserting sites no shape derives. ⛔ Do not adjust this pin ' +
      'to match a regression.';

    const helper = (body, probe) =>
      `export function postureError(code: string, message: string) {\n${body}\n}\n` +
      `export function deny() { throw postureError('${probe}', 'x'); }\n`;
    const REL = 'packages/x/src/a.ts';
    const derive = (source) =>
      deriveSites({ registered: new Set(['ALREADY_REGISTERED']), files: [{ rel: REL, source }], readFile: () => '' });
    // Population = MATCHES across BOTH gates' recognizers, never the finding
    // list — the lesson the kebab pin above paid for in an ablation.
    const matched = (source) => {
      let n = 0;
      for (const shape of SHAPES) n += [...source.matchAll(new RegExp(shape.re.source, shape.re.flags))].length;
      return n + findViolations(source, REL).length;
    };

    // ① BLINDNESS ① — CLOSED. The control fires, and so do BOTH object-literal
    //    spellings, in BOTH casings, deriving the SAME code the assignment
    //    spelling derives. The equivalence is the assertion; a shape that
    //    matched but resolved to something else would pass a "did it match"
    //    test and fail this one.
    const control = helper(B.control, B.probe);
    ok(matched(control) > 0, `the same-genre control matches no recognizer at all — the comparison below is dead`);
    ok(
      derive(control).sites.some((s) => s.shape === 'codehelper' && s.code === B.probe),
      'the assignment-spelled code helper no longer derives a `codehelper` site — the control for #13233 is dead',
    );
    for (const [name, body] of [['shorthand', B.shorthand], ['longhand', B.longhand]]) {
      for (const probe of [B.probe, B.probeLowercase]) {
        const source = helper(body, probe);
        ok(matched(source) > 0, `no recognizer matches the ${name} object-literal code helper ('${probe}') — ${REGRESSION}`);
        const { sites, unresolved } = derive(source);
        ok(
          sites.some((s) => s.shape === 'objlithelper' && s.code === probe),
          `the ${name} object-literal code helper ('${probe}') derives no \`objlithelper\` site — ${REGRESSION}`,
        );
        ok(
          unresolved.length === 0,
          `the ${name} object-literal code helper ('${probe}') reduced to nothing though its caller ` +
            `spells a literal — the call scan, not the recognizer, is what broke`,
        );
      }
    }
    // [#13233] The BOUNDARY between the two blindnesses. This case asserted for
    // one round that a class-method-through-object-literal helper derives
    // NOTHING — it was the tripwire that said which half of the work was done,
    // and #13233 is the half that makes it fire. It is kept, inverted, because
    // the card's live instance (`Parser#error`) is exactly this shape and needs
    // BOTH closures: the declaration form (#13226) and the position (#13233).
    // Either one regressing puts this back to zero.
    {
      const methodObjLit =
        `class Thing {\n  private fail(code: string, message: string) {\n` +
        `    return { severity: 'error', code, message };\n  }\n` +
        `  run(): void { throw this.fail('${B.probe}', 'x'); }\n}\n`;
      const decl = enclosingDeclaration(methodObjLit, methodObjLit.indexOf('code, message };'));
      ok(
        decl && decl.isMethod && parseParamNames(decl.params).includes('code'),
        'the declaration half of the boundary case is dead — `enclosingDeclaration` cannot see the method, ' +
          'so the site below would be arriving through some other form than the one this case is about',
      );
      const { sites } = derive(methodObjLit);
      ok(
        sites.some((s) => s.shape === 'objlithelper' && s.code === B.probe),
        `a CLASS-METHOD helper stamping through an OBJECT LITERAL derives no site — ${REGRESSION}`,
      );
    }

    // [#13233] The STRUCTURAL guard, which is the whole difference between this
    // shape and the regex instrument #13131 discarded. `objlithelper`'s pattern
    // has to admit a leading `,` to reach a property that is not the first one,
    // and that same `,` appears in an ARGUMENT LIST and an ARRAY. Only the
    // enclosing bracket tells them apart, so each non-`{` bracket is pinned
    // against the identical helper body — measured on the real tree as six
    // false helpers out of nineteen before the guard.
    {
      const argList =
        `export function ship(a: string, code: string, b: string) {\n` +
        `  return send(a, code, b);\n}\n` +
        `export function go() { return ship('x', '${B.probe}', 'y'); }\n`;
      const array =
        `export function ship(a: string, code: string) {\n` +
        `  return [a, code];\n}\n` +
        `export function go() { return ship('x', '${B.probe}'); }\n`;
      for (const [what, source] of [['an argument list', argList], ['an array literal', array]]) {
        const { sites, unresolved } = derive(source);
        ok(
          !sites.some((s) => s.shape === 'objlithelper') && unresolved.length === 0,
          `\`code\` passed through ${what} was read as an object-literal stamp — the enclosing-bracket ` +
            'guard is gone, and every `f(a, code, b)` in the repo is now a finding',
        );
      }
      // The positive half of the same guard: the identical parameter in a real
      // object literal IS a stamp. Without this, deleting the shape entirely
      // would pass the two assertions above.
      const objLit =
        `export function ship(a: string, code: string) {\n` +
        `  return { a, code };\n}\n` +
        `export function go() { return ship('x', '${B.probe}'); }\n`;
      ok(
        derive(objLit).sites.some((s) => s.shape === 'objlithelper' && s.code === B.probe),
        'the enclosing-bracket guard rejects a genuine object literal too — the pins above are passing ' +
          'because nothing is recognised at all',
      );
    }

    // [#13233] The DISCHARGE path, and the restriction that keeps it from being
    // an exemption. A `helper` unresolved is answerable by a row; a `constant`
    // unresolved is NOT, because its remedy is in the source.
    {
      const opaque =
        `export function fail(code: string, message: string) {\n` +
        `  return { severity: 'error', code, message };\n}\n` +
        `export function go(x: unknown) { return fail(readCode(x), 'm'); }\n`;
      const { unresolved } = derive(opaque);
      ok(
        unresolved.length === 1 && unresolved[0].reason === 'helper' && unresolved[0].helper === 'fail',
        `a helper whose caller passes a runtime value produced ${JSON.stringify(unresolved)} rather than one ` +
          'unresolved entry naming the helper — the discharge table cannot key on what is not recorded',
      );
      const row = {
        file: REL,
        helper: 'fail',
        param: 'code',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
      };
      const args = { sites: [], declared: [], registered: new Set(), unresolved };
      ok(
        reconcile({ ...args, declaredHelpers: [row] }).length === 0,
        'a declared UNRESOLVED_CODE_HELPERS row did not discharge its unresolved helper — the red it ' +
          'exists to clear is unclearable',
      );
      ok(
        reconcile({ ...args, declaredHelpers: [] }).some((f) => f.kind === 'unresolved-constant'),
        'an UNDECLARED unresolved helper produced no finding — the discharge is unconditional, which ' +
          'makes the whole position invisible again',
      );
      ok(
        reconcile({ ...args, declaredHelpers: [{ ...row, helper: 'somethingElse' }] }).some(
          (f) => f.kind === 'unresolved-constant',
        ) &&
          reconcile({ ...args, declaredHelpers: [{ ...row, helper: 'somethingElse' }] }).some(
            (f) => f.kind === 'stale-helper-row',
          ),
        'a row naming a DIFFERENT helper still discharged this one (and did not report itself stale) — ' +
          'one row would then cover every helper in the file',
      );
      // ⛔ The restriction. `constant` and `reassigned` name a remedy the author
      // can carry out, so a row must NOT buy an exemption from doing it.
      const constUnresolved = [{ file: REL, shape: 'classconst', value: 'SOME_CONST', reason: 'constant' }];
      ok(
        reconcile({
          sites: [],
          declared: [],
          registered: new Set(),
          unresolved: constUnresolved,
          declaredHelpers: [{ ...row, shape: 'classconst', param: 'SOME_CONST', helper: '' }],
        }).some((f) => f.kind === 'unresolved-constant'),
        'a declaration row discharged an UNRESOLVABLE CONSTANT — the discharge is meant only for the ' +
          'one reason with no source-side remedy, and it has become a general exemption',
      );
      // Both directions: a row whose helper the scan no longer reports is stale.
      ok(
        reconcile({ sites: [], declared: [], registered: new Set(), unresolved: [], declaredHelpers: [row] }).some(
          (f) => f.kind === 'stale-helper-row',
        ),
        'a row for a helper the scan no longer reports did not go stale — the list can only ever grow',
      );
    }

    // ② BLINDNESS ② — [#13226] CLOSED, and this pin is now the EQUIVALENCE
    //    rather than the zero it used to be. Same body, same probe, one
    //    declaration form apart: the method must derive exactly what the free
    //    function derives. Both halves are asserted, and that is the point —
    //    a fix that makes the method fire while the free-function control
    //    silently stopped working reads identically in a summary, so the
    //    control is checked on every run instead of being trusted.
    const body = B.control.replace(/^/gm, '  ');
    const asFunction =
      `export function fail(code: string, message: string) {\n${body}\n}\n` +
      `export function run() { throw fail('${B.probe}', 'x'); }\n`;
    const asMethod =
      `class Thing {\n  private fail(code: string, message: string) {\n${body}\n  }\n` +
      `  run(): void { throw this.fail('${B.probe}', 'x'); }\n}\n`;
    const siteCodes = (source) =>
      derive(source).sites.filter((s) => s.shape === 'codehelper').map((s) => s.code).sort();
    ok(
      siteCodes(asFunction).includes(B.probe),
      'the free-function control for the declaration-form comparison derives no site — the comparison is dead',
    );
    ok(matched(asMethod) > 0, 'the class-method form matches no recognizer — blindness ② is not what was measured');
    {
      const fn = siteCodes(asFunction);
      const me = siteCodes(asMethod);
      ok(
        me.join(',') === fn.join(',') && me.includes(B.probe),
        `[#13226] a CLASS-METHOD code helper no longer derives what the identical free FUNCTION derives: ` +
          `method ${JSON.stringify(me)} vs function ${JSON.stringify(fn)}. The declaration-form blindness is BACK.`,
      );
      ok(
        derive(asMethod).unresolved.length === 0,
        'the class-method helper reduces to no literal and falls back to `unresolved` — the RECEIVER half of ' +
          '#13226 is gone: `helperCodesFor` must admit a `this.` receiver, or every method helper reports as ' +
          'noise instead of resolving.',
      );
    }
    // The mechanism itself, named so the failures above are diagnosable.
    {
      const at = asMethod.indexOf('.code = code');
      const decl = enclosingDeclaration(asMethod, at);
      ok(
        decl && decl.isMethod && decl.name === 'fail' && parseParamNames(decl.params).includes('code'),
        '`enclosingDeclaration` no longer resolves a CLASS METHOD at a stamp inside one — it answered ' +
          `${decl ? `${decl.name}(${decl.params})` : 'null'}. #13226 is regressed at the recognizer.`,
      );
    }
    // ③ [#13226] The method form must not eat what the OTHER forms own. A
    //    line-initial `constructor(` is the sharp case: the method alternative
    //    is anchored at the start of the line, so it starts EARLIER than the
    //    `constructor` alternative and would win the position — which is why
    //    the keyword list is a lookahead inside the regex and not a `continue`.
    {
      const ctor =
        `class Thing {\n  public constructor(code: string, message: string) {\n${body}\n  }\n}\n` +
        `const t = new Thing('${B.probe}', 'x');\n`;
      const decl = enclosingDeclaration(ctor, ctor.indexOf('.code = code'));
      ok(
        decl && decl.isConstructor && !decl.isMethod && decl.name === 'Thing',
        'a modifier-spelled `public constructor(` is no longer read as a CONSTRUCTOR — the class-method ' +
          `alternative swallowed it (answered ${decl ? `${decl.name}, isConstructor=${decl.isConstructor}, isMethod=${decl.isMethod}` : 'null'}). ` +
          'The two flags must stay mutually exclusive: every consumer branches on `isConstructor` first, ' +
          'and a header that is BOTH would take the `this.Name(` call scan instead of `new Name(`.',
      );
      ok(
        siteCodes(ctor).includes(B.probe),
        'the constructor-helper control derives no site — the `new Thing(` call scan is broken',
      );
    }
    // ④ [#13226] Shapes that LOOK like a method header and are not. A
    //    statement keyword (`if (x) {`) and a body-less SIGNATURE must both
    //    stay unrecognised — the first would make `enclosingDeclaration`
    //    answer with a control-flow head, the second with a declaration no
    //    stamp can live inside.
    //
    //    ⚠️ Each case below puts the stamp where the SUSPECT header would be
    //    the nearest preceding one. That placement is the whole assertion, and
    //    getting it wrong is silent: an earlier draft of the signature case put
    //    the stamp inside a later `function outer(`, which wins as
    //    nearest-preceding whether or not the signature is recognised — so the
    //    pin passed with the body-follows check DELETED. Ablate a pin like this
    //    before believing it.
    {
      // A control-flow head sits BETWEEN the enclosing function and the stamp,
      // so if `if (` were read as a method it would win as the nearer header.
      const controlFlow =
        `function outer(code: string) {\n  if (code) {\n    const e = new Error('x');\n    (e as any).code = code;\n  }\n}\n`;
      const decl = enclosingDeclaration(controlFlow, controlFlow.indexOf('.code = code'));
      ok(
        decl !== null && decl.name === 'outer' && !decl.isMethod,
        'a control-flow head is now read as a method header — `enclosingDeclaration` answered ' +
          `${decl ? `${decl.name} (isMethod=${decl.isMethod})` : 'null'} instead of the enclosing function \`outer\`. ` +
          'The statement keywords must stay in the method lookahead.',
      );
    }
    {
      // A body-less SIGNATURE, with NOTHING else that could be recognised: the
      // only honest answer is `null`. If the body-follows check goes, the
      // signature is read as a declaration and this answers `fail`.
      const signature =
        `interface Thing {\n  fail(code: string, message: string): void;\n}\n` +
        `const e = new Error('x');\n(e as any).code = code;\n`;
      const decl = enclosingDeclaration(signature, signature.indexOf('.code = code'));
      ok(
        decl === null,
        'a body-less method SIGNATURE is now read as a declaration — `enclosingDeclaration` answered ' +
          `${decl ? `${decl.name}(${decl.params})` : 'null'}. A signature owns no body, so no stamp can be ` +
          'inside it; the `{`-follows check is what separates it from a real method header.',
      );
    }
    ok(
      !B.invisibleDeclarationForms.includes('class method') &&
        B.recognisedDeclarationForms.includes('class method'),
      'OBJECT_LITERAL_CODE_HELPER_BLINDNESS still declares the class-method form OUT, but #13226 closed it',
    );
    ok(
      B.invisibleDeclarationForms.includes('anonymous arrow'),
      'the anonymous-arrow form is no longer declared out — #13226 deliberately left it out of scope, so ' +
        'either it was closed without rewriting this declaration, or the declaration lost its last entry',
    );

    // ⑤ [#13478] THE CENSUS, kept re-checkable rather than left as five numbers.
    //
    //    `localTwinCensus` says the lower-case-LOCAL twin is CENSUSED-AND-EMPTY.
    //    That claim has two halves and a bare count asserts neither, so both are
    //    pinned here — and they fail in OPPOSITE directions, which is the point:
    //      · the HOLE is still open (no site AND no unresolved for the card's
    //        exact shape). If someone closes it, this fires and says the figures
    //        below now describe a gate that no longer exists — re-census, do not
    //        edit the numbers to match.
    //      · the MACHINERY is live (`resolveConstant` reduces that same local to
    //        both of its branches). This is the POSITIVE CONTROL for the zero: a
    //        broken resolver would also report "nothing reduces", and the two
    //        readings are the same number. Without this half, "censused and
    //        empty" is indistinguishable from "measured with a dead instrument"
    //        — the failure this card was opened to avoid inheriting from #13430.
    {
      const localTwin =
        `export function refuse(intent: string, message: string) {\n` +
        `  const c = intent === 'x' ? '${B.probe}' : '${B.probeLowercase}';\n` +
        `  return { code: c, message };\n` +
        `}\n`;
      const derived = derive(localTwin);
      const probes = [B.probe, B.probeLowercase];

      // The candidate generator DOES fire here — what declines is the structural
      // guard. "No shape matches the text" and "a shape matches and declines"
      // are different states, and only the second is what was censused.
      const objlithelperShape = SHAPES.find((sh) => sh.name === 'objlithelper');
      ok(
        [...localTwin.matchAll(new RegExp(objlithelperShape.re.source, objlithelperShape.re.flags))].some(
          (m) => m[1] === 'c',
        ),
        'the `objlithelper` candidate regex no longer even matches `{ code: c }` — the censused state was ' +
          '"a shape matches this text and its parameter guard declines it", so the census now describes ' +
          'something else entirely. Re-derive it.',
      );
      ok(
        !derived.sites.some((site) => probes.includes(site.code)),
        'a `code:` fed by a lower-case LOCAL in an object literal now derives a SITE — the blindness ' +
          `${'localTwinCensus'} was measured against is CLOSED. That is not a regression, but every figure in ` +
          'it describes the OPEN gate and is now stale: re-run the census and rewrite the block, including ' +
          'the verdict rows the widening owes in ' + DECLARATION + '. ⛔ Do not delete this pin to pass.',
      );
      ok(
        !derived.unresolved.some((u) => u.value === 'c'),
        'the lower-case-LOCAL object-literal twin now reports an UNRESOLVED entry. The censused state was ' +
          '"no site AND no unresolved" — the one shape whose absence this gate cannot notice by itself — ' +
          'so the census predates the current behaviour. Re-derive it.',
      );
      ok(
        JSON.stringify(resolveConstant('c', localTwin, REL, () => '') ?? []) === JSON.stringify(probes),
        '⭐ POSITIVE CONTROL FOR THE ZERO: `resolveConstant` no longer reduces `const c = cond ? A : B` to ' +
          'both branches, so the machinery the census assumed is live is NOT live — and a corpus zero and ' +
          'a dead-resolver zero are the same number. `localTwinCensus.reduce === 0` currently reads as a ' +
          'measurement; with this broken it reads as nothing at all.',
      );

      // Internal coherence: the classes are the whole of the newly-reached set,
      // and the two decision rows follow from `reduce`.
      const byClass = B.localTwinCensus.reduceToEmptyByClass;
      const classSum = Object.values(byClass).reduce((a, n) => a + n, 0);
      ok(
        classSum === B.localTwinCensus.newlyReached,
        `localTwinCensus: the reduce-to-empty classes sum to ${classSum} but ${B.localTwinCensus.newlyReached} ` +
          'positions were newly reached. Every newly-reached entry either reduces or is classified — an ' +
          'entry in neither column is exactly the "no verdict available" red this census exists to count.',
      );
      ok(
        B.localTwinCensus.candidatePositions ===
          B.localTwinCensus.alreadyCoveredByObjlitconst + B.localTwinCensus.newlyReached,
        'localTwinCensus: candidatePositions is not alreadyCoveredByObjlitconst + newlyReached. Counting ' +
          "positions another shape already owns as NEWLY reached is the cheapest way to inflate this census.",
      );
      ok(
        B.localTwinCensus.reduce !== 0 ||
          (B.localTwinCensus.newVerdictRows === 0 && B.localTwinCensus.unregisteredWireCodesHiding === 0),
        'localTwinCensus: nothing reduces, yet rows or hidden wire codes are claimed. With no reduction ' +
          'there is no value to emit, so neither figure can be non-zero without a second derivation.',
      );
      ok(
        B.localTwinCensus.cardsExactClassLiveInstances === 0 &&
          B.localTwinCensus.unregisteredWireCodesHiding === 0,
        'localTwinCensus no longer records the EMPTY reading. If a live instance has since been measured, ' +
          'this is a LIVE DEFECT and the widening is owed — see the card: unregistered wire codes > 0 is ' +
          'the escalation row, not a number to update in place.',
      );
    }
  }

  // ------------------------------------------------------------------
  // [#13790] The INLINE literal EXPRESSION at an object-literal `code:`.
  //
  // ⚠️ Nothing here asserts a bare "it matched". Every positive is paired with
  // the SAME-TEXT negative the guard is supposed to separate it from, and every
  // negative with a positive control, because "the shape is silent" and "the
  // shape is dead" are the same output.
  // ------------------------------------------------------------------
  battery('[#13790] The INLINE literal EXPRESSION at an object-literal `code:`.');
  {
    const C = INLINE_LITERAL_EXPRESSION_CENSUS;
    const REL = 'packages/x/src/a.ts';
    const derive = (source) =>
      deriveSites({ registered: new Set(['ALREADY_REGISTERED']), files: [{ rel: REL, source }], readFile: () => '' });
    const exprSites = (source) =>
      derive(source).sites.filter((s) => s.shape === 'objlitexpr').map((s) => s.code).sort();
    const REGRESSION =
      'the INLINE literal-expression position is UNREACHED again. #13790 closed it (shape `objlitexpr`, ' +
      'guarded by enclosingOpeners + the sibling-shape partition + the ALL-OR-NOTHING reduction) at a ' +
      `measured cost of ${C.newVerdictRows} verdict rows in ${DECLARATION}. If that closure is being ` +
      'reverted the rows go with it, or the table asserts sites no shape derives. ⛔ Do not adjust this ' +
      'pin to match a regression.';

    // ① THE LIVE SHAPE — the REST door's three-branch ternary, spelled over
    //    several lines exactly as `error-response.ts` writes it. All three
    //    branches must arrive: a reduction that returned only the first would
    //    pass a "did it derive something" test.
    {
      const doorTernary =
        `return {\n  status: isProvisioning ? 503 : 404,\n  body: {\n    error: raw,\n` +
        `    code: isProvisioning\n      ? 'INLINE_PROVISIONING'\n      : isFailed\n` +
        `        ? 'INLINE_FAILED'\n        : 'INLINE_NOT_FOUND',\n  },\n};\n`;
      ok(
        JSON.stringify(exprSites(doorTernary)) ===
          JSON.stringify(['INLINE_FAILED', 'INLINE_NOT_FOUND', 'INLINE_PROVISIONING']),
        `a multi-line NESTED ternary at an object-literal \`code:\` derived ` +
          `${JSON.stringify(exprSites(doorTernary))} rather than all three branches — ${REGRESSION}`,
      );
    }

    // ② The `||` / `??` chain, the card's other named spelling — both halves of
    //    ALL-OR-NOTHING, since a chain is where "half an expression's values"
    //    is easiest to ship by accident (#9568).
    for (const op of ['||', '??']) {
      const runtimeLimb = `send(res, { code: pick ${op} 'INLINE_CHAIN_A', status: 500 });`;
      ok(
        exprSites(runtimeLimb).length === 0,
        `a \`${op}\` chain with a RUNTIME limb derived ${JSON.stringify(exprSites(runtimeLimb))} — ` +
          'ALL-OR-NOTHING is gone, and half an expression is a finding wrong in both directions at once',
      );
      // ⚠️ The first operand is PARENTHESISED, and that is not decoration. A
      // chain whose first operand is a BARE quoted literal at the colon is
      // matched by `objlit`, so the ownership guard hands the whole token over
      // — see `chainWhoseFirstOperandIsABareLiteral` in the census, and the
      // pin for that boundary below.
      const literalChain = `send(res, { code: ('INLINE_CHAIN_B') ${op} 'INLINE_CHAIN_A', status: 500 });`;
      ok(
        JSON.stringify(exprSites(literalChain)) === JSON.stringify(['INLINE_CHAIN_A', 'INLINE_CHAIN_B']),
        `a \`${op}\` chain of LITERALS derived ${JSON.stringify(exprSites(literalChain))} rather than both ` +
          `operands — ${REGRESSION}`,
      );
    }

    // ②b THE DECLARED BOUNDARY of the ownership guard, pinned rather than
    //     discovered later. When a chain's FIRST operand is a bare quoted
    //     literal, `objlit` matches at that same `code` token and the guard
    //     hands the position over, so only the FIRST operand is reported. That
    //     is partial reporting, not the silence this card closed — and it is
    //     the deliberate price of a partition that can never double-report one
    //     stamp under two shape names. Zero live instances (census).
    {
      const literalFirst = `send(res, { code: 'INLINE_FIRST' || 'INLINE_SECOND', status: 500 });`;
      const derived = derive(literalFirst).sites;
      ok(
        derived.some((x) => x.shape === 'objlit' && x.code === 'INLINE_FIRST'),
        'a chain whose first operand is a bare literal is no longer reported by `objlit` either — the ' +
          'boundary below is now a SILENT position rather than a partially reported one, which is the ' +
          'failure this card exists to close',
      );
      ok(
        !derived.some((x) => x.shape === 'objlitexpr'),
        'the ownership guard no longer hands a chain led by a bare literal to `objlit` — one stamp is now ' +
          'reported under two shape names and owes two verdict rows. If closing the remainder is the intent, ' +
          'measure it and give it its own card; do not adjust this pin',
      );
      ok(
        C.chainWhoseFirstOperandIsABareLiteral === 0,
        'the census no longer records ZERO live instances of the boundary above. A live one makes the ' +
          'partial report a real under-count and the remainder worth closing — a new measurement, not a ' +
          'number to edit',
      );
    }

    // ③ THE OWNERSHIP PARTITION. Each sibling spelling derives under ITS OWN
    //    name and NOT additionally under this one: a position reported twice
    //    owes two verdict rows for one stamp, and the reconciliation cannot
    //    tell that from two real stamps.
    {
      const owned = {
        objlit: `throw Object.assign(new Error('x'), { code: 'OWNED_LIT' });`,
        objlitconst:
          `const OWNED_CONST = 'OWNED_CONST_VALUE';\nthrow Object.assign(new Error('x'), { code: OWNED_CONST });`,
        objlittemplate: 'send(res, { code: `OWNED_${action}_FAILED`, status: 500 });',
      };
      for (const [name, source] of Object.entries(owned)) {
        const sites = derive(source).sites;
        ok(
          sites.some((s) => s.shape === name),
          `the '${name}' control derives no '${name}' site — the partition assertion beside it measures nothing`,
        );
        ok(
          !sites.some((s) => s.shape === 'objlitexpr'),
          `a '${name}' stamp was ALSO derived as 'objlitexpr' — the object-literal position now has two ` +
            'reporters, so one stamp owes two verdict rows',
        );
      }
    }

    // ④ THE STRUCTURAL GUARD. A `code:` in a function PARAMETER LIST is a type
    //    annotation, not a stamp — 41 such positions on the real tree.
    {
      // ⚠️ The fixture carries a DEFAULT whose value reduces. Measured: the
      // obvious `(code: number | null, signal)` does not discriminate — the
      // reduction declines `number | null` anyway, so that pin sat GREEN through
      // an ablation of the very guard it claims to test. A parameter DEFAULT is
      // a value expression, so only the bracket says it is not a stamp.
      const paramList =
        `export function fail(code: string = down ? 'INLINE_PARAM_A' : 'INLINE_PARAM_B') { throw new Error(code); }\n`;
      ok(
        exprSites(paramList).length === 0,
        `a \`code:\` in a function PARAMETER LIST derived ${JSON.stringify(exprSites(paramList))} — the ` +
          'enclosing-bracket guard is gone, and a parameter default is now read as an object-literal stamp',
      );
      const objectLiteral = `send(res, { code: down ? 'INLINE_GUARD_A' : 'INLINE_GUARD_B' });`;
      ok(
        exprSites(objectLiteral).length === 2,
        'the enclosing-bracket guard rejects a genuine object literal too — the assertion above is passing ' +
          'because nothing is recognised at all',
      );
    }

    // ⑤ TYPE ANNOTATIONS — the precision cost the card refused to authorise the
    //    widening without measuring. The ordinary forms are declined by the
    //    REDUCTION with no position-specific test; the CONDITIONAL TYPE is the
    //    one form whose branches really are literals, and it has its own guard.
    {
      const annotations = [
        [`interface E { code: string | undefined; message: string }\n`, 'a union of type keywords'],
        [`interface E { code: FieldErrorCode; message: string }\n`, 'a named type'],
        [`interface E { code: 'INLINE_A' | 'INLINE_B'; message: string }\n`, 'a union of literal TYPES'],
        [`type Pick<T> = { code: T extends string ? 'INLINE_A' : 'INLINE_B' };\n`, 'a CONDITIONAL type'],
      ];
      for (const [source, what] of annotations) {
        ok(
          exprSites(source).length === 0,
          `${what} at a \`code:\` derived ${JSON.stringify(exprSites(source))} — a type annotation is not a ` +
            `stamp, and this is the ~${C.declinedTypeAnnotation}-position noise class the census measured as ` +
            'costing nothing',
        );
      }
      // The conditional-type guard's positive control: the SAME ternary as a
      // VALUE derives, so the assertion above is the `extends` keyword doing
      // the work rather than the whole shape being dead.
      const asValue = `send(res, { code: t ? 'INLINE_A' : 'INLINE_B' });`;
      ok(
        exprSites(asValue).length === 2,
        'the conditional-TYPE guard also rejects the same ternary written as a VALUE — it is matching the ' +
          'ternary rather than the `extends`',
      );
      // …and it is the keyword OUTSIDE a string that decides, not the letters.
      const extendsInsideALiteral = `send(res, { code: t ? 'INLINE_EXTENDS_BASE' : 'INLINE_B' });`;
      ok(
        exprSites(extendsInsideALiteral).length === 2,
        'a code VALUE containing the letters `extends` was read as a conditional type — the guard is not ' +
          'looking outside string literals',
      );
    }

    // ⑥ THE RUNTIME LIMB, in the exact text that made the STRICT anchor
    //    necessary. `objlithelper`'s loose `code\s*:\s*` matches the COLON OF
    //    THE TERNARY here and reads `'inline_unknown'` as a stamp; the strict
    //    anchor does not, and the reduction declines the outer expression
    //    anyway because `issue.code` is a value no scan can read.
    {
      const runtimeLimb =
        `const flat = { code: typeof issue.code === 'string' ? issue.code : 'inline_unknown', path: p };\n`;
      ok(
        exprSites(runtimeLimb).length === 0,
        `a ternary with a RUNTIME limb derived ${JSON.stringify(exprSites(runtimeLimb))} — ALL-OR-NOTHING is ` +
          'gone, and the value reported is one the program may never stamp',
      );
      const loose = [...runtimeLimb.matchAll(new RegExp(String.raw`\bcode\s*:\s*`, 'g'))].length;
      const shape = SHAPES.find((sh) => sh.name === 'objlitexpr');
      ok(
        shape !== undefined,
        'SHAPES no longer publishes `objlitexpr` at all — the INLINE literal-expression position is back to ' +
          'no site AND no unresolved, the failure #13790 closed',
      );
      const strict = shape
        ? [...runtimeLimb.matchAll(new RegExp(shape.re.source, 'g'))].length
        : Number.POSITIVE_INFINITY;
      ok(
        loose > strict,
        'the loose `code\\s*:\\s*` anchor no longer over-matches this text, so ' +
          `falsePositionsUnderTheLooseAnchor (${C.falsePositionsUnderTheLooseAnchor}) describes a hazard that ` +
          'has gone — re-measure before trusting the anchor choice it justifies',
      );
    }

    // ⑦ LOWERCASE IS REPORTED HERE, and the reason is MEASURED against the
    //    other gate's real detector rather than asserted in prose. At an inline
    //    ternary there is no quoted literal beside the token `code`, so every
    //    pattern that gate has is structurally blind — which makes a
    //    `casing-gate` delegation the seam this file's header describes, not a
    //    hand-off. The paired control is the same catalog value spelled as a
    //    plain literal, which that gate DOES read.
    {
      const catalogTernary =
        `throw validationFailure('x', [\n  { field: 'name', code: body.name === undefined ? 'inline_required' ` +
        `: 'inline_invalid', message: 'expected a non-empty string' },\n]);\n`;
      ok(
        findViolations(catalogTernary, REL).length === C.casingGateFindingsAtTheLivePosition,
        'check:error-code-casing now reports the inline-ternary catalog position. If it really reads this ' +
          "text, `objlitexpr`'s `lowercase: 'here'` is a DUPLICATE report rather than the only one — " +
          're-measure and move the delegation; do not adjust this pin',
      );
      ok(
        JSON.stringify(exprSites(catalogTernary)) === JSON.stringify(['inline_invalid', 'inline_required']),
        `the lower-case catalog ternary derived ${JSON.stringify(exprSites(catalogTernary))} — with the other ` +
          'gate measured blind at this position (assertion above), dropping it here means NOBODY reports a ' +
          'lower-case code stamped through an inline ternary',
      );
      const sameValueAsALiteral = `throw new Error('x'); const body = { code: 'inline_required', message: 'm' };\n`;
      ok(
        findViolations(sameValueAsALiteral, REL).length > 0,
        'the same catalog value spelled as a PLAIN literal is not read by check:error-code-casing either — ' +
          'that gate is measuring nothing here, so the zero beside it is not a reading',
      );
    }

    // ⑧ The census's own arithmetic. Every figure the bounds line prints is a
    //    claim about a partition, and a partition that does not sum is a
    //    miscount presented as a measurement.
    {
      const sibling = C.ownedBySibling.objlit + C.ownedBySibling.objlitconst + C.ownedBySibling.objlittemplate;
      ok(
        C.anchorHits ===
          C.notObjectLiteral + sibling + C.bareIdentifier + C.conditionalType + C.candidatesReachingReduction,
        'INLINE_LITERAL_EXPRESSION_CENSUS: the guard cascade does not sum to anchorHits. Every position the ' +
          'anchor reaches is rejected by exactly one guard or reaches the reduction; an off sum means a class ' +
          'was counted twice or not at all',
      );
      ok(
        Object.values(C.notObjectLiteralByClass).reduce((a, n) => a + n, 0) === C.notObjectLiteral,
        'INLINE_LITERAL_EXPRESSION_CENSUS: notObjectLiteralByClass does not sum to notObjectLiteral',
      );
      ok(
        C.notObjectLiteralByClass.behindScannerDesync === SCANNER_LITERAL_BLIND_SPOTS.atThisShapesAnchor.behindScannerDesync &&
          C.notObjectLiteralByClass.insideAString === SCANNER_LITERAL_BLIND_SPOTS.atThisShapesAnchor.genuinelyInsideAString,
        '[#14626] INLINE_LITERAL_EXPRESSION_CENSUS and SCANNER_LITERAL_BLIND_SPOTS disagree about the split ' +
          'of guard ①. They are two readings of ONE sweep, and the whole card is that the two answers stop ' +
          'being printed as one number — two blocks quietly drifting apart would re-open it in a new place',
      );
      ok(
        C.candidatesReachingReduction === C.declinedByReduction + C.livePositions,
        'INLINE_LITERAL_EXPRESSION_CENSUS: the reduction outcome does not sum to what reaches it',
      );
      ok(
        C.declinedTypeAnnotation + C.declinedRuntimeValue === C.declinedByReduction,
        'INLINE_LITERAL_EXPRESSION_CENSUS: the declined split does not sum to declinedByReduction. The SPLIT ' +
          'is a reporting heuristic and the SUM is exact — a drifting sum means the exact half moved',
      );
      ok(
        C.anchorHits <= C.objectLiteralCodeTokens,
        'INLINE_LITERAL_EXPRESSION_CENSUS: the shape reaches more positions than there are `code:` tokens',
      );
      ok(
        C.liveSites.reduce((n, l) => n + l.values, 0) === C.distinctValues &&
          C.liveSites.reduce((n, l) => n + l.rowsOwed, 0) === C.newVerdictRows &&
          C.liveSites.length === C.livePositions,
        'INLINE_LITERAL_EXPRESSION_CENSUS: liveSites does not add up to the headline counts, so the rows a ' +
          'reader can check disagree with the numbers the bounds line prints',
      );
      ok(
        C.typeAnnotationsSurviving === 0 && C.unregisteredWireCodesHiding === 0,
        'INLINE_LITERAL_EXPRESSION_CENSUS no longer records the readings the card turned on. If a type ' +
          'annotation now survives the guards, or an unregistered WIRE code has appeared, that is a new ' +
          'measurement and a new decision — not a number to edit in place',
      );
    }

    // ⑨ [#14626/#14742] THE RESIDUAL BLIND SPOT, kept live rather than left as
    //    prose.
    //
    //    `SCANNER_LITERAL_BLIND_SPOTS` claims two things a number cannot assert
    //    on its own, and each is pinned in the direction it can fail:
    //      · the arithmetic is a PARTITION of the pre-fix unplaced positions —
    //        an off sum means a class was counted twice or dropped;
    //      · [#14742] the class is now CLOSED. This pin ran in the OPPOSITE
    //        direction until this card — it asserted the regex fixture came
    //        back `desync`, and its own message said to re-measure rather than
    //        edit it if it ever stopped. It stopped, the sweep was re-run, and
    //        the numbers above are that sweep. The fixture is unchanged; only
    //        the expected answer moved, which is what makes the two readings
    //        comparable.
    {
      const S = SCANNER_LITERAL_BLIND_SPOTS;
      ok(
        S.newlyPlaced + S.genuinelyInsideAString + S.behindScannerDesync === S.unplacedBefore,
        'SCANNER_LITERAL_BLIND_SPOTS: the three outcomes do not partition the positions the PRE-fix scan ' +
          'left unplaced. Every one of them was recovered, certified as genuinely inside a string, or is ' +
          'still behind a desync; a position in none of those columns is the ambiguity this card removed, ' +
          'back again',
      );
      ok(
        S.scansHealthyAfter - S.scansHealthyBefore === S.filesRecovered &&
          S.filesScanned - S.scansHealthyAfter === S.filesStillDesynchronised,
        'SCANNER_LITERAL_BLIND_SPOTS: the file-level health figures do not agree with each other',
      );
      // ⭐ POSITIVE CONTROL FOR THE DECLARATION: the very fixture that used to
      //    come back `desync` is now PLACED, and the SAME source without the
      //    regex is placed too — so a green here is the recogniser working and
      //    not a fixture that stopped exercising anything. ⛔ If this reds, the
      //    class has RE-OPENED: re-run the sweep (the census instruments are
      //    described in `regexRecogniser`) and rewrite the numbers. Do not
      //    edit the fixture, and do not flip the expectation back.
      const regexBlind = "const re = /[`'\"]/;\nconst body = { code: 'RX_ONE' };\n";
      const rxAt = regexBlind.indexOf('code:');
      ok(
        enclosingOpeners(regexBlind, [rxAt]).get(rxAt).kind === 'bracket',
        'SCANNER_LITERAL_BLIND_SPOTS declares the regex-literal class CLOSED, but a `code:` after a regex ' +
          'literal carrying a quote is not placed any more. The class has re-opened: re-measure and rewrite ' +
          'this block — including whether `behindScannerDesync` is still 0',
      );
      const noRegex = "const re = 1;\nconst body = { code: 'RX_ONE' };\n";
      const nrAt = noRegex.indexOf('code:');
      ok(
        enclosingOpeners(noRegex, [nrAt]).get(nrAt).kind === 'bracket',
        '⭐ the same source WITHOUT the regex literal is not placed either — so the assertion above is ' +
          'measuring a broken fixture rather than the recogniser',
      );
      ok(
        SCANNER_LITERAL_BLIND_SPOTS.regexRecogniser.fabricated === 0 &&
          SCANNER_LITERAL_BLIND_SPOTS.regexRecogniser.ambiguousThatWereRegexLiterals === 0,
        '[#14742] `regexRecogniser` no longer records the readings that made the conservative rule ' +
          'defensible. A fabricated span is this card\'s own defect in a new spelling, and an ambiguous ' +
          'position that IS a regex is a cost the block has to name — both are new measurements against ' +
          'the parser, not numbers to edit',
      );
    }
  }


  // ── [#14742] THE REGEX LITERAL, across all FOUR shared textual primitives ──
  //
  // The sibling of the nested-template battery above, and the same discipline:
  // the four primitives share ONE literal-skipper, so each is asserted through
  // its own entry point rather than through the helper they happen to call.
  //
  // ⭐ What makes this battery mean something is that it runs in BOTH
  // directions. A recogniser that answered "regex" everywhere would pass every
  // positive case below and skip spans the source does not have — the exact
  // defect this card closed, re-opened one layer up — so every positive case
  // has a DIVISION twin, and the divisions are the cases that were measured on
  // the real tree (43 of the 45 ambiguous `/` bytes on it are arithmetic).
  battery('[#14742] THE REGEX LITERAL, across all FOUR shared textual primitives.');
  {
    // ⭐ THE LIVE INSTANCE, copied from packages/rest/src/error-response.ts —
    // the position the card was filed on.
    const LIVE = '/\\brelation\\s+["\'`][^"\'`]+["\'`]\\s+does not exist/i';
    const liveSrc = `const RELATION_DOES_NOT_EXIST = ${LIVE};\nconst body = { code: 'LIVE_ONE' };\n`;
    const liveSlash = liveSrc.indexOf('/');
    ok(
      regexLiteralAt(liveSrc, liveSlash) === liveSrc.lastIndexOf('/'),
      `regexLiteralAt did not close the live instance at its final \`/\` — it answered ` +
        `${regexLiteralAt(liveSrc, liveSlash)} where the source has ${liveSrc.lastIndexOf('/')}. A character ` +
        'class is where `/` and quotes are ORDINARY CHARACTERS; that is the whole defect',
    );
    {
      const at = liveSrc.indexOf('code:');
      const health = scanReport();
      const placed = enclosingOpeners(liveSrc, [at], health);
      ok(
        placed.get(at).kind === 'bracket' && placed.get(at).ch === '{',
        `enclosingOpeners answered ${JSON.stringify(placed.get(at))} for a \`code:\` after the live regex ` +
          'instance instead of the enclosing `{` — the walk is still entering at the quote inside the ' +
          'character class',
      );
      ok(
        !health.desynchronised && !health.underflow && !health.unbalanced,
        'the whole-file walk over the live instance is not health-certified — the class is not closed, ' +
          'whatever the position above answered',
      );
    }

    // ① scanTopLevel — the walk must come back OUT of the regex and see BOTH
    //    top-level `;`, not the ones a phantom string would hide.
    {
      const src = `const re = ${LIVE};\nconst n = 1;\n`;
      const semis = [];
      scanTopLevel(src, (c, i) => { if (c === ';') semis.push(i); });
      ok(
        semis.length === 2,
        `scanTopLevel saw ${semis.length} top-level \`;\` past a quote-carrying regex, not 2 — the walk ` +
          'did not come back out of the literal it entered',
      );
    }
    // ② enclosingOpeners — a `code:` INSIDE a regex is not a stamp, and must
    //    still be reported as literal content rather than placed in a bracket.
    {
      const inRegex = "const re = /code: '[A-Z]+'/;\n";
      const at = inRegex.indexOf('code:');
      ok(
        enclosingOpeners(inRegex, [at]).get(at).kind === 'inside-string',
        'a `code:` written INSIDE a regex literal is placed as code — the skip has to cover the body, not ' +
          'just the delimiters',
      );
    }
    // ③ sliceBalanced — an argument slice must survive a regex whose class
    //    carries a bracket AND a quote.
    {
      const args = `s.replace(/[)'"]/g, ''), 2`;
      const call = `f(${args})`;
      ok(
        sliceBalanced(call, 1) === args,
        `sliceBalanced returned ${JSON.stringify(sliceBalanced(call, 1))} for an argument list containing a ` +
          'regex whose character class holds a `)` and a quote',
      );
    }
    // ④ splitTopLevel — a comma inside a regex is the regex's own.
    {
      const args = `/[,'"]/, x`;
      ok(
        splitTopLevel(args).length === 2,
        `splitTopLevel cut a regex-carrying argument list into ${splitTopLevel(args).length} parts, not 2 — ` +
          'a comma inside a character class is not a separator',
      );
    }
    // ⑤ skipStringLiteral itself, including the shapes the grammar decides.
    {
      const cls = "x = /[/]/.test(s);";
      ok(
        skipStringLiteral(cls, 4).end === cls.indexOf('/', 6) + 2,
        'skipStringLiteral let a `/` inside a CHARACTER CLASS close the regex — RegularExpressionClassChar ' +
          'admits it as an ordinary character',
      );
      const esc = 'x = /a\\/b/.test(s);';
      ok(
        skipStringLiteral(esc, 4).end === esc.lastIndexOf('/', esc.indexOf('.')),
        'skipStringLiteral mis-placed the close of a regex whose body carries an ESCAPED `/`',
      );
      // An interpolation is CODE, so a regex can open inside one — and a
      // backtick in its class would otherwise open a frame the template never
      // closes.
      const interp = 'const t = `a ${ /["\'`]/.test(s) } b`;\nconst o = { code: \'I_ONE\' };\n';
      const at = interp.indexOf('code:');
      ok(
        skipStringLiteral(interp, interp.indexOf('`')).closed === true &&
          enclosingOpeners(interp, [at]).get(at).kind === 'bracket',
        'a regex carrying a backtick INSIDE a `${ … }` interpolation still loses the template — the ' +
          'interpolation is code, and a `/` there opens a literal like any other code position',
      );
    }

    // ⑥ ⛔ THE NEGATIVE HALF — DIVISION. Every one of these is a `/` that must
    //    skip NOTHING. A recogniser that reads them as regexes invents literal
    //    spans, which is strictly worse than the blind spot this card closed:
    //    the blind spot was counted, an invented span is not.
    {
      const divisions = [
        'a / b / c',
        'x = y / 2 / z',
        '(a) / b',
        'arr[0] / n',
        'const r = (total - used) / total;',
        'map.delete / 2', // a property NAME spelled like a keyword, not the keyword
        'i++ / 2',
      ];
      for (const src of divisions) {
        const slashes = [...src].map((c, i) => (c === '/' ? i : -1)).filter((i) => i >= 0);
        const read = slashes.filter((i) => regexLiteralAt(src, i) !== -1);
        ok(
          read.length === 0,
          `regexLiteralAt read a DIVISION as a regex literal in ${JSON.stringify(src)} (at ${read.join(', ')}). ` +
            'That invents a literal the source does not contain — the same failure this card closed, one ' +
            'layer up and uncounted',
        );
        ok(
          slashes.every((i) => opensLiteralAt(src, i) === false),
          `opensLiteralAt disagrees with regexLiteralAt on ${JSON.stringify(src)} — the four primitives ` +
            'dispatch on the former, so a disagreement is a skip nobody tested',
        );
      }
      // ...and the division must not eat the stamp that follows it.
      const after = "const ratio = (a) / b;\nconst o = { code: 'DIV_ONE' };\n";
      const at = after.indexOf('code:');
      ok(
        enclosingOpeners(after, [at]).get(at).kind === 'bracket',
        'a `code:` after a DIVISION is no longer placed — the recogniser opened a literal on an operator',
      );
      ok(
        splitTopLevel('a / b, c / d').length === 2,
        'splitTopLevel lost a top-level comma between two divisions — a `/` operator swallowed it',
      );
    }

    // ⑦ The grammar's own exclusions, which are why comments are unambiguous:
    //    RegularExpressionFirstChar admits neither `*` nor `/`.
    {
      ok(
        regexLiteralAt('x = // not a regex\ny;', 4) === -1 && regexLiteralAt('x = /* not a regex */ y;', 4) === -1,
        'regexLiteralAt read a COMMENT opener as a regex literal. `//` and `/*` are excluded by ' +
          'RegularExpressionFirstChar, which is the grammar\'s own reason the two goal symbols never ' +
          'collide on a comment',
      );
      ok(
        regexLiteralAt('x = /never closed\ny;', 4) === -1,
        'regexLiteralAt accepted a body that runs past a LineTerminator — RegularExpressionNonTerminator ' +
          'excludes one, so a `/` whose body does not close on its line was a division',
      );
    }

    // ⑧ The KEYWORD positions, which are the ones a bare punctuation rule gets
    //    wrong: a value character precedes, and only the keyword says otherwise.
    {
      const kw = "function f(s) { return /[`'\"]/.test(s); }\nconst o = { code: 'KW_ONE' };\n";
      const at = kw.indexOf('code:');
      ok(
        regexLiteralAt(kw, kw.indexOf('/[')) !== -1 && enclosingOpeners(kw, [at]).get(at).kind === 'bracket',
        '`return /re/` is not read as a regex — this is the exact shape whose omission was measured to ' +
          'fabricate hits out of every comment below it in `js-comment-mask.mjs`',
      );
      const arrow = "const f = (s) => /['\"]/.test(s);\nconst o = { code: 'AR_ONE' };\n";
      const aAt = arrow.indexOf('code:');
      ok(
        regexLiteralAt(arrow, arrow.indexOf("/['")) !== -1 && enclosingOpeners(arrow, [aAt]).get(aAt).kind === 'bracket',
        'a regex in an ARROW BODY is read as division — `=>` ends in `>`, and the character before the `>` ' +
          'is what separates an arrow from a comparison',
      );
    }

    // ⑨ ⚠️ THE UNDECIDABLE POSITIONS, pinned as DIVISION so the conservative
    //    choice is a decision on the record rather than an accident. These are
    //    the positions `SCANNER_LITERAL_BLIND_SPOTS.regexRecogniser` counts; if
    //    a future card decides one of them the other way, this is where the
    //    change has to be argued, and the counts there are the evidence.
    {
      ok(
        regexLiteralAt('if (x) /re/.test(y);', 7) === -1,
        'a `/` after `)` is read as a REGEX. It is undecidable without parser state, and reading it as a ' +
          'literal skips a span that `(a + b) / 2` does not have — 45 of them on this tree, all arithmetic',
      );
      ok(
        regexLiteralAt('if (x) { f() }\n/re/.test(y);', 15) === -1,
        'a `/` after `}` is read as a REGEX — same undecidability, same conservative answer',
      );
      ok(
        regexLiteralAt('const el = <Ctx.Provider>{x}</Ctx.Provider>;', 28) === -1,
        'the `/` of a JSX CLOSING TAG is read as a regex. `.tsx` is in this gate\'s population, and ' +
          '`</div>` puts a `/` after `<` in something that is not an expression at all',
      );
    }

    // ⑩ ⭐ THE SIBLING RECOGNISER, pinned against this one rather than described.
    //    `js-comment-mask.mjs` answers the same question for a different
    //    consumer; the two are supposed to AGREE everywhere except the three
    //    undecidable positions, where they fail in deliberately opposite
    //    directions. A copy that drifts is the failure this pin exists for.
    {
      const agreeing = [
        "x = /['\"]/.test(s);",
        'function f(s) { return /[`]/.test(s); }',
        'a / b / c',
        'x = y / 2 / z',
        'arr[0] / n',
      ];
      for (const src of agreeing) {
        const mask = scanSource(src);
        const mine = [...src].map((c, i) => (c === '/' && regexLiteralAt(src, i) !== -1 ? i : -1)).filter((i) => i >= 0);
        // The masker flags a regex's BODY as literal, so the byte after an
        // opening `/` is the tell it also saw a regex there.
        const theirs = [...src].map((c, i) => (c === '/' && mask.literal[i + 1] && !mask.comment[i] ? i : -1)).filter((i) => i >= 0);
        ok(
          JSON.stringify(mine) === JSON.stringify(theirs),
          `[#14742] the two regex recognisers disagree on ${JSON.stringify(src)} — this one says ` +
            `${JSON.stringify(mine)} and js-comment-mask.mjs says ${JSON.stringify(theirs)}. They are two ` +
            'copies of one rule and are meant to differ ONLY at `)`, `}` and a bare `<`/`>`',
        );
      }
      // ...and the divergence itself, asserted rather than left to be
      // rediscovered as a bug: after `}` the masker says regex (right for a
      // masker, which fails safe by over-masking) and this one says division
      // (right for a scanner, which must never skip a span it invented). ⚠️ `)`
      // is NOT one of the divergences — both read it as division — and pinning
      // the wrong one of the three was caught here by this very case.
      const diverge = 'if (x) { f() }\n/re/.test(y);';
      ok(
        regexLiteralAt(diverge, 15) === -1 && scanSource(diverge).literal[16] === 1,
        '[#14742] the documented DIVERGENCE between the two recognisers is gone. If both now answer the ' +
          'same way after `}`, one of them changed its failure direction and the comment explaining why ' +
          'they differ is stale',
      );
    }
  }

  // ── [#16649] The published face: any published package's src/ is registered ──
  //
  // ⚠️ Every case here passes its OWN `publishedFaces`, because `reconcile`
  // defaults to none. That is deliberate: a case that inherited a live
  // enumeration would pass for reasons it never states, and the last case in
  // this battery is the one — and the only one — that holds the fixture
  // population against the repo's real one.
  battery("[#16649] Every published package's src/ is a ledger member, never classified away.");
  {
    const FACES = ['packages/core/src/', 'packages/spec/src/'];
    const specSite = { code: 'SPEC_ONLY_ONE', file: 'packages/spec/src/x.zod.ts', shape: 'classfield', door: 'none' };
    // A published package that is NOT spec — the region the widening added.
    const pubSite = { ...specSite, file: 'packages/core/src/a.ts' };
    // A member the enumeration leaves out (`private: true` on this tree:
    // packages/qa/*), and a published file that is not under `src/`.
    const privateSite = { ...specSite, file: 'packages/qa/dogfood/src/a.ts' };
    const nonSrcSite = { ...specSite, file: 'packages/core/scripts/a.ts' };
    const rowFor = (site, verdict, extra = {}) => ({ ...site, verdict, why: 'self-test', ...extra });
    const faceFindings = (site, verdict, extra) =>
      reconcile({
        sites: [site],
        declared: [rowFor(site, verdict, extra)],
        registered: new Set(),
        unresolved: [],
        publishedFaces: FACES,
      }).filter((f) => f.kind === 'spec-face-unregistered' || f.kind === 'published-face-unregistered');

    // ── The spec face keeps exactly the refusal it had ───────────────────────
    ok(faceFindings(specSite, 'pending-registration').length === 1,
      "a 'pending-registration' row for a packages/spec/src site is a face finding — no allowance there");
    ok(faceFindings(specSite, 'sandbox-authored').length === 1,
      "a 'sandbox-authored' row for a packages/spec/src site is a face finding");
    ok(faceFindings(specSite, 'foreign-vocabulary').length === 0,
      "a 'foreign-vocabulary' row for a packages/spec/src site is admitted");
    const tpl = { code: 'SPEC_*_FAILED', file: 'packages/spec/src/x.ts', shape: 'objlittemplate', door: 'none' };
    ok(faceFindings(tpl, 'runtime-pinned', { pin: 'scripts/check-dispatcher-error-vocabulary.mjs' }).length === 0,
      "a 'runtime-pinned' template under packages/spec/src is admitted — its pin is the registration proof");

    // ── ⭐ THE WIDENING. Before #16649 every one of these was zero, because the
    // refusal asked `file.startsWith('packages/spec/src/')` and nothing else.
    // These four are the assertions that would go quiet if the face silently
    // narrowed back to one package. ──────────────────────────────────────────
    ok(faceFindings(pubSite, 'sandbox-authored').length === 1,
      "a 'sandbox-authored' row OUTSIDE packages/spec/src but inside a published package's src/ is a finding — " +
        'the #16649 widening. If this is 0 the face has narrowed back to spec alone');
    ok(faceFindings(pubSite, 'sandbox-authored')[0].kind === 'published-face-unregistered',
      'the widened region reports its own finding kind — the spec face keeps `spec-face-unregistered`, so ' +
        "the ledger's prose about that kind stays true and the two regions stay distinguishable in output");
    ok(faceFindings(pubSite, 'boot-refusal').length === 1,
      "the RETIRED 'boot-refusal' verdict is refused inside the published face — a row reintroducing it reds " +
        'here as well as failing to type-check against CodeVerdict');
    ok(faceFindings(specSite, 'sandbox-authored')[0].kind === 'spec-face-unregistered',
      'the spec face still reports the kind it always did (control for the pair above)');

    // ── ⭐ Item 5's negative controls: the two surviving verdicts, and the
    // dated allowance, must NOT be refused in the widened region. A rule that
    // simply reddened everything unregistered would pass every assertion above
    // and delete these three. ────────────────────────────────────────────────
    ok(faceFindings(pubSite, 'foreign-vocabulary').length === 0,
      "'foreign-vocabulary' survives the widening OUTSIDE spec — 49 of this tree's 52 rows carry it");
    ok(faceFindings({ ...tpl, file: 'packages/core/src/t.ts' }, 'runtime-pinned',
      { pin: 'scripts/check-dispatcher-error-vocabulary.mjs' }).length === 0,
      "'runtime-pinned' survives the widening OUTSIDE spec");
    ok(faceFindings(pubSite, 'pending-registration').length === 0,
      "'pending-registration' OUTSIDE packages/spec/src is ALLOWED — the dated #8846 carve-out the header " +
        'grants. If this reds, the widening has been applied verbatim and two cards that are not this one ' +
        '(#8846, #9460) are being decided by it');

    // ── The face's own boundary: published, and `src/` ───────────────────────
    ok(faceFindings(privateSite, 'sandbox-authored').length === 0,
      "a private member's src/ is outside the face — it ships no dist, so the ruling's premise does not reach it");
    ok(faceFindings(nonSrcSite, 'sandbox-authored').length === 0,
      'a published package file outside src/ is outside the face (control for the prefix, not the package)');

    const [finding] = faceFindings(pubSite, 'sandbox-authored');
    ok(Boolean(finding) && finding.text.includes('#16404') && finding.text.includes(LEDGER_ZOD),
      'the face finding names the ruling and the ledger file — the remedy, not only the verdict');
    ok(faceFindings(specSite, 'pending-registration')[0].text.includes('#8846'),
      'the spec-face finding for a pending row says WHERE the allowance it is missing lives (#8846), so the ' +
        'author is not left comparing two prefixes by hand');

    // ── The allowance is the ONLY difference between the two verdict sets ────
    ok([...SPEC_FACE_VERDICTS].every((v) => PUBLISHED_FACE_VERDICTS.has(v)),
      'the published face admits everything the spec face admits');
    ok(
      [...PUBLISHED_FACE_VERDICTS].filter((v) => !SPEC_FACE_VERDICTS.has(v)).join(',') === 'pending-registration',
      'the two verdict sets differ by EXACTLY the dated #8846 allowance. A third member added here without a ' +
        'dated paragraph in the header is the silent carve-out the ruling refused',
    );

    // ── The enumeration ─────────────────────────────────────────────────────
    const fixture = {
      'a/package.json': '{"name":"@x/a"}',
      'b/package.json': '{"name":"@x/b","private":true}',
      'c/package.json': '{"version":"1.0.0"}',
      'd/package.json': 'not json at all',
      'e/package.json': '{"name":"@x/e","private":false}',
    };
    const derived = derivePublishedFaces({
      dirs: ['e', 'd', 'c', 'b', 'a'],
      readManifest: (rel) => fixture[rel],
    });
    ok(JSON.stringify(derived) === JSON.stringify(['a/src/', 'e/src/']),
      'derivePublishedFaces keeps named non-private members, drops private/unnamed/unparseable ones, and sorts — ' +
        `got ${JSON.stringify(derived)}`);

    // ── ⭐ The fixture population, held against the LIVE one. Without this the
    // whole battery could be green over a workspace the repo does not have. ──
    const live = derivePublishedFaces({
      dirs: workspacePackageDirs(ROOT),
      readManifest: (rel) => readFileSync(join(ROOT, rel), 'utf8'),
    });
    ok(live.length >= PUBLISHED_SOURCE_FACE_FLOOR,
      `the LIVE published face enumerates ${live.length} member(s), below the pinned floor of ` +
        `${PUBLISHED_SOURCE_FACE_FLOOR} — the production run refuses on this too, and both readings are the ` +
        'same enumeration');
    ok(FACES.every((f) => live.includes(f)),
      `this battery's fixture faces ${JSON.stringify(FACES)} are not all in the live enumeration — the cases ` +
        'above would be testing a population the repo does not have');
    ok(!live.some((f) => f.startsWith('packages/qa/dogfood/')),
      'packages/qa/dogfood is private on this tree, so the "outside the face" control above is a real member ' +
        'the enumeration really excludes, not an invented path');

    // ── The per-glob presence pin: the half the FLOOR structurally cannot do ──
    ok(emptyWorkspaceGlobs({
      readGlobs: () => ['packages/*', 'packages/plugins/*', '!packages/x'],
      expand: (g) => (g === 'packages/plugins/*' ? [] : ['a']),
    }).join(',') === 'packages/plugins/*',
      'a glob expanding to NOTHING is reported by name — losing a whole glob hides more members than ' +
        'any survivable floor can detect, so the count cannot be the detector');
    ok(emptyWorkspaceGlobs({
      readGlobs: () => ['!packages/gone'],
      expand: () => [],
    }).length === 0,
      'an EXCLUSION glob expands to nothing by definition and is not a finding (control)');
    ok(emptyWorkspaceGlobs({
      readGlobs: () => readWorkspaceGlobs(ROOT),
      expand: (g) => expandWorkspaceMembers(ROOT, g),
      awaiting: awaitingImportGlobs(ROOT),
    }).length === 0,
      'the LIVE workspace has a glob that expands to nothing — the production run refuses on this too');
    // [#25697] The awaiting-import excuse, narrow in every direction: only the
    // globs it names, only while the marker is absent, and only globs the live
    // workspace really declares (so the map cannot outlive the import unnoticed).
    ok(emptyWorkspaceGlobs({
      readGlobs: () => ['packages/*', 'ui/packages/*', 'zz-gone/*'],
      expand: (g) => (g === 'packages/*' ? ['a'] : []),
      awaiting: new Set(['ui/packages/*']),
    }).join(',') === 'zz-gone/*',
      'an empty glob the awaiting set names is excused; an empty glob it does not name is still reported by name');
    ok(emptyWorkspaceGlobs({
      readGlobs: () => ['ui/packages/*'],
      expand: () => [],
    }).join(',') === 'ui/packages/*',
      'with no awaiting set the same empty glob is a finding — the excuse is opt-in at the call site, never a default');
    {
      const liveGlobs = new Set(readWorkspaceGlobs(ROOT));
      const keys = Object.keys(WORKSPACE_GLOBS_AWAITING_IMPORT);
      ok(keys.every((g) => liveGlobs.has(g)),
        `every awaiting-import glob is one pnpm-workspace.yaml declares — stale keys: ` +
          `${keys.filter((g) => !liveGlobs.has(g)).join(', ') || 'none'}`);
      ok(keys.every((g) => typeof WORKSPACE_GLOBS_AWAITING_IMPORT[g] === 'string' && WORKSPACE_GLOBS_AWAITING_IMPORT[g].length > 0),
        'every awaiting-import entry carries a reason');
      ok(keys.sort().join() === 'ui,ui/apps/*,ui/examples/*,ui/packages/*',
        'the awaiting-import map holds exactly the four ui roots and nothing else');
      // Both states of the marker, on a scratch root: absent → the whole key
      // set is excused; present → nothing is, and the import commit meets the
      // refusal with no further edit here.
      const scratch = mkdtempSync(join(tmpdir(), 'dispatcher-awaiting-'));
      try {
        ok(awaitingImportGlobs(scratch).size === keys.length,
          'with the marker absent, every awaiting-import glob is excused');
        mkdirSync(join(scratch, 'ui'), { recursive: true });
        writeFileSync(join(scratch, 'ui', 'package.json'), '{"name":"object-ui-monorepo","private":true}\n');
        ok(awaitingImportGlobs(scratch).size === 0,
          'with the marker present, nothing is excused — the excuse voids itself at the import');
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
      ok(existsSync(join(ROOT, AWAITING_IMPORT_MARKER)) === (awaitingImportGlobs(ROOT).size === 0),
        'the live reading agrees with the live marker');
    }
    // [#17145] The same expansion, shown to be the MANIFEST-filtered one and not
    // the raw directory listing. Without this the two could drift apart again
    // silently, which is the whole defect: a glob resolving only to category
    // directories is a lost population, and the raw expansion calls it healthy.
    ok(expandWorkspaceMembers(ROOT, 'packages/*').length < expandWorkspaceGlob(ROOT, 'packages/*').length,
      'packages/* resolves to directories that carry no manifest, so the manifest filter is load-bearing here ' +
        '— if these two ever agree, this case is no longer proving the pin counts members');
    ok(emptyWorkspaceGlobs({
      readGlobs: () => ['content/*'],
      expand: (g) => expandWorkspaceMembers(ROOT, g),
    }).join(',') === 'content/*',
      'a LIVE glob resolving only to manifest-less directories (content/blog, content/docs) is reported by ' +
        'name — before #17145 the raw expansion accepted it silently, which is how members can move one ' +
        'level deeper with pnpm-workspace.yaml left behind and nothing red');
    // [#17145] The measurement that says the floor alone is not enough, held
    // against the live tree — and computed on the PUBLISHED population, which is
    // the one PUBLISHED_SOURCE_FACE_FLOOR is a floor on. Computing it on
    // directories (88/31) compares the margin of one quantity against the floor
    // of another and the agreement is coincidental.
    {
      const readManifest = (rel) => readFileSync(join(ROOT, rel), 'utf8');
      const perGlob = readWorkspaceGlobs(ROOT)
        .filter((g) => !isExclusionGlob(g))
        .map((g) => derivePublishedFaces({ dirs: expandWorkspaceMembers(ROOT, g), readManifest }).length);
      const total = perGlob.reduce((a, b) => a + b, 0);
      // The decomposition has to BE the floor's population, or the margin below
      // is arithmetic over a set nothing else reads. Two globs overlapping would
      // double-count here and inflate it; `live` is deduplicated, this is not.
      ok(total === live.length,
        `the per-glob published counts sum to ${total} but the live published face enumerates ` +
          `${live.length} — the margin below would be computed over a population the floor never reads`);
      ok(total - Math.max(...perGlob) > PUBLISHED_SOURCE_FACE_FLOOR,
        `losing the largest workspace glob would leave ${total - Math.max(...perGlob)} published member(s), ` +
          `which is BELOW the floor of ${PUBLISHED_SOURCE_FACE_FLOOR} — if this ever flips, the floor really ` +
          'would catch a lost glob and PUBLISHED_SOURCE_FACE_FLOOR\'s docblock is stale. It is asserted in ' +
          'the direction that keeps the per-glob pin necessary, not in the direction that flatters the floor');
    }

    // Registration is the way out: a registered code derives no site at all.
    const { sites: none } = deriveSites({
      registered: new Set(['SPEC_ONLY_ONE']),
      files: [{ rel: 'packages/spec/src/x.zod.ts', source: `class E extends Error { readonly code = 'SPEC_ONLY_ONE'; }` }],
      readFile: () => '',
    });
    ok(none.length === 0, 'a registered code under packages/spec/src derives no site — the ledger row is the way out');
  }

  // ── [#15723] THE APIError ARGUMENT POSITION ────────────────────────────
  //
  // The shape with no `code` token near its value, so nothing else in either
  // gate can be leaned on if a case here stops running. Positive and negative
  // fixtures for every guard, plus the two-direction pin the card asks for:
  // an unregistered emitted member DERIVES a site, and registering it makes the
  // site go away.
  battery('[#15723] THE APIError ARGUMENT POSITION: the record is the stamp.');
  {
    const REL = 'packages/plugins/plugin-auth/src/a.ts';
    const derive = (source, reg = registered) =>
      deriveSites({ registered: reg, files: [{ rel: REL, source }], readFile: () => '' });
    const argSites = (source, reg) => derive(source, reg).sites.filter((s) => s.shape === 'apierrorarg');
    const argUnresolved = (source, reg) =>
      derive(source, reg).unresolved.filter((u) => u.shape === 'apierrorarg');

    // ── bindingNames: the half that decides "is this object imported" ─────
    const names = (p) => [...bindingNames(p)].sort().join(',');
    ok(names('d') === 'd', 'bindingNames dropped a bare identifier binding');
    ok(names('{ a, b }') === 'a,b', 'bindingNames dropped an object-pattern binding');
    ok(names('[a, b]') === 'a,b', 'bindingNames dropped an array-pattern binding');
    ok(
      names('{ a: b }') === 'b',
      'bindingNames returned the PROPERTY of a renaming pattern instead of the local it binds',
    );
    ok(names('a as b') === 'b', "bindingNames dropped an import clause's `as` rename");
    ok(names('* as ns') === 'ns', 'bindingNames dropped a namespace import');
    ok(names('{ ...rest }') === 'rest', 'bindingNames dropped a rest element');
    ok(names('{ a = 1 }') === 'a', 'bindingNames was confused by a default value');
    ok(
      names('[{ x }, { y }]') === 'x,y',
      'bindingNames did not recurse into patterns nested inside an array pattern',
    );

    // ── importedBindings: the three declared spellings, and what is NOT one ─
    const imports = (src) => importedBindings(src);
    ok(imports(`import d from 'x';`).has('d'), 'importedBindings missed a default import');
    ok(
      imports(`import d, { a as b } from 'x';`).has('b') && imports(`import d, { a as b } from 'x';`).has('d'),
      'importedBindings missed half of a mixed default+named import clause',
    );
    ok(
      !imports(`import type { T } from 'x';`).has('T'),
      'importedBindings counted a TYPE-only import — a type cannot be the object of a value member expression',
    );
    ok(
      imports(`const { APIError, BASE_ERROR_CODES } = await import('@better-auth/core/error');`).has(
        'BASE_ERROR_CODES',
      ),
      'importedBindings missed the DYNAMIC destructured import — the spelling this card is about',
    );
    ok(imports(`const ns = await import('x');`).has('ns'), 'importedBindings missed a whole dynamic import');
    ok(
      imports(`const [{ APIError }, { TBL }] = await Promise.all([import('a'), import('b')]);`).has('TBL'),
      'importedBindings missed the Promise.all batched import form this repo uses',
    );
    ok(
      !imports(`const [{ a }, { b }] = await Promise.all([one(), two()]);`).has('a'),
      'importedBindings treated an ordinary Promise.all as an import — the argument list is read, not assumed',
    );

    // ── POSITIVE: every spelling that must derive a site ──────────────────
    const positives = {
      'static import': `import { TBL } from 'v';\nthrow APIError.from('CONFLICT', TBL.POS_ONE);`,
      'dynamic destructured import (the live spelling)':
        `const { APIError, TBL } = await import('@better-auth/core/error');\n` +
        `throw APIError.from(\n  'UNPROCESSABLE_ENTITY',\n  TBL.POS_ONE,\n);`,
      'the constructor': `import { TBL } from 'v';\nthrow new APIError('FORBIDDEN', TBL.POS_ONE);`,
      'a namespace import': `import * as vendor from 'v';\nthrow APIError.from('CONFLICT', vendor.POS_ONE);`,
      'a renamed named import': `import { BASE as TBL } from 'v';\nthrow APIError.from('CONFLICT', TBL.POS_ONE);`,
      'the Promise.all batched import':
        `const [{ APIError }, { TBL }] = await Promise.all([import('a'), import('b')]);\n` +
        `throw APIError.from('NOT_FOUND', TBL.POS_ONE);`,
    };
    for (const [what, source] of Object.entries(positives)) {
      const found = argSites(source);
      ok(
        found.length === 1 && found[0].code === 'POS_ONE',
        `apierrorarg derived ${JSON.stringify(found)} for ${what} — expected one site for 'POS_ONE'`,
      );
    }
    ok(
      argSites(`import { TBL } from 'v';\nthrow APIError.from('CONFLICT', TBL.POS_ONE);`)[0].file === REL,
      'an apierrorarg site is filed against the wrong file',
    );

    // ── ⭐ BOTH DIRECTIONS: the registration is what makes the site go away ─
    const live =
      `const { APIError, BASE_ERROR_CODES } = await import('@better-auth/core/error');\n` +
      `throw APIError.from(\n  'UNPROCESSABLE_ENTITY',\n  BASE_ERROR_CODES.USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL,\n);`;
    ok(
      argSites(live, new Set(['SOMETHING_ELSE'])).some(
        (s) => s.code === 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL',
      ),
      'the UNREGISTERED emitted vendor member derived no site — the gate would stay green exactly as it ' +
        'did before this shape existed',
    );
    ok(
      argSites(live, new Set(['USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL'])).length === 0,
      'the REGISTERED emitted vendor member still derived a site — registration must be the way out, or ' +
        'the gate reds on correctly registered code',
    );

    // ── NEGATIVE: what this shape must NOT claim ──────────────────────────
    const objLit = `throw APIError.from('CONFLICT', { code: 'OBJ_AT_ARG', message: 'x' });`;
    ok(argSites(objLit).length === 0, 'apierrorarg annexed an OBJECT LITERAL argument that is objlit\'s');
    ok(
      derive(objLit).sites.some((s) => s.code === 'OBJ_AT_ARG' && s.shape === 'objlit'),
      'the object literal at the argument position stopped being reported by objlit — guard ② hands it ' +
        'over, it does not drop it',
    );
    const bareId = `const rec = { code: 'BARE_AT_ARG', message: 'x' };\nthrow APIError.from('CONFLICT', rec);`;
    ok(argSites(bareId).length === 0, 'apierrorarg annexed a BARE IDENTIFIER argument');
    ok(
      derive(bareId).sites.some((s) => s.code === 'BARE_AT_ARG' && s.shape === 'objlit'),
      "the local record's own object literal stopped being reported — guard ② relies on objlit reading it",
    );
    ok(
      !argSites(`import { TBL } from 'v';\nthrow APIError.from('UNPROCESSABLE_ENTITY', TBL.POS_ONE);`).some(
        (s) => s.code === 'UNPROCESSABLE_ENTITY',
      ),
      'apierrorarg read ARGUMENT ZERO — the HTTP status name is better-call vocabulary, not an ADR-0112 code',
    );
    ok(
      argSites(`import { TBL } from 'v';\nthrow APIError.fromStatus('UNAUTHORIZED', { message: 'x' });`).length === 0,
      'the anchor matched APIError.fromStatus — it takes a BODY, not a code record',
    );
    ok(
      argSites(`import { TBL } from 'v';\nthrow new APIError('FORBIDDEN');`).length === 0,
      'apierrorarg claimed something at a call with no second argument',
    );
    ok(
      argSites(`import { TBL } from 'v';\nthrow OtherError.from('CONFLICT', TBL.POS_ONE);`).length === 0,
      'the anchor matched a call that is not APIError',
    );
    ok(
      deriveSites({
        registered,
        files: [{ rel: REL, source: `// throw APIError.from('CONFLICT', TBL.POS_ONE);\nexport const x = 1;` }],
        readFile: () => '',
      }).sites.length === 0,
      'a call written inside a COMMENT derived a site — the vendor idiom is quoted in this repo\'s docblocks',
    );
    ok(
      argSites(`import { TBL } from 'v';\nthrow APIError.from('C', TBL.POS_ONE, { 'x-a': '1' });`).some(
        (s) => s.code === 'POS_ONE',
      ),
      'a third (headers) argument stopped the shape reading argument one',
    );

    // ── The two LOUD declines: reported as unresolved, never dropped ──────
    const foreignObject = `throw APIError.from('FORBIDDEN', ERR.SOME_MEMBER);`;
    ok(argSites(foreignObject).length === 0, 'a member on a NON-imported object was claimed as a code');
    ok(
      argUnresolved(foreignObject).length === 1 &&
        argUnresolved(foreignObject)[0].reason === 'vendor-member',
      'a member on a NON-imported object was dropped SILENTLY — guard ③ must fail loud, because at this ' +
        'position no other pattern in either gate has a `code` token to fall back on',
    );
    const lowerMember = `import { TBL } from 'v';\nthrow APIError.from('FORBIDDEN', TBL.notFound);`;
    ok(argSites(lowerMember).length === 0, "a member outside ADR-0112 D1's value space was claimed as a code");
    ok(
      argUnresolved(lowerMember).length === 1 && argUnresolved(lowerMember)[0].reason === 'vendor-member',
      'a member outside the value space was dropped SILENTLY — guard ④ must fail loud too, or a table ' +
        'whose keys are not codes hides the one key that is',
    );
    ok(
      reconcile({
        sites: [],
        declared: [],
        registered,
        unresolved: argUnresolved(foreignObject),
        declaredHelpers: [],
      }).some((f) => f.kind === 'unresolved-constant' && /APIError/.test(f.text)),
      'a vendor-member unresolved produced no finding in reconcile — an unresolved nobody reports is the ' +
        'silence this shape exists to end',
    );

    // ── The census is INTERNALLY consistent, so the printed bounds cannot
    //    quote a decomposition that does not add up ─────────────────────────
    const c = APIERROR_ARGUMENT_POSITION_CENSUS;
    const byClass = Object.values(c.secondArgumentByClass).reduce((a, b) => a + b, 0);
    ok(
      byClass === c.candidateCalls,
      `APIERROR_ARGUMENT_POSITION_CENSUS classes sum to ${byClass} but ${c.candidateCalls} candidate calls ` +
        'are claimed — the printed bound would decompose a population it never measured',
    );
    ok(
      c.memberOnImportedBinding + c.memberOnUnknownObject === c.secondArgumentByClass.memberExpression,
      'the census splits the member expressions into a total that is not the member-expression count',
    );
    ok(
      c.newSites === 0 && c.siteWhenDeregistered === 1,
      'the census no longer records BOTH directions — `newSites: 0` alone reads as "nothing here", and ' +
        'the whole point is that the zero is a REGISTRATION, not an absence',
    );
    ok(
      /@ [0-9a-f]{7,40}$/.test(c.measuredOn),
      'APIERROR_ARGUMENT_POSITION_CENSUS.measuredOn names no commit — a count without the tree it was ' +
        'taken against is not a reading',
    );
  }

  // ── The floor: every declared battery RAN, and ran its cases (#13489) ───
  //
  // Evaluated after every battery has had its chance and BEFORE the verdict, so
  // the success line below can only be printed by a run in which the set of
  // batteries that registered assertions EQUALS the set declared. A set
  // difference names WHICH battery stopped; a count says only that something did.
  const floorFailure = (message) => {
    fail.push(message);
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
  }

  if (fail.length) {
    console.error('check-dispatcher-error-vocabulary --self-test FAILED:');
    for (const f of fail) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(
    `check-dispatcher-error-vocabulary --self-test: ${Object.keys(samples).length} shapes ` +
    `+ ${cases} assertions OK (vocabulary + #9098 door typing)`,
  );
  selfTestReachedVerdict = true;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
      const selfTestCode = selfTest();
      if (!selfTestReachedVerdict) {
          console.error(
              '\n✗ check-dispatcher-error-vocabulary self-test: selfTest() returned without reaching its verdict,\n'
                  + 'so no success line was printed. Exiting 0 here would report a self-test\n'
                  + 'that never finished as a self-test that passed.\n',
          );
          process.exit(1);
      }
      return selfTestCode;
  }

  const readFile = (abs) => readFileSync(abs, 'utf8');
  const ledger = parseLedgerCodes(readFileSync(join(ROOT, LEDGER_ZOD), 'utf8'));
  const standard = parseStandardCodes(readFileSync(join(ROOT, STANDARD_CODES), 'utf8'));
  const registered = new Set([...ledger, ...standard]);

  const files = [];
  for (const { rel, abs } of walkSources(join(ROOT, SCAN_ROOT), ROOT)) {
    files.push({ rel, source: readFile(abs) });
  }

  const packageDirs = parsePackageDirs(
    [...walkManifests(join(ROOT, SCAN_ROOT), ROOT)].map(({ rel, abs }) => ({ rel, source: readFile(abs) })),
  );

  const { sites, unresolved } = deriveSites({ registered, files, readFile, packageDirs });
  const declarationSource = readFileSync(join(ROOT, DECLARATION), 'utf8');
  const declared = parseDeclaration(declarationSource);
  const declaredHelpers = parseUnresolvedHelpers(declarationSource);

  // [#16649] The published face, derived live and floor-checked BEFORE it is
  // used. An enumeration that came back short would turn the refusal off for
  // the packages it dropped and print the same green line as a complete one, so
  // this refuses rather than reports: a population this gate cannot vouch for
  // is not a population it will guard silently.
  const publishedFaces = derivePublishedFaces({
    dirs: workspacePackageDirs(ROOT),
    readManifest: (rel) => readFile(join(ROOT, rel)),
  });
  if (publishedFaces.length < PUBLISHED_SOURCE_FACE_FLOOR) {
    throw new Error(
      `the published face enumerated ${publishedFaces.length} published member(s), below the pinned ` +
        `floor of ${PUBLISHED_SOURCE_FACE_FLOOR}. Either pnpm-workspace.yaml's packages: block moved, a ` +
        `manifest stopped parsing, or the members really did shrink — the first two turn this gate's ` +
        `refusal off for whatever fell out, and the third is a repo change that should move the floor ` +
        `deliberately. ⛔ Do not lower the floor to pass.`,
    );
  }
  // The half the floor cannot do: a whole glob going empty hides far more
  // members than any survivable floor can detect (see PUBLISHED_SOURCE_FACE_FLOOR).
  const emptyGlobs = emptyWorkspaceGlobs({
    readGlobs: () => readWorkspaceGlobs(ROOT),
    expand: (glob) => expandWorkspaceMembers(ROOT, glob),
    awaiting: awaitingImportGlobs(ROOT),
  });
  if (emptyGlobs.length > 0) {
    throw new Error(
      `pnpm-workspace.yaml declares ${emptyGlobs.length} glob(s) that expand to NO member: ` +
        `${emptyGlobs.join(', ')}. Every member under such a glob is invisible to this gate's published ` +
        `face, so its refusal is off for all of them — and the member COUNT cannot show it, because a ` +
        `floor low enough to survive ordinary churn is lower than the largest glob. Either the directory ` +
        `moved and the glob should follow it, or the category is empty and the glob should be deleted. ` +
        `⛔ Do not silence this by lowering the floor — the floor never saw it.`,
    );
  }

  const findings = reconcile({
    sites,
    declared,
    registered,
    unresolved,
    declaredHelpers,
    publishedFaces,
  });

  // [#9098] The door-typing half. `walkSources` skips the door file only if it
  // is a test or the declaration — it is neither, so read it from the scanned
  // set and fall back to disk rather than assuming either.
  const doorEntry = files.find((f) => f.rel === REST_DOOR_FILE);
  const doorAbs = join(ROOT, REST_DOOR_FILE);
  const doorSource = doorEntry?.source ?? (existsSync(doorAbs) ? readFile(doorAbs) : null);
  findings.push(...checkDoorTyping({ doorSource, files }));

  const pending = declared.filter((d) => d.verdict === 'pending-registration');
  const specSites = sites.filter((s) => faceFor(s.file, publishedFaces) === 'spec');
  const publishedSites = sites.filter((s) => faceFor(s.file, publishedFaces) === 'published');
  // What is standing on the dated allowance TODAY. Printed rather than
  // ratcheted: the number is how a reader answers "is #8846 still owed" from a
  // run instead of from a comment's date.
  const onAllowance = declared.filter(
    (d) => d.verdict === 'pending-registration' && faceFor(d.file, publishedFaces) === 'published',
  );
  const bounds =
    `  scope: ${files.length} non-test source files under ${SCAN_ROOT}/; ` +
    `${registered.size} registered codes (${ledger.size} ledger + ${standard.size} standard); ` +
    `${sites.length} unregistered code-stamping site(s) found; ${declared.length} classified.\n` +
    `  [#16649] the published face: ${publishedFaces.length} published member(s), each contributing its ` +
    `src/ (floor ${PUBLISHED_SOURCE_FACE_FLOOR}, and every workspace glob checked to hold at least one ` +
    `manifest-carrying member — the floor ` +
    `alone cannot see a lost glob), holding ${publishedSites.length} stamp site(s); plus the stricter ` +
    `spec face, ${specSites.length} site(s) under ${SPEC_SOURCE_FACE}. Every one of them is ` +
    `'foreign-vocabulary' or 'runtime-pinned' — any other verdict there is a finding: those trees ship in ` +
    `their package's dist, and the #16404 ruling makes the ledger the published face, door or no door.\n` +
    `  [#16649] the ONE exception, granted ${PENDING_REGISTRATION_ALLOWANCE.granted} by ` +
    `${PENDING_REGISTRATION_ALLOWANCE.grantedBy} and owed to ${PENDING_REGISTRATION_ALLOWANCE.owedTo}: ` +
    `${PENDING_REGISTRATION_ALLOWANCE.scope}. ${onAllowance.length} row(s) stand on it today ` +
    `(${PENDING_REGISTRATION_ALLOWANCE.grantedFor} the day it was granted)` +
    `${onAllowance.length === 0
      ? ' ⇒ NOTHING is using it: the allowance is discharged and the header paragraph granting it can come out.'
      : `: ${onAllowance.map((d) => d.code).sort().join(', ')}.`}\n` +
    `  door typing (#9098): ${REST_DOOR_FILE} checked for the typed author-side responder, the ` +
    `absence of a second \`sendError\`, and decided refusals bypassing it.\n` +
    `  the sandbox limb (author-thrown codes from metadata-app action code) is outside this scan ` +
    `by construction — see SANDBOX_AUTHORED_LIMB in ${DECLARATION}.` +
    `\n  kebab-case DIAGNOSTIC codes (e.g. '${KEBAB_DIAGNOSTIC_VOCABULARY.sample}', owned by `+
    `${KEBAB_DIAGNOSTIC_VOCABULARY.owner}) are a SEPARATE vocabulary, governed by `+
    `${KEBAB_DIAGNOSTIC_VOCABULARY.governedBy}: no grammar in this gate or in check:error-code-casing `+
    `admits a hyphen, so coverage of them is zero BY DECLARATION, not by accident — see `+
    `KEBAB_DIAGNOSTIC_VOCABULARY in this file, pinned by --self-test.` +
    `\n  [#13233] a code-carrying helper that stamps through an OBJECT LITERAL ({ code }) IS now in ` +
    `this gate's population — the \`objlithelper\` shape, guarded structurally (the enclosing bracket ` +
    `must be a \`{\`, and the identifier must be a parameter). With [#13226]'s class-method form, the ` +
    `card's live instance (Parser#error) is reached. What it cost on this tree: ` +
    `${OBJECT_LITERAL_CODE_HELPER_BLINDNESS.measured.callSitesNewlyReached} call sites, ` +
    `${OBJECT_LITERAL_CODE_HELPER_BLINDNESS.measured.newVerdictRows} new verdict rows, ` +
    `${OBJECT_LITERAL_CODE_HELPER_BLINDNESS.measured.unresolvedHelpers} helper(s) reducing to nothing ` +
    `(all classified in UNRESOLVED_CODE_HELPERS), ` +
    `${OBJECT_LITERAL_CODE_HELPER_BLINDNESS.measured.unregisteredWireCodesHiding} unregistered wire code(s) ` +
    `hiding. ⚠️ Its precision is lower than the assignment position's: ` +
    `${OBJECT_LITERAL_CODE_HELPER_BLINDNESS.measured.nonErrorCodeHelpersReached} of the ` +
    `${OBJECT_LITERAL_CODE_HELPER_BLINDNESS.measured.helpers} helpers reached carry no error code at ` +
    `all, and no sibling-key test separates them (measured). Still unseen: a \`code:\` fed by a ` +
    `lower-case LOCAL in an object literal, and the ANONYMOUS ARROW declaration form — see ` +
    `OBJECT_LITERAL_CODE_HELPER_BLINDNESS in this file, pinned by --self-test.` +
    `\n  [#13478] that lower-case-LOCAL remainder is now CENSUSED rather than merely declared, and it ` +
    `is EMPTY: of ${OBJECT_LITERAL_CODE_HELPER_BLINDNESS.localTwinCensus.candidatePositions} candidate ` +
    `positions, ${OBJECT_LITERAL_CODE_HELPER_BLINDNESS.localTwinCensus.alreadyCoveredByObjlitconst} are ` +
    `already objlitconst's and ${OBJECT_LITERAL_CODE_HELPER_BLINDNESS.localTwinCensus.newlyReached} would ` +
    `be newly reached, of which ${OBJECT_LITERAL_CODE_HELPER_BLINDNESS.localTwinCensus.reduce} reduce ` +
    `⇒ ${OBJECT_LITERAL_CODE_HELPER_BLINDNESS.localTwinCensus.newVerdictRows} verdict rows owed and ` +
    `${OBJECT_LITERAL_CODE_HELPER_BLINDNESS.localTwinCensus.unregisteredWireCodesHiding} unregistered ` +
    `wire code(s) hiding. So the widening is PREVENTIVE, not a live defect. ⚠️ The position is populated ` +
    `(${OBJECT_LITERAL_CODE_HELPER_BLINDNESS.localTwinCensus.reduceToEmptyByClass.runtimeValueLocal + OBJECT_LITERAL_CODE_HELPER_BLINDNESS.localTwinCensus.reduceToEmptyByClass.bindingWithoutDeclarator} ` +
    `value-position candidates); what is empty is the REDUCIBLE subclass. See localTwinCensus.`;
  const inline = INLINE_LITERAL_EXPRESSION_CENSUS;
  const inlineBound =
    `\n  [#13790] an INLINE literal EXPRESSION at an object-literal \`code:\` (a ternary or a \`||\`/\`??\` ` +
    `chain written at the stamp, every branch already a literal) IS now in this gate's population — the ` +
    `\`objlitexpr\` shape. It needs no resolver: \`literalCodeValues\` reduces the value text directly, and ` +
    `the ALL-OR-NOTHING rule is also the precision guard. Measured on this tree BEFORE it was written: of ` +
    `${inline.objectLiteralCodeTokens} \`code:\` tokens the shape's anchor reaches ${inline.anchorHits} (a bare ` +
    `quoted literal is refused by the regex itself, so #12925's kebab declaration is untouched); of those, ` +
    `${inline.notObjectLiteral} are not object literals (${inline.notObjectLiteralByClass.parameterList} ` +
    `parameter lists), ${inline.ownedBySibling.objlit + inline.ownedBySibling.objlitconst + inline.ownedBySibling.objlittemplate} ` +
    `are already a sibling shape's and ${inline.bareIdentifier} are a bare identifier, ` +
    `${inline.candidatesReachingReduction} reach the reduction and ${inline.declinedByReduction} decline ` +
    `(~${inline.declinedTypeAnnotation} of them type annotations) ⇒ ${inline.livePositions} live position(s), ` +
    `${inline.distinctValues} value(s), ${inline.newVerdictRows} verdict row(s) and ` +
    `${inline.unregisteredWireCodesHiding} unregistered WIRE code(s) hiding. So the widening is PREVENTIVE. ` +
    `⚠️ ${inline.typeAnnotationsSurviving} type-annotation position survives the guards — the cost ` +
    `\`objlithelper\` pays per value stamp is reached here and costs nothing. ` +
    `\n  [#14626/#14742] the shared textual scanners now carry a TEMPLATE-LITERAL mode ` +
    `(\`skipStringLiteral\` tracks \`\${ … }\` nesting instead of seeking a matching backtick) AND a ` +
    `REGEX-LITERAL mode (a \`/\` is read as a literal only where the grammar's \`InputElementRegExp\` ` +
    `goal applies) in all four primitives, and \`enclosingOpeners\` answers each position with WHICH of ` +
    `its two former \`undefined\`s applies. Over the ${SCANNER_LITERAL_BLIND_SPOTS.codePositions} ` +
    `\`code:\` tokens in the population the regex mode recovered ` +
    `${SCANNER_LITERAL_BLIND_SPOTS.newlyPlaced} positions ` +
    `(${inline.positionsRecoveredByRegexMode} of them at this shape's anchor) and surfaced ` +
    `${SCANNER_LITERAL_BLIND_SPOTS.unregisteredWireCodesSurfaced} unregistered wire code(s); ` +
    `${SCANNER_LITERAL_BLIND_SPOTS.filesStillDesynchronised} of ` +
    `${SCANNER_LITERAL_BLIND_SPOTS.filesScanned} files are left desynchronised and ` +
    `${inline.positionsBehindScannerDesync} position(s) at this anchor sit behind one. ` +
    `⚠️ Still a floor, for a smaller and measured reason: ` +
    `${SCANNER_LITERAL_BLIND_SPOTS.regexRecogniser.ambiguousReadAsDivision} \`/\` byte(s) whose goal ` +
    `symbol the preceding token cannot decide are read as DIVISION, of which ` +
    `${SCANNER_LITERAL_BLIND_SPOTS.regexRecogniser.ambiguousThatWereRegexLiterals} are regex literals, ` +
    `and the recogniser diffs ${SCANNER_LITERAL_BLIND_SPOTS.regexRecogniser.fabricated} fabricated / ` +
    `${SCANNER_LITERAL_BLIND_SPOTS.regexRecogniser.missed} missed against the TypeScript parser — see ` +
    `SCANNER_LITERAL_BLIND_SPOTS.regexRecogniser. ` +
    `See INLINE_LITERAL_EXPRESSION_CENSUS in this file, pinned by --self-test.`;
  const api = APIERROR_ARGUMENT_POSITION_CENSUS;
  const apiBound =
    `\n  [#15723] the ARGUMENT POSITION of ${api.anchor} IS now in this gate's population — the ` +
    `\`apierrorarg\` shape. \`APIError.from\` copies the record's \`code\` onto the body, so the ARGUMENT ` +
    `is the stamp, and a member expression on an IMPORTED code table names the code in the member. It is ` +
    `the first stamp position with no \`code\` token near its value, so every \`code\`-anchored pattern in ` +
    `this gate AND in check:error-code-casing was structurally blind to it — no site and no unresolved, ` +
    `the one silence the "REPORTED, never dropped" bound cannot notice. Measured on ${api.measuredOn}: ` +
    `${api.candidateCalls} candidate call(s) in ${api.files} file(s); argument one is an object literal in ` +
    `${api.secondArgumentByClass.objectLiteral} (already objlit/objlitconst's), a bare identifier in ` +
    `${api.secondArgumentByClass.bareIdentifier} (a local record whose own object literal they read) and ` +
    `a member expression in ${api.secondArgumentByClass.memberExpression} ` +
    `(${api.memberOnImportedBinding} on an imported binding, ${api.memberOnUnknownObject} not) ` +
    `⇒ ${api.newSites} new site(s), ${api.newVerdictRows} verdict row(s), ${api.newUnresolved} unresolved ` +
    `and ${api.unregisteredWireCodesHiding} unregistered wire code(s) hiding. ⭐ Read that ` +
    `${api.newSites} beside siteWhenDeregistered=${api.siteWhenDeregistered}: the one live member ` +
    `(${api.liveMember}, ${api.liveMemberFile}) IS registered, and deleting its ledger entry from disk now ` +
    `derives the site where this gate used to exit 0. Registration per EMITTED MEMBER, never by importing ` +
    `the vendor's table — a vocabulary this repo does not own must not become its accept set. ` +
    `⚠️ Bounded: a code the VENDOR emits from inside its own lanes is written in no source here, so no ` +
    `scan reaches it; closing that needs a declared, audited vendor allow-list and is a separate decision ` +
    `about the accept set. See APIERROR_ARGUMENT_POSITION_CENSUS in this file, pinned by --self-test.`;

  if (argv.includes('--report')) {
    console.log('Derived sites (code / shape / file):');
    for (const s of sites) {
      const row = declared.find((d) => key(d) === key(s));
      console.log(`  ${s.code.padEnd(40)} ${s.shape.padEnd(11)} ${row ? row.verdict : 'UNCLASSIFIED'}  ${s.file}`);
    }
    console.log(`\nPending ledger registration (#8846's input): ${pending.length}`);
    for (const p of [...new Set(pending.map((d) => d.code))].sort()) {
      const doors = [...new Set(pending.filter((d) => d.code === p).map((d) => d.door))].join(',');
      console.log(`  ${p.padEnd(40)} door=${doors}`);
    }
    console.log(`\n${bounds}${inlineBound}${apiBound}`);
  }

  if (findings.length) {
    console.error(`\ncheck-dispatcher-error-vocabulary: ${findings.length} finding(s)\n`);
    for (const f of findings) console.error(`  [${f.kind}] ${f.text}\n`);
    console.error(bounds + inlineBound + apiBound);
    process.exit(1);
  }

  console.log(
    `check-dispatcher-error-vocabulary: OK — ${sites.length} unregistered code-stamping site(s), all classified; ` +
      `${new Set(pending.map((d) => d.code)).size} awaiting a ledger entry (#8846).`,
  );
  console.log(bounds + inlineBound + apiBound);
}

// Exports bindings, so an import for those exports alone must run nothing (#10667).
if (isEntrypoint(import.meta.url)) {
  main();
}
