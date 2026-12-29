/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The picker half of `@objectstack/spec`'s `lookupFilters` comparand
 * `{ $record: 'path' }` — a value of the RECORD BEING EDITED, which the picker
 * puts in place of the reference before the candidate query leaves the
 * browser (`LookupFilterRecordReferenceSchema` in `field.zod.ts` states the
 * contract; this module is its one reader).
 *
 * Invariants:
 * - A path is a field of the edited record (`quote_date`) or one lookup hop
 *   from it (`account.cb_market`).
 * - The picker resolves a reference only where its host SAYS a single record
 *   is being edited: a record form stamps that on the field it hands the
 *   widget (`withRecordBeingEdited`), and a line grid on the lookup columns
 *   derived from its child object, where the record is the line. Every other
 *   host — a bulk action over selected rows, an action's parameter dialog,
 *   inline edit on a record page — leaves every `{ $record }` entry out,
 *   whatever values it passes the widget: the values such a host passes are
 *   not the record the author's path names.
 * - One more reader, before the widget: an action param's OWN entries
 *   (`ActionParamSchema.lookupFilters`) read the one row the dialog was
 *   opened on, as served, and are resolved by the dialog's resolver through
 *   {@link actionParamLookupFilters} — this module's {@link resolveLookupFilters},
 *   never a second copy. The field entries such a param borrows still name a
 *   record being edited and stay unresolved, so the picker leaves them out.
 * - Only a stamp `withRecordBeingEdited` issued counts. The key written as
 *   data — on a document's form field, an action's params — is no stamp, so
 *   no host is opted in by what it is handed.
 * - An entry whose referenced value is empty — null, unset, `''`, a hop whose
 *   lookup is unset — is left out of the query, the rule an unset `dependsOn`
 *   parent follows.
 * - Under a scalar comparison, a path through or to a multi-valued field —
 *   the record or the hop's row holds a list there (`accounts.cb_market`
 *   through a `multiple: true` lookup, `tags`, `account.markets`) — has no
 *   single value to compare, the spec's rule
 *   (`LookupFilterRecordReferenceSchema`): its entry is left out, never sent
 *   with the list as a scalar comparand, and a development build says so once
 *   per path.
 * - Under `notIn` the path must END at a list, and the whole list is sent
 *   ("none of these"); a single value there is left out and said the same way.
 *   An empty list leaves the entry out, which offers what "none of nobody"
 *   offers.
 * - A `dependsOn` entry that names a line's relationship to its header reads
 *   the header's id the same way ({@link dependsOnValue}): a line not saved
 *   yet does not hold it.
 * - A line's hop through the relationship to its header reads the header as
 *   its host holds it, unsaved values included (`withLineHeader`), whether or
 *   not the line is saved. Any other hop reads the stored row.
 * - A hop whose row cannot be read is left out the same way: the picker
 *   narrows the choice only, and the save is the server's to judge.
 * - ⛔ No `{ $record }` value ever reaches the wire: `lookupFiltersToRecord`
 *   drops one that was never resolved.
 */
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { SchemaRendererContext } from '@object-ui/react';
import { referenceTargetOf } from '@objectstack/spec/browser-safe';
import type { Field as SpecField, LookupFilterRecordReference } from '@objectstack/spec/data';

/** One authored `lookupFilters` entry, typed by reference to the spec row. */
export type LookupFilterEntry = NonNullable<SpecField['lookupFilters']>[number];

/**
 * The key a record form stamps on a lookup field whose `lookupFilters` read
 * `{ $record }`, the host's statement that a single record is being edited
 * here. Its value names the object each hop's lookup points at
 * (`{ hopObjects: { account: 'account' } }`): a widget receives one field,
 * not the object it is drawn for, so it could not otherwise name the object
 * to read `account`'s row from. The same hand-off shape as
 * `FOLLOWED_PARENT_OBJECT_KEY` (`currency.ts`) and `FORM_OBJECT_KEY`.
 *
 * ⛔ Opt-in: a widget whose field carries no stamp resolves no `{ $record }`.
 * ⛔ Only a stamp {@link withRecordBeingEdited} issued counts: a value under
 * this key that arrived as data (a document's form field, an action's params)
 * is not one, whatever its shape, so no host can be opted in by what it is
 * handed.
 */
export const RECORD_BEING_EDITED_KEY = 'recordBeingEdited';

/**
 * Every stamp {@link withRecordBeingEdited} issued. Membership is what makes a
 * stamp the form's statement rather than a document's: nothing parsed from
 * JSON is ever in it. A copy of the field def keeps the stamp it carries, so
 * the stamp survives every spread between the form and the widget.
 */
const ISSUED_STAMPS = new WeakSet<object>();

/** What a record form stamps under {@link RECORD_BEING_EDITED_KEY}. */
export interface RecordBeingEdited {
  hopObjects: Readonly<Record<string, string>>;
  /** The hop rows the host holds itself, by lookup: a line's header ({@link withLineHeader}). */
  hopRows?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

/** One `{ $record }` hop: the lookup on the edited record and the field read on its target. */
export interface RecordReferenceHop {
  via: string;
  field: string;
}

/** Is `value` a `{ $record: path }` comparand? Shape only, as the spec's refinement reads it. */
export function isRecordReference(value: unknown): value is LookupFilterRecordReference {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.prototype.hasOwnProperty.call(value, '$record');
}

function recordPath(value: unknown): string | undefined {
  if (!isRecordReference(value)) return undefined;
  const path = (value as { $record?: unknown }).$record;
  return typeof path === 'string' && path !== '' ? path : undefined;
}

/** Does any entry read the edited record? */
export function readsRecord(filters: readonly LookupFilterEntry[] | undefined): boolean {
  return !!filters?.some((f) => isRecordReference(f?.value));
}

/** The one-hop paths the entries name, one per distinct `via.field`. */
export function recordReferenceHops(filters: readonly LookupFilterEntry[] | undefined): RecordReferenceHop[] {
  const hops: RecordReferenceHop[] = [];
  const seen = new Set<string>();
  for (const f of filters ?? []) {
    const path = recordPath(f?.value);
    const dot = path ? path.indexOf('.') : -1;
    if (!path || dot < 0 || seen.has(path)) continue;
    seen.add(path);
    hops.push({ via: path.slice(0, dot), field: path.slice(dot + 1) });
  }
  return hops;
}

const isRow = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

const holds = (row: Readonly<Record<string, unknown>> | undefined, field: string): boolean =>
  !!row && Object.prototype.hasOwnProperty.call(row, field);

/** Empty by the `dependsOn` gate's own test. */
function isEmptyValue(v: unknown): boolean {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
}

/**
 * A related record as the query compares it: an expanded row collapses to its id.
 * The one rule for every candidate filter that reads a value of the host record —
 * a `{ $record }` comparand here and a `dependsOn` parent in `LookupField`.
 */
export function collapseReference(v: unknown): unknown {
  if (!isRow(v) || v instanceof Date) return v;
  return v.id ?? v._id ?? v;
}

/** The id a record's lookup holds — bare, or under an expanded row. */
function referencedId(v: unknown): string | undefined {
  const id = collapseReference(v);
  if (typeof id === 'string' && id !== '') return id;
  if (typeof id === 'number') return String(id);
  return undefined;
}

/**
 * `def` stamped under {@link RECORD_BEING_EDITED_KEY}: the statement of a
 * record form, or of a line grid for its line, that the widget is drawn for a
 * single record being edited, with the object each `{ $record }` hop's lookup
 * references (read off `fields`, the edited object's field map). `def` itself
 * when its filters read no record. Only a host that edits one record calls this.
 *
 * A hop's object is the spec's `referenceTargetOf` — the one arbiter the
 * `$record` path rule of the object linter also asks — so a hop through a
 * field whose target the type fixes (`user` → `sys_user`, with no
 * `reference` written) is named like one through a `lookup`.
 */
export function withRecordBeingEdited<T extends object>(
  def: T,
  fields: Readonly<Record<string, unknown>> | null | undefined,
): T {
  const filters = (def as { lookupFilters?: LookupFilterEntry[] }).lookupFilters;
  if (!readsRecord(filters)) return def;
  const hopObjects: Record<string, string> = {};
  for (const { via } of recordReferenceHops(filters)) {
    const target = referenceTargetOf(fields?.[via]);
    if (target) hopObjects[via] = target;
  }
  const stamp: RecordBeingEdited = Object.freeze({ hopObjects: Object.freeze(hopObjects) });
  ISSUED_STAMPS.add(stamp);
  return { ...def, [RECORD_BEING_EDITED_KEY]: stamp };
}

/** The header a line is entered under, as its host has it: `field` is the line's relationship to it. */
export interface LineHeader {
  field: string;
  record: Readonly<Record<string, unknown>>;
}

/** The `dependsOn` of a lookup or person `def`, when it names `field`. */
function dependsOnNaming(def: unknown, field: string): object | undefined {
  const entries = (def as { dependsOn?: unknown } | null | undefined)?.dependsOn;
  if (!Array.isArray(entries) || !referenceTargetOf(def)) return undefined;
  return entries.some((e) => (typeof e === 'string' ? e : e?.field) === field) ? entries : undefined;
}

/**
 * The fields of the header that the `{ $record }` entries of the lookups
 * `defs` read through their relationship `field`; `id` where an entry, or a
 * `dependsOn`, names the relationship itself.
 */
export function headerFieldsRead(defs: Iterable<unknown>, field: string): string[] {
  const names = new Set<string>();
  for (const def of defs) {
    if (dependsOnNaming(def, field)) names.add('id');
    const filters = (def as { lookupFilters?: unknown } | null | undefined)?.lookupFilters;
    if (!Array.isArray(filters)) continue;
    for (const entry of filters as LookupFilterEntry[]) {
      const path = recordPath(entry?.value);
      if (path === field) names.add('id');
      else if (path?.startsWith(`${field}.`)) names.add(path.slice(field.length + 1));
    }
  }
  return [...names];
}

/** What a lookup whose filters read no record is stamped over: it has no hop to name. */
const NO_HOPS: RecordBeingEdited = Object.freeze({ hopObjects: Object.freeze({}) });

/** The last stamp {@link withLineHeader} issued over a stamp or a `dependsOn`, so equal header values keep one identity. */
const HEADER_STAMPS = new WeakMap<object, { key: string; stamp: RecordBeingEdited }>();

/**
 * `def`, a stamped lookup of a line, with the header its host holds: a path
 * through `header.field` then reads that record, unsaved values included, and
 * a line not saved yet reads it too. Only the header fields the filters name
 * travel, with its id. A field the header does not hold is read off the stored
 * header by that id. `def` itself when it carries no stamp or reads no header.
 *
 * A lookup whose filters read no record carries no stamp, and gets one here
 * when its `dependsOn` names the header. One whose filters do read a record
 * and that no host stamped stays as it is.
 */
export function withLineHeader<T extends object>(def: T, header: LineHeader | undefined): T {
  const scoped = header && dependsOnNaming(def, header.field);
  const base = readRecordBeingEdited(def)
    ?? (scoped && !readsRecord((def as { lookupFilters?: LookupFilterEntry[] }).lookupFilters) ? NO_HOPS : undefined);
  const names = base && header ? headerFieldsRead([def], header.field) : [];
  if (!base || !header || names.length === 0) return def;
  const row: Record<string, unknown> = {};
  for (const name of new Set(['id', ...names])) {
    if (holds(header.record, name)) row[name] = header.record[name] ?? null;
  }
  const key = JSON.stringify([header.field, row]);
  // One per lookup: every unstamped one shares `NO_HOPS`.
  const issuedFor = base === NO_HOPS && scoped ? scoped : base;
  let issued = HEADER_STAMPS.get(issuedFor);
  if (issued?.key !== key) {
    const hopRows = Object.freeze({ [header.field]: Object.freeze(row) });
    issued = { key, stamp: Object.freeze({ hopObjects: base.hopObjects, hopRows }) };
    ISSUED_STAMPS.add(issued.stamp);
    HEADER_STAMPS.set(issuedFor, issued);
  }
  return { ...def, [RECORD_BEING_EDITED_KEY]: issued.stamp };
}

/**
 * The record-being-edited stamp a form put on `field`, or `undefined` when
 * none did. A value under the key that {@link withRecordBeingEdited} did not
 * issue is no stamp.
 */
export function readRecordBeingEdited(field: unknown): RecordBeingEdited | undefined {
  const value = (field as Record<string, unknown> | null | undefined)?.[RECORD_BEING_EDITED_KEY];
  if (!isRow(value) || !ISSUED_STAMPS.has(value)) return undefined;
  return value as unknown as RecordBeingEdited;
}

/**
 * The value of a `dependsOn` parent on the record being edited. A line not
 * saved yet does not hold its header; the host names it, as for a
 * `{ $record }` path to the relationship itself.
 */
export function dependsOnValue(
  record: Readonly<Record<string, unknown>>,
  parent: string,
  edited: RecordBeingEdited | undefined,
): unknown {
  const own = record[parent];
  return isEmptyValue(own) ? edited?.hopRows?.[parent]?.id : own;
}

/** The one operator whose `{ $record }` names a list (`LookupFilterRecordReferenceSchema`, Operator). */
const RECORD_LIST_OPERATOR = 'notIn';

/**
 * What a path ends at, as the entry's operator compares it: under
 * `takesList` the whole list, each member collapsed like a single value and
 * the empty ones dropped; otherwise the one value. `undefined` when it is
 * empty, or the wrong one of the two (`where` says which in a development
 * build).
 */
function comparandAt(held: unknown, path: string, where: string, takesList: boolean): unknown {
  if (Array.isArray(held)) {
    if (!takesList) return warnMultiValuedPath(path, `${where} holds a list`);
    const members = held.map(collapseReference).filter((m) => !isEmptyValue(m));
    return members.length > 0 ? members : undefined;
  }
  const v = collapseReference(held);
  if (isEmptyValue(v)) return undefined;
  return takesList ? warnSingleValuedPath(path, `${where} holds one value`) : v;
}

/**
 * The comparand a `{ $record }` path names, or `undefined` when it is empty,
 * cannot be read, or is not what the operator takes (a list under a scalar
 * comparison, one value under `notIn` — `takesList`). `hopRows` holds the rows
 * read for each hop's lookup, by `via`, and those the host holds
 * (`RecordBeingEdited.hopRows`); a hop in neither reads the row the record
 * itself holds expanded.
 */
function readRecordPath(
  path: string,
  record: Readonly<Record<string, unknown>>,
  hopRows: Readonly<Record<string, Record<string, unknown> | undefined>>,
  takesList: boolean,
): unknown {
  const dot = path.indexOf('.');
  if (dot < 0) {
    const own = record[path];
    // A line not saved yet does not hold its header; the host names it.
    return comparandAt(isEmptyValue(own) ? hopRows[path]?.id : own, path, `"${path}"`, takesList);
  }
  const via = path.slice(0, dot);
  const field = path.slice(dot + 1);
  const held = record[via];
  if (Array.isArray(held)) return warnMultiValuedPath(path, `the lookup "${via}" holds a list of records`);
  const row = holds(hopRows[via], field) ? hopRows[via] : isRow(held) ? held : undefined;
  if (!row) return undefined;
  return comparandAt(row[field], path, `"${field}" on the "${via}" row`, takesList);
}

/**
 * `filters` with every `{ $record }` value replaced by the value it names on
 * `record` — the whole list under `notIn`, one value under any other operator
 * — and every entry whose value is empty, unreadable or the wrong one of the
 * two left out.
 * Literal entries pass through untouched, in order.
 */
export function resolveLookupFilters(
  filters: readonly LookupFilterEntry[],
  record: Readonly<Record<string, unknown>>,
  hopRows: Readonly<Record<string, Record<string, unknown> | undefined>> = {},
): LookupFilterEntry[] {
  const out: LookupFilterEntry[] = [];
  for (const f of filters) {
    if (!isRecordReference(f.value)) {
      out.push(f);
      continue;
    }
    const path = recordPath(f.value);
    const value = path ? readRecordPath(path, record, hopRows, f.operator === RECORD_LIST_OPERATOR) : undefined;
    if (value !== undefined) out.push({ ...f, value });
  }
  return out;
}

/**
 * The `lookupFilters` an action param's picker sends: the borrowed field's
 * entries as they stand, then the param's own (`ActionParamSchema.lookupFilters`)
 * with each `{ $record }` value read off `row`, the one record the dialog was
 * opened on, as served — so a leaf of an `attachedOnRead` block the row carries
 * (`viewer.reassign_refused_user_ids`) reads like a hop the record holds
 * expanded. No hop row is read here: a path whose hop the row holds as an id is
 * left out.
 *
 * - No `row` (a bulk action, a dispatch with no record): every `{ $record }`
 *   entry of the param is left out; its literal entries stay.
 * - An empty value is left out, the rule every `{ $record }` follows, which is
 *   what offers every candidate when the served value says "no one".
 * - The field's own `{ $record }` entries are not read: they name a record
 *   being edited, which the dialog does not hold, so the unstamped picker
 *   leaves them out.
 * - A param with no entries of its own answers `fieldFilters` itself.
 */
export function actionParamLookupFilters(
  fieldFilters: unknown[] | undefined,
  paramFilters: readonly LookupFilterEntry[] | undefined,
  row: Readonly<Record<string, unknown>> | undefined,
): unknown[] | undefined {
  if (!paramFilters?.length) return fieldFilters;
  return [...(fieldFilters ?? []), ...resolveLookupFilters(paramFilters, row ?? {})];
}

const warned = new Set<string>();

/**
 * The development-build warning for an entry left out of the candidate query,
 * said once per `key`: the picker then offers more than the author wrote —
 * visible here rather than only as a wider list.
 */
function warnLeftOut(key: string, path: string, reason: string): void {
  if ((globalThis as { process?: { env?: { NODE_ENV?: string } } }).process?.env?.NODE_ENV === 'production') return;
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[LookupField] lookupFilters { $record: "${path}" } is left out of the candidate query: ${reason}`);
}

/** Said once per hop whose row cannot be read. */
function warnUnreadableHop(via: string, field: string, object: string | undefined): void {
  const path = `${via}.${field}`;
  warnLeftOut(
    `hop:${path}`,
    path,
    object
      ? `no data source here can read ${object} rows.`
      : `the record holds "${via}" as an id, and this host did not name the object it points at `
        + `(a record form stamps it with withRecordBeingEdited).`,
  );
}

/**
 * Said once per path through or to a multi-valued field; answers `undefined`,
 * the value such a path resolves to.
 */
function warnMultiValuedPath(path: string, where: string): undefined {
  warnLeftOut(
    `multi:${path}`,
    path,
    `the path is multi-valued — ${where} — and a scalar comparison takes a single value. `
      + 'Point it at a single-valued field, or compare with "notIn" for "none of these".',
  );
  return undefined;
}

/** Said once per `notIn` path that ends at one value; answers `undefined`, the value such a path resolves to. */
function warnSingleValuedPath(path: string, where: string): undefined {
  warnLeftOut(
    `single:${path}`,
    path,
    `the path is single-valued — ${where} — and "notIn" takes a list. Compare one value with "ne".`,
  );
  return undefined;
}

interface HopSource {
  findOne?: (resource: string, id: string, params?: Record<string, unknown>) => Promise<unknown>;
}

/** One hop read the record currently calls for: the row of `object` with id `id`. */
interface HopRead {
  via: string;
  object: string;
  id: string;
  fields: string[];
  key: string;
}

/**
 * Read the rows the `{ $record }` hops of `filters` need, once per lookup id:
 * the target's hop fields alone. A hop the record already holds expanded, one
 * the host holds (`heldRows`), an unset lookup, and a hop whose object no form
 * stamped are not read. The answer carries the host's rows over the read ones.
 *
 * `pending` is true while a read the record calls for has not landed, so the
 * caller holds its candidate query and sends it once, with the value in it.
 */
export function useRecordHopRows(
  filters: readonly LookupFilterEntry[] | undefined,
  record: Readonly<Record<string, unknown>>,
  hopObjects: Readonly<Record<string, string>> | undefined,
  dataSource: unknown,
  heldRows?: RecordBeingEdited['hopRows'],
): { rows: Readonly<Record<string, Record<string, unknown> | undefined>>; pending: boolean } {
  const ctx = useContext(SchemaRendererContext);
  const source = (dataSource ?? ctx?.dataSource) as HopSource | null | undefined;
  const canRead = typeof source?.findOne === 'function';

  const reads: HopRead[] = [];
  const byVia = new Map<string, HopRead>();
  for (const { via, field } of recordReferenceHops(filters)) {
    if (holds(heldRows?.[via], field)) continue;
    const held = isEmptyValue(record[via]) ? heldRows?.[via]?.id : record[via];
    if (isRow(held) && holds(held, field)) continue;
    const object = hopObjects?.[via];
    const id = referencedId(held);
    if (id !== undefined && (!object || !canRead)) warnUnreadableHop(via, field, object);
    if (!object || id === undefined || !canRead) continue;
    const existing = byVia.get(via);
    if (existing) {
      existing.fields.push(field);
      continue;
    }
    const read: HopRead = { via, object, id, fields: [field], key: '' };
    byVia.set(via, read);
    reads.push(read);
  }
  for (const read of reads) read.key = `${read.object}\u0000${read.id}\u0000${read.fields.join(',')}`;
  // The reads as one primitive: the effect below keys on it, never on an array identity.
  const readsKey = reads.map((r) => `${r.via}\u0001${r.key}`).join('\u0002');

  // Answers are keyed by object, id and fields, so one that lands after the
  // record moved on is kept for that key and never read for another.
  const [answers, setAnswers] = useState<Record<string, Record<string, unknown> | null>>({});
  const requested = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!readsKey || !source?.findOne) return;
    for (const entry of readsKey.split('\u0002')) {
      const [, key] = entry.split('\u0001');
      if (requested.current.has(key)) continue;
      requested.current.add(key);
      const [object, id, fields] = key.split('\u0000');
      const settle = (row: Record<string, unknown> | null) => {
        if (mounted.current) setAnswers((a) => ({ ...a, [key]: row }));
      };
      source.findOne(object, id, { $select: ['id', ...fields.split(',')] }).then(
        (row) => settle(isRow(row) ? row : null),
        () => settle(null),
      );
    }
  }, [readsKey, source]);

  const rows: Record<string, Record<string, unknown> | undefined> = { ...heldRows };
  let pending = false;
  for (const read of reads) {
    if (!(read.key in answers)) {
      pending = true;
      continue;
    }
    const answer = answers[read.key];
    if (answer) rows[read.via] = { ...answer, ...heldRows?.[read.via] };
  }
  const rowsKey = JSON.stringify(rows);
  // Stable across renders that read the same rows (AGENTS.md #10: keyed on the payload).
  const stableRows = useMemo(() => JSON.parse(rowsKey) as typeof rows, [rowsKey]);
  return { rows: stableRows, pending };
}
