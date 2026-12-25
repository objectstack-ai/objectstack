/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record an action was pressed on, as the page a `type: 'modal'` action
 * opens is told it (objectstack#45410).
 *
 * An id is never handed over without the object it belongs to: the pair is
 * complete, or there is no record.
 */

import type { ActionContext, ActionRecord } from '@object-ui/types';
import type { ActionDef } from './ActionRunner.js';

/** The pair, or `undefined` when either half is missing. */
function recordPair(objectName: unknown, recordId: unknown): ActionRecord | undefined {
  if (typeof objectName !== 'string' || objectName.trim() === '') return undefined;
  if (typeof recordId !== 'string' && typeof recordId !== 'number') return undefined;
  const id = String(recordId);
  return id === '' ? undefined : { objectName: objectName.trim(), recordId: id };
}

/**
 * The record the action runs from, read off the runner context its handler is
 * given: the one the pressed surface states ({@link statedActionRecord}),
 * else the context's own record.
 *
 * The action's `objectName` is not read: it may name another object than the
 * record's on purpose. While the page's record is being read, `record` can be
 * the one left behind, so the id is the page's own `recordId`.
 */
export function actionRecordOf(context: ActionContext | undefined): ActionRecord | undefined {
  if (!context) return undefined;
  const stated = context.actionRecord;
  if (stated) return recordPair(stated.objectName, stated.recordId);
  const own = context.recordPending === true ? undefined : context.record?.id;
  return recordPair(context.objectName, own ?? context.recordId);
}

/**
 * The `callContext` a surface hands `execute` when the record it draws is not
 * the runner context's own: a list's row, a block bound to a record of its own.
 *
 * `undefined` for every action that opens no page, so those dispatches stay
 * exactly as they were, and when the surface cannot name the record. The
 * context's record is then the answer.
 */
export function statedActionRecord(
  action: Pick<ActionDef, 'type' | 'actionType'>,
  objectName: unknown,
  record: unknown,
): Pick<ActionContext, 'actionRecord'> | undefined {
  if ((action.type ?? action.actionType) !== 'modal') return undefined;
  const actionRecord = recordPair(objectName, (record as { id?: unknown } | null | undefined)?.id);
  return actionRecord ? { actionRecord } : undefined;
}
