// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0144 D6] A raw aggregate over a `record`-mode amount refuses unless it
 * groups by that amount's code field; a `summary` roll-up over one refuses at
 * registration.
 *
 * ## What ran before
 *
 * The measurement round on epic #8345 (comment 6041378776) modelled a record
 * currency the way authors do today, as a sibling text field, and probed a
 * real engine. `sum` over a USD row of 100 and an EUR row of 100 answered
 * `200` under one currency label (PROBE-A); a `summary` roll-up over child
 * rows of USD 100 and JPY 15000 stored `15100`, and `avg` `7550` (PROBE-R).
 * Grouped by the code, every per-group value was right (PROBE-C). A declared
 * `record` mode makes the mixed rows knowable, so the engine refuses the two
 * shapes that add them.
 *
 * ## Which aggregates are raw
 *
 * `sum`, `avg`, `min` and `max` read the amount (ADR-0144 Open item 10).
 * `count` reads no amount, and `count_distinct` counts values without adding
 * them, so neither is judged. Grouping by the code field makes every group one
 * currency, which is the one shape the ruling admits; a consolidated total
 * reads the stored home-currency field instead (D6), an ordinary currency
 * field this door never judges.
 *
 * ## Where it stands
 *
 * The aggregate half stands in `ObjectQL.aggregate` beside the aggregate ×
 * field-type door (`aggregate-field-type-door.ts`), before any driver is
 * asked, so it holds for every caller that reaches the engine — the REST
 * query door, a flow, a hook, a roll-up's recompute and the analytics
 * strategy. It answers that door's `INVALID_FIELD` / 400: the verdict is about
 * the named field at a position. ADR-0144 assigns no new wire code to it.
 *
 * The roll-up half stands in `SchemaRegistry.registerObject`, the one door
 * every metadata path passes, before anything is materialized, so a refused
 * declaration leaves nothing behind. It answers `INVALID_METADATA` / 422, the
 * registry's code for a programmatically supplied body it refuses. The pair is
 * judged at whichever registration completes it: the parent's, when the child
 * is registered already, or the child's, when a registered parent rolls up the
 * field the child now declares `record`. A pair with an end not registered yet
 * is no verdict: the other end's registration judges it.
 *
 * ## A child that follows its parent's currency (ADR-0144 D6, amended)
 *
 * Ruling A, recorded in 6739066323: "A `summary` rolled up through that same
 * master_detail is single-currency by construction, and is admitted in the
 * parent's currency." When the child amount's `currencyField` is the path
 * `MASTER_DETAIL.CODE` and the `summary` rolls up through that very
 * `master_detail` (its `summaryOperations.relationshipField`, else the child's
 * one relation back to the parent, as the summary index reads it), every row
 * it totals is in the parent's currency, and it registers. Every other roll-up
 * over such an amount — through another relation, or over an amount following
 * another object — keeps the refusal, and so does every roll-up over a
 * sibling-code amount.
 *
 * The roll-up's own recompute asks the aggregate through the engine, and this
 * door would refuse it as ungrouped. It carries the module-private
 * {@link ROLLUP_AGGREGATE_OPTION}, naming the `master_detail` it totals one
 * parent's rows through (`aggregateSummaryValue`, `summary-aggregate.ts`; or
 * several parents' rows grouped by that field, `aggregateSummaryValues`); an
 * amount following its parent through that field is then one currency. No
 * door a caller reaches can set it.
 *
 * Every other aggregate over such an amount keeps the first bullet of D6
 * ("Every other aggregate over such a child amount is unchanged"). Grouping by
 * the parent path does not count as grouping by the code field (ADR-0144 Open
 * item 14, this card's reading of D6): the engine reads a group key
 * `MASTER_DETAIL.CODE` as a column of the child row, which no child stores, so
 * USD 100 and EUR 100 under two parents summed to 200 in one null group. Such
 * an aggregate is refused with the two shapes that are single-currency: the
 * stored home-currency field, or the parent's own roll-up.
 *
 * A `summary` that declares `currencyMode: 'record'` (the admitted roll-up, in
 * its parent's currency) is an amount in each parent row's own currency, the
 * code in the parent's code field. Both halves judge it as they judge a
 * `record`-mode `currency` field ({@link recordCurrencyAggregandOf}): a raw
 * aggregate over it refuses unless grouped by that code, and a roll-up of it
 * one level up refuses.
 */

import { StandardErrorCode } from '@objectstack/spec/api';
import {
  homeAmountRateFromAmountError,
  homeAmountRateFromLookupError,
  homeAmountRateFromOf,
  isRecordCurrencyCodeField,
  dynamicRollupChainDefectOf,
  type DynamicRollupChainDefect,
  isTenantCurrencyRollupSource,
  recordCurrencyDynamicRollupChainError,
  recordCurrencyDynamicRollupNotHomeError,
  recordCurrencyFollowedCodeError,
  recordCurrencyUnfollowedRollupError,
  summaryRelationOf,
  VALUE_DOMAIN_FIELD_TYPES,
} from '@objectstack/spec/data';
import { recordCurrencyFieldOf, recordCurrencyPathOf, type RecordCurrencyPath } from './validation/record-currency-code.js';

/**
 * [ADR-0144 D6, amended] The engine's own channel for a roll-up's aggregate:
 * the `master_detail` field it totals one parent's child rows through. A
 * module-private symbol on the aggregate's options, so no options object a
 * door builds can carry it. Set only by `aggregateSummaryValue` (one parent's
 * rows) and `aggregateSummaryValues` (grouped by that same field, one parent
 * per group), both in `summary-aggregate.ts`.
 */
export const ROLLUP_AGGREGATE_OPTION: unique symbol = Symbol('objectstack.objectql.rollupAggregateVia');

/**
 * The code pointer of an amount a raw aggregate or a roll-up would add, or
 * `undefined`: a `record`-mode `currency` field's `currencyField`, or a
 * `summary` declaring `currencyMode: 'record'` (the admitted roll-up, in its
 * parent's currency, whose code is the parent's sibling code field).
 */
export function recordCurrencyAggregandOf(def: unknown): string | undefined {
  const pointer = recordCurrencyFieldOf(def);
  if (pointer !== undefined) return pointer;
  if (def === null || typeof def !== 'object' || (def as { type?: unknown }).type !== 'summary') return undefined;
  const config = (def as { currencyConfig?: unknown }).currencyConfig;
  if (config === null || typeof config !== 'object') return undefined;
  const { currencyMode, currencyField } = config as { currencyMode?: unknown; currencyField?: unknown };
  return currencyMode === 'record' && typeof currencyField === 'string' && currencyField !== '' ? currencyField : undefined;
}

/** The aggregate functions that read the amount — ADR-0144 Open item 10. */
const RAW_AMOUNT_FUNCTIONS: Readonly<Record<string, { readonly does: string }>> = {
  sum: { does: 'sums' },
  avg: { does: 'averages' },
  min: { does: 'takes the min of' },
  max: { does: 'takes the max of' },
};

/** Is `fn` an aggregate that reads the amount? */
export function readsRecordCurrencyAmount(fn: unknown): boolean {
  return typeof fn === 'string' && Object.prototype.hasOwnProperty.call(RAW_AMOUNT_FUNCTIONS, fn);
}

/** The field names a `groupBy` groups on — its string entries and its `{ field }` entries. */
function groupedFields(groupBy: unknown): Set<string> {
  const names = new Set<string>();
  if (!Array.isArray(groupBy)) return names;
  for (const entry of groupBy) {
    if (typeof entry === 'string') names.add(entry);
    else if (entry !== null && typeof entry === 'object' && typeof (entry as { field?: unknown }).field === 'string') {
      names.add((entry as { field: string }).field);
    }
  }
  return names;
}

interface UngroupedAmount {
  readonly fn: string;
  readonly field: string;
  readonly codeField: string;
  readonly position: string;
  /** Set when the amount follows its parent's code: no groupBy makes it one currency. */
  readonly path?: RecordCurrencyPath;
}

/**
 * Refuse a raw aggregation over a declared `record`-mode amount when the query
 * does not group by its code field — `INVALID_FIELD` / 400, before any driver
 * is asked. See the module header.
 *
 * The route comes before the reason so it lands inside the 500 characters the
 * REST door keeps of a 4xx message.
 */
export function assertRecordCurrencyAggregatesGrouped(
  object: string,
  schema: unknown,
  groupBy: unknown,
  aggregations: unknown,
  /** The roll-up's own aggregate: the `master_detail` it totals one parent's rows through ({@link ROLLUP_AGGREGATE_OPTION}). */
  rollupVia?: unknown,
): void {
  if (!Array.isArray(aggregations) || aggregations.length === 0) return;
  const fields = (schema as { fields?: unknown } | undefined)?.fields;
  if (!fields || typeof fields !== 'object') return;
  const grouped = groupedFields(groupBy);
  const hits: UngroupedAmount[] = [];
  for (const [i, agg] of aggregations.entries()) {
    if (agg === null || typeof agg !== 'object' || Array.isArray(agg)) continue;
    const fn = (agg as { function?: unknown }).function;
    if (!readsRecordCurrencyAmount(fn)) continue;
    const field = (agg as { field?: unknown }).field;
    if (typeof field !== 'string' || !Object.prototype.hasOwnProperty.call(fields, field)) continue;
    const codeField = recordCurrencyAggregandOf((fields as Record<string, unknown>)[field]);
    if (codeField === undefined) continue;
    const path = recordCurrencyPathOf(codeField, fields);
    if (path) {
      // The roll-up's own aggregate, through the very master_detail the amount follows: one parent, one currency.
      if (typeof rollupVia === 'string' && rollupVia === path.via) continue;
      // No groupBy admits it: a dotted group key is read as a column of this row, which holds no code.
      hits.push({ fn: fn as string, field, codeField, position: `aggregations[${i}].field`, path });
      continue;
    }
    if (grouped.has(codeField)) continue;
    hits.push({ fn: fn as string, field, codeField, position: `aggregations[${i}].field` });
  }
  if (hits.length === 0) return;
  const [first] = hits;
  const also = hits.length > 1 ? ` (also: ${hits.slice(1).map((h) => `'${h.field}'`).join(', ')})` : '';
  const err = new Error(
    first.path
      ? `aggregate('${object}'): ${first.position} ${RAW_AMOUNT_FUNCTIONS[first.fn].does} '${first.field}', an amount `
        + `in each row's parent currency (currencyMode: 'record', following '${first.codeField}' through the `
        + `master_detail '${first.path.via}')${also}, and no groupBy makes it one currency: '${object}' stores no code, `
        + `and a group key '${first.codeField}' reads as a column of '${object}', blank on every row. The query was `
        + `NOT run. Aggregate a stored home-currency amount field for one consolidated figure, or total each `
        + `${first.path.master === undefined ? 'parent' : `'${first.path.master}'`} record's rows with a summary field `
        + `rolled up through '${first.path.via}', in that record's currency. USD 100 and EUR 100 summed to 200.`
      : `aggregate('${object}'): ${first.position} ${RAW_AMOUNT_FUNCTIONS[first.fn].does} '${first.field}', an amount `
        + `in each record's own currency (currencyMode: 'record', the code in '${first.codeField}'), and the query `
        + `does not group by '${first.codeField}'`
        + also
        + `. The query was NOT run. Add '${first.codeField}' to groupBy for one ${first.fn} per currency, or `
        + `aggregate a stored home-currency amount field for one consolidated figure. Amounts in different `
        + `currencies do not add: USD 100 and EUR 100 summed to 200 under one label.`,
  ) as Error & {
    code?: string; status?: number; httpStatus?: number;
    field?: string; fields?: string[]; object?: string; param?: string;
  };
  err.code = StandardErrorCode.enum.INVALID_FIELD;
  err.status = 400;
  err.httpStatus = 400;
  err.field = first.field;
  err.fields = hits.map((h) => h.field);
  err.object = object;
  err.param = 'aggregations';
  throw err;
}

/**
 * [ADR-0144 D6] The registry's code for this refusal: `INVALID_METADATA`, its
 * spelling for a programmatically supplied body it refuses. ⛔ Not a new code;
 * the condition is named by the error's `name`.
 */
export const RECORD_CURRENCY_SUMMARY_REFUSED_CODE = 'INVALID_METADATA' as const;

/**
 * A `summary` field rolls up `sum` / `avg` / `min` / `max` of a child field
 * declared `currencyMode: 'record'`. The roll-up adds the child rows' amounts
 * into one stored number with no currency. The ADR-0112 envelope (`code` +
 * `status: 422`), never a bare throw.
 */
export class RecordCurrencySummaryRefusedError extends Error {
  readonly code = RECORD_CURRENCY_SUMMARY_REFUSED_CODE;
  readonly status = 422;
  /** The same number under ADR-0112 D5's spelling — what a consumer holding the THROWN error reads. `status` stays for the HTTP doors, which read it. */
  readonly httpStatus = 422;
  /** The object declaring the `summary` field. */
  readonly objectName: string;
  /** The `summary` field. */
  readonly fieldName: string;
  /** The child object it rolls up. */
  readonly childObject: string;
  /** The child's record-mode amount. */
  readonly childField: string;

  constructor(
    parent: string,
    summaryField: string,
    fn: string,
    child: string,
    childField: string,
    codeField: string,
    /** Set when the child amount follows a parent's code, and the roll-up is not through that very `master_detail`. */
    follows?: { readonly path: RecordCurrencyPath; readonly relation: string | undefined },
  ) {
    const path = follows?.path;
    super(
      `summary field "${parent}.${summaryField}" rolls up ${fn}(${child}.${childField}), and ${child}.${childField} `
        + (path
          ? `is an amount in its parent's currency (currencyMode: 'record', following '${codeField}' through the `
            + `master_detail '${path.via}'), while this roll-up `
            + (path.master !== parent
              ? `totals the rows of '${parent}' records, not of the '${path.master ?? path.via}' record each row follows. `
              : (follows?.relation === undefined
                ? `names no relation of '${child}' back to '${parent}' it can be read through. `
                : `goes through '${follows.relation}', so the rows it totals may follow other records. `))
            + `A roll-up stores one number with no currency, so child rows in different currencies would be added `
            + `together: USD 100 and JPY 15000 rolled up to 15100. Roll up through the master_detail the amount follows `
            + `(summaryOperations.relationshipField: '${path.via}', on '${path.master ?? 'its parent'}'), use function: `
            + `'count', or roll up a stored home-currency amount field of '${child}' instead.`
          : `is an amount in each record's own currency (currencyMode: 'record', the code in '${codeField}'). A `
            + `roll-up stores one number with no currency, so child rows in different currencies would be added `
            + `together: USD 100 and JPY 15000 rolled up to 15100. Use function: 'count', or roll up a stored `
            + `home-currency amount field of '${child}' instead.`),
    );
    this.name = 'RecordCurrencySummaryRefusedError';
    this.objectName = parent;
    this.fieldName = summaryField;
    this.childObject = child;
    this.childField = childField;
  }
}

interface ObjectLike {
  readonly name?: unknown;
  readonly fields?: unknown;
}

function fieldsOf(obj: ObjectLike | undefined): Record<string, unknown> | undefined {
  const f = obj?.fields;
  return f && typeof f === 'object' && !Array.isArray(f) ? (f as Record<string, unknown>) : undefined;
}

interface RawRollup {
  readonly fn: string;
  readonly child: string;
  readonly childField: string;
  /** `summaryOperations.relationshipField`, when written. */
  readonly relationshipField: string | undefined;
}

/** A `summary` field's roll-up when it reads the amount: `{ fn, child, childField, relationshipField }`. */
function rawRollupOf(def: unknown): RawRollup | undefined {
  if (def === null || typeof def !== 'object' || (def as { type?: unknown }).type !== 'summary') return undefined;
  const ops = (def as { summaryOperations?: unknown }).summaryOperations as
    { object?: unknown; field?: unknown; function?: unknown; relationshipField?: unknown } | undefined;
  if (!ops || !readsRecordCurrencyAmount(ops.function)) return undefined;
  if (typeof ops.object !== 'string' || typeof ops.field !== 'string') return undefined;
  const relationshipField = typeof ops.relationshipField === 'string' && ops.relationshipField !== '' ? ops.relationshipField : undefined;
  return { fn: ops.function as string, child: ops.object, childField: ops.field, relationshipField };
}

/**
 * The child relation a roll-up of `parent` reads through: its
 * `relationshipField`, else the field the summary index resolves
 * ({@link summaryRelationOf}), so this door admits exactly the roll-up the
 * recompute then totals.
 */
function rollupRelationOf(rollup: RawRollup, parent: string, child: ObjectLike): string | undefined {
  return rollup.relationshipField ?? summaryRelationOf(child, parent)?.field;
}

/**
 * The verdict on a roll-up of `parent` over a record-mode child amount:
 * `undefined` when it is the admitted one (the amount follows `parent`'s code
 * through the very `master_detail` the roll-up reads), else the refusal.
 */
function rollupVerdict(
  parent: string,
  summaryField: string,
  rollup: RawRollup,
  child: ObjectLike,
  codeField: string,
): RecordCurrencySummaryRefusedError | undefined {
  const path = recordCurrencyPathOf(codeField, fieldsOf(child) ?? {});
  if (!path) {
    return new RecordCurrencySummaryRefusedError(parent, summaryField, rollup.fn, rollup.child, rollup.childField, codeField);
  }
  const relation = rollupRelationOf(rollup, parent, child);
  if (path.master === parent && relation === path.via) return undefined;
  return new RecordCurrencySummaryRefusedError(
    parent, summaryField, rollup.fn, rollup.child, rollup.childField, codeField, { path, relation },
  );
}

/**
 * The refusal for an object about to register, or `undefined` — see the
 * module header. `lookup` resolves a REGISTERED object by name and `all`
 * lists the registered objects; both are asked only as far as the incoming
 * body's own fields make necessary.
 */
export function recordCurrencySummaryRefusal(
  incoming: ObjectLike,
  lookup: (name: string) => ObjectLike | undefined,
  all: () => readonly ObjectLike[],
): RecordCurrencySummaryRefusedError | undefined {
  const name = typeof incoming.name === 'string' ? incoming.name : undefined;
  const own = fieldsOf(incoming);
  if (!name || !own) return undefined;

  // The incoming body's own roll-ups, over a child already registered (or over itself).
  for (const [summaryField, def] of Object.entries(own)) {
    const rollup = rawRollupOf(def);
    if (!rollup) continue;
    const child = rollup.child === name ? incoming : lookup(rollup.child);
    const childFields = fieldsOf(child);
    const codeField = childFields ? recordCurrencyAggregandOf(childFields[rollup.childField]) : undefined;
    if (child && codeField !== undefined) {
      const refusal = rollupVerdict(name, summaryField, rollup, child, codeField);
      if (refusal) return refusal;
    }
  }

  // The incoming body's record-mode amounts, rolled up by a parent already registered.
  const recordAmounts = new Map<string, string>();
  for (const [field, def] of Object.entries(own)) {
    const codeField = recordCurrencyAggregandOf(def);
    if (codeField !== undefined) recordAmounts.set(field, codeField);
  }
  if (recordAmounts.size === 0) return undefined;
  for (const parent of all()) {
    const parentName = typeof parent.name === 'string' ? parent.name : undefined;
    if (!parentName || parentName === name) continue;
    for (const [summaryField, def] of Object.entries(fieldsOf(parent) ?? {})) {
      const rollup = rawRollupOf(def);
      if (!rollup || rollup.child !== name) continue;
      const codeField = recordAmounts.get(rollup.childField);
      if (codeField !== undefined) {
        const refusal = rollupVerdict(parentName, summaryField, rollup, incoming, codeField);
        if (refusal) return refusal;
      }
    }
  }
  return undefined;
}

/**
 * [ADR-0144 D2, D6 and D8 rule 5, amended] A declaration that claims a
 * currency it does not follow, refused at registration: the cross-object
 * halves `defineStack` judges where a stack holds both objects
 * (`collectRecordCurrencyPathErrors`), for the single-object save that holds
 * one, in the same words (`@objectstack/spec/data`'s
 * `record-currency-path.ts`). See {@link recordCurrencyFollowRefusal}.
 * The ADR-0112 envelope (`code` + `status: 422`), never a bare throw.
 */
export class RecordCurrencyFollowRefusedError extends Error {
  readonly code = RECORD_CURRENCY_SUMMARY_REFUSED_CODE;
  readonly status = 422;
  /** ADR-0112 D5's spelling of the same number, as {@link RecordCurrencySummaryRefusedError} carries it. */
  readonly httpStatus = 422;
  /** The object declaring the refused field (the child, for an amount; the parent, for a roll-up). */
  readonly objectName: string;
  /** The refused field: a record-mode amount following its parent, or a `record` or `dynamic` roll-up. */
  readonly fieldName: string;

  constructor(objectName: string, fieldName: string, message: string) {
    super(message);
    this.name = 'RecordCurrencyFollowRefusedError';
    this.objectName = objectName;
    this.fieldName = fieldName;
  }
}

/**
 * [ADR-0144 D2 and D6, amended] `refusal`, saying that it holds only against
 * what this server serves: `objects` are each served from the environment's
 * own object of that name, lying over the definition a package ships, and
 * against the packages' own definitions the pair is not refused. Asked by a
 * registration run at its end (`SchemaRegistry.restoringOnRefusal`), which
 * finds the objects; the one spelling of the sentence lives here, beside the
 * door's own. The refused object and field, the code and the status are
 * `refusal`'s. ⛔ It names no remedy: the product has none for this today.
 */
export function recordCurrencyFollowRefusalOverEnvironmentObjects(
  refusal: RecordCurrencyFollowRefusedError,
  objects: readonly string[],
): RecordCurrencyFollowRefusedError {
  const named = objects.map((name) => `'${name}'`).join(', ');
  return new RecordCurrencyFollowRefusedError(
    refusal.objectName,
    refusal.fieldName,
    `${refusal.message} On this server ${named} ${objects.length === 1 ? 'is' : 'are each'} served from the environment's own `
    + 'object of that name, which lies over the one a package ships. Read against the package\'s own definition this '
    + 'pair is not refused, so the correction above does not apply here, and the product has no remedy for it today.',
  );
}

/** The code fields of `fields`, as the prescription names them (the spec's own wording, `record-currency-path.ts`). */
function siblingCodeFieldCandidates(fields: Record<string, unknown>): string {
  const names = Object.keys(fields).filter((k) => isRecordCurrencyCodeField(fields[k]));
  return names.length > 0
    ? `candidates: ${names.map((n) => `'${n}'`).join(', ')}`
    : 'it has none; declare one, conventionally `currency_code: Field.text({ valueDomain: \'iso_4217_currency\' })`';
}

/**
 * [ADR-0144 D2] (b) The refusal of a record-mode amount `field` of `object`
 * whose one-segment `currencyField` `pointer` names no other field of
 * `fields` (the object as served), or a field that holds no ISO 4217 code
 * (`isRecordCurrencyCodeField`); `undefined` when it names a code field. The
 * served-object twin of `ObjectSchema`'s sibling-pointer refusal, which judges
 * the authored field map and so cannot see a field an owner or another
 * extension supplies to an extension's amount.
 */
function recordCurrencySiblingCodeError(
  object: string,
  field: string,
  pointer: string,
  fields: Record<string, unknown>,
): string | undefined {
  const where = `Object '${object}' field '${field}' currencyConfig.currencyField`;
  const target = pointer !== field && Object.prototype.hasOwnProperty.call(fields, pointer) ? fields[pointer] : undefined;
  if (target === null || typeof target !== 'object') {
    return `${where}: '${pointer}' names no other field of '${object}' as it is served (its own fields and every `
      + `enabled extension's), so the amount has no code to read and every write of it would be refused. Name the `
      + `field of '${object}' that holds each record's ISO 4217 code — ${siblingCodeFieldCandidates(fields)}.`;
  }
  if (isRecordCurrencyCodeField(target)) return undefined;
  const codeTypes = [...VALUE_DOMAIN_FIELD_TYPES].map((t) => `\`${t}\``).join(' or ');
  return `${where}: '${pointer}' names '${object}.${pointer}', a '${String((target as { type?: unknown }).type)}' `
    + 'field that does not hold an ISO 4217 code, so a write could store any value as the currency. A record '
    + `currency is a ${codeTypes} field declaring \`valueDomain: 'iso_4217_currency'\` on '${object}' — `
    + `${siblingCodeFieldCandidates(fields)}.`;
}

/**
 * [ADR-0144 D2, amended] (e) The refusal of a record-mode amount `field` of
 * `object` whose TWO-segment `currencyField` `pointer` starts at a segment 1
 * (`via`) that is no `master_detail` field of `fields` (the object as served):
 * one it does not hold, the amount itself, or a `lookup` or any other type.
 * `undefined` when segment 1 is a `master_detail`, which (a) judges once its `reference` is registered. The
 * served-object twin of `ObjectSchema`'s path refusal
 * (`refuseDishonestRecordCurrencyPath`, `object.zod.ts`), saying what it says
 * in this door's spelling; an extension's pointer may start at a field only
 * its owner or another extension declares, so `ObjectExtensionSchema` leaves
 * it to this door, which reads the object as served. `extendedBy`, the package
 * an extension's amount comes from, is named before the remedy, so an owner's
 * author refused over it reads whose field it is inside the wire's cut; it is
 * left `undefined` when the layer asked wrote the amount's pointer itself
 * (that package's own extension), whose author needs the candidates, not
 * their own package's name.
 */
function recordCurrencyPathViaError(
  object: string,
  field: string,
  pointer: string,
  via: string,
  code: string,
  fields: Record<string, unknown>,
  extendedBy?: string,
): string | undefined {
  const viaDef = via !== field && Object.prototype.hasOwnProperty.call(fields, via) ? fields[via] : undefined;
  const viaType = viaDef !== null && typeof viaDef === 'object' ? (viaDef as { type?: unknown }).type : undefined;
  if (viaType === 'master_detail') return undefined;
  const where = `Object '${object}' field '${field}' currencyConfig.currencyField`;
  const masters = Object.keys(fields).filter((k) => k !== field
    && (fields[k] as { type?: unknown } | null)?.type === 'master_detail');
  // The remedy is said before the alternatives: the REST error envelope keeps
  // 499 characters of a message (and an ellipsis), and the candidates are what
  // an author acts on. Only the package clause, said to an owner, precedes it.
  const remedy = masters.length > 0
    ? `Start the path at a master_detail field of '${object}', whose parent holds the code — candidates: `
      + `${masters.map((m) => `'${m}.${code}'`).join(', ')}.`
    : `'${object}' has no master_detail field as it is served, and a child follows a parent only through one: name `
      + `a code field of '${object}' in one segment instead — ${siblingCodeFieldCandidates(fields)}.`;
  const refused = extendedBy === undefined
    ? 'so every write of the amount would be refused.'
    : `so every write of the amount would be refused. '${object}.${field}' is added to '${object}' by package '${extendedBy}'.`;
  if (viaDef === null || typeof viaDef !== 'object') {
    return `${where}: '${pointer}' starts at '${via}', which names no other field of '${object}' as it is served `
      + `(its own fields and every enabled extension's), ${refused} ${remedy}`;
  }
  if (viaType === 'lookup') {
    return `${where}: '${pointer}' starts at '${via}', a 'lookup' field of '${object}'. Only a master_detail carries `
      + `a child to its parent's currency (a lookup may be blank), ${refused} ${remedy} Or make '${via}' a `
      + `master_detail field${masters.length > 0 ? `, or give '${object}' its own code field` : ''}.`;
  }
  return `${where}: '${pointer}' starts at '${via}', a '${String(viaType)}' field of '${object}', which carries no `
    + `child to a parent's currency, ${refused} ${remedy}`;
}

/** A `summary` field declaring `currencyConfig.currencyMode: 'record'`. */
function declaresRecordCurrency(def: unknown): boolean {
  const config = (def as { currencyConfig?: unknown } | null)?.currencyConfig;
  return config !== null && typeof config === 'object' && (config as { currencyMode?: unknown }).currencyMode === 'record';
}

/**
 * A `summary` field declaring `currencyConfig.currencyMode: 'dynamic'`, or a
 * `currencyConfig` naming no mode, which the spec parses as `dynamic`.
 */
function declaresDynamicCurrency(def: unknown): boolean {
  const config = (def as { currencyConfig?: unknown } | null)?.currencyConfig;
  return config !== null && typeof config === 'object'
    && ((config as { currencyMode?: unknown }).currencyMode ?? 'dynamic') === 'dynamic';
}

/** How {@link recordCurrencyFollowRefusal} reads the registry. */
export interface RecordCurrencyFollowRegistryView {
  /** A REGISTERED object by name, as served. */
  readonly lookup: (name: string) => ObjectLike | undefined;
  /** Every registered object, as served. */
  readonly all: () => readonly ObjectLike[];
  /**
   * The package whose enabled `extend` contribution adds `field` to the
   * served object `name`, or `undefined` when no extension does: a refusal of
   * a parent's upgrade names the package whose field it breaks.
   */
  readonly extensionPackageOf: (name: string, field: string) => string | undefined;
}

/**
 * [ADR-0144 D2 and D6, amended] The refusal for an object layer about to
 * register (or one of a unit just registered, asked with the whole unit in
 * the view), or `undefined`. Each pair is judged at whichever registration
 * completes it; a pair with an end not registered yet is no verdict:
 *
 * - (a) a record-mode amount whose `currencyField` is the path
 *   `MASTER_DETAIL.CODE` (segment 1 a `master_detail` naming a registered object; else (e)'s) and whose
 *   segment 2 names no field of the `master_detail` target, or a field that
 *   holds no ISO 4217 code. Judged at the child's registration with the
 *   parent registered, and at the parent's (re-)registration with a following
 *   child registered. Every write of such an amount is otherwise refused
 *   `ERR_CURRENCY_CODE_REQUIRED` (no code to read) or labelled with whatever
 *   the field holds;
 * - (b) a record-mode amount whose `currencyField` is ONE segment, a sibling
 *   name, that names no other field of the object as served, or a field that
 *   holds no ISO 4217 code ({@link recordCurrencySiblingCodeError}).
 *   `ObjectSchema` refuses it on an object body, against the authored field
 *   map; an `extend` contribution's pointer may name a field only its owner
 *   or another extension declares, so `ObjectExtensionSchema` leaves it to
 *   this door, which reads the object as served. Judged at the registration
 *   of any of the object's layers. Every write of such an amount is
 *   otherwise refused `ERR_CURRENCY_CODE_REQUIRED`, prescribing a field no
 *   write can fill;
 * - (e) a record-mode amount whose `currencyField` is TWO segments and whose
 *   segment 1 is no `master_detail` field of the object as served: a field
 *   it does not hold, or a `lookup` or any other type
 *   ({@link recordCurrencyPathViaError}). `ObjectSchema` refuses it on an
 *   object body; an extension's segment 1 may be a field only its owner or
 *   another extension declares, so it is judged here, as (b) is, at the
 *   registration of any of the object's layers. (a) reads only a pointer
 *   whose segment 1 is a `master_detail`, and (b) only a one-segment one.
 *   Every write of such an amount is otherwise refused
 *   `ERR_CURRENCY_CODE_REQUIRED`, prescribing a parent no write can name;
 * - (c) a `summary` declaring `currencyMode: 'record'` that rolls up `sum` /
 *   `avg` / `min` / `max` of a child field following no record's currency (a
 *   `fixed` amount, a `dynamic` one, a plain number). Judged at the parent's
 *   registration with the child registered, and at the child's with the
 *   parent registered. A child amount in its own record currency, or
 *   following another record, is D6's ({@link recordCurrencySummaryRefusal}),
 *   which refuses any such roll-up whatever it declares;
 * - (d) a `summary` declaring `currencyMode: 'dynamic'` (or a `currencyConfig`
 *   naming no mode) that rolls up `sum` / `avg` / `min` / `max` of a child
 *   field that is not an amount in the home currency: the child as served
 *   declares it neither a `currency` field in `dynamic` mode nor a `sum` /
 *   `min` / `max` / `avg` summary that itself declares `dynamic`
 *   (`isTenantCurrencyRollupSource`, `defineStack`'s own test; a stored home
 *   amount is one such field, seat ruling record 7000258793 admits every other,
 *   and seat word 7606566574 on #39070 admits the summary, as its own (d) is
 *   judged here too). Such a summary's chain is then walked
 *   (`dynamicRollupChainDefectOf`): one that returns to itself, or reaches a
 *   lower link this door holds grandfathered with its own (d) refusal, ends at
 *   no amount in the home currency and is refused (L1 R1 and L2 on PR #40722).
 *   The faces draw such a total in the organization's home currency, which
 *   its rows are not known to be in (ADR-0144 D8 rule 5). Judged at both ends, as (c) is; a child
 *   field the child does not hold is no verdict. A child amount in its own
 *   record currency is D6's first, as for (c);
 * - (f) an amount whose `homeAmount.rateFrom` starts at no single-value
 *   `lookup` declaring `deleteBehavior: 'restrict'`, or names, on the object
 *   that lookup references, an amount that stores no rate
 *   (`homeAmountRateFromLookupError`, `homeAmountRateFromAmountError`). The
 *   first half may be a field only the owner of an extended object declares,
 *   and the second is on another object, so both are read as served, at the
 *   registration of either end. A write whose lookup is filled is otherwise
 *   refused, since there is no rate to take over.
 *
 * `served` is the layer's object AS SERVED with the layer in place: its base
 * (`overlay ?? own`), every enabled extension, and the incoming layer filling
 * its slot. Every layer is judged that way, an `extend` contribution included
 * (seat ruling R1): a following amount an extension adds is judged against its
 * parent as an own body's is, whichever registers first, and the owner
 * registering under an extension that arrived before it judges the
 * extension's amounts with its own (R3, R4). The parent is read as served, so
 * a code field another extension supplies counts only while that extension is
 * registered and enabled (R5). An object with no owner registered is not
 * served, so the registry asks nothing of it (R2).
 *
 * `before` is the same object as it was served without the layer's change —
 * with the layer the run replaced, or with nothing in the layer's slot — or
 * `undefined` when there was no object to serve. A pair already refused there
 * is not the layer's to answer for: a no-change upgrade of a parent is never
 * refused over a pair it leaves as it found it (R7), while an upgrade that
 * removes or de-codes a field a registered amount follows is, naming the
 * package that adds the amount (R6).
 *
 * The registry asks this of a unit that is whole, and only once the cold boot
 * has ended (the AGENTS.md startup-registry rule): during the boot an `extend`
 * contribution or the other end can still register and contradict a verdict,
 * and a stored row is hydrated in no particular order. A multi-registration
 * unit after the boot — `registerApp`, whose `objectExtensions` register
 * after its `objects`; the packages of one artifact and its residual; a batch
 * writer's rows — has the same hazard at each of its registrations, so
 * `registerObject` never asks it. Who does:
 *
 * - a single save or publish, of its one body before it registers
 *   (`SchemaRegistry.objectRegistrationRefusal`'s `againstRegistry`), which
 *   relays the refusal to its author;
 * - a batch writer, of each row once all its rows are registered (the same
 *   option, from `@objectstack/metadata-protocol`'s
 *   `batch-object-registration.ts`), which answers the refused row in the
 *   batch's own result;
 * - a registration run on a running server — an install, an upgrade, a
 *   reload — of every object layer it registered, once at the end of the
 *   outermost run (`SchemaRegistry.restoringOnRefusal`). The refusal is
 *   thrown with the run put back: the install report answers it 422, and a
 *   reload keeps the definitions that served.
 */
export function recordCurrencyFollowRefusal(
  served: ObjectLike,
  view: RecordCurrencyFollowRegistryView,
  before?: ObjectLike,
): RecordCurrencyFollowRefusedError | undefined {
  // A record-currency pointer the layer itself wrote: one `before` lacks the
  // field for (the slot left empty) or holds another pointer for (the copy a
  // run replaced). An owner single save or batch row has no `before` (no owner
  // serves the object with the owner's slot empty), so it never wrote one.
  const beforeFields = fieldsOf(before);
  const servedFields = fieldsOf(served);
  const layerWrotePointer = (field: string): boolean => beforeFields !== undefined
    && (!Object.prototype.hasOwnProperty.call(beforeFields, field)
      || recordCurrencyFieldOf(beforeFields[field]) !== recordCurrencyFieldOf(servedFields?.[field]));
  let already: Set<string> | undefined;
  for (const [pair, refusal] of followRefusalsOf(served, view, layerWrotePointer)) {
    already ??= new Set(before === undefined ? [] : [...followRefusalsOf(before, view)].map(([key]) => key));
    if (!already.has(pair)) return refusal;
  }
  return undefined;
}

/**
 * One refused PAIR's identity across the two readings
 * {@link recordCurrencyFollowRefusal} compares: the kind of pair, the object
 * and field declaring it, and what it points at — never the sentence, which
 * lists the parent's code fields and so moves when a run only adds one. A
 * following amount's target names the OBJECT its master_detail reaches as
 * well as the pointer: a run that re-points the pair's master_detail onto
 * another parent makes a new pair, so it is that run's to answer for.
 */
function followPairKey(kind: 'follow' | 'sibling' | 'via' | 'rollup' | 'dynamic' | 'rate', object: string, field: string, target: string): string {
  return `${kind}\u0000${object}\u0000${field}\u0000${target}`;
}

/**
 * [#39070, L1 R1 and L2 on PR #40722] What ends the chain of `dynamic`
 * summaries under `object.field` at no amount in the home currency, read with
 * `incoming` (named `name`, fields `own`) in its slot and every other object as
 * served. Both arms refuse here: a cycle has no base, and a broken lower link
 * reaches this door only as a pair it holds grandfathered (a stored row, R7),
 * which is no base for a new roll-up either.
 */
function chainDefectOf(
  object: string,
  field: string,
  name: string,
  own: Record<string, unknown>,
  view: RecordCurrencyFollowRegistryView,
): DynamicRollupChainDefect | undefined {
  return dynamicRollupChainDefectOf({ object, field }, (n) => (n === name ? own : fieldsOf(view.lookup(n))));
}

/** What the `homeAmount.rateFrom` of `def` names, `OBJECT.AMOUNT`, or `''` when it declares none. */
function rateFromTarget(def: unknown, fields: Record<string, unknown>): string {
  const pointer = homeAmountRateFromOf(def);
  const lookup = pointer && Object.prototype.hasOwnProperty.call(fields, pointer.via) ? fields[pointer.via] : undefined;
  return pointer ? `${String((lookup as { reference?: unknown } | null | undefined)?.reference ?? '')}.${pointer.amount}` : '';
}

/** (f): the refusal of the `homeAmount.rateFrom` of `object.field`, or `undefined`. An object `fieldsAt` cannot resolve is no verdict. */
function rateFromError(
  object: string,
  field: string,
  def: unknown,
  fields: Record<string, unknown>,
  fieldsAt: (name: string) => Record<string, unknown> | undefined,
): string | undefined {
  const pointer = homeAmountRateFromOf(def);
  if (!pointer) return undefined;
  const at = { object, field, ...pointer };
  const refusal = homeAmountRateFromLookupError(at, fields);
  if (refusal !== undefined) return refusal;
  const target = (fields[pointer.via] as { reference: string }).reference;
  const targetFields = fieldsAt(target);
  return targetFields && homeAmountRateFromAmountError(at, fields, target, targetFields);
}

/** Every refusal {@link recordCurrencyFollowRefusal} weighs for `incoming`, in the order it asks. */
function* followRefusalsOf(
  incoming: ObjectLike,
  view: RecordCurrencyFollowRegistryView,
  layerWrotePointer: (field: string) => boolean = () => false,
): Generator<[string, RecordCurrencyFollowRefusedError]> {
  const name = typeof incoming.name === 'string' ? incoming.name : undefined;
  const own = fieldsOf(incoming);
  if (!name || !own) return;

  // (c) at the parent: the object's `record` roll-ups, over a child already registered (or itself).
  for (const [summaryField, def] of Object.entries(own)) {
    const rollup = rawRollupOf(def);
    if (!rollup || !declaresRecordCurrency(def)) continue;
    const childFields = rollup.child === name ? own : fieldsOf(view.lookup(rollup.child));
    const childDef = childFields && Object.prototype.hasOwnProperty.call(childFields, rollup.childField)
      ? childFields[rollup.childField]
      : undefined;
    if (childDef === undefined || recordCurrencyAggregandOf(childDef) !== undefined) continue;
    yield [followPairKey('rollup', name, summaryField, `${rollup.child}.${rollup.childField}`), new RecordCurrencyFollowRefusedError(name, summaryField, recordCurrencyUnfollowedRollupError(
      { object: name, field: summaryField, fn: rollup.fn, childObject: rollup.child, childField: rollup.childField },
      childDef,
    ))];
  }

  // (d) at the parent: the object's `dynamic` roll-ups, over a child already registered (or itself).
  for (const [summaryField, def] of Object.entries(own)) {
    const rollup = rawRollupOf(def);
    if (!rollup || !declaresDynamicCurrency(def)) continue;
    const childFields = rollup.child === name ? own : fieldsOf(view.lookup(rollup.child));
    if (!childFields || !Object.prototype.hasOwnProperty.call(childFields, rollup.childField)) continue;
    if (isTenantCurrencyRollupSource(childFields[rollup.childField])) {
      const defect = chainDefectOf(name, summaryField, name, own, view);
      if (defect !== undefined) {
        yield [followPairKey('dynamic', name, summaryField, `${rollup.child}.${rollup.childField}`), new RecordCurrencyFollowRefusedError(name, summaryField, recordCurrencyDynamicRollupChainError(
          { object: name, field: summaryField, fn: rollup.fn, childObject: rollup.child, childField: rollup.childField },
          defect,
        ))];
      }
      continue;
    }
    yield [followPairKey('dynamic', name, summaryField, `${rollup.child}.${rollup.childField}`), new RecordCurrencyFollowRefusedError(name, summaryField, recordCurrencyDynamicRollupNotHomeError(
      { object: name, field: summaryField, fn: rollup.fn, childObject: rollup.child, childField: rollup.childField },
      childFields,
      childFields[rollup.childField],
    ))];
  }

  // (a) at the child: the object's following amounts, under a parent already registered (or itself).
  for (const [field, def] of Object.entries(own)) {
    const pointer = recordCurrencyFieldOf(def);
    const path = pointer === undefined ? undefined : recordCurrencyPathOf(pointer, own);
    if (!path || path.master === undefined) continue;
    const parentFields = path.master === name ? own : fieldsOf(view.lookup(path.master));
    if (!parentFields) continue;
    const message = recordCurrencyFollowedCodeError({
      object: name, field, via: path.via, code: path.code, parent: path.master, parentFields,
    });
    if (message !== undefined) yield [followPairKey('follow', name, field, `${path.master}.${String(pointer)}`), new RecordCurrencyFollowRefusedError(name, field, message)];
  }

  // (b) within the object: its sibling pointers, against the fields it is served with.
  for (const [field, def] of Object.entries(own)) {
    const pointer = recordCurrencyFieldOf(def);
    if (pointer === undefined || recordCurrencyPathOf(pointer, own) !== undefined) continue;
    const message = recordCurrencySiblingCodeError(name, field, pointer, own);
    if (message === undefined) continue;
    // As R6 names it: an amount an extension adds is named with its package,
    // so an owner's author learns whose field the change leaves without a code.
    const extendedBy = view.extensionPackageOf(name, field);
    yield [followPairKey('sibling', name, field, pointer), new RecordCurrencyFollowRefusedError(
      name,
      field,
      extendedBy === undefined ? message : `${message} '${name}.${field}' is added to '${name}' by package '${extendedBy}'.`,
    )];
  }

  // (e) within the object: its two-segment pointers whose segment 1 is no
  // master_detail of the object as served, which (a) skips and (b) never reads.
  for (const [field, def] of Object.entries(own)) {
    const pointer = recordCurrencyFieldOf(def);
    const path = pointer === undefined ? undefined : recordCurrencyPathOf(pointer, own);
    if (pointer === undefined || !path || path.master !== undefined) continue;
    // As (b) names it, but before the remedy: an amount an extension adds is
    // named with its package, so an owner whose change leaves segment 1 no
    // master_detail learns whose field it breaks inside the wire's cut. Not
    // to the layer that wrote the pointer: that package's own extension
    // would read its own name and lose the candidates past the cut.
    const extendedBy = layerWrotePointer(field) ? undefined : view.extensionPackageOf(name, field);
    const message = recordCurrencyPathViaError(name, field, pointer, path.via, path.code, own, extendedBy);
    if (message === undefined) continue;
    yield [followPairKey('via', name, field, pointer), new RecordCurrencyFollowRefusedError(name, field, message)];
  }

  // (f) at the amount: the lookup of its `rateFrom`, and the amount on the object it references (or on itself).
  for (const [field, def] of Object.entries(own)) {
    const message = rateFromError(name, field, def, own, (n) => (n === name ? own : fieldsOf(view.lookup(n))));
    if (message === undefined) continue;
    // As (b) names it: an amount an extension adds is named with its package.
    const extendedBy = layerWrotePointer(field) ? undefined : view.extensionPackageOf(name, field);
    yield [followPairKey('rate', name, field, rateFromTarget(def, own)), new RecordCurrencyFollowRefusedError(
      name,
      field,
      extendedBy === undefined ? message : `${message} '${name}.${field}' is added to '${name}' by package '${extendedBy}'.`,
    )];
  }

  // The other ends, already registered: (a) and (f) at the parent, (c) and (d) at the child.
  for (const other of view.all()) {
    const otherName = typeof other.name === 'string' ? other.name : undefined;
    const otherFields = fieldsOf(other);
    if (!otherName || otherName === name || !otherFields) continue;
    for (const [field, def] of Object.entries(otherFields)) {
      // Its lookup is that object's own, judged at its registration.
      const rateFrom = rateFromTarget(def, otherFields).startsWith(`${name}.`) ? homeAmountRateFromOf(def) : undefined;
      const rateMessage = rateFrom && homeAmountRateFromLookupError({ object: otherName, field, ...rateFrom }, otherFields) === undefined
        ? homeAmountRateFromAmountError({ object: otherName, field, ...rateFrom }, otherFields, name, own)
        : undefined;
      if (rateMessage !== undefined) {
        const extendedBy = view.extensionPackageOf(otherName, field);
        yield [followPairKey('rate', otherName, field, rateFromTarget(def, otherFields)), new RecordCurrencyFollowRefusedError(
          otherName,
          field,
          `'${name}' does not store the rate a registered amount takes over`
            + `${extendedBy === undefined ? '' : `: '${otherName}.${field}', which package '${extendedBy}' adds to '${otherName}'`}. ${rateMessage}`,
        )];
      }
      const pointer = recordCurrencyFieldOf(def);
      const path = pointer === undefined ? undefined : recordCurrencyPathOf(pointer, otherFields);
      if (path?.master === name) {
        const message = recordCurrencyFollowedCodeError({
          object: otherName, field, via: path.via, code: path.code, parent: name, parentFields: own,
        });
        if (message === undefined) continue;
        // R6: an amount an extension adds is named with its package, so the
        // upgrade's author learns whose field the change breaks.
        const extendedBy = view.extensionPackageOf(otherName, field);
        yield [followPairKey('follow', otherName, field, `${name}.${String(pointer)}`), new RecordCurrencyFollowRefusedError(
          otherName,
          field,
          extendedBy === undefined
            ? `'${name}' does not hold the code a registered amount follows. ${message}`
            : `'${name}' does not hold the code a registered amount follows: '${otherName}.${field}', which package `
              + `'${extendedBy}' adds to '${otherName}'. ${message}`,
        )];
        continue;
      }
      const rollup = rawRollupOf(def);
      if (!rollup || rollup.child !== name) continue;
      const childDef = Object.prototype.hasOwnProperty.call(own, rollup.childField) ? own[rollup.childField] : undefined;
      if (childDef === undefined) continue;
      if (declaresDynamicCurrency(def)) {
        if (isTenantCurrencyRollupSource(childDef)) {
          const defect = chainDefectOf(otherName, field, name, own, view);
          if (defect !== undefined) {
            yield [followPairKey('dynamic', otherName, field, `${name}.${rollup.childField}`), new RecordCurrencyFollowRefusedError(otherName, field, recordCurrencyDynamicRollupChainError(
              { object: otherName, field, fn: rollup.fn, childObject: name, childField: rollup.childField },
              defect,
            ))];
          }
          continue;
        }
        yield [followPairKey('dynamic', otherName, field, `${name}.${rollup.childField}`), new RecordCurrencyFollowRefusedError(otherName, field, recordCurrencyDynamicRollupNotHomeError(
          { object: otherName, field, fn: rollup.fn, childObject: name, childField: rollup.childField },
          own,
          childDef,
        ))];
        continue;
      }
      if (!declaresRecordCurrency(def) || recordCurrencyAggregandOf(childDef) !== undefined) continue;
      yield [followPairKey('rollup', otherName, field, `${name}.${rollup.childField}`), new RecordCurrencyFollowRefusedError(otherName, field, recordCurrencyUnfollowedRollupError(
        { object: otherName, field, fn: rollup.fn, childObject: name, childField: rollup.childField },
        childDef,
      ))];
    }
  }
}
