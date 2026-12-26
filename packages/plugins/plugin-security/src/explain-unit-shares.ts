// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D4] How the access explanation tells a grant row that names a
 * business unit.
 *
 * ⛔ Nothing here decides whom a row reaches. plugin-sharing does, through its
 * `unitGrants` service, by the match its own gates enforce; this module turns
 * that answer into the words and the effect of the sharing layer. A row the
 * service was not asked about, or does not answer for, is told as before:
 * evaluated, and `neutral`.
 *
 * The row's own reason (which unit, how wide, why it does not apply) is in the
 * rule's `via`, because the layer has one `detail` and a record can carry many
 * rows. The detail names each rule and unit that does admit the person.
 */

import type { ExplainMatchedRule } from '@objectstack/spec/security';

/** What plugin-sharing answers for one row that names a unit (`UnitGrantAnswer`). */
export interface UnitShareAnswer {
  readonly outcome: 'reaches' | 'outside' | 'not_by_rule' | 'units_unread';
  readonly unitName?: string;
}

/** The grant row, as the sharing service lists it. */
export interface UnitShareRow {
  readonly recipient_type?: string;
  readonly recipient_id?: string;
  readonly source_id?: string;
  /** The name of the sharing rule that wrote the row, where the sharing service gives it. */
  readonly rule_name?: string;
}

/** The unit as the reader knows it: its name, or its id where the name may not be read. */
const unitOf = (share: UnitShareRow, answer: UnitShareAnswer) => `"${answer.unitName ?? share.recipient_id ?? '?'}"`;

const withUnitsBelow = (share: UnitShareRow) => share.recipient_type === 'unit_and_subordinates';

/** Why the row does not admit the person, or nothing when it does. */
function reasonOf(share: UnitShareRow, outcome: UnitShareAnswer['outcome']): string {
  switch (outcome) {
    case 'reaches':
      return '';
    case 'outside':
      return withUnitsBelow(share) ? ' (does not apply: the person is in none of them)' : ' (does not apply: the person is not a member)';
    case 'not_by_rule':
      return ' (gives nothing: no sharing rule wrote this row)';
    case 'units_unread':
      return " (not applied: the person's business units could not be read)";
  }
}

/**
 * What the row says of itself on the sharing layer's matched rule: who it is
 * for, and whether it admits the person. Nothing for a row without an answer.
 * `counts` is `false` where share grants do not count on the object at all.
 */
export function unitShareRule(
  share: UnitShareRow,
  answer: UnitShareAnswer | null | undefined,
  counts = true,
): Partial<Pick<ExplainMatchedRule, 'via' | 'effect'>> {
  if (!answer) return {};
  const unit = unitOf(share, answer);
  const whom = withUnitsBelow(share) ? `business unit ${unit} and every unit below it` : `members of business unit ${unit}`;
  return { via: whom + reasonOf(share, answer.outcome), effect: counts && answer.outcome === 'reaches' ? 'admits' : 'neutral' };
}

/** The sharing layer's detail, and after it each rule and unit that admits the person, once. */
export function withUnitShareSentences(
  shares: ReadonlyArray<{ share: UnitShareRow; answer: UnitShareAnswer | null | undefined }>,
  detail: string,
): string {
  const said = shares.flatMap(({ share, answer }) => {
    if (answer?.outcome !== 'reaches') return [];
    const unit = unitOf(share, answer);
    const rule = `Sharing rule "${share.rule_name ?? share.source_id ?? '?'}"`;
    return withUnitsBelow(share)
      ? [`${rule} shares it with business unit ${unit} and every unit below it, and the person is a member of one of them.`]
      : [`${rule} shares it with the members of business unit ${unit}, and the person is one of them.`];
  });
  return [detail, ...new Set(said)].join(' ');
}
