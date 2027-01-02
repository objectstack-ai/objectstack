// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Dimension display-label resolution (ADR-0021).
 *
 * Analytics groups by the raw stored value of a dimension field. In three cases
 * that value is NOT human-readable:
 *
 *  - **a field that declares a non-empty `options` list** — grouped by the
 *    stored option `value` (e.g. `backlog`), but the user-facing text is the
 *    matching option `label` (e.g. `Backlog`). The condition is the declared
 *    list itself (`Array.isArray(meta.options) && meta.options.length > 0`),
 *    never the field's `type` — `options` is optional on every field in the
 *    spec schema, so naming types here would be wrong in both directions: it
 *    would miss fields that DO resolve, and promise resolution for ones that
 *    declare no options (a free-input `tags` field). `select` is the usual
 *    author of such a list, not the test for one.
 *  - **the reference class** (`REFERENCE_VALUE_TYPES`: `lookup`,
 *    `master_detail`, `user`, `tree`) — grouped by the foreign-key `id` (e.g.
 *    `8eqtuKI4G9IhUsPS`), but the user-facing text is the related record's
 *    display field (its name/title). All four store an id and all four resolve
 *    the same way (#16390); a `user` dimension's target is `sys_user`, whether
 *    the field spells `reference` out or leaves it to the type.
 *  - **a unit code field** (ADR-0158) — grouped by the stored unit code (e.g.
 *    `H87`), but the user-facing text is the unit's label, by the one rule the
 *    grid, the form and the record page show it by: see
 *    {@link unitCodeLabels}.
 *
 * `resolveDimensionLabels` post-processes the result rows IN PLACE, replacing the
 * raw value at `row[dimension.name]` with its display label when one is found.
 * Unresolved values are left untouched so an orphaned id still renders as itself
 * rather than blanking out, except for a reader the referenced object's read
 * rules restrict, who is told `(restricted)` ({@link referenceLabels}).
 * Date / number / plain-string dimensions are no-ops.
 *
 * The resolution LOGIC lives here (and is unit-tested); the low-level capabilities
 * — reading an object's field map, fetching id→label pairs, translating a
 * select option's label (#16773), reading an organization's unit labels and
 * translating a standard unit's name — are injected via {@link DimensionLabelDeps}
 * so this module stays free of any engine OR i18n dependency: a select option's
 * label is looked up in a translation bundle by the SAME translator the
 * object-metadata REST endpoint uses (`translateObject`, `@objectstack/spec/system`),
 * called from the plugin bridge (`plugin.ts`) — not reimplemented here, so
 * there stays exactly ONE copy of "translate a select option label".
 */

import type { NotAnOption } from '@objectstack/spec/ai';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import {
  isMultiValueField,
  referenceTargetOf,
  resolveDisplayField,
  STANDARD_UNIT_NAMES,
  type DisplayNameObjectMeta,
} from '@objectstack/spec/data';
import { bucketDateKey, bucketKeyToCalendarRange, filterValuesNotAnOption, isBucketGranularity } from '@objectstack/core';
import type { MayTellOfField } from './field-read-admission.js';
import type { ReferenceValueReader } from './filter-reference-values.js';
import { isReadRefusal, type DeclaredReferenceNameReader } from './declared-reference-names.js';
import { RESTRICTED_BUCKET } from './strategies/cross-object-rebucket.js';

/** The minimal field shape this resolver needs. */
export interface FieldMetaLite {
  type?: string;
  /**
   * The referenced object's name, for a member of the reference class
   * (`lookup` / `master_detail` / `user` / `tree`). Optional even for one of
   * those: a `user` field's target is fixed by the TYPE, so `referenceTargetOf`
   * supplies `sys_user` when the field omits it.
   */
  reference?: string;
  /** Select options — the value→label source. */
  options?: Array<{ value: unknown; label?: string }>;
  /** Whether a type that may hold several values does ({@link isMultiValueField}). */
  multiple?: boolean;
  /** The unit declaration (ADR-0158 U4) of a quantity or of a unit code field. */
  unitConfig?: unknown;
  /** Whether a reader refused the referenced record may still see its name ({@link referenceLabels}). */
  referenceNameVisible?: boolean;
}

/** The object an organization's own units of measure are rows of (ADR-0158 U3). */
export const ORGANIZATION_UNIT_OBJECT = 'sys_unit';

/** Capabilities the resolver needs from the runtime (injected by the plugin). */
export interface DimensionLabelDeps {
  /** Return the field map for an object, or `undefined` if unknown. */
  getObjectFields(objectName: string): Record<string, FieldMetaLite> | undefined;
  /**
   * Fetch a map of `id → display label` for the given ids of a target object.
   * The implementation chooses the target's display field. An id left out of the
   * map is a record the caller cannot read, or none at all. One it read that has
   * no title to show is labelled by its own id under a `scope`, so that it is
   * not taken for one of those.
   *
   * `scope` (ADR-0021 D-C, #3602) is the TARGET object's own read scope — the
   * RLS/tenant `FilterCondition` the implementation must AND into the label
   * lookup so this never reveals a related record the target object's RLS would
   * hide. The label lookup is a per-record read (`group by id`) dressed as an
   * aggregate; without the scope it leaks display names whenever the referenced
   * object is more restricted than the base object whose rows carry the id.
   * `undefined` means "no scope for this object" (global table / unrestricted
   * caller) — the same contract as the read-scope provider.
   *
   * `context` is the request's ExecutionContext — the SECOND belt on the same
   * read (#3602). `scope` is the analytics layer's own predicate; forwarding the
   * context lets the ENGINE's middleware chain scope this per-record read
   * itself, so it stays scoped even if a caller ever reaches this hook without
   * a resolved `scope`. Implementations bridging to an ObjectQL engine MUST
   * forward it; a bridge with nowhere to put it may ignore it.
   */
  fetchRecordLabels(
    targetObject: string,
    ids: unknown[],
    scope?: Record<string, unknown>,
    context?: ExecutionContext,
  ): Promise<Map<unknown, string>>;
  /**
   * Translate a `select` field's authored `options[]` into `locale` (#16773).
   *
   * A select option's `label` (`SelectOptionSchema.label`, `packages/spec`) is
   * a PLAIN string — never an inline `I18nLabel` map — so its translation, if
   * any, lives in an i18n TRANSLATION BUNDLE keyed
   * `objects.<object>.fields.<field>.options.<value>`, the same address
   * `translateObject` (`@objectstack/spec/system`) resolves for
   * `GET /meta/object/:name` (the object-metadata REST endpoint the console's
   * list/kanban/grid renderers already read their translated option labels
   * from). A picklist-bound field (`picklist: '<name>'`) also inherits its
   * list's labels, `picklists.<name>.options.<value>`, where no field-level
   * entry exists (#22178) — the bridge hands the translator the field's
   * `picklist`, as that endpoint does. This hook is how that SAME translator
   * reaches an analytics dimension's option labels too, for the display pass
   * and the sort-key pass alike — implemented once, in the plugin bridge
   * (`plugin.ts`), by calling `translateObject` itself; nothing here
   * reimplements the lookup.
   *
   * Optional, and `undefined` (no i18n service registered, or nothing for
   * this object/field/locale) means "no translation available" — the caller
   * then falls back to the field's own authored `options[].label`, exactly
   * the pre-existing (locale-blind) behaviour. `locale` is threaded PER CALL,
   * never captured when `DimensionLabelDeps` is built, because one instance
   * is reused across every request.
   */
  translateSelectOptions?(
    objectName: string,
    fieldName: string,
    options: Array<{ value: unknown; label?: string }>,
    locale: string | undefined,
  ): Array<{ value: unknown; label?: string }> | undefined;
  /**
   * The platform's name of a standard unit code in `locale` (ADR-0158 L2), or
   * `undefined` when no translation is served; the caller then names the unit
   * in English from the standard unit table.
   */
  translateStandardUnit?(code: string, locale: string | undefined): string | undefined;
  /**
   * `code → label` of every unit of the organization's own
   * ({@link ORGANIZATION_UNIT_OBJECT}) the caller may read: `scope` and
   * `context` are {@link fetchRecordLabels}' two belts, on this object. All of
   * them, not only the codes an answer holds, because whether a label names
   * one unit is a fact about the units ({@link unitCodeLabels}). A code is
   * left out when its unit is retired (ADR-0158 L1), and when the rows read
   * for it do not agree on one label (a member of several organizations reads
   * one row per organization, and a grouped row does not say whose code it
   * holds).
   */
  fetchOrganizationUnitLabels?(
    scope?: Record<string, unknown>,
    context?: ExecutionContext,
  ): Promise<Map<unknown, string>>;
  /**
   * [#47764] Which of the values a filter compares a reference field with are
   * records of the target object the caller can read: `scope` and `context` are
   * {@link fetchRecordLabels}' two belts (`filter-reference-values.ts`).
   * Without it no reference value is judged.
   */
  readReferenceValues?: ReferenceValueReader;
  /**
   * [#48227] The names a field's `referenceNameVisible` serves this caller of
   * records they are refused (`declared-reference-names.ts`). Without it such a
   * record is shown as one whose field declares nothing.
   */
  fetchDeclaredReferenceNames?: DeclaredReferenceNameReader;
  /** Whether the door serves records of `object` at all ({@link withServedLabelTargets}). Absent: it does. */
  servesTarget?(object: string): boolean;
}

/**
 * Resolve the TARGET object's read scope for a label lookup (#3602). Returns the
 * object's RLS/tenant `FilterCondition`, `null`/`undefined` when the object is
 * unscoped, or a rejected promise when the scope cannot be resolved — in which
 * case the resolver fails CLOSED (skips that dimension's labels) rather than
 * fetching unscoped names.
 */
export type LabelScopeResolver = (
  targetObject: string,
) => Promise<Record<string, unknown> | null | undefined> | Record<string, unknown> | null | undefined;

/**
 * The object a reference-typed dimension field points at, or `undefined` when
 * the field is not one (#16390).
 *
 * Delegates to spec's `referenceTargetOf` — the declared SINGLE arbiter of
 * "what does this field expand into" — so this module reads the reference class
 * from the one place that defines it (`REFERENCE_VALUE_TYPES`: `lookup`,
 * `master_detail`, `user`, `tree`) instead of restating a subset of it. Two
 * things follow that a hand-written `type in {lookup, master_detail} &&
 * field.reference` test got wrong:
 *
 *  - a `user` dimension (and a `tree` one) grouped by a stored FK id used to
 *    render that raw id where every sibling member rendered a name — the axis
 *    of any "by person" chart was a column of user ids;
 *  - a `user` field authored WITHOUT `reference` still names a target, because
 *    `sys_user` is a CONSTANT OF THE TYPE that `referenceTargetOf` materializes.
 *    Requiring the author to restate it is precisely the disagreement between
 *    two readers of one field that arbiter exists to end.
 */
function referenceLabelTarget(meta: FieldMetaLite | undefined): string | undefined {
  return meta ? referenceTargetOf(meta) : undefined;
}

/**
 * The text each of `values`, ids of `target` held by the column `col`, is shown
 * as: the one reading the display pass and the sort-key pass both make, so an
 * order is the order of what the reader sees. A value absent from the map is
 * shown as stored.
 *
 * - A record the caller can read: its name, read inside the target's own read
 *   scope (#3602).
 * - [#48227] A record they are refused, on a field that declares
 *   `referenceNameVisible`: what the engine serves on `$expand`, the name, or the
 *   id where the record is gone.
 * - Any other id with no name, for a caller the target's read scope restricts:
 *   {@link RESTRICTED_BUCKET}, the text a group by a FIELD of a record they
 *   cannot read takes. It says one thing of an unreadable record and of one that
 *   does not exist, so it tells nobody which ids are records.
 * - The same for a caller no such scope restricts, or of an object this door
 *   serves nobody: the id stays, as `$expand` leaves it.
 *
 * `undefined` when the scope cannot be resolved (fail closed: no name is read).
 */
async function referenceLabels(
  col: { object: string; column: string; meta: FieldMetaLite | undefined },
  target: string,
  values: unknown[],
  deps: DimensionLabelDeps,
  resolveScope: LabelScopeResolver | undefined,
  context: ExecutionContext | undefined,
): Promise<Map<unknown, string> | undefined> {
  let scope: Record<string, unknown> | null | undefined;
  let refused = false;
  try {
    scope = await resolveScope?.(target);
  } catch {
    return undefined;
  }
  let labels: Map<unknown, string>;
  try {
    labels = new Map(await deps.fetchRecordLabels(target, values, scope ?? undefined, context));
  } catch (error) {
    // A caller refused the whole object is told what one refused the record is.
    if (!isReadRefusal(error)) throw error;
    refused = true;
    labels = new Map();
  }
  if ((scope == null && !refused) || deps.servesTarget?.(target) === false) return labels;

  const unnamed = values.filter((id) => id != null && !labels.has(id));
  if (unnamed.length === 0) return labels;
  if (col.meta?.referenceNameVisible === true && deps.fetchDeclaredReferenceNames) {
    let sourceScope: Record<string, unknown> | null | undefined;
    let resolved = true;
    try {
      sourceScope = await resolveScope?.(col.object);
    } catch {
      resolved = false;
    }
    if (resolved) {
      const names = await deps.fetchDeclaredReferenceNames(col.object, col.column, target, unnamed, sourceScope ?? undefined, context);
      for (const [id, name] of names) labels.set(id, name);
    }
  }
  for (const id of unnamed) if (!labels.has(id)) labels.set(id, RESTRICTED_BUCKET);
  return labels;
}

/**
 * A dimension as the label passes read it: its row key (`name`), the `field`
 * the dataset declares (a column of the base object, or a relationship path
 * `hop.column`), and — for a path — `columnObject`, the object the path's
 * COLUMN lives on.
 *
 * `columnObject` is the answer of the one hop resolver (`columnObjectOf`,
 * `hop-object.ts`) the query joins the hop with, computed by the caller that
 * holds the compiled cube and the host's hop reference. ⛔ This module walks no
 * path itself: a second copy of that walk could name a different object than
 * the one the query read.
 */
export interface LabelDimension {
  name: string;
  field: string;
  /** The object the field's column lives on; omitted ⇒ the base object, `field` read verbatim. */
  columnObject?: string;
}

/**
 * Where a dimension's column is declared: the object and the column's name on
 * it. A relationship path `account.owner_id` with `columnObject: 'crm_account'`
 * reads `owner_id` on `crm_account`; a dimension without `columnObject` reads
 * `field` verbatim on the base object, so a dotted path nobody resolved finds
 * no field meta and its stored value renders as itself.
 */
function dimensionColumn(baseObject: string, dim: LabelDimension): { object: string; column: string } {
  if (!dim.columnObject) return { object: baseObject, column: dim.field };
  return { object: dim.columnObject, column: dim.field.slice(dim.field.lastIndexOf('.') + 1) };
}

/** The field meta a dimension's column declares, on the object it lives on. */
function dimensionFieldMeta(
  baseObject: string,
  dim: LabelDimension,
  deps: DimensionLabelDeps,
): { object: string; column: string; meta: FieldMetaLite | undefined; holdsUnitCode: boolean } {
  const { object, column } = dimensionColumn(baseObject, dim);
  const fields = deps.getObjectFields(object);
  return { object, column, meta: fields?.[column], holdsUnitCode: holdsUnitCode(fields, column) };
}

/**
 * The label of each stored value of a column that declares select options, or
 * `undefined` for one that declares none. The options are the ones
 * `translateSelectOptions` answers for `locale` (#16773), else the authored
 * ones, read under the object and column that declare them: the hop object's,
 * for a relationship path. The one reading every pass that names a select value
 * makes: the rows, the sort keys and a filter's values ({@link answerFilterOptionLabels}).
 */
function optionLabelsOf(
  col: ReturnType<typeof dimensionFieldMeta>,
  deps: DimensionLabelDeps,
  locale: string | undefined,
): Map<unknown, string> | undefined {
  const options = col.meta?.options;
  if (!Array.isArray(options) || options.length === 0) return undefined;
  const labelByValue = new Map<unknown, string>();
  for (const opt of deps.translateSelectOptions?.(col.object, col.column, options, locale) ?? options) {
    if (opt && opt.label != null) labelByValue.set(opt.value, String(opt.label));
  }
  return labelByValue;
}

/**
 * [#45042] What `query_dataset` hands `AnalyticsService.queryDataset` to name
 * the select values of the caller's filter by, and the slot the answer is
 * written to: for each of `fields` that declares select options, its option
 * labels by stored value, in `locale`. A field is spelled as the filter spells
 * it, a column of the dataset's object or a relationship path.
 *
 * [#45369] `multiValue` is the second slot: those of `labels`' fields that store
 * a list of options, by the spec's one definition ({@link isMultiValueField}).
 * There a `$contains` names one member of the list, a whole option value, where
 * on any other field it looks for a piece of text.
 *
 * [#45539] `steps` is the third: each of `fields` as the fields it walks, one
 * for a column of the dataset's object and one a hop for a relationship path,
 * by the object that declares each. It says where a field's own label is read.
 *
 * No slot holds a field this caller may not be told of. Every slot stays unset
 * where no query ran against the live source, or no label could be read.
 */
export interface FilterOptionLabelRequest {
  readonly fields: readonly string[];
  readonly locale: string | undefined;
  labels?: ReadonlyMap<string, ReadonlyMap<unknown, string>>;
  multiValue?: ReadonlySet<string>;
  steps?: ReadonlyMap<string, ReadonlyArray<{ readonly object: string; readonly field: string }>>;
}

/**
 * Answer `request`. A field is read as a dimension over it is
 * ({@link LabelDimension}), so a value in the filter and the same value in a row
 * are named alike. A field is answered for only where `mayTell` lets this caller
 * be told of it. No record is read. A label is decoration: a fault leaves the
 * slots unset and is logged, and the answer stands.
 */
export async function answerFilterOptionLabels(
  request: FilterOptionLabelRequest,
  baseObject: string,
  columnObjectOfField: (field: string) => string,
  deps: DimensionLabelDeps,
  mayTell: MayTellOfField,
  logger?: { warn?(message: string): void },
): Promise<void> {
  try {
    const told: string[] = [];
    for (const field of request.fields) if (await mayTell(field)) told.push(field);
    const multiValue = new Set<string>();
    request.labels = new Map(told.flatMap((field) => {
      const col = dimensionFieldMeta(baseObject, { name: field, field, columnObject: columnObjectOfField(field) }, deps);
      const labels = optionLabelsOf(col, deps, request.locale);
      if (!labels) return [];
      const { type, multiple } = col.meta ?? {};
      if (type !== undefined && isMultiValueField({ type, multiple })) multiValue.add(field);
      return [[field, labels] as const];
    }));
    request.multiValue = multiValue;
    request.steps = new Map(told.map((field) => [field, field.split('.').map((_, hop, names) => {
      const path = names.slice(0, hop + 1).join('.');
      const { object, column } = dimensionColumn(baseObject, { name: path, field: path, columnObject: columnObjectOfField(path) });
      return { object, field: column };
    })]));
  } catch (e) {
    logger?.warn?.(`[Analytics] the option labels of a filter on "${baseObject}" could not be read: ${String((e as Error)?.message ?? e)}`);
  }
}

/**
 * [#45413] The caller's filter as sent, and the slot for the values in it that
 * are none of their field's options (`filterValuesNotAnOption`,
 * `@objectstack/core`), the options in `locale`. The slot stays unset where no
 * query ran against the live source, or the options could not be read.
 *
 * [#47764] The same slot takes the reference fields compared with a value that
 * is no record the caller can read, after these (`filter-reference-values.ts`).
 */
export interface NotAnOptionRequest {
  readonly filter: unknown;
  readonly locale: string | undefined;
  entries?: readonly NotAnOption[];
}

/** Where a filter key's column is declared, by the query's own reading of the key. */
export interface FilterKeyColumns {
  baseObject: string;
  /** The dataset's dimensions: a key that is no field of the base object names one. */
  dimensions: ReadonlyArray<{ name: string; field?: string }> | undefined;
  /** The object a field path's column lives on ({@link LabelDimension.columnObject}). */
  columnObjectOfField: (field: string) => string;
}

/**
 * The field or field path each filter key names: a field of the base object or
 * a path first, and a dimension only when it is neither
 * (`dataset-filter-field-binding.ts`).
 */
export function fieldOfFilterKey(
  { baseObject, dimensions }: Pick<FilterKeyColumns, 'baseObject' | 'dimensions'>,
  deps: Pick<DimensionLabelDeps, 'getObjectFields'>,
): (key: string) => string {
  const ownFields = deps.getObjectFields(baseObject);
  return (key) => (key.includes('.') || ownFields?.[key] ? key : dimensions?.find((d) => d.name === key)?.field ?? key);
}

/**
 * Answer `request`, once the query ran. A field is read off the registry's own
 * declaration, as {@link answerFilterOptionLabels} reads it, so each one is put
 * to `mayTell` before it is named: the slot holds only fields this caller may
 * read and query on. No record is read, and a fault is logged and leaves the
 * answer as it was. [#47902] A key that is a dimension's name is judged as the
 * field behind it, and named as the filter spells it.
 */
export async function answerNotAnOption(
  request: NotAnOptionRequest,
  columns: FilterKeyColumns,
  deps: DimensionLabelDeps,
  mayTell: MayTellOfField,
  logger?: { warn?(message: string): void },
): Promise<void> {
  const { baseObject, columnObjectOfField } = columns;
  try {
    const fieldOfKey = fieldOfFilterKey(columns, deps);
    const found = filterValuesNotAnOption([request.filter], (key) => {
      const field = fieldOfKey(key);
      const { object, column, meta } = dimensionFieldMeta(baseObject, { name: field, field, columnObject: columnObjectOfField(field) }, deps);
      if (!Array.isArray(meta?.options)) return undefined;
      return { ...meta, options: deps.translateSelectOptions?.(object, column, meta.options, request.locale) ?? meta.options };
    });
    const told: NotAnOption[] = [];
    for (const entry of found) if (await mayTell(fieldOfKey(entry.field))) told.push(entry);
    request.entries = told;
  } catch (e) {
    logger?.warn?.(`[Analytics] the options a filter on "${baseObject}" is judged by could not be read: ${String((e as Error)?.message ?? e)}`);
  }
}

/**
 * {@link DimensionLabelDeps.fetchOrganizationUnitLabels}'s answer from the
 * units grouped by {@link ORGANIZATION_UNIT_GROUPS}.
 */
export function organizationUnitLabelsOf(rows: Record<string, unknown>[]): Map<unknown, string> {
  const labels = new Map<unknown, string>();
  const bare = new Set<unknown>();
  for (const { code, label, retired } of rows) {
    const text = label == null ? '' : String(label);
    // A second group for a code is another organization's unit, one that shows
    // something else.
    if (retired === true || retired === 1 || text.trim() === '' || labels.has(code)) bare.add(code);
    else labels.set(code, text);
  }
  for (const code of bare) labels.delete(code);
  return labels;
}

/** The columns of {@link ORGANIZATION_UNIT_OBJECT} a unit's label is decided by. */
export const ORGANIZATION_UNIT_GROUPS = ['code', 'label', 'retired'];

/**
 * Whether `column` holds unit codes (ADR-0158 U4): a `text` field that declares
 * `unitMode: 'code'`, or one that declares no `unitConfig` and that a
 * `record`-mode quantity of the same object names as its `unitField`, which is
 * a unit code field by that pointer.
 */
function holdsUnitCode(fields: Record<string, FieldMetaLite> | undefined, column: string): boolean {
  const meta = fields?.[column];
  if (!fields || meta?.type !== 'text') return false;
  type UnitConfig = { unitMode?: unknown; unitField?: unknown } | null | undefined;
  if (meta.unitConfig != null) return (meta.unitConfig as UnitConfig)?.unitMode === 'code';
  return Object.values(fields).some((field) => {
    const config = field?.unitConfig as UnitConfig;
    return field?.type === 'number' && config?.unitMode === 'record' && config.unitField === column;
  });
}

/**
 * The label of each unit code among `values` (ADR-0158), by the rule every
 * other screen shows a unit by (`resolveQuantityUnit`,
 * `ui/packages/core/src/utils/unit-display.ts`): a standard code takes the
 * platform's name in the reader's locale, an organization's code takes the
 * label of its {@link ORGANIZATION_UNIT_OBJECT} row, and anything else is left
 * out, so the bare code renders.
 *
 * A label two units share names neither, and a renderer that groups by the
 * shown text would merge them, so such a label carries its code: `Box (BOX_12)`.
 * That is decided over every unit the caller can read and every standard one,
 * never over the codes of one answer, so rows, totals and two reports agree.
 *
 * The organization's units are read inside that object's own read scope. A
 * scope that cannot be resolved, or a read that is refused, leaves their codes
 * bare and never fails the query: a reader without access to the units still
 * reads the report.
 */
async function unitCodeLabels(
  values: Iterable<unknown>,
  deps: DimensionLabelDeps,
  resolveScope?: LabelScopeResolver,
  context?: ExecutionContext,
  locale: string | undefined = context?.locale,
): Promise<Map<unknown, string>> {
  const codes = [...values].filter((v) => typeof v === 'string' && v.trim() !== '');
  if (codes.length === 0) return new Map();

  let units = new Map<unknown, string>();
  if (deps.fetchOrganizationUnitLabels) {
    try {
      const scope = await resolveScope?.(ORGANIZATION_UNIT_OBJECT);
      units = new Map(await deps.fetchOrganizationUnitLabels(scope ?? undefined, context));
    } catch {
      // Withheld, as a reference's label is when its scope cannot be resolved.
    }
  }
  for (const [code, name] of Object.entries(STANDARD_UNIT_NAMES)) {
    units.set(code, deps.translateStandardUnit?.(code, locale) ?? name);
  }

  // Compared as a reader sees them: without case or outer spaces.
  const shown = (label: string) => label.trim().toLowerCase();
  const bearers = new Map<string, number>();
  for (const label of units.values()) bearers.set(shown(label), (bearers.get(shown(label)) ?? 0) + 1);

  const labels = new Map<unknown, string>();
  for (const code of codes) {
    const label = units.get(code);
    if (label !== undefined) labels.set(code, bearers.get(shown(label))! > 1 ? `${label.trim()} (${code})` : label);
  }
  return labels;
}

/**
 * Sort-key label resolution for `DatasetSelection.order` (#3680).
 *
 * The executor sorts the assembled grid BEFORE `queryDataset` rewrites stored
 * dimension values into display labels, so an order key naming a `select` or
 * reference-class dimension used to sort by the stored value / FK id —
 * an order that presents as arbitrary once the labels render. This hook hands
 * the executor JUST the value→label mapping for such a dimension so it can sort
 * by what the user will actually read, while the rows keep their raw values
 * (drill metadata depends on them) and ordering + windowing stay one adjacent
 * step. The executor stays engine-free: it sees this interface, never the
 * engine behind it.
 */
export interface OrderLabelResolver {
  /**
   * Whether the dimension's stored value differs from the label it renders as
   * (`select` options, or a reference-class FK id — `lookup`/`master_detail`/
   * `user`/`tree`). Synchronous — the
   * executor consults it when deciding whether the window may be pushed into
   * SQL, before any query runs.
   */
  isLabelBearing(dimension: string): boolean;
  /**
   * Map the given raw stored values of one dimension to display labels.
   * Values missing from the map sort by their raw form — the same thing the
   * user will see rendered for them.
   */
  resolveLabels(dimension: string, values: unknown[]): Promise<Map<unknown, string> | undefined>;
}

/**
 * Build the executor's {@link OrderLabelResolver} from the dataset's dimension
 * list and the injected label capabilities. Mirrors the classification in
 * {@link resolveDimensionLabels}: a dimension is label-bearing when its field
 * carries select `options`, belongs to the reference class and names a target,
 * or holds unit codes.
 *
 * - `select` resolves from field metadata — no query at all.
 * - a reference dimension costs ONE batched id→name read over the distinct
 *   grouped values, scoped to the REFERENCED object's own RLS (#3602). Fail
 *   closed: an unresolvable scope degrades to sorting by the stored id rather
 *   than fetching unscoped — consistent with the display pass, which renders
 *   the raw id in that case too. A record the caller cannot read sorts by what
 *   its row shows ({@link referenceLabels}), never by the name withheld.
 * - a unit code dimension sorts by the unit's label ({@link unitCodeLabels}).
 */
export function createOrderLabelResolver(
  baseObject: string,
  dims: LabelDimension[],
  deps: DimensionLabelDeps,
  resolveScope?: LabelScopeResolver,
  context?: ExecutionContext,
  locale: string | undefined = context?.locale,
): OrderLabelResolver {
  const dimByName = new Map(dims.map((d) => [d.name, d]));
  // A relationship-path dimension's meta is its column's, on the object the
  // path's last hop reaches (`columnObject`) — the same reading the display
  // pass makes, so the sort keys are the labels the rows render.
  const columnFor = (dimension: string) => {
    const dim = dimByName.get(dimension);
    return dim ? dimensionFieldMeta(baseObject, dim, deps) : undefined;
  };
  return {
    isLabelBearing(dimension) {
      const col = columnFor(dimension);
      const meta = col?.meta;
      if (!meta) return false;
      if (Array.isArray(meta.options) && meta.options.length > 0) return true;
      return !!referenceLabelTarget(meta) || col.holdsUnitCode;
    },
    async resolveLabels(dimension, values) {
      const col = columnFor(dimension);
      const meta = col?.meta;
      if (!col || !meta) return undefined;
      // [#22178] Sort by the label the display pass renders. Sorting by the
      // authored label while rendering the translated one ordered a localized
      // grid, and windowed its `limit`, by text the user never sees.
      const optionLabels = optionLabelsOf(col, deps, locale);
      if (optionLabels) return optionLabels;
      const target = referenceLabelTarget(meta);
      if (target) return referenceLabels(col, target, values, deps, resolveScope, context);
      if (col.holdsUnitCode) return unitCodeLabels(values, deps, resolveScope, context, locale);
      return undefined;
    },
  };
}

/**
 * Wrap a {@link DimensionLabelDeps} so repeated `fetchRecordLabels` calls
 * within ONE request fetch each id at most once. A selection that sorts by a
 * lookup dimension resolves labels twice — once PRE-window for the sort keys
 * (#3680, over the full grid's ids), once post-window for display (a subset of
 * the same ids) — so with this cache the display pass costs no extra query.
 *
 * Per-request only: entries are keyed by target object alone, which is safe
 * because an object's read scope is constant within one request. Never share
 * an instance across requests.
 */
export function withLabelFetchCache(deps: DimensionLabelDeps): DimensionLabelDeps {
  // Per target object: id → label, with `null` marking "fetched, no label"
  // (RLS-hidden or orphaned) so unresolvable ids are not re-fetched every call.
  const cache = new Map<string, Map<unknown, string | null>>();
  // Every pass that labels unit codes asks for the same whole set, once.
  let unitLabels: Promise<Map<unknown, string>> | undefined;
  // Per source field: id → the name its declaration serves, `null` for none.
  const declaredNames = new Map<string, Map<unknown, string | null>>();
  /** `ids` out of `known`, which is asked `fetch` for the ones it does not hold yet. */
  const through = async (
    known: Map<unknown, string | null>,
    ids: readonly unknown[],
    fetch: (missing: unknown[]) => Promise<Map<unknown, string>>,
  ): Promise<Map<unknown, string>> => {
    const missing = ids.filter((id) => !known.has(id));
    if (missing.length > 0) {
      const fetched = await fetch(missing);
      for (const id of missing) known.set(id, fetched.get(id) ?? null);
    }
    const out = new Map<unknown, string>();
    for (const id of ids) {
      const label = known.get(id);
      if (label != null) out.set(id, label);
    }
    return out;
  };
  const held = (store: Map<string, Map<unknown, string | null>>, key: string) => {
    let known = store.get(key);
    if (!known) store.set(key, known = new Map());
    return known;
  };
  return {
    getObjectFields: (objectName) => deps.getObjectFields(objectName),
    fetchRecordLabels: (targetObject, ids, scope, context) =>
      through(held(cache, targetObject), ids, (missing) => deps.fetchRecordLabels(targetObject, missing, scope, context)),
    fetchDeclaredReferenceNames: deps.fetchDeclaredReferenceNames
      ? (source, field, target, ids, scope, context) =>
          through(held(declaredNames, `${source}.${field}`), ids, (missing) =>
            deps.fetchDeclaredReferenceNames!(source, field, target, missing, scope, context))
      : undefined,
    servesTarget: deps.servesTarget?.bind(deps),
    fetchOrganizationUnitLabels: deps.fetchOrganizationUnitLabels
      ? (scope, context) => (unitLabels ??= deps.fetchOrganizationUnitLabels!(scope, context))
      : undefined,
    // Asked once per target object already (`answerReferenceValues`).
    readReferenceValues: deps.readReferenceValues,
    translateStandardUnit: deps.translateStandardUnit
      ? (code, locale) => deps.translateStandardUnit!(code, locale)
      : undefined,
    // #16773 — passed straight through: nothing here is id-keyed request
    // state to cache, and dropping the capability at this wrapper (as an
    // earlier version of this fix did) silently disabled it for every real
    // `AnalyticsService.queryDataset` call, which always wraps `labelResolver`
    // in this cache (`analytics-service.ts`) — only a hand-rolled `deps()` in
    // a unit test bypasses it, which is exactly why that gap did not show up
    // until the end-to-end test below was added.
    translateSelectOptions: deps.translateSelectOptions
      ? (objectName, fieldName, options, locale) =>
          deps.translateSelectOptions!(objectName, fieldName, options, locale)
      : undefined,
  };
}

/**
 * [#22661] Wrap a {@link DimensionLabelDeps} so `fetchRecordLabels` reads only
 * a TARGET object the dataset door serves — `serves` is the door's label face
 * (`servesLabelTarget`, `api-exposure-door.ts`), the spec's one exposure
 * decision. A target it does not serve answers an EMPTY map without being
 * read, which both label passes already take as "no label": the display pass
 * leaves the stored id in the row, and the sort-key pass sorts by it.
 *
 * Applied once, where the service takes the configured resolver, so every
 * pass that reads labels — today the display pass and the sort-key pass —
 * goes through it; nothing here caches, so the per-request
 * {@link withLabelFetchCache} wraps this, not the other way round.
 */
export function withServedLabelTargets(
  deps: DimensionLabelDeps,
  serves: (targetObject: string, operation?: 'get' | 'list') => boolean,
): DimensionLabelDeps {
  return {
    getObjectFields: (objectName) => deps.getObjectFields(objectName),
    async fetchRecordLabels(targetObject, ids, scope, context) {
      if (!serves(targetObject)) return new Map();
      return deps.fetchRecordLabels(targetObject, ids, scope, context);
    },
    // The organization's units are a second object too, so they ask the same
    // decision; a standard unit's name reads no record.
    fetchOrganizationUnitLabels: deps.fetchOrganizationUnitLabels
      ? async (scope, context) => (serves(ORGANIZATION_UNIT_OBJECT)
          ? deps.fetchOrganizationUnitLabels!(scope, context)
          : new Map())
      : undefined,
    // [#47764] No record of a target this door does not serve is one the caller can read here,
    // and a target that serves no `list` is not searched by name.
    readReferenceValues: deps.readReferenceValues
      ? async (targetObject, values, scope, context) => (serves(targetObject)
          ? deps.readReferenceValues!(targetObject, values, scope, context, serves(targetObject, 'list'))
          : { refused: true, ids: new Set(), idByName: new Map() })
      : undefined,
    // [#48227] A target this door does not serve is not named, whatever a field declares.
    servesTarget: (object) => serves(object),
    fetchDeclaredReferenceNames: deps.fetchDeclaredReferenceNames?.bind(deps),
    translateStandardUnit: deps.translateStandardUnit
      ? (code, locale) => deps.translateStandardUnit!(code, locale)
      : undefined,
    // A select option's label is the BASE object's own metadata, not a read of
    // a second object, so it passes straight through (and, as in
    // `withLabelFetchCache`, is never dropped by the wrapper).
    translateSelectOptions: deps.translateSelectOptions
      ? (objectName, fieldName, options, locale) =>
          deps.translateSelectOptions!(objectName, fieldName, options, locale)
      : undefined,
  };
}

/** Date-dimension granularity (mirrors the dataset `dateGranularity` enum). */
export type DateGranularity = 'day' | 'week' | 'month' | 'quarter' | 'year';

/**
 * Format a raw date value (epoch-ms number, numeric string, ISO string, or
 * Date) to a human, sort-stable bucket label per granularity. Returns the input
 * unchanged when it isn't a parseable date, so a non-date value never blanks.
 *
 *   year    → "2026"
 *   quarter → "2026-Q2"
 *   month   → "2026-04"
 *   week    → "2026-04-13" (ISO date of the bucket)
 *   day     → "2026-04-15"
 *
 * Intentionally UTC-only (ADR-0053 Phase 2): timezone bucketing happens
 * upstream in `bucketDate` / `bucketDateValue`, so by the time a value reaches
 * here it is *already* the reference-zone bucket (often a label string like
 * "2026-Q2"). Re-applying a timezone here would shift an already-correct
 * `YYYY-MM-DD` day bucket by a day — this is a pure, idempotent re-labeler.
 *
 * [#20867] It reads the keys `@objectstack/core`'s `bucketDateKey` writes and
 * spells none itself. A key that writer writes at `granularity` — the year in
 * four digits, `0050` / `0050-06` / `0050-06-15` included — is recognised by
 * core's one reader of those keys, `bucketKeyToCalendarRange`, and returned as
 * written. A raw value is relabelled by `bucketDateKey` itself, in UTC (a
 * `week` or unstated granularity as the value's own `day` key, as before).
 * Before, the year check admitted only 1000..9999, so the key `0050` was read
 * as epoch seconds (`1970`), and a relabelled year below 1000 lost its padding
 * (`50-06`, `50-06-15`).
 */
export function formatDateBucket(value: unknown, granularity?: DateGranularity | string): unknown {
  if (value == null || value instanceof Date === false) {
    if (typeof value !== 'number' && typeof value !== 'string') return value;
  }
  // [#20867] A key the writer writes at this granularity is labelled as
  // written: this function is idempotent over bucket keys, and core's reader,
  // not a second pattern here, decides what one is.
  if (
    typeof value === 'string' &&
    isBucketGranularity(granularity) &&
    bucketKeyToCalendarRange(value, granularity) !== null
  ) {
    return value;
  }
  // The NUMERIC year key: a year bucket's key is the bare year, and a driver
  // may answer it as a number (2026), which the epoch heuristic below would
  // read as 2026 milliseconds and relabel "1970". Recognised before parsing;
  // the string form is recognised above.
  if (granularity === 'year') {
    const y = typeof value === 'number' ? value : Number(String(value).trim());
    if (Number.isInteger(y) && y >= 1000 && y <= 9999) return String(y);
  }
  let d: Date;
  if (value instanceof Date) d = value;
  else if (typeof value === 'number') d = new Date(value);
  else {
    const s = String(value).trim();
    // Pure-digit strings are epoch millis (or seconds); otherwise let Date parse ISO.
    d = /^\d+$/.test(s) ? new Date(Number(s) < 1e12 ? Number(s) * 1000 : Number(s)) : new Date(s);
  }
  if (Number.isNaN(d.getTime())) return value;
  // [#20867] Spelled by the writer, in UTC (no zone: see above).
  const labelGranularity =
    isBucketGranularity(granularity) && granularity !== 'week' ? granularity : 'day';
  return bucketDateKey(d, labelGranularity);
}

/**
 * Replace raw dimension values with display labels, in place.
 *
 * @param baseObject - the dataset's base object (where a base-field dimension's column lives)
 * @param dims - selected dimensions as `{ name, field, columnObject?, type?, dateGranularity? }`
 *   (row key = `name`; `columnObject` = the object a relationship path's column
 *   lives on, see {@link LabelDimension})
 * @param rows - result rows, mutated in place
 * @param deps - injected runtime capabilities
 * @param resolveScope - (ADR-0021 D-C, #3602) resolves the referenced object's
 *   own read scope for a reference-class dimension's label fetch. When it
 *   throws, that dimension's labels are SKIPPED (fail-closed — the raw id renders
 *   instead) rather than fetched unscoped. Omit when no read-scope provider is
 *   configured (labels then fetch unscoped, as before — no security in play).
 * @param context - the request's ExecutionContext, forwarded to
 *   {@link DimensionLabelDeps.fetchRecordLabels} so the engine's own middleware
 *   scopes the per-record label read too — the second belt beside `resolveScope`
 *   (#3602)
 * @param locale - [#47780] the language option labels and standard unit names
 *   are read in; the context's unless the caller names another
 */
export async function resolveDimensionLabels(
  baseObject: string,
  dims: Array<LabelDimension & { type?: string; dateGranularity?: DateGranularity | string }>,
  rows: Record<string, unknown>[],
  deps: DimensionLabelDeps,
  resolveScope?: LabelScopeResolver,
  context?: ExecutionContext,
  locale: string | undefined = context?.locale,
): Promise<void> {
  if (!rows.length || !dims.length) return;
  if (!deps.getObjectFields(baseObject)) return;

  for (const dim of dims) {
    // The column's own meta, on the object that declares it: the base object
    // for a base field, the hop object (`columnObject`) for a relationship
    // path. Reading a path on the base object's field map found nothing, and
    // the stored FK id was served in place of the name.
    const col = dimensionFieldMeta(baseObject, dim, deps);
    const { meta, holdsUnitCode: unitCodes } = col;

    // ── date: epoch / ISO → human bucket label ────────────────────────
    // A date dimension's grouped value is a raw timestamp (or a bucket start);
    // either way it must render as a readable date, not epoch millis.
    if (dim.type === 'date' || (meta && meta.type === 'date')) {
      for (const row of rows) {
        const formatted = formatDateBucket(row[dim.name], dim.dateGranularity);
        if (formatted != null) row[dim.name] = formatted;
      }
      continue;
    }

    if (!meta) continue;

    // ── select: value → option label ──────────────────────────────────
    // #16773 — the field's own `options[].label` is the AUTHORED (usually
    // English) text; the i18n translation bundle for this request's locale
    // comes first, via the SAME translator `GET /meta/object/:name` uses, and
    // the authored label when no translation is available (no i18n service
    // configured, nothing for this locale, or the option's value carries no
    // bundle entry at all).
    const labelByValue = optionLabelsOf(col, deps, locale);
    if (labelByValue) {
      if (labelByValue.size === 0) continue;
      for (const row of rows) {
        const raw = row[dim.name];
        const label = labelByValue.get(raw);
        if (label != null) row[dim.name] = label;
      }
      continue;
    }

    // ── reference class: id → related record display name ──────────────
    // lookup / master_detail / user / tree — one declared class, one reading
    // (#16390). `referenceLabelTarget` names the referenced object.
    const target = referenceLabelTarget(meta);
    if (target) {
      const ids = Array.from(
        new Set(rows.map((r) => r[dim.name]).filter((v) => v != null)),
      );
      if (ids.length === 0) continue;
      // #3602 — the label lookup reads the REFERENCED object by id. Scope it to
      // that object's own RLS so it never surfaces a related record the target's
      // RLS would hide (leak fires when the referenced object is stricter than
      // the base). Fail closed: if the scope can't be resolved, skip this
      // dimension's labels (raw id renders) rather than fetch unscoped.
      // #16390 — this is the belt that makes resolving a `user` dimension safe:
      // turning a user id into a name IS a read of `sys_user`, and it travels
      // the SAME scoped path every other member of the class travels.
      const labelById = await referenceLabels(col, target, ids, deps, resolveScope, context);
      if (!labelById || labelById.size === 0) continue;
      for (const row of rows) {
        const label = labelById.get(row[dim.name]);
        if (label != null) row[dim.name] = label;
      }
      continue;
    }

    // ── unit code: code → the unit's label ────────────────────────────
    if (unitCodes) {
      const labelByCode = await unitCodeLabels(new Set(rows.map((r) => r[dim.name])), deps, resolveScope, context, locale);
      for (const row of rows) {
        const label = labelByCode.get(row[dim.name]);
        if (label != null) row[dim.name] = label;
      }
    }
  }
}

/**
 * Pick the display field a reference dimension's label is read from, on the
 * TARGET object: the record's title, by the rule every other surface reads it
 * by (ADR-0079, `resolveDisplayField` in `@objectstack/spec/data`).
 *
 * 1. The object's declared `nameField`, when the field map declares it. The
 *    registry designates one on every owned object that has a title-eligible
 *    field, and an author may point it at any field.
 * 2. Otherwise the field that rule derives: a name-ish field, else the first
 *    title-eligible one. A platform-injected column (the ownership `queue`,
 *    empty on most records) is never derived.
 * 3. Otherwise a `name`/`title`/`label` field of a type no title is derived
 *    from, such as an `autonumber`.
 *
 * The answer may be a `formula` (the spec's `isVirtualSearchField`), which has
 * no column a label read can group by: a caller that reads the title by
 * grouping checks for one. `undefined` when nothing suitable exists.
 *
 * The console's dashboard filter searches a list of these labels by the same
 * field (`displayFieldOf`, `ui/packages/plugin-dashboard/src/filterOptionQuery.ts`).
 */
export function pickDisplayField(
  fields: Record<string, FieldMetaLite> | undefined,
  nameField?: string,
): string | undefined {
  if (!fields) return undefined;
  return resolveDisplayField({
    nameField: nameField && fields[nameField] ? nameField : undefined,
    fields: fields as DisplayNameObjectMeta['fields'],
  }) ?? ['name', 'title', 'label'].find((name) => fields[name]);
}
