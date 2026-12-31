// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47111] `==` and `!=` between a date's text and a date, decided by the two
 * values when the comparison runs.
 *
 * A record holds a date as text, and cel-js never finds a text equal to a
 * Timestamp. The rewrites of `cel-engine.ts` put `date(…)` around an operand
 * before the run, so they reach only what names a place in the record
 * (`record.due == today()`). A name a macro binds
 * (`record.rows.exists(r, r.due == today())`) and a date the formula computes
 * (`coalesce(record.due, record.start) == today()`,
 * `record.items[record.n].due == today()`) have no value to look at then. Here
 * the comparison has both values in hand:
 *  - the text of a date or a date-time, as a record stores it, against a Date:
 *    the text is read as a date;
 *  - anything else (text that is no date, blank text, `null`, a number, a list,
 *    text against text): the answer cel-js gives on its own.
 *
 * Nothing is wrapped, so no value faults and the text of the formula does not
 * grow past a limit. The second reading of the compile check carries this
 * comparison too, and its verdict cannot move: `dyn<string>` matches only where an
 * operand has no known type, and such an operand was accepted beside a Timestamp
 * and beside text already. So `"2026-06-20" == today()` is refused as before.
 *
 * `in` and the equality of two lists or maps compare their members inside cel-js
 * and do not come through here.
 */

import type { Environment } from '@marcbachmann/cel-js';

/** How the evaluation now running reads a date's text beside a date. */
export interface DateTextReading {
  /** False while a row is asked again as it answered before (`celEngine.evaluate`). */
  readonly asDate: boolean;
  /** Set once an answer depended on {@link asDate}: with it false, a comparison had come out the other way. */
  decided: boolean;
}

/**
 * Register the comparison on an environment that evaluates. `reading` answers for
 * the evaluation now running, none for a run outside one; `isDateText` says which
 * text is a date's.
 */
export function registerDateTextEquality(
  env: Environment, reading: () => DateTextReading | undefined, isDateText: (text: string) => boolean,
): Environment {
  // cel-js derives `!=` and the other order of the operands from this one.
  return env.registerOperator('dyn<string> == google.protobuf.Timestamp', (text: string, date: Date): boolean => {
    const current = reading();
    if (!current?.asDate || !isDateText(text) || new Date(text.trim()).getTime() !== date.getTime()) return false;
    current.decided = true;
    return true;
  });
}
