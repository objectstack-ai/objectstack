/**
 * Which columns a line grid has right now, by each column's own `visibleWhen`
 * (objectstack#46538). In its own file because `./GridField.js` is exported by
 * name from the package entry and this is internal: the grid and the pick of a
 * line's full form read it.
 */
import { evalFieldPredicate } from '@object-ui/core';
import type { GridColumn } from './GridField.js';
import { isEmptyValue } from './pickOverwriteRule.js';

type Row = Readonly<Record<string, unknown>>;

/** Does the cell hold something a person would miss? An unticked box does not. */
const holdsValue = (c: GridColumn, row: Row): boolean =>
  !isEmptyValue(row[c.name]) && !(c.type === 'boolean' && row[c.name] === false);

/**
 * Has the grid left the column out? Only when its `visibleWhen` is known to be
 * FALSE and no line holds a value in it: a value is never taken out of view.
 *
 * The predicate is asked once for the grid and reads the header as `parent`.
 * A header that has not been read (absent, or without a single key) answers
 * nothing, and neither does a predicate that cannot be evaluated: the column
 * then shows, as a field of the record form does.
 *
 * A `computed` column goes by its predicate alone. Its value is worked out from
 * the other cells, so it would hold itself in view on every filled line. An
 * `expr` without `computed` is typed into like any cell, so its values count.
 */
export function columnIsAway(c: GridColumn, rows: readonly Row[], parent: Readonly<Record<string, unknown>> | undefined): boolean {
  if (c.visibleWhen == null || !parent || Object.keys(parent).length === 0) return false;
  const visible = evalFieldPredicate(c.visibleWhen, {}, true, undefined, { parent }, { context: `visibleWhen of column '${c.name}'` });
  if (visible) return false;
  return !!c.computed || !rows.some((row) => holdsValue(c, row));
}
