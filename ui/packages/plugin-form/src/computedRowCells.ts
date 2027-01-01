/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The computed defaults of a NEW line in a line grid (objectstack#44589): the
 * line's half of what `computedDefaults.ts` of `@object-ui/components` does for
 * a form, by the same rules. A cell shows the default its child object
 * declares, follows the cells the expression reads, and is somebody's from the
 * first change on, also when that change emptied it.
 *
 * The line carries whose cell is whose, so it holds through a reorder, a copy
 * and a paste: `HOST_FILLED_CELLS` (`@object-ui/fields`) names the cells the
 * form filled, which the grid reads for a pick, and `HELD_CELLS` those somebody
 * changed. Both are symbol keys and reach no payload.
 *
 * A field the person may not set is filled the same (objectstack#45672), as the
 * line carries such a field's fixed default: an amount over the line, and the
 * total over the lines, then count what the server will store. The write leaves
 * the field out all the same (`toWritable` in `masterDetailTx.ts`): the server
 * refuses the whole save for a key the person may not set, and fills it itself.
 *
 * A line added before its object's schema was read gets that object's FIXED
 * defaults here too, once the schema answers (objectstack#45891): each cell
 * still empty then takes its default, and a cell that holds a value is kept.
 *
 * {@link settleRows} is a fixpoint of itself: a line it returned comes back as
 * the same object, so a host may run it after every change of its rows. A
 * stored line (one with an id) is never touched.
 */

import { COMPUTED_CELLS, holdsNoInput, HOST_FILLED_CELLS, hostFilledCells, UNTOUCHED_NEW_ROW } from '@object-ui/fields';
import {
  expressionDefaultFields,
  resolveCreateDefaults,
  type CreateDefaultsFacts,
  type CreateDefaultsSchema,
} from './expressionDefaults';
import { operandsOf } from './deriveMasterDetail';
import { idOf } from './masterDetailTx';
import { isSameStoredValue, sanitizeFormData } from './sanitize';
import { withHeldFiles } from './formFiles';

type Row = Record<string, any>;

const HELD_CELLS: unique symbol = Symbol('@object-ui/plugin-form.heldCells');

/** Marks a new line made while its object's fixed defaults were still unknown. */
const AWAITS_DEFAULTS: unique symbol = Symbol('@object-ui/plugin-form.awaitsDefaults');

/** What the lines of one collection are worked out from. */
export interface RowDefaultsInput {
  readonly childSchema: CreateDefaultsSchema | null | undefined;
  /** The child's reference to the parent, unknown until the parent is saved. */
  readonly relationshipField?: string;
  readonly facts: CreateDefaultsFacts;
  /**
   * The collection's columns, those behind the column chooser included: only
   * their cells, and the ones their `expr` reads, are filled. A host leaves out
   * a column the person may not read, and the `expr` of one that reads such a
   * field (`servedColumns`), so no value is worked out here that they may not see.
   */
  readonly columns: ReadonlyArray<{ readonly name: string; readonly computed?: boolean; readonly expr?: unknown }>;
  /**
   * May this person set the field on an insert? A cell they may not is always
   * the form's: nobody can have changed it. Absent: nobody to ask, as on every form.
   */
  readonly canCreate?: (fieldName: string) => boolean;
  /**
   * The fixed defaults a new line starts on, by field name; `null` while the
   * child schema has not answered. Absent: the host adds no line before it has.
   */
  readonly startsOn?: Readonly<Record<string, unknown>> | null;
  /**
   * The first look at the lines since `startsOn` is known: every new line there
   * is was added before (objectstack#46101). One added on the page as it was
   * drawn without the defaults can land in the same commit as they do, so no
   * look in between marked it.
   */
  readonly addedBefore?: boolean;
  /** Re-work the line's computed columns after a fill. */
  readonly recompute?: (row: Row) => Row;
}

const isEmptyCell = (v: unknown): boolean =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

const heldCells = (row: Row): readonly string[] => (row as { [HELD_CELLS]?: readonly string[] })[HELD_CELLS] ?? [];

const without = (row: Row, names: readonly string[]): Row => {
  const out = { ...row };
  for (const name of names) delete out[name];
  return out;
};

/** What the insert of this line would store in the cells `given` leaves out. */
function answersFor(given: Row, { childSchema, relationshipField, facts }: RowDefaultsInput): Record<string, unknown> {
  return resolveCreateDefaults(childSchema, sanitizeFormData(given, childSchema), {
    ...facts,
    unknownFields: relationshipField ? [relationshipField] : [],
  });
}

/** `row` with its computed defaults shown and up to date; `row` itself when they are. */
function settleRow(row: Row, names: readonly string[], input: RowDefaultsInput): Row {
  if (idOf(row) != null) return row;
  const marked = (row as { [HOST_FILLED_CELLS]?: Record<string, unknown> })[HOST_FILLED_CELLS] ?? {};
  const refused = names.filter((name) => input.canCreate && !input.canCreate(name));
  const own = new Set([...Object.keys(hostFilledCells(row)), ...refused]);
  const held = new Set(heldCells(row).filter((name) => !refused.includes(name)));
  for (const name of names) {
    // Somebody's: it holds a value the form did not write, or did and is changed.
    if (!own.has(name) && (name in marked || !isEmptyCell(row[name]))) held.add(name);
  }
  const answers = answersFor(without(row, [...own]), input);
  const counted = new Set(input.columns.flatMap((column) => [column.name, ...operandsOf(column.expr)]));
  const computed = input.columns.filter((column) => column.computed && column.expr).map((column) => column.name);
  const next: Row = { ...row };
  const filled: Record<string, unknown> = {};
  let moved = false;
  for (const name of names) {
    if (held.has(name) || !(name in marked || counted.has(name))) continue;
    const answer = answers[name] ?? null;
    if (!isEmptyCell(answer)) filled[name] = answer;
    if (isSameStoredValue(row[name] ?? null, answer)) continue;
    next[name] = answer;
    moved = true;
  }
  const noted = (row as { [COMPUTED_CELLS]?: readonly string[] })[COMPUTED_CELLS] ?? [];
  const sameNotes =
    (Object.keys(filled).length === 0 || (noted.length === computed.length && computed.every((name) => noted.includes(name)))) &&
    held.size === heldCells(row).length &&
    Object.keys(filled).length === Object.keys(marked).length &&
    Object.keys(filled).every((name) => name in marked && isSameStoredValue(marked[name], filled[name]));
  if (!moved && sameNotes) return row;
  Object.assign(next, { [HOST_FILLED_CELLS]: filled, [HELD_CELLS]: [...held], [COMPUTED_CELLS]: computed });
  return moved && input.recompute ? input.recompute(next) : next;
}

/**
 * `row` with the fixed defaults it was added too early to start on. A line that
 * held nobody's input is then as Add makes it with the schema at hand:
 * untouched, so no save writes it and no total counts it.
 */
function withLateDefaults(row: Row, { startsOn, addedBefore, relationshipField, recompute }: RowDefaultsInput): Row {
  if (startsOn === undefined || idOf(row) != null) return row;
  const { [AWAITS_DEFAULTS]: awaits, ...line } = row as Row & { [AWAITS_DEFAULTS]?: true };
  if (startsOn === null) return awaits ? row : { ...row, [AWAITS_DEFAULTS]: true };
  if (!awaits && !addedBefore) return row;
  const late = Object.fromEntries(Object.entries(startsOn).filter(([name]) => isEmptyCell(row[name])));
  const started: Row = { ...line, ...late, ...(holdsNoInput(row, relationshipField) ? { [UNTOUCHED_NEW_ROW]: true } : {}) };
  return recompute ? recompute(started) : started;
}

/** {@link withLateDefaults}, then {@link settleRow}, over a collection; `rows` itself when every line stands. */
export function settleRows<T extends Row>(rows: T[], input: RowDefaultsInput): T[] {
  const names = expressionDefaultFields(input.childSchema);
  if (names.length === 0 && input.startsOn === undefined) return rows;
  let changed = false;
  const next = rows.map((row) => {
    const started = withLateDefaults(row, input);
    const settled = (names.length === 0 ? started : settleRow(started, names, input)) as T;
    if (settled !== row) changed = true;
    return settled;
  });
  return changed ? next : rows;
}

/**
 * A new line as the values its full form opens on. The form works the computed
 * defaults out itself, so it is not handed the line's: a cell nobody changed is
 * left out, and one somebody emptied is an explicit blank.
 */
export function rowForEditor(row: Row, childSchema: CreateDefaultsSchema | null | undefined): Row {
  if (idOf(row) != null) return row;
  const own = hostFilledCells(row);
  const held = heldCells(row);
  const out = { ...row };
  for (const name of expressionDefaultFields(childSchema)) {
    if (name in own || (isEmptyCell(row[name]) && !held.includes(name))) delete out[name];
    else if (isEmptyCell(row[name])) out[name] = null;
  }
  return out;
}

/**
 * A line after its full form was applied: `values` over the line. A key the
 * form left out says nothing by itself: the field may be out of its layout,
 * locked, or hidden by a rule or a closed group. So the line keeps that cell
 * and whose it is, unless `isEmptied`, the editor's own record, says somebody
 * emptied it there. A value that is the default is the form's, as it was in
 * the editor. A file the line holds keeps its name: the form hands back its id
 * alone (objectstack#47744).
 */
export function rowAfterEditor(
  row: Row,
  editorValues: Row,
  input: RowDefaultsInput,
  isEmptied: (fieldName: string) => boolean,
): Row {
  const values: Row = withHeldFiles(editorValues, row, input.childSchema?.fields);
  const all = idOf(row) != null ? [] : expressionDefaultFields(input.childSchema);
  if (all.length === 0) return { ...row, ...values };
  const names = all.filter((name) => (!isEmptyCell(values[name]) || isEmptied(name)) && (input.canCreate?.(name) ?? true));
  const kept = (name: string): boolean => !names.includes(name);
  const next: Row = { ...row, ...without(values, all.filter((name) => isEmptyCell(values[name]))) };
  for (const name of names) if (isEmptyCell(values[name])) next[name] = null;
  const filled: Record<string, unknown> = Object.fromEntries(Object.entries(hostFilledCells(row)).filter(([name]) => kept(name)));
  const held: string[] = heldCells(row).filter(kept);
  const given = without(next, [...names, ...Object.keys(filled)]);
  for (const name of names) {
    const answer = answersFor(given, input)[name];
    if (answer !== undefined && isSameStoredValue(next[name], answer)) filled[name] = answer;
    else {
      held.push(name);
      if (!isEmptyCell(next[name])) given[name] = next[name];
    }
  }
  return Object.assign(next, { [HOST_FILLED_CELLS]: filled, [HELD_CELLS]: held });
}
