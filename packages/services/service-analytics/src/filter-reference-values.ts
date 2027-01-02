// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47764] The values a dataset filter compares a reference field (`lookup`,
 * `master_detail`, `user`, `tree`) with that are the id of no record the caller
 * can read, such as the record's NAME. A filter compares the id, so a name
 * answers 0 (or, negated, every row), and the grouped answer beside it shows
 * that name as the value of the dimension.
 *
 * The notes go in the slot the choice fields' notes go in
 * ({@link NotAnOptionRequest}). The query has run on the filter as sent: this
 * neither rewrites it nor refuses it.
 *
 * ⛔ A note never says that a record exists which the caller cannot read. The
 * records are read AS THE CALLER, through the two belts a record's label is read
 * through (the target object's read scope, and the request's context), and the
 * note says one thing of every value with no record in that read: an id hidden
 * from the caller, the name of a hidden record and a made-up value read alike.
 */

import type { AggregationFunction } from '@objectstack/spec/data';
import {
  isVirtualSearchField,
  NUMERIC_STRING_PATTERN,
  NUMERIC_VALUE_TYPES,
  referenceTargetOf,
} from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { referenceValuesCompared } from '@objectstack/core';
import { pickDisplayField, type DimensionLabelDeps, type FieldMetaLite, type LabelScopeResolver, type NotAnOptionRequest } from './dimension-labels.js';
import type { MayTellOfField } from './field-read-admission.js';
import { keyedAsGiven } from './strategies/related-record-key.js';

/**
 * How many values are read per target object, at most, in the order the filter
 * names them: one `$in` that stays under every driver's parameter limit. The
 * values past it are not judged.
 */
export const REFERENCE_VALUES_MAX = 500;

/** What a read of one target object, as the caller, says of the values asked about. */
export interface ReferenceValueReading {
  /** The caller may not read the object at all, or this door does not serve it: so none of its records. */
  refused?: true;
  /** The values that are the id of a record the caller can read. */
  ids: ReadonlySet<string>;
  /** The id by each value that is the exact name of ONE record the caller can read. */
  idByName: ReadonlyMap<string, string>;
}

/**
 * Reads `values` against the records of `targetObject`; `scope` and `context`
 * are its two belts. `byName: false` reads no record by its name.
 */
export type ReferenceValueReader = (
  targetObject: string,
  values: readonly string[],
  scope: Record<string, unknown> | undefined,
  context: ExecutionContext | undefined,
  byName?: boolean,
) => Promise<ReferenceValueReading>;

interface Logger { warn?(message: string): void }

const isRefusal = (error: unknown): boolean => (error as { status?: unknown } | null)?.status === 403;

/** Where a filter key's column is declared, by the query's own reading of the key. */
export interface FilterKeyColumns {
  baseObject: string;
  /** The dataset's dimensions: a key that is no field of the base object names one. */
  dimensions: ReadonlyArray<{ name: string; field?: string }> | undefined;
  /** The object a field path's column lives on ({@link LabelDimension.columnObject}). */
  columnObjectOfField: (field: string) => string;
}

/**
 * Add to `request` an entry for each reference field its filter compares with
 * a value that is the id of no record the caller can read. Nothing is read for
 * a filter that compares none, and each target object is read once for all the
 * fields that point at it. A field is judged only where `mayTell` lets this
 * caller be told of it. A read that fails is logged and its fields go without a
 * note: the answer stands, and no verdict is made up for it.
 */
export async function answerReferenceValues(
  request: NotAnOptionRequest,
  { baseObject, dimensions, columnObjectOfField }: FilterKeyColumns,
  deps: DimensionLabelDeps,
  resolveScope: LabelScopeResolver | undefined,
  context: ExecutionContext | undefined,
  mayTell: MayTellOfField,
  logger?: Logger,
): Promise<void> {
  const read = deps.readReferenceValues;
  if (!read) return;
  const fault = (what: string, e: unknown) =>
    logger?.warn?.(`[Analytics] ${what}, so the answer does not say whether they are records: ${String((e as Error)?.message ?? e)}`);
  try {
    const ownFields = deps.getObjectFields(baseObject);
    // A key names a field of the base object or a path first, and a dimension
    // only when it names neither (`dataset-filter-field-binding.ts`).
    const fieldOfKey = (key: string) =>
      (key.includes('.') || ownFields?.[key] ? key : dimensions?.find((d) => d.name === key)?.field ?? key);
    const targetOfKey = (key: string): string | undefined => {
      const field = fieldOfKey(key);
      const meta = deps.getObjectFields(columnObjectOfField(field))?.[field.slice(field.lastIndexOf('.') + 1)];
      return meta && referenceTargetOf(meta);
    };
    const compared = referenceValuesCompared([request.filter], (key) => targetOfKey(key) !== undefined);

    const byTarget = new Map<string, Set<string>>();
    const judged: Array<{ key: string; target: string; values: Array<string | number | boolean> }> = [];
    for (const [key, values] of compared) {
      if (!(await mayTell(fieldOfKey(key)))) continue;
      const target = targetOfKey(key)!;
      const asked = byTarget.get(target) ?? new Set<string>();
      byTarget.set(target, asked);
      judged.push({
        key,
        target,
        values: values.filter((value) => asked.has(String(value)) || (asked.size < REFERENCE_VALUES_MAX && asked.add(String(value)))),
      });
    }

    const readings = new Map<string, ReferenceValueReading>();
    for (const [target, values] of byTarget) {
      try {
        readings.set(target, await read(target, [...values], (await resolveScope?.(target)) ?? undefined, context));
      } catch (e) {
        fault(`the records of "${target}" that a filter on "${baseObject}" names could not be read`, e);
      }
    }

    const entries = judged.flatMap(({ key, target, values }) => {
      const reading = readings.get(target);
      const unknown = reading ? values.filter((value) => !reading.ids.has(String(value))) : [];
      if (!reading || unknown.length === 0) return [];
      return [{
        field: key,
        values: unknown.map((value) => {
          const storedValue = reading.idByName.get(String(value));
          return storedValue === undefined ? { value } : { value, storedValue };
        }),
        ...(reading.refused ? {} : { reference: target }),
      }];
    });
    if (entries.length > 0) request.entries = [...(request.entries ?? []), ...entries];
  } catch (e) {
    fault(`the values a filter on "${baseObject}" compares its reference fields with could not be judged`, e);
  }
}

/** What {@link createReferenceValueReader} reads through: the capabilities a record's label is read through. */
export interface ReferenceValueReaderHost {
  objectOf(name: string): { nameField?: string; fields?: Record<string, FieldMetaLite> } | undefined;
  /** Judges the target's read scope before it is `$and`-ed into a read. Throws for one that cannot run. */
  assertScopeRunnable(scope: Record<string, unknown> | undefined, target: string, context: ExecutionContext | undefined): void;
  aggregate(target: string, input: {
    groupBy: string[];
    aggregations: Array<{ field: string; method: AggregationFunction; alias: string }>;
    filter: Record<string, unknown>;
    context?: ExecutionContext;
  }): Promise<Record<string, unknown>[]>;
  logger?: Logger;
}

/**
 * The reader over the engine's own aggregate, as the caller. One read asks
 * which values are ids. Only when a value is none, the records NAMED by the
 * rest are counted per name, and the id of a name that one record has is read:
 * so a name that many records share costs one row, not one row a record.
 *
 * The name is an offer, never the judgement: a caller who may not read the name
 * field is refused that read by the engine and gets no offer. Nor does anyone
 * on an object titled by a `formula`, which no read can filter by, or on
 * one whose `enable` block serves no `list` (`byName: false`).
 */
export function createReferenceValueReader(host: ReferenceValueReaderHost): ReferenceValueReader {
  return async (target, values, scope, context, byName = true) => {
    host.assertScopeRunnable(scope, target, context);
    const rowsBy = (groupBy: string[], condition: Record<string, unknown>) => host.aggregate(target, {
      groupBy,
      aggregations: [{ field: 'id', method: 'count', alias: '_c' }],
      // `$and`, never a key merge, so the scope cannot be displaced.
      filter: scope ? { $and: [condition, scope] } : condition,
      context,
    });
    const object = host.objectOf(target);
    const fields = object?.fields;

    // A numeric key (an external table's) is no name's, and a database refuses
    // the comparison, so a value that reads as no number is not asked about.
    const numericKey = NUMERIC_VALUE_TYPES.has(String(fields?.id?.type));
    const askable = numericKey ? values.filter((value) => NUMERIC_STRING_PATTERN.test(value.trim())) : values;
    const found = new Map<unknown, true>();
    try {
      for (const row of askable.length > 0 ? await rowsBy(['id'], { id: { $in: [...askable] } }) : []) found.set(row.id, true);
    } catch (e) {
      if (isRefusal(e)) return { refused: true, ids: new Set(), idByName: new Map() };
      throw e;
    }
    const ids = new Set([...keyedAsGiven(values, found).keys()] as string[]);

    const idByName = new Map<string, string>();
    const names = values.filter((value) => !ids.has(value));
    const title = pickDisplayField(fields, object?.nameField);
    if (!byName || names.length === 0 || !title || isVirtualSearchField(fields?.[title])) return { ids, idByName };
    try {
      const once = (await rowsBy([title], { [title]: { $in: names } }))
        .filter((row) => Number(row._c) === 1)
        .map((row) => row[title])
        .filter((name): name is string => typeof name === 'string' && names.includes(name));
      for (const row of once.length > 0 ? await rowsBy(['id', title], { [title]: { $in: once } }) : []) {
        if (row.id != null) idByName.set(String(row[title]), String(row.id));
      }
    } catch (e) {
      if (!isRefusal(e)) {
        host.logger?.warn?.(`[Analytics] the records of "${target}" could not be read by name, so no id is offered for one: ${String((e as Error)?.message ?? e)}`);
      }
    }
    return { ids, idByName };
  };
}
