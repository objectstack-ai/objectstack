// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25522 cut 16] The body of `ObjectQL#validate`, the write preview (run the
 * write path's own verdict over candidate rows and report it, persisting
 * nothing), moved out of `engine.ts`.
 *
 * A MOVE, not a redesign. The exported function below is the body of the
 * `ObjectQL` method of the same name as it stood, re-indented one level and
 * otherwise unedited. The method's docblock stays on the method in
 * `engine.ts`, which is still the contract.
 *
 * ## How the moved body reaches the class
 *
 * The shape #23050 set for `rest-server.ts`, applied as
 * `engine-driver-options.ts` applies it. The class keeps `validate` with name,
 * modifiers, signature, docblock and position; its body becomes one literal of
 * exactly the {@link ValidateHost} members it reads, plus a `.call`. The fields
 * it reads (`_registry`, `_writeWallVerdict`, `logger`, `_writeGateProbe`) go
 * as GETTERS, so each read happens when the body makes it, as it did; the body
 * assigns no field. The methods it calls go as late-bound closures over the
 * instance, so a double or spy set on the engine is still the one a call
 * reaches.
 *
 * ## Module helpers
 *
 * Seven helpers are read by this body AND by bodies that stay:
 * `undeclaredWriteFieldErrors` and `stripComputedWriteFields` (`insert`,
 * `update`), `droppedFieldEvents` (`insert`), `insertStaticReadonlySubject`
 * (`insert`, `withholdInsertReadonlyFromHooks`), `updateStaticReadonlySubject`
 * (`update`, `staticReadonlyStoredView`), `shouldSkipStateMachine` (`insert`,
 * `update`) and `servedAsStored` (`engine-master-detail-related.ts`). One home
 * each: they stay declared in `engine.ts`, exported in place (`servedAsStored`
 * already was), and are imported here, never copied. Nothing re-exports them
 * from the package entry, so the published surface does not move.
 *
 * That import is a run-time module cycle (`engine.ts` imports this module,
 * this module imports `engine.ts`). Nothing here runs at module evaluation,
 * only declarations, and `engine.ts` imports this module after every module
 * this one imports, so the engine's evaluation order is what it was. The
 * published build bundles both files into one, where the cycle does not
 * exist.
 */

import { withOperationTimezone } from './context-timezone.js';
import { multiValueStorageForm } from '@objectstack/core';
import { RAW_FILE_VALUES_CONTEXT_KEY } from '@objectstack/spec/data';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ValidateDataIssue, ValidateDataResponse } from '@objectstack/spec/api';
import type { WriteObservabilityOptions } from '@objectstack/spec/contracts';
import { validateRecordInScope, normalizeBlankTypedValues, normalizeNumericStringValues, ValidationError, authoredEntriesOf, valueShapeStrictEffective, mediaStrictEffective } from './validation/record-validator.js';
import { evaluateValidationRules, hasParentScopedRequiredWhen, stripReadonlyFields, stripRuntimeOwnedFields } from './validation/rule-validator.js';
import { createBatchSummaryAccumulator } from './summary-batch-accumulation.js';
import { attachInsertSummaryDependents } from './engine-update.js';
import {
  applyStoredExpressionsToPatch, autonumberFieldNames, computeStoredExpressions, formulaValuesFor, hookMatchesObject,
  planStoredExpressions, replacedStoredExpressionFields, storedExpressionsReading,
} from './engine-top-level.js';
import type { FormulaPlanEntry, StoredExpressionServing } from './engine-top-level.js';
import { isWithheldNow } from './hook-package-switch.js';
import { withoutAwaitedNumberFaults } from './autonumber-reader-faults.js';
import { AwaitedRequirements } from './autonumber-required-readers.js';
import { insertRowBlanks, storedRowBlanks } from './declared-fields.js';
import { declaredOptionLabels } from './formula-option-labels.js';
import { formulaWorkCalendarsFor } from './formula-work-calendars.js';
import { resolveMasterDetailRelation } from './master-detail.js';
import { previewReadonlyWhenLocks } from './preview-readonly-when.js';
import { assertRecordCurrencyCodes, CURRENCY_CODE_REQUIRED_CODE, followParentCurrencyCodes, parentCodeFieldServingOf, recordCurrencyPairs, RecordCurrencyCodeRequiredError, touchesRecordCurrency } from './validation/record-currency-code.js';
import { assertUnitCodes, isUnitCodeRefusal, organizationUnitRowsOf, readOrganizationUnits, touchesUnitCodes, UNIT_CODE_REQUIRED_CODE } from './validation/unit-code-membership.js';
import { assertFollowedCurrencyCodesUnchanged, parentCurrencyLockReads, touchesFollowedCurrencyCode } from './record-currency-parent-lock.js';
import { homeAmountOutputs, homeAmountsTouched, isHomeAmountRefusal, planHomeAmounts, projectHomeAmounts } from './home-amount-projection.js';
import { currencyDigitsOver } from './stored-currency-rounding.js';
import { currencyDecimalsOver } from './validation/currency-decimals.js';
import { fieldsMovedBy, planComputedSteps, planConversions, type Conversions } from './computed-write-steps.js';
import { treeParentGuard } from './tree-parent-cycle.js';
import { judgeNamedOwningCompany } from './owning-company-stamp.js';
import { baseQuantitiesTouched, baseQuantityOutputs, isBaseQuantityRefusal, planBaseQuantities, projectBaseQuantitiesOntoPatch, projectBaseQuantitiesOntoRows, StaleUnitFactorError, UNIT_FACTOR_MISSING_CODE } from './base-quantity-projection.js';
import { masterDetailHeadersCallerReads, referencesBesideStoredMembers, referencesCheckedBeforeRules } from './engine-referential-integrity.js';
import { BatchReferenceAnswers } from './reference-check-batch.js';
import { NamedReferenceReads } from './engine-referential-integrity.js';
import { resolveEngineUpdateDispatch, type EngineUpdateDispatchData } from './engine-update-dispatch.js';
import { writeDataOwnKeys } from './write-payload-own-keys.js';
import {
  droppedFieldEvents,
  insertStaticReadonlySubject,
  servedAsStored,
  shouldSkipStateMachine,
  stripComputedWriteFields,
  undeclaredWriteFieldErrors,
  updateStaticReadonlySubject,
} from './engine.js';
import type { ObjectQL, WriteWallRowVerdict } from './engine.js';
import { ObjectQLStatics } from './engine.js';
import { attachRuleMessageRendering } from './engine-rule-message-rendering.js';

/**
 * The `ObjectQL` members the functions below read — every one of them, and no
 * other; each function's `this` is the `Pick` of the members IT reads. Each is
 * typed AS the class member (an indexed access on the class), so a change to a
 * member's type on the class is a change here too, and naming a member the
 * class does not have is a compile error. See the module header for which
 * members are getters, and which one also has a setter.
 */
export interface ValidateHost {
  readonly _registry: ObjectQL['_registry'];
  readonly _writeWallVerdict: ObjectQL['_writeWallVerdict'];
  readonly logger: ObjectQL['logger'];
  readonly _writeGateProbe: ObjectQL['_writeGateProbe'];
  resolveObjectName: ObjectQL['resolveObjectName'];
  permissionResolution: ObjectQL['permissionResolution'];
  resolveDefaultPermissions: ObjectQL['resolveDefaultPermissions'];
  initializeSummaryFields: ObjectQL['initializeSummaryFields'];
  applyFieldDefaults: ObjectQL['applyFieldDefaults'];
  staticReadonlyCreateStrip: ObjectQL['staticReadonlyCreateStrip'];
  mediaValueShapeStrictFor: ObjectQL['mediaValueShapeStrictFor'];
  valueShapeStrictFor: ObjectQL['valueShapeStrictFor'];
  validationMessageContext: ObjectQL['validationMessageContext'];
  buildEvalUser: ObjectQL['buildEvalUser'];
  findOne: ObjectQL['findOne'];
  readUpdatePriorRow: ObjectQL['readUpdatePriorRow'];
  resolvePreviewParents: ObjectQL['resolvePreviewParents'];
  resolvePredicateRelated: ObjectQL['resolvePredicateRelated'];
  resolveOptionPermissions: ObjectQL['resolveOptionPermissions'];
  getSummaryDescriptors: ObjectQL['getSummaryDescriptors'];
  // [#34821] What computes a parent's fields calculated from the roll-ups a multi-row insert moves.
  readonly facade: ObjectQL;
  getSchema: ObjectQL['getSchema'];
  resolveFormulaPermissions: ObjectQL['resolveFormulaPermissions'];
  resolveFormulaRelated: ObjectQL['resolveFormulaRelated'];
  formulaOptionLabels: ObjectQL['formulaOptionLabels'];
  assertReferencesResolve: ObjectQL['assertReferencesResolve'];
  previewHomeAmounts: ObjectQL['previewHomeAmounts'];
  homeAmountServing: ObjectQL['homeAmountServing'];
  find: ObjectQL['find'];
  getDriver: ObjectQL['getDriver'];
  buildDriverOptions: ObjectQL['buildDriverOptions'];
  // [#44465] Which hooks the write would run first; the preview runs none of them.
  readonly hooks: ObjectQL['hooks'];
}

/**
 * [#44465] The finding codes that say "this field is blank" and nothing else.
 * Any other code may be about a value, and a wrong value stays a refusal.
 * One such refusal is still a warning: the factor of a unit just changed
 * ({@link StaleUnitFactorError}), which the app may send too. Its warning
 * carries the write's own sentence, for the field is not blank.
 */
const BLANK_FINDING_CODES: ReadonlySet<string> = new Set(['required', UNIT_CODE_REQUIRED_CODE, CURRENCY_CODE_REQUIRED_CODE, UNIT_FACTOR_MISSING_CODE]);

/**
 * [#44465] May the app still fill a field of this row before it is stored?
 * Yes when a hook the app declares runs before this write validates: a
 * metadata-bound `before*` hook of the write's verb (`meta`, the line
 * `triggerHooks` draws for `skipAutomations`) that covers the object, on a
 * write that skips no automations. One of a switched-off package would not run
 * ({@link isWithheldNow}, #39769) and does not count. What such a hook itself
 * refuses stays unknown to the preview, which runs none.
 *
 * ⛔ A code-registered hook does not count. The platform's stamps and guards
 * and the flow triggers register there, several of them on every object, and
 * the engine cannot tell one that fills from one that refuses. Nor is a
 * declared hook's `condition` or body read: the answer is "it may".
 */
function appMayFillBlanks(
  host: Pick<ValidateHost, 'hooks'>,
  object: string,
  mode: 'insert' | 'update',
  context: ExecutionContext | undefined,
): boolean {
  if (context?.skipAutomations) return false;
  return (host.hooks.get(mode === 'insert' ? 'beforeInsert' : 'beforeUpdate') ?? [])
    .some((entry) => entry.meta && hookMatchesObject(entry, object) && !isWithheldNow(entry));
}

/**
 * [#44006] The part of an update row whose references the write would judge,
 * for {@link ValidateHost.assertReferencesResolve} alone: `row` without
 *
 *  - what `stored` holds already. The write forgives such a value (#29062);
 *    taken out here, it is not read for either. `stored` holds only what this
 *    caller's read door serves as stored, the image that forgiveness compares.
 *  - a field in `unjudged`, whose `readonlyWhen` lock could not be judged on
 *    what this caller is served ([#46967], `preview-readonly-when.ts`). What a
 *    judged lock takes is out of `row` already. For such a field the preview
 *    may accept a reference the write refuses. It never refuses for that
 *    reason a row the write accepts.
 */
function addedReferences(
  row: Record<string, unknown>,
  stored: Record<string, unknown>,
  unjudged: readonly string[],
): Record<string, unknown> {
  const added = { ...row };
  for (const name of unjudged) delete added[name];
  for (const [name, value] of Object.entries(added)) {
    const members = Array.isArray(value) ? value : [value];
    const left = referencesBesideStoredMembers({ [name]: members }, stored, name)[name] as unknown[];
    if (left.length < members.length) added[name] = left;
  }
  return added;
}

/**
 * [#46079] Put the stored computed fields on `rows` as the write puts them on
 * the row it stores, so that `required` and the rules judge that value and a
 * value the caller sent for such a field never stands. Everything is the
 * write's: the plan, `computeStoredExpressions`, the door that serves the hop,
 * and the two passes, which matter where one computed field reads another.
 * An update is computed over its stored row with the patch laid over it.
 *
 * A field is left out of the row, and so not judged, where the answer would
 * tell this caller about a value that is not theirs to read, or where there is
 * no row to compute over:
 *  - it reads a column of the stored row in `withheld`, itself or through a
 *    conversion this row makes. The write computes it from the full row, so
 *    the preview may accept what the write refuses;
 *  - it reads through a reference and the caller may not write (`mayWrite`);
 *  - an update holds no stored row here;
 *  - a conversion it reads is refused.
 *
 * [#46080] A home amount or a base quantity one of them reads is converted
 * first, in the write's order (`computed-write-steps.ts`), and put on the row
 * beside it: a rule that compares the two sees the pair the write stores.
 *
 * [#46967] `beforeHooks` is the write's first pass alone: every computed field
 * in one silent pass and no conversion, the row its `readonlyWhen` locks judge.
 *
 * Answers, per row, the fields whose sent value the write would replace, the
 * refusal of a conversion made here, and the fields left out (`left`).
 */
async function computePreviewedExpressions(
  host: Pick<ValidateHost, 'facade' | 'resolveFormulaPermissions' | 'resolveFormulaRelated' | 'homeAmountServing' | '_registry' | 'find'>,
  plan: FormulaPlanEntry[],
  write: {
    object: string; schema: any; mode: 'insert' | 'update'; context: ExecutionContext | undefined; mayWrite: boolean;
    permissionResolution: ReturnType<ObjectQL['permissionResolution']>; onFault: StoredExpressionServing['onFault'];
    beforeHooks?: true;
  },
  rows: Record<string, unknown>[],
  storedRows: ReadonlyArray<Record<string, unknown> | undefined>,
  withheld: ReadonlyArray<readonly string[]>,
  suppliedRows: ReadonlyArray<Record<string, unknown>>,
  skip: (i: number) => boolean,
): Promise<{ replaced: string[][]; refusals: unknown[]; left: string[][] }> {
  const { object, schema, mode, context } = write;
  const names = new Set(plan.map((entry) => entry.name));
  const homeServing = host.homeAmountServing(context);
  const serving: StoredExpressionServing = {
    permissionsFor: (part, records) => host.resolveFormulaPermissions(object, part, records, context, write.permissionResolution),
    relatedFor: (part, records) => host.resolveFormulaRelated(schema, part, records, context),
    optionLabelsFor: (part) => declaredOptionLabels(schema, part),
    workCalendarsFor: (part, records) => formulaWorkCalendarsFor(host.facade, part, records, context),
    currencyDigitsFor: (part, records) => currencyDigitsOver(part, records, homeServing, (row) => ObjectQLStatics.homeAmountOrganizationOf(row, context)),
    blanks: mode === 'update' ? storedRowBlanks(schema) : insertRowBlanks(schema, [
      ...homeAmountOutputs(planHomeAmounts(schema)), ...baseQuantityOutputs(planBaseQuantities(schema)),
    ]),
  };
  // The write's first pass is silent. Without it the answer is the same where no computed field reads another.
  const sinks = !write.beforeHooks && storedExpressionsReading(plan, names).length > 0 ? [undefined, write.onFault] : [write.onFault];
  const steps = write.beforeHooks ? { first: plan, rounds: [] } : planComputedSteps(plan, schema);
  const conversions = planConversions(schema);
  const refusals: unknown[] = [];
  const hops = write.mayWrite ? [] : plan.flatMap((entry) => [...(entry.hops?.keys() ?? [])]);
  const sent = rows.slice();
  // Rows that compute the same fields are computed together, so a hop is read once for all of them.
  const together = new Map<string, { part: FormulaPlanEntry[]; at: number[] }>();
  const judged = rows.map((row, i): FormulaPlanEntry[] => {
    if (skip(i)) return [];
    const unread = new Set([...hops, ...(withheld[i] ?? []).filter((name) => !names.has(name) && !(name in row))]);
    // An update makes the conversions its row moves; the result of any other is read as stored.
    const written = Object.fromEntries([...fieldsMovedBy(Object.keys(row), plan, conversions)].map((name) => [name, true]));
    const unknown = fieldsMovedBy(unread, plan, mode === 'insert' ? conversions : {
      homeAmounts: homeAmountsTouched(conversions.homeAmounts, written), baseQuantities: baseQuantitiesTouched(conversions.baseQuantities, written),
    });
    const left = mode === 'update' && !storedRows[i] ? plan : plan.filter((entry) => unknown.has(entry.name));
    rows[i] = { ...row };
    for (const { name } of left) delete rows[i]![name];
    const part = plan.filter((entry) => !left.includes(entry));
    const key = part.map((entry) => entry.name).join();
    if (!together.has(key)) together.set(key, { part, at: [] });
    together.get(key)!.at.push(i);
    return part;
  });
  const image = (i: number): Record<string, unknown> => ({ ...storedRows[i], ...rows[i] });
  // [#46116] A link a row sets counts for its computed fields only when the
  // caller may read the linked record, as in the write (`NamedReferenceReads`).
  const namedReferences = new NamedReferenceReads({ find: (o, q) => host.find(o, q as never), logger: host.facade['logger'] }, schema, context);
  const compute = async (part: FormulaPlanEntry[], at: number[], onFault: StoredExpressionServing['onFault']): Promise<void> => {
    const writes = at.map((i) => ({ data: rows[i], supplied: suppliedRows[i], storedRows: storedRows[i] ? async () => [storedRows[i]] : undefined }));
    const computed = await computeStoredExpressions(part, at.map(image), context, {
      ...serving, onFault,
      relatedFor: async (plan, records) => host.resolveFormulaRelated(schema, plan, await namedReferences.over(plan, records, (k) => writes[k]), context),
    }, mode === 'update' ? at.map((i) => storedRows[i]) : undefined);
    at.forEach((i, k) => {
      if (mode === 'update') applyStoredExpressionsToPatch(rows[i]!, computed[k]!, storedRows[i]);
      else Object.assign(rows[i]!, computed[k]);
    });
  };
  const door = {
    readUnitRows: organizationUnitRowsOf({ _registry: host._registry, find: (o, q) => host.find(o, q as never) }, context as Record<string, unknown> | undefined),
    organizationOf: (row: Record<string, unknown>) => ObjectQLStatics.homeAmountOrganizationOf(row, context),
  };
  const convert = async ({ homeAmounts, baseQuantities }: Conversions, i: number): Promise<void> => {
    const row = { ...rows[i]! };
    const converted = mode === 'insert' ? homeAmounts : homeAmountsTouched(homeAmounts, row);
    if (converted.length > 0) {
      Object.assign(row, await projectHomeAmounts(converted, { ...storedRows[i], ...row }, homeServing, {
        object, operation: mode, organizationId: door.organizationOf({ ...storedRows[i], ...row }), recordId: storedRows[i]?.id,
      }));
    }
    if (mode === 'insert') await projectBaseQuantitiesOntoRows(object, schema, [row], door, undefined, undefined, baseQuantities);
    rows[i] = mode === 'insert' ? row : await projectBaseQuantitiesOntoPatch(object, schema, row, async () => [storedRows[i]], door, baseQuantities);
  };
  for (const { part, at } of together.values()) {
    const first = steps.first.filter((entry) => part.includes(entry));
    for (const onFault of first.length > 0 ? sinks : []) await compute(first, at, onFault);
    let open = at;
    for (const [r, round] of steps.rounds.entries()) {
      const waiting = steps.rounds.slice(r).flatMap((later) => later.expressions).filter((entry) => part.includes(entry));
      if (waiting.length === 0) break;
      for (const i of open) {
        // The refusal is the row's answer, given where the row is judged.
        await convert(round, i).catch((refusal: unknown) => {
          refusals[i] = refusal;
          for (const { name } of waiting) delete rows[i]![name];
        });
      }
      open = open.filter((i) => refusals[i] === undefined);
      await compute(round.expressions.filter((entry) => part.includes(entry)), open, write.onFault);
    }
  }
  const left = judged.map((part) => plan.flatMap((entry) => (part.includes(entry) ? [] : [entry.name])));
  return { refusals, left, replaced: judged.map((part, i) => replacedStoredExpressionFields(part.filter(({ name }) => name in rows[i]!), suppliedRows[i], sent[i], [rows[i]!])) };
}

/** The body of `ObjectQL#validate`; the method's docblock there is its contract. */
export async function validate(
  this: Pick<ValidateHost, 'resolveObjectName' | '_registry' | 'permissionResolution' | 'resolveDefaultPermissions' | 'initializeSummaryFields' | 'applyFieldDefaults' | '_writeWallVerdict' | 'staticReadonlyCreateStrip' | 'logger' | 'mediaValueShapeStrictFor' | 'valueShapeStrictFor' | 'validationMessageContext' | 'buildEvalUser' | 'findOne' | 'readUpdatePriorRow' | 'resolvePreviewParents' | '_writeGateProbe' | 'resolvePredicateRelated' | 'resolveOptionPermissions' | 'getSummaryDescriptors' | 'facade' | 'getSchema' | 'resolveFormulaPermissions' | 'resolveFormulaRelated' | 'formulaOptionLabels' | 'assertReferencesResolve' | 'previewHomeAmounts' | 'homeAmountServing' | 'find' | 'getDriver' | 'buildDriverOptions' | 'hooks'>,
  object: string,
  data: Record<string, unknown> | Record<string, unknown>[],
  options?: {
      mode?: 'insert' | 'update';
      context?: ExecutionContext;
      /**
       * [#20805] The write's own strip listener: called once per `reason` for
       * the fields the write WOULD drop from these rows — the same events, in
       * the same shape, that `insert` / `update` report through
       * `WriteObservabilityOptions.onFieldsDropped`. A listener that throws is
       * logged and ignored, as on the write.
       */
      onFieldsDropped?: WriteObservabilityOptions['onFieldsDropped'];
    },
): Promise<ValidateDataResponse> {
  object = this.resolveObjectName(object);
  // [ADR-0053 D-D1 item 16] A context built without a zone is completed here as
  // the write's middleware chain completes it, a system operation where its
  // object names a day. No chain runs in a preview, and all below reads
  // `options.context`: a default's or a rule's `today()` names the day the write names.
  const mode = options?.mode ?? 'insert';
  if (options?.context) {
    options = { ...options, context: await withOperationTimezone(this.facade, { object, operation: mode, context: options.context }) };
  }
  const schemaForValidation = this._registry.getObject(object);

  // [#4633] `insert()` resolves `defaultValue`s and seeds owned roll-up
  // `summary` fields BEFORE it validates, so a required field carrying a
  // default is never missing by the time `validateRecord` runs. The preview
  // has to walk the same two steps or it reports `required` on a row the
  // write happily creates — a FALSE ALARM, and the one failure mode the
  // ruling that created this operation set out to prevent. (Measured on the
  // import dry run: `tier: { required: true, defaultValue: 'standard' }`
  // unmapped ⇒ preview `failed`, write `created`.)
  //
  // Both helpers are pure and synchronous: they read the registry, copy the
  // row, and touch neither driver nor hook — so running them here keeps the
  // "nothing is WRITTEN" contract intact.
  //
  // ⚠️ "Nothing is executed" is no longer literally true and must not be
  // restated as if it were: a traversing validation rule needs its related
  // rows, so this operation issues a READ per reference field the rules name
  // (see the `previewRelatedForRow` block below), and [#22445] an
  // `update`-mode row that carries its address issues two READS of the
  // stored row — the read door under the caller's own context, then the
  // write's own prior-row read (the `storedRows` block below), and [#22474]
  // an object with a parent-scoped `requiredWhen` issues two READS of the
  // master-detail headers its rows name, the same two doors in the same
  // order (the `previewParents` block below). Nothing is
  // written, no write hook runs (a read through the read door fires its read
  // hooks, as the related read always has), and the
  // RELATED read happens only for a caller who passes the arms the
  // write-gate probe RUNS — ⛔ never a category of the write decision, and
  // ⛔ not a promise the write would succeed (`registerWriteGateProbe` names
  // those arms, and the families it does not carry).
  // `update()` deliberately does not default (#2706: a PATCH's explicit
  // `null` means "clear it"), so neither does an `update`-mode preview.
  // [#20308] The write doors read a blank on a non-string-typed column as
  // `null` before anything else; the preview does the same at the same point,
  // or a blank on a required field with a `defaultValue` would preview
  // `required` while the write takes the default. [#20309] Likewise a
  // numeric string on a number field is its number here, as on the write.
  // A write reduces each row to its own columns (`writeDataOwnKeys`); the
  // preview makes that same call here, so a dry run and the write judge one
  // image of the row. Each row is a copy.
  const submittedRows = writeDataOwnKeys(normalizeNumericStringValues(
    schemaForValidation,
    normalizeBlankTypedValues(schemaForValidation, Array.isArray(data) ? data : [data]),
  ));
  // [#20805] THE WRITE'S DOORS, run here by the same functions and in the
  // write's order, so a dry run predicts what the write will do rather than
  // judging a payload the write never stores:
  //  1. the declared-field door (`undeclaredWriteFieldErrors`) — an
  //     undeclared key is refused exactly as `insert()` / `update()` refuse
  //     it: thrown, `INVALID_FIELD` / 400, naming the field. It used to be
  //     answered `valid: true` here while the write refused the row.
  //  2. the computed-field door (`stripComputedWriteFields`) — a `formula`
  //     value is taken out and reported under `computed`, in every context.
  //  3. the caller-write strips (below, after the defaults, where the write
  //     runs them) — reported under `readonly`.
  // Reported through `options.onFieldsDropped`, the listener the write
  // reports through.
  const refusal = undeclaredWriteFieldErrors(
    object,
    schemaForValidation as { fields?: unknown } | undefined,
    submittedRows,
  ).find((e) => e !== undefined);
  if (refusal) throw refusal;
  const computedStrip = stripComputedWriteFields(
    schemaForValidation as { fields?: unknown } | undefined,
    submittedRows,
  );
  const rawRows = computedStrip.rows as Record<string, unknown>[];
  const nowSnapshot = new Date();
  // [#20082] The preview's ONE permission resolution, shared by its CEL
  // defaults and its option gates below, exactly as the write shares one. A
  // resolution failure rejects the preview for a row whose `can` default needed
  // it, as it fails the write.
  const permissionResolution = this.permissionResolution(options?.context);
  const defaultPermissionsFor = mode === 'insert'
    ? await this.resolveDefaultPermissions(object, rawRows, options?.context, permissionResolution)
    : () => undefined;
  const rows: Record<string, unknown>[] = mode === 'insert'
    ? rawRows.map((row) => this.initializeSummaryFields(
        object,
        this.applyFieldDefaults(object, row, options?.context, nowSnapshot, defaultPermissionsFor(row)),
      ) as Record<string, unknown>)
    : rawRows.slice();

  // [#25062] THE LAYER 0 TENANT WALL'S VERDICT on each row, from the layer
  // that owns the wall ({@link registerWriteWallVerdict}), over the rows as
  // the preview holds them: after the defaults, before any hook. The write
  // asks its wall twice, and so does this: on the payload before the strips
  // (here; the write's middleware), and on the rows the strips leave (below;
  // the write's stored-image seam). A refused row is answered with the
  // write's refusal (the `results` block below) and reaches nothing the write
  // does not run for it; an admitted row whose organization the wall judges
  // keeps the column through the static `readonly` strip, as `insert()` /
  // `update()` keep it. `null` (nothing registered, or the wall not asked)
  // leaves every row to the strip, exactly as before. ⛔ Nothing here reads
  // the posture or the context's organizations: the verdict is the wall's
  // own, read as a value.
  //
  // [#44848] The first ask hands over the caller's rows as sent too, so a row
  // that names a field the caller may not write is refused with the write's
  // refusal. `submittedRows`, for the reason the write-gate probe below is
  // handed them: the middleware judges the keys the caller sent.
  const askWriteWall = async (asked: Record<string, unknown>[], submitted?: Record<string, unknown>[]) => {
    if (!this._writeWallVerdict || asked.length === 0) return null;
    const verdicts = await this._writeWallVerdict(object, mode, options?.context, asked, submitted);
    if (verdicts && verdicts.length !== asked.length) {
      throw new Error(
        `[ObjectQL] the write-wall verdict answered ${verdicts.length} verdict(s) for ` +
          `${asked.length} row(s) of '${object}'`,
      );
    }
    return verdicts;
  };
  const refusalIn = (verdict: WriteWallRowVerdict | undefined) =>
    verdict && verdict.admitted === false ? verdict : undefined;
  const wallVerdicts = await askWriteWall(rows, submittedRows as Record<string, unknown>[]);
  const wallRefusals = rows.map((_, i) => refusalIn(wallVerdicts?.[i]));
  const wallRefusalOf = (i: number) => wallRefusals[i];
  const wallJudgesOrganizationOf = (i: number): boolean => {
    const verdict = wallVerdicts?.[i];
    return verdict?.admitted === true && verdict.judgesOrganization === true;
  };
  const heldBeforeStrips = rows.slice();

  // [#20805] 3. The caller-write strips, over the defaulted rows with the
  // caller's rows as `supplied` — where the write runs them (after the
  // defaults; the write's hooks, which this preview does not run, sit in
  // between) and under the write's `isSystem` gate. The same functions:
  // on `insert`, `stripRuntimeOwnedFields` and then
  // `staticReadonlyCreateStrip` (the static `readonly` strip with its
  // re-default); on `update`, `stripReadonlyFields`, which covers both on
  // that verb. No logger: a preview writes nothing, and a strip line says
  // the value was not stored.
  //
  // ⚠️ On `update`, a supplied `id` is read as the address the write binds —
  // every update door folds the target id into the payload (`updateData`) —
  // and is never judged as a payload key (#8093, ADDRESSING IS NOT PAYLOAD).
  // [#22445] That address now names the stored row the rules judge (the
  // `storedRows` block below). The `readonlyWhen` locks are judged once
  // that row is read ([#46967], `locks` below). The primary-key strip is not
  // run, and a lock on a value this caller is not served is not judged: the
  // named limits `ValidateDataResponse` states, so the preview can report
  // fewer drops than the update.
  //
  // [#20922] Each strip's result is recorded twice at the strip itself: into
  // the batch-level union the listener reports (unchanged), and into the
  // taking row's own list, which becomes that row's `droppedFields` below.
  const readonlyDropped: string[] = [];
  const readonlyDroppedPerRow: string[][] = rows.map(() => []);
  const recordTaken = (i: number, taken: readonly string[]): void => {
    for (const k of taken) {
      if (!readonlyDropped.includes(k)) readonlyDropped.push(k);
      if (!readonlyDroppedPerRow[i]!.includes(k)) readonlyDroppedPerRow[i]!.push(k);
    }
  };
  const collectTaken = (i: number, before: Record<string, unknown>, after: Record<string, unknown>): void => {
    recordTaken(i, Object.keys(before).filter((k) => !(k in after)));
  };
  const staticStripRuns = !options?.context?.isSystem;
  if (staticStripRuns) {
    const preserveAudit = options?.context?.preserveAudit === true;
    if (mode === 'insert') {
      for (let i = 0; i < rows.length; i++) {
        if (wallRefusalOf(i)) continue;
        const stripped = stripRuntimeOwnedFields(
          schemaForValidation as any, rows[i], rawRows[i] ?? {}, undefined, { preserveAudit },
        ) as Record<string, unknown>;
        if (stripped === rows[i]) continue;
        collectTaken(i, rows[i]!, stripped);
        rows[i] = stripped;
      }
      // [#25062] The subject per row, as the write's strip judges that row:
      // without `organization_id` where the wall judges it
      // (`insertStaticReadonlySubject`, the write's own view).
      for (let i = 0; i < rows.length; i++) {
        if (wallRefusalOf(i)) continue;
        const readonlySubject = insertStaticReadonlySubject(schemaForValidation, wallJudgesOrganizationOf(i), options?.context);
        if (!readonlySubject) continue;
        const pass = await this.staticReadonlyCreateStrip(
          object, readonlySubject, rows[i]!, rawRows[i] ?? {}, options?.context,
          { logger: undefined, strictReadonlyWrites: false, hookWrittenKeys: undefined, nowSnap: nowSnapshot, permissionResolution },
        );
        recordTaken(i, pass.taken);
        // The write fails on this resolution failure outside partial mode;
        // a preview has no partial mode, so it fails the same way.
        if (pass.error !== undefined) throw pass.error;
        rows[i] = pass.row;
      }
    } else {
      for (let i = 0; i < rows.length; i++) {
        if (wallRefusalOf(i)) continue;
        const supplied: Record<string, unknown> = { ...(rawRows[i] ?? {}) };
        delete supplied.id;
        // [#25062] The update's own view (`updateStaticReadonlySubject`):
        // the whole schema, without `organization_id` where the wall judges it.
        const stripped = stripReadonlyFields(
          updateStaticReadonlySubject(schemaForValidation, wallJudgesOrganizationOf(i)) as any,
          rows[i], supplied, undefined, { preserveAudit },
        ) as Record<string, unknown>;
        if (stripped === rows[i]) continue;
        collectTaken(i, rows[i]!, stripped);
        rows[i] = stripped;
      }
    }
  }
  // [#25062] …and the wall's STORED-IMAGE half, on each row the strips
  // changed: the row as the write would store it, which the wall has not
  // seen. Where the wall does not judge the organization (a platform
  // operator crossing it with no active organization), the strip takes a
  // caller's organization and the stored row has nowhere to land; the write
  // refuses it there, after its strips, and so does this. A row the strips
  // left alone was answered above. Only a refusal is read here: the spare
  // was decided on the first answer, as the write decides it before its
  // strips.
  const restripped = rows.flatMap((row, i) => (!wallRefusals[i] && row !== heldBeforeStrips[i] ? [i] : []));
  const storedImageVerdicts = await askWriteWall(restripped.map((i) => rows[i]!));
  restripped.forEach((rowIndex, k) => {
    wallRefusals[rowIndex] = refusalIn(storedImageVerdicts?.[k]);
  });

  // Resolved once for the whole set, exactly as the write path resolves them
  // once per batch — this is the "same posture as the real write" guarantee.
  const mediaValueShapeStrict = await this.mediaValueShapeStrictFor(schemaForValidation);
  const valueShapeStrict = await this.valueShapeStrictFor(schemaForValidation);
  const messages = this.validationMessageContext(object, options?.context);
  // [#37909] What a rule message's holes may show, as the write computes it.
  await attachRuleMessageRendering(messages, this.facade, this.logger, object, schemaForValidation, options?.context);
  const currentUser = this.buildEvalUser(options?.context);
  const skipStateMachine = shouldSkipStateMachine(options?.context);

  // [#22445] THE STORED ROW an `update`-mode row is judged against — the
  // by-id update's prior row, read here for the same reason the write reads
  // it: a rule that reads a column the patch omits judges the stored value,
  // so the rules' record is the stored row merged with the patch and their
  // `previous` is the stored row (`evaluateValidationRules` below, called as
  // the by-id branch of `update()` calls it).
  //
  // The address is the write's own: `resolveEngineUpdateDispatch`, the
  // ladder `update()` resolves its by-id branch with, asked of the row as
  // submitted. Two reads, each answering one question:
  //
  //  1. ⛔ MAY THIS CALLER SEE THE ROW — the READ DOOR, under the caller's
  //     own context (`findOne`). The by-id write reads its row raw only after
  //     its middleware's write gates, which answer 404 for a row the caller
  //     cannot read; the preview runs none of them. So a row the read door
  //     does not return is a missing row here too: no image, no verdict about
  //     its columns. A refused read propagates as raised.
  //  2. WHAT IS STORED — the write's own prior-row read
  //     ({@link readUpdatePriorRow}), so the rules judge the row as STORED,
  //     exactly as the write does, and not the read door's served image (a
  //     formula the read door evaluates has no stored column, and the write
  //     judges it absent).
  //
  // ⛔ A stored column is kept ONLY where the read door served this caller
  // that very value ({@link servedAsStored}): the caller can already read it
  // IN FULL. Every other column is left out and judged as empty — one the
  // read door hid (field-level security deletes the key), and one it served
  // TRANSFORMED: a partial mask, which keeps the key and replaces the value,
  // a masked secret, an `internal` column, a read hook's rewrite. A verdict
  // over a masked column's stored value is the probe the security plugin
  // refuses on a query (a partially masked field is as probe-able as a
  // hidden one), and the preview runs none of the write's gates, so it must
  // not answer one. So the verdict never depends on a value this caller
  // could not have read. The read door is asked for file fields in their
  // stored form (`RAW_FILE_VALUES_CONTEXT_KEY`, the declared opt-out for a
  // caller whose subject is the stored form), so a readable file reference
  // compares as the id it is rather than as the expanded object.
  //
  // `undefined` = no stored row: the row is judged on the patch alone, as
  // it was before these reads existed.
  const storedRows: Array<Record<string, unknown> | undefined> = [];
  // The by-id address each stored row was read from, for a refusal that names the record.
  const storedIds: unknown[] = [];
  // The columns of each stored row the read door did not serve this caller as stored.
  const withheldColumns: string[][] = [];
  for (const submitted of submittedRows) {
    let stored: Record<string, unknown> | undefined;
    let storedId: unknown;
    let withheld: string[] = [];
    if (mode === 'update' && submitted && typeof submitted === 'object') {
      const dispatch = resolveEngineUpdateDispatch(submitted as EngineUpdateDispatchData, undefined);
      if (dispatch.kind === 'by-id') {
        storedId = dispatch.id;
        const visible = await this.findOne(object, {
          where: { id: dispatch.id },
          context: { ...(options?.context ?? {}), [RAW_FILE_VALUES_CONTEXT_KEY]: true },
        } as EngineQueryOptions);
        const prior = visible && typeof visible === 'object'
          ? await this.readUpdatePriorRow(object, dispatch.id, options?.context)
          : null;
        if (visible && prior) {
          const served = visible as Record<string, unknown>;
          stored = {};
          for (const [key, value] of Object.entries(prior)) {
            if (Object.prototype.hasOwnProperty.call(served, key) && servedAsStored(served[key], value)) {
              stored[key] = value;
            }
          }
          withheld = Object.keys(prior).filter((key) => !(key in stored!));
        }
      }
    }
    storedRows.push(stored);
    storedIds.push(storedId);
    withheldColumns.push(withheld);
  }
  // ⛔ Behind the caller's own create/update gate — see
  // {@link registerWriteGateProbe}. A caller the probe refuses gets NO
  // elevated read: `related` stays unresolved, and a traversing rule then
  // refuses, which is the fail-closed direction and is honest about what it
  // did not evaluate.
  // ⛔ `submittedRows`, not `rows`: the gate's field-level arm judges WHICH
  // FIELDS THE CALLER WROTE, and `rows` has already been through the strips,
  // `applyFieldDefaults` / `initializeSummaryFields` above. Handing it the
  // defaulted image would offer the plugin keys the caller never sent — the
  // exact reading the middleware avoids by gating on `opCtx.data`, which is
  // the raw payload (defaults are resolved inside the executor, under it).
  // [#20805] Nor the stripped `rawRows`: the middleware runs BEFORE the
  // write's computed-field door, so it judges the caller's keys as sent.
  // [#44848] Both the gate and the read take the rows not refused above: one
  // refused row is no reason to leave the others unresolved, and nothing is
  // read for it.
  const notRefused = (_: unknown, i: number) => !wallRefusalOf(i);
  const mayWrite = this._writeGateProbe
    ? await this._writeGateProbe(object, mode, options?.context, submittedRows.filter(notRefused)).catch(() => false)
    : true;
  const appMayFill = appMayFillBlanks(this, object, mode, options?.context);
  // [#46079] The stored computed fields, before anything reads the rows as the
  // write would store them. The plan of an object that declares none is empty,
  // and nothing below runs or is read for it. Where a hook may still fill an
  // input, a fault is not the write's answer, so it is not reported.
  const storedExpressionPlan = planStoredExpressions(schemaForValidation);
  const previewWrite = { object, schema: schemaForValidation, mode, context: options?.context, mayWrite, permissionResolution };
  // [#46967] What the update's `readonlyWhen` locks take, out of the rows before
  // anything computes over them or judges them. Judged on the row as it was
  // before the static strip, so a key both take is reported as the update
  // reports it: `readonly_when`. An insert judges no lock.
  const locks = mode !== 'update' ? [] : await previewReadonlyWhenLocks(
    schemaForValidation as any,
    rows.map((_, i) => (storedRows[i] && !wallRefusalOf(i)
      ? { sent: heldBeforeStrips[i]!, stored: storedRows[i]!, withheld: withheldColumns[i]!, wallJudgesOrganization: wallJudgesOrganizationOf(i) }
      : undefined)),
    {
      staticStripRuns,
      preserveAudit: options?.context?.preserveAudit === true,
      timezone: options?.context?.timezone,
      mayDiffer: appMayFill,
      computed: async (payloads, skip) => {
        if (storedExpressionPlan.length === 0) return [];
        const { left } = await computePreviewedExpressions(this, storedExpressionPlan, { ...previewWrite, onFault: undefined, beforeHooks: true }, payloads, storedRows, withheldColumns, rawRows, skip);
        return left;
      },
      headers: async (fk, ids) => {
        const { parents, servedColumns } = await this.resolvePreviewParents(schemaForValidation, ids.map((id) => ({ [fk]: id })), ids.map(() => undefined), options?.context);
        return parents.map((row, k) => ({ row, served: servedColumns[k]! }));
      },
    },
  );
  locks.forEach(({ taken }, i) => {
    if (taken.length === 0) return;
    rows[i] = Object.fromEntries(Object.entries(rows[i]!).filter(([key]) => !taken.includes(key)));
    readonlyDroppedPerRow[i] = readonlyDroppedPerRow[i]!.filter((key) => !taken.includes(key));
  });
  // [#46958] One value an earlier release stored bare in a list field counts as
  // the list it stands for, as the update's judgement of the field counts it.
  for (const { name } of storedExpressionPlan.filter((entry) => entry.list)) {
    for (const stored of storedRows) if (stored && name in stored) stored[name] = multiValueStorageForm(stored[name]);
  }
  const faultSink = appMayFill || !mayWrite ? undefined : this.facade['formulaFaultSink'](object);
  const { replaced: expressionReplacedPerRow, refusals: conversionRefusals } = storedExpressionPlan.length === 0 ? { replaced: [], refusals: [] } : await computePreviewedExpressions(this, storedExpressionPlan, {
    ...previewWrite,
    onFault: faultSink && mode === 'insert' ? withoutAwaitedNumberFaults(faultSink, storedExpressionPlan, schemaForValidation) : faultSink,
  }, rows, storedRows, withheldColumns, rawRows, (i) => wallRefusalOf(i) !== undefined);
  // [#45535] A record number is issued after the write validates, so a required
  // field that waits for one is not refused here. The insert's own condition.
  // The driver is asked only for an object where a computed field reads a number.
  const readsNumber = mode === 'insert' && storedExpressionsReading(storedExpressionPlan, autonumberFieldNames(schemaForValidation)).length > 0;
  const numbering = readsNumber ? this.getDriver(object) as any : undefined;
  const awaitedRequirements = numbering === undefined ? undefined : AwaitedRequirements.of(
    schemaForValidation, storedExpressionPlan, numbering.supports?.autonumber !== true || typeof numbering.issueAutonumbers === 'function', messages,
  );

  const onFieldsDropped = options?.onFieldsDropped;
  if (typeof onFieldsDropped === 'function') {
    // [#25062] A row the wall refuses drops nothing: the write that refuses
    // it reports no drop. So the batch union is the admitted rows' alone.
    const admittedTook = (perRow: readonly (readonly string[])[], key: string) =>
      perRow.some((taken, i) => !wallRefusals[i] && taken.includes(key));
    const drops = droppedFieldEvents(
      object,
      computedStrip.dropped.filter((key) => admittedTook(computedStrip.droppedPerRow, key)),
      readonlyDropped.filter((key) => admittedTook(readonlyDroppedPerRow, key)),
      [...new Set(expressionReplacedPerRow.flat())],
      [...new Set(locks.flatMap(({ taken }) => taken))],
    );
    for (const drop of drops) {
      try {
        onFieldsDropped(drop);
      } catch (err) {
        this.logger.warn('onFieldsDropped listener threw — ignored', { object, error: err });
      }
    }
  }

  // The merged view each rule evaluates, and the one the reference reads
  // below key on: the write reads a traversed FK off the same merge
  // (`updateView` in `update()`), so a FK the patch omits resolves from the
  // stored row.
  const judgedViews = rows.map((row, i) => (storedRows[i] ? { ...storedRows[i], ...row } : row));

  // [#22474] THE MASTER-DETAIL HEADER a field `requiredWhen` reads as
  // `parent`, bound as the write binds it and under the write's own gate:
  // only an object that declares a parent-scoped `requiredWhen` reads a
  // header (`hasParentScopedRequiredWhen`, the insert's gate and the
  // update's `requiredWhen` half), so every other object's preview reads
  // none. The header is named by the judged view, the write's
  // payload-FK-first reading (`masterIdOf`): the row's own FK on an insert,
  // and on an update the patch's FK, else the stored row's. A repointing
  // update also binds the header the stored row hangs off as
  // `previousParent`, the header the write's ADR-0113 pre-check reads — and,
  // as the write binds it, the unresolved header (`null`) when the patch
  // names the FK over a stored FK this caller was not served as stored.
  //
  // ⛔ Read under the caller's access, as the write reads it since #22519:
  // see {@link resolvePreviewParents}. A header the caller cannot read binds
  // as a missing header binds; unlike the write, a header column the read
  // door did not serve this caller as stored is judged as empty.
  // [#46967] A repoint a lock takes back out is out of the view already.
  const previewParents = hasParentScopedRequiredWhen(schemaForValidation as any)
    ? await this.resolvePreviewParents(schemaForValidation, judgedViews, storedRows, options?.context)
    : undefined;

  // [#18682] The preview owes the SAME relationship resolution the real write
  // does. Without it a rule that reads one hop through a reference field
  // reports `valid: false` (unevaluable) against a row `insert()` happily
  // accepts — the false alarm this operation was created to prevent, and the
  // import dry run rides on it.
  //
  // Resolved once for the whole set, like every other posture input above.
  // [#22445] The named limit that sat here — an `update`-mode preview read
  // no prior row, so a traversing rule whose FK the PATCH did not carry had
  // no id to resolve — is CLOSED for a row that carries its address: the FK
  // is read off `judgedViews`, the stored row merged with the patch. A row
  // with no address (or no stored row this caller can read) still resolves
  // only the FKs its patch carries.
  // [#20805] The second named limit that used to sit here is CLOSED: a
  // reference field the author declared static `readonly` is stripped from a
  // non-system caller's payload by the write, so the write resolves no
  // related row for it — and since the caller-write strips run above, the
  // preview's `rows` have lost it too, and a traversing rule answers the
  // same way on both.
  // ⛔ Behind the caller's own create/update gate (`mayWrite`, above).
  const previewRelatedForRow = mayWrite
    ? await this.resolvePredicateRelated(schemaForValidation, judgedViews.filter(notRefused), options?.context)
    : () => undefined;
  // [#18783] The preview answers a `can`-gated option with the SAME map the
  // write would — resolved once for the whole set, like every posture input
  // above. A resolution failure rejects the preview, as it fails the write.
  const previewPermissionsFor = await this.resolveOptionPermissions(schemaForValidation, rows, permissionResolution);
  // [#25579] A multi-row insert preview judges a rule reading a parent
  // roll-up the way the write judges the batch: each row sees the earlier
  // rows the preview accepted, accumulated in memory (see `insert()`).
  const batchSummaries = mode === 'insert' && rows.length > 1
    ? createBatchSummaryAccumulator(this.getSummaryDescriptors(object), (schemaForValidation as any)?.fields)
    : undefined;
  // [#34466] And the master-detail header a field-level `parent.` predicate
  // reads, overlaid the way the write's `insertParentOf` overlays it.
  const previewParentMaster = batchSummaries && previewParents
    ? resolveMasterDetailRelation(schemaForValidation as any)?.master
    : undefined;
  // [#34821] And the parent's formula and stored computed fields calculated
  // from a moved roll-up, through the write's own door.
  if (batchSummaries) {
    await attachInsertSummaryDependents(
      this, batchSummaries, judgedViews, previewRelatedForRow, previewParentMaster,
      previewParents ? (i) => previewParents.parents[i] : undefined,
      options?.context, (i) => wallRefusalOf(i) !== undefined,
    );
  }

  const declaredFields = ((schemaForValidation as { fields?: unknown } | undefined)?.fields ?? {}) as Record<string, unknown>;

  // [#43730] The write's refusal of a `tree` parent that would put a record
  // under itself, over the rows this preview accepted before it: a batch
  // insert, or the by-id updates it stands for, run in this order.
  const treeParents = mayWrite
    ? treeParentGuard(schemaForValidation as any, (o, q) => this.find(o, q), options?.context, messages)
    : undefined;

  // [#44006] What each update row adds to the references of its stored row, for
  // the write's reference check below. A row with no stored row here is not
  // judged: the write answers "not found" for its id, or matches rows by a
  // predicate this preview does not run. The records several rows name are read
  // together, as a multi-row insert reads them (`reference-check-batch.ts`).
  const updateReferences = mode === 'update' && mayWrite
    ? rows.map((row, i) => (storedRows[i] && !wallRefusalOf(i)
        ? addedReferences(row, storedRows[i]!, locks[i]?.unjudged ?? [])
        : undefined))
    : [];
  const checkUpdateReferences = (i: number, answers: BatchReferenceAnswers | undefined, msgs?: typeof messages, treeLoops?: () => Promise<void>) =>
    this.assertReferencesResolve(schemaForValidation, updateReferences[i], rawRows[i], options?.context, msgs,
      // [#48372] The stored row, whose organization a new owner is asked in. Not in the pass that only
      // collects ids (no `treeLoops`), which would judge its tree parent too early.
      treeLoops ? async () => [storedRows[i]] : undefined, undefined, answers, treeLoops, options?.context);
  const updateReferenceAnswers = updateReferences.length > 1
    ? await BatchReferenceAnswers.read({
        resolveObjectName: (target) => this.resolveObjectName(target),
        getObject: (name) => this._registry.getObject(name),
        callerReads: (o, ids, context) => masterDetailHeadersCallerReads.call(this, o, ids, context, 'throw'),
        find: (o, q) => this.find(o, q),
        elevated: (context) => ObjectQLStatics.referenceCheckContext(context),
      }, options?.context, rows.length, (i, answers) => checkUpdateReferences(i, answers))
    : undefined;

  // [#26684] Judged one row after another, as the write's validation loop
  // judges them: a row's admission (the reference check below) is awaited
  // before the next row reads what the earlier rows added.
  const judgeRow = async (given: Record<string, unknown>, i: number): Promise<NonNullable<ValidateDataResponse['results']>[number]> => {
    let row = given;
    const warnings: ValidateDataIssue[] = [];
    // Warn-first admissions are the posture signal the caller came for, so
    // they are reported — into this row's own bucket, never into the
    // certification sink (see the note above).
    //
    // Carried under the code the STRICT path would have FAILED with
    // (`invalid_type`) rather than a warning-specific one: the same bad
    // value is one finding that changed buckets when the posture changed,
    // and a caller diffing a preview against a write should see that, not
    // two vocabularies. The sink's payload is `{gate, field, type, detail}`,
    // so the message is composed the way the warn-first log line composes it.
    const onAdmittedValueShapeViolation = (violation: any) => {
      const field = String(violation?.field ?? '');
      const type = String(violation?.type ?? '');
      const detail = String(violation?.detail ?? 'invalid value shape');
      warnings.push({
        field,
        code: 'invalid_type',
        message: `${field} has an invalid ${type} value: ${detail}`,
      });
    };
    // [#25062, #44848] A row the tenant wall or the field-write check refuses is
    // answered with the write's refusal, given before it validates anything.
    const wallRefusal = wallRefusalOf(i);
    if (wallRefusal) {
      return {
        valid: false,
        errors: [{ field: wallRefusal.field, code: wallRefusal.code, message: wallRefusal.message }],
        warnings,
      };
    }
    // [#46967] A lock that cannot be evaluated refuses the update before it judges a value.
    const lockRefusal = locks[i]?.refusal;
    if (lockRefusal) return { valid: false, errors: lockRefusal.fields.map((f) => ({ ...f })), warnings };
    // [#44465] Run one of the write's checks. Where the app may still fill a
    // field, a blank the check refuses is reported in `warnings`, under the
    // code the write refuses it with, and the refusal is answered to the
    // caller, which goes on with the next check, so a wrong value in the same
    // row is still refused. `false`: nothing was refused. Anything else is
    // thrown on.
    const admitBlanks = async (check: () => unknown): Promise<false | { amountField?: string; quantityField?: string }> => {
      try {
        await check();
        return false;
      } catch (e) {
        if (!appMayFill) throw e;
        const refusal = e as { amountField?: string; quantityField?: string };
        const found = e instanceof ValidationError
          ? authoredEntriesOf(e)
          : e instanceof RecordCurrencyCodeRequiredError || isUnitCodeRefusal(e)
            // A missing factor names the blank factor field; with none declared it names the quantity, which is no blank.
            || (isBaseQuantityRefusal(e) && e.field !== e.quantityField) ? [e] : [];
        // A code read off the parent record is no field of this row for a hook to fill.
        const isFillable = (f: { field: string; code: string }) =>
          (BLANK_FINDING_CODES.has(f.code) || e instanceof StaleUnitFactorError) && Object.prototype.hasOwnProperty.call(declaredFields, f.field);
        const refused = found.filter((f) => !isFillable(f));
        if (found.length === 0 || (refused.length > 0 && !(e instanceof ValidationError))) throw e;
        for (const { field, code, message } of found.filter(isFillable)) {
          if (warnings.some((w) => w.field === field && w.code === code)) continue;
          warnings.push({
            field, code,
            message: e instanceof StaleUnitFactorError
              ? `${message}. The app may send it when the record is saved; if it does not, the record is refused.`
              : `'${field}' is blank. The app may fill it when the record is saved; if it does not, the record is refused.`,
          });
        }
        if (refused.length > 0) throw new ValidationError(refused as ValidationError['fields']);
        return refusal;
      }
    };
    try {
      // [#46080] An insert converts before it validates, so a conversion it refuses is its
      // answer, not that the field computed from it is blank. An update meets it below.
      if (mode === 'insert' && conversionRefusals[i] !== undefined) await admitBlanks(() => { throw conversionRefusals[i]; });
      // [#21663] `'include'` in both modes: the caller-write strips ran
      // above, so this is the payload the write stores — and the write
      // judges its readonly values' shape (insert in the same call, update
      // in a second pass after its own strip).
      await admitBlanks(() => validateRecordInScope(awaitedRequirements?.recordSchema(row) ?? schemaForValidation, row, mode, 'include', {
        mediaValueShapeStrict, valueShapeStrict, messages, onAdmittedValueShapeViolation,
        // [#22183] The option values an import kept for this write — the
        // preview admits exactly what the write would.
        keptOptionValues: options?.context?.keptOptionValues, systemWrite: options?.context?.isSystem === true,
        storedRow: storedRows[i], // as the by-id update: a country code the record already holds is not refused
      }, 'deferred')); // [ADR-0113 D1, as amended] as the write: `evaluateValidationRules` below judges it
      // [ADR-0144 D8 rule 4] The write's blank-code refusal, at the write's
      // step and on the write's image: the insert row as stored, or the stored
      // row with the patch over it (`judgedViews`, the by-id update's
      // `priorRecord ⊕ payload`), judging only the pairs the patch touches.
      // An update with no stored row here (a predicate dispatch, an id this
      // caller cannot read) is not judged: the image the write judges is a
      // row the preview does not hold. A code column the read door withholds
      // from this caller is absent from the stored row, so the preview reads
      // it as blank — stricter than the write, never laxer.
      if (mode === 'insert' || storedRows[i]) {
        // [ADR-0144 D2, amended] A child amount's code is its parent's, read
        // as the write reads it and laid on a copy of the image.
        const currencyFields = (schemaForValidation as { fields?: unknown } | undefined)?.fields;
        const currencyImage = mode === 'insert' ? row : judgedViews[i];
        const followCodes = currencyImage && (mode === 'insert' || touchesRecordCurrency(currencyFields, row))
          ? await followParentCurrencyCodes(recordCurrencyPairs(currencyFields), [currencyImage], this.homeAmountServing(options?.context).parentRows)
          : undefined;
        // [#44465] The check names the first blank code only, so a blank the app
        // may fill is taken out with its amount and the other pairs are judged.
        let codesImage = followCodes && currencyImage ? followCodes(currencyImage) : currencyImage;
        for (;;) {
          const blank = await admitBlanks(() => assertRecordCurrencyCodes(
            object, currencyFields, codesImage, mode, mode === 'insert' ? undefined : row, storedIds[i],
            messages, parentCodeFieldServingOf(this._registry),
          ));
          if (!blank || !blank.amountField) break;
          codesImage = { ...codesImage, [blank.amountField]: null };
        }
        // [#48129] The write's decimals check, on the same image.
        if (currencyImage) {
          (await currencyDecimalsOver(
            currencyFields, [{ image: currencyImage, ...(mode === 'insert' ? {} : { payload: row, stored: storedRows[i] }) }],
            () => this.homeAmountServing(options?.context),
            (image) => ObjectQLStatics.homeAmountOrganizationOf(image, options?.context), messages,
          ))(0);
        }
        // [ADR-0158 U5, Open item 9] The write's unit check, on the same image
        // and under the same condition: a code the write would refuse as no
        // member, retired or of another dimension, or a quantity beside a
        // blank code, is refused here with the same code. It reads the
        // organization's units; it writes nothing.
        if (currencyImage && (mode === 'insert' || touchesUnitCodes(currencyFields, row))) {
          const unitOrganization = ObjectQLStatics.homeAmountOrganizationOf(currencyImage, options?.context);
          const touched = mode === 'insert' ? undefined : row;
          const organizationUnits = await readOrganizationUnits(
            currencyFields, [{ image: currencyImage, touched, organizationId: unitOrganization }], mode,
            organizationUnitRowsOf({ _registry: this._registry, find: (o, q) => this.find(o, q as never) }, options?.context as Record<string, unknown> | undefined),
          );
          let unitsImage = currencyImage;
          for (;;) {
            const blank = await admitBlanks(() => assertUnitCodes(object, currencyFields, unitsImage, mode, touched, storedIds[i], unitOrganization, organizationUnits));
            if (!blank || !blank.quantityField) break;
            unitsImage = { ...unitsImage, [blank.quantityField]: null };
          }
        }
        // [ADR-0144 D2, amended] …and the write's parent-code lock, on the
        // stored row the by-id update writes: a record a child row follows
        // keeps its code field.
        if (mode === 'update' && touchesFollowedCurrencyCode(this._registry as never, object, row)) {
          await assertFollowedCurrencyCodesUnchanged(
            this._registry as never,
            parentCurrencyLockReads({
              _registry: this._registry,
              find: (o, q) => this.find(o, q as never),
              getDriver: (o) => this.getDriver(o),
              buildDriverOptions: (o, c) => this.buildDriverOptions(o, c),
            }, ObjectQLStatics.referenceCheckContext(options?.context)),
            object, row, [storedRows[i]],
          );
        }
        // [ADR-0144 D5] The write's home projection, on the same image and
        // under the same condition: a row the write refuses for no home
        // currency or no rate on its document date (or a blank document date)
        // is refused here with the same code, so a dry run does not pass it.
        // It reads the rate table and the home currency; it writes nothing.
        // [#44465] Named limit: a blank document date the app may fill ends this
        // check for the row, so a missing rate of a later amount is not named.
        await admitBlanks(() => this.previewHomeAmounts(
          object, schemaForValidation, mode, row, mode === 'insert' ? row : judgedViews[i], options?.context, storedIds[i],
        ));
        // [ADR-0158 U7 R2] …and the write's base quantity, on a copy of the
        // row, so that the rules below judge the number the write would store.
        await admitBlanks(async () => {
          const door = {
            readUnitRows: organizationUnitRowsOf({ _registry: this._registry, find: (o, q) => this.find(o, q as never) }, options?.context as Record<string, unknown> | undefined),
            organizationOf: (image: Record<string, unknown>) => ObjectQLStatics.homeAmountOrganizationOf(image, options?.context),
          };
          if (mode === 'update') {
            row = await projectBaseQuantitiesOntoPatch(object, schemaForValidation, row, async () => [storedRows[i]], door);
            return;
          }
          const copy = { ...row };
          await projectBaseQuantitiesOntoRows(object, schemaForValidation, [copy], door);
          row = copy;
        });
      }
      // [#26684] The insert's admit step, run as `insert()` runs it: before
      // the rules unless this is a system write (#29029,
      // `referencesCheckedBeforeRules`), the reference check on the ids the caller supplied
      // (`rawRows`, before the defaults — the write's `suppliedPerRow`), so
      // a row the write refuses on a dangling or unreadable reference is
      // refused here with the same finding, and is not counted toward a later
      // row's parent summary. ⛔ Behind the same write-gate probe as the
      // related read above: a caller the probe refuses learns nothing about
      // which ids exist.
      // An update with no stored row here is one the write answers "not found" to, or a predicate's.
      const treeRow = mode === 'insert' ? { id: row?.id } : storedRows[i] ? { id: storedIds[i], stored: storedRows[i] } : undefined;
      const checkReferences = async (): Promise<void> => {
        if (mode === 'insert' && mayWrite) {
          await this.assertReferencesResolve(schemaForValidation, row, rawRows[i], options?.context, messages, undefined, wallJudgesOrganizationOf(i), undefined, undefined, options?.context);
          // [ADR-0117] The company the row names, judged as the write judges it.
          // Named limit: the company the write would derive for a row that names
          // none is not worked out here, so a rule that reads it sees it empty.
          await judgeNamedOwningCompany(
            { getObject: (name) => this._registry.getObject(name), find: (o, q) => this.find(o, q as never) },
            schemaForValidation, row, options?.context, messages,
          );
        }
        const judgeTreeLoops = async (): Promise<void> => { if (treeRow) await treeParents?.judge(row, [treeRow]); };
        // [#44006] …and the by-id update's own check, which judges the tree where the write's does.
        if (updateReferences[i]) await checkUpdateReferences(i, updateReferenceAnswers, messages, judgeTreeLoops);
        else await judgeTreeLoops();
      };
      const referencesFirst = referencesCheckedBeforeRules(options?.context);
      if (referencesFirst) await checkReferences();
      // [#44465] Named limit: the rules answer their advisory hits only when
      // they refuse nothing, so a row reports none when the app may fill a blank
      // they judge: a `requiredWhen` field, or a `required` one its `visibleWhen` shows.
      const judgeRules = (schema: unknown, logger?: typeof this.logger) => evaluateValidationRules(schema as any, row, mode, {
        // [#22445] The stored row, when this row named one: the by-id
        // update's `previous: priorRecord`. Absent, the record is the patch.
        ...(storedRows[i] ? { previous: storedRows[i] } : {}),
        logger, currentUser, skipStateMachine, messages,
        // [#22474] The header the write binds: the insert's
        // `insertParentForRow`, the update's landing header and, for a
        // repoint, `roWhenPreviousParent`.
        // [#34821] Onto the columns the caller was served only (`servedColumns`).
        parent: previewParentMaster ? batchSummaries!.overlayRow(previewParentMaster, previewParents?.parents[i], previewParents?.servedColumns[i] ?? new Set()) : previewParents?.parents[i],
        previousParent: previewParents?.previousParents[i],
        related: batchSummaries ? batchSummaries.overlay(previewRelatedForRow(judgedViews[i])) : previewRelatedForRow(judgedViews[i]),
        permissions: previewPermissionsFor(row),
        formulaValues: formulaValuesFor(schemaForValidation, options?.context, previewPermissionsFor(row)),
        timezone: options?.context?.timezone,
      });
      await admitBlanks(() => warnings.push(...judgeRules(awaitedRequirements?.ruleSchema(row, judgeRules) ?? schemaForValidation, this.logger)));
      if (!referencesFirst) await checkReferences();
      if (treeRow) treeParents?.accept(treeRow.id, row);
    } catch (e) {
      if (e instanceof ValidationError) {
        return { valid: false, errors: e.fields.map((f) => ({ ...f })), warnings };
      }
      // The write throws this refusal whole; the preview answers it as the row's finding.
      if (e instanceof RecordCurrencyCodeRequiredError || isHomeAmountRefusal(e) || isUnitCodeRefusal(e) || isBaseQuantityRefusal(e)) {
        return { valid: false, errors: [{ field: e.field, code: e.code, message: e.message }], warnings };
      }
      throw e;
    }
    batchSummaries?.accept(row);
    // [#20922] THIS row's drops, from the strips' own per-row record above
    // — the report `insertMany` hangs on the same row's `ok` outcome, so a
    // dry run and its commit answer one row in one vocabulary. Only on a
    // row the verdict accepts: a drop is "the write completed without
    // them", and the write refuses an invalid row, so it drops nothing
    // (`insertMany` answers that row `ok: false`, with no drops). Absent
    // when nothing would be taken.
    const droppedFields = droppedFieldEvents(object, computedStrip.droppedPerRow[i]!, readonlyDroppedPerRow[i]!, expressionReplacedPerRow[i], locks[i]?.taken);
    return { valid: true, errors: [], warnings, ...(droppedFields.length > 0 ? { droppedFields } : {}) };
  };
  const results: NonNullable<ValidateDataResponse['results']> = [];
  for (let i = 0; i < rows.length; i++) results.push(await judgeRow(rows[i]!, i));

  return {
    object,
    mode,
    valid: results.every((r) => r.valid),
    results,
    // The EFFECTIVE posture, not the raw deployment flag. `validateRecord`
    // runs the flag through `valueShapeStrictEffective`, where the ADR-0104
    // env switches take precedence over it, so reporting the flag would
    // describe a different posture than the one that just decided the
    // verdict — on a deployment holding the flag but running with
    // `OS_ALLOW_LAX_VALUE_SHAPES`, exactly backwards. Reporting what decided
    // is the whole point of returning it.
    posture: {
      valueShapeStrict: valueShapeStrictEffective(valueShapeStrict),
      mediaValueShapeStrict: mediaStrictEffective(mediaValueShapeStrict),
    },
  };
}
