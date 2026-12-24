// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44246] Writers of one row that cannot lock it wait in line, inside this
 * process, from the read their new number is judged on until their statement
 * is done.
 *
 * ⛔ The line is not the guard. The statement compares the field with the
 * number that was judged (`writeIncrement`), and that holds against every
 * writer, in this process or another. The line only saves attempts that would
 * lose the compare: without it 234 of 240 changes were refused with 40 callers
 * of one row and 32 ms per round trip, although there was stock for all.
 *
 * So a write may always go on without its turn, and does in two cases:
 *
 * - it waited {@link INCREMENT_LINE_WAIT_MS}: the compare decides;
 * - it is made by a hook of a write that is in a line itself. Waiting there
 *   could be waiting for its own caller, or for a hook that waits for it.
 *
 * One line per driver instance (one database of one environment) and row. A
 * row's entry goes away with the last writer in it.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { IDataDriver } from '@objectstack/spec/contracts';

/** The longest a write waits for its turn. 40 callers of one row, at 32 ms per round trip, take about 3 s in all. */
export const INCREMENT_LINE_WAIT_MS = 10_000;

/** By driver, the end of each row's line. */
const linesOf = new WeakMap<IDataDriver, Map<string, Promise<void>>>();

/** The write the running code was called under, and the writes around that one. `held`: it has its turn now. */
interface Enclosing { held: boolean; outer: Enclosing | undefined }
const enclosing = new AsyncLocalStorage<Enclosing>();

function insideATurn(): boolean {
  for (let write = enclosing.getStore(); write; write = write.outer) if (write.held) return true;
  return false;
}

/** One write's place in the line of its row. */
export interface IncrementPlace {
  /** Wait for the turn. Called once, right before the read the new number is judged on. */
  enter(): Promise<void>;
  /** Let the next writer in: after the statement, before the after hooks and the roll-ups. */
  leave(): void;
  /** Run the write's body, and leave whatever way it ends. */
  around<T>(body: () => Promise<T>): Promise<T>;
}

export function incrementPlace(driver: IDataDriver, object: string, id: unknown, waitMs: number = INCREMENT_LINE_WAIT_MS): IncrementPlace {
  const place: Enclosing = { held: false, outer: enclosing.getStore() };
  let leave = (): void => {};
  return {
    async enter() {
      if (insideATurn()) return;
      const lines = linesOf.get(driver) ?? new Map<string, Promise<void>>();
      linesOf.set(driver, lines);
      const row = JSON.stringify([object, String(id)]);
      const ahead = lines.get(row);
      const mine = new Promise<void>((resolve) => {
        leave = () => { place.held = false; resolve(); };
      });
      // A write that gave up waiting is still in the line, so those behind it wait for the ones ahead of it too.
      const end = ahead ? ahead.then(() => mine) : mine;
      lines.set(row, end);
      void end.then(() => { if (lines.get(row) === end) lines.delete(row); });
      if (ahead) await settledOrAfter(ahead, waitMs);
      place.held = true;
    },
    leave: () => leave(),
    async around(body) {
      try {
        return await enclosing.run(place, body);
      } finally {
        leave();
      }
    },
  };
}

function settledOrAfter(turn: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    void turn.then(() => { clearTimeout(timer); resolve(); });
  });
}

/** How many rows have a line on this driver now. For the tests: a line that never empties is a leak. */
export function rowsInLine(driver: IDataDriver): number {
  return linesOf.get(driver)?.size ?? 0;
}
