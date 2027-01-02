// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Build-time guardrail for auto-launched flow trigger wiring (2026-07-17
// third-party eval: a record-change flow that silently never fires).
//
// A pure `(stack) => Finding[]` rule (ADR-0019), run from `os validate` and
// reusable by AI authoring. It catches the authoring mistakes that produce a
// flow which LOOKS armed but never launches — with zero runtime output:
//
//   1. `objectName` mismatch — the start node targets an object name that is
//      not defined in this stack. The runtime binds an ObjectQL hook filtered
//      to that exact name; if nobody writes it, the flow never fires. Names
//      match exactly (`eval_app_candidate`, not `candidate`). Objects owned by
//      other packages (`sys_*`, dependency packages) are legitimate targets,
//      so this is a warning with the cross-package caveat, not an error —
//      except under a package closure the runtime publish gate states, where
//      an object outside it is one the package never declared and the same id
//      is an error (#24669; see the Severity section below).
//
//   2. `status: 'draft'` on an auto-triggered flow — the schema default when
//      no status is authored (defineFlow parses at definition time, so by the
//      time this rule runs an unauthored status is indistinguishable from an
//      explicit 'draft'). Either way the intent is ambiguous: the engine still
//      binds and fires draft flows (only `obsolete`/`invalid` disable), which
//      surprises authors in both directions. Declare `'active'` to arm
//      deliberately or `'obsolete'` to disable. Only auto-triggered flows are
//      flagged (manual/screen flows have no arming semantics to be unclear
//      about).
//
//   3. A `config.timeRelative` descriptor that does not PARSE — the shape half
//      of the time-relative sweep (#5496). Only `TimeRelativeTriggerSchema` can
//      judge it, and until this rule the only place it ran was BIND time, so an
//      unparseable descriptor produced one warn in a server log and nothing at
//      all in `os validate`. The judgement is not re-implemented here: the rule
//      runs that schema and forwards its refusal — one issue, to its verdict,
//      and a count of the rest (see `descriptorRefusal`).
//
//   4. A `config.timeRelative` that is not an OBJECT at all — `timeRelative:
//      'daily'` (#5647). One step worse than 3, and it needs its own criterion
//      because it falls on the far side of the engine's routing predicate: the
//      engine hands a flow to the time-relative trigger only when
//      `typeof config.timeRelative === 'object'`, so a scalar is never routed,
//      the trigger never safeParses it, and rule 3 — which deliberately speaks
//      only for routed flows — cannot see it either. Nothing anywhere says a
//      word: not the schema (the node `config` slot is open by design,
//      ADR-0018, so the scalar parses fine), not `os validate`, and not even
//      the one bind-time warn rule 3's case gets.
//
//   4b. A time-relative start whose `config.objectName` is not the object its
//      descriptor sweeps (#30283). Not a dead flow: the sweep binds and runs.
//      It is a start that names two objects, and the run binds only the swept
//      one, while the expression checks type the flow's conditions against
//      `objectName`. So a condition the run cannot evaluate passes every check,
//      and one it can is refused (1b-iii).
//
//   5. A `type: 'record_change'` flow whose start-node `triggerType` the engine
//      routes NOWHERE — present but off-grammar (`triggerType: 'onCreate'`,
//      #6637's original specimen) or absent entirely (the omission shape,
//      widened into this same id by #7215 once #7039 had repaired the corpus's
//      one live instance). Both are a flow that declares WHAT it is and then
//      never arms it — two spellings of one defect. See 1f for the measured
//      silence — every named runtime channel skips it because they all key off
//      the same resolution that already gave up.
//
//   6. A flow bound to the inbound `api` trigger whose start node carries no
//      usable `config.secret` (ADR-0041). The automation engine refuses such a
//      flow at REGISTRATION, whatever its `status`, and the trigger refuses to
//      arm it — yet `os validate` never builds the engine, so until this rule
//      it answered "passed" for a flow no runtime will ever register. It is its
//      OWN exported rule, `validateFlowApiTriggerSecret` (1h, at the foot of
//      this file), because at the runtime publish gate it reads one input the
//      rest of the family does not (#20611) — see its docblock for why, and see
//      `FLOW_API_TRIGGER_SECRET_MISSING` for why the judgement is carried here
//      rather than read from the runtime.
//      [#30009] The same rule reads the hook's ONE verifier through the spec's
//      `apiTriggerVerifierOf`, the reader the engine and the trigger share: a
//      start node that declares its sender's own scheme (`config.signature`)
//      is ready on the key `config.secretRef` names and nothing else, and one
//      whose declaration the reader answers `unusable` is never ready
//      (`flow-api-trigger-signature-unusable`).
//
//   ⚠️ One more rule lived here and is RETIRED (#17396):
//      `flow-schedule-organization-missing`, a `warning` on a time-triggered
//      flow declaring no `config.organization`. It was true while every such
//      flow owed the key. It is not true now: a deployment-level switch gates
//      time-triggered flows, and under the `single` posture with that switch on
//      the key is not required at all. Neither the switch nor the posture is
//      metadata — both are read from the environment at boot — so this file
//      cannot tell the deployments apart, and a rule that fires on the default
//      one is noise. The near-miss diagnostic it shared with the triggers stays
//      where the question IS answerable: bind time, under a wall. See 1g.
//
// The spec import is deliberate and is what makes rule 3 possible without a
// second copy of the descriptor's shape living in this file. It stays inside the
// package's stated dependency direction — lint → `@objectstack/spec`, never onto
// a runtime.
//
// ## Severity: the never-fire family gates, the hedged rules advise (#5762)
//
// The file's rules do not share a severity, and the line between them is not
// how bad the outcome is — every rule here describes a flow that does not run.
// It is whether THIS STACK is enough to know that:
//
//   - `error` — the never-fire family. `flow-time-relative-descriptor-invalid`,
//     `flow-time-relative-descriptor-unroutable`, `flow-trigger-unknown-event`
//     and `flow-trigger-unroutable` each read a value whose verdict is settled
//     by a contract that ships in this repo: `TimeRelativeTriggerSchema` for the
//     first, the engine's own `typeof … === 'object'` routing predicate for the
//     second, `triggerTypeToHookEvents`' closed token grammar for the third, and
//     `resolveTriggerBinding`'s whole hardcoded branch chain for the fourth.
//     Nothing an author or a tenant can INSTALL changes any of those verdicts,
//     so there is no reading of the stack under which the flow fires. A rule
//     that can prove a declared trigger is dead should not be asking the author
//     to notice a warning about it. `flow-trigger-unroutable` is the one that
//     had to be MEASURED rather than assumed (#6637): a plugin CAN supply a
//     trigger implementation, so "installing something fixes it" is a live
//     hypothesis for this id in a way it is not for the other three. It is
//     false — `registerTrigger` is keyed by the RESOLVED type
//     (`record_change` / `schedule` / `time_relative` / `api`), and the
//     authored-token → resolved-type map is a private chain of literal
//     `startsWith` / `typeof` tests with no registry lookup anywhere in it. No
//     package can teach the engine a new authored token.
//   - `error` — `flow-api-trigger-secret-missing` joins the family on the same
//     question, and its answer is the most direct one here: the verdict is the
//     engine's own REGISTRATION refusal, a hardcoded check inside
//     `registerFlow` that runs before any trigger is consulted and whatever the
//     flow's `status`. The "installing something fixes it" hypothesis was
//     measured for it too, and is false: an engine with a registered `api`
//     trigger that would arm anything still refuses the flow, because it never
//     reaches the point of asking that trigger. The rule speaks only for flows
//     whose binding the ENGINE resolves to `api` (see 1h), so every flow it
//     names is one the engine refuses.
//   - `error` — `flow-time-relative-object-mismatch` (#30283) is not a
//     never-fire verdict, and sits here on the same question all the same: is
//     THIS STACK enough to know? Both names are on the one start node, and which
//     one the run binds is a hardcoded read in the engine's binding resolver
//     (`timeRelative.object` first), so nothing installed changes the answer.
//     What it costs when left standing was measured, not assumed: a condition
//     typed against `objectName` reading a field the swept object lacks passed
//     every check and failed every run (`No such key`), while a correct read of
//     the swept object's field was refused as unknown on `objectName`. Removing
//     `objectName` changes nothing the run does, so refusing loses nothing.
//   ⚠️ `flow-schedule-organization-missing` was the family's one measured
//     exception — `error` on the criterion, held at `warning` by the shipped
//     corpus — and it is retired (#17396) rather than re-severitied. The
//     criterion is what disqualified it in the end: this stack is NOT enough to
//     know the flow is dead, because the deciding facts (the deployment switch,
//     the tenancy posture) are not in any stack. See 1g.
//   - `warning` — `flow-trigger-unknown-object`, both halves, when no package
//     closure is stated. An object name this stack does not define may be
//     defined by another installed package, and this rule cannot see that
//     package's objects. The hedge is real, so the rule advises and says so in
//     its own hint. It is the deliberate control for the paragraph above: the
//     family was reviewed together (#5762) and this is the one that stayed
//     advisory.
//   - `error` — the same id, both halves, when the runtime publish gate states
//     a package closure (#24669, `options.packageScope`). The gate then hands
//     this rule a snapshot whose `objects` ARE that closure (ruling #9612: the
//     written package, the packages its manifest declares in `dependencies`,
//     platform/system objects and provenance-less overlay rows), so the hedge
//     is gone: an object outside it is one the package never declared it may
//     reference, and nothing it can install without editing its own manifest
//     puts the object in reach. It is the verdict the dataset door
//     (`object-reference-unknown`) and the view door
//     (`list-view-object-outside-closure`) give the same reference under the
//     same closure, so one mistake gets one answer at three doors. Measured
//     before the change: no flow in this repository or in objectui triggers on
//     an object outside its package's closure. A `sys_`-prefixed name stays
//     unjudged under a closure too, exactly as without one. The CLI commands
//     and a write that names no package state no closure and keep the advisory
//     unchanged, with one narrowing (#34616): a name that a package the stack's
//     manifest declares in `dependencies` provides, read off the artifact's
//     `packages[]`, is defined, as it is inside the publish gate's closure. So
//     the CLI's per-package pass no longer warns on a dependency's object; a
//     sibling package the manifest did not declare still warns.
//   - `warning` / `error` — `flow-input-unknown-object` (#29442), on the same
//     question and the same closure split as `flow-trigger-unknown-object`: a
//     start input declared a record reference (`variables[].objectName`) names
//     an object this stack does not define. It is not a never-fire verdict —
//     a start that omits the input still runs — so it sits with the hedged id.
//   - `warning` — `flow-input-object-less` and `flow-input-record-read-as-list`
//     (1j), two declarations of a start input that can never work as written:
//     one names the object-less placeholder and loads nothing, the other is
//     one id the flow also reads as a list, so every start supplying it is
//     refused. Neither is a never-fire verdict, and both keep the
//     declaration's existing verdicts as they were.
//   - `warning` — `flow-draft-status-ambiguous`. Draft flows DO fire, so this is
//     an ambiguity of intent, not a dead flow. Gating it would refuse a stack
//     whose flows all work.
//
// The consequence of `error` is not confined to `os validate`: this rule runs at
// the runtime publish gate too (`surfaces: CLI_AND_RUNTIME` in
// `authoring-rules.ts`), which refuses a `state: 'active'` metadata write whose
// findings include one. What that does and does NOT reach is worth stating,
// because the obvious guess is wrong in the tenant's favour: the gate hands this
// rule a snapshot whose `flows` array holds ONLY the item being written
// (`runtime-gate.ts` — `candidate = { objects, [stackKey]: [item] }`), and
// subtracts every finding the baseline already produced. So publishing flow A is
// never refused because stored flow B is dead, and a tenant's existing dead
// flows keep being served. What IS refused is the dead flow's own publish — and,
// on the CLI surface, a package build whose stack contains one.
//
// The sixth id, `flow-api-trigger-secret-missing`, lives in
// `validateFlowApiTriggerSecret` on its own registry entry, which crosses the
// runtime wall too (#20611) on the same per-write snapshot. It reads one more
// input there: the publish gate judges a `/meta` save before the stored
// `config.secret` the read path withheld is restored, so the gate hands the rule
// the positions that restore fills, and a withheld-and-stored secret reads as
// present. A secretless `api` flow is refused at that door; a signed flow's
// round trip is not.

import {
  API_TRIGGER_SECRET_REF_KEY,
  FLOW_NODE_EXPRESSION_PATHS,
  TimeRelativeTriggerSchema,
  apiTriggerSecretRefOf,
  apiTriggerSignatureRefusals,
  apiTriggerVerifierOf,
  collectFlowGraphs,
  resolveFlowTriggerKind,
  type FlowEdgeParsed,
  type FlowNodeParsed,
} from '@objectstack/spec/automation';
import { resolvePackageClosure } from '@objectstack/metadata-core';
import { flowNodeLabel, walkFlowNodes } from './flow-walk.js';
import { collectFlowVariableNames, collectScreenFieldNames } from './flow-variable-scope.js';
import {
  closureDependencyRemedy,
  indexServedObjectGraph,
  objectsAsServed,
  ownDraftObjectWords,
  packagesOf,
  recordsOf,
  suggestName,
  type ObjectGraph,
} from './object-graph.js';
import {
  TRIGGER_RECORD_READS,
  indexSelectOptions,
  optionLabelComparisons,
  optionLabelOperands,
  type FieldReads,
  type SelectOptions,
} from './flow-select-options.js';
import type { UserTextParams } from './finding-user-text.js';

export type FlowTriggerReadinessSeverity = 'error' | 'warning';

export interface FlowTriggerReadinessFinding {
  severity: FlowTriggerReadinessSeverity;
  rule: string;
  /** Human-readable location, e.g. `flow "notify_on_done" › start node`. */
  where: string;
  /** Config path, e.g. `flows[0].nodes[0].config.objectName`. */
  path: string;
  message: string;
  hint: string;
  /**
   * The names this finding's user sentence interpolates, on the advisory push
   * sites only (``validate-flow-trigger-readiness.user-text.ts`` sibling catalog); see `AuthoringFinding.userTextParams`.
   */
  userTextParams?: UserTextParams;
}

// Rule ids (registry entries).
export const FLOW_TRIGGER_UNKNOWN_OBJECT = 'flow-trigger-unknown-object';
/**
 * #29442 (#29425 ruling A) — a start input declared a record reference
 * (`variables[].objectName`) names an object this stack does not define. The
 * start doors enforce the declaration (PR #30628): every door that starts the
 * flow by name loads such an input from that object, so a wrong name
 * refuses every start that supplies the input. The same hedge and
 * the same closure verdict as `flow-trigger-unknown-object`: advisory with no
 * package closure, an error under one.
 */
export const FLOW_INPUT_UNKNOWN_OBJECT = 'flow-input-unknown-object';
/**
 * A start input declared a record reference names the object-less
 * placeholder (`objectName: 'global'`). The pattern accepts it, but the start
 * doors' load treats an object-less key as nothing to load
 * (`loadActionSubjectRecord`, `packages/runtime/src/action-execution.ts`,
 * through `isObjectLessActionKey`), so the value reaches the run unjudged: a
 * declaration that loads nothing. Advisory: it refuses no start.
 */
export const FLOW_INPUT_OBJECT_LESS = 'flow-input-object-less';
/**
 * A start input declared ONE record id (`variables[].objectName`) that a
 * row-addressing node of the same flow reads as a LIST of ids
 * (`filter.id.$in`). Start admission judges the input once per reading
 * (`refuseUnreadableFlowStartRecords`): one id for the declaration, a list for
 * the `$in` read, and no value is both, so every start that supplies the input
 * is refused `400`. Advisory: the failure is loud, only late.
 */
export const FLOW_INPUT_RECORD_READ_AS_LIST = 'flow-input-record-read-as-list';
export const FLOW_DRAFT_STATUS_AMBIGUOUS = 'flow-draft-status-ambiguous';
export const FLOW_TRIGGER_UNKNOWN_EVENT = 'flow-trigger-unknown-event';
/**
 * #5496 — `config.timeRelative` is present but `TimeRelativeTriggerSchema`
 * rejects it, so the sweep is never installed.
 *
 * Named for the DESCRIPTOR rather than for the rule that reads it, because this
 * is the first of a family: every flow-node `config` slot whose contract a
 * schema (or the engine) can already decide, yet which nothing checks at
 * authoring time. `flow-<descriptor>-<verdict>` is the shape the next one takes.
 */
export const FLOW_TIME_RELATIVE_DESCRIPTOR_INVALID = 'flow-time-relative-descriptor-invalid';
/**
 * #5647 — `config.timeRelative` is present but is not an object, so the engine
 * never routes the flow to the time-relative trigger at all.
 *
 * The second id in the `flow-<descriptor>-<verdict>` family, and a DIFFERENT
 * verdict from `…-INVALID` rather than a widening of it. The two partition the
 * non-null values of one key along the engine's own routing predicate, so
 * exactly one of them can ever fire on a given descriptor:
 *
 *   - `typeof === 'object'` (including arrays and `Date`) — the engine ROUTES
 *     it, `TimeRelativeTriggerSchema` gets a verdict, and a bad shape is
 *     `…-INVALID`. That path has a bind-time warn; the rule moves it earlier.
 *   - anything else (`'daily'`, `7`, `true`, a function) — the engine routes it
 *     NOWHERE, so no schema and no trigger ever sees it. That is this id, and
 *     there is no runtime channel at all for it to be moved earlier from.
 */
export const FLOW_TIME_RELATIVE_DESCRIPTOR_UNROUTABLE = 'flow-time-relative-descriptor-unroutable';
/**
 * #30283 — a time-relative start whose `config.objectName` names an object
 * other than the one its descriptor sweeps (`config.timeRelative.object`).
 *
 * The run binds the swept object and nothing else: the engine's binding
 * resolver reads `timeRelative.object` first, and the trigger launches each run
 * with a row of that object as `record` and that object as the run's object.
 * `objectName` is read by no part of a time-relative run — but the expression
 * checks type the flow's conditions against it whenever it is set, so the start
 * names an object for its checks that its run never binds. Measured: a
 * condition reading a field only the named object declares passes every check
 * and faults every run; a correct read of the swept object's field is refused
 * as unknown on the named one (see 1b-iii).
 *
 * The third id of the `flow-<descriptor>-<verdict>` family, on a different key
 * from the other two (`config.objectName`, beside the descriptor), so it can
 * fire together with either of them: two keys, two facts.
 */
export const FLOW_TIME_RELATIVE_OBJECT_MISMATCH = 'flow-time-relative-object-mismatch';
/**
 * #6637 — a `type: 'record_change'` flow whose start-node `triggerType` the
 * engine routes to NO trigger at all, so the flow is silently demoted to a
 * manual one. Widened by #7215 to also cover the token being ABSENT
 * entirely — the omission shape is exactly as dead at runtime as the
 * contradiction shape this id originally caught, so one id and one severity
 * cover both (see 1f for the history of why the widening waited).
 *
 * A separate id from `flow-trigger-unknown-event`, on the same distinction that
 * separates the two `timeRelative` ids: whether the engine ROUTES the value.
 * The two partition the declared-but-dead tokens and can never both fire on one
 * value, because being `record-`-prefixed is exactly what routes a token:
 *
 *   - `record-`-prefixed but off-grammar (`record-after-updated`) — the engine
 *     ROUTES it to the record-change trigger, which maps it to zero hook events
 *     and says so in a bind-time warn. That is `…-UNKNOWN-EVENT`, and this rule
 *     file moves that warn earlier.
 *   - anything else (`onCreate`, `on_update`, `''`, `['onCreate']`, or the key
 *     absent entirely) — the engine routes it NOWHERE. That is this id, and
 *     there is no runtime channel to move earlier from: see 1f for the three
 *     call sites that each skip it.
 */
export const FLOW_TRIGGER_UNROUTABLE = 'flow-trigger-unroutable';
/**
 * #20553 — ADR-0041 (`trigger-api` acceptance criteria: "a per-flow secret;
 * HMAC signature verification"). A flow whose binding resolves to the inbound
 * `api` trigger, and whose start node carries no usable `config.secret`, is
 * refused by the automation engine at registration and by the trigger at arm
 * time, so it can never receive a post.
 *
 * `flow-<descriptor>-<verdict>`: the descriptor is the `api` trigger's secret
 * and the verdict is "missing" — absent, blank after `trim()`, or not a string,
 * the three spellings both runtime copies read as one.
 *
 * ## The runtime copies, and why this rule cannot read them
 *
 * The judgement lives twice in the runtime, on purpose (each package has no
 * dependency on the other, and each protects a host the other does not):
 *
 *   - `FlowCatalogModule.validateApiTriggerSecret`
 *     (`packages/services/service-automation/src/engine-flow-catalog.ts`), called from
 *     `registerFlow` — the publish-time refusal an author sees;
 *   - `ApiTrigger.start()` (`packages/triggers/trigger-api/src/api-trigger.ts`)
 *     — the arm-time refusal, for a host that binds without that engine.
 *
 * Neither is readable from here. The engine's is a PRIVATE method of a runtime
 * package, the trigger's is inline in `start()`, and this package's stated
 * dependency direction is lint → `@objectstack/spec`, never onto a runtime.
 * `@objectstack/spec` exports no predicate for the secret (it exports only the
 * KIND half, `resolveFlowTriggerKind`, which 1h does read). So the rule carries
 * the one-line judgement — a string, non-empty after `trim()`, on the start
 * node's `config` — and a spec-level predicate all three could share would be
 * its own change, editing both runtime copies to read it.
 *
 * A secret NAMED instead of carried — `config.secretRef`, which the deployment
 * fills and the engine resolves at every post — is usable too, and that half
 * IS the spec's: `apiTriggerSecretRefOf` is the one reader of the name, shared
 * with the engine, so this rule restates no grammar for it.
 */
export const FLOW_API_TRIGGER_SECRET_MISSING = 'flow-api-trigger-secret-missing';
/**
 * #30009 — a flow bound to the inbound `api` trigger whose start node declares
 * its sender's own signature scheme (`config.signature`) in a form the spec
 * refuses: `apiTriggerVerifierOf` answers `unusable`. The engine's flow parse
 * refuses the flow at registration, and a trigger handed it anyway arms a
 * hook that refuses every post `401 INVALID_SIGNATURE` and never falls back
 * to `x-objectstack-signature`, so it never receives a post. The verdict is
 * the spec's own reader, shared with the engine and the trigger, so this rule
 * restates none of the declaration's grammar.
 */
export const FLOW_API_TRIGGER_SIGNATURE_UNUSABLE = 'flow-api-trigger-signature-unusable';
/**
 * #35143 — a record-change start (`triggerType: 'record-…'`) that names no
 * `config.objectName`. The binding hands the record-change trigger
 * `object: undefined`, and a hook registered with no object target runs on
 * EVERY object's write (ObjectQL `registerHook`: an absent target is the
 * whole collection). So the flow does not sit idle: it starts on a write to
 * any object, with that row as `record`. `error`: the start node alone
 * settles it, and no installed package changes the answer.
 */
export const FLOW_TRIGGER_OBJECT_MISSING = 'flow-trigger-object-missing';
/**
 * #35143 — a start condition that compares a select field of the object whose
 * row it reads (a record-change flow's trigger object, or [#46678] the object
 * a time-relative flow sweeps) with an option's LABEL (`record.stage == 'Closed Lost'`)
 * where the field stores the option's VALUE (`closed_lost`). The row holds
 * the value, so the comparison is always false (or always true for `!=`) and
 * the condition never tells one record from another.
 *
 * [#36964] One id for the one mistake wherever the flow compares the field,
 * read by {@link optionLabelsBeyondStart}: an edge condition and a `decision`
 * branch (on the trigger record, or on a row a `get_record` step bound to a
 * variable), and a query filter's operand (`get_record` / `update_record` /
 * `delete_record` `filter`, a time-relative sweep's `filter`). A flow filter
 * is handed to the data engine as written, never resolved label → value
 * (ADR-0061 D4 resolves labels for the query surfaces, not for an authored
 * flow), so the label matches no row: the read finds nothing, the update or
 * delete acts on nothing, the branch is never taken, and the run still
 * reports success. Not the write rule's id (`flow-node-write-unknown-option`):
 * that one's verdict is a write the record validator refuses, and a filter
 * operand is refused by nothing.
 *
 * `error` at every position, the start condition's severity, on #5762's
 * question: the label, the field's inline options and the object are all in
 * this stack, and nothing installed changes what the row stores. A filter
 * that means to find rows still holding a label (a clean-up after an options
 * change) spells the operand as a CEL value envelope, which is not judged.
 */
export const FLOW_CONDITION_OPTION_LABEL = 'flow-condition-option-label';
/**
 * #35143 — a start node carrying BOTH a `record-*` `triggerType` and a
 * `config.timeRelative` descriptor. The engine's binding resolver
 * (`resolveFlowTriggerKind`) answers `record_change` first, so the sweep is
 * never installed: the flow runs on record writes and never on the date.
 */
export const FLOW_TIME_RELATIVE_SHADOWED = 'flow-time-relative-shadowed';
/**
 * #35143 — `filter` or `maxRecords` written beside `config.timeRelative`
 * instead of inside it. The sweep reads both from the descriptor only; the
 * binding forwards `schedule` and `condition` from the start config and
 * nothing else, so a sibling `filter` narrows nothing and a sibling cap caps
 * nothing.
 */
export const FLOW_TIME_RELATIVE_KEY_MISPLACED = 'flow-time-relative-key-misplaced';
/**
 * #35143 — `config.timeRelative.dateField` names a field the swept object
 * does not have, or one that is not a `date` / `datetime` field. The sweep
 * builds its window as a range on that column, so it matches no record.
 */
export const FLOW_TIME_RELATIVE_DATE_FIELD_INVALID = 'flow-time-relative-date-field-invalid';
/**
 * #35143 — a schedule (or a time-relative sweep's cadence) written as a cron
 * with no `timezone`. The trigger reads the cron in UTC
 * (`schedule.timezone ?? 'UTC'`), so the hour fires at UTC, not at the hour
 * of the zone the author had in mind. Advisory: a UTC hour may be the intent.
 */
export const FLOW_SCHEDULE_TIMEZONE_MISSING = 'flow-schedule-timezone-missing';

type AnyRec = Record<string, unknown>;

/**
 * [#22161] The outcome every never-fire verdict in this file closes on. Why
 * nothing reports it at run time is each id's `os explain` entry.
 */
const NEVER_FIRES = 'never fires';

/**
 * The record-change trigger fires only for a `triggerType` matching this exact
 * grammar — the same set its `triggerTypeToHookEvents` maps to ObjectQL hooks.
 * `insert` is a synonym for `create`; `write` is the create-OR-update union
 * (#3427). Any OTHER `record-`-prefixed token — a typo (`record-after-updated`),
 * a phase-less bare noun (`record-change`), or a bad phase (`record-during-update`)
 * — binds to the trigger but maps to NO hook and never fires. Kept in sync with
 * that trigger (one small, stable contract).
 */
const VALID_RECORD_TRIGGER = /^record-(?:before|after)-(?:create|insert|update|delete|write)$/;

/**
 * Render a non-object `config.timeRelative` for the 1e message: the value AND
 * its type, because both halves of the mistake are informative — `'daily'` shows
 * what the author meant, `string` shows why it is not a descriptor.
 *
 * `JSON.stringify` is not enough on its own: it returns `undefined` (the value,
 * not the string) for a function or a symbol, which would interpolate the word
 * "undefined" into a message about a value that is very much present. Those
 * arrive only from a TS-authored stack, never from stored JSON, but a diagnostic
 * that misreports its own subject is worse than a vague one.
 */
function renderNonObject(v: unknown): string {
  const t = typeof v;
  if (t === 'string' || t === 'number' || t === 'boolean') return `${JSON.stringify(v)} (a ${t})`;
  if (t === 'bigint') return `${String(v)}n (a bigint)`;
  return `a ${t}`;
}

/**
 * Render a `config.triggerType` for the 1f message. Unlike `renderNonObject`
 * this one has to survive an ARRAY (`['onCreate']` is a real authored shape that
 * reaches 1f — see 1d, which claims only the arrays holding a `record-` element),
 * so it quotes strings and JSON-renders everything else, falling back to the
 * bare type for the values `JSON.stringify` returns `undefined` for (a function,
 * a symbol). Same reasoning as `renderNonObject`: a diagnostic that interpolates
 * the word "undefined" into a sentence about a value that is very much present
 * misreports its own subject.
 */
function renderTriggerToken(v: unknown): string {
  if (typeof v === 'string') return `'${v}'`;
  const json = JSON.stringify(v);
  return json === undefined ? `a ${typeof v}` : json;
}

/**
 * What is wrong with an `api`-bound flow's secret, for the 1h message — or
 * `undefined` when the secret is usable.
 *
 * "Usable" is the runtime's judgement, character for character: a string that
 * is non-empty after `trim()` (`validateApiTriggerSecret` and `ApiTrigger.start()`
 * both read it that way — see {@link FLOW_API_TRIGGER_SECRET_MISSING}).
 *
 * ⛔ The value itself is never rendered, only its TYPE. A finding travels into
 * CI logs and publish-gate responses, and a non-string `secret` is still
 * something an author put where a secret goes.
 */
function describeUnusableSecret(start: { node: AnyRec } | undefined, config: AnyRec): string | undefined {
  if (!start) return 'it has no start node, so nothing declares a config.secret';
  // A secret named by reference (`config.secretRef`) is usable when the spec's
  // own reader accepts the name: the deployment fills it and the engine reads
  // it per post. A malformed one is the schema's refusal, and still no secret.
  if (Object.prototype.hasOwnProperty.call(config, API_TRIGGER_SECRET_REF_KEY) && config.secret === undefined) {
    return apiTriggerSecretRefOf(config) !== undefined
      ? undefined
      : `its start node's config.secretRef is not a usable name`;
  }
  const secret = config.secret;
  if (typeof secret === 'string') {
    return secret.trim() !== '' ? undefined : `its start node's config.secret is blank`;
  }
  if (secret === undefined) return 'its start node declares no config.secret';
  const kind = secret === null ? 'null' : Array.isArray(secret) ? 'an array' : `a ${typeof secret}`;
  return `its start node's config.secret is ${kind}, not a string`;
}

/**
 * The array-form record `triggerType` — `['record-after-create', …]`, any
 * `record-` element. The ONE spelling of this predicate in the file: 1d reports
 * the shape, and {@link validateFlowApiTriggerSecret} excludes it from the `api`
 * binding exactly as the engine's `deriveTriggerBinding` pre-check does (it
 * routes the shape to the record-change trigger before asking for a kind).
 */
function isArrayRecordTriggerType(config: AnyRec): boolean {
  return (
    Array.isArray(config.triggerType) &&
    (config.triggerType as unknown[]).some((t) => typeof t === 'string' && t.startsWith('record-'))
  );
}

/**
 * [#22161] The verdict half of a refusal `@objectstack/spec` wrote: its first
 * sentence — which key or value is wrong — and, when the next sentence is the
 * schema's rename (`Did you mean \`field\` → \`dateField\`?`), that question
 * too. A strict shape orders its refusal "which key → how to fix it → why it
 * used to be silent" so a one-line reader can stop early; what follows the
 * rename — a wrong-layer prescription bullet, then the sentence on why the key
 * used to be dropped — is the reasoning, and each id that forwards one names
 * those keys in its `os explain` entry. Whitespace is collapsed first (a
 * prescription arrives on its own bulleted line). A refusal of one sentence is
 * quoted whole.
 *
 * Exported for `validate-react-page-props.ts`, which forwards the same
 * producer's refusals for `<ObjectChart drillDown>` and `aggregate`.
 */
export function schemaRefusalHead(message: string): string {
  const text = message.replace(/\s+/g, ' ').trim();
  const cut = text.indexOf('. ');
  if (cut === -1) return text;
  const rest = text.slice(cut + 2);
  const rename = rest.startsWith('Did you mean ') ? rest.slice(0, rest.indexOf('?') + 1) : '';
  return rename.endsWith('?') ? `${text.slice(0, cut + 1)} ${rename}` : text.slice(0, cut);
}

/** The issues after the first, which a verdict counts rather than quotes. */
function moreIssues(count: number): string {
  return count > 1 ? ` (and ${count - 1} more)` : '';
}

/**
 * [#22161] `TimeRelativeTriggerSchema`'s refusal of a descriptor, as the
 * verdict quotes it: ONE issue, at its path (none for the descriptor itself),
 * cut to its head ({@link schemaRefusalHead}), and a count of the rest. An
 * unrecognized key is quoted first when there is one, because its rename
 * usually explains the others — a misspelled `field` is also the missing
 * `dateField`. The full list is what the trigger's bind-time warn prints.
 */
function descriptorRefusal(issues: ReadonlyArray<{ code: string; path: ReadonlyArray<PropertyKey>; message: string }>): string {
  const first = issues.find((i) => i.code === 'unrecognized_keys') ?? issues[0];
  if (!first) return 'refused';
  const at = first.path.length ? `${first.path.join('.')}: ` : '';
  return `${at}${schemaRefusalHead(first.message)}${moreIssues(issues.length)}`;
}

/**
 * The object-less action keys, as `isObjectLessActionKey`
 * (`packages/objectql/src/action-governance.ts`) answers them for a non-empty
 * name: `'global'` (`GLOBAL_ACTION_OBJECT_KEY`) and `'*'`. Spelled here rather
 * than imported because lint depends on `@objectstack/spec` and never on a
 * runtime package; kept in lockstep with that predicate by hand, as
 * `stack.zod.ts`'s `GLOBAL_ACTION_SCOPE` is.
 */
const OBJECT_LESS_KEYS: ReadonlySet<string> = new Set(['global', '*']);

/** The three CRUD node types start admission reads a row id from (`filter.id`). */
const ROW_ADDRESSING_CRUD_NODE_TYPES: ReadonlySet<string> = new Set(['get_record', 'update_record', 'delete_record']);

/**
 * The variable a value slot hands on unchanged, or `undefined` — start
 * admission's own reading (`handedOnVariable`,
 * `packages/runtime/src/flow-start-admission.ts`): a CEL envelope whose whole
 * source is one variable name, bare or through `vars`. Anything computed is
 * not a hand-off, and is not judged here either.
 */
function handedOnVariable(slot: unknown): string | undefined {
  if (slot === null || typeof slot !== 'object' || Array.isArray(slot)) return undefined;
  const { dialect, source } = slot as { dialect?: unknown; source?: unknown };
  if (dialect !== 'cel' || typeof source !== 'string') return undefined;
  const match = /^(?:vars\.)?([A-Za-z_][A-Za-z0-9_]*)$/.exec(source.trim());
  return match ? match[1] : undefined;
}

function plainRecord(value: unknown): AnyRec | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as AnyRec) : undefined;
}

/**
 * [#34616] The objects the packages this stack's manifest declares in
 * `dependencies` (transitively) provide, read off the artifact's `packages[]`
 * — the resolution context the CLI's per-package pass hands every package's
 * stack (`packageBodyAsStack`, ADR-0130 D4).
 *
 * The per-package pass judges one package's collections, so a flow in package
 * B on an object its declared dependency A owns read as a name "this stack does
 * not define" and warned, and `os lint --strict` failed a flow the runtime
 * publish gate accepts: the gate judges the same write against B's closure
 * (#24669, ruling #9612), and A's objects are in it. This is that closure, by
 * the gate's own walk ({@link resolvePackageClosure}), with `packages[]` as the
 * package registry. So the author-time door and the publish door give the same
 * answer for a dependency's object.
 *
 * ⛔ The closure, not every entry of `packages[]`. A sibling package B did not
 * declare is outside what the publish gate lets B bind a flow to, so its object
 * keeps the advisory here: the remedy (declare the dependency) is the one the
 * gate names when it refuses.
 *
 * Empty when there is no `packages[]`, no `manifest.id`, or no declared
 * dependency the artifact carries. A dependency the artifact does not carry
 * contributes nothing: its objects are not in this stack to read, and the
 * advisory's hedge ("another installed package") still covers it.
 */
function dependencyClosureObjectNames(stack: AnyRec): string[] {
  const entries = packagesOf(stack);
  if (entries.length === 0) return [];
  const manifest = stack.manifest;
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return [];
  const ownId = nonEmptyString((manifest as AnyRec).id);
  if (!ownId) return [];
  const carried = new Map<string, AnyRec>();
  for (const entry of entries) {
    const body = entry.manifest;
    if (!body || typeof body !== 'object' || Array.isArray(body)) continue;
    const id = nonEmptyString((body as AnyRec).id);
    if (id && !carried.has(id)) carried.set(id, body as AnyRec);
  }
  const closure = resolvePackageClosure(ownId, (id) => {
    if (id === ownId) return { manifest };
    const body = carried.get(id);
    return body ? { manifest: body } : undefined;
  });
  if (!closure) return [];
  const names: string[] = [];
  for (const dep of closure.dependencies) {
    for (const obj of recordsOf(carried.get(dep)?.objects)) {
      const name = nonEmptyString(obj.name);
      if (name) names.push(name);
    }
  }
  return names;
}

/**
 * The name a USER sentence (`validate-flow-trigger-readiness.user-text.ts`)
 * shows for a flow or an object: its stored `label` when that is a non-blank
 * string, else `fallback`, the API name (a blank label or an inline locale map
 * falls back). Only `userTextParams` read it; `where`, `message` and `hint`
 * keep the API names (ruling of record on analysis 7397883558, option B).
 */
function userTextName(doc: unknown, fallback: string): string {
  const label = doc && typeof doc === 'object' ? (doc as AnyRec).label : undefined;
  return typeof label === 'string' && label.trim() !== '' ? label : fallback;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** The start node of a flow definition, if any. */
/** [#35143] The field types a time-relative sweep's window can fall on. */
const DATE_FIELD_TYPES: ReadonlySet<string> = new Set(['date', 'datetime']);

/** A start condition's CEL source: the bare string, or an envelope's `source`. */
function conditionSourceOf(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object' && typeof (raw as AnyRec).source === 'string') return (raw as AnyRec).source as string;
  return '';
}

/**
 * [#36964] The node types whose `config.filter` is a query filter of the
 * node's own object — read off the spec's expression ledger (the entries that
 * declare `filterOperands`), so a node type that gains the filter shape there
 * is read here without a second list.
 */
const FILTER_NODE_TYPES: ReadonlySet<string> = new Set(
  FLOW_NODE_EXPRESSION_PATHS.filter((entry) => entry.filterOperands && entry.path === 'filter').map((entry) => entry.nodeType),
);

/** A literal, non-empty object name; a templated one (`{…}`) is resolved at run time. */
function literalObjectName(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw.trim() !== '' && !raw.includes('{') ? raw : undefined;
}

/** A graph's key path in this file's path spelling: `['nodes', 1, 'config', 'body']` → `.nodes[1].config.body`. */
function graphPathText(path: readonly (string | number)[]): string {
  return path.map((segment) => (typeof segment === 'number' ? `[${segment}]` : `.${segment}`)).join('');
}

/** The object holding a graph's `nodes` / `edges` as AUTHORED, so an index names the author's list. */
function graphHolder(flow: AnyRec, path: readonly (string | number)[]): AnyRec | undefined {
  let at: unknown = flow;
  for (const segment of path) {
    if (!at || typeof at !== 'object') return undefined;
    at = (at as Record<string | number, unknown>)[segment];
  }
  return at && typeof at === 'object' && !Array.isArray(at) ? (at as AnyRec) : undefined;
}

/**
 * [#36964] `flow-condition-option-label` past the start condition (1-iv):
 *
 *  - a query FILTER's operand — every node in {@link FILTER_NODE_TYPES}, at any
 *    region depth, against its own literal `objectName`, and a time-relative
 *    start's `timeRelative.filter` against the swept object;
 *  - an EDGE condition and a `decision` node's `conditions[].expression`, in
 *    every graph of the flow, against the rows the condition can name: the
 *    trigger record (`record.F`, `previous.F`, bare `F` unless a binding of the
 *    same name shadows it) on a record-change or time-relative flow, and the
 *    row a single-row `get_record` step bound to its `outputVariable`
 *    (`deal.F`). A variable bound by anything else as well — another step, a
 *    declared variable, a node id, a screen field — is not judged: which value
 *    it holds when the condition runs is the run's. Likewise a `record` /
 *    `previous` root the flow itself binds (a step's `outputVariable`, a loop's
 *    `iteratorVariable`, an assignment target): after that binding `record.F`
 *    is another row's field, so the root is not read as the trigger record.
 */
function optionLabelsBeyondStart(
  flow: AnyRec,
  flowIndex: number,
  flowName: string,
  start: { node: AnyRec; index: number } | undefined,
  startConfig: AnyRec,
  optionsIndex: () => ReadonlyMap<string, ReadonlyMap<string, SelectOptions>>,
): FlowTriggerReadinessFinding[] {
  const findings: FlowTriggerReadinessFinding[] = [];

  const filterFindings = (filter: unknown, objectName: string, where: string, path: string): void => {
    const options = optionsIndex().get(objectName);
    if (!options) return;
    for (const hit of optionLabelOperands(filter, options)) {
      findings.push({
        severity: 'error',
        rule: FLOW_CONDITION_OPTION_LABEL,
        where,
        path: path + graphPathText(hit.path),
        message:
          `filters '${objectName}.${hit.field}' on '${hit.label}', which is that option's label; the field stores ` +
          `the value '${hit.value}', so no record holds '${hit.label}' and the filter ` +
          (hit.negated ? 'excludes no record' : 'matches no record'),
        hint: `Filter on the option's value: write '${hit.value}' in place of '${hit.label}'`,
      });
    }
  };

  // Query filters: the CRUD nodes, nested regions included.
  for (const { node, path, regionTrail } of walkFlowNodes(flow, `flows[${flowIndex}]`)) {
    if (typeof node.type !== 'string' || !FILTER_NODE_TYPES.has(node.type)) continue;
    const cfg = node.config;
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) continue;
    const objectName = literalObjectName((cfg as AnyRec).objectName);
    if (!objectName || (cfg as AnyRec).filter === undefined) continue;
    const label = flowNodeLabel(node, Number(path.slice(path.lastIndexOf('[') + 1, -1)));
    const where = `flow "${flowName}" › ${regionTrail ? `${regionTrail} › ` : ''}node "${label}"`;
    filterFindings((cfg as AnyRec).filter, objectName, where, `${path}.config.filter`);
  }

  // The sweep's own filter, on the swept object.
  const timeRelative = startConfig.timeRelative;
  const sweptObject =
    timeRelative && typeof timeRelative === 'object' && !Array.isArray(timeRelative)
      ? literalObjectName((timeRelative as AnyRec).object)
      : undefined;
  if (start && sweptObject && (timeRelative as AnyRec).filter !== undefined) {
    filterFindings(
      (timeRelative as AnyRec).filter,
      sweptObject,
      `flow "${flowName}" › start node`,
      `flows[${flowIndex}].nodes[${start.index}].config.timeRelative.filter`,
    );
  }

  // Conditions: which rows they can name, then every edge and decision branch.
  const graphs = collectFlowGraphs({
    ...flow,
    nodes: recordsOf(flow.nodes) as unknown as FlowNodeParsed[],
    edges: recordsOf(flow.edges) as unknown as FlowEdgeParsed[],
  });
  const triggerType = typeof startConfig.triggerType === 'string' ? startConfig.triggerType : undefined;
  const triggerObject = triggerType?.startsWith('record-')
    ? literalObjectName(startConfig.objectName)
    : sweptObject;

  // A single-row `get_record` binds its row to `outputVariable` (the `findOne`
  // branch: `limit` absent or 1); a name bound by anything else as well is
  // ambiguous and dropped.
  const rowVariables = new Map<string, string | null>();
  const rowReaders = new Set<unknown>();
  for (const graph of graphs) {
    for (const node of graph.nodes as unknown as AnyRec[]) {
      if (node.type !== 'get_record' || !node.config || typeof node.config !== 'object') continue;
      const cfg = node.config as AnyRec;
      const variable = typeof cfg.outputVariable === 'string' && cfg.outputVariable ? cfg.outputVariable : undefined;
      const objectName = literalObjectName(cfg.objectName);
      if (!variable || !objectName || variable === 'record' || variable === 'previous') continue;
      if (cfg.limit !== undefined && cfg.limit !== 1) continue;
      rowReaders.add(node);
      const prior = rowVariables.get(variable);
      rowVariables.set(variable, prior === undefined || prior === objectName ? objectName : null);
    }
  }
  const screenNames = collectScreenFieldNames(graphs);
  const boundElsewhere = collectFlowVariableNames(
    flow,
    graphs.map((graph) => ({ nodes: graph.nodes.filter((node) => !rowReaders.has(node)) })),
  );
  const readers: Array<{ objectName: string; reads: FieldReads }> = [];
  if (triggerObject) {
    const shadowed = new Set([...collectFlowVariableNames(flow, graphs), ...screenNames]);
    // A trigger root the flow rebinds names another row from then on: drop it.
    const roots = TRIGGER_RECORD_READS.roots.filter((root) => !shadowed.has(root));
    readers.push({ objectName: triggerObject, reads: { roots, bare: TRIGGER_RECORD_READS.bare, shadowed } });
  }
  for (const [variable, objectName] of rowVariables) {
    if (objectName === null || boundElsewhere.has(variable) || screenNames.has(variable)) continue;
    readers.push({ objectName, reads: { roots: [variable], bare: false } });
  }
  if (readers.length === 0) return findings;

  const conditionFindings = (raw: unknown, where: string, path: string): void => {
    const src = conditionSourceOf(raw);
    if (!src) return;
    for (const { objectName, reads } of readers) {
      const options = optionsIndex().get(objectName);
      if (!options) continue;
      for (const hit of optionLabelComparisons(src, options, reads)) {
        findings.push({
          severity: 'error',
          rule: FLOW_CONDITION_OPTION_LABEL,
          where,
          path,
          message:
            `compares '${objectName}.${hit.field}' with '${hit.label}', which is that option's label; the ` +
            `field stores the value '${hit.value}', so the comparison never matches a record`,
          hint: `Compare with the option's value: write '${hit.value}' in place of '${hit.label}'`,
        });
      }
    }
  };

  for (const graph of graphs) {
    const holder = graphHolder(flow, graph.path);
    if (!holder) continue;
    const base = `flows[${flowIndex}]${graphPathText(graph.path)}`;
    const scope = graph.scope ? `${graph.scope} › ` : '';
    if (Array.isArray(holder.edges)) {
      holder.edges.forEach((edge: unknown, edgeIndex: number) => {
        if (!edge || typeof edge !== 'object' || Array.isArray(edge)) return;
        const e = edge as AnyRec;
        const id = typeof e.id === 'string' && e.id ? e.id : `#${edgeIndex}`;
        conditionFindings(e.condition, `flow "${flowName}" › ${scope}edge "${id}"`, `${base}.edges[${edgeIndex}].condition`);
      });
    }
    if (Array.isArray(holder.nodes)) {
      holder.nodes.forEach((node: unknown, nodeIndex: number) => {
        if (!node || typeof node !== 'object' || Array.isArray(node)) return;
        const n = node as AnyRec;
        const cfg = n.config as AnyRec | undefined;
        if (n.type !== 'decision' || !cfg || typeof cfg !== 'object' || !Array.isArray(cfg.conditions)) return;
        cfg.conditions.forEach((branch: unknown, branchIndex: number) => {
          if (!branch || typeof branch !== 'object' || Array.isArray(branch)) return;
          conditionFindings(
            (branch as AnyRec).expression,
            `flow "${flowName}" › ${scope}node "${flowNodeLabel(n, nodeIndex)}"`,
            `${base}.nodes[${nodeIndex}].config.conditions[${branchIndex}].expression`,
          );
        });
      });
    }
  }
  return findings;
}

/**
 * [#35143] The cron expression of a `config.schedule` that names no
 * `timezone`, read in the shapes the schedule trigger's `normalizeSchedule`
 * reads: a bare cron string, or `{ type: 'cron', expression }` (`cron` is the
 * older spelling of `expression`). Any other shape is no cron here.
 */
function cronWithoutZone(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw.trim() || undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const s = raw as AnyRec;
  const isCron = s.type === 'cron' || (s.type === undefined && (typeof s.cron === 'string' || typeof s.expression === 'string'));
  if (!isCron) return undefined;
  const expression = (typeof s.expression === 'string' && s.expression) || (typeof s.cron === 'string' && s.cron) || '';
  if (!expression.trim()) return undefined;
  return typeof s.timezone === 'string' && s.timezone.trim() ? undefined : expression.trim();
}

function startNodeOf(flow: AnyRec): { node: AnyRec; index: number } | undefined {
  const nodes = Array.isArray(flow.nodes) ? (flow.nodes as AnyRec[]) : [];
  const index = nodes.findIndex((n) => n?.type === 'start');
  return index >= 0 ? { node: nodes[index], index } : undefined;
}

/**
 * Validate auto-launched flow trigger wiring against the stack definition.
 *
 * Pure — no I/O, no runtime, no mutation of `stack` — and safe on pre- or
 * post-parse stacks. Its one dependency is the `@objectstack/spec` schema that
 * owns the `timeRelative` descriptor's contract, which is the point: the rule
 * ASKS that schema rather than restating it.
 *
 * @param options.packageScope [#24669] The package closure the runtime publish
 *   gate narrowed `stack.objects` to (`AuthoringRuleContext.packageScope`),
 *   present only when one was in force. Stated, an unknown trigger object is
 *   outside that closure and `flow-trigger-unknown-object` is an `error` (see
 *   the Severity section at the top of this file). The CLI never sets it;
 *   without it, a declared dependency's objects carried in `packages[]` count
 *   as defined (#34616, `dependencyClosureObjectNames`).
 */
export function validateFlowTriggerReadiness(
  stack: AnyRec,
  options: {
    packageScope?: {
      readonly packageId: string;
      readonly dependencies: readonly string[];
      /** [#48266] The package's own draft objects: `RuntimePackageScope.ownDraftObjects`. */
      readonly ownDraftObjects?: readonly string[];
    };
  } = {},
): FlowTriggerReadinessFinding[] {
  const findings: FlowTriggerReadinessFinding[] = [];
  const flows = recordsOf(stack.flows);
  if (flows.length === 0) return findings;

  const closure = options.packageScope;
  const objectNames = new Set(
    recordsOf(stack.objects)
      .map((o) => (typeof o.name === 'string' ? o.name : undefined))
      .filter((n): n is string => !!n),
  );
  // [#34616] With no closure stated (the CLI doors), a name a declared
  // dependency carried in `packages[]` provides is defined: the publish gate's
  // closure holds it. Under a stated closure `stack.objects` already IS the
  // closure, so nothing is added there.
  if (!closure) for (const name of dependencyClosureObjectNames(stack)) objectNames.add(name);
  // The user sentence's object names ({@link userTextName}), over the objects
  // as served, built on first use. An object the stack does not carry keeps
  // its API name.
  let shownObjects: Map<string, string> | null = null;
  const shownObject = (name: string): string => {
    if (!shownObjects) {
      shownObjects = new Map();
      for (const obj of objectsAsServed(stack).objects) {
        if (typeof obj.name === 'string' && !shownObjects.has(obj.name)) {
          shownObjects.set(obj.name, userTextName(obj, obj.name));
        }
      }
    }
    return shownObjects.get(name) ?? name;
  };

  /**
   * [#24669] `flow-trigger-unknown-object` at one of its two positions, for a
   * name the stack does not carry. With no closure stated it is the advisory
   * it always was; under a stated closure the stack IS the closure, so the
   * name is outside it and the finding refuses the publish, naming the
   * remedy the dataset and view doors name: declare the dependency.
   */
  const unknownTriggerObject = (
    flowName: string,
    path: string,
    objectName: string,
    at: { verb: string; key: string },
    advisory: { message: string; hint: string; userTextParams: UserTextParams },
    // [#29442] The start-input declaration shares this verdict under its own
    // id and position; the trigger's two halves take the defaults.
    position: { rule: string; where: string } = { rule: FLOW_TRIGGER_UNKNOWN_OBJECT, where: 'start node' },
  ): FlowTriggerReadinessFinding => {
    if (!closure) {
      return {
        severity: 'warning',
        rule: position.rule,
        where: `flow "${flowName}" › ${position.where}`,
        path,
        ...advisory,
      };
    }
    const pkg = closure.packageId;
    // [#48266] The package's own object, still a draft: publish it, and no dependency is missing.
    const draft = ownDraftObjectWords(objectName, closure, 'flow');
    if (draft) {
      return {
        severity: 'error',
        rule: position.rule,
        where: `flow "${flowName}" › ${position.where}`,
        path,
        message: `${at.verb} object '${objectName}', ${draft.is}, so the flow may not be bound to it yet.`,
        hint: draft.hint,
      };
    }
    return {
      severity: 'error',
      rule: position.rule,
      where: `flow "${flowName}" › ${position.where}`,
      path,
      message:
        `${at.verb} object '${objectName}', which is outside the closure of package '${pkg}' (its own ` +
        `objects, the objects of the packages its manifest declares in \`dependencies\`, and platform ` +
        `objects), so the package may not bind a flow to it.` +
        suggestName(objectName, objectNames),
      // [#27827] The one closure prescription the view and dataset doors print too.
      hint: closureDependencyRemedy(objectName, pkg, `set ${at.key} to an object inside that closure`),
    };
  };

  // [#35143] Built on first use: most stacks' flows never reach these reads.
  let selectOptions: ReadonlyMap<string, ReadonlyMap<string, SelectOptions>> | undefined;
  let servedGraph: ObjectGraph | undefined;

  flows.forEach((flow, flowIndex) => {
    const flowName = typeof flow.name === 'string' ? flow.name : `#${flowIndex}`;
    // The flow as its user sentences name it: the stored label, else the name.
    // An unknown object below keeps its API name: it is not in the stack, and
    // its sentence asks the reader to check that exact name.
    const flowShown = userTextName(flow, flowName);
    const start = startNodeOf(flow);
    const config = (start?.node.config ?? {}) as AnyRec;
    const triggerType = typeof config.triggerType === 'string' ? config.triggerType : undefined;
    const isRecordTriggered = !!triggerType && triggerType.startsWith('record-');
    // Array-form triggerType (e.g. ['record-after-create', 'record-after-delete'])
    // is NOT supported — multi-event unions are deferred (#3457). It needs its own
    // detection because a non-string triggerType folds to `undefined` above, so the
    // runtime misclassifies the flow as manual and it never fires with zero output
    // (#3481). Any record-* element is enough to recognize the (unsupported) intent.
    const isArrayRecordTriggered = isArrayRecordTriggerType(config);
    const isTimeRelative = config.timeRelative != null && typeof config.timeRelative === 'object';
    // The auto-triggered predicate is the spec's `resolveFlowTriggerKind`: the
    // same start-node reads this rule makes above, in the engine's precedence,
    // shared with `defineStack`'s trigger-capability refusal so the two
    // authoring surfaces answer "does this flow auto-launch?" identically.
    // Byte-identical to the six-term disjunction it replaces — the resolver
    // answers a kind exactly when one of those terms held; the array-form
    // record trigger (1d's subject) never counted here and resolves to no kind
    // there either.
    const isAutoTriggered = resolveFlowTriggerKind(flow) !== undefined;

    // 1-iii. #35143 — the start condition compares a select field of the row it
    //     reads with an option's label, where the row holds the option's value.
    const startConditionLabels = (objectName: string, reads: FieldReads = TRIGGER_RECORD_READS): void => {
      const src = conditionSourceOf(config.condition);
      if (!start || !src) return;
      const options = (selectOptions ??= indexSelectOptions(stack)).get(objectName);
      if (!options) return;
      for (const hit of optionLabelComparisons(src, options, reads)) {
        findings.push({
          severity: 'error',
          rule: FLOW_CONDITION_OPTION_LABEL,
          where: `flow "${flowName}" › start node`,
          path: `flows[${flowIndex}].nodes[${start.index}].config.condition`,
          message:
            `compares '${objectName}.${hit.field}' with '${hit.label}', which is that option's label; the ` +
            `field stores the value '${hit.value}', so the comparison never matches a record`,
          hint: `Compare with the option's value: write '${hit.value}' in place of '${hit.label}'`,
        });
      }
    };

    // 1. Record-triggered flow targeting an object this stack does not define.
    if (isRecordTriggered && start) {
      const objectName = typeof config.objectName === 'string' ? config.objectName : undefined;
      if (objectName && !objectNames.has(objectName) && !objectName.startsWith('sys_')) {
        findings.push(
          unknownTriggerObject(
            flowName,
            `flows[${flowIndex}].nodes[${start.index}].config.objectName`,
            objectName,
            { verb: 'triggers on', key: 'config.objectName' },
            {
              message:
                `targets object '${objectName}', which this stack does not define — if the name is wrong, ` +
                `the flow will never fire (and the runtime stays silent about it).`,
              // [#22161] One remedy line; that names match exactly, and why a
              // name another package declares is not refused, are
              // `os explain flow-trigger-unknown-object`.
              hint:
                `Set config.objectName to the object's exact registered name (e.g. 'app_candidate', not ` +
                `'candidate'), or ignore this if another installed package declares it`,
              userTextParams: { flow: flowShown, object: objectName, trigger: 'record' },
            },
          ),
        );
      }
      // 1-ii. #35143 — no object at all. Not "binds to nothing": the trigger
      //     registers its hook with no object target, which ObjectQL reads as
      //     every object, so the flow starts on a write to any of them.
      if (objectName === undefined || objectName.trim() === '') {
        findings.push({
          severity: 'error',
          rule: FLOW_TRIGGER_OBJECT_MISSING,
          where: `flow "${flowName}" › start node`,
          path: `flows[${flowIndex}].nodes[${start.index}].config.objectName`,
          message:
            objectName === undefined
              ? `is a record-change flow ('${triggerType}') with no config.objectName, so its trigger watches every ` +
                `object: it starts on a write to any object, with that row as \`record\``
              : `is a record-change flow ('${triggerType}') whose config.objectName is blank; the engine refuses to ` +
                `register a hook on an empty object name, so the trigger is never bound and the flow never starts`,
          hint: `Set config.objectName to the object whose records should start this flow`,
        });
      } else {
        startConditionLabels(objectName);
      }
    }

    // 1-iii-b. [#46678] The same mistake in a time-relative flow's start
    //     condition, against the swept object: each run's record is one of its
    //     rows. Only for a flow the engine binds to the sweep (1b-iii's test).
    //     At the start only the declared variables are bound, so they alone
    //     take a bare name from the field.
    if (start && !isArrayRecordTriggered && resolveFlowTriggerKind(flow) === 'time_relative') {
      const sweptObject = literalObjectName((config.timeRelative as AnyRec).object);
      if (sweptObject) {
        startConditionLabels(sweptObject, { ...TRIGGER_RECORD_READS, shadowed: collectFlowVariableNames(flow, []) });
      }
    }

    // 1-iv. [#36964] The same label, compared everywhere else the flow
    //     compares a select field: a query filter's operand, an edge
    //     condition, a `decision` branch. Built lazily: a flow with none of
    //     them never pays for the options index.
    findings.push(
      ...optionLabelsBeyondStart(flow, flowIndex, flowName, start, config, () => (selectOptions ??= indexSelectOptions(stack))),
    );

    // 1b. Two facts about the same `config.timeRelative` descriptor, from the two
    //     places that can decide them. The split is what keeps them from
    //     reporting the same thing twice:
    //
    //       - the NAME in `object` is checked against this stack (1b-i). Only the
    //         stack knows it; `TimeRelativeTriggerSchema` has no stack knowledge
    //         and can never raise it.
    //       - the SHAPE of everything else is checked by that schema (1b-ii).
    //         Only it knows the descriptor's contract; this rule reads no other
    //         key of `tr`.
    //
    //     So a descriptor that is wrong in both ways reports both, at two
    //     different paths (`…timeRelative.object` and `…timeRelative`) — two
    //     facts, not one fact twice.
    //
    //     The `isTimeRelative` guard is deliberately the ENGINE's routing
    //     predicate, character for character (`AutomationEngine`'s trigger
    //     resolution: `config.timeRelative != null && typeof … === 'object'`).
    //     This rule therefore speaks for exactly the flows the engine hands to
    //     the time-relative trigger, and stays silent about the ones it does not
    //     — which is why the flows on the OTHER side of that predicate need
    //     their own criterion, in 1e below (#5647). Widening this guard was the
    //     alternative and was rejected: the same predicate also feeds
    //     `isAutoTriggered` (today through the spec's `resolveFlowTriggerKind`),
    //     so it would have moved two already-published rules' coverage as a
    //     side effect of adding a third.
    if (isTimeRelative && start) {
      const tr = config.timeRelative as AnyRec;

      // 1b-i. Sweeping an object this stack does not define. Like the
      //     record-change case, a wrong object name makes the sweep match
      //     nothing forever with no runtime output.
      const objectName = typeof tr.object === 'string' ? tr.object : undefined;
      if (objectName && !objectNames.has(objectName) && !objectName.startsWith('sys_')) {
        findings.push(
          unknownTriggerObject(
            flowName,
            `flows[${flowIndex}].nodes[${start.index}].config.timeRelative.object`,
            objectName,
            { verb: 'sweeps', key: 'config.timeRelative.object' },
            {
              message:
                `sweeps object '${objectName}', which this stack does not define — if the name is wrong, ` +
                `the sweep will match nothing (and the runtime stays quiet about it).`,
              hint:
                `Set config.timeRelative.object to the object's exact registered name, or ignore this if ` +
                `another installed package declares it`,
              userTextParams: { flow: flowShown, object: objectName, trigger: 'schedule' },
            },
          ),
        );
      }

      // 1b-ii. #5496 — the descriptor does not parse, so `TimeRelativeTrigger`
      //     refuses it at bind time and the sweep is never installed. The flow
      //     declares a time-relative trigger, passes every gate, and never runs.
      //
      //     Before this rule the author's ONLY feedback was one warn in the
      //     server log at bind time — a channel an AI author's loop never reads,
      //     unlike `os validate`. Nothing is shifted except WHEN the schema runs:
      //     the verdict, and every word of its wording, is still
      //     `TimeRelativeTriggerSchema`'s. Re-deriving any of it here would put a
      //     second copy of the descriptor's contract in a consumer, which is the
      //     drift this forwards precisely to avoid — `field` is rejected here
      //     because the SCHEMA rejects it, and it will keep tracking the schema
      //     when the descriptor gains a key.
      const parsed = TimeRelativeTriggerSchema.safeParse(tr);
      if (!parsed.success) {
        findings.push({
          // `error` (#5762): the verdict is `TimeRelativeTriggerSchema`'s, and it
          // is the same schema the trigger safeParses at bind time. A descriptor
          // it refuses is refused at bind too — the sweep is never installed, on
          // every deployment, with no installed package able to change the
          // answer. Nothing is left for the author to weigh.
          severity: 'error',
          rule: FLOW_TIME_RELATIVE_DESCRIPTOR_INVALID,
          where: `flow "${flowName}" › start node`,
          path: `flows[${flowIndex}].nodes[${start.index}].config.timeRelative`,
          // [#22161] One verdict sentence, quoting the schema's own words for one
          // issue: the bind-time warn (`TimeRelativeTrigger.start`) prints the
          // whole list, and why the sweep is never installed is
          // `os explain flow-time-relative-descriptor-invalid`.
          message: `config.timeRelative never binds, so the flow never runs: ${descriptorRefusal(parsed.error.issues)}`,
          // [#22161] `hint` is the CLI's `fix:` line, one remedy line: it said
          // "satisfies each message above", and the verdict quotes ONE issue
          // and counts the rest. Why a descriptor the schema accepts binds,
          // and where its keys are documented, is the explanation's.
          hint:
            'Correct config.timeRelative to TimeRelativeTriggerSchema, starting with the key the verdict names, ' +
            'and re-run until the schema accepts it: a descriptor the schema accepts binds',
        });
      }

      // 1b-iii. #30283 — the start names one object in `config.objectName` and
      //     sweeps another in `timeRelative.object`. Only a flow the ENGINE binds
      //     to the time-relative trigger is judged: the spec's kind resolver
      //     says `time_relative`, and the start carries no array-form record
      //     token (the engine's binding pre-check routes that shape to the
      //     record-change trigger, which DOES bind `objectName`, ahead of the
      //     resolver). A `record-*` token outranks the descriptor in the
      //     resolver itself, so that flow is not judged either.
      //
      //     `error`, on the family's criterion: the stack alone settles it. Both
      //     names sit on the one start node, and which of them the run binds is
      //     a hardcoded read in the engine's binding resolver, so no installed
      //     package changes the answer. The fix loses nothing: removing
      //     `objectName` changes nothing the run does.
      const sweptObject = typeof tr.object === 'string' ? tr.object : undefined;
      const namedObject = typeof config.objectName === 'string' ? config.objectName : undefined;
      if (
        sweptObject &&
        namedObject !== undefined &&
        namedObject !== sweptObject &&
        resolveFlowTriggerKind(flow) === 'time_relative' &&
        !isArrayRecordTriggered
      ) {
        findings.push({
          severity: 'error',
          rule: FLOW_TIME_RELATIVE_OBJECT_MISMATCH,
          where: `flow "${flowName}" › start node`,
          path: `flows[${flowIndex}].nodes[${start.index}].config.objectName`,
          // One verdict sentence; what the run binds, what the checks type
          // against, and the measured outcome are
          // `os explain flow-time-relative-object-mismatch`.
          message:
            `config.objectName '${namedObject}' is not the object this time-relative start sweeps ` +
            `('${sweptObject}'): each run's record is a '${sweptObject}' row, and '${namedObject}' is never bound`,
          hint:
            `Remove config.objectName (the sweep never reads it), or set it to '${sweptObject}': conditions are then ` +
            `checked against the record each run holds`,
        });
      }

      // 1b-iv. #35143 — a `record-*` token beside the descriptor. The resolver
      //     answers `record_change` first, so the sweep is never installed.
      if (isRecordTriggered) {
        findings.push({
          severity: 'error',
          rule: FLOW_TIME_RELATIVE_SHADOWED,
          where: `flow "${flowName}" › start node`,
          path: `flows[${flowIndex}].nodes[${start.index}].config.triggerType`,
          message:
            `declares both config.triggerType '${triggerType}' and config.timeRelative; the record-change ` +
            `trigger takes precedence, so the sweep is never installed and the flow never runs on the date`,
          hint:
            `Remove config.triggerType to keep the date sweep, or remove config.timeRelative to keep the ` +
            `record-change trigger`,
        });
      }

      // 1b-v. #35143 — `filter` / `maxRecords` beside the descriptor. The sweep
      //     reads both from inside it only.
      for (const key of ['filter', 'maxRecords'] as const) {
        if (config[key] === undefined || tr[key] !== undefined) continue;
        findings.push({
          severity: 'error',
          rule: FLOW_TIME_RELATIVE_KEY_MISPLACED,
          where: `flow "${flowName}" › start node`,
          path: `flows[${flowIndex}].nodes[${start.index}].config.${key}`,
          message:
            key === 'filter'
              ? `sets config.filter beside config.timeRelative; the sweep reads its filter only from ` +
                `config.timeRelative.filter, so this one is ignored and the flow runs for every record in the window`
              : `sets config.maxRecords beside config.timeRelative; the sweep reads its cap only from ` +
                `config.timeRelative.maxRecords, so this one is ignored and the default cap applies`,
          hint: `Move it inside the descriptor: config.timeRelative.${key}`,
        });
      }

      // 1b-vi. #35143 — the swept date field, against the swept object when
      //     this stack declares it (an object it does not declare is 1b-i's).
      const dateField = typeof tr.dateField === 'string' ? tr.dateField : undefined;
      if (sweptObject && dateField) {
        servedGraph ??= indexServedObjectGraph(stack);
        const graphObject = servedGraph.get(sweptObject);
        if (graphObject) {
          const slice = graphObject.fields.get(dateField) ?? graphObject.injected.get(dateField);
          const known = graphObject.names.has(dateField) || graphObject.injected.has(dateField);
          const type = slice?.type;
          if (!known || (type !== undefined && !DATE_FIELD_TYPES.has(type))) {
            const dateFields = [...graphObject.fields, ...graphObject.injected]
              .filter(([, f]) => f.type !== undefined && DATE_FIELD_TYPES.has(f.type))
              .map(([n]) => n);
            findings.push({
              severity: 'error',
              rule: FLOW_TIME_RELATIVE_DATE_FIELD_INVALID,
              where: `flow "${flowName}" › start node`,
              path: `flows[${flowIndex}].nodes[${start.index}].config.timeRelative.dateField`,
              message: !known
                ? `sweeps '${sweptObject}.${dateField}', and object '${sweptObject}' has no field '${dateField}', ` +
                  `so the sweep's date window matches no record and the flow never runs` +
                  suggestName(dateField, dateFields)
                : `sweeps '${sweptObject}.${dateField}', a '${type}' field; the sweep's window is a date range, ` +
                  `which a '${type}' field never falls in, so the flow never runs`,
              hint:
                dateFields.length > 0
                  ? `Set config.timeRelative.dateField to a date or datetime field of '${sweptObject}' ` +
                    `(${dateFields.join(', ')})`
                  : `Add a date or datetime field to '${sweptObject}' and set config.timeRelative.dateField to it`,
            });
          }
        }
      }
    }

    // 1b-vii. #35143 — a cron cadence with no zone, on a flow the clock starts
    //     (a schedule flow, or a sweep's cadence). The trigger reads it in UTC.
    const clockKind = resolveFlowTriggerKind(flow);
    if (start && (clockKind === 'schedule' || clockKind === 'time_relative')) {
      const cron = cronWithoutZone(config.schedule);
      if (cron !== undefined) {
        findings.push({
          severity: 'warning',
          rule: FLOW_SCHEDULE_TIMEZONE_MISSING,
          where: `flow "${flowName}" › start node`,
          path: `flows[${flowIndex}].nodes[${start.index}].config.schedule`,
          message:
            `sets the cron '${cron}' with no timezone, so it fires at that hour in UTC, not in the zone ` +
            `the hour was meant in`,
          hint:
            `Write the schedule as { type: 'cron', expression: '${cron}', timezone: 'Area/City' } with the zone ` +
            `the hour is meant in, or set timezone: 'UTC' if UTC is the intent`,
        });
      }
    }

    // 1c. A `record-`-prefixed triggerType the trigger cannot map to any hook —
    //     a typo (`record-after-updated`), a phase-less bare noun (`record-change`,
    //     which the Studio picker once offered as "Record changed (any)"), or a bad
    //     phase (`record-during-update`). The engine routes any `record-` token to
    //     the record-change trigger, which then binds to NO hook and never fires
    //     (only a runtime warn). Surface the never-fire defect at authoring time.
    if (start && isRecordTriggered && !VALID_RECORD_TRIGGER.test((triggerType ?? '').trim())) {
      findings.push({
        // `error` (#5762). The token grammar is CLOSED and local: the engine
        // routes any `record-`-prefixed string to the record-change trigger by a
        // hardcoded prefix test (no registry lookup, so installing a package
        // cannot claim a new `record-*` token), and that trigger maps the token
        // with `triggerTypeToHookEvents` — the same regex this file's
        // `VALID_RECORD_TRIGGER` mirrors. Off-grammar means zero hook events,
        // which means bound-to-nothing on every deployment. Unlike an object
        // name, there is no other-package reading that rescues it.
        severity: 'error',
        rule: FLOW_TRIGGER_UNKNOWN_EVENT,
        where: `flow "${flowName}" › start node`,
        path: `flows[${flowIndex}].nodes[${start.index}].config.triggerType`,
        // [#22161] One verdict sentence; the token grammar and the silence are
        // `os explain flow-trigger-unknown-event`.
        message:
          `triggerType '${triggerType}' is not a recognized record trigger, so the flow binds to the ` +
          `record-change trigger and ${NEVER_FIRES}`,
        // [#22161] One remedy line; the insert synonym and that there is no
        // "any change" token are the explanation's.
        hint: `Use record-{before,after}-{create,update,delete,write}; 'write' fires on create OR update in one flow`,
      });
    }

    // 1d. Array-form triggerType — an unsupported multi-event shape (#3457). The
    //     runtime folds a non-string triggerType to "no trigger" and treats the
    //     flow as manual, so it binds to nothing and never fires, with zero output
    //     at any layer (#3481). Surface it at authoring time like the unmappable
    //     single tokens above (same rule id — both are "this token never fires").
    if (start && isArrayRecordTriggered) {
      findings.push({
        // `error` (#5762), same id and same reason as 1c: an array maps to no
        // hook event either. The engine routes it to the record-change trigger
        // for the express purpose of making it loud, and its own comment names
        // THIS rule as the primary catch — a primary catch that only warns is
        // the "declared ≠ enforced" shape the registry's tier exists to close.
        // Multi-event arrays are deferred, not unsupported-by-accident (#3457),
        // so if they land the grammar widens here in the same commit.
        severity: 'error',
        rule: FLOW_TRIGGER_UNKNOWN_EVENT,
        where: `flow "${flowName}" › start node`,
        path: `flows[${flowIndex}].nodes[${start.index}].config.triggerType`,
        message:
          `triggerType is an array (${JSON.stringify(config.triggerType)}), but a start node takes one ` +
          `trigger event, so the flow binds to nothing and ${NEVER_FIRES}`,
        // [#22161] One remedy line; why multi-event arrays are deferred is
        // the explanation's.
        hint: `Use one triggerType string: record-after-write for "created or updated", else one flow per event`,
      });
    }

    // 1e. `config.timeRelative` present but NOT an object (#5647) — the exact
    //     complement of 1b's guard, and the reason it has to be a separate
    //     criterion instead of a wider 1b.
    //
    //     `timeRelative: 'daily'` is the specimen: an author who has the cadence
    //     concept and the descriptor concept fused writes the cadence into the
    //     descriptor slot. Every layer then says nothing at all:
    //
    //       - the schema parses it. A node's `config` is an OPEN slot (ADR-0018),
    //         so `FlowSchema.safeParse` / `defineFlow` accept the scalar happily;
    //         no outer gate looks inside.
    //       - the engine does not route it. Its predicate is
    //         `timeRelative != null && typeof … === 'object'`, so the flow falls
    //         THROUGH the time-relative branch — the sweep is never installed and
    //         `TimeRelativeTriggerSchema` is never asked, which is also why 1b-ii
    //         cannot reach this case.
    //       - so there is no bind-time warn either. An object-but-unparseable
    //         descriptor at least produces one line in a server log (that is what
    //         1b-ii moves earlier). A scalar produces zero output at every layer
    //         — the same "folds to no trigger, invisible everywhere" shape #3481
    //         found for a non-string `triggerType`, one key over, and 1d exists
    //         for that one on the same reasoning.
    //
    //     Arrays and `Date` are deliberately NOT here: `typeof` says 'object' for
    //     both, so the engine DOES route them and 1b-ii already reports them off
    //     the schema's own verdict. The two criteria partition the key's non-null
    //     values, so they can never both speak about one descriptor.
    if (start && config.timeRelative != null && typeof config.timeRelative !== 'object') {
      // What the engine would fall through TO. A scalar `timeRelative` alone
      // resolves to no binding at all (`resolveTriggerBinding` returns undefined
      // and `activateFlowTrigger` returns silently) — the issue's case, and the
      // worse one. But if the same start node also declares a trigger the engine
      // recognizes, the flow does bind: it fires on THAT trigger's terms while
      // the descriptor is silently dropped. Both are defects and both are this
      // rule's, so the consequence clause is reported per flow rather than
      // asserted uniformly — a message that claimed "never fires" about a flow
      // whose sibling `schedule` fires it daily would be false, and a false
      // diagnostic is worth less than none.
      const fallback =
        isRecordTriggered || isArrayRecordTriggered
          ? 'its record-change trigger'
          : config.schedule != null || flow.type === 'schedule'
            ? 'its `config.schedule` cadence'
            : triggerType === 'api' || flow.type === 'api'
              ? 'its api trigger'
              : undefined;
      // [#22161] The consequence closes the one verdict sentence; what each
      // means — the firing terms of the fallback trigger, and the silence at
      // every layer — is `os explain flow-time-relative-descriptor-unroutable`.
      const consequence = fallback
        ? `the flow fires through ${fallback}, dropping the descriptor`
        : `with no other trigger declared the flow binds to nothing and ${NEVER_FIRES}`;
      findings.push({
        // `error` (#5762). The criterion IS the engine's routing predicate, so a
        // value that fails it is not routed to the time-relative trigger by any
        // deployment — the strongest verdict in this file, and the one case with
        // no runtime channel to fall back on (not even the bind-time warn 1b-ii
        // moves earlier). Note the two consequences below are both defects: one
        // never fires, the other silently drops the descriptor. Neither is a
        // shape the author can have meant, so both gate.
        severity: 'error',
        rule: FLOW_TIME_RELATIVE_DESCRIPTOR_UNROUTABLE,
        where: `flow "${flowName}" › start node`,
        path: `flows[${flowIndex}].nodes[${start.index}].config.timeRelative`,
        message:
          `has config.timeRelative = ${renderNonObject(config.timeRelative)}, not a descriptor object, so ` +
          `the sweep is never installed and ${consequence}`,
        // [#22161] One remedy line; the optional keys, the schedule's default
        // and where the descriptor is documented are
        // `os explain flow-time-relative-descriptor-unroutable`.
        hint:
          `Make config.timeRelative a TimeRelativeTriggerSchema object { object, dateField, withinDays | ` +
          `offsetDays }; a cadence like 'daily' goes in the sibling config.schedule`,
      });
    }

    // 1f. #6637 — a flow that DECLARES `type: 'record_change'` and then names a
    //     start-node `triggerType` the engine routes to no trigger at all.
    //
    //     `triggerType: 'onCreate'` is the specimen. What actually happens was
    //     measured rather than assumed, because the card's word for it
    //     ("silently degrades") is a summary and a diagnostic has to be true:
    //
    //       - `ExtensionsModule.resolveTriggerBinding` tests the authored token
    //         with a literal `startsWith('record-')`, then tries the array form,
    //         `timeRelative`, `config.schedule`/`flow.type === 'schedule'`, and
    //         `flow.type === 'api'`/`triggerType === 'api'`. A token matching
    //         none of them falls off the end and the method returns `undefined`.
    //       - `activateFlowTrigger` opens with `if (!resolved) return;`, so the
    //         flow is never bound and never logs a word. It is now, in every
    //         respect the engine can observe, a manual flow.
    //       - `getTriggerBindingAudit` — the silent-miss audit built for exactly
    //         this class of defect — calls the SAME resolver and skips it with
    //         `if (!resolved) continue; // manual / screen flow — nothing to
    //         bind`. So the one channel that exists to name unbound flows cannot
    //         see this one, and neither can its two consumers: the automation
    //         plugin's `kernel:bootstrapped` warn loop, and the CLI startup
    //         summary's `unbound` list.
    //
    //     What is left is not a diagnostic. `getFlowRuntimeStates` does report
    //     the flow with `bound: false` and `triggerType: undefined`, but the
    //     only place that surfaces is the banner's count line ("N flow(s)
    //     registered, N-1 bound") — a number with no flow name and no reason.
    //     So the message below says "nothing names it", which is the measured
    //     claim, rather than "no signal at all", which would be one count off.
    //
    //     The scope is the narrow one, and the narrowing is what makes the rule
    //     safe: it speaks ONLY for flows that declare `type: 'record_change'`.
    //     Falling through to no binding is also the legitimate mechanism by
    //     which a flow IS manual, and `lint-flow-patterns.test.ts` already pins
    //     a deliberate `does NOT flag record_change` case for a neighbouring
    //     rule — so a criterion phrased on the fall-through ALONE would flag
    //     every manual and screen flow in existence. A flow that declares
    //     `record_change` has stated its own intent: `autolaunched` and `screen`
    //     are the types a genuinely manual flow declares, and neither reaches
    //     here. That is what makes this decidable at authoring time.
    //
    //     One shape is deliberately NOT this rule's, pinned by a test:
    //
    //       - a `record_change` flow that ALSO declares something the engine
    //         does route (`config.schedule`, `triggerType: 'api'`). That flow
    //         binds and fires — on the wrong trigger's terms. A real defect, a
    //         different one ("mis-bound", not "never bound"), with its own
    //         severity argument to make. `routesToSomeTrigger` below is the
    //         engine's chain character for character precisely so this rule
    //         stays silent there instead of guessing at a second verdict.
    //
    //     The criterion covers BOTH ways a `record_change` flow ends up
    //     unrouted: `triggerType` PRESENT but off-grammar (the contradiction —
    //     `triggerType: 'onCreate'`, #6637's original specimen) and
    //     `triggerType` ABSENT entirely (the omission — dead the same way,
    //     arguably worse, and previously excluded on purpose). They were not
    //     always one rule's concern: at #6637 time the omission shape had a
    //     live instance in `examples/app-todo` (`TaskCompletionFlow`, #6882)
    //     whose repair was a judgement about that app's semantics rather than a
    //     lint decision, so covering the omission then would have gated a
    //     shipped example app on a guess — the criterion required the key to be
    //     PRESENT and the omission was tracked separately (#7041 item 2).
    //     #7039 repaired that instance (`TaskCompletionFlow` now declares
    //     `triggerType: 'record-after-update'`), which put a green corpus
    //     under the open question; #7215 (maintainer-ruled) decided to widen
    //     now rather than wait for the next omission instance to make landing
    //     costly again. Both shapes are equally dead at runtime — two
    //     spellings of one defect — so they share this id and severity.
    const routesToSomeTrigger =
      isRecordTriggered ||
      isArrayRecordTriggered ||
      isTimeRelative ||
      config.schedule != null ||
      flow.type === 'schedule' ||
      flow.type === 'api' ||
      triggerType === 'api';
    if (start && flow.type === 'record_change' && !routesToSomeTrigger) {
      const hasTriggerType = config.triggerType != null;
      findings.push({
        // `error` (#5762's criterion, applied to a fourth id). The verdict is
        // the engine's own routing chain — literal `startsWith`/`typeof` tests
        // with no registry lookup in them — so no installed package can make
        // this token resolve. `registerTrigger` is keyed by the RESOLVED type,
        // which is the near-miss worth stating: a plugin can supply the
        // record-change trigger itself, and it still would not help, because
        // the flow never reaches the point of asking for one.
        severity: 'error',
        rule: FLOW_TRIGGER_UNROUTABLE,
        where: `flow "${flowName}" › start node`,
        path: `flows[${flowIndex}].nodes[${start.index}].config.triggerType`,
        // [#22161] One verdict sentence; the routing chain and why no runtime
        // channel names the flow are `os explain flow-trigger-unroutable`.
        message:
          `declares type: 'record_change' but ` +
          (hasTriggerType
            ? `its start node's triggerType is ${renderTriggerToken(config.triggerType)}, which the engine ` +
              `routes to no trigger`
            : `its start node has no triggerType at all, so the engine routes it to no trigger`) +
          `, so the flow is demoted to a manual one and ${NEVER_FIRES}`,
        // [#22161] One remedy line; the token grammar and why those two types
        // have no trigger to miss are `os explain flow-trigger-unroutable`.
        hint:
          `Set triggerType to record-{before,after}-{create,update,delete,write}, or declare type: ` +
          `'autolaunched' or 'screen' if the flow is launched by hand or from a screen`,
      });
    }

    // 1g. ⚠️ RETIRED, with its reason (#17396). `flow-schedule-organization-missing`
    //     lived here: a `warning` on every `schedule` / `time_relative` flow
    //     declaring no `config.organization`.
    //
    //     It is deleted rather than re-severitied because under ruling G the
    //     missing key is not a defect in the DEFAULT posture. A deployment-level
    //     switch now gates time-triggered flows, and under `single` with that
    //     switch on a flow that declares nothing binds and runs correctly — the
    //     run carries no organization and the #8844 guard resolves the
    //     deployment's only one beneath it. Lint cannot see the switch or the
    //     posture: both are deployment facts, read from the environment at boot,
    //     and ⛔ deliberately not metadata. A rule that is false for the default
    //     deployment and unable to tell which deployment it is looking at is
    //     noise, and a `warning` nobody can act on is how the whole family
    //     stops being read.
    //
    //     ⛔ What did NOT move: the BIND-time near-miss diagnostic. The
    //     `describeMissingScheduleOrganization` sentence and its `organizationId`
    //     / `tenantId` / … scan still fire at the one door where the key really
    //     is required — posture `isolated` with the switch on (#18378 narrowed
    //     that from "a walled posture": under `group` an undeclared flow is a
    //     legal armed shape, so a near-miss there cannot be told apart from a
    //     deliberate omission) — and that door knows both facts.
    //     Authoring-time silence here is not a loss of the
    //     diagnostic, it is the diagnostic moving to where the question is
    //     answerable.

    // 1h. ⚠️ NOT here — the `api` trigger's secret (#20553) is its own exported
    //     rule, {@link validateFlowApiTriggerSecret} below, on its own registry
    //     entry: at the runtime publish gate it reads the host's
    //     restored-credential positions (#20611), an input nothing else in this
    //     family has a use for.

    // 1i. #29442 (#29425 ruling A) — a start input declared a record reference
    //     names an object this stack does not define. The start doors
    //     enforce the declaration (PR #30628): every door that starts the flow
    //     by name loads the input from exactly that name in the caller's
    //     scope, so a wrong name refuses every start that supplies the
    //     input. Judged like the trigger's object (1 and 1b-i): a `sys_`
    //     name is a platform object and is not judged, and the verdict is the
    //     closure's when one is stated. The schema owns the declaration's
    //     shape (input-only, an object name); this rule reads only the name.
    // Indexed over the authored array itself, so the path names the entry the
    // author wrote even beside a malformed sibling the schema refuses.
    (Array.isArray(flow.variables) ? (flow.variables as unknown[]) : []).forEach((entry, variableIndex) => {
      if (!entry || typeof entry !== 'object') return;
      const variable = entry as AnyRec;
      const objectName = typeof variable.objectName === 'string' ? variable.objectName : undefined;
      if (!objectName || objectNames.has(objectName) || objectName.startsWith('sys_')) return;
      const variableName = typeof variable.name === 'string' ? variable.name : `#${variableIndex}`;
      findings.push(
        unknownTriggerObject(
          flowName,
          `flows[${flowIndex}].variables[${variableIndex}].objectName`,
          objectName,
          { verb: `declares input '${variableName}' a record of`, key: `the input's objectName` },
          {
            message:
              `declares input '${variableName}' the id of a record of object '${objectName}', which this ` +
              `stack does not define — if the name is wrong, every start that supplies the input is ` +
              `refused.` +
              suggestName(objectName, objectNames),
            hint:
              `Set the input's objectName to the object's exact registered name, or ignore this if another ` +
              `installed package declares it`,
            userTextParams: { flow: flowShown, input: variableName, object: objectName },
          },
          { rule: FLOW_INPUT_UNKNOWN_OBJECT, where: `input "${variableName}"` },
        ),
      );
    });

    // 1j. Two declarations of a start input the schema accepts and the start
    //     doors can never honour as written. Both are additive to 1i: its
    //     verdict on the same name is left exactly as it was.
    //
    //   - The object-less placeholder: the doors' load skips an object-less
    //     key, so the declared input is loaded from nothing and its value runs
    //     unjudged.
    //   - One id the flow also reads as a list: start admission judges the
    //     input once per reading — one id for the declaration, a list for a
    //     CRUD node's `filter.id.$in` — and no value is both, so every start
    //     supplying it is refused `400`. Read the way admission reads it
    //     (`flowDeclaredRecordReads`): only an `isInput` variable, only a
    //     CRUD node with a literal `objectName`, only a `$in` that hands the
    //     input on as it is, and not where a `loop` or `map` rebinds the name.
    //     A list read through a `subflow` or `map` hand-off is not judged here.
    const declaredInputs = new Map<string, string>();
    (Array.isArray(flow.variables) ? (flow.variables as unknown[]) : []).forEach((entry, variableIndex) => {
      const variable = plainRecord(entry);
      const objectName = nonEmptyString(variable?.objectName);
      const variableName = nonEmptyString(variable?.name);
      if (!variable || !objectName) return;
      if (OBJECT_LESS_KEYS.has(objectName)) {
        const shown = variableName ?? `#${variableIndex}`;
        findings.push({
          severity: 'warning',
          rule: FLOW_INPUT_OBJECT_LESS,
          where: `flow "${flowName}" › input "${shown}"`,
          path: `flows[${flowIndex}].variables[${variableIndex}].objectName`,
          message:
            `declares input '${shown}' a record of '${objectName}', the object-less placeholder, so no start ` +
            `loads it from any object and its value reaches the run unjudged`,
          hint:
            `Set the input's objectName to the object whose record id the input carries, or remove ` +
            `objectName if the input is not a record id`,
          userTextParams: { flow: flowShown, input: shown },
        });
      }
      if (variable.isInput === true && variableName && !declaredInputs.has(variableName)) {
        declaredInputs.set(variableName, objectName);
      }
    });
    if (declaredInputs.size > 0) {
      const walked = walkFlowNodes(flow, `flows[${flowIndex}]`);
      // A `loop` or `map` binds its item (and index) variable over the run's
      // own variables, so a read of that name is not a read of the start input.
      for (const { node } of walked) {
        const config = plainRecord(node.config);
        if (!config || (node.type !== 'loop' && node.type !== 'map')) continue;
        const iterator = nonEmptyString(config.iteratorVariable) ?? (node.type === 'map' ? 'item' : undefined);
        if (iterator !== undefined) declaredInputs.delete(iterator);
        const index = nonEmptyString(config.indexVariable);
        if (index !== undefined) declaredInputs.delete(index);
      }
      for (const { node, path } of walked) {
        if (typeof node.type !== 'string' || !ROW_ADDRESSING_CRUD_NODE_TYPES.has(node.type)) continue;
        const config = plainRecord(node.config);
        const readObject = nonEmptyString(config?.objectName);
        const idOperators = plainRecord(plainRecord(config?.filter)?.id);
        const listed = handedOnVariable(idOperators?.$in);
        if (!readObject || listed === undefined || !declaredInputs.has(listed)) continue;
        const declaredObject = declaredInputs.get(listed);
        const nodeLabel = nonEmptyString(node.label) ?? nonEmptyString(node.id) ?? path;
        findings.push({
          severity: 'warning',
          rule: FLOW_INPUT_RECORD_READ_AS_LIST,
          where: `flow "${flowName}" › input "${listed}"`,
          path: `${path}.config.filter.id.$in`,
          message:
            `declares input '${listed}' one record id of '${declaredObject}', and ${node.type} "${nodeLabel}" ` +
            `reads it as a list of '${readObject}' ids (filter.id.$in), so no value is both and every start ` +
            `that supplies the input is refused`,
          hint:
            `Remove the input's objectName if it carries a list of ids, or read it as one id with filter.id ` +
            `or filter.id.$eq`,
          userTextParams: {
            flow: flowShown,
            input: listed,
            object: shownObject(declaredObject ?? ''),
            node: nodeLabel,
            listObject: shownObject(readObject),
          },
        });
      }
    }

    // 2. Auto-triggered flow whose status is 'draft' — authored or defaulted
    //    (defineFlow parses at definition time, so the two are the same here).
    if (isAutoTriggered && (flow.status == null || flow.status === 'draft')) {
      findings.push({
        severity: 'warning',
        rule: FLOW_DRAFT_STATUS_AMBIGUOUS,
        where: `flow "${flowName}"`,
        path: `flows[${flowIndex}].status`,
        message:
          `has status 'draft' (the default when none is authored). Draft flows DO still fire their ` +
          `triggers (only 'obsolete'/'invalid' disable), so the intent is ambiguous.`,
        hint: `Declare status: 'active' to arm it deliberately, or status: 'obsolete' to disable it.`,
        userTextParams: { flow: flowShown },
      });
    }
  });

  return findings;
}

/**
 * 1h. #20553 — a flow bound to the inbound `api` trigger with no usable
 * `config.secret` (ADR-0041). The engine refuses it in `registerFlow` (the
 * `/automation` write doors answer 400; a boot skips it with a warning) and
 * `ApiTrigger.start()` refuses to arm it; `os validate`, which builds neither,
 * said nothing.
 *
 * WHICH flows are `api`-bound is the ENGINE's answer, not a reading of `type`:
 * `deriveTriggerBinding` first routes an array-form record `triggerType` to the
 * record-change trigger (1d's shape), and otherwise takes
 * `resolveFlowTriggerKind`'s kind — the spec export this file already reads.
 * `bindsApiTrigger` is those two steps, in that order, and nothing else.
 * ⛔ Not the `flow.type === 'api' || triggerType === 'api'` disjunction 1f uses
 * for "routes SOMEWHERE": the resolver ranks record / time-relative / schedule
 * ahead of `api`, so a `type: 'api'` flow whose start node also carries a
 * `record-*` token, a `timeRelative` descriptor or a `config.schedule` is bound
 * to THAT trigger, and the engine never asks it for a secret. Measured on the
 * built engine: those five precedence shapes (with the array form, and
 * `type: 'schedule'` beside `triggerType: 'api'`) all register; the disjunction
 * would have refused every one.
 *
 * `status` is deliberately not read: the engine refuses an `obsolete` flow too
 * (a refused flow is never stored at all), so a secretless disabled flow still
 * fails its own registration. A flow with NO start node is judged as well — the
 * engine reads its `config` as `{}` and refuses it for the same reason — and is
 * located at `nodes`, since there is no start node to point at.
 *
 * ## At the runtime publish gate: a withheld-and-stored secret is present (#20611)
 *
 * The flow read path withholds `config.secret` from every served definition
 * (#20552), and `saveMetaItem` restores the stored secret only just before the
 * put — AFTER the runtime authoring gate has judged the body the caller sent,
 * and deliberately so: no gate handles a restored credential. So an ordinary
 * `/meta` GET → edit → PUT of a SIGNED flow reaches this rule without its
 * secret, exactly like a flow that never had one. The body alone cannot tell
 * the two apart; the host can, and the gate passes its answer in as
 * `options.restoredCredentialPaths` (`AuthoringRuleContext`): the positions the
 * host's carry-forward will fill from the stored row. The start node's secret
 * path listed there is WITHHELD AND STORED, and reads as present; one not
 * listed is judged on the body as sent, so a secret that is absent and not
 * stored is missing, and the save is refused. The CLI never sets the option —
 * its stacks carry the author's own secret.
 *
 * It is a separate function from {@link validateFlowTriggerReadiness} because
 * that option is its input alone: the rest of the family judges nothing the
 * read path withholds.
 *
 * @param options.restoredCredentialPaths Stack-relative paths, in this rule's
 *   own finding-path spelling (`flows[0].nodes[1].config.secret`), that the
 *   write path restores from the stored row. Positions only, never values.
 */
export function validateFlowApiTriggerSecret(
  stack: AnyRec,
  options: { restoredCredentialPaths?: ReadonlySet<string> } = {},
): FlowTriggerReadinessFinding[] {
  const findings: FlowTriggerReadinessFinding[] = [];
  recordsOf(stack.flows).forEach((flow, flowIndex) => {
    const flowName = typeof flow.name === 'string' ? flow.name : `#${flowIndex}`;
    const start = startNodeOf(flow);
    const config = (start?.node.config ?? {}) as AnyRec;
    const triggerType = typeof config.triggerType === 'string' ? config.triggerType : undefined;
    const bindsApiTrigger = !isArrayRecordTriggerType(config) && resolveFlowTriggerKind(flow) === 'api';
    const secretPath = start ? `flows[${flowIndex}].nodes[${start.index}].config.secret` : undefined;
    // Which declaration binds it — the engine's own message names the same
    // two, so an author who meets both channels reads one story.
    const binds = [
      flow.type === 'api' ? `type: 'api'` : undefined,
      triggerType === 'api' ? `start-node triggerType: 'api'` : undefined,
    ].filter((s): s is string => s !== undefined);
    // [#30009] The hook's ONE verifier, by the spec's reader the engine and
    // the trigger share. Judged before the withheld-secret shortcut below: a
    // declared scheme's key is only ever `config.secretRef`, never the stored
    // literal that shortcut stands for.
    const verifier = bindsApiTrigger && start ? apiTriggerVerifierOf(config) : undefined;
    if (verifier?.kind === 'unusable') {
      findings.push(signatureUnusableFinding(flow, flowIndex, flowName, start!, binds));
      return;
    }
    // A declared scheme verifies under the key `config.secretRef` names, which
    // `apiTriggerVerifierOf` has already found usable: the hook is ready, and
    // no literal or withheld secret is consulted for it.
    if (verifier?.kind === 'declared') return;
    // [#20611] Withheld and stored ⇒ present: the host restores the stored
    // secret at exactly this position before the item is persisted.
    if (secretPath !== undefined && options.restoredCredentialPaths?.has(secretPath)) return;
    const secretProblem = bindsApiTrigger ? describeUnusableSecret(start, config) : undefined;
    if (!secretProblem) return;
    findings.push({
      // `error` — the never-fire family, and the strongest verdict in it: the
      // engine does not merely leave this flow unfired, it refuses to register
      // it, in a hardcoded check no installed package can reach (see the
      // Severity section at the top of this file).
      severity: 'error',
      rule: FLOW_API_TRIGGER_SECRET_MISSING,
      where: start ? `flow "${flowName}" › start node` : `flow "${flowName}"`,
      path: secretPath ?? `flows[${flowIndex}].nodes`,
      // [#22161] One verdict sentence; why the engine refuses a secretless
      // inbound hook, and where, is `os explain flow-api-trigger-secret-missing`.
      message:
        `binds the inbound api trigger (${binds.join(' and ')}) but ${secretProblem}, so the engine ` +
        `refuses to register the flow`,
      // [#22161] One remedy line; the signature format and the 300-second
      // window are `os explain flow-api-trigger-secret-missing`.
      hint:
        `Name the secret in the start node's config.secretRef (the deployment fills it) and sign each post, or ` +
        `make a flow that never receives posts type: 'autolaunched'`,
    });
  });
  return findings;
}

/**
 * The 1h finding for an `api`-bound start node whose `config.signature` the
 * spec's reader answers `unusable` ({@link FLOW_API_TRIGGER_SIGNATURE_UNUSABLE}).
 * Located at the first refusal the spec's own judge raises for that node; a
 * node the judge raises nothing for is unusable because its
 * `config.secretRef` is, and is located there. The verdict names the key, not
 * the refusal's prose: the flow parse already prints that in full, and a
 * verdict here stays one line (#22161).
 */
function signatureUnusableFinding(
  flow: AnyRec,
  flowIndex: number,
  flowName: string,
  start: { node: AnyRec; index: number },
  binds: readonly string[],
): FlowTriggerReadinessFinding {
  const nodePrefix = ['nodes', start.index, 'config'];
  const own = apiTriggerSignatureRefusals(flow).find((r) => nodePrefix.every((seg, i) => r.path[i] === seg));
  const keyPath = own
    ? own.path.slice(2).reduce<string>((acc, seg) => (typeof seg === 'number' ? `${acc}[${seg}]` : `${acc}.${seg}`), '').slice(1)
    : `config.${API_TRIGGER_SECRET_REF_KEY}`;
  return {
    // `error` — the never-fire family: the engine's flow parse refuses the
    // flow at registration, and the trigger admits no post to such a hook.
    severity: 'error',
    rule: FLOW_API_TRIGGER_SIGNATURE_UNUSABLE,
    where: `flow "${flowName}" › start node`,
    path: `flows[${flowIndex}].nodes[${start.index}].${keyPath}`,
    // [#22161] One verdict sentence; what a declared scheme is, and why a
    // broken one admits nothing, is `os explain flow-api-trigger-signature-unusable`.
    message:
      `binds the inbound api trigger (${binds.join(' and ')}) and declares config.signature, refused at ` +
      `${keyPath}, so the engine refuses the flow and its hook admits no post`,
    hint:
      `Fix config.signature (its key named by config.secretRef only), or remove it to verify ` +
      `x-objectstack-signature`,
  };
}

/**
 * #35143 — a `subflow` or `map` node whose `config.flowName` names no flow
 * of this stack (nor of a package it carries in `packages[]`). The node asks
 * the engine to run that flow by name, and the engine finds none, so the step
 * fails every run (`subflow 'X' failed`).
 *
 * Its OWN exported rule, with one verdict per door, decided by #5762's
 * question (is what this rule reads enough to know?):
 *
 *  - On the CLI the stack is one app. A flow another installed package ships
 *    is a legitimate target the stack cannot see, so the finding is a
 *    `warning`, as `flow-trigger-unknown-object`'s is without a stated closure.
 *  - At the runtime publish gate the snapshot's `flows` holds only the written
 *    item, so that snapshot alone cannot judge a call. The host states the
 *    names of every flow the deployment holds instead
 *    (`deploymentFlowNames`: every installed package's flows, a disabled
 *    package's included, the stored rows in every state, drafts included,
 *    this publish batch's or package install's own flows, and every flow the
 *    automation engine holds). A name in none of those is a
 *    flow the engine cannot find, so every run of the step fails: `error`.
 *    The set is the whole deployment, never narrowed to the written package's
 *    closure, so a call this rule lets through may still be one the engine's
 *    package-scoped name resolution refuses (ADR-0150 D3); this rule does not
 *    judge that. A draft counts as held, so two new flows that call each
 *    other can be published one at a time.
 *  - At the runtime gate with no stated names, or an empty set, it judges
 *    nothing: no deployment state was handed over, and the written flow
 *    alone is no universe (the #24668 reading of an empty set with no
 *    closure).
 */
export const FLOW_SUBFLOW_UNKNOWN = 'flow-subflow-unknown';

export interface FlowSubflowTargetOptions {
  /**
   * The names of every flow the deployment holds, as the runtime publish
   * gate's host states them (`AuthoringRuleContext.deploymentFlowNames`).
   * Present and non-empty, a call that names none of them, nor a flow of
   * this stack, is an `error`. Absent, the CLI's `warning` verdict applies.
   */
  readonly deploymentFlowNames?: ReadonlySet<string>;
}

export function validateFlowSubflowTargets(
  stack: AnyRec,
  options: FlowSubflowTargetOptions = {},
): FlowTriggerReadinessFinding[] {
  const findings: FlowTriggerReadinessFinding[] = [];
  const flows = recordsOf(stack.flows);
  if (flows.length === 0) return findings;
  const deployment = options.deploymentFlowNames !== undefined && options.deploymentFlowNames.size > 0
    ? options.deploymentFlowNames
    : undefined;
  const known = new Set<string>(deployment);
  for (const flow of flows) {
    const name = nonEmptyString(flow.name);
    if (name) known.add(name);
  }
  for (const entry of packagesOf(stack)) {
    for (const flow of recordsOf(entry.flows)) {
      const name = nonEmptyString(flow.name);
      if (name) known.add(name);
    }
  }
  flows.forEach((flow, flowIndex) => {
    const flowName = nonEmptyString(flow.name) ?? `#${flowIndex}`;
    for (const { node, path, regionTrail } of walkFlowNodes(flow, `flows[${flowIndex}]`)) {
      if (node.type !== 'subflow' && node.type !== 'map') continue;
      const config = node.config && typeof node.config === 'object' ? (node.config as AnyRec) : {};
      const called = nonEmptyString(config.flowName)?.trim();
      if (!called || known.has(called)) continue;
      const nodeId = nonEmptyString(node.id) ?? String(node.type);
      const nodeWhere = regionTrail ? `${regionTrail} › node "${nodeId}"` : `node "${nodeId}"`;
      if (deployment) {
        findings.push({
          severity: 'error',
          rule: FLOW_SUBFLOW_UNKNOWN,
          where: `flow "${flowName}" › ${nodeWhere}`,
          path: `${path}.config.flowName`,
          message:
            `${String(node.type)} node '${nodeId}' calls flow '${called}', but no flow of this deployment (an ` +
            `installed package's, a stored flow or a draft) has that name, so the engine finds none and the ` +
            `step fails on every run` +
            suggestName(called, known),
          hint:
            `Set config.flowName to the exact name of a flow this deployment holds, or save the called flow ` +
            `first (a draft is enough) and publish this one after it`,
        });
        continue;
      }
      findings.push({
        severity: 'warning',
        rule: FLOW_SUBFLOW_UNKNOWN,
        where: `flow "${flowName}" › ${nodeWhere}`,
        path: `${path}.config.flowName`,
        message:
          `${String(node.type)} node '${nodeId}' calls flow '${called}', which this stack does not define; if ` +
          `the name is wrong, the step fails on every run` +
          suggestName(called, known),
        hint:
          `Set config.flowName to the exact name of a flow this app defines, or ignore this if another ` +
          `installed package ships '${called}'`,
      });
    }
  });
  return findings;
}
