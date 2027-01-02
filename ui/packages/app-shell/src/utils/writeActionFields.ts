/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { ActionDef } from '@object-ui/core';
import { toPredicateRecord } from '@object-ui/core';
import { fileIdOf } from '@object-ui/fields';
import { changedFields } from '@object-ui/plugin-form/core';
import { preloadDetailEntry } from '../views/lazyDetailSurfaces.js';

type RecordValues = Record<string, unknown>;

export interface ActionFieldsWriteArgs {
  dataSource: { update: (objectName: string, recordId: string, data: RecordValues, options?: { ifMatch?: string }) => Promise<unknown> };
  objectName: string;
  recordId: string;
  /** The values the action writes: the collected params, with `bodyExtra` over them. */
  values: RecordValues;
  action: ActionDef;
  /** The row the param dialog was filled from (`params._rowRecord`). */
  row?: RecordValues;
  /** The record as the person saw it, or none where the action ran without one. */
  seen?: RecordValues | null;
  /** The written object's field definitions: they say which fields are relations or files. */
  objectFields?: Parameters<typeof toPredicateRecord>[1];
}

export interface ActionFieldsWrite {
  /**
   * `written`: `sent` is stored. `unchanged`: nothing was left to write.
   * `overtaken`: somebody else changed a field the action sets, and nothing was
   * written.
   */
  outcome: 'written' | 'unchanged' | 'overtaken';
  sent: RecordValues;
  /** The record `sent` replaced, the one an Undo goes back to. */
  before?: RecordValues;
  /** What the write answered. */
  updated?: unknown;
}

/**
 * The params the dialog filled from the row that still hold that row's value:
 * nobody entered them. A param that copies another field (`name` beside a
 * different `field`) is a new value for the field it writes, and a value the
 * action itself fixes in `bodyExtra` is meant, so neither counts.
 */
function untouchedParams({ action, values, row, objectFields }: ActionFieldsWriteArgs): Set<string> {
  const untouched = new Set<string>();
  const params = action.actionParams as Array<{ name?: string; field?: string; type?: string; defaultFromRow?: boolean }> | undefined;
  if (!row || !Array.isArray(params)) return untouched;
  const stored = toPredicateRecord(row, objectFields);
  for (const param of params) {
    const name = param.name ?? param.field;
    if (!param.defaultFromRow || !name || (param.field ?? name) !== name) continue;
    if (!(name in values) || !(name in row) || name in (action.bodyExtra ?? {})) continue;
    const held = stored[name];
    // The dialog hands a file over as its id.
    const filled = Array.isArray(held) ? held.map((item) => fileIdOf(item) ?? item) : fileIdOf(held) ?? held;
    const now = { [name]: values[name] };
    if ([held, filled].some((value) => !(name in changedFields(now, { [name]: value })))) untouched.add(name);
  }
  return untouched;
}

/**
 * A record as it is now known, by the one the person saw: what this session
 * wrote to it, or what a refusal reported, since.
 */
const knownNow = new WeakMap<object, RecordValues>();

/**
 * Write what an action sets on a record through the data source, and never an
 * old value nobody entered (objectstack#46838).
 *
 * A param dialog opens filled with the row the list read, and answers every
 * param, touched or not. Writing them all put a colleague's newer value back to
 * the one the list still showed. A param left as it was filled is not sent, so
 * the stored value stays, whoever wrote it.
 *
 * What is sent carries the version that was seen and goes through
 * `updateAsSeen`, the rule of a drag: a change of any other field does not
 * refuse the action, and where somebody else changed a field it sets, nothing is
 * written and the caller says so. Run again from the same dialog, the person's
 * value wins: by then they have been told.
 */
export async function writeActionFields(args: ActionFieldsWriteArgs): Promise<ActionFieldsWrite> {
  const { dataSource, objectName, recordId, values, seen } = args;
  const untouched = untouchedParams(args);
  const sent = Object.fromEntries(Object.entries(values).filter(([name]) => !untouched.has(name)));
  const before = seen ? knownNow.get(seen) ?? seen : undefined;
  if (Object.keys(sent).length === 0) return { outcome: 'unchanged', sent, before };
  if (!seen || !before?.updated_at) {
    return { outcome: 'written', sent, before, updated: await dataSource.update(objectName, recordId, sent) };
  }

  const { updateAsSeen, isConcurrentUpdateError } = await preloadDetailEntry();
  let answer: { updated: unknown } | undefined;
  try {
    await updateAsSeen({
      dataSource: {
        update: async (...write: Parameters<ActionFieldsWriteArgs['dataSource']['update']>) => {
          answer = { updated: await dataSource.update(...write) };
          return answer.updated;
        },
      } as Parameters<typeof updateAsSeen>[0]['dataSource'],
      objectName, recordId, patch: sent, seen: before,
    });
  } catch (error) {
    if (!isConcurrentUpdateError(error)) throw error;
    if (error.currentRecord && error.currentVersion) {
      knownNow.set(seen, { ...error.currentRecord, updated_at: error.currentVersion });
    }
    return { outcome: 'overtaken', sent, before };
  }
  // They had made the same change, so this action wrote nothing to undo.
  if (!answer) return { outcome: 'unchanged', sent, before };
  knownNow.set(seen, { ...before, ...sent, ...(answer.updated as RecordValues | null | undefined) });
  return { outcome: 'written', sent, before, updated: answer.updated };
}
