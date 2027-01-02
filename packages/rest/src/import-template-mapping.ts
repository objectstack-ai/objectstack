// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44963] The import template of a named mapping:
 * `GET {basePath}/data/:object/export?template=true&mappingName=<name>`.
 *
 * The plain template (`import-template.ts`) has one column for each field an
 * import can write, headed by the field's label. A file for a mapping is headed
 * by the mapping's own `source` columns, so this one is too: a column for each
 * column the mapping reads, described by the field it lands in, and by what the
 * entry's transform does to the cell on the way.
 *
 * A mapping with `children` brings a document with its lines, and its template
 * shows that: the columns of the document first, then those of the line, in two
 * colours, and two example rows that are one document with two lines.
 */

import { applyMappingToRows, importMappingEntrySources, missingRequiredParts, refuseUnknownMappingTargets, type MappingArtifactLike } from '@objectstack/core';
import { IMPORT_REQUIRED_HEADER_MARK, documentMappingObjectRefusals, importMappingEntryTargets } from '@objectstack/spec/data';
import { documentImportRefusal } from './import-documents.js';
import { resolveNamedMapping } from './import-mapping.js';
import {
  TEMPLATE_READER_CLAIMS, isTemplateRequired, templateFieldDefs, templateText, type BuildTemplateOptions, type TemplateColumn, type TemplateProjectionSource,
} from './import-template.js';

type MappingEntry = MappingArtifactLike['fieldMapping'][number];

/** The field a target writes: itself, or the address field a `field.part` target is a part of. */
const fieldOf = (target: string, has: (field: string) => boolean): string =>
  (has(target) || !target.includes('.') ? target : target.slice(0, target.indexOf('.')));

/** The fields the entries of a mapping write, each once, in the order the mapping names them. */
export function mappedFields(fieldMapping: readonly MappingEntry[], has: (field: string) => boolean): string[] {
  return [...new Set(fieldMapping.flatMap((entry) => importMappingEntryTargets(entry).map(({ target }) => fieldOf(target, has))))];
}

export interface MappingColumnsOptions {
  /** The object the columns are for, as the import reads it. */
  schema: unknown;
  locale?: string;
  /** Prefixed to the field name on the instructions sheet, where a template covers two objects. */
  objectName?: string;
  /** Fields without which the import cannot place the row: the key of a document. */
  keyFields?: readonly string[];
}

/**
 * The `source` columns that fill a part of an address (`ship_to.city`) and whose
 * blank cell the import refuses, whatever the other columns of the row hold.
 *
 * Answered by the import's own steps, on two rows that leave the column blank:
 * one that fills every other column, and one that fills none. The mapping
 * assembles each address as it does for an import, and the insert's rule judges
 * it: an address with nothing in it by its field ({@link isTemplateRequired}),
 * any other by the parts it leaves out ({@link missingRequiredParts}). A row
 * that fills only some of the others leaves out no fewer parts than the first of
 * the two. So a part of an address that may stay empty is not marked, though it
 * is in `requiredParts`: the row that leaves the whole address blank is stored.
 */
function requiredPartSources(fieldMapping: readonly MappingEntry[], schema: unknown): Set<string> {
  const defs = templateFieldDefs(schema);
  const has = (field: string): boolean => defs.has(field);
  const addressOf = (target: string): string | undefined => {
    const field = fieldOf(target, has);
    const def = defs.get(field);
    return field !== target && def?.type === 'address' && def.system !== true && def.readonly !== true ? field : undefined;
  };
  const filled: Record<string, string> = {};
  const addresses = new Map<string, Set<string>>();
  for (const entry of fieldMapping) {
    const targets = importMappingEntryTargets(entry).map(({ target }) => target);
    for (const source of importMappingEntrySources(entry)) {
      // A split column holds a word for each target; any other is filled by one.
      if (entry.transform === 'split') filled[source] = targets.map(() => 'x').join(entry.params?.separator ?? ' ');
      else filled[source] ??= 'x';
      for (const target of targets) {
        const field = addressOf(target);
        if (field !== undefined) addresses.set(source, (addresses.get(source) ?? new Set()).add(field));
      }
    }
  }
  const nothing = Object.fromEntries(Object.keys(filled).map((source) => [source, '']));
  const refused = (row: Record<string, unknown>, field: string): boolean => {
    const applied = applyMappingToRows([row], { name: '', targetObject: '', fieldMapping: [...fieldMapping] }, { objectSchema: schema });
    if (!applied.ok) return false;
    const def = defs.get(field)!;
    const address = applied.rows[0]![field];
    if (address === undefined) return isTemplateRequired(def);
    return missingRequiredParts({ type: 'address', requiredParts: Array.isArray(def.requiredParts) ? def.requiredParts : [] }, address).length > 0;
  };
  return new Set([...addresses].filter(([source, fields]) =>
    [...fields].some((field) => refused({ ...filled, [source]: '' }, field) && refused(nothing, field))).map(([source]) => source));
}

/**
 * The columns a file for these entries has: one for each `source`, in the order
 * the mapping reads them. `described` holds {@link describeTemplateColumns}'
 * answer for the fields the caller may write; a column that lands in no such
 * field is left out, because a row that fills it would be refused.
 */
export function mappingTemplateColumns(
  fieldMapping: readonly MappingEntry[],
  described: readonly TemplateColumn[],
  opts: MappingColumnsOptions,
): TemplateColumn[] {
  const { mapping: text } = templateText(opts.locale);
  const byField = new Map(described.map((c) => [c.field, c]));
  const named = (field: string): string => (opts.objectName ? `${opts.objectName}.${field}` : field);
  const out = new Map<string, TemplateColumn>();
  const sources = new Set(fieldMapping.flatMap((entry) => (entry.transform === 'constant' ? [] : importMappingEntrySources(entry))));
  const requiredParts = requiredPartSources(fieldMapping, opts.schema);
  /** The header with its mark, but for a mapping that also reads a column spelled so. */
  const marked = (source: string): string =>
    (sources.has(`${source}${IMPORT_REQUIRED_HEADER_MARK}`) ? source : `${source}${IMPORT_REQUIRED_HEADER_MARK}`);

  for (const entry of fieldMapping) {
    const transform = entry.transform ?? 'none';
    if (transform === 'constant') continue; // reads no column
    const targets = importMappingEntryTargets(entry).map(({ target }) => target);
    const fields = targets.map((target) => byField.get(fieldOf(target, (f) => byField.has(f))));
    if (fields.some((f) => f === undefined)) continue;
    const base = fields[0]!;
    const separator = entry.params?.separator ?? ' ';
    const plain: Partial<TemplateColumn> = { type: 'text', dropdown: undefined, textFormat: true };
    let own: Partial<TemplateColumn> = {};
    if (transform === 'map') {
      const values = Object.keys(entry.params?.valueMap ?? {});
      if (values.length > 0) own = { ...plain, dropdown: values, example: values[0], howToFill: text.mapped(values.join(', ')) };
    } else if (transform === 'split') {
      own = {
        ...plain, howToFill: text.split(targets.map(named), separator),
        // One cell fills several fields, so each description says whose it is.
        description: fields.flatMap((f, i) => (f!.description === undefined ? [] : [`${named(targets[i]!)}: ${f!.description}`])).join('\n') || undefined,
        // An app's example that holds the separator would be cut in two.
        example: fields.every((f) => f!.example !== undefined)
          ? fields.map((f) => String(f!.standInExample !== undefined && String(f!.example).includes(separator) ? f!.standInExample : f!.example)).join(separator)
          : undefined,
      };
    } else if (transform === 'join') {
      // The app's example is the whole value, and each of these columns holds a part of it.
      own = { ...plain, example: base.standInExample ?? base.example, howToFill: text.join(named(targets[0]!), importMappingEntrySources(entry), separator) };
    } else if (targets[0] !== base.field) {
      const part = targets[0]!.slice(base.field.length + 1);
      own = { ...plain, howToFill: text.addressPart, example: TEMPLATE_READER_CLAIMS.address.parts.find(([name]) => name === part)?.[1] };
    } else if (transform === 'uppercase' && typeof base.example === 'string') own = { example: base.example.toUpperCase() };
    else if (transform === 'lowercase' && typeof base.example === 'string') own = { example: base.example.toLowerCase() };

    // One column of several that are joined may be blank, so none of them is required alone.
    const wholeRequired = transform !== 'join' && targets.some((target, i) =>
      (fields[i]!.required && target === fields[i]!.field) || opts.keyFields?.includes(target));
    for (const source of importMappingEntrySources(entry)) {
      const required = wholeRequired || requiredParts.has(source);
      const earlier = out.get(source);
      if (earlier) { // one column read by two entries
        if (required && !earlier.required) out.set(source, { ...earlier, required, header: marked(source) });
        continue;
      }
      out.set(source, {
        ...base, ...own, required,
        field: targets.map(named).join(', '),
        header: required ? marked(source) : source,
      });
    }
  }
  return [...out.values()];
}

type Refusal = { ok: false; status: number; code: string; error: string };

/** The mapping a template request names, refused as an import that names it for an xlsx file would be. */
export async function resolveTemplateMapping(
  p: Parameters<typeof resolveNamedMapping>[0], mappingName: unknown, objectName: string,
): Promise<{ ok: true; artifact: MappingArtifactLike } | Refusal> {
  if (typeof mappingName !== 'string' || mappingName.trim() === '') {
    return { ok: false, status: 400, code: 'INVALID_REQUEST', error: 'The "mappingName" query parameter takes the name of a mapping.' };
  }
  const resolved = await resolveNamedMapping(p, { mappingName, objectName, detectedFormat: 'xlsx' });
  if (!resolved.ok) return resolved;
  return documentImportRefusal(resolved.artifact, {}) ?? resolved;
}

/** One object as the template of this caller describes it: the fields of `choose` that the caller may write. */
export interface TemplateObject {
  schema: any;
  label: string;
  columns: TemplateColumn[];
  projection: TemplateProjectionSource;
}

/** The columns of a mapping's template, and of its lines where it brings documents. */
export async function describeMappingTemplate(
  mapping: MappingArtifactLike,
  describe: (objectName: string, choose: (schema: any) => string[]) => Promise<TemplateObject>,
  locale: string | undefined,
): Promise<{ ok: true; columns: TemplateColumn[]; options: Pick<BuildTemplateOptions, 'document' | 'projection'> } | Refusal> {
  const describeFields = (objectName: string, fieldMapping: readonly MappingEntry[]) => describe(objectName, (schema) => {
    const defs = templateFieldDefs(schema);
    return mappedFields(fieldMapping, (field) => defs.has(field)).filter((field) => defs.has(field));
  });
  const head = await describeFields(mapping.targetObject, mapping.fieldMapping);
  const unknown = refuseUnknownMappingTargets(mapping, mapping.targetObject, head.schema);
  if (unknown) return unknown;
  const child = mapping.children?.[0];
  if (!child) return { ok: true, columns: mappingTemplateColumns(mapping.fieldMapping, head.columns, { locale, schema: head.schema }), options: { projection: head.projection } };

  const line = await describeFields(child.targetObject, child.fieldMapping);
  const [wrong] = documentMappingObjectRefusals(mapping as unknown as Record<string, unknown>, () => line.schema);
  if (wrong) return { ok: false, status: 400, code: 'INVALID_REQUEST', error: `Mapping "${mapping.name}": ${wrong.message}` };
  const blankable = mapping.blankKeyFields ?? [];
  const headColumns = mappingTemplateColumns(mapping.fieldMapping, head.columns, {
    locale, schema: head.schema, objectName: mapping.targetObject, keyFields: (mapping.upsertKey ?? []).filter((field) => !blankable.includes(field)),
  });
  return {
    ok: true,
    columns: [...headColumns, ...mappingTemplateColumns(child.fieldMapping, line.columns, { locale, schema: line.schema, objectName: child.targetObject })],
    options: {
      document: { label: head.label, lineLabel: line.label, firstLineColumn: headColumns.length },
      projection: line.projection === 'readable' ? 'readable' : head.projection,
    },
  };
}
