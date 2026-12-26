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
 * A row's `via` says which unit and how wide, in few words, because the console
 * draws it on one line that is cut at its end. Why a row does or does not admit
 * the person is said in the layer's `detail`, which is drawn whole.
 */

import type { ExplainMatchedRule } from '@objectstack/spec/security';

/** What plugin-sharing answers for one row that names a unit (`UnitGrantAnswer`). */
export interface UnitShareAnswer {
  readonly outcome: 'reaches' | 'outside' | 'not_counted' | 'not_by_rule' | 'units_unread';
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

/** How many units one sentence names before it counts the rest. */
const UNITS_NAMED = 5;

/** Whom the row is for: the unit by its name, or by its id where the name may not be read, and its width. */
function whomOf(share: UnitShareRow, answer: UnitShareAnswer): string {
  const unit = `unit "${answer.unitName ?? share.recipient_id ?? '?'}"`;
  return share.recipient_type === 'unit_and_subordinates' ? `${unit} and below` : `members of ${unit}`;
}

/** What is said of the rows that do not admit the person, by why they do not. */
const NOT_ADMITTING: ReadonlyArray<readonly [UnitShareAnswer['outcome'], (whom: string) => string]> = [
  ['outside', (whom) => `It is shared with business units the person does not belong to: ${whom}.`],
  ['not_by_rule', (whom) => `Rows no sharing rule wrote give a business unit nothing: ${whom}.`],
  ['not_counted', (whom) => `Grants to a business unit do not count on this object, so these give nothing: ${whom}.`],
  ['units_unread', (whom) => `The person's business units could not be read, so these are not applied: ${whom}.`],
];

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
  return { via: whomOf(share, answer), effect: counts && answer.outcome === 'reaches' ? 'admits' : 'neutral' };
}

/** A grant row beside what the service answered for it. */
export interface AnsweredShare {
  readonly share: UnitShareRow;
  readonly answer: UnitShareAnswer | null | undefined;
}

/**
 * The sharing layer's detail, and after it what its unit rows do: each rule and
 * unit of `admitting` that admits the person, once, and then the units of
 * `all` whose rows do not, by why they do not.
 */
export function withUnitShareSentences(admitting: readonly AnsweredShare[], all: readonly AnsweredShare[], detail: string): string {
  const said = new Set([detail]);
  for (const { share, answer } of admitting) {
    if (answer?.outcome !== 'reaches') continue;
    const wide = share.recipient_type === 'unit_and_subordinates';
    said.add(`Sharing rule "${share.rule_name ?? share.source_id ?? '?'}" shares it with ${whomOf(share, answer)}, `
      + `and the person ${wide ? 'belongs to one of these units' : 'is one of them'}.`);
  }
  for (const [outcome, sentence] of NOT_ADMITTING) {
    const whom = [...new Set(all.flatMap(({ share, answer }) => (answer?.outcome === outcome ? [whomOf(share, answer)] : [])))];
    if (whom.length === 0) continue;
    const more = whom.length - UNITS_NAMED;
    said.add(sentence(whom.slice(0, UNITS_NAMED).join(', ') + (more > 0 ? ` and ${more} more` : '')));
  }
  return [...said].join(' ');
}
