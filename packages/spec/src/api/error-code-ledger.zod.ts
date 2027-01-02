// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Error-Code Ledger (ADR-0112 D3).
 *
 * The top-level `error.code` vocabulary is two-tier:
 *
 * 1. **Standard catalog** — `StandardErrorCode` (`errors.zod.ts`): a small,
 *    closed set with platform-wide HTTP semantics. It does NOT grow when a
 *    service invents a code.
 * 2. **Registered extension codes** — THIS ledger: every service-specific code
 *    a route may put in `error.code`, registered under its owning package.
 *
 * `ErrorCode` (exported below) is the union, and is what `ApiErrorSchema.code`
 * validates against. An unregistered code fails schema parse — which fails the
 * envelope conformance suites — which fails CI. That friction is the point
 * (ADR-0112: "no silent fourth state" for error codes, per ADR-0049/0078).
 *
 * ## Scope: THIS ledger registers framework packages only (#4805)
 *
 * Every owner key below is a package published from this repository, and that
 * is a RULE — not an accident of the current list, and not something a reader
 * should have to infer by scanning the package names. A downstream product
 * repo (`objectstack-ai/cloud`, or any product built on the platform) does
 * **not** register its codes here. It maintains its OWN ledger, in its own
 * repo, and composes the validation itself:
 *
 * 1. **shape** — `envelopeViolations(body)` (`contract.zod.ts`), and
 * 2. **vocabulary** — `code ∈ StandardErrorCode ∪ <its own ledger>`, which
 *    `makeApiErrorSchema(<its own ledger>)` (`contract.zod.ts`) gives as a
 *    single parse instead of the two-step assertion.
 *
 * The deployed wire vocabulary stays closed and checkable either way — which
 * is what ADR-0112's "no silent fourth state" asks for. It never asked for
 * every entry to live physically in one file.
 *
 * Why federated rather than admitting downstream entries (maintainer ruling on
 * #4805, 2026-08-03, re-confirmed 2026-08-09; raised from cloud#930/#944):
 *
 * - **A commercial vocabulary does not belong in an Apache-2.0 spec.** The
 *   codes worth registering are precisely the product-specific ones (billing
 *   and plan-gating states, control-plane provisioning refusals), and
 *   registering them here would have the OSS spec enumerate a closed-source
 *   product's states under package names absent from this distribution.
 * - **Cadence mismatch breeds bypass.** A downstream code arrives with a
 *   downstream feature; making each one cost a cross-repo PR plus a pin bump
 *   pushes authors toward reusing a semantically wrong existing code, which is
 *   less visible than inventing one.
 *
 * The corollary for THIS file: a PR adding an owner key for a package that is
 * not published from this repository is out of scope by construction — the
 * fix for that need is a ledger in the owning repo, composed as above. The
 * one thing a downstream repo must NOT do is emit a code registered nowhere:
 * that is the silent fourth state, wherever the ledger lives.
 *
 * ## Registering a new code
 *
 * Add it to your package's entry (create the entry if your package has none —
 * a framework package; see the scope rule above if yours ships from another
 * repo), SCREAMING_SNAKE (`^[A-Z][A-Z0-9_]*$` — lint-enforced by
 * `error-code-ledger.test.ts`), with a trailing `//` comment when the name
 * alone doesn't carry the meaning. Prefer a domain prefix for anything not
 * self-evidently global (`ATTACHMENT_*`, `APPROVAL_*`, `SETTINGS_*`). If the
 * condition is generic (not found / permission / validation / rate limit),
 * use the standard catalog instead of registering a synonym.
 *
 * Since #8211 (adjudicated 2026-08-12, option C) that last sentence is
 * MECHANICAL, not prose: the admission gate (`error-code-ledger.test.ts`)
 * refuses a new code that {@link standardSynonymOf} maps to a standard-catalog
 * member, unless the code carries a {@link STANDARD_SYNONYM_WAIVERS} entry
 * recording why it stays and which member it shadows. Four synonyms had
 * accumulated by the time the rule got teeth precisely because nothing was
 * checking; they (plus a fifth the detector surfaced on landing) are
 * grandfathered via waivers below — their wire values are unchanged, and
 * consolidating any of them onto its standard member is a deliberate wire
 * change DEFERRED by the #8211 adjudication (option B) until a specific code
 * has a measured victim.
 *
 * One rule, two doors (#8087, completed by #9106): registration here is the
 * ADMISSION door — what the vocabulary may contain. The DISPATCHER door is
 * gated (#8087, option B-as-a-gate, maintainer 2026-08-12:
 * `check:dispatcher-error-vocabulary` sweeps its producers) and, since the
 * #9106 ruling (maintainer 2026-08-16), NARROWS exactly as the REST door
 * always has: `resolveThrownHttpError` (`@objectstack/types`) answers `code`
 * (a member of this union) for `error.code` at BOTH doors, and a producer's
 * unregistered spelling is demoted to the wire's `declaredCode` — the open,
 * author-authored channel `ApiErrorSchema` declares for it. Both doors state
 * the same rule: a code either IS the standard member for its condition, or it
 * is registered here — and if it merely re-spells a standard member, that
 * registration is a recorded waiver, never drift. A code registered NOWHERE
 * (a tenant app's own spelling) still reaches the wire, in `declaredCode`.
 *
 * ## Door or no door — every code that ships in `dist` is registered (#16404)
 *
 * Ruled by the director seat (decision batch #62, 2026-09-07, option D;
 * maintainer 「同意」): **the published contract face for error codes is THIS
 * ledger together with `StandardErrorCode`.** Any `code` that ships in a
 * package's `dist` is registered here whether or not an HTTP door can ever
 * answer with it — a thrown value's `code` is what a consumer's
 * `catch (e) { switch (e.code) }` pins, and once shipped it cannot be renamed
 * without breaking that consumer. Registering a code widens this face and is
 * therefore a Clause-② change, door or no door; a code present in `dist` and
 * absent here is a protocol gap, not a tier question.
 *
 * ONE shape, no second list: a `door: 'none'` code is a row like any other —
 * the string under the package that stamps it, and a comment that states its
 * `status` and the reachability reading ("no HTTP door on this tree; the
 * thrown value is the boundary"). Until commit 44c917a47 the dispatcher vocabulary
 * (`packages/runtime/src/dispatcher-error-vocabulary.ts`) carried a
 * `boot-refusal` verdict that recorded that same reachability for the codes
 * NOT yet registered; it is RETIRED, because the gate below now refuses it —
 * and every verdict like it — under any published package's `src/`. The one
 * verdict that still parks a site there is `pending-registration`, and only
 * outside `packages/spec/src/**`, under the dated allowance spelled out below.
 * So a `door: 'none'` code has no resting place short of a row here, and the
 * ratchet is the one `pending-registration` already had: a row here makes the
 * site vanish from that scan. What registration changes
 * for such a code is the face,
 * not the wire: nothing demotes today, and if a door ever does answer with
 * it, `error.code` carries the specific code instead of the status-derived
 * member plus `declaredCode`. The `declaredCode` demotion (#9106) stays for
 * genuinely unknown / third-party spellings only.
 *
 * EVERY published package's `src/**` is held to this mechanically — commit 44c917a47
 * widened the rule from `packages/spec/src/**` alone, which is all #16449
 * could afford to measure. `check:dispatcher-error-vocabulary` refuses to
 * classify a stamp site under one as anything but `foreign-vocabulary` (a
 * different vocabulary that merely spells itself `code`) or `runtime-pinned`,
 * and the only way out is the row here. Under `packages/spec/src/**` that is
 * the whole rule, so a `pending-registration` row for a spec site is a finding
 * (`spec-face-unregistered`); outside it, a `pending-registration` row keeps a
 * named, dated allowance owed to #8846 and any OTHER verdict is a finding
 * (`published-face-unregistered`).
 *
 * A code emitted by several packages is listed once per emitting package —
 * the union dedupes; the per-package rows are provenance, not identity.
 *
 * Since #13353 that sentence has a mechanical half: the provenance gate
 * (`check:error-code-provenance`, `packages/spec/scripts/`) sweeps every
 * stamp site of a REGISTERED code in `packages/**` non-test source and fails
 * when the stamping package's own owner key does not list it. The admission
 * rules below never ask WHO emits, so before that gate an unlisted emitter was
 * invisible to every gate the repo has (three hand sweeps found the same class
 * three times: #7504, #13254, #13353). Two deliberate shapes are NOT rows and
 * are recorded in {@link PROVENANCE_WAIVERS} instead: a DOOR in another
 * package that names the wire vocabulary itself (`FLOW_DISABLED`,
 * `UPDATE_ID_MISMATCH` — see their rows' comments), and a shared constructor
 * package whose throw is served under another package's registration.
 *
 * ## Retiring a code
 *
 * A row whose last EMITTER is deleted comes out with it. The admission rules
 * below check casing, duplication and shadowing — never whether anyone still
 * throws the code — so a registered-but-unemittable row stays green forever
 * while promising a client a code no response can carry. That is ADR-0112's
 * "no silent fourth state" read backwards, and it is not hypothetical:
 * `OVERLAY_PERSISTENCE_FAILED` outlived its only producer by one PR (#5264
 * deleted `saveMetaItem`'s legacy raw-engine branch; #5783 unregistered the
 * code). Nor does a row need to LOSE its producer to be in this class — a
 * throw site whose error can never reach a response envelope was unemittable
 * from birth: `MONGODB_MULTI_TENANT_UNSUPPORTED` (registered by #3724,
 * unregistered by #8035) is a BOOT refusal — the CLI rethrows it pre-HTTP and
 * aborts, and the one request-reachable trigger sits inside a documented
 * best-effort catch that logs and continues. Its throw site and constant
 * (`MULTI_TENANT_UNSUPPORTED_CODE`, `@objectstack/driver-mongodb`) live on:
 * host boot matching is not wire vocabulary.
 * ⚠️ That SECOND ground is superseded by #16404 ("Door or no door" above): a
 * boot refusal that ships in `dist` is owed a row, so the codes left out or
 * retired on the "not wire vocabulary" reasoning were registrations owed
 * under the ruling, not re-argued per card — #16449 registered the nine
 * measured on its tree, and commit 613bfbd3d the fourteen `boot-refusal` rows
 * `dispatcher-error-vocabulary.ts` still carried, among them
 * `MONGODB_MULTI_TENANT_UNSUPPORTED` itself, back under
 * `@objectstack/driver-mongodb` with the #8035 removal reversed on the
 * record. What still retires a row is the FIRST ground only: no producer
 * left anywhere in `packages/**` source.
 * Before deleting a row, check that no producer remains repo-wide AND
 * that no consumer — including `objectui` and `cloud` — reads the literal;
 * tests that merely CONSTRUCT the code are not producers, and a test pinned to
 * a producerless code is pinning nothing (#4984's phantom-check family).
 *
 * Field-level codes (`FieldErrorSchema.code`, the `fields[]` array) are a
 * SEPARATE vocabulary and do not belong here — see #3977 (ADR-0112 D6).
 */

import { z } from 'zod';
import { StandardErrorCode, HttpStatusErrorCodeMap } from './errors.zod';
import { retiredStandardErrorCodeMessage } from './retired-error-codes';

export const ERROR_CODE_LEDGER = {
  '@objectstack/rest': [
    'ALREADY_REVERTED',
    'ANALYTICS_QUERY_FAILED',
    'APPROVAL_ACTIONS_FAILED',
    // [commit 30b1c636a] The eight rows below are the TEMPLATE-GENERATED members of the
    // family whose literal-spelled siblings (`APPROVAL_RECALL_FAILED`,
    // `APPROVAL_ACTIONS_FAILED`, `APPROVAL_REQUEST_GET_FAILED`,
    // `APPROVAL_REQUEST_LIST_FAILED`) were already registered: the approvals
    // route factories in `rest-server.ts` spell the terminal 500 catch's code
    // as `` `APPROVAL_${action.toUpperCase()}_FAILED` `` (`decisionRoute`,
    // `flowMoveRoute`, `threadRoute`), so a literal sweep could not see them
    // and they were skipped when the family landed. Emitted whenever the
    // approvals service throws an error `handleApprovalError`'s message-prefix
    // table does not map.
    'APPROVAL_APPROVE_FAILED',
    'APPROVAL_COMMENT_FAILED',
    'APPROVAL_REASSIGN_FAILED',
    'APPROVAL_RECALL_FAILED',
    'APPROVAL_REJECT_FAILED',
    'APPROVAL_REMIND_FAILED',
    'APPROVAL_REQUEST_GET_FAILED',
    'APPROVAL_REQUEST_INFO_FAILED',
    'APPROVAL_REQUEST_LIST_FAILED',
    'APPROVAL_RESUBMIT_FAILED',
    'APPROVAL_REVISE_FAILED',
    'BATCH_NOT_ATOMIC',
    'BATCH_TOO_LARGE',
    'BATCH_UNRESOLVED_REF',
    // [#8111] `respondSharingError`'s 409 arm — `revoke` on a rule-materialised
    // share (`source != 'manual'`), thrown by plugin-sharing's `sharing-service`
    // and documented at `content/docs/kernel/runtime-services/sharing-service.mdx`.
    // REGISTERED, not renamed: this is the value the arm has always put on the
    // wire, and #8111 converged its POSITION only. Consolidating it onto the
    // standard catalog's `RESOURCE_CONFLICT` would change what clients read, so
    // it is a deliberate wire change for the maintainer, filed separately —
    // exactly the shape this block's existing generic synonyms (`NOT_FOUND`,
    // `FORBIDDEN`, `INTERNAL`) already carry.
    'CONFLICT',
    'CONFLICTING_MAPPING',
    'DATASET_INVALID',
    'DELEGABLE_SCOPE_FAILED',
    'DUPLICATE_REQUEST',
    'EMAIL_SEND_FAILED',
    'ERR_BULK_RESULT_MISMATCH',
    'EXPLAIN_FAILED',
    'EXPORT_NOT_PERMITTED',
    'EXTERNAL_DATASOURCE_ERROR',     // introspection/connection-test refusal from the external-datasource service
    'EXTERNAL_IMPORT_ERROR',         // federated import refused (read-only store, missing remote table)
    // [#8846] ADR-0106 D6 tier 3: field-visibility grants for an object could
    // not be evaluated, so the schema is not served — `sendFieldVisibilityFault`
    // (`error-response.ts`) answers 503 with this code (503, not 500: the
    // condition is an unhealthy dependency and a retry is right). Reported by
    // the #8087 dispatcher-vocabulary gate; it reaches the REST door, and the
    // ledger is door-agnostic.
    'FIELD_VISIBILITY_UNRESOLVED',
    'FORBIDDEN',
    // [ADR-0159 ruled question 3 = A] The public address clash: a `form` write
    // that would leave the form open on a `/forms/SLUG` another form holds
    // (`formAddressClashRefusal`, `@objectstack/metadata-protocol`), 409.
    'FORM_ADDRESS_TAKEN',
    'FORM_NOT_FOUND',
    'FORM_RESOLVE_FAILED',
    'IMPORT_JOB_CREATE_FAILED',
    'IMPORT_JOB_INTERRUPTED',        // the `code` of an async import job whose worker went away in mid-run; a job's reason, never a response status
    'IMPORT_ROW_FAILED',
    'INTERNAL',
    'INVALID_REQUEST',
    'INVALID_STATE',
    'MAPPING_FORMAT_MISMATCH',
    'MAPPING_FORMAT_UNSUPPORTED',
    'MAPPING_NOT_FOUND',
    'MAPPING_TARGET_MISMATCH',
    'NOT_FOUND',
    'NOT_UNDOABLE',
    'OBJECT_API_DISABLED',
    'OBJECT_API_METHOD_NOT_ALLOWED',
    'OPENAPI_UNAVAILABLE',        // no OpenAPI spec bundled with this runtime
    'PACKAGE_DELETE_FAILED',
    'PACKAGE_DELETE_PARTIAL',        // uninstall left per-item failures behind; see error.details
    'PACKAGE_MANIFEST_INVALID',
    'PACKAGE_PUBLISH_FAILED',
    'PAYLOAD_TOO_LARGE',
    'PROJECT_NOT_FOUND',
    'PROJECT_PROVISIONING',       // project exists but is still provisioning
    'PROJECT_PROVISIONING_FAILED',
    'READ_BACK_FAILED',           // approval write recorded, but its read-back is filtered by the caller's org scope — the result envelope cannot be built; the write is NOT rolled back
    // Seven `REPORT*` rows here and two schedule rows further down
    // (`SCHEDULES_LIST_FAILED`, `SCHEDULE_DELETE_FAILED`) came out with their
    // only emitter, the saved-report `/reports` route family (#20102).
    'REQUEST_NOT_FOUND',
    'RESUME_FAILED',              // decision recorded but its flow run could not be resumed
    'RESUME_TARGET_LOST',         // the flow run behind the request no longer exists
    'RULE_DEFINE_FAILED',
    'RULE_DELETE_FAILED',
    'RULE_EVALUATE_FAILED',
    'RULE_GET_FAILED',
    'RULE_LIST_FAILED',
    'RULE_NOT_FOUND',
    'SHARES_LIST_FAILED',
    'SHARE_GRANT_FAILED',
    'SHARE_REVOKE_FAILED',
    'SUGGESTION_CONFIRM_FAILED',
    'SUGGESTION_DISMISS_FAILED',
    'SUGGESTION_LIST_FAILED',
    // [commit 30b1c636a] `POST /approvals/requests/:id/remind` inside the reminder
    // cool-down window — `handleApprovalError` (`rest-server.ts`) maps
    // plugin-approvals' `THROTTLED: …` throw (`approval-service.ts`,
    // `remind()`) to 429 with this code on the wire. The spec contract
    // (`contracts/approval-service.ts`) documents the rejection under this
    // name, so the value is contract vocabulary, not an incidental spelling.
    // Not a detector-flagged synonym of `RATE_LIMIT_EXCEEDED`, and kept
    // deliberately: the condition is a per-action business cool-down, not an
    // API quota.
    'THROTTLED',
    'UNAUTHORIZED',
    'UNSUPPORTED_TRANSFORM',
    'VALIDATION_FAILED',          // record-level validation; carries `fields[]` (#3977)
  ],
  '@objectstack/runtime': [
    // [#23367, ruling A] 400 on `POST /keys` (`domains/keys.ts`): the signing
    // asked for an `expires_at` further away than the API-key lifecycle
    // policy's ceiling (`api_key_max_expiry_days`, one year by default). Not a
    // VALIDATION_ERROR synonym: the body is well formed and the date is valid;
    // the policy refuses its distance, and the remedy (ask for a nearer date,
    // rotate before it) is the policy's own.
    'API_KEY_EXPIRY_TOO_LONG',
    // [#16041] `POST /analytics/query` / `/analytics/sql` refused a
    // `timeDimensions[].dateRange` string outside the closed date-range
    // vocabulary (`AnalyticsDateRangeSchema` in `data/analytics.zod.ts`,
    // derived from `DATE_RANGE_PRESETS`), or a value that is neither a
    // preset name nor a `[start, end]` array. Answered 400 by the runtime
    // door (`domains/analytics.ts` lifts the schema's own `invalid_union`
    // issue via `isAnalyticsDateRangeRefusalIssue`). Maintainer ruling,
    // decision batch #57 (option A, contract first): the arm used to be a
    // bare `z.string()` and an unparseable spelling silently matched EVERY
    // `Date`-typed row in driver-memory while reading as a single day on SQL.
    //
    // Not a VALIDATION_ERROR synonym, for the FLOW_* reason: the code names
    // the CONDITION — a window spelled outside the platform's one date-range
    // vocabulary — which is reported at two moments: here, at the schema
    // door, and by the drivers (#16322) when a host calls
    // `AnalyticsService.query` in-process past the schema. One condition,
    // one code, one wording (`analyticsDateRangeRefusalMessage`, the #5240
    // convention); `VALIDATION_FAILED` would say "malformed body" at one
    // moment and nothing a driver could speak at the other. Registered under
    // the door that names the wire vocabulary. #16322 landed that second
    // moment as ONE shared constructor in `@objectstack/core` rather than a
    // refusal per driver — so it carries a single PROVENANCE_WAIVERS entry for
    // that package below, not a row under each backend.
    'ANALYTICS_DATE_RANGE_UNRECOGNIZED',
    // [#16293] The AI-facing action doors refuse a call against an action
    // whose AUTHOR declared `ai.requiresConfirmation: true` when the request
    // does not carry the confirmation member as `true` — 428, the standard
    // catalog's "request is missing a required precondition" status, because
    // the request is VALID and merely incomplete: for a caller acting for a
    // person the identical call with the member set succeeds, and nothing about
    // server state changed. An AI service account is refused the same way
    // whatever it sends (ADR-0151 D3 rule 3): no retry of its own succeeds. Never
    // carries `status: 'failed'`: nothing dispatched, no action body ran, no
    // record was read or written.
    // Contract, including which request member and what `error.details` carries:
    // `AIActionConfirmation` / `ActionConfirmationRequiredDetails` in
    // `contracts/ai-service.ts`.
    //
    // ⛔ NOT a re-spelling of the standard catalog's `PRECONDITION_REQUIRED`,
    // and the distinction is why it is registered: that member says SOME
    // precondition is missing, which leaves a client unable to tell a
    // confirmation gate from a missing conditional header, and unable to build
    // the retry. This code says WHICH precondition — the human attestation on
    // this named action — which is the thing the caller acts on, exactly the
    // discrimination its `*_DISABLED` and `FLOW_*` neighbours make. The
    // platform's other confirmation gate,
    // `UNIQUE_SCOPE_CONFIRMATION_REQUIRED` (`@objectstack/cloud-connection`),
    // is a sibling in KIND only — it answers 409 and therefore sits beside
    // `RESOURCE_CONFLICT`, not beside this row's standard member, so it is no
    // precedent for choosing 428 over 409 here; that choice rests on the
    // condition described above and on nothing it did.
    //
    // Registered AHEAD of its producer by design — the `FLOW_INPUT_SCHEMA_INVALID`
    // split shape. The emitting half is the runtime's pre-dispatch check in
    // `action-execution.ts` (`invokeBusinessAction`), which decision batch #54
    // split into its own card, #15942; this row is the contract half landed by
    // #16293, and the door will assert this exact string by value. Those two
    // numbers are the point: a producerless row with no card behind it is the
    // "registered but unemittable" retirement class, and this one is a split,
    // not a residue. Registered HERE and not under a producing service for the
    // same reason as its `FLOW_*` neighbours: the action door, not the
    // predicate, is where the wire vocabulary is named.
    // Second emitter: the MCP `delete_record` and `delete_records` tools' gate
    // (`deleteConfirmationRefusal`, `packages/mcp/src/mcp-http-tools.ts`)
    // answers this code, 428, with the same `details` shape for every record
    // delete without the member, and for one a person had to confirm and did
    // not (`details.reason`); listed under `@objectstack/mcp` too. This
    // package's `dispatchRecordDelete` answers it for a request without the
    // approval's own `confirm: true`.
    'ACTION_CONFIRMATION_REQUIRED',
    // [ADR-0126 §8 item 2] a packaged ACTION this installation switched off,
    // refused at dispatch — the activation-ledger consult in
    // `action-execution.ts`, answered 409 by BOTH action doors (the REST
    // `/actions/:object/:action` route and the MCP `run_action` bridge, which
    // throws it with `status`/`code` declared so `resolveThrownHttpError`
    // serves the same envelope). Never carries `status: 'failed'`: nothing
    // dispatched.
    //
    // ⛔ NOT a re-spelling of `FLOW_DISABLED`, and the distinction is the point
    // of registering it: a `script` action refused under a code naming a flow
    // sends an operator hunting a flow that does not exist. It joins the
    // `*_DISABLED` family (`OBJECT_API_DISABLED`, `OBJECT_PACKAGE_DISABLED`,
    // `FLOW_DISABLED`) — each names WHICH thing is off, which is what an
    // operator acts on, and none of them is a synonym of `RESOURCE_CONFLICT`
    // in the detector's sense or in meaning.
    'ACTION_DISABLED',
    // [#46424] The two answers of a script action that reached its time limit,
    // both 500 (`sandbox/quickjs-runner.ts`), each with a `userMessage` in the
    // caller's language. They split on the one thing that decides whether the
    // action may be sent again, which the standard `TIMEOUT` does not say:
    //
    //   - `ACTION_TIMED_OUT`: stopped, and nothing it wrote is stored. Answered
    //     only when every write it asked for was in a transaction it opened and
    //     did not commit. Sending it again is safe for the data.
    //   - `ACTION_OUTCOME_UNKNOWN`: what it did may stand. It wrote outside a
    //     transaction of its own, its commit had gone out, or it had sent a mail
    //     or a timeline entry (`ctx.email.send`, `ctx.activity.append`), which no
    //     transaction can hold. Read the record before sending it again.
    'ACTION_OUTCOME_UNKNOWN',
    'ACTION_TIMED_OUT',
    // [#14451] `POST /packages/:id/duplicate` was handed a source that is not a
    // BASE — a code-loaded or platform/marketplace package. 422 from the
    // `/packages` door (`domains/packages.ts`), refused BEFORE the protocol
    // call so the target package record is not minted.
    //
    // ⛔ NOT a re-spelling of `WRITABLE_PACKAGE_REQUIRED`, and the distinction
    // is why it is registered: that code says "this package may not be WRITTEN
    // to", and its remedy is to use a writable package. Duplicate writes
    // nothing to its source, so a caller reading that code here hunts for a way
    // to make a code package writable — there is none, and it is not the point.
    // This code says the GESTURE does not apply to this source: ADR-0070 D4
    // duplicates a base's stored rows, a code package's metadata is delivered
    // as code, and the remedy is a base or an ADR-0005 overlay. Same predicate
    // (`isWritablePackage`), different consequence.
    'DUPLICATE_SOURCE_NOT_A_BASE',
    'EXPIRED_OR_REVOKED',         // share link
    // [#9415] the trigger door refused to dispatch a flow that is switched off
    // — `respondToFlowTrigger` (`domains/automation.ts`) reads the engine's
    // own `AutomationResult.code` and answers 409. Registered HERE and not
    // under the engine's package for the same reason FLOW_FAILED is: this
    // door, not the producer, is where the wire vocabulary is named. NOT a
    // synonym of `CONFLICT` in the detector's sense and not one in meaning
    // either — it names WHICH state conflicts, which is what an operator acts
    // on. Never carries `status`: nothing dispatched (#9378 row 3).
    // [#9446] Second EMITTER of the code: `POST /api/v1/actions/:object/:action`
    // answers the same 409 through `dispatchFlowAction`
    // (`packages/runtime/src/action-execution.ts`), reading the same
    // engine `AutomationResult.code` via the shared `classifyFlowRefusal`
    // table (`flow-dispatch-status.ts`) and serving the throw through
    // `errorFromThrown` — the two doors now state the same refusal the same
    // way. Provenance, not identity (see above).
    'FLOW_DISABLED',
    // [#8846] a flow that RAN and rejected — a deliberate business rejection,
    // served as a 400 (#3962) with the semantic code kept on the wire so
    // callers can branch on it; `/actions` serves the throw through
    // `errorFromThrown` (`action-execution.ts`). Reported by the #8087
    // dispatcher-vocabulary gate.
    'FLOW_FAILED',
    // [commit f90e82024] the definition-level input-schema refusal: a node's static
    // `config` violates the `inputSchema` its own flow definition declares, so
    // the engine refused to dispatch — nothing ran, nothing was written, and
    // the result carries NO `status` (the #9378 never-dispatched class, beside
    // FLOW_DISABLED / FLOW_NO_START_NODE). The guard's verdict is a pure
    // function of the flow definition (`validateNodeInputSchemas` reads
    // `node.inputSchema` against the static `node.config`; its variables
    // parameter is deliberately unused), so re-running it cannot change the
    // answer — ruled NON-RETRYABLE by #10025 (maintainer, 2026-08-20, Option B
    // taken whole): ONE refusal row carrying this code instead of
    // 1 + maxRetries identical `status: 'failed'` rows re-deriving a
    // certainty. Answered 422 like FLOW_NO_START_NODE — understood request,
    // existing flow, unexecutable definition — and deliberately distinct from
    // it: that one says the definition has nothing to dispatch, this one says
    // a node's config contradicts the schema the definition itself declares.
    // Not a VALIDATION_ERROR synonym: the REQUEST is well-formed — what fails
    // is the stored definition. Registered ahead of its producer by design
    // (the #10413 → #10576 split shape, applied to #10025 → commit f90e82024): the
    // emitting half — `execute()`'s catch short-circuiting before
    // `retryExecution` in `@objectstack/service-automation` — is #10025's,
    // blocked on this row, and asserts this exact string by value. Registered
    // HERE and not under the engine's package for the same reason as its
    // three FLOW_* siblings: the trigger door, not the producer, is where the
    // wire vocabulary is named.
    'FLOW_INPUT_SCHEMA_INVALID',
    // [#9415] the trigger door refused a flow whose stored definition has no
    // `start` node — there is nothing to dispatch, so the run never began.
    // Answered 422 by `respondToFlowTrigger`: understood request, existing
    // flow, unexecutable definition. Deliberately distinct from
    // FLOW_DISABLED — one is reversible operational state, the other an
    // authoring defect — and from FLOW_FAILED, which means the flow ran
    // (#9378 row 4).
    // [#9446] Second EMITTER of the code: `POST /api/v1/actions/:object/:action`
    // answers the same 422 through `dispatchFlowAction`
    // (`packages/runtime/src/action-execution.ts`), reading the same
    // engine classification via the shared `classifyFlowRefusal` table
    // (`flow-dispatch-status.ts`) and serving the throw through
    // `errorFromThrown` — the two doors now state the same refusal the same
    // way. Provenance, not identity (see above).
    'FLOW_NO_START_NODE',
    'INVALID_OR_EXPIRED',         // share-link token
    'NEEDS_PASSWORD',             // share link requires a password
    // [#22823] The data door's two exposure codes, stamped by `callData`'s
    // nested-relation walk (`refuseUnservedRelationTargets`,
    // `action-execution.ts`) when a condition's related object does not serve
    // `list`: 404 for `apiEnabled: false`, 405 with `allowed` for a whitelist.
    // Reached on the `query` fallback (no protocol service resolved) and on the
    // `aggregate` arm. The protocol path's answer for the same condition is
    // `@objectstack/metadata-protocol`'s row; `@objectstack/rest` keeps its own
    // rows for the addressed object. Provenance, not identity (see above).
    'OBJECT_API_DISABLED',
    'OBJECT_API_METHOD_NOT_ALLOWED',
    // [cloud#3814 D1] the runtime package doors refuse a package change, 409,
    // right after the caller's authorization and the walled-catalog refusal
    // (both still answer first) and before anything is written,
    // when the deployment declares several replicas on the Redis cluster
    // driver (`declaresMultiReplicaOnRedis`, `@objectstack/service-cluster`):
    // `POST /packages`, `PATCH /packages/:id/enable` and `/disable`,
    // `POST /packages/:id/duplicate` and `/ensure-customization`,
    // `PATCH /packages/:id` and `DELETE /packages/:id`
    // (`multi-replica-package-refusal.ts`), plus the flow and permission-set
    // clone doors when the copy would CREATE the source's paired
    // customization package (its App's pair, `pairOf`). Each change would reach only the serving
    // replica: the registry is read at boot and the enable/disable choice is
    // kept per replica. The string is the shared constant one package over
    // (see the `@objectstack/cloud-connection` row and PROVENANCE_WAIVERS);
    // this row records runtime's own doors.
    'MULTI_REPLICA_PACKAGE_CHANGE_REFUSED',
    // [ADR-0131 D10 item 5, ruling 6163114098 Q3 A] The v18 boot refusal
    // (`OrganizationOwnershipBootGuardPlugin`, `organization-ownership-boot-
    // guard.ts`): `os serve` refuses to start against a database still in the
    // v17 shape — a table whose object declares no organization column still
    // carries a physical `organization_id` — while the organization-ownership
    // ceremony's `sys_migration` marker is not verified. Thrown from the
    // plugin's `kernel:ready` hook, before `kernel:listening` opens the socket,
    // so no request is ever served (`door: 'none'`, the
    // WALLED_MEMBERSHIP_POLICY_UNDECLARED precedent); the `code` lets a host
    // discriminate the refusal structurally. No escape hatch exists (D10).
    'ORGANIZATION_OWNERSHIP_MIGRATION_REQUIRED',
    // [ADR-0159 D7, ruling 7303149461] The protocol-19 boot refusal
    // (`FormTypeSwitchBootGuardPlugin`, `form-type-switch-boot-guard.ts`):
    // `os serve` refuses to start against a database whose protocol-19 switch
    // is not recorded: the `sys_migration` row `adr-0159-form-type-switch` is
    // absent, unverified or unreadable, and the boot did not create the
    // database from empty. Thrown from the plugin's `start()`, or by `os serve`
    // before the kernel starts when another plugin took the guard's name, so
    // no request is ever served (`door: 'none'`, the
    // ORGANIZATION_OWNERSHIP_MIGRATION_REQUIRED precedent one row up); the
    // `code` lets a host discriminate the refusal structurally. No switch
    // skips it. The remedy is the command the message names:
    // `os migrate protocol --to 19`. FORM, TYPE and SWITCH are tokens no
    // standard member carries, and it is not a synonym of the row above: that
    // one is the v18 organization-ownership ceremony, this one the v19 switch.
    'FORM_TYPE_SWITCH_REQUIRED',
    // [#7557] `DELETE /packages/:id` on the DISPATCHER door — per-item failures
    // used to ride inside a 200 with a hardcoded `success: true`. Second
    // EMITTER of the code `@objectstack/rest` already registers for the
    // direct-mount door of the same route; the two doors now state the same
    // failure the same way. Provenance, not identity (see above).
    'PACKAGE_DELETE_PARTIAL',
    // [ADR-0141 Open item 4, ruling A on #30379] 409 from the package disable
    // door (`PATCH /packages/:id/disable`, `domains/packages.ts`): the disable
    // is refused because a validation rule of a package that stays enabled
    // (any severity; an app's `.custom` pair, where tenant-written rules live,
    // included) reads a field this package adds through `objectExtensions`.
    // Disabling it would withhold that field, and every write to the object
    // would then fail that rule. The refusal names each package · object ·
    // rule triple it found, one or several. The remedy: disable or change the
    // reading rule first, or keep this package enabled. A formula over the
    // field is no reason to refuse: it answers `null`. Registered AHEAD of its
    // producer (the `ACTION_CONFIRMATION_REQUIRED` split shape): the door's
    // scan is #30379's and asserts this string by value. ⛔ NOT a `*_DISABLED`
    // re-spelling: those name WHICH thing is off, and this names WHY a disable
    // is refused, and the rule it names is what the operator acts on. Nor a
    // mirror of `DEPENDENCY_MISSING`: no `manifest.dependencies` entry is
    // read, so "RESTRICTED" (the standard `DELETE_RESTRICTED` word for a 409
    // refused over a dependent) carries `BY_VALIDATION_RULE` to say which
    // dependent. PACKAGE and DISABLE are tokens no standard member carries, so
    // it needs no waiver.
    'PACKAGE_DISABLE_RESTRICTED_BY_VALIDATION_RULE',
    // [ADR-0164 point 4] 400 on `POST /security/_activation/agent/:name`
    // (`domains/catalog-activation-agent.ts`): the name is one of the
    // platform's own agents (`ask`, `build`, or a retired spelling of one), and
    // the disable switch covers customer agents only. Refused in either
    // direction before the body is read; nothing is written.
    'PLATFORM_AGENT_NOT_SWITCHABLE',
    // Second EMITTER of the metadata save door's code
    // (`@objectstack/metadata-protocol` registers it): 422 on
    // `POST /security/_activation/webhook/...` when the request switches on a
    // webhook that names no trigger event
    // (`domains/catalog-activation-webhook.ts`), the condition its save as
    // active is refused for, with the same finding in `details.issues`.
    // Provenance, not identity (see this file's header).
    'INVALID_METADATA',
    'PROJECT_MEMBERSHIP_REQUIRED',
    'RECORD_GONE',                // share link resolves but the record was deleted
    'ROUTE_NOT_FOUND',
    // [#25820] The `/automation/:name/runs/:runId` resume and run-read doors
    // answer a run that another flow owns as an unknown one, before the engine
    // is asked (`runIsOutsideFlow`, `domains/automation.ts`), so the door
    // stamps the code itself; the engine's own resume refusal is the
    // `@objectstack/service-automation` row.
    'RUN_NOT_FOUND',
    'SIGN_IN_REQUIRED',
    'UNSUPPORTED',
    'VALIDATION_FAILED',
    // [#7560] ADR-0070: the `/packages` LIFECYCLE routes (`PATCH /:id/disable`,
    // `DELETE /:id`) refuse a read-only — code- or platform-provided — package.
    // Second EMITTER of the code `@objectstack/metadata-protocol` already
    // registers for the authoring half (`saveMetaItem`); one condition, one
    // vocabulary. Per this file's header, a code emitted by several packages is
    // listed once per emitting package — provenance, not identity.
    'WRITABLE_PACKAGE_REQUIRED',
    'WRONG_PASSWORD',
    // [commit 613bfbd3d] ADR-0130 D4 — `resolveArtifactCollections`
    // (`artifact-collections.ts`) refuses one collection key declared in the
    // ARRAY form by one source and the RECORD form by another inside the same
    // artifact; `refuse()` there stamps `code` + `status: 422`. Registered
    // under the #16404 ruling (door or no door; see the header): the code
    // ships in this package's `dist/index.js` (measured), so its spelling is
    // the face a consumer's `catch (e) { switch (e.code) }` pins.
    // `door: 'none'` on this tree — the reading its `boot-refusal` row in
    // `dispatcher-error-vocabulary.ts` recorded and this row ratchets out,
    // re-checked here: the function is not exported from `src/index.ts`, and
    // its call sites all ship in this package on the artifact load path
    // (`app-plugin.ts`, `load-artifact-bundle.ts`, `standalone-stack.ts`,
    // `resolve-project-database.ts`), so no package outside this one can
    // reach it. The `status: 422` is the ADR-0112 envelope shape this repo's
    // rejection tests assert on, not evidence of a door. Not a synonym of any
    // standard member (`ARTIFACT`, `COLLECTION`, `SHAPE` are tokens none
    // carries).
    'MIXED_ARTIFACT_COLLECTION_SHAPE',
    // [ADR-0106 D6 tier 3] The MCP object-schema reads over HTTP
    // (`domains/mcp.ts`: `describe_object`, `list_objects`, option-field reads)
    // answer 503 with this code when the caller's field visibility cannot be
    // evaluated or the masked projection would leave no field, the same code
    // and status the REST `/meta` object read answers. Rendered by the MCP
    // tools' coded result. Second EMITTER of the code `@objectstack/rest`
    // registers: provenance, not identity.
    'FIELD_VISIBILITY_UNRESOLVED',
    // [#40601] 400 on `POST /api/v1/packages` (`domains/packages.ts`): the
    // package carries a platform-reserved marker (a namespace
    // `ManifestSchema.namespace` reserves, judged on the namespace the package
    // ends up holding, or an id under `com.objectstack.`), named in
    // `details.marker` / `details.markers`, from
    // `platformReservedMarkerRefusal` (`@objectstack/metadata-core`). The
    // same code the local marketplace install (`@objectstack/cloud-connection`)
    // answers for the same refusal. Not a VALIDATION_ERROR: the manifest is
    // well formed; the door refuses whose identity it claims. Provenance, not
    // identity.
    'INVALID_REQUEST',
  ],
  '@objectstack/service-storage': [
    'ATTACHMENT_DELETE_DENIED',
    'ATTACHMENT_DOWNLOAD_DENIED',
    'ATTACHMENT_HAS_VERSIONS',    // 409: a direct write of `sys_attachment.file_id` on an attachment whose version number is set; its file changes only by uploading a new version
    'ATTACHMENT_PARENT_ACCESS',   // no access to the record the file is attached to
    'ATTACHMENT_VERSION_CHANGED', // 409: another change to the attachment got ahead of the upload (it names another file by now, or another upload took the next number); the upload stays pending
    'AUTH_REQUIRED',
    'ERR_FILE_CONSTRAINT',
    'ERR_FILE_REFERENCE_COPY',
    // [#32754] 403 from the storage service's own per-object attachment opt-in
    // gate (`attachment-files-opt-in.ts`): a `sys_attachment` insert, or an
    // update that re-points one, onto an object that does not declare
    // `enable.files: true`, thrown from its engine hook and answered by every
    // attach door as it was thrown. Second EMITTER of the code
    // `@objectstack/plugin-audit` registers for its own gate on the same
    // declaration. Provenance, not identity (see above).
    'FILES_DISABLED',
    'FILE_DOWNLOAD_DENIED',
    'FILE_DOWNLOAD_NOT_PERMITTED',   // 403: the caller may read the file and not take a copy: the organization restricts downloads and they only view the record that holds it (#46121)
    'FILE_FIELD_BULK_WRITE_REFUSED', // a multi/predicate update wrote a file id into a file-class field (#7102)
    'FILE_NOT_FOUND',
    'INTERNAL',
    'INVALID_REQUEST',
    'INVALID_RESUME_TOKEN',
    // [#22314] 413 from every upload door over the resolved `max_upload_mb`
    // (#22283): the presigned door's declared `size`, the chunked start's
    // declared `totalSize`, the local raw PUT body and each chunk's running
    // total, by `content-length` before the body is read and by the bytes read
    // — `storage-routes.ts`, refused before a row is written or a byte stored.
    // Second EMITTER of the code `@objectstack/rest` already registers for its
    // import row ceilings (both import routes); one condition — the request
    // carries more than the door accepts — one code a client branches on
    // without reading the status. Provenance, not identity (see above).
    'PAYLOAD_TOO_LARGE',
    // The Office preview door (`GET /files/:fileId/preview` and `…/preview/url`,
    // `preview-door.ts`), answered only to a caller the download gate admitted,
    // each with a `userMessage` (`preview-copy.ts`).
    'PREVIEW_CONVERSION_FAILED',     // 422: the converter answered 400 (not a password) or 500 about the document, or bytes that are not a PDF; recorded, not retried until the converter version or a limit in force changes
    'PREVIEW_CONVERTER_BUSY',        // 503: the converter answered 503 or 429 (a full queue, or its own timeout, which it also answers 503), or too many conversions are already waiting in this process; not recorded
    'PREVIEW_CONVERTER_TIMEOUT',     // 504: no answer within OS_STORAGE_PREVIEW_TIMEOUT_SECONDS (default 25 s, below the converter's own 30 s so this deadline fires first), counted from sending, queue wait included; recorded only on the file's second timeout in a row (same converter version, counted in process memory) where no other conversion from this process overlapped it; beside another conversion, or the first time, answered and not recorded. Limit: other processes sharing the converter are invisible, so two alone timeouts that both waited behind their work are still recorded
    'PREVIEW_CONVERTER_UNREACHABLE', // 502: no answer about the document: the request never arrived, or the converter or a proxy answered a status that is not the document's (401, 403, 404, 502, 504, …); not recorded
    'PREVIEW_GENERATING',            // 409: the redirecting route only (objectstack#42570): the copy is being made, so there is no link yet; carries Retry-After. `…/preview/url` answers the same state as a 202 success
    'PREVIEW_LIMIT_REACHED',         // 403: the converter answered 402, whoever runs it counts conversions and this deployment's allowance for the month is used up; stored copies still open; not recorded. Not the standard QUOTA_EXCEEDED: that 429 sends the reader to try later, and here the next step is the download
    'PREVIEW_NOT_CONFIGURED',        // 404: no converter configured (or one that cannot be read) — Office files are download-only; no byte is read
    'PREVIEW_PASSWORD_PROTECTED',    // 422: the converter needs a password to open the document; recorded
    'PREVIEW_SOURCE_TOO_LARGE',      // 413: sys_file.size over OS_STORAGE_PREVIEW_MAX_SOURCE_MB, or unrecorded, judged before a byte is read; judged again on the bytes read
    'PREVIEW_TYPE_UNSUPPORTED',      // 415: not on the door's list of Office, OpenDocument, RTF and WPS types (`preview-converter.ts`); nothing is sent to the converter
    // [#32734] 409 from `create_upload_link` for a file field of a record a
    // pending approval locks (`record-file-access.ts`, asked of
    // `IApprovalService.getRecordLock` before a link is minted), so no link is
    // issued that the record-lock hook would refuse on use. Second EMITTER of
    // the code `@objectstack/plugin-approvals` registers for that hook's own
    // refusal, which the upload-link door relays as it was thrown. Provenance,
    // not identity (see above).
    'RECORD_LOCKED',
    'UPLOAD_SESSION_EXPIRED',     // chunk/complete against a session past its own expires_at (#7667)
    'UPLOAD_SESSION_NOT_FOUND',
    // objectstack#46319 — `GET /storage/files/:fileId/watermarked`. None of them hands out the original.
    'WATERMARKED_COPY_BUSY',               // 503: marking cannot take the file now, or the PDF copy of an Office file cannot be made now; carries Retry-After
    'WATERMARKED_COPY_FAILED',             // 422: the file is damaged, or could not be marked (or converted) within its bounds
    'WATERMARKED_COPY_LIMIT_REACHED',      // 403: the environment's watermarked copies for the month are used up. Not the standard QUOTA_EXCEEDED, for the reason PREVIEW_LIMIT_REACHED gives
    'WATERMARKED_COPY_NOT_OFFERED',        // 404: this deployment makes no watermarked copy, or the organization has not turned it on
    'WATERMARKED_COPY_PASSWORD_PROTECTED', // 422: a password is needed to open the file
    'WATERMARKED_COPY_TOO_LARGE',          // 413: over the size limit of a watermarked copy, or of the preview converter for an Office file
    'WATERMARKED_COPY_TYPE_UNSUPPORTED',   // 415: neither a PDF, a JPEG, PNG or WebP picture, nor a type the online preview converts
  ],
  '@objectstack/service-i18n': [
    'INTERNAL',
    'INVALID_REQUEST',
  ],
  '@objectstack/plugin-auth': [
    'ACCOUNT_LINK_ID_TOKEN_REFUSED', // 400 on POST /link-social whose body carries `idToken`, for every provider, before the vendor's handler runs (ADR-0166 D1 rule 5, `identity-link.ts`): the id-token form of an explicit link never asks the validateUserInfo gate that compares addresses, so only the redirect form is served; `details.location` is `body.idToken`
    'ACCOUNT_LOCKED',
    'ASYNC_NOT_SUPPORTED',
    'AUTH_CONFIG_ERROR',
    'BANNED_USER',                // 403 on a sign-in by a banned account: better-auth's admin-plugin code, passed through for an administrator's ban and stamped by plugin-auth (`banned-user-refusal-cause.ts`) on `/sign-in/email` with `details.cause: 'scim_deactivated'` when the identity provider deactivated the account through SCIM; a client tells the two apart by that field, never by the message
    'CREATE_FAILED',
    'CREDENTIALS_NAME_DIFFERENT_ACCOUNTS', // 401, before every gate and the endpoint: the request's session cookie and its bearer token name two different signed-in accounts, so it is refused and nothing runs for either; an auth request is judged and executed as one account (one credential, one account, or a credential naming no live account is unaffected)
    'DOMAIN_VERIFICATION_DISABLED', // domain verification is off on this deployment
    'DOMAIN_VERIFICATION_FAILED', // pass-through from better-auth
    'EMAIL_DOMAIN_NOT_ALLOWED',   // [#11739] audience posture email_domain: the address's domain is off the allowlist
    'EMAIL_SERVICE_REQUIRED',
    'SMS_SERVICE_REQUIRED',       // [#21793] 400 on /phone-number/send-otp: phone OTP needs a deliverable SMS service and none is configured (none wired, or a log-only transport in production)
    'ENV_ACCESS_DENIED',
    'INVALID_EMAIL',
    'INVALID_PHONE',
    'INVITATION_ALREADY_ACCEPTED', // [#33681] 409 on GET /organization/get-invitation: the signed-in caller is the invitation's own recipient, it is accepted, and the caller is still a member of its organization; the body adds organizationId, organizationName and organizationSlug so a client offers the way in (`invitation-already-accepted.ts`). Every other caller and state keeps better-auth's own answer
    'INVITE_EMAIL_FAILED',
    // [#24082] The invitation role cap's three refusals (`invitation-role-cap.ts`),
    // each thrown 403 from `beforeCreateInvitation` with its code (#23945).
    'INVITE_ISSUER_MEMBER_ONLY',  // [#24082] 403: an issuer below admin grade may invite only as a plain `member`; the requested role does not outrank theirs but may carry capability of its own
    'INVITE_ISSUER_UNVERIFIED',   // [#24082] 403, fail-closed: the issuer's `sys_member` role was not established (the read answered with no usable row, or the composition has no data engine to read), so the invitation may confer nothing beyond `member`; a read that throws answers `SERVICE_UNAVAILABLE` (503) instead
    // [#24254] The invitation placement gate's two refusals (ADR-0105 D8), thrown
    // 403 from `beforeCreateInvitation` after the role cap, registered AHEAD of
    // their producer: today both are a bare `FORBIDDEN`, and #24243 stamps these.
    'INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE', // [#24254] 403: the delegated-administration gate refused the invitation's placement intent (its business unit, or a position's permission sets, lies outside the issuer's `adminScope`, or positions with no unit come from an issuer who may assign only inside a subtree, ADR-0090 D12), or, for every issuer, the business unit does not exist, is switched off, or belongs to another organization than the invitation's; no invitation is created; the gate's own verdict, not a failure to reach one
    'INVITE_PLACEMENT_UNSUPPORTED', // [#24254] 403, fail-closed: the invitation carries placement intent (a business unit, positions, or both) and this deployment has no delegated-administration runtime (plugin-security's `invitation-placement` service) to authorize it, so no invitation is created; the same invitation without placement is unaffected
    'INVITE_REQUIRES_EMAIL',
    'INVITE_ROLE_ABOVE_ISSUER',   // [#24082] 403: the requested role grades above the issuer's own (an invitation never confers authority above its issuer)
    'INVALID_REQUEST',
    'INVITE_SMS_FAILED',
    'IP_NOT_ALLOWED',
    'LAST_LOCAL_CREDENTIAL',      // refusing to remove the user's only local credential
    'NO_IDENTITY',                // import row has neither email nor phone
    'NO_PENDING_VERIFICATION',    // pass-through from better-auth
    // [#24254] The organization hooks' two refusals no standard member names
    // (`beforeCreateOrganization`, `beforeUpdateOrganization`), registered AHEAD
    // of their producer: today both are a bare `FORBIDDEN`, and #24243 stamps these.
    'ORGANIZATION_CREATION_DISABLED', // [#24254] 403: the deployment's effective tenancy posture enforces no organization wall (ADR-0105), so creating an organization is refused for every caller; the same derivation `/auth/config` publishes as `features.multiOrgEnabled: false`, a deployment setting and not a grant the caller lacks
    'ORGANIZATION_SLUG_LOCKED_BY_ACTIVE_ENVIRONMENTS', // [#24254] 403: a change to a new slug is refused while the organization has an active environment, meaning a `sys_environment` row with its `organization_id` whose `status` is neither `archived` nor `failed` (a row with no status counts), and no hostname is read; a guard read that could not answer is `SERVICE_UNAVAILABLE` (503) instead
    'PASSWORD_ALREADY_SET',       // pass-through from better-auth
    'PASSWORD_EXPIRED',
    'PASSWORD_POLICY_VIOLATION',
    // [#23287, ruling C′ item 2] 403 from every ADR-0069 gate seam while an
    // administrator's forced password change (`sys_user.must_change_password`)
    // is outstanding. It used to reuse `PASSWORD_EXPIRED`; the forced act now
    // has its own code (scope `credential`, `AUTH_GATE_SCOPES`), so a client
    // can tell an expiry from a reset an administrator asked for.
    'PASSWORD_RESET_REQUIRED',
    'PASSWORD_REUSE',
    // ADR-0093 D3 amendment — 400 on /admin/create-user under a walled posture:
    // the calling administrator has no current organization for the new user
    // to join, so no account is created. better-auth's own code for the same
    // condition on Add Member, so both doors answer it alike.
    'NO_ACTIVE_ORGANIZATION',
    'OAUTH_REGISTER_FAILED',       // better-auth rejected the client registration
    'PHONE_NOT_ENABLED',
    'ROLE_NOT_FOUND',             // [#24750] 400 on /organization/invite-member and /organization/update-member-role: the requested membership role is outside the closed vocabulary, refused before any invitation or membership row is written; better-auth's code, stamped by plugin-auth on the invite door (`invite-role-not-found-code.ts`), pass-through from better-auth on update-member-role
    'SAML_REGISTER_FAILED',
    'SIGN_IN_METHOD_HELD',        // 403 on a provider sign-in of a linked account whose binding a directory sync holds (ADR-0166 D8 rule 10, `directory-hold.ts`); the callback redirects to the login page with it as `error`, and only an administrator, or the person being found in the directory again, ends it
    'SELF_REGISTRATION_CLOSED',   // [#11739] audience posture invite_only: self-registration is closed (no pending invitation for this address)
    'SSO_REGISTER_FAILED',
    'SSO_REGISTER_FORBIDDEN',
    'USER_ALREADY_EXISTS',        // pass-through from better-auth
    // [#15587] Raised by US on `/sign-up/email` for an address that already
    // carries a `sys_user` row, using better-auth's own BASE_ERROR_CODES entry
    // so the refusal is byte-identical whichever lane produces it. Registered
    // here because the platform now EMITS it rather than only passing it
    // through: an emitted-but-unregistered code is the silent fourth state.
    'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL',
    'VALIDATION_FAILED',
    // The 6-digit code beside the email-verification link, redeemed at the
    // link's door (`GET /verify-email?email=&code=`, plugin-auth
    // `email-verification-code.ts`), each answered before the vendor runs.
    'VERIFICATION_CODE_ATTEMPTS_EXHAUSTED', // 429: the address has no check left (5 in any hour, kept per address apart from the code; spent, up to two hours); the link in the mail still verifies
    'VERIFICATION_CODE_EXPIRED',  // 400: the address's code is past the link's expiry; a resend issues a new one
    'VERIFICATION_CODE_INVALID',  // 400: the code is wrong, or the address holds no code (the two answer the same)
  ],
  '@objectstack/plugin-sharing': [
    'AUDIENCE_NOT_ALLOWED',
    'COMPANY_LIMIT_REACHED',      // [ADR-0117 D9] 403: the write would leave the organization with more companies than it may have (`company-limit-guard.ts`)
    'ELIGIBILITY_UNEVALUABLE',    // [#7861] publicSharing.eligibility would not compile / faulted on the record — refused, never issued past an unanswered policy
    'EXPIRED_OR_REVOKED',
    'EXPIRY_IN_PAST',
    'EXPIRY_TOO_LONG',
    'FORBIDDEN',
    'INTERNAL',
    'INVALID_EXPIRY',
    'INVALID_OR_EXPIRED',
    'NEEDS_PASSWORD',
    'NOT_FOUND',
    'PERMISSION_NOT_ALLOWED',     // share level would grant a verb the sharer lacks
    'RECORD_GONE',
    'RECORD_NOT_ELIGIBLE',        // [#7861] publicSharing.eligibility returned false for this record
    'SHARING_NOT_ENABLED',
    'SIGN_IN_REQUIRED',
    'UNSUPPORTED',
    'VALIDATION_FAILED',
    'WRONG_PASSWORD',
  ],
  '@objectstack/metadata-protocol': [
    'AUDIT_TYPE_NOT_CANONICAL',   // [#8908] an ADR-0010 audit row was offered a non-canonical metadata `type` — the writer asserts, the caller folds
    'BATCH_ABORTED',              // sibling item in an all-or-nothing publish; it never ran
    'CLONE_DISABLED',
    'COMMIT_NOT_FOUND',
    // The per-commit revert wrote nothing: an item of the commit was changed
    // since, and the request made no choice for it (ADR-0067 D3, amended), 409.
    'COMMIT_REVERT_CONFIRMATION_REQUIRED',
    'CONCURRENT_UPDATE',
    'DESTRUCTIVE_CHANGE',         // change would drop data; needs an explicit opt-in
    // [#23015] The save door's half of "one default record page per object per
    // deployment" (maintainer ruling A, record 6134056653): `saveMetaItem`
    // refuses a `page` body that is the default record page of an object a
    // stored page or a packaged page already holds, naming both, 422 — the
    // same code and status `@objectstack/objectql`'s registration refusal
    // stamps for the same condition (that package depends on this one, so the
    // string is spelled in each). Served by the `/meta` write doors through
    // `errorFromThrown`.
    'DEFAULT_RECORD_PAGE_CONFLICT',
    // [ADR-0159 ruled question 3 = A] The public address clash: the `form`
    // save, draft promotion and restore doors refuse a `form` write that would
    // leave the form open on a `/forms/SLUG` another form holds, naming both,
    // 409 (`formAddressClashRefusal`, protocol-form-writes.ts). Served by the
    // `/meta` write doors through `errorFromThrown`.
    'FORM_ADDRESS_TAKEN',
    // [#24001] The flow save door's 409 for a refused conversion rename came
    // out with its last producer (this header's "Retiring a code"): protocol
    // 18 reserved the old HTTP-callout node types, so no live owner can
    // collide with a rename and no conversion reports a conflict.
    'INVALID_METADATA',
    // Among its throws, three refusals of the batch doors
    // (`protocol-batch-upsert-match.ts`), each 400 before any row is read or
    // written. Two come before the read check, so a caller who may not read
    // the object meets them too: a `matchFields` inside `options` or on a row
    // (#42846; the request schema refuses it with this code and sentence as
    // well, #47192), and an `atomic` outside `options` (#47144). The third is
    // the batch upsert's `matchFields` planning (ruling records 7777750322 and
    // 7787639223 on #41614), which comes after the read check. A key
    // set the object does not declare unique (a unique field, or exactly the
    // fields of a unique index) is refused here, and so are `matchFields` on
    // another operation, an empty key, the primary key `id`, an object whose
    // declaration cannot be read, a field the object does not declare or the
    // caller cannot read, and a field holding a list or a structured value.
    // On an upsert, a caller who may not read the object never reaches the
    // planning: the read check before it answers `403 PERMISSION_DENIED`
    // first (#39764 R-a).
    'INVALID_REQUEST',
    'ITEM_LOCKED',                // _lock refuses the write/delete (ADR-0010 §3.3)
    'METADATA_CONFLICT',
    // [#38150] The move-in door's per-item code for a refusal the save or
    // delete door threw without a code of its own; nothing moves, 422.
    'MOVE_FAILED',
    // The metadata doors' half of "one name, one holder" for a permission set
    // (maintainer rulings Q4 = A, record 6050490870, and A, record
    // 6063176077): the save door, the draft promotion and the restore doors
    // refuse a permission-set write whose name another holder already holds,
    // naming both, 422 — the same code and status `@objectstack/objectql`'s
    // registration and cold-boot refusals stamp for the same condition (that
    // package depends on this one, so the string is spelled in each). Served
    // by the `/meta` write doors through `errorFromThrown`.
    'NAMESPACE_CONFLICT',
    'NAMESPACE_PREFIX',           // name violates the package namespace-prefix rule
    'NO_DRAFT',
    'NOT_ATTEMPTED',              // data-batch row never ran — an earlier row's failure stopped the batch, to roll back (atomic, #4793) or because continueOnError was unset (#7539)
    'NOT_CREATABLE',
    // [#38150] The move-in door (`moveIntoPackage`,
    // protocol-package-move-in.ts, `POST /api/v1/packages/:id/move-in`): a
    // selected item that is not loose (an overlay of a shipped item, a
    // `.custom` pair item) is refused per item, and nothing moves, 422.
    'NOT_LOOSE',
    'NOT_OVERRIDABLE',
    // [#22737] The data door's two exposure codes, stamped by `findData`'s
    // nested-relation walk (`refuseUnservedRelationTarget`) when a condition's
    // related object does not serve `list`: 404 for `apiEnabled: false`, 405
    // with `allowed` for a whitelist. Served on the list and query routes.
    // `@objectstack/rest` keeps its own rows for the addressed object.
    'OBJECT_API_DISABLED',
    'OBJECT_API_METHOD_NOT_ALLOWED',
    'OBJECT_OVERLAY_PACKAGE_MISMATCH',  // [ADR-0029 D9.9] object overlay row bound to a package that does not own the object
    'OBJECT_PACKAGE_DISABLED',    // [#7557] object is registered but its owning package is disabled — data plane refuses rather than serving rows
    // [#8846] the query body's convenience `object` key names a different
    // object than the route addresses — refused 400 (`protocol.ts`); `/meta`
    // and `/packages` serve protocol throws through `errorFromThrown`.
    // Reported by the #8087 dispatcher-vocabulary gate.
    'QUERY_OBJECT_MISMATCH',
    // [#38150] The move-in door's set rule (ADR-0150 D3 (a)): a moved item
    // names a loose item of a package-scoped type that the selection leaves
    // behind, listed in `references`; nothing moves, 422.
    'REFERENCE_LEFT_BEHIND',
    'REGISTRY_TYPE_NOT_CANONICAL',  // [#9111] a SchemaRegistry overlay entry was offered a non-canonical metadata `type` — the mint door asserts, the caller folds
    'ROLLED_BACK',             // atomic data-batch row was written, then undone by the batch rollback (#4793)
    'STORED_TYPE_NOT_CANONICAL',  // [#8908] a package draft is stored under a non-canonical metadata type (pre-#7894 second-namespace residue) — refused at the publish pre-flight, batch-atomic; [#9174] also refused on `revertCommit`'s restore limb, per-item on `failed[]`, NOT batch-atomic
    // [ADR-0131 D6] The `unmanaged` install mode's two refusals, both stamped
    // by `importUnmanagedPackage` (`protocol.ts`) before the new base exists,
    // so nothing is written. Each gives a consumer a branch no existing code
    // gives: the package installs MANAGED instead, and neither the
    // `OS_METADATA_WRITABLE` hatch (`NOT_CREATABLE`'s remedy) nor a retry
    // helps. Doored: `POST /api/v1/marketplace/install-local` with
    // `installMode: 'unmanaged'` (`@objectstack/cloud-connection`) answers
    // both with their own code and status; the install door also raises the
    // WALLED_POSTURE refusal itself, through the same function, before it
    // judges anything else about the package.
    //  - UNCOPYABLE, 422: the body carries what the copy cannot write as
    //    environment rows — a runtime-uncreatable type, code, an extension of
    //    another package's items, or an artifact envelope.
    //  - WALLED_POSTURE, 409: the deployment's REQUESTED tenancy posture
    //    (`group` / `isolated`, or an unrecognised value, read fail-closed)
    //    walls organizations, and one shared editable copy cannot sit behind it.
    'UNMANAGED_INSTALL_UNCOPYABLE',
    'UNMANAGED_INSTALL_WALLED_POSTURE',
    'UNSUPPORTED_QUERY_PARAM',
    'VALIDATION_FAILED',
    'VERSION_NOT_FOUND',
    'VERSION_NOT_RESTORABLE',
    'WRITABLE_PACKAGE_REQUIRED',
  ],
  '@objectstack/metadata-core': [
    // [ADR-0141 D2] The pre-install dependency check refused an install whose
    // delivered package declares a `manifest.dependencies` entry the
    // environment does not satisfy: not installed (nor delivered by the same
    // act), installed outside the declared range, or a range or installed
    // version outside the stated grammar (`DependencyMissingError`,
    // `protocol-handshake.ts`). Answered 422, the status the sibling refusals
    // at the same gate answer for a delivered manifest judged against the
    // environment ahead of registration (`NAMESPACE_CONFLICT`). The three
    // install doors — the protocol install primitive, the no-protocol fallback
    // of `POST /api/v1/packages` and `POST /api/v1/marketplace/install-local`
    // — answer it through the shared `dependencyMissingAnswer`, carrying one
    // `dependency_missing` `AppCompatibilityCheck` issue and one fact row per
    // unmet entry in `error.details`.
    'DEPENDENCY_MISSING',
    // [#40601] The platform-marker refusal's thrown carrier
    // (`platformReservedMarkerError`, `platform-reserved-markers.ts`): 400,
    // the markers in `details`, thrown by the install primitive and
    // `duplicatePackage` (`@objectstack/metadata-protocol`) and answered with
    // its `details` by `POST /api/v1/packages` (`domains/packages.ts`).
    // Provenance, not identity.
    'INVALID_REQUEST',
    // [ADR-0131 D6/D7, #23429] `readLegacyOrganizationRows`
    // (`legacy-organization-row.ts`, `LegacyOrganizationRowsUnreadable`) could
    // not tell a `sys_metadata`-family table's legacy organization rows from
    // the environment's: the driver's raw seam returned no result set, its SQL
    // dialect resolved to none, or the column list came back empty for a table
    // that exists. Refused, never read as "none" — that answer would serve,
    // list or delete one organization's rows as the environment's. It reaches a
    // door only on a database the organization-ownership ceremony has not
    // migrated (which `os serve` refuses), so the remedy it names is the
    // ceremony.
    'LEGACY_ORGANIZATION_ROWS_UNREADABLE',
    'METADATA_BRANCH',
    'METADATA_CONFLICT',
    'METADATA_NOT_FOUND',
    'METADATA_SCHEMA_INVALID',
    // [#21727] ADR-0087 D1's protocol handshake refused a package whose
    // declared `engines.protocol` range excludes this runtime's major
    // (`ProtocolIncompatibleError`, `protocol-handshake.ts`). Answered 422:
    // the manifest is well-formed, but it declares a range this runtime can
    // never satisfy, so the same body never succeeds on this runtime. The
    // remedy is a different body (migrated metadata, or a build for this
    // runtime's protocol), or, for a package ahead of the runtime, a runtime
    // upgrade, which is a deployment change, not environment state. It
    // matches this package's own METADATA_SCHEMA_INVALID. It is not 409,
    // which this ledger keeps for refusals from environment state
    // (CONCURRENT_UPDATE). The two HTTP doors that reach the throw,
    // `POST /api/v1/packages` and (since #21805)
    // `POST /api/v1/marketplace/install-local`, answer the same bytes through
    // the shared `protocolIncompatibleAnswer`, carrying `requiredRange`,
    // `rangeSource`, `protocolVersion` and `targetMajor` in `error.details`
    // on every refusal. `migrateCommand` is present only when the chain can
    // replay the package's metadata: `objectstack migrate meta --from N` for
    // a `targetMajor` from the migrate-meta support floor
    // (`MIGRATION_SUPPORT_FLOOR`, 16, ADR-0087 D3) up to the runtime's major,
    // and the bare `objectstack migrate meta` when `targetMajor` is null. It
    // is absent when `targetMajor` is AHEAD of the runtime (#26480), where
    // the message names upgrading the runtime or installing a build for this
    // runtime's protocol, and absent BELOW the floor (#33466), where
    // `--from N` refuses and the message names installing a build for this
    // runtime's protocol, or bringing the metadata to the floor by another
    // path and then running `--from 16`.
    'OS_PROTOCOL_INCOMPATIBLE',
    // [#47767] The app's `engines.platform`, or that of one of its packages,
    // does not admit the running platform release, minor and patch included
    // (`PlatformIncompatibleError`, `platform-release.ts`). 422 for the reason
    // the protocol refusal gives. A code of its own: that one's details are
    // about protocol majors and its remedy is often a migration, here it is
    // always the release. `error.details` carries `platformVersion`, `unmet`
    // (each package and its range) and, when a newer release would do,
    // `minimumVersion`.
    'OS_PLATFORM_INCOMPATIBLE',
  ],
  '@objectstack/objectql': [
    // [ADR-0142 D4] A by-id write carrying the engine-internal precondition
    // (`expect`) matched no row: another writer moved the row first. 409 —
    // the claim race's loser ("the record was taken") and the assignment
    // cursor's lost advance, raised in `engine.ts`'s by-id update branch.
    // Second EMITTER of the code `@objectstack/types` registers for the data
    // door's optimistic-lock refusal; one condition, one vocabulary.
    'CONCURRENT_UPDATE',
    // [#8846] single-row insert: the autonumber counter was re-seeded and the
    // value re-issued, and the driver still refused the write (`engine.ts`;
    // carries the driver's failure as `cause`). One of four unswept members of
    // this package's ERR_* family reported by the #8087 dispatcher-vocabulary
    // gate.
    'ERR_AUTONUMBER_COLLISION',
    'ERR_BULK_RESULT_MISMATCH',
    // [#8846] a transaction wrote to an object on a different datasource than
    // the one the transaction was opened on (`CrossDatasourceTransactionWriteError`,
    // `transaction-errors.ts`). Same #8087-gate family as above.
    'ERR_CROSS_DATASOURCE_TRANSACTION_WRITE',
    // [ADR-0144 D8 rule 4, Open item 9] A write would store a `record`-mode
    // currency amount beside a blank currency code — a number in no currency.
    // 400; the driver is never asked to write the row (`RecordCurrencyCodeRequiredError`,
    // `validation/record-currency-code.ts`); `field` names the code field to
    // fill. The server never fills a currency in.
    'ERR_CURRENCY_CODE_REQUIRED',
    'ERR_DATASOURCE_UNAVAILABLE',
    'ERR_DRIVER_CONNECT',
    // [ADR-0144 D5, Open items 2 and 9] A write would store a `record`-mode
    // amount declaring `homeAmount` in a foreign currency, and no exchange rate
    // for that currency is in force on the record's document date (the latest
    // `effective_date` on or before it). 400; the driver is never asked to write
    // the row (`ExchangeRateMissingError`, `home-amount-projection.ts`); the
    // message names the currency and the date. No 1:1 rate, later rate or empty
    // home amount is stored in its place. Fixed by adding a rate row.
    'ERR_EXCHANGE_RATE_MISSING',
    // [#45882] A `beforeRestore` hook changed the record a recycle-bin restore
    // writes back as it was deleted (`restoredRowChangedRefusal`,
    // `recycle-bin/restore-hooks.ts`). Nothing is restored. The hook needs the
    // fix, not the caller, so it has no status of its own.
    'ERR_HOOK_CHANGED_RESTORED_ROW',
    // [#8846] a `before*` hook moved or cleared the id the engine resolved a
    // by-id (or per-row predicate) write against — refused rather than
    // silently writing a different record (`HOOK_TARGET_REBIND_ERROR_CODE`,
    // `hook-target-rebind-errors.ts`), during a write the dispatcher is
    // serving. Same #8087-gate family.
    'ERR_HOOK_TARGET_REBIND',
    // [#44246] A `beforeUpdate` hook changed the number a by-id update's
    // `increment` is adding to, or moved the write out of the transaction that
    // holds the row (`hookBrokeIncrement`, `update-increment.ts`). Nothing is
    // written. The hook needs the fix, not the caller, so it has no status of its
    // own, as `ERR_HOOK_TARGET_REBIND` has none.
    'ERR_HOOK_MOVED_INCREMENT',
    // [#44246] A by-id update's `increment` would take a number past the bound
    // the caller gave ("take 3 if there are 3" found 2): 409, nothing written
    // (`IncrementOutOfBoundsError`). Not CONCURRENT_UPDATE: repeating that call
    // helps, repeating this one does not until the record changes.
    'INCREMENT_OUT_OF_BOUNDS',
    // [ADR-0144 Open item 4] A write would store a `record`-mode amount
    // declaring `homeAmount`, and the organization has no usable home currency:
    // `localization.currency` is unset (or holds no ISO 4217 code). 400; the
    // driver is never asked to write the row (`HomeCurrencyUnsetError`,
    // `home-amount-projection.ts`). The platform never assumes a home currency.
    // Fixed by setting `localization.currency` — a different remedy from
    // `ERR_EXCHANGE_RATE_MISSING`, hence its own code.
    'ERR_HOME_CURRENCY_UNSET',
    // [ADR-0158 U5, Open items 3 and 9] The unit-of-measure write check
    // (`validation/unit-code-membership.ts`). Each is 400 and the driver is
    // never asked to write the row; `field` names the unit code field and,
    // for a quantity, `quantityField` the quantity. One code per remedy, the
    // way `ERR_HOME_CURRENCY_UNSET` stands beside `ERR_EXCHANGE_RATE_MISSING`.
    //
    // A quantity would be stored beside a blank unit code (Open item 9 case 3,
    // mirroring `ERR_CURRENCY_CODE_REQUIRED`). Fixed by writing the code in the
    // same write, or leaving the quantity empty. The server never fills one in.
    'ERR_UNIT_CODE_REQUIRED',
    // The unit code is neither a standard code (U1) nor one of the
    // organization's own units (`sys_unit`), in exact uppercase (cases 1 and 2).
    // Fixed by writing a standard code, or adding the unit in Setup first.
    'ERR_UNIT_CODE_UNKNOWN',
    // The unit code names one of the organization's units that is retired
    // (L1's delete, Open item 11). A retired code is never created again, so
    // the remedy is moving the record to an existing unit.
    'ERR_UNIT_CODE_RETIRED',
    // The unit code is a member, of another dimension than the
    // `unitConfig.unitDimension` the field declares (Open item 9, point 5).
    // Fixed by writing a code of that dimension.
    'ERR_UNIT_DIMENSION_MISMATCH',
    // [ADR-0158 U7 R2] A quantity declaring `unitConfig.baseQuantity` has no
    // factor into its base unit: the app wrote none and no ratio connects the
    // two units (`UnitFactorMissingError`, `base-quantity-projection.ts`). 400,
    // and the driver is never asked to write the row: no factor of 1 and no
    // empty base quantity is stored in its place. Fixed by writing the factor
    // into `baseQuantity.factorField`, or by using a unit with a ratio.
    'ERR_UNIT_FACTOR_MISSING',
    // [ADR-0158 Open item 11; #35488's carried requirement] A delete of a
    // `sys_unit` row, refused in every context — user, system and automation —
    // before any middleware or hook runs (`delete()`, `engine-delete-and-aggregate.ts`).
    // Retiring is the delete: a removed row would free its code to be created
    // again with another dimension. 405, the status the data door answers the
    // same verb on this object with (`apiMethods` serves no `delete`).
    'ERR_UNIT_DELETE_REFUSED',
    // [#5320] Third EMITTER of the code (metadata-protocol and plugin-security
    // already register it) — the registration loop's `views:` tighten refuses a
    // non-container entry, and the `viewItems:` channel refuses an entry the
    // assembled vocabulary rejects, both 422/INVALID_METADATA. Provenance, not
    // identity, per this file's header.
    'INVALID_METADATA',
    // [ADR-0162 D4, D8] 409 from the closed-state lock (`closed-state-lock.ts`):
    // a write a system context does not make reaches a record whose stored
    // state its object lists in `closedStates`, or a line of one, a cascade
    // that reaches one, or a restore under one; a many-row write is refused
    // whole before any row is written. `reason` tells the four apart, and
    // `lockReason: 'closed_state'` tells it from the approval lock. Third
    // EMITTER of the code `@objectstack/plugin-approvals` registers for the
    // pending-approval lock and `@objectstack/rest` relays: one condition,
    // the record is not open to change, one code. Provenance, not identity.
    'RECORD_LOCKED',
    'ERR_READONLY_FIELD_REJECTED', // strictReadonlyWrites: the write would strip caller-supplied fields, so it was refused (#5126; since #6437 that covers the primary_key strip too — one code, `drops` carries the per-reason breakdown)
    'ERR_SUMMARY_RECOMPUTE',
    // [#8844] A system-context insert on a tenant-scoped application object
    // carried no organization on a MULTI-organization install (a walled
    // posture, or a `single` posture whose data holds several organizations).
    // The ruled alternative to silently filing the row under the `__global__`
    // pseudo-tenant, which forks the autonumber counter and the partitioned
    // unique index and mints duplicate business identifiers. Not a synonym of
    // any standard member: it is neither the client's bad input (the caller is
    // server-side automation) nor a missing precondition on a request.
    'ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED',
    // [ADR-0153 D4] A write named a `_sync_` provenance column and is not the
    // sync-in pull's, or a `before*` hook of any write (the pull's included)
    // assigned, changed or removed one. 400, judged on the caller's payload
    // before the middleware, the defaults or a hook run, and on the hooks'
    // writes before the driver, so nothing is written
    // (`SyncProvenanceWriteRefusedError`, `sync-provenance-write.ts`). Refused
    // whatever the caller's context, `isSystem` included: the pull is the
    // columns' only writer.
    'ERR_SYNC_PROVENANCE_WRITE_REFUSED',
    // [#8846] `transaction({ require: true })` on a driver with no
    // `beginTransaction` — thrown BEFORE the callback runs, so nothing has
    // been written (`TransactionUnsupportedError`, `transaction-errors.ts`;
    // ADR-0119 D1/D4 fail-closed posture). Same #8087-gate family.
    'ERR_TRANSACTION_UNSUPPORTED',
    // [#27277] The engine's floor over a plugin driver on an external
    // datasource (epic #27261 Tier A, ruling 6487532394 on #27277;
    // `external-driver-floor.ts`). Both are 422
    // with their status declared on the thrown error (the
    // `driver-connect-errors.ts` pattern), and neither is an ADR-0015 gate
    // refusal: `EXTERNAL_WRITE_FORBIDDEN` (403, `@objectstack/spec/shared`)
    // is the platform's own write switch being off; these are fixed by
    // changing the payload or the filter.
    //
    // The remote system refused a write with a 4xx (its validation, a lock,
    // a missing record). The message is the remote's own; `details` carries
    // `remoteStatus`. A remote that failed or did not answer is
    // ERR_DATASOURCE_UNAVAILABLE / 503 above, not this.
    'EXTERNAL_WRITE_REFUSED',
    // A read matched more rows than the engine reads from a plugin driver
    // for one request (1000). The engine applies the query to the rows the
    // driver returns, so it refuses rather than answer over a set it only
    // partly holds. The message prescribes narrowing the filter or mirroring
    // the data with DataSync.
    //
    // Deliberately NOT the standard `MAX_RECORDS_EXCEEDED` (400, `errors.zod.ts`:
    // a caller-side limit, the request asked for more than a request may
    // carry). This is a 422 on a VALID query that the remote's size makes
    // unservable: the request is well-formed and its limit is fine, the
    // matching set is what cannot be held, and the remedy is the data's
    // shape (narrow the filter, mirror the data) rather than the request's
    // form. Ruling 6487532394 on #27277 chose the code and the status;
    // `standardSynonymOf` deliberately maps neither of these two rows.
    'EXTERNAL_ROW_CAP_EXCEEDED',
    // [#15823] an `afterFind` handler REPLACED `ctx.result` with something that
    // is not an array, breaking `find()`'s declared `Promise<any[]>`. It was the
    // FIRST of the four `return hookContext.result` sites in `engine.ts` to be
    // closed, and for a while the only one that could be: `findOne`/`update`/
    // `delete` declared `Promise<any>` and so had nothing to violate. #16231
    // ruled that gap shut — all four verbs declare now, and the three refusals
    // below are this one's twins. Refused at the seam — immediately after the dispatch and
    // ahead of `maskSecretFields` / `stripSearchCompanionFromRead`, which both
    // already assume the array — rather than surfacing as a `TypeError` at one
    // of ~140 call sites. SHAPING stays legal: mutating rows, dropping keys,
    // filtering rows out and assigning a different ARRAY are all untouched;
    // only the container is protected. Registered rather than left as an `ERR_`
    // operational code for the same reason as `MULTI_UPDATE_HOOK_KEY_DIVERGENCE`
    // below — a host has to RECOGNISE this to find its own misbehaving handler,
    // and an unregistered spelling demotes off `error.code` at every door. Not
    // a synonym of any standard member: the request is valid and authorized,
    // and the fault is a server-side extension's, not the caller's.
    // `FindHookResultNotArrayError`, `find-hook-result-shape.ts`.
    'FIND_HOOK_RESULT_NOT_ARRAY',
    // [#16231] The `findOne` twin of the refusal above, admitted once that verb
    // DECLARED what it answers. `findOne(): Promise<Record<string, any> | null>`
    // — the one record the query selects, or `null`, which its own docblock has
    // said in prose since #4419 and which callers already branch on with
    // `if (!row)`. An `afterFind` handler that replaces `ctx.result` with
    // anything else (an envelope, an array, `undefined`) is refused at the same
    // position `find()`'s is: after the dispatch, ahead of `maskSecretFields`
    // and `stripSearchCompanionFromRead`, both of which already assume it.
    // SHAPING stays legal — mutating the record, dropping keys, assigning a
    // different RECORD are all untouched. Registered for the same reason as its
    // sibling: a host has to RECOGNISE this to find its own misbehaving
    // handler. `FindOneHookResultNotRecordError`, `verb-hook-result-shape.ts`.
    'FIND_ONE_HOOK_RESULT_NOT_RECORD',
    // [#14010] a hook declared `runAs: 'user'` and its trigger resolved NO user
    // (an `isSystem` plugin/service write, a system-elevated flow node), so its
    // `ctx.api` data operation has no identity to scope to and is REFUSED
    // rather than run unscoped — the hook-side twin of service-automation's
    // `AUTOMATION_UNSCOPED_RUN_DATA_ACCESS` (#3760), registered under the
    // package that throws it. `HookUnscopedDataAccessError`, `hook-run-as.ts`.
    'HOOK_UNSCOPED_DATA_ACCESS',
    // [#14099] a `multi: true` update whose per-row `beforeUpdate` dispatches
    // assigned DIFFERENT sets of payload keys — a transition stamp
    // (`completed_at` on the move into `done`) is the measured shape. One `SET`
    // clause serves N rows (ADR-0058 Addendum II D3), so the engine refuses the
    // batch whole, before any write, instead of applying one row's derived
    // value to every matched row. Registered rather than left as an `ERR_`
    // operational code precisely because the prescription is the application's
    // to take: it branches on this to switch to a per-row `ctx.api` write or
    // by-id updates. Not a VALIDATION_ERROR synonym — the payload and the
    // predicate are both valid; the batch SHAPE cannot carry a per-row
    // decision. `MultiUpdateHookKeyDivergenceError`,
    // `multi-update-hook-key-divergence.ts`.
    'MULTI_UPDATE_HOOK_KEY_DIVERGENCE',
    // [#16231] The `delete` twin. `delete(): Promise<boolean | number>` — the
    // two answers its two dispatch paths give: whether the by-id row was there
    // (`driver.delete`), or how many rows a predicate delete removed
    // (`driver.deleteMany`, #4639). An `afterDelete` handler that replaces
    // `ctx.result` with anything outside that union is refused. ⚠️ `false` and
    // `0` are ORDINARY answers and are not refused — `metadata-protocol`'s
    // `deleteData` turns the `false` into its 404. A handler that wants to
    // refuse a delete throws. `DeleteHookResultNotWriteShapeError`,
    // `verb-hook-result-shape.ts`.
    'DELETE_HOOK_RESULT_NOT_WRITE_SHAPE',
    // [#16231] The `update` twin.
    // `update(): Promise<Record<string, any> | number | null>` — the post-write
    // record (or `null` when the readback leaves the caller's row scope) from
    // the by-id exit, or the affected-row COUNT from the predicate exit
    // (#4639), which names no row. An `afterUpdate` handler may SHAPE what it
    // is handed; replacing it with a shape outside the union is refused, at the
    // seam and ahead of `stripSearchCompanion` and the realtime publish.
    // `UpdateHookResultNotWriteShapeError`, `verb-hook-result-shape.ts`.
    'UPDATE_HOOK_RESULT_NOT_WRITE_SHAPE',
    // [commit 92b5d7f00] the ADR-0048 Phase 1 install-time namespace gate's refusal: a
    // package's `manifest.namespace` is already owned by an INSTALLED package
    // that is not a co-owner of it (ADR-0130 D1), so the install is refused up
    // front rather than allowed to half-apply and fail later at table
    // creation. `NamespaceConflictError`, `registry.ts`.
    //
    // Registered because the refusal is WIRE-REACHABLE and its condition has a
    // caller remedy no standard member carries. `POST /api/v1/packages`
    // (`packages/runtime/src/domains/packages.ts`) calls `installPackage` with
    // no artifact install SCOPE — which this gate, unlike the ADR-0130 D3
    // object-name one, does not need — so an ordinary one-package install
    // reaches it, and the domain's terminal catch answers through
    // `errorFromThrown`. Commit df657d9df gave the throw its ADR-0112 envelope (`code` +
    // `status: 422`); until this row landed the door's #9106 narrowing demoted
    // the spelling onto the open `declaredCode` sibling and put the closed
    // member 422 derives (`VALIDATION_ERROR`) in `error.code`, so a caller
    // wanting to tell "your namespace is taken, rename it" from every other 422
    // had to read the channel ADR-0112 declares as NOT guaranteed.
    //
    // Not a VALIDATION_ERROR synonym: the manifest parses and every field is
    // well-formed — what is refused is the INSTALLATION-WIDE uniqueness of the
    // namespace against packages already present, which the request body cannot
    // express and the caller fixes by renaming or uninstalling, not by
    // correcting a field. Nor a duplicate of `@objectstack/metadata-protocol`'s
    // `NAMESPACE_PREFIX`: that one refuses a metadata NAME that does not carry
    // its own package's declared prefix (`validateObjectNamespacePrefix`, a
    // publish pre-flight); this one refuses the PREFIX itself, at install, as
    // already owned by someone else.
    'NAMESPACE_CONFLICT',
    // [#16449] ADR-0029 D3 — a package claims `own` on an object name a
    // DIFFERENT package already owns, refused by `SchemaRegistry.registerObject`
    // (`ObjectOwnershipConflictError`, `registry.ts`; `status: 422`; the
    // remedy the message names is `extend`). Registered under the #16404
    // ruling — door or no door — and this one has NO door on this tree: every
    // path to it aborts boot or is caught below any HTTP boundary
    // (`ObjectQL.registerPlugin` and the metadata bridge `logger.warn`;
    // metadata-protocol's `applyRegistryWriteThrough` `console.warn` and
    // `loadMetaFromDb`'s per-record `errors` count — the only two non-test
    // `registerObject` callers outside this package; the two HTTP install
    // sites call `installPackage`, which never calls `registerObject`). So
    // nothing demotes today; the row is the FACE — `e.code` on the thrown
    // value is a member of the closed union a consumer pins — and should a
    // door ever answer with it, `error.code` carries this code rather than
    // `VALIDATION_ERROR` + `declaredCode`. Not a synonym of any standard
    // member: `OWNERSHIP` is a token none carries, and the condition (two
    // packages claiming one name) is neither bad input nor a missing
    // precondition.
    'OBJECT_OWNERSHIP_CONFLICT',
    // [#11142/#11230] a by-id update carried an `options.where.id` that is not
    // the bound payload `data.id` — a truthy scalar naming a DIFFERENT row
    // (#11142), or a non-scalar predicate over a row SET (#11230, which also
    // swallowed a declared `multi: true`). Either way a condition the by-id
    // path can never evaluate, refused 400 at dispatch instead of silently
    // writing the payload row (the two halves of the reversed #5748 pin; equal
    // ids — the REST path-id fold — stay honoured). ONE code for both shapes,
    // deliberately: same defect class, same caller remedy (drop one of the two
    // row-address spellings), and the difference rides the message, which is
    // where D3/D4 put it rather than growing the closed `code` vocabulary.
    // Stamped by `@objectstack/metadata-core`'s
    // `engineUpdateDispatchRejectError`, thrown in production by
    // `ObjectQL.update` (`engine.ts`), hence registered here. Not a
    // VALIDATION_ERROR synonym: the payload parses fine — the two row
    // addresses contradict each other, the same mismatch class as
    // QUERY_OBJECT_MISMATCH one layer up.
    'UPDATE_ID_MISMATCH',
    'VALIDATION_FAILED',
    // [commit 613bfbd3d] ADR-0130 D3 — two packages delivered by ONE release artifact
    // both claiming the same object name, refused by
    // `SchemaRegistry.installPackage` ahead of every mutation it makes and
    // therefore ahead of all DDL (`registry.ts`; `status: 422`; the literal
    // is the exported `DUPLICATE_ARTIFACT_OBJECT_NAME_CODE`). Registered
    // under the #16404 ruling (door or no door; see the header): the code
    // ships in this package's `dist` (measured), so its spelling is the face
    // a consumer pins. `door: 'none'` on this tree — the reading its
    // `boot-refusal` row in `dispatcher-error-vocabulary.ts` recorded and
    // this row ratchets out, re-checked here: it can only fire when
    // `installPackage` is handed an artifact install scope naming a SECOND
    // package, and the two HTTP-facing install sites pass no scope at all —
    // `packages/metadata-protocol/src/protocol.ts`
    // `installPackage(manifest, request.settings)` and
    // `packages/runtime/src/domains/packages.ts`
    // `installPackage(manifest, body.settings)`; the one caller that builds a
    // scope is the `manifest` service's `register()` in `plugin.ts`, the
    // ADR-0130 D4/D5 load path. The `status: 422` is the ADR-0112 envelope
    // shape this repo's rejection tests assert on, not evidence of a door.
    // Not a synonym of any standard member (`ARTIFACT` is a token none
    // carries; `DUPLICATE_RECORD` / `DUPLICATE_VALUE` name a different
    // condition and share only the first token).
    'DUPLICATE_ARTIFACT_OBJECT_NAME',
    // [#23015] One default record page per object per deployment (maintainer
    // ruling A, record 6134056653): a package registering a record page as the
    // default record page of an object another page already holds — another
    // package's page, the environment's, or a second page of the same manifest
    // — is refused at the package door (`SchemaRegistry.installPackage`, ahead
    // of every mutation) and at the item seam (`registerItem`), naming both
    // pages (`DefaultRecordPageConflictError`, `registry.ts`; `status: 422`;
    // the exported `DEFAULT_RECORD_PAGE_CONFLICT_CODE`). Wire-reachable: the
    // two HTTP install doors call `installPackage`. Its own code rather than
    // `NAMESPACE_CONFLICT`: no name is taken — an object's one default slot is
    // held — and renaming fixes nothing; the remedy is `isDefault: false` on
    // one page, or composing the deployment without the other package's page. Not a
    // synonym of any standard member: the manifest is well-formed, and the
    // refusal comes from what the deployment already holds.
    'DEFAULT_RECORD_PAGE_CONFLICT',
    // [ADR-0148 D2, card #30235] The recycle bin's restore refusals,
    // REGISTERED AHEAD OF THEIR PRODUCER: the engine's restore (#30237) stamps
    // them and asserts these strings by value; the Console (#30239) reads them
    // in its own language. `status: 409` for every one — the entry is intact
    // and the live state conflicts with writing it back; a restore refuses
    // with the reason and never forces a write. The spec spells them once, in
    // `RECYCLE_BIN_RESTORE_REFUSAL_CODES` (`data/recycle-bin.zod.ts`). RESTORE is
    // a token no standard member carries, so none needs a waiver.
    // A unique value of a snapshotted row is held by a live row now.
    'RESTORE_UNIQUE_VALUE_TAKEN',
    // A row's master-detail parent is neither live nor in the bin.
    'RESTORE_PARENT_PURGED',
    // An object of the entry no longer exists in the registry: its package
    // was uninstalled.
    'RESTORE_PACKAGE_UNINSTALLED',
    // [#30237, ruling 6710220841] A row's master-detail parent is not live but
    // is the record of another bin entry: restoring that entry first clears it.
    'RESTORE_PARENT_IN_RECYCLE_BIN',
    // [ADR-0148 D2 risk list, rulings 7837998442 Q1 = A and Q2 = A] A row was
    // deleted while its approval was in progress, that delete ended the
    // approval (a pending request cancelled `record_deleted`, or an approval
    // between two of its steps marked abandoned), and the row would come back
    // reading the pending status with no request left to decide it.
    // Permanent for the entry. The approvals plugin supplies the judgement
    // through an internal engine slot; the engine stamps the code.
    'RESTORE_APPROVAL_CANCELLED',
  ],
  '@objectstack/core': [
    // [#23367, ruling A] The API-key lifecycle refusals: three distinct key
    // states, decided once at the shared key-admission seam
    // (`resolveApiKeyAdmission`, `security/api-key.ts`) and raised by
    // `resolveAuthzContext` as the branded `ApiKeyLifecycleRefusalError`
    // (`status: 403`, a located message naming the date). A face that relays
    // the brand answers this code; a face that does not fails closed to its
    // generic 401. None re-spells a standard member: `EXPIRED_TOKEN` is the
    // session/JWT expiry whose remedy is a refresh, and no refresh exists for a
    // key — the remedy here is a new key.
    'API_KEY_EXPIRED',            // past its `expires_at`, or past the one-year grace of a key signed with none
    'API_KEY_INACTIVE',           // no recorded use within the inactivity window; not revoked, a new key is the remedy
    'API_KEY_REVOKED',            // its `revoked` flag is set
    // [#35402] 403 from the Change Owner doors (`POST /data/:object/:id/change-owner`
    // and `POST /data/:object/change-owner`, served by `@objectstack/rest`'s
    // `handleRouteError` passthrough), stamped by `changeOwnerOffRefusal`
    // (`security/change-record-owner.ts`): the object does not offer the action —
    // structurally ineligible, or its `userActions.transfer` switch is off — so the
    // whole call is refused before any row is read, whoever asks (a holder of
    // `modifyAllRecords` included; ruling 7000907189 points 1–3). The
    // `CLONE_DISABLED` / `FEEDS_DISABLED` family: it names WHICH object
    // capability is off, and it is not `PERMISSION_DENIED`, the answer the write
    // path gives a caller who lacks the transfer grant on an object that offers it.
    'CHANGE_OWNER_DISABLED',
    // [#36261] 404 from the same two Change Owner doors, the same wire path
    // (`handleRouteError` passthrough): an object of a disabled package is
    // refused before its switch is read, with the data door's own envelope.
    // Stamped by `objectPackageDisabledError` (`utils/object-package-disabled.ts`),
    // the ONE constructor, moved down from `@objectstack/metadata-protocol` so
    // core's Change Owner rules raise it; metadata-protocol re-exports it and
    // keeps its row for the data door. Provenance, not identity.
    'OBJECT_PACKAGE_DISABLED',
    'ERR_BULK_RESULT_MISMATCH',
    'FILTER_TOKEN_UNKNOWN',       // filter references an unknown context token
    'FILTER_TOKEN_UNRESOLVED',
    // [commit 613bfbd3d] The nine rows below are `door: 'none'` codes — raised while a
    // process is still assembling itself, or by a runner the CLI drives —
    // registered under the #16404 ruling (door or no door; see the header).
    // Each ships in this package's `dist/index.js` (measured), so its
    // spelling is the face a consumer's `catch (e) { switch (e.code) }` pins;
    // none reaches an HTTP door on this tree, so registering them changes no
    // HTTP body. The `boot-refusal` rows they carried in
    // `dispatcher-error-vocabulary.ts` ratcheted out with this batch — the
    // reachability reading each recorded now lives here, one comment per
    // group. None re-spells a standard member (`ARTIFACT`, `RUN`, `PLAN`,
    // `PREFLIGHT`, `COMPENSABLE`, `REGISTERED` and `CONTRACT` are tokens no
    // member carries).
    //
    // ADR-0130 D4/D5 — `resolveArtifactPackageOrder` (`artifact-packages.ts`)
    // refuses, in order: an artifact whose `packages` key is present but not
    // an array; a `packages[]` element that is not a `{ manifest: … }`
    // wrapper or whose manifest carries no usable package id; and one
    // artifact declaring the same package id twice (raised rather than
    // deduplicated, so a dropped body cannot go unnoticed). `refuse()` there
    // stamps `code` + `status: 422`. Door reading carried from the vocabulary
    // rows and re-checked at the sites they named: the `manifest` service's
    // `register()` callers abort boot (`packages/runtime/src/app-plugin.ts`,
    // inside plugin init) or catch — the marketplace rehydrate loop per
    // entry, and the HTTP install route in
    // `packages/cloud-connection/src/marketplace-install-local-plugin.ts`
    // answers with its OWN registered `PLUGIN_REGISTER_FAILED` at 422,
    // interpolating only the message. The `status: 422` is the ADR-0112
    // envelope shape this repo's rejection tests assert on, not a door.
    'INVALID_ARTIFACT_PACKAGES',
    'INVALID_ARTIFACT_PACKAGE_ENTRY',
    'DUPLICATE_ARTIFACT_PACKAGE',
    // ADR-0130 D5 — `resolveArtifactPackageEntries` refuses an artifact two or
    // more of whose packages depend on each other through
    // `manifest.dependencies`, a cycle `resolvePluginOrder` cannot order (the
    // sorter's typed `PluginOrderCycleError`, answered in this envelope).
    // `refuse()` stamps `code` + `status: 422` like its siblings, and
    // `details.cycle` lists the package ids along the cycle, each depending on
    // the next, the first repeated last. Door reading as the siblings:
    // `POST /api/v1/marketplace/install-local` answers it through
    // `declaredRefusalAnswer`, `details` included.
    'CYCLIC_ARTIFACT_PACKAGES',
    // ADR-0119 D2 — the migration-journal runner's four refusals
    // (`MigrationJournalRefusal`, `utils/migration-journal.ts`: a
    // `(code, message)` constructor, `code` only, no `status`). Raised by
    // `runMigrationJournal` when no journal rows exist for the requested run
    // id, when the plan hash moved under a recorded run, when a step's
    // preflight refuses to start, and when a plan declaring
    // `onCrash: 'compensate'` has a step with no `compensate()`. Their only
    // consumers on this tree are `packages/cli/src/commands/migrate/resume.ts`
    // and `recorded-by.ts`, which catch with `instanceof` and print — no HTTP
    // boundary exists on that path.
    'NO_SUCH_RUN',
    'PLAN_CHANGED',
    'PREFLIGHT_FAILED',
    'NOT_COMPENSABLE',
    // The async service-resolution discriminator (#13905): the ONE rejection
    // `PluginLoader.getService` raises for "nothing ever registered this
    // service" (`serviceNotRegisteredError`, `service-not-registered.ts`),
    // branded and `code`-bearing so the seam that catches it can tell an
    // unwired embedder from a broken one. No `status`, by design: the
    // consumer decides whether an unwired service degrades or refuses. Read
    // in-process by that seam and never serialized on this tree.
    'SERVICE_NOT_REGISTERED',
    // The plugin-contract refusal (#16049): `assertPluginContract`
    // (`plugin-contract.ts`, called by `LiteKernel.use()` directly and by
    // `PluginLoader.validatePluginContract` for `ObjectKernel.use()`) refuses
    // a plugin object that does not satisfy the declared `PluginSchema`, with
    // this code on the error's `code` and at the head of its message; no
    // `status`. Raised while the kernel is still registering plugins, before
    // bootstrap and therefore before any HTTP boundary exists.
    'PLUGIN_CONTRACT_VIOLATION',
    // [#47113] The row code of an import's dry run (`POST /data/:object/import`)
    // for a unique key that is taken, stamped by `runImport`
    // (`utils/import-runner.ts`). It is the code the import itself answers for
    // the same row, so the two halves read alike. Provenance, not identity.
    'UNIQUE_VIOLATION',
    // [#20919] The bulk-import runner (`utils/import-runner.ts`) and the
    // mapping pipeline (`utils/import-mapping.ts`) moved here from
    // `@objectstack/rest`, and their row and refusal codes moved with them
    // (the rows left `@objectstack/rest`'s key, except `UNSUPPORTED_TRANSFORM`,
    // which rest's `resolveNamedMapping` still stamps too). Wire path: the
    // import door (`POST /data/:object/import`, the async import-job worker)
    // reports each row's `code` in its results, and the connector sync
    // executor in `@objectstack/service-automation` returns the same report.
    //
    // Five of the match-key row codes below (`AMBIGUOUS_MATCH`,
    // `BLANK_MATCH_KEY`, `DUPLICATE_MATCH_KEY`, `INEXACT_MATCH_KEY`,
    // `NON_SCALAR_MATCH_KEY`; not
    // `NO_MATCH`, since the batch creates an unmatched row) are also the
    // batch upsert's (`POST /data/:object/batch`, `operation: 'upsert'` with
    // `matchFields`, ruling 7777750322 on #41614): both doors match through
    // the one rule in `utils/match-key.ts`, and the batch stamps them with
    // `matchRowRefusal`
    // on a failed row's `errors[]` (`code`, `httpStatus`) in its `200`/`207`
    // per-row report. Nothing is written for a row that carries one. The
    // import reports the same codes on its own row shape, with no status.
    'AMBIGUOUS_MATCH',            // a row's match key matched more than one record the caller can read; 409 on a batch row
    // A row blank on every key set: no key to match by. At the batch door it
    // is always a row error (400) and never created, with one key set too
    // (ruling record 7787639223 on #41614). At the import door it is a row
    // error only for ordered key sets; with one key set an `upsert` creates
    // the row, and `update` mode or `skipBlankMatchKey` reports it skipped
    // (`ok: true`) under this same code.
    'BLANK_MATCH_KEY',
    // [#44981] An import row whose write was not confirmed (a lost connection, a
    // timeout) and whose key the database makes: the row may be stored, and
    // nothing can tell, so it is not sent again. A row's `code`, never a
    // response status.
    'IMPORT_ROW_OUTCOME_UNKNOWN',
    // [#44963] The rows of an import that brings documents with their lines
    // (`utils/import-documents.ts`): a document is written whole or not at all.
    // Row codes, never a response status.
    'DOCUMENT_REFUSED',           // another row of the same document is at fault, named in the row's `error`
    'DOCUMENT_ROWS_INVALID',      // the rows of one document do not form one: they disagree, stand apart, have no head, or are too many
    'DUPLICATE_MATCH_KEY',        // [#26133] a row shares its match key with another row of the same import or batch request; none of them is written, but for an earlier row the import had written before this one was found to be the same record (its company was known only then, or another key set of the import matched it); 400 on a batch row
    // [#42994] A row matched by a number field whose value the field cannot
    // hold exactly (an integer past 2^53, or a decimal with more digits than a
    // double carries), or by any field sent a JSON number past 2^53: rounded,
    // it names another record, so it is refused at both doors (400 on a batch
    // row), never matched and never created.
    'INEXACT_MATCH_KEY',
    'NO_MATCH',                   // import upsert found no record for the match key
    // [#39764 R-c, ruling 7792937708] A row whose value for a match key field
    // is an object or an array: it would reach the lookup as a filter
    // operator or a list, so it is refused as a row of its own at both doors
    // (400 on a batch row), never matched and never created.
    'NON_SCALAR_MATCH_KEY',
    'SUMMARY_RECOMPUTE_FAILED',
    'UNSUPPORTED_TRANSFORM',
    // [ADR-0150 D5, #31691] The inbound hook's one refusal moved here from
    // `@objectstack/trigger-api`: `inboundHookRefusal()`
    // (`security/inbound-hook-answer.ts`) renders the `401` every unverified
    // post gets, and both faces answer through it. Wire path: the trigger's
    // raw-app mounts (`POST /api/v1/automation/hooks/:flowName/:hookId` and its
    // qualified `…/hooks/:ns/:flowName/:hookId`) via `ApiTrigger`'s answer, and
    // the hosted `/automation` domain (`runtime/domains/automation-hooks.ts`)
    // for a qualified address its qualifier does not admit. Provenance only.
    'INVALID_SIGNATURE',          // hook secret did not verify the request body
    // The outbound-request guard (`@objectstack/core/egress`). Neither reaches
    // a wire envelope: `EGRESS_REFUSED` is the named reason a webhook
    // delivery dead-letters with and a flow `http` node fails with, when its
    // target is not public and not allowlisted (`EgressRefusedError`,
    // `egress/guarded-fetch.ts`); `EGRESS_ALLOWLIST_INVALID` is the boot's
    // refusal of a malformed or over-broad `OS_EGRESS_ALLOWED_TARGETS`
    // (`EgressAllowlistError`, `egress/policy.ts`).
    'EGRESS_REFUSED',
    'EGRESS_ALLOWLIST_INVALID',
  ],
  '@objectstack/types': [
    // [#20919] The REST door's error CLASSIFICATION half
    // (`data-error-classification.ts`: `mapDataError` through
    // `classifyDataError`) moved here from `@objectstack/rest`, and the codes
    // its table stamps moved with it. Wire path: every `@objectstack/rest`
    // route catch answers through `handleRouteError` / `sendThrownError`,
    // which resolve the thrown error through this table, and the bulk-import
    // runner adopts its verdict for each failed row.
    'CONCURRENT_UPDATE',
    'ERR_DATASOURCE_UNAVAILABLE',
    // [#27597] A sandboxed hook body aborted the operation with free text and
    // declared no code — no `refusals` catalogue entry, no `code` on its
    // throw. Answered at the status the body declared, else 400, with the
    // body's own sentence: `mapDataError`'s sandbox unwrap door and
    // `@objectstack/rest`'s declared-status passthrough both stamp it
    // (`UNDECLARED_HOOK_REFUSAL_CODE`). A declared code keeps its own answer.
    'HOOK_ABORTED',
    // [#22114] The `/meta` item write doors' optimistic-lock refusal, carrying
    // `currentVersion`: the arm `structuredCodeAnswer` stamps for a
    // `METADATA_CONFLICT` whose producer (metadata-protocol's conflict builder)
    // stated one. Wire path: the `/meta` save, publish, rollback and reset
    // routes answer through `handleRouteError`, which resolves the thrown
    // refusal through this table. The code itself is metadata-protocol's.
    'METADATA_CONFLICT',
    // The data API's host-configured per-query row budget
    // (`query-read-limits.ts`, `OS_DATA_QUERY_ROW_BUDGET`):
    // `QueryRowBudgetExceededError` declares it, 400, naming the budget.
    // Thrown by `metadata-protocol`'s `findData` (the list doors) and
    // `service-analytics`' `query` / `queryDataset` (the analytics, report and
    // dashboard reads), before the driver is asked, or on a budget probe's
    // answer.
    //
    // Deliberately NOT the standard `MAX_RECORDS_EXCEEDED` (400, `errors.zod.ts`:
    // a caller-side limit, the request asked for more than a request may
    // carry), which is what the same module answers for a page size over
    // `OS_DATA_MAX_PAGE_SIZE`. The budget bounds how DEEP a query walks:
    // `offset` plus the page, so a page well within the maximum is refused at
    // a deep enough offset, and the remedy is a narrower filter or a shallower
    // offset rather than a smaller page.
    'QUERY_ROW_BUDGET_EXCEEDED',
    'UNIQUE_VIOLATION',
  ],
  '@objectstack/hono': [
    'AUTH_CONFIG_ERROR',             // auth service threw while the adapter mounted it
  ],
  '@objectstack/plugin-hono-server': [
    // 413 from the transport's request-body limit (`src/body-limit.ts`): a body
    // over the limit (10 MiB by default, `maxRequestBodyBytes` /
    // `OS_HTTP_MAX_BODY_BYTES`) is not read past it, on the self-hosted server
    // and on `@objectstack/hono`'s `createHonoApp`, which imports the
    // refusal (`RequestBodyTooLarge`) and its answer
    // (`requestBodyTooLargeAnswer`) from here. Third EMITTER of the code `@objectstack/rest` registers; one
    // condition, the request carries more than the door accepts. Provenance,
    // not identity (see above).
    'PAYLOAD_TOO_LARGE',
  ],
  '@objectstack/service-messaging': [
    'DELIVERY_NEVER_SENT',           // [#8069] terminal delivery row with 0 attempts — a PARKED record of a delivery that could never be prepared, not one that failed. Redelivering it would be a FIRST send, and the row carries no HMAC signature because the secret that would have produced one is exactly what went missing, so it would go out unsigned (#7799). Distinct from DELIVERY_NOT_ELIGIBLE: that one says "wrong state, try when it settles"; this one says "never, fix the configuration instead"
    // "this delivery row's state does not permit the requested operation" —
    // ONE concept on TWO delivery surfaces of this package, deliberately
    // sharing one spelling (the contract review that passed commit 1a47a5368 ruled option B;
    // a second near-synonym code was rejected for the vocabulary sprawl
    // ADR-0112 exists to prevent). Stated per-surface because the two refuse
    // OPPOSITE halves of the state space — no single status predicate glosses
    // both, and the older "non-terminal state" wording named only the first:
    //   - `IHttpOutbox.redeliver` (`HttpRedeliverError`; the operator
    //     redeliver button) refuses a row that is NOT terminal —
    //     `redeliver` means send this AGAIN, so it wants `success`/`failed`/
    //     `dead` (`assertHttpRedeliverable`). Also raised when the producer's
    //     `RedeliverGuard` refuses, or itself throws (fail-closed on purpose:
    //     "we could not check" must never read as "allowed"), and when the
    //     terminal re-check AT THE WRITE misses because a dispatcher tick
    //     re-claimed the row mid-call — both `SqlHttpOutbox` and
    //     `MemoryHttpOutbox` report that miss instead of a false success
    //     (#11009).
    //   - `INotificationOutbox.ack` (`NotificationAckError`; commits 1a47a5368, d9cf78eaa)
    //     refuses a row that is not `in_flight` — an unclaimed `pending` row
    //     (the ack-as-cancel trap) or an already-terminal one, because `ack`
    //     records the outcome of a delivery the caller CLAIMED — AND, since
    //     commit d9cf78eaa, an `in_flight` row no longer held by the claim being
    //     completed: `ack` takes back the record `claim()` returned and the
    //     compare-and-set binds its (`claimed_by`, `claimed_at`) credential,
    //     so a claim lost to the `claimTtlMs` reap plus a re-claim (by ANY
    //     node, including the caller's own later claim) matches nothing and
    //     nothing is written. Also raised for a record handed back carrying
    //     no claim credential at all. BOTH backends raise every one of these
    //     refusals — `SqlNotificationOutbox` and `MemoryNotificationOutbox`,
    //     pinned on one table in
    //     `outbox-ack-claim-ownership.integration.test.ts`.
    // Distinct from DELIVERY_NEVER_SENT: this one says "wrong state for THIS
    // operation, try when it settles"; that one says "never, fix the
    // configuration instead".
    'DELIVERY_NOT_ELIGIBLE',
    // [#29068] `unregisterDevice`'s refusal for a device id the caller does
    // not hold, unknown or another user's alike (`deviceNotFoundError` in
    // `device-registry.ts`), so the answer never says the id exists for
    // somebody else. Wire path: `DELETE /api/v1/notifications/devices/:deviceId`
    // throws it out of the `/notifications` domain and the dispatcher answers
    // `404 NOT_FOUND` through `resolveThrownHttpError`.
    'NOT_FOUND',
  ],
  '@objectstack/trigger-api': [
    'ENQUEUE_FAILED',                // queue accepted the call but publish threw
    // [#13353] The hook endpoint's malformed-body refusals — `handleRequest`
    // (`api-trigger.ts`) answers 400 with this code for a body that is not
    // valid JSON or not a JSON object, and the package's OWN plugin serves
    // that `{ status, body }` verbatim (`plugin.ts`, `c.json(out.body,
    // out.status)` on the raw-app `POST .../automation/hooks/:flowName/:hookId`
    // route). Same handler, same door as the two rows beside it — the wire
    // vocabulary is named here, not at some other package's door. Provenance
    // only: the code was already registered (six other packages), so the
    // union, casing and every other row are unchanged.
    'INVALID_REQUEST',
    // `INVALID_SIGNATURE` moved to `@objectstack/core` (ADR-0150 D5, #31691):
    // the refusal is rendered there and this package answers through it.
  ],
  '@objectstack/cli': [
    // [#13353] The serve command's unknown-hostname guard (`commands/serve.ts`,
    // `unknown-hostname-guard`): a request whose hostname is bound to no
    // environment is answered 404 with this code by the CLI's OWN middleware
    // (`c.json`, the JSON limb beside the HTML one) on a server already
    // serving HTTP. The door is the stamping package itself. Second EMITTER of
    // the code `@objectstack/cloud-connection` already registers — one
    // condition, one vocabulary; provenance, not identity (see above).
    'ENVIRONMENT_NOT_FOUND',
    // [#28410, ADR-0146 D2] `os validate` refuses an item the override write
    // gate refuses (`utils/override-declarations.ts`, step 3a-iii): each row on
    // `errors` (`--json`, exit 1) carries this code, the one the publish doors
    // answer the same item with. `door: 'none'`: a CLI exit, no HTTP boundary.
    // Registered under `@objectstack/metadata-protocol`, so this row is
    // provenance, not identity.
    'NOT_OVERRIDABLE',
    // [#20367 ruling B] `os validate` / `os build` refuse a config whose default
    // export no stack producer built (`hasStackProvenance`, `@objectstack/spec`)
    // — right after load, before any other judgement, through each command's
    // catch-all (`--json`: `code` beside `error`, exit 1). `door: 'none'`: a CLI
    // exit, no HTTP boundary. Second EMITTER of the code `@objectstack/spec`
    // registers for `composeStacks`' refusal of an unbuilt input — one
    // condition, one vocabulary.
    'STACK_PROVENANCE_MISSING',
  ],
  '@objectstack/cloud-connection': [
    // [ADR-0126 §6 wall 3] install-local refused a marketplace UPGRADE that
    // would un-make an access choice made in this system (a switch-off a
    // vendor rename re-enables, a switch, clone reference or sharing rule row
    // whose name the package no longer ships, a sharing rule name collision, a
    // field deny a customer's set lacks), 409, before any write, until the
    // same request carries the finding set's token (`confirmAccessUpgrade`);
    // `details.findings` names each. Its own code because the caller's branch
    // is its own: neither UNIQUE_SCOPE_CONFIRMATION_REQUIRED's per-index
    // answer nor a conflict (which no confirmation lifts) leads to it.
    'ACCESS_UPGRADE_CONFIRMATION_REQUIRED',
    'CLOUD_FETCH_FAILED',            // fetching the manifest/bundle from cloud failed
    'CLOUD_UNCONFIGURED',            // no cloud endpoint configured on this runtime
    'DEVICE_CODE_FAILED',            // cloud rejected the device-code exchange
    'DRIVER_UNAVAILABLE',            // purge-sample-data: the data engine (objectql) or the metadata service is unavailable — cannot purge seeded rows (since #21773)
    'ENVIRONMENT_BIND_FAILED',
    'ENVIRONMENT_NOT_FOUND',
    // [#13353] `requireInstallCapability`'s 403
    // (`marketplace-install-local-plugin.ts`): a caller without the
    // install-local capability is refused on all four install/uninstall/
    // reseed/purge doors, by the plugin's OWN Hono routes — the same
    // plugin-route door this package's UNIQUE_SCOPE_CONFIRMATION_REQUIRED row
    // below already records. The wire value predates the row (provenance
    // only); the spelling is the #8211-waived FORBIDDEN synonym — the waiver
    // admits the (code, shadows) pair, and this row extends its emitter list,
    // never endorses the spelling for new code.
    'FORBIDDEN',
    // [ADR-0131 D6] install-local refused a requested `installMode` the
    // package's `installModes` does not permit (absent meaning `['managed']`),
    // 422, before any write; `details.permitted` names the modes it does.
    // Its own code because the consumer's branch is its own: retrying with a
    // permitted mode helps, and no edit of the package is needed.
    'INSTALL_MODE_NOT_PERMITTED',
    // [#41204] install-local refused a managed install whose agent the save
    // door's agent schema refuses (step 1c-agent-bounds,
    // `marketplace-install-local-agent-bounds.ts` `agentSpecInstallRefusal`),
    // 422, by the plugin's OWN Hono route, before any write; `details.failedItem`
    // and `details.path` name the agent. The code the unmanaged install's
    // copy answers the same agent with (through the save door), registered
    // under `@objectstack/metadata-protocol`: provenance, not identity.
    'INVALID_METADATA',
    'INVALID_REQUEST',
    'MANIFEST_CONFLICT',             // manifest_id already defined by local code, or a package the artifact delivers is held by another install, local code, an unrecorded install or an unreadable install record (details.heldElsewhere)
    'MARKETPLACE_PROXY_FAILED',
    'MARKETPLACE_STORAGE_FAILED',    // install-record read/write failed
    'MARKETPLACE_UNAVAILABLE',
    // [cloud#3814 R6] install-local refused `POST` (install) and `DELETE …/:manifestId`
    // (uninstall), 409, on the plugin's OWN Hono routes, right after admission
    // and before the body or the ledger is read, because the deployment
    // declares several replicas on the Redis cluster driver
    // (`declaresMultiReplicaOnRedis`, `@objectstack/service-cluster`): these
    // doors change only the serving replica's own ledger and kernel, so the
    // other replicas would never see the change. The message names the
    // maintenance-window recipe; nothing is written. The string is spelled
    // once in `@objectstack/service-cluster` (a shared constant one package
    // over; see PROVENANCE_WAIVERS), so every package-change door refusing
    // under the same condition answers the same code.
    'MULTI_REPLICA_PACKAGE_CHANGE_REFUSED',
    'NOTHING_TO_PURGE',              // package declares no seed datasets
    // [#28410, ADR-0146 D2] install-local refused a managed install whose items
    // the override write gate refuses (step 2d, `marketplace-install-local-plugin.ts`),
    // 403, by the plugin's OWN Hono route, before any write; `details.refusals`
    // names each item. The code the publish doors answer the same item with,
    // registered under `@objectstack/metadata-protocol`: provenance, not identity.
    'NOT_OVERRIDABLE',
    // [#47976] `POST /marketplace/install-local` over the door's own bound of
    // 32 MiB (or the operator's higher limit): refused with size and bound, with
    // nothing installed (`marketplace-install-local-plugin.ts`). Fourth EMITTER of
    // the code `@objectstack/rest` registers; the same condition. Provenance, not
    // identity (see above).
    'PAYLOAD_TOO_LARGE',
    'PLUGIN_INSTALL_FAILED',
    'PLUGIN_MANIFEST_INVALID',
    'PLUGIN_REGISTER_FAILED',
    'RESEED_NO_ROWS',                // reseed ran but wrote nothing
    'RESEED_SKIPPED',                // reseed declined to run; message carries why
    // [epic cloud#3652 Q3, #30884] install-local refused a managed UPGRADE
    // whose package upgrade plan (`comparePackageVersions`,
    // `@objectstack/metadata-core`) lists an undeclared suspected rename (a
    // stored field removed while one is added, nothing linking them) or a
    // `needs_confirm` / `destructive` type change — or has no installed
    // record it can read to compare against — 409, before any write
    // (step 2c′, after the access gate), until the same request carries the
    // finding set's token (`confirmSchemaUpgrade`); `details.findings` names
    // each. The sibling of ACCESS_UPGRADE_CONFIRMATION_REQUIRED above, its own
    // code because its findings and its token are its own: an access token
    // never confirms a schema finding, nor the reverse. READ off the wire by
    // `os package install` (`packages/cli/src/commands/package/install.ts`),
    // which prints each finding and the `--confirm-upgrade` retry.
    'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED',
    // [#9246] ADR-0120 D5e posture gate: the marketplace install seam stops an
    // install that declares installation-wide (`'global'`) unique constraints
    // under the `isolated` tenancy posture, 409, until the caller confirms them
    // (`marketplace-install-local-plugin.ts`; message + machine-readable
    // per-index `details.findings`). Emitted by the plugin's OWN Hono route —
    // the `plugin-route` door #9223 surfaced — and READ off the wire:
    // `packages/cli/src/commands/package/install.ts` branches on the literal to
    // print the per-index decision list. Reported by the #8087
    // dispatcher-vocabulary gate once #9223 taught the scan to see a constant
    // in an object literal (`GLOBAL_UNIQUE_CONFIRMATION_REQUIRED`,
    // `packages/types/src/unique-scope-install-gate.ts`); the ledger is
    // door-agnostic.
    'UNIQUE_SCOPE_CONFIRMATION_REQUIRED',
  ],
  '@objectstack/service-settings': [
    'INTERNAL',
    'SETTINGS_ACTION_FAILED',        // a declared action ran and reported ok:false
    'SETTINGS_CRYPTO_UNAVAILABLE',   // [#8273] fail-closed write refusal: declared-encrypted value, nothing confidential wired to encrypt it — a SERVER fault (500, deliberately not 503: no retry succeeds until an operator wires a cryptoProvider; the message carries that fix)
    'SETTINGS_ENGINE_NOT_BOUND',      // pre-bind write refusal: a write reached SettingsService before `bindEngine`, where it would have resolved successfully while nothing reached `sys_setting` (503, temporal — the identical write succeeds one lifecycle phase later; the class carries the status itself because the window closes at `kernel:ready` and no HTTP socket exists until `kernel:listening`, so no door can reach it)
    'SETTINGS_FORBIDDEN',
    'SETTINGS_LOCKED',
    'SETTINGS_UNKNOWN_KEY',
    'SETTINGS_UNKNOWN_NAMESPACE',
    'SETTINGS_VALIDATION',
    'UNKNOWN_KEY',                // wire twin of SETTINGS_UNKNOWN_KEY — candidate for batch-2 unification
    'UNKNOWN_NAMESPACE',
  ],
  '@objectstack/service-automation': [
    'AUTOMATION_UNSCOPED_RUN_DATA_ACCESS',
    'EXECUTION_ERROR',
    'INVALID_SCREEN_INPUT',       // [#21724] resume input violates the suspended screen's declared field contract (400, retryable)
    'INVALID_SIGNAL',             // resume signal refused with the run left parked (400): it writes an engine-internal variable or a reserved key, names a branch the parked node does not have, supplies what the step does not ask for, or sends an `output` key with too many parts or whose place the run already holds
    // [#21106] The connector sync executor (`connector-pull.ts`,
    // `pullConnectorSource`) stamps this row and `UNSUPPORTED_TRANSFORM` below
    // onto `ConnectorPullError.code` through its local `refuse(code, status,
    // reason, message)` helper: 404 when no mapping artifact has the requested
    // name, 400 for a `javascript` transform a pull does not execute. The class
    // ships in this package's `dist`. No HTTP door on this tree (nothing invokes
    // the pull yet; the thrown value is the boundary). Both codes are already
    // registered under `@objectstack/rest` (and `UNSUPPORTED_TRANSFORM` under
    // `@objectstack/core`), so these rows are provenance, not identity.
    // `check:error-code-provenance` cannot see a `refuse(...)` call site (a
    // declared blind spot), so `check-error-code-provenance.test.ts` pins both
    // rows by hand.
    'MAPPING_NOT_FOUND',
    'NODE_FAILURE',
    'NO_EXECUTOR',
    // [ADR-0131 D6] The stored-flow credential move (`flow-credential-migration.ts`)
    // records a legacy organization-scoped flow row it cannot re-save on its
    // report's `failed[]` with the code the metadata protocol refuses such a
    // write with. Report data in the `sys_migration` receipt and an `error` log
    // line — no HTTP door; registered under `@objectstack/metadata-protocol`
    // too, so this row is provenance, not identity.
    'NOT_OVERRIDABLE',
    // [ADR-0153 D8] The row verdict of a pull under a walled tenancy posture
    // (`sync-organization-wall.ts`): the mapping gives the row an organization
    // other than its job's. Carried in the import results and the refused-row
    // lists of `sys_sync_run`, never as a request's own error.
    'ORGANIZATION_MISMATCH',
    'RESUME_CHILD_PENDING',       // [#27877] parent-id resume of a map whose item child run is still suspended (409; resume the named child) — or [#27971] whose item row is gone without a `cancelled` history (409; cancel the parent run)
    'RESUME_IN_PROGRESS',         // duplicate resume refused while the first is running
    'RUN_NOT_FOUND',              // no suspension for this run id — unresumable for good
    'STORE_UNAVAILABLE',          // durable suspended-run store unreadable — existence unknown
    'UNSUPPORTED_TRANSFORM',      // [#21106] see `MAPPING_NOT_FOUND` above
  ],
  '@objectstack/service-analytics': [
    'CUBE_NOT_FOUND',
    'DATASET_INVALID',             // [#5367] dataset/selection refusal raised by `dataset-refusal.ts`
    // [#22634] The generic-exit gate (`api-exposure-door.ts`) stamps the data
    // door's two exposure codes. Measured on the wire: `/analytics/query` and
    // `/analytics/sql` through the runtime dispatcher, `/analytics/dataset/query`
    // through rest. `@objectstack/rest` keeps its own rows for the data door.
    'OBJECT_API_DISABLED',
    'OBJECT_API_METHOD_NOT_ALLOWED',
    // [#35525] …and the data door's disabled-package refusal, stamped by the
    // same gate (`api-exposure-door.ts`) for an object of a disabled package
    // in a query's read set: 404, the data route's own sentence. Same wire
    // paths as the two above. Provenance, not identity:
    // `@objectstack/metadata-protocol` keeps its row for the data door.
    'OBJECT_PACKAGE_DISABLED',
    'RAW_SQL_UNSUPPORTED',
    'READ_SCOPE_COMPILE_FAILED',   // [#5367] RLS read-scope lowering failed fail-closed — a SERVER fault (500), never the caller's
  ],
  '@objectstack/mcp': [
    // [#22664] The stdio data bridge's exposure gate (`stdio-data-bridge.ts`,
    // `enforceApiExposure`) stamps the data door's two exposure codes onto the
    // thrown `McpExposureError.code` — 404 for `apiEnabled: false`, 405 with
    // `allowedOperations` for a whitelist that does not grant the verb — before
    // every stdio data verb and the ADR-0101 record resource. The stdio data
    // tools flatten the throw to its message (`errorResult(messageOf(err))`),
    // so no MCP result carries the code today: a `door: 'none'` row under the
    // "door or no door" ruling above. `@objectstack/rest` keeps its own rows
    // for the data door.
    'OBJECT_API_DISABLED',
    'OBJECT_API_METHOD_NOT_ALLOWED',
    // The `delete_record` and `delete_records` tools' confirmation gate
    // (`mcp-http-tools.ts`, `deleteConfirmationRefusal`): a record delete
    // without the confirmation member as the boolean `true` is refused, 428,
    // `details` shaped as `ActionConfirmationRequiredDetails` with `actionName`
    // the tool's name. `delete_record` refuses before any bridge is reached;
    // `delete_records` reads its selection first and answers a `preview`
    // beside the refusal, deleting nothing. With the member, a bulk delete,
    // one the recycle bin does not keep and a single delete past the allowance
    // are refused with it too, `details.reason` set, when the person did not
    // confirm (`delete-confirmation.ts`). Rendered on both transports.
    // Second EMITTER of the code `@objectstack/runtime` registers for
    // `run_action`'s gate: provenance, not identity.
    'ACTION_CONFIRMATION_REQUIRED',
    // [ADR-0106 D6 tier 3] The stdio data bridge's object-schema reads
    // (`stdio-data-bridge.ts`, `callerObjectView`: `describe_object`,
    // `list_objects`, the `objectstack://objects` resources) answer 503 with
    // this code when the caller's field visibility cannot be evaluated or the
    // masked projection would leave no field; `mcp-server-runtime.ts` renders
    // it as the tool's coded result. Third EMITTER, after `@objectstack/rest`
    // and `@objectstack/runtime`: provenance, not identity.
    'FIELD_VISIBILITY_UNRESOLVED',
    // The stdio data bridge's delete at the version its caller read
    // (`stdio-data-bridge.ts`, `versionPrecondition`): a record edited since a
    // person was asked to confirm its delete stays, 409, as on the data door.
    // `delete_record` answers it; `delete_records` lists the record in
    // `changed`. A further EMITTER of the data door's code.
    'CONCURRENT_UPDATE',
  ],
  '@objectstack/service-datasource': [
    'DATASOURCE_ADMIN_ERROR',      // lifecycle/validation refusal from the datasource-admin service
    'EXTERNAL_DATASOURCE_ERROR',   // introspection/connection-test refusal from the external-datasource service
  ],
  // [#37100] ADR-0161 K7 rules 4 and 5: a write or a search carrying an index
  // fingerprint other than the one the source's stored generation was built
  // under is refused 409 with this code, never served from or written into
  // that generation. Stamped by each knowledge adapter that keeps generations,
  // and asserted by name in the adapter contract suite (`./testing`).
  '@objectstack/service-knowledge': [
    'KNOWLEDGE_REBUILD_REQUIRED',
  ],
  '@objectstack/knowledge-memory': [
    'KNOWLEDGE_REBUILD_REQUIRED',
  ],
  '@objectstack/knowledge-pgvector': [
    'KNOWLEDGE_REBUILD_REQUIRED',
  ],
  // [#37107] The libSQL store, moved in from the cloud repo: the same refusal,
  // and also for a source whose only index is a table of its earlier releases.
  '@objectstack/knowledge-turso': [
    'KNOWLEDGE_REBUILD_REQUIRED',
  ],
  '@objectstack/plugin-audit': [
    'FEEDS_DISABLED',
    'FILES_DISABLED',
  ],
  '@objectstack/plugin-approvals': [
    'FORBIDDEN',
    'RECORD_LOCKED',
    // [#17909] Second EMITTER of the code — `@objectstack/rest` already
    // registers it for the THROW path, where the approvals door's
    // `handleApprovalError` catch maps a `RESUME_FAILED:`-prefixed message to
    // a 500 whose body names that same code, and the producer's declaration is
    // never read. This row is the OTHER moment, and it is not that one: the
    // `resumeFailure` member `ResumeFailureReport` declares
    // (`contracts/approval-service.ts`) rides a SUCCESS answer, where the door
    // has no envelope to stamp — `decide` / `recall` are served by
    // `res.json(out)` (rest-server.ts), which copies the service's result
    // verbatim, and `packages/rest/src` spells `resumeFailure` nowhere. So the
    // wire value IS this package's own literal, reachable end to end (the
    // #8035 test), and the door names no vocabulary here to waive it under.
    // One code, not three: the member's docblock also names
    // `RESUME_TARGET_LOST` and `RESUME_IN_PROGRESS`, and this package stamps
    // neither in a scanned position — `RESUME_TARGET_LOST` is a thrown message
    // prefix served under rest's row, `RESUME_IN_PROGRESS` is compared, never
    // constructed, and is emitted by `@objectstack/service-automation`, which
    // carries its own row. A row for a code this package does not stamp would
    // be the dead weight this file's gate refuses.
    'RESUME_FAILED',
  ],
  '@objectstack/plugin-security': [
    // [#7474] `controlled_by_parent` declared with no `master_detail` relation.
    // Second EMITTER of the code — `@objectstack/metadata-protocol` already
    // registers for the metadata publish path (`saveMetaItem`); one condition,
    // one vocabulary. Per this file's header, a code emitted by several
    // packages is listed once per emitting package — provenance, not identity
    // (see above; #7504).
    'INVALID_METADATA',
    // [#19441] Provenance rows for the class-field stamps
    // (`readonly code = '…'`) this package ships in `dist` — a spelling
    // `check:error-code-provenance` declares itself blind to, which is how
    // they went unlisted. Each code is already registered by another package;
    // per this file's header a code emitted by several packages is listed
    // once per emitting package — provenance, not identity — so the union,
    // its casing and every other package's rows are unchanged.
    // `PackagedPermissionSetLockedError` and
    // `PackagedPermissionSetProvenanceUnknownError`
    // (`packaged-permission-set-lock.ts`), 403: a metadata-door save targets a
    // package-declared permission set, or one whose provenance cannot be
    // determined (fail-closed). Deliberately the SAME envelope
    // `@objectstack/metadata-protocol`'s ADR-0005 tier gate answers for this
    // condition — one condition, one vocabulary. NOT a `StandardErrorCode`
    // member: it is an extension code registered here, under that package and
    // now this one.
    'NOT_OVERRIDABLE',
    // [ADR-0142 D3/D4] 422: a caller-supplied `queue` (an insert naming one, or
    // a move) names no queue that resolves in the row's organization — neither
    // a declared queue switched on there nor one of its `sys_queue` rows.
    // Raised by the ownership gate (step 3.5) before the write; a rule's
    // unresolved target is never a refusal (D5).
    'QUEUE_NOT_FOUND',
    'SUGGESTION_NOT_FOUND',
    'SUGGESTION_STATE',           // suggestion exists but is not in a confirmable/dismissable state
    // [#26189] `DelegationScopeViolationError` (`errors.ts`), thrown by the
    // delegated-administration gate (`delegated-admin-gate.ts`).
    'DELEGATION_SCOPE_VIOLATION', // [#26189] 403: a delegated administrator's write on `sys_user_position` / `sys_user_permission_set` falls outside the caller's OWN `adminScope` (ADR-0090 D12): a business unit outside the delegated subtree, a permission set not in the scope's allowlist, or a target user outside the subtree. The message is the gate's reason, which describes only the caller's own scope, so a client may show it; every other refusal of the gate stays `PERMISSION_DENIED`, opaque (ruling #24914 B′). Its own meaning, not a synonym: `PERMISSION_DENIED` says nothing about which scope refused
  ],
  '@objectstack/plugin-webhooks': [
    // [#13353] The redeliver endpoint's malformed-body refusal — the plugin
    // mounts `POST /api/v1/webhooks/redeliver` DIRECTLY on the raw Hono app
    // (`webhook-outbox-plugin.ts`, `registerAdminRoutes`) and answers 400 with
    // this code when the body is not JSON. The door is the stamping package
    // itself (the same raw-app plugin-route door shape as
    // UNIQUE_SCOPE_CONFIRMATION_REQUIRED under cloud-connection); its sibling
    // refusals on the route use standard-catalog members (`UNAUTHENTICATED`,
    // `MISSING_REQUIRED_FIELD`), which need no row. Provenance only: the code
    // was already registered by six other packages.
    'INVALID_REQUEST',
  ],
  '@objectstack/organizations': [
    // [commit 613bfbd3d] The walled-posture membership-policy gate (#16130, ADR-0132):
    // `assertWalledMembershipPolicyDeclared` (`membership-policy-gate.ts`)
    // throws `WalledMembershipPolicyError` — this code as `code` via the
    // exported `MEMBERSHIP_POLICY_ERROR_CODE`, no `status` — when a walled
    // posture is requested and `auth.membership_policy` is undeclared (with
    // no effective policy other than `auto`) or invalid. Registered under the
    // #16404 ruling (door or no door; see the header): the code ships in this
    // package's `dist/index.js` (measured), the package's first row.
    // `door: 'none'` on this tree — the reading its `boot-refusal` row in
    // `dispatcher-error-vocabulary.ts` recorded and this row ratchets out,
    // re-checked here: the plugin runs the gate from its `kernel:bootstrapped`
    // hook (`organizations-plugin.ts`), which fires before `kernel:listening`
    // opens the socket, so no request is ever served by a deployment this
    // refuses. The `code` exists so a multi-kernel host can discriminate this
    // refusal from its neighbours structurally, across module instances. Not
    // a synonym of any standard member (`WALLED`, `MEMBERSHIP`, `POLICY`,
    // `UNDECLARED` are tokens none carries).
    'WALLED_MEMBERSHIP_POLICY_UNDECLARED',
  ],
  '@objectstack/driver-memory': [
    // [#13254] Provenance for the in-memory driver's uniqueness refusal, which
    // commit 56c093c4d (field-level `unique`) and #13239 (declared `indexes[]` entries)
    // made real: a colliding write is REFUSED rather than landed. Stamped in
    // ONE place for both declaration surfaces — `conflictRefusal`
    // (`packages/drivers/driver-memory/src/memory-unique-constraint.ts`),
    // `code: 'UNIQUE_VIOLATION'` / `status: 409` via the package's exported
    // `UNIQUE_VIOLATION_CODE` / `UNIQUE_VIOLATION_STATUS`.
    //
    // Second EMITTER of the code `@objectstack/rest` already registers for the
    // SQL conflict; the wire identity is deliberately the SAME, so a suite that
    // swaps this driver for SQLite sees ONE envelope. Per this file's header, a
    // code emitted by several packages is listed once per emitting package —
    // provenance, not identity.
    //
    // Wire-reachable by the test the "Retiring a code" section above applies
    // (#8035): an ordinary create/update on an object with a `unique` field
    // reaches `InMemoryDriver.create` on a server already serving HTTP, and
    // `resolveThrownHttpError` puts the driver's `code`/`status` on the
    // envelope. This row adds provenance ONLY: the code was already registered,
    // so the union, its casing and every other package's rows are unchanged.
    // Registered late for exactly the reason the row is worth having — no
    // admission rule checks WHO emits, so an unlisted emitter is invisible to
    // every gate the repo has.
    'UNIQUE_VIOLATION',
    // [commit 613bfbd3d] The in-memory driver's tenancy refusal —
    // `MemoryMultiTenantUnsupportedError` (`memory-tenancy-guard.ts`) carries
    // this code as `code` via the exported `MULTI_TENANT_UNSUPPORTED_CODE`,
    // no `status`; thrown by `assertSingleTenantPosture` and
    // `assertObjectsNotTenantScoped`, which `memory-driver.ts` calls.
    // Registered under the #16404 ruling (door or no door; see the header):
    // the code ships in this package's `dist/index.js` (measured), so its
    // spelling is the face a host's `code` match pins — "host boot matching
    // is not wire vocabulary" (#8035) no longer exempts a shipped code.
    // `door: 'none'` on this tree — the reading its `boot-refusal` row in
    // `dispatcher-error-vocabulary.ts` recorded and this row ratchets out:
    // the driver-memory twin of the `driver-mongodb` row below, same guard
    // shape, same constant name, same pre-HTTP abort. Not a synonym of any
    // standard member (`MEMORY`, `TENANT`, `UNSUPPORTED` are tokens none
    // carries).
    'MEMORY_MULTI_TENANT_UNSUPPORTED',
  ],
  '@objectstack/driver-mongodb': [
    // [commit 613bfbd3d] The MongoDB driver's tenancy refusal —
    // `MongoDBMultiTenantUnsupportedError` (`mongodb-tenancy-guard.ts`)
    // carries this code as `code` via the exported
    // `MULTI_TENANT_UNSUPPORTED_CODE`, no `status`; thrown by
    // `assertSingleTenantPosture` and `assertObjectsNotTenantScoped`, which
    // `mongodb-driver.ts` calls. Registered by #3724, UNregistered by #8035
    // on "host boot matching is not wire vocabulary" (this owner key came
    // out with it, the package's only row), and re-registered here under the
    // #16404 ruling, which supersedes exactly that ground — a deliberate
    // reversal on the record, not drift; the header's "Retiring a code"
    // section carries both halves. The code ships in this package's
    // `dist/index.js` (measured). `door: 'none'` on this tree — the reading
    // its `boot-refusal` row in `dispatcher-error-vocabulary.ts` recorded and
    // this row ratchets out, re-checked at the host: `packages/cli/src/commands/serve.ts`
    // matches `e?.code === 'MONGODB_MULTI_TENANT_UNSUPPORTED'` and RETHROWS,
    // so `os serve` aborts pre-HTTP rather than booting with no driver.
    // #8035's reading of the one request-reachable trigger (a documented
    // best-effort catch that logs and continues) is that ruling's, not
    // re-measured here. Not a synonym of any standard member.
    'MONGODB_MULTI_TENANT_UNSUPPORTED',
  ],
  '@objectstack/driver-sql': [
    // [#11991] The #11756 ruling's refusal (maintainer, 2026-08-25, verbatim
    // 「同意」 on 「C，但 pgnative 归入 Postgres 家族」): a knex client this
    // driver recognises on the PostgreSQL WIRE — `redshift`, `cockroachdb` —
    // reached the DDL path, where emitting Postgres DDL would have built a
    // table of the wrong shape rather than failing. 501, the status
    // `HttpStatusErrorCodeMap` already names for "this server does not do
    // that": the request is well-formed and nothing faulted.
    //
    // Registered from the start — not left driver-local, as
    // `MULTI_TENANT_UNSUPPORTED_CODE` was until commit 613bfbd3d — because it IS
    // wire-reachable: publishing a drafted object calls
    // `engine.syncObjectSchema` → `SqlDriver.syncSchema` → the DDL gate, on a
    // server already serving HTTP. That is the exact test #8035 applied when
    // it UNregistered `MONGODB_MULTI_TENANT_UNSUPPORTED` for failing it — a
    // removal commit 613bfbd3d reversed under #16404; the test now decides only what a
    // door answers with, never whether a shipped code is registered.
    // Producer: `packages/drivers/driver-sql/src/dialect-emission-refusal.ts`.
    'SQL_DIALECT_EMISSION_UNSUPPORTED',
    // [#21185] An upsert whose conflict lands on a row outside the
    // organization the row is written under is refused with this code and
    // `status: 409`, stamped through `UPSERT_UNIQUE_VIOLATION_CODE` /
    // `UPSERT_UNIQUE_VIOLATION_STATUS` (`packages/drivers/driver-sql/src/sql-driver.ts`).
    // `TursoDriver` throws the same constructor on its remote face through
    // `SqlDriver`, so `@objectstack/driver-turso` stamps nothing and carries no
    // row for it. The ruling on #21185 (record 5934879010, refinement 2) chose
    // the code `create()` answers for the same collision, and ⛔ no new code.
    //
    // Provenance ONLY: a code `@objectstack/types`, `@objectstack/plugin-security`
    // and `@objectstack/driver-memory` already register, so the union, its casing
    // and every other package's rows are byte-unchanged. Per this file's
    // header, a code emitted by several packages is listed once per emitting
    // package.
    //
    // `door: 'none'` on this tree. No HTTP route reaches the driver's
    // `upsert`: the engine has no upsert door, and the sandbox body runner's
    // upsert falls back to insert. The thrown value is the boundary, for a
    // connector, plugin or host calling the driver directly, and that is why
    // it ships in `dist` and is registered (#16404, "Door or no door").
    'UNIQUE_VIOLATION',
    // [ADR-0131 D9, stage 8d] The autonumber counter refuses an organization-
    // less row on a tenant table wherever this driver registered the
    // organization object, instead of filing it under the retired
    // organization-less counter. Stamped through
    // `ORGANIZATIONLESS_COUNTER_REFUSAL_CODE`
    // (`packages/drivers/driver-sql/src/organizationless-counter-refusal.ts`);
    // `TursoDriver`'s remote face throws through the same
    // `resolveSequenceTenantId`, so `@objectstack/driver-turso` carries no row.
    // Provenance ONLY: the engine refuses the same write under this code
    // (`@objectstack/objectql` above), and one condition keeps one name.
    'ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED',
  ],
  '@objectstack/driver-turso': [
    // [#44542] What a short transaction on a remote database answers when it
    // did not go through (ADR-0119 D4; `RemoteUnitError`, `remote-unit.ts`).
    // The first three are 409 and nothing was stored, so the same save can be
    // sent again (a call that comes after the commit is refused as ended too,
    // and says so); the last is 500, and the save may be stored. Never 404, 405
    // or 501: a client reads those as "no transactions here" and saves the
    // records one by one.
    'ERR_TRANSACTION_BUSY',
    'ERR_TRANSACTION_TIME_LIMIT',
    'ERR_TRANSACTION_ENDED',
    'ERR_TRANSACTION_OUTCOME_UNKNOWN',
    // [#44543] 422: another save, with other content, is stored under the key
    // the caller sent. Nothing of this one was stored.
    'ERR_IDEMPOTENCY_KEY_REUSED',
    // [#14287] Provenance for the Turso REMOTE transport's unsafe-identifier
    // refusal. Identifiers are INLINED into that transport's SQL (SQLite
    // cannot bind one), so `object`, `field`, the `groupBy` output key, DDL
    // table/column names and index names are all held to `SAFE_IDENTIFIER` —
    // and every one of those positions threw a BARE `Error`, which
    // `mapDataError` served as a sanitised 500. The caller was told the server
    // faulted when their own identifier was refused. Stamped in ONE place for
    // all of them — `unsafeIdentifierError`
    // (`packages/drivers/driver-turso/src/remote-transport.ts`), `code:
    // 'INVALID_REQUEST'` / `status: 400` via the exported
    // `UNSAFE_IDENTIFIER_CODE` / `UNSAFE_IDENTIFIER_STATUS`, and read by the
    // free `assertSafeIdentifier` in `remote-canonical-backfill.ts` too.
    //
    // Provenance ONLY — the eighth EMITTER of a code seven packages already
    // register, so the union, its casing and every other package's rows are
    // byte-unchanged. Per this file's header, a code emitted by several
    // packages is listed once per emitting package.
    //
    // `INVALID_REQUEST` rather than a new "unsafe identifier" code by triage
    // ruling (2026-09-02, #14287): the identifier arrived well-formed and is
    // refused on its SHAPE, which is what this code already names for seven
    // other emitters — and a code minted for one driver's guard would be a
    // permanent vocabulary entry. ⛔ Not `INVALID_QUERY`: the DDL and
    // index-sync positions reach the refusal with no query in sight.
    //
    // Wire-reachable by the test the "Retiring a code" section applies
    // (#8035), on two independent paths on a server already serving HTTP:
    // publishing an object calls `engine.syncObjectSchema` →
    // `TursoDriver.syncSchema` → `RemoteTransport.syncSchema`'s table/column
    // gate (the same argument `SQL_DIALECT_EMISSION_UNSUPPORTED` above makes),
    // and an aggregate query reaches the `object` / `field` gate in
    // `RemoteTransport.aggregate`. `resolveThrownHttpError` then puts the
    // `code`/`status` on the envelope. The backfill module's twin producer is
    // NOT the evidence — its callers flatten the throw into a report by
    // design (ADR-0053 D-B3), which its own docblock records.
    'INVALID_REQUEST',
  ],
  '@objectstack/spec': [
    // [#27237] `door: 'none'` — `ConnectorCredentialRejectedError`
    // (`integration/connector-provider-errors.ts`), thrown by a connector
    // provider factory whose upstream refused the instance's credential (401 /
    // 403, carried as `status`). The automation materializer catches it and
    // degrades the instance; no HTTP door on this tree answers with it, the
    // thrown value is the boundary.
    'CONNECTOR_CREDENTIAL_REJECTED',
    // [#27401] `door: 'none'` — `ConnectorUpstreamChangedError`
    // (`integration/connector-provider-errors.ts`), thrown by a connector
    // provider factory whose upstream serves a definition that differs from a
    // pin the instance declares (the mcp provider's
    // `providerConfig.toolsSnapshot`). The automation materializer catches it
    // and degrades the instance, re-checking with backoff; no HTTP door on this
    // tree answers with it, the thrown value is the boundary.
    'CONNECTOR_UPSTREAM_CHANGED',
    'CONNECTOR_UPSTREAM_UNAVAILABLE',
    // `door: 'none'` on the `PLUGIN_UI_REQUIRED_KEY_MISSING` reading below, read
    // as: no door answers with this code as its `error.code`. The
    // `controlled_by_parent` master refusal's code (`data/controlled-by-parent-master.ts`),
    // stamped on the zod ISSUE as `params.code` beside `params.shape` by
    // `ObjectSchema`'s refinement and `defineStack`'s extension-merge gate, never
    // on a thrown error, and not in the `message`; no `status` of its own.
    // Visible on the zod issue itself (any `safeParse`, the Studio settings
    // tab's path, which keys its localized wording on it), on `defineStack`'s
    // `STACK_SCHEMA_INVALID` refusal, whose `issues` are the raw zod issues, and
    // inside the metadata save door's `422 INVALID_METADATA` body, on an
    // `issues[]` entry: `zodIssuesToMetadataIssues` carries the registered
    // refusal there as `params.code` beside `params.shape`, while the body's
    // `code` is `INVALID_METADATA` and the entry's own `code` stays zod's issue
    // code ('custom'). The read path's `_diagnostics.errors[]` does not carry it.
    'CONTROLLED_BY_PARENT_MASTER_INVALID',
    'EXTERNAL_SCHEMA_MISMATCH',
    'EXTERNAL_SCHEMA_MODE_VIOLATION',
    'EXTERNAL_WRITE_FORBIDDEN',
    // [#16449] The eight rows below — through `STACK_TRIGGER_CAPABILITY_REQUIRED`
    // — are `door: 'none'` codes — raised at
    // authoring / boot, before any HTTP boundary exists — registered under the
    // #16404 ruling (door or no door; see the header). Each ships in this
    // package's `dist`, so its spelling is the face a consumer's
    // `catch (e) { switch (e.code) }` pins; none reaches a wire on this tree,
    // so registering them changes no HTTP body. The `boot-refusal` rows they
    // carried in `dispatcher-error-vocabulary.ts` ratcheted out with this
    // batch — that reachability reading now lives here, one line per row.
    //
    // `PluginSchema`'s one conditional requirement — `type: 'ui'` owes
    // `staticPath` and `slug` (#16334). Stamped by the schema's `superRefine`
    // on the zod ISSUE (`params.code`, and at the head of `message`), never on
    // a thrown error; `PluginLoader.validatePluginContract` re-raises the issue
    // inside its `PLUGIN_CONTRACT_VIOLATION` envelope at `kernel.use()`. No
    // `status` of its own — it rides that envelope's.
    'PLUGIN_UI_REQUIRED_KEY_MISSING',
    // The `defineStack` refusals (#14552, #15963) — one code per raise
    // site, every one `status: 422` (`StackRefusalError`, `stack.zod.ts`), the
    // findings the site collected on `issues`. Raised by `os validate` /
    // `os build` and the `os serve` / `os migrate` host configs, where a throw
    // aborts before any HTTP boundary exists (measured: zero `defineStack`
    // call sites under `packages/runtime/src` + `packages/rest/src`).
    'STACK_CAPABILITY_UNKNOWN',                  // `requires` names a token no runtime provides
    'STACK_CROSS_REFERENCE_INVALID',             // items name objects the stack does not define (the ADR-0130 matrix, plus the duplicate-action-key / global-`update` / mapping-transform findings the same aggregate carries)
    'STACK_NAMESPACE_PREFIX_INVALID',            // an object name lacks the `manifest.namespace` prefix
    // [#20367 ruling B] The provenance refusal of the same family: an input
    // `composeStacks` was handed that no stack producer built (a plain object,
    // a spread or JSON copy of a built stack), `status: 422`, one `issues`
    // entry per refused input. `door: 'none'` on the same reading as the rows
    // around it. Second emitter: `@objectstack/cli` raises the same code at
    // `os validate` / `os build` for an unmarked default export — see its row.
    'STACK_PROVENANCE_MISSING',                  // the value was not built by `defineStack` / `composeStacks` (`hasStackProvenance` is false)
    'STACK_SCHEMA_INVALID',                      // `ObjectStackDefinitionSchema.safeParse` failed; `issues` carries the zod issues structurally
    // [ADR-0019 D3 as amended · #32810] Two raise sites, one rule: `defineStack`
    // (the stack's own package and each `packages[]` body) and `composeStacks`
    // (a flat composition's one selected manifest, each `packages[]` body, and
    // the artifact's manifest id with the top-level apps no body declares).
    // `door: 'none'` on the same reading as the rows around it.
    'STACK_SINGLE_APP_VIOLATION',                // an `app` or `module` package declares more than one app (ADR-0019 D3 as amended)
    'STACK_TRIGGER_CAPABILITY_REQUIRED',         // an auto-launched flow while `requires` omits `triggers` or `automation` (the pair installs its trigger)
    // [ADR-0131 D6] Another `defineStack` refusal, same family and same
    // reading (`door: 'none'`, `status: 422`): the package permits the
    // `unmanaged` install mode while it carries what an unmanaged install
    // cannot copy — an item of a runtime-uncreatable type, code, an extension
    // of another package's items. Its install-time counterpart is
    // `UNMANAGED_INSTALL_UNCOPYABLE` under `@objectstack/metadata-protocol`.
    'STACK_UNMANAGED_INSTALL_UNCOPYABLE',
    // [ruling A on #24910] The other declared-capability refusal of the same
    // family and reading (`door: 'none'`, `status: 422`), beside
    // `STACK_TRIGGER_CAPABILITY_REQUIRED`: a declared webhook while `requires`
    // omits `webhooks` or `realtime`, the pair that dispatches it. One code for
    // every arm; which token is missing is in the finding.
    'STACK_WEBHOOK_CAPABILITY_REQUIRED',
    // [#16348] The COMPOSITION half of the same family, and `door: 'none'` on
    // the same reading: the six `composeStacks` refusals, one code per raise
    // site, every one `status: 422` (`StackRefusalError`, `stack.zod.ts`), the
    // findings the site collected on `issues`. Every message carries the
    // literal `composeStacks conflict:` prefix, which is how the family is
    // located — five of the six raise inside helper functions, not in
    // `composeStacks`' own body. Raised where `defineStack` is: `os validate` /
    // `os build` and a hand-written `objectstack.config.ts`, before any HTTP
    // boundary exists (measured: zero `composeStacks` CALL sites under
    // `packages/runtime/src` + `packages/rest/src` — 7 non-test occurrences,
    // all doc comments or message prose in one file; positive control
    // `defineStack`, same two trees, 31 occurrences across 8 files).
    // ⛔ NOT registered, and the absence is load-bearing: the seventh bare
    // `Error` in that file, `composeStacks internal error: no source stack
    // recorded for composed object …`, is an internal-bookkeeping invariant
    // rather than an authored-entity refusal — a 422 would blame the author
    // for our defect. Its disposition is its own decision.
    'STACK_COMPOSE_ACTION_KEY_COLLISION',        // two stacks declare the same action key — the collision `defineStack` refuses within one stack, one composition step later
    'STACK_COMPOSE_COLLECTION_CONFLICT',         // under `objectConflict: 'merge'`, an object-level collection other than `fields` is declared with different values by two stacks
    'STACK_COMPOSE_FUNCTION_CONFLICT',           // two stacks define a handler under the same name; handlers resolve by name at boot
    'STACK_COMPOSE_FUNCTIONS_SHAPE_CONFLICT',    // `functions` authored in the map form by one stack and the array form by another
    'STACK_COMPOSE_KEY_CONFLICT',                // a single-valued top-level key is declared with different values by two stacks
    'STACK_COMPOSE_OBJECT_CONFLICT',             // the same object name is defined by more than one stack under the default `objectConflict: 'error'`
    // [ADR-0157 D2, D7, D8, D10] The working-calendar refusals, every one
    // `status: 400`. The codes are this package's constants
    // (`data/work-calendar.ts`, where the provenance scan reads them); the three
    // error classes that carry them are `@objectstack/formula`'s
    // (`work-calendar.ts`). The calendar service (`@objectstack/objectql`) and
    // the working-day formula functions throw them; the thrown value is the
    // boundary on this tree (no HTTP door answers with them yet — the approval
    // sweep that reads them skips and retries, ADR-0157 D9). No wall-clock
    // answer stands in for any.
    'ERR_WORK_CALENDAR_INVALID',                 // a stored calendar or exception row the arithmetic cannot read as written (a period crossing midnight, a zone that is not IANA, an `on` row without periods); `field` names the column
    'ERR_WORK_CALENDAR_NOT_MAINTAINED',          // the computation needs a date outside the calendar's `maintained_from`..`maintained_through` span (D8); fixed by entering that span's holidays and moving the bound
    'ERR_WORK_CALENDAR_UNRESOLVED',              // no calendar resolves under D2: the named code is absent, the organization has no default, more than one row answers, or no organization is named outside the `single` posture (`reason`)
  ],
  '@objectstack/lint': [
    // [#20206] `packagesOf` (`object-graph.ts`) refuses a present non-array
    // `stack.packages` ({}, 0, 'x', a keyed object, `null`) — for every shape
    // OTHER than `null`, with the SAME registered code `@objectstack/core`'s
    // `resolveArtifactPackageOrder` already raises for the identical defect
    // on an assembled artifact (ruling A on #15293 `5634034754`). For `null`
    // (ruling A on #19926 `5805260775`), core raises this code for `null`
    // too (#19926) — deliberately reused either way, never minted, so an
    // author sees one code regardless of which reader catches the malformed
    // shape first. `door: 'none'`, the #16449 reading: `packages/lint`'s
    // rules are pure `(stack) => Finding[]` functions, reachable only from
    // `os lint` (`packages/cli`) — `os validate` / `os build` refuse a
    // malformed `packages` earlier, at `ObjectStackDefinitionSchema.safeParse`,
    // before these rules ever run — never through an HTTP boundary either
    // way, the same posture `@objectstack/spec`'s own `STACK_*` rows above
    // record.
    'INVALID_ARTIFACT_PACKAGES',
  ],
  '@objectstack/verify': [
    // [#22301] An in-process test door, no HTTP path: a malformed call to the handle's update doors throws an Error carrying code / status / statusCode.
    'INVALID_REQUEST',
  ],
} as const satisfies Record<string, readonly string[]>;

/** A code registered by at least one package (deduped union of the ledger). */
export type RegisteredErrorCode =
  (typeof ERROR_CODE_LEDGER)[keyof typeof ERROR_CODE_LEDGER][number];

export const REGISTERED_ERROR_CODES: readonly RegisteredErrorCode[] = Object.freeze(
  [...new Set(Object.values(ERROR_CODE_LEDGER).flat())].sort()
) as readonly RegisteredErrorCode[];

/**
 * The complete top-level `error.code` vocabulary (ADR-0112 D4):
 * standard catalog ∪ registered extension codes. This is what
 * `ApiErrorSchema.code` parses against — an unregistered code is a schema
 * failure, not a new dialect.
 *
 * [#19920] The cast names BOTH of `z.ZodType`'s parameters, `<Output, Input>`.
 * The cast exists because the spread above erases the members to `string`.
 * Naming only the output left `Input` at its default, `unknown`, so `ApiError`
 * (the INPUT type of `ApiErrorSchema`) typed `code` as `unknown`:
 * `{ code: 42, message: 'x' }` compiled as an `ApiError` while this schema
 * refuses it. An enum's input is its output, so both parameters are the same
 * union.
 *
 * Both are spelled with the {@link ErrorCode} type alias, never the union
 * written out: declaration emit prints an inline union literal by literal at
 * every schema that embeds this one (78 sites in the `api` entry), while an
 * alias it prints by name. Measured over the built declarations: with the
 * union inline in both parameters they grew by 3.36 MB (+11%); with the alias
 * they shrink by 3.32 MB, since the output half was printed inline before too.
 */
export const ErrorCode = z.enum(
  [...StandardErrorCode.options, ...REGISTERED_ERROR_CODES] as [string, ...string[]],
  // `.options` carries the catalogue's members, not its error map — so a retired
  // standard spelling would answer here with zod's bare enum message unless this
  // door passes the same prescription (`retired-error-codes.ts`).
  { error: retiredStandardErrorCodeMessage },
) as z.ZodType<ErrorCode, ErrorCode>;

export type ErrorCode = StandardErrorCode | RegisteredErrorCode;

// ==========================================
// Standard-synonym admission rule (#8211)
// ==========================================

/**
 * RFC 9110 / RFC 6585 HTTP reason phrases spelled as SCREAMING_SNAKE — the
 * spellings a producer reaches for when naming a condition after its status
 * line. Where the phrase was renamed across RFC editions both spellings are
 * listed (413, 422). Deliberately the FULL table, not just the statuses the
 * catalog names: whether a phrase is a synonym is decided against
 * {@link HttpStatusErrorCodeMap} at detection time, so extending that map
 * automatically extends this gate — no second list to keep in sync.
 */
const HTTP_REASON_PHRASE_STATUS: Record<string, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  PAYMENT_REQUIRED: 402,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  NOT_ACCEPTABLE: 406,
  PROXY_AUTHENTICATION_REQUIRED: 407,
  REQUEST_TIMEOUT: 408,
  CONFLICT: 409,
  GONE: 410,
  LENGTH_REQUIRED: 411,
  PRECONDITION_FAILED: 412,
  PAYLOAD_TOO_LARGE: 413,
  CONTENT_TOO_LARGE: 413,
  URI_TOO_LONG: 414,
  UNSUPPORTED_MEDIA_TYPE: 415,
  RANGE_NOT_SATISFIABLE: 416,
  EXPECTATION_FAILED: 417,
  MISDIRECTED_REQUEST: 421,
  UNPROCESSABLE_ENTITY: 422,
  UNPROCESSABLE_CONTENT: 422,
  LOCKED: 423,
  FAILED_DEPENDENCY: 424,
  TOO_EARLY: 425,
  UPGRADE_REQUIRED: 426,
  PRECONDITION_REQUIRED: 428,
  TOO_MANY_REQUESTS: 429,
  REQUEST_HEADER_FIELDS_TOO_LARGE: 431,
  UNAVAILABLE_FOR_LEGAL_REASONS: 451,
  INTERNAL_SERVER_ERROR: 500,
  NOT_IMPLEMENTED: 501,
  BAD_GATEWAY: 502,
  SERVICE_UNAVAILABLE: 503,
  GATEWAY_TIMEOUT: 504,
  HTTP_VERSION_NOT_SUPPORTED: 505,
  VARIANT_ALSO_NEGOTIATES: 506,
  INSUFFICIENT_STORAGE: 507,
  LOOP_DETECTED: 508,
  NOT_EXTENDED: 510,
  NETWORK_AUTHENTICATION_REQUIRED: 511,
};

/**
 * The standard-catalog member a registered code is a SEMANTIC SYNONYM of, or
 * `undefined` when it is not one (#8211).
 *
 * A CLOSED, mechanical criterion — two prongs, no distance metrics, no
 * wordlists, so every verdict is reproducible from this file alone:
 *
 * 1. **Reason-phrase alias.** The code is the SCREAMING_SNAKE spelling of an
 *    HTTP reason phrase whose status {@link HttpStatusErrorCodeMap} maps to a
 *    standard member: `FORBIDDEN` → 403 → `PERMISSION_DENIED`. Deliberately
 *    judged against the explicit map only, never the
 *    `standardErrorCodeForHttpStatus` bucket fallback — a phrase for a status
 *    the catalog does not name (`PAYLOAD_TOO_LARGE`, 413) is NOT a synonym,
 *    because no member covers its condition.
 * 2. **Token subset.** Every `_`-token of the code appears in one standard
 *    member's name (`CONFLICT` ⊆ `RESOURCE_CONFLICT`, `INTERNAL` ⊆
 *    `INTERNAL_ERROR`): the code says nothing the member's own name does not
 *    already say. First match in catalog order wins — the generic member leads
 *    each status block by construction. A domain-prefixed code
 *    (`FORM_NOT_FOUND`) carries a token no member has, and is exactly the
 *    shape the registration instructions endorse.
 *
 * Under-matching is the accepted cost of a closed criterion: a synonym neither
 * prong catches (`CONCURRENT_UPDATE` beside `CONCURRENT_MODIFICATION`) is
 * admitted. Extend a prong deliberately when a new class is measured — never
 * with fuzz. A detector that only passes on today's tree would be this card's
 * own failure mode; the admission gate pins rejection of a newly-introduced
 * synonym for both prongs.
 */
export function standardSynonymOf(code: string): StandardErrorCode | undefined {
  const status = HTTP_REASON_PHRASE_STATUS[code];
  if (status !== undefined) {
    const member = HttpStatusErrorCodeMap[status];
    if (member !== undefined && member !== code) return member;
  }
  const tokens = code.split('_');
  for (const member of StandardErrorCode.options) {
    if (member === code) continue;
    const memberTokens = new Set<string>(member.split('_'));
    if (tokens.every((token) => memberTokens.has(token))) return member;
  }
  return undefined;
}

/**
 * A recorded admission waiver: why a registered code that
 * {@link standardSynonymOf} flags as a semantic synonym of a standard-catalog
 * member stays registered anyway (#8211). A waiver names the member it
 * shadows and carries a reviewable reason — admission is a decision on the
 * record, never drift. It keeps a WIRE VALUE registered; it does not endorse
 * the spelling for new code.
 */
export const StandardSynonymWaiverSchema = z.object({
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/)
    .describe('The registered extension code the waiver keeps admissible'),
  shadows: StandardErrorCode
    .describe('The standard-catalog member whose condition the code re-spells'),
  reason: z.string().min(1)
    .describe('Why the synonym stays registered — recorded so admission is a decision, not drift'),
});

export type StandardSynonymWaiver = z.input<typeof StandardSynonymWaiverSchema>;

/**
 * The grandfathered pre-gate synonyms (#8211, adjudicated 2026-08-12, option
 * C). Every entry is on the wire today; consolidating any onto the member it
 * shadows would change what clients read (`@objectstack/client` surfaces
 * `error.code` verbatim) and is DEFERRED — option B — until a specific code
 * has a measured victim. The admission gate holds each waiver live: a waiver
 * whose code is no longer registered, or that the detector no longer flags as
 * a synonym of exactly the member it names, fails the suite and comes out.
 */
export const STANDARD_SYNONYM_WAIVERS: readonly StandardSynonymWaiver[] = [
  {
    code: 'CONFLICT',
    shadows: 'RESOURCE_CONFLICT',
    reason: 'Pre-gate synonym on the wire (respondSharingError 409 arm), registered as it stood ' +
      'when the record-sharing errors moved onto the ADR-0112 envelope, so the wire stayed ' +
      'byte-identical. Wire value kept; consolidation deferred until it has a measured victim.',
  },
  {
    code: 'FORBIDDEN',
    shadows: 'PERMISSION_DENIED',
    reason: 'Pre-gate synonym on the wire from @objectstack/rest, plugin-sharing and ' +
      'plugin-approvals; cloud-connection lists the same pre-existing wire value under its own ' +
      'provenance row (its marketplace-install plugin-route 403). ' +
      'Wire value kept; consolidation deferred until it has a measured victim.',
  },
  {
    code: 'INTERNAL',
    shadows: 'INTERNAL_ERROR',
    reason: 'Pre-gate synonym on the wire from five packages. Wire value kept; ' +
      'consolidation deferred until it has a measured victim.',
  },
  {
    code: 'NOT_FOUND',
    shadows: 'RESOURCE_NOT_FOUND',
    reason: 'Pre-gate synonym on the wire from @objectstack/rest and plugin-sharing; ' +
      'service-messaging lists the same pre-existing wire value under its own provenance row ' +
      '(its device-registry unregister 404). ' +
      'Wire value kept; consolidation deferred until it has a measured victim.',
  },
  {
    code: 'UNAUTHORIZED',
    shadows: 'UNAUTHENTICATED',
    reason: 'Pre-gate synonym (401 reason phrase) on the wire from @objectstack/rest — ' +
      'surfaced by the synonym detector when it landed, beyond the four first reported; ' +
      'same class, same grandfather rationale. Wire value kept; consolidation deferred until ' +
      'it has a measured victim.',
  },
];

/** One unwaived semantic-synonym registration, as reported by {@link standardSynonymViolations}. */
export interface StandardSynonymViolation {
  /** The ledger owner key registering the offending code. */
  package: string;
  /** The registered code that re-spells a standard member's condition. */
  code: string;
  /** The standard-catalog member the code is a synonym of. */
  shadows: StandardErrorCode;
}

/**
 * Every ledger row whose code {@link standardSynonymOf} flags as a semantic
 * synonym of a standard-catalog member without a matching
 * {@link STANDARD_SYNONYM_WAIVERS} entry (#8211). Empty on an admissible
 * ledger — the admission gate in `error-code-ledger.test.ts` asserts exactly
 * that, and pins that this same function goes red when a new synonym lands.
 * A waiver admits only the exact `(code, shadows)` pair it records.
 */
export function standardSynonymViolations(
  ledger: Record<string, readonly string[]> = ERROR_CODE_LEDGER,
  waivers: readonly StandardSynonymWaiver[] = STANDARD_SYNONYM_WAIVERS,
): StandardSynonymViolation[] {
  const waived = new Map(waivers.map((waiver) => [waiver.code, waiver.shadows]));
  const violations: StandardSynonymViolation[] = [];
  for (const [pkg, codes] of Object.entries(ledger)) {
    for (const code of codes) {
      const shadows = standardSynonymOf(code);
      if (shadows === undefined) continue;
      if (waived.get(code) === shadows) continue;
      violations.push({ package: pkg, code, shadows });
    }
  }
  return violations;
}

// ==========================================
// Provenance waivers (#13353)
// ==========================================

/**
 * A recorded provenance waiver: why a package whose non-test source stamps a
 * REGISTERED code deliberately carries no owner-key row for it (#13353).
 *
 * The provenance gate (`check:error-code-provenance`,
 * `packages/spec/scripts/`) fails any stamp site of a registered code that the
 * stamping package's own owner key does not list — the drift three hand
 * sweeps (#7504, #13254, #13353) each re-found. But "stamps the string" and
 * "owns the wire emission" are different facts, and the ledger already records
 * decisions where they diverge. A waiver keeps that divergence a decision on
 * the record, in the same file the rows live in, exactly as
 * {@link STANDARD_SYNONYM_WAIVERS} does for the synonym rule. Three recorded
 * shapes:
 *
 * - **The door, not the producer, names the wire vocabulary.** The stamped
 *   value is read by a door in ANOTHER package, which owns — and registers —
 *   the wire emission (`FLOW_DISABLED` et al. under `@objectstack/runtime`;
 *   `EXTERNAL_IMPORT_ERROR` under `@objectstack/rest`, whose import route's
 *   catch stamps the code itself for every `importObject` throw).
 * - **A shared constructor one package over from its registered emitter.**
 *   The helper that spells the string lives in a dependency-light package by
 *   design (#8016), and the package whose production path throws/serves it is
 *   the one registered (`UPDATE_ID_MISMATCH` under `@objectstack/objectql`,
 *   stamped by metadata-core's helper).
 * - **Client-side synthesis.** The SDK mirrors a code the SERVER registers so
 *   caller branches fire identically; the ledger's scope prose is about the
 *   serving side (`UPLOAD_SESSION_EXPIRED`).
 *
 * A waiver admits exactly the `(package, code)` pair it records, and the gate
 * holds each one live in three directions: the named `registeredUnder` key
 * must still list the code, the waived package must still NOT list it (a row
 * plus a waiver is dead weight), and the scan must still find a stamp site for
 * the pair (a waiver whose site is gone comes out with it).
 */
export const ProvenanceWaiverSchema = z.object({
  package: z.string().regex(/^@objectstack\/[a-z0-9-]+$/)
    .describe('The package whose source stamps the code without an owner-key row'),
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/)
    .describe('The registered code the package stamps'),
  registeredUnder: z.string().regex(/^@objectstack\/[a-z0-9-]+$/)
    .describe('The owner key that deliberately carries the row instead'),
  reason: z.string().min(1)
    .describe('Why the stamping package carries no row — recorded so provenance is a decision, not drift'),
});

export type ProvenanceWaiver = z.input<typeof ProvenanceWaiverSchema>;

/**
 * The recorded provenance waivers. Every entry is a decision with its evidence
 * — most were written down in the rows' own comments long before the gate
 * existed and are transcribed here so a machine can hold them; the
 * `EXTERNAL_IMPORT_ERROR` and `UPLOAD_SESSION_EXPIRED` entries were
 * adjudicated on #13353 itself.
 */
export const PROVENANCE_WAIVERS: readonly ProvenanceWaiver[] = [
  {
    package: '@objectstack/core',
    code: 'PROJECT_MEMBERSHIP_REQUIRED',
    registeredUnder: '@objectstack/runtime',
    reason: 'Shared verdict one package over: core\'s `environment-membership.ts` defines the code ' +
      'beside `judgeEnvironmentMembership` so every door of a multi-environment host applies one ' +
      'judgment, but core has no HTTP door. The refusal ships on the wire from the runtime ' +
      'dispatcher (`HttpDispatcher`, the runtime row\'s emitter) and from the REST server, both ' +
      'of which ask that function and write its code; neither spells the string itself.',
  },
  {
    package: '@objectstack/metadata-core',
    code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED',
    registeredUnder: '@objectstack/cloud-connection',
    reason: 'Shared verdict one package over (#31526): metadata-core\'s `package-upgrade-verdict.ts` ' +
      'defines the constant beside `schemaUpgradeVerdict` so every install door applies one rule and ' +
      'mints one token, but metadata-core has no HTTP door. The refusal ships on the wire from ' +
      'install-local\'s own Hono route (`marketplace-install-local-plugin.ts`), the cloud-connection ' +
      'row\'s emitter, which imports the constant; a host\'s install door forwards the same verdict.',
  },
  {
    package: '@objectstack/cli',
    code: 'ACCESS_UPGRADE_CONFIRMATION_REQUIRED',
    registeredUnder: '@objectstack/cloud-connection',
    reason: 'Client-side synthesis: `os package publish --install` and `os deploy` read this refusal off a ' +
      'control plane\'s answer, and when its dry run already reports the findings they stop before the install ' +
      'and name the stop with the code the install would have answered (`utils/publish-access-upgrade.ts`), so ' +
      'a script keyed on `refusal.code` matches either way. A CLI exit, no HTTP door; the serving door is ' +
      'install-local\'s, which the cloud-connection row records.',
  },
  {
    package: '@objectstack/metadata-core',
    code: 'UPDATE_ID_MISMATCH',
    registeredUnder: '@objectstack/objectql',
    reason: 'Shared constructor one package over: metadata-core\'s ' +
      '`engineUpdateDispatchRejectError` spells the string, but the throw ships in ' +
      'production from `ObjectQL.update` (engine.ts) — the objectql row\'s own comment ' +
      'records "hence registered here".',
  },
  {
    package: '@objectstack/service-automation',
    code: 'FLOW_DISABLED',
    registeredUnder: '@objectstack/runtime',
    reason: 'The trigger door, not the producer, names the wire vocabulary: the engine ' +
      'returns `AutomationResult.code` and runtime\'s doors read it and answer 409 — every ' +
      'door that dispatches a flow answers from one status table, by ruling (the runtime ' +
      'row\'s comment records the decision).',
  },
  {
    package: '@objectstack/service-automation',
    code: 'FLOW_NO_START_NODE',
    registeredUnder: '@objectstack/runtime',
    reason: 'Same decision as FLOW_DISABLED, its 422 arm: the trigger door ' +
      'names the wire vocabulary; the engine result carries the classification.',
  },
  {
    package: '@objectstack/service-automation',
    code: 'FLOW_INPUT_SCHEMA_INVALID',
    registeredUnder: '@objectstack/runtime',
    reason: 'Registered ahead of its producer by design: the ruling that a definition-level ' +
      'input-schema refusal is non-retryable and never dispatched split into a contract ' +
      'half, which minted this code, and a services half that emits it, the contract half ' +
      'landing first. The engine\'s `execute()` catch classifies the refusal, the trigger ' +
      'door serves it — the runtime row\'s comment records "registered HERE and not under ' +
      'the engine\'s package" with its three FLOW_* siblings.',
  },
  {
    package: '@objectstack/service-datasource',
    code: 'EXTERNAL_IMPORT_ERROR',
    registeredUnder: '@objectstack/rest',
    reason: 'Adjudicated when the provenance gate landed: the only door for `importObject` ' +
      'is rest\'s `POST …/tables/:remote/import` (external-datasource-routes.ts), whose ' +
      'catch stamps this code itself for EVERY importObject throw and never reads the ' +
      'producer\'s declaration — the door names the wire vocabulary. The producer\'s ' +
      '`err.code` (`importNameRefusedError`) declares its own `status` and `code`, the ' +
      'shape the shared thrown-error resolver honours, agreeing with the door by ' +
      'construction, not a second wire emitter.',
  },
  {
    package: '@objectstack/client',
    code: 'UPLOAD_SESSION_EXPIRED',
    registeredUnder: '@objectstack/service-storage',
    reason: 'Client-side synthesis: `resumeUpload` mirrors the server\'s 410 pair when the ' +
      'progress poll reports `expired`, so caller branches fire identically. The ledger\'s ' +
      'scope prose covers the SERVING side; whether a client-synthesised code belongs in ' +
      'the ledger at all is an open scope question, recorded when the provenance gate ' +
      'landed and left unruled for want of pull — deliberately a waiver, not a row, until ' +
      'that question is ruled.',
  },
  {
    package: '@objectstack/spec',
    code: 'INVALID_REQUEST',
    registeredUnder: '@objectstack/metadata-protocol',
    reason: 'One refusal asked in two places: `BatchUpdateRequestSchema` (api/batch.zod.ts) puts the ' +
      'code on its zod issue as `params.code` when `matchFields` stands inside `options` or on a row, ' +
      'so the REST batch route answers the code and the sentence the protocol\'s ' +
      '`refuseMisplacedMatchFields`, the registered emitter, answers a caller in process. Spec ships ' +
      'the schema and the sentence, never an HTTP door.',
  },
  {
    package: '@objectstack/spec',
    code: 'ITEM_LOCKED',
    registeredUnder: '@objectstack/metadata-protocol',
    reason: 'Shared evaluator one package over: `evaluateLockForWrite`/`…ForDelete` ' +
      '(kernel/metadata-protection.zod.ts) construct the structured refusal, and the ' +
      'protocol layer — the registered emitter — turns it into the 403 the wire carries ' +
      '(ADR-0010 §3.3). Spec ships schemas and pure helpers, never an HTTP door.',
  },
  {
    package: '@objectstack/types',
    code: 'VALIDATION_FAILED',
    registeredUnder: '@objectstack/runtime',
    reason: 'Shared constructor by design: `validationFailure()` lives in the ' +
      'dependency-light package beside the one thrown-error mapping both doors share, so ' +
      'BOTH doors recognise one shape and answer it 400 with its `fields[]`, never 500; the ' +
      'throws are served under the emitting doors\' own registrations (runtime\'s ' +
      'dispatcher exits, rest\'s `mapDataError` — both packages list the code).',
  },
  {
    package: '@objectstack/service-cluster',
    code: 'MULTI_REPLICA_PACKAGE_CHANGE_REFUSED',
    registeredUnder: '@objectstack/cloud-connection',
    reason: 'Shared constant one package over: `MULTI_REPLICA_PACKAGE_CHANGE_REFUSED` ' +
      '(multi-replica.ts) spells the string beside `declaresMultiReplicaOnRedis`, the one ' +
      'condition every multi-replica refusal keys on, so the doors refusing a package change ' +
      'under it answer one code; the stamps are the marketplace install-local install and ' +
      'uninstall 409s (`marketplace-install-local-plugin.ts`), on the plugin\'s own Hono ' +
      'routes — the cloud-connection row records that door. Service-cluster ships no door.',
  },
  {
    package: '@objectstack/types',
    code: 'UNIQUE_SCOPE_CONFIRMATION_REQUIRED',
    registeredUnder: '@objectstack/cloud-connection',
    reason: 'Shared constant one package over: `GLOBAL_UNIQUE_CONFIRMATION_REQUIRED` ' +
      '(unique-scope-install-gate.ts) spells the string beside the ADR-0120 D5e posture ' +
      'gate it names, and the one stamp is the marketplace install seam\'s 409 ' +
      '(`marketplace-install-local-plugin.ts`), which answers it on the plugin\'s own Hono ' +
      'route — the cloud-connection row records that door. Types ships no door.',
  },
  {
    package: '@objectstack/core',
    code: 'ANALYTICS_DATE_RANGE_UNRECOGNIZED',
    registeredUnder: '@objectstack/runtime',
    reason: 'Shared constructor one package over: `analyticsDateRangeUnrecognizedError` ' +
      '(utils/analytics-date-range.ts) spells the string ONCE so driver-memory\'s cube face ' +
      'and BOTH service-analytics strategies refuse an unrecognised `dateRange` identically ' +
      '— which is the property the shared date-range conformance fixture exists to hold, ' +
      'and which two independent refusals could not give. Core ships no HTTP door; the wire ' +
      'emission stays runtime\'s, whose row names this exact second moment. ⛔ Deliberately ' +
      'ONE waiver rather than a row per driver: with one constructor there is one stamp ' +
      'site, and rows for packages that stamp nothing would be the dead weight this file\'s ' +
      'gate refuses.',
  },
];
