// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Build-time guardrail: a flow `update_record` node that writes a field the
// target object declares `readonly: true`, under a non-system run identity, is
// a SILENT NO-OP. The objectql engine strips static-`readonly` fields from a
// non-system UPDATE payload (#2948), so the intended write never lands — yet
// the step still reports `success`. #3407/#3413 made that strip observable at
// RUN time (a step warning + `droppedFields`); this rule shifts the discovery
// LEFT to `os validate` / `os build`, so an author finds the mismatch at design
// time instead of by reading server WARN logs days later (#3425).
//
// Scope — deliberately narrow to keep it false-positive-free:
//
//   • `update_record` AND `create_record` — the two nodes whose `fields` map
//     is a caller-supplied write payload. The create verb used to be excluded
//     because INSERT was engine-exempt from the author-declared static-
//     `readonly` strip (#3043/#3413: "a `create_record` may legitimately seed
//     readonly columns", with an ingress copy in metadata-protocol that the
//     flow engine bypassed by calling the data engine directly). The maintainer
//     ruling of 2026-09-03 (option C, #14147) SUPERSEDED that row: `engine.insert`
//     runs the SAME `stripReadonlyFields` the update path runs, under the same
//     `isSystem` gate, and a `create_record` node without `runAs:'system'` is
//     exactly such a caller — the row lands WITHOUT the column and the step
//     still reports `success` (measured end to end in service-automation's
//     `create-record-readonly-drop.test.ts`). So the STATIC branch below judges
//     both verbs alike (#15394 closed the scan gap #14147 left open).
//
//     ⚠️ The CONDITIONAL branch stays `update_record`-only, on purpose: a
//     `readonlyWhen` predicate is evaluated against the record being written
//     over, which a create does not have, and `engine.ts` says so at the strip
//     ("INSERT stays exempt" — `stripReadonlyWhenFields` is update-path-only).
//     A `readonlyWhen` finding on a `create_record` would state something false
//     about a write that lands, so none is ever produced.
//
//   • `runAs:'system'` exempts the STATIC branch ONLY - it is not a flow-level
//     skip. An elevated run bypasses the static `readonly` strip, so a system
//     flow legitimately MAINTAINS readonly fields ("users can't edit this, but
//     automation does"). That is the intended channel, so it is never flagged.
//
//     ⚠️ The exemption stops there. `stripReadonlyWhenFields` runs with no
//     `isSystem` guard at all (engine.ts, the #9107 note: "`isSystem` is still
//     NOT an exemption here, unlike the static strip below"), pinned as "LOCK 2
//     - isSystem does NOT exempt a caller-supplied value" in
//     `engine-readonly-when-derived-writes.test.ts` and from the other side in
//     `engine-readonly-strict-writes.test.ts` ("covers readonlyWhen too - the
//     arm a trusted (isSystem) caller can still hit"). So a `runAs:'system'`
//     flow writing a `readonlyWhen` field IS still stripped on a locked record,
//     and the conditional branch inspects an elevated flow exactly like any
//     other, at its usual `warning` severity. Narrowing this exemption to the
//     branch it belongs to (#14201) is what stops the rule from going silent on
//     the one flow class its own hint tells the author elevation cannot save -
//     the same split the action sibling was born with
//     (`validate-readonly-action-writes.ts`: an action body is system-elevated
//     BY DESIGN, so it carries the conditional half and only that half).
//
//   • Static `readonly:true` + a LITERAL field name is a 100%-certain no-op →
//     ERROR (gates the build). `readonlyWhen` is per-record-state — it strips
//     only on records whose predicate is TRUE at run time, so it MAY silently
//     not land → WARNING (advisory). A templated object name or a non-literal
//     `fields` map is not statically knowable → skipped, no guess.
//
//   • A roll-up `summary` field WITHOUT `readonly: true` is read-only on both
//     verbs all the same: the engine reads every roll-up as `readonly: true` in
//     the create and the update strip (`withSummaryRollUpsReadonly`, objectql's
//     `engine-top-level.ts`), so a non-system write of one is dropped exactly as
//     a declared one is. Reported under its own id, `flow-update-summary-field`,
//     as a WARNING by the area ruling on the card (claim amendment 7035408057,
//     option B): a flow that writes a roll-up passed `os build` before the
//     engine lock landed, and ERROR would refuse that build, a narrowing the
//     ruling did not take. The branch is THIS rule's (`summaryFieldIndex`): the
//     shared `buildReadonlyIndex` does not read it.
//     A roll-up that also declares `readonly: true` is the static branch's,
//     at ERROR, as before, on a run that is not elevated.
//
//     ⚠️ `runAs:'system'` exempts a CREATE only. On an update the engine takes
//     a roll-up from application code whatever it runs as (ruling record
//     8225076449, objectql's `app-code-roll-up.ts`), so an elevated
//     `update_record` is reported too, a roll-up that declares `readonly: true`
//     included: elevation lifts that flag's strip and not this one. A create on
//     an insert-strip-exempt object is not judged. The hook and action rules
//     report the same update under ids of their own, off {@link summaryFieldIndex}.
//
// A pure `(stack) => Finding[]` rule (ADR-0019): no I/O, no runtime. Shared by
// the CLI and any other consumer (AI authoring), so hand-authored and generated
// flows are held to the same bar.

import { walkFlowNodes, flowNodeLabel } from './flow-walk.js';
import { objectsAsServed, objectsWithoutTiedFields, recordsOf } from './object-graph.js';
import type { UserTextParams } from './finding-user-text.js';

export type ReadonlyFlowWriteSeverity = 'error' | 'warning';

export interface ReadonlyFlowWriteFinding {
  severity: ReadonlyFlowWriteSeverity;
  rule: string;
  /** Human-readable location, e.g. `flow "approve_deal" › node "Mark approved"`. */
  where: string;
  /** Config path, e.g. `flows[0].nodes[3].config.fields.approval_status`. */
  path: string;
  message: string;
  hint: string;
  /**
   * The names this finding's user sentence interpolates, on the advisory push
   * sites only (`validate-readonly-flow-writes.user-text.ts` sibling catalog); see `AuthoringFinding.userTextParams`.
   */
  userTextParams?: UserTextParams;
}

// Rule ids (registry entries). One id per SHAPE, not per verb: since #15394
// `flow-update-readonly-field` covers the static shape on `create_record` too,
// because the finding is the same fact (a caller-supplied write to a declared-
// readonly field the engine strips) and the same strip — the message names the
// verb it was judged on, and a second id would only split one finding's
// suppression, docs and counts in two.
export const FLOW_UPDATE_READONLY_FIELD = 'flow-update-readonly-field';
export const FLOW_UPDATE_READONLY_WHEN_FIELD = 'flow-update-readonly-when-field';
/**
 * An `update_record` write to a roll-up `summary` field, whatever the flow runs
 * as, and a non-system `create_record` one (the header's last bullet). One id
 * for both verbs, as the static id is.
 */
export const FLOW_UPDATE_SUMMARY_FIELD = 'flow-update-summary-field';

/**
 * [#22161] The clauses the three readonly write rules' one-line verdicts share
 * — this file's, `validate-readonly-hook-writes.ts` and
 * `validate-readonly-action-writes.ts` — written once so the three families
 * cannot drift apart: where a `readonlyWhen` lock strips a write, and what a
 * stripped INSERT leaves behind. The reasoning each verdict no longer carries
 * (which strip runs where, what a system context waives and what it does not)
 * is the ids' `os explain` text, whose shared paragraphs are likewise written
 * once in `rule-explanations.ts`.
 */
export const READONLY_WHEN_STRIP_SCOPE = 'where its predicate is TRUE';
export const READONLY_INSERT_STRIP_OUTCOME = 'so the row is created WITHOUT this column';

/**
 * [#32666] The flow type whose static-branch remedy states a limit.
 * `runAs:'system'` is the channel through which automation maintains a readonly
 * field, but the start-admission rule that every door starting a flow by name
 * asks (`flowStartRefusal`, `packages/runtime/src/flow-start-admission.ts`)
 * refuses a non-system caller a `runAs:'system'` flow whose type runs on its
 * own trigger (`autolaunched`, `record_change`, `schedule`) with 403
 * `PERMISSION_DENIED`. Of the three, `autolaunched` is the one a record action
 * button (`type: 'flow'`) names, so its remedy says which elevated flow a
 * button or action CAN start: a `screen` or `api` flow, the two entry types the
 * admission leaves to the flow's own `requiredPermissions`, or an elevated flow
 * a user-run flow's `subflow` node calls (the child's `runAs` decides its
 * writes: `crud-runas.test.ts` in service-automation). A `record_change` or
 * `schedule` flow starts on its own trigger, where elevation is admitted, so
 * its remedy is unchanged.
 *
 * ⛔ Not a copy of the admission's type set: this judges one type and names the
 * two the admission admits, of the five `FlowSchema.type` declares.
 */
const BUTTON_STARTED_FLOW_TYPE = 'autolaunched';
/** The elevated flows a button or action can start for a user (#32666). */
const ELEVATED_BUTTON_ENTRY = "a 'screen' or 'api' flow";

/**
 * [#47162] The one remedy for a roll-up an update writes: elevation is none.
 * Shared by the flow, hook and action rules; `drop` is how each names the write
 * to take the field out of.
 */
export function rollUpWriteRemedy(field: string, drop: string): string {
  return (
    `Remove '${field}' from ${drop}; for another number, declare a field of its own with an expression that ` +
    `reads the roll-up`
  );
}

/** The node type whose payload the STATIC branch alone judges (#15394). */
const CREATE_NODE_TYPE = 'create_record';
/** The node type both branches judge. */
const UPDATE_NODE_TYPE = 'update_record';
/**
 * Flow nodes whose `config.fields` is a caller-supplied write payload the engine
 * runs `stripReadonlyFields` over. Declared as data so a third CRUD verb cannot
 * land silently in a branch never written for it.
 */
export const READONLY_FLOW_WRITE_NODE_TYPES: readonly string[] = [UPDATE_NODE_TYPE, CREATE_NODE_TYPE];
const WRITE_NODE_TYPES: ReadonlySet<string> = new Set(READONLY_FLOW_WRITE_NODE_TYPES);

type AnyRec = Record<string, unknown>;

export interface FieldReadonlyMeta {
  /** Static `readonly: true`. */
  readonly: boolean;
  /** A non-empty `readonlyWhen` predicate is declared. */
  readonlyWhen: boolean;
}

/**
 * object name → (field name → readonly metadata). Handles both `fields` shapes
 * (array of `{name, readonly, readonlyWhen}` and name-keyed map). A field with
 * neither flag is recorded as `{false, false}` so callers can distinguish a
 * "known-writable field" from an "unknown field" (absent from the map).
 *
 * Exported for `validate-readonly-hook-writes.ts` (commit 36d287803), which asks the
 * IDENTICAL question one surface over — "is this declared field writable
 * through this channel?" — about a hook body's `ctx.api` update instead of a
 * flow node's `config.fields`. Shared rather than copied for the reason #4330
 * collapsed five hand-copied lists: two readings of `readonly`/`readonlyWhen`
 * that drift produce two rules that disagree about the same field, and the
 * disagreement is silent. `IMPLICIT_FIELDS` in `validate-hook-body-writes.ts`
 * is shared across its three surfaces on exactly this reasoning.
 */
export function buildReadonlyIndex(objects: AnyRec[]): Map<string, Map<string, FieldReadonlyMeta>> {
  const idx = new Map<string, Map<string, FieldReadonlyMeta>>();
  for (const obj of objects) {
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    if (!name) continue;
    const fieldMap = new Map<string, FieldReadonlyMeta>();
    const collect = (fieldName: string, def: AnyRec): void => {
      const rw = def?.readonlyWhen;
      const readonlyWhen = rw != null && !(typeof rw === 'string' && rw.trim() === '');
      fieldMap.set(fieldName, { readonly: def?.readonly === true, readonlyWhen });
    };
    const fields = obj.fields;
    if (Array.isArray(fields)) {
      for (const f of fields as AnyRec[]) {
        const fn = (f as AnyRec)?.name;
        if (typeof fn === 'string') collect(fn, f as AnyRec);
      }
    } else if (fields && typeof fields === 'object') {
      for (const [fn, def] of Object.entries(fields as AnyRec)) collect(fn, def as AnyRec);
    }
    idx.set(name, fieldMap);
  }
  return idx;
}

/**
 * [#30471] {@link buildReadonlyIndex} over the objects as SERVED
 * (`objectsAsServed`, the package's one fold): a write to a field a sibling
 * package adds through `objectExtensions` and declares `readonly` or
 * `readonlyWhen` is judged as a declared one is. Readonly is a question about
 * the field's definition, so a field two packages tie on is left out
 * (`objectsWithoutTiedFields`) and goes unjudged. An object that declares no
 * field keeps its own empty map, extended or not: the write rules leave such an
 * object (an introspected schema) unjudged, and the readonly rules do too.
 * Shared by the flow, hook and action readonly rules.
 */
export function buildServedReadonlyIndex(stack: AnyRec): Map<string, Map<string, FieldReadonlyMeta>> {
  const idx = buildReadonlyIndex(objectsWithoutTiedFields(objectsAsServed(stack)));
  for (const [name, own] of buildReadonlyIndex(recordsOf(stack.objects))) {
    if (own.size === 0) idx.set(name, own);
  }
  return idx;
}

/**
 * The `managedBy` buckets the engine's create-side strip steps around, mirroring
 * `PLATFORM_INTERNAL_MANAGED_BUCKETS` in
 * `packages/objectql/src/validation/rule-validator.ts` (#15719). ⛔ Not derived
 * from it: this package is dependency-free by design and objectql does not
 * export the set, so the two are held equal by
 * `validate-readonly-flow-writes.test.ts` naming the same four buckets and the
 * engine's own tests pinning them against the `@objectstack/spec` enum.
 *
 * The split is the enum's own (`object.zod.ts`, "Enforcement happens in three
 * places", item 3): these four fail closed on a user-context generic write —
 * `better-auth` via ADR-0092, `engine-owned` / `append-only` / `synced` via
 * ADR-0103 (`synced` since ADR-0153 D4) —
 * while `platform` / `config` / `system-data` are writable by default and carry
 * no such guard.
 */
const PLATFORM_INTERNAL_MANAGED_BUCKETS: ReadonlySet<string> = new Set([
  'engine-owned',
  'append-only',
  'synced',
  'better-auth',
]);

/**
 * Objects the engine's CREATE-side static strip does not judge at all — the
 * two object-level exclusions of `staticReadonlyInsertSubject`
 * (packages/objectql/src/validation/rule-validator.ts): a platform-internal
 * object (a {@link PLATFORM_INTERNAL_MANAGED_BUCKETS} bucket, or the reserved
 * `sys_` namespace) carries its own field-write governance (ADR-0086, a 403
 * guard) that a silent strip must not pre-empt, so `engine.insert` runs no
 * readonly strip on it. A create finding on such an object would describe a
 * strip that never happens.
 *
 * ⚠️ A USER-WRITABLE bucket (`platform`, `config`, `system-data`) is NOT exempt
 * — #15719 narrowed this from "`managedBy` set to anything" so the strip reaches
 * the buckets whose data is the user's. Leaving that narrowing out here would
 * keep suppressing create findings for a strip that now really happens, which is
 * exactly the silent disagreement this shared helper exists to prevent.
 *
 * ⚠️ Create-verb ONLY. The UPDATE path applies neither exclusion (stated at
 * that function: "That remaining asymmetry is the create side's"), so the update
 * branch of both rules keeps judging these objects. Shared with
 * `validate-readonly-hook-writes.ts` for the same reason the index above is.
 */
export function buildInsertStripExemptObjects(objects: AnyRec[]): Set<string> {
  const exempt = new Set<string>();
  for (const obj of objects) {
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    if (!name) continue;
    const internalBucket = typeof obj.managedBy === 'string'
      && PLATFORM_INTERNAL_MANAGED_BUCKETS.has(obj.managedBy);
    if (internalBucket || name.startsWith('sys_')) exempt.add(name);
  }
  return exempt;
}

/**
 * object name → the names of its roll-up `summary` fields, over the objects as
 * served (the fold {@link buildServedReadonlyIndex} reads, tied fields left
 * out). Apart from the shared readonly index, which keeps answering what the
 * author declared: the engine reads a roll-up as read-only on both verbs whether
 * or not it declares `readonly: true`. Shared by the flow, hook and action
 * rules, each of which reports that lock at an id of its own, as a warning.
 */
export function summaryFieldIndex(stack: AnyRec): Map<string, Set<string>> {
  const idx = new Map<string, Set<string>>();
  for (const obj of objectsWithoutTiedFields(objectsAsServed(stack))) {
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    if (!name) continue;
    const summaries = new Set<string>();
    for (const field of recordsOf(obj.fields)) {
      if (typeof field.name === 'string' && field.type === 'summary') summaries.add(field.name);
    }
    if (summaries.size > 0) idx.set(name, summaries);
  }
  return idx;
}

/**
 * The target object of an `update_record` / `create_record` node, when
 * statically knowable. Both node configs anchor the object on the same key
 * (`CreateRecordConfigSchema` / `UpdateRecordConfigSchema` in
 * `@objectstack/spec` automation, `objectName`) and share the same alias
 * conversion (`flow-node-crud-object-alias` covers the whole CRUD quartet). Reads
 * the canonical `objectName` and its historical `object` alias — a pre-parse
 * source may still carry the alias during the protocol-17 window, until the
 * 'flow-node-crud-object-alias' conversion (#3796) canonicalizes it at load. A
 * templated value (contains `{`) is dynamic — return undefined so the node is
 * skipped rather than guessed.
 */
function readLiteralObjectName(config: AnyRec): string | undefined {
  const raw = config.objectName ?? config.object;
  if (typeof raw !== 'string' || raw.includes('{')) return undefined;
  return raw || undefined;
}

/**
 * The name a USER sentence (`validate-readonly-flow-writes.user-text.ts`) shows
 * for a flow, an object or a field: its stored `label` when that is a
 * non-blank string, else `fallback`, the API name (a blank label or an inline
 * locale map falls back). Only `userTextParams` read it; `where`, `message` and
 * `hint` keep the API names (ruling of record on analysis 7397883558, option B).
 */
function userTextName(doc: unknown, fallback: string): string {
  const label = doc && typeof doc === 'object' ? (doc as AnyRec).label : undefined;
  return typeof label === 'string' && label.trim() !== '' ? label : fallback;
}

/** The object's and its fields' {@link userTextName}s, over the objects as served. */
interface ShownObject {
  name: string;
  fields: Map<string, string>;
}

/** object API name → its {@link ShownObject}, over the objects as served. */
function indexShownObjects(stack: AnyRec): Map<string, ShownObject> {
  const shown = new Map<string, ShownObject>();
  for (const obj of objectsAsServed(stack).objects) {
    if (typeof obj.name !== 'string' || shown.has(obj.name)) continue;
    const fields = new Map<string, string>();
    for (const field of recordsOf(obj.fields)) {
      if (typeof field.name === 'string' && !fields.has(field.name)) fields.set(field.name, userTextName(field, field.name));
    }
    shown.set(obj.name, { name: userTextName(obj, obj.name), fields });
  }
  return shown;
}

/**
 * Validate flow `update_record` / `create_record` writes against target-object
 * readonly declarations. Pure and dependency-free; safe on pre- or post-parse
 * stacks.
 */
export function validateReadonlyFlowWrites(stack: AnyRec): ReadonlyFlowWriteFinding[] {
  const findings: ReadonlyFlowWriteFinding[] = [];
  const flows = recordsOf(stack.flows);
  if (flows.length === 0) return findings;

  const objects = recordsOf(stack.objects);
  // [#30471] The readonly index reads the objects as served
  // (`buildServedReadonlyIndex`). The insert-strip exemption is object-level
  // and stays on the declared objects.
  const roIndex = buildServedReadonlyIndex(stack);
  const insertStripExempt = buildInsertStripExemptObjects(objects);
  const summaryIndex = summaryFieldIndex(stack);
  // The user sentence's object and field names, built on the first advisory.
  let shownObjects: Map<string, ShownObject> | null = null;

  flows.forEach((flow, flowIndex) => {
    // `runAs` defaults to 'user' (schema default). Only an explicit 'system'
    // run bypasses the STATIC strip, so treat anything else — including an
    // unauthored (undefined) runAs — as subject to both strips. ⛔ Not a
    // flow-level skip: the conditional strip has no `isSystem` guard, so an
    // elevated flow stays in the walk and is judged on the `readonlyWhen`
    // branch below (#14201).
    const runAs = flow.runAs === 'user' || flow.runAs === 'system' ? flow.runAs : 'user';
    const isSystemRun = runAs === 'system';
    // [#32666] A button or action starts this type, and refuses to start it
    // elevated, so the remedy names what it can start (BUTTON_STARTED_FLOW_TYPE).
    const buttonStarted = flow.type === BUTTON_STARTED_FLOW_TYPE;

    const flowName = typeof flow.name === 'string' ? flow.name : `#${flowIndex}`;
    // Every node, INCLUDING those nested in try_catch / loop / parallel regions.
    // A readonly write inside a `catch` branch is the same certain no-op as one
    // at the top level, and this rule gates on it (#4380).
    const walked = walkFlowNodes(flow, `flows[${flowIndex}]`);

    walked.forEach(({ node, path: nodePath, regionTrail }, walkIndex) => {
      const nodeType = node?.type;
      if (typeof nodeType !== 'string' || !WRITE_NODE_TYPES.has(nodeType)) return;
      // A create has no prior record, so only the STATIC branch applies to it
      // (the header's second bullet); the verb also reaches the message.
      const isCreate = nodeType === CREATE_NODE_TYPE;
      const config = (node.config ?? {}) as AnyRec;

      const objectName = readLiteralObjectName(config);
      if (!objectName) return; // templated / dynamic object — not statically knowable
      const fieldMap = roIndex.get(objectName);
      if (!fieldMap) return; // object defined by another package — cannot judge its fields
      // A platform object is outside the create-side strip entirely (see
      // `buildInsertStripExemptObjects`); the update branch is not.
      if (isCreate && insertStripExempt.has(objectName)) return;

      const summaryFields = summaryIndex.get(objectName);

      const fields = config.fields;
      // A non-literal write map (templated string, spread, array) is not
      // statically knowable — skip rather than guess.
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return;

      const nodeName = flowNodeLabel(node, walkIndex);
      const where = regionTrail
        ? `flow "${flowName}" › ${regionTrail} › node "${nodeName}"`
        : `flow "${flowName}" › node "${nodeName}"`;

      for (const fieldName of Object.keys(fields as AnyRec)) {
        const meta = fieldMap.get(fieldName);
        // Unknown field — `validate-flow-node-writes.ts` owns that question
        // (`flow-node-write-unknown-field`, also gating). This rule is about a
        // field the object DOES declare and the engine then strips; a name that
        // resolves to no column is a different failure with a different fix, so
        // the two never double-report the same key.
        if (!meta) continue;

        // The static branch is the one an elevated run really does bypass, so
        // `isSystem` gates it HERE rather than at flow level. A field declaring
        // BOTH flags therefore still falls through to the conditional branch
        // under `runAs:'system'` — which is the truth about that write: the
        // static strip is skipped, the conditional one is not.
        if (meta.readonly && !isSystemRun) {
          findings.push({
            severity: 'error',
            rule: FLOW_UPDATE_READONLY_FIELD,
            where,
            path: `${nodePath}.config.fields.${fieldName}`,
            // The create-side strip is the 2026-09-03 ruling (#14147): the same
            // `stripReadonlyFields`, now run by `engine.insert` too. The id
            // stays in this comment, out of the string an author reads and
            // cannot resolve (`check:doc-authoring`). [#22161] One verdict
            // sentence naming the verb it was judged on; that the step still
            // reports success, and what the column falls back to, is
            // `os explain flow-update-readonly-field`.
            message:
              `writes readonly field '${fieldName}' of object '${objectName}', which a runAs:'${runAs}' ` +
              (isCreate ? `INSERT silently strips, ${READONLY_INSERT_STRIP_OUTCOME}` : 'UPDATE silently strips'),
            // [#22161] One remedy line per verb. Why runAs:'system' is the
            // intended channel, and why a beforeInsert stamp survives the strip,
            // are `os explain flow-update-readonly-field`. [#32666] On an
            // autolaunched flow the line names the elevated flow a button or
            // action can start, and a create leads with the stamp, which a
            // button-started run keeps.
            // [#47162] A roll-up is taken from an elevated update too.
            hint: !isCreate && summaryFields?.has(fieldName)
              ? rollUpWriteRemedy(fieldName, `this ${nodeType} node`)
              : isCreate
              ? buttonStarted
                ? `Stamp '${fieldName}' in a beforeInsert hook on '${objectName}', or remove it from this ` +
                  `create_record node; runAs:'system' from a button needs ${ELEVATED_BUTTON_ENTRY} or a subflow node`
                : `Declare the flow runAs:'system', stamp '${fieldName}' in a beforeInsert hook on '${objectName}', ` +
                  `or remove it from this create_record node`
              : buttonStarted
                ? `Declare the flow runAs:'system' (a button starts an elevated flow only as ${ELEVATED_BUTTON_ENTRY}, ` +
                  `or through a subflow node), or remove '${fieldName}' from this update_record node`
                : `Declare the flow runAs:'system' if automation maintains '${fieldName}', or remove it from this ` +
                  `update_record node`,
          });
        } else if (summaryFields?.has(fieldName) && !(isCreate && isSystemRun)) {
          // The implicit roll-up lock (header, last bullet): a certain drop on
          // both verbs, and on an update for an elevated run too, reported as a
          // warning by the area ruling. Under a user run a roll-up declaring
          // `readonly: true` took the static branch above instead.
          findings.push({
            severity: 'warning',
            rule: FLOW_UPDATE_SUMMARY_FIELD,
            where,
            path: `${nodePath}.config.fields.${fieldName}`,
            message:
              `writes roll-up summary field '${fieldName}' of object '${objectName}', which the engine computes and ` +
              (isSystemRun ? `drops from a flow's update, runAs:'system' included` : `drops from a runAs:'${runAs}' write on create and update alike`),
            hint: rollUpWriteRemedy(fieldName, `this ${nodeType} node`),
          });
        } else if (meta.readonlyWhen && !isCreate) {
          // `!isCreate`: the conditional lock has no prior record to evaluate on
          // an insert and the engine does not run it there ("INSERT stays
          // exempt"), so a create is judged on the static branch alone — under
          // `runAs:'system'` that means a create writing BOTH kinds is clean,
          // where the same update would still draw the conditional warning.
          const shown = (shownObjects ??= indexShownObjects(stack)).get(objectName);
          findings.push({
            severity: 'warning',
            rule: FLOW_UPDATE_READONLY_WHEN_FIELD,
            where,
            path: `${nodePath}.config.fields.${fieldName}`,
            // [#22161] One verdict sentence naming the run identity it was
            // judged under; the bulk-update reach and why elevation does not
            // waive the lock are `os explain flow-update-readonly-when-field`.
            message:
              `writes readonlyWhen field '${fieldName}' of object '${objectName}', which a runAs:'${runAs}' ` +
              `UPDATE silently strips ${READONLY_WHEN_STRIP_SCOPE}`,
            // [#22161] One remedy line: the two routes, and the refusal of
            // elevation. Why a hook-derived value lands on a locked record, the
            // drop-the-field alternative and that the warning never blocks a
            // build are `os explain flow-update-readonly-when-field`.
            hint:
              `Derive '${fieldName}' in a beforeUpdate hook on '${objectName}', or target only records whose ` +
              `readonlyWhen predicate is FALSE; the lock is NOT waived by a system context`,
            // The flow, the object and the field by their labels.
            userTextParams: {
              flow: userTextName(flow, flowName),
              node: nodeName,
              field: shown?.fields.get(fieldName) ?? fieldName,
              object: shown?.name ?? objectName,
            },
          });
        }
      }
    });
  });

  return findings;
}
