/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Why the AI service left a field out of a record write, in the interface
 * language, from the stable code it gives (`recordWrite.dropped[].reason`).
 * `undefined` for a code this console does not know: the card then draws the
 * server's own text.
 */
export function recordWriteDropReasonText(t: (key: string) => string, reason: string): string | undefined {
  switch (reason) {
    case 'unknown_field':
      return t('console.ai.recordWriteDropReason.unknown_field');
    case 'system_field':
      return t('console.ai.recordWriteDropReason.system_field');
    case 'computed_field':
      return t('console.ai.recordWriteDropReason.computed_field');
    case 'readonly_field':
      return t('console.ai.recordWriteDropReason.readonly_field');
    case 'hand_locked_field':
      return t('console.ai.recordWriteDropReason.hand_locked_field');
    case 'unsupported_type':
      return t('console.ai.recordWriteDropReason.unsupported_type');
    case 'not_editable':
      return t('console.ai.recordWriteDropReason.not_editable');
    case 'record_not_editable':
      return t('console.ai.recordWriteDropReason.record_not_editable');
    case 'empty_value':
      return t('console.ai.recordWriteDropReason.empty_value');
    case 'invalid_value':
      return t('console.ai.recordWriteDropReason.invalid_value');
    case 'lookup_unresolved':
      return t('console.ai.recordWriteDropReason.lookup_unresolved');
    default:
      return undefined;
  }
}
