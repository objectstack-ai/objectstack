// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43826 — the rows a list shows at once when the reader comes back
 * to it, while the read behind them is out.
 *
 * The data source holds the answers and settles every write in them
 * (`HeldListReads` in `@object-ui/types`); this module says which answer a list
 * asks for, and what a failed read does to the rows on screen. A list takes a
 * held answer only for the first rows it shows: a refresh, a filter or a sort
 * on a mounted list keeps its own rows until the answer, as before.
 *
 * Covered: the flat table and the phone cards it draws. A grouped grid, a
 * board, a calendar and the other views read their rows in their own way.
 */

import type { DataSource, HeldListAnswer, HeldListAsk, HeldListReads } from '@object-ui/types';
import { subscribeActionWrites } from '@object-ui/core';
import { classifyLoadError, subscribeDataChanges } from '@object-ui/react';

/**
 * The writes that go past the data source: what the host says on its change bus,
 * and every action that ran on the server, of which nobody knows what it wrote.
 */
function followWrites(hear: (change: { objectName: string; recordId?: string }) => void): () => void {
  const stops = [subscribeDataChanges(hear), subscribeActionWrites(() => hear({ objectName: '*' }))];
  return () => stops.forEach((stop) => stop());
}

/** The answers `dataSource` holds, told of the writes that go past it; `undefined` when it holds none. */
export function heldListReadsOf(dataSource: DataSource | undefined): HeldListReads | undefined {
  const reads = dataSource?.heldListReads;
  reads?.follow(followWrites);
  return reads;
}

/**
 * What a list asks for: its request, whole. A list that loads as it scrolls
 * holds its windows as one answer, so the window it stands on is left out.
 */
export function heldListAsk(
  resource: string,
  findParams: Readonly<Record<string, unknown>>,
  loadsAsItScrolls: boolean,
  scope: object,
): HeldListAsk {
  if (!loadsAsItScrolls) return { resource, request: findParams, scope };
  const { $skip: _window, ...request } = findParams;
  return { resource, request, scope };
}

/** The held answer of `ask`, cut to the `asked` rows; `undefined` when it holds fewer than that. */
export function takeHeldRows(reads: HeldListReads, ask: HeldListAsk, asked: number): HeldListAnswer | undefined {
  const held = reads.take(ask);
  if (!held || held.asked < asked) return undefined;
  if (held.asked === asked) return held;
  return { ...held, asked, rows: held.rows.slice(0, asked), full: held.rows.length >= asked };
}

/** Per data source, the objects a list has shown rows of. */
const shownObjects = new WeakMap<HeldListReads, Set<string>>();

/**
 * Has a list of `resource` shown its rows before? Then the rows most likely
 * stand again within a few frames, and grey bars drawn for so short a wait
 * would only flash (objectstack#46560).
 */
export function hasShownRows(reads: HeldListReads | undefined, resource: string | undefined): boolean {
  return !!reads && !!resource && (shownObjects.get(reads)?.has(resource) ?? false);
}

/**
 * Hold the rows a list has just been answered. `appendedAfter` is the number of
 * rows already on screen when the answer is one more window of the same list:
 * it joins the held windows before it, under their age, or is not held.
 */
export function holdRows(reads: HeldListReads, ask: HeldListAsk, answer: HeldListAnswer, appendedAfter = 0): void {
  let shown = shownObjects.get(reads);
  if (!shown) shownObjects.set(reads, (shown = new Set()));
  shown.add(ask.resource);
  if (appendedAfter === 0) {
    reads.hold(ask, answer);
    return;
  }
  const before = reads.take(ask);
  if (!before || before.rows.length !== appendedAfter) return;
  reads.hold(ask, {
    ...answer,
    rows: [...before.rows, ...answer.rows],
    asked: appendedAfter + answer.asked,
    mark: { at: before.mark.at, writes: answer.mark.writes },
  });
}

/** Do two answers say the same rows? Then nothing on screen moves. */
export function sameRows(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Does a failed read leave the held rows standing? It does when it says nothing
 * about them: no answer came, or the server failed. A refusal, a rejected
 * query and an object that is gone are answers, and their panel is shown.
 */
export function failureKeepsRows(err: unknown): boolean {
  if (classifyLoadError(err) !== 'network') return false;
  const e = err as { httpStatus?: unknown; status?: unknown; statusCode?: unknown } | null | undefined;
  return ![e?.httpStatus, e?.status, e?.statusCode].some((status) => status === 404 || status === 410);
}
