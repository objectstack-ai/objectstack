/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Derive a master-detail child collection's grid columns + relationship FK from
 * object metadata, so a master-detail form can be configured with just the
 * child object name instead of a hand-authored columns block. Pure (no React /
 * no fetch) so it is unit-testable; the async schema fetch lives in the
 * component. The one side effect is an author diagnostic on the console —
 * `reportCurrencyColumnScale` (objectui#10783).
 */

import {
  DEFAULT_MAX_INLINE_GRID_COLUMNS,
  deriveInlineGridColumns,
  deriveInlineGridSortField,
  deriveInlineRowFormFields,
  fieldGroupsPlaceRelationship,
  referenceTargetOf,
} from '@objectstack/spec/browser-safe';
import type { Field as SpecField } from '@objectstack/spec/data';
import { summaryDeclaresCurrency, withRecordBeingEdited, type BooleanValueLabel, type GridColumn } from '@object-ui/fields';
import {
  declaresUnitCode,
  documentLineOrder,
  effectiveUiReadonlyWhen,
  fieldReadOnlyByHand,
  fieldStaticallyReadOnlyByHand,
  isExpressionComputedField,
  isOptionWithdrawn,
  quantityUnitCodePointers,
  recordFieldsRead,
  resolveDependsOnFields,
  withUnitCodePointer,
  type LineOrderEntry,
} from '@object-ui/core';

/**
 * Minimal shape of a MASTER-DETAIL CHILD object's schema, as returned by
 * `DataSource.getObjectSchema` — the `childSchema` parameter of every derive
 * function below (objectui#7324).
 *
 * Named for the child because that is the only thing it is ever used for, and
 * because `schemaDefaults.ts` holds a DIFFERENT shape under what used to be
 * the same name (`FieldDefaultsSchemaLike` now). The two are not
 * interchangeable: this one's field values are `any` — these functions read a
 * field's `type`, `label`, `options`, `hidden`, `reference` and more — while
 * the defaults one pins the four members that rule reads. Publishing both
 * under one name would have put a name on the package surface that already
 * meant something else two files over.
 *
 * NOT `@object-ui/types`' `ObjectSchemaMetadata`: that type requires `name`
 * and requires a `type` on every field, so the partial schemas these
 * functions are handed (and every fixture that exercises them) would stop
 * compiling. This is a deliberately structural parameter type — pass the
 * object document your data source serves.
 */
export interface ChildObjectSchemaLike {
  name?: string;
  fields?: Record<string, any>;
  /** The child object's whole-record hand lock (`ObjectSchema.uiReadonlyWhen`), folded onto its columns. */
  uiReadonlyWhen?: unknown;
}

/** Map an ObjectQL field type to a LineItems grid column type. */
export function fieldTypeToColumnType(type: string | undefined): GridColumn['type'] {
  switch (type) {
    case 'number':
    case 'percent':
    case 'slider':
      return 'number';
    // objectstack#36043 — a rating, a check, a person and a list of options
    // or tags each get the cell the main list edits them with, not a number
    // box, a yes/no select or a plain text box.
    case 'rating':
      return 'rating';
    case 'currency':
      return 'currency';
    // Three distinct controls, NOT one (objectui#3569). Collapsing `datetime`
    // and `time` onto the `date` column type fed both into an
    // `<input type="date">`: the time component was invisible on read, and
    // because that control emits a bare `YYYY-MM-DD`, merely touching the day
    // wrote the time OUT of the record. The grid can only pick the right
    // control — and the right read-only formatting — if the type survives here.
    case 'date':
      return 'date';
    case 'datetime':
      return 'datetime';
    case 'time':
      return 'time';
    case 'select':
    case 'picklist':
    case 'radio':
      return 'select';
    case 'boolean':
    case 'toggle':
      return 'boolean';
    case 'multiselect':
    case 'checkboxes':
      return 'multiselect';
    case 'tags':
      return 'tags';
    case 'lookup':
    case 'master_detail':
      return 'lookup';
    case 'user':
      return 'user';
    case 'file':
    case 'image':
    case 'avatar':
      return 'file';
    default:
      return 'text';
  }
}

/**
 * The type a child field's VALUE is drawn as, for {@link fieldTypeToColumnType}
 * (objectstack-ai/objectstack#34286).
 *
 * For every type but the two computed ones that is the field's own `type`. A
 * `formula` or `summary` field holds a value of ANOTHER type, and a column over
 * it used to map `type: 'formula'` itself, which no case names, so a formula
 * declaring `returnType: 'currency'` hydrated to a `text` column and printed
 * `157780` where its form face and its table cell print money.
 *
 * The reading is the formula cell's (`FormulaCellRenderer` in
 * `@object-ui/fields`, objectui#11748 / objectui#12111), applied to the
 * declaration alone because a column is typed before any value exists:
 *   - a `summary` that declares its currency (`summaryDeclaresCurrency`, the
 *     cell's own test, ADR-0144 D6 as amended) is money;
 *   - otherwise the declared `returnType` decides, as declared;
 *   - with neither, the field's own type, so the column hydrates as it always
 *     has (`text`). The cell's last arm, a JS number drawn as a number, reads
 *     the value, which a column does not have.
 * ⛔ Nothing is inferred from the expression or from its inputs, as in the cell.
 *
 * The declared value type is then a field type like any other, so
 * {@link fieldTypeToColumnType} maps it with no second table: `number` →
 * `number`, `currency` → `currency`, `date` → `date`, `boolean` → `boolean`
 * (a check cell, carrying the two option labels {@link optionsFor} draws for a
 * boolean field, objectstack#36043),
 * `text` → `text`. A currency column's code is resolved where every currency
 * column's is (`GridField`'s `columnCurrencies`, filled from the child field's
 * own `currencyConfig` by `parentCurrencyFieldsOf`, whatever the field's type).
 */
function columnValueType(d: any): string | undefined {
  const type = d?.type;
  if (type !== 'formula' && type !== 'summary') return type;
  if (type === 'summary' && summaryDeclaresCurrency(d)) return 'currency';
  return typeof d?.returnType === 'string' ? d.returnType : type;
}

/** Image-flavoured field types whose picker should be restricted to images. */
const IMAGE_TYPES = new Set(['image', 'avatar']);

/**
 * The CEL source of a field `isExpressionComputedField` accepts: the bare
 * string, or the `{ dialect, source }` envelope's `source`.
 */
function expressionSource(d: any): string {
  return typeof d.expression === 'string' ? d.expression : d.expression.source;
}

/** Carry a file field's upload constraints onto its grid column: `multiple`,
 *  the field's `accept` list, or an `image/*` restriction for image fields.
 *  Values already present on the column (author-supplied) are left untouched. */
function applyFileColumnProps(col: GridColumn, d: any): void {
  if (col.multiple == null && d?.multiple) col.multiple = true;
  if (col.accept == null) {
    if (Array.isArray(d?.accept) && d.accept.length > 0) col.accept = d.accept;
    else if (IMAGE_TYPES.has(d?.type)) col.accept = ['image/*'];
  }
}

/**
 * A column's options, from its child field. A `boolean` / `toggle` field has
 * no options of its own, so it gets two, keyed `'true'` / `'false'`, whose
 * LABELS are the session's word for each value, drawn by `booleanLabel`
 * (objectui#12924): the words its check cell is read as (objectstack#36043).
 *
 * The labels used to be the literals `Yes` / `No`, so the line-items grid's
 * select and its read-only cells read English on every locale. They now come
 * from the one rule that names a boolean value as a word,
 * `useBooleanValueLabel` in `@object-ui/fields` (`common.yes` / `common.no`,
 * objectui#11689), which the caller holds and hands in: this module is pure,
 * so it has no translator of its own. ⛔ No default stands in for a missing
 * one; every derive function below REQUIRES it, so a caller cannot draw the
 * options in a language the session is not in.
 */
function optionsFor(def: any, booleanLabel: BooleanValueLabel): GridColumn['options'] | undefined {
  const valueType = columnValueType(def);
  if (valueType === 'boolean' || valueType === 'toggle') {
    return [
      { label: booleanLabel(true), value: 'true' },
      { label: booleanLabel(false), value: 'false' },
    ];
  }
  const raw = def?.options;
  if (!Array.isArray(raw)) return undefined;
  return raw.map((o: any) =>
    typeof o === 'object' && o !== null
      ? {
        label: String(o.label ?? o.value),
        value: String(o.value),
        // Read by the cell on each line, as the record form reads it (objectstack#46040). A removed option's is never
        // met: the line that holds it names it, and no other is offered it (objectstack#45521).
        ...(o.visibleWhen != null ? { visibleWhen: o.visibleWhen } : {}),
      }
      : { label: String(o), value: String(o) },
  );
}

/**
 * The column types that carry the child field's options (objectstack#36043):
 * the choices of a select or multi-select cell, and the two words a check cell
 * is read as. A tags cell carries none: like the list view's tags cell, it
 * offers the tags it holds plus free text, and reads no option list.
 */
function takesOptions(type: GridColumn['type']): boolean {
  return type === 'select' || type === 'multiselect' || type === 'boolean';
}

/**
 * The extras a `user`, `lookup` or `rating` cell reads from its child field
 * (objectstack#36043, objectstack#45957): whether a person or lookup cell holds
 * several records, and how many stars a rating cell draws. A key the column
 * already carries is kept.
 */
function applyPickerColumnProps(col: GridColumn, d: any): void {
  if ((col.type === 'user' || col.type === 'lookup') && col.multiple == null && d?.multiple === true) col.multiple = true;
  if (col.type === 'rating' && col.max == null && Number.isInteger(d?.max) && d.max > 0) col.max = d.max;
}

/**
 * The child lookup or `user` FIELD's picker keys, carried onto its column in
 * memory (objectstack#41749, objectstack#45414): `lookupFilters`,
 * `allowCreate` and `dependsOn`, read by the grid's cell exactly as the record
 * form's picker reads them off the field. Never authored `formColumns` keys:
 * the spec's inline column declares none of them, so the field's declaration
 * is the only one there is, and an authored column, typed or not, carries it
 * too. `dependsOnLabels` names the parents as the line's form does: a line's
 * grid need not draw a column for each.
 *
 * Carried only onto a column over the field's own target: the filters name
 * fields of that object, and a column an author pointed at another object
 * would send them to the wrong one. A person column's target is its type's.
 *
 * A line is one record being edited, so filters that read `{ $record }` get
 * the record form's own stamp (`withRecordBeingEdited`, objectstack#44929),
 * each hop's object named off the child's field map: the cell resolves the
 * entries against its line, unsaved cells included, as the line's form does.
 */
type LookupColumnPicker = Pick<SpecField, 'lookupFilters' | 'allowCreate' | 'dependsOn'> & {
  dependsOnLabels?: Record<string, string>;
};

function withLookupPicker(
  col: GridColumn,
  d: Record<string, unknown> | null | undefined,
  childSchema: ChildObjectSchemaLike | undefined,
): GridColumn {
  if ((col.type !== 'lookup' && col.type !== 'user') || !d) return col;
  const target = referenceTargetOf(d);
  if (!target || (referenceTargetOf(col) ?? col.reference) !== target) return col;
  const lookupFilters = Array.isArray(d.lookupFilters) && d.lookupFilters.length > 0
    ? (d.lookupFilters as LookupColumnPicker['lookupFilters'])
    : undefined;
  const allowCreate = typeof d.allowCreate === 'boolean' ? d.allowCreate : undefined;
  const dependsOn = Array.isArray(d.dependsOn) && d.dependsOn.length > 0
    ? (d.dependsOn as NonNullable<LookupColumnPicker['dependsOn']>)
    : undefined;
  if (lookupFilters === undefined && allowCreate === undefined && dependsOn === undefined) return col;
  const next = { ...col } as GridColumn & LookupColumnPicker;
  if (lookupFilters !== undefined) next.lookupFilters = lookupFilters;
  if (allowCreate !== undefined) next.allowCreate = allowCreate;
  if (dependsOn !== undefined) Object.assign(next, dependsOnKeys(dependsOn, childSchema));
  return withRecordBeingEdited(next, childSchema?.fields);
}

/** `dependsOn` as a column carries it, with the parents' labels. */
function dependsOnKeys(
  dependsOn: NonNullable<LookupColumnPicker['dependsOn']>,
  childSchema: ChildObjectSchemaLike | undefined,
): Pick<LookupColumnPicker, 'dependsOn' | 'dependsOnLabels'> {
  return {
    dependsOn,
    dependsOnLabels: Object.fromEntries(resolveDependsOnFields(dependsOn).flatMap((name) => {
      const label = childSchema?.fields?.[name]?.label;
      return typeof label === 'string' && label ? [[name, label]] : [];
    })),
  };
}

/**
 * The child select FIELD's `dependsOn` and its options' own conditions, carried
 * onto its column in memory (objectstack#46040), so that the cell offers on each
 * line what the line's form offers. Never authored `formColumns` keys, as the
 * picker keys above. An option an author listed on the column takes the
 * condition of the field's option of the same value.
 */
function withOptionRules(
  col: GridColumn,
  d: Record<string, unknown> | null | undefined,
  childSchema: ChildObjectSchemaLike | undefined,
): GridColumn {
  if ((col.type !== 'select' && col.type !== 'multiselect') || !Array.isArray(col.options) || !Array.isArray(d?.options)) return col;
  const conditions = new Map((d.options as unknown[]).flatMap((o) => {
    const { value, visibleWhen } = (o !== null && typeof o === 'object' ? o : {}) as { value?: unknown; visibleWhen?: unknown };
    return visibleWhen != null ? [[String(value), visibleWhen] as const] : [];
  }));
  const dependsOn = Array.isArray(d.dependsOn) && d.dependsOn.length > 0
    ? (d.dependsOn as NonNullable<LookupColumnPicker['dependsOn']>)
    : undefined;
  if (conditions.size === 0 && dependsOn === undefined) return col;
  return {
    ...col,
    options: col.options.map((o) => ({ ...(conditions.has(String(o.value)) ? { visibleWhen: conditions.get(String(o.value)) } : {}), ...o })),
    ...(dependsOn !== undefined ? dependsOnKeys(dependsOn, childSchema) : {}),
  };
}

/**
 * The `unitConfig` of a unit code child field, carried onto its text column in
 * memory (objectstack#44333), so the cell is the record form's unit picker and
 * not a box for the raw code. Which fields are unit code fields is the form's
 * answer (`withUnitCodePointer`): one declaring `unitMode: 'code'`, or the
 * `unitField` a `record`-mode quantity of the same child object names. Like the
 * picker keys above, never an authored `formColumns` key: the spec's inline
 * column declares no `unitConfig`. A column an author gave another type keeps
 * the control that type draws.
 */
function withUnitCode(
  col: GridColumn,
  d: Record<string, unknown> | null | undefined,
  childSchema: ChildObjectSchemaLike | undefined,
): GridColumn {
  if (col.type !== 'text' || !d || typeof d !== 'object') return col;
  const pointers = quantityUnitCodePointers(Object.values(childSchema?.fields ?? {}));
  const unitField = withUnitCodePointer(d, pointers.get(col.name));
  return declaresUnitCode(unitField) ? ({ ...col, unitConfig: unitField.unitConfig } as GridColumn) : col;
}

/**
 * What a child field declares about its numbers (`type`, `scale`, `max`,
 * `useGrouping`), carried onto its `number` column in memory
 * (objectstack#44864), so a line's price shows the decimals of its field and a
 * discount its percent sign, as in a list. Never an authored `formColumns`
 * key; an authored column typed `number` over such a field gets it too. A
 * field that declares none of it leaves the column as it is: a plain number.
 */
function withNumberField(col: GridColumn, d: Record<string, unknown> | null | undefined): GridColumn {
  if (col.type !== 'number' || !d || typeof d !== 'object') return col;
  const type = columnValueType(d) === 'percent' ? 'percent' : 'number';
  const declared = Object.fromEntries(['scale', 'max', 'useGrouping'].filter((key) => d[key] != null).map((key) => [key, d[key]]));
  if (type === 'number' && declared.scale === undefined && declared.useGrouping === undefined) return col;
  return { ...col, numberField: { type, ...declared } } as GridColumn;
}

/**
 * The child field's word for an empty amount (`nullLabel`), carried onto its
 * column in memory (objectstack#46047) and read by `GridFieldWidget`'s
 * read-only cells. Never an authored `formColumns` key.
 */
function withNullLabel(col: GridColumn, d: Record<string, unknown> | null | undefined): GridColumn {
  return d && typeof d.nullLabel === 'string' && d.nullLabel !== '' ? ({ ...col, nullLabel: d.nullLabel } as GridColumn) : col;
}

/**
 * Find the field on the child object that points back to the parent — the
 * master_detail/lookup field whose `reference` is the parent object. Prefer
 * `master_detail` over `lookup` when both exist.
 */
export function findRelationshipField(
  childSchema: ChildObjectSchemaLike | undefined,
  parentObjectName: string,
): string | undefined {
  const fields = childSchema?.fields;
  if (!fields || typeof fields !== 'object') return undefined;
  let lookupMatch: string | undefined;
  for (const [name, def] of Object.entries(fields)) {
    const d = def as any;
    if (d?.reference !== parentObjectName) continue;
    if (d?.type === 'master_detail') return name; // strongest match
    if (d?.type === 'lookup' && !lookupMatch) lookupMatch = name;
  }
  return lookupMatch;
}

/**
 * Derive editable grid columns from a child object's fields — the grid an
 * inline master-detail collection draws when its author listed no columns.
 *
 * WHICH columns, in what order, and which are `defaultHidden`, is
 * `@objectstack/spec`'s rule, `deriveInlineGridColumns` (objectui#11345): it
 * skips system / audit fields, sort-position fields, fields flagged `system`,
 * `readonly` or `hidden`, non-editable types, the back-reference FK to the
 * parent and any `exclude`d name, and keeps every other field. Past the
 * visible budget ({@link DEFAULT_MAX_INLINE_GRID_COLUMNS}, the spec's) the
 * overflow is flagged `defaultHidden` — collapsed into the grid's column
 * chooser, never dropped; required columns always stay visible. Pass
 * `maxColumns: 0` to flag none. The rule lives in the spec so that an
 * author-time tool (objectstack's `field-no-consumers` lint) credits exactly
 * the columns this grid draws, and the two cannot disagree.
 *
 * What each column carries — label, cell type, options, lookup target,
 * conditional rules, computed expression — is built here, from the child
 * field, by {@link deriveColumn}. `booleanLabel` is required: it draws the
 * option labels of a `boolean` / `toggle` child field in the session language
 * (see `optionsFor`, objectui#12924).
 */
export function deriveColumns(
  childSchema: ChildObjectSchemaLike | undefined,
  opts: { booleanLabel: BooleanValueLabel; relationshipField?: string; exclude?: string[]; maxColumns?: number },
): GridColumn[] {
  const fields = childSchema?.fields;
  if (!fields || typeof fields !== 'object') return [];
  const derived = deriveInlineGridColumns(childSchema, {
    relationshipField: opts.relationshipField,
    exclude: opts.exclude,
    maxColumns: opts.maxColumns ?? DEFAULT_MAX_INLINE_GRID_COLUMNS,
  });
  return derived.map(({ name, defaultHidden }) => {
    const col = deriveColumn(name, fields[name], opts.booleanLabel, childSchema);
    return defaultHidden ? { ...col, defaultHidden } : col;
  });
}

/**
 * Build one derived grid column from its child field definition `d`. A falsy
 * `d` (the field map holds `null` / `undefined` / `0` / `''` / `false` under
 * that name) still builds a plain text column headed by the field name.
 */
function deriveColumn(
  name: string,
  d: any,
  booleanLabel: BooleanValueLabel,
  childSchema: ChildObjectSchemaLike | undefined,
): GridColumn {
  const col: GridColumn = {
    name,
    label: d?.label || name,
    type: fieldTypeToColumnType(columnValueType(d)),
    required: !!d?.required,
  };
  const options = optionsFor(d, booleanLabel);
  if (takesOptions(col.type) && options) col.options = options;
  applyPickerColumnProps(col, d);
  if (col.type === 'lookup') {
    col.reference = d?.reference;
    // The display pointer is read in `@objectstack/spec`'s spelling,
    // `displayField` (objectui#11070 round 6). This read used to be
    // `display_field || reference_field` with no camel leg, so a spec-valid
    // def's `displayField` never reached the column. The `display_field` leg
    // is retired, with no alias: a def served through `ObjectStackAdapter`
    // reaches here with a stored `display_field` already stamped onto
    // `displayField` by the ingestion fold (objectui#7650 ruling A). An
    // external caller of this PUBLIC export that passes an unfolded
    // `childSchema` loses the snake value; the round's changeset states that
    // break. `reference_field` stays behind it: `FieldSchema` declares no
    // twin the fold could stamp it onto. The same read recurs in
    // `hydrateColumns` below.
    col.displayField = d?.displayField || d?.reference_field;
  }
  if (col.type === 'file') applyFileColumnProps(col, d);
  // Field-level CEL conditional rules (B2 in grids). Carried through verbatim
  // so the grid cell evaluates them per row (against the row + `parent`
  // header).
  if (d?.readonlyWhen) col.readonlyWhen = d.readonlyWhen;
  // The child FIELD's hand-lock predicate (`uiReadonlyWhen`), carried onto its
  // column in memory: the cell folds it into the same per-row read-only verdict
  // (`resolveFieldRuleState`). Not a `formColumns` key an author writes.
  // The EFFECTIVE predicate (objectstack#37402): a child field that declares
  // no hand lock of its own carries the child object's whole-record one.
  const handLockWhen = effectiveUiReadonlyWhen(d, childSchema);
  if (handLockWhen) (col as { uiReadonlyWhen?: unknown }).uiReadonlyWhen = handLockWhen;
  markOwnHandLock(col, d);
  if (d?.requiredWhen) col.requiredWhen = d.requiredWhen;
  // A field carrying an arithmetic `expression` (e.g. amount = quantity *
  // unit_price) becomes a live read-only computed column. The expression may
  // be a bare string or the normalized CEL envelope `{ dialect, source }`;
  // `isExpressionComputedField` is the one reading of "carries one", shared
  // with every other edit gate (objectstack#31759).
  if (isExpressionComputedField(d)) {
    col.computed = true;
    col.expr = expressionSource(d);
    col.required = false; // computed → never user-entered, so never required
    if (typeof d?.scale === 'number') col.scale = d.scale;
  }
  return withNullLabel(withNumberField(withUnitCode(withOptionRules(withLookupPicker(col, d, childSchema), d, childSchema), d, childSchema), d), d);
}

/**
 * objectui#10783 — an authored `scale` on a column that renders as `currency`
 * is reported, because the grid does not read it.
 *
 * A currency amount's decimal places are its currency's: `GridField`'s
 * `currencyWidth` takes the resolved currency's CLDR fraction digits and never
 * the column's `scale` (ruling B on objectstack-ai/objectstack#19629, ruling 乙
 * on objectstack-ai/objectstack#19910). `@objectstack/spec` 17.5.0 refuses the
 * key on an inline grid column that DECLARES `type: 'currency'`, and its own
 * docblock says the reach stops there: an identity-only entry
 * (`{ name: 'amount', scale: 2 }`) takes its type from the child field at
 * render time, here, so it still parses. `objectui validate` cannot see it
 * either: the `object-form` mirror judges a subform's `columns` with the spec's
 * own `InlineGridColumnSchema` (objectui#11266), and the child object's fields
 * are not in the document it judges. Only `defineStack` refuses it, at
 * publish, by resolving `name` against the child object's fields: on a
 * placing field group's `formColumns` (the child FK's `inlineColumns` until
 * spec 19.1.0; a form view's `subforms[].columns` was
 * the other carrier until protocol 19 retired the form's `subforms`), and only
 * when the stack declares that child object (objectstack-ai/objectstack#20927). Nothing
 * in objectui does that, and this is the first place in objectui the child
 * field is known, so the report is made here — ⛔ never a silent drop.
 *
 * The declared arm is reported too. The `object-form` mirror refuses a typed
 * currency column carrying `scale` in a `subforms[].columns` entry, because it
 * takes `InlineGridColumnSchema` by reference (objectui#11266); the spec held a
 * form view's `subforms[].columns` to the same schema from 17.6.0 until
 * protocol 19 retired that key. No validator runs between the `subforms` an
 * `ObjectForm` is handed (the block's own prop, or the list the host derives
 * from the parent's field groups) and this function, so such a column can
 * still arrive here, and it is reported rather than read in silence.
 *
 * Once per column per page load (the `sectionFields.ts` convention): this runs
 * on every child-schema resolve. The first sentence is the spec's refusal with
 * the same subject; it is a warning, not a refusal, and the column still
 * renders at its currency's minor unit.
 */
const reportedCurrencyColumnScales = new Set<string>();
function reportCurrencyColumnScale(
  col: GridColumn,
  childObject: string | undefined,
  hydrated: boolean,
): void {
  if (col.scale === undefined) return;
  const of = childObject ? ` of '${childObject}'` : '';
  const key = `${childObject ?? ''}:${col.name}:${hydrated ? 'hydrated' : 'declared'}:${String(col.scale)}`;
  if (reportedCurrencyColumnScales.has(key)) return;
  reportedCurrencyColumnScales.add(key);
  const how = hydrated
    ? `takes type 'currency' from child field '${col.name}'${of}`
    : `declares type 'currency'${of}`;
  console.warn(
    `[object-ui] \`scale\` is not valid on a \`currency\` inline grid column — delete the key. ` +
      `Inline grid column '${col.name}' ${how}, so its \`scale: ${String(col.scale)}\` is not read: ` +
      `the currency's CLDR fraction digits (2 for USD, 0 for JPY, 3 for KWD) decide how the cell ` +
      `displays the amount and the width a computed amount is rounded to.`,
  );
}

/**
 * Fill in missing widget metadata on author-supplied grid columns from the
 * child object's field definitions. A view often lists columns as bare
 * `{ name, label }` (the common, ergonomic authoring form) — without a `type`
 * those cells fall back to a plain text `<Input>`, so a lookup, date, number or
 * picklist field silently renders as free text. This resolves each such
 * column's `type` (plus `options` / `reference` / computed `expr`) from the
 * schema, exactly as {@link deriveColumns} would, while preserving the author's
 * column set, order and labels. A column that already declares a `type` is left
 * untouched — the author's explicit choice always wins.
 *
 * A column that renders as `currency` and carries an authored `scale`, whether
 * its type is declared or hydrated, is reported by
 * {@link reportCurrencyColumnScale} (objectui#10783): the grid does not read
 * that key.
 *
 * `booleanLabel` is required for the same reason as on {@link deriveColumns}:
 * an untyped column over a `boolean` / `toggle` child field hydrates into a
 * check cell whose two option labels it draws (objectui#12924; a check cell
 * since objectstack#36043).
 */
export function hydrateColumns(
  columns: GridColumn[] | undefined,
  childSchema: ChildObjectSchemaLike | undefined,
  opts: { booleanLabel: BooleanValueLabel },
): GridColumn[] {
  const cols = columns ?? [];
  const fields = childSchema?.fields;
  if (!cols.length || !fields || typeof fields !== 'object') return cols;
  return cols.map((col) => {
    if (col.type) {
      if (col.type === 'currency') reportCurrencyColumnScale(col, childSchema?.name, false);
      // explicit type — respect the author's choice, save the child field's
      // hand lock, which no authored column may open (objectstack#36806), and
      // its lookup's or person's picker keys and its unit code, which no column declares
      // (objectstack#41749, objectstack#44333)
      const def = (fields as any)[col.name];
      return withNullLabel(withNumberField(withUnitCode(withOptionRules(withLookupPicker(withHandLock(col, def, childSchema), def, childSchema), def, childSchema), def, childSchema), def), def);
    }
    const d = (fields as any)[col.name];
    if (!d) return col; // unknown field — leave as-is (grid falls back to text)
    // A formula / summary column takes the type its VALUE is declared as
    // (objectstack-ai/objectstack#34286), see `columnValueType`.
    const type = fieldTypeToColumnType(columnValueType(d));
    if (type === 'currency') reportCurrencyColumnScale(col, childSchema?.name, true);
    const next: GridColumn = { ...col, type };
    if (next.label == null) next.label = d?.label || col.name;
    if (next.required == null) next.required = !!d?.required;
    const options = optionsFor(d, opts.booleanLabel);
    if (takesOptions(type) && options && !next.options) next.options = options;
    applyPickerColumnProps(next, d);
    if (type === 'lookup') {
      if (next.reference == null) next.reference = d?.reference;
      // The same read as `deriveColumns` above (objectui#11070 round 6).
      if (next.displayField == null) next.displayField = d?.displayField || d?.reference_field;
    }
    if (type === 'file') applyFileColumnProps(next, d);
    if (next.readonlyWhen == null && d?.readonlyWhen) next.readonlyWhen = d.readonlyWhen;
    Object.assign(next, withHandLock(next, d, childSchema));
    if (next.requiredWhen == null && d?.requiredWhen) {
      next.requiredWhen = d.requiredWhen;
    }
    if (!next.computed && isExpressionComputedField(d)) {
      next.computed = true;
      next.expr = expressionSource(d);
      next.required = false; // computed → never user-entered, so never required
      if (typeof d?.scale === 'number') next.scale = d.scale;
    }
    return withNullLabel(withNumberField(withUnitCode(withOptionRules(withLookupPicker(next, d, childSchema), d, childSchema), d, childSchema), d), d);
  });
}

/**
 * The child FIELD's hand lock carried onto an authored line-item column
 * (objectstack#36806): `uiReadonly: true` and `uiReadonlyWhen`, in memory only
 * (never authored `formColumns` keys), read by `GridFieldWidget`'s per-row
 * cell verdict. Derived columns never list a `uiReadonly` child field
 * (`deriveInlineGridColumns` skips it); an AUTHORED column may name one, typed
 * or not, and the lock must hold there too — no server strip stands behind it.
 * A child field that declares no hand lock of its own carries the child
 * object's `uiReadonlyWhen` instead (the object level of the same model).
 */
function withHandLock(
  col: GridColumn,
  d: Record<string, unknown> | undefined,
  childSchema: ChildObjectSchemaLike | undefined,
): GridColumn {
  if (!d) return col;
  const lockStatic = d.uiReadonly === true;
  // The EFFECTIVE predicate (objectstack#37402): the field's own, else the
  // child object's whole-record `uiReadonlyWhen`.
  const lockWhen = effectiveUiReadonlyWhen(d, childSchema);
  const ownsLock = childFieldOwnsHandLock(d);
  if (!lockStatic && lockWhen == null && !ownsLock) return col;
  const next = { ...col } as GridColumn & { uiReadonly?: boolean; uiReadonlyWhen?: unknown };
  if (lockStatic) next.uiReadonly = true;
  // The FIELD's predicate, never a column's own: the column may not open it.
  if (lockWhen != null) next.uiReadonlyWhen = lockWhen;
  markOwnHandLock(next, d);
  return next;
}

/**
 * The PARENT's whole-record hand lock over its inline lines
 * (objectstack#38249): while the parent object's `uiReadonlyWhen` holds over
 * the parent record, a person adds, duplicates, removes, reorders and edits no
 * line of it by hand. The lines are records of the CHILD object, whose own
 * predicates cannot read the parent's columns, so the parent's lock reaches
 * them here, as one more default under the same override the object level
 * reads (`effectiveUiReadonlyWhen`, `@object-ui/core` `handLock.ts`): a child
 * field that declares a hand lock of its own — `uiReadonly: true` or a
 * `uiReadonlyWhen` — is judged by that declaration instead, so
 * `uiReadonlyWhen: P\`false\`` keeps that one cell editable on a locked
 * document; `uiReadonly: false` is not such a declaration.
 *
 * Declared writes (REST, import, actions, flows) are untouched: nothing on the
 * server reads either key.
 */

/**
 * The in-memory mark a derived or hydrated column carries when its child field
 * declares a hand lock of its own, so the parent's lock does not reach it.
 * Never an authored `formColumns` key: an authored column with no child
 * schema read carries no mark, and the parent's lock then locks it (the hand
 * lock fails closed).
 */
const OWN_HAND_LOCK = 'uiReadonlyOwn';

/** Probe object for {@link childFieldOwnsHandLock}: its predicate is a value no field can declare. */
const OBJECT_DEFAULT_PROBE = { uiReadonlyWhen: Object.freeze({}) };

/**
 * True when a child field declares a hand lock of its own and is therefore
 * judged by it rather than by any object-level default — the child object's or
 * the parent's. Asked of `effectiveUiReadonlyWhen` itself, so this reads the
 * one override rule rather than restating it.
 */
export function childFieldOwnsHandLock(def: Record<string, unknown> | null | undefined): boolean {
  if (!def) return false;
  return effectiveUiReadonlyWhen(def, OBJECT_DEFAULT_PROBE) !== OBJECT_DEFAULT_PROBE.uiReadonlyWhen;
}

function markOwnHandLock(col: GridColumn, d: Record<string, unknown> | null | undefined): void {
  if (childFieldOwnsHandLock(d)) (col as Record<string, unknown>)[OWN_HAND_LOCK] = true;
}

/**
 * A collection's columns under its parent's whole-record hand lock: every
 * column whose child field does not own a hand lock is locked on every row
 * (`uiReadonly: true`, the in-memory carry `GridFieldWidget` judges first); a
 * column whose field owns one keeps its own verdict.
 */
export function lockColumnsByParentHandLock(columns: readonly GridColumn[]): GridColumn[] {
  return columns.map((col) =>
    (col as Record<string, unknown>)[OWN_HAND_LOCK] === true
      ? col
      : ({ ...col, uiReadonly: true } as GridColumn),
  );
}

/**
 * Whether a line of this child object may still be edited by hand under its
 * parent's whole-record hand lock: some child field owns a hand lock that is
 * not static (`uiReadonly: true` / `readonly: true` still lock it), so its
 * cell is judged by its own predicate. Read over the whole field map, not the
 * drawn columns, so the answer fails open: a caller that greys a form's Edit on
 * it keeps Edit live whenever any line cell might open.
 */
export function childLinesOpenUnderParentHandLock(childSchema: ChildObjectSchemaLike | null | undefined): boolean {
  const fields = childSchema?.fields;
  if (!fields || typeof fields !== 'object') return false;
  return Object.values(fields).some(
    (d) => !!d && typeof d === 'object' && childFieldOwnsHandLock(d as Record<string, unknown>)
      && !fieldStaticallyReadOnlyByHand(d as Record<string, unknown>),
  );
}

/**
 * Whether the PARENT's whole-record hand lock holds over the parent row, for a
 * line host that has the parent's served definition and row at hand: the record
 * page's `record:line_items` panel and its edit state's body-table editor
 * (objectstack#38521), the same verdict `MasterDetailForm` reads for the edit
 * form (objectstack#38249). It is `fieldReadOnlyByHand` of a field that
 * declares nothing, i.e. the object's `uiReadonlyWhen` itself, over the row
 * with every parent field seeded `null` (as the form seeds it) and `previous`
 * the stored row. `false` when the parent declares no `uiReadonlyWhen`. With no
 * row yet the predicate is judged over an empty record, which locks: the hand
 * lock fails closed, since nothing on the server judges it.
 */
export function parentHandLockHolds(
  parentSchema: { uiReadonlyWhen?: unknown; fields?: unknown } | null | undefined,
  parentRow: Record<string, unknown> | null | undefined,
  context: { previous?: Record<string, unknown>; scope?: Record<string, unknown>; parentObjectName?: string },
): boolean {
  const lock = parentSchema?.uiReadonlyWhen;
  if (lock == null) return false;
  const ruleRecord: Record<string, unknown> = {};
  if (parentRow) {
    const fields = parentSchema?.fields;
    const names = Array.isArray(fields)
      ? fields.map((f) => (f as { name?: unknown } | null)?.name).filter((n): n is string => typeof n === 'string')
      : fields && typeof fields === 'object' ? Object.keys(fields) : [];
    for (const name of names) ruleRecord[name] = null;
    for (const [k, v] of Object.entries(parentRow)) if (v !== undefined) ruleRecord[k] = v;
  }
  return fieldReadOnlyByHand({}, ruleRecord, {
    object: { uiReadonlyWhen: lock },
    previous: context.previous ?? parentRow ?? undefined,
    scope: context.scope,
    fieldContext: `object '${context.parentObjectName ?? 'parent'}' uiReadonlyWhen`,
  });
}

/**
 * Field names for a child's full "row form" (the per-row expand editor) — the
 * form an inline master-detail collection opens when its author listed no
 * `formFields`.
 *
 * WHICH fields, in what order, is `@objectstack/spec`'s rule,
 * `deriveInlineRowFormFields` (objectui#11428), the row-form twin of the
 * `deriveInlineGridColumns` rule {@link deriveColumns} reads: it skips system /
 * audit fields, sort-position fields, fields flagged `system` or `hidden`, the
 * computed types, the back-reference FK to the parent and any `exclude`d name,
 * and keeps every other field in the child's field order. So it is broader than
 * the grid: `readonly` fields and the rich types a grid cell omits (textarea,
 * richtext, json, file, …) stay, since the form has room for them. The rule
 * lives in the spec so that an author-time tool (objectstack's
 * `field-no-consumers` lint) credits exactly the fields this form draws.
 *
 * WHETHER a row offers the form at all is the spec's `isInlineRowFormOffered`,
 * which `MasterDetailForm` asks. How each named field renders is the form's own
 * per-field builder, over these names.
 */
export function deriveFormFields(
  childSchema: ChildObjectSchemaLike | undefined,
  opts: { relationshipField?: string; exclude?: string[] } = {},
): string[] {
  return deriveInlineRowFormFields(childSchema, {
    relationshipField: opts.relationshipField,
    exclude: opts.exclude,
  });
}

/** Inline-edit form factor. */
export type InlineMode = 'grid' | 'form';

/**
 * Resolve the inline-edit form factor of a child collection: the DECLARED
 * value, else `'grid'`.
 *
 * Only an author's `'grid'` or `'form'` (the placing field group's
 * `inlineEdit`, or a `details[]` entry's `inlineMode`) picks the per-row form; anything else —
 * absent, or a boolean the spec refuses — is the editable line-item grid. The
 * form factor is never inferred from the child's shape: a smart default that
 * turned the grid into a per-row dialog once a child gained a long-text field
 * or a ninth field changed the parent's entry form behind the author's back
 * (objectstack#41410, ruling Q2 of 7732150933 on objectstack#41407; the
 * maintainer's 2026-12-15 06:07Z words on derived defaults, as
 * objectstack#41400 records them: 「这种还是应该以主动声明为准」). Under the
 * default a long-text field stays
 * editable: a `textarea` is a grid cell, and a grid row opens the child's full
 * form when that form draws fields the cells omit (rich text, JSON) — the
 * spec's `isInlineRowFormOffered` decides that, not this function. `os lint`
 * asks the author of a placed child with long-text or JSON fields to declare a
 * form factor (`relationship/placed-child-form-factor`).
 *
 * `childSchema` and `opts` are not read; they stay so the published signature
 * (`@object-ui/plugin-form` and its `/core` subpath) is unchanged for callers.
 */
export function resolveInlineMode(
  _childSchema: ChildObjectSchemaLike | undefined,
  inlineEdit: boolean | InlineMode | undefined,
  _opts: { relationshipField?: string } = {},
): InlineMode {
  return inlineEdit === 'form' ? 'form' : 'grid';
}

/**
 * The placing group's own grid keys (objectstack#41414, ruling 7732150933
 * Q4/Q5): the first of the PARENT's field groups that places `child.field`
 * (`fieldGroupsPlaceRelationship`: a bare child name names every FK of that
 * child, `object.field` one), read as {@link deriveDetail}'s overrides. Only a
 * declared value is returned; a key the group leaves out is absent, and then
 * nothing else answers for it: the child FK's `inlineColumns` / `inlineEdit` /
 * `inlineAmountField` were retired in spec 19.1.0 (the ADR-0087 conversion
 * `field-inline-grid-keys-to-placing-group` moved them onto this group), so
 * absent columns are derived from the child, an absent form factor is the grid
 * and an absent totals column is no total.
 *
 * `columns` is the group's `formColumns` as declared, in its order, with every
 * key an entry carries (ADR-0035, Derivation rules).
 *
 * A totals line (and the tax stack under it) is drawn only where the metadata
 * declares one (ruling 7720512413: only a total the metadata states is summed).
 * Nothing is derived: not by a column's name, not by a computed column, not by
 * the last currency or numeric column.
 */
export function placingGroupOverrides(
  parentFieldGroups: unknown,
  childObject: string,
  relationshipField: string,
): { columns?: GridColumn[]; inlineEdit?: InlineMode; amountField?: string } {
  if (!Array.isArray(parentFieldGroups)) return {};
  const group = parentFieldGroups.find((g) => fieldGroupsPlaceRelationship([g], childObject, relationshipField)) as
    | { formColumns?: unknown; inlineEdit?: unknown; amountField?: unknown }
    | undefined;
  if (!group) return {};
  return {
    ...(Array.isArray(group.formColumns) && group.formColumns.length > 0 ? { columns: group.formColumns as GridColumn[] } : {}),
    ...(group.inlineEdit === 'grid' || group.inlineEdit === 'form' ? { inlineEdit: group.inlineEdit } : {}),
    ...(typeof group.amountField === 'string' && group.amountField.length > 0 ? { amountField: group.amountField } : {}),
  };
}

/** The names a computed column's expression reads on the line, `qty` or `record.qty`; not the functions it calls. */
export const operandsOf = (expr: unknown): readonly string[] =>
  typeof expr === 'string'
    ? recordFieldsRead(expr) ?? (expr.match(/[A-Za-z_]\w*/g) ?? []).filter((name) => name !== 'record')
    : [];

/**
 * The columns a line grid works out for its total without drawing them
 * (`GridField`'s `offGridColumns`, objectstack#45096): the child field
 * `amountField` names, when `columns` leaves it out, and every computed field
 * its expression reads, however deep, that `columns` leaves out too. A formula
 * the grid does not hold keeps the value the server last stored, so the total
 * stood still while the lines moved, and a new line added nothing.
 *
 * In memory only: nothing here is drawn, offered in the column chooser or
 * judged by the row form's offer, and the author's `columns` are untouched.
 */
export function offGridAmountColumns(
  columns: readonly GridColumn[] | undefined,
  amountField: string | undefined,
  childSchema: ChildObjectSchemaLike | null | undefined,
): GridColumn[] {
  const fields = childSchema?.fields;
  if (!amountField || !fields || typeof fields !== 'object') return [];
  const listed = new Map((columns ?? []).map((c) => [c.name, c]));
  const seen = new Set<string>();
  const out: GridColumn[] = [];
  const visit = (name: string): void => {
    if (seen.has(name)) return;
    seen.add(name);
    const d = (fields as Record<string, any>)[name];
    const computed = isExpressionComputedField(d);
    const expr = listed.get(name)?.expr ?? (computed ? expressionSource(d) : undefined);
    if (!listed.has(name) && d && typeof d === 'object' && (computed || name === amountField)) {
      const col: GridColumn = { name, label: d.label || name, type: fieldTypeToColumnType(columnValueType(d)) };
      if (computed) Object.assign(col, { computed, expr }, typeof d.scale === 'number' ? { scale: d.scale } : undefined);
      out.push(withNumberField(col, d));
    }
    operandsOf(expr).forEach(visit);
  };
  visit(amountField);
  return out;
}

/**
 * The child fields a line's edit may empty though the grid draws no column for
 * them (`GridField`'s `offGridColumns`, objectstack#46040): those of the line's
 * full form whose choices hang on another field of the line. The form empties
 * them when that field changes, and their values are saved with the line.
 */
export function offGridDependentColumns(
  columns: readonly GridColumn[] | undefined,
  childSchema: ChildObjectSchemaLike | null | undefined,
  relationshipField: string | undefined,
): GridColumn[] {
  const fields = childSchema?.fields;
  if (!fields || typeof fields !== 'object') return [];
  const listed = new Set((columns ?? []).map((c) => c.name));
  return deriveFormFields(childSchema, { relationshipField }).flatMap((name) => {
    const d = (fields as Record<string, any>)[name];
    if (listed.has(name) || !d || d.readonly === true) return [];
    const conditional = Array.isArray(d.options) && d.options.some((o: any) => o?.visibleWhen != null && !isOptionWithdrawn(o));
    if (!conditional && !(Array.isArray(d.dependsOn) && d.dependsOn.length > 0)) return [];
    // No word of a column that is never drawn is read.
    const col = deriveColumn(name, d, String, childSchema);
    return col.type === 'lookup' || col.type === 'user' || col.type === 'select' || col.type === 'multiselect'
      ? [withHandLock(col, d, childSchema)]
      : [];
  });
}

export interface DerivedDetail {
  childObject: string;
  relationshipField: string;
  columns: GridColumn[];
  /** Field names for the per-row expand form (broader than `columns`). */
  formFields: string[];
  /** Inline-edit form factor (grid = editable cells; form = list + per-row form). */
  mode: InlineMode;
  /**
   * The child column summed for the running total: the caller's `amountField`
   * (a page `subforms[].amountField` or `details[].amountField`), else the
   * placing group's `amountField` ({@link placingGroupOverrides}). Absent = no
   * total.
   */
  amountField?: string;
  /** Child field holding the line sort position, if any — the grid stamps it on
   *  drag-reorder so order persists (excluded from the editable columns). */
  sortField?: string;
  /** objectstack#46624 — the order the lines are read in, `sortField` first. */
  lineOrder: LineOrderEntry[];
}

/**
 * Resolve a child collection's full config (FK + columns) from its object
 * schema. Throws when no relationship to the parent can be found. The caller
 * supplies any explicit overrides (relationshipField / columns / amountField),
 * which win over the placing group's and the derived values, and the required
 * `booleanLabel`, which
 * is not an override: it draws a `boolean` / `toggle` column's two option
 * labels in the session language (objectui#12924, see {@link deriveColumns}).
 */
export function deriveDetail(
  childObject: string,
  childSchema: ChildObjectSchemaLike | undefined,
  parentObjectName: string,
  override: {
    booleanLabel: BooleanValueLabel;
    relationshipField?: string;
    columns?: GridColumn[];
    amountField?: string;
    inlineEdit?: boolean | InlineMode;
    /**
     * The PARENT's served `fieldGroups` (objectstack#41414): the group that
     * places this child answers the columns, the form factor and the totals
     * column the caller leaves unset ({@link placingGroupOverrides}).
     */
    parentFieldGroups?: unknown;
  },
): DerivedDetail {
  const relationshipField = override.relationshipField || findRelationshipField(childSchema, parentObjectName);
  if (!relationshipField) {
    throw new Error(
      `MasterDetailForm: could not find a lookup/master_detail field on "${childObject}" referencing "${parentObjectName}". ` +
      `Set relationshipField explicitly.`,
    );
  }
  const { booleanLabel } = override;
  const placed = placingGroupOverrides(override.parentFieldGroups, childObject, relationshipField);
  const declaredColumns = override.columns?.length ? override.columns : placed.columns;
  const columns = declaredColumns
    ? hydrateColumns(declaredColumns, childSchema, { booleanLabel })
    : deriveColumns(childSchema, { relationshipField, booleanLabel });
  const amountField = override.amountField || placed.amountField;
  const formFields = deriveFormFields(childSchema, { relationshipField });
  // Resolve mode from the explicit override, else the placing group's
  // `inlineEdit`, else the grid (objectstack#41410, objectstack#41414).
  const inlineEdit = override.inlineEdit ?? placed.inlineEdit;
  const mode = resolveInlineMode(childSchema, inlineEdit, { relationshipField });
  // The line-position field is the spec's to name (the names stay private to
  // it), so the grid columns, the row form and this field share one list.
  const sortField = deriveInlineGridSortField(childSchema);
  // An entry grid opens in the order people drag its lines into, not in the
  // sort of the child's list view (objectstack#46624).
  const lineOrder = documentLineOrder(childSchema);
  return { childObject, relationshipField, columns, formFields, mode, amountField, sortField, lineOrder };
}
