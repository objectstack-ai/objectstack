// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The figures of an `unanswerable` decline that no tool output writes, but that the rows the turn read produce
 * (#46714). A decline may show what the data does hold ("no commission rate; September's fulfilled orders total
 * 126,400"), and each such figure must be one a reader can work out from those rows. A label is no proof: a total
 * the reply's own rows do not add up to stays unsupported.
 *
 * Two readings, both computed from the recorded outputs alone:
 *   - {@link columnSums}: one numeric column added up over the rows one tool call served;
 *   - {@link supportedNumbers}: the sum or the difference of two figures already accepted, once.
 */

import type { RunToolCall } from './scenario-run-grade.js';
import { outputJson } from './tool-output-json.js';

function isBag(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * The sum of each numeric column of each list of rows the outputs of `calls` carry (a non-empty array of objects, at
 * any depth): over all the rows of the list, and over the rows that hold one value in one OTHER column (the `days` of
 * the rows whose `status` is `"approved"`). Rows of two tool calls are never added together, and a group is cut by one
 * column only. A cell that is no number adds nothing.
 */
export function columnSums(calls: readonly RunToolCall[]): Set<number> {
  const out = new Set<number>();
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) {
      if (v.length > 0 && v.every(isBag)) for (const sum of sumsOf(v)) out.add(sum);
      for (const item of v) visit(item);
    } else if (isBag(v)) {
      for (const item of Object.values(v)) visit(item);
    }
  };
  for (const c of calls) visit(outputJson(c.output));
  return out;
}

function sumsOf(rows: readonly Record<string, unknown>[]): Iterable<number> {
  const sums = new Map<string, number>();
  const add = (key: readonly unknown[], n: number) => {
    const k = JSON.stringify(key);
    sums.set(k, (sums.get(k) ?? 0) + n);
  };
  for (const row of rows) {
    const cells = Object.entries(row);
    for (const [column, n] of cells) {
      if (typeof n !== 'number' || !Number.isFinite(n)) continue;
      add([column], n);
      for (const [field, value] of cells) {
        if (field !== column && (value === null || typeof value !== 'object')) add([column, field, value], n);
      }
    }
  }
  return sums.values();
}

/**
 * Which of the numbers `written` (each with its readings, as the grader reads a reply) the data supports: one that is
 * in `accepted`, or is the sum or the difference of two numbers in it. `accepted` is every number the outputs carry,
 * every count of their rows and every {@link columnSums}; the operands need not stand in the reply.
 *
 * The step is taken once: a figure derived here is no operand of another. A product, a ratio and a percentage support
 * nothing. Two operands are two different values, or one value the reply itself writes twice: doubling a served figure
 * is a product, and no value minus itself gives a zero. The cost: an invented figure that happens to equal such a sum
 * or difference is not caught, and the more different numbers a turn read, the more often that happens. Small counts
 * are the worst case: over a few rows with dates and record numbers, most whole numbers up to 50 are one.
 */
export function supportedNumbers(written: readonly number[][], accepted: ReadonlySet<number>): boolean[] {
  const pool = [...accepted].sort((a, b) => a - b);
  const slack = (n: number) => 1e-6 * Math.max(1, Math.abs(n));
  /** `pool` holds a number within `tol` of `n`, other than `not` itself. */
  const holds = (n: number, tol: number, not?: number): boolean => {
    let lo = 0;
    let hi = pool.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pool[mid]! < n - tol) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < pool.length && pool[i]! <= n + tol; i++) {
      if (not === undefined || Math.abs(pool[i]! - not) > slack(not)) return true;
    }
    return false;
  };
  const twice = (n: number, at: number) =>
    written.filter((values, i) => i !== at && values.some((v) => Math.abs(2 * v - n) <= slack(n) && holds(v, slack(v)))).length > 1;
  const derived = (n: number) => pool.some((a) => holds(n - a, slack(n), a) || holds(a - n, slack(n), a));
  return written.map((values, at) => values.some((n) => holds(n, slack(n)) || derived(n) || twice(n, at)));
}
