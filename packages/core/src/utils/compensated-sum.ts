// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { BINARY_SCALE, DECIMAL_STEPS, MAX_DECIMAL_PLACES, WHOLE_FROM } from './decimal-steps.js';

/**
 * [#20489, #20544] The sum of `nums`, added in order with
 * Kahan-Babuska-Neumaier compensation — the summation SQLite (3.43 and later)
 * uses for its own `sum` and `avg`, transcribed from its
 * `kahanBabuskaNeumaierStep` and the finalizers' overflow guard.
 *
 * Why: a naive fold (`reduce((a, b) => a + b, 0)`) and SQLite answer two
 * different doubles for the same values. A `number` column holding `0.1`,
 * `0.2` and `0.3` sums to `0.6` on SQLite and to `0.6000000000000001` naively
 * (`avg` `0.19999999999999998` against `0.20000000000000004`), so
 * `having { s: { $eq: 0.6 } }` kept a group on one face and dropped it on
 * another. Compensated, the faces agree, and the answer is the more accurate
 * one (`1e16 + 1 - 1e16` is `1`, not `0`).
 *
 * ## Why it lives here
 *
 * Every platform fold that adds a group's values in JavaScript calls this one
 * function, so a `sum` is the same double on every face the platform owns:
 *
 * - {@link decimalTotal}, which rounds away what the addition of doubles leaves:
 *   the rows path of `@objectstack/objectql` (`in-memory-aggregation.ts`) and
 *   `@objectstack/service-analytics` (the draft preview, the balances, the
 *   totals built from lines);
 * - `@objectstack/driver-memory`'s native `aggregate` (`memory-driver.ts`,
 *   `computeAggregate`) and its analytics face (`memory-analytics.ts`), which
 *   keep the plain compensated sum.
 *
 * None of them has objectql among its runtime dependencies, and this is the
 * package they all stand on, the same reason `bucketDateKey` lives here.
 *
 * ## What does not move
 *
 * Two addends (the compensated `a + b` IS the naive one), integers whose
 * partial sums stay within 2^53 (every addition is exact), and a non-finite
 * total. `s` below is exactly the naive running sum; once it overflows or
 * meets a NaN, the error term is non-finite and the naive answer is returned
 * as it was, which is SQLite's rule too. An empty list sums to `0`. Which
 * values count as addends, and what an empty group answers, stay each
 * caller's own rule: this function only adds.
 */
export function compensatedSum(nums: readonly number[]): number {
  const sum = compensated();
  for (const r of nums) sum.add(r);
  return sum.value();
}

function compensated(): { add(n: number): void; value(): number } {
  let s = 0;
  let c = 0;
  return {
    add(r) {
      const t = s + r;
      c += Math.abs(s) > Math.abs(r) ? (s - t) + r : (r - t) + s;
      s = t;
    },
    value: () => (Number.isFinite(c) ? s + c : s),
  };
}

/** The index in {@link DECIMAL_STEPS} of the decimal places `n` has; its length for more than they know. */
function decimalStepOf(n: number): number {
  if (!(Math.abs(n) < WHOLE_FROM)) return 0;
  const step = DECIMAL_STEPS.findIndex(({ places, scale }) => {
    const scaled = n * scale;
    return Math.abs(scaled) < WHOLE_FROM ? Math.round(scaled) / scale === n : Number(n.toFixed(places)) === n;
  });
  return step < 0 ? DECIMAL_STEPS.length : step;
}

/** SQLite's `round(n)`: a half goes away from zero. */
const roundWhole = (n: number): number => (Math.abs(n) < WHOLE_FROM ? Math.sign(n) * Math.round(Math.abs(n)) : n);

/**
 * [#47904] A total of decimal numbers: `0.1` and `0.2` are `0.3`.
 *
 * The exact sum of numbers has no more decimal places than the one of them that
 * has the most, so what the addition of doubles leaves beyond those places is
 * noise and is rounded away. Nothing else is: an amount with more places than
 * its currency keeps them. It is the rule `aggregateCallSql` writes for SQLite,
 * and answers the double PostgreSQL's and MySQL's exact decimals answer.
 *
 * `sum()` and `average()` may be read after any number of `add`s. The average of
 * nothing is NaN: what an empty group answers stays each caller's own rule.
 * `average(over)` divides by `over` instead of the count of `add`s, for a total
 * that starts from a sum somebody else added.
 */
export function decimalTotal(nums: readonly number[] = []): { add(n: number): void; sum(): number; average(over?: number): number } {
  const sum = compensated();
  let step = 0;
  let count = 0;
  const add = (n: number): void => {
    sum.add(n);
    count += 1;
    if (step < DECIMAL_STEPS.length) step = Math.max(step, decimalStepOf(n));
  };
  for (const n of nums) add(n);
  return {
    add,
    sum() {
      const value = sum.value();
      return Math.abs(value) < WHOLE_FROM ? Number(value.toFixed(DECIMAL_STEPS[step]?.places ?? MAX_DECIMAL_PLACES)) : value;
    },
    average(over = count) {
      const scale = DECIMAL_STEPS[step]?.scale ?? BINARY_SCALE;
      return roundWhole(sum.value() * scale) / (scale * over);
    },
  };
}
