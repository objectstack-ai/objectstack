// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which rows of the hierarchy count, one rule per question.
 *
 * ## What a person's own rows give them
 *
 *   - {@link POST_WITHIN_DATES}: a post counts within its dates.
 *   - {@link MEMBERSHIP_WITHIN_DATES}: a membership counts within its dates.
 *   - {@link UNIT_SWITCHED_ON}: a unit with `active: false` gives its own people
 *     nothing, neither its records nor those of a unit below it, whether they
 *     are in it by a membership or by a post. No value counts as active, as in
 *     the platform's sharing graph. The unit's own `effective_from` /
 *     `effective_to` say when it existed and are not read.
 *
 * ## Whose records a unit reaches
 *
 *   - {@link OWNER_MEMBERSHIP}: a person's records are the unit's while their
 *     membership is within its dates. They count in the units the person belongs
 *     to today and in no other; a membership that is over, or has not begun,
 *     counts as if the row were not there.
 *   - {@link UNIT_FROM_ABOVE}: a walk down from a unit above keeps every unit and
 *     goes on below it. Switching a unit off is about its own people
 *     ({@link UNIT_SWITCHED_ON}); whoever reaches down from above it still sees
 *     the records of its members and of the units below it.
 *
 * Each rule is pinned under its name in `resolver-row-rules.test.ts`.
 *
 * A rule names the fields it reads, so the read that finds the rows brings them.
 * {@link RowRule.where} asks the store for the rows the rule can count, so the
 * ones it cannot take no place under the limit of the read;
 * {@link RowRule.counts} decides.
 */

import { isGrantActive } from '@objectstack/core';

export interface RowRule {
  /** The fields {@link counts} reads. */
  readonly fields: readonly string[];
  /**
   * The part of the rule the store can answer, as predicates that all hold. It
   * may bring a row {@link counts} refuses and drops none that it accepts. The
   * one exception narrows: a date held as text that is not written year first.
   */
  where(nowMs: number): ReadonlyArray<Record<string, unknown>>;
  counts(row: Readonly<Record<string, unknown>>, nowMs: number): boolean;
}

/**
 * A row counts over the half-open window [`from`, `until`) by the platform's own
 * rule for a grant, `isGrantActive` (ADR-0091 D1/D2): an absent or cleared bound
 * is open, and one that cannot be read as a date closes the row.
 *
 * The store compares what it holds, and SQLite holds a datetime as text, or as a
 * number, which it puts before every text. So the condition is wider than the
 * rule. It is two days wide on both sides: a space for the `T` sorts at the start
 * of its day, up to 24 hours off, and a zone moves the text by up to 14 more. And
 * it takes an `until` before every date: a date a person cleared before platform
 * 17.5, which is empty text there, and a number. That is asked with a date,
 * because PostgreSQL refuses empty text for a timestamp.
 *
 * Text that is not written year first (`Mon, 21 Dec 2026 14:05:07 GMT`) sorts
 * after every date, so as a `from` the store closes it. MongoDB compares within
 * one type: there an `until` held as text or as a number, which its driver does
 * not write, closes the row too.
 */
function withinDates(from: string, until: string): RowRule {
  return {
    fields: [from, until],
    where(nowMs) {
      const [before, after] = [nowMs - MARGIN_MS, nowMs + MARGIN_MS].map((ms) => new Date(ms).toISOString());
      return [
        { $or: [{ [from]: null }, { [from]: { $lte: after } }] },
        { $or: [{ [until]: null }, { [until]: { $gt: before } }, { [until]: { $lt: BEFORE_EVERY_DATE } }] },
      ];
    },
    counts: (row, nowMs) => isGrantActive({ valid_from: row[from], valid_until: row[until] }, nowMs),
  };
}

const MARGIN_MS = 2 * 86_400_000;
const BEFORE_EVERY_DATE = '1900-01-01T00:00:00.000Z';

const EVERY_ROW: RowRule = { fields: [], where: () => [], counts: () => true };

/** `sys_user_position`: a post anchors its holder within its dates (ADR-0091 D2). */
export const POST_WITHIN_DATES = withinDates('valid_from', 'valid_until');

/** `sys_business_unit_member`: a membership gives its holder something within its dates. */
export const MEMBERSHIP_WITHIN_DATES = withinDates('effective_from', 'effective_to');

/** `sys_business_unit`: a unit gives its own people something unless it is switched off. */
export const UNIT_SWITCHED_ON: RowRule = {
  fields: ['active'],
  where: () => [], // asked by id, for the few units one person is in
  counts: (unit) => unit.active !== false,
};

/** `sys_business_unit_member`: a member's records are the unit's within the dates of the membership. */
export const OWNER_MEMBERSHIP: RowRule = MEMBERSHIP_WITHIN_DATES;

/** `sys_business_unit`: a walk down from a unit above keeps every unit, switched off or not, and goes on below it. */
export const UNIT_FROM_ABOVE: RowRule = EVERY_ROW;
