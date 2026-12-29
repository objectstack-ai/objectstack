/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * A RELATED COLUMN: a list column whose `field` is `<lookup>.<field>`, one
 * field of the record a reference field of the listed object points at.
 *
 * The server serves no dotted `$select`: one such name fails the whole list.
 * A related column is therefore requested through its lookup, which is
 * selected and expanded, and the related record arrives whole under the
 * lookup's key. The export door is the exception: it writes a related column
 * under its own name. Every surface that turns column names into a request
 * reads them through this module, so none of them spells that rule itself.
 */

import { REFERENCE_VALUE_TYPES, isMultiValueField, objectPermissionGrants, referenceTargetOf } from '@objectstack/spec/browser-safe';
import { columnIdentity } from './column-identity.js';
import { isObjectExportOffered } from './managedBy.js';
import { parentRelationshipFieldDef } from './parent-scope.js';
import type { FieldContainerLike } from './predicate-record.js';

/** A related column's two halves, and the object the second one belongs to. */
export interface RelatedColumn {
  /** The reference field of the listed object. */
  lookup: string;
  /** The field of the record it points at. */
  field: string;
  /** The object it points at. */
  target: string;
}

/**
 * The reference types a related column may start with. Not the expandable
 * family (`EXPANDABLE_FIELD_TYPES`): `user` points at a person, whose fields a
 * list does not offer, and `tree` at the listed object itself.
 */
const RELATED_COLUMN_HEAD_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail']);

/** The object holding user accounts. A lookup at it is refused like a `user` field. */
const USER_OBJECT = 'sys_user';

/** The object a field points at; `undefined` when it names none that can be read. */
function targetOf(def: unknown): string | undefined {
  try {
    return referenceTargetOf(def);
  } catch {
    // The spec's reader throws on a `reference` that is not a name. A column is
    // no place to report it: the field is not one a related column can follow.
    return undefined;
  }
}

/**
 * Read a column as a related one. `null` for every other column.
 *
 * A related column names exactly ONE relationship of the listed object, and
 * that relationship holds one record. `null` also when the object declares a
 * field under the whole dotted name, and when `fields` is not known: neither
 * can be told apart from a column of the object itself.
 *
 * The second half is NOT checked. Whether the target declares the field is a
 * question about another object's definition, which a caller building a request
 * does not hold and does not need.
 *
 * @param column - A column entry in any shape `columnIdentity` reads.
 * @param fields - The listed object's fields, as the Record or as the array.
 */
export function parseRelatedColumn(column: unknown, fields: FieldContainerLike): RelatedColumn | null {
  const name = columnIdentity(column);
  if (!name) return null;
  const dot = name.indexOf('.');
  if (dot <= 0 || dot === name.length - 1 || name.indexOf('.', dot + 1) !== -1) return null;
  if (parentRelationshipFieldDef(fields, name) !== undefined) return null;
  const lookup = name.slice(0, dot);
  const def = parentRelationshipFieldDef(fields, lookup);
  if (def === undefined || !RELATED_COLUMN_HEAD_TYPES.has(def.type) || isMultiValueField(def)) return null;
  const target = targetOf(def);
  if (target === undefined || target === USER_OBJECT) return null;
  return { lookup, field: name.slice(dot + 1), target };
}

/**
 * The field of the listed object a column makes a request READ.
 *
 *  - a column of the object itself: its own name;
 *  - a related column: its lookup;
 *  - a dotted name that starts at a declared field but is no related column (a
 *    list of records, a person, two hops): `undefined`, since no request can
 *    carry it and sending it would fail the rows of every other column;
 *  - a dotted name that starts at nothing the object declares, or any name
 *    while `fields` is not known: the name as written. That is a column a host
 *    joined on its own, and only its data source can judge it.
 *
 * Read access to a drawn column is asked of this name too: a related column is
 * readable only when its lookup is.
 */
export function columnRequestField(column: unknown, fields: FieldContainerLike): string | undefined {
  const name = columnIdentity(column);
  if (!name) return undefined;
  const dot = name.indexOf('.');
  if (dot <= 0 || parentRelationshipFieldDef(fields, name) !== undefined) return name;
  const related = parseRelatedColumn(name, fields);
  if (related) return related.lookup;
  return parentRelationshipFieldDef(fields, name.slice(0, dot)) === undefined ? name : undefined;
}

/** How long a list's toast names the columns its export left out. Longer than the default: it is read, not acted on. */
export const EXPORT_NOTICE_MS = 10_000;

/** What {@link columnExportFields} asks of the user's rights: the answers `usePermissions()` holds. */
export interface RelatedExportPermissions {
  effectiveObjects?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  checkField: (object: string, field: string, action: 'read') => boolean;
  getObjectApiOperations: (object: string) => readonly string[] | undefined;
}

/**
 * What a list knows of a related column's field: the part of the grid's
 * `RelatedColumnFace` read here. Anything but `ready` says that the related
 * object's definition is not in hand.
 */
export interface RelatedFieldKnown {
  status: 'pending' | 'ready' | 'unread';
  declared: boolean;
  def: { type?: unknown };
}

/** The columns an export goes without, by why. */
export interface RelatedColumnsLeftOut {
  /** The export door has nothing to write for them: no such field, or not one of a related record it serves. */
  notServed: readonly string[];
  /** The user holds no export permission on their object. */
  notPermitted: readonly string[];
  /** Their object's own API settings switch its export off, for everyone. */
  switchedOff: readonly string[];
}

/**
 * The columns a list hands the export door, in column order, and the ones it
 * keeps back because the door refuses a whole file that names one. A list
 * makes the file with the first and names the second
 * ({@link columnsLeftOutText}).
 *
 * The door serves a related column under its own name, so one is sent as it is
 * written: the file then carries the list's columns, not the lookup in their
 * place.
 *
 * Kept back is only what the definitions in hand settle. A related column whose
 * object is not read yet, or could not be read, is sent, and so is every column
 * while the listed object's `fields` are not known. The door judges those, and
 * {@link relatedColumnRefused} reads its answer.
 *
 * @param relatedColumn - What the list knows of a related column's field, `null` for any other column.
 */
export function columnExportFields(
  columns: readonly unknown[],
  fields: FieldContainerLike,
  relatedColumn: (name: string) => RelatedFieldKnown | null,
  permissions: RelatedExportPermissions,
): { fields: string[]; leftOut: RelatedColumnsLeftOut } {
  const sent: string[] = [];
  const leftOut = { notServed: [] as string[], notPermitted: [] as string[], switchedOff: [] as string[] };
  for (const column of columns) {
    const name = columnIdentity(column);
    if (!name) continue;
    const related = parseRelatedColumn(name, fields);
    const why = related === null
      ? isOwnColumn(name, fields) ? undefined : 'notServed'
      : isExportedField(relatedColumn(name)) ? exportRefusal(related, permissions) : 'notServed';
    (why ? leftOut[why] : sent).push(name);
  }
  return { fields: sent, leftOut };
}

/** Whether a column that is no related one is the listed object's own, or cannot be told while `fields` is not known. */
function isOwnColumn(name: string, fields: FieldContainerLike): boolean {
  return !name.includes('.')
    || parentRelationshipFieldDef(fields, name) !== undefined
    || Object.keys(fields ?? {}).length === 0;
}

/**
 * Whether the door writes this field of a related record: one its object
 * declares, and not itself a reference, whose value is an id. The related
 * record's own `id` is none of them, since objects seldom declare it.
 */
function isExportedField(known: RelatedFieldKnown | null): boolean {
  return known?.status !== 'ready' || (known.declared && !REFERENCE_VALUE_TYPES.has(String(known.def.type)));
}

/**
 * Why this user may read but not export the object of a related column;
 * `undefined` when the column is sent.
 *
 * The server's operation set of an object goes without `export` for both
 * reasons, so a user who holds the export permission is refused by the setting.
 *
 * An object the permission table does not name is sent, for the server to
 * judge, and so is a value the user may not read, which the server leaves empty.
 */
function exportRefusal(
  { target, field }: RelatedColumn,
  { effectiveObjects, checkField, getObjectApiOperations }: RelatedExportPermissions,
): 'notPermitted' | 'switchedOff' | undefined {
  // The server keys its objects lowercase.
  const held = effectiveObjects?.[target.toLowerCase()] ?? effectiveObjects?.[target];
  const grants = (verb: 'allowRead' | 'allowExport') =>
    objectPermissionGrants(held as Parameters<typeof objectPermissionGrants>[0], verb);
  if (!grants('allowRead') || !checkField(target, field, 'read')) return undefined;
  if (!grants('allowExport')) return 'notPermitted';
  return isObjectExportOffered(null, getObjectApiOperations(target)) ? undefined : 'switchedOff';
}

/** Why the export door refused a file for one of its columns, by the code it answers. */
const COLUMN_REFUSALS: ReadonlyMap<unknown, keyof RelatedColumnsLeftOut> = new Map([
  ['INVALID_FIELD', 'notServed'],
  ['EXPORT_NOT_PERMITTED', 'notPermitted'],
  ['OBJECT_API_DISABLED', 'switchedOff'],
  ['OBJECT_API_METHOD_NOT_ALLOWED', 'switchedOff'],
]);

/** The column the export door refused a file for, by why; `null` for any other failure. */
export function relatedColumnRefused(err: unknown): RelatedColumnsLeftOut | null {
  const { column, code } = (err ?? {}) as { column?: unknown; code?: unknown };
  const why = COLUMN_REFUSALS.get(code);
  if (typeof column !== 'string' || why === undefined) return null;
  return { notServed: [], notPermitted: [], switchedOff: [], [why]: [column] };
}

/**
 * What a list says of the columns its export goes without: one sentence for
 * each reason, `''` when there is none.
 *
 * @param made - Whether a file was made without them.
 * @param labelsOf - The columns' labels, joined as the reader's language does.
 */
export function columnsLeftOutText(
  { notServed, notPermitted, switchedOff }: RelatedColumnsLeftOut,
  made: boolean,
  t: (key: string, options: Record<string, string>) => string,
  labelsOf: (names: readonly string[]) => string,
): string {
  const reasons: string[] = [];
  const say = (names: readonly string[], key: string) => {
    if (names.length > 0) reasons.push(t(key, { columns: labelsOf(names) }));
  };
  say(notServed, made ? 'view.exportColumnsNotServed' : 'view.exportColumnsNothingToWrite');
  say(notPermitted, made ? 'view.exportColumnsLeftOut' : 'view.exportColumnsNotPermitted');
  say(switchedOff, 'view.exportColumnsSwitchedOff');
  if (reasons.length === 0) return '';
  return made ? reasons.join(' ') : t('view.exportNoFile', { reasons: reasons.join(' ') });
}

/**
 * The field names a column list asks a request for, in column order.
 *
 * The object's own columns are kept exactly as listed, a repeated one
 * included, so a list without a related column sends the request it always
 * sent. A related column adds its lookup once, and only when no own column
 * already names it.
 */
export function columnRequestFields(columns: readonly unknown[], fields: FieldContainerLike): string[] {
  const own = new Set<string>();
  for (const column of columns) {
    const name = columnIdentity(column);
    if (name && columnRequestField(name, fields) === name) own.add(name);
  }
  const added = new Set<string>();
  const names: string[] = [];
  for (const column of columns) {
    const name = columnIdentity(column);
    const requested = columnRequestField(name, fields);
    if (requested === undefined) continue;
    if (requested !== name) {
      if (own.has(requested) || added.has(requested)) continue;
      added.add(requested);
    }
    names.push(requested);
  }
  return names;
}

/** The objects the related columns of a list read from, each once, in column order. */
export function relatedColumnTargets(columns: readonly unknown[], fields: FieldContainerLike): string[] {
  const targets = new Set<string>();
  for (const column of columns) {
    const related = parseRelatedColumn(column, fields);
    if (related) targets.add(related.target);
  }
  return [...targets];
}

/**
 * What a row holds for a related column:
 *
 *  - `value`: the related record arrived. `value` is its field, `undefined`
 *    when the record carries no such key;
 *  - `none`: the lookup is empty, so there is no related record;
 *  - `refused`: the lookup names a record the server did not hand over.
 */
export type RelatedCell =
  | { state: 'value'; record: Record<string, unknown>; value: unknown }
  | { state: 'none' }
  | { state: 'refused' };

const NO_RELATED_RECORD: RelatedCell = { state: 'none' };
const REFUSED_RELATED_RECORD: RelatedCell = { state: 'refused' };

/**
 * Read a related column's value off a row of a list that asked for its lookup
 * expanded.
 *
 * The server answers such a lookup with the record, with nothing when the
 * field is empty, and with the bare id when the reader may not read the record.
 * It answers a deleted record's id the same way, on purpose, so `refused` covers
 * both. A lookup that declares its name visible is served as the name with
 * `readRefused: true` instead of the bare id; the name is all it serves, so
 * every other field of that record is refused as well.
 */
export function readRelatedCell(row: unknown, { lookup, field }: Pick<RelatedColumn, 'lookup' | 'field'>): RelatedCell {
  const held = row !== null && typeof row === 'object' ? (row as Record<string, unknown>)[lookup] : undefined;
  if (held === undefined || held === null || held === '') return NO_RELATED_RECORD;
  if (typeof held !== 'object' || Array.isArray(held)) return REFUSED_RELATED_RECORD;
  const record = held as Record<string, unknown>;
  if (record.readRefused === true) return REFUSED_RELATED_RECORD;
  return { state: 'value', record, value: record[field] };
}
