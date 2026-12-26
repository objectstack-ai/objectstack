/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { isEmptyValue, sameValue } from '../pickOverwriteRule.js';

type Row = Record<string, unknown>;

/** The id of a line the server already stores (`id`, `_id` or `recordId`), else `undefined`. */
export function lineIdOf(row: Row): unknown {
  return [row.id, row._id, row.recordId].find((v) => v != null && v !== '');
}

/** Every cell `line` holds reads the same in `saved`, and `line` holds something. */
function savedFrom(line: Row, saved: Row): boolean {
  const cells = Object.keys(line);
  return cells.some((name) => !isEmptyValue(line[name]))
    && cells.every((name) => sameValue(line[name], saved[name]) || (isEmptyValue(line[name]) && isEmptyValue(saved[name])));
}

/**
 * Which line each row object of one grid is (objectstack#45503). The lines are
 * drawn by this key, and a value that arrives late finds its line by it: what a
 * line's cells hold themselves (an upload under way, a file's name) stays with
 * the line when another one is added, moved or removed.
 *
 * A line keeps its key for as long as the grid draws it: while it is typed in,
 * when the host hands back a copy of it, and when its save gives it an id. The
 * key is kept here, by row object, and nothing is written into the row.
 */
export class LineKeys {
  private readonly keys = new WeakMap<Row, string>();
  private made = 0;
  private entryKey = this.make();

  private make(): string {
    this.made += 1;
    return String(this.made);
  }

  /** The key of the entry line an empty grid draws, and of the line its first value makes of it. */
  get entry(): string {
    return this.entryKey;
  }

  keyOf(row: Row): string | undefined {
    return this.keys.get(row);
  }

  set(row: Row, key: string): void {
    this.keys.set(row, key);
  }

  /** `next` is the line `row`, changed. */
  carry(row: Row, next: Row): Row {
    const key = this.keys.get(row);
    if (key !== undefined) this.keys.set(next, key);
    return next;
  }

  /**
   * Gives every one of `rows` its key. `before` is the lines as last drawn. A
   * row object seen for the first time is, in this order: the line with its id;
   * the line without an id that stood in its place, edited; the line that was
   * saved and came back with an id. Else it is a new line.
   */
  follow(before: readonly Row[], rows: readonly Row[]): void {
    if (rows.some((row) => !this.keys.has(row))) this.match(before, rows);
    // The entry line has become one of the lines: the next one is another line.
    if (rows.some((row) => this.keys.get(row) === this.entryKey)) this.entryKey = this.make();
  }

  private match(before: readonly Row[], rows: readonly Row[]): void {
    const taken = new Set(rows.map((row) => this.keys.get(row)));
    const byId = new Map<unknown, Row[]>();
    const unsaved = new Set<Row>();
    for (const line of before) {
      if (!this.keys.has(line) || taken.has(this.keys.get(line))) continue;
      const id = lineIdOf(line);
      if (id === undefined) unsaved.add(line);
      else byId.set(id, [...(byId.get(id) ?? []), line]);
    }
    rows.forEach((row, i) => {
      if (this.keys.has(row)) return;
      const id = lineIdOf(row);
      let line: Row | undefined;
      if (id !== undefined) {
        line = byId.get(id)?.shift() ?? [...unsaved].find((left) => savedFrom(left, row));
      } else if (before.length === rows.length && unsaved.has(before[i])) {
        line = before[i];
      }
      if (line) unsaved.delete(line);
      const key = line && this.keys.get(line);
      // A host's copy of the line the first value made of the entry line.
      const wasEntry = !line && id === undefined && before.length === 0 && rows.length === 1;
      this.keys.set(row, key ?? (wasEntry ? this.entryKey : this.make()));
    });
  }

  /** The React key of each of `rows`: its line's key, made different where the host hands one row in twice. */
  drawn(rows: readonly Row[]): string[] {
    const times = new Map<string, number>();
    return rows.map((row) => {
      const key = this.keys.get(row) ?? '';
      const time = times.get(key) ?? 0;
      times.set(key, time + 1);
      return time === 0 ? key : `${key}.${time}`;
    });
  }
}
