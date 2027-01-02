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
 * [#47902] The judgement and its reads are `referenceValuesNotRecords` and
 * `readReferenceValues` (`@objectstack/core`), which the object tools
 * (`@objectstack/mcp`) share. Here is what a dataset adds: what a filter key
 * names, and the two belts of the read.
 *
 * ⛔ A note never says that a record exists which the caller cannot read. The
 * records are read AS THE CALLER, through the two belts a record's label is read
 * through (the target object's read scope, and the request's context), and the
 * note says one thing of every value with no record in that read: an id hidden
 * from the caller, the name of a hidden record and a made-up value read alike.
 */

import type { AggregationFunction } from '@objectstack/spec/data';
import { isVirtualSearchField, referenceTargetOf } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { readReferenceValues, referenceValuesNotRecords, type ReferenceValueReading } from '@objectstack/core';
import {
  fieldOfFilterKey,
  pickDisplayField,
  type DimensionLabelDeps,
  type FieldMetaLite,
  type FilterKeyColumns,
  type LabelScopeResolver,
  type NotAnOptionRequest,
} from './dimension-labels.js';
import type { MayTellOfField } from './field-read-admission.js';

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

/**
 * Add to `request` an entry for each reference field its filter compares with
 * a value that is the id of no record the caller can read
 * (`referenceValuesNotRecords`). A field is judged only where `mayTell` lets
 * this caller be told of it. A read that fails is logged and its fields go
 * without a note: the answer stands, and no verdict is made up for it.
 */
export async function answerReferenceValues(
  request: NotAnOptionRequest,
  columns: FilterKeyColumns,
  deps: DimensionLabelDeps,
  resolveScope: LabelScopeResolver | undefined,
  context: ExecutionContext | undefined,
  mayTell: MayTellOfField,
  logger?: Logger,
): Promise<void> {
  const readTarget = deps.readReferenceValues;
  if (!readTarget) return;
  const { baseObject, columnObjectOfField } = columns;
  const fault = (what: string, e: unknown) =>
    logger?.warn?.(`[Analytics] ${what}, so the answer does not say whether they are records: ${String((e as Error)?.message ?? e)}`);
  try {
    const fieldOfKey = fieldOfFilterKey(columns, deps);
    const entries = await referenceValuesNotRecords([request.filter], {
      targetOf: (key) => {
        const field = fieldOfKey(key);
        const meta = deps.getObjectFields(columnObjectOfField(field))?.[field.slice(field.lastIndexOf('.') + 1)];
        return meta && referenceTargetOf(meta);
      },
      mayTell: (key) => mayTell(fieldOfKey(key)),
      read: async (target, values) => readTarget(target, values, (await resolveScope?.(target)) ?? undefined, context),
      readFailed: (target, e) => fault(`the records of "${target}" that a filter on "${baseObject}" names could not be read`, e),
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
    aggregations: Array<{ field: string; method: AggregationFunction; alias: string; filter?: Record<string, unknown> }>;
    filter: Record<string, unknown>;
    context?: ExecutionContext;
  }): Promise<Record<string, unknown>[]>;
  logger?: Logger;
}

/**
 * `readReferenceValues` over the engine's own aggregate, as the caller. No
 * record is looked for by name on an object titled by a `formula`, which no
 * read can filter by, nor on one whose `enable` block serves no `list`
 * (`byName: false`).
 */
export function createReferenceValueReader(host: ReferenceValueReaderHost): ReferenceValueReader {
  return async (target, values, scope, context, byName = true) => {
    host.assertScopeRunnable(scope, target, context);
    const object = host.objectOf(target);
    const fields = object?.fields;
    const title = pickDisplayField(fields, object?.nameField);
    return readReferenceValues(values, {
      rowsBy: (groupBy, condition, mark) => host.aggregate(target, {
        groupBy,
        aggregations: [
          { field: 'id', method: 'count', alias: '_c' },
          ...(mark ? [{ field: 'id', method: 'count' as const, alias: '_m', filter: mark }] : []),
        ],
        // `$and`, never a key merge, so the scope cannot be displaced.
        filter: scope ? { $and: [condition, scope] } : condition,
        context,
      }),
      idType: fields?.id?.type,
      nameField: byName && title && !isVirtualSearchField(fields?.[title]) ? title : undefined,
      isRefusal,
      nameReadFailed: (e) => host.logger?.warn?.(
        `[Analytics] the records of "${target}" could not be read by name, so no id is offered for one: ${String((e as Error)?.message ?? e)}`,
      ),
    });
  };
}
