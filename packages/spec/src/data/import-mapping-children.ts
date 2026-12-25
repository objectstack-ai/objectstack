// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44963] What a mapping that brings a document together with its lines
 * (`MappingSchema.children`) may declare, said once for every door.
 *
 * - {@link documentMappingShapeRefusals} needs the mapping alone.
 *   `MappingSchema` raises each at parse; the import door asks again, because a
 *   stored mapping is read without a parse.
 * - {@link documentMappingObjectRefusals} needs the objects. `defineStack` asks
 *   it over the objects of the stack, and the import door over the objects it
 *   serves, because a mapping saved at runtime never met `defineStack`.
 *
 * ## Why only `master_detail`
 *
 * A closed document (ADR-0162) protects the records that point at it through a
 * `master_detail` field, and no others. An import that wrote the "lines" of a
 * `lookup` child could replace them under a confirmed document. For the same
 * reason a mapping that replaces the stored lines asks more of the child: its
 * access follows the document (`controlled_by_parent`, through this very
 * field), or the caller might not see every line, and the lines it does not see
 * would stay beside the new ones.
 *
 * Tolerant of an unparsed body, like `import-mapping-target.ts`.
 */

import { controlledByParentMasterOf } from './controlled-by-parent-master';
import { IMPORT_REQUIRED_HEADER_MARK } from './import-coercion';
import { importMappingEntryTargets, unknownImportMappingTargets } from './import-mapping-target';

type Rec = Readonly<Record<string, unknown>>;
const isRec = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);

/** One refusal of a document mapping: where in the mapping, and the sentence. */
export interface DocumentMappingRefusal {
  path: Array<string | number>;
  message: string;
}

/** Does this mapping bring a document together with its lines? */
export function isDocumentMapping(mapping: unknown): boolean {
  return isRec(mapping) && mapping.children !== undefined;
}

/** The headers one `fieldMapping` entry reads, as `applyMappingToRows` (`@objectstack/core`) reads them. */
function entrySources(entry: unknown): string[] {
  if (!isRec(entry) || entry.transform === 'constant') return [];
  const listed = (Array.isArray(entry.source) ? entry.source : [entry.source]).filter((s): s is string => typeof s === 'string');
  return entry.transform === 'join' ? listed : listed.slice(0, 1);
}

/** Every header a `fieldMapping` reads; a header and the template's marked spelling of it are one. */
function sourcesOf(fieldMapping: unknown): Set<string> {
  const bare = (s: string): string => (s.endsWith(IMPORT_REQUIRED_HEADER_MARK) ? s.slice(0, -IMPORT_REQUIRED_HEADER_MARK.length) : s);
  return new Set((Array.isArray(fieldMapping) ? fieldMapping : []).flatMap(entrySources).map(bare));
}

const targetsOf = (fieldMapping: unknown): Set<string> =>
  new Set((Array.isArray(fieldMapping) ? fieldMapping : []).flatMap((e) => importMappingEntryTargets(e).map(({ target }) => target)));

const linkFilledByImport = (field: string): string =>
  `A line's \`fieldMapping\` may not write '${field}', the field that names its document: the import fills it with the `
  + 'document the row belongs to. Remove the entry.';

/** What a document mapping is refused for with no object in hand; `[]` for a mapping without `children`. */
export function documentMappingShapeRefusals(mapping: Rec): DocumentMappingRefusal[] {
  if (!isDocumentMapping(mapping)) return [];
  const children = mapping.children;
  if (!Array.isArray(children) || !isRec(children[0])) {
    return [{ path: ['children'], message: '`children` lists the lines a document brings: write one entry, with the `targetObject` of the lines and their `fieldMapping`.' }];
  }
  const out: DocumentMappingRefusal[] = [];
  if (children.length > 1) {
    out.push({
      path: ['children', 1],
      message: 'A mapping brings one kind of line in this version: `children` holds one entry. Import a second kind with a mapping of its own.',
    });
  }
  for (const source of ['connectorSource', 'datasourceSource'] as const) {
    if (mapping[source] === undefined) continue;
    out.push({
      path: ['children'],
      message: `A mapping with a \`${source}\` takes no \`children\`: a pull writes one record for each record it reads. `
        + 'Pull the lines with a mapping of their own.',
    });
  }

  const matches = mapping.mode === 'upsert' || mapping.mode === 'update';
  if (matches && (!Array.isArray(mapping.upsertKey) || mapping.upsertKey.length === 0)) {
    out.push({
      path: ['upsertKey'],
      message: `A mapping with \`children\` in \`mode: '${mapping.mode}'\` needs \`upsertKey\`: the fields that name a document, so `
        + 'an import finds it again. Name them, or write `mode: \'insert\'` to add every document of the file as a new one.',
    });
  }
  const child = children[0];
  if (matches && child.absentLines === undefined) {
    out.push({
      path: ['children', 0, 'absentLines'],
      message: `A mapping in \`mode: '${mapping.mode}'\` finds documents that have lines already, and a line has no key to be found by. `
        + 'State what happens to the stored lines: `absentLines: \'delete\'` puts the lines of the file in their place.',
    });
  } else if (!matches && child.absentLines !== undefined) {
    out.push({
      path: ['children', 0, 'absentLines'],
      message: '`absentLines` is about the stored lines of a document the import finds, and `mode: \'insert\'` finds none. Remove it, '
        + 'or write `mode: \'upsert\'` with an `upsertKey`.',
    });
  }

  const headSources = sourcesOf(mapping.fieldMapping);
  const lineSources = sourcesOf(child.fieldMapping);
  if (headSources.size === 0) {
    out.push({
      path: ['fieldMapping'],
      message: 'A mapping with `children` reads at least one column for the document: without one, no row could name the document it belongs to.',
    });
  }
  if (lineSources.size === 0) {
    out.push({
      path: ['children', 0, 'fieldMapping'],
      message: 'The `fieldMapping` of the lines reads no column of the file, so no row would be a line. Map at least one column.',
    });
  }
  const shared = [...lineSources].filter((s) => headSources.has(s));
  if (shared.length > 0) {
    out.push({
      path: ['children', 0, 'fieldMapping'],
      message: `The column${shared.length === 1 ? '' : 's'} ${shared.map((s) => `'${s}'`).join(', ')} ${shared.length === 1 ? 'is' : 'are'} read for the `
        + 'document and for its lines. A column belongs to one of them: a row that leaves the columns of the document blank is one more '
        + 'line of the document above it. Give each its own column.',
    });
  }
  const link = child.relationshipField;
  if (typeof link === 'string' && targetsOf(child.fieldMapping).has(link)) {
    out.push({ path: ['children', 0, 'fieldMapping'], message: linkFilledByImport(link) });
  }
  return out;
}

/** The field map of an object body, whichever of its two spellings it uses. */
function fieldMapOf(objectDef: unknown): Record<string, Rec> {
  const fields = isRec(objectDef) ? objectDef.fields : undefined;
  if (Array.isArray(fields)) {
    return Object.fromEntries(fields.filter((f): f is Rec => isRec(f) && typeof f.name === 'string').map((f) => [f.name as string, f]));
  }
  return isRec(fields) ? Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, isRec(f) ? f : {}])) : {};
}

/**
 * The `master_detail` field that names a line's document: the declared
 * `relationshipField`, or the one the child has to `targetObject`. `undefined`
 * when {@link documentMappingObjectRefusals} refuses the mapping for it.
 */
export function documentRelationshipField(child: Rec, targetObject: string, childObject: unknown): string | undefined {
  const masters = Object.entries(fieldMapOf(childObject))
    .filter(([, f]) => f.type === 'master_detail' && f.reference === targetObject)
    .map(([name]) => name);
  if (child.relationshipField !== undefined) return masters.find((name) => name === child.relationshipField);
  return masters.length === 1 ? masters[0] : undefined;
}

/**
 * What a document mapping is refused for once the objects are known. Asked of
 * a mapping {@link documentMappingShapeRefusals} accepts; `[]` for a mapping
 * without `children`.
 *
 * @param objectOf An object's definition by name, `undefined` when there is none.
 */
export function documentMappingObjectRefusals(mapping: Rec, objectOf: (name: string) => unknown): DocumentMappingRefusal[] {
  const child = Array.isArray(mapping.children) ? mapping.children[0] : undefined;
  if (!isRec(child) || typeof child.targetObject !== 'string' || typeof mapping.targetObject !== 'string') return [];
  const target = mapping.targetObject;
  const lines = child.targetObject;
  const childObject = objectOf(lines);
  if (!isRec(childObject)) {
    return [{ path: ['children', 0, 'targetObject'], message: `The lines target object '${lines}', which does not exist.` }];
  }
  const out: DocumentMappingRefusal[] = [];
  const masters = Object.entries(fieldMapOf(childObject))
    .filter(([, f]) => f.type === 'master_detail' && f.reference === target)
    .map(([name]) => name);
  const link = documentRelationshipField(child, target, childObject);
  if (link === undefined) {
    const has = masters.map((name) => `'${name}'`).join(', ');
    out.push(child.relationshipField !== undefined
      ? {
          path: ['children', 0, 'relationshipField'],
          message: `\`relationshipField\` names '${String(child.relationshipField)}', which is no \`master_detail\` field of '${lines}' to '${target}'`
            + `${has ? ` (it has ${has})` : ''}. Only a \`master_detail\` line is protected with its document once that is closed.`,
        }
      : masters.length > 1
        ? {
            path: ['children', 0, 'relationshipField'],
            message: `'${lines}' has ${masters.length} \`master_detail\` fields to '${target}' (${has}): name the one the document is written to in \`relationshipField\`.`,
          }
        : {
            path: ['children', 0, 'targetObject'],
            message: `'${lines}' has no \`master_detail\` field to '${target}', so its records are no lines of one. A \`lookup\` is not enough: `
              + 'only a `master_detail` line is protected with its document once that is closed.',
          });
  } else {
    if (targetsOf(child.fieldMapping).has(link)) {
      out.push({ path: ['children', 0, 'fieldMapping'], message: linkFilledByImport(link) });
    }
    if (child.absentLines === 'delete'
      && !(childObject.sharingModel === 'controlled_by_parent' && controlledByParentMasterOf(fieldMapOf(childObject))?.field === link)) {
      out.push({
        path: ['children', 0, 'absentLines'],
        message: `\`absentLines: 'delete'\` replaces the lines of a document, and '${lines}' does not take its access from '${link}' `
          + '(`sharingModel: \'controlled_by_parent\'`): a person who imports may not see every line, and the lines they do not see would '
          + 'stay beside the new ones. Let the lines take their access from the document, or write `mode: \'insert\'` without `absentLines`.',
      });
    }
  }
  for (const miss of unknownImportMappingTargets(child.fieldMapping, childObject)) {
    out.push({
      path: ['children', 0, 'fieldMapping', miss.entry],
      message: miss.reason === 'collides'
        ? `The lines write '${miss.target}' and the whole field it is a part of (${miss.wholeAt}): map the field whole or by its parts, not both.`
        : `The lines write '${miss.target}', which is no field of '${lines}'.`,
    });
  }
  (Array.isArray(child.fieldMapping) ? child.fieldMapping : []).forEach((entry, i) => {
    if (!isRec(entry) || entry.transform !== 'javascript') return;
    out.push({
      path: ['children', 0, 'fieldMapping', i],
      message: 'The lines use transform \'javascript\', which the import does not execute. Use none, constant, map, split, join, trim, '
        + 'uppercase, lowercase or lookup, or model the logic as a flow.',
    });
  });
  return out;
}
