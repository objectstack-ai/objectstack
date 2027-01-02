// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Build-time expression validation (ADR-0032 §Decision 1a + 1b).
 *
 * Runs at `objectstack compile`, where the whole normalized stack is in hand —
 * so flow conditions can be checked against the *resolved* object schema
 * (field existence) in addition to CEL syntax. Uses the one shared validator
 * from `@objectstack/formula`, so the verdict matches `registerFlow` and the
 * agent `validate_expression` tool exactly.
 *
 * Scope: flow predicates (start/decision `config.condition` + edge `condition`),
 * every **descriptor-declared** expression slot named by
 * `FLOW_NODE_EXPRESSION_PATHS` (#4027 — e.g. a screen field's `visibleWhen`),
 * object validation-rule / formula predicates, and UI action `visible` /
 * `disabled` predicates. Each error is located (flow/object/action +
 * node/edge/field) with a corrective message.
 *
 * Since #4763 it also carries the **null-guard** verdict: an ordering /
 * arithmetic operator applied to a nullable declared field that no `!= null`
 * test dominates is rejected here, so the `has(a) && has(b) && a < b` trap
 * (which reads as a guard and is not one) never reaches a production write.
 * See `validate-null-guards.ts` for the decision procedure and its scope.
 *
 * Since #24677 it also refuses the one declaration the #24316 hop refusal
 * presupposes: a `lookup` / `master_detail` field whose `reference` is a
 * stored-metadata-body table, located at that field's `reference`. It is not a
 * predicate, but it is judged here so that `os validate`, `os build` and the
 * object save door, which all run this rule's object passes, refuse it alike.
 *
 * ## Scope — the keys this rule reads, and the ones it deliberately does not
 *
 * This rule is registered `input: 'parsed'` (`authoring-rules.ts`), so what it
 * sees on the compile path is what `ObjectStackSchema` returned. Every key it
 * reads is one `@objectstack/spec` DECLARES. That is a contract, not a style
 * preference: the strict sub-schemas reject an undeclared key by NAME, so a
 * branch keyed on one is inert for every stack an author can ship (#4984,
 * #5009, #5017).
 *
 * | Read                                   | Declared by                       |
 * |----------------------------------------|-----------------------------------|
 * | `objects[].validations[]`              | `ObjectSchema`                    |
 * | `objects[].attachedOnRead`             | `ObjectSchema`                    |
 * | `validations[].condition` / `.when` / `.then` / `.otherwise` | the six `*ValidationSchema` variants |
 * | `objects[].fields[].reference`         | `FieldSchema`                     |
 * | `objects[].fields[].expression`        | `FieldSchema`                     |
 * | `objects[].fields[].options`           | `FieldSchema`                     |
 * | `options[].value` / `.visibleWhen`     | `SelectOptionSchema`              |
 * | `objects[].fieldGroups`               | `ObjectSchema`                    |
 * | `fieldGroups[].key` / `.visibleWhen` / `.formColumns` | `ObjectFieldGroupSchema` |
 * | `formColumns[].name` / `.visibleWhen`  | `InlineGridColumnSchema`          |
 * | `formColumns[].readonlyWhen` / `.requiredWhen` | `InlineGridColumnSchema`  |
 * | `actions[].objectName`                 | the action schema                 |
 * | `sharingRules[].condition` / `.object` | `SharingRuleSchema`               |
 *
 * NOT read, and each for a reason that is a schema fact (all verified against
 * the live `.shape` in `validate-expressions.test.ts`):
 *
 * - `objects[].validationRules` — `ObjectSchema` declares `validations` and is
 *   strict; the alias is refused with "Did you mean `validationRules` →
 *   `validations`?".
 * - `validations[].expression` / `.predicate` / `.formula` / `.rule` — the four
 *   names `validation.zod.ts` lists in `aliases: { … : 'condition' }`, i.e. the
 *   ones it rejects by name. This one was the worst of the family: the chain
 *   read them BEFORE `condition`, so for a rule carrying both spellings the
 *   canonical predicate was short-circuited away and the rejected alias
 *   validated in its place. Producer and consumer gave two different accounts
 *   of the same metadata (#5017).
 * - `sharingRules[].criteria` / `.predicate` — `criteria` is the runtime's own
 *   spelling of the COMPILED predicate (`criteria_json`), mapped back to the
 *   authored `condition` in the schema's rejection (#3896); `predicate` is
 *   refused outright. #4984 removed the same pair from the org-axis rule.
 * - `objects[].fields[].referenceTo` — `field.zod.ts:331` maps it (with
 *   `relatedTo` / `target` / `targetObject` / `lookupObject`) to `reference`.
 * - `actions[].object` — the action schema's own rejection says "Did you mean
 *   `object` → `objectName`?".
 * - `objects[].fields[].formula` / `.calculation` / `.compute` — the three names
 *   `field.zod.ts:333` aliases back to `expression`. The field-formula pass read
 *   `formula` until #5026, so it had never run against a stack that parses;
 *   converging it onto `expression` ACTIVATED the check rather than deleting a
 *   dead branch, which is why it moved on its own PR with a real-metadata sweep
 *   attached rather than riding along with #5017's five removals.
 *
 * Alias tolerance belongs at the schema's refusal, not in a consumer (Prime
 * Directive #12) — in a consumer it also converts a loud, named rejection into
 * a silently-inert (or, above, silently-WRONG) gate.
 *
 * Every read in this file is now a key the spec declares; the meta-guard in
 * `validate-expressions.test.ts` pins that with no tracked exceptions left.
 */

import {
  validateExpression,
  collectCelRootIdentifiers,
  parseCelToAst,
  SCOPE_ROOTS,
  analyzeRelationshipTraversals,
  buildScope,
  declaresOptionsOnceServed,
  findHopListEquality,
  computedCalendarCodeMessage,
} from '@objectstack/formula';
import type { ExprFaultOutcome, RelationshipTraversalAnalysis } from '@objectstack/formula';
import {
  collectFlowGraphs,
  flowNodeConfigRefusals,
  predicateSlotRefusal,
  resolveFlowNodeExpressions,
  flowNodeValueTemplateRefusals,
  flowNodeTextSlotSources,
  flowTextSlotSources,
  textSlotTemplateRefusal,
  structuralConditionRefusal,
  closedScopeTemplateRefusal,
  templateSlotSource,
  resolveFlowTriggerKind,
} from '@objectstack/spec/automation';
// [#24798] A bulk action's `confirmText` is a `template` slot over the closed
// scope the spec declares for it — judged below by the same template judge.
import { bulkConfirmTemplateRoots } from '@objectstack/spec/ui';
// [#24814] An action's copy — `confirmText`, `successMessage`, `errorMessage` —
// is a `template` slot too, judged in its own module by the same judge.
import { actionCopyTemplateIssues } from './validate-action-copy-templates.js';
import { actionRefusalTemplateIssues, hookRefusalTemplateIssues } from './validate-hook-refusal-templates.js';
import { refusalTranslationTemplateIssues } from './validate-refusal-translation-templates.js';
import { hookHasReadEvent, hookReadEventConditionIssues, hookRunsOnReadEventsOnly, readEventBareReferenceMessage, readEventRecordSchema } from './validate-hook-read-event-reads.js';
import { buildHookConditionReferenceIndex, HOOK_WILDCARD_TARGET, hookConditionTraversalIssues } from './validate-hook-condition-traversals.js';
import { hookConditionScopeIssues } from './validate-hook-condition-scope.js';
import { validationRuleInsertPreviousMessage } from './validate-validation-rule-insert-reads.js';
import {
  ruleMessages,
  ruleMessageTemplateIssues,
  ruleMessageTranslationIssues,
  VALIDATION_MESSAGE_SLOT,
} from './validate-rule-message-templates.js';
import { unknownAddressParts, unwrappedAddressPart } from './address-part-reads.js';
import { gridColumnCellWhenIssue, gridColumnVisibleWhenIssue, type GridColumnHeader } from './grid-column-condition-reads.js';
import { actionParamConditionIssues } from './action-param-conditions.js';
import { workingDayElsewhereMessage, workingDayValueSiteIssues } from './validate-working-day-sites.js';
// [#15137] The `value`-role half. Same two published primitives the engine
// composes at `registerFlow` (`FlowEvaluation.valueEnvelopeRefusals`), in the
// same order: the SHAPE rule lives in the spec's `FlowValueSlotSchema` (the
// slot-neutral name since #19938 — it refuses a non-`cel` dialect and the
// source-less `{ dialect: 'cel' }` that `validateExpression` reads as "not
// authored"), the CEL rule in `validateExpression('value', …)`. Neither
// refusal string is spelled here.
import { FlowValueSlotSchema, VALUE_ENVELOPE_REFUSAL } from '@objectstack/spec/automation';
import type { FlowNodeParsed, FlowEdgeParsed, FlowTriggerKind } from '@objectstack/spec/automation';
// [#17495] The blank-source half of the structural-condition refusal, imported
// rather than restated: this is the EDGE door's own rule
// (`FlowEdgeSchema.condition` composes it since #15807) and the very schema
// `AutomationEngine.registerFlow` asks since #17322, so the author-time answer
// and the registration answer are one rule with one sentence. ⛔ Never a second
// hand-written notion of "blank" here — that drift is what #15662 built the
// shared refusal to prevent.
import { EvaluatedExpressionInputSchema, EVALUATED_EXPRESSION_SOURCE_REQUIRED } from '@objectstack/spec/shared';
import {
  injectedSystemColumnDefs,
  isInjectedColumnDefinition,
  isMultiValueField,
  platformProvisionsStorage,
  referenceCarrierOf,
  referenceTargetOf,
  REFERENCE_VALUE_TYPES,
} from '@objectstack/spec/data';
import {
  isStoredMetadataBodyObject,
  OWN_READ_NAME_OBJECTS,
  STORED_METADATA_BODY_PRESCRIPTION,
  PUBLIC_AUTH_FEATURE_NAMES,
  featureGatePredicate,
} from '@objectstack/spec/kernel';
// [#22394] The acting user's declared members — the contract half of the option
// verdict's member allowlist for `current_user` and its ADR-0068 aliases. Read
// off the schema at first use, never restated here.
import { EvalUserSchema } from '@objectstack/spec/identity';

import { collectFlowVariableNames, collectScreenFieldNames, createRecordItemNames, shadowedFieldReads, shadowedFieldMessage } from './flow-variable-scope.js';
import {
  flowCelEntrances,
  flowCelRootScope,
  flowCelRootScopeWith,
  perWriteSnapshotEntrance,
  unboundFlowCelRoots,
  unboundFlowCelRootMessage,
} from './flow-cel-root-scope.js';
import type { FlowCelEntrance } from './flow-cel-root-scope.js';
import { injectedColumnDefsFor, injectedColumnsFor, unprovisionedInjectedColumnsFor } from './system-fields.js';
import { findUnguardedNullableOperands, nullGuardMessage, provenNonNullKeys } from './validate-null-guards.js';
import { enclosingGuardKeys, enclosingOptionalTests, findUnguardedNullableHops, nullableHopMessage, nullableReferenceReader } from './validate-null-guards.js';
import type { EnclosingWhen } from './validate-null-guards.js';
import type { NullGuardFinding, NullGuardOptions, NullGuardOutcome } from './validate-null-guards.js';
import { stripInjectedSystemColumns } from '@objectstack/metadata-core';
import { objectExtensionsByTarget, objectsAsServed, objectsWithoutTiedFields, recordsOf } from './object-graph.js';
import type { StoredObjectExtension } from './object-graph.js';
import { storedExpressionInputIssues } from './stored-expression-inputs.js';
import { extensionFormulaLoci, formulaCycleIssues } from './formula-cycle-issues.js';
import { requiredVisibleWhenFormulaIssue } from './required-visible-when-formula-issue.js';
import type { UserTextParams } from './finding-user-text.js';

/**
 * Rule id for a CEL expression that does not parse, or names a field the bound
 * object does not declare. It predates the shared registry, so it had no id of its own; it gets
 * one here so `os lint --json` and the docs can name it like any other.
 */
export const EXPRESSION_INVALID = 'expression-invalid';

/** A field finding's `where` on its own object: the field, and the slot when the finding is on one. */
const FIELD_SLOT_WHERE = /^object '[^']*' · field '([^']+)' (?:(expression|visibleWhen|requiredWhen|readonlyWhen)$)?/;

/**
 * Give each finding from `first` on that sits on a declared field its key path,
 * so the publish gate's refusal can be placed on the field. The field is spelled
 * by NAME in both authored shapes: the gate compares a write's findings with the
 * stored object's by path, and an index moves when a field above it is removed.
 */
function locateOnFields(issues: ExprIssue[], first: number, objectIndex: number, declared: ReadonlySet<string>): void {
  for (let k = first; k < issues.length; k++) {
    const slot = FIELD_SLOT_WHERE.exec(issues[k]!.where);
    if (!slot || issues[k]!.path !== undefined || !declared.has(slot[1]!)) continue;
    issues[k] = { ...issues[k]!, path: `objects[${objectIndex}].fields.${slot[1]}${slot[2] ? `.${slot[2]}` : ''}` };
  }
}

export interface ExprIssue {
  where: string;
  message: string;
  source: string;
  /**
   * `error` fails the build (e.g. a bare ref in a record-scoped formula). `warning`
   * is advisory and never fails it (e.g. a possible field typo in a flattened flow
   * condition, which might be a flow variable). Absent ⇒ treat as `error`.
   */
  severity?: 'error' | 'warning';
  /**
   * [#26858] The judged slot's key path in the stack, in the spelling the other
   * rules' findings carry (`flows[0].edges[1].condition`), beside the human
   * `where`. Set only where the slot has one: a top-level flow edge's
   * `condition`, (#27828) a top-level flow node's judged config value
   * (`flows[0].nodes[1].config.fields.status`, a sibling block's
   * `flows[0].nodes[2].connectorConfig.input.customerId`), and (#27643) an
   * object validation rule's `condition` / `when`
   * (`objects[0].validations[1].condition`), a nested branch's included
   * (`objects[0].validations[1].then.condition`). Absent, the finding is
   * located by `where` alone.
   */
  path?: string;
  /**
   * The rule id the finding is reported under, when it is not the pass's
   * own `expression-invalid`. Two places set it: the stored-expression input
   * member (`stored-expression-inputs.ts`), whose two findings each carry an
   * id of their own so `os explain` can name them; and [#46630]
   * `judgeAuthoredSiteExpression` (`authored-site-expression.ts`), on every
   * finding of the save's rules it runs beside this walk. Absent, the finding
   * is `expression-invalid`.
   */
  rule?: string;
  /**
   * The names the finding's user-facing sentence interpolates
   * (`validate-expressions.user-text.ts`), set on the refusals that have one.
   */
  userTextParams?: UserTextParams;
}

type AnyRec = Record<string, unknown>;

/** Each object's label by its API name, for the objects that carry one. */
function labelsByName(objects: AnyRec[]): Map<string, string> {
  const labels = new Map<string, string>();
  for (const obj of objects) {
    if (typeof obj.name === 'string' && typeof obj.label === 'string' && obj.label.trim()) labels.set(obj.name, obj.label);
  }
  return labels;
}

/**
 * object name → set of its field names, for schema-aware field checks.
 *
 * Authored fields UNION the system columns the platform injects on that object
 * (#5378). Both halves are needed because the runtime resolves both: a predicate
 * saying `has(record.owner_id)` on an object that never declares `owner_id`
 * evaluates fine, because the registry provisioned the column — so rejecting it
 * here was the platform's own linter denying the platform's own contract, and it
 * pushed apps into re-declaring system columns purely to satisfy this pass
 * (hotcrm#548 declared `owner_id` on all 12 business objects for that reason).
 *
 * The injected half is CONDITIONAL, per object, via the spec derivation the
 * registry itself consumes — not a blanket allowance of every system name. That
 * distinction is the whole value: on `ownership: 'none'` the platform injects no
 * `owner_id`, so `record.owner_id` there stays the error it should be. A blanket
 * union would have traded a false positive for a false negative and called it
 * fixed.
 *
 * [#30471] Built over the objects as served ({@link objectsAsServed}), so the
 * authored half includes every field an `objectExtensions` entry adds.
 */
function buildFieldIndex(objects: AnyRec[]): Map<string, string[]> {
  const idx = new Map<string, string[]>();
  for (const obj of objects) {
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    if (!name) continue;
    const fields = obj.fields;
    let names: string[] = [];
    // The LIST shape is read through `recordsOf` (#15742). `Array.isArray`
    // proves the list, never its members: an empty item in a YAML `fields:`
    // list deserialises to `null`, and the cast this replaced dereferenced it
    // before the `.filter` two calls later could drop it. The two sibling
    // readers below already guard (`buildFieldTypeIndex` reads `(f)?.name`,
    // `fieldEntries` filters before mapping) and both drop such a member in
    // SILENCE — it carries no author-written name, so there is nothing to
    // report about it — which is what `recordsOf` does for the array shape too.
    // The MAP shape keeps `Object.keys`: there the author's KEY is the field
    // name, which is exactly what this "did you mean?" index needs.
    if (Array.isArray(fields)) names = recordsOf(fields).map(f => f.name).filter((n): n is string => typeof n === 'string');
    else if (fields && typeof fields === 'object') names = Object.keys(fields as AnyRec);
    // Injected columns come second, de-duplicated by insertion order: a DECLARED
    // `owner_id` is the author's field (the registry lets it win), so the
    // authored spelling keeps its position in the "did you mean?" candidates.
    // A declared read attachment is NOT here: it is not a column, so a stored
    // row never carries it, and this index is what every stored-row site
    // reads. The sites that bind a served row add the blocks themselves — see
    // {@link SERVED_ROW_SITES} and {@link withAttachedBlocks}.
    idx.set(name, [...new Set([...names, ...injectedColumnsFor(obj)])]);
  }
  return idx;
}

/**
 * [#22211 ruling A] The object's declared read-attachment blocks —
 * `ObjectSchema.attachedOnRead`, block name → (leaf key → value type) — as
 * block name → its leaf keys, in declaration order. Empty for an object that
 * declares none, which is every object that does not write the key: such an
 * object hands the shared validator no `attachedOnRead` and keeps exactly the
 * verdicts it had.
 *
 * Own keys only, read off the parsed value; the spec's strict record has
 * already refused a malformed block or leaf at parse.
 */
function attachedOnReadOf(obj: AnyRec): Record<string, string[]> {
  const declared = obj.attachedOnRead;
  const out: Record<string, string[]> = {};
  if (!declared || typeof declared !== 'object' || Array.isArray(declared)) return out;
  for (const [block, leaves] of Object.entries(declared as AnyRec)) {
    if (!leaves || typeof leaves !== 'object' || Array.isArray(leaves)) continue;
    out[block] = Object.keys(leaves as AnyRec);
  }
  return out;
}

/**
 * object name → its declared read attachments (block name → leaf keys), for
 * the served-row sites ({@link SERVED_ROW_SITES}): there each block name joins
 * the field-existence set, and the shared validator judges the second segment
 * of `record.<block>.<leaf>` against the block's leaves
 * (`ExprSchemaHint.attachedOnRead`). Only objects that declare at least one
 * block get an entry, so `index.get(name)` is `undefined` — the hint absent —
 * for every other object.
 */
function buildAttachedOnReadIndex(objects: AnyRec[]): Map<string, Record<string, string[]>> {
  const idx = new Map<string, Record<string, string[]>>();
  for (const obj of objects) {
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    if (!name) continue;
    const blocks = attachedOnReadOf(obj);
    if (Object.keys(blocks).length > 0) idx.set(name, blocks);
  }
  return idx;
}

/**
 * The expression sites whose `record` is a row a service SERVES — the only
 * sites where a declared read attachment resolves.
 *
 * `ObjectSchema.attachedOnRead` declares the blocks a service attaches to the
 * rows it serves, computed per caller and never stored. A block is therefore
 * on `record` only where `record` is such a served row, and this list names
 * those sites:
 *
 * - an action's `visible`, `disabled` and `pressed` predicates, and each of
 *   its notices' `visible` (#39182), which reads the scope the action's own
 *   `visible` reads. The client's
 *   action runtime evaluates them against the row the surface fetched, and a surface
 *   that reads the declaring service's own routes holds the row that service
 *   served — the console reads `sys_approval_request` through the approvals
 *   routes, whose rows carry the `viewer` block. A surface that fetched the
 *   row elsewhere has no block, which is why such a predicate guards the
 *   block with `has()`.
 *
 * Every other site binds the STORED row, and judges field existence against
 * the object's columns alone ({@link buildFieldIndex}):
 *
 * - a flow's node and edge conditions: the record-change trigger seeds
 *   `record` from the write's payload over the stored row, and a flow's
 *   subject load reads the data engine;
 * - validation rules, a field's `requiredWhen` / `readonlyWhen` and an
 *   option's `visibleWhen`: evaluated on the write, against the stored row
 *   merged with the payload (`rule-validator.ts`);
 * - field formulas: computed on the stored row;
 * - sharing-rule and hook conditions: judged against stored rows and the
 *   write's record.
 *
 * A block named at one of those sites is refused as an unknown field, because
 * at run time it is one: the expression faults on the missing key on every
 * row. A field's `visibleWhen` is not on the list either — it renders against
 * whatever row the surface holds, the stored row on an edit form — nor is a
 * field's cell formatting rule (#22228), for the same reason; no field
 * predicate reads a block.
 *
 * `check` adds the blocks only for a call site that names an entry here, so a
 * new site is fields-only until its binding is shown to be a served row and it
 * is listed.
 */
const SERVED_ROW_SITES = ['action visible', 'action disabled', 'action pressed', 'action notice visible'] as const;
type ServedRowSite = (typeof SERVED_ROW_SITES)[number];

/**
 * The field-existence set at a served-row site: the object's columns, then
 * each block it declares — last, so a column keeps its place in the
 * "did you mean?" candidates. `fields` unchanged when the object declares no
 * block.
 */
function withAttachedBlocks(
  fields: string[] | undefined,
  blocks: Record<string, string[]> | undefined,
): string[] | undefined {
  if (!blocks) return fields;
  return [...new Set([...(fields ?? []), ...Object.keys(blocks)])];
}

/**
 * [#8116] The roots this file's unprovisioned-anchor warning resolves against
 * the bound object — the same pair the #4763 null-guard gate resolves, for the
 * same reason: both bind the object's record shape, so a single-segment member
 * read off either names one of the object's columns.
 */
const BOUND_RECORD_ROOTS = ['record', 'previous'] as const;

/**
 * [ruling 7023700548] The codes of the date-text verdict a flow value envelope
 * gets only when typed (`ExprSchemaHint.flowValueEnvelope`): the family whose
 * refusal names {@link SHARED_STEPS_REWRITE}.
 */
const TYPED_VALUE_ENVELOPE_CODES: ReadonlySet<string> = new Set([
  'date-text-call-value-run-may-fail',
  'date-text-arithmetic-value-run-may-fail',
]);

/**
 * [ruling 7023700548] The rewrite the typed date-text refusal names, appended
 * after the verdict's own fix. The typing holds only on a flow with its own
 * record trigger or sweep, which stays refused when a parent also starts it;
 * a flow with no trigger of its own is judged untyped. The engine's
 * `registerFlow` appends the same sentence (`flow-registration-checks.ts`).
 */
const SHARED_STEPS_REWRITE =
  'This flow has its own record trigger or time-relative sweep, which hands it a row of that object on every '
  + 'run it starts, so this stands even where another flow also starts it through a `subflow` or `map` node. '
  + 'To share these steps with such a flow, move them into a child flow with no trigger of its own, which is '
  + 'judged untyped because its `record` is whatever each caller hands it, and start that child from both flows.';

/** Minimal structural view of a `parseCelToAst` node (`{ op, args }`). */
type CelNodeLike = { op?: string; args?: unknown };

function isCelNode(v: unknown): v is CelNodeLike {
  return !!v && typeof v === 'object' && typeof (v as CelNodeLike).op === 'string';
}

/**
 * [#8116] Every single-segment `record.<f>` / `previous.<f>` member read in
 * the source, as `field → operand-as-written` (first spelling wins). Empty
 * when the source does not parse — the syntax pass owns that defect, and one
 * broken predicate must produce one finding, not two.
 *
 * Deliberately NEVER a bare identifier: in a flattened flow scope a bare name
 * may be a flow variable, and a false finding here is the trust-killer
 * ADR-0072 D1 names. A `has(record.x)` guard is covered for free — `record.x`
 * is an ordinary member-read node inside the call's argument list. Nested
 * traversal (`record.owner_id.name`) contributes its FIRST segment, which is
 * the column the query engine must resolve on this object.
 */
function collectBoundRecordReads(source: string): Map<string, string> {
  const out = new Map<string, string>();
  const ast = parseCelToAst(source);
  if (!ast) return out;
  // NB: local names are chosen to stay out of the #5017 meta-guard's receiver
  // scan (`node` is a METADATA receiver there — flow `nodes[]` — and this walk
  // reads AST internals, not metadata keys).
  const pending: unknown[] = [ast];
  while (pending.length > 0) {
    const celNode = pending.pop();
    if (!isCelNode(celNode)) continue;
    if (
      (celNode.op === '.' || celNode.op === '.?') &&
      Array.isArray(celNode.args) &&
      celNode.args.length >= 2
    ) {
      const [celRecv, seg] = celNode.args as [unknown, unknown];
      if (
        typeof seg === 'string' &&
        isCelNode(celRecv) &&
        celRecv.op === 'id' &&
        typeof celRecv.args === 'string' &&
        (BOUND_RECORD_ROOTS as readonly string[]).includes(celRecv.args)
      ) {
        if (!out.has(seg)) out.set(seg, `${celRecv.args}.${seg}`);
      }
    }
    const celArgs = celNode.args;
    if (isCelNode(celArgs)) pending.push(celArgs);
    else if (Array.isArray(celArgs)) {
      for (const a of celArgs) {
        if (isCelNode(a)) pending.push(a);
        else if (Array.isArray(a)) for (const b of a) if (isCelNode(b)) pending.push(b);
      }
    }
  }
  return out;
}

/**
 * object name → (field name → field type), for the #1928 tier-4 type-soundness
 * check. Handles both `fields` shapes (array of `{name, type}` and name-keyed
 * map). Fields with a non-string `type` are simply omitted (treated as `dyn`).
 *
 * [#41977] Given `servedObjects`, the columns the registry injects on each
 * object and the object as read does not carry are typed too
 * ({@link injectedColumnsNotCarried}): `created_at` is a `datetime`,
 * `owner_id` a `lookup`. Their types are the registry's own definitions,
 * derived and never copied (`injectedColumnDefsFor`), so `os build` types them
 * as a runtime door does over the served objects, where each is a declared
 * field; without it date arithmetic on `created_at` passed the build and was
 * refused at publish. An authored field keeps its own type, and a field two
 * packages tie on is carried, so it stays untyped. Without `servedObjects`,
 * the declared fields alone.
 */
function buildFieldTypeIndex(objects: AnyRec[], servedObjects: AnyRec[] = []): Map<string, Record<string, string>> {
  const idx = new Map<string, Record<string, string>>();
  for (const obj of objects) {
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    if (!name) continue;
    const fields = obj.fields;
    const types: Record<string, string> = {};
    if (Array.isArray(fields)) {
      for (const f of fields as AnyRec[]) {
        const fn = (f as AnyRec)?.name;
        const ft = (f as AnyRec)?.type;
        if (typeof fn === 'string' && typeof ft === 'string') types[fn] = ft;
      }
    } else if (fields && typeof fields === 'object') {
      for (const [fn, def] of Object.entries(fields as AnyRec)) {
        const ft = (def as AnyRec)?.type;
        if (typeof ft === 'string') types[fn] = ft;
      }
    }
    idx.set(name, types);
  }
  for (const obj of servedObjects) {
    const types = typeof obj.name === 'string' ? idx.get(obj.name) : undefined;
    if (!types) continue;
    const notCarried = new Set(injectedColumnsNotCarried(obj));
    for (const [fn, def] of injectedColumnDefsFor(obj)) {
      const ft = def.type;
      if (typeof ft === 'string' && notCarried.has(fn)) types[fn] = ft;
    }
  }
  return idx;
}

/**
 * [#46579] Object name to {@link GridColumnHeader} over the objects as served,
 * injected columns included: the header a line grid on a page hands its
 * columns. An object the stack does not declare has a name and no fields.
 */
export function gridColumnHeadersOf(stack: AnyRec): (name: string | undefined) => GridColumnHeader {
  const { objects: servedObjects, tied } = objectsAsServed(stack);
  const fieldIndex = buildFieldIndex(servedObjects);
  const fieldTypeIndex = buildFieldTypeIndex(objectsWithoutTiedFields({ objects: servedObjects, tied }), servedObjects);
  return (name) => ({ name, fields: name ? fieldIndex.get(name) : undefined, types: name ? fieldTypeIndex.get(name) : undefined });
}

/**
 * [#36167] object name → the fields whose stored value is a list, read
 * through `isMultiValueField` (`@objectstack/spec/data`): an inherently-multi
 * option type, or a multi-capable type declared `multiple: true`. Handed to
 * the shared validator as `ExprSchemaHint.multiValueFields` beside the field
 * types, so a `==` / `!=` between such a field and a scalar is refused there
 * (`list-equality`) — the type alone cannot say a `select` / `lookup` /
 * `user` is multiple. Built from the same objects as {@link buildFieldTypeIndex}
 * (a field two packages tie on has no definition here either).
 */
function buildMultiValueFieldIndex(objects: AnyRec[]): Map<string, string[]> {
  const idx = new Map<string, string[]>();
  for (const obj of objects) {
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    if (!name) continue;
    const out: string[] = [];
    for (const [fn, def] of fieldEntries(obj)) {
      if (typeof def.type === 'string' && isMultiValueField({ type: def.type, multiple: def.multiple === true })) out.push(fn);
    }
    idx.set(name, out);
  }
  return idx;
}

/** The field list of an object, whichever of the two `fields` shapes it uses. */
function fieldEntries(obj: AnyRec): Array<[string, AnyRec]> {
  const fields = obj.fields;
  if (Array.isArray(fields)) {
    return (fields as AnyRec[])
      .filter((f) => f && typeof f === 'object' && typeof f.name === 'string')
      .map((f) => [f.name as string, f] as [string, AnyRec]);
  }
  if (fields && typeof fields === 'object') {
    return Object.entries(fields as AnyRec)
      .filter(([, def]) => !!def && typeof def === 'object')
      .map(([n, def]) => [n, def as AnyRec] as [string, AnyRec]);
  }
  return [];
}

/**
 * Can this declared field hold `null` when a predicate reads it? (#4763)
 *
 * Deliberately conservative — this feeds a **build-breaking** verdict, so every
 * uncertainty resolves to "not nullable" (no finding). A field is treated as
 * always-valued when it is `required`, carries a `defaultValue`, declares a
 * default option (`options: [{ …, default: true }]` — the select idiom), is
 * an autonumber the platform populates, or is a `count` / `sum` roll-up
 * summary ({@link isAlwaysValuedSummary}).
 *
 * The select-idiom branch is grounded, not assumed (#7246). It was the only
 * consumer of `SelectOption.default` anywhere in the repo while the insert path
 * ignored the key entirely, so it concluded "always valued" about a column that
 * really did store `null` — a build-breaking verdict resting on a declaration
 * nothing honoured, and a predicate reading such a field could be silenced by
 * it. `ObjectQL.applyFieldDefaults` now falls back to the marked option when
 * the field declares no `defaultValue`, so the premise this branch always
 * stated is true on the write path. The two sides are kept honest BY
 * CONSTRUCTION: the engine reads the canonical `default` spelling, without a
 * `type` test, exactly as this does — so there is no field this calls
 * always-valued that the engine leaves empty.
 */
function isNullableField(def: AnyRec): boolean {
  if (def.required === true) return false;
  if (def.defaultValue !== undefined && def.defaultValue !== null) return false;
  if (def.type === 'autonumber') return false;
  if (isAlwaysValuedSummary(def)) return false;
  const options = def.options;
  if (Array.isArray(options) && options.some((o) => !!o && typeof o === 'object' && (o as AnyRec).default === true)) {
    return false;
  }
  return true;
}

/**
 * [#29026] A `count` / `sum` roll-up summary is always valued: zero children is
 * zero. `@objectstack/objectql`'s `summaryEmptySetValue` is the authority — the
 * engine seeds a new parent row with it at create time
 * (`initializeSummaryFields`) and falls back to it when a child write's
 * recompute over no rows answers `null` — and this package may not import a
 * runtime, so the two functions are named here. A `min` / `max` / `avg` over
 * no rows IS `null`, and stays nullable.
 *
 * This judgment PRESUMES the one-off `os migrate summary-nulls` ran. Nothing
 * backfills a stored `NULL` automatically: a parent row stored before the
 * create-time seed shipped, and never visited by a child write since, keeps
 * its `NULL` until that migration (`summary-backfill.ts`) recomputes it. On a
 * database upgraded in place without it, such a row reads `null`, and a
 * predicate this gate passed faults on it — a validation rule then refuses the
 * write. Measured on
 * a record-triggered run: `showcase_expense_report.total_amount` (a `sum`)
 * reads `0` on a report with no lines
 * (`examples/app-showcase/test/notify-recipient-optional-fields.test.ts`).
 */
function isAlwaysValuedSummary(def: AnyRec): boolean {
  if (def.type !== 'summary' || !def.summaryOperations || typeof def.summaryOperations !== 'object') return false;
  const summaryOperations = def.summaryOperations as AnyRec;
  return summaryOperations.function === 'count' || summaryOperations.function === 'sum';
}

/**
 * [#29026] The names a flow run binds OVER the flattened record fields, so a
 * bare read of one is never the field: `record` is set before the flattening
 * (`seedRunVariables`), `previous` after it, and `vars` / `current_user` win in
 * `celScope`. Subtracted from the null-guard gate's bare-name set.
 */
const FLOW_ENGINE_BOUND_NAMES: ReadonlySet<string> = new Set(['record', 'previous', 'vars', 'current_user']);

/** [#39598 N1] The date verdicts graded apart on an inert node condition (see `gradeInertDateVerdicts`). */
const INERT_DATE_VERDICT_RE = /^date-(?:arithmetic|number-ordering|operand-mismatch|text-arithmetic|text-call)(?:-|$)/;

/**
 * [#29959, #30025] What one flow's bare condition names can hold instead of
 * the trigger record's field, read once per flow and handed to every flow
 * condition site's type verdict (see `check()`'s `flowBare`).
 */
interface FlowBareNames {
  /** The names the run binds over the flattening: never typed as the field. */
  readonly variables: readonly string[];
  /** The run can bind a name no reader sees: a bare-name mismatch is the warning. */
  readonly unproven: boolean;
  /**
   * [#30250] The flow is a time-relative sweep: its `run-fails` verdict names
   * no write that fired the run (`ExprSchemaHint.timeRelativeSweep`). Rides
   * here because every flow site that reads the names reads it too.
   */
  readonly timeRelativeSweep: boolean;
}

/**
 * [#33246] The injected system columns the platform writes on EVERY stored
 * row, so a read of one is never `null`: the wildcard audit hook
 * (`sys_stamp_audit_insert` in `@objectstack/objectql`) writes `created_at`
 * and `updated_at` unconditionally, and driver-sql creates both on every
 * table it provisions (`PLATFORM_PROVISIONED_COLUMNS`, which adds the
 * primary key `id`; the registry never injects `id` into the field map, so
 * it has no entry here). This package may not import a runtime, so the two
 * names are spelled here.
 *
 * [#33435] Every other injected column can hold `null` where a flow or hook
 * condition reads it, measured on the showcase over the real REST door and
 * engine (sqlite, `single` posture), on all three ownership tiers:
 *
 * - `owner_id`, `created_by`, `updated_by`: a signed-in user's REST create
 *   stamps all three, but a system-context insert stores `NULL` in each, a
 *   system-context update leaves them so, and a seeded row keeps `created_by`
 *   / `updated_by` `NULL` (seeds run before any user exists; the boot claims
 *   only `owner_id`). Such rows fire record-triggered flows and every hook: a
 *   `record.owner_id > 'a'` start condition failed the run on each system
 *   insert ("no such overload: dyn<null> > string") and passed on the REST
 *   create. A guest write and a queue park or release leave `owner_id` empty
 *   by design (ADR-0138 D1, ADR-0142 D3).
 * - `owning_company_id`: a create stores the record's company where one
 *   answers (ADR-0117), and `NULL` where none does; a system-context insert and
 *   a row from before the stamp hold `NULL`.
 * - `queue`: `NULL` until a queue write names one (ADR-0142 D3); a REST create
 *   naming none stores `NULL`.
 * - `organization_id`: every stored row on driver-sql carried it, a
 *   system-context insert included (stamped with the Default Organization;
 *   the `isolated` posture refuses such a write with no organization, ADR-0131
 *   D9), but a `beforeInsert` hook reads it `null` whoever writes (the driver
 *   fills it after the hook chain), and the memory driver never stamps a
 *   tenant column at all. Not every reachable row, so it stays nullable.
 */
const PLATFORM_STAMPED_COLUMNS: ReadonlySet<string> = new Set(['created_at', 'updated_at']);

/**
 * [#33246] Is this served field a platform-stamped column that is never `null`
 * on a stored row? Only the platform's own definition counts
 * (`isInjectedColumnDefinition` against the object's injection plan): a
 * column the author declared keeps the author's keys and the author's
 * verdict. An object whose schema the platform does not provision (an
 * ADR-0015 `external` binding, `platformProvisionsStorage`) has no stamp
 * behind the column, so it is no exception there.
 */
function isPlatformStampedColumn(obj: AnyRec, fname: string, def: AnyRec): boolean {
  if (!PLATFORM_STAMPED_COLUMNS.has(fname) || !platformProvisionsStorage(obj)) return false;
  const injected = injectedSystemColumnDefs(obj)[fname];
  return injected !== undefined && isInjectedColumnDefinition(def, injected);
}

/**
 * [#33246] object name → the platform-stamped columns
 * ({@link isPlatformStampedColumn}) it serves. Read only at a runtime publish
 * door, whose objects are SERVED: the registry injects its system columns as
 * declared `required: false` fields with no default, so the null-guard gate
 * reads `created_at` / `updated_at` as nullable there, while `os build`
 * (declared fields only) never judges them. The nullable index keeps them;
 * {@link isStampedOperandFinding} says which of its findings the door
 * leaves out.
 */
function buildPlatformStampedIndex(objects: AnyRec[]): Map<string, Set<string>> {
  const idx = new Map<string, Set<string>>();
  for (const obj of objects) {
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    if (!name) continue;
    const stamped = new Set<string>();
    for (const [fname, def] of fieldEntries(obj)) {
      if (isPlatformStampedColumn(obj, fname, def)) stamped.add(fname);
    }
    if (stamped.size > 0) idx.set(name, stamped);
  }
  return idx;
}

/**
 * [#33246] The null-guard verdicts both doors leave out: an ORDERING comparison
 * (`<`, `<=`, `>`, `>=`), or [#41981] a binary `+` or `-`, whose operand is a
 * platform-stamped column of the CURRENT row, spelled bare (a record-triggered
 * flow's flattened trigger record) or `record.<column>`, which a stored row
 * never holds `null` in. Every other finding keeps its verdict:
 *
 * - `*`, `/`, `%` and a unary `-`: the runtime holds the column as its
 *   ISO-8601 text, which none of them takes, so they fault on every row. No
 *   type verdict refuses the unary minus, so this one has to;
 * - a `previous.<column>` operand: an insert binds `previous` itself to
 *   `null`, so the read faults there whatever the column holds, and the
 *   finding's message names the full guard (`PREVIOUS_GUARD_CLAUSE`).
 *
 * [#41981] Leaving out `+` and `-` says only that the operand is not null.
 * Whether the operation has an overload is the type verdict's question, and it
 * judges these two columns as it judges a declared `required` datetime:
 * `now() - record.created_at > duration('1h')` evaluates and is accepted (it
 * was refused before, for a null the row cannot hold), while
 * `record.updated_at - record.created_at` subtracts one text from another,
 * faults on every row, and stays refused as date arithmetic, a null guard or
 * none. Measured on an `afterUpdate` hook over sqlite.
 */
const STAMPED_OPERAND_OPERATORS: ReadonlySet<string> = new Set(['<', '<=', '>', '>=', '+', '-']);
function isStampedOperandFinding(stamped: ReadonlySet<string> | undefined, finding: NullGuardFinding): boolean {
  if (!stamped || !stamped.has(finding.field)) return false;
  if (!STAMPED_OPERAND_OPERATORS.has(finding.operator) || finding.negated) return false;
  return finding.operand === finding.field || finding.operand === 'record.' + finding.field;
}

/**
 * [#33246] The hook events on which a hook condition reads a STORED row the
 * platform has already stamped: `record` is the stored row (overlaid with the
 * write's payload) after the stamp on an `afterInsert`, the prior row on
 * an update or a delete, and the deleted row, stamped when it was first
 * stored, on a recycle-bin restore. Not here: `beforeInsert`, judged by the hook's
 * priority ({@link hookRunsBeforeStamp}); `beforeFind` / `afterFind`, which
 * carry no record at all. A hook keeps every stamped-column verdict unless
 * each of its events reads a stamped row.
 */
const STAMPED_ROW_HOOK_EVENTS: ReadonlySet<string> = new Set([
  'afterInsert', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete', 'beforeRestore', 'afterRestore',
]);
function hookReadsStampedRow(hookEvents: unknown, hookPriority: unknown): boolean {
  const afterStamp = !hookRunsBeforeStamp(['beforeInsert'], hookPriority);
  return Array.isArray(hookEvents) && hookEvents.length > 0
    && hookEvents.every((e) => typeof e === 'string'
      && (STAMPED_ROW_HOOK_EVENTS.has(e) || (e === 'beforeInsert' && afterStamp)));
}

/**
 * object name → set of field names that may hold `null` (#4763).
 *
 * The fields the objects AS READ carry, judged by their own keys
 * ({@link isNullableField}): at `os build` the declared fields, at a runtime
 * door the served ones, the injected system columns among them. [#33435] The
 * flow and hook condition sites add the injected columns the objects as read
 * do not carry ({@link buildInjectedNullableIndex}, {@link buildPreStampIndex}),
 * so the build gives the door's verdict there; [#34196] the validation-rule
 * and `requiredWhen` sites add them too, [#41005] the `_sync_` columns
 * included. Every null-guard site passes its joined index; none judges this
 * one alone.
 */
function buildNullableFieldIndex(objects: AnyRec[]): Map<string, Set<string>> {
  const idx = new Map<string, Set<string>>();
  for (const obj of objects) {
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    if (!name) continue;
    const nullable = new Set<string>();
    for (const [fname, def] of fieldEntries(obj)) {
      if (isNullableField(def)) nullable.add(fname);
    }
    idx.set(name, nullable);
  }
  return idx;
}

/**
 * [#33435] The injected system columns the platform injects on this object
 * that the object AS READ does not carry as a field. `os build` reads the
 * objects as authored, so there every injected column the author did not
 * declare is here; a runtime door reads them as the registry SERVES them,
 * where each one is already a declared field and nothing is here. A column the
 * author declared keeps the author's keys and the author's verdict, at both.
 */
function injectedColumnsNotCarried(obj: AnyRec): string[] {
  const carriedFieldNames = new Set(fieldEntries(obj).map(([fname]) => fname));
  return Object.keys(injectedSystemColumnDefs(obj)).filter((fname) => !carriedFieldNames.has(fname));
}

/**
 * [#33435] object name → the injected columns a stored row can hold `null` in
 * ({@link PLATFORM_STAMPED_COLUMNS} says which ones it cannot), for the
 * objects as read that do not carry them ({@link injectedColumnsNotCarried}).
 * Read by the flow and hook condition sites, beside
 * {@link buildNullableFieldIndex}: a runtime door judges those two sites over
 * the served objects, whose injected columns are `required: false` fields
 * with no default, so this is what makes `os build` give the door's verdict
 * there.
 *
 * [#34196] Read by the validation-rule and `requiredWhen` sites too, which
 * both doors judge over the authored object, so without this index neither
 * door judged an injected column there. Measured through the data API, REST,
 * import and a flow write (sqlite, `single` posture): `organization_id` is
 * `null` when the rules run on EVERY create, since driver-sql fills it at the
 * driver call after `evaluateValidationRules`; `owner_id` and `created_by` are
 * `null` on a system write (an `isSystem` data-API write, a flow running as
 * system), on create and on the update of such a row. `created_at` /
 * `updated_at` are stamped before the rules run on every path, so they stay
 * out, as {@link PLATFORM_STAMPED_COLUMNS} says.
 *
 * [#41005] The six `_sync_` provenance columns of a `managedBy: 'synced'`
 * object (ADR-0153 D4) are judged at every site, measured on the engine's
 * write path for a hook `condition` on each event and for a validation rule:
 * the pull stamps `_sync_source`, `_sync_source_package`, `_sync_external_id`
 * and `_sync_pulled_at` on every row it writes, but a system-context write is not the pull and may
 * create or update a synced row (the bucket's write guard refuses only a
 * member's write; a declared action's body and a flow running as system pass
 * it), and the engine refuses a `_sync_` key in any write but the pull's, so
 * such a row holds `null` in all six, read so by a `beforeInsert` /
 * `afterInsert` hook, by the update hooks of that row, and by a validation
 * rule, which then refused the write. `_sync_run_id` is `null` on a pull no
 * ledger keeps the run of, and `_sync_deleted_at` on every row a delete has
 * not marked. `_sync_source_package` is `null` too on a row last written before
 * the column existed. None of the six is non-null where a condition reads it.
 */
function buildInjectedNullableIndex(objects: AnyRec[]): Map<string, Set<string>> {
  const idx = new Map<string, Set<string>>();
  for (const obj of objects) {
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    if (!name) continue;
    const nullable = injectedColumnsNotCarried(obj)
      .filter((fname) => !PLATFORM_STAMPED_COLUMNS.has(fname));
    if (nullable.length > 0) idx.set(name, new Set(nullable));
  }
  return idx;
}

/**
 * [#33435] object name → the platform-stamped columns
 * ({@link PLATFORM_STAMPED_COLUMNS}) the object as read does not carry. Read
 * first for a hook whose events include `beforeInsert`
 * ({@link hookListsBeforeInsert}): one that runs before the stamp
 * ({@link hookRunsBeforeStamp}) reads `created_at` / `updated_at` as `null`,
 * and the door judges them so over the served objects.
 *
 * [#34194] One that runs after it is judged as the door judges a stamped row:
 * the columns stay in its index and only an ordering, a `+` or a `-` over the
 * current row's column is left out ({@link isStampedOperandFinding}), over the
 * objects the platform provisions storage for (`provisionedOnly`), as
 * {@link buildPlatformStampedIndex} reads them at the door. So a `previous.`
 * read keeps the door's verdict at the build.
 *
 * [#41856] Read at every flow and hook condition site, whatever the hook's
 * events: the door judges both columns at all of them over the served objects
 * (an after-stamp hook and a record-triggered flow too), so without this index
 * `os build` accepted arithmetic on either column and a `previous.` read there
 * while the publish gate refused them.
 */
function buildPreStampIndex(objects: AnyRec[], provisionedOnly = false): Map<string, Set<string>> {
  const idx = new Map<string, Set<string>>();
  for (const obj of objects) {
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    if (!name || (provisionedOnly && !platformProvisionsStorage(obj))) continue;
    const stamped = injectedColumnsNotCarried(obj).filter((fname) => PLATFORM_STAMPED_COLUMNS.has(fname));
    if (stamped.length > 0) idx.set(name, new Set(stamped));
  }
  return idx;
}

/**
 * [#34194] The priority `sys_stamp_audit_insert` (`@objectstack/objectql`)
 * runs at, and the one the hook binder gives a hook that declares none
 * (`HookSchema.priority`'s default). This package may not import a runtime,
 * so both are spelled here.
 */
const AUDIT_STAMP_HOOK_PRIORITY = 10;
const DEFAULT_HOOK_PRIORITY = 100;

/**
 * [#33435] Does this hook run before `sys_stamp_audit_insert` writes
 * `created_at` / `updated_at`? A `beforeInsert` hook does when its priority is
 * below the stamp's, and its condition then reads both as `null`.
 *
 * [#34194] Judged by the priority, as the binder reads it (a number, else
 * {@link DEFAULT_HOOK_PRIORITY}). Measured on the engine's insert path through
 * the real `ObjectQLPlugin` and the hook binder, for a member, a system and a
 * context-less write alike: a `beforeInsert` hook condition at priority 1, 5
 * or 9 read both columns `null`, and at 10, 11, 50, 100 or none read the
 * stamped values. At 10 the tie keeps registration order (the engine's sort
 * is stable), and `ObjectQLPlugin.start` registers the stamp before any
 * package's hooks are bound, so a hook at 10 runs after it.
 */
function hookRunsBeforeStamp(hookEvents: unknown, hookPriority: unknown): boolean {
  const priority = typeof hookPriority === 'number' ? hookPriority : DEFAULT_HOOK_PRIORITY;
  return hookListsBeforeInsert(hookEvents) && priority < AUDIT_STAMP_HOOK_PRIORITY;
}

/** [#34194] Does this hook fire on `beforeInsert`, at any priority? */
function hookListsBeforeInsert(hookEvents: unknown): boolean {
  return Array.isArray(hookEvents) && hookEvents.includes('beforeInsert');
}

/** Each object's set from both indexes, joined. */
function joinNullableIndexes(a: Map<string, Set<string>>, b: Map<string, Set<string>>): Map<string, Set<string>> {
  const joinedNullable = new Map<string, Set<string>>();
  for (const [name, fields] of a) joinedNullable.set(name, new Set(fields));
  for (const [name, fields] of b) {
    const joinedFields = joinedNullable.get(name) ?? new Set<string>();
    for (const fname of fields) joinedFields.add(fname);
    joinedNullable.set(name, joinedFields);
  }
  return joinedNullable;
}

/**
 * [#4889] Does this CEL source read the `parent` root — the master-detail
 * header the write path binds for a detail object's field predicates?
 *
 * Decided from the parsed AST (the same `collectCelRootIdentifiers` the runtime
 * gate uses, so build and runtime can never disagree about what "reads
 * `parent`" means), never a substring scan: a field named `parent_id`, or the
 * string literal `'parent'`, is not a reference to the binding. A source that
 * does not parse answers `false` — the ordinary syntax pass already reports it,
 * and this gate must not report the same defect twice under a worse name.
 */
function readsParentRoot(source: string): boolean {
  const roots = collectCelRootIdentifiers(source);
  return roots.ok && roots.roots.includes('parent');
}

/**
 * The number of `master_detail` relationships an object declares — what decides
 * whether `parent` is a fact the metadata states (#4889). Exactly one ⇒ the
 * write path binds that master as `parent`. Zero ⇒ nothing to bind. Two ⇒ no
 * single "the parent", and picking one by declaration order would make a
 * data-integrity lock depend on field ordering.
 */
function masterDetailCount(obj: AnyRec): number {
  let n = 0;
  for (const [, def] of fieldEntries(obj)) {
    if (def.type !== 'master_detail') continue;
    // `reference` is the ONLY spelling `FieldSchema` declares. `referenceTo`
    // (with `relatedTo` / `target` / `targetObject` / `lookupObject`) is a
    // rejected alias — `field.zod.ts:331` maps it to `reference` in the strict
    // error map, so a field spelling it does not parse (#5017). See the
    // `## Scope` table on this module for why a consumer must not re-admit it.
    //
    // [#18550] Read through the ONE arbiter. ABSENCE is unchanged and still
    // uncounted — `undefined` / `null` / `''` answer `undefined`, and the
    // `.trim()` test below still drops a whitespace-only carrier, which names
    // no object either. UNREADABILITY used to be uncounted too, and that is
    // the silence: an object-valued carrier made a declared `master_detail`
    // invisible to this count, so `parent` was judged unbound (or two masters
    // read as one) from metadata that does declare a relationship.
    // ⭐ The literal `.reference` read STAYS here, in the argument, and only
    // the SHAPE judgment moves out — the form `validate-security-posture.ts`
    // and `data-model-rules.ts` already use, and for their stated reason: the
    // #5017 receiver meta-test reads this rule's SOURCE to prove it reads
    // `reference` and never an alias, and a read folded inside a helper call
    // would disarm that scan silently.
    const ref = referenceCarrierOf({ reference: def.reference }, 'validate-expressions masterDetailCount');
    if (ref !== undefined && ref.trim() !== '') n += 1;
  }
  return n;
}

/** The raw CEL source behind a predicate slot (string or `{ dialect, source }`). */
export function celSourceOf(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    const rec = raw as AnyRec;
    // A non-CEL dialect (`js`) has its own null semantics — not ours to judge.
    if (typeof rec.dialect === 'string' && rec.dialect !== 'cel') return undefined;
    if (typeof rec.source === 'string') return rec.source;
  }
  return undefined;
}

/** One predicate a validation rule carries — see {@link rulePredicates}. */
interface RulePredicate {
  label: string;
  raw: unknown;
  /** 0 for the rule itself; 1 inside its `then` / `otherwise`, and so on down. */
  depth: number;
  /** The key the predicate is written under on its own rule. */
  slot: 'condition' | 'when';
  /** The name of the rule that carries it (the nested rule's own, below depth 0). */
  ruleName: string;
  /**
   * [#27643] Its key path inside the top-level rule (`condition`, `when`,
   * `then.condition`, `otherwise.then.when`), for a finding's `path`.
   */
  key: string;
  /** [#41833] The enclosing `conditional`s' `when` sources, outermost first, and the branch taken under each. */
  enclosing: EnclosingWhen[];
}

/**
 * Every predicate a validation rule carries, including the ones nested inside a
 * `conditional` rule's `then` / `otherwise` — the trap hides there just as
 * happily as at the top level.
 */
function rulePredicates(
  rule: AnyRec, path: string, depth = 0, keyPrefix = '', enclosing: RulePredicate['enclosing'] = [],
): RulePredicate[] {
  const out: RulePredicate[] = [];
  const name = typeof rule.name === 'string' ? rule.name : '?';
  const here = path ? `${path} → '${name}'` : `'${name}'`;
  // `condition` is the declared predicate key on every validation-rule variant
  // that has one (`script`, `cross_field`). `expression` / `predicate` /
  // `formula` / `rule` are the four names `validation.zod.ts` REJECTS by name
  // (`aliases: { formula: 'condition', expression: 'condition', predicate:
  // 'condition', rule: 'condition' }`), so a rule spelling any of them does not
  // parse. Reading them here put the canonical key in THIRD position — an
  // author who wrote both `condition` and a rejected alias had their canonical
  // predicate short-circuited away and the alias validated instead (#5017).
  const main = rule.condition;
  if (main != null) {
    out.push({ label: `validation rule ${here}`, raw: main, depth, slot: 'condition', ruleName: name, key: `${keyPrefix}condition`, enclosing });
  }
  if (rule.when != null) {
    out.push({
      label: `validation rule ${here} when-predicate`, raw: rule.when, depth, slot: 'when', ruleName: name, key: `${keyPrefix}when`, enclosing,
    });
  }
  for (const branch of ['then', 'otherwise'] as const) {
    const nested = rule[branch];
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      const guard = { whenSource: celSourceOf(rule.when), branch };
      out.push(...rulePredicates(nested as AnyRec, `${here} ${branch}`, depth + 1, `${keyPrefix}${branch}.`, [...enclosing, guard]));
    }
  }
  return out;
}

/**
 * A FIELD-level conditional rule (`visibleWhen` / `readonlyWhen` /
 * `requiredWhen`) that reaches for a namespace root the field level does not
 * bind. The field level binds THREE roots and nothing else — `record`,
 * `previous`, and `parent` on a master-detail line item — measured at three
 * independent ends: the server (`rule-validator.ts` binds
 * `{ record, previous, extra: { parent } }` for `readonlyWhen` and
 * `{ record, previous, ...parentScope }` for `requiredWhen`), the client
 * (`evalFieldPredicate` binds `record` + `previous` + a caller `scope` that
 * is only ever `{ parent }` across objectui's five field-level call sites),
 * and the authoring surface (objectui's `FIELD_RULE_ROOTS`, whose comment
 * says "nothing else").
 *
 * ## Why this is a rule of its own rather than a missing root
 *
 * Until commit e9b526597 the same rejection fell out of `@objectstack/formula`'s
 * `SCOPE_ROOTS` not listing `current_user` — a global baseline, doing a
 * per-surface job by accident. Two things were wrong with that:
 *
 *  1. The rest of the package said the opposite. `introspectScope` hands
 *     `current_user` to authors as a legal root and `checkRoleCatalog`'s four
 *     position-membership regexes all lead with it, because ADR-0068 D1 makes
 *     it THE canonical spelling and `buildScope` really does mount it. One
 *     package, two accounts of one root.
 *  2. The diagnostic was the generic bare-field one, so it prescribed
 *     "Write `record.current_user`" — a shape that binds on NO layer. An
 *     author who followed it wrote something strictly worse than what they
 *     started with, and the failure stayed silent.
 *
 * So the baseline now declares the root (a reference through it never faults
 * platform-wide) and the surface that genuinely cannot bind it says so here,
 * in its own words, with the prescriptions that actually exist.
 *
 * ## Why the membership test is an ALLOWLIST (#6713)
 *
 * Until #6713 this rule matched a hand-written DENYLIST — one root in #6584,
 * three after #6585 (`current_user` / `user` / `ctx`). The denylist was never
 * the truth: the three anchors above pin a three-item ALLOWLIST, and
 * everything outside it is equally unbound, faults identically, and — this is
 * the part that made the hole invisible — is equally SILENT. A root in
 * `SCOPE_ROOTS` resolves in the strict env, so the bare-reference check one
 * line up never fires on it either. #6713 measured 21 roots living in that
 * gap (`input`, `output`, `os`, `vars`, `variables`, `automation`, `context`,
 * `args`, `item`, `env`, `step`, `result`, `trigger`, `event`, `payload`,
 * `data`, `params`, `config`, `settings`, `features`, `current`), two of them
 * highly credible author typos rather than theoretical members:
 *
 *  - `os.user.id` — ADR-0068 D1's FOURTH user spelling. #6585 took three and
 *    left this one, so the same semantic error stayed silent under one of the
 *    four names the platform itself mounts the user object under.
 *  - `data.status == 'x'` — `data` is the LEGAL root of this very
 *    `visibleWhen` key on a METADATA form (`view.zod.ts`: "Root: `record` …
 *    in runtime forms, or `data` in metadata forms"). Two form kinds, one key
 *    name, different roots — and the repo's own `*.metadata-form.ts` files are full of
 *    the `data` spelling for an author to copy.
 *
 * A denylist cannot track `SCOPE_ROOTS`: every root added there is unreported
 * here until somebody remembers to copy it across (`current_user` itself
 * arrived in commit e9b526597, and needed that same change (#6584) to be noticed). The allowlist inverts the
 * maintenance burden onto the three roots that are pinned by three anchors and
 * change only when the evaluators do.
 *
 * The membership test is {@link FIELD_RULE_JUDGED_ROOTS} minus the allowlist.
 * Its bulk is `SCOPE_ROOTS`, taken from `@objectstack/formula` rather than
 * restated here (#6713 published it for this consumer) — one list, one
 * definition, no drift — plus the nowhere-bound roots #13935 measured outside
 * that baseline; see "Why the judged vocabulary is WIDER than `SCOPE_ROOTS`"
 * below.
 * It deliberately is NOT `firstUndeclaredReference`, the declaredness oracle
 * the sibling visibility rule uses, and the difference is a measured false
 * positive rather than a preference: the strict env also declares CEL's TYPE
 * names, so `type(record.x) == string` reports `string` as a root that
 * "resolves". Judging by declaredness would reject that legitimate predicate;
 * judging by membership does not. Everything the oracle owns and this list
 * does not — bare field references, comprehension-macro variables — keeps
 * falling to the bare-reference check, which has the right prescription for
 * it. The two partitions are disjoint and there is no gap between them.
 *
 * ⚠️ That disjointness used to hold for FREE and no longer does. While every
 * judged root was a `SCOPE_ROOTS` member it was declared in the strict env, so
 * the bare-reference check could not fire on it whatever this rule decided.
 * A NOWHERE-BOUND root is undeclared there, so both checks see it — the walk
 * suppresses the bare-reference verdict for a root this rule has claimed
 * (`claimedRoot` on the `check` closure) to keep the invariant true by
 * construction instead of by coincidence.
 *
 * ## Why it is an error and not a warning
 *
 * Every fault direction available here is either silent or the opposite of
 * what the author declared (see the per-slot table below): a `visibleWhen`
 * written to HIDE leaves the field visible to everyone, a `readonlyWhen`
 * written to unlock-under-a-condition locks the field on every write, and a
 * `requiredWhen` — silent until ADR-0137 D2 — now refuses every write that
 * reaches the root, because that root is never bound there. Only the last
 * produces a runtime error at all, and it produces it on the first write in
 * production; build time is where the author should meet it (#6146).
 *
 * Verdict scope is the field level only. Per-option `visibleWhen` is checked
 * by the loop in the field walk and deliberately NOT passed through here:
 * options resolve against the host's predicate scope, which binds
 * `current_user` (ADR-0068 / objectui#2284) — that surface is where such a
 * predicate belongs, which is why it is also the first prescription below.
 * The option has its own root verdict (`optionVisibleWhenRootIssue`, #22157),
 * over the roots the server's option check binds: the acting user, and never
 * `parent`.
 *
 * ## The user roots, and why `ctx` is judged whole-root (#6585)
 *
 * ADR-0068 D1 makes `user` and `ctx.user` ALIASES of `current_user` — one
 * `EvalUser` object under every spelling (`buildScope` in
 * `formula/stdlib.ts` hangs the same reference on `current_user` / `user` /
 * `ctx.user` / `os.user`). Matching only the canonical spelling meant the
 * identical semantic error got a diagnostic under `current_user` and total
 * silence under the aliases — which spelling the author picked decided
 * whether they got the diagnostic, the exact fork AI authors cannot
 * self-check. All four roots now share one verdict and one prescription;
 * the message names the spelling found, nothing else varies. (`os` joined the
 * set in #6713 — it is the fourth name `buildScope` mounts the same object
 * under, and the allowlist would have rejected it anyway; what the user tier
 * decides is only WHICH prescription it gets, and the user one is right for
 * `os.user`. `os.org` / `os.env` land in the same tier too. The option
 * surface named by the first prescription does NOT bind them: the server's
 * option check fills `os` with its `user` member only, so a predicate moved
 * there meets that surface's member verdict (#22274), which names what is
 * bound instead.)
 *
 * `ctx` is judged as a WHOLE root, not only in `ctx.user` form, because at
 * this surface that is simply what is true: `buildScope` creates the `ctx`
 * root ONLY when the evaluation carries a user (`scope.ctx = { user }`
 * inside `if (ctx.user !== undefined)`), and no field-level site passes one
 * — the server binds `record`+`previous`(+`parent`) (`rule-validator.ts`
 * `readonlyWhenBindings` / the `requiredWhen` block) and the client's
 * `evalFieldPredicate` binds `record`+`previous`+caller `scope` (only ever
 * `{ parent }`). So `ctx.locale` faults exactly like `ctx.user.id` here.
 * `ctx` IS ActionEngine's predicate root elsewhere — the platform's real
 * `ctx.user` predicates all sit on action `visible` (`sys-user.object.ts`,
 * `sys-invitation.object.ts`), a surface this helper never reads — and
 * measured usage of field-level `*When` with ANY user root is zero across
 * examples/, packages/ and objectui (#6585's sweep).
 *
 * The rejected alternative was matching `ctx` only in its `ctx.user` form.
 * `collectCelRootIdentifiers` reports ROOTS and drops member names by
 * design, so that reading needs a source-level spelling match — and a
 * spelling match is precisely the defect this rule exists to remove: it
 * would re-open the same fork one level down (`ctx["user"].id` silent,
 * `ctx.user.id` rejected), while leaving a real fail-open fault (`ctx.locale`)
 * unreported for the sake of a narrower rule NAME.
 *
 * ## The message tiers on TWO orthogonal axes
 *
 * The causal half tiers by SLOT (#6716); the prescription half tiers by ROOT
 * (#6713). They are independent — `data` on a `readonlyWhen` needs the
 * metadata-form prescription AND the locked-field consequence — so one
 * skeleton carries both rather than a message per combination.
 *
 * ### Axis 1 — the consequence, by SLOT (#6716, all three cells measured)
 *
 * Until #6713/#6716 all three slots shared ONE sentence: "the predicate
 * faults and falls back to VISIBLE, leaving the field the test was meant to
 * hide showing for everyone". That is precise for exactly one of them. The
 * measurement, at both ends of each slot:
 *
 *  - **`visibleWhen` — client-only, and since objectui#6010 it fails in TWO
 *    ways rather than one.** The server half is unchanged and still exactly
 *    right: it never evaluates a FIELD-level `visibleWhen` at all —
 *    `rule-validator.ts`'s `ConditionalFieldDef` has no such member, and
 *    `hasFieldRules` gates on `requiredWhen || readonlyWhen ||
 *    fieldHasOptionVisibility` — the `visibleWhen` it does evaluate is the
 *    per-OPTION one. The RENDERER half moved. `plugin-form`'s
 *    `sectionFields.ts` (`fromObjectSchema`) copies an object field's ADR-0036
 *    `visibleWhen` / `readonlyWhen` / `requiredWhen` straight onto the runtime
 *    form field, and the SDUI form renderer resolves those through
 *    `resolveFieldRuleState` **with `predicateScope` bound**. So under a host
 *    that publishes a scope the predicate does not fault: it RESOLVES, the
 *    control is hidden in that one form, and the server still returns the value
 *    to every other reader — a silent enforcement gap. Only where no host
 *    publishes a scope (the public `/f/:slug` route, every non-form reader)
 *    does the old sentence still describe what happens: unbound root, fault,
 *    `fallback: true`, field visible to everyone.
 *
 *    ⛔ This is not a reason to relax {@link FIELD_RULE_BOUND_ROOTS}. The
 *    verdict is MORE justified than when it was written, not less: trading a
 *    loud lint error for a gap nobody can see is the one outcome worse than
 *    the error. Only the causal clause was re-measured.
 *  - **`readonlyWhen` — the two ends fault in OPPOSITE directions, and the
 *    server wins.** Server: `isReadonlyWhenLocked` matches the fault with
 *    `unknownVariableOf` and returns `true` — "the declared lock is not
 *    waived because it could not be evaluated" (#4889's carve-out, whose
 *    trigger is precisely the unbound-ROOT case, not the undeclared-key one)
 *    — and `stripReadonlyWhenFields` then DELETES the field from the incoming
 *    payload and lets the rest of the write through. Client:
 *    `resolveFieldRuleState` passes `fallback: false`, so the form renders the
 *    field editable. The standing "server enforces, client is courtesy" rule
 *    — ADR-0124 D1 — resolves the disagreement: the author edits
 *    the field, the save reports
 *    success, and the value silently never lands. The old sentence told this
 *    author the field would be VISIBLE TO EVERYONE — the opposite failure, and
 *    the opposite troubleshooting direction.
 *  - **`requiredWhen` — the server REFUSES, and never about visibility.**
 *    Server: a `requiredWhen` that cannot be evaluated refuses the write,
 *    naming the field and the rule (ADR-0137 D2). It was fail-OPEN until then
 *    — the block logged `unknownVariableOf`'s name and `continue`d, and a
 *    record saved with the field empty. Client: `fallback: false`, so the form
 *    does not mark the field required, and the save it submits is refused. An
 *    unbound root faults on every write that reaches it. "Falls back to
 *    VISIBLE" was not merely imprecise here, it named the wrong property of
 *    the field.
 *
 * `conditionalRequired` reached this helper until #25767: its `FieldSchema`
 * tombstone was a ≤16.x retirement kit and aged out, so the schema no longer
 * declares the key and the field walk no longer passes it (the strict parse
 * refuses it as an unknown key, naming the upgrade guide).
 *
 * ### Axis 2 — the prescription, by ROOT (#6713)
 *
 * The pre-#6713 prescriptions are user-oriented (move to the option level,
 * declare permission-set FLS) because the pre-#6713 denylist held only user
 * roots. Handed to an author who wrote `data.type == 'select'`, "move it to
 * the option's `visibleWhen`" answers a question nobody asked. Three tiers:
 *
 *  - **user roots** (`current_user` / `user` / `ctx` / `os`) keep the existing
 *    two user-specific prescriptions plus the `record` rewrite. What changed is
 *    the GROUNDING of the first one, not the prescription: it used to read
 *    "per-option is the one `*When` surface that binds `current_user`", and
 *    since objectui#6010 a form VIEW's field predicate binds those roots too —
 *    client-side only, because nothing on the write path evaluates a form-view
 *    field `visibleWhen`. So per-option is recommended for the reason that
 *    survives the change: the rule validator enforces it on write. The message
 *    now says that, and names the view surface only to refuse it as a
 *    destination for a server-enforced object rule (trading a loud lint error
 *    for a silent enforcement gap is the one outcome worse than the error);
 *  - **`data`** gets the metadata-form-vs-runtime-form explanation, because
 *    that is what the mistake IS — the same key name, the other form kind's
 *    root;
 *  - **`app` and the other NOWHERE-BOUND roots** get the bound-nowhere
 *    explanation and an explicit refusal of `record.<root>` (#13935, below);
 *  - **everything else** gets the general rewrite, phrased without claiming
 *    which other surface the author copied it from.
 *
 * ## Why the judged vocabulary is WIDER than `SCOPE_ROOTS` (#13935)
 *
 * `SCOPE_ROOTS` was the membership test until #13935, and it is the wrong
 * question by one word: it answers "is this root declared PLATFORM-WIDE",
 * while the rule needs "does this rule have a measured verdict for this root".
 * The two agreed for 27 roots and then disagreed for `app`. Falling outside the
 * membership test sent it to the bare-reference check, whose prescription is to
 * rewrite the root as a member of the record — and following that earns
 * ``unknown field `app` `` from the field-existence pass one line up. A first
 * diagnostic that is false about the root, and a wasted correction cycle.
 *
 * ⭐ **Decision batch #67 (2026-09-07) moved the grounds and left the verdict
 * standing.** #13935 justified the widening by saying `app` was bound at the
 * renderer; the batch ruled the engine's declared scope to be the contract,
 * ObjectUI aligned to it, and `app` is now bound at no site at all. What that
 * falsifies is the WORD "ambient", not the membership: the two-step wrong
 * correction above is still exactly what an author gets if this root leaves the
 * judged vocabulary, so the constant keeps the root, under
 * {@link FIELD_RULE_NOWHERE_BOUND_ROOTS}'s name and grounds, and the tier's
 * message states what is now true instead of what was true then.
 *
 * `SCOPE_ROOTS`' own docblock made the original widening measurable rather than
 * a matter of taste: its `current_user` entry claims to be "the last one this
 * list was missing" (commit e9b526597 wrote it). `app` is that sentence's second counterexample —
 * the same mechanism (#6713's point: a hand-maintained list doing a per-surface
 * job drifts), a second sighting, not an analogy to the first.
 *
 * ⛔ The repair deliberately does NOT add `app` to `SCOPE_ROOTS`. That list is
 * the published strict-lint accept baseline in `@objectstack/formula`, so
 * adding a root there stops EVERY surface that judges bare identifiers from
 * faulting it — a widened public accept set, to fix one surface's diagnostic.
 * The judged vocabulary is assembled HERE, where the per-surface question is
 * asked, and `SCOPE_ROOTS` is left as the proper subset it already is.
 */
/**
 * The roots a field-level `*When` predicate binds. Everything else in
 * {@link FIELD_RULE_JUDGED_ROOTS} is rejected — see the allowlist section above.
 */
export const FIELD_RULE_BOUND_ROOTS = ['record', 'previous', 'parent'] as const;
/**
 * [#41514] The one root a deadline's `settledWhen` binds of the three above.
 * The console evaluates it for a row on screen (`isDeadlineSettled` →
 * `evalRowPredicate`, `@object-ui/core`) with that row as `record` and the
 * host scope beside it: no write is in flight, so there is no `previous`, and
 * no line grid's header, so there is no `parent`. Measured with that function
 * over an empty row, a stored one and one with its header expanded: each of
 * `parent.F`, `previous.F`, `previous == null` and `has(parent.F)` faults
 * (`Unknown variable`) on every one, and a fault reads as "not settled".
 */
const SETTLED_WHEN_BOUND_ROOTS: readonly string[] = ['record'];
/**
 * Author-reachable roots that bind at NO evaluation site and that `SCOPE_ROOTS`
 * does not declare either — judged HERE so this rule owns their verdict instead
 * of dropping them through to the bare-reference check.
 *
 * ## Why this is no longer called AMBIENT (decision batch #67, 2026-09-07)
 *
 * #13935 added `app` under that name on a premise the batch has since ruled
 * away: that objectui's app-shell bound it at the renderer, so the honest
 * verdict was "bound somewhere, just not here". Batch #67 ruled that the
 * engine's `SCOPE_ROOTS` is the contract and ObjectUI aligns to it; ObjectUI
 * shipped that — its scope builder no longer binds `app` — and the
 * producer-side card asking for the opposite was closed as not planned under
 * the same ruling. The membership survives and its GROUNDS do not: `app` binds
 * nowhere at all now, which is what this name asserts and the old one did not.
 *
 * ⛔ The constant is NOT emptied, and that is the whole point of the repair.
 * Membership is what keeps the field-rule verdict reachable; drop the root and
 * it falls through to `@objectstack/formula`'s generic bare-reference check,
 * whose prescription is to rewrite the root as a member of the record — the
 * exact advice #13935 existed to remove, because following it earns an
 * `unknown field` error on that same root one pass later. Both directions were
 * measured before this was written, and the emptied form is strictly worse for
 * the author.
 *
 * ⛔ Nor is the repair to widen `SCOPE_ROOTS`. That list is the published
 * strict-lint accept baseline in `@objectstack/formula`, so a root added there
 * stops EVERY surface that judges bare identifiers from faulting it — a widened
 * public accept set, to fix one surface's wording. The judged vocabulary is
 * assembled HERE, where the per-surface question is asked.
 *
 * ⚠️ Membership says only that this rule has a measured verdict for the root.
 * It is emphatically NOT a claim that anything binds it — that reading is the
 * one that went stale — and not a claim that the FIELD level binds it either,
 * which is {@link FIELD_RULE_BOUND_ROOTS} and is unchanged.
 */
export const FIELD_RULE_NOWHERE_BOUND_ROOTS = ['app'] as const;
/**
 * The vocabulary this rule judges against, of which `SCOPE_ROOTS` is a proper
 * subset (#13935): the platform-wide baseline, plus the roots that bind nowhere
 * at all and still earn a measured verdict here.
 *
 * `SCOPE_ROOTS` comes FIRST so the tie-break in {@link fieldRuleRootIssue} —
 * "anything else falls back to `SCOPE_ROOTS` order" — keeps its exact
 * pre-#13935 precedence: a predicate reading both a baseline root and a
 * nowhere-bound one reports the baseline root, the same root it reported
 * before.
 */
export const FIELD_RULE_JUDGED_ROOTS: readonly string[] = [
  ...SCOPE_ROOTS,
  ...FIELD_RULE_NOWHERE_BOUND_ROOTS,
];
/**
 * ADR-0068 D1's four user spellings, in the order the message's tie-break
 * prefers them (canonical first — the #6585 ordering, with `os` appended so
 * the pre-existing three keep their exact precedence).
 */
const FIELD_RULE_USER_ROOTS = ['current_user', 'user', 'ctx', 'os'] as const;
/**
 * [#26646] The slot name an object's `fieldGroups[].visibleWhen` is judged
 * under: the field `visibleWhen` slot's root verdict, located on the group
 * and worded for it ({@link FIELD_RULE_SLOT_CONSEQUENCE}, {@link fieldRuleRootIssue}).
 */
const FIELD_GROUP_VISIBLE_WHEN_SLOT = 'field group visibleWhen';

/**
 * [#30692] A field group's `visibleWhen` with the gate its `requiresFeature`
 * lowered into it taken off, so the root verdict judges what the AUTHOR wrote.
 *
 * `fieldGroups[].requiresFeature` (`ObjectFieldGroupSchema`) is lowered at
 * parse by the spec's `lowerRequiresFeature` into one of exactly two shapes —
 * the gate alone, or `(<authored>) && <gate>` — where the gate is
 * `featureGatePredicate(flag)` for a flag of `PUBLIC_AUTH_FEATURES`. Both
 * renderers evaluate a group's predicate with the host's `features` root in
 * scope (the form's section gate and the record page's `record:details`), so
 * that gate is enforced where it is read; it is the ruled shape (#30210 row 4
 * A, ruling 6670372892), and only it is accepted. A `features.*` read anywhere
 * else in the predicate keeps its root verdict: this takes off the trailing
 * gate the lowering appends, and nothing more.
 *
 * Returns `undefined` when the whole predicate is the gate (nothing authored
 * left to judge), the authored part in the input's own spelling when the gate
 * was composed onto one, and the input untouched otherwise — including when
 * the part before the gate does not parse on its own, which is how a
 * hand-written `(a) && (b) && <gate>` (whose "authored part" would be
 * `a) && (b`) is told apart from the lowering's single parenthesised group.
 */
export function withoutLoweredFeatureGate(raw: unknown): unknown {
  const loweredSource = celSourceOf(raw);
  if (loweredSource === undefined) return raw;
  for (const flag of PUBLIC_AUTH_FEATURE_NAMES) {
    const gate = featureGatePredicate(flag);
    if (loweredSource === gate) return undefined;
    const loweredTail = `) && ${gate}`;
    if (!loweredSource.startsWith('(') || !loweredSource.endsWith(loweredTail)) continue;
    const authored = loweredSource.slice(1, loweredSource.length - loweredTail.length);
    if (!collectCelRootIdentifiers(authored).ok) return raw;
    return typeof raw === 'string' ? authored : { ...(raw as AnyRec), source: authored };
  }
  return raw;
}
/**
 * The slot-agnostic clause — provably true for any slot, specific to none.
 * Used where the honest answer is "not measured for this slot", never as a
 * softening of a cell that WAS measured.
 */
const FIELD_RULE_SLOT_CONSEQUENCE_GENERIC =
  'the predicate faults, and a faulting rule never produces the verdict you declared — each ' +
  'slot resolves the fault to its own fallback, and none of those fallbacks is yours';
/** Axis 1 — see "the consequence, by SLOT" above. Every cell is measured. */
const FIELD_RULE_SLOT_CONSEQUENCE: Record<string, string> = {
  visibleWhen:
    'the predicate no longer merely faults — and BOTH of its outcomes are wrong, in opposite ' +
    'directions. Under a host that publishes a predicate scope the renderer RESOLVES it ' +
    // `sectionFields` is spelled WITHOUT its `.ts` extension for the same
    // reason the `*.metadata-form` spelling below is: this is a STRING literal, and
    // #5017's receiver scan strips comments but not strings, so `sectionFields.ts`
    // inside the message registers `sectionFields` as a read receiver of this
    // rule. Measured — it went red on the first run, exactly as the sibling did.
    '(plugin-form\'s `sectionFields` copies this object rule onto the runtime form field and ' +
    '`resolveFieldRuleState` evaluates it with the host scope bound, the `current_user` binding ' +
    'ADR-0089 D1 gives every runtime record surface) — so the ' +
    'control is hidden in that one form while NO server-side gate hides anything by a field-level ' +
    '`visibleWhen` (the write path reads one only to decide whether a `required` field must be ' +
    'filled): the record still carries the value and every other reader still returns it, a SILENT ' +
    'enforcement gap. Where no host publishes a scope (the console public ' +
    '`/f/:slug` route, and every non-form reader) the root is unbound, the predicate faults and ' +
    'the renderer falls back to VISIBLE (`resolveFieldRuleState` evaluates visibility with ' +
    '`fallback: true`), leaving the field the test was meant to hide showing for everyone. ' +
    'The gap is the WORSE of the two — a visible fail-open gets reported, and a ' +
    'silent one does not',
  readonlyWhen:
    'the predicate faults — and the two ends fault in OPPOSITE directions. The server treats ' +
    'the field as LOCKED (`isReadonlyWhenLocked` will not waive a declared lock it could not ' +
    'evaluate) and drops your value from the payload, while the form still renders the ' +
    'field editable (`fallback: false`). The server is the one that decides: ' +
    'the field looks writable, the save reports success, and the value silently never lands',
  requiredWhen:
    'the predicate faults on every write that reaches that root, and the server REFUSES a write ' +
    'whose requirement it cannot evaluate (ADR-0137 D2: the refusal names the field and the ' +
    'rule) — while the form does not mark the field required, so nothing on screen says why the ' +
    'save failed',
  // [#22227] The deadline's settle predicate (objectui#11815 ruling D) joins
  // the family on the `visibleWhen` side: display only, nothing on the write
  // path reads it. The generic clause, because the roots that reach this cell
  // differ: a host scope may bind a user root there, while `previous` and
  // `parent`, which no host binds, have a message of their own ([#41514],
  // in {@link fieldRuleRootIssue}).
  settledWhen: FIELD_RULE_SLOT_CONSEQUENCE_GENERIC,
  // [#36806] The console hand lock: no server reads it, and the console's one
  // verdict (`fieldReadOnlyByHand`, `@object-ui/core`) resolves a fault to
  // LOCKED (`UI_READONLY_WHEN_FAULTED`), while the edit dialog refuses to save.
  uiReadonlyWhen:
    'the predicate faults wherever that root is unbound, and the console resolves a hand lock it ' +
    'cannot evaluate to LOCKED: no person can edit the field there, and the edit dialog refuses to ' +
    'save until the predicate is fixed — while actions, imports, the API and flows keep writing it',
  // [#26646] A field group's section predicate takes the field `visibleWhen`
  // slot's verdict, with its own fault direction: the form renderer's
  // section gate (`sectionGateVisible`) evaluates it with the same engine,
  // record assembly and host scope as a field's own `visibleWhen`, and
  // resolves a fault to HIDDEN, not visible.
  [FIELD_GROUP_VISIBLE_WHEN_SLOT]:
    'the predicate faults wherever no host publishes that root, and a field group\'s gate fails ' +
    'CLOSED: the whole group, header included, is hidden for everyone on that form or record page. ' +
    'Where a host does publish it, the renderer resolves it and the group hides in that one form ' +
    'only, while every other reader still returns the fields in it: a SILENT enforcement gap',
};

/**
 * The decision half of the rule documented above, as ONE exported function so
 * every surface that judges a field-level `*When` stands on the same verdict
 * AND the same message (Prime Directive #12). Two consumers today: the
 * metadata walk in {@link validateStackExpressions} below, and the docs-corpus
 * gate `scripts/check-doc-formula-expressions.mjs`, which judges the same
 * field-rule slots (the three siblings, and since #22227 a deadline's
 * `settledWhen`) where a fenced example's enclosing structure identifies the
 * field layer (#11407). Before that gate existed this lived as a closure inside the walk —
 * fine while there was one caller, and exactly how a second caller comes to own
 * a DIALECT of the rule instead of the rule.
 *
 * `null` = nothing to report: the source does not parse (the syntax pass owns
 * that, and reporting it twice under a worse name is the #4889 mistake), or
 * every root it reads is one the field level binds.
 */
export function fieldRuleRootIssue(
  slot: string,
  source: string,
): { root: string; message: string } | null {
  const roots = collectCelRootIdentifiers(source);
  if (!roots.ok) return null;
  // Filtered through the judged vocabulary, in its order — so a bare field
  // reference (owned by the bare-reference check one line up) and a CEL type
  // name (`type(record.x) == string`) can never land here.
  const settles = slot === 'settledWhen';
  const kept = FIELD_RULE_JUDGED_ROOTS.filter(
    (r) => !(settles ? SETTLED_WHEN_BOUND_ROOTS : (FIELD_RULE_BOUND_ROOTS as readonly string[])).includes(r) && roots.roots.includes(r),
  );
  if (kept.length === 0) return null;
  // One issue per slot even when a predicate reaches for two rejected roots.
  // User roots win the tie-break (canonical spelling first) so #6585's
  // message stays stable; anything else falls back to SCOPE_ROOTS order,
  // which is stable too — never AST walk order.
  const root = FIELD_RULE_USER_ROOTS.find((r) => kept.includes(r)) ?? kept[0]!;
  // [#41514] A root the other field rules bind and a deadline's does not.
  if (settles && (FIELD_RULE_BOUND_ROOTS as readonly string[]).includes(root)) {
    return {
      root,
      message:
        `\`settledWhen\` reads \`${root}\`, but a deadline's settle condition binds only \`record\`, the row that ` +
        `holds the date — \`${root}\` is unbound on every screen that shows it, so the part that reads it can never ` +
        `be evaluated and never settles the deadline. Where the rest of the condition settles it by itself, drop only that part; otherwise ` +
        (root === 'parent'
          ? `read a field of this object in its place, as \`record.<field>\`; for a value that lives on the header, ` +
            `keep a copy of it in a field of this object.`
          : `read the row in its place, as \`record.<field>\`: the row on screen is the saved one.`),
    };
  }
  // The roots this slot binds, as the message and its prescriptions name them.
  const boundText = settles ? '`record`' : '`record` (plus `previous`, and `parent` on a master-detail line item)';
  // [#26646] A field group has no options and is not a field: its user-root
  // prescription keeps only the two answers that apply to it.
  const userRoot = (FIELD_RULE_USER_ROOTS as readonly string[]).includes(root);
  const prescription = root === 'features' && slot === FIELD_GROUP_VISIBLE_WHEN_SLOT
    // [#30692] A field group has its own door for a deployment feature: the
    // `requiresFeature` key, whose lowered gate this rule accepts.
    ? `To show the group only where a deployment feature is on, declare it on the group ` +
      `instead — \`requiresFeature: 'FLAG'\`, the same flag names an action's \`requiresFeature\` ` +
      `takes — and keep \`visibleWhen\` for record state; the gate it lowers to is the one ` +
      `\`features\` read this predicate accepts. To gate the group on record state, rewrite the ` +
      `predicate against \`record\`.`
    : userRoot && slot === FIELD_GROUP_VISIBLE_WHEN_SLOT
    ? `To hide the group's fields by role, declare field-level security on a permission set ` +
      `for each field in the group (\`fields: { 'OBJECT.FIELD': { readable: false } }\`), which ` +
      `the server enforces. To gate the group on record state, rewrite the predicate against ` +
      `\`record\`.`
    : userRoot
    ? `To gate the CHOICES of a select by user, move the predicate to the option's own ` +
      `\`visibleWhen\` (\`options: [{ …, visibleWhen: … }]\`) — the rule validator evaluates ` +
      `that one against \`current_user\` and its ADR-0068 aliases on every write, so the gate ` +
      `holds server-side. To hide the FIELD by role, declare field-level security on a ` +
      `permission set (\`fields: { '<object>.<field>': { readable: false } }\`), which the ` +
      `server enforces. To gate on record state, rewrite the predicate against \`record\`. ` +
      `Note that a form VIEW's own field predicate HAS bound these roots since the form renderer ` +
      `took up the \`current_user\` binding ADR-0089 D1 gives every runtime record surface — ` +
      `but only in the renderer, so moving a server-enforced object rule there swaps a loud ` +
      `error for a silent enforcement gap; it is not a fourth answer.`
    : root === 'data'
      // The `*.metadata-form` spelling is deliberately not `*.metadata-form.ts`: this is a
      // STRING literal, and #5017's receiver scan strips comments but not
      // strings, so `form.ts` inside the message registers `form` as a read
      // receiver of this rule. Measured — it went red on the first run.
      ? `\`data\` is the root of a METADATA form (a \`*.metadata-form\` module — the metadata row ` +
        `being edited); ` +
        `this is an OBJECT field, whose runtime form binds the row as \`record\` — one key name, ` +
        `two form kinds, two roots. Rewrite \`data.<key>\` as \`record.<field>\`.`
      : (FIELD_RULE_NOWHERE_BOUND_ROOTS as readonly string[]).includes(root)
        // #13935, re-founded on decision batch #67. Everything the general
        // clause below says is false about these roots: they are NOT declared
        // platform-wide, and no evaluation site binds them — so "move the
        // decision to a surface that binds it" names no such surface. This tier
        // says the root is unbound EVERYWHERE, which is the one statement that
        // survives the batch.
        //
        // The pre-batch text said the renderer mounted it. That was true when
        // #13935 measured it and the batch ruled it away: the engine's declared
        // scope is the contract, ObjectUI aligned to it, and its scope builder
        // stopped binding this root. Naming the renderer here now would send an
        // author to a surface that no longer binds it either.
        //
        // The `record.<root>` rewrite is still refused IN THE MESSAGE rather
        // than merely omitted, and that refusal is what this tier exists to
        // keep: it is the advice the bare-reference check gives, and the second
        // diagnostic it earns (`unknown field`) names a different problem than
        // the one the author has. Emptying the constant instead of renaming it
        // would hand them exactly that advice again.
        //
        // No spec path is named: this is a STRING literal, and #5017's receiver
        // scan strips comments but not strings, so a module path inside the
        // message registers its first segment as a read receiver of this rule.
        // Measured on the sibling tiers — each went red on the first run.
        //
        // `record.` + the root is assembled with `+` for the same scan: written
        // as one template literal, `record.${'$'}{root}` reads as a member
        // access off a `record` receiver, because `$` is an identifier char.
        ? `\`${root}\` is NOT declared platform-wide, and no evaluation site binds it — not ` +
          `this one, and not any other: it is absent from the engine's declared scope, and ` +
          `decision batch #67 ruled that declared scope to be the contract, so the renderer ` +
          `that once mounted it beside \`current_user\` / \`user\` / \`ctx\` / \`os\` / \`data\` / ` +
          `\`features\` was aligned to the same set and no longer binds it either. The predicate ` +
          `therefore faults wherever it is written, and there is no surface to move it to. ` +
          `⛔ Do NOT write \`` + 'record.' + `${root}\`: \`${root}\` is not a field on this ` +
          `object, so that spelling only trades this diagnostic for an \`unknown field\` error ` +
          `on \`${root}\`. Rewrite the ` +
          `predicate against ${boundText} — gate on record state, not on this root.`
        : `\`${root}\` is declared platform-wide and bound at OTHER evaluation sites (flow, ` +
        `automation, screen and action predicates), never at the field level. Rewrite the ` +
        `predicate against ${boundText}, or move the decision to a surface that binds \`${root}\`.`;
  return {
    root,
    message:
      (slot === FIELD_GROUP_VISIBLE_WHEN_SLOT
        ? `\`visibleWhen\` reads \`${root}\`, but a field group's section predicate binds only `
        : `\`${slot}\` reads \`${root}\`, but a field-level conditional rule binds only `) +
      `${boundText} — ` +
      `\`${root}\` is unbound here, so ` +
      `${FIELD_RULE_SLOT_CONSEQUENCE[slot] ?? FIELD_RULE_SLOT_CONSEQUENCE_GENERIC}. ` +
      prescription,
  };
}

/**
 * [#22228] The roots a field's cell formatting rule binds — the scope of each
 * `FieldSchema.conditionalFormatting[].condition`: `value`, this field's value
 * on the record, and `record`, the row the cell belongs to. Nothing else, by
 * the card's ruling: the host styling a cell has the row and the cell's value
 * in hand, and no write is in flight, so there is no `previous`; no inline
 * grid header, so there is no `parent`; and the field-rule family's user-root
 * refusal holds here for the same reason it holds there.
 *
 * `value` is NOT a platform root (`SCOPE_ROOTS` does not list it) and is not
 * added there: that list is the published strict-lint accept baseline, and a
 * root added to it stops every surface that judges bare identifiers from
 * faulting it. This surface names it to the shared validator instead, through
 * `ExprSchemaHint.roots` ({@link FIELD_FORMATTING_SURFACE_ROOTS}), which only
 * ever turns a refusal into an acceptance for this one call.
 */
export const FIELD_FORMATTING_BOUND_ROOTS = ['value', 'record'] as const;
/**
 * The bound roots this surface mounts BEYOND the platform baseline — what the
 * `check` closure hands `validateExpression` as `roots`. `record` is already a
 * `SCOPE_ROOTS` member, so only `value` is listed.
 */
const FIELD_FORMATTING_SURFACE_ROOTS: readonly string[] = FIELD_FORMATTING_BOUND_ROOTS.filter(
  (r) => !(SCOPE_ROOTS as readonly string[]).includes(r),
);

/**
 * [#22228] The root verdict for a field's cell formatting rule: a condition
 * that reads a root this surface does not bind — anything in
 * {@link FIELD_RULE_JUDGED_ROOTS} other than `record` (`value` is not in that
 * vocabulary at all). The same membership test as {@link fieldRuleRootIssue},
 * for the same reasons (an allowlist, judged by membership rather than by
 * declaredness), over this surface's own allowlist and in its own words: the
 * family's message names `previous` and `parent` as bound, and here neither is.
 *
 * `null` = nothing to report: the source does not parse (the syntax pass owns
 * that), or every root it reads is bound here.
 */
export function fieldFormattingRootIssue(
  location: string,
  source: string,
): { root: string; message: string } | null {
  const roots = collectCelRootIdentifiers(source);
  if (!roots.ok) return null;
  const kept = FIELD_RULE_JUDGED_ROOTS.filter(
    (r) => !(FIELD_FORMATTING_BOUND_ROOTS as readonly string[]).includes(r) && roots.roots.includes(r),
  );
  if (kept.length === 0) return null;
  // One issue per rule, user roots first (the family's tie-break), then the
  // judged vocabulary's own order — stable, never AST walk order.
  const root = FIELD_RULE_USER_ROOTS.find((r) => kept.includes(r)) ?? kept[0]!;
  return {
    root,
    message:
      `\`${location}\` reads \`${root}\`, but a field's conditional formatting rule binds only ` +
      `\`value\` (this field's value on the record) and \`record\` (the row the cell belongs to) — ` +
      `\`${root}\` is unbound where the cell is styled, so the condition faults and the rule never ` +
      `styles the cell. Rewrite the condition against \`value\` or \`record\`.`,
  };
}

/**
 * [#13935] Does this `@objectstack/formula` error carry the bare-reference
 * verdict for one of `roots`?
 *
 * Matched on the diagnostic's opening clause because it carries no code to
 * filter on — `validateExpression` pushes `{ source, message }` and nothing
 * else. The fragility that buys is bounded and made LOUD rather than left
 * silent: a reword upstream makes the suppression miss, a nowhere-bound root
 * then earns two diagnostics instead of one — the second of them carrying the
 * `record`-qualified rewrite this rule refuses by name — and the
 * `toHaveLength(1)` assertions in the residual-root table go red. ⛔ Do not
 * soften those to `toBeGreaterThan(0)` — the length is the pin.
 *
 * The parameter is `diagnostic` rather than `message` so #5017's receiver scan
 * reads the `.startsWith` below as this file's own plumbing instead of as a
 * read off a `message` metadata receiver, which is a real key elsewhere in the
 * spec (`validations[].message`).
 */
function isBareReferenceToAny(diagnostic: string, roots: readonly string[]): boolean {
  return roots.some((root) => diagnostic.startsWith(`bare reference \`${root}\``));
}

/**
 * [#22565] Whether `diagnostic` is the flattened-scope near-miss WARNING
 * `validateExpression` gives a bare non-field identifier on a flow condition
 * ("`X` is not a field of `obj` — did you mean …? If `X` is a flow variable this
 * is safe to ignore") about one of `roots`.
 *
 * The flow walk withdraws that warning at a site where the unbound-root judge
 * refuses the same root: the judge has read the flow's whole bound set, so "if it
 * is a flow variable" is already answered no, and one broken root earns one
 * finding. Matched on the leading sentence for the reason
 * {@link isBareReferenceToAny} gives; a reword upstream makes the withdrawal miss
 * LOUDLY — the root then carries two findings and the `toHaveLength(1)` pin in
 * `validate-expressions.flow-cel-root.test.ts` goes red.
 */
function isFlattenedNearMissFor(diagnostic: string, roots: readonly string[]): boolean {
  return roots.some((root) => diagnostic.startsWith(`\`${root}\` is not a field of`));
}

/**
 * [#29904, #29926] The FAULT-OUTCOME ledger: what each predicate site's runtime
 * does once an expression there faults, decided here and nowhere else. The
 * answer is handed to the shared validator as `ExprSchemaHint.faultOutcome`
 * (the `type-mismatch` verdict: a text or boolean field ordered or
 * arithmetic'd against a number) and to {@link checkNullGuards} as its
 * `NullGuardOutcome` (the nullable-comparison verdict) — the same token, so
 * the two verdicts never tell one rule two different stories.
 *
 * Read off each evaluator:
 *
 * | site                                   | runtime on a fault                                         | outcome |
 * |:---------------------------------------|:-----------------------------------------------------------|:--------|
 * | validation rule `condition` / `when`, nested branches — `severity: 'error'` (the default) | `rule-validator.ts` `checkPredicate` / `checkConditional`: "write rejected" (#4649) | `fail-closed` |
 * | the same, `severity: 'warning'` / `'info'` (the TOP-LEVEL rule's; a nested branch inherits it) | `evaluateValidationRules`: logged, "write proceeded: the rule is advisory" (#24782) | `fail-open` |
 * | field `requiredWhen`, `readonlyWhen`   | `rule-validator.ts`: refuses the write (ADR-0137 D2)         | `fail-closed` |
 * | option `visibleWhen`                   | `evaluateOptionVisibility`: refuses a write picking it (ADR-0137 D2, #22402) | `fail-closed` |
 * | hook `condition`                       | `hook-wrappers.ts`: aborts the operation (#4775)             | `fail-closed` |
 * | flow start / edge condition, `decision` branch — record-triggered flow | `evaluateCondition` throws (ADR-0032 §1c); the trigger isolates the write: the run fails, the write lands. A bare name and its `record.<name>` read are the same total trigger record (#29959) | `run-fails` |
 * | the same, time-relative flow sweeping the flow's own object | `evaluateCondition` throws; `time-relative-trigger.ts` launches each run with the swept row of that object as `record` (`{ record: row }`, the stored row a find returns), so the field's type is what the name holds there too (#29959). No write fires the run: the sweep starts one per row it finds, logs a failed one and goes on to the next row | `run-fails`, with `ExprSchemaHint.timeRelativeSweep` so the sentence names no firing write (#30250) |
 * | flow condition, any other flow (API, schedule, no trigger, or a sweep of another object than the one the conditions are typed against) | `evaluateCondition` throws there too, but no row of the typed object is bound (see `validate-null-guards.ts`'s ledger): the run holds what its entrance handed it — an API request body, an action's partial record, a parent's record, or nothing — so the field's type is not proven to be what the name holds | — not declared: the `type-mismatch-run-may-fail` WARNING, worded for the run (#29959) |
 * | a bare name the flow's run binds as a variable (a declared variable, a node id, a `screen` field's `name`) | the run seeds it before the flattening, which skips a bound name, or a screen's resume lands it over the flattened field: it holds the variable, not the field | — not typed as the field at all (`ExprSchemaHint.flowVariables`); `record.<name>` still is (#29959, #30025) |
 | a bare name in a flow a node of which can bind names no reader sees (`flowCelRootScope` read with no entrance: an open binder — `script`, `connector_action`, `wait`, `subflow`, `map` —, a screen with no input contract) | the run can bind the name to a value no reader sees | — no declared outcome for a bare-name mismatch: the `type-mismatch-run-may-fail` WARNING (`ExprSchemaHint.bareNamesUnproven`); `record.<name>` keeps the row's outcome (#30025) |
 * | a flow node's `condition` other than the top-level start node's | inert (`flow-inert-node-condition`) | — the same warning |
 * | field `expression` (formula)           | reads null                                                   | — the warning's text is true |
 * | field `visibleWhen` / `settledWhen`, `conditionalFormatting`, field group `visibleWhen`, action `visible` / `disabled` / `pressed`, app landing `visible` | evaluated by the renderer: shows, hides or styles, never refuses a write | — |
 * | sharing rule `condition`               | compiled to a query filter, not evaluated as CEL per row     | — |
 *
 * RLS / permission-set row predicates never reach this validator: they are
 * judged by their own enforceability gates and compiled to a filter too.
 * Where a site declares an outcome, a `type-mismatch` is an ERROR under that
 * outcome's own code, the severity the null-guard verdict has there; where it
 * declares none, it stays the advisory warning. An advisory rule is graded
 * `error` too: the twin refuses it, and a rule that can never be evaluated
 * never gives its advisory — the message says so instead of a refused write.
 * The date verdicts (`date-arithmetic`, `date-number-ordering`,
 * `date-operand-mismatch`, `date-text-arithmetic`, `date-text-call`) are an error at every site but an
 * inert node condition, where they take the warning above (#39598, the walk's
 * `gradeInertDateVerdicts`); in a flow condition the same outcome picks their sentence:
 * `-run-fails` under `run-fails`, `-run-may-fail` anywhere else (#30016); on
 * a `fail-closed` site it is `-fail-closed`, the refused write (#30250).
 */
type FaultSite =
  | { readonly kind: 'validation rule'; readonly severity: unknown }
  | { readonly kind: 'field write rule' | 'option visibleWhen' | 'hook condition' }
  | {
      readonly kind: 'flow condition';
      readonly triggerKind: FlowTriggerKind | undefined;
      /** A time-relative sweep's object is the one the conditions are typed against. */
      readonly sweepsTypedObject: boolean;
    };

/** The ledger above, as the one function every call site asks. */
function faultOutcomeOf(site: FaultSite): (ExprFaultOutcome & NullGuardOutcome) | undefined {
  switch (site.kind) {
    case 'validation rule':
      // The runtime's own test: `severity !== 'error'` (default `'error'`).
      return site.severity === 'warning' || site.severity === 'info' ? 'fail-open' : 'fail-closed';
    case 'flow condition':
      return site.triggerKind === 'record_change' || (site.triggerKind === 'time_relative' && site.sweepsTypedObject)
        ? 'run-fails'
        : undefined;
    default:
      return 'fail-closed';
  }
}

/**
 * [#20078] The field-level predicate slots a read THROUGH a reference field is
 * refused on: the two field-rule slots the server evaluates on a write, and a
 * select option's own `visibleWhen`.
 */

type FieldTraversalSlot = 'requiredWhen' | 'readonlyWhen' | 'option visibleWhen' | 'visibleWhen';

/** [#20078] A root a field-level predicate binds, with the record shape it binds. */
interface FieldTraversalHolder {
  root: 'record' | 'previous' | 'parent';
  /** Field name → declared type, for the object whose record this root binds. */
  types: Readonly<Record<string, string>>;
  /** That object's name — the prescription names it. */
  owner: string;
}

/**
 * [#20078] What the SERVER does with a field-level predicate that faults, per
 * slot. Every cell is the runtime's own behaviour at `rule-validator.ts`, and
 * `engine-field-predicate-fault.test.ts` pins each one end to end.
 */
const FIELD_TRAVERSAL_CONSEQUENCE: Record<FieldTraversalSlot, string> = {
  requiredWhen:
    'The server REFUSES every write that reaches this predicate — a requirement it cannot evaluate ' +
    'refuses the write, naming the field and the rule (ADR-0137 D2)',
  readonlyWhen:
    'The server REFUSES every update that writes this field — a lock it cannot evaluate refuses the ' +
    'write rather than dropping the value (ADR-0137 D2) — so the field can never be changed once the ' +
    'record exists',
  'option visibleWhen':
    'The server REFUSES every write by an acting user that picks this option — an option gate it ' +
    'cannot evaluate refuses the write, naming the option, the field and the fault (ADR-0137 D2)',
  // [ADR-0113 D1, as amended] Judged only on a `required` field: the server
  // reads that field's own `visibleWhen` to decide whether the requirement
  // applies, and a predicate it cannot evaluate counts as SHOWN. A warning,
  // not a refusal: the field keeps exactly the unconditional `required` it had
  // before the amendment, so nothing gets worse; only the waiver never happens.
  visibleWhen:
    'This field is `required`, and the server judges that requirement by this predicate on every ' +
    'write; a predicate it cannot evaluate counts as SHOWN (ADR-0113 D1), so the field stays required ' +
    'on every record, the ones the form hides it on included, and a user who cannot see it cannot save',
};

/**
 * [#20078] The refusal for a field-level predicate that reads THROUGH a
 * reference field — `record.account.tier` on a `lookup` named `account`.
 *
 * ## Why it is refused, and where it is not
 *
 * The field level is evaluated against the record it binds and nothing else:
 * no field-level `requiredWhen` / `readonlyWhen` and no option `visibleWhen` is
 * hydrated (ObjectQL's `rule-validator.ts`: "the field level is not hydrated at
 * all"). A reference field there holds the related record's bare ID, so every
 * read through it faults — on every row, whatever the data — and the runtime
 * can then only refuse the write (ADR-0137 D2: the two field-rule slots, and
 * since #22402 the option gate on the write path). Hydrating the field
 * level would be a capability of its own; until one exists, the predicate
 * cannot mean what it says, and `objectstack validate` is where the author
 * should hear it (NORTH-STAR priority rule 4) rather than from the first
 * refused write in production.
 *
 * The ONE seam that does read one hop through a reference is a `validations[]`
 * rule's `condition` (`checkPredicate`, #18682), which is why that is the
 * prescription for the `record` root — and why the same traversal written
 * there passes this pass untouched. It is NOT the prescription for `previous`
 * (never hydrated at any seam, a validation rule's included) or `parent` (bound
 * only for the field-rule slots, never for a validation rule), so those roots
 * get the repair that is true for them.
 *
 * ## The judgment is the runtime's, not a second copy of it
 *
 * Which fields a source reads through is `@objectstack/formula`'s
 * `analyzeRelationshipTraversals` — the analysis the engine itself runs
 * (`rule-validator.ts` names a field-rule fault's reference with it, and
 * hydrates a validation rule from it). Which fields are references is the
 * spec's `REFERENCE_VALUE_TYPES`, the set `validateExpression`'s own
 * traversal-conflict arm asks. An object-valued field (`record.address.city`)
 * is not a reference and is left alone.
 *
 * [#41977] The injected reference columns (`owner_id`, `created_by`, …) are
 * judged as declared ones are: this pass's index types them, and the runtime
 * hydrates neither at the field level. A name two packages tie on has no type
 * there, so a read through it is not refused.
 */
function fieldTraversalMessage(
  slot: FieldTraversalSlot,
  root: FieldTraversalHolder['root'],
  field: string,
  fieldType: string,
  related: readonly string[],
  owner: string,
): string {
  const named = Array.from(related, (r) => `\`${r}\``).join(', ');
  // `root` + '.' is assembled with `+` so no template literal here spells a
  // member read off a receiver name the declared-key meta-test would pick up.
  const path = '`' + root + '.' + field + '`';
  const prescription = root === 'record'
    ? `Only a \`validations[]\` rule's \`condition\` reads one hop through a reference — the related ` +
      `record is loaded before it runs. Express the check as a \`validations[]\` \`script\` rule, or ` +
      `read a column this object declares.` +
      (slot === 'option visibleWhen'
        ? ` For a choice, the rule's \`condition\` states the FAILURE — this option picked while the ` +
          `related column disqualifies it; the option is then offered to everyone and refused on save.`
        : '')
    : root === 'previous'
      ? `\`previous\` is the stored row and is never read through a reference — not here, and not in a ` +
        `\`validations[]\` rule either — so there is no surface to move this read to. Compare ${path} ` +
        `itself (it holds the id), or read a column this object declares.`
      : `\`parent\` is the master-detail header as stored, so its references hold bare ids too, and no ` +
        `\`validations[]\` rule binds \`parent\` at all. Read a column '${owner}' declares instead ` +
        `(denormalise the value you need onto '${owner}').`;
  return (
    `\`${slot}\` reads ${named} through ${path}, a \`${fieldType}\` field — but a field-level predicate ` +
    `never reads the related record: there ${path} holds the related record's bare id, so the read ` +
    `faults on every row. ${FIELD_TRAVERSAL_CONSEQUENCE[slot]}. ${prescription}`
  );
}

/**
 * [#22157] The roots a select option's own `visibleWhen` binds, read off the
 * one server site that evaluates it: ObjectQL's `evaluateOptionVisibility`
 * (`rule-validator.ts`). That call hands the expression engine `record` (the
 * merged write), `previous`, the acting user and `permissions`, and nothing
 * else; `@objectstack/formula`'s `buildScope` turns that into these roots:
 *
 *  - `record`, and `previous` (bound on an update);
 *  - the acting user, under ADR-0068 D1's canonical `current_user` and the
 *    three aliases `buildScope` hangs the same object on: `user`, and the
 *    `user` member of `ctx` and of `os`. They are listed at bare-root
 *    granularity because that is what {@link collectCelRootIdentifiers}
 *    reports, the same reading as the runtime's own `USER_SCOPE_ROOTS` beside
 *    the evaluator. All four are bound only when the write carries a user; a
 *    system write takes the evaluator's "no acting user" branch by design,
 *    which is not what this verdict judges.
 *
 * `permissions` mounts NO root: it answers `current_user.can(…)` through the
 * environment (#18783), so it is absent here.
 *
 * `parent` is NOT bound. The write path binds a master-detail header for a
 * field's own `readonlyWhen` / `requiredWhen` only, so the field-rule verdict
 * one level up ({@link FIELD_RULE_BOUND_ROOTS}) accepts it and this one does
 * not.
 *
 * ⛔ A root joins this list in the same change that binds it in
 * `evaluateOptionVisibility`, never before.
 *
 * Two of these roots are accepted WHOLE here but bound only IN PART: `ctx` and
 * `os` carry just their `user` member at the option check. What they carry is
 * {@link OPTION_VISIBLE_WHEN_BOUND_MEMBERS}'s to say (#22274). And the acting
 * user itself — under all four spellings — carries only the members
 * {@link optionVisibleWhenUserMembers} derives (#22394).
 */
const OPTION_VISIBLE_WHEN_BOUND_ROOTS: readonly string[] = ['record', 'previous', 'current_user', 'user', 'ctx', 'os'];

/**
 * [#22274] The MEMBERS the option check binds under the two namespace roots
 * {@link OPTION_VISIBLE_WHEN_BOUND_ROOTS} accepts whole, read off the same
 * call as that list.
 *
 * `evaluateOptionVisibility` (`rule-validator.ts`) hands the evaluator
 * `{ record, previous, user, permissions }`. `@objectstack/formula`'s
 * `buildScope` builds `ctx` and `os` as containers, and from that context it
 * fills each with one member, `user` (ADR-0068 D1's alias of `current_user`,
 * the same `EvalUser` object). `os` gains `org` only from an `org` in the
 * context, and `os.env` only from an `env`. The option check passes neither,
 * and `ctx` has no other source in `buildScope` at all. So `os.org.id`,
 * `os.env` and `ctx.locale` are unbound at the option check, though `os.org`
 * is bound at other sites (a `formula` field, an expression `defaultValue`, a
 * seed value) and `os.env` at the seed loader. Measured through the built
 * `evaluateValidationRules` with an authenticated caller, each faults
 * (`No such key: org` / `env` / `locale`), and the write is refused (ADR-0137
 * D2; until #22402 the value was admitted).
 *
 * Only `ctx` and `os` are listed, and every member listed IS the acting user
 * (`buildScope` hangs the one `EvalUser` object on `current_user`, `user`,
 * `ctx.user` and `os.user`). So this map judges the FIRST member under each
 * namespace, and what the acting user carries one level further down
 * (`ctx.user.positions`, `os.user.roles`) is judged against
 * {@link optionVisibleWhenUserMembers}, exactly as `current_user.positions` is
 * (#22394).
 *
 * The test suite derives this list from the real `buildScope` and evaluator,
 * given the option check's context, so a member `buildScope` starts mounting
 * there, or one this list accepts that it never mounts, turns that test red.
 * ⛔ A member joins this list in the same change that binds it in
 * `evaluateOptionVisibility`, never before.
 */
const OPTION_VISIBLE_WHEN_BOUND_MEMBERS: Readonly<Record<string, readonly string[]>> = {
  ctx: ['user'],
  os: ['user'],
};

/**
 * [#22394] The two ROOTS the option check binds the acting user under. Its
 * other two spellings, `ctx.user` and `os.user`, are the members
 * {@link OPTION_VISIBLE_WHEN_BOUND_MEMBERS} lists. All four are one `EvalUser`
 * object (ADR-0068 D1), so all four are judged against one allowlist.
 */
const OPTION_VISIBLE_WHEN_USER_ROOTS: readonly string[] = ['current_user', 'user'];

/**
 * [#22394] The acting user as the option check's caller hands it over: the
 * return shape of ObjectQL's `buildEvalUser` (`engine.ts`) — the caller's id,
 * its scope-resolved `positions` and its organization id (`null` outside one),
 * and nothing else. The VALUES are irrelevant; only which keys are present
 * decides which members `buildScope` mounts.
 *
 * This is the one fact the allowlist below cannot read from code:
 * `@objectstack/lint` cannot depend on ObjectQL. ⛔ It changes in the same
 * change that changes `buildEvalUser`'s shape, never before — the rule
 * {@link OPTION_VISIBLE_WHEN_BOUND_MEMBERS} states for the call around it.
 */
const OPTION_CHECK_ACTING_USER: { id: string; positions: string[]; organizationId: string | null } = {
  id: '',
  positions: [],
  organizationId: null,
};

let optionVisibleWhenUserMembersMemo: readonly string[] | undefined;

/**
 * [#22394] The members of the acting user an option `visibleWhen` may read:
 * the members that are BOTH declared by the contract and bound by the option
 * check. Derived on first use from two sources, never written out here:
 *
 *  - **declared** — the keys of `EvalUserSchema` (`@objectstack/spec`, ADR-0068
 *    D1): `id`, `name`, `email`, `positions`, `isPlatformAdmin`,
 *    `organizationId`. `roles` is not among them: ADR-0090 D3 renamed it
 *    `positions`, with no alias.
 *  - **bound** — the keys of the object `@objectstack/formula`'s `buildScope`
 *    mounts as `current_user` for {@link OPTION_CHECK_ACTING_USER}, the very
 *    normalisation the evaluator runs (`createEvalUser`, which also derives
 *    `isPlatformAdmin` from `positions`).
 *
 * Where the two differ, either one refuses: a member is accepted only when
 * both name it. Measured before this verdict existed, through the built
 * `evaluateValidationRules` with an authenticated caller: `name` and `email`
 * are declared but never set at the option check (the engine passes neither),
 * so `current_user.email == '…'` faulted (`No such key: email`) and the value
 * was admitted; `roles` is bound nowhere and declared nowhere, and faulted the
 * same way. (Since #22402 such a fault refuses the write instead, ADR-0137 D2;
 * the build verdict still names it first.) Bound-but-undeclared is empty today,
 * and the test suite pins it empty: a member the evaluator mounted without a
 * declaration would be a capability the contract never promised.
 *
 * `current_user.can(object, verb)` is not a member read at all — it is a
 * receiver call the evaluator's environment answers from the permission map
 * (#18783) — so it never reaches this list.
 *
 * Memoised, and computed on first use rather than at module load: resolving a
 * `lazySchema` builds it, and the boot path imports this package.
 */
function optionVisibleWhenUserMembers(): readonly string[] {
  if (optionVisibleWhenUserMembersMemo !== undefined) return optionVisibleWhenUserMembersMemo;
  const declaredUserMembers = Object.keys(EvalUserSchema.shape);
  const actingUser = buildScope({ user: OPTION_CHECK_ACTING_USER })['current_user'];
  const boundUserMembers = actingUser !== null && typeof actingUser === 'object' ? Object.keys(actingUser) : [];
  optionVisibleWhenUserMembersMemo = declaredUserMembers.filter((m) => boundUserMembers.includes(m));
  return optionVisibleWhenUserMembersMemo;
}

/** `` `a`, `b` and `c` `` — names spelled for a message, in the order given. */
function tickedList(listedNames: readonly string[]): string {
  const tickedNames = listedNames.map((n) => '`' + n + '`');
  return tickedNames.length > 1
    ? `${tickedNames.slice(0, -1).join(', ')} and ${tickedNames[tickedNames.length - 1]}`
    : tickedNames.join('');
}

/** The members read under one root, in name order: hop, value and deeper reads alike. */
function membersReadUnder(found: RelationshipTraversalAnalysis): string[] {
  const { traversals, bareFields, multiHopFields } = found;
  return [...new Set([...Array.from(traversals, ([m]) => m), ...bareFields, ...multiHopFields])].sort();
}

/** The members read one hop below `member` of the analysed root, in name order. */
function membersReadThrough(found: RelationshipTraversalAnalysis, member: string): string[] {
  const { traversals } = found;
  for (const [m, reads] of traversals) {
    if (m === member) return [...reads].sort();
  }
  return [];
}

/** A CEL member path, spelled for a message: `` `root.member` ``. */
function celMemberPath(root: string, member: string): string {
  // Assembled with `+`: #5017's receiver scan reads string literals too, so a
  // literal CEL path in a message would register its root as a read receiver.
  return '`' + root + '.' + member + '`';
}

/**
 * [#22157] The root verdict for a select option's own `visibleWhen`: a root
 * the server's option check does not bind ({@link OPTION_VISIBLE_WHEN_BOUND_ROOTS})
 * is refused, located at the option.
 *
 * ## Why it is refused
 *
 * The evaluator faults on an unbound root (`Unknown variable: parent`,
 * measured through the real `evaluateValidationRules` with an authenticated
 * caller), and a faulting option predicate refuses every write by an acting
 * user that picks the option (ADR-0137 D2, since #22402 — it was fail-OPEN
 * until then: the value admitted and the gate never enforced). Either way the
 * declared gate never answers, and a gate the runtime cannot evaluate must not
 * pass a door (ADR-0049): the author hears it here, not from the first refused
 * write in production. Nothing else refused it: every root judged here is in
 * `SCOPE_ROOTS`, which the strict env declares, so the bare-reference check
 * stays silent on it. The case that made
 * the hole credible is `parent`, which the field-rule slots one level up accept
 * on an object with exactly one `master_detail`.
 *
 * ## Why the membership test is `SCOPE_ROOTS`, not the field-rule vocabulary
 *
 * The gap is exactly the roots that pass the strict env. A root outside
 * `SCOPE_ROOTS` (a nowhere-bound root such as `app`) is undeclared there, so
 * the bare-reference check already refuses it at error on this slot; judging
 * it here as well would give one mistake two verdicts. The test is an
 * ALLOWLIST read against that list, for the reason {@link fieldRuleRootIssue}
 * records (#6713): a root added to `SCOPE_ROOTS` is judged here the day it
 * lands, with no second list to copy it into.
 *
 * ## Members of a bound root (#22274)
 *
 * `ctx` and `os` pass the root test, but the option check fills them with
 * their `user` member only ({@link OPTION_VISIBLE_WHEN_BOUND_MEMBERS}). A
 * predicate that reads any other member of either (`os.org.id`, `os.env`,
 * `ctx.locale`) is refused by the same verdict, located at the same option,
 * when it reads no unbound root. The members a source reads are
 * `@objectstack/formula`'s `analyzeRelationshipTraversals` reading of that
 * root, so `os.org`, `os.?org`, `os['org']` and `has(os.org)` are one read. A
 * computed key (`os[k]`) names no member and is not judged.
 *
 * ## Members of the acting user (#22394)
 *
 * The same verdict judges what the acting user carries, under all four of its
 * spellings: the first member of `current_user` / `user`, and the member one
 * hop below `ctx.user` / `os.user`. Each is held to
 * {@link optionVisibleWhenUserMembers} — declared by `EvalUserSchema` AND bound
 * by the option check — so `current_user.roles` (renamed `positions` by
 * ADR-0090 D3) and `current_user.email` (declared, never set there) are
 * refused, read by the same reader and so in every spelling.
 *
 * With #22157 (roots) and #22274 (namespace members) this closes the family:
 * every receiver the option check binds has its members judged against a
 * declared source — `record` / `previous` against the object's fields (the
 * `unknown field` check in `validateExpression`), `ctx` / `os` against
 * {@link OPTION_VISIBLE_WHEN_BOUND_MEMBERS}, and the four spellings of the
 * acting user against {@link optionVisibleWhenUserMembers}. The test suite
 * enumerates the receivers off the real `buildScope` and pins that table.
 *
 * `null` = nothing to report: the source does not parse (the syntax pass owns
 * that), or every root and member it reads is one the option check binds.
 */
function optionVisibleWhenRootIssue(
  objectName: string | undefined,
  field: string,
  option: string,
  source: string,
): { root: string; message: string } | null {
  const roots = collectCelRootIdentifiers(source);
  if (!roots.ok) return null;
  const kept = SCOPE_ROOTS.filter(
    (r) => !OPTION_VISIBLE_WHEN_BOUND_ROOTS.includes(r) && roots.roots.includes(r),
  );
  if (kept.length === 0) return optionVisibleWhenMemberIssue(objectName, field, option, source, roots.roots);
  // One issue per option even when the predicate reads two unbound roots, in
  // `SCOPE_ROOTS` order: stable, never AST walk order. The author fixes one
  // and the next run names the other.
  const root = kept[0]!;
  const owner = objectName ? `'${objectName}'` : 'this object';
  const prescription = root === 'parent'
    ? `An option is judged against the record being written, never against its master-detail ` +
      `header: only a field's own \`readonlyWhen\` and \`requiredWhen\` bind \`parent\`, on an ` +
      `object with exactly one \`master_detail\`. To gate this choice on the header, read a column ` +
      `${owner} declares instead (denormalise the header value you need onto ${owner}).`
    : `\`${root}\` is declared platform-wide and bound at OTHER evaluation sites, never by the ` +
      `option check. Rewrite the predicate against \`record\` (plus \`previous\`), or against the ` +
      `acting user as \`current_user\`.`;
  return {
    root,
    message:
      `\`visibleWhen\` of option ${option} on field '${field}' reads \`${root}\`, but the server's ` +
      `option check binds only \`record\`, \`previous\` and the acting user (\`current_user\`, and ` +
      `its ADR-0068 aliases \`user\`, \`ctx\` and \`os\`), so \`${root}\` is unbound there. ` +
      `${FIELD_TRAVERSAL_CONSEQUENCE['option visibleWhen']}. ${prescription}`,
  };
}

/**
 * The clause every member refusal ends its consequence with: a member the
 * option check never sets is not only a fault, it also defeats the two
 * spellings an author reaches for to guard it.
 */
const OPTION_MEMBER_GUARD_CONSEQUENCE =
  'a `has()` test or an optional read of it never finds it set, so the option is refused on every ' +
  'write instead, or admitted on every write when the test is negated or the read\'s default passes';

/**
 * [#22274] The member half of {@link optionVisibleWhenRootIssue}: a member of
 * `ctx` or `os` the option check does not bind
 * ({@link OPTION_VISIBLE_WHEN_BOUND_MEMBERS}) — and [#22394] a member of the
 * acting user it does not bind ({@link optionVisibleWhenUserMembers}), under
 * `current_user` / `user` or one hop below `ctx.user` / `os.user`. One finding
 * per option, the first unbound member in `SCOPE_ROOTS` order, then (under a
 * namespace) the namespace's own member before the acting user's, then in name
 * order: stable, never AST walk order.
 *
 * The message names the member, says what the option check DOES bind there,
 * and gives the remedy that is true for the member. For `os.org` that is
 * `current_user.organizationId`: the engine builds the acting user with the
 * caller's organization id (`null` outside one), so that one organization fact
 * IS bound at the option check.
 */
function optionVisibleWhenMemberIssue(
  objectName: string | undefined,
  field: string,
  option: string,
  source: string,
  roots: readonly string[],
): { root: string; message: string } | null {
  for (const root of SCOPE_ROOTS) {
    if (!roots.includes(root)) continue;
    const namespaceMembers = OPTION_VISIBLE_WHEN_BOUND_MEMBERS[root];
    const isUserRoot = OPTION_VISIBLE_WHEN_USER_ROOTS.includes(root);
    if (namespaceMembers === undefined && !isUserRoot) continue;
    const found = analyzeRelationshipTraversals(source, root);
    if (found === null) continue;
    const membersRead = membersReadUnder(found);
    if (isUserRoot) {
      const member = membersRead.find((m) => !optionVisibleWhenUserMembers().includes(m));
      if (member !== undefined) return optionVisibleWhenUserMemberIssue(objectName, field, option, root, member);
      continue;
    }
    const member = membersRead.find((m) => !namespaceMembers!.includes(m));
    if (member !== undefined) {
      return optionVisibleWhenNamespaceMemberIssue(objectName, field, option, root, member);
    }
    // [#22394] Every member the namespace binds IS the acting user, so what is
    // read one hop below it is the acting user's member.
    for (const userMember of namespaceMembers!) {
      const below = membersReadThrough(found, userMember).find((m) => !optionVisibleWhenUserMembers().includes(m));
      if (below !== undefined) {
        return optionVisibleWhenUserMemberIssue(objectName, field, option, `${root}.${userMember}`, below);
      }
    }
  }
  return null;
}

/** [#22274] The refusal of a `ctx` / `os` member the option check does not bind. */
function optionVisibleWhenNamespaceMemberIssue(
  objectName: string | undefined,
  field: string,
  option: string,
  root: string,
  member: string,
): { root: string; message: string } {
  const path = celMemberPath(root, member);
  const owner = objectName ? `'${objectName}'` : 'this object';
  const prescription = root === 'os' && member === 'org'
    ? `The option check binds no organization. The one organization fact it carries is the acting ` +
      `user's: ${celMemberPath('current_user', 'organizationId')} holds the caller's organization ` +
      `id (\`null\` outside one), so compare that instead. Any other fact about the organization ` +
      `cannot gate an option; read a column ${owner} declares.`
    : root === 'os' && member === 'env'
      ? `The option check binds no deployment environment (${path} is bound only where an ` +
        `evaluation is given one, such as a seed value), so the choices a record offers cannot ` +
        `depend on it there. Gate on a column ${owner} declares, or on the acting user as ` +
        `\`current_user\`.`
      : `Whatever other evaluation sites bind under \`${root}\`, the option check binds only its ` +
        `\`user\` member. Rewrite the predicate against \`record\` (plus \`previous\`), or against ` +
        `the acting user as \`current_user\`.`;
  return {
    root,
    message:
      `\`visibleWhen\` of option ${option} on field '${field}' reads ${path}, but the server's ` +
      `option check binds only \`record\`, \`previous\` and the acting user (\`current_user\`, and ` +
      `its ADR-0068 aliases \`user\`, \`ctx\` and \`os\`), and under \`${root}\` it binds the ` +
      `\`user\` member and nothing else, so ${path} is unbound there. ` +
      `${FIELD_TRAVERSAL_CONSEQUENCE['option visibleWhen']}; ${OPTION_MEMBER_GUARD_CONSEQUENCE}. ${prescription}`,
  };
}

/**
 * [#22394] The refusal of a member of the acting user the option check does
 * not bind. `receiver` is the spelling the author wrote (`current_user`,
 * `user`, `ctx.user` or `os.user`), so the remedy is written back in it.
 *
 * Three remedies, by what the member is:
 *
 *  - `roles` / `role` — not an `EvalUser` member at all: ADR-0090 D3 renamed
 *    the membership array `positions`, one-step, with no alias. The remedy is
 *    the rename, `'NAME' in RECEIVER.positions`.
 *  - a member `EvalUserSchema` declares but the option check never sets
 *    (`name`, `email`) — real on a surface that is handed a fuller user, never
 *    here: the engine builds the acting user from the caller's id, positions
 *    and organization id only. The remedy is a bound member, or a column.
 *  - anything else — a member nobody declares. The remedy is the bound list.
 */
function optionVisibleWhenUserMemberIssue(
  objectName: string | undefined,
  field: string,
  option: string,
  receiver: string,
  member: string,
): { root: string; message: string } {
  const path = celMemberPath(receiver, member);
  const owner = objectName ? `'${objectName}'` : 'this object';
  const carried = tickedList(optionVisibleWhenUserMembers());
  const declared = Object.keys(EvalUserSchema.shape).includes(member);
  const prescription = member === 'roles' || member === 'role'
    ? `The acting user has no \`${member}\`: ADR-0090 D3 renamed its membership array ` +
      `${celMemberPath(receiver, 'positions')} — the built-in identity and position names the user ` +
      `holds — with no alias. Write \`'NAME' in ${receiver}.positions\` instead.`
    : declared
      ? `\`${member}\` is declared on the acting user (\`EvalUser\`) but the server builds the user ` +
        `for this check from the caller's ${tickedList(Object.keys(OPTION_CHECK_ACTING_USER))} only, ` +
        `so it is never set here, whichever surface sets it elsewhere. Gate on a member the check ` +
        `binds, or on a column ${owner} declares.`
      : `\`${member}\` is not a member of the acting user (\`EvalUser\`). Gate on a member the check ` +
        `binds, or on a column ${owner} declares.`;
  return {
    root: receiver,
    message:
      `\`visibleWhen\` of option ${option} on field '${field}' reads ${path}, but the acting user the ` +
      `server's option check binds (\`current_user\`, and its ADR-0068 aliases \`user\`, ` +
      `${celMemberPath('ctx', 'user')} and ${celMemberPath('os', 'user')}) carries ${carried} and ` +
      `nothing else, so ${path} is unbound there. ` +
      `${FIELD_TRAVERSAL_CONSEQUENCE['option visibleWhen']}; ${OPTION_MEMBER_GUARD_CONSEQUENCE}. ${prescription}`,
  };
}

/**
 * [#24720, #24957] The root verdict for a `validations[]` rule's own predicates — a
 * `script` / `cross_field` rule's `condition`, a `conditional` rule's `when`,
 * and the same two slots on every rule nested in its `then` / `otherwise`: a
 * predicate that reads `parent` is refused, at `error`.
 *
 * ## Why it is reported
 *
 * ObjectQL evaluates every one of those predicates in `ruleScope(record,
 * previous)` (`rule-validator.ts`: `checkPredicate`, `checkConditional`), which
 * binds `record` and `previous` and no master-detail header. The header is
 * bound as `parent` for a field's own `readonlyWhen` / `requiredWhen` only
 * ({@link FIELD_RULE_BOUND_ROOTS}), on an object with exactly one
 * `master_detail`. So the predicate faults (`Unknown variable: parent`) on
 * every write it judges, and an unevaluable rule fails closed: the write is
 * refused, the seed's own rows at boot included. Nothing else named it,
 * because `parent` is in `SCOPE_ROOTS`, which the strict env declares, so the
 * bare-reference check stays silent. The field-rule slots one level up accept
 * the same text, which is what makes it the shape an author copies.
 *
 * ## Why an error
 *
 * A rule the runtime cannot evaluate must not pass a door (ADR-0049), so the
 * verdict is `error`: it fails `os build` and the object save door refuses a
 * publish-mode write that carries it. The rule is judged as written, so a rule
 * marked `active: false`, a rule whose `events` a stack never fires, and a
 * `conditional` branch whose `when` is never true are refused too. No ADR-0087
 * conversion can rewrite a predicate that reads `parent`; the repair is the
 * author's. The refusal ships without a deprecation window under the standing
 * ruling (甲, as amended: a protocol narrowing ships as soon as it can, with no
 * retirement release), which first shipped this verdict at `warning`.
 *
 * ## Why `parent` alone
 *
 * This is the one root the record's own field rules bind and its validation
 * rules do not: the credible copy, the one the runtime's own diagnostics name.
 * Whether the other platform-wide roots the rule evaluator binds no more of
 * (the acting user's among them) earn the same verdict is not decided here,
 * because neither the runtime nor its callers were measured for them.
 *
 * ⛔ This verdict is withdrawn in the same change that binds `parent` for a
 * `validations[]` rule, never before.
 *
 * `null` = nothing to report: the source does not parse (the syntax pass owns
 * that), or it reads no `parent`.
 */
function validationRuleParentIssue(
  objectName: string | undefined,
  ruleName: string,
  slot: 'condition' | 'when',
  source: string,
): string | null {
  if (!readsParentRoot(source)) return null;
  const owner = objectName ? `'${objectName}'` : 'this object';
  return (
    `\`${slot}\` of validation rule '${ruleName}' reads \`parent\`, but the server evaluates a ` +
    `\`validations[]\` rule against \`record\` and \`previous\` only, so \`parent\` is unbound there. ` +
    `The rule can never be evaluated, and the server REFUSES every write it judges — a rule that ` +
    `cannot be evaluated fails closed, seed rows included. The master-detail header is bound as ` +
    `\`parent\` only for a field's own \`readonlyWhen\` and \`requiredWhen\`, on an object with exactly ` +
    `one \`master_detail\`: to lock or require a field on the header's state, write the predicate on ` +
    `that field's \`readonlyWhen\` or \`requiredWhen\` instead. For any other check, read a column ` +
    `${owner} declares (denormalise the header value you need onto ${owner}).`
  );
}

/**
 * [#20078] The master object of an object with exactly ONE `master_detail`
 * relationship — the record the field level binds as `parent` — or `undefined`
 * when there is not exactly one (the #4889 gate above owns that verdict).
 *
 * The literal `.reference` read stays in the argument for the #5017 receiver
 * scan, exactly as in {@link masterDetailCount}.
 */
function singleMasterOf(obj: AnyRec): string | undefined {
  const targets: string[] = [];
  for (const [, def] of fieldEntries(obj)) {
    if (def.type !== 'master_detail') continue;
    const ref = referenceCarrierOf({ reference: def.reference }, 'validate-expressions singleMasterOf');
    if (ref !== undefined && ref.trim() !== '') targets.push(ref.trim());
  }
  return targets.length === 1 ? targets[0] : undefined;
}

/**
 * [#24316] An object's reference fields whose target is a stored-metadata-body
 * table ({@link isStoredMetadataBodyObject}), field → target. A hop through one
 * of them is the read ObjectQL's one-hop loader refuses for both seams that
 * serve a hop, so the lint refuses it where it is written.
 *
 * The literal `.reference` read stays in the argument for the #5017 receiver
 * scan, exactly as in {@link masterDetailCount}. Only the authored carrier is
 * read: a type whose target is implied never implies the family. A `tree`
 * field's authored `reference` cannot name it (the object schema refuses any
 * target but the declaring object); a `user` field's authored `reference` is
 * not refused at parse, so a `user` naming the family is collected too
 * (#24677 measured it).
 */
function storedMetadataBodyReferencesOf(obj: AnyRec): Map<string, string> {
  const out = new Map<string, string>();
  for (const [name, def] of fieldEntries(obj)) {
    if (typeof def.type !== 'string' || !REFERENCE_VALUE_TYPES.has(def.type)) continue;
    const ref = referenceCarrierOf({ reference: def.reference }, 'validate-expressions storedMetadataBodyReferencesOf');
    if (ref !== undefined && isStoredMetadataBodyObject(ref.trim())) out.set(name, ref.trim());
  }
  return out;
}

/**
 * An object's reference fields that declare `referenceNameVisible` and whose
 * target is a table whose row name the table's own read alone serves
 * (`OWN_READ_NAME_OBJECTS`, `@objectstack/spec/kernel`), field → target. The
 * stored-metadata-body tables are left to {@link storedMetadataBodyReferencesOf}:
 * a reference into one is refused outright, and one finding says so.
 */
function ownReadNameVisibleReferencesOf(obj: AnyRec): Map<string, string> {
  const out = new Map<string, string>();
  for (const [name, def] of fieldEntries(obj)) {
    if (typeof def.type !== 'string' || !REFERENCE_VALUE_TYPES.has(def.type) || def.referenceNameVisible !== true) continue;
    const ref = referenceCarrierOf({ reference: def.reference }, 'validate-expressions ownReadNameVisibleReferencesOf')?.trim();
    if (ref !== undefined && OWN_READ_NAME_OBJECTS.has(ref) && !isStoredMetadataBodyObject(ref)) out.set(name, ref);
  }
  return out;
}

/**
 * The advisory for {@link ownReadNameVisibleReferencesOf}: what the key serves
 * for such a target, and why. A warning, never an error: the declaration
 * loads and the id half of the key is served as declared.
 */
function ownReadNameVisibleReferenceMessage(field: string, target: string): string {
  return `\`${field}\` declares \`referenceNameVisible\` and its \`reference\` names '${target}'. `
    + `The name of a row of '${target}' is served by that table's own read alone, so a reader who is refused the `
    + 'row is shown `Record #<id>` in place of its name; the id is served as the key declares. '
    + 'Drop the key, or keep it for the id.';
}

/**
 * [#24316] The refusal of a one-hop read into a stored-metadata-body table, at
 * one of the two sites that serve a hop. It names the reference, the table and
 * the columns read, and never anything a row holds.
 */
function storedMetadataBodyHopMessage(
  site: 'formula' | 'rule',
  field: string,
  target: string,
  columns: string,
): string {
  const consequence = site === 'formula'
    ? 'so this formula reads null on every row'
    : 'so this rule has no verdict and every write it judges is refused';
  const read = celMemberPath('record', field);
  return `${read} is a reference to '${target}', a stored-metadata table, and this ${site} reads `
    + `${columns} through it. A formula or a validation rule never reads through `
    + `a reference into a stored-metadata table: the hop is not read, ${consequence}. Those rows carry stored `
    + 'metadata bodies, which are served only through the metadata API (`GET /api/v1/meta/:type/:name`), '
    + `where the body is projected. Remove the read through \`${field}\`; ${read} alone is the `
    + 'stored id, if the id is what you need.';
}

/**
 * [#24677] The refusal of the declaration every hop above presupposes: a
 * `lookup` or `master_detail` field (or any other type the collector admits)
 * whose `reference` is a stored-metadata-body table
 * ({@link storedMetadataBodyReferencesOf}). The engine never hydrates
 * such a field — `expand` keeps its stored id, and a master-detail `parent`
 * root over a family header stays unbound — so the field saves and never
 * works. It names the field, its type, the target and the rule, and ends on
 * the family's one prescription, as the hook-body and flow-write refusals do.
 *
 * Worded apart from {@link storedMetadataBodyHopMessage} on purpose ("a table
 * of stored metadata", never that message's "a stored-metadata table"), so
 * the hop refusal's pins, which select its findings by that phrase, read the
 * hop refusal alone.
 */
function storedMetadataBodyReferenceMessage(field: string, type: string, target: string): string {
  const consequence = type === 'master_detail'
    ? 'a formula or a validation rule never reads through the field, and this object\'s `parent` root stays '
      + 'unbound, so every write a `parent` rule judges is refused'
    : 'and a formula or a validation rule never reads through the field';
  return `\`${field}\` is a \`${type}\` whose \`reference\` names '${target}', a table of stored metadata. `
    + 'A relationship field may not target a stored-metadata-body table: the engine never '
    + `hydrates one, so \`$expand\` keeps the stored id and never nests the row, ${consequence}. `
    + 'Those rows carry stored metadata bodies, served only '
    + 'through the metadata API (`GET /api/v1/meta/:type/:name`), where the body is projected; to point a '
    + 'record at a metadata item, store its type and name in `text` fields instead. '
    + STORED_METADATA_BODY_PRESCRIPTION;
}

/**
 * [#24410] The refusal of a formula's one-hop read of a field the reference's
 * target does not declare. It opens in the shared validator's `unknown field`
 * words, so the two first-segment and second-segment verdicts read as one
 * family, and names the read, the target and where the field would have to be
 * declared — never on the object carrying the formula.
 *
 * [#24468] The same refusal for a validation rule's hydrated `condition`; only
 * the consequence differs: the rule has no verdict, so every write it judges
 * is refused.
 */
function undeclaredHopFieldMessage(
  site: 'formula' | 'rule',
  objectName: string,
  field: string,
  target: string,
  column: string,
): string {
  const consequence = site === 'formula'
    ? 'so the formula reads null on every row'
    : 'so the rule has no verdict and every write it judges is refused';
  return `unknown field \`${column}\` on \`${target}\`: this ${site} reads it through the reference `
    + `${celMemberPath('record', field)}, and '${target}' declares no field '${column}', ${consequence}. `
    + `Read a field '${target}' declares, or declare '${column}' on '${target}' — not on `
    + `'${objectName}', the object carrying this ${site}.`;
}

/**
 * [#17495] Why a structural condition whose SHAPE is fine is still not
 * authorable: its source is blank. The author-time twin of the gate #17322 put
 * in `AutomationEngine.registerFlow`, spelled the same way against the same
 * imported schema, so `objectstack validate` and `registerFlow` refuse one set.
 *
 * Applied to the SOURCE rather than to the whole value on purpose — the same
 * decision, for the same reason, as the engine's copy: the union would also
 * refuse an envelope carrying no `dialect` or one outside its enum, and both
 * are admitted at this slot (`structuralConditionRefusal`'s docblock, and
 * #4336's ruling), so handing it the whole value would widen this narrowing
 * past what was ruled.
 *
 * Reached only after `structuralConditionRefusal` has cleared the value, so
 * `raw` is bare text or an envelope carrying a string `source`; the `typeof`
 * guard is what makes that precondition local rather than assumed.
 *
 * @returns the refusal and the source to attribute it to, or `undefined` when
 *   the source is non-blank and this rule has nothing to say.
 */
function evaluatedSourceRefusal(raw: unknown): { message: string; source: string } | undefined {
  const source = typeof raw === 'string' ? raw : (raw as { source?: unknown }).source;
  if (typeof source !== 'string') return undefined;
  const verdict = EvaluatedExpressionInputSchema.safeParse(source);
  if (verdict.success) return undefined;
  return { message: verdict.error.issues[0]?.message ?? EVALUATED_EXPRESSION_SOURCE_REQUIRED, source };
}

/**
 * [#32875] The object a computed field is judged on, as the field-formula pass
 * (`judgeFieldFormula` in {@link runStackExpressionPasses}) reads it: the
 * object's name, the fields of it a `label()` can answer on, its fields by
 * name as the registry serves them, and, for a field an `objectExtensions`
 * entry adds, the locator that names the entry.
 */
interface FormulaFieldSite {
  objectName: string | undefined;
  optionFields: string[];
  fieldDefs: Map<string, AnyRec>;
  where?: string;
}

/** Options for {@link runStackExpressionPasses}. */
export interface StackExpressionOptions {
  /**
   * [#22019] The singular metadata type of the per-write snapshot the runtime
   * publish gate is judging (`AuthoringRuleContext.runtimeWriteType`, passed
   * through by this rule's registry entry). ABSENT on `os build`, `os lint`
   * and `os validate`, which run every pass below.
   *
   * On an `object` write exactly FIVE passes judge — every pass over the
   * object's own body — each the build's own call at the build's own position
   * in the walk:
   *
   *  - the field-formula pass over `fields[].expression` — the build's
   *    `validateExpression('value', …)` call, with its warnings and the
   *    unprovisioned-anchor warning on the same key. That is the verdict
   *    `formulas.mdx` says backs both `os build` and metadata registration,
   *    and the save door gave none of it: a formula calling an unregistered
   *    function (`sqrt(record.amount)`) saved with a 200 and read `null` on
   *    every row (#22019);
   *  - [#22032, pass 1] the validation-rule pass over `validations[]` — the
   *    `condition` (with the relationship-traversal checks the rule validator
   *    serves) and the `conditional` rule's `when`, plus the #4763 null-guard
   *    gate over every predicate the rule carries, its nested `then` /
   *    `otherwise` branches included. The same sentence of `formulas.mdx`
   *    covers it, and the door gave none of it either: a rule whose
   *    `condition` called `sqrt` or read a bare `amount` saved with a 200 and
   *    then faulted on every write the rule judged;
   *  - [#22032, pass 2] the field-rule-slot pass over `fields[]` — each of
   *    `requiredWhen` / `readonlyWhen` / `visibleWhen` (and, since #22227, a
   *    deadline's `settledWhen`; `conditionalRequired` left with its tombstone, #25767)
   *    as a `record`-scoped predicate with its root verdict, plus the `parent`
   *    gate (a `readonlyWhen` / `requiredWhen` reading `parent` on an object
   *    without exactly one `master_detail`), the #4811 null-guard gate over
   *    `requiredWhen`, and the #20078 refusal of a `requiredWhen` /
   *    `readonlyWhen` read through a reference field. The same sentence of
   *    `formulas.mdx` covers it, and the door gave none of it either: a
   *    `requiredWhen` reading a bare `amount` saved with a 200, and the server
   *    refuses a write whose requirement it cannot evaluate (ADR-0137 D2);
   *  - [#22032, pass 3] the per-option `visibleWhen` pass over
   *    `fields[].options[]` — each option's predicate on the `record` scope,
   *    plus the #20078 refusal of a read through a reference field. The build
   *    accepts `current_user` there (ADR-0068 D1; the option evaluator binds
   *    it) and refuses it one level up on the field-rule slots, and the door
   *    gives both verdicts as the build gives them. The same sentence of
   *    `formulas.mdx` covers it, and the door gave none of it either: an
   *    option whose `visibleWhen` read a bare `amount` saved with a 200, and
   *    the server's option check cannot evaluate it, so every write that picks
   *    the option is refused (ADR-0137 D2; until #22402 it failed open and the
   *    gate it declares was never enforced). Since
   *    #22157 the pass also refuses a root that option check does not bind
   *    (`parent` above all), at both doors through this same call; since
   *    #22274 a member of `ctx` / `os` it does not fill, and since #22394 a
   *    member of the acting user it does not bind (`current_user.roles`);
   *  - [#22032, pass 4] the object's own `actions[]` pass — each action's
   *    `visible`, and its `disabled` unless that is a boolean literal, as a
   *    `record`-scoped predicate (`checkAction` below). The same sentence of
   *    `formulas.mdx` covers it, and the door gave none of it either: an
   *    action whose `visible` read a bare `amount` saved with a 200, and the
   *    action runtime's fail-closed evaluation then hides the action on every
   *    record. One location differs from the build, never the verdict: an
   *    action ALSO declared in the stack's top-level `actions` is located by
   *    the build at `stack · action …` (the de-duplication in `checkAction`),
   *    while an object write carries no top-level actions, so the door locates
   *    the same predicate at `object '…' · action …`.
   *
   * [#24798] A sixth judges an object write too: the bulk `confirmText`
   * pass over the object's own `listViews` (`bulkConfirmTextIssues`), errors
   * since #25205. On a `view` write that pass is the ONLY one, over the
   * written view's `list` and `listViews` — every other pass reads a
   * collection a view write does not carry.
   *
   * [#24814] An action's copy pass (`actionCopyTemplateIssues`, errors since
   * #25680, a holeless `${…}` sentence included since #25709) judges an object
   * write's own `actions[]`; on a `page` write it is the ONLY pass, over the
   * written page's action rows and inline actions.
   *
   * The passes over the stack's OTHER collections — flows, the top-level
   * `actions`, sharing rules and hooks — read an empty list on an object
   * write. None of them is the object's own body, the object write's snapshot
   * does not carry them, and each is judged at its own type's door; the claim
   * holds by construction rather than by the snapshot's shape.
   *
   * [#33072] On an `object_extension` write exactly ONE pass judges: the
   * field-formula pass over each field the written entry adds (#32875's
   * extension walk, `judgeFieldFormula`), against the extended object as
   * served — the door's live objects with the entry folded in by
   * `objectsAsServed`, the build's own fold — and located at the entry, as the
   * build locates it. [#33154] The same walk judges each validation rule the
   * written entry adds, by the object walk's own rule pass
   * (`judgeValidationRule`), its `record.FIELD` reads resolved against the
   * same served fields (#33216: and a one-hop leaf through a reference an
   * extension adds judged as one through a declared reference), and located
   * at the entry
   * (`object 'T' · objectExtensions[0] · validation 'N'`). On this write the
   * live objects are read without the system columns the registry injects
   * (`stripInjectedSystemColumns`), as the build reads them. The
   * object walk reads an empty list (the carried objects are the universe the
   * field or rule resolves in, not the subject) and so does every other pass;
   * the function returns after the extension walk.
   * A package-wide draft publish (`publishPackageDrafts`) whose drafts depend
   * on a sibling extension draft is refused, because that batch's pending set
   * carries no extension drafts (#33152); publishing the extension first
   * through the per-item door works.
   */
  runtimeWriteType?: string;
  /**
   * [#33494] On an `object_extension` write only: the written entry's target's
   * OTHER packages' published extensions, as the host's registry holds them
   * (`AuthoringRuleContext.storedObjectExtensions`). The door's live target
   * carries their fields as plain fields with no package and no priority, so
   * without them the walk folded the written entry over all of them and served
   * its definition of every name it adds. With them the fold
   * (`objectsAsServed` and `objectExtensionsByTarget`, the build's own) places
   * the written entry among them by priority: a sibling that outranks it is
   * served, and a name they add at the priority that decides it is a tie, left
   * out as the build leaves it out. Read on no other write.
   */
  storedObjectExtensions?: readonly StoredObjectExtension[];
  /**
   * [#32872] Set only by `judgeAuthoredSiteExpression`
   * (`authored-site-expression.ts`), the entry the MCP `validate_expression`
   * tool asks for the gate's verdict on one validation rule or formula field.
   * That caller has already run the shared validator (`validateExpression`)
   * on the same source and answers its findings, codes included, so this walk
   * leaves out that one call at {@link check} and at the field-formula pass
   * and reports every OTHER pass the gate runs there, each its own judge.
   * Absent on every gate run: the walk is byte for byte what it was.
   */
  sharedValidatorRunByCaller?: boolean;
}

/**
 * [#32872] What {@link StackExpressionOptions.sharedValidatorRunByCaller}
 * puts in place of the shared validator's answer: no finding, so the walk's
 * own passes are all that is reported.
 */
const VALIDATOR_RUN_BY_CALLER: Pick<ReturnType<typeof validateExpression>, 'errors' | 'warnings'> = {
  errors: [],
  warnings: [],
};

/**
 * Validate every predicate in the stack. Returns the list of issues (empty =
 * clean). Caller decides how to surface / whether to fail the build.
 */
export function validateStackExpressions(stack: AnyRec): ExprIssue[] {
  return runStackExpressionPasses(stack, {});
}

/**
 * {@link validateStackExpressions} with the runtime publish gate's write type
 * — the one body both run, so the CLI and the door cannot drift apart.
 *
 * [#22019] Kept OFF the package's public entry on purpose: the write type is
 * the gate's private input, read only by this rule's registry entry
 * (`authoring-rules.ts`), and the published `validateStackExpressions(stack)`
 * keeps the signature it always had.
 */
export function runStackExpressionPasses(stack: AnyRec, options: StackExpressionOptions): ExprIssue[] {
  const issues: ExprIssue[] = [];
  // [#30026] How many softened flow-condition warnings {@link check} has
  // served: a flow whose own count moved is one an author is told why of,
  // where the reason is the flow's own (the time-relative note in the flow
  // walk). Two codes are softened that way: `type-mismatch-run-may-fail`, and
  // (#38959 item 4) a `date-text-ordering` warning at a flow condition, which
  // is the date-against-text ordering that used to be served as
  // `type-mismatch-run-may-fail`. No other code is: the date verdicts'
  // `-run-may-fail` arm is an error whatever the outcome, so a sweep of
  // another object does not soften it and there is nothing to explain. (On a
  // non-start node's inert `config.condition` it is graded a warning,
  // #39598, and not counted here: nothing runs that key, so no run's note is
  // owed for it.)
  let runMayFailServed = 0;
  // [#22019] See {@link StackExpressionOptions.runtimeWriteType}: on an object
  // write only the passes over the object's own body judge: the field-formula
  // pass and (#22032) the validation-rule, field-rule-slot, per-option
  // `visibleWhen` and object-action passes. Every loop below over another
  // collection — flows, the top-level `actions`, sharing rules, hooks — reads
  // an empty list under it, so the claim holds by construction rather than by
  // the shape of the snapshot the gate happens to build today.
  const objectWrite = options.runtimeWriteType === 'object';
  // [#33072] On an `object_extension` write exactly ONE pass judges: the
  // extension walk below (#32875: each added field's formula; #33154: each
  // added validation rule), over the written entry, against the extended
  // object as served. Every other loop reads an empty list under it
  // (the object walk and the flows included), and the function returns right
  // after that walk, so the claim holds by construction. See
  // {@link StackExpressionOptions.runtimeWriteType}.
  const extensionWrite = options.runtimeWriteType === 'object_extension';
  // [#33494] The target's other packages' published extensions the door folds
  // the written entry among, by priority. See
  // {@link StackExpressionOptions.storedObjectExtensions}.
  const storedExtensions = extensionWrite ? options.storedObjectExtensions ?? [] : [];
  // [#32872] See {@link StackExpressionOptions.sharedValidatorRunByCaller}.
  const validatorRunByCaller = options.sharedValidatorRunByCaller === true;
  // [#24798] On a `view` write exactly ONE pass judges — the bulk `confirmText`
  // pass over the written view's own list containers ({@link bulkConfirmTextIssues});
  // every other pass reads a collection a view write does not carry, so it
  // returns before them by construction rather than by snapshot shape.
  if (options.runtimeWriteType === 'view') return bulkConfirmTextIssues(stack, { views: true, objects: false });
  // [#24814] On a `page` write exactly ONE pass judges too — the action copy
  // pass over the written page's action rows and inline actions
  // (`validate-action-copy-templates.ts`), whose findings are errors (#25680).
  if (options.runtimeWriteType === 'page') {
    return actionCopyTemplateIssues(stack, { actions: false, objects: false, pages: true });
  }
  // [#37909, ruling P3] On a `translation` write exactly ONE pass judges too —
  // the translated validation-rule messages of the written item
  // (`validate-rule-message-templates.ts`), each a `{{ }}` template over the
  // judged record, against the door's live objects. Every other pass reads a
  // collection a translation write does not carry.
  if (options.runtimeWriteType === 'translation') {
    return ruleMessageTranslationIssues(stack, { atSaveDoor: true, fields: buildFieldIndex(recordsOf(stack.objects)) });
  }
  // [#33154] The extension door hands the objects as the registry SERVES
  // them, and a served definition carries the system columns the registry
  // injects (`created_at`, `owner_id`, …) as declared fields; the build reads
  // the objects as authored. Unstripped, the null-guard gate judged
  // `record.created_at` as a declared nullable field and refused at the door
  // an extension rule `os build` accepts. So on that write each object is read
  // through `stripInjectedSystemColumns` (`@objectstack/metadata-core`, the
  // write path's own strip of exactly those, as `authored-site-expression.ts`
  // reads the served objects), and the indexes re-derive the injected columns
  // themselves, as they do at the build. Every other runtime door keeps the
  // served objects, so its type verdicts on an injected column stand; only an
  // ordering, a `+` or a `-` over the two platform-stamped timestamps leaves
  // the null-guard verdicts (#33246, {@link buildPlatformStampedIndex}).
  if (extensionWrite) stack = { ...stack, objects: recordsOf(stack.objects).map((o) => stripInjectedSystemColumns(o)) };
  const objects = recordsOf(stack.objects);
  // [#30471] The field indexes read the objects as the registry SERVES them,
  // every `objectExtensions` field of any body folded in (`objectsAsServed`,
  // the package's one fold): a `record.FIELD` read of a field a sibling
  // package adds resolves as it does at runtime, and a field no body declares
  // or extends is still unknown. The walk below stays on the declared
  // `objects`, so every finding keeps its declared path. The two indexes that
  // judge a field's DEFINITION (its type, whether it is nullable) leave out a
  // field two packages tie on (`objectsWithoutTiedFields`): which definition
  // the registry serves is registration order, which the stack does not state,
  // so such a field is a known name with no type and no null-guard verdict.
  // The read-attachment index is object-level and an extension carries none.
  const { objects: servedObjects, tied } = objectsAsServed(stack, storedExtensions);
  const typedObjects = objectsWithoutTiedFields({ objects: servedObjects, tied });
  const fieldIndex = buildFieldIndex(servedObjects);
  const attachedOnReadIndex = buildAttachedOnReadIndex(objects);
  // [#41977] Every reader but one types the injected columns, as the door does:
  // the hook traversal index joins them itself.
  const declaredFieldTypeIndex = buildFieldTypeIndex(typedObjects);
  const fieldTypeIndex = buildFieldTypeIndex(typedObjects, servedObjects);
  const multiValueFieldIndex = buildMultiValueFieldIndex(typedObjects);
  const nullableIndex = buildNullableFieldIndex(typedObjects);
  // [#33435] The flow and hook condition sites (and, #34196, the
  // validation-rule and `requiredWhen` sites, see `ruleSiteNullableIndex`) also judge the injected
  // columns a stored row can hold `null` in, and a `beforeInsert` hook the two
  // stamped timestamps, wherever the objects as read do not carry them as
  // fields: at `os build`, so it gives the verdict a runtime door gives over
  // the served objects. Two runtime readers hand authored objects too and
  // judge the same way: the MCP `validate_expression` tool at a flow condition
  // (`judgeAuthoredSiteExpression` strips the injected columns), and a
  // `publish-drafts` batch carrying a draft of the flow's or hook's own object
  // (the pending-draft door: the draft body replaces the served object). Read off the objects as served, a tied field included: a column
  // two packages tie on is carried, so it gets no verdict, as above.
  const flowHookNullableIndex = joinNullableIndexes(nullableIndex, buildInjectedNullableIndex(servedObjects));
  // [#34196] The validation-rule and `requiredWhen` sites judge the same
  // columns, [#41005] the `_sync_` ones included since they were measured
  // `null` there too ({@link buildInjectedNullableIndex}).
  const ruleSiteNullableIndex = flowHookNullableIndex;
  const preStampIndex = buildPreStampIndex(servedObjects);
  // [#41833] object name → its single-valued references a rule-site write can
  // hold empty, each mapped to whether the platform injects it.
  const nullableReferencesFor = nullableReferenceReader(typedObjects, fieldEntries, ruleSiteNullableIndex, multiValueFieldIndex);
  // [#33246] Read at a runtime publish door only: the build passes no write
  // type, so its null-guard verdicts are what they were.
  const platformStampedIndex = options.runtimeWriteType !== undefined
    ? buildPlatformStampedIndex(typedObjects)
    : new Map<string, Set<string>>();
  // [#34194] The same columns where a stamp writes them, for a `beforeInsert`
  // hook that runs after it ({@link buildPreStampIndex}); [#41856] and for
  // every other flow and hook site that reads a stamped row.
  const preStampProvisionedIndex = buildPreStampIndex(servedObjects, true);
  // [#24316] object name → its references into a stored-metadata-body table,
  // read the first time a site of that object serves a hop, or (#24677) when
  // the walk reaches the object's fields, whichever comes first — never before
  // the walk reaches the object, so a carrier the spec cannot read is refused
  // by the pass that owned that verdict before this one existed.
  //
  // [#33216] Two readings, one per question. A HOP (`served`) is planned by
  // the engine over the registered schema, so a site that serves one reads the
  // object as served (`typedObjects`: every `objectExtensions` field folded in,
  // a field two packages tie on left out): a reference an extension adds is
  // refused like a declared one. The object walk's #24677 field verdict judges
  // the object's OWN fields and stays on the declared body, so a field an
  // extension adds is never charged to the object's location.
  // One map holds both readings; a served reading is keyed `served:NAME` (an
  // object name carries no `:`).
  const storedMetadataBodyReferenceIndex = new Map<string, Map<string, string>>();
  const storedMetadataBodyReferencesFor = (objectName: string, served = false): Map<string, string> => {
    const key = served ? `served:${objectName}` : objectName;
    let familyRefs = storedMetadataBodyReferenceIndex.get(key);
    if (!familyRefs) {
      familyRefs = new Map();
      for (const obj of served ? typedObjects : objects) {
        if (obj.name === objectName) familyRefs = storedMetadataBodyReferencesOf(obj);
      }
      storedMetadataBodyReferenceIndex.set(key, familyRefs);
    }
    return familyRefs;
  };
  /**
   * [#24316] Refuse a one-hop read through a reference into a
   * stored-metadata-body table, at the two sites that serve a hop: a
   * validation rule's hydrated `condition` or `when` ({@link check} with
   * `traversalHydration`) and a formula field's `expression`
   * ({@link judgeFieldFormula}). ObjectQL's one-hop loader never reads that
   * hop, so as written the field reads null or the rule refuses every write;
   * this says so where the expression is written, with the prescription.
   */
  const refuseStoredMetadataBodyHop = (
    where: string,
    raw: unknown,
    objectName: string,
    site: 'formula' | 'rule',
  ): void => {
    const source = celSourceOf(raw);
    if (!source) return;
    const traversals = analyzeRelationshipTraversals(source, 'record')?.traversals;
    if (!traversals || traversals.size === 0) return;
    // [#33216] The hop's reference as served: one an extension adds counts.
    const familyRefs = storedMetadataBodyReferencesFor(objectName, true);
    for (const [field, columns] of traversals) {
      const target = familyRefs.get(field);
      if (!target) continue;
      issues.push({
        where,
        message: storedMetadataBodyHopMessage(site, field, target, Array.from(columns, (c) => `'${c}'`).sort().join(', ')),
        source,
        severity: 'error',
      });
    }
  };

  /**
   * [#24410] Refuse a formula's one-hop read of a field the reference's target
   * does not declare (`record.book.name` where the book declares no `name`).
   * ObjectQL's one-hop loader reads only declared columns of the target, so as
   * written the formula reads null on every row; this says so where it is
   * written, at the build and at the object save door alike.
   *
   * [#24468] The two sites that serve a hop share it: a formula field's
   * `expression` ({@link judgeFieldFormula}) and a validation rule's hydrated
   * `condition` or `when` ({@link check} with `traversalHydration`), where the
   * rule has no verdict and refuses every write it judges.
   *
   * Judged against the target's field index — its declared fields and the
   * system columns the platform injects on it, the set the registry carries —
   * and the primary key, which no field map carries and the loader reads.
   *
   * [#33216] The reference itself is read off the hopping object AS SERVED
   * (`typedObjects`), as the engine plans the hop over the registered schema:
   * a lookup an `objectExtensions` entry adds is judged like a declared one,
   * and so is a leaf an extension adds to the target (`fieldIndex` is built
   * over the served objects too). A reference two packages tie on is left
   * out, since which definition the registry serves is registration order. A
   * target outside the stack (or the door's snapshot, which carries the live
   * registry's objects, another package's included) has no index here and is
   * not judged; a hop into the stored-metadata-body family is refused by
   * {@link refuseStoredMetadataBodyHop} and not judged twice.
   */
  const refuseUndeclaredHopField = (
    where: string,
    raw: unknown,
    objectName: string,
    site: 'formula' | 'rule',
  ): void => {
    const source = celSourceOf(raw);
    if (!source) return;
    const analysis = analyzeRelationshipTraversals(source, 'record');
    const traversals = analysis?.traversals;
    if (!traversals || traversals.size === 0) return;
    for (const obj of typedObjects) {
      if (obj.name !== objectName) continue;
      // [#34195] And the references the registry injects that the object as
      // read does not carry (`owner_id`, `created_by` and `updated_by` are
      // `lookup`s to `sys_user`, `organization_id` to `sys_organization`):
      // the engine plans the hop over the served schema, so it serves one
      // through them as through a declared lookup. Measured on the engine: a
      // validation rule reading `record.owner_id.nmae` refused every write
      // ("'sys_user' declares no 'nmae'"), whatever `owner_id` held, and a
      // formula reading it read null on every row, while both doors accepted
      // both. Judged where the target is in the stack or the door's snapshot,
      // as a declared lookup's leaf is; a column the object declares keeps
      // the author's definition.
      const injectedDefs = injectedSystemColumnDefs(obj);
      const injectedReferences = new Set(
        injectedColumnsNotCarried(obj).filter((fname) => referenceTargetOf(injectedDefs[fname] as AnyRec) !== undefined),
      );
      // [#41977] A reference read both through the relationship and as a plain
      // value, or more than one hop deep, is the shared validator's verdict for
      // an injected reference as for a declared one: its hint types both.
      const hopFields: Array<[string, AnyRec]> = [
        ...fieldEntries(obj),
        ...[...injectedReferences].map((fname): [string, AnyRec] => [fname, injectedDefs[fname] as AnyRec]),
      ];
      for (const [field, def] of hopFields) {
        // [#24468] A reference read more than one hop deep is refused whole by
        // the traversal checks; its first column is not judged a second time.
        const columns = analysis?.multiHopFields.has(field) ? undefined : traversals.get(field);
        const target = columns ? referenceTargetOf(def)?.trim() : undefined;
        if (!columns || !target || isStoredMetadataBodyObject(target) || !fieldIndex.has(target)) continue;
        for (const column of [...columns].sort()) {
          if (column === 'id' || fieldIndex.get(target)?.includes(column)) continue;
          issues.push({
            where,
            message: undeclaredHopFieldMessage(site, objectName, field, target, column),
            source,
            severity: 'error',
          });
        }
      }
    }
  };

  /**
   * [#36237] The `list-equality` refusal one hop away: `==` / `!=` between a
   * read of a list-valued field on a hop target (`record.account.labels`) and
   * a scalar, at the same two sites that serve a hop as
   * {@link refuseUndeclaredHopField}. The hop loader hydrates the related
   * row, so the read is the stored list and the comparison answers one
   * constant on every row — the root case's defect, which the shared
   * validator cannot see here because its hint carries the root object's
   * fields only. Its words and code are the root case's
   * (`findHopListEquality`).
   *
   * The reference and its target are read as {@link refuseUndeclaredHopField}
   * reads them (the objects as served); a reference that is itself
   * multi-valued, and a target outside the index or in the stored-metadata
   * family, are not judged.
   */
  const refuseHopListEquality = (where: string, raw: unknown, objectName: string): void => {
    const source = celSourceOf(raw);
    if (!source) return;
    const listLeaves = new Map<string, ReadonlySet<string>>();
    const ownLists = multiValueFieldIndex.get(objectName) ?? [];
    for (const obj of typedObjects) {
      if (obj.name !== objectName) continue;
      for (const [field, def] of fieldEntries(obj)) {
        const target = ownLists.includes(field) ? undefined : referenceTargetOf(def)?.trim();
        const leaves = target && !isStoredMetadataBodyObject(target) ? multiValueFieldIndex.get(target) : undefined;
        if (leaves && leaves.length > 0) listLeaves.set(field, new Set(leaves));
      }
    }
    for (const e of findHopListEquality(source, listLeaves)) {
      issues.push({ where, message: e.message, source: e.source, severity: 'error' });
    }
  };

  /**
   * [#47728] Refuse a read of an address part that no address has
   * (`record.addr.cty`) and, where the expression is the value of the field
   * `valueOf`, one it answers as an optional (`record.addr.?city`).
   */
  const refuseAddressPartReads = (where: string, raw: unknown, objectName: string, valueOf?: string): void => {
    const source = celSourceOf(raw);
    const types = fieldTypeIndex.get(objectName);
    if (!source || !types) return;
    const addressFields = new Set(Object.keys(types).filter((name) => types[name] === 'address'));
    const messages = unknownAddressParts(source, addressFields);
    const unwrapped = valueOf === undefined ? undefined : unwrappedAddressPart(source, addressFields, types[valueOf] !== 'formula');
    for (const message of unwrapped ? [...messages, unwrapped] : messages) {
      issues.push({ where, message, source, severity: 'error' });
    }
  };

  // [#8116] object name → the injected anchors registered with NO storage
  // behind them (non-empty only for ADR-0015 `external` objects). The other
  // half of {@link buildFieldIndex}'s #5378 widening: the anchors ARE
  // addressable — the field-existence pass rightly resolves them — but on a
  // federated object nothing backs them, so a predicate over one silently
  // matches nothing. Existence stays green; provenance warns.
  const unprovisionedIndex = new Map<string, ReadonlySet<string>>();
  for (const obj of objects) {
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    if (!name) continue;
    const anchors = unprovisionedInjectedColumnsFor(obj);
    if (anchors.size > 0) unprovisionedIndex.set(name, anchors);
  }

  /**
   * [#8116] The unprovisioned-anchor warning — the author-time half of the
   * #7865 provenance marker (runtime halves: #7833 / #7859 / #7858). Fires on
   * a `record.<anchor>` / `previous.<anchor>` read where the anchor is an
   * injected system column the platform registers on this `external` object
   * but provisions no storage for.
   *
   * `warning`, not `error`, on the #7219 family's criterion: an error needs a
   * closed oracle, and this pass cannot see the remote table — it knows the
   * anchor has no PLATFORM storage, not what the deployment's remote schema or
   * a runtime plugin might resolve. The runtime degradation is also non-fatal
   * (silently empty results), the class this package reports advisorily; and
   * the security-critical member of the class is already fenced at runtime by
   * the #7859/#7858 guards. An author-DECLARED column of the same name is the
   * author's (`'author'` provenance — it maps a remote column they vouch for)
   * and never enters the index, so the tenant-wall case #7859 protects stays
   * silent here too.
   */
  const warnUnprovisionedAnchors = (where: string, raw: unknown, objectName?: string): void => {
    if (!objectName) return;
    const anchors = unprovisionedIndex.get(objectName);
    if (!anchors) return;
    const source = celSourceOf(raw);
    if (!source) return;
    for (const [field, operand] of collectBoundRecordReads(source)) {
      if (!anchors.has(field)) continue;
      issues.push({
        where,
        message:
          `\`${operand}\` reads '${field}', an injected system column with NO storage behind it: ` +
          `'${objectName}' is an external object (ADR-0015), so the remote database owns its schema ` +
          `and the platform registers this anchor without provisioning a column. The predicate can ` +
          `never match a real value — on SQLite it silently degrades to constant-false (HTTP 200, ` +
          `zero rows, no error). If the remote table really carries this column, declare '${field}' ` +
          `in the object's own fields (mapped through the external binding's columnMap) so the ` +
          `reference resolves to a column you vouch for; otherwise drop the reference, or opt the ` +
          `object out of the injection (\`ownership: 'none'\` for the ownership anchors, ` +
          `\`systemFields: { audit: false }\` for the audit family).`,
        source,
        severity: 'warning',
      });
    }
  };

  /**
   * The #4763 null-guard gate. Wired to exactly those surfaces whose predicates
   * CEL evaluates over a record made **total** for every declared field
   * (`materializeDeclaredFields`, #1871/#4649) — today: object validation rules
   * (`rule-validator.ts`, fail-closed since #4761), lifecycle hook `condition`s,
   * field `requiredWhen` (#4811), and a record-triggered flow's start, edge and
   * `decision` branch conditions (#29026, outcome `run-fails`).
   *
   * Totality is the criterion that can DISQUALIFY a surface: on a total binding
   * `has()` is uniformly true and `!= null` is the fix, while on a SPARSE one
   * `has()` is a genuine guard and `!= null` faults with `No such key` — so
   * pointing this gate at a sparse-bound surface would reject correct metadata
   * and prescribe a fix that breaks it. It is not by itself a licence to cover:
   * since #6454 field `readonlyWhen` is total and still excluded — its widening
   * is a card of its own that nobody has taken (clause 3 of the #4953 ruling).
   * `validate-null-guards.ts` carries the measured evidence table and the
   * per-surface ledger (action predicates, flow conditions, field
   * `readonlyWhen`, sharing rules and `Field.formula` are each excluded there
   * with a traced reason, and the reasons are no longer all the same one). Read
   * it before extending this call.
   */
  const checkNullGuards = (
    where: string,
    subject: string,
    raw: unknown,
    objectName: string | undefined,
    // What THIS surface's runtime does once the predicate aborts. Passed
    // explicitly rather than inferred, because the two possibilities are
    // opposite failures and the message has to name the right one (#4811).
    outcome: NullGuardOutcome = 'fail-closed',
    // [#29026] A flow's flattened bare names and its start condition's proofs.
    scope: Pick<NullGuardOptions, 'bareFields' | 'presumed'> = {},
    // [#33246] At a runtime door, leave out an ordering, a `+` or a `-` over a
    // platform-stamped column ({@link isStampedOperandFinding}). A caller
    // whose predicate can run before the stamp passes `false`.
    // [#33435] `nullable`: the index the site judges against; a flow or hook
    // condition passes `flowHookNullableIndex`, [#34196] a validation rule or
    // `requiredWhen` passes `ruleSiteNullableIndex`. `stampedColumns`: the site
    // also judges the stamped columns the objects as read do not carry
    // ({@link buildPreStampIndex}), as the door judges them over the served
    // objects; first a hook whose events include `beforeInsert`, [#41856] now
    // every flow and hook site. [#34194] Where the row is stamped
    // (`rowIsStamped`), an ordering, a `+` or a `-` over them is left out as
    // the door leaves it out.
    {
      rowIsStamped = true,
      nullable = nullableIndex,
      stampedColumns = false,
      // [#44269] The operands an enclosing `conditional`'s `when` proves
      // non-null (`record.<f>` / `previous.<f>`). No finding, but still in the
      // answer: `when` reads the operand before this predicate runs, so an
      // insert that faults on `previous.<f>` faults there, and that read is
      // the one finding.
      enclosingProofs,
      // [#44585] The operands an enclosing `when` tests on the optional read: no proof, and the message says so.
      optionalTests,
    }: {
      rowIsStamped?: boolean; nullable?: Map<string, Set<string>>; stampedColumns?: boolean; enclosingProofs?: ReadonlySet<string>;
      optionalTests?: ReadonlySet<string>;
    } = {},
    // [#41996] The operands it judged unguarded in this predicate, for the
    // insert-time `previous` passes, which judge an ordering operand of
    // `previous` only where this did not.
  ): string[] => {
    const reported: string[] = [];
    if (!objectName) return reported;
    const nullableFields = new Set([
      ...(nullable.get(objectName) ?? []),
      ...(stampedColumns ? preStampIndex.get(objectName) ?? [] : []),
    ]);
    if (nullableFields.size === 0) return reported;
    const source = celSourceOf(raw);
    if (!source) return reported;
    const stamped = rowIsStamped
      ? new Set([
        ...(platformStampedIndex.get(objectName) ?? []),
        ...(stampedColumns ? preStampProvisionedIndex.get(objectName) ?? [] : []),
      ])
      : undefined;
    for (const finding of findUnguardedNullableOperands(source, { nullableFields, ...scope })) {
      if (isStampedOperandFinding(stamped, finding)) continue;
      reported.push(finding.operand);
      if (enclosingProofs?.has(finding.operand)) continue;
      issues.push({
        where,
        message: nullGuardMessage(
          subject,
          objectName,
          optionalTests?.has(finding.operand) ? { ...finding, optionalTest: true } : finding,
          outcome,
        ),
        source,
        severity: 'error',
      });
    }
    return reported;
  };

  /** ADR-0157 D4: a working-day call at a site the engine loads no calendar for (see `workingDayElsewhereMessage`). */
  const refuseWorkingDayElsewhere = (where: string, raw: unknown): void => {
    const message = workingDayElsewhereMessage(raw);
    if (message) issues.push({ where, message, source: celSourceOf(raw) ?? '', severity: 'error' });
  };

  const objectLabels = labelsByName(typedObjects);
  /** The names of an unknown-field refusal's user sentence; nothing for every other refusal. */
  const unknownFieldText = (
    refusal: { code?: string; params?: object },
    objectName: string | undefined,
  ): Pick<ExprIssue, 'userTextParams'> => {
    if (refusal.code !== 'unknown-field' || !objectName) return {};
    const { field } = refusal.params as { field: string };
    const label = objectLabels.get(objectName);
    return { userTextParams: { field, object: label ?? objectName } };
  };

  const check = (
    where: string,
    raw: unknown,
    objectName?: string,
    scope: 'record' | 'flattened' = 'flattened',
    /**
     * [#13935] Set when the field-rule check has issued a verdict for this
     * site. Bare-reference errors naming a NOWHERE-BOUND root are dropped so
     * the two partitions stay DISJOINT — the invariant this rule's docblock has
     * always asserted, which used to hold for free (every judged root was a
     * `SCOPE_ROOTS` member, and a declared root never trips the bare-reference
     * check) and stops holding for free the moment the judged vocabulary is
     * wider than the baseline. Without it a nowhere-bound root earns BOTH
     * verdicts, one of which is the false `record.<root>` prescription #13935
     * exists to remove.
     *
     * The suppressed set is {@link FIELD_RULE_NOWHERE_BOUND_ROOTS} rather than
     * only the root the verdict NAMED, and the difference shows up when one
     * predicate reaches for two rejected roots. This rule emits one verdict per
     * slot, so with `ctx.locale == 'en' && app.locale == 'en'` the tie-break
     * names `ctx` and `app` would otherwise keep its bare-reference —
     * re-emitting the exact false prescription, on the exact root, that #13935
     * removes. Suppressed, the author fixes `ctx`, re-runs, and `app` earns its
     * own correct verdict: the same one-root-at-a-time iteration this rule
     * already does for two baseline roots. Baseline roots need no entry — being
     * declared in the strict env, they never trip the bare-reference check at
     * all.
     */
    fieldRuleVerdictIssued?: boolean,
    /**
     * [#18682] Opt this ONE site in to the relationship-traversal conflict
     * checks. True only where the traversal is actually SERVED — object
     * validation rules' `condition` and `when`, which ObjectQL's
     * `checkPredicate` and `checkConditional` hydrate (#24512) (a formula
     * `expression`, the other served site, is judged by `judgeFieldFormula`,
     * which does not go through this helper). Everywhere
     * else the checks' prescription ("write `record.<fk>.id`") is false,
     * because nothing hydrates there and the repaired expression would fault;
     * on the fail-open seams that means the rule stops enforcing entirely.
     */
    traversalHydration?: boolean,
    /**
     * Set only where this site's `record` is a row a service serves — an entry
     * of {@link SERVED_ROW_SITES}. There the object's declared read
     * attachments join the field-existence set and their leaves are judged;
     * absent, the site binds the stored row and resolves the object's columns
     * alone, which is every site that does not name one.
     */
    servedRowSite?: ServedRowSite,
    /**
     * [#22228] Roots THIS site binds beyond the platform baseline, handed to
     * the shared validator as `ExprSchemaHint.roots` so a read of one is not
     * refused as a bare field. Only a field's cell formatting rule passes one
     * (`value`, {@link FIELD_FORMATTING_SURFACE_ROOTS}); absent, the call is
     * byte for byte what it was.
     */
    extraRoots?: readonly string[],
    /**
     * [#29904, #29926] What this site's runtime does when the predicate
     * faults, from {@link faultOutcomeOf} — never spelled at a call site.
     * Absent where the ledger declares none.
     */
    faultOutcome?: ExprFaultOutcome,
    /**
     * [#29959, #30025] What a flow site's bare names can hold instead of the
     * field: `variables`, the names its run binds as variables (declared
     * variables, node ids, screen fields, the engine's own), handed to the
     * shared validator as `ExprSchemaHint.flowVariables`, so a bare read of one
     * is not typed as the field it shadows; `unproven`, a node of the flow can
     * bind a name no reader sees (`flowCelRootScope` with no entrance), handed on as
     * `ExprSchemaHint.bareNamesUnproven`, so a bare-name mismatch is the
     * run-may-fail warning, not the declared outcome. Absent, the call is byte
     * for byte what it was.
     */
    flowBare?: FlowBareNames,
    /**
     * [#36167] The source compiles to a query filter rather than being
     * evaluated as CEL (a sharing rule's `condition`), handed to the shared
     * validator as `ExprSchemaHint.filterCompiled`, so the `list-equality`
     * prescription is the membership spelling that lowers there
     * (`record.<field>.contains(…)`).
     * Absent, the call is byte for byte what it was.
     */
    filterCompiled?: boolean,
    /**
     * [#33529] The `events` of a hook whose events include a read event
     * (`beforeFind` / `afterFind`). There the bare-reference finding is worded
     * by {@link readEventBareReferenceMessage}: its generic `record.<name>`
     * rewrite faults on a read event too. Absent, the call is byte for byte
     * what it was.
     */
    readEventHookEvents?: readonly string[],
  ): void => {
    if (raw == null) return;
    // Absent unless this is a served-row site on an object that declares a
    // read attachment.
    const attachedOnRead = objectName && servedRowSite ? attachedOnReadIndex.get(objectName) : undefined;
    // [#41007] On a hook run by read events alone, `record` is the read's
    // request: its `ast` / `options` are read on any target, as on `'*'`.
    const { fields, fieldTypes, multiValueFields } = readEventRecordSchema(readEventHookEvents, {
      fields: objectName ? withAttachedBlocks(fieldIndex.get(objectName), attachedOnRead) : undefined,
      // Field types feed the #1928 tier-4 soundness check, at both scopes: the
      // `record.<field>` read at a `record` site; the bare name and its
      // `record.<field>` / `previous.<field>` read at a flattened one (#29959).
      fieldTypes: objectName ? fieldTypeIndex.get(objectName) : undefined,
      // [#36167] The list-valued fields, so a list compared with a scalar is refused.
      multiValueFields: objectName ? multiValueFieldIndex.get(objectName) : undefined,
    });
    // Spread only when given, so every other site's hint is unchanged.
    const roots = extraRoots ? { roots: extraRoots } : {};
    const res = validatorRunByCaller ? VALIDATOR_RUN_BY_CALLER : validateExpression('predicate', raw as string | { dialect?: string; source?: string },
      objectName
        ? {
          objectName, fields, attachedOnRead, fieldTypes, scope, traversalHydration, ...roots,
          ...(multiValueFields ? { multiValueFields } : {}),
          ...(faultOutcome ? { faultOutcome } : {}),
          ...(flowBare ? { flowVariables: flowBare.variables } : {}),
          ...(flowBare?.unproven ? { bareNamesUnproven: true } : {}),
          ...(flowBare?.timeRelativeSweep ? { timeRelativeSweep: true } : {}),
          ...(filterCompiled ? { filterCompiled: true } : {}),
        }
        : { scope, ...roots });
    for (const e of res.errors) {
      if (fieldRuleVerdictIssued && isBareReferenceToAny(e.message, FIELD_RULE_NOWHERE_BOUND_ROOTS)) continue;
      const message = readEventHookEvents && e.code === 'bare-reference'
        ? readEventBareReferenceMessage(e.params.name, readEventHookEvents) : e.message;
      issues.push({ where, message, source: e.source, severity: 'error', ...unknownFieldText(e, objectName) });
    }
    for (const w of res.warnings) {
      if (w.code === 'type-mismatch-run-may-fail' || (w.code === 'date-text-ordering' && scope === 'flattened')) runMayFailServed++;
      issues.push({ where, message: w.message, source: w.source, severity: 'warning' });
    }
    if (objectName && traversalHydration) refuseStoredMetadataBodyHop(where, raw, objectName, 'rule');
    if (objectName && traversalHydration) refuseUndeclaredHopField(where, raw, objectName, 'rule');
    if (objectName && traversalHydration) refuseHopListEquality(where, raw, objectName);
    if (objectName) refuseAddressPartReads(where, raw, objectName);
    // [#8116] Provenance rides every object-bound predicate this helper
    // validates, whichever scope: the `record`/`previous` roots are explicit
    // in the source, so flattened flow conditions are covered without ever
    // judging a bare identifier.
    warnUnprovisionedAnchors(where, raw, objectName);
    refuseWorkingDayElsewhere(where, raw);
  };

  /**
   * The metadata-walk half: locate the source, then defer to the shared
   * {@link fieldRuleRootIssue} for the verdict and the message.
   *
   * [#13935] Split into a COMPUTE half and a PUSH half. The compute half runs
   * before {@link check} so the claimed root can be handed to it, while the
   * push half still runs after, keeping the emitted order of the two
   * diagnostics exactly as it was — a slot can carry a field-rule verdict AND
   * an unrelated field-existence error, and tests index into that order.
   */
  const fieldRuleRootVerdict = (
    slot: string,
    raw: unknown,
  ): { root: string; message: string; source: string } | null => {
    const source = celSourceOf(raw);
    if (!source) return null;
    const issue = fieldRuleRootIssue(slot, source);
    return issue ? { ...issue, source } : null;
  };

  /**
   * [#46538] The conditions of each line grid column a field group declares
   * (`formColumns`). The group sits on the header, so `headerName` is the
   * object the predicate reads as `parent`; what it may read is
   * {@link gridColumnVisibleWhenIssue}'s. Syntax and functions stay with
   * {@link check}, which gets no object: it would judge `record.FIELD` reads,
   * and this slot binds no `record`. [#46579] The two cell rules take
   * {@link gridColumnCellWhenIssue}, [#47896] which reads the line too: a
   * record of the child object the group's `relatedList` names.
   *
   * The keys of `gridColumn` are read LITERALLY so #5017's source scan checks
   * them against `InlineGridColumnSchema`.
   */
  const judgeGridColumns = (fieldGroup: AnyRec, headerName: string | undefined, locus: string): void => {
    const groupKey = typeof fieldGroup.key === 'string' ? fieldGroup.key : '?';
    const header: GridColumnHeader = {
      name: headerName,
      fields: headerName ? fieldIndex.get(headerName) : undefined,
      types: headerName ? fieldTypeIndex.get(headerName) : undefined,
    };
    const childName = typeof fieldGroup.relatedList === 'string' ? fieldGroup.relatedList.split('.')[0] : undefined;
    const line = {
      name: childName,
      fields: childName ? fieldIndex.get(childName) : undefined,
      columns: fieldGroup.formColumns,
    };
    for (const gridColumn of recordsOf(fieldGroup.formColumns)) {
      const raw: unknown = gridColumn.visibleWhen;
      const columnName = typeof gridColumn.name === 'string' ? gridColumn.name : '?';
      const where = `${locus} · field group '${groupKey}' · column '${columnName}' visibleWhen`;
      const source = celSourceOf(raw);
      const message = source && gridColumnVisibleWhenIssue(source, header);
      if (message) issues.push({ where, message, source, severity: 'error' });
      else check(where, raw, undefined, 'record');
      for (const [slot, cellRule] of [
        ['readonlyWhen', gridColumn.readonlyWhen],
        ['requiredWhen', gridColumn.requiredWhen],
      ] as const) {
        const cellWhere = `${locus} · field group '${groupKey}' · column '${columnName}' ${slot}`;
        const cellSource = celSourceOf(cellRule);
        const cellMessage = cellSource && gridColumnCellWhenIssue(slot, cellSource, { line, header });
        if (cellMessage) issues.push({ where: cellWhere, message: cellMessage, source: cellSource, severity: 'error' });
        else check(cellWhere, cellRule, undefined, 'record');
      }
    }
  };

  /**
   * [#20078] Refuse a field-level predicate that reads THROUGH a reference
   * field, once per reference field per root it binds — see
   * {@link fieldTraversalMessage} for why, and for the prescription per root.
   */
  const refuseFieldTraversal = (
    where: string,
    slot: FieldTraversalSlot,
    raw: unknown,
    holders: readonly FieldTraversalHolder[],
    // [ADR-0113 D1, as amended] `warning` for the one slot whose fault the
    // server answers with the pre-amendment `required` instead of a refusal.
    severity: 'error' | 'warning' = 'error',
  ): void => {
    const source = celSourceOf(raw);
    if (!source) return;
    for (const { root, types, owner } of holders) {
      // `null` when the source does not parse — the syntax pass owns that.
      const traversals = analyzeRelationshipTraversals(source, root)?.traversals;
      for (const [field, related] of traversals ?? []) {
        // `typeof` rather than an own-key test: an inherited name (`constructor`)
        // answers a function here, never a declared type string.
        const fieldType: unknown = types[field];
        if (typeof fieldType !== 'string' || !REFERENCE_VALUE_TYPES.has(fieldType)) continue;
        issues.push({
          where,
          message: fieldTraversalMessage(slot, root, field, fieldType, [...related].sort(), owner),
          source,
          severity,
        });
      }
    }
  };

  /**
   * A declared bare-CEL slot (#4027). No object schema is passed: these slots
   * bind the *screen's own* collected values, not the trigger record's fields, so
   * a field-existence pass would report every field name as unknown.
   *
   * [#29959] `flowCondition` — set for a slot the engine evaluates like an
   * edge (a `decision` branch's `expression`, `builtin/logic-nodes.ts`, over
   * the same run variables): there the trigger record IS flattened in, so the
   * slot is judged by {@link check} exactly as an edge condition is — the
   * object's fields and types, and the flow's declared fault outcome.
   */
  const checkDeclaredPredicate = (
    where: string,
    raw: unknown,
    flowCondition?: {
      readonly objectName: string | undefined;
      readonly faultOutcome: ExprFaultOutcome | undefined;
      readonly flowBare: FlowBareNames;
    },
  ): { refused: boolean } => {
    // [#19961] No `raw == null` early return: whether an absent value is a
    // finding is the resolver's call, not this pass's. It emits absent / `null`
    // only for a `required` ledger slot (a `decision` branch's `expression`),
    // and there it is a refusal — the one `predicateSlotRefusal` gives the
    // other two doors. An early return here answered "valid" for the very
    // value `FlowSchema.parse` refuses, for any caller of
    // `validateStackExpressions` that did not parse first.
    //
    // [#15572] The slot is declared bare CEL TEXT, so a non-string — the
    // `{ dialect, source }` envelope above all — is refused on SHAPE before
    // anything tries to read a source out of it. The refusal is the spec's,
    // shared with the engine's `registerFlow` pass: `error`, because that pass
    // throws, and a shape build refuses must not pass author time.
    //
    // [#17493] The same call refuses a BLANK string too (the resolver emits it
    // for this role). `objectstack validate` meets that value first at its
    // schema step — `FlowSchema.parse` refuses it — so this is the pass that
    // answers for a stack handed to `validateStackExpressions` directly.
    const shapeRefusal = predicateSlotRefusal(raw);
    if (shapeRefusal) {
      issues.push({ where, message: shapeRefusal.message, source: shapeRefusal.source, severity: 'error' });
      return { refused: true };
    }
    if (flowCondition) {
      check(
        where, raw, flowCondition.objectName, undefined, undefined, undefined, undefined, undefined,
        flowCondition.faultOutcome, flowCondition.flowBare,
      );
      return { refused: false };
    }
    const res = validateExpression('predicate', raw as string | { dialect?: string; source?: string });
    for (const e of res.errors) issues.push({ where, message: e.message, source: e.source, severity: 'error' });
    for (const w of res.warnings) issues.push({ where, message: w.message, source: w.source, severity: 'warning' });
    refuseWorkingDayElsewhere(where, raw);
    return { refused: false };
  };

  /**
   * A declared `value` slot (#15137) — the `assignment` node's
   * `assignments.*` and, since #19938, the `create_record` / `update_record`
   * `fields.*`: the slots whose job is to compute a value.
   *
   * The resolver emits ONLY envelope-shaped objects for this role, so anything
   * that arrives is an author declaring an expression. `error`, matching the
   * engine's `registerFlow` throw: build and run time must agree about what
   * registers, and a malformed envelope used to be stored verbatim and rendered
   * by `notify` as JSON with nothing said at any layer.
   *
   * [#34451] `fieldTypes`: the field types of the object the flow's run binds
   * as `record` — the object its conditions are typed against (the start
   * node's `objectName`, else a time-relative flow's swept object) — passed
   * only where that binding holds: a record-triggered flow or a sweep of the
   * typed object, rebinding neither `record` nor `previous` (the caller's
   * `valueEnvelopeFieldTypes`). Handed on
   * as `ExprSchemaHint.flowValueEnvelope`, which lets the date-text verdict
   * family alone reach the envelope, over its `record.<field>` /
   * `previous.<field>` reads: `timestamp(record.<date field>)` faults on the
   * `YYYY-MM-DD` text on every run. The engine's `registerFlow` passes the
   * same hint (`valueEnvelopeRefusals`), so the two doors refuse one set,
   * but for what `flowValueEnvelopeWriteDoor` adds: this is the write door
   * (`os validate`, the runtime publish gate), so a macro variable is typed as
   * an element of its list and a date-text fault beside a macro over a date
   * read is refused here, while `registerFlow` loads a flow stored with one
   * and logs it ([#39107], ruling 7340768551 option B).
   * Absent (no typed object), the call is byte for byte what it was.
   *
   * @returns whether the slot was refused on SHAPE, so the caller can skip the
   *   root judgment (#22565) — a value that is not an envelope has no source to
   *   read roots from.
   */
  const checkDeclaredValue = (
    where: string,
    raw: unknown,
    fieldTypes?: Readonly<Record<string, string>>,
  ): { refused: boolean } => {
    if (raw == null) return { refused: false };
    // `celSourceOf` — not a second read of `.source`: the same helper every
    // other slot in this file locates its finding with.
    const source = celSourceOf(raw) ?? '';
    const shape = FlowValueSlotSchema.safeParse(raw);
    if (!shape.success) {
      // Already prefixed by the spec's own refinement — do not say it twice.
      for (const issue of shape.error.issues) issues.push({ where, message: issue.message, source, severity: 'error' });
      return { refused: true };
    }
    const res = validateExpression(
      'value',
      raw as { dialect?: string; source?: string },
      fieldTypes ? { fieldTypes, flowValueEnvelope: true, flowValueEnvelopeWriteDoor: true } : undefined,
    );
    for (const e of res.errors) {
      const rewrite = fieldTypes && e.code && TYPED_VALUE_ENVELOPE_CODES.has(e.code) ? ` ${SHARED_STEPS_REWRITE}` : '';
      issues.push({ where, message: `${VALUE_ENVELOPE_REFUSAL} ${e.message}${rewrite}`, source: e.source, severity: 'error' });
    }
    for (const w of res.warnings) {
      issues.push({ where, message: w.message, source: w.source, severity: 'warning' });
    }
    refuseWorkingDayElsewhere(where, raw);
    return { refused: false };
  };

  // ── Flows ──────────────────────────────────────────────────────────
  // [#22565] Which flows an entrance opens to the root judgment — read once per
  // stack, because an entrance lives outside the flow it feeds (an action,
  // another flow's `subflow` / `map` node). At the runtime publish gate
  // (`runtimeWriteType` set) the per-write snapshot holds the written flow alone,
  // so no entrance is visible there and the judgment stands down
  // (`perWriteSnapshotEntrance`), by design: a judgment that reads other items of
  // the stack is `objectstack validate`'s, and that snapshot is not widened for
  // it (rulings `5791822697` item 3 and `6104584601`; `flow-cel-root-scope.ts`'s
  // module note). Every other verdict this pass gives at that door is unchanged.
  const runtimeGateWrite = options.runtimeWriteType !== undefined;
  const flowEntrances: ReadonlyMap<string, FlowCelEntrance> =
    objectWrite || runtimeGateWrite ? new Map() : flowCelEntrances(stack, fieldIndex);
  for (const flow of objectWrite || extensionWrite ? [] : recordsOf(stack.flows)) {
    const flowName = typeof flow.name === 'string' ? flow.name : '(unnamed flow)';
    // [#26858] The flow's index in the authored list, for a finding's key path
    // (`recordsOf` hands an array's own members back). A map-form `flows` has
    // no index to spell, so its findings keep `where` alone.
    const flowIndex = Array.isArray(stack.flows) ? stack.flows.indexOf(flow) : -1;
    // `Array.isArray` proves the LIST, never its MEMBERS — the sentence #15742
    // removed from one reader below in this same file. A YAML `nodes:` item
    // left empty deserialises to `null`, and `nodes.find(n => n.type === …)` on
    // the very next line dereferenced it (#15793).
    const nodes = recordsOf(flow.nodes);
    // `edges` is the SAME reader one list over, and #15793 reached only the node
    // lists (#16910). The edge walk below reads `.id` off each member, so a
    // YAML `edges:` item left empty threw a `TypeError` out of a rule
    // contractually typed `(stack) => Issue[]` — the crash `lintFlowPatterns`
    // was filed for, reached through this rule instead, on the same document.
    const edges = recordsOf(flow.edges);
    // The object the flow's conditions are typed against — `record.*` refs and
    // bare names resolve against its fields: the start node's `objectName`
    // (a record-change run's trigger object), else, on a time-relative flow,
    // the object it sweeps. `TimeRelativeTriggerSchema` requires
    // `timeRelative.object`, and `time-relative-trigger.ts` launches each run
    // with a row of that object as `record`, whatever the start node names, so
    // a sweep whose start names no `objectName` is typed against the swept
    // object: its record IS that row.
    const startNode = nodes.find(n => n.type === 'start');
    const startCfg = (startNode?.config ?? {}) as AnyRec;
    const startObject = typeof startCfg.objectName === 'string' ? startCfg.objectName : undefined;
    const triggerKind = resolveFlowTriggerKind(flow);
    const sweep = startCfg.timeRelative && typeof startCfg.timeRelative === 'object' ? startCfg.timeRelative as AnyRec : {};
    const sweepObject = triggerKind === 'time_relative' && typeof sweep.object === 'string' ? sweep.object : undefined;
    const objectName = startObject ?? sweepObject;
    const runMayFailBefore = runMayFailServed;

    // #4347 — every graph in the flow, not just `flow.nodes`/`flow.edges`. An
    // ADR-0031 container keeps a whole sub-graph in its `config`, so the
    // top-level walk validated PART of the flow while reporting on all of it: a
    // predicate written in the wrong dialect inside a `loop` body passed
    // `objectstack validate` and shipped. This is the author-time half of the
    // same traversal the engine's registration pass now does; `scope` names the
    // region so the located message still points at one edge.
    //
    // Handed the COERCED `nodes`, never `flow` raw (#15793). `collectFlowGraphs`
    // declares its input as `FlowNodeParsed[]` — already-parsed nodes — and is
    // transparent about members: it forwards the caller's array and re-exposes
    // that same object. So it neither admits nor rejects a non-record member;
    // passing raw authored metadata is calling it OUT OF CONTRACT, and it then
    // dereferences `node.config` in its own region walk. Coercing only the
    // local `nodes` above does not fix the crash, it relocates it into
    // `packages/spec` — measured. Contract-first the caller is what changes.
    // `edges` is coerced and handed on for the identical reason, never
    // `flow.edges` raw out of the spread: coercing only the local read
    // relocates the crash instead of removing it — measured on #15793 for
    // `nodes`, measured again on #16910 for `edges`.
    const graphs = collectFlowGraphs({
      ...flow,
      nodes: nodes as unknown as FlowNodeParsed[],
      edges: edges as unknown as FlowEdgeParsed[],
    });

    // [#14089] The flattened-scope shadowing pass needs the flow's COMPLETE
    // variable set before any condition is judged, so it is a separate walk over
    // the (already materialized) graph list rather than an interleaved one.
    // That is forced, not stylistic: `seedRunVariables` builds ONE variable map
    // per run, so a name declared by the LAST node is in scope for a condition
    // on the first — collecting as the checking walk goes would make the verdict
    // depend on traversal order. `collectFlowGraphs` is still called once.
    const declaredVariables = collectFlowVariableNames(flow, graphs);

    /**
     * [#22565] The flow CEL ROOT judgment. A root the run does not bind fails
     * that run with `Unknown variable: X`, and before this pass nothing at build
     * said so: `user.id == "u1"` — the run-user spelling formulas, RLS and the
     * client accept — validated clean and faulted at the first evaluation,
     * because flow CEL binds the run's user as `current_user` only.
     *
     * One bound set per flow, built once like `declaredVariables` above and for
     * the same reason (one variable map serves the whole run): the flow's own
     * bindings, the engine's roots and every object's fields — see
     * `flow-cel-root-scope.ts` for the set, and for the flows it stands down on
     * because their run can bind a name the reader cannot see: a node's, or an
     * entrance's (`flowEntrances` above). `error`: the run faults on the root,
     * every time the expression is evaluated.
     */
    const rootScope = flowCelRootScope(
      flow,
      graphs,
      objectName,
      fieldIndex,
      runtimeGateWrite
        ? perWriteSnapshotEntrance()
        : flowEntrances.get(typeof flow.name === 'string' ? flow.name : '') ?? {},
    );

    /**
     * [#22565] Refuse each root `raw` reads that the flow does not bind.
     *
     * @param from the index in `issues` this site's own findings start at — a
     *   flattened-scope near-miss warning `check()` pushed there about a root
     *   refused here is withdrawn ({@link isFlattenedNearMissFor}).
     * @param role a `value` slot's plain string is a literal, so only its CEL
     *   envelope is read; a predicate slot is CEL as a string too.
     * @param nodeNames what the node binds for this slot alone
     *   ({@link createRecordItemNames}).
     */
    const refuseUnboundRoots = (where: string, raw: unknown, from: number, role: 'predicate' | 'value', nodeNames: readonly string[] = []): void => {
      if (role === 'value' && !(raw && typeof raw === 'object' && (raw as AnyRec).dialect === 'cel')) return;
      const source = celSourceOf(raw);
      if (!source) return;
      const scope = flowCelRootScopeWith(rootScope, nodeNames);
      const unbound = unboundFlowCelRoots(source, scope);
      if (unbound.length === 0) return;
      const refused = unbound.map((unboundRoot) => unboundRoot.root);
      for (let i = issues.length - 1; i >= from; i--) {
        const issue = issues[i]!;
        if (issue.severity === 'warning' && isFlattenedNearMissFor(issue.message, refused)) issues.splice(i, 1);
      }
      for (const unboundRoot of unbound) {
        issues.push({ where, message: unboundFlowCelRootMessage(unboundRoot, scope), source, severity: 'error' });
      }
    };

    /**
     * [#29026] The null-guard gate on this flow's start, edge and `decision`
     * branch conditions — on a RECORD-TRIGGERED flow only, the one entrance
     * that makes the run's `record` / `previous` total
     * (`record-change-trigger.ts` `buildContext`); `validate-null-guards.ts`'s
     * ledger, flow row, carries the measurements behind each choice here.
     *
     *  - Bare names: the run flattens the record's fields, nulls included, to
     *    top level wherever no variable holds the name, so a bare `budget` IS
     *    `record.budget` — judged only while the flow's bound set is provable
     *    (`rootScope`: no node can bind a name the reader cannot see) and the
     *    name is not a declared variable or node id, which win. The names the
     *    engine binds over the flattening (`previous`, and `vars` /
     *    `current_user` in `celScope`) are never the field.
     *  - The start condition gates every run before any node, so what it
     *    proves non-null is presumed at every edge and branch downstream.
     *  - Outcome `run-fails`: the condition throws, the run fails, and the
     *    trigger isolates the write that fired it.
     */
    const nullGuardObject = triggerKind === 'record_change' ? objectName : undefined;
    // [#29926] The ledger's flow rows: `run-fails` on a record-triggered flow,
    // for both verdicts, and on a time-relative sweep of the typed object
    // (#29959; the null-guard twin stays on record-triggered flows, the one
    // entrance that binds `previous` too); nothing declared on any other flow.
    // The sweep's object is `timeRelative.object` and nothing else: the schema
    // requires the key, and a descriptor without it never binds
    // (`flow-time-relative-descriptor-invalid`), so no run of such a flow
    // binds a row of the typed object and none is declared. The typed object
    // is the swept one wherever the start names no `objectName` (above).
    const flowFaultOutcome = faultOutcomeOf({
      kind: 'flow condition',
      triggerKind,
      sweepsTypedObject: sweepObject !== undefined && sweepObject === objectName,
    });
    // [#34451] The value envelopes' typing holds on the same flows: where the
    // run's `record` IS a row of the typed object — the flows a condition has
    // a proven outcome on — and only while the flow rebinds neither root the
    // typing reads (`celScope` spreads the run's variables over the context,
    // so an assigned or output `record` / `previous` is what an envelope
    // reads): `record` by any row of `collectFlowVariableNames` (a declared
    // one too), `previous` by a NODE row only — the collector asked without
    // `flow.variables` — since `seedRunVariables` sets `previous` over a
    // declared variable of that name. Elsewhere (an inbound hook, a schedule,
    // a flow with no trigger of its own that a parent's `subflow` / `map` or a
    // caller starts) `record` holds whatever the entrance handed the run, and
    // the envelope is judged untyped. A flow with its own record trigger or
    // sweep stays typed even when a parent also starts it: its own entrance
    // still hands it the typed row on every run it starts, so the verdict
    // stands, and its sentence names the rewrite ({@link SHARED_STEPS_REWRITE};
    // ruling 7023700548). The engine's `registerFlow` judges the same set
    // (`flow-registration-checks.ts` `flowRebindsRunRowRoots`).
    const valueEnvelopeFieldTypes = flowFaultOutcome !== undefined && objectName
      && !declaredVariables.has('record')
      && !collectFlowVariableNames({}, graphs).has('previous')
      ? fieldTypeIndex.get(objectName)
      : undefined;
    // [#29959] The names the run binds over the flattening — its declared
    // variables and node ids, and the engine's own — which a bare read holds
    // instead of the field: the type check never types them as the field.
    // [#30025] A screen's declared field names too: a resume lands the
    // collected values under their plain names, over the flattened field. And
    // where a NODE of the flow can bind a name no reader sees (an open binder
    // such as `script` / `connector_action` / `wait` / `subflow` / `map`, or a
    // screen with no input contract), a bare name is not proven to be the field
    // at all: the type verdict stands down to the run-may-fail warning on it.
    // The judge is `flowCelRootScope`'s own, read with no entrance: an entrance
    // whose record is not in hand (and the runtime publish gate's per-write
    // snapshot, which sees none) changes which record `record.<name>` and the
    // bare name both read, not whether a node rebinds the bare name, so it
    // moves neither verdict here — while the null-guard twin keeps standing
    // its bare names down on the whole `rootScope`, as before.
    const screenFields = collectScreenFieldNames(graphs);
    const flowBare: FlowBareNames = {
      variables: [...new Set([...declaredVariables, ...screenFields, ...FLOW_ENGINE_BOUND_NAMES])],
      unproven: !flowCelRootScope(flow, graphs, objectName, fieldIndex).provable,
      // [#30250] No write fires a sweep's run: `time-relative-trigger.ts` starts
      // one per row it finds. The validator reads it only under `run-fails`.
      timeRelativeSweep: triggerKind === 'time_relative',
    };
    const nullGuardBare = new Set<string>();
    if (nullGuardObject && rootScope.provable) {
      for (const name of flowHookNullableIndex.get(nullGuardObject) ?? []) {
        if (!declaredVariables.has(name) && !screenFields.has(name) && !FLOW_ENGINE_BOUND_NAMES.has(name)) {
          nullGuardBare.add(name);
        }
      }
    }
    const startConditionSource = nullGuardObject ? celSourceOf(startCfg.condition) : undefined;
    const nullGuardPresumed = startConditionSource
      ? provenNonNullKeys(startConditionSource, { bareFields: nullGuardBare })
      : new Set<string>();
    const checkFlowNullGuards = (where: string, raw: unknown, afterStart: boolean): void => {
      if (!nullGuardObject) return;
      // [#41856] The two stamped columns too: the door judges them at every
      // flow site over the served object, leaving out only an ordering, a `+` or
      // a `-` over the current row's column. [#41980] A `record-before-create` flow is no
      // exception: the trigger registers its hook with no priority, so it runs
      // after the stamp, and the condition read both columns valued on a
      // member, a system and a context-less write. A bare spelling is not added to
      // `nullGuardBare`: the door's per-write snapshot judges no bare name.
      checkNullGuards(where, where, raw, nullGuardObject, flowFaultOutcome, {
        bareFields: nullGuardBare,
        ...(afterStart ? { presumed: nullGuardPresumed } : {}),
      }, { nullable: flowHookNullableIndex, stampedColumns: true });
    };

    /**
     * [#14089] The one bare-identifier case a flattened flow scope may not stay
     * silent about: a name bound as BOTH a declared flow variable and a field on
     * the bound object. The variable wins at runtime and nothing says so, which
     * is why the diagnostic exists; every other bare identifier here is the form
     * the platform's own contract and canon teach, and is deliberately NOT
     * judged. Severity `warning` — see `flow-variable-scope.ts` for the ruling,
     * the measured mechanism, and the oracle's known blind spot.
     */
    const warnShadowedFieldReads = (where: string, raw: unknown): void => {
      if (!objectName) return;
      const celSource = celSourceOf(raw);
      if (!celSource) return;
      for (const shadowed of shadowedFieldReads(celSource, declaredVariables, fieldIndex.get(objectName) ?? [])) {
        issues.push({
          where,
          message: shadowedFieldMessage(shadowed, objectName),
          source: celSource,
          severity: 'warning',
        });
      }
    };

    /**
     * [#15662] A STRUCTURAL condition (`config.condition` on a node,
     * `edge.condition`) refused on SHAPE before anything reads a source out of
     * it. The refusal is the spec's, shared with the engine's `registerFlow`
     * pass: `error`, because that pass throws, and a shape build refuses must
     * not pass author time.
     *
     * ⚠️ Deliberately NOT `predicateSlotRefusal`, which the declared-slot arm
     * above uses. A ledger `predicate` slot is declared `z.string()`; neither
     * structural slot is — `FlowEdgeSchema.condition` is
     * `EvaluatedExpressionInputSchema` (#15807), so an envelope is the shape
     * the parse itself produces, and a node's `config` is an open `z.record`
     * that passes one through verbatim. Both are admitted here; a value that
     * is neither text nor an envelope carrying a string `source` is not,
     * because the evaluator reads it as an EMPTY condition and answers a
     * silent `false` — since #15807 that includes an `ast`-only envelope, which
     * the edge schema refuses one tier earlier and which this pass is the only
     * producer-side gate for on `config.condition`.
     *
     * [#17495] SECOND gate, after the shape one and before the CEL one — the
     * author-time half of the refusal #17322 landed in `registerFlow`. The
     * source must be non-blank. `structuralConditionRefusal` admits every
     * string by design, so a whitespace-only `config.condition` cleared the
     * shape gate and then cleared `validateExpression` too (it trims, and reads
     * a blank source as "not authored") — this pass reported NOTHING for
     * exactly the value `registerFlow` now throws on. The author ran
     * `objectstack validate`, got a clean bill, deployed, and the flow stopped
     * registering behind one `warn` line; on a `start` node that key is the
     * TRIGGER GATE, so the whole flow is gated shut.
     *
     * The rule is the edge door's own `EvaluatedExpressionInputSchema`,
     * IMPORTED — not a second hand-written notion of "blank". That is the drift
     * #15662 built one shared refusal to prevent, and the route `registerFlow`
     * took for the same reason; the sentence comes from the schema too, so the
     * two doors cannot answer differently.
     *
     * @returns whether the slot was refused, so the caller can skip the
     *   value-reading passes that would otherwise re-report it as an empty one.
     */
    const checkStructuralCondition = (where: string, raw: unknown): { refused: boolean } => {
      if (raw == null) return { refused: false };
      const shapeRefusal = structuralConditionRefusal(raw);
      if (shapeRefusal) {
        issues.push({ where, message: shapeRefusal.message, source: shapeRefusal.source, severity: 'error' });
        return { refused: true };
      }
      const blankRefusal = evaluatedSourceRefusal(raw);
      if (blankRefusal) {
        issues.push({ where, message: blankRefusal.message, source: blankRefusal.source, severity: 'error' });
        return { refused: true };
      }
      return { refused: false };
    };
    /**
     * [#39598 N1] A non-start node's `config.condition` is inert
     * (`flow-inert-node-condition`): no executor reads it, so nothing runs it
     * and nothing fails on it. The date verdicts (`date-arithmetic*`,
     * `date-number-ordering*`, `date-operand-mismatch*`, `date-text-arithmetic*`,
     * `date-text-call*`)
     * are errors at every flow site that declares no outcome, so on that key
     * `due_date > 5` failed the build over a predicate nothing evaluates. They
     * take the grade the `type-mismatch` verdict takes there (the ledger's
     * "the same warning" row): a warning, for the whole family at once. Asked
     * of the validator by code under the hint `check` hands it, then matched
     * to the findings `check` pushed from `from` on by their message.
     */
    const gradeInertDateVerdicts = (from: number, raw: unknown): void => {
      if (!objectName || validatorRunByCaller || issues.length === from) return;
      const multiValueFields = multiValueFieldIndex.get(objectName);
      const res = validateExpression('predicate', raw as string | { dialect?: string; source?: string }, {
        objectName,
        fields: withAttachedBlocks(fieldIndex.get(objectName), undefined),
        fieldTypes: fieldTypeIndex.get(objectName),
        scope: 'flattened',
        ...(multiValueFields ? { multiValueFields } : {}),
        flowVariables: flowBare.variables,
        ...(flowBare.unproven ? { bareNamesUnproven: true } : {}),
        ...(flowBare.timeRelativeSweep ? { timeRelativeSweep: true } : {}),
      });
      const dateVerdicts = new Set(res.errors.filter((e) => INERT_DATE_VERDICT_RE.test(e.code)).map((e) => e.message));
      for (let i = from; i < issues.length; i++) {
        const issue = issues[i];
        if (issue.severity === 'error' && dateVerdicts.has(issue.message)) issues[i] = { ...issue, severity: 'warning' };
      }
    };

    // [#28054] The flow's OWN text slots — `successMessage` / `errorMessage`,
    // which the engine renders at the run's terminal exit — judged by the same
    // two checks `registerFlow` runs on them, the node text slots' pair below:
    // the spec's one single-brace judge, then the `template` compile. A
    // finding carries the flow key's path (`flows[0].successMessage`).
    for (const slot of flowTextSlotSources(flow)) {
      // `flow 'NAME' successMessage` — the key, not the label, so the word `flow` is said once.
      const slotWhere = `flow '${flowName}' ${slot.path}`;
      const path = flowIndex >= 0 ? { path: `flows[${flowIndex}].${slot.path}` } : {};
      const tokenRefusal = textSlotTemplateRefusal(slot.source);
      if (tokenRefusal !== undefined) {
        issues.push({ where: slotWhere, message: tokenRefusal, source: slot.source, severity: 'error', ...path });
        continue;
      }
      for (const e of validateExpression('template', slot.source).errors) {
        issues.push({ where: slotWhere, message: e.message, source: e.source, severity: 'error', ...path });
      }
    }

    for (const graph of graphs) {
      const at = graph.scope ? `flow '${flowName}' · ${graph.scope}` : `flow '${flowName}'`;
      // `recordsOf`, not `as unknown as AnyRec[]` (#15793). A NESTED region's
      // node list is only `Array.isArray`-checked by `collectFlowGraphs` before
      // it becomes a graph, so this list carries the producer's word about its
      // members and not a check. The top-level graph is clean by the coercion
      // at the call site above; this is the same decision made once more where
      // that guarantee stops, through the file's one home for it.
      for (const node of recordsOf(graph.nodes)) {
        const cfg = (node.config ?? {}) as AnyRec;
        // [#27828] Each site below names the key it judged beside its `where`;
        // after the walk, this node's findings carry that key path (see the
        // stamp at the end of this body).
        const nodeFirst = issues.length;
        const nodeSlotKeys = new Map<string, string>();
        const nodeCondWhere = `${at} · node '${node.id}' (${node.type}) condition`;
        nodeSlotKeys.set(nodeCondWhere, 'config.condition');
        if (!checkStructuralCondition(nodeCondWhere, cfg.condition).refused) {
          const from = issues.length;
          // [#29926] The outcome only on the trigger gate: on any other node the
          // key is inert (see the null-guard call below), so nothing fails there.
          const isTriggerGate = node.type === 'start' && graph.path.length === 0;
          check(
            nodeCondWhere, cfg.condition, objectName, undefined, undefined, undefined, undefined, undefined,
            isTriggerGate ? flowFaultOutcome : undefined, flowBare,
          );
          if (!isTriggerGate) gradeInertDateVerdicts(from, cfg.condition);
          warnShadowedFieldReads(nodeCondWhere, cfg.condition);
          refuseUnboundRoots(nodeCondWhere, cfg.condition, from, 'predicate');
          // [#29026] The start node's is the trigger gate; on any other node
          // the key is inert (`flow-inert-node-condition` says so) and judging
          // it would only add a second finding about a predicate nothing runs.
          if (isTriggerGate) checkFlowNullGuards(nodeCondWhere, cfg.condition, false);
        }

        // Descriptor-declared expression slots (#4027). Before this, the traversal
        // hardcoded `condition` and assumed every other node string was a `{var}`
        // template — so `screen.fields[].visibleWhen`, declared bare CEL since
        // #3304, was validated by nobody and #3528 shipped a template-dialect
        // predicate through compile, validate and run time in silence.
        // A `predicate` slot is checked as bare CEL, and a `value` slot's
        // envelope by its own rule (`checkDeclaredValue`) — the two roles the
        // ledger has since #19939 retired the single-brace one with the
        // `loop` / `map` `collection` it recorded.
        const nodeType = typeof node.type === 'string' ? node.type : '';
        // [#20316] What the node's executor needs its `config` to carry — a key
        // its contract requires, left out, and a `decision` branch list it
        // cannot read. The spec's one judge, the same call `FlowSchema.parse`
        // makes (and `registerFlow` meets through that parse), so a stack
        // handed to `validateStackExpressions` without a parse in front of it
        // is held to the same bar. `error`: the flow would register and then
        // refuse — or, for a branch with no label, misroute — every run.
        const configRefusals = flowNodeConfigRefusals(nodeType, node.config)
          // A `script`'s `function` stays the callable check's below (#1870,
          // #4343): this pass may be handed a pre-conversion source, and that
          // check reads what such a source spells — the `functionName` alias,
          // the retired dispatch keys — and names each, where the judge would
          // only see `function` absent. Since the judge also refuses a key a
          // `script`'s contract does not declare (#21982), it would name that
          // same `functionName` alias undeclared too, so that one refusal is
          // the callable check's as well: the pass keeps the pre-conversion
          // tolerance it declares. Every other undeclared key stays refused.
          // (#47329) A step that carries its script in `body` needs no
          // callable, so what the judge says of `function` beside it stands.
          .filter((configRefusal) => !(nodeType === 'script' && (
            (configRefusal.path === 'function' && cfg.body == null)
            || (configRefusal.code === 'node-config-refused-by-contract' && configRefusal.path === 'functionName')
          )));
        for (const configRefusal of configRefusals) {
          const configWhere = `${at} · node '${node.id}' (${nodeType}) config.${configRefusal.path}`;
          nodeSlotKeys.set(configWhere, `config.${configRefusal.path}`);
          issues.push({
            where: configWhere,
            message: configRefusal.message,
            source: configRefusal.source,
            severity: 'error',
          });
        }
        // [#27968] Handed the node, the ledger reaches a slot rooted in a
        // sibling block too — a `connector_action` node's
        // `connectorConfig.input` — and names the block it is in.
        for (const found of resolveFlowNodeExpressions(nodeType, cfg, node)) {
          const slotWhere = `${at} · node '${node.id}' (${nodeType}) ${found.entry.label} at ${found.block}.${found.path}`;
          nodeSlotKeys.set(slotWhere, `${found.block}.${found.path}`);
          // [#15137] `value` slots are checkable too, by their own rule — see
          // `checkDeclaredValue`. Not shadowing-checked: the shadow diagnostic is
          // about a bare identifier resolving to a variable instead of a field,
          // and a value envelope is evaluated in the flow-variable scope by
          // design — there is no field reading to displace.
          if (found.entry.role === 'value') {
            const from = issues.length;
            // A `create_record` over a list computes `fields` per item, with the
            // item bound; its `collection` is evaluated before there is one.
            const nodeNames = found.path.startsWith('fields.') ? createRecordItemNames(node) : [];
            if (!checkDeclaredValue(slotWhere, found.value, valueEnvelopeFieldTypes).refused) {
              refuseUnboundRoots(slotWhere, found.value, from, 'value', nodeNames);
            }
            continue;
          }
          if (found.entry.role !== 'predicate') continue;
          const slotFrom = issues.length;
          // [#15572] A slot refused on SHAPE gets no second diagnostic: the
          // shadowing warning is about which scope a CEL source resolves in,
          // and a value that is not CEL text has no source to resolve.
          // [#29959] A `decision` branch is evaluated like an edge, so it is
          // judged like one: the object's field types and the flow's outcome.
          const branchCondition = nodeType === 'decision' ? { objectName, faultOutcome: flowFaultOutcome, flowBare } : undefined;
          if (checkDeclaredPredicate(slotWhere, found.value, branchCondition).refused) continue;
          // [#14288] The shadowing warning is about the SCOPE an expression is
          // evaluated in, not about which key it was authored under — so it
          // belongs on every `predicate` slot the ledger declares, not just the
          // two hardcoded `condition` keys #14089 reached. Measured on the
          // engine before it was extended here, because "same scope" is the
          // whole premise and a narrower per-node scope would have made this
          // call site a false positive:
          //
          //  • `seedRunVariables` builds ONE map per run (`engine.ts`, declared
          //    variables first, then the record's fields only where nothing is
          //    bound yet) and it threads UNCHANGED into every node executor —
          //    `execute()` seeds it, `executeNode` passes it down, and
          //    `executor.execute(node, variables, context)` hands that same Map
          //    object over. No clone, no narrowing, anywhere on the path.
          //  • `decision.conditions[].expression` (`builtin/logic-nodes.ts`)
          //    evaluates against that very parameter — literally the same Map
          //    a node `condition` is judged against.
          //  • `screen.fields[].visibleWhen` (`refuseInvalidScreenInput`)
          //    evaluates against `run.variables` — the persisted snapshot of
          //    the same seeded map — with the SUBMITTED bag overlaid. A
          //    superset, so the shadow still reaches it: the overlay carries
          //    the screen's own collected values, never the bound record's
          //    field, so it can never hand back a field the variable displaced.
          //
          // Same `declaredVariables` set, same severity, no new rule id: this
          // moves no accept set and judges no bare identifier for being bare
          // (the 2026-09-01 option-C ruling's letter).
          warnShadowedFieldReads(slotWhere, found.value);
          // [#22565] The same scope again, judged for roots the run cannot bind.
          refuseUnboundRoots(slotWhere, found.value, slotFrom, 'predicate');
          // [#29026] A `decision` branch is evaluated by the engine's
          // `evaluateCondition`, like an edge. The other `predicate` slots
          // (a screen field's `visibleWhen`) fault into another outcome, which
          // nobody has measured, so they are not judged here.
          if (nodeType === 'decision') checkFlowNullGuards(slotWhere, found.value, true);
        }
        // [#19939] The `{…}` template dialect is retired from the value slots
        // (the C half of #11182 ruling D, which this replaced: until then a
        // template EXPRESSION here drew a `warning` pointing at the CEL value
        // envelope). A literal that still spells it is refused at `error` —
        // the one judge `registerFlow` calls on the same config
        // (`flowNodeValueTemplateRefusals`), walking the ledger's `value` slots
        // and the two legacy `assignment` shapes, so build and registration
        // give one verdict, and each refusal names the token's CEL spelling.
        for (const templateRefusal of flowNodeValueTemplateRefusals(nodeType, cfg, node)) {
          const templateWhere = `${at} · node '${node.id}' (${nodeType}) ${templateRefusal.label} at ${templateRefusal.block}.${templateRefusal.path}`;
          nodeSlotKeys.set(templateWhere, `${templateRefusal.block}.${templateRefusal.path}`);
          issues.push({
            where: templateWhere,
            message: templateRefusal.message,
            source: templateRefusal.source,
            severity: 'error',
          });
        }
        // [#22110] The TEXT slots (a notify `title` / `message` and, since
        // #19939, its `actionUrl` and an http `url` and each `headers` value, a
        // screen `title` / `description`, an `end` `message`) render ADR-0032 §3's
        // `{{ }}` holes. The same two checks `registerFlow` runs on the same
        // config, in the same order: a single-brace token left from the 17.x
        // dialect is refused with its hole spelling (the spec's one judge),
        // and a slot carrying none is compiled as the `template` it is — a
        // hole holding logic or an unknown formatter is an `error` here, not a
        // throw at the node mid-run.
        for (const slot of flowNodeTextSlotSources(nodeType, cfg)) {
          const slotWhere = `${at} · node '${node.id}' (${nodeType}) ${slot.label} at config.${slot.path}`;
          nodeSlotKeys.set(slotWhere, `config.${slot.path}`);
          const tokenRefusal = textSlotTemplateRefusal(slot.source);
          if (tokenRefusal !== undefined) {
            issues.push({ where: slotWhere, message: tokenRefusal, source: slot.source, severity: 'error' });
            continue;
          }
          for (const e of validateExpression('template', slot.source).errors) {
            issues.push({ where: slotWhere, message: e.message, source: e.source, severity: 'error' });
          }
        }
        // #1870 — a `script` node must name a callable (`config.function`,
        // #4343) or carry its script (`config.body`, #47329). A node without one
        // is a silent no-op that otherwise passes build. (Function *existence*
        // isn't checkable here — functions are code, not serialized into the
        // artifact — so this is a structural check; the runtime verifies the
        // named function is actually registered.)
        if (node.type === 'script') {
          // `function` is canonical; a pre-parse source may still carry the
          // `functionName` alias during the protocol-17 window, until the
          // 'flow-node-script-config-aliases' conversion (#3796) canonicalizes it.
          const fn =
            (typeof cfg.function === 'string' ? cfg.function.trim() : '') ||
            (typeof cfg.functionName === 'string' ? cfg.functionName.trim() : '');
          // A source that predates #4343 may still carry a retired dispatch key.
          // Naming it beats the generic "no callable": these ARE what the author
          // wrote, and each has a different replacement. The schema tombstones
          // carry the full prescription; this is the one-line version at lint.
          const action = typeof cfg.actionType === 'string' ? cfg.actionType.trim() : '';
          const retired = ['actionType', 'template', 'recipients', 'variables', 'script']
            .filter((k) => cfg[k] != null);
          // The first retired key the author wrote, or the `function` to write.
          nodeSlotKeys.set(`${at} · node '${node.id}' (script) callable`, `config.${retired[0] ?? 'function'}`);
          if (retired.length > 0) {
            issues.push({
              where: `${at} · node '${node.id}' (script) callable`,
              message:
                `script node carries \`${retired.map((k) => `config.${k}`).join('`, `')}\` — retired in ` +
                `@objectstack/spec 17, which made \`script\` a call to a registered function. ` +
                `The built-in 'email'/'slack' actions were logger-backed ` +
                `stubs that delivered nothing, and inline \`config.script\` was never executed (an inline script is \`config.body\` now). ` +
                (action && action !== 'invoke_function' && !['email', 'slack'].includes(action)
                  ? `\`actionType: '${action}'\` named a registered function — move it to \`function: '${action}'\`. `
                  : `Use a \`notify\` node for mail, a \`connector_action\` (Slack connector) or \`http\` node ` +
                    `for Slack, and a registered function for logic. `) +
                // #6856 route D (maintainer-ruled), reworded under #9529 and #9591: the
                // house sentence names the TOOL's behaviour, never the retired key's
                // fate — "rewrite it" read two ways over a branch that DELETES the key
                // (template/recipients/variables/script) — and claims no more than the
                // tool does: the default run lists, `--write` writes only the edits it
                // can prove. Plain-quoted (not a template literal)
                // so this site is a member of `retired-key-migrate-sentence.test.ts`'s
                // widened scan (#7030) on the same textual shape as the spec corpus — no
                // interpolation lives in this clause, so nothing is lost switching quote style.
                'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.',
              source: JSON.stringify({ id: node.id, type: node.type, config: cfg }),
            });
          } else if (!fn && cfg.body == null) {
            issues.push({
              where: `${at} · node '${node.id}' (script) callable`,
              message:
                `script node declares no \`function\` and no \`body\` — it would do nothing at runtime. ` +
                `Write the script in \`body\` (\`{ language: 'js', source: '…' }\`), or name a registered ` +
                `function (\`function: 'my_fn'\`, registered via \`defineStack({ functions })\`).`,
              source: JSON.stringify({ id: node.id, type: node.type, config: cfg }),
            });
          }
        }
        // [#27828] A top-level node's findings also carry the judged slot's key
        // path, the #26858 edge shape (`flows[0].nodes[1].config.fields.status`),
        // indexed over the list the author wrote (the coerced one drops `null`
        // members and would renumber). A nested region's node keeps `where`, as
        // its edges do.
        const nodeIndex = flowIndex >= 0 && graph.path.length === 0 && Array.isArray(flow.nodes)
          ? flow.nodes.indexOf(node)
          : -1;
        if (nodeIndex >= 0) {
          for (let k = nodeFirst; k < issues.length; k++) {
            const key = nodeSlotKeys.get(issues[k]!.where);
            if (key !== undefined) issues[k] = { ...issues[k]!, path: `flows[${flowIndex}].nodes[${nodeIndex}].${key}` };
          }
        }
      }
      // `recordsOf`, not `as unknown as AnyRec[]` (#16910) — the same reason as
      // the `graph.nodes` reader above: a NESTED region's edge list is only
      // `Array.isArray`-checked by `collectFlowGraphs` before it becomes a
      // graph (the node side of that walk is member-filtered since #16752, the
      // edge side is not), so it carries the producer's word about its members
      // and not a check.
      for (const edge of recordsOf(graph.edges)) {
        const edgeCondWhere = `${at} · edge '${edge.id}' (${edge.source}→${edge.target}) condition`;
        const first = issues.length;
        if (!checkStructuralCondition(edgeCondWhere, edge.condition).refused) {
          const from = issues.length;
          check(
            edgeCondWhere, edge.condition, objectName, undefined, undefined, undefined, undefined, undefined,
            flowFaultOutcome, flowBare,
          );
          warnShadowedFieldReads(edgeCondWhere, edge.condition);
          refuseUnboundRoots(edgeCondWhere, edge.condition, from, 'predicate');
          checkFlowNullGuards(edgeCondWhere, edge.condition, true);
        }
        // [#26858] A top-level edge's findings also carry the slot's key path,
        // indexed over the list the author wrote (the coerced one drops `null`
        // members and would renumber). A nested region's edge keeps `where`.
        const edgeIndex = flowIndex >= 0 && graph.path.length === 0 && Array.isArray(flow.edges)
          ? flow.edges.indexOf(edge)
          : -1;
        if (edgeIndex >= 0) {
          const path = `flows[${flowIndex}].edges[${edgeIndex}].condition`;
          for (let k = first; k < issues.length; k++) issues[k] = { ...issues[k]!, path };
        }
      }
    }

    // [#30026] Why a sweep of another object keeps the run-may-fail warning:
    // the conditions are typed against the start node's `objectName`, while
    // each run's `record` is a row of the swept object. Said once per flow, at
    // the key that makes it so, and only where a warning it explains was served.
    // [#30283] The contradiction itself is the readiness rule's verdict
    // (`flow-time-relative-object-mismatch`, at the same key); this note
    // explains the softened verdict only, and names that rule for the fix.
    if (startObject !== undefined && sweepObject !== undefined && startObject !== sweepObject
      && runMayFailServed > runMayFailBefore) {
      const startIndex = flowIndex >= 0 && startNode && Array.isArray(flow.nodes) ? flow.nodes.indexOf(startNode) : -1;
      issues.push({
        where: `flow '${flowName}' · node '${String(startNode?.id)}' (start) config.objectName`,
        message:
          `this time-relative flow sweeps '${sweepObject}' (config.timeRelative.object), so each run's record is a ` +
          `row of '${sweepObject}', while its conditions are checked against the fields of '${startObject}' (the ` +
          `start node's config.objectName). That is why a type mismatch, or a date ordered against text, in its conditions is a warning here and ` +
          `not a refusal: the names hold a '${sweepObject}' row, not the '${startObject}' fields they were checked ` +
          `against. Set config.objectName to '${sweepObject}', or remove it, as flow-time-relative-object-mismatch ` +
          `asks of this start: the conditions are then checked ` +
          `against the swept object, and either is refused there, as on a record-triggered flow.`,
        source: startObject,
        severity: 'warning',
        ...(startIndex >= 0 ? { path: `flows[${flowIndex}].nodes[${startIndex}].config.objectName` } : {}),
      });
    }
  }

  /**
   * The field-formula pass — one computed field's `expression`. A closure
   * since #22019, whose object door ran this pass and no other slot of the
   * field walk; since #22032's pass 2 the door runs the field-rule slots as
   * well. Called at two points: a declared field at the same point of the
   * object walk it always ran at, so the build's findings for a declared field
   * and their order are unchanged, and (#32875) a field an `objectExtensions`
   * entry adds, in the walk after the object walk.
   *
   * [#32875] What the call names, since the pass runs outside one object's
   * walk: the object the field is served on (`objectName`), the fields of it
   * a `label()` can answer on (`optionFields`), its fields by name as the
   * registry serves them (`fieldDefs`, the stored-expression member's input)
   * and, for an extension field, the locator that names the entry (`where`).
   */
  const judgeFieldFormula = (
    fname: string,
    f: AnyRec,
    { objectName, optionFields, fieldDefs, where }: FormulaFieldSite,
  ): void => {
    if (f.expression) {
      // `expression` is the key `FieldSchema` declares for a computed field —
      // what `Field.formula({ expression: … })` writes. This read was spelled
      // `formula` until #5026, one of the names `field.zod.ts:333` REJECTS by
      // aliasing it back to `expression`, so the whole pass had never run
      // against a stack that parses. Converging it ACTIVATED a check rather
      // than deleting a dead branch — the real-metadata sweep that had to
      // accompany that is in #5026's PR body.
      //
      // formulas are `value` role (any return type), still CEL. They are
      // `record`-scoped — `record.<field>`, never bare — so flag bare refs (#1928).
      //
      // No `checkNullGuards` here, and unlike the action surface (and a flow
      // with no record trigger) this is NOT a totality verdict (#4811). A
      // formula is `value`-role and natively nullable, and
      // `guard ? value : null` is the blessed shape
      // (#3306 rewrites it through `dyn(...)`). Whether unguarded arithmetic
      // such as `record.budget - record.spent` should be *forbidden* here is a
      // question about what authors are allowed to write — a product decision
      // for the maintainer, not a wiring gap for a lint PR to close on its own.
      // The convention already leans guarded (`showcase_project.budget_remaining`
      // writes `(record.budget == null ? 0 : record.budget) - …`), so the cost of
      // deciding later is low. Raise it as its own issue rather than widening
      // this call. Ledger: `validate-null-guards.ts`.
      //
      // The object's columns alone, never its read attachments: a formula is
      // computed on the stored row, which carries no block (see
      // {@link SERVED_ROW_SITES}).
      //
      // [#24197] `traversalHydration`: a formula `expression` is a site where
      // a relationship traversal is SERVED — ObjectQL's formula read path
      // preloads ONE hop through a reference field (`record.book.title`)
      // before computing the field, page-batched, under the reader's own
      // read. So one hop passes here, and the two shapes that path cannot
      // serve — a second hop, and a reference read both through and as a
      // value — are refused with the formula-worded prescription.
      //
      // [#28659] `optionFields`: the object's fields that declare options
      // once served (inline `options` or a `picklist` name, see
      // `optionFieldNames` in the object walk below). A `label(record.<field>)` naming any other
      // declared field faults on every row and reads null, so it is refused
      // here, in the evaluator's own words.
      const res = validatorRunByCaller ? VALIDATOR_RUN_BY_CALLER : validateExpression('value', f.expression as string | { dialect?: string; source?: string },
        objectName
          ? {
              objectName,
              fields: fieldIndex.get(objectName),
              fieldTypes: fieldTypeIndex.get(objectName),
              multiValueFields: multiValueFieldIndex.get(objectName),
              scope: 'record',
              traversalHydration: true,
              optionFields,
            }
          : { scope: 'record' });
      // Names the KEY the author edits, not the field type. Saying "formula"
      // here is how the wrong spelling propagates: the next author reads the
      // diagnostic and writes `formula:`, which the schema then rejects.
      const fieldWhere = where ?? `object '${objectName}' · field '${fname}' expression`;
      for (const e of res.errors) issues.push({ where: fieldWhere, message: e.message, source: e.source, severity: 'error', ...unknownFieldText(e, objectName) });
      for (const w of res.warnings) issues.push({ where: fieldWhere, message: w.message, source: w.source, severity: 'warning' });
      if (objectName) refuseStoredMetadataBodyHop(fieldWhere, f.expression, objectName, 'formula');
      // [#24410] And a hop to a field the target does not declare.
      if (objectName) refuseUndeclaredHopField(fieldWhere, f.expression, objectName, 'formula');
      // [#36237] And a list-valued hop target field compared with a scalar.
      if (objectName) refuseHopListEquality(fieldWhere, f.expression, objectName);
      // [#47728] And an address part that does not exist, or one answered as an optional.
      if (objectName) refuseAddressPartReads(fieldWhere, f.expression, objectName, fname);
      // [#8116] Formulas read the same record binding the predicates do, so
      // a `record.<anchor>` read inside one degrades identically.
      warnUnprovisionedAnchors(fieldWhere, f.expression, objectName);
      // ADR-0157 D4: the engine loads the calendars an expression names before
      // evaluating it, so a calendar code must be a quoted literal or a text
      // field stored on the same record.
      const computedCode = computedCalendarCodeMessage(celSourceOf(f.expression), (name) => fieldDefs.get(name));
      if (computedCode) issues.push({ where: fieldWhere, message: computedCode, source: celSourceOf(f.expression) ?? '', severity: 'error' });
      // [#32529, #32554] A STORED field's `expression` (any field but a
      // `formula`) is computed at the write and kept: a read of another
      // record, of the clock, of the acting user or of a permission is
      // warned. A `formula` answers nothing here.
      const storedSource = celSourceOf(f.expression);
      for (const finding of storedExpressionInputIssues(fname, f, storedSource, (name) => fieldDefs.get(name), objectName)) {
        issues.push({ where: fieldWhere, message: finding.message, source: storedSource ?? '', severity: finding.severity, rule: finding.rule });
      }
    }
  };

  /**
   * [#22032, pass 1] One `validations[]` rule's verdict, the pass the object
   * save door and the build both run: its `condition` and `when`, every
   * predicate nested in a `conditional` rule's `then` / `otherwise`, the
   * `parent` root verdict and the #4763 null-guard gate.
   *
   * [#33154] Hoisted out of the object walk so the extension walk judges a
   * rule an `objectExtensions` entry adds by this same body: the registry
   * merges an extension's `validations` onto its target by name, so every
   * save of the target runs them as it runs the object's own. The site names
   * where the rule is judged — `objectName` is the object the rule runs on
   * (an extension's target), `locus` the human locator every finding opens
   * with (`object 'T'`, or `object 'T' · objectExtensions[i]` for an
   * extension's rule), and `rulePath` the rule's key path, absent when the
   * authored list has no index to spell.
   */
  const judgeValidationRule = (
    rule: AnyRec,
    site: { objectName: string | undefined; locus: string; rulePath: string | undefined },
  ): void => {
    const { objectName, locus, rulePath } = site;
    const where = `${locus} · validation '${(rule.name as string) ?? '?'}'`;
    // [#29926] One outcome for every predicate the rule carries: a nested
    // branch is governed by the top-level rule's severity at runtime.
    const ruleOutcome = faultOutcomeOf({ kind: 'validation rule', severity: rule.severity });
    // [#27643] Every finding below also carries the judged slot's key path
    // (`objects[0].validations[1].condition`), indexed over the lists the
    // author wrote, in the spelling a flow edge's findings use (#26858), so
    // a draft's `_diagnostics` reports it item-relative
    // (`validations.1.condition`). `where` stays the human locator.
    const atSlot = (key: string, first: number): void => {
      if (!rulePath) return;
      const path = `${rulePath}.${key}`;
      for (let k = first; k < issues.length; k++) issues[k] = { ...issues[k]!, path };
    };
    // The declared predicate key is `condition` (see `rulePredicates`).
    // Validation predicates are `record`-scoped — no field flattening — so
    // bare refs are flagged (#1928).
    // [#18682] The sites where a relationship traversal is SERVED: these are
    // the `script` / `cross_field` conditions ObjectQL's `checkPredicate`
    // hydrates, and (#24512) a `conditional` rule's `when`, which
    // `checkConditional` evaluates on the same hydrated scope.
    // `traversalHydration` is passed on those two slots here and nested below
    // (#22042), and on a formula field's `expression` (`judgeFieldFormula`,
    // #24197), and NOWHERE else.
    let first = issues.length;
    check(where, rule.condition, objectName, 'record', undefined, true, undefined, undefined, ruleOutcome);
    atSlot('condition', first);
    first = issues.length;
    check(`${where} when`, (rule as AnyRec).when, objectName, 'record', undefined, true, undefined, undefined, ruleOutcome);
    atSlot('when', first);
    const predicates = rulePredicates(rule, '');
    // [#22042] The same verdict one level down, and every level below it: a
    // `conditional` rule's `then` / `otherwise` is a rule the evaluator runs
    // (`checkConditional` hands the branch to `evaluateRule`), so its
    // predicates meet `check()` exactly as the two calls above do — located
    // at the label `rulePredicates` builds, the location the null-guard gate
    // below already gives the same predicate. Depth 0 is skipped: the rule's
    // own `condition` / `when` met `check()` above, under their own location.
    // Hydration follows the evaluator, as at the top level: ObjectQL's
    // `collectPredicateRelationships` reaches a nested `condition` and a
    // nested `when` alike, and both are evaluated hydrated, so both slots
    // meet the traversal checks.
    for (const p of predicates) {
      if (p.depth === 0) continue;
      first = issues.length;
      check(`${locus} · ${p.label}`, p.raw, objectName, 'record', undefined, true, undefined, undefined, ruleOutcome);
      atSlot(p.key, first);
    }
    // [#24720] The rule's root verdict, over every predicate it carries,
    // located where `check()` above located the same predicate. `parent` is
    // a `SCOPE_ROOTS` member, so `check()` never reports a bare reference to
    // it and the two verdicts stay disjoint; see
    // {@link validationRuleParentIssue}.
    for (const p of predicates) {
      const source = celSourceOf(p.raw);
      const message = source ? validationRuleParentIssue(objectName, p.ruleName, p.slot, source) : null;
      if (!message) continue;
      const at = p.depth > 0
        ? `${locus} · ${p.label}`
        : p.slot === 'when' ? `${where} when` : where;
      // `error`: a rule the runtime cannot evaluate must not pass a door; see the docblock.
      first = issues.length;
      issues.push({ where: at, message, source: source!, severity: 'error' });
      atSlot(p.key, first);
    }
    // #4763 — null-guard gate over every predicate the rule carries, nested
    // `then`/`otherwise` branches included. [#34196] Judged against the
    // injected columns a write can hold `null` in too
    // ({@link buildInjectedNullableIndex}): the rule runs before the driver
    // fills `organization_id` on every create, and a system write carries no
    // `owner_id` / `created_by` and, [#41005] on a synced object, no `_sync_`
    // column. [#44269] The engine runs a branch only where its `when` chose it,
    // so what the enclosing `when`s prove non-null there has no finding.
    for (const p of predicates) {
      first = issues.length;
      const nullGuarded = checkNullGuards(`${locus} · ${p.label}`, p.label, p.raw, objectName, ruleOutcome, {}, {
        nullable: ruleSiteNullableIndex,
        enclosingProofs: enclosingGuardKeys(p.enclosing),
        optionalTests: enclosingOptionalTests(p.enclosing),
      });
      // [#42000] An unguarded `previous` read on a rule that runs on insert,
      // where `previous` is null; an ordering operand the null guard just
      // reported stays its alone.
      const source = celSourceOf(p.raw);
      const insertPrevious = source
        ? validationRuleInsertPreviousMessage(rule, p.label, source, p.enclosing, nullGuarded, ruleOutcome === 'fail-open')
        : null;
      if (insertPrevious) issues.push({ where: `${locus} · ${p.label}`, message: insertPrevious, source: source!, severity: 'error' });
      atSlot(p.key, first);
    }
    // [#41833] A hop through a nullable reference, unless an enclosing
    // `conditional`'s `when` proves it set on this branch: the engine refuses
    // the write with the reference empty before the predicate is evaluated.
    // Located where `check()` above located the same predicate.
    const hopRefs = objectName !== undefined ? nullableReferencesFor(objectName) : undefined;
    for (const p of hopRefs ? predicates : []) {
      const source = celSourceOf(p.raw);
      if (!source) continue;
      const at = p.depth > 0 ? `${locus} · ${p.label}` : p.slot === 'when' ? `${where} when` : where;
      first = issues.length;
      for (const hop of findUnguardedNullableHops(source, {
        nullableReferences: hopRefs!,
        presumed: enclosingGuardKeys(p.enclosing),
        optionalTests: enclosingOptionalTests(p.enclosing),
      })) {
        const message = nullableHopMessage(p.label, objectName, hop, ruleOutcome === 'fail-open' ? 'fail-open' : 'fail-closed');
        issues.push({ where: at, message, source, severity: 'error' });
      }
      atSlot(p.key, first);
    }
    // [#37909, ruling P3] The rule's `message` — and each nested branch's —
    // is a `{{ }}` template over `record` / `previous`: a single-brace token,
    // a hole over another root, a hole that is not one of the object's own
    // fields one segment deep, logic and an unknown formatter are errors
    // (`validate-rule-message-templates.ts`). The object's fields are read as
    // served (`fieldIndex`), so a field an extension adds resolves.
    const fields = objectName !== undefined ? fieldIndex.get(objectName) : undefined;
    for (const { key, label, text } of ruleMessages(rule)) {
      issues.push(...ruleMessageTemplateIssues(text, {
        where: `${where} ${label}message`,
        ...(rulePath ? { path: `${rulePath}.${key}` } : {}),
        slot: VALIDATION_MESSAGE_SLOT,
        objectName,
        fields,
      }));
    }
  };

  // ── Object validation-rule + formula predicates ────────────────────
  /**
   * [#41004] One field's field-rule verdicts — the `requiredWhen` /
   * `readonlyWhen` / `visibleWhen` / `settledWhen` / `uiReadonlyWhen` slots'
   * `check` and root verdict, the cell formatting rules, each option's
   * `visibleWhen`, the `parent` gate, the `requiredWhen` null guard, the
   * traversal refusal and the `required` + `visibleWhen` warnings: the pass
   * the object walk runs over each field it declares and the object save door
   * runs with it.
   *
   * Hoisted out of the object walk, as {@link judgeValidationRule} was
   * (#33154), so the extension walk judges a field an `objectExtensions` entry
   * adds by this same body: the registry folds such a field into its target's
   * field map, and the write path evaluates its `requiredWhen` and
   * `readonlyWhen` exactly as a declared field's. Measured on the engine: an
   * extension's field `requiredWhen: 'record.amount > 1000'` refused the
   * create with `amount` empty (`VALIDATION_FAILED`, "could not be evaluated
   * … dyn<null> > int"), as the declared field did, while `os validate` and
   * the `object_extension` publish door returned no finding for it; a
   * `record.parent_acct.name` read refused every write. The site names where
   * the field is judged: `objectName` the object it is served on (an
   * extension's target), `locus` the human locator every finding opens with
   * (`object 'T'`, or `object 'T' · objectExtensions[i]` for an extension's
   * field), `masters` the target's `master_detail` count for the `parent` gate
   * (`undefined` when the target is not in the stack, so the gate cannot be
   * decided and is skipped), the traversal holders built over the target, and
   * `fieldDefs` the target's fields as served.
   */
  const judgeFieldRules = (
    fname: string,
    f: AnyRec,
    site: {
      objectName: string | undefined;
      locus: string;
      masters: number | undefined;
      optionHolders: FieldTraversalHolder[];
      fieldRuleHolders: FieldTraversalHolder[];
      fieldDefs: Map<string, AnyRec>;
    },
  ): void => {
    const { objectName, locus, masters, optionHolders, fieldRuleHolders, fieldDefs } = site;
    // [#22032, pass 2] NOT fenced on an object write: the field-rule slots
    // below — the four slots' root verdict, the `parent` gate, the
    // `requiredWhen` null guard and the traversal refusal — are the pass the
    // object save door runs, at the build's own position in this walk, so
    // the door's findings and their order are the build's. The per-option
    // `visibleWhen` loop between them joined the door in pass 3; no slot of
    // this walk is fenced any more.
    //
    // Field-level conditional rules are server-enforced (rule-validator) and
    // record-scoped — a bare ref silently fails the rule (required/readonly
    // not enforced = data-integrity hole). #1928 class, same as actions.
    //
    // [#22227] `settledWhen` — a `date` / `datetime` deadline's settle
    // predicate (objectui#11815 ruling D) — is the fifth slot, judged exactly
    // as `visibleWhen` is: the `record`-scoped `check` (it parses, it reads
    // `record.<field>` and never a bare field, the field exists) and the
    // root verdict, over `record` alone ([#41514]: no screen binds `previous`
    // or `parent` for it, SETTLED_WHEN_BOUND_ROOTS). Like `visibleWhen` it is
    // display only, so the server-side gates further down (the `parent`
    // gate, the null guard, the traversal refusal) do not apply to it.
    //
    // [#36806] `uiReadonlyWhen` — the console hand lock (ruling 7180466652,
    // the two-tier field-lock model) — is the sixth slot, judged as
    // `readonlyWhen` is at this site: the `record`-scoped `check` and the
    // root verdict over FIELD_RULE_BOUND_ROOTS (the spec gives it the same
    // scope). No server ever evaluates it, so a fault has no judge but this
    // pass (ADR-0137 D2): the console locks the field and the edit dialog
    // refuses to submit. Display only as far as the write path goes, so it
    // carries no write gate and the server-side gates further down (the
    // `parent` gate, the null guard, the traversal refusal) do not apply.
    for (const key of ['requiredWhen', 'readonlyWhen', 'visibleWhen', 'settledWhen', 'uiReadonlyWhen'] as const) {
      const where = `${locus} · field '${fname}' ${key}`;
      const raw = (f as AnyRec)[key];
      // [#13935] Verdict FIRST, emitted second. `check` needs to know which
      // root this rule has claimed so the two partitions stay disjoint; the
      // push order below is the pre-#13935 one.
      const verdict = fieldRuleRootVerdict(key, raw);
      // [#29904] Only the two slots the server judges a write by fail closed
      // (ADR-0137 D2); `visibleWhen` / `settledWhen` are display only.
      const writeGate = key === 'requiredWhen' || key === 'readonlyWhen' ? faultOutcomeOf({ kind: 'field write rule' }) : undefined;
      check(where, raw, objectName, 'record', verdict !== null, undefined, undefined, undefined, writeGate);
      if (verdict) {
        issues.push({ where, message: verdict.message, source: verdict.source, severity: 'error' });
      }
    }
    // [#22228] The field's cell formatting rules — `conditionalFormatting`,
    // each `{ condition, style }` (the list view's own rule element). Each
    // condition is judged by the `record`-scoped `check` with `value` named
    // as a root this surface binds (it parses, it reads `record.<field>`
    // and never a bare field, the field exists), plus this surface's own
    // root verdict: `value` and `record` only. Display only, like
    // `visibleWhen`, so none of the write-path gates below (the `parent`
    // gate, the null guard, the traversal refusal) applies. Not fenced on an
    // object write: the object save door runs this pass too, at this
    // position.
    //
    // `f.conditionalFormatting` is read LITERALLY so #5017's source scan
    // checks it against `FieldSchema`, and so is each rule's `condition`.
    // The index is the rule's position as authored — the location names it.
    const cellRules: readonly unknown[] = Array.isArray(f.conditionalFormatting) ? f.conditionalFormatting : [];
    for (const [ri, entry] of [...cellRules].entries()) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const cellRule = entry as AnyRec;
      const location = `conditionalFormatting[${ri}].condition`;
      const where = `${locus} · field '${fname}' ${location}`;
      const raw: unknown = cellRule.condition;
      const ruleSource = celSourceOf(raw);
      const verdict = ruleSource ? fieldFormattingRootIssue(location, ruleSource) : null;
      check(where, raw, objectName, 'record', verdict !== null, undefined, undefined, FIELD_FORMATTING_SURFACE_ROOTS);
      if (verdict) {
        issues.push({ where, message: verdict.message, source: ruleSource!, severity: 'error' });
      }
    }
    // [commit e9b526597] Per-OPTION `visibleWhen` — a `select`/`multiselect`/`radio`
    // option's own predicate (`SelectOptionSchema.visibleWhen`,
    // `field.zod.ts:143`). It had no traversal here at all, so the whole
    // option surface reached compile, validate and run time unvalidated:
    // a bare field ref (`country == 'cn'`) or a reference to a field that
    // does not exist produced no build error, and the option then simply
    // never offered itself.
    //
    // Deliberately checked on the SAME `record` scope as the field-level
    // slots, and that is the whole of the difference between the two faces
    // after commit e9b526597: `current_user` is a declared root platform-wide (ADR-0068
    // D1), so it passes here — options resolve through
    // `resolveCascadingOptions` against the host's predicate scope, which
    // binds it (ADR-0068 / objectui#2284), and the showcase's
    // `'org_admin' in current_user.positions` is the pinned legal usage — while
    // `checkFieldRuleRoot` above rejects it one level up, where nothing
    // binds it. Same helper, two verdicts, because the two surfaces have two
    // evaluators; neither verdict is a side effect of a shared root list.
    //
    // [#22157] …and the option has a root verdict of its own, over the roots
    // the SERVER's option check binds (`optionVisibleWhenRootIssue`). The
    // shared root list (`SCOPE_ROOTS`) let every platform-wide root through
    // here, `parent` among them, though `evaluateOptionVisibility` binds only
    // `record`, `previous` and the acting user: such a predicate faulted on
    // every write that picked the option and was admitted unchecked. So the
    // two surfaces now differ by exactly what their evaluators bind: this
    // one accepts the acting user and refuses `parent`, the field-rule slots
    // the other way round. [#22274] The same verdict judges the members of
    // `ctx` and `os`, which the option check fills with `user` only, and
    // [#22394] the acting user's own members under all four of its spellings,
    // held to what `EvalUserSchema` declares AND the option check binds.
    //
    // [#22032, pass 3] NOT fenced on an object write: the option's `check`,
    // its root verdict (#22157) and its traversal refusal are the pass the
    // object save door runs, at the build's own position in this walk, so the
    // door's findings and their order are the build's — the `current_user`
    // acceptance above included. See
    // {@link StackExpressionOptions.runtimeWriteType}.
    for (const [oi, opt] of recordsOf(f.options).entries()) {
      const label = typeof opt.value === 'string' ? `'${opt.value}'` : `#${oi}`;
      const optionWhere = `${locus} · field '${fname}' option ${label} visibleWhen`;
      // [#29904] Fail-closed on the write path (ADR-0137 D2, #22402): a fault
      // refuses every write that picks this option.
      check(optionWhere, opt.visibleWhen, objectName, 'record', undefined, undefined, undefined, undefined, faultOutcomeOf({ kind: 'option visibleWhen' }));
      // [#22157] After `check`, before the traversal refusal: every root this
      // verdict judges is declared in the strict env, so `check` never
      // reports a bare reference to it and the two stay disjoint.
      const optionSource = celSourceOf(opt.visibleWhen);
      const verdict = optionSource ? optionVisibleWhenRootIssue(objectName, fname, label, optionSource) : null;
      if (verdict) {
        issues.push({ where: optionWhere, message: verdict.message, source: optionSource!, severity: 'error' });
      }
      // [#20078] An option's predicate is evaluated against the record as
      // stored — a read through a reference faults, and the server refuses
      // the write (ADR-0137 D2). `current_user` (and `current_user.can(…)`) is NOT a
      // record traversal and is not judged here.
      refuseFieldTraversal(optionWhere, 'option visibleWhen', opt.visibleWhen, optionHolders);
    }
    // [#4889] A `parent`-scoped `readonlyWhen` is a SERVER-enforced lock:
    // the write path resolves the object's master-detail header and binds it
    // as `parent`. That binding exists only when the object declares exactly
    // ONE `master_detail` relationship. With none — or with two, where the
    // metadata does not say which one "the parent" is — the predicate can
    // never evaluate, and the runtime then holds the field LOCKED forever (it
    // will not wave a declared lock through just because it could not be
    // checked). The metadata already contains everything needed to see that
    // at build time, so it is decided here rather than discovered as an
    // unwritable field in production — PD #12, declared rather than guessed.
    //
    // [#4977] Extended to `requiredWhen`, which the server enforces from the
    // same declaration site through the same evaluator and which gained its
    // own `parent` binding in the same issue. The two slots ask ONE question —
    // "is `parent` a fact this object's metadata states?" — so they share one
    // gate rather than growing a second copy of `masterDetailCount` +
    // `readsParentRoot`.
    //
    // What they do NOT share is the CONSEQUENCE, and the message has to name
    // the right one or it prescribes the wrong fix (the same reason #4811's
    // null-guard gate passes its outcome in explicitly instead of inferring
    // it). The two runtimes answer an unbindable `parent` differently:
    // `readonlyWhen` fails CLOSED (#4889 — an unbound scope root resolves to
    // LOCKED, so the field becomes unwritable forever), while `requiredWhen`
    // REFUSES the write (ADR-0137 D2 — it was fail-OPEN until then, #4977)
    // wherever the predicate reads `parent`. Either way the declaration is
    // unusable, and this gate is where the author meets it instead of the
    // first write in production.
    //
    // `visibleWhen` (no server-enforced `parent` binding of its own) keeps
    // its verdict untouched.
    // Destructured in the loop head on purpose: both predicate slots stay
    // LITERAL member reads (`f.readonlyWhen` / `f.requiredWhen`) rather than a
    // computed `f[key]`, so the #5017 meta-test's source scan still sees every
    // key this rule reads and can still check it against `FieldSchema`. An
    // indexed read here would have disarmed that scan silently.
    for (const [slot, raw, consequence] of [
      ['readonlyWhen', f.readonlyWhen, `the field would be locked on every write`],
      ['requiredWhen', f.requiredWhen, `writes would be refused — the predicate faults wherever it reads \`parent\`, and the server refuses a write whose requirement it cannot evaluate`],
    ] as const) {
      const source = celSourceOf(raw);
      if (masters === undefined || masters === 1 || !source || !readsParentRoot(source)) continue;
      issues.push({
        where: `${locus} · field '${fname}' ${slot}`,
        message:
          `\`${slot}\` reads \`parent\`, but object '${objectName}' declares ` +
          `${masters === 0 ? 'no' : `${masters}`} \`master_detail\` relationship${masters === 1 ? '' : 's'} — ` +
          `so the server has no header record to bind as \`parent\` and ${consequence}. ` +
          (masters === 0
            ? `Declare the owning relationship as \`Field.masterDetail('<master>')\`, or rewrite the predicate against \`record\`.`
            : `\`parent\` needs exactly one master; name the header explicitly through \`record.<fk>\` state instead, or model the extra relationship as a \`lookup\`.`),
        source,
        severity: 'error',
      });
    }
    // #4811 — `requiredWhen` is the one field-level slot that meets the
    // null-guard gate's totality criterion: `evaluateValidationRules`
    // evaluates it against the SAME `materializeDeclaredFields`-merged
    // record the object's validation rules see. It is also the surface
    // where an unguarded predicate used to hurt most quietly — a faulting
    // `requiredWhen` was fail-OPEN, so the field was simply never required
    // and the write sailed through. Since ADR-0137 D2 it refuses the write
    // (`rule-validator.ts`: "failed to evaluate … — write rejected"), the
    // same outcome as a validation rule's since #4761, so it takes the
    // `'fail-closed'` clause below.
    //
    // `readonlyWhen` is still NOT included even though it sits on the same
    // field — but no longer because its binding is sparse. Since #6454
    // `readonlyWhenBindings` runs both roots through
    // `materializeDeclaredFields`, so `!= null` IS the right prescription
    // there now; what holds the wiring back is clause 3 of the #4953 ruling
    // (both server-side seams first — the flow trigger-record half is
    // outstanding). When it is wired it needs `'fail-closed'`, like
    // `requiredWhen` above: a faulting `readonlyWhen` refuses the write since
    // ADR-0137 D2 too. `visibleWhen` has no record-scoped total binding of
    // its own. See the surface ledger in
    // `validate-null-guards.ts`.
    //
    // [#34196] `requiredWhen` is evaluated inside the validation-rule pass,
    // so it judges the same injected columns a validation rule does
    // (`ruleSiteNullableIndex`, [#41005] the `_sync_` columns included).
    checkNullGuards(
      `${locus} · field '${fname}' requiredWhen`,
      `field '${fname}' requiredWhen`,
      f.requiredWhen,
      objectName,
      'fail-closed',
      {},
      { nullable: ruleSiteNullableIndex },
    );
    // [#20078] The two field-rule slots the server evaluates on a write are
    // never hydrated, so a read THROUGH a reference field faults there on
    // every row and, since ADR-0137 D2, refuses the write. Refused here, with
    // the seam that does read one hop (a `validations[]` rule) as the repair.
    // Literal member reads, like the `parent` gate above, for the #5017 scan.
    for (const [slot, raw] of [
      ['requiredWhen', f.requiredWhen],
      ['readonlyWhen', f.readonlyWhen],
    ] as const) {
      refuseFieldTraversal(`${locus} · field '${fname}' ${slot}`, slot, raw, fieldRuleHolders);
    }
    // [ADR-0113 D1, as amended] A `required` field's own `visibleWhen` is a
    // server concept now: the write path judges the requirement by it
    // (`rule-validator.ts`, `evaluateRequiredWhenShown`) with the field-rule
    // slots' binding, and a fault there counts as SHOWN. Two shapes the author
    // can see at build time keep the field required where the form hides it,
    // so both are WARNINGS, never refusals — the field keeps the requirement
    // it had before the amendment, nothing gets worse:
    //
    //  - a read THROUGH a reference field: never hydrated at the field level,
    //    so it faults on every row (the roots the server cannot bind —
    //    `features`, `app`, `page`, the acting user — are already refused for
    //    every field `visibleWhen` above, `FIELD_RULE_BOUND_ROOTS`);
    //  - `storage.notNull`: the column refuses the null the waiver admits, so
    //    a record outside the condition still cannot be created. A parse
    //    refusal like the `requiredWhen` rider's would break every pre-17
    //    source the `field-required-notnull-explicit` conversion stamped.
    // Literal member reads, like the gates above, for the #5017 scan.
    if (f.required === true && f.visibleWhen != null) {
      const visibleWhere = `${locus} · field '${fname}' visibleWhen`;
      refuseFieldTraversal(visibleWhere, 'visibleWhen', f.visibleWhen, fieldRuleHolders, 'warning');
      if ((f.storage as AnyRec | undefined)?.notNull === true) {
        issues.push({
          where: visibleWhere,
          message:
            `Field '${fname}' is \`required\` with a \`visibleWhen\`, so a write the predicate hides it on ` +
            `does not need it (ADR-0113 D1) — but it also declares \`storage.notNull: true\`, and the column ` +
            `refuses that null: a record outside the condition still cannot be created. Drop ` +
            `\`storage.notNull\` (the write contract alone keeps shown rows filled), or drop \`visibleWhen\` ` +
            `if the field applies to every record.`,
          source: celSourceOf(f.visibleWhen) ?? '',
          severity: 'warning',
        });
      }
      // A `formula` the predicate reads that the form cannot compute: the
      // form shows the field and keeps it required, and the server either
      // cannot compute it either (required on every write) or computes it
      // and can waive the field (`required-visible-when-formula-issue.ts`).
      // A formula the form computes draws nothing: both sides agree.
      const formulaRead = objectName ? requiredVisibleWhenFormulaIssue(objectName, fname, f, fieldDefs) : undefined;
      if (formulaRead) issues.push(formulaRead);
    }
  };

  // [#32529] The object's position in `objects`, which is its position in
  // `typedObjects` too (the served body the stored-expression member reads).
  let objectPosition = -1;
  // [#33072] Fenced on an extension write: the objects the door carries are
  // the universe the extension field is judged against, not its subject.
  for (const obj of extensionWrite ? [] : objects) {
    objectPosition += 1;
    const objectName = typeof obj.name === 'string' ? obj.name : undefined;
    // [#27643] The object's index in the authored list, for a validation-rule
    // finding's key path (`recordsOf` hands an array's own members back). A
    // map-form `objects` has no index to spell, so its findings keep `where`
    // alone, as a map-form `flows` collection's do (#26858).
    const objectIndex = Array.isArray(stack.objects) ? stack.objects.indexOf(obj) : -1;
    // `validations` is the key `ObjectSchema` declares; `validationRules` is a
    // rejected alias of it (#5017) — see the `## Scope` table above.
    const validations = obj.validations;
    // [#22032, pass 1] NOT fenced on an object write: this loop is the
    // validation-rule pass the object save door runs, at the build's own
    // position, so the door's findings and their order are the build's.
    for (const rule of recordsOf(validations)) {
      // [#27643] The object's index in the authored list, for the finding's
      // key path; see {@link judgeValidationRule}.
      const ruleIndex = objectIndex >= 0 && Array.isArray(obj.validations) ? obj.validations.indexOf(rule) : -1;
      judgeValidationRule(rule, {
        objectName,
        locus: `object '${objectName}'`,
        rulePath: ruleIndex >= 0 ? `objects[${objectIndex}].validations[${ruleIndex}]` : undefined,
      });
    }
    // Field-level formulas (computed fields) reference the same object.
    const fields = obj.fields;
    // Paired with the field's NAME. `fields` has two authored shapes and the
    // name lives in a different place in each: it is `f.name` in the array
    // shape and the KEY in the name-keyed map shape. Walking `Object.values`
    // dropped that key, so every diagnostic on a map-shaped object — the shape
    // `Field.text({…})` authoring produces, i.e. the common one — was located
    // at `field '?'` (#4811). Harmless-looking while the name only appeared in
    // `where`; not harmless once a message has to tell the author which field
    // to edit. Array entries keep their previous fallback so a nameless one is
    // still validated rather than silently skipped.
    const fieldList: Array<[string, AnyRec]> = Array.isArray(fields)
      ? (fields as AnyRec[])
          .filter((f) => !!f && typeof f === 'object')
          .map((f) => [typeof f.name === 'string' ? f.name : '?', f] as [string, AnyRec])
      : (fields && typeof fields === 'object'
          ? Object.entries(fields as AnyRec)
              .filter(([, def]) => !!def && typeof def === 'object')
              .map(([n, def]) => [n, def as AnyRec] as [string, AnyRec])
          : []);

    // [#28659] The fields of this object a formula's `label()` can answer on:
    // each declared field, and each column the registry injects beside them
    // (the field index lists those too), read through
    // `declaresOptionsOnceServed`. This walk reads the AUTHORED body, where a
    // picklist-bound field names its list instead of declaring `options`; the
    // registry writes the list onto the served field, which is the form the
    // engine builds `label()`'s map from (`declaresOptions`). So inline
    // `options` or a `picklist` name both answer. A declared field wins over
    // an injected one of the same name, as it does at registration.
    const declaredNames = new Set(fieldList.map(([n]) => n));
    const optionFieldNames = [
      ...fieldList.filter(([, f]) => declaresOptionsOnceServed(f)).map(([n]) => n),
      ...[...injectedColumnDefsFor(obj)]
        .filter(([n, def]) => !declaredNames.has(n) && declaresOptionsOnceServed(def))
        .map(([n]) => n),
    ];

    // (ADR-0062 D7's `field.columnName`-on-external-objects rejection was removed
    // with `field.columnName` itself in #2377: the field no longer exists, so there
    // is no dual-source ambiguity to guard — external column mapping is `external.columnMap`.)

    // [#4889] How many masters this object has, for the `parent`-scope gate
    // below. Computed once per object, not per field.
    const masters = masterDetailCount(obj);

    // [#24677] A `lookup` / `master_detail` whose `reference` is a
    // stored-metadata-body table is refused where it is declared: the engine
    // never hydrates it, so it saves and never works. Read through the hop
    // refusal's own collector and index, so the two verdicts judge one set,
    // and AFTER `masterDetailCount`, so an unreadable `reference` carrier is
    // still refused by the pass that owned that verdict first. NOT fenced on
    // an object write: the field is the object's own body, so the object save
    // door gives the build's verdict, at the build's position in this walk.
    // The type is read from the field-type index, never off the field again:
    // the #5017 receiver meta-test pins the keys this walk reads off `f`. The
    // collector admits only a field whose `type` is a string, and the index
    // records every such field, so each collected field has its type here,
    // save one two packages tie on (#30471): the index leaves its definition
    // out, so it is skipped rather than judged on a definition the registry
    // may not serve.
    if (objectName) {
      const familyRefs = storedMetadataBodyReferencesFor(objectName);
      const ownFieldTypes = fieldTypeIndex.get(objectName);
      for (const [fname] of fieldList) {
        const target = familyRefs.get(fname);
        const type = ownFieldTypes?.[fname];
        if (!target || !type) continue;
        issues.push({
          where: `object '${objectName}' · field '${fname}' reference`,
          message: storedMetadataBodyReferenceMessage(fname, type, target),
          source: '',
          severity: 'error',
        });
      }
      // A `referenceNameVisible` reference into a table whose name its own
      // read alone serves: the run time names such a row by the floor, so the
      // author is told where the key is declared. Advisory: it loads.
      for (const [fname, target] of ownReadNameVisibleReferencesOf(obj)) {
        issues.push({
          where: `object '${objectName}' · field '${fname}' referenceNameVisible`,
          message: ownReadNameVisibleReferenceMessage(fname, target),
          source: '',
          severity: 'warning',
        });
      }
    }

    // [#20078] The roots a field-level predicate binds, each with the record
    // shape it binds: `record` / `previous` are this object's, `parent` is its
    // single master's — judged only when that master is in the stack, since
    // its field types come from the same index. An option binds `record` /
    // `previous` (and the user), never `parent`.
    const ownTypes = objectName ? fieldTypeIndex.get(objectName) : undefined;
    const master = masters === 1 ? singleMasterOf(obj) : undefined;
    const masterTypes = master ? fieldTypeIndex.get(master) : undefined;
    const optionHolders: FieldTraversalHolder[] = objectName && ownTypes
      ? [
          { root: 'record', types: ownTypes, owner: objectName },
          { root: 'previous', types: ownTypes, owner: objectName },
        ]
      : [];
    const fieldRuleHolders: FieldTraversalHolder[] = master && masterTypes
      ? [...optionHolders, { root: 'parent', types: masterTypes, owner: master }]
      : optionHolders;

    // The served body is `typedObjects[objectPosition]`: `objectsAsServed`
    // answers its objects positionally with `recordsOf(stack.objects)`, and
    // `objectsWithoutTiedFields` keeps the positions. Read through
    // `fieldEntries`, so the #5017 key scan sees no new read.
    const servedSelf = typedObjects[objectPosition];
    /**
     * [#32529] This object's fields by name AS THE REGISTRY SERVES THEM — what a
     * stored expression's hop is judged through, since the engine plans the hop
     * over the registered schema: the served body first (the declared fields
     * with every `objectExtensions` field folded in, a tie between two
     * packages left out), then a declared field the fold left out, then the
     * columns the registry injects (`owner_id`, `created_by`, `updated_by` are
     * `lookup`s to `sys_user`), which never shadow a declared one.
     */
    const fieldDefs = new Map<string, AnyRec>(servedSelf ? fieldEntries(servedSelf) : []);
    for (const [n, def] of fieldList) if (!fieldDefs.has(n)) fieldDefs.set(n, def);
    for (const [n, def] of injectedColumnDefsFor(obj)) if (!fieldDefs.has(n)) fieldDefs.set(n, def as AnyRec);
    // [#37402] The object's own `uiReadonlyWhen` — the whole-record hand lock,
    // the object level of the field slot below (the two-tier field-lock model)
    // — is judged exactly as that slot is: the `record`-scoped `check` and the
    // root verdict over FIELD_RULE_BOUND_ROOTS, with the same consequence
    // clause (the console locks every field that inherits it). No server reads
    // it, so it carries no write gate. `obj.uiReadonlyWhen` is read literally
    // so #5017's source scan checks it against `ObjectSchema`.
    {
      const where = `object '${objectName}' uiReadonlyWhen`;
      const raw: unknown = obj.uiReadonlyWhen;
      const verdict = fieldRuleRootVerdict('uiReadonlyWhen', raw);
      check(where, raw, objectName, 'record', verdict !== null);
      if (verdict) {
        issues.push({ where, message: verdict.message, source: verdict.source, severity: 'error' });
      }
    }
    const firstOnFields = issues.length;
    for (const [fname, f] of fieldList) {
      judgeFieldRules(fname, f, {
        objectName,
        locus: `object '${objectName}'`,
        masters,
        optionHolders,
        fieldRuleHolders,
        fieldDefs,
      });
      judgeFieldFormula(fname, f, { objectName, optionFields: optionFieldNames, fieldDefs });
    }
    // [#33100] A formula that reads its own value, itself or through the
    // formulas it reads, has no order the engine can compute it in: it reads
    // null on every row. Refused on each declared member of the cycle, located
    // on its `expression` as the field-formula pass locates its findings.
    if (objectName) issues.push(...formulaCycleIssues(objectName, fieldDefs, declaredNames));
    if (objectIndex >= 0) locateOnFields(issues, firstOnFields, objectIndex, declaredNames);

    // [#26646] A field group's section predicate — `fieldGroups[].visibleWhen`
    // (ADR-0085 §5). The form renderer evaluates it with the same engine,
    // record assembly and scope as a field's own `visibleWhen` and gates the
    // WHOLE group fail-closed, so a predicate that faults (a bare reference,
    // an unknown field) hides the group, header included, on every form and
    // record page. It takes the field `visibleWhen` slot's verdict exactly:
    // the `record`-scoped `check` and the root verdict over
    // FIELD_RULE_BOUND_ROOTS, worded for the group. Display only, like
    // `visibleWhen`, so none of the write-path gates above (the `parent` gate,
    // the null guard, the traversal refusal) applies. Not fenced on an object
    // write: the object save door runs this pass too, at this position.
    // Located at the group's `key`, the name a field's `group` points back to.
    //
    // `fieldGroup.visibleWhen` is read LITERALLY so #5017's source scan checks
    // it against `ObjectFieldGroupSchema`.
    for (const fieldGroup of recordsOf(obj.fieldGroups)) {
      const groupKey = typeof fieldGroup.key === 'string' ? fieldGroup.key : '?';
      const where = `object '${objectName}' · field group '${groupKey}' visibleWhen`;
      const raw: unknown = fieldGroup.visibleWhen;
      // [#30692] The root verdict judges the predicate without the gate a
      // `requiresFeature` lowered into it ({@link withoutLoweredFeatureGate});
      // every other check still reads the whole predicate.
      const verdict = fieldRuleRootVerdict(FIELD_GROUP_VISIBLE_WHEN_SLOT, withoutLoweredFeatureGate(raw));
      check(where, raw, objectName, 'record', verdict !== null);
      if (verdict) {
        issues.push({ where, message: verdict.message, source: celSourceOf(raw) ?? verdict.source, severity: 'error' });
      }
      judgeGridColumns(fieldGroup, objectName, `object '${objectName}'`);
    }
  }

  // ── [#32875] Computed fields (and, #33154, validation rules) an
  // `objectExtensions` entry adds ──────────────────────────────────────
  // The engine plans and stores a field an extension adds exactly as a
  // declared one (the registry folds it into the target's field map), so the
  // field-formula pass judges its `expression` too: each field of each entry
  // the shared fold keeps (`objectExtensionsByTarget`, one entry per package
  // per target, the fold `objectsAsServed` reads), located at the entry.
  //
  // Judged against the extended object AS SERVED. A target the stack declares
  // is read through the indexes above, which are built over the served objects
  // (`objectsAsServed`), and through its served body, `typedObjects` at the
  // target's position, with its declared fields and injected columns behind
  // it, as the object walk builds `fieldDefs`. A target the stack does not
  // declare (another package's object, a platform `sys_*` object) has no
  // served body here: no field list is passed, so no field is refused as
  // unknown, and every verdict that does not depend on the target's fields
  // (the expression's grammar, its functions, a bare or unbound reference)
  // is given; the stored-expression member reads the entries' own fields.
  //
  // Fenced on an object write: an extension is not the written object's
  // body, and an object write's snapshot carries none.
  //
  // [#33072] The `object_extension` publish door runs this walk and nothing
  // else: its snapshot carries the written entry as the sole member of
  // `objectExtensions` and the door's live objects as `objects`, so the field
  // (and, #33154, the rule's field reads) is judged against its target as
  // served and located where the build locates it (`objectExtensions[0]` for
  // a one-entry stack). [#33494] The target's other packages' published
  // extensions join the fold there (`storedExtensions`), each at its priority,
  // so the written entry is served where the build serves it; they are folded
  // in, never judged or located (`stored`).
  for (const [target, entries] of objectWrite ? [] : objectExtensionsByTarget(stack, storedExtensions)) {
    // The target's position in `objects`, which is its position in
    // `typedObjects` too (see `objectPosition` above); -1 when undeclared.
    let position = -1;
    let at = -1;
    for (const obj of objects) {
      at += 1;
      if (obj.name === target) {
        position = at;
        break;
      }
    }
    const base = position >= 0 ? objects[position] : undefined;
    const servedTarget = position >= 0 ? typedObjects[position] : undefined;
    // Its fields by name as the registry serves them, built as the object
    // walk builds its own `fieldDefs`.
    const fieldDefs = new Map<string, AnyRec>(servedTarget ? fieldEntries(servedTarget) : []);
    // [#33494] On the door's pass `base` already carries the stored entries'
    // fields as plain fields, folded before the write; filled back from it, a
    // name they tie on would be served again as one sibling's definition. Their
    // names come from the fold above alone, as in the build.
    const storedNames = new Set<string>();
    for (const { fields: held, stored } of entries) {
      if (stored) for (const [n] of fieldEntries({ fields: held })) storedNames.add(n);
    }
    if (base) {
      for (const [n, def] of fieldEntries(base)) if (!fieldDefs.has(n) && !storedNames.has(n)) fieldDefs.set(n, def);
      for (const [n, def] of injectedColumnDefsFor(base)) if (!fieldDefs.has(n)) fieldDefs.set(n, def as AnyRec);
    } else {
      for (const { fields: added } of entries) {
        for (const [n, def] of fieldEntries({ fields: added })) fieldDefs.set(n, def);
      }
    }
    const extensionOptionFields = [...fieldDefs]
      .filter(([, def]) => declaresOptionsOnceServed(def))
      .map(([n]) => n);
    // [#41004] What the field-rule pass ({@link judgeFieldRules}) reads off
    // the target, built as the object walk builds it, over the target AS
    // SERVED (a `master_detail` or a reference an extension adds is the
    // registry's too). A target the stack does not declare has no body here:
    // its `master_detail` count is unknown, so the `parent` gate is skipped,
    // and it has no field types, so no traversal is judged through it.
    const extensionMasters = servedTarget ? masterDetailCount(servedTarget) : undefined;
    const extensionTypes = fieldTypeIndex.get(target);
    const extensionMaster = servedTarget && extensionMasters === 1 ? singleMasterOf(servedTarget) : undefined;
    const extensionMasterTypes = extensionMaster ? fieldTypeIndex.get(extensionMaster) : undefined;
    const extensionOptionHolders: FieldTraversalHolder[] = extensionTypes
      ? [
          { root: 'record', types: extensionTypes, owner: target },
          { root: 'previous', types: extensionTypes, owner: target },
        ]
      : [];
    const extensionFieldRuleHolders: FieldTraversalHolder[] = extensionMaster && extensionMasterTypes
      ? [...extensionOptionHolders, { root: 'parent', types: extensionMasterTypes, owner: extensionMaster }]
      : extensionOptionHolders;
    for (const { path: entryPath, fields: added, validations: rules, stored } of entries) {
      // [#33494] A stored entry is another package's, already published: folded
      // in above, judged on its own write, never located here.
      if (stored) continue;
      for (const f of added) {
        const fname = typeof f.name === 'string' ? f.name : '?';
        // [#41004] The field-rule pass first, then the field-formula pass, the
        // order the object walk runs them in, located at the entry
        // (`object 'T' · objectExtensions[0] · field 'F' requiredWhen`).
        judgeFieldRules(fname, f, {
          objectName: target,
          locus: `object '${target}' · ${entryPath}`,
          masters: extensionMasters,
          optionHolders: extensionOptionHolders,
          fieldRuleHolders: extensionFieldRuleHolders,
          fieldDefs,
        });
        judgeFieldFormula(fname, f, {
          objectName: target,
          optionFields: extensionOptionFields,
          fieldDefs,
          where: `object '${target}' · ${entryPath} · field '${fname}' expression`,
        });
      }
      // [#33154] Each validation rule the entry adds, by the object walk's
      // own rule pass ({@link judgeValidationRule}): the registry merges an
      // extension's `validations` onto the target by name, so every save of
      // the target runs it as it runs the target's own rules. A `record.FIELD`
      // read resolves against the target's fields as served (`fieldIndex`,
      // over `objectsAsServed`), so a field this or a sibling extension adds
      // resolves and a field nothing serves is unknown; an undeclared target
      // is judged on what does not depend on its fields, as its fields'
      // formulas are. [#33216] The hop checks (`refuseUndeclaredHopField`,
      // `storedMetadataBodyReferencesFor`) read the fold too, so the leaf of
      // a one-hop read through a reference an extension ADDS
      // (`record.manager__c.nmae`) is refused as one through a reference the
      // target declares is. Located at the entry (`object 'T' · objectExtensions[0] ·
      // validation 'N'`), the key path at the rule's slot under the entry
      // (`objectExtensions[0].validations[0].condition`): the door's 422
      // carries that path as is, and only a draft read's `_diagnostics`
      // re-spell it item-relative (`validations.0.condition`). The index is the authored
      // one: `ObjectExtensionSchema` declares `validations` an array of rule
      // records, and `recordsOf` hands an array's records back in order.
      // Counted by hand, as `objectPosition` is, so the #5017 key scan sees
      // no new receiver.
      let ruleIndex = -1;
      for (const rule of rules) {
        ruleIndex += 1;
        judgeValidationRule(rule, {
          objectName: target,
          locus: `object '${target}' · ${entryPath}`,
          rulePath: `${entryPath}.validations[${ruleIndex}]`,
        });
      }
    }
    // [#46538] The line grid columns of each field group an entry declares: the
    // target is the header their `visibleWhen` reads, as for its own groups.
    for (const { path: entryPath, fieldGroups, stored } of entries) {
      if (stored) continue;
      for (const fieldGroup of fieldGroups) judgeGridColumns(fieldGroup, target, `object '${target}' · ${entryPath}`);
    }
    // [#33153] The formula-cycle pass, over the target as served
    // (`fieldDefs`: on a declared target its served body, every kept entry's
    // fields folded in and a field two packages tie on left out; on an
    // undeclared one the entries' own fields, the later entry's definition of
    // a shared name), so a formula an entry adds that reads itself, or two that
    // read each other, are refused as the object's own are (#33100). Each
    // member an entry adds is located at that entry
    // ({@link extensionFormulaLoci}).
    //
    // In the build `base` is the authored object, and a member it declares is
    // the object walk's, located at the object: a cycle closing through a
    // declared formula keeps that location and is named once. On the door's
    // one pass `base` is the target as served BEFORE the write and the object
    // walk does not run, so no name is left out there. [#33494] The other
    // packages' published extensions of the target are folded in with the
    // written entry by priority (`storedExtensions`, the build's fold), so the
    // door serves the definition the build serves: the written entry's where
    // it decides a name, a sibling's where the sibling outranks it, none where
    // they add it at the priority that decides it (a tie, left out as the
    // build leaves it out on a declared target). A stored entry locates
    // nothing ({@link extensionFormulaLoci}), so a cycle a sibling's
    // definition closes through another field of the written entry is named
    // on that field, and a member the target or a sibling package stored is
    // never this write's: the target's own cycle, a sibling's, and a formula
    // that only reads a cycle are not charged to it.
    const ownNames = new Set(base && !extensionWrite ? fieldEntries(base).map(([n]) => n) : []);
    issues.push(...formulaCycleIssues(target, fieldDefs, extensionFormulaLoci(target, entries, ownNames)));
  }

  // [#33072] An extension write's one pass ends here.
  if (extensionWrite) return issues;

  // ── Action `visible` / `disabled` / `pressed` predicates ────────────
  // Record-scoped, same as validation rules: a record-header / row action's
  // `visible` is evaluated by ActionEngine against `{ record, recordId,
  // objectName, user, … }` with fail-closed semantics, so a BARE field ref
  // (`done` instead of `record.done`) throws and the action is silently hidden
  // on every record (the trap behind the #2183 "Mark Done never hides" hunt).
  // Flagging it here turns that into a build error with a corrective message.
  // `disabled` may be a boolean (skip) or a predicate (check).
  const seenActions = new Set<string>();
  const checkAction = (where: string, action: AnyRec, objectName?: string): void => {
    // `objectName` is the declared key on an action; `object` is the rejected
    // alias the strict error map maps back to it ("Did you mean `object` →
    // `objectName`?"), so an action spelling it does not parse (#5017).
    const obj = objectName
      ?? (typeof action.objectName === 'string' ? action.objectName : undefined);
    const name = typeof action.name === 'string' ? action.name : '?';
    const key = `${obj ?? ''}:${name}`;
    if (seenActions.has(key)) return; // de-dup (actions are merged onto objects AND kept top-level)
    seenActions.add(key);
    // The served-row sites: an action's predicates bind the row the surface
    // fetched, so a declared read attachment resolves here and nowhere else.
    check(`${where} · action '${name}' visible`, action.visible, obj, 'record', undefined, undefined, 'action visible');
    if (typeof action.disabled !== 'boolean') {
      check(`${where} · action '${name}' disabled`, action.disabled, obj, 'record', undefined, undefined, 'action disabled');
    }
    // [#27946] The pressed-state predicate binds the same row as `visible`, and
    // it is the predicate a per-reader block exists for (`has(record.viewer) &&
    // record.viewer.vote == 'helpful'`), so it is a served-row site too. No
    // boolean skip: the schema refuses a boolean literal on this key.
    check(`${where} · action '${name}' pressed`, action.pressed, obj, 'record', undefined, undefined, 'action pressed');
    // [#39182] Each notice's condition reads the scope and the row the
    // action's own `visible` reads, so it is checked the same way and is a
    // served-row site too. A boolean literal is settled at authoring time.
    const notices = action.notices;
    if (notices && typeof notices === 'object' && !Array.isArray(notices)) {
      for (const [notice, def] of Object.entries(notices as AnyRec)) {
        if (!def || typeof def !== 'object') continue;
        const visible = (def as AnyRec).visible;
        if (visible === undefined || typeof visible === 'boolean') continue;
        check(`${where} · action '${name}' notice '${notice}' visible`, visible, obj, 'record', undefined, undefined, 'action notice visible');
      }
    }
    // [#47671] What each param's own conditions read.
    issues.push(...actionParamConditionIssues(`${where} · action '${name}'`, action, obj, { types: fieldTypeIndex, multiValued: multiValueFieldIndex }));
    // No `checkNullGuards` here, and the reason is measured rather than assumed
    // (#4811). These predicates DO reach real CEL — a bare authored string is
    // normalized to a `{dialect:'cel'}` envelope by `ExpressionInputSchema` and
    // `objectui`'s renderers preserve it — and a fault IS fail-closed, so the
    // `has(a) && has(b) && a < b` trap genuinely bites here too: the action
    // silently disappears on every record. What blocks the gate is the record
    // BINDING: it is whatever the client fetched (a detail read, or a list row
    // holding only the view's projected columns), and no materialization step
    // exists anywhere on that path. On such a sparse binding `!= null` — the fix
    // this gate prescribes — faults with `No such key`, so gating here would
    // reject working metadata and hand the author a correction that breaks it.
    // Covering this surface means first making the binding total, which is a
    // platform contract change, not a lint change. Ledger: `validate-null-guards.ts`.
    //
    // Nor is the INVERSE rule the answer. "Flag `!= null` on a sparse binding"
    // was evaluated and declined (#8881): on a sparse binding the abort is at
    // key resolution, so `record.a == 'pending'` faults exactly as `!= null`
    // does — `!= null` is one spelling of nine, not the fault. Measured yield
    // over authored metadata in both repos is 2 of 34 record-scoped action
    // predicates, and whether any given one faults depends on the VIEW's
    // `$select` projection (and, through `&&` short-circuiting, on row data),
    // neither of which this pass can see. Full reasoning in the ledger.
  };
  // The stack's top-level `actions` are not an object's own body: an object
  // write reads an empty list here (they are judged at the `action` door). See
  // {@link StackExpressionOptions.runtimeWriteType}.
  for (const action of objectWrite ? [] : recordsOf(stack.actions)) {
    checkAction('stack', action);
  }
  // [#22032, pass 4] NOT fenced on an object write: an object's own
  // `actions[]` predicates are the pass the object save door runs, so the
  // door's findings and their order are the build's for an object body. The
  // one difference is a location, never a verdict: an action also declared
  // top-level was claimed by the loop above in the build (`stack · action …`),
  // and is located here on an object write.
  for (const obj of objects) {
    const objectName = typeof obj.name === 'string' ? obj.name : undefined;
    for (const action of recordsOf(obj.actions)) {
      checkAction(`object '${objectName}'`, action, objectName);
    }
  }

  // ── App landing predicates (`app.landing[].visible`) ───────────────
  // [#28022] An app's per-audience landing: the first entry whose predicate
  // holds names the navigation entry the reader opens on. It reads the
  // signed-in reader (`current_user`, `features`) and no record, so it gets
  // the shared validator's data-independent verdicts (CEL syntax, size, an
  // unknown function, a malformed `has()`) with no object and no bare-field
  // judgement — a `record`-scoped call would prescribe `record.<x>` on a slot
  // that binds no record. The parse already refused a dangling `item` and a
  // `data` read (`checkAppLandingItems`). Apps are not an object's body, so
  // an object write reads an empty list here.
  for (const appDef of objectWrite ? [] : recordsOf(stack.apps)) {
    const appName = typeof appDef.name === 'string' ? appDef.name : '?';
    recordsOf(appDef.landing).forEach((landingEntry, index) => {
      const item = typeof landingEntry.item === 'string' ? landingEntry.item : '?';
      check(`app '${appName}' · landing[${index}] ('${item}') visible`, landingEntry.visible);
    });
  }

  // ── Sharing-rule predicates (security-critical, record-scoped) ─────
  // A criteria sharing rule's `condition` decides which rows a principal sees.
  // It is evaluated against the record, so a bare ref silently changes access.
  // Named `sharingRule` rather than `rule` so the declared-key guard in the
  // test can tell this receiver apart from the VALIDATION rule one — the two
  // are governed by different schemas, and a scan that merged them would let a
  // key declared by either schema pass on both (#5017).
  for (const sharingRule of objectWrite ? [] : recordsOf(stack.sharingRules)) {
    const ruleObj = typeof sharingRule.object === 'string' ? sharingRule.object : undefined;
    const where = `sharingRule '${(sharingRule.name as string) ?? '?'}'${ruleObj ? ` (${ruleObj})` : ''} condition`;
    // `condition` is the authored key `SharingRuleSchema` declares. `criteria`
    // is the RUNTIME spelling of the compiled predicate (`criteria_json`) and
    // `sharing.zod.ts` maps it back to `condition` in its rejection message;
    // `predicate` is refused with no rename at all. #4984 removed exactly this
    // pair one file over; this was the same read left behind (#5017).
    // [#36167] Compiled to a query filter (`compileCelToFilter`), never
    // evaluated as CEL: the list-equality prescription is spelled to lower.
    check(where, sharingRule.condition, ruleObj, 'record', undefined, undefined, undefined, undefined, undefined, undefined, true);
  }

  // ── Hook `condition` predicates (record-scoped gate) ───────────────
  // A lifecycle hook's `condition` skips the handler when false; it is
  // evaluated against the record, so a bare ref silently makes the hook
  // run on every record (or never) instead of the intended subset.
  // A read THROUGH a reference field faults on every write that sets it
  // ({@link hookConditionTraversalIssues}).
  const hookReferences = buildHookConditionReferenceIndex(servedObjects, declaredFieldTypeIndex);
  // [#41996] The operands the null guard reported on each hook's condition,
  // over every target, for the insert-time `previous` pass below, by the
  // hook's position in `recordsOf(stack.hooks)` (a keyed map is re-spread).
  const hookNullGuarded = new Map<number, Set<string>>();
  for (const [hookIndex, hook] of (objectWrite ? [] : recordsOf(stack.hooks)).entries()) {
    const hookName = (hook.name as string) ?? '?';
    // [#33246] Only a hook whose every event reads a stamped stored row may
    // leave out an ordering, a `+` or a `-` over `created_at` / `updated_at`
    // ({@link hookReadsStampedRow}): not on `beforeFind`, `afterFind` or,
    // [#34194], a `beforeInsert` below the stamp's priority.
    const rowIsStamped = hookReadsStampedRow(hook.events, hook.priority);
    // [#33435] …and every hook judges the injected columns a stored row can
    // hold `null` in, and, [#41856] on every event, the stamped timestamps
    // too, as the door does: a `previous.` read on an after-stamp hook was
    // accepted at the build and refused at the door.
    const hookNullGuards = {
      rowIsStamped,
      nullable: flowHookNullableIndex,
      stampedColumns: true,
    };
    // [#33529] On a read event the bare-reference finding is worded for it,
    // and on read events alone the read-event pass refuses every record read,
    // so no null-guard finding keeps one.
    const readEventHookEvents = hookHasReadEvent(hook.events) ? (hook.events as string[]) : undefined;
    const guardNulls = !hookRunsOnReadEventsOnly(hook.events);
    if (typeof hook.object === 'string') {
      check(`hook '${hookName}' (${hook.object}) condition`, hook.condition, hook.object, 'record', undefined, undefined, undefined, undefined, faultOutcomeOf({ kind: 'hook condition' }), undefined, undefined, readEventHookEvents);
      if (guardNulls) issues.push(...hookConditionTraversalIssues(`hook '${hookName}' (${hook.object}) condition`, celSourceOf(hook.condition), hook.object, hookReferences));
      // #4763 — the third instance the issue found lived on exactly this path.
      if (guardNulls) hookNullGuarded.set(hookIndex, new Set(checkNullGuards(
        `hook '${hookName}' (${hook.object}) condition`,
        `hook '${hookName}' condition`,
        hook.condition,
        hook.object,
        undefined,
        undefined,
        hookNullGuards,
      )));
      continue;
    }

    // A hook may target MANY objects (`object: ['a','b']`). Previously any
    // non-string target dropped to `undefined`, so the condition got NO
    // field-awareness at all — a hook filtering on a field that exists on none
    // of its targets passed clean (issue #3583). The hook body runs against
    // each target in turn, so a ref missing from ANY of them silently
    // misbehaves there; validate per target and de-duplicate the
    // object-independent diagnostics (syntax/shape) that every pass repeats.
    const targets = Array.isArray(hook.object)
      ? (hook.object as unknown[]).filter((o): o is string => typeof o === 'string' && o !== '*')
      : [];
    // [#41953] The wildcard, alone or listed, binds the hook to every object:
    // its condition is judged against the injected reference columns.
    const wildcard = hook.object === HOOK_WILDCARD_TARGET
      || (Array.isArray(hook.object) && hook.object.includes(HOOK_WILDCARD_TARGET));
    const wildcardTraversals = wildcard && guardNulls
      ? hookConditionTraversalIssues(`hook '${hookName}' (${HOOK_WILDCARD_TARGET}) condition`, celSourceOf(hook.condition), HOOK_WILDCARD_TARGET, hookReferences)
      : [];
    if (targets.length === 0) {
      // `'*'` (or an unusable shape) — no single field set to judge against;
      // syntax/shape is still validated.
      check(`hook '${hookName}' condition`, hook.condition, undefined, 'record', undefined, undefined, undefined, undefined, undefined, undefined, undefined, readEventHookEvents);
      issues.push(...wildcardTraversals);
      continue;
    }

    const before = issues.length;
    const seen = new Set<string>();
    const kept: ExprIssue[] = [];
    for (const target of targets) {
      const mark = issues.length;
      check(`hook '${hookName}' (${target}) condition`, hook.condition, target, 'record', undefined, undefined, undefined, undefined, faultOutcomeOf({ kind: 'hook condition' }), undefined, undefined, readEventHookEvents);
      if (guardNulls) issues.push(...hookConditionTraversalIssues(`hook '${hookName}' (${target}) condition`, celSourceOf(hook.condition), target, hookReferences));
      if (guardNulls) {
        const reported = checkNullGuards(
          `hook '${hookName}' (${target}) condition`,
          `hook '${hookName}' condition`,
          hook.condition,
          target,
          undefined,
          undefined,
          hookNullGuards,
        );
        hookNullGuarded.set(hookIndex, new Set([...(hookNullGuarded.get(hookIndex) ?? []), ...reported]));
      }
      for (let i = mark; i < issues.length; i++) {
        const issue = issues[i];
        const key = `${issue.message}\u0000${issue.source ?? ''}`;
        // Keep the first occurrence of each distinct diagnostic. A field-unknown
        // finding differs per target (it names the object), so each survives;
        // a syntax error is identical across targets and collapses to one.
        if (!seen.has(key)) {
          seen.add(key);
          kept.push(issue);
        }
      }
    }
    issues.length = before;
    issues.push(...kept, ...wildcardTraversals);
  }

  // [#33214] A hook refusal sentence over declared `params` is a template:
  // compiled here (logic, an unknown formatter, an empty hole and an
  // argument-less `currency` are errors), off an object write, like the hook
  // `condition` walk above.
  if (!objectWrite) issues.push(...hookRefusalTemplateIssues(stack));
  // [#33529] A hook on a read event (`beforeFind` / `afterFind`) whose
  // `condition` reads a record field it does not carry, or [#43494] an
  // optional member of the read's request unguarded, off an object write,
  // like the hook `condition` walk above.
  if (!objectWrite) issues.push(...hookReadEventConditionIssues(stack, (object, field) => fieldIndex.get(object)?.includes(field)));
  if (!objectWrite) issues.push(...hookConditionScopeIssues(stack, (hookIndex) => hookNullGuarded.get(hookIndex)));

  // [#24798] The bulk `confirmText` template slots: an object's own
  // `listViews` on every run (an object write included — they are the
  // object's own body), a view's list containers off an object write.
  issues.push(...bulkConfirmTextIssues(stack, { views: !objectWrite, objects: true }));
  // [#24814] The action copy template slots: an object's own `actions[]` on
  // every run (an object write included), the top-level `actions` and the
  // pages' action rows off an object write. Errors since #25680, a holeless
  // `${…}` sentence included since #25709.
  issues.push(...actionCopyTemplateIssues(stack, { actions: !objectWrite, objects: true, pages: !objectWrite }));
  // [#34273] An action refusal sentence over declared `params` — the hook
  // refusal's compile half, on the same collections the copy pass reads.
  issues.push(...actionRefusalTemplateIssues(stack, { actions: !objectWrite, objects: true }));
  // [#35356] ADR-0157 D4/D6: a working-day call in a field's expression
  // `defaultValue` (every run) or a seed record's expression value (off an
  // object write), the two value sites the passes above do not walk.
  issues.push(...workingDayValueSiteIssues(stack, { data: !objectWrite }));
  // [#37909, ruling P3] Each translated validation-rule message
  // (`objects.OBJECT._validations.RULE.message`), judged as the authored
  // message is, off an object write (the object write's snapshot carries no
  // bundle; a `translation` write ran this pass alone, above).
  if (!objectWrite) issues.push(...ruleMessageTranslationIssues(stack, { atSaveDoor: false, fields: fieldIndex }));
  // [#45979] Each translated sentence of a hook's or an action's declared
  // refusal, judged as the declared sentence is, off an object write for the
  // same reason.
  if (!objectWrite) issues.push(...refusalTranslationTemplateIssues(stack));

  return issues;
}

/** The slot as {@link closedScopeTemplateRefusal}'s sentences name it. */
const BULK_CONFIRM_TEXT_SLOT = "A bulk action's `confirmText`";

/** A blank sentence — `trim()`'s whitespace set is exactly `\s`. */
const BLANK_TEXT = /^\s*$/;

/** The label segment for a named list view (`listViews.<key>`). */
const LIST_VIEWS_LABEL = 'listViews';

/**
 * [#24798, ruling B] Judge every bulk action def's `confirmText` — the
 * ADR-0032 `template` slot `ui/bulk-action.zod.ts` declares over a CLOSED
 * scope, `bulkConfirmTemplateRoots(def)` (`count` and the def's params by
 * name). The same two steps the flow text slots take above, in the same
 * order, through the same judge: a single-brace token or a hole over an
 * unbound root is named by `closedScopeTemplateRefusal` (the template judge's
 * closed-scope entry), and a text carrying neither is compiled as the
 * `template` it is (`validateExpression('template', …)`), which names a hole
 * holding logic or an unknown formatter. A blank sentence is named too.
 *
 * [#25205] Every finding is an `error`, as the flow text slots' are: the three
 * doors refuse the text, and the publish gate answers its 422. Each of these
 * texts parsed before the slot was typed, so the refusal is a narrowing no
 * ADR-0087 conversion carries; under the amended 「甲」 (record 6303865025) it
 * ships in 18.x as its own BREAKING minor (the `validatePagePredicateBounds`
 * precedent: advisory first, in #24798, refusal after). The parse is not
 * narrowed: a stored view keeps loading, and its next save is judged here.
 * The containers walked: a view's `list` and each `listViews.<key>`, a
 * standalone list view (the flattened overlay or the ViewItem record), and an
 * object's `listViews.<key>`.
 */
function bulkConfirmTextIssues(
  stack: AnyRec,
  { views: judgeViews, objects: judgeObjects }: { views: boolean; objects: boolean },
): ExprIssue[] {
  const issues: ExprIssue[] = [];
  // Every metadata read below is a literal read off a receiver the #5017
  // meta-test tables (`stack`, `obj`, `bulkDef`, and `viewEntry`, a union of
  // shapes): a `.length` or a label string spelling `listViews.` would read
  // as one more receiver to it, so the loops index by hand and the label is
  // joined from LIST_VIEWS_LABEL.
  const judgeContainer = (container: unknown, at: string): void => {
    if (!container || typeof container !== 'object') return;
    const listed = (container as AnyRec).bulkActionDefs;
    if (!Array.isArray(listed)) return;
    let di = -1;
    for (const bulkDef of listed as AnyRec[]) {
      di += 1;
      if (!bulkDef || typeof bulkDef !== 'object' || bulkDef.confirmText === undefined) continue;
      const confirmSource = templateSlotSource(bulkDef.confirmText);
      if (confirmSource === undefined) continue; // neither a string nor a template envelope: the parse refuses its shape
      const label = typeof bulkDef.name === 'string' ? ` '${bulkDef.name}'` : '';
      const where = `${at} · bulkActionDefs[${di}]${label} confirmText`;
      const refuse = (message: string, quoted: string): void => {
        issues.push({ where, message, source: quoted, severity: 'error' });
      };
      if (BLANK_TEXT.test(confirmSource)) {
        refuse(
          `${BULK_CONFIRM_TEXT_SLOT} is blank, so the confirm step shows an empty sentence where the default one names `
            + 'the record count: write the sentence, or remove the key to show the default.',
          confirmSource,
        );
        continue;
      }
      const refusal = closedScopeTemplateRefusal(confirmSource, { slot: BULK_CONFIRM_TEXT_SLOT, roots: bulkConfirmTemplateRoots(bulkDef) });
      if (refusal !== undefined) {
        refuse(refusal, confirmSource);
        continue;
      }
      for (const e of validateExpression('template', confirmSource).errors) refuse(e.message, e.source);
    }
  };
  const judgeListViews = (named: unknown, owner: string): void => {
    if (!named || typeof named !== 'object' || Array.isArray(named)) return;
    for (const [key, lv] of Object.entries(named as AnyRec)) judgeContainer(lv, `${owner} · ${LIST_VIEWS_LABEL}.${key}`);
  };
  if (judgeViews) {
    let vi = -1;
    for (const viewEntry of recordsOf(stack.views)) {
      vi += 1;
      const viewName = typeof viewEntry.name === 'string' ? viewEntry.name : typeof viewEntry.object === 'string' ? viewEntry.object : `#${vi}`;
      // The two standalone shapes `PUT /api/v1/meta/view` carries and the
      // publish gate snapshots as `views: [item]` — recognised as the list-view
      // field rules recognise them (`validate-list-view-field-refs.ts`): the
      // flattened list overlay (the `ListView` at the top level) and the
      // ViewItem record (one level down, in `config`). Without them a view
      // write would run this pass over nothing.
      if (viewEntry.viewKind === 'list') {
        const record = viewEntry.config !== null && typeof viewEntry.config === 'object' && !Array.isArray(viewEntry.config);
        judgeContainer(record ? viewEntry.config : viewEntry, `view '${viewName}' (${record ? 'ViewItem record' : 'flattened list overlay'})`);
      }
      judgeContainer(viewEntry.list, `view '${viewName}' · list`);
      judgeListViews(viewEntry.listViews, `view '${viewName}'`);
    }
  }
  if (judgeObjects) {
    let oi = -1;
    for (const obj of recordsOf(stack.objects)) {
      oi += 1;
      judgeListViews(obj.listViews, `object '${typeof obj.name === 'string' ? obj.name : `#${oi}`}'`);
    }
  }
  return issues;
}
