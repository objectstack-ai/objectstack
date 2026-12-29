/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `type: 'api'` half of the runner's pending-record rule
 * (objectstack#44494): an action that needs a value of the page's record runs
 * nothing while that record is being read. Which values an api click needs
 * depends on its door (`./apiActionDoor.js`), which only the host knows:
 *
 * - through the action door the server loads the record and fills the target,
 *   so the click sends the id alone and is never refused here;
 * - a request the browser sends itself reads its target's `{field}` and
 *   `${ctx.record.FIELD}` holes, and a `recordIdField` other than the id, off
 *   the record the page holds.
 *
 * The runner asks it before any dialog opens (`refuseBeforeInput`), never when
 * a dialog is submitted.
 */

import type { ActionDef, ServerActionHandler } from '@object-ui/core';
import { findDeclaredApiAction, isSameOriginApiTarget } from './apiActionDoor.js';
import { takesNewTabUrlFastPath } from './newTabUrlFastPath.js';

const RECORD_STILL_LOADING = {
  error: 'This record is still loading. Try again in a moment.',
  errorKey: 'actions.recordStillLoading',
} as const;

/** Whether the browser builds this click's request from a value of the page's record. */
function requestReadsRecord(action: ActionDef, objects: readonly unknown[] | undefined, objectName: string | undefined): boolean {
  if (takesNewTabUrlFastPath(action)) return false;
  // Another object's action, or one that carries its own row, never reads this page's record.
  if (action.objectName && action.objectName !== objectName) return false;
  if (action.params && !Array.isArray(action.params) && (action.params as Record<string, unknown>)._rowRecord) return false;
  const target = typeof action.target === 'string' ? action.target : '';
  if (isSameOriginApiTarget(target) && findDeclaredApiAction(objects, objectName, action.name, target)) return false;
  const readsOtherField = (target.match(/(?<!\$)\{[a-z_][a-z0-9_]*\}/gi) ?? []).some((hole) => hole !== '{id}');
  return readsOtherField
    || target.includes('${ctx.record.')
    || (!!action.recordIdParam && !!action.recordIdField && action.recordIdField !== 'id');
}

/** A record page's registered `api` handler, with that early refusal. */
export function withPendingRecordApiRefusal(
  handler: ServerActionHandler,
  objects: readonly unknown[] | undefined,
  objectName: string | undefined,
): ServerActionHandler {
  return Object.assign(
    ((action, context) => handler(action, context)) as ServerActionHandler,
    {
      refuseBeforeInput: ((action, context) => (context?.recordPending === true && requestReadsRecord(action, objects, objectName)
        ? RECORD_STILL_LOADING
        : handler.refuseBeforeInput?.(action, context))) as NonNullable<ServerActionHandler['refuseBeforeInput']>,
    },
  );
}
