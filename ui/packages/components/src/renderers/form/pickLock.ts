/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { evalFieldPredicate, resolveFieldRuleState, type FieldRulePredicate } from '@object-ui/core';

export interface PickTargetLockArgs {
  target: string;
  /** The target as the form draws it, when it does. */
  drawn: { readonlyWhen?: FieldRulePredicate; uiReadonlyWhen?: FieldRulePredicate } | undefined;
  /** The target's field definition, for one the form does not draw. */
  definition: { readonlyWhen?: FieldRulePredicate } | undefined;
  /** The record the rules read, with the pick applied. */
  after: Record<string, unknown>;
  /** The stored record. */
  stored: Record<string, unknown>;
  scope: Record<string, unknown> | undefined;
}

/**
 * Does the save of an EDIT form leave `target` out once the pick is applied
 * (objectstack#45719)? A pick must not fill such a field: it would show a
 * value nobody stores.
 *
 * - The form drops a field it draws while the field's rule locks it on the
 *   live record, by `readonlyWhen` or by the hand lock's `uiReadonlyWhen`.
 * - The server also drops a field whose `readonlyWhen` holds on the record as
 *   it was stored, whatever the edit made of it since.
 */
export function pickTargetLocked({ target, drawn, definition, after, stored, scope }: PickTargetLockArgs): boolean {
  const readonlyWhen = drawn ? drawn.readonlyWhen : definition?.readonlyWhen;
  const fieldContext = `field '${target}'`;
  if (resolveFieldRuleState({ readonlyWhen, uiReadonlyWhen: drawn?.uiReadonlyWhen }, after, {}, stored, scope, fieldContext).readonly) return true;
  return readonlyWhen != null
    && evalFieldPredicate(readonlyWhen, stored, false, stored, scope, { context: `readonlyWhen of ${fieldContext}` });
}
