/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { startTransition, useEffect, useLayoutEffect, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';

/** Up to this many new rows are drawn at once, as every row was before. */
export const ROWS_AT_ONCE = 300;
/** Beyond it, this many arrive at a time. */
export const ROWS_PER_STEP = 100;

/**
 * The rows of a table that may grow by thousands in one go ("Show all" under a
 * document's lines, objectstack#46313). Drawn at once they hold the page for
 * seconds. Here they arrive in steps, and the page answers between two steps.
 *
 * Every row is on the page in the end, so find in page, a printed page and the
 * row menus have all of them. A step costs its own rows only: the rows already
 * drawn are handed to React as the same elements, which it passes over.
 *
 * A table that opens with its rows draws all of them at once: a list that
 * returns to where it was scrolled needs its height from the start.
 *
 * `atOnce` is for a table with keyboard cells: a key may move to any row, also
 * one that has not arrived, and the focus needs its cell on the page.
 *
 * `arrivingRef` tells the table that rows are still to come. What it reads off all
 * of its rows (the column sizes) waits for the last one, or every step would
 * cost the whole table again. `more` stands after the drawn rows meanwhile, for
 * the reader who gets to the end before the last row does.
 */
export function RowsInSteps({ rows, atOnce, arrivingRef, more }: { rows: ReactElement[]; atOnce: boolean; arrivingRef: RefObject<boolean>; more: ReactNode }) {
  const total = rows.length;
  const [state, setState] = useState({ drawn: total, total });
  let { drawn } = state;
  if (state.total !== total || (atOnce && drawn < total)) {
    const waiting = state.drawn < state.total;
    drawn = atOnce || (!waiting && total - state.total <= ROWS_AT_ONCE) ? total : Math.min(state.drawn, total);
    setState({ drawn, total });
  }
  const waiting = drawn < total;

  // A child's layout effect runs before its table's, which reads this.
  useLayoutEffect(() => {
    arrivingRef.current = waiting;
    return () => { arrivingRef.current = false; };
  }, [arrivingRef, waiting]);

  useEffect(() => {
    if (!waiting) return;
    // A task of its own, so that the browser paints and answers first.
    const next = setTimeout(() => startTransition(() => {
      setState((s) => ({ ...s, drawn: Math.min(s.drawn + ROWS_PER_STEP, s.total) }));
    }), 0);
    return () => clearTimeout(next);
  }, [waiting, drawn, total]);

  useEffect(() => {
    if (!waiting) return;
    // The paper gets every row, not the ones that have arrived.
    const drawAll = () => flushSync(() => setState((s) => ({ ...s, drawn: s.total })));
    window.addEventListener('beforeprint', drawAll);
    return () => window.removeEventListener('beforeprint', drawAll);
  }, [waiting]);

  return <>{waiting ? rows.slice(0, drawn) : rows}{waiting ? more : null}</>;
}
