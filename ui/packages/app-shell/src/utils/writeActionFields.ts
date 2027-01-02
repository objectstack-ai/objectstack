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
import { FILE_REFERENCE_TYPES, normalizeUrlFieldValue } from '@objectstack/spec/browser-safe';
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

const isSame = (a: unknown, b: unknown) => Object.keys(changedFields({ value: a }, { value: b })).length === 0;

interface UntouchedParam {
  name: string;
  /** The field the dialog filled it from, and what that field held then. */
  field: string;
  held: unknown;
  carryOver?: boolean;
  /** A stored value as the dialog hands it over: a file as its id, a url with its scheme. */
  handedOver: (stored: unknown) => unknown;
}

/**
 * The params the dialog filled from the row that still hold that row's value:
 * nobody entered them. A value the action itself fixes in `bodyExtra` is meant,
 * so it does not count.
 */
function untouchedParams(
  { action, values, row, objectFields }: Pick<ActionFieldsWriteArgs, 'action' | 'values' | 'row' | 'objectFields'>,
): UntouchedParam[] {
  const params = action.actionParams as Array<{ name?: string; type?: string; defaultFromRow?: boolean; carryOver?: boolean }> | undefined;
  if (!row || !Array.isArray(params)) return [];
  const stored = toPredicateRecord(row, objectFields);
  return params.flatMap((param) => {
    const field = columnIdentity(param);
    const name = param.name || field;
    if (!param.defaultFromRow || !name || !field) return [];
    if (!(name in values) || !(field in row) || name in (action.bodyExtra ?? {})) return [];
    const definition = (Array.isArray(objectFields)
      ? objectFields.find((each) => each?.name === field)
      : (objectFields as Record<string, unknown> | null | undefined)?.[field]) as { type?: string } | undefined;
    const type = param.type ?? definition?.type;
    const idOf = (value: unknown) => fileIdOf(value) ?? value;
    const handedOver = (value: unknown) => {
      if (type === 'url') return typeof value === 'string' ? normalizeUrlFieldValue(value) : value;
      if (type && !FILE_REFERENCE_TYPES.has(type)) return value;
      return Array.isArray(value) ? value.map(idOf) : idOf(value);
    };
    const held = stored[field];
    if (!isSame(values[name], held) && !isSame(values[name], handedOver(held))) return [];
    return [{ name, field, held, carryOver: param.carryOver, handedOver }];
  });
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
  // A param that copies another field is a new value for the field it writes.
  const untouched = new Set(untouchedParams(args).filter(({ name, field }) => name === field).map(({ name }) => name));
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

export interface CurrentActionValuesArgs extends Pick<ActionFieldsWriteArgs, 'objectName' | 'values' | 'action' | 'row' | 'objectFields'> {
  dataSource: { findOne: (objectName: string, recordId: string) => Promise<unknown> };
  recordId: unknown;
}

/**
 * For an action that calls an endpoint of its own: the values to send in place
 * of those the dialog was filled with and nobody entered (objectstack#46838,
 * ruling 8296524382). The endpoint takes every param and no version, so the
 * record is read once more when the person confirms, and a field somebody else
 * changed since the page was read keeps their value. What was entered is sent as
 * it was entered.
 *
 * Only a param that changed is answered, so the request is otherwise the one it
 * was. A `carryOver` param is sent as the dialog showed it: that is its contract.
 * Nothing is read where there is nothing to replace.
 */
export async function currentActionValues(args: CurrentActionValuesArgs): Promise<RecordValues> {
  const untouched = untouchedParams(args).filter((param) => !param.carryOver);
  if (untouched.length === 0 || args.recordId == null) return {};
  const record = await args.dataSource.findOne(args.objectName, String(args.recordId)) as RecordValues | null;
  const now = toPredicateRecord(record ?? {}, args.objectFields);
  return Object.fromEntries(untouched
    .filter(({ field, held }) => field in now && !isSame(now[field], held))
    .map(({ name, field, handedOver }) => [name, handedOver(now[field])]));
}
