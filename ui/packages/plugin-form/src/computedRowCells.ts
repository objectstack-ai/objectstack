/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
 * {@link settleRows} is a fixpoint of itself: a line it returned comes back as
 * the same object, so a host may run it after every change of its rows. A
 * stored line (one with an id) is never touched.
 */

import { COMPUTED_CELLS, HOST_FILLED_CELLS, hostFilledCells } from '@object-ui/fields';
import {
  expressionDefaultFields,
  resolveCreateDefaults,
  type CreateDefaultsFacts,
  type CreateDefaultsSchema,
} from './expressionDefaults';
import { idOf } from './masterDetailTx';
import { isSameStoredValue, sanitizeFormData } from './sanitize';

type Row = Record<string, any>;

const HELD_CELLS: unique symbol = Symbol('@object-ui/plugin-form.heldCells');

/** What the lines of one collection are worked out from. */
export interface RowDefaultsInput {
  readonly childSchema: CreateDefaultsSchema | null | undefined;
  /** The child's reference to the parent, unknown until the parent is saved. */
  readonly relationshipField?: string;
  readonly facts: CreateDefaultsFacts;
  /** The collection's columns, those behind the column chooser included: only their cells are filled. */
  readonly columns: ReadonlyArray<{ readonly name: string; readonly computed?: boolean; readonly expr?: unknown }>;
  /**
   * May this person set the field on an insert? The server refuses the whole
   * save for a key they may not set, whatever its value, so such a cell is left
   * to the server's own default. Absent: nobody to ask, as on every form.
   */
  readonly canCreate?: (fieldName: string) => boolean;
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
  const own = hostFilledCells(row);
  const held = new Set(heldCells(row));
  for (const name of names) {
    // Somebody's: it holds a value the form did not write, or did and is changed.
    if (!(name in own) && (name in marked || !isEmptyCell(row[name]))) held.add(name);
  }
  const answers = answersFor(without(row, Object.keys(own)), input);
  const drawn = new Set(input.columns.map((column) => column.name));
  const computed = input.columns.filter((column) => column.computed && column.expr).map((column) => column.name);
  const next: Row = { ...row };
  const filled: Record<string, unknown> = {};
  let moved = false;
  for (const name of names) {
    if (held.has(name) || !(name in own || drawn.has(name))) continue;
    if (input.canCreate && !input.canCreate(name)) {
      if (name in own) {
        delete next[name];
        moved = true;
      }
      continue;
    }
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

/** {@link settleRow} over a collection; `rows` itself when every line stands. */
export function settleRows<T extends Row>(rows: T[], input: RowDefaultsInput): T[] {
  const names = expressionDefaultFields(input.childSchema);
  if (names.length === 0) return rows;
  let changed = false;
  const next = rows.map((row) => {
    const settled = settleRow(row, names, input) as T;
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
 * Which fields the line's full form answers for: those it draws and this
 * person may change in it. It hands back no other field, by the payload filter
 * every form writes through ({@link sanitizeFormData}), and it draws no field
 * the object declares `hidden`.
 */
export function editorAnswersFor(
  childSchema: CreateDefaultsSchema | null | undefined,
  formFields: readonly unknown[] | undefined,
  canEdit: ((fieldName: string) => boolean) | undefined,
): (fieldName: string) => boolean {
  const drawn = formFields?.length ? new Set(formFields) : null;
  return (name) =>
    (drawn?.has(name) ?? true) &&
    childSchema?.fields?.[name]?.hidden !== true &&
    name in sanitizeFormData({ [name]: null }, childSchema, { canEdit });
}

/**
 * A line after its full form was applied: `values` over the line. The form
 * leaves an emptied computed default out of `values`, so the line's own cells
 * of that kind go first; and a value that is the default is the form's, as it
 * was in the editor. For a field `editorAnswers` refuses ({@link
 * editorAnswersFor}), nothing in `values` means nothing, and the line keeps its
 * cell and whose it is.
 */
export function rowAfterEditor(
  row: Row,
  values: Row,
  input: RowDefaultsInput,
  editorAnswers: (fieldName: string) => boolean = () => true,
): Row {
  const all = idOf(row) != null ? [] : expressionDefaultFields(input.childSchema);
  const names = all.filter((name) => editorAnswers(name) && (input.canCreate?.(name) ?? true));
  if (names.length === 0) return { ...row, ...values };
  const kept = (name: string): boolean => !names.includes(name);
  const own = hostFilledCells(row);
  const next: Row = { ...row, ...Object.fromEntries(names.filter((name) => name in row).map((name) => [name, null])), ...values };
  const filled: Record<string, unknown> = Object.fromEntries(Object.entries(own).filter(([name]) => kept(name)));
  const held: string[] = heldCells(row).filter(kept);
  const given = without(next, [...names, ...Object.keys(filled)]);
  for (const name of names) {
    const answer = answersFor(given, input)[name];
    if (answer !== undefined && isSameStoredValue(next[name] ?? null, answer)) filled[name] = answer;
    else if (!isEmptyCell(next[name])) {
      held.push(name);
      given[name] = next[name];
    } else if (answer !== undefined) held.push(name);
  }
  return Object.assign(next, { [HOST_FILLED_CELLS]: filled, [HELD_CELLS]: held });
}
