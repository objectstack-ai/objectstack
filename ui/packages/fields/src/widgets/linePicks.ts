/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A lookup pick on one line of a line-item grid, made in the grid or in the
 * line's full form: both fill the same cells by the same rules
 * (objectstack#46308), and the line remembers for both what earlier picks
 * filled, so either may replace what the other left.
 */
import { fieldStaticallyReadOnlyByHand } from '@object-ui/core';
import { booleanColumnsOf, isShownByDefault, lineIdOf, lineLockAtPick, sameNamedCopyTargets, type ColumnCurrencies, type GridColumn } from './GridField.js';
import { columnIsAway } from './columnsInView.js';
import type { AmountCurrency, LookupAutofillPair, PickTargetLock } from './lookupAutofill.js';
import { sameValue } from './pickOverwriteRule.js';

type Row = Record<string, any>;

/** The last pick of one lookup: the id it stored and what picks filled that the line still held. */
export interface LastPick {
  readonly id: unknown;
  readonly filled: Row;
}

/**
 * What a line remembers about its cells beyond their values, for the pick's
 * overwrite rule (objectstack#43252): `keptDefaults`, the cells a person set to
 * the very value the line started on, and `picks`, by lookup column, the id the
 * last pick on THIS line stored and what this line's picks filled into its cells
 * (`fillsAfterPick`). The line holds it, not the grid: the same record picked on
 * another line says nothing about who wrote this one's price. A symbol key, as
 * `UNTOUCHED_NEW_ROW` is: it travels with the line through a reorder and
 * reaches no write payload, and a line read from the server has none.
 */
const CELL_NOTES: unique symbol = Symbol('@object-ui/fields.cellNotes');
export interface CellNotes {
  readonly keptDefaults?: readonly string[];
  readonly picks?: Readonly<Record<string, LastPick>>;
}
export const cellNotesOf = (row: Row): CellNotes => (row as { [CELL_NOTES]?: CellNotes })[CELL_NOTES] ?? {};
export const withCellNotes = (patch: Row, notes: CellNotes): Row => Object.assign(patch, { [CELL_NOTES]: notes });

/** The values a line that is not saved yet started on and nobody confirmed; `null` on a stored line. */
export function untouchedDefaults(row: Row, newRowValues: Row | null | undefined): Row | null {
  if (!newRowValues || lineIdOf(row) !== undefined) return null;
  const kept = cellNotesOf(row).keptDefaults;
  return Object.fromEntries(Object.entries(newRowValues).filter(([name]) => !kept?.includes(name)));
}

/** What the grid around the line would judge the pick by. */
export interface LinePickHost {
  /** The grid's columns, those behind its column chooser included. */
  readonly columns: readonly GridColumn[];
  /** The defaults a new line starts on. */
  readonly newRowValues?: Row | null;
  /** The codes of the amounts that follow the document's currency, as it is now. */
  readonly columnCurrencies?: () => ColumnCurrencies | undefined;
  /** The child object's field definitions, for a lock no column carries. */
  readonly columnFields?: Readonly<Record<string, unknown>>;
  /** The lines as the server holds them. */
  readonly storedRows?: readonly Row[];
  /** The lines as they are now: a value on any of them keeps its column in the grid. */
  readonly lines?: readonly Row[];
  /** The document as it is now: a line's rule may read it as `parent`. */
  readonly parent?: () => Record<string, unknown> | undefined;
}

/** What a lookup of a line's full form reads beside its own pairs. */
export interface LinePick {
  /** The targets of its `lookupAutofill` the grid fills by name, not by a declared pair. */
  readonly copies: ReadonlySet<string>;
  readonly startedOn: () => Row | null;
  readonly last: () => LastPick | undefined;
  readonly picked: (pick: LastPick, written: Row) => void;
  /** The fields a rule locks on a stored line for a pick of `picked` over `values`, the form's. */
  readonly lockAt: (values: Row, picked: unknown) => PickTargetLock | undefined;
  /** The currency of an amount that follows the document's; `undefined` for any other. */
  readonly followedCurrency: (target: string) => AmountCurrency | undefined;
}

const LINE_PICK: unique symbol = Symbol('@object-ui/fields.linePick');

/** The line a host said this lookup is picked on, or `undefined` in any other form. */
export const linePickOf = (field: unknown): LinePick | undefined =>
  (field as { [LINE_PICK]?: LinePick } | null | undefined)?.[LINE_PICK];

/** One line open in its full form. */
export interface OpenLinePicks {
  /**
   * `def`, a field of the full form, filling what a pick in the grid fills: its
   * lookup gets the same-named columns as pairs beside the declared ones, so the
   * form's own rules for a pick (permission, lock, currency) judge them too.
   * Any field the grid does not pick in comes back as it is.
   */
  readonly stamp: <T extends object>(def: T, host: LinePickHost) => T;
  /** `values` as applied to the line, with what the picks in the form filled. */
  readonly appliedTo: (values: Row) => Row;
}

/** The picks of the full form of `row`, which go on from the ones made on the line before. */
export function openLinePicks(row: Row): OpenLinePicks {
  const notes = cellNotesOf(row);
  const picks: Record<string, LastPick> = { ...notes.picks };
  // A default a pick wrote over is nobody's no more: typed again, it is input.
  const replaced = new Map<string, unknown>();

  const stampFace = (face: Row, name: string, host: LinePickHost): Row => {
    const parent = host.parent?.();
    const columns = host.columns.filter((c) => isShownByDefault(c) && !columnIsAway(c, host.lines ?? [row], parent));
    const col = columns.find((c) => c.name === name);
    if (!col || col.type !== 'lookup' || col.multiple) return face;
    // The save leaves such a field out, so a pick fills none (objectstack#46429).
    const takesFill = (target: string) => !fieldStaticallyReadOnlyByHand(host.columnFields?.[target] as never);
    const pairs: readonly LookupAutofillPair[] = Array.isArray(face.lookupAutofill) ? face.lookupAutofill : [];
    const declared = pairs.filter((pair) => takesFill(pair.target));
    const copies = sameNamedCopyTargets(columns, col, pairs).filter(takesFill);
    if (copies.length + declared.length === 0) return declared.length < pairs.length ? { ...face, lookupAutofill: undefined } : face;
    const linePick: LinePick = {
      copies: new Set(copies),
      startedOn: () => {
        const defaults = untouchedDefaults(row, host.newRowValues);
        return defaults && Object.fromEntries(Object.entries(defaults).filter(([cell]) => !replaced.has(cell)));
      },
      last: () => picks[name],
      picked: (pick, written) => {
        picks[name] = pick;
        for (const cell of Object.keys(written)) replaced.set(cell, host.newRowValues?.[cell]);
      },
      lockAt: (values, picked) => lineLockAtPick({
        columns: host.columns,
        columnFields: host.columnFields,
        booleanColumns: booleanColumnsOf(host.columns),
        storedRows: host.storedRows,
        parent: host.parent?.(),
      }, { ...row, ...values }, name, picked),
      followedCurrency: (target) => {
        const codes = host.columnCurrencies?.();
        if (!codes || !Object.prototype.hasOwnProperty.call(codes, target)) return undefined;
        const code = codes[target];
        return code ? { kind: 'code', code } : { kind: 'unset' };
      },
    };
    return { ...face, lookupAutofill: [...copies.map((target) => ({ target, source: target })), ...declared], [LINE_PICK]: linePick };
  };

  return {
    stamp: (def, host) => {
      const { name, field } = def as { name?: unknown; field?: unknown };
      if (typeof name !== 'string') return def;
      if (!field || typeof field !== 'object') return stampFace(def as Row, name, host) as typeof def;
      const face = stampFace(field as Row, name, host);
      return face === field ? def : { ...def, field: face };
    },
    appliedTo: (values) => {
      if (replaced.size === 0 && Object.keys(picks).every((name) => picks[name] === notes.picks?.[name])) return values;
      const filled = Object.assign({}, ...Object.values(picks).map((pick) => pick.filled)) as Row;
      const typedAgain = [...replaced].filter(([cell, start]) =>
        start !== undefined && sameValue(values[cell], start) && !(cell in filled && sameValue(filled[cell], start)));
      return withCellNotes({ ...values }, {
        keptDefaults: [...new Set([...(notes.keptDefaults ?? []), ...typedAgain.map(([cell]) => cell)])],
        picks,
      });
    },
  };
}
