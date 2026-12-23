// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The rows of a State machine rule's transitions editor (`TransitionsField`),
 * and the stored map they stand for.
 *
 * The rule stores a map keyed by the source state, so a map cannot hold what an
 * author is in the middle of: a row with no source state yet, or two rows whose
 * source state is the same while one is being typed. The editor therefore edits
 * ROWS, each with an id of its own, and derives the map from them.
 */

export type Transitions = Record<string, string[]>;

export interface TransitionRow {
  /** The row's identity on screen. Never stored. */
  id: number;
  from: string;
  /** The targets as stored; `''` lets a user clear the field from this state. */
  to: string[];
  /** The typed text of the "Next states" box while it is being edited. */
  text?: string;
  /** Read from the map under the key `''`, so it goes back there; a new row with no source state does not. */
  storedBlank?: true;
}

let lastRowId = 0;

export function newRow(from = '', to: string[] = []): TransitionRow {
  return { id: ++lastRowId, from, to };
}

/** A row that has no source state yet: it stays on screen and is not stored. */
function isUnfinished(row: TransitionRow): boolean {
  return row.from === '' && !row.storedBlank;
}

/** A row's targets: its named next states, then `''` when `clearable`. */
export function rowTargets(named: string[], clearable: boolean): string[] {
  return clearable ? [...named, ''] : named;
}

/**
 * The map the rows stand for. Rows that share a source state are one entry
 * holding the targets of all of them: each row says "from here, these are
 * allowed", so together they allow every one, and none is lost.
 */
export function transitionsOf(rows: readonly TransitionRow[]): Transitions {
  const out = new Map<string, string[]>();
  for (const row of rows) {
    if (isUnfinished(row)) continue;
    const held = out.get(row.from);
    if (!held) {
      out.set(row.from, row.to);
      continue;
    }
    const all = new Set([...held, ...row.to]);
    out.set(row.from, rowTargets([...all].filter((s) => s !== ''), all.has('')));
  }
  return Object.fromEntries(out);
}

/** What a map says, whatever order its source states are in. */
export function transitionsKey(transitions: Transitions): string {
  return JSON.stringify(Object.entries(transitions).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * The rows for a map that changed from outside the editor. A row whose source
 * state is still there keeps its id, and its typed text while its targets did
 * not change; an unfinished row, which the map never held, stays.
 */
export function rowsFor(transitions: Transitions, previous: readonly TransitionRow[] = []): TransitionRow[] {
  const stored = Object.entries(transitions).map(([from, to]): TransitionRow => {
    const known = previous.find((r) => r.from === from && !isUnfinished(r));
    const row = known ?? newRow();
    return {
      id: row.id,
      from,
      to,
      ...(row.text !== undefined && JSON.stringify(row.to) === JSON.stringify(to) ? { text: row.text } : {}),
      ...(from === '' ? { storedBlank: true as const } : {}),
    };
  });
  return [...stored, ...previous.filter(isUnfinished)];
}
