// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D2, consequence 1] A save of a permission-set adjustment keeps
 * every stored cell the request leaves alone.
 *
 * `derivePermissionSetAdjustment` compares the edited set with the app's and
 * drops a cell equal to it. That is right for a cell the request sets back to
 * the app's value, and says nothing about a cell the row already holds: after
 * an app upgrade a stored cell may equal the app's value, and it is still the
 * customer's value. {@link keepStoredCells} puts those cells back into the
 * row, so only a request that is about them takes them out.
 *
 * ## Which requests take an equal cell out
 *
 *  - content equal to the app's whole set: restore all, the row is deleted;
 *  - content that changes no cell of the set in force: the clean-up request
 *    of the upgrade notices, which drops the cells equal to the app's;
 *  - an entry the app's set does not carry, left out of the edit: that
 *    entry's cells go, and every other stored cell stays.
 *
 * Every other request changes some cell, and the stored cells it does not
 * change stay as stored. `acknowledge` never comes here: it writes the stored
 * row again as it is.
 *
 * ## "Changes" is the edit against the set in force
 *
 * Whether the request changes a cell is its value in the edited set against
 * its value in the set in force, both read as the derivation reads them; the
 * derived cells, a comparison with the app's set, do not say it. The two
 * differ on a field the app's set does not name: an entry gives the cell it
 * does not spell its default (`readable: true`, `editable: false`), and with
 * no entry the field follows its object. So a kept entry of such a field also
 * spells each cell whose default is not what the edit says
 * ({@link spelledAsEdited}).
 */

import {
  PERMISSION_EXTENSION_OBJECT_CELLS,
  type PermissionExtensionParsed,
  type PermissionSetAdjustmentContentParsed,
} from '@objectstack/spec/security';
import { composePermissionSetDefinition } from './permission-set-adjustment.js';
import {
  fieldValuesIn,
  objectEntryValues,
  objectWidenings,
  type PermissionExtensionCells,
  type PermissionSetAdjustmentDerivation,
} from './permission-set-adjustment-diff.js';

type Definition = Record<string, unknown>;

const isRecord = (value: unknown): value is Definition =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const recordOf = (value: unknown): Definition => (isRecord(value) ? value : {});
const has = (map: unknown, key: string): boolean => Object.prototype.hasOwnProperty.call(recordOf(map), key);
const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? value.filter((n): n is string => typeof n === 'string') : []);

const FIELD_CELLS = ['readable', 'editable'] as const;
type FieldCell = (typeof FIELD_CELLS)[number];

/** One cell of a row, flat: a feature permission's value is whether the set holds it. */
interface RowCell {
  readonly kind: 'objects' | 'fields' | 'systemPermissions' | 'tabPermissions';
  readonly target: string;
  readonly cell: string;
  readonly value: unknown;
}

const addressOf = (c: RowCell): string => JSON.stringify([c.kind, c.target, c.cell]);

/** The cells a row names with a value (an explicit `undefined` is no cell). */
function cellsOf(row: PermissionExtensionCells): RowCell[] {
  const out: RowCell[] = [];
  for (const kind of ['objects', 'fields'] as const) {
    for (const [target, entry] of Object.entries(row[kind] ?? {})) {
      for (const [cell, value] of Object.entries(entry)) if (value !== undefined) out.push({ kind, target, cell, value });
    }
  }
  for (const target of row.systemPermissions?.add ?? []) out.push({ kind: 'systemPermissions', target, cell: '', value: true });
  for (const target of row.systemPermissions?.remove ?? []) out.push({ kind: 'systemPermissions', target, cell: '', value: false });
  for (const [target, value] of Object.entries(row.tabPermissions ?? {})) out.push({ kind: 'tabPermissions', target, cell: '', value });
  return out;
}

/** The row that names exactly `cells`. */
function rowOf(cells: readonly RowCell[]): PermissionExtensionCells {
  const row: {
    objects?: Record<string, Definition>; fields?: Record<string, Definition>;
    systemPermissions?: { add?: string[]; remove?: string[] }; tabPermissions?: Definition;
  } = {};
  for (const { kind, target, cell, value } of cells) {
    if (kind === 'systemPermissions') {
      const lists = (row.systemPermissions ??= {});
      (value === true ? (lists.add ??= []) : (lists.remove ??= [])).push(target);
    } else if (kind === 'tabPermissions') {
      (row.tabPermissions ??= {})[target] = value;
    } else {
      ((row[kind] ??= {})[target] ??= {})[cell] = value;
    }
  }
  return row as PermissionExtensionCells;
}

/** A cell's value in a set (the edited one, or the one in force), read as `derivePermissionSetAdjustment` reads it. */
function valueIn(set: Readonly<Definition>, { kind, target, cell }: Omit<RowCell, 'value'>): unknown {
  const objects = recordOf(set.objects);
  if (kind === 'objects') {
    const value = objectEntryValues(objects[target])[cell];
    return cell === 'readScope' || cell === 'writeScope' ? value : value === true;
  }
  if (kind === 'fields') return fieldValuesIn({ fields: recordOf(set.fields), objects }, target)[cell as FieldCell];
  if (kind === 'systemPermissions') return strings(set.systemPermissions).includes(target);
  return recordOf(set.tabPermissions)[target];
}

/** Does the edit change a cell of the set in force (module doc)? */
function changesACell(edited: Readonly<Definition>, inForce: Readonly<Definition>): boolean {
  const differs = (kind: RowCell['kind'], target: string, cell = ''): boolean =>
    valueIn(edited, { kind, target, cell }) !== valueIn(inForce, { kind, target, cell });
  for (const [kind, cells] of [['objects', PERMISSION_EXTENSION_OBJECT_CELLS], ['fields', FIELD_CELLS]] as const) {
    if (Object.keys(recordOf(inForce[kind])).some((target) => !has(edited[kind], target))) return true;
    if (Object.keys(recordOf(edited[kind])).some((target) => cells.some((cell) => differs(kind, target, cell)))) return true;
  }
  return [...strings(edited.systemPermissions), ...strings(inForce.systemPermissions)].some((n) => differs('systemPermissions', n))
    || [...Object.keys(recordOf(edited.tabPermissions)), ...Object.keys(recordOf(inForce.tabPermissions))].some((tab) => differs('tabPermissions', tab));
}

/**
 * The cells a kept entry of field `target`, which the app's set does not
 * name, must also spell to read as the edit says: each one `spelled` leaves
 * out whose default is not the edit's value.
 */
function spelledAsEdited(edited: Readonly<Definition>, target: string, spelled: ReadonlySet<string>): RowCell[] {
  const byDefault = fieldValuesIn({ fields: { [target]: {} }, objects: {} }, target);
  return FIELD_CELLS
    .map((cell): RowCell => ({ kind: 'fields', target, cell, value: valueIn(edited, { kind: 'fields', target, cell }) }))
    .filter((c) => !spelled.has(addressOf(c)) && c.value !== byDefault[c.cell as FieldCell]);
}

/**
 * The derivation of an edit, with every stored cell the request leaves alone
 * kept in the row (module doc). `inForce` is the set the derivation compared
 * the edit with, and `stored` the row it composes. The derivation's widenings
 * stand, except those of an entry it dropped and this keeps: that entry gives
 * what the edit says, not what the set gives without it.
 */
export function keepStoredCells(input: {
  readonly app: Readonly<Definition>;
  readonly inForce: Readonly<Definition>;
  readonly edited: PermissionSetAdjustmentContentParsed;
  readonly stored: PermissionExtensionParsed;
  readonly derivation: PermissionSetAdjustmentDerivation;
}): PermissionSetAdjustmentDerivation {
  const { app, inForce, edited, stored, derivation } = input;
  if (derivation.empty || !changesACell(edited, inForce)) return derivation;

  const requested = cellsOf(derivation.cells);
  const spelled = new Set(requested.map(addressOf));
  // An entry the edit leaves out is the customer's own (the derivation refused
  // one the app's set carries), and goes with its cells.
  const leftOut = (c: RowCell): boolean => (c.kind === 'objects' || c.kind === 'fields') && !has(edited[c.kind], c.target);
  const kept = cellsOf(stored).filter((c) => !spelled.has(addressOf(c)) && !leftOut(c) && valueIn(edited, c) === c.value);
  if (kept.length === 0) return derivation;
  for (const c of kept) spelled.add(addressOf(c));
  const unnamed = new Set(kept.filter((c) => c.kind === 'fields' && !has(app.fields, c.target)).map((c) => c.target));
  const completed = [...unnamed].flatMap((target) => spelledAsEdited(edited, target, spelled));

  const cells = rowOf([...requested, ...kept, ...completed]);
  const composed = composePermissionSetDefinition(app, { extend: stored.extend, package: stored.package, ...cells });
  // A kept cell holds the value the edit asks for, so this composes whenever
  // the derivation did. Were it not to, the save fails: never a row without them.
  if (!composed.ok) throw new Error(`The stored cells of permission set '${stored.extend}' cannot be kept: ${composed.reason}`);
  const keptEntry = (kind: 'objects' | 'fields', target: string): boolean =>
    !has(derivation.composed[kind], target) && has(composed.definition[kind], target);
  const widened = derivation.widened.filter((w) => !(w.kind === 'object' && keptEntry('objects', w.target))
    && !(w.kind === 'field' && keptEntry('fields', w.target) && w.to === undefined));
  for (const target of Object.keys(recordOf(composed.definition.objects))) {
    if (keptEntry('objects', target)) {
      widened.push(...objectWidenings(target, objectEntryValues(recordOf(inForce.objects)[target]), objectEntryValues(recordOf(edited.objects)[target])));
    }
  }
  return { ...derivation, cells, composed: composed.definition, widened };
}
