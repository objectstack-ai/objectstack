/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { ActionDef, ActionResult } from '@object-ui/core';
import { captureUpdateUndoData, captureUpdateUndoVersions, columnIdentity, toPredicateRecord } from '@object-ui/core';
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
   * Somebody else changed a field the action sets, and nothing was written: the
   * message that says so, for a dialog that is still open or for none.
   */
  refusal?: 'form.conflictMessage' | 'detail.concurrentUpdateTitle';
  /** The Undo of an `undoable` action that wrote. */
  undo?: ActionResult['undo'];
  /** The written fields the record did not carry, for which there is no Undo. */
  undoMissing?: string[];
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
    // The field the param was filled from, and the one it writes if it has no
    // other name of its own.
    const name = columnIdentity(param);
    if (!param.defaultFromRow || !name || (param.name && param.name !== name)) continue;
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
 * The Undo of what was written: the prior values of the written fields.
 *
 * ⛔ A field the record does not CARRY is never captured as `null`
 * (objectui#10404, objectui#11082). A list row is projected by `$select`, and
 * the server deletes every field the reader may not read, so a written field can
 * be absent while the server holds a real value; recording `null` made Undo
 * overwrite it. A `null` the record carries is a real empty value and is captured
 * as one. When any written field is not carried there is no Undo at all.
 *
 * ⛔ A relation is captured as its stored id, never as the record `$expand` put
 * in its place (objectui#11122); the field definitions say which ones are.
 *
 * Both rules are `@object-ui/core`'s `captureUpdateUndoData`, the one capture
 * rule the runner also calls.
 */
function undoOf(
  { action, objectName, recordId, objectFields }: ActionFieldsWriteArgs,
  sent: RecordValues,
  before: RecordValues | undefined,
  updated: unknown,
): ActionFieldsWrite {
  if (!action.undoable || !before) return {};
  const written = Object.keys(sent);
  const undoData = captureUpdateUndoData(written, before, objectFields);
  if (!undoData) {
    return { undoMissing: written.filter((k) => captureUpdateUndoData([k], before, objectFields) === undefined) };
  }
  return {
    undo: {
      id: `undo-${objectName}-${recordId}-${Date.now()}`,
      type: 'update',
      objectName,
      recordId: String(recordId),
      timestamp: Date.now(),
      // objectui#11080: the object, never an English verb. The Undo / Redo toast
      // supplies the verb from a pack key (see the runner's twin).
      description: action.label || objectName,
      undoData,
      redoData: { ...sent },
      ...captureUpdateUndoVersions(before, updated),
    },
  };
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
  const { dataSource, objectName, recordId, values, action, seen } = args;
  const untouched = untouchedParams(args);
  const sent = Object.fromEntries(Object.entries(values).filter(([name]) => !untouched.has(name)));
  const before = seen ? knownNow.get(seen) ?? seen : undefined;
  if (Object.keys(sent).length === 0) return {};
  if (!seen || !before?.updated_at) {
    return undoOf(args, sent, before, await dataSource.update(objectName, recordId, sent));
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
    const asked = Array.isArray(action.actionParams) && action.actionParams.length > 0;
    return { refusal: asked ? 'form.conflictMessage' : 'detail.concurrentUpdateTitle' };
  }
  // They had made the same change, so this action wrote nothing to undo.
  if (!answer) return {};
  knownNow.set(seen, { ...before, ...sent, ...(answer.updated as RecordValues | null | undefined) });
  return undoOf(args, sent, before, answer.updated);
}
