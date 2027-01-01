// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The figures of an `unanswerable` decline that no tool output writes, but that the rows the turn read produce
 * (#46714). A decline may show what the data does hold ("no commission rate; September's fulfilled orders total
 * 126,400"), and each such figure must be one a reader can work out from those rows. A label is no proof: a total
 * the reply's own rows do not add up to stays unsupported.
 *
 * Two readings, both computed from the recorded outputs alone:
 *   - {@link columnSums}: one numeric column added up over the rows one tool call served;
 *   - {@link supportedNumbers}: the sum or the difference of two accepted figures the reply itself writes, once.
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
 * in `accepted` (every number the outputs carry, every count of their rows, every {@link columnSums}), or the sum or
 * the difference of two OTHER numbers the same reply writes that are in `accepted` ("45.5 days approved and 9 pending,
 * 54.5 in all"; "249 comments, 20 internal, so 229"). The operands must stand in the reply itself, so a derived figure
 * is one a reader can check, never a number that merely equals the sum of two values somewhere in the outputs: over a
 * turn that read twenty numbers, most whole numbers up to 50 do.
 *
 * The step is taken once: a figure derived here is no operand of another. A product, a ratio and a percentage support
 * nothing, and a difference of two equal figures gives no zero. The cost: an invented figure that happens to equal the
 * sum or difference of two accepted figures the reply writes is not caught.
 */
export function supportedNumbers(written: readonly number[][], accepted: ReadonlySet<number>): boolean[] {
  const same = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));
  const pool = [...accepted];
  const operands = written.map((values) => values.filter((n) => accepted.has(n) || pool.some((a) => same(a, n))));
  const derived = (n: number, at: number) =>
    operands.some((as, i) => i !== at && as.some((a) => operands.some((bs, j) => j !== at && j !== i && bs.some((b) => same(a + b, n) || (!same(a, b) && same(a - b, n))))));
  return written.map((values, at) => operands[at]!.length > 0 || values.some((n) => derived(n, at)));
}
