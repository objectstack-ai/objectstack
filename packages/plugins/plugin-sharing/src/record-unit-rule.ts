// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D1] A sharing rule that takes its business unit from a field of each
 * record: `recipient_type` is `field`, `recipient_id` names the field, and the column
 * `recipient_expand_as` says how far below that unit the rule reaches.
 *
 * What such a rule gives is stored as the row of a rule for the unit itself: the width
 * is the row's `recipient_type`, the value of the field its `recipient_id`. So
 * whatever reads, counts or explains a grant to a business unit reads this one.
 *
 * ⛔ A rule that carries the column never shares by the plain `field` path, which would
 * take the value of the field for a user. Where it cannot be served, or its width is a
 * word this server does not know, it shares with nobody.
 */

import type { SharingRuleRow } from '@objectstack/spec/contracts';

/** The column of `sys_sharing_rule` that holds the width. */
export const EXPAND_AS_COLUMN = 'recipient_expand_as';

/** The `recipient_type`s of a row that names a business unit, which are the rule's own words for them. */
export const UNIT_WORDS: readonly string[] = ['business_unit', 'unit_and_subordinates'];

/** A rule as this plugin serves it: with the width, which the contract does not carry until an author can write it. */
export type ServedSharingRule = SharingRuleRow & { readonly recipient_expand_as?: string | null };

/** The parts of a rule that say whom it names. */
export type RuleRecipient = Pick<ServedSharingRule, 'recipient_type' | 'recipient_expand_as'>;

/** The width `rule` carries, known here or not; `null` for every rule without one. */
export function expandAsOf(rule: RuleRecipient): string | null {
  return rule.recipient_expand_as || null;
}

/** Does `rule` take its unit from the record, by a width this server knows? */
export function namesUnitOnRecord(rule: RuleRecipient): boolean {
  const width = expandAsOf(rule);
  return width !== null && rule.recipient_type === 'field' && UNIT_WORDS.includes(width);
}

/** The `recipient_type` of the rows `rule` gives, when they name a business unit; `null` for every other rule. */
export function unitWordOf(rule: RuleRecipient): string | null {
  if (expandAsOf(rule) !== null) return namesUnitOnRecord(rule) ? expandAsOf(rule) : null;
  return UNIT_WORDS.includes(rule.recipient_type) ? rule.recipient_type : null;
}
