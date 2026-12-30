// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46908] An app's hook that writes the lines of a document in a loop writes
 * each parent of those lines once.
 *
 * Every parent used to be recomputed after every line. Now each run of the hook
 * opens a roll-up scope of its own (`deferSummaryRecompute`, kept current for
 * reads as `POST /batch` keeps its own): the totals above its writes stay pending
 * until something could read one, or the hook ends.
 *
 * Only where no object above the lines has a hook on its update
 * ({@link holderIsHooked}), by the maintainer's ruling (8183034009): such a hook
 * could tell one run from one for each line. It could refuse a total that stands
 * only between two lines, or count its own runs. The question is asked at each
 * write, so a hook registered or removed later counts from then on.
 *
 * A hook wrote one line after another before this and must read what it read
 * then, so this scope is stricter than the one of a batch. Beside what
 * `needsPendingRollUps` asks, what is pending runs first when
 *
 * - anything but a write's own work reads or writes an object that holds a
 *   pending total, whatever columns or answer it asks for;
 * - the object read or written has a computed field that comes from one, over any
 *   number of formulas;
 * - a write runs an `after*` hook registered in code: for that object by name, or
 *   on every object where the row is a line of some total, unless one on every
 *   object says `settledRollUps`. Its read of a total must not hold the row it runs
 *   for, which is stored by then. So a loop that inserts or deletes lines gains
 *   nothing beside such a hook. A row the engine deletes or changes itself, for
 *   another write, is asked about in the same way;
 * - it is a restore from the recycle bin;
 * - it is a delete that takes other rows with it, once those are known and before
 *   the recycle bin and the judge of a delete of one's own record read them
 *   (`engine-delete-and-aggregate.ts`). So also in a batch.
 *
 * Only inside a transaction: outside one, each write commits by itself, with its
 * totals. A hook whose errors are only logged opens none of its own.
 *
 * Nor where such an object stores more than totals on that write
 * ({@link storesBesideTotals}): the history would keep one entry of the computed
 * value where it kept one for each line, and a lock that lets a recompute pass
 * because it writes totals alone could refuse it. Nor where a rule of such an
 * object can refuse that write ({@link rulesCanRefuse}): the refusal belongs to
 * the line that caused it, where the hook can catch it before it writes the next.
 * Nor, for the same reason, where one of the totals is not known to be computed
 * whatever the rows hold ({@link mayRefuseToCompute}): one that is refused is
 * refused after every line.
 *
 * What differs from a recompute after every line: the parent has one update, so
 * one event; a failure to store a total names the parent and
 * not the line; and a line the hook changes through a driver it holds itself is
 * summed when the hook ends.
 */

import type { SummariesAndExpansionHost } from './engine-summaries-and-expansion.js';
import { analyzeRelationshipTraversals } from '@objectstack/formula';
import {
  BOOLEAN_VALUE_TYPES, CALENDAR_DATE_TYPES, INSTANT_TYPES, NUMERIC_VALUE_TYPES, REFERENCE_VALUE_TYPES, SINGLE_OPTION_TYPES, STRING_VALUE_TYPES, isMultiValueField, numericColumnFor,
} from '@objectstack/spec/data';
import { isFederatedObject } from './federated-object.js';
import { assertAggregationFieldTypesAccepted } from './aggregate-field-type-door.js';
import { hookMatchesObject, lowerWhereFilterArray, type HookEntry, type OperationContext } from './engine-top-level.js';
import { assertRecordCurrencyAggregatesGrouped } from './record-currency-aggregate-door.js';
import { assertRecordUnitAggregatesGrouped } from './record-unit-aggregate-door.js';
import type { SummaryDescriptor } from './summary-aggregate.js';
import { convertedFields } from './summary-computed-values.js';
import { AFTER_EVENT_OF, inEngineWork, namesOneOf, pendingRollUps, withComputed, type RollUpReads } from './summary-batch-current-reads.js';

const byName = (entry: HookEntry, object: string): boolean => (Array.isArray(entry.object) ? entry.object.includes(object) : entry.object === object);

/**
 * Has one of `holders` a hook on its update? An app's hook, one registered in
 * code, one on every object, a flow that starts on the update: each counts,
 * unless its registration says that it needs no run for each recompute
 * (`settledRollUps` of `IObjectQLEngine.registerHook`).
 */
export function holderIsHooked(holders: Iterable<string>, reads: Pick<RollUpReads, 'hooksOn'>): boolean {
  const entries = [...reads.hooksOn('beforeUpdate'), ...reads.hooksOn('afterUpdate')].filter((entry) => entry.settledRollUps !== true);
  if (entries.length === 0) return false;
  for (const holder of holders) if (entries.some((entry) => hookMatchesObject(entry, holder))) return true;
  return false;
}

/**
 * Does a recompute of a total on an object declaring `fields` store more than
 * totals: a stored computed field, or an amount converted from a total? Whether
 * the total moves that field is not asked: one too many costs only time.
 */
export function storesBesideTotals(fields: ReturnType<RollUpReads['fieldsOf']>): boolean {
  const declared = (fields ?? {}) as Record<string, { type?: unknown; expression?: unknown } | null | undefined>;
  if (Object.values(declared).some((def) => def?.expression !== undefined && def.expression !== null && def.type !== 'formula')) return true;
  return [...convertedFields(declared)].some(([amount, filled]) => declared[amount]?.type === 'summary' && filled.length > 0);
}

/**
 * Can a rule of `schema` refuse an update whatever it stores? A validation rule
 * that judges the whole row, on every update, or a field that is required when a
 * condition holds. A rule that only judges a field the write names is not one: a
 * recompute names totals, and a total a rule reads is not deferred at all
 * (`summary-rule-reads.ts`). Whether a row of the object fails the rule is not
 * asked: one too many costs only time.
 */
export function rulesCanRefuse(schema: { validations?: unknown; fields?: unknown } | null | undefined): boolean {
  const rules = Array.isArray(schema?.validations) ? schema.validations as Array<{ type?: unknown; active?: unknown; severity?: unknown; events?: unknown } | null> : [];
  if (rules.some((rule) => rule !== null && typeof rule === 'object' && rule.active !== false && (rule.severity ?? 'error') === 'error'
    && (!Array.isArray(rule.events) || rule.events.includes('update')) && !NAMED_FIELD_RULES.has(rule.type))) return true;
  const fields = (schema?.fields ?? {}) as Record<string, { requiredWhen?: unknown; required?: unknown; visibleWhen?: unknown } | null | undefined>;
  return Object.values(fields).some((def) => !!def?.requiredWhen || (!!def?.required && !!def.visibleWhen));
}
const NAMED_FIELD_RULES: ReadonlySet<unknown> = new Set(['state_machine', 'format', 'json_schema']);

type Def = { type?: unknown; multiple?: unknown } | undefined;
const TEXT_TYPES: ReadonlySet<unknown> = new Set([...STRING_VALUE_TYPES, ...SINGLE_OPTION_TYPES, ...REFERENCE_VALUE_TYPES, 'autonumber']);
const DAY_TYPES: ReadonlySet<unknown> = new Set([...CALENDAR_DATE_TYPES, ...INSTANT_TYPES]);
const isNumeric = (def: Def): boolean => NUMERIC_VALUE_TYPES.has(def?.type as string);
const storesOne = (def: Def): boolean => typeof def?.type === 'string' && !isMultiValueField(def as Parameters<typeof isMultiValueField>[0]);

/** Is `value` one that every driver compares with a column of `def`? */
function comparesWith(def: Def, value: unknown): boolean {
  if (typeof value === 'number') {
    if (!isNumeric(def)) return false;
    // A rating is an integer column: a server database refuses 2.5, or a number past its range, there.
    return (Number.isInteger(value) && Math.abs(value) < 2 ** 31) || (numericColumnFor(def?.type as string)?.kind === 'exact' && Math.abs(value) < 1e12);
  }
  if (typeof value === 'boolean') return BOOLEAN_VALUE_TYPES.has(def?.type as string);
  // A `{placeholder}`: only the read can tell whether it resolves.
  if (typeof value !== 'string' || /[{\0]/.test(value)) return false;
  if (!DAY_TYPES.has(def?.type)) return TEXT_TYPES.has(def?.type);
  const day = value.slice(0, 10);
  const at = /^\d{4}-\d\d-\d\d$/.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN;
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(day);
}

/** The same for equality, which takes `null` too: a driver compares nothing, `null` included, with a field it stores as JSON (an image, a location). */
const equals = (def: Def, value: unknown): boolean => (value === null
  ? isNumeric(def) || BOOLEAN_VALUE_TYPES.has(def?.type as string) || DAY_TYPES.has(def?.type) || TEXT_TYPES.has(def?.type)
  : comparesWith(def, value));

/** Is `filter` made of nothing but `$and`, `$or` and plain comparisons of single-valued fields the object declares? */
function isPlainFilter(filter: unknown, fields: Record<string, Def>): boolean {
  if (filter === null || typeof filter !== 'object' || Array.isArray(filter)) return false;
  return Object.entries(filter).every(([key, value]) => {
    if (key === '$and' || key === '$or') return Array.isArray(value) && value.length > 0 && value.every((part) => isPlainFilter(part, fields));
    const def = Object.prototype.hasOwnProperty.call(fields, key) ? fields[key] : undefined;
    if (!storesOne(def)) return false;
    if (value === null || typeof value !== 'object') return equals(def, value);
    const operators = Object.entries(value);
    return operators.length > 0 && operators.every(([operator, operand]) => {
      if (operator === '$eq' || operator === '$ne') return equals(def, operand);
      if (operator === '$in' || operator === '$nin') return Array.isArray(operand) && operand.length > 0 && operand.every((one) => comparesWith(def, one));
      return ORDERING.has(operator) && (isNumeric(def) || DAY_TYPES.has(def?.type)) && comparesWith(def, operand);
    });
  });
}
const ORDERING: ReadonlySet<string> = new Set(['$gt', '$gte', '$lt', '$lte']);
/** What the authoring schema lets a roll-up do; a stored row or a raw registration may name another. */
const FUNCTIONS: ReadonlySet<unknown> = new Set(['count', 'sum', 'min', 'max', 'avg']);

/**
 * Could the engine or the database refuse to compute or to store one of
 * `descriptors`, whatever the rows hold? Then its refusal belongs to each line.
 * What can be refused is judged in many places, down to the filter compiler of a
 * driver, so this does not ask them. It names the roll-ups that are known to be
 * computed, and every other one counts: a count, or one of the four aggregates of a
 * numeric field, over the rows of a single link, with a filter that
 * {@link isPlainFilter plainly compares} values each field can hold. An object of
 * an external database counts, because its columns are not the platform's. The
 * doors of `aggregate` have the last word on what is left.
 */
export function mayRefuseToCompute(host: Pick<SummariesAndExpansionHost, '_registry'>, descriptors: readonly SummaryDescriptor[]): boolean {
  const schemaOf = (name: string) => host._registry.getObject(name);
  return !descriptors.every(({ parentObject, childObject, fkField, fn, sourceField, filter }) => {
    const schema = schemaOf(childObject);
    const fields = (schema?.fields ?? {}) as Record<string, Def>;
    if (!FUNCTIONS.has(fn)) return false;
    if (!schema || isFederatedObject(schema) || isFederatedObject(schemaOf(parentObject))) return false;
    if (!storesOne(fields[fkField]) || !TEXT_TYPES.has(fields[fkField]?.type)) return false;
    if (fn !== 'count' && !(sourceField !== undefined && Object.prototype.hasOwnProperty.call(fields, sourceField) && isNumeric(fields[sourceField]))) return false;
    if (filter && !isPlainFilter(filter, fields)) return false;
    const aggregations = [{ function: fn, ...(fn === 'count' ? {} : { field: sourceField }), alias: 'value' }];
    try {
      if (filter) lowerWhereFilterArray(childObject, 'aggregate', { where: filter }, schema, schemaOf);
      assertAggregationFieldTypesAccepted(childObject, schema, aggregations);
      assertRecordCurrencyAggregatesGrouped(childObject, schema, undefined, aggregations, fkField);
      assertRecordUnitAggregatesGrouped(childObject, schema, undefined, aggregations);
      return true;
    } catch {
      return false;
    }
  });
}

/** Every name of a value that comes from one of `held`, and the objects with a field that does. */
function reachOf(held: ReadonlyMap<string, ReadonlySet<string>>, objects: readonly { name: string }[], reads: RollUpReads): { names: Set<string>; objects: Set<string> } {
  const names = new Set<string>();
  const reached = new Set<string>(held.keys());
  for (const [object, fields] of held) for (const field of withComputed(fields, reads.fieldsOf(object))) names.add(field);
  for (let grown = true; grown;) {
    grown = false;
    for (const { name: object } of objects) {
      for (const [field, def] of Object.entries(reads.fieldsOf(object) ?? {})) {
        const expression = def?.expression;
        const source = typeof expression === 'string' ? expression : (expression as { source?: unknown } | null | undefined)?.source;
        if (typeof source !== 'string') continue;
        const hops = [...analyzeRelationshipTraversals(source, 'record')?.traversals.values() ?? []];
        if (!hops.some((related) => [...related].some((path) => names.has(path) || path.split('.').some((part) => names.has(part))))) continue;
        reached.add(object);
        for (const name of withComputed(new Set([field]), reads.fieldsOf(object))) if (!names.has(name)) { names.add(name); grown = true; }
      }
    }
  }
  return { names, objects: reached };
}
const REACH = new WeakMap<object, Map<string, ReturnType<typeof reachOf>>>();

/**
 * Does a hook in code run after `op`, a write, that could read a total without
 * the row just stored? Asked of the rows the engine deletes or changes itself for
 * another write too (a cascade, a reference it clears). One on every object counts
 * only where the row is a line of some total: beside any other row, what is
 * pending can as well run when the hook reads.
 */
function runsHookInCode(op: Pick<OperationContext, 'object' | 'operation'>, reads: RollUpReads): boolean {
  // A restore stores the lines of a document too, before its `afterRestore` hooks run.
  if (op.operation === 'restore') return true;
  const after = AFTER_EVENT_OF[op.operation];
  if (!after) return false;
  const isLine = reads.descriptorsOf(op.object).length > 0;
  return reads.hooksOn(after).some((entry) => !entry.meta && (byName(entry, op.object) || (isLine && entry.settledRollUps !== true && hookMatchesObject(entry, op.object))));
}

/** Beside {@link needsPendingRollUps}: could `op`, one step of a hook, tell the recorded writes from ones that recomputed at once? */
export function hookCouldTell(host: Pick<SummariesAndExpansionHost, '_registry' | 'summaryIndex'>, op: Pick<OperationContext, 'object' | 'operation' | 'ast'>, children: readonly string[], reads: RollUpReads): boolean {
  if (runsHookInCode(op, reads)) return true;
  if (inEngineWork()) return false;
  const held = pendingRollUps(children, reads);
  const known = host.summaryIndex ? REACH.get(host.summaryIndex) ?? new Map() : new Map();
  if (host.summaryIndex) REACH.set(host.summaryIndex, known);
  const key = [...new Set(children)].sort().join(' ');
  const reach: ReturnType<typeof reachOf> = known.get(key) ?? reachOf(held, host._registry.getAllObjects() as never, reads);
  known.set(key, reach);
  if (reach.objects.has(op.object)) return true;
  const { fields: _fields, object: _object, ...predicate } = (op.ast ?? {}) as unknown as Record<string, unknown>;
  if (namesOneOf(predicate, reach.names)) return true;

  // One registered since: what is pending runs now, and nothing is recorded after it.
  return holderIsHooked(held.keys(), reads);
}
