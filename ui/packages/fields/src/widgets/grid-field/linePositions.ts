/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The position numbers of a grid whose position field is one of its columns
 * (objectstack#46853). People type them (steps 10, 20, 30) and name lines by
 * them, so the grid writes one only where the order needs it. The lines are read
 * back by this number: after a move no two are equal and none is empty.
 *
 * - A removed line changes no other number.
 * - An added line gets the highest number plus the usual step.
 * - A moved line: the numbers there are go out again in the new order
 *   ({@link positionsAfterMove}).
 * - A copy of a line gets a number between that line and the next one, where
 *   there is room for a whole one; else it keeps the number it was copied with.
 *
 * Each function takes the values the lines hold, in the order drawn.
 */

import { withoutResidue } from './gridNumber.js';

/** The number a line holds; `undefined` when it holds none. */
function numberOf(value: unknown): number | undefined {
  if (value == null || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

const numbersOf = (values: readonly unknown[]): number[] =>
  values.map(numberOf).filter((n) => n !== undefined).sort((a, b) => a - b);

/** The next whole number above `n`. */
const above = (n: number): number => Math.floor(n) + 1;

/**
 * What the numbers go up by: the gap they have most often, the smaller of two
 * that are as frequent (10, 15, 20, 30, 40, 50 go up by 10). With no gap to read,
 * the roundness of the number says it: 10 for 10, 20 or 30, 100 for 100, else 1.
 */
function usualStep(sorted: readonly number[]): number {
  const times = new Map<number, number>();
  for (let i = 1; i < sorted.length; i++) {
    const gap = withoutResidue(sorted[i] - sorted[i - 1]);
    if (gap > 0) times.set(gap, (times.get(gap) ?? 0) + 1);
  }
  const [usual] = [...times].sort(([a, m], [b, n]) => n - m || a - b);
  if (usual) return usual[0];
  const n = sorted[0] ?? 0;
  let step = 1;
  while (n !== 0 && n % (step * 10) === 0) step *= 10;
  return step;
}

/**
 * The number of a line added after the others. `own` is the one it starts on
 * (its field's default), which only the first number of a grid is taken from.
 */
export function positionOfAdded(positions: readonly unknown[], own?: unknown): number {
  const sorted = numbersOf(positions);
  const last = sorted[sorted.length - 1];
  return last === undefined ? numberOf(own) ?? positions.length : withoutResidue(last + usualStep(sorted));
}

/** The number of a copy put right after line `at`. It moves no other line's number. */
export function positionOfCopy(positions: readonly unknown[], at: number): unknown {
  const copied = numberOf(positions[at]);
  if (copied === undefined) return positions[at];
  const sorted = numbersOf(positions);
  const next = sorted.find((n) => n > copied);
  if (next === undefined) return positionOfAdded(positions);
  return [Math.floor((copied + next) / 2), above(copied)].find((n) => n > copied && n < next) ?? positions[at];
}

/**
 * The numbers of all lines, in their new order, once line `from` stands at `to`:
 * the same numbers, lowest first, each to a line that had one. What that leaves
 * open takes the next whole number:
 *
 * - a line without a number goes on from the line above it, by the usual step
 *   when no number follows, and from 0 at the top;
 * - a line whose number is not above the one before it. Two lines that already
 *   shared a number keep it where the move passed neither: it says nothing about
 *   those two.
 *
 * A line that keeps its number is answered with the very value it holds.
 */
export function positionsAfterMove(positions: readonly unknown[], from: number, to: number): unknown[] {
  const moved = [...positions];
  moved.splice(to, 0, ...moved.splice(from, 1));
  const left = numbersOf(positions);
  const step = usualStep(left);
  let before: number | undefined;
  let beforeStood = false;
  return moved.map((value, i) => {
    const held = numberOf(value);
    const own = held === undefined ? undefined : left.shift();
    const stood = held === own && (i < Math.min(from, to) || i > Math.max(from, to));
    let next: number;
    if (before === undefined) next = own ?? 0;
    else if (own === undefined) next = left.length > 0 ? above(before) : withoutResidue(before + step);
    else if (own > before || (own === before && stood && beforeStood)) next = own;
    else next = above(before);
    before = next;
    beforeStood = stood && next === held;
    return next === held ? value : next;
  });
}
