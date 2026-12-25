import { quantityUnitReadField, type UnitBearingField } from '@object-ui/core';
import type { LookupColumnDef } from '@object-ui/types';
import { isSystemManagedField } from '@object-ui/types';
import type { RecordPickerFilterColumn } from './RecordPickerDialog.js';

/**
 * Field types that don't render usefully as a compact picker column (large
 * blobs, media, geometry, free-form text). Kept out of auto-derived columns.
 */
const NON_TABULAR_TYPES = new Set<string>([
  'json', 'object', 'grid', 'html', 'richtext', 'markdown', 'code',
  'image', 'file', 'avatar', 'vector', 'location', 'geometry',
  'textarea', 'secret', 'password', 'encrypted',
]);

export interface DeriveColumnsOptions {
  /** Primary display field — always the leading column. */
  displayField: string;
  /** Maximum number of columns to derive (including the display field). */
  max?: number;
}

interface ObjectSchemaLike {
  fields?: Record<string, { type?: string; label?: string; hidden?: boolean; system?: boolean }>;
  /**
   * ADR-0085 semantic role: the object's most important fields. The single
   * source for "how to list this object" — shared with the detail-page related
   * list — so a lookup picker and a related list of the same object agree on
   * columns with zero per-surface config.
   */
  highlightFields?: unknown;
  /** Object-level "fields to display in search result cards" (legacy spec metadata). */
  displayFields?: unknown;
}

function dedupe(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of names) {
    if (!seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

/**
 * Derive sensible Record Picker columns from a referenced object's schema when
 * a lookup field declares no explicit `lookupColumns`.
 *
 * Priority:
 *   1. The referenced object's ADR-0085 `highlightFields` — the canonical
 *      "how to list this object" set, shared with the detail-page related list.
 *   2. Else the object's legacy `displayFields` search-card shape.
 *   3. Otherwise the display field plus the next few business fields in
 *      declaration order, skipping system/audit fields and heavy non-tabular
 *      types.
 *
 * The result gives every lookup a multi-column, disambiguating picker with zero
 * field-level configuration. Column `type` is carried through so the picker can
 * render currency / select / date cells via the shared cell renderer.
 *
 * Returns an empty array when no usable schema is available, in which case the
 * caller should fall back to the single display-field column.
 */
export function deriveLookupColumns(
  objectSchema: ObjectSchemaLike | null | undefined,
  { displayField, max = 4 }: DeriveColumnsOptions,
): LookupColumnDef[] {
  const fields = objectSchema?.fields ?? {};
  const fieldDef = (name: string) => fields[name] ?? {};
  const toCol = (name: string): LookupColumnDef => {
    const f = fieldDef(name);
    return { field: name, ...(f.label ? { label: f.label } : {}), ...(f.type ? { type: f.type } : {}) };
  };

  if (Object.keys(fields).length === 0) return [];

  // 1 & 2. Honour a declared column list — `highlightFields` (ADR-0085
  // canonical, shared with the related list) first, then the legacy
  // `displayFields` search-card list. The display field always leads.
  const fromDeclaredList = (list: unknown): LookupColumnDef[] | null => {
    if (!Array.isArray(list) || list.length === 0) return null;
    const names = (list as unknown[]).filter(
      (n): n is string => typeof n === 'string' && n.length > 0,
    );
    const ordered = dedupe([displayField, ...names.filter((n) => n !== displayField)]);
    return ordered.slice(0, max).map(toCol);
  };
  const fromHighlights = fromDeclaredList(objectSchema?.highlightFields);
  if (fromHighlights) return fromHighlights;
  const fromDisplay = fromDeclaredList(objectSchema?.displayFields);
  if (fromDisplay) return fromDisplay;

  // 3. Derive from the field set in declaration order.
  const candidates = Object.keys(fields).filter((name) => {
    if (name === displayField) return false;
    const f = fieldDef(name);
    // Skip framework-managed system/audit/ownership columns (incl. owner_id) —
    // they carry no disambiguating value in a record picker.
    if (isSystemManagedField(name, f)) return false;
    if (f.hidden) return false;
    if (f.type && NON_TABULAR_TYPES.has(f.type)) return false;
    return true;
  });

  const ordered = dedupe([displayField, ...candidates]);
  return ordered.slice(0, max).map(toCol);
}

/** The filter input each column type gets; a type not named here is not filterable. */
const FILTER_TYPE_BY_COLUMN_TYPE: Readonly<Record<string, RecordPickerFilterColumn['type']>> = {
  text: 'text',
  number: 'number',
  currency: 'number',
  percent: 'number',
  select: 'select',
  status: 'select',
  date: 'date',
  datetime: 'date',
  boolean: 'boolean',
};

/** The Record Picker's filter-bar columns for its typed picker columns, in their order. */
export function deriveFilterColumns(
  columns: ReadonlyArray<string | LookupColumnDef> | undefined,
): RecordPickerFilterColumn[] {
  const out: RecordPickerFilterColumn[] = [];
  for (const column of columns ?? []) {
    if (typeof column === 'string' || !column.type) continue;
    if (!Object.prototype.hasOwnProperty.call(FILTER_TYPE_BY_COLUMN_TYPE, column.type)) continue;
    out.push({ field: column.field, label: column.label, type: FILTER_TYPE_BY_COLUMN_TYPE[column.type]! });
  }
  return out;
}

/**
 * The most fields a lookup candidate row shows after the record's name
 * (objectstack#40008, ruling A): the first one or two that fit.
 */
export const LOOKUP_ROW_MAX_FIELDS = 2;

export interface LookupRowFieldSources {
  /**
   * The lookup field's own `descriptionField`. When declared it is the row's
   * one secondary field: the author named exactly what goes under the name.
   */
  descriptionField?: string;
  /**
   * The picker columns: the field's authored `lookupColumns` when it declares
   * them, else the ones {@link deriveLookupColumns} reads off the referenced
   * object (its `highlightFields` first). The same list the browse-all table
   * shows, so the row and the table read one declaration.
   */
  columns?: ReadonlyArray<string | LookupColumnDef>;
  /** Fields the row's name already shows (the display field, the object's name field). */
  titleFields: Iterable<string>;
}

/**
 * The fields a lookup candidate row may show after the record's name, in the
 * order they are tried (objectstack#40008, ruling A). Overrides first:
 *   1. the lookup field's `descriptionField`, alone;
 *   2. else the picker columns — the field's authored `lookupColumns`, else
 *      the referenced object's own `highlightFields` — minus the fields the
 *      name already shows.
 * No object name and no field type is special-cased here: what a row shows is
 * what the object (or the lookup) declares.
 */
export function lookupRowFieldCandidates({
  descriptionField,
  columns,
  titleFields,
}: LookupRowFieldSources): string[] {
  if (descriptionField) return [descriptionField];
  const skip = new Set(titleFields);
  const out: string[] = [];
  for (const c of columns ?? []) {
    const name = typeof c === 'string' ? c : c?.field;
    if (!name || skip.has(name)) continue;
    skip.add(name);
    out.push(name);
  }
  return out;
}

/**
 * Whether a candidate row has something to show for a field. A `boolean`
 * shows (as its label) only when true: a false flag says nothing about which
 * record this is, and a drawn checkbox in a row the user clicks reads as a
 * control (objectstack#40008).
 */
export function lookupRowFieldHeld(value: unknown, type: string | undefined): boolean {
  if (type === 'boolean' || typeof value === 'boolean') return value === true;
  if (value === null || value === undefined || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

/**
 * The fields one candidate row shows: the first {@link LOOKUP_ROW_MAX_FIELDS}
 * candidates the record holds a value for ({@link lookupRowFieldHeld}), in
 * candidate order. Whether they fit the row's width is the renderer's to judge.
 */
export function pickLookupRowFields(
  row: Record<string, unknown> | null | undefined,
  candidates: readonly string[],
  typeOf: (field: string) => string | undefined,
  max: number = LOOKUP_ROW_MAX_FIELDS,
): string[] {
  const out: string[] = [];
  for (const field of candidates) {
    if (out.length >= max) break;
    if (lookupRowFieldHeld(row?.[field], typeOf(field))) out.push(field);
  }
  return out;
}

/**
 * {@link pickLookupRowFields} for the one-line option row, which says a unit
 * once: a unit field is left out where a quantity shown beside it already names
 * that unit, and the next candidate takes its place.
 */
export function pickLookupPreviewFields(
  row: Record<string, unknown> | null | undefined,
  candidates: readonly string[],
  fieldOf: (field: string) => UnitBearingField | undefined,
): string[] {
  const typeOf = (field: string) => fieldOf(field)?.type;
  const shown = pickLookupRowFields(row, candidates, typeOf);
  const named = new Set(shown.map((field) => quantityUnitReadField(fieldOf(field))));
  if (!shown.some((field) => named.has(field))) return shown;
  return pickLookupRowFields(row, candidates.filter((field) => !named.has(field)), typeOf);
}
