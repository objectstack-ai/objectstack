/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { statedActionRecord, type ActionDef, type ActionResult, type ActionRunner } from '@object-ui/core';

/**
 * The def a record block's action is dispatched as (`record:quick_actions`,
 * `record:alert`'s call to action): the record the block is bound to rides
 * under `params._rowRecord`, the shape every record-bound dispatch site
 * already hands the runner — `DeclaredActionsBar`, `page:header`, the grid's
 * row actions and the related-record bridge (objectstack#42493).
 *
 * That stash is the ONE place the console runtime reads a dispatch's record
 * from: a param's `defaultFromRow` default, an `api` target's `{field}`
 * tokens, the `recordIdParam` seed, the generic update's record id and an
 * `undoable` update's baseline. These blocks used to run `executeAction(name)`
 * with no stash, so a `defaultFromRow` param opened empty there while the
 * same action opened prefilled from the toolbar. Fixing the dispatch, rather
 * than teaching the param handler a second source (the runner context's
 * record), keeps one rule for every reader of the stash, not just the prompt.
 *
 * A spec-shaped `params` ARRAY moves to `actionParams` (the runner's
 * param-dialog input), so `params` is free for the stash; a static-values
 * `params` OBJECT keeps its values beside it. Always a FRESH object: the
 * runner writes the collected values onto `action.params` in place, and the
 * def the engine registered is the one the block dispatches on every click —
 * dispatched by name, a second click found `params` already overwritten with
 * the first run's values and opened no prompt at all.
 *
 * The bound OBJECT rides too, as `objectName`, when the action declares none —
 * the field `DeclaredActionsBar` puts on its dispatch (objectstack#43062). The
 * console's param prompt resolves a field-backed param (`{ field }`) against
 * `action.objectName`, falling back to the ROUTE's object. On a page bound
 * through `dataSource` the route names no object, so that fallback was `''`:
 * the field was not found and the prompt refused the param. The block knows
 * its object from the record context (`./recordBinding`); handing it over here
 * is what the toolbar already does. An action's own `objectName` wins — it
 * may retarget a different object on purpose.
 */
export function recordActionDispatch(action: ActionDef, record: unknown, objectName?: string): ActionDef {
  const own = (action as { objectName?: unknown }).objectName;
  const bound = !(typeof own === 'string' && own) && typeof objectName === 'string' && objectName
    ? { objectName }
    : undefined;
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ...action, ...bound };
  const { params: rawParams, ...rest } = action as ActionDef & { params?: unknown };
  const dispatch: Record<string, unknown> = { ...rest, ...bound };
  if (Array.isArray(rawParams)) {
    if (!dispatch.actionParams && rawParams.length > 0) dispatch.actionParams = rawParams;
    dispatch.params = { _rowRecord: record };
  } else if (rawParams && typeof rawParams === 'object') {
    dispatch.params = { ...(rawParams as Record<string, unknown>), _rowRecord: record };
  } else {
    dispatch.params = { _rowRecord: record };
  }
  return dispatch as ActionDef;
}

/**
 * Run a record block's action. The block may be bound to a record of its own,
 * not the page's, so the page a `type: 'modal'` action opens is told that one
 * (objectstack#45410): `recordId` is the block's own, and right while `record`
 * is still the one a step to the next record left behind.
 */
export function runRecordAction(
  runner: ActionRunner,
  action: ActionDef,
  record: unknown,
  objectName?: string,
  recordId?: string | null,
): Promise<ActionResult> {
  const dispatch = recordActionDispatch(action, record, objectName);
  const stated = statedActionRecord(action, objectName, recordId != null ? { id: recordId } : record);
  return stated ? runner.execute(dispatch, stated) : runner.execute(dispatch);
}
