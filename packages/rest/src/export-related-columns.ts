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
 * ## What the file may say about a value it does not hold
 *
 * Nothing (ADR-0106 D1). An empty related field, no related record, a related
 * record the caller may not read and a related field the caller may not read
 * all leave the same cell: empty in csv and xlsx, `null` in json. The header is
 * the same in every case too.
 *
 * ## Whose export the file needs
 *
 * That of the exported object, and that of every object a related column reads
 * ({@link judgeRelatedExport}). Where a direct export of the related object
 * would be refused, by its own API settings (`enable.apiEnabled`,
 * `enable.apiMethods`) or by the caller's export permission, a caller who may
 * read it is refused the whole file with that same answer. A caller who may not
 * read it is never refused: the refusal would say more than an empty cell does.
 */

import {
  buildFieldMetaMap,
  referenceFieldNames,
  type ExportCellMeta,
} from './export-format.js';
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

/** What the export needs to know to write a file with related columns. */
export interface ExportColumnPlan {
  /** The related columns, in the order the caller named them. */
  columns: readonly RelatedExportColumn[];
  /** The object's own cell metadata, plus every related column under its dotted name. */
  metaMap: Map<string, ExportCellMeta>;
  /** The expansion that reads the written references and related fields, and nothing else. */
  expand: Record<string, ExportExpansion>;
  /**
   * A read row with every related column's value under its dotted name, `null`
   * when it has none and for every column of `empty`, whatever was read.
   */
  row: (row: Record<string, unknown>, empty: ReadonlySet<string>) => Record<string, unknown>;
}

/**
 * Plan the related columns of an explicit `fields=` list.
 *
 * `undefined` when it names none, or when the object's own fields are not known
 * (the raw path, which formats and judges nothing): the export then runs
 * exactly as it does without this module. `{ refused }` names the first dotted
 * column that is no related column; the door answers it before it writes
 * anything.
 *
 * @param fields - The columns the caller named, in order.
 * @param metaMap - The exported object's cell metadata, target titles included.
 * @param readTarget - Reads a related object's schema, in the request's language.
 */
export async function planRelatedColumns(
  fields: readonly string[],
  metaMap: Map<string, ExportCellMeta>,
  readTarget: (object: string) => Promise<unknown>,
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
  for (const name of dotted) {
    const [lookup, field, ...rest] = name.split('.');
    const head = metaMap.get(lookup);
    if (rest.length > 0 || !isRelatedHead(head)) return { refused: name };
    const target = await targetOf(head.reference);
    const tail = target.get(field);
    if (!tail || REFERENCE_VALUE_TYPES.has(tail.type ?? '')) return { refused: name };
    related.push({ name, lookup, field, object: head.reference });
    out.set(name, {
      ...tail,
      name,
      label: `${listLabel(lookup, head)}${LABEL_SEPARATOR}${listLabel(field, tail)}`,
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

  const row: ExportColumnPlan['row'] = (source, empty) => {
    const target = { ...source };
    for (const { name, lookup, field } of related) target[name] = empty.has(name) ? null : relatedValue(source?.[lookup], field);
    return target;
  };
  return { columns: related, metaMap: out, expand, row };
}

/**
 * Judge the related columns by what a direct export of each object they read
 * answers this caller, once per object.
 *
 * `{ refused }` is a column whose value the caller may read, with that answer:
 * the door sends it, naming the column, before it writes anything.
 * `{ empty }` holds the columns whose value the caller may do neither with.
 * They read as an empty value does, so nothing tells such an object apart from
 * one with no value to show.
 *
 * The export question is asked first and settles most requests alone; a refusal
 * then waits for the answer that the caller can read the value. So the file
 * holds related values only of objects the caller may export.
 *
 * @param exported - The exported object, which the door judged already.
 * @param exportDenial - How a direct export of one object is refused, or `null`.
 */
export async function judgeRelatedExport<Denial>(
  columns: readonly RelatedExportColumn[],
  exported: string,
  exportDenial: (object: string) => Promise<Denial | null>,
  security: () => Promise<Partial<ISecurityService> | undefined>,
  context: SecurityContext | undefined,
): Promise<{ refused: { column: RelatedExportColumn; denial: Denial } } | { empty: ReadonlySet<string> }> {
  const empty = new Set<string>();
  for (const object of new Set(columns.map((column) => column.object))) {
    const denial = object === exported ? null : await exportDenial(object);
    if (!denial) continue;
    const reads = await readableFieldTest(await security(), object, context);
    const read = columns.filter((column) => column.object === object);
    const refused = read.find((column) => reads(column.field));
    if (refused) return { refused: { column: refused, denial } };
    for (const { name } of read) empty.add(name);
  }
  return { empty };
}

/** The sentence the door answers for a refused column. It states the form, never which part failed. */
export function relatedColumnRefusal(name: string): string {
  return `The "fields" query parameter names ${JSON.stringify(name)}, which is no column of this export. `
    + 'A dotted column is "<lookup>.<field>": a lookup or master_detail field of the object that holds one record '
    + 'and does not point at a user, then a declared field of that record which is not itself a reference.';
}

/**
 * Which fields of `object` the caller may read, by the security service's own
 * answers.
 *
 * The object: only a plain yes counts. A throw is no, as the contract has it
 * for `canReadObject`, and so is a service that cannot say; the column is then
 * empty, which neither hands the value out nor tells the caller anything. A
 * service without `canReadObject` is asked `explain`, the contract's fallback.
 * With no service at all there are no permissions, and everything is readable.
 *
 * The fields of a readable object: no answer, or a throw, counts as readable.
 * The refusal names an object the caller can read, so it gives nothing away.
 */
async function readableFieldTest(
  security: Partial<ISecurityService> | undefined,
  object: string,
  context: SecurityContext | undefined,
): Promise<(field: string) => boolean> {
  if (!security) return () => true;
  try {
    const reads = typeof security.canReadObject === 'function'
      ? await security.canReadObject(object, context)
      : (await security.explain?.({ object, operation: 'read' }, context))?.allowed;
    if (reads !== true) return () => false;
  } catch {
    return () => false;
  }
  try {
    const fields = await security.getReadableFields?.(object, context);
    return (field) => !fields || fields.includes(field);
  } catch {
    return () => true;
  }
}

/**
 * A field's label as the list's header writes it: a field that declares none by
 * its name read as words (`dock_no` as `Dock no`), as `relatedColumns.tsx` in
 * `@object-ui/plugin-grid` does.
 */
function listLabel(name: string, meta: ExportCellMeta): string {
  return meta.label || name.charAt(0).toUpperCase() + name.slice(1).replace(/_/g, ' ');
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
