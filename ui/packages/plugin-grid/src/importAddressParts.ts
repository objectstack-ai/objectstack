/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

// The parts of an address as import targets (objectstack#44370). A file holds an
// address in several columns, and one cell cannot carry the whole value, so the
// wizard offers each part beside its field, as `mailing_address.street`. That is
// the target a saved mapping names too, and the import door assembles the parts
// a row fills into the field's one value (`assembleFieldKeyedParts` in
// `@objectstack/core`).

import { suggestColumnMappings, type ColumnSuggestion, type MappableField } from './importParsers';
import { suggestOfferedMappings, type ObjectFieldMap } from './importWithheldColumns';

/**
 * The offered parts: the ones the address form edits, each with the English
 * text of its label there (`fields.address.*`), for a host with no provider.
 * Each is a key of the spec's `AddressValueSchema`, which a test pins.
 */
const ADDRESS_PARTS: ReadonlyArray<readonly [part: string, english: string]> = [
  ['street', 'Street Address'],
  ['city', 'City'],
  ['state', 'State / Province'],
  ['postalCode', 'ZIP / Postal Code'],
  ['country', 'Country'],
];

/** The label of each offered part in the reader's language, in the parts' order. */
export function addressPartLabels(t: (key: string) => string): string[] {
  return ADDRESS_PARTS.map(([part, english]) => {
    const key = `fields.address.${part}`;
    const label = t(key);
    return label === key ? english : label;
  });
}

/** Set on a target that is one part of an address field. */
export interface ImportFieldPart {
  /** The address field's API name. */
  field: string;
  /** The part's own label, without the field's. */
  label: string;
}

type OfferedField = MappableField & { label: string; multiple?: boolean; matchOnly?: boolean };

/**
 * The import targets of these fields: each field, and behind each address field
 * its parts. A field that only matches rows is never written, and one that holds
 * a list has no parts, so neither offers any. `partLabels` are
 * {@link addressPartLabels}.
 */
export function withAddressParts<F extends OfferedField>(
  fields: readonly F[],
  partLabels: readonly string[],
): Array<F | (MappableField & { label: string; partOf: ImportFieldPart })> {
  return fields.flatMap((field) => {
    if (field.type !== 'address' || field.multiple || field.matchOnly) return [field];
    return [field, ...ADDRESS_PARTS.map(([part], i) => ({
      name: `${field.name}.${part}`,
      label: `${field.label} › ${partLabels[i]}`,
      type: 'text',
      partOf: { field: field.name, label: partLabels[i] },
    }))];
  });
}

/** A target that may be one part of a field. */
type Target = MappableField & { partOf?: ImportFieldPart };

/** The field a target writes: the address field for one of its parts, else the target itself. */
export function writtenField(target: string, fields: readonly Target[]): string {
  const partOf = fields.find((f) => f.name === target)?.partOf;
  return partOf ? partOf.field : target;
}

/** Every field the mapped targets write, an address field named by any of its parts. */
export function writtenFields(targets: Iterable<string>, fields: readonly Target[]): Set<string> {
  const partField = new Map(fields.flatMap((f) => (f.partOf ? [[f.name, f.partOf.field] as const] : [])));
  return new Set([...targets].map((name) => partField.get(name) ?? name));
}

/**
 * Whether a target is closed to one more column: a column already fills it, or
 * the field would be written both whole and by part, which the import refuses.
 */
export function isTargetTaken(target: Target, usedTargets: ReadonlySet<string>): boolean {
  if (usedTargets.has(target.name)) return true;
  if (target.partOf) return usedTargets.has(target.partOf.field);
  return [...usedTargets].some((used) => used.startsWith(`${target.name}.`));
}

/** The suggestions whose header reads as the target's own name or label, never a mere resemblance. */
function literal(suggestions: ColumnSuggestion[]): ColumnSuggestion[] {
  return suggestions.filter((s) => s.fieldName !== null && (s.reason === 'exact' || s.reason === 'normalized'));
}

/**
 * {@link suggestOfferedMappings} where some targets are parts of an address. A
 * part is suggested only on a literal match: a column headed by the part's full
 * name or label ("Mailing Address Street") first, then the fields as before,
 * then, where the object offers one address, a column no field took that is
 * headed by the part's own label ("City"). Several addresses leave that last
 * header ambiguous, so it is left to the person.
 */
export function suggestImportTargets(
  headers: string[],
  targets: readonly Target[],
  rows?: string[][],
  objectFields?: ObjectFieldMap | null,
): ColumnSuggestion[] {
  const parts = targets.flatMap((f) => (f.partOf ? [{ ...f, partOf: f.partOf }] : []));
  const fields = targets.filter((f) => !f.partOf);
  if (parts.length === 0) return suggestOfferedMappings(headers, fields, rows, objectFields);

  const byFullName = literal(suggestColumnMappings(headers, parts, rows));
  const takenColumns = new Map(byFullName.map((s) => [s.columnIndex, s]));
  const splitFields = writtenFields(byFullName.map((s) => s.fieldName!), targets);
  // A blank header resembles no field and keeps its column's place.
  const out = suggestOfferedMappings(
    headers.map((header, ci) => (takenColumns.has(ci) ? '' : header)),
    fields.filter((f) => !splitFields.has(f.name)),
    rows,
    objectFields,
  ).map((s) => takenColumns.get(s.columnIndex) ?? s);

  const addressFields = new Set(parts.map((p) => p.partOf.field));
  const used = new Set(out.flatMap((s) => (s.fieldName ? [s.fieldName] : [])));
  if (addressFields.size !== 1) return out;
  const free = parts.filter((p) => !isTargetTaken(p, used));
  const byPart = literal(suggestColumnMappings(
    headers.map((header, ci) => (out[ci].fieldName ? '' : header)),
    // The bare part, by its key and by its label.
    free.map((p) => ({ name: p.name.slice(p.partOf.field.length + 1), label: p.partOf.label, type: p.type })),
    rows,
  ));
  for (const s of byPart) out[s.columnIndex] = { ...s, fieldName: `${[...addressFields][0]}.${s.fieldName}` };
  return out;
}

/**
 * A row of the per-row create with the parts of each address put together: the
 * one path that never reaches the import door, which does it everywhere else. A
 * blank part is left out, and an address with no part filled is left unset.
 */
export function assembleAddressParts(
  record: Record<string, unknown>,
  fields: readonly Target[],
): Record<string, unknown> {
  const out = { ...record };
  for (const { name, partOf } of fields) {
    if (!partOf || !(name in out)) continue;
    const cell = String(out[name] ?? '').trim();
    delete out[name];
    if (cell === '') continue;
    out[partOf.field] = { ...(out[partOf.field] as Record<string, unknown> | undefined), [name.slice(partOf.field.length + 1)]: cell };
  }
  return out;
}
