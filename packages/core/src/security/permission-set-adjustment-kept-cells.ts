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
 */

import type { PermissionExtensionParsed, PermissionSetAdjustmentContentParsed } from '@objectstack/spec/security';
import { composePermissionSetDefinition } from './permission-set-adjustment.js';
import {
  fieldValuesIn,
  objectEntryValues,
  type PermissionExtensionCells,
  type PermissionSetAdjustmentDerivation,
} from './permission-set-adjustment-diff.js';

type Definition = Record<string, unknown>;

const isRecord = (value: unknown): value is Definition =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const recordOf = (value: unknown): Definition => (isRecord(value) ? value : {});
const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? value.filter((n): n is string => typeof n === 'string') : []);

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

/** The app's value of a cell, read as `derivePermissionSetAdjustment` reads it. */
function appValueOf(app: Readonly<Definition>, { kind, target, cell }: RowCell): unknown {
  const objects = recordOf(app.objects);
  if (kind === 'objects') {
    const value = objectEntryValues(objects[target])[cell];
    return cell === 'readScope' || cell === 'writeScope' ? value : value === true;
  }
  if (kind === 'fields') return fieldValuesIn({ fields: recordOf(app.fields), objects }, target)[cell as 'readable' | 'editable'];
  if (kind === 'systemPermissions') return strings(app.systemPermissions).includes(target);
  return recordOf(app.tabPermissions)[target];
}

/**
 * The derivation of an edit, with every stored cell equal to the app's value
 * that the request leaves alone kept in the row (module doc). `stored` is the
 * row the difference was worked out against. The set in force after the save
 * grants what `derivation` says it grants, so its widenings stand.
 */
export function keepStoredCells(input: {
  readonly app: Readonly<Definition>;
  readonly edited: PermissionSetAdjustmentContentParsed;
  readonly stored: PermissionExtensionParsed;
  readonly derivation: PermissionSetAdjustmentDerivation;
}): PermissionSetAdjustmentDerivation {
  const { app, edited, stored, derivation } = input;
  if (derivation.empty) return derivation;

  const requested = cellsOf(derivation.cells);
  const requestedValues = new Map(requested.map((c) => [addressOf(c), c.value]));
  const equal: RowCell[] = [];
  const differing: RowCell[] = [];
  for (const c of cellsOf(stored)) (appValueOf(app, c) === c.value ? equal : differing).push(c);

  // An entry only the customer's row carries, left out of the edit. One the
  // app's set carries and the edit leaves out was refused before this.
  const leftOut = (c: RowCell): boolean => (c.kind === 'objects' || c.kind === 'fields')
    && !Object.prototype.hasOwnProperty.call(recordOf(app[c.kind]), c.target)
    && !Object.prototype.hasOwnProperty.call(recordOf(edited[c.kind]), c.target);
  const changesACell = equal.some(leftOut)
    || differing.length !== requested.length
    || differing.some((c) => requestedValues.get(addressOf(c)) !== c.value);
  if (!changesACell) return derivation;

  const kept = equal.filter((c) => !requestedValues.has(addressOf(c)) && !leftOut(c));
  if (kept.length === 0) return derivation;
  const cells = rowOf([...requested, ...kept]);
  const composed = composePermissionSetDefinition(app, { extend: stored.extend, package: stored.package, ...cells });
  // A kept cell holds the value the edit asks for, so this composes whenever
  // the derivation did. Were it not to, the save fails: never a row without them.
  if (!composed.ok) throw new Error(`The stored cells of permission set '${stored.extend}' cannot be kept: ${composed.reason}`);
  return { ...derivation, cells, composed: composed.definition };
}
