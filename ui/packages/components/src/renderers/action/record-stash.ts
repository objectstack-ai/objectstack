/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record in scope an action block hands the runner under
 * `params._rowRecord`, and the named readers it is handed for.
 *
 * Shared by `action:button`, `action:icon`, `action:menu` and `action:group`
 * (objectstack#42599 lifted it out of `action:button`, objectstack#42567), so
 * the four blocks attach the stash by one rule.
 */

import type { UIActionSchema } from '@object-ui/types';
import { useRecordContext } from '@object-ui/react';

/** A record value: a plain object, never `null` or an array. */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value != null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * The record in scope for a block: the row the host binds through `data` (a
 * table's row, `DetailView`'s header, an `action:bar` member), else the record
 * page's own record. An authored record page renders the node through
 * `SchemaRenderer` with no `data`; its record is the `RecordContext` one, the
 * record `${record.*}` in `properties` reads.
 */
export function useRecordInScope(data: unknown): Record<string, unknown> | undefined {
  const recordContext = useRecordContext();
  return asRecord(data) ?? asRecord(recordContext?.data);
}

/**
 * Whether the action's input list declares a param seeded from the record
 * (`defaultFromRow`), read the way the seeder reads it (a truthy flag on an
 * entry of the `ActionParam[]` list).
 */
export function declaresRowDefault(params: unknown): boolean {
  return Array.isArray(params) && params.some((param) => Boolean(asRecord(param)?.defaultFromRow));
}

/**
 * Which named readers a block hands the stash to. `rowDefault` is every
 * block's; `undoBaseline` is `action:button`'s alone, the block ruling B
 * names.
 */
export interface RecordStashReaders {
  /** Leg 1: the Undo baseline of an `undoable` update of the record in scope. */
  undoBaseline: boolean;
}

/**
 * The static values a block hands the runner, with the record in scope
 * attached under `params._rowRecord` for one of two named readers, and for no
 * other action.
 *
 * 1. The Undo baseline of an `undoable` update of that record (objectui#11168,
 *    ruling B on objectui#11754, record 6030342264). `action:button` only
 *    (`readers.undoBaseline`).
 * 2. The param prompt of an action that declares a `defaultFromRow` param
 *    (objectstack#42567, and objectstack#42599 for `action:icon`,
 *    `action:menu` and `action:group`). The console's prompt seeds such a
 *    param from `params._rowRecord` and from nothing else, so the stash is
 *    what makes the block open that prompt prefilled, as the record page's
 *    declared-actions bar, `page:header` and the grid's rows already do.
 *    Ruling B keeps the stash to named readers because the stash has other
 *    readers (below); this leg keeps that: an action that declares no
 *    `defaultFromRow` param attaches exactly what leg 1 attaches (nothing, on
 *    a block without leg 1), and the record-identity guard below applies to
 *    both legs, so no stash names a record the dispatch does not act on.
 *
 * The runner's `operation: 'update'` path offers Undo only when the invoking
 * surface hands it the record the update writes, under `params._rowRecord`: it
 * reads the prior value of every written field off that record
 * (`captureUpdateUndoData`). The record page's declared-actions bar, the
 * related-record bridge, `page:header` and the grid's rows already hand it one.
 * This is the same spelling those hosts use; the dispatch strips the stash
 * before it POSTs.
 *
 * Attached only when all of these hold, and otherwise `values` is returned
 * as it came, the same object (`undefined` stays `undefined`):
 *
 * - the action declares `undoable` and `operation: 'update'` on a block that
 *   names leg 1, the path the ruling names, or it declares a `defaultFromRow`
 *   param (leg 2). On an `api` action the console's handler reads the stash
 *   for more than Undo (it fills `{field}` tokens in the URL and seeds
 *   `recordIdParam`), and neither leg widens that path to an action that
 *   names neither reader.
 * - a record is in scope.
 * - the action acts on THAT record. The id the dispatch resolves (an explicit
 *   `recordId` value, else the record's `recordIdField`, `id` by default) must
 *   be the record's own `id`, because the runner keys the Undo by
 *   `recordId ?? record.id`. A block in a record's scope that writes another
 *   record would otherwise get the scoped record's values as its Undo, and an
 *   Undo that restores the wrong values is worse than none. The same holds for
 *   a prompt: a param seeded from a record the action does not act on is a
 *   wrong default, so that block keeps opening its prompt unseeded.
 */
export function withRecordStash(
  schema: Pick<UIActionSchema, 'undoable' | 'operation' | 'recordIdField' | 'params'>,
  values: Record<string, unknown> | undefined,
  record: Record<string, unknown> | undefined,
  readers: RecordStashReaders,
): Record<string, unknown> | undefined {
  const undoBaseline = readers.undoBaseline && Boolean(schema.undoable) && schema.operation === 'update';
  if ((!undoBaseline && !declaresRowDefault(schema.params)) || !record) return values;
  const writtenId = values?.recordId ?? record[schema.recordIdField || 'id'];
  if (writtenId == null || record.id == null || String(writtenId) !== String(record.id)) return values;
  return { ...values, _rowRecord: record };
}
