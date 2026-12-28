// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * RELATED COLUMNS of the export door (`/data/:object/export`, both verbs): a
 * name in `fields` of the form `<lookup>.<field>`, one field of the record a
 * reference field of the exported object points at (`account.industry` on a deal).
 *
 * A related column is planned once, before the first byte: judged, given a
 * header and a cell type, and lowered to the expansion that reads it. From
 * there it is an ordinary column. {@link ExportColumnPlan.metaMap} holds it
 * under its dotted name with the related field's own metadata, and
 * {@link ExportColumnPlan.row} puts its value on the row under that name, so
 * the csv, xlsx and json writers format, colour and mark it by the rules they
 * have for the object's own fields.
 *
 * ## What a related column is
 *
 * The same form a list column takes: exactly one relationship, a single-valued
 * `lookup` or `master_detail` that does not point at a user, then a declared
 * field of its target that is not itself a reference. Every term is asked of
 * the spec's own vocabulary. The console's reader (`related-column.ts` in
 * `@object-ui/core`) and the lint rule (`relatedColumnRefusal` in
 * `@objectstack/lint`) hold the same form for their ends; neither package is
 * one this door can import.
 *
 * ## A name this caller may not see
 *
 * It is answered like a name that is not there (ADR-0106 D1), for the lookup
 * and for the related field alike:
 *
 *  - The door refuses a name that is not declared only to a caller who may read
 *    every declared field of the object it is looked up on. That caller learns
 *    nothing from the refusal. Everybody else gets an empty column.
 *  - The empty column is headed by the caller's own words, and neither the read
 *    nor the questions asked for it depend on which of the two it is.
 *  - A name the caller may read, of a kind no column takes, is refused.
 *
 * The answers of the security service decide. No answer counts as a no, and a
 * fault fails the request ({@link callerReads}).
 *
 * ## What the file may say about a value it does not hold
 *
 * Nothing. An empty related field, no related record and a related record the
 * caller may not read all leave the cell of an empty column: empty in csv and
 * xlsx, `null` in json.
 *
 * ## Whose export the file needs
 *
 * That of the exported object, and that of every object a related column reads
 * ({@link judgeRelatedExport}). Where a direct export of the related object
 * would be refused, by its own API settings (`enable.apiEnabled`,
 * `enable.apiMethods`) or by the caller's export permission, a caller who may
 * read the value is refused the whole file with that same answer. An empty
 * column reads no object, so it is never the reason of a refusal.
 */

import {
  buildFieldMetaMap,
  referenceFieldNames,
  type ExportCellMeta,
} from './export-format.js';
import { AuthzStoreUnavailableError, isAuthzStoreUnavailableError } from '@objectstack/core';
import { REFERENCE_VALUE_TYPES, isMultiValueField } from '@objectstack/spec/data';
import { SystemObjectName } from '@objectstack/spec/system';
import type { ISecurityService, SecurityContext } from '@objectstack/spec/contracts';

/** Between the two labels of a related column's header, as the list writes it. */
const LABEL_SEPARATOR = ' › ';

/** The reference types a related column may start with. */
const HEAD_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail']);

/** One relation's sub-read, in the canonical `expand` map. */
export interface ExportExpansion {
  object: string;
  fields?: string[];
}

/** One related column of the file. */
export interface RelatedExportColumn {
  /** Its dotted name, as the caller wrote it. */
  name: string;
  /** The reference field of the exported object. */
  lookup: string;
  /** The field of the record it points at. */
  field: string;
  /** The object it points at. */
  object: string;
}

/** Which fields of one object the caller may read. */
export interface CallerReads {
  field: (name: string) => boolean;
  /** Whether that is every one of `names`. */
  every: (names: Iterable<string>) => boolean;
}

/** What the export needs to know to write a file with related columns. */
export interface ExportColumnPlan {
  /** The related columns that are read, in the order the caller named them. */
  columns: readonly RelatedExportColumn[];
  /** The object's own cell metadata, plus every dotted column under its name. */
  metaMap: Map<string, ExportCellMeta>;
  /** The expansion that reads the written references and related fields, and nothing else. */
  expand: Record<string, ExportExpansion>;
  /** A read row with every dotted column's value under its name, `null` when it has none. */
  row: (row: Record<string, unknown>) => Record<string, unknown>;
}

/**
 * Plan the related columns of an explicit `fields=` list.
 *
 * `undefined` when it names none, or when the object's own fields are not known
 * (the raw path, which formats and judges nothing): the export then runs
 * exactly as it does without this module. `{ refused }` names the first dotted
 * column the door refuses, before it writes anything. A name this caller may
 * not see is planned as one that is not there: an empty column, which no other
 * part of the plan knows of.
 *
 * @param fields - The columns the caller named, in order.
 * @param metaMap - The exported object's cell metadata, target titles included.
 * @param exported - The exported object.
 * @param readTarget - Reads a related object's schema, in the request's language.
 * @param reads - What the caller may read of an object ({@link callerReads}).
 */
export async function planRelatedColumns(
  fields: readonly string[],
  metaMap: Map<string, ExportCellMeta>,
  exported: string,
  readTarget: (object: string) => Promise<unknown>,
  reads: (object: string) => Promise<CallerReads>,
): Promise<ExportColumnPlan | { refused: string } | undefined> {
  // A declared field may itself carry a dot; it is the object's own column.
  const dotted = [...new Set(fields)].filter((name) => name.includes('.') && !metaMap.has(name));
  if (dotted.length === 0 || metaMap.size === 0) return undefined;

  const targets = new Map<string, Map<string, ExportCellMeta>>();
  const targetOf = async (object: string): Promise<Map<string, ExportCellMeta>> => {
    let target = targets.get(object);
    if (!target) targets.set(object, (target = buildFieldMetaMap(await readTarget(object))));
    return target;
  };

  const out = new Map(metaMap);
  const related: RelatedExportColumn[] = [];
  const empty: string[] = [];
  const own = await reads(exported);
  for (const name of dotted) {
    const [lookup, field, ...rest] = name.split('.');
    const head = own.field(lookup) ? metaMap.get(lookup) : undefined;
    if (!head) {
      if (own.every(metaMap.keys())) return { refused: name };
      empty.push(name);
      out.set(name, { name, label: name.split('.').map(inWords).join(LABEL_SEPARATOR) });
      continue;
    }
    if (rest.length > 0 || !isRelatedHead(head)) return { refused: name };
    const target = await targetOf(head.reference);
    const its = await reads(head.reference);
    const tail = its.field(field) ? target.get(field) : undefined;
    if (tail ? REFERENCE_VALUE_TYPES.has(tail.type ?? '') : its.every(target.keys())) return { refused: name };
    if (tail) related.push({ name, lookup, field, object: head.reference });
    else empty.push(name);
    out.set(name, {
      ...tail,
      name,
      label: `${listLabel(lookup, head)}${LABEL_SEPARATOR}${tail ? listLabel(field, tail) : inWords(field)}`,
    });
  }

  const written = new Set(fields);
  const expand: Record<string, ExportExpansion> = {};
  for (const reference of referenceFieldNames(metaMap)) {
    const read = related.filter((column) => column.lookup === reference).map((column) => column.field);
    if (!written.has(reference) && read.length === 0) continue;
    const meta = metaMap.get(reference)!;
    const names = written.has(reference) ? namingFields(meta, await targetOf(meta.reference!)) : [];
    // The relation's `object` is its own name, as in every other expansion of this door.
    expand[reference] = names ? { object: reference, fields: [...new Set([...read, ...names])] } : { object: reference };
  }

  const row: ExportColumnPlan['row'] = (source) => {
    const target = { ...source };
    for (const { name, lookup, field } of related) target[name] = relatedValue(source?.[lookup], field);
    for (const name of empty) target[name] = null;
    return target;
  };
  return { columns: related, metaMap: out, expand, row };
}

/**
 * Judge the related columns by what a direct export of each object they read
 * answers this caller, once per object.
 *
 * The answer is the first column whose object the caller may not export, with
 * that refusal: the door sends it, naming the column, before it writes
 * anything. The caller may read the value of every column asked here, so the
 * refusal tells of nothing hidden.
 *
 * @param columns - The columns the plan reads ({@link ExportColumnPlan.columns}).
 * @param exported - The exported object, which the door judged already.
 * @param exportDenial - How a direct export of one object is refused, or `null`.
 */
export async function judgeRelatedExport<Denial>(
  columns: readonly RelatedExportColumn[],
  exported: string,
  exportDenial: (object: string) => Promise<Denial | null>,
): Promise<{ column: RelatedExportColumn; denial: Denial } | undefined> {
  for (const object of new Set(columns.map((column) => column.object))) {
    const denial = object === exported ? null : await exportDenial(object);
    if (denial) return { column: columns.find((column) => column.object === object)!, denial };
  }
  return undefined;
}

/** The sentence the door answers for a refused column. It states the form, never which part failed. */
export function relatedColumnRefusal(name: string): string {
  return `The "fields" query parameter names ${JSON.stringify(name)}, which is no column of this export. `
    + 'A dotted column is "<lookup>.<field>": a lookup or master_detail field of the object that holds one record '
    + 'and does not point at a user, then a declared field of that record which is not itself a reference.';
}

const READS_ALL: CallerReads = { field: () => true, every: () => true };
const READS_NOTHING: CallerReads = { field: () => false, every: () => false };

/**
 * What one caller may read of an object, by the security service's own answers,
 * asked once per object however many columns ask.
 *
 * Only a plain yes to the object and a list of its fields count. Where the
 * service gives no answer (`undefined`, a question it does not take), nothing
 * is readable: the name is then answered as one that is not there, which hands
 * nothing out. A service without `canReadObject` is asked `explain`, the
 * contract's fallback. With no service at all there are no permissions, and
 * everything is readable.
 *
 * Where the service fails, the answer rejects and the request fails with it
 * (ADR-0106 D6): an empty column would say that the value is empty. Every fault
 * is a `503`, as the one of the service that cannot be resolved is; its own
 * text and status say nothing true about the exported object, so they stay in
 * the log, under `cause`.
 */
export function callerReads(
  security: () => Promise<Partial<ISecurityService> | undefined>,
  context: SecurityContext | undefined,
): (object: string) => Promise<CallerReads> {
  const asked = new Map<string, Promise<CallerReads>>();
  const ask = async (object: string): Promise<CallerReads> => {
    try {
      const service = await security();
      if (!service) return READS_ALL;
      const reads = typeof service.canReadObject === 'function'
        ? await service.canReadObject(object, context)
        : (await service.explain?.({ object, operation: 'read' }, context))?.allowed;
      const fields = reads === true ? await service.getReadableFields?.(object, context) : undefined;
      if (!fields) return READS_NOTHING;
      const readable = new Set(fields);
      return {
        field: (name) => readable.has(name),
        every: (names) => [...names].every((name) => readable.has(name)),
      };
    } catch (fault) {
      throw isAuthzStoreUnavailableError(fault) ? fault : new AuthzStoreUnavailableError('security', fault);
    }
  };
  return (object) => {
    let answer = asked.get(object);
    if (!answer) asked.set(object, (answer = ask(object)));
    return answer;
  };
}

/**
 * A field's label as the list's header writes it: a field that declares none by
 * its name in words (`dock_no` as `Dock no`), as `relatedColumns.tsx` in
 * `@object-ui/plugin-grid` does.
 */
function listLabel(name: string, meta: ExportCellMeta): string {
  return meta.label || inWords(name);
}

function inWords(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1).replace(/_/g, ' ');
}

function isRelatedHead(meta: ExportCellMeta | undefined): meta is ExportCellMeta & { reference: string } {
  return !!meta?.type && HEAD_TYPES.has(meta.type)
    && !isMultiValueField({ type: meta.type, multiple: meta.multiple })
    && !!meta.reference && meta.reference !== SystemObjectName.USER;
}

/**
 * The target fields a written lookup cell is named from, or `undefined` when
 * they are not known and the record must be read whole: the cell then tries a
 * list of keys against whatever the record carries.
 */
function namingFields(meta: ExportCellMeta, target: Map<string, ExportCellMeta>): string[] | undefined {
  if (!meta.titleField || !target.has(meta.titleField)) return undefined;
  // The id is the cell's floor when the title is empty or withheld.
  return [...(meta.displayField && target.has(meta.displayField) ? [meta.displayField] : []), meta.titleField, 'id'];
}

/**
 * One field of an expanded lookup, `null` for every reason it has no value. A
 * record the caller may not read arrives as its bare id, or, where the lookup
 * declares its name visible, as that name with `readRefused: true`.
 */
function relatedValue(held: unknown, field: string): unknown {
  if (!held || typeof held !== 'object' || Array.isArray(held)) return null;
  const record = held as Record<string, unknown>;
  if (record.readRefused === true || !Object.prototype.hasOwnProperty.call(record, field)) return null;
  return record[field] ?? null;
}
