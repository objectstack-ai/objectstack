/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The stable codes the AI service gives for a field it left out of a record
 * write (`recordWrite.dropped[].reason`). Each has a
 * `console.ai.recordWriteDropReason` text in every locale.
 */
export const RECORD_WRITE_DROP_REASONS = [
  'unknown_field',
  'system_field',
  'computed_field',
  'readonly_field',
  'hand_locked_field',
  'unsupported_type',
  'not_editable',
  'record_not_editable',
  'empty_value',
  'invalid_value',
  'lookup_unresolved',
] as const;

const KNOWN: ReadonlySet<string> = new Set(RECORD_WRITE_DROP_REASONS);

/**
 * Why a field was left out, in the interface language, or `undefined` for a
 * code this console does not know: the card then draws the server's own text.
 */
export function recordWriteDropReasonText(t: (key: string) => string, reason: string): string | undefined {
  return KNOWN.has(reason) ? t(`console.ai.recordWriteDropReason.${reason}`) : undefined;
}
