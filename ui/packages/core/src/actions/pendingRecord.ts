/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What an action may do while its page's record is still being read: the host
 * says so with `context.recordPending`, and until the read lands
 * `context.record` is empty (a first load) or the record a step to another one
 * left behind (objectstack#44417, objectstack#44494).
 *
 * One rule for every action type. An action that needs only the record's id
 * runs on the page's own `context.recordId`. An action that needs a VALUE of
 * the record runs nothing and says so: a value read now would be missing, or
 * another record's. Module-internal: `ActionRunner` is the one caller.
 */

import type { ActionDef, ActionParamDef } from './ActionRunner.js';

/**
 * A `${…}` or `{{…}}` hole that reads a field of the record:
 * `${ctx.record.FIELD}`, `${record.FIELD}`, `{{ record.FIELD }}`.
 * `ctx.recordId` and a dialog value (`param.record…`) are none.
 */
const RECORD_FIELD_HOLE = /(?:\$\{|\{\{)[^}]*(?<![\w.])(?:ctx\.)?record(?:\.|\?|\[)/;

/** Whether any text in `value` (a string, a locale map, an envelope, a list) holds such a hole. */
export function holdsRecordField(value: unknown): boolean {
  if (typeof value === 'string') return RECORD_FIELD_HOLE.test(value);
  if (!value || typeof value !== 'object') return false;
  return Object.values(value).some(holdsRecordField);
}

/** The record as a predicate names it: `record`, or the header's `ctx.record` / `ctx.data`. */
const PREDICATE_RECORD_ROOT = /(?<![\w.])(?:record|ctx\.record|ctx\.data)(?!\w)/;

/**
 * Whether a predicate (a string or its `{ dialect, source }` envelope) reads
 * the record. A literal verdict reads nothing, nor does text in quotes.
 */
function predicateReadsRecord(predicate: unknown): boolean {
  const source = typeof predicate === 'string'
    ? predicate
    : (predicate as { source?: unknown } | null | undefined)?.source;
  if (typeof source !== 'string') return false;
  return PREDICATE_RECORD_ROOT.test(source.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, "''"));
}

/**
 * Whether `action` needs a value of the record it runs on:
 *
 *  - its declared record write (`operation: 'update'`), whose Undo restores
 *    the values the record had;
 *  - a modal, which draws its page over the record on screen;
 *  - a target it opens, or the page it goes to after success, with a hole
 *    that reads a field;
 *  - a condition on the record: the button was offered for the record on
 *    screen, not for the one being read;
 *  - a dialog that shows the record, or a param filled from it.
 *
 * `target` is the address the action opens on the client, when it opens one.
 */
export function needsRecordValues(action: ActionDef, actionType: string, target: unknown): boolean {
  if (action.operation === 'update' || actionType === 'modal') return true;

  const params: unknown = Array.isArray(action.actionParams) ? action.actionParams : action.params;
  const inputs = (Array.isArray(params) ? params : []) as Array<ActionParamDef & { defaultFromRow?: unknown }>;
  if (inputs.some((input) => Boolean(input?.defaultFromRow))) return true;

  const texts = [
    target,
    (action.onSuccess as { navigate?: unknown } | undefined)?.navigate,
    action.confirmText,
    ...(inputs.length > 0 ? [action.description, action.preflight?.read?.url] : []),
    ...inputs.map((input) => input?.helpText),
  ];
  if (texts.some(holdsRecordField)) return true;

  const { visible, hidden } = action as { visible?: unknown; hidden?: unknown };
  const notices = Object.values((action.notices ?? {}) as Record<string, { visible?: unknown } | null>);
  return [action.condition, action.disabled, visible, hidden, ...notices.map((notice) => notice?.visible)]
    .some(predicateReadsRecord);
}
