// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * card-pick.parent-lane — the lane a tracking or epic parent names for one of its children, read off the parent's
 * body. A sibling module of `card-pick.mjs` (`.claude/agents/os-dev.md`: a new concern in a file over 1,000 lines
 * goes to a sibling module). That file owns the parent READ (one per parent per run, the same read H74's triage-audit
 * exemption uses), the labels that make a parent a tracking or epic card (`PARENT_LABELS`), the seat grammar
 * (`parseSeat`) and the verdict; this file only reads the two places a parent body names a lane, and its cases live
 * in `card-pick.mjs`'s self-test. No entrypoint: nothing runs on import. ⛔ This file never imports `card-pick.mjs`,
 * which imports it.
 *
 * ## The two places a lane is written — `references/seat-lifecycle.md` 〈Epic 子树车道〉
 *
 * A topic is "the maintainer's parent card + its milestone table + the lane that owns it". The parent spells the
 * lane in two places, measured on the open `tracking` / `pm:epic` cards:
 *
 *   1. the HEADER — a line above the body's first heading carrying a `Lane:` field, either at the line's start or
 *      after the ` · ` separator: `Category ③ (maintainer-directed) · Source: maintainer · Lane: \`LANE@ACCOUNT\``,
 *      the value in backticks or bare, anything after it on the line ignored;
 *   2. the MILESTONE TABLE — a table whose header row has a `Lane` column and a `Child` (or `Card`) column; the row
 *      naming the child is the one whose child cell's FIRST `#N` reference is the child (a later reference in the
 *      cell, or one in the `Blocked-by` column, names some other card). A ditto mark (`〃`) repeats the lane of
 *      the row above.
 *
 * Both values are returned raw. Which one binds is the caller's: the row when it names a seat, else the header —
 * because a table's `Lane` column also carries work streams (`A frame`), labels (`area:cloud`, `domain:server`) and
 * `maintainer`, none of which is a seat. Code fences are stripped first, so a quoted body is a citation, never a
 * lane (`stripMarkdownCode`, the shared fence parser).
 */

import { stripMarkdownCode } from './check-half-states.mjs';

/** The header field's key, as the parent cards spell it. */
export const LANE_FIELD_KEY = 'Lane:';
/** The child column's header words, either one (`#41276` writes `Child`, `#41429` writes `Card`). */
export const CHILD_COLUMN_WORDS = Object.freeze(['child', 'card']);
/** The ditto mark a milestone table writes for "the lane of the row above". */
export const DITTO_MARKS = Object.freeze(['〃', '"', '″']);

const HEADING = /^[ \t]{0,3}#{1,6}[ \t]/;
const HEADER_FIELD = /(?:^|\s·\s)\s*Lane:\s*(?:`([^`\n]+)`|([^\s`·]+))/u;
const TABLE_RULE_CELL = /^:?-{3,}:?$/;

/** A cell's value with one pair of surrounding backticks dropped. Pure. */
const unquote = (cell) => {
  const v = String(cell ?? '').trim();
  const m = /^`([^`]*)`$/.exec(v);
  return (m ? m[1] : v).trim();
};

/** A markdown table row's cells, or null when the line is not one. Pure. */
function cellsOf(line) {
  const t = line.trim();
  if (!t.startsWith('|')) return null;
  const inner = t.endsWith('|') && t.length > 1 ? t.slice(1, -1) : t.slice(1);
  return inner.split('|').map((c) => c.trim());
}

/** The raw value of the first header `Lane:` field above the body's first heading, or null. Pure. */
export function headerLaneOf(body) {
  for (const line of stripMarkdownCode(body, { inline: false }).split('\n')) {
    if (HEADING.test(line)) return null;
    const m = HEADER_FIELD.exec(line);
    if (m) return (m[1] ?? m[2]).trim() || null;
  }
  return null;
}

/**
 * The raw lane of the milestone-table row naming `childNumber` (a ditto mark resolved to the row above), or null when
 * no table with a `Lane` and a child column names it. Pure.
 */
export function milestoneRowLaneOf(body, childNumber) {
  const want = Number(childNumber);
  if (!Number.isInteger(want)) return null;
  const lines = stripMarkdownCode(body, { inline: false }).split('\n');
  for (let i = 0; i + 1 < lines.length; i++) {
    const head = cellsOf(lines[i]);
    const rule = cellsOf(lines[i + 1]);
    if (!head || !rule || !rule.every((c) => TABLE_RULE_CELL.test(c))) continue;
    const words = head.map((c) => unquote(c).toLowerCase());
    const laneCol = words.indexOf('lane');
    const childCol = words.findIndex((w) => CHILD_COLUMN_WORDS.includes(w));
    if (laneCol === -1 || childCol === -1) continue;
    let above = null;
    for (let j = i + 2; j < lines.length; j++) {
      const cells = cellsOf(lines[j]);
      if (!cells) break;
      const raw = unquote(cells[laneCol]);
      const lane = DITTO_MARKS.includes(raw) ? above : raw || null;
      above = lane;
      const first = /(?:^|[^\w/])#(\d+)\b/.exec(cells[childCol] ?? '');
      if (first && Number(first[1]) === want) return lane;
    }
    i = i + 1;
  }
  return null;
}

/** Both raw lane values a parent body names for one child: `{ row, header }`, each a string or null. Pure. */
export function parentLaneValues(body, childNumber) {
  return { row: milestoneRowLaneOf(body, childNumber), header: headerLaneOf(body) };
}
