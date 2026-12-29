/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record an action was pressed on, as the page a `type: 'modal'` action
 * opens is told it (objectstack#45410).
 *
 * The surface that is pressed says which record it draws. Nothing is inferred
 * from the runner's `record`: that bag is shared by every block of a page, and a
 * block bound to a record of its own writes it.
 *
 * An id is never handed over without the object it belongs to: the pair is
 * complete, or there is no record.
 */

import type { ActionContext, ActionRecord } from '@object-ui/types';
import type { ActionDef } from './ActionRunner.js';

/** The pair, or `null` when either half is missing. */
export function actionRecordPair(objectName: unknown, recordId: unknown): ActionRecord | null {
  if (typeof objectName !== 'string' || objectName.trim() === '') return null;
  if (typeof recordId !== 'string' && typeof recordId !== 'number') return null;
  const id = String(recordId);
  return id === '' ? null : { objectName: objectName.trim(), recordId: id };
}

/** The record the pressed surface stated for this dispatch, or `null`: it stated none, or that it draws none. */
export function actionRecordOf(context: ActionContext | undefined): ActionRecord | null {
  const stated = context?.actionRecord;
  return stated ? actionRecordPair(stated.objectName, stated.recordId) : null;
}

/** Whether the action, or one chained after it, opens a page. */
function opensPage(action: ActionDef): boolean {
  if ((action.type || action.actionType) === 'modal') return true;
  return [action.chain, action.onFailure].flat().some((next) => next != null && opensPage(next));
}

/**
 * `callContext` for a dispatch pressed on `record`, `null` for none.
 *
 * An action that opens no page keeps the `callContext` it came with, so those
 * dispatches stay exactly as they were. So does one that already states a record.
 */
export function withActionRecord(
  action: ActionDef,
  record: ActionRecord | null,
  callContext?: Partial<ActionContext>,
): Partial<ActionContext> | undefined {
  if (!opensPage(action) || (callContext && 'actionRecord' in callContext)) return callContext;
  return { ...callContext, actionRecord: record };
}

/**
 * {@link withActionRecord} for a surface that draws `record` itself: a list's
 * row, a block bound to a record of its own. One it cannot name is stated as
 * none, never left to the record drawn around it.
 */
export function statedActionRecord(
  action: ActionDef,
  objectName: unknown,
  record: unknown,
): Partial<ActionContext> | undefined {
  const row = record as { id?: unknown; _id?: unknown } | null | undefined;
  return withActionRecord(action, actionRecordPair(objectName, row?.id ?? row?._id));
}
