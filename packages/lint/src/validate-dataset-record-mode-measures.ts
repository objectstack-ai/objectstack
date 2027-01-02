// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0144 "At build", ADR-0158 U7 R1] The AUTHORING-TIME leg of the
 * record-mode aggregate rule: the same two refusals the dataset compile makes
 * (`measure-record-mode-grouping.ts` in `@objectstack/service-analytics`),
 * made where the author is standing — `os validate`, `os build`, `os lint` and
 * the runtime dataset save (`422`). The compile leg is unchanged; this is the
 * save door's half of one rule. The runtime OBJECT save runs it too: an object
 * edit that makes a summed field `record`-mode (or re-points its code or unit
 * field) newly breaks the stored datasets that total it ungrouped, and is
 * refused naming them; a dataset that was already ungrouped before the edit
 * is not that write's to answer for. An OBJECT EXTENSION write is judged the
 * same way, on the field its package adds to the object. A package's "Publish
 * all" and the package-bound draft verdict refuse both too (see the roster
 * entry in `authoring-rules.ts`).
 *
 * ## `measure-record-mode-ungrouped-refused`
 *
 * A dataset measure `sum` / `avg` / `min` / `max` over a field of the
 * dataset's object, or over a relationship path along its `include`
 * (`order.amount`), that is
 *
 * - a `currencyConfig.currencyMode: 'record'` amount, when no dimension the
 *   dataset declares groups by the amount's `currencyField` on the object that
 *   declares the amount; or
 * - a `unitConfig.unitMode: 'record'` quantity (on a `number`), when no
 *   dimension groups by the quantity's `unitField` on that object.
 *
 * "Groups by" is the cube doors' test, as the compile leg asks it: a
 * dimension whose path resolves to the same object and column
 * (`order.currency_code` for `order.amount`). Paths are walked by
 * {@link resolveFieldPath} over the served graph, the hop the analytics
 * resolver takes (a lookup's `reference`).
 *
 * Every query of such a measure must group by the code or unit field, and a
 * query can only group by a dimension the dataset declares, so the measure can
 * never answer. An amount whose `currencyField` is a `MASTER_DETAIL.CODE`
 * pointer (a dotted path to the parent's code) is refused whatever the dataset
 * declares: no grouping makes it one currency.
 *
 * A surface that writes its own aggregate query instead of selecting a measure
 * is judged by the same verdict through {@link recordModeAggregateJudge}: its
 * own `groupBy` stands where the dataset's dimensions do. The react
 * `<ObjectChart aggregate>` asks it (`validate-react-page-props.ts`), and so do
 * a page's own total blocks (`validate-page-record-mode-totals.ts`).
 *
 * ## `measure-derived-unit-mixed-refused`
 *
 * A derived `sum` / `difference` that combines a record-unit quantity with a
 * measure not in that same unit field (another record unit field, a `fixed`
 * unit, or a value that declares no unit). A `ratio` or `product`, a `count`
 * operand and an operand this rule cannot resolve are not judged. A derived
 * `sum` / `difference` operand resolves to its own operands' common unit
 * field, so a derived measure built on one is judged at the next level. A
 * record unit is keyed by path and unit field (`order.unit_code`).
 *
 * ## Skips — the compile leg's "cannot answer, do not block"
 *
 * - A dataset whose `object` this stack does not define.
 * - A measure over a path the dataset's `include` does not declare (the
 *   compile refuses it first, `dataset-field-undeclared`'s ground), or one the
 *   graph cannot walk.
 * - A dataset any of whose dimensions the graph cannot resolve: that
 *   dimension might be the grouping, so nothing is refused on a guess (an
 *   amount whose code follows its parent excepted: no dimension groups it).
 * - A field the object does not declare (`dataset-field-unknown`'s finding),
 *   or one that two packages' extensions tie on (registration order decides).
 *
 * ⛔ The verdicts are the compile leg's, in its words: change one, change both.
 */

import { virtualFieldAggregateRemedy } from '@objectstack/spec/data';

import {
  indexServedObjectGraph,
  joinablePrefixes,
  objectsAsServed,
  recordsOf,
  resolveFieldPath,
  type StoredObjectExtension,
} from './object-graph.js';

/** Stable diagnostic id for a raw record-mode measure no declared dimension can group. */
export const MEASURE_RECORD_MODE_UNGROUPED_REFUSED = 'measure-record-mode-ungrouped-refused';

/** Stable diagnostic id for a derived sum or difference across units. */
export const MEASURE_DERIVED_UNIT_MIXED_REFUSED = 'measure-derived-unit-mixed-refused';

export interface DatasetRecordModeMeasureFinding {
  /**
   * Always `error`: the compile leg refuses the same dataset with
   * `400 DATASET_INVALID`, so an advisory here would only mean the author
   * hears about it later, from someone else's dashboard.
   */
  severity: 'error';
  rule: typeof MEASURE_RECORD_MODE_UNGROUPED_REFUSED | typeof MEASURE_DERIVED_UNIT_MIXED_REFUSED;
  /** e.g. `dataset "sales" › measure "total"`. */
  where: string;
  /** e.g. `datasets[0].measures[2].field` or `datasets[0].measures[3].derived`. */
  path: string;
  message: string;
  hint: string;
}

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

const strName = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length > 0 ? v : undefined;

/** The aggregates that read the amount or quantity itself (ADR-0144 Open item 10, ADR-0158 Open item 12). */
const VALUE_AGGREGATES: ReadonlySet<string> = new Set(['sum', 'avg', 'min', 'max']);

/** A field's record-mode declarations, as the analytics host relays them. */
interface RecordModes {
  type?: string;
  codeField?: string;
  homeField?: string;
  unitField?: string;
}

/** What a refusal calls the declaration it judges: a dataset's measure, or a surface's own aggregate query. */
interface AggregateWords {
  /** What reads the amount or quantity: `measure`, `aggregate`. */
  reader: string;
  /** Says that nothing groups by `path`, and what the server answers. */
  ungrouped: (path: string) => string;
  /** What the server answers when no grouping can help. */
  refused: string;
  /** The grouping remedy: an imperative with no end, "add a dimension over …". */
  groupBy: (path: string) => string;
  /** Ends the unit remedy's first clause: where the dimension is added. */
  unitTail: string;
}

/**
 * The one verdict on a value aggregate over a record-mode field: refused
 * unless `groups` says its code or unit field is grouped by; an amount that
 * follows its parent's code is refused whatever is grouped. Both callers'
 * sentences come from here, so they cannot disagree on what is refused.
 */
function ungroupedRefusal(
  read: { aggregate: string; field: string; object: string; column: string; prefix: string; modes: RecordModes },
  groups: (column: string) => boolean,
  words: AggregateWords,
): { message: string; hint: string } | undefined {
  const { aggregate, field, object, column, prefix, modes: { type, codeField, homeField, unitField } } = read;
  // No server totals a field computed on read, grouped or not: it has to be stored first.
  const virtual = virtualFieldAggregateRemedy(aggregate, type ?? '');
  const sentence = (text: string): string =>
    (virtual ? `${virtual} Once it is stored, ${text}` : `${text.charAt(0).toUpperCase()}${text.slice(1)}`);
  if (codeField !== undefined && (codeField.includes('.') || !groups(codeField))) {
    const codePath = `${prefix}${codeField}`;
    const homeHint = homeField !== undefined
      ? `point the ${words.reader} at "${prefix}${homeField}", the home-currency amount of "${field}", for one total in the home currency`
      : `for one total in the home currency, declare \`currencyConfig.homeAmount\` on "${column}" of object "${object}" and point the ${words.reader} at its home field`;
    return codeField.includes('.')
      ? {
          message:
            `takes the ${aggregate} of "${field}", a record-currency amount whose currency is its parent's "${codeField}", `
            + `which no ${words.reader === 'measure' ? 'dimension' : 'groupBy'} makes one currency, so ${words.refused}`,
          hint: `${sentence(homeHint)}.`,
        }
      : {
          message:
            `takes the ${aggregate} of "${field}", a record-currency amount whose currency is each record's "${codeField}", `
            + words.ungrouped(codePath),
          hint: `${sentence(words.groupBy(codePath))} for one row per currency, or ${homeHint}.`,
        };
  }
  if (unitField !== undefined && !groups(unitField)) {
    const unitPath = `${prefix}${unitField}`;
    return {
      message:
        `takes the ${aggregate} of "${field}", a quantity whose unit is each record's "${unitField}" `
        + `(unitMode: 'record'), ${words.ungrouped(unitPath)}`,
      hint: `${sentence(words.groupBy(unitPath))}${words.unitTail}, for one row per unit.`,
    };
  }
  return undefined;
}

const MEASURE_REFUSED = 'every query of this measure is refused (400 DATASET_INVALID)';
const MEASURE_WORDS: AggregateWords = {
  reader: 'measure',
  ungrouped: (path) => `and the dataset declares no dimension over "${path}", so ${MEASURE_REFUSED}`,
  refused: MEASURE_REFUSED,
  groupBy: (path) => `add a dimension over "${path}"`,
  unitTail: ' to the dataset',
};

/** One aggregate query a surface declares on an object, as the engine is asked it. */
export interface RecordModeAggregateQuery {
  object: string;
  function: string;
  /** The field aggregated; a `count` may have none. */
  field?: string | undefined;
  /** Every field the query groups by, by name; empty when it does not group. */
  groupBy: readonly string[];
  /**
   * The `groupBy` is written as a `{ field }` node. That query goes to the
   * object's own query route, whose door reads a record currency on a
   * `currency` and a `summary` field only; every other spelling goes to the
   * analytics route, whose door reads it on a field of any type.
   */
  groupByNode?: boolean;
  /** The surface draws one figure, so the grouped total is a chart's to draw. */
  oneFigure?: boolean;
}

/** The refusal of one {@link RecordModeAggregateQuery}; the caller adds where it stands. */
export interface RecordModeAggregateRefusal {
  rule: typeof MEASURE_RECORD_MODE_UNGROUPED_REFUSED;
  message: string;
  hint: string;
}

const QUERY_REFUSED = 'the query is refused (400 INVALID_FIELD)';
const QUERY_WORDS: AggregateWords = {
  reader: 'aggregate',
  ungrouped: (path) => `and it does not group by "${path}", so ${QUERY_REFUSED}`,
  refused: QUERY_REFUSED,
  groupBy: (path) => `group by "${path}"`,
  unitTail: '',
};
/** One figure of a grouped total is one currency's share of it, so the remedy is another block. */
const ONE_FIGURE_WORDS: AggregateWords = { ...QUERY_WORDS, groupBy: (path) => `use an \`object-chart\` grouped by "${path}"` };

/** The field types whose record currency the object query route's door reads. */
const ROW_CURRENCY_TYPES: ReadonlySet<string> = new Set(['currency', 'summary']);

/**
 * [#45562] The same rule for a surface that writes its own aggregate query
 * over an object, no dataset between: the refusal the engine's aggregate doors
 * make (`record-currency-aggregate-door.ts`, `record-unit-aggregate-door.ts`
 * in `@objectstack/objectql`). Judged on the object as served. No verdict when
 * the stack does not define the object, or the field is not one of its own (a
 * dotted path included: those doors read the object's own fields only).
 */
export function recordModeAggregateJudge(
  stack: unknown,
): (query: RecordModeAggregateQuery) => RecordModeAggregateRefusal | undefined {
  const index = fieldIndex(stack, undefined);
  return ({ object, function: aggregate, field, groupBy, groupByNode, oneFigure }) => {
    const modes = field !== undefined ? index.get(object)?.get(field) : undefined;
    if (field === undefined || !modes || !VALUE_AGGREGATES.has(aggregate)) return undefined;
    const { type = '' } = modes;
    if (groupByNode && modes.codeField !== undefined && !ROW_CURRENCY_TYPES.has(type)
      && virtualFieldAggregateRemedy(aggregate, type) === undefined) return undefined;
    const refusal = ungroupedRefusal(
      { aggregate, field, object, column: field, prefix: '', modes },
      (column) => groupBy.includes(column),
      oneFigure ? ONE_FIGURE_WORDS : QUERY_WORDS,
    );
    return refusal && { rule: MEASURE_RECORD_MODE_UNGROUPED_REFUSED, ...refusal };
  };
}

function recordModesOf(def: AnyRec): RecordModes {
  const modes: RecordModes = {};
  modes.type = strName(def.type);
  const currency = def.currencyConfig;
  if (isRec(currency) && currency.currencyMode === 'record') {
    modes.codeField = strName(currency.currencyField);
    if (modes.codeField && isRec(currency.homeAmount)) modes.homeField = strName(currency.homeAmount.field);
  }
  const unit = def.unitConfig;
  if (def.type === 'number' && isRec(unit) && unit.unitMode === 'record') modes.unitField = strName(unit.unitField);
  return modes;
}

/** name → record modes, for every field the served object declares, tied fields left out. */
function fieldIndex(
  stack: unknown,
  stored: readonly StoredObjectExtension[] | undefined,
): Map<string, Map<string, RecordModes>> {
  const { objects, tied } = objectsAsServed(stack, stored);
  const index = new Map<string, Map<string, RecordModes>>();
  for (const obj of objects) {
    const name = strName(obj.name);
    if (!name) continue;
    const fields = new Map<string, RecordModes>();
    const ties = tied.get(name);
    for (const def of recordsOf(obj.fields)) {
      const field = strName(def.name);
      if (field && !ties?.has(field)) fields.set(field, recordModesOf(def));
    }
    index.set(name, fields);
  }
  return index;
}

type ResolvedUnit = { readonly kind: 'record'; readonly unitField: string } | { readonly kind: 'none' };

const unitWords = (r: ResolvedUnit): string =>
  r.kind === 'record'
    ? `a quantity in each record's "${r.unitField}" (record unit)`
    : 'a value in no record unit (a `fixed` unit, or no unit declared)';

export function validateDatasetRecordModeMeasures(stack: unknown): DatasetRecordModeMeasureFinding[] {
  return datasetRecordModeMeasureFindings(stack);
}

/**
 * {@link validateDatasetRecordModeMeasures} with what the runtime publish door
 * states beyond the stack: on an `object_extension` write, the target's other
 * packages' published extensions, folded among the written entry by priority
 * as the build folds them. The registry entry calls this; it is not on the
 * package's entries, so the published signature is unchanged.
 */
export function datasetRecordModeMeasureFindings(
  stack: unknown,
  options: { storedObjectExtensions?: readonly StoredObjectExtension[] } = {},
): DatasetRecordModeMeasureFinding[] {
  const findings: DatasetRecordModeMeasureFinding[] = [];
  if (!isRec(stack)) return findings;
  const datasets = recordsOf(stack.datasets);
  if (datasets.length === 0) return findings;
  const stored = options.storedObjectExtensions;
  const index = fieldIndex(stack, stored);
  const graph = indexServedObjectGraph(stack, { tied: 'drop', ...(stored !== undefined ? { stored } : {}) });

  datasets.forEach((ds, di) => {
    const object = strName(ds.object);
    if (!object || !index.get(object)) return;
    const dsName = strName(ds.name) ?? `#${di}`;
    const joinable = joinablePrefixes(ds.include);

    /** The object and column a member's `field` reads, or `undefined` when the path is undeclared or unwalkable. */
    const columnOf = (field: string): { object: string; column: string; prefix: string } | undefined => {
      const dot = field.lastIndexOf('.');
      if (dot >= 0 && !joinable.has(field.slice(0, dot))) return undefined;
      const verdict = resolveFieldPath(graph, object, field);
      return verdict?.kind === 'ok'
        ? { object: verdict.object, column: verdict.field, prefix: dot >= 0 ? field.slice(0, dot + 1) : '' }
        : undefined;
    };
    const dimensionColumns = recordsOf(ds.dimensions).flatMap((d) => {
      const field = strName(d.field);
      return field ? [columnOf(field)] : [];
    });
    /** A dimension the graph cannot place might be the grouping: refuse nothing on a guess. */
    const groupingKnown = dimensionColumns.every((c) => c !== undefined);
    const groups = (on: string, column: string): boolean =>
      dimensionColumns.some((c) => c?.object === on && c.column === column);
    const measures = recordsOf(ds.measures);

    /** The declared column a raw value aggregate reads, with its record modes. */
    const rawField = (m: AnyRec): { field: string; object: string; column: string; prefix: string; modes: RecordModes } | undefined => {
      if (m.derived !== undefined || m.duration !== undefined) return undefined;
      const field = strName(m.field);
      const aggregate = strName(m.aggregate);
      if (!field || !aggregate || !VALUE_AGGREGATES.has(aggregate)) return undefined;
      const target = columnOf(field);
      const modes = target ? index.get(target.object)?.get(target.column) : undefined;
      return target && modes ? { field, ...target, modes } : undefined;
    };

    // ── measure-record-mode-ungrouped-refused ──
    measures.forEach((m, k) => {
      const raw = rawField(m);
      if (!raw) return;
      // A parent's code is refused whatever the dimensions are; every other verdict needs them all placed.
      if (!groupingKnown && !raw.modes.codeField?.includes('.')) return;
      const refusal = ungroupedRefusal(
        { ...raw, aggregate: strName(m.aggregate)! },
        (column) => groups(raw.object, column),
        MEASURE_WORDS,
      );
      if (!refusal) return;
      findings.push({
        severity: 'error',
        rule: MEASURE_RECORD_MODE_UNGROUPED_REFUSED,
        where: `dataset "${dsName}" › measure "${strName(m.name) ?? `#${k}`}"`,
        path: `datasets[${di}].measures[${k}].field`,
        ...refusal,
      });
    });

    // ── measure-derived-unit-mixed-refused ──
    const byName = new Map(measures.flatMap((m) => (strName(m.name) ? [[strName(m.name)!, m] as const] : [])));
    const adds = (m: AnyRec): boolean => isRec(m.derived) && (m.derived.op === 'sum' || m.derived.op === 'difference');
    const operandNames = (m: AnyRec): string[] =>
      isRec(m.derived) && Array.isArray(m.derived.of) ? m.derived.of.flatMap((n) => strName(n) ?? []) : [];
    const memo = new Map<string, ResolvedUnit | undefined>();
    const resolving = new Set<string>();
    const operandsOf = (m: AnyRec): Array<{ name: string; resolved: ResolvedUnit }> =>
      operandNames(m).flatMap((name) => {
        const operand = byName.get(name);
        const resolved = operand ? resolvedOf(name, operand) : undefined;
        return resolved ? [{ name, resolved }] : [];
      });
    const resolvedOf = (name: string, m: AnyRec): ResolvedUnit | undefined => {
      if (memo.has(name)) return memo.get(name);
      if (resolving.has(name)) return undefined;
      resolving.add(name);
      let r: ResolvedUnit | undefined;
      if (m.derived !== undefined) {
        if (adds(m)) {
          const units = operandsOf(m).map((o) => o.resolved);
          const records = new Set(units.flatMap((u) => (u.kind === 'record' ? [u.unitField] : [])));
          if (units.length > 0 && records.size === 0) r = { kind: 'none' };
          else if (records.size === 1 && units.every((u) => u.kind === 'record')) r = { kind: 'record', unitField: [...records][0]! };
        }
      } else {
        const raw = rawField(m);
        if (raw) {
          r = raw.modes.unitField !== undefined
            ? { kind: 'record', unitField: `${raw.prefix}${raw.modes.unitField}` }
            : { kind: 'none' };
        }
      }
      resolving.delete(name);
      memo.set(name, r);
      return r;
    };
    const differ = (a: ResolvedUnit, b: ResolvedUnit): boolean =>
      (a.kind === 'record' || b.kind === 'record')
      && !(a.kind === 'record' && b.kind === 'record' && a.unitField === b.unitField);

    measures.forEach((m, k) => {
      if (!adds(m)) return;
      const operands = operandsOf(m);
      const pair = operands.flatMap((a, i) => operands.slice(i + 1).map((b) => [a, b] as const))
        .find(([a, b]) => differ(a.resolved, b.resolved));
      if (!pair) return;
      const [first, other] = pair;
      const op = (m.derived as AnyRec).op as string;
      findings.push({
        severity: 'error',
        rule: MEASURE_DERIVED_UNIT_MIXED_REFUSED,
        where: `dataset "${dsName}" › measure "${strName(m.name) ?? `#${k}`}"`,
        path: `datasets[${di}].measures[${k}].derived`,
        message:
          `is a ${op} of measure "${first.name}", ${unitWords(first.resolved)}, and measure "${other.name}", `
          + `${unitWords(other.resolved)}, which is a number in no unit (400 DATASET_INVALID)`,
        hint: 'Derive it from measures over the same unit field, or drop the other operand.',
      });
    });
  });
  return findings;
}
