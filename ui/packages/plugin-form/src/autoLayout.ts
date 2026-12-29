/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Auto-Layout for ObjectForm
 *
 * Provides intelligent, zero-configuration default layout for metadata-driven forms.
 * When the user has not explicitly set columns/colSpan/sections, this module
 * infers optimal layout based on field count and field types.
 *
 * Priority: User configuration > Auto-layout inference
 */

import type { FormField } from '@object-ui/types';
import { fieldStaticallyReadOnlyByHand, isExpressionComputedField } from '@object-ui/core';
import { SERVER_OWNED_FIELD_NAMES } from './sanitize';
import { createAsksForId } from './requiredRecordId';

/** FormField types that are computed/aggregate and must be excluded from modal edit/create forms */
const AUTO_GENERATED_FORM_TYPES = new Set([
  'field:formula',
  'field:summary',
  'field:auto_number',
  'field:autonumber',
  // NOTE: 'field:master_detail' is NOT excluded here. From the child's perspective,
  // a master-detail field is the FK lookup to its parent and is typically required
  // (NOT NULL in the database). It must appear in create/edit forms as a lookup picker.
  // The "embedded sublist on parent detail page" use-case is rendered separately
  // via related-list views, not via the master-detail field type itself.
]);

/**
 * Field types that should span full width in multi-column layouts.
 *
 * Two spellings per type on purpose: the `field:` entries are the widget ids
 * `mapFieldTypeToFormType` produces (what a resolved `FormField.type` carries),
 * the BARE entries are `@objectstack/spec` `FieldType` names — app-shell's
 * `ObjectFormDesigner` passes a raw `objectDef.fields[x].type` straight in.
 * Both are matched RAW, so a bare member that is not a spec type name — and a
 * `field:` member that is not a registered widget id — silently matches
 * nothing.
 *
 * That is what `rich-text` / `field:rich-text` were: the spec spells the type
 * `richtext` (widget `field:richtext`) and REJECTS `rich-text`, which survives
 * only as a typo key in the spec's own `suggestFieldType` table. The set never
 * widened a rich-text field while `markdown` and `html` beside it did, and the
 * detail view's twin set had the identical hole — so the same field read wide
 * in neither surface (#4250). The dead spellings are dropped rather than kept
 * alongside: the alias table is the one place aliases belong.
 *
 * `grid` is NOT a spec `FieldType` — it is a sanctioned objectui-local key
 * (`GridFieldMetadata` in `@object-ui/types`), which is why it is exempt from
 * the spec-name pin in the tests.
 *
 * `address` is the one structured composite on the set: its editor is five
 * inputs (street, then city, state, postal code and country), which in one
 * cell of a 2-, 3- or 4-wide grid stack into a tall, narrow block beside empty
 * cells. Given the row, `AddressField` lays the four short parts side by side.
 * An object field has no width key, so this default is the only lever short
 * of authoring a whole form view. `location` and `geolocation` stay off: their
 * editors are a pair of coordinate inputs with buttons and no map, and fit one
 * cell. plugin-detail's twin set carries the same member, so a record reads
 * the address at the same width in view and edit.
 */
const WIDE_FIELD_TYPES = new Set([
  'field:textarea',
  'field:markdown',
  'field:html',
  'field:grid',
  'field:richtext',
  'field:address',
  'textarea',
  'markdown',
  'html',
  'grid',
  'richtext',
  'address',
]);

/**
 * Object field types that are auto-generated/aggregate and should be excluded
 * from modal edit/create forms — they are either computed server-side or render
 * as full-page sub-tables that belong on detail views, not dialogs.
 *
 * NOTE: master_detail/masterDetail are NOT excluded here. From the child-side
 * the field is the FK lookup to the parent (often required / NOT NULL); it must
 * appear in create/edit forms as a lookup picker. The "embedded sublist on the
 * parent's detail page" pattern is rendered by related-list views, not by this
 * field type.
 */
const AUTO_GENERATED_FIELD_TYPES = new Set([
  'formula',
  'summary',
  'auto_number',
  'autonumber',
]);

/**
 * Check if a field type is "wide" (should span full row in multi-column layout).
 */
export function isWideFieldType(type: string): boolean {
  return WIDE_FIELD_TYPES.has(type);
}

/**
 * The upload types that take the whole row when their object field declares
 * `multiple: true` — the multi-capable upload types `@objectstack/spec`
 * declares (`file`, `image`), in the two spellings {@link WIDE_FIELD_TYPES}
 * carries: the bare spec name and the widget id `mapFieldTypeToFormType` maps
 * it to.
 *
 * Kept OUT of `WIDE_FIELD_TYPES` on purpose: the type alone does not make the
 * field wide. One file is one short name or one thumbnail and fits a cell; a
 * list of them is cut short or wraps its thumbnails in one cell of a 3- or
 * 4-wide grid. So {@link isWideFieldType} keeps answering on the type alone.
 *
 * A parallel copy of plugin-detail's `MULTI_FILE_FIELD_TYPES` /
 * `isWideDetailField`, not an import: the two plugins do not depend on each
 * other, and the detail rule and this one read the same declaration.
 */
const MULTI_FILE_FIELD_TYPES = new Set(['file', 'image', 'field:file', 'field:image']);

/**
 * The object field type that takes the whole row on its declaration alone,
 * whatever widget id it maps to: `repeater`, an embedded array of rows
 * (objectstack-ai/objectstack#37677).
 *
 * Read off the OBJECT field, not the resolved `FormField.type`, because the
 * widget id it maps to is shared: `mapFieldTypeToFormType` maps `repeater` to
 * `field:object`, the JSON editor that `json`, `object`, `composite` and
 * `record` take too (objectui#11448). Putting `field:object` on
 * {@link WIDE_FIELD_TYPES} would widen all five. `repeater` used to reach the
 * full row through the wide `field:grid` widget it mapped to, and lost it when
 * the alias moved, while the spec `span` docblock still lists it as wide.
 *
 * Two legs read it. The stash leg (`FormField.field.type`) is the one the
 * object-bound form paths and app-shell's `ObjectFormDesigner` canvas take: the
 * canvas asks {@link resolveColSpan} with the widget id on `type` and the raw
 * object-field type in the stash, so it lays a repeater out the way the runtime
 * form does. The bare name is also matched on `FormField.type`, for a caller
 * that passes a raw object-field type there with no stash. It is kept
 * OFF {@link WIDE_FIELD_TYPES} on purpose: {@link isWideFieldType} is the
 * type-only answer app-shell's `richtextSurfaceParity` test holds equal to
 * plugin-detail's, and the detail view's width is not this rule's to change.
 */
const WIDE_DECLARED_FIELD_TYPES = new Set(['repeater']);

/**
 * The widgets that take the whole row wherever an object field names one: a sharing
 * rule's access level, which says in sentences under its list what the rule will do.
 * Read off the object field, whose type (`select`) is one cell wide.
 */
const WIDE_FIELD_WIDGETS = new Set(['sharing-access-level']);

/**
 * Does this form field take the whole row by default (the `span: 'auto'` rule)?
 *
 * A wide type (see {@link isWideFieldType}), a `repeater` (see
 * {@link WIDE_DECLARED_FIELD_TYPES}), a field whose widget does
 * ({@link WIDE_FIELD_WIDGETS}), or a `file` / `image` field whose OBJECT
 * field declares `multiple: true`. The first and the last are the rule
 * plugin-detail's `isWideDetailField` applies to the detail view, so a
 * multi-file field reads wide on both surfaces; the repeater rule is the
 * form's alone (the spec `span` key is a form-field key).
 *
 * `type` and `multiple` are read off the object-field definition the
 * object-bound form paths stash on the FormField (`FormField.field`), and
 * nothing else, as the detail rule reads `multiple` off the object schema:
 * they are the field's declaration.
 * A field with no stashed object field (an inline member, a form mounted
 * without an object) keeps the type-only answer.
 *
 * Only the default: an authored `span: 'full'` or `colSpan` is decided before
 * this is asked, so the author's width still wins.
 */
function isWideFormField(field: FormField): boolean {
  if (!field.type) return false;
  if (isWideFieldType(field.type)) return true;
  if (WIDE_DECLARED_FIELD_TYPES.has(field.type)) return true;
  if (WIDE_DECLARED_FIELD_TYPES.has(field.field?.type)) return true;
  if (WIDE_FIELD_WIDGETS.has(field.field?.widget)) return true;
  return MULTI_FILE_FIELD_TYPES.has(field.type) && field.field?.multiple === true;
}

/**
 * Check if an object field type is auto-generated (formula, summary, auto_number).
 */
export function isAutoGeneratedFieldType(type: string): boolean {
  return AUTO_GENERATED_FIELD_TYPES.has(type);
}

/**
 * Infer the MAX column count from the field count (objectstack-ai/objectstack#2578). This is an UPPER
 * BOUND — the actual column count at render time is decided by the CSS
 * container queries in {@link CONTAINER_GRID_COLS} against the form's REAL
 * width, so a narrow drawer stays 1–2 columns while the SAME form on a wide
 * page spreads out to this cap. The cap scales with field count so a light
 * form is never thinned across too many columns, while a field-heavy record
 * can use the full width.
 *
 * Rules (upper bound; container queries clamp to the actual width):
 * - 0–3 fields  → 1 column
 * - 4–8 fields  → 2 columns
 * - 9–15 fields → 3 columns
 * - 16+ fields  → 4 columns
 */
export function inferColumns(fieldCount: number): number {
  if (fieldCount <= 3) return 1;
  if (fieldCount <= 8) return 2;
  if (fieldCount <= 15) return 3;
  return 4;
}

/** Clamp a raw column-ish number into 1..4 (the grid keys we support). */
function clampGrid(n: number | undefined): number {
  return n && n > 0 ? Math.min(Math.floor(n), 4) : 1;
}

/**
 * Resolve the effective colSpan (grid cells) a field occupies, given the form's
 * grid width and the section's desired column count (objectstack-ai/objectstack#2578).
 *
 * The column count is derived per surface (mobile 1 / modal 2 / page 3-4), so
 * the robust field-width primitive is the relative `span`, NOT an absolute
 * colSpan. Precedence:
 *   1. `span: 'full'`     → whole row (grid cells).
 *
 * ⚠️ «Whole row» is a claim about what RENDERS, and this function only returns
 * a number. It is kept by the form renderer's `spanLadderFor`, which turns
 * that number into one col-span class per container-query tier. Until
 * `bd0995738` the renderer emitted a single class for the widest tier only,
 * so this sentence was true of the return value and false on screen at every
 * intermediate width. ⛔ A pin under this function cannot observe that — see
 * `__tests__/spanFullTierLadder-9244.test.tsx` for the leg that can.
 *
 *   2. legacy `colSpan`   → honoured but CLAMPED to the grid (never overflows).
 *   3. wide widget type   → whole row (textarea/markdown/…/address — the `span:'auto'` default),
 *      a `repeater` (by its type or its object field's type), and a `file` /
 *      `image` field whose object field declares `multiple: true`.
 *   4. section density    → grid / sectionColumns, so `sectionColumns` fields fill a row.
 *
 * `sectionColumns` defaults to the grid width, i.e. one field per cell (the flat
 * form's historical behaviour) when there is no narrower section.
 */
export function resolveColSpan(
  field: FormField,
  gridColumns: number,
  sectionColumns?: number,
): number {
  const grid = clampGrid(gridColumns);
  if (grid <= 1) return 1;

  const span = (field as { span?: 'auto' | 'full' }).span;
  if (span === 'full') return grid;

  // Legacy absolute colSpan — honoured but clamped so it can never overflow the
  // current grid (the fragility `span` exists to replace).
  if (field.colSpan != null) {
    return Math.min(Math.max(1, Math.floor(field.colSpan)), grid);
  }

  // `span: 'auto'` (or unset): wide widgets, repeaters and multi-file uploads take the whole row.
  if (isWideFormField(field)) return grid;

  // Otherwise fill the section's density: N per row → grid/N cells each.
  const secCols = Math.min(Math.max(1, Math.floor(sectionColumns || grid)), grid);
  return Math.min(grid, Math.max(1, Math.round(grid / secCols)));
}

/**
 * Apply the resolved colSpan to each field so the form's CSS grid lays them out
 * at the intended density. Span-aware and clamping (objectstack-ai/objectstack#2578); wide fields still
 * span the full row (the `span: 'auto'` default). `section-divider` rows are
 * left untouched (they carry their own full-row span).
 *
 * @param gridColumns    The form's grid column count (1-4).
 * @param sectionColumns The desired columns for THIS group of fields (defaults
 *                       to the grid width = one field per cell).
 * @returns A new array of fields with colSpan applied where needed.
 */
export function applyAutoColSpan(
  fields: FormField[],
  gridColumns: number,
  sectionColumns?: number,
): FormField[] {
  const grid = clampGrid(gridColumns);
  if (grid <= 1) return fields;

  return fields.map(field => {
    if ((field as { type?: string }).type === 'section-divider') return field;
    const eff = resolveColSpan(field, grid, sectionColumns);
    if (eff > 1) return { ...field, colSpan: eff };
    // eff === 1: strip any stale larger colSpan so it doesn't overflow a
    // narrower grid than the author imagined.
    if (field.colSpan != null && field.colSpan !== 1) return { ...field, colSpan: 1 };
    return field;
  });
}

/**
 * System field names that are always auto-managed by the platform and should
 * never appear on create/edit forms regardless of how they are declared on the
 * schema.
 *
 * ⭐ This is the SAME object the write path refuses — `SERVER_OWNED_FIELD_NAMES`
 * in `sanitize.ts`, whose header carries the roster's full rationale. It used
 * to be a second hand-written copy here, and the copies drifted: this one had
 * dropped `owner_id` from the rendered form while the write-side copy still
 * emitted it, so an edit form showed the user business inputs and sent back the
 * ownership column anyway (objectui#10108). One object, one invariant — a form
 * never writes a field it refuses to render.
 */
const SYSTEM_FIELD_NAMES = SERVER_OWNED_FIELD_NAMES;

/**
 * Filter out auto-managed system fields (id, audit timestamps, tenant/owner ids).
 * Applied in BOTH create and edit modes, because these fields are always
 * server-populated and rendering them as inputs (even when disabled) just
 * clutters the form. The detail page surfaces the audit metadata via
 * `RecordMetaFooter`.
 *
 * One exception, for `mode` `'create'` alone: the `id` of an external object
 * that needs it from the person ({@link createAsksForId}, objectstack#46593).
 */
export function filterSystemFields(
  fields: FormField[],
  objectSchema?: any,
  mode?: string,
): FormField[] {
  const asksForId = mode === 'create' && createAsksForId(objectSchema);
  return fields.filter((field) => {
    if (SYSTEM_FIELD_NAMES.has(field.name) && !(asksForId && field.name === 'id')) return false;
    const objField = objectSchema?.fields?.[field.name];
    // Honor `hidden: true` — internal/system fields (e.g. database_url,
    // metadata JSON blobs) must never surface as editable inputs in an
    // auto-generated form. The list grid (ObjectGrid) and detail drawer
    // already drop hidden fields; the auto-form is the one place that did
    // not, which leaked e.g. sys_environment.metadata as a raw JSON
    // textarea into the edit dialog. Applied in create AND edit.
    if (objField?.hidden === true) return false;
    // Also drop fields the schema explicitly marks readonly — these are
    // platform-managed (e.g. id alias, formula result columns) — and fields
    // hand-locked by `uiReadonly`: no person edits them in a dialog, so
    // neither dialog draws an input for them (`fieldStaticallyReadOnlyByHand`,
    // the one hand-lock read in `@object-ui/core`).
    if (fieldStaticallyReadOnlyByHand(objField)) return false;
    return true;
  });
}

/**
 * Filter out auto-generated/readonly fields for create/edit mode.
 *
 * Dropped:
 * - `formula`, `summary`, `autonumber`, `master_detail` field types (server-computed).
 * - A field of any type carrying an `expression` (`isExpressionComputedField`):
 *   the engine computes and stores it, so it is computed exactly as a `formula` is.
 * - Fields with `readonly: true` on the object schema (e.g. `id`, `created_at`).
 * - Well-known system field names (id, created_at/createdAt, updated_at/updatedAt, etc.),
 *   even when the schema omits `readonly` — these are always platform-managed.
 *
 * Callers can force a readonly field back into the form by marking it
 * `hidden: false, readonly: false` in FormField overrides.
 *
 * @param fields - The form fields array
 * @param objectSchema - The object schema with original field metadata
 * @returns Filtered fields array
 */
export function filterCreateModeFields(
  fields: FormField[],
  objectSchema?: any
): FormField[] {

  return fields.filter(field => {
    // Drop well-known system-managed fields by name (id, created_at, updated_at, …).
    if (SYSTEM_FIELD_NAMES.has(field.name)) return false;

    // Check FormField.type directly (mapped type like 'field:formula')
    if (field.type && AUTO_GENERATED_FORM_TYPES.has(field.type)) return false;

    // Check against object schema field type + readonly flag
    if (!objectSchema?.fields) return true;
    const objField = objectSchema.fields[field.name];
    if (!objField) return true; // keep fields not in schema (custom fields)

    // Drop fields the schema declares as readonly — they are auto-managed —
    // and hand-locked (`uiReadonly`) fields: a console create leaves them out
    // and the server applies their `defaultValue`.
    if (fieldStaticallyReadOnlyByHand(objField)) return false;

    return !isAutoGeneratedFieldType(objField.type) && !isExpressionComputedField(objField);
  });
}

/**
 * Filter auto-generated computed fields (formula, summary, etc.) — applied in
 * CREATE mode only. In edit mode these fields remain visible so users can see
 * their current computed values rendered as readonly.
 *
 * A field of any type carrying an `expression` is dropped here too
 * (objectstack#31759): the engine computes it on insert, so a create form has
 * no value to show and nothing the user types would stand.
 */
export function filterAutoGeneratedFields(
  fields: FormField[],
  objectSchema?: any,
): FormField[] {
  return fields.filter((field) => {
    if (field.type && AUTO_GENERATED_FORM_TYPES.has(field.type)) return false;
    const objField = objectSchema?.fields?.[field.name];
    if (!objField) return true;
    return !isAutoGeneratedFieldType(objField.type) && !isExpressionComputedField(objField);
  });
}

/**
 * Container-query-based grid classes for laying out form FIELDS inside a
 * section. Uses `@container` / `@md:` / `@2xl:` / `@4xl:` variants so the grid
 * responds to the form's actual width (modal / drawer) instead of
 * the viewport — a narrow modal stays single-column regardless of viewport size.
 *
 * `1` maps to `undefined` so the caller falls back to the form renderer's
 * default single-column stack (`space-y-4`).
 */
export const CONTAINER_GRID_COLS: Record<number, string | undefined> = {
  1: undefined,
  2: 'grid gap-4 grid-cols-1 @md:grid-cols-2',
  3: 'grid gap-4 grid-cols-1 @md:grid-cols-2 @2xl:grid-cols-3',
  4: 'grid gap-4 grid-cols-1 @md:grid-cols-2 @2xl:grid-cols-3 @4xl:grid-cols-4',
};

/** Clamp an arbitrary column count into the 1–4 keys of {@link CONTAINER_GRID_COLS}. */
export function containerGridColsFor(columns: number | undefined): string | undefined {
  const cols = columns && columns > 0 ? Math.min(Math.floor(columns), 4) : 1;
  return CONTAINER_GRID_COLS[cols];
}

/**
 * The field grid of a sectioned form whose sections do not all fit one grid
 * (objectui#12548): one column below `@md`, twelve tracks from `@md` up.
 *
 * Twelve is the least count every authored section density divides
 * (`@objectstack/spec` `FormSectionSchema.columns` is `1 | 2 | 3 | 4`), so in
 * this grid a field's colSpan is in TWELFTHS of the row: 12 / 6 / 4 / 3 for a
 * 1 / 2 / 3 / 4-column section. The form renderer draws a twelfths colSpan as
 * one class per tier, keeping each density's step ladder from
 * {@link CONTAINER_GRID_COLS} (at most two per row at `@md`, three at `@2xl`,
 * four at `@4xl`); its table is `TWELVE_TRACK_SPAN_CLASS` in
 * `@object-ui/components`' form renderer.
 *
 * ⛔ A literal, never assembled: Tailwind's scanner reads source text.
 */
export const TWELVE_TRACK_GRID_COLS = 'grid gap-4 grid-cols-1 @md:grid-cols-12';

/**
 * How many fields per row a section draws where neither it nor its form
 * declares `columns` (objectui#12592): two from the container's `@md` tier up,
 * one below it, so a phone keeps its single column.
 *
 * An undeclared density is the renderer's choice by available width, and a
 * declared one — `1` included — is drawn as written (the section-`columns`
 * fork on objectui#12521, ruled 6204264665; `@objectstack/spec` dropped
 * `FormSectionSchema.columns`' `default(1)` in objectstack-ai/objectstack#23740,
 * so an undeclared section reaches every host). The container query makes
 * "available width" literal: the same section draws one per row in a narrow
 * drawer or on a phone, and two in a dialog or a page.
 */
export const UNDECLARED_SECTION_COLUMNS = 2;

/** An authored column count clamped into the 1–4 grid keys; anything else reads as not declared. */
function declaredColumns(n: unknown): number | undefined {
  return typeof n === 'number' && n > 0 ? Math.min(Math.floor(n), 4) : undefined;
}

/**
 * One section's fields per row: its declared `columns` as written, else the
 * form's declared `columns` (what an undeclared section always filled), else
 * `undeclared` — {@link UNDECLARED_SECTION_COLUMNS} on every page host; the
 * dialog passes its own count ({@link dialogUndeclaredColumns}).
 */
export function sectionColumnsFor(
  sectionColumns: unknown,
  formColumns: unknown,
  undeclared: number = UNDECLARED_SECTION_COLUMNS,
): number {
  return declaredColumns(sectionColumns) ?? declaredColumns(formColumns) ?? undeclared;
}

/**
 * The ONE grid width of a sectioned form: the form's declared `columns`, else
 * the widest section's {@link sectionColumnsFor}.
 *
 * @param formColumns    The form's DECLARED `columns` (`undefined` when none).
 * @param sectionColumns The DECLARED `columns` of every section the form draws.
 * @param undeclared     The count an undeclared section draws (see {@link sectionColumnsFor}).
 */
export function sectionedFormColumns(
  formColumns: unknown,
  sectionColumns: ReadonlyArray<unknown>,
  undeclared: number = UNDECLARED_SECTION_COLUMNS,
): 1 | 2 | 3 | 4 {
  const widest = sectionColumns.length
    ? Math.max(...sectionColumns.map((c) => sectionColumnsFor(c, formColumns, undeclared)))
    : undeclared;
  return (declaredColumns(formColumns) ?? widest) as 1 | 2 | 3 | 4;
}

/** The field grid a sectioned host draws, and how it lays out one section's fields on it. */
export interface SectionedGridLayout {
  /** The form's grid width in the 1–4 vocabulary (`FormSchema.columns`). */
  columns: 1 | 2 | 3 | 4;
  /** The field container's grid classes; `undefined` for a one-column form. */
  fieldContainerClass: string | undefined;
  /**
   * How many fields per row ONE section draws, given its DECLARED `columns`
   * (`undefined` when none): its own count, else the form's, else the
   * undeclared count, clamped to {@link columns}. A host that draws each
   * section on a grid of its own reads this instead of the shared field grid.
   */
  sectionColumns: (sectionColumns?: unknown) => number;
  /** Lay one section's fields out at that section's DECLARED `columns` (`undefined` when none). */
  layOut: (fields: FormField[], sectionColumns?: unknown) => FormField[];
}

/**
 * The ONE layout rule of a sectioned form — `ModalForm`, `ObjectForm`,
 * `TabbedForm` and `WizardForm` all call it (objectui#12548), and the
 * console's named and public form page reads its {@link SectionedGridLayout.sectionColumns}.
 *
 * Every section shares the form's single field grid (one form, one
 * react-hook-form instance — #2153/#2959), and every authored section must
 * still draw its OWN `columns` count per row: `FormSectionSchema.columns` is a
 * per-section count, whatever the other sections declare.
 *
 * - When every section's count is 1 or the grid's own width, the grid is
 *   {@link CONTAINER_GRID_COLS}' and the spans are {@link applyAutoColSpan}'s,
 *   byte for byte what a single-density form always drew: on that grid a
 *   one-column section's fields take the row and a full-width section's take
 *   one cell each, which is exactly their count.
 * - Otherwise a section's count does not fit that grid at some tier — a
 *   `columns: 2` section on a 3-wide grid spanned 2 of 3 cells, ONE field per
 *   row, and a `columns: 3` section on a 4-wide grid spanned 1 cell, FOUR per
 *   row (`Math.round(grid / sectionColumns)`). The grid becomes
 *   {@link TWELVE_TRACK_GRID_COLS} and each field spans twelfths of the row:
 *     1. `span: 'full'`, or a wide widget type, a repeater or a multi-file
 *        upload → 12, the whole row;
 *     2. an authored `colSpan` → that many of its SECTION's columns, clamped
 *        to them (it keeps winning over the density);
 *     3. otherwise → 12 / the section's columns.
 *
 * A section's count is clamped to the grid width, as it always was: the form
 * view's own `columns` outranks how a section fills it.
 *
 * Every host hands it what the AUTHOR wrote, never a count it resolved itself
 * (objectui#12592): an undeclared section and an undeclared form resolve here,
 * through {@link sectionColumnsFor} and {@link sectionedFormColumns}, so a
 * section that declares nothing draws {@link UNDECLARED_SECTION_COLUMNS} per
 * row on every page host. The dialog alone passes `undeclared` — its own
 * count for a field-heavy form ({@link dialogUndeclaredColumns}) — and every
 * page host leaves it at the default, so their output is what it was.
 *
 * @param formColumns    The form's DECLARED `columns` (`undefined` when none).
 * @param sectionColumns The DECLARED `columns` of every section the form draws.
 * @param undeclared     The count an undeclared section draws (see {@link sectionColumnsFor}).
 */
export function sectionedGridLayout(
  formColumns: unknown,
  sectionColumns: ReadonlyArray<unknown>,
  undeclared: number = UNDECLARED_SECTION_COLUMNS,
): SectionedGridLayout {
  const grid = sectionedFormColumns(formColumns, sectionColumns, undeclared);
  const density = (declared: unknown) =>
    Math.min(sectionColumnsFor(declared, formColumns, undeclared), grid);
  const fits = sectionColumns.every((c) => {
    const d = density(c);
    return d === 1 || d === grid;
  });

  if (fits) {
    return {
      columns: grid,
      fieldContainerClass: containerGridColsFor(grid),
      sectionColumns: density,
      layOut: (fields, declared) =>
        grid > 1 ? applyAutoColSpan(fields, grid, density(declared)) : fields,
    };
  }

  return {
    columns: grid,
    fieldContainerClass: TWELVE_TRACK_GRID_COLS,
    sectionColumns: density,
    layOut: (fields, declared) => {
      const d = density(declared);
      return fields.map((field) => {
        if ((field as { type?: string }).type === 'section-divider') return field;
        return { ...field, colSpan: twelfthsFor(field, d) };
      });
    },
  };
}

/** The twelfths of a row one field spans in a `sectionColumns`-wide section. */
function twelfthsFor(field: FormField, sectionColumns: number): number {
  const span = (field as { span?: 'auto' | 'full' }).span;
  if (span === 'full') return 12;
  if (field.colSpan != null) {
    const cells = Math.min(Math.max(1, Math.floor(field.colSpan)), sectionColumns);
    return (12 * cells) / sectionColumns;
  }
  if (isWideFormField(field)) return 12;
  return 12 / sectionColumns;
}

/**
 * Build the layout-related props for a *section's* inner form (`SchemaRenderer`).
 *
 * A section groups its fields and lays them out in `columns` columns. That grid
 * must be applied to the FIELD container INSIDE the form — not wrapped around
 * the whole form element. Wrapping the single `<form>` in a multi-column grid
 * (as the section variants used to) puts the entire form in the first grid cell
 * and leaves every other column permanently empty. Here we instead thread
 * `columns` + `fieldContainerClass` into the form so its own field container
 * becomes the multi-column grid — mirroring the flat-fields layout path.
 *
 * @param fields  Already-built (and permission-filtered) section fields.
 * @param columns Section column count (1–4).
 */
export function sectionFormLayout(
  fields: FormField[],
  columns: number | undefined,
): { fields: FormField[]; columns: number; fieldContainerClass?: string } {
  const cols = columns && columns > 1 ? Math.min(Math.floor(columns), 4) : 1;
  const laidOut = cols > 1 ? applyAutoColSpan(fields, cols) : fields;
  const fieldContainerClass = containerGridColsFor(cols);
  return {
    fields: laidOut,
    columns: cols,
    ...(fieldContainerClass ? { fieldContainerClass } : {}),
  };
}

/**
 * Infer the modal size for a dialog whose author declared none, from the
 * number of layout columns it will show.
 *
 * Mapping:
 * - 0–1 column → 'lg' (max-w-2xl)
 * - 2+ columns → 'xl' (max-w-5xl)
 *
 * ⛔ Never 'full' (objectui#12521): a derived dialog is bounded, and its width
 * follows its content (the objectui#12080 ruling). 'full' (95vw) stays
 * available to an author who declares `modalSize: 'full'`. The bound changes
 * no grid class an authored layout carries: the field grid's tiers are
 * container queries, so an authored section draws as many of its columns as
 * the bounded dialog's width admits.
 */
export function inferModalSize(columns: number): 'sm' | 'default' | 'lg' | 'xl' | 'full' {
  if (columns <= 1) return 'lg';
  return 'xl';
}

/**
 * The most fields a dialog lays out in ONE column (objectstack-ai/objectstack#35980).
 * See {@link dialogDrawsSingleColumn}. Six is the maintainer's choice (ruling
 * of record 7061696632 on #35980, over the card's proposed eight): measured at
 * 1366×768, six fields fit the dialog with nothing to scroll, and eight run
 * past its height cap. This constant is the one place the number lives.
 */
export const DIALOG_SINGLE_COLUMN_MAX_FIELDS = 6;

/**
 * Whether a dialog draws its fields one per row in the narrow `lg` size
 * (objectstack-ai/objectstack#35980): it lays out at most
 * {@link DIALOG_SINGLE_COLUMN_MAX_FIELDS} fields, and NOTHING in it declares
 * `columns` — not the form, and no section. A short create or edit form then
 * reads top to bottom, the way a list's 「New」 dialog is filled in.
 *
 * This reverses, for such a dialog, the development default of at least two
 * columns that its undeclared grid drew (objectui#12521,
 * objectstack-ai/objectstack#34607). It keeps the section-`columns` ruling on
 * objectui#12521 (6204264665): an undeclared count is still the renderer's
 * choice, and a declared one is drawn as written.
 * One declared count anywhere keeps the dialog as it was — the declared count
 * is drawn as written, the dialog is as wide as it needs, and an undeclared
 * section beside it keeps {@link dialogUndeclaredColumns}.
 *
 * @param fieldCount     The number of fields the dialog lays out.
 * @param formColumns    The form's authored `columns`.
 * @param sectionColumns Each section's authored `columns` (empty for a flat form).
 */
export function dialogDrawsSingleColumn(
  fieldCount: number,
  formColumns: unknown,
  sectionColumns: ReadonlyArray<unknown> = [],
): boolean {
  if (fieldCount > DIALOG_SINGLE_COLUMN_MAX_FIELDS) return false;
  if (declaredColumns(formColumns) !== undefined) return false;
  return sectionColumns.every((c) => declaredColumns(c) === undefined);
}

/**
 * How many fields per row a DIALOG draws where its author declared no
 * `columns` — on the form, and for a section on that section too
 * (objectstack-ai/objectstack#34607). Dialog-only: every page host keeps
 * {@link UNDECLARED_SECTION_COLUMNS} for a section and {@link inferColumns}
 * for a flat form.
 *
 * The count is {@link inferColumns} of the fields the dialog lays out, so a
 * field-heavy business form spreads across a wide dialog while a light one is
 * never thinned out — with two bounds:
 *
 * - FLOOR two: the dialog's earlier fixed default (objectui#12521). A dialog
 *   that declares nothing and lays out at most six fields never reaches
 *   this count: it draws one column ({@link dialogDrawsSingleColumn},
 *   objectstack-ai/objectstack#35980).
 * - CAP by the dialog's size: three in a bounded dialog, four only in a
 *   `full` one. The grid's tiers are container queries
 *   ({@link CONTAINER_GRID_COLS}), and the bounded `xl` dialog's field
 *   container already reaches the `@4xl` tier (`sm:max-w-5xl` is 64rem, less
 *   the scroller's `sm:px-6` leaves 61rem, over `@4xl`'s 56rem), so a
 *   four-wide grid would draw four columns there. A bounded dialog stops at
 *   three; the fourth column is the `full` dialog's.
 *
 * Below the container's `@md` tier every count draws one column, so the
 * phone sheet keeps its single column. A declared `columns` — `1` included —
 * never reaches this function: it is drawn as written (the section-`columns`
 * fork on objectui#12521, ruled 6204264665).
 *
 * @param fieldCount The number of fields the dialog lays out.
 * @param modalSize  The dialog's effective size (authored or inferred).
 */
export function dialogUndeclaredColumns(fieldCount: number, modalSize: string): 2 | 3 | 4 {
  const cap = modalSize === 'full' ? 4 : 3;
  return Math.min(Math.max(UNDECLARED_SECTION_COLUMNS, inferColumns(fieldCount)), cap) as 2 | 3 | 4;
}

/**
 * Main auto-layout orchestrator.
 * Applies intelligent defaults only when the user has not explicitly configured layout.
 *
 * @param formFields - Generated form fields
 * @param objectSchema - The original object schema (with field types)
 * @param schemaColumns - User-provided columns (from ObjectFormSchema)
 * @param mode - Form mode ('create' | 'edit' | 'view')
 * @returns Object with processed fields and inferred columns
 */
export function applyAutoLayout(
  formFields: FormField[],
  objectSchema: any,
  schemaColumns: number | undefined,
  mode: string | undefined
): { fields: FormField[]; columns: number | undefined } {
  let fields = [...formFields];

  // Step 1a: Always drop platform-managed system fields (id, audit timestamps,
  // tenant ids, etc.) from create AND edit forms. They're populated by the
  // driver/security plugin, and the detail page surfaces audit metadata via
  // RecordMetaFooter — so showing them as (disabled) inputs is pure clutter.
  fields = filterSystemFields(fields, objectSchema, mode);

  // Step 1b: In create mode, additionally drop formula/summary/auto-number
  // fields and any field carrying an `expression` (server-computed). In edit mode keep them so users can see their
  // current computed values, typically rendered as readonly.
  if (mode === 'create') {
    fields = filterAutoGeneratedFields(fields, objectSchema);
  }

  // Step 2: If user explicitly set columns, respect it but still apply auto colSpan
  if (schemaColumns !== undefined) {
    fields = applyAutoColSpan(fields, schemaColumns);
    return { fields, columns: schemaColumns };
  }

  // Step 3: Infer columns from field count
  const columns = inferColumns(fields.length);

  // Step 4: Apply auto colSpan for wide fields
  fields = applyAutoColSpan(fields, columns);

  return { fields, columns };
}
