/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The MEASURE half of a chart / table / cross-tab drill (ADR-0021 D2,
 * objectstack-ai/objectstack#30615) — the sibling of `./metricDrill`, which
 * does the same for a KPI tile.
 *
 * A dataset number is computed under the dataset's own `filter`, the measure's
 * own `filter` and the widget filter at once. Only the last is the widget's;
 * the server states the other two per measure as the answer's `drillScopes`
 * (`{}` = nothing beyond the bucket and the widget filter). A measure with no
 * entry (a derived measure, or a scope that names a relationship path) has no
 * record list that matches its number and offers no drill, and so does every
 * measure of an answer that carries no `drillScopes` at all.
 *
 * A drill therefore stands for a MEASURE, not only for a bucket: a chart mark
 * for its series' measure, a cross-tab cell for its column's, a table row for
 * every measure it holds, which is one list only when they all agree on one
 * scope ({@link sharedMeasureDrillScope}).
 *
 * ⛔ Every "cannot tell" answers `undefined`, never a looser scope.
 */

import { composeDrillFilter, DATASET_DRILL_MAX_HOPS, FilterOperatorError } from '@object-ui/core';
import { readMeasureDrillScope } from './metricDrill';

/** Key-order-free spelling of a JSON condition, so two equal scopes compare equal. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
}

/**
 * The one scope every measure in `measures` shares on `answer`, or `undefined`
 * when any of them has no entry, or two of them select different records (a
 * row holding a plain count beside a filtered count stands for two lists).
 */
export function sharedMeasureDrillScope(
  answer: { drillScopes?: unknown } | null | undefined,
  measures: readonly string[],
): Record<string, unknown> | undefined {
  if (measures.length === 0) return undefined;
  const first = readMeasureDrillScope(answer, measures[0]);
  if (!first) return undefined;
  const key = canonical(first);
  for (const m of measures.slice(1)) {
    const scope = readMeasureDrillScope(answer, m);
    if (!scope || canonical(scope) !== key) return undefined;
  }
  return first;
}

/**
 * A scope is one measure's list filter (`{}` = no leg beyond the bucket and
 * the widget filter).
 *
 * The widget filter a drill composes with the clicked bucket: `runtimeFilter`
 * AND the measure's scope. A `{}` scope hands `runtimeFilter` back UNTOUCHED,
 * so a drill on an unfiltered measure is byte-identical to the bucket-and-
 * widget-filter drill it always was. Throws the sink's `FilterOperatorError`
 * on a refused filter, which `openDrill` already reports.
 */
export function scopeDrillFilter(runtimeFilter: unknown, scope: Record<string, unknown>): unknown {
  if (Object.keys(scope).length === 0) return runtimeFilter;
  return composeDrillFilter(runtimeFilter, scope);
}

// ---------------------------------------------------------------------------
// A relationship path in the widget filter
// ---------------------------------------------------------------------------

/** Why a relationship path in the widget filter cannot reach a drill list. */
export type WidgetFilterPathUnavailableReason =
  /** The path traverses more than `DATASET_DRILL_MAX_HOPS` relationships, or has an empty segment. */
  | 'hop-limit'
  /** The path sits under `$not`: negating it would admit rows with no related record. */
  | 'negated'
  /** A `$field` comparand under the path, or a dotted `$field` reference: no nested condition says it. */
  | 'field-reference'
  /** The path sits where this layer reads no condition (an operator it does not know). */
  | 'unrecognized';

/** The widget filter a drill composes, once its relationship paths are written nested. */
export type WidgetFilterDrill =
  | { status: 'resolved'; filter: unknown }
  | { status: 'unavailable'; reason: WidgetFilterPathUnavailableReason; field: string };

/** Carries an `unavailable` answer out of the recursive walk. */
class WidgetFilterPathStop {
  constructor(readonly reason: WidgetFilterPathUnavailableReason, readonly field: string) {}
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);

/** A field key that is a `relationship.field` path (a `$` key is an operator, never a path). */
const isPathKey = (key: string): boolean => !key.startsWith('$') && key.includes('.');

/**
 * The first relationship path `node` names, or `undefined`: a dotted field key
 * or a dotted `$field` reference, at any depth. A string comparand is data and
 * is never read as a path.
 */
function firstPathIn(node: unknown): string | undefined {
  if (Array.isArray(node)) {
    for (const member of node) {
      const found = firstPathIn(member);
      if (found) return found;
    }
    return undefined;
  }
  if (!isPlainObject(node)) return undefined;
  for (const [key, value] of Object.entries(node)) {
    if (key === '$field') {
      if (typeof value === 'string' && value.includes('.')) return value;
      continue;
    }
    if (isPathKey(key)) return key;
    const found = firstPathIn(value);
    if (found) return found;
  }
  return undefined;
}

/** Does `node` hold a `$field` comparand anywhere? */
function holdsFieldReference(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(holdsFieldReference);
  if (!isPlainObject(node)) return false;
  return Object.entries(node).some(([key, value]) => key === '$field' || holdsFieldReference(value));
}

/** One `relationship.field` leaf written as the nested-relation condition, one level per hop. */
function nestPathLeaf(path: string, condition: unknown): Record<string, unknown> {
  const segments = path.split('.');
  if (segments.some((s) => s === '') || segments.length - 1 > DATASET_DRILL_MAX_HOPS) {
    throw new WidgetFilterPathStop('hop-limit', path);
  }
  if (holdsFieldReference(condition)) throw new WidgetFilterPathStop('field-reference', path);
  // A leaf compares a value: an operator map or a scalar. Field keys under a
  // path are a shape no nested condition is known to say.
  if (isPlainObject(condition) && Object.keys(condition).some((k) => !k.startsWith('$'))) {
    throw new WidgetFilterPathStop('unrecognized', path);
  }
  return segments.reduceRight<Record<string, unknown>>(
    (inner, segment, i) => ({ [segment]: i === segments.length - 1 ? condition : inner }),
    {},
  );
}

/** A condition object with every relationship path written nested; throws {@link WidgetFilterPathStop}. */
function nestCondition(condition: Record<string, unknown>): Record<string, unknown> {
  const parts: Record<string, unknown>[] = [];
  for (const [key, value] of Object.entries(condition)) {
    if ((key === '$and' || key === '$or') && Array.isArray(value)) {
      parts.push({ [key]: value.map((member) => (isPlainObject(member) ? nestCondition(member) : member)) });
      continue;
    }
    const path = firstPathIn(value);
    if (key.startsWith('$')) {
      if (path) throw new WidgetFilterPathStop(key === '$not' ? 'negated' : 'unrecognized', path);
      parts.push({ [key]: value });
    } else if (isPathKey(key)) {
      parts.push(nestPathLeaf(key, value));
    } else if (path) {
      throw new WidgetFilterPathStop(holdsFieldReference(value) ? 'field-reference' : 'unrecognized', path);
    } else {
      parts.push({ [key]: value });
    }
  }
  // Two parts on one key (`parent` beside `parent.status`, or two paths through
  // one relationship) stay two conditions, ANDed: neither overwrites the other.
  const keys = parts.flatMap((part) => Object.keys(part));
  return new Set(keys).size === keys.length ? Object.assign({}, ...parts) : { $and: parts };
}

/**
 * The widget filter in the form a drill list serves: every
 * `relationship.field` key written as the nested-relation condition
 * (`{ 'parent.order.status': { $ne: 'cancelled' } }` →
 * `{ parent: { order: { status: { $ne: 'cancelled' } } } }`), the form a
 * relationship-path dimension drills as (`resolveDatasetDrillFilter` in
 * `@object-ui/core`).
 *
 * The dataset query serves a dotted key through the dataset's `include`, and
 * the record list refuses it (`INVALID_FIELD` / 400). The nested form is the
 * one both serve with the same rows: the server reads a dotted leaf as "the
 * row's relationship points at a record the viewer can read, whose field
 * satisfies the comparison", so no related record never matches, whatever the
 * operator (`cross-object-where.ts` and the native-SQL strategy's parent-key
 * conjunct in `@objectstack/service-analytics`), which is what the nested
 * condition says. Every hop is a to-one relationship, because an `include`
 * path holds only those (ADR-0071 Decision), so nothing is read here.
 *
 * A path the nested form cannot say exactly answers `unavailable` and the
 * drill opens no list: one past ADR-0071's hop limit; one under `$not`, whose
 * negation admits rows with no related record; one compared with a `$field`
 * reference, which inside the related read would name the related record's
 * column; and one where no condition is read.
 *
 * A filter that names no path is handed back as it came, so a drill without
 * one is byte-identical to what it always was. A filter that is not the
 * object form (the rule-array arm) is lowered first by the drill's own
 * composition; one that cannot be lowered is handed back as it came, for the
 * composition that follows to refuse as it always did.
 */
export function nestWidgetFilterPaths(runtimeFilter: unknown): WidgetFilterDrill {
  let condition: Record<string, unknown> | undefined;
  if (isPlainObject(runtimeFilter)) {
    condition = runtimeFilter;
  } else if (Array.isArray(runtimeFilter) && runtimeFilter.length > 0) {
    try {
      const lowered: unknown = composeDrillFilter(runtimeFilter, undefined);
      condition = isPlainObject(lowered) ? lowered : undefined;
    } catch (error) {
      if (!(error instanceof FilterOperatorError)) throw error;
    }
  }
  if (!condition || firstPathIn(condition) === undefined) return { status: 'resolved', filter: runtimeFilter };
  try {
    return { status: 'resolved', filter: nestCondition(condition) };
  } catch (error) {
    if (error instanceof WidgetFilterPathStop) return { status: 'unavailable', reason: error.reason, field: error.field };
    throw error;
  }
}
