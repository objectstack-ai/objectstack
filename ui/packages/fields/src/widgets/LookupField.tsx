import React, { useState, useEffect, useCallback, useRef, useContext, useMemo } from 'react';
import { cn,
  Button,
  Input,
  Badge,
  Avatar,
  AvatarFallback,
  AvatarImage,
  Popover,
  PopoverTrigger,
  PopoverContent,
  Drawer,
  DrawerTrigger,
  DrawerTitle,
  FocusedDrawerContent,
  ObjectIconTile,
  useIsMobile, EmptyValue } from '@object-ui/components';
import { Search, X, Loader2, AlertCircle, Plus, TableProperties, Check, Lock } from 'lucide-react';
import { FieldWidgetComponentProps } from './types.js';
import { toDomProps } from './toDomProps.js';
import { inCellSearchProps } from './inCellSearchProps.js';
import { PHONE_TOUCH_HEIGHT, PHONE_TOUCH_SQUARE } from './touchTarget.js';
import type { DataSource, FormField, QueryParams, LookupColumnDef, LookupFieldMetadata } from '@object-ui/types';
import { RecordPickerDialog, lookupFiltersToRecord } from './RecordPickerDialog.js';
import {
  collapseReference,
  dependsOnValue,
  isRecordReference,
  readRecordBeingEdited,
  readsRecord,
  resolveLookupFilters,
  useRecordHopRows,
  type LookupFilterEntry,
} from './lookupRecordReference.js';
import type { RecordPickerFilterColumn } from './RecordPickerDialog.js';
import { PeoplePicker } from './PeoplePicker.js';
import { useRecordQuery } from './useRecordQuery.js';
import { objectResolvesSearch } from './searchOffer.js';
import { deriveFilterColumns, deriveLookupColumns, lookupRowFieldCandidates, pickLookupPreviewFields } from './deriveLookupColumns.js';
import { readFileValue } from './file-value.js';
import { buildExpandFields, declaredNameField, getRecordDisplayName, mergeFilterNodes, resolveAffordance, resolveNameField, toPredicateRecord, withoutDeniedFields } from '@object-ui/core';
import { getRecentLookupIds, pushRecentLookupId } from './recentLookups.js';
import { getPersonInitials } from './personDisplay.js';
import { rememberPickedRecords } from './referenceRecordCache.js';
import {
  amountCurrencyOf,
  pickedAmountCurrencyOf,
  declaredPickWrites,
  judgePickWrites,
  planDeclaredLookupAutofill,
  readLookupAutofillTargets,
  withheldAutofillMessage,
  withheldAutofillNow,
  writesPastLocks,
  withheldStillStands,
  copiedAutofillMessage,
  copiedAutofillNow,
  type AutofillCurrencyContext,
  type CopiedAutofill,
  type LookupAutofillPair,
  type WithheldAutofill,
} from './lookupAutofill.js';
import { sameNamedPickWrites } from './GridField.js';
import { linePickOf, type LastPick } from './linePicks.js';
import { fillsAfterPick } from './pickOverwriteRule.js';
import { useFollowedParentRead } from './followedParentRow.js';
import { getCellRendererResolver } from './_cell-renderer-bridge.js';
// The one place a lookup column's display value is decided — shared with the
// "browse all records" picker (RecordPickerDialog) so a single `lookupColumns`
// declaration cannot render two different ways (objectui#5492).
import {
  normalizeColumn,
  fieldToLabel,
  buildLookupColumnDescriptors,
  renderLookupColumnValue,
} from './lookupColumnDisplay.js';
import { useSafeFieldLabel, useDisplayLocale, useLocalization, recordCurrencyPath } from '@object-ui/i18n';
import { SchemaRendererContext as ImportedSchemaRendererContext, classifyLoadError, useAction, useHasActionProvider } from '@object-ui/react';
import { usePermissions } from '@object-ui/permissions';
import { useFieldTranslation } from './useFieldTranslation.js';
import { isImeKey } from './imeKey.js';
import { ScanFieldButton, useFieldScanOffered } from './ScanFieldButton.js';

/** The record a host that edits none hands `{ $record }` resolution: nothing to read. */
const NO_EDITED_RECORD: Readonly<Record<string, unknown>> = Object.freeze({});

const warnedAutofillRefused = new Set<string>();

/**
 * The development-build warning for a `lookupAutofill` this host does not
 * run, said once per field: the pick then fills no other field, and the
 * warning says why, so the author who wrote the key on a standalone form
 * finds where it is honoured.
 */
function warnAutofillRefused(field: string): void {
  if ((globalThis as { process?: { env?: { NODE_ENV?: string } } }).process?.env?.NODE_ENV === 'production') return;
  if (warnedAutofillRefused.has(field)) return;
  warnedAutofillRefused.add(field);
  console.warn(
    `[LookupField] lookupAutofill on "${field || '(unnamed)'}" is not executed here: a pick fills other fields only `
      + 'in a record form (the object\'s own lookup field) and in a line-item grid column. Declare lookupAutofill on '
      + 'the object field and draw the object\'s form; on a standalone form node the key is ignored.',
  );
}

export interface LookupOption {
  value: string | number;
  label: string;
  /**
   * Secondary text: searched by the popover typeahead alongside the label, and
   * rendered as supporting text. For AUTHORED static options this is the
   * declared `SelectOptionMetadata.description` (objectui#6153 — declared
   * there, and on `@objectstack/spec`'s `SelectOptionSchema`, precisely
   * because this widget consumes it); for fetched records `recordToOption`
   * derives it from `descriptionField`.
   */
  description?: string;
  [key: string]: any;
}

/**
 * Marks the option that stands for a held value whose record could not be
 * read. A symbol, because an option carries its record's own fields, and any
 * string key could be one of them.
 */
const HELD_UNAVAILABLE = Symbol('lookup.heldUnavailable');

/** Whether `option` stands for a held value whose record could not be read. */
function isHeldUnavailable(option: LookupOption | undefined): boolean {
  return !!option && HELD_UNAVAILABLE in option;
}

/** The lock the list cell draws beside the same words; a failed read, which says nothing about access, draws an alert. */
function HeldUnavailableIcon({ option, className }: { option: LookupOption | undefined; className?: string }) {
  const Icon = (option as { [HELD_UNAVAILABLE]?: string } | undefined)?.[HELD_UNAVAILABLE] === 'failed' ? AlertCircle : Lock;
  return <Icon className={cn('size-3.5 shrink-0', className)} aria-hidden="true" data-testid="lookup-held-unavailable" />;
}

/** Page size for the quick-select popover typeahead */
const LOOKUP_PAGE_SIZE = 50;

/**
 * SchemaRendererContext is created by @object-ui/react.
 * Using a static import to be compatible with Next.js Turbopack SSR.
 *
 * ⚠️ This used to re-declare the imported context as `React.Context<any>`.
 * That widening was invisible at the read sites — every `ctx?.…` below read as
 * `any` while looking perfectly typed — so it also laundered the `dataSource`
 * read, which is precisely the consumer face objectui#7912 typed. The import
 * is now used AS DECLARED; the one read that needs members the context does
 * not declare takes a local widened VIEW of the value (see the
 * `resolvedDependentValues` note), so the widening is visible where it happens
 * and reaches nothing else.
 */
const SchemaRendererContext = ImportedSchemaRendererContext;

/**
 * A relation whose picker should offer inline "create the referenced record" by
 * default. Inline quick-create is a STANDARD capability so a freshly-built app
 * isn't a dead end (an empty required picker → you can create the FIRST related
 * record right here). Platform/system objects are excluded: the user directory
 * (`sys_user` and its bare `user`/`users` aliases) and everything under the
 * `sys_`/`cloud_`/`ai_` namespaces are pre-populated plumbing you must not create
 * from a field picker. A user-authored business entity (customer, pet, book, …)
 * never matches, so it gets the capability.
 */
const SYSTEM_REFERENCE_RX = /^(sys_|cloud_|ai_)/;
const USER_DIRECTORY_REFS = new Set(['user', 'users']);
function isUserFacingReference(reference: string | undefined): boolean {
  return !!reference && !SYSTEM_REFERENCE_RX.test(reference) && !USER_DIRECTORY_REFS.has(reference);
}

/**
 * The record field a lookup reads when the field declares no `displayField`:
 * the quick-create payload key, the pickers' display column, and the option
 * label's first rung when the referenced object's schema is not available.
 * It is a guess, not a declaration, so it never outranks what the referenced
 * object declares (see `recordToOption`).
 */
const DEFAULT_DISPLAY_FIELD = 'name';

/**
 * Map a raw record to a LookupOption using a display field and an id field.
 *
 * Label precedence (ADR-0079; objectui#10343, the lookup branch of
 * objectui#9436's ruling C1):
 *   1. with the referenced object's schema (`objectDef`): the unified
 *      `@object-ui/core#getRecordDisplayName`, with the field's DECLARED
 *      `displayField` as its `titleField` — the same call the read cell's
 *      `LookupCellRenderer` makes, so the dropdown, the chip and the record
 *      page agree:
 *        a. the field's own declared `displayField` (the author's explicit
 *           choice for this field),
 *        b. the object's declared `nameField` (then its deprecated aliases),
 *        c. the object's deprecated `titleFormat` template,
 *        d. type-aware derivation, then name-ish keys on the record.
 *      We stop short of the resolver's `Record #<id>` floor here so the chip
 *      still falls through to the bare id when nothing nameable exists.
 *   2. the display field on the record — the declared one, else
 *      {@link DEFAULT_DISPLAY_FIELD}. Without a schema this is the first rung;
 *      with one, the `name` guess sits BELOW the object's declarations, which
 *      is what `@objectstack/spec` means by the field "defaults to the
 *      referenced object's name/title".
 *   3. the legacy hard-coded name list, then the raw id.
 *
 * The template is not rendered here: `getRecordDisplayName` renders
 * `objectDef.titleFormat` itself (the shared `formatTitleTemplate`), at its
 * ADR-0079 rung.
 *
 * The label is a DISPLAY value, so it is built from the row as the user may
 * read it on `policyObject` (objectui#10373): once `policy` has loaded, every
 * field it denies is removed first by `withoutDeniedFields` from
 * `@object-ui/core` (objectui#10594), `idField` kept — the row ObjectStack's
 * `FieldMasker` already serves — and the chain above falls through exactly as
 * it does for that row. Nothing else moves: the value, the description and the record the
 * option carries (what `onSelectRecord` receives) are the row as served.
 *
 * The option carries the row's fields beside its own `value` and `label`, and
 * its own two win: a field of either name is read off the record
 * (`optionRecord`), not off the option.
 *
 * @param displayField the lookup field's DECLARED `displayField` (or
 *   `reference_field`), `undefined` when it declares none — never the
 *   {@link DEFAULT_DISPLAY_FIELD} fallback, which would rank a guess above the
 *   referenced object's `nameField`.
 */
function recordToOption(
  record: any,
  displayField: string | undefined,
  idField: string,
  descriptionField: string | undefined,
  objectDef: any,
  policy: FieldReadPolicy,
  policyObject: string | undefined,
): LookupOption {
  const val = recordValue(record, idField);
  const shown = withoutDeniedFields(record, policy, policyObject, [idField]);

  // Object-level resolver, excluding its id floor so we don't shadow the
  // explicit `String(val)` tail.
  let unified: string | undefined;
  if (objectDef) {
    const resolved = getRecordDisplayName(objectDef, shown, { titleField: displayField });
    const id = record?.id ?? record?._id;
    const isFloor =
      resolved === 'Untitled' ||
      (id !== null && id !== undefined && resolved === `Record #${id}`);
    if (!isFloor) unified = resolved;
  }

  const label =
    unified ??
    shown[displayField ?? DEFAULT_DISPLAY_FIELD] ??
    shown.label ??
    shown.name ??
    shown.full_name ??
    shown.title ??
    shown.subject ??
    shown.externalId ??
    String(val);
  const description = descriptionField ? record[descriptionField] : undefined;
  // The option's own `value` and `label` go on AFTER the row, so a row field of
  // either name replaces neither (objectstack#43251): `value` is what the pick
  // stores as the reference, and `label` is the title built above. The row
  // itself, those fields included, stays readable through `optionRecord`.
  const option: LookupOption = { description, ...record, value: val, label: String(label) };
  if (record && typeof record === 'object') OPTION_RECORDS.set(option, record);
  return option;
}

/** The row each option `recordToOption` built stands for. */
const OPTION_RECORDS = new WeakMap<LookupOption, Record<string, unknown>>();

/**
 * The record behind `option`, every field under its own name, or `undefined`
 * for an authored option, which stands for no record. A field named `value` or
 * `label` is read here, never off the option: there those two keys are the
 * option's own.
 */
function optionRecord(option: LookupOption): Record<string, unknown> | undefined {
  return OPTION_RECORDS.get(option);
}

/**
 * The committed value a fetched row stands for: the `value` of the option
 * `recordToOption` builds from it. The hydrated rows are keyed by it, so a
 * cached row and the option `findOption` matches can never disagree about
 * which value they belong to.
 */
function recordValue(record: Record<string, unknown>, idField: string): unknown {
  return record[idField] ?? record.id ?? record._id ?? record.externalId;
}

/**
 * The one candidate an Enter pressed before the answer may take, or `undefined`
 * where the user has to look (objectstack#46778).
 *
 * That is the only record the answer holds, or the only one that has the typed
 * text as its whole name or code, whatever its case. A code is a field the
 * target declares `unique`, or its autonumber. An answer that says there are
 * more records than it holds settles neither, since a second fit can be on the
 * next page: there only a code spelled exactly as typed takes a record, and not
 * one that is unique within a company only. Where the target's definition could
 * not be read, its codes are unknown, so only a single record is taken.
 */
function soleFit(
  text: string,
  options: LookupOption[],
  rowOf: (option: LookupOption) => Record<string, unknown> | undefined,
  fields: Record<string, { type?: string; unique?: unknown }> | undefined,
  wholeAnswer: boolean,
): LookupOption | undefined {
  if (wholeAnswer && options.length === 1) return options[0];
  if (!fields) return undefined;
  const typed = text.trim();
  const codes = Object.entries(fields)
    .filter(([, f]) => (f?.type === 'autonumber' ? f.unique !== false : !!f?.unique))
    .map(([name]) => name);
  const reads = (v: unknown) => v != null && String(v).trim().toLowerCase() === typed.toLowerCase();
  const fits = options.filter((o) => reads(o.label) || codes.some((c) => reads(rowOf(o)?.[c])));
  if (fits.length !== 1 || wholeAnswer) return fits.length === 1 ? fits[0] : undefined;
  return codes.some((c) => fields[c]?.unique !== 'company' && String(rowOf(fits[0])?.[c] ?? '') === typed)
    ? fits[0]
    : undefined;
}

/**
 * `rows` merged into `prev` by the value each stands for (`recordValue`): a
 * later row for a value replaces the earlier one. Both row caches — the
 * hydrated rows and the picked rows — merge this way, so each holds one row
 * per value.
 */
function mergeRowsByValue(
  prev: Record<string, unknown>[],
  rows: Record<string, unknown>[],
  idField: string,
): Record<string, unknown>[] {
  const map = new Map(prev.map((r) => [recordValue(r, idField), r]));
  for (const r of rows) map.set(recordValue(r, idField), r);
  return Array.from(map.values());
}

/** The two members of the permission context the field-read rule asks. */
type FieldReadPolicy = Pick<ReturnType<typeof usePermissions>, 'isLoaded' | 'checkField'>;

/**
 * A reference value can arrive JSON-encoded — e.g. an unresolved external-id
 * reference `'{"externalId":"Website Relaunch"}'`. Parse such a string into its
 * object form so the inline editor resolves it through the same path as a
 * server-`$expand`ed record. Returns null for anything that isn't a JSON object
 * string. Mirrors the read cell (`LookupCellRenderer`) so the two stay aligned.
 */
function parseReferenceObjectString(v: any): Record<string, any> | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s.startsWith('{') || !s.endsWith('}')) return null;
  try {
    const parsed = JSON.parse(s);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Fit one candidate row (objectstack#40008): show every read value after the
 * name, then hide the last one still shown for as long as the NAME is cut
 * short or the line overflows, so a value the row cannot hold leaves whole,
 * with every value after it, and the name is what the row keeps. A name cut
 * short anyway carries its whole text as its `title`.
 *
 * Read off the rendered box, never computed from field types: a cell renderer
 * draws what it draws, and only the browser knows how wide that is. jsdom has
 * no layout, where every width reads 0 and nothing is hidden.
 */
function fitOptionRow(line: HTMLElement): void {
  const name = line.querySelector<HTMLElement>('[data-lookup-option-name]');
  const segments = Array.from(line.querySelectorAll<HTMLElement>('[data-lookup-preview-segment]'));
  for (const segment of segments) segment.hidden = false;
  const overflows = () =>
    line.scrollWidth > line.clientWidth || (!!name && name.scrollWidth > name.clientWidth);
  for (let i = segments.length - 1; i >= 0 && overflows(); i -= 1) {
    segments[i].hidden = true;
  }
  if (!name) return;
  if (name.scrollWidth > name.clientWidth) name.title = (name.textContent ?? '').trim();
  else name.removeAttribute('title');
}

/**
 * One candidate's line: its name, then the read values `previewOf` builds,
 * fitted by {@link fitOptionRow} after every commit (the values may have
 * changed) and whenever the line's own box is resized (the popover follows
 * its trigger's width).
 */
function OptionRowLine({ name, children }: { name: React.ReactNode; children: React.ReactNode }) {
  const lineRef = useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    if (lineRef.current) fitOptionRow(lineRef.current);
  });
  React.useLayoutEffect(() => {
    const line = lineRef.current;
    if (!line || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => fitOptionRow(line));
    observer.observe(line);
    return () => observer.disconnect();
  }, []);
  return (
    <span ref={lineRef} className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden whitespace-nowrap">
      <span className="min-w-0 truncate" data-lookup-option-name="">{name}</span>
      {children ? (
        <span className="flex shrink-0 items-center gap-1 text-muted-foreground" data-testid="lookup-option-preview">
          {children}
        </span>
      ) : null}
    </span>
  );
}

/** The types of a name a person types in full: the text they searched for can open as it. */
const TYPED_NAME_TYPES: ReadonlySet<unknown> = new Set(['text', 'textarea', 'email', 'phone', 'url']);

/**
 * Lookup field for selecting related records.
 * Supports single and multi-select with search.
 *
 * When a `dataSource` is provided (either via props, via `field.dataSource`,
 * or via SchemaRendererContext), the dialog will dynamically load records
 * from the referenced object using `DataSource.find()`.
 * Falls back to static `options` when no DataSource is available.
 */
export function LookupField({ value, onChange, field, readonly, error: fieldError, inCell, onCommit, ...props }: FieldWidgetComponentProps<any>) {
  // objectstack#35688 — in a list cell the candidate list is open from the start.
  const [isOpen, setIsOpen] = useState(!!inCell);
  // State for the full Record Picker dialog (Level 2)
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  // Below the phone breakpoint the candidate panel opens in a bottom drawer
  // instead of the anchored popover (objectstack#36832), at the width the
  // search-first variant's own sheet switches at.
  const isMobile = useIsMobile();
  const { t } = useFieldTranslation();
  const scanOffered = useFieldScanOffered();
  // Same two i18n channels RecordPickerDialog reads, so the inline dropdown
  // resolves option labels and formats dates exactly as the picker does
  // (objectui#5492). Both are provider-safe.
  const { translateOptions, fieldLabel, objectLabel } = useSafeFieldLabel();
  const displayLocale = useDisplayLocale();
  const listboxId = React.useId();

  // Create-new error is local; the popover's fetch state (search/loading/error/
  // total/options) is sourced from the shared useRecordQuery kernel below.
  const [createError, setCreateError] = useState<string | null>(null);

  // Records a pick committed — from the dropdown, the Level-2 pickers or
  // quick-create — so that findOption can resolve display labels even when the
  // record is not part of the Level 1 popover fetch. Kept as ROWS, not as
  // options, exactly as `hydratedRecords` below: the option is derived from
  // them on every render (`pickedOptions`), so its label follows the
  // referenced object's schema when that arrives after the pick
  // (objectui#10559).
  const [pickedRecords, setPickedRecords] = useState<Record<string, unknown>[]>([]);

  // Records fetched to label a value the field already holds (the hydration
  // effect below). Kept as the ROWS the DataSource served, not as options: the
  // option — its label above all — is derived from them on every render
  // (`hydratedOptions`), so it follows the referenced object's schema when that
  // arrives after the record (objectui#10487).
  const [hydratedRecords, setHydratedRecords] = useState<Record<string, unknown>[]>([]);

  // Ids whose hydration attempt has FINISHED — found or not — keyed by
  // String(id). Distinguishes "still loading" from "unresolvable" (deleted
  // record, fetch failure) so the trigger's hydrating state can't stick
  // forever on an id that will never resolve (#3108). The value says how the
  // attempt ended: `answered` (the server answered or refused the read, so an
  // id with no row is a record this user may not read or that is gone) or
  // `failed` (network, 5xx: it says nothing about the record).
  const [hydrationSettled, setHydrationSettled] = useState<ReadonlyMap<string, 'answered' | 'failed'>>(() => new Map());

  // Arrow-key active index (-1 = none)
  const [activeIndex, setActiveIndex] = useState(-1);
  const listRef = useRef<HTMLDivElement>(null);
  // Which edges of the option list have more options past them: each draws a
  // fade, so a row cut at the list's edge reads as "scroll for more"
  // (objectstack#34362).
  const [listMore, setListMore] = useState<{ above: boolean; below: boolean }>({ above: false, below: false });
  const readListMore = useCallback(() => {
    const list = listRef.current;
    const next = list
      ? { above: list.scrollTop > 0, below: list.scrollTop + list.clientHeight < list.scrollHeight - 1 }
      : { above: false, below: false };
    setListMore((prev) => (prev.above === next.above && prev.below === next.below ? prev : next));
  }, []);

  const lookupField = field as any;

  // The form renderer passes `field: field.field || field` — `.field` is the
  // declared metadata slot (objectui#3090) — so the actual objectSchema field
  // metadata (reference, displayField, etc.) can arrive nested at
  // `lookupField.field`. Unwrap it so lookup-specific properties resolve
  // correctly. (This used to credit the docs-demo `createFieldRenderer` wrapper,
  // which never produced the nesting and was removed in objectui#3910; the form
  // path is the real producer.)
  const innerField = lookupField?.field;
  const fieldMeta = (innerField && typeof innerField === 'object' && ('reference' in innerField || 'type' in innerField))
    ? innerField
    : lookupField;
  // `idField`, `picker` and `subtitle` are picker configuration a HOST writes
  // onto this carrier (a form entry, an action parameter, a flow binding, a
  // `master_detail` inline grid column, `UserField`'s own defaults), never
  // object metadata: `FieldSchema` refuses all three by name, so the field
  // metadata types stopped declaring them (objectui#12242). They are read
  // through the face that does declare them, the form entry's.
  const pickerConfig: Pick<FormField, 'idField' | 'picker' | 'subtitle'> | undefined = fieldMeta;

  const staticOptions: LookupOption[] = fieldMeta?.options || [];
  const multiple = fieldMeta?.multiple || false;
  // The field's OWN display field, as declared — what `recordToOption` ranks
  // above the referenced object's declarations (objectui#10343). Read exactly as
  // the read cell (`LookupCellRenderer`) reads it.
  const declaredDisplayField: string | undefined =
    fieldMeta?.displayField || fieldMeta?.reference_field || undefined;
  const displayField = declaredDisplayField || DEFAULT_DISPLAY_FIELD;
  const descriptionField: string | undefined = fieldMeta?.descriptionField;
  const idField = pickerConfig?.idField || 'id';
  // `reference` — `@objectstack/spec`'s `FieldSchema.reference` — is the only
  // target spelling read (objectui#11070 round 4). A served def that still
  // spells a legacy key was folded onto it at ingestion
  // (`normalizeSchemaReferenceKeys`); no second spelling is read here.
  const referenceTo: string | undefined = fieldMeta?.reference;
  // Inline quick-create — a STANDARD capability, default ON for user-facing
  // relations: an empty/zero-result picker offers to create the referenced
  // record (opening its create form; see handleCreateNew) so the first related
  // record can be made right here. An explicit `allowCreate` wins — set it
  // `false` to opt a field out; system/user-directory references are excluded
  // from the default (isUserFacingReference).
  //
  // `allowCreate`, `lookupColumns` and `lookupPageSize` are the spellings
  // `@objectstack/spec`'s `FieldSchema` declares, and the only ones read here
  // (objectui#12157). The snake_case twins `allow_create` / `lookup_columns` /
  // `lookup_page_size` used to be read FIRST; they are retired, with no alias.
  // A served def loses nothing: the ingestion fold (`normalizeSchemaReferenceKeys`,
  // objectui#7650 ruling A) stamps a stored snake spelling onto its declared
  // key for every object `ObjectStackAdapter.getObjectSchema` serves and
  // `MetadataProvider` stores. A def handed to this widget any other way must
  // spell the declared key.
  const explicitAllowCreate = fieldMeta?.allowCreate;
  const allowCreate: boolean =
    explicitAllowCreate != null ? !!explicitAllowCreate : isUserFacingReference(referenceTo);

  // Enterprise Record Picker configuration
  const lookupColumns: Array<string | LookupColumnDef> | undefined = fieldMeta?.lookupColumns;
  const lookupPageSize: number | undefined = fieldMeta?.lookupPageSize;
  const lookupFilters: LookupFilterEntry[] | undefined = fieldMeta?.lookupFilters;

  // Search-first PeoplePicker opt-in (user fields). When `picker === 'search'`
  // the Level-2 picker is the rich PeoplePicker (avatar rows + selection tray)
  // instead of the classic table dialog. `subtitle`/`avatar_field` drive the rows.
  const pickerVariant: string | undefined = pickerConfig?.picker;
  const subtitleFields: string[] | undefined = pickerConfig?.subtitle;
  const avatarField: string = fieldMeta?.avatar_field ?? fieldMeta?.avatarField ?? 'image';

  /**
   * Dependent lookups — restrict candidates based on values of *other* fields
   * in the same form. Two shapes are accepted:
   *
   * 1. `dependsOn: ['country']` → shorthand. The dependent field value is sent
   *    as both the filter field and the source field (i.e. `country = ${country}`).
   * 2. `dependsOn: [{ field: 'country', param: 'country_id' }]` → explicit.
   *    The remote field name (`param`) can differ from the local field name.
   *
   * The key is read THROUGH THE DECLARED TYPE (objectui#6153): `dependsOn` is
   * `BaseFieldMetadata.dependsOn`, the spec's field-level spelling — and since
   * objectui#7357 the ONLY one. That card retired objectui's snake_case twin
   * `depends_on` under ADR-0049 enforce-or-remove: it was never a spec key
   * (`FieldSchema` refuses it by name), so a second arm here would keep a
   * renderer-side dialect alive against a contract that rejects it. Only
   * this cascade read goes through `LookupFieldMetadata`; the rest of
   * `fieldMeta` stays untyped because its camelCase-fallback family
   * (`displayField`, `descriptionField`, …) is objectui#4631's population.
   *
   * When any dependency is empty, the lookup is gated and the user sees a
   * helpful "Select {field} first" hint instead of unfiltered records.
   */
  const cascadeMeta: LookupFieldMetadata | undefined = fieldMeta;
  const dependsOn = useMemo<Array<{ field: string; param: string }>>(() => {
    const raw = cascadeMeta?.dependsOn;
    // A bare parent name is the FORM-level shape (`FormField.dependsOn`), not the
    // field-level one the spec declares (array only) — an untyped host handing
    // one through still gets no cascade here, exactly as before.
    if (!raw || !Array.isArray(raw)) return [];
    return raw.map((d) =>
      typeof d === 'string' ? { field: d, param: d } : { field: d.field, param: d.param ?? d.field },
    );
  }, [cascadeMeta?.dependsOn]);

  /**
   * The gate sentence's `{{fields}}` — the controlling fields named the way the
   * user sees them on the form, not the way the metadata spells them.
   *
   * `dependsOn` holds API names, and this used to interpolate them straight
   * into the sentence, so every locale — `en` included — read "Select
   * crm_account first" (objectstack#5407): an internal identifier in the UI,
   * not merely an untranslated word. The host form supplies the name→label map
   * (`dependsOnLabels`); a name it doesn't cover falls back to itself, so a
   * standalone widget with no host renders exactly what it did before.
   *
   * The separator between the names is a LOCALE property, not a code constant
   * (objectui#4026, the mechanism objectstack#5407 established for the
   * invalid-submit toast). It used to be a hardcoded `', '` here while the
   * form renderer's copy of this same gate hardcoded `' / '`, so one shared
   * sentence read two different ways depending on which side produced it —
   * and under zh/ja both spellings were wrong for the script. Every caller of
   * the gate sentence now reads `validation.formInvalidJoiner`, the one
   * already-shipped key for exactly this kind of truncated-name list.
   */
  const dependsOnLabelsProp = props.dependsOnLabels;
  const dependsOnFieldsText = useMemo(
    () =>
      dependsOn
        .map((d) => dependsOnLabelsProp?.[d.field] || d.field)
        .join(t('validation.formInvalidJoiner')),
    [dependsOn, dependsOnLabelsProp, t],
  );

  // The record a dependent lookup gates on. The HOST supplies it on the
  // `dependentValues` prop; there is no context fallback (objectui#7206) — see
  // the resolver below.
  const dependentValuesProp = props.dependentValues;

  // Resolve DataSource: explicit prop > field-level > wrapper field > SchemaRendererContext > none
  const ctx = useContext(SchemaRendererContext);
  const contextDataSource = ctx?.dataSource ?? null;
  const dataSource: DataSource | null =
    (props.dataSource as DataSource | null | undefined) ?? lookupField?.dataSource ?? fieldMeta?.dataSource ?? contextDataSource;

  /** The record this picker gates and scopes itself by: the `dependentValues`
   *  prop its HOST passes, and nothing else. There is NO context fallback.
   *
   *  This resolution used to end `?? ctx.formValues ?? ctx.data ?? {}`, and
   *  this note used to call `ctx.data` the "record scope" channel and
   *  `ctx.formValues` a "form-data context provided by @object-ui/react".
   *  Neither member ever existed: `SchemaRendererContextType`
   *  (`@object-ui/react`, `context/SchemaRendererContext.tsx`) declares exactly
   *  `dataSource`, `debug`, `debugFlags` and `apiFetch`, and
   *  `SchemaRendererProvider` accepts no other prop — so those two links were
   *  unsettable rather than merely unset, and the tail resolved `{}` for every
   *  host that ever rendered this widget. Both were retired under ADR-0049
   *  enforce-or-remove (objectui#7206, maintainer ruling 2026-09-18).
   *
   *  ⇒ A widget reached without `dependentValues` resolves `{}`, which for a
   *  `dependsOn` lookup renders a permanently gated picker. That failure is now
   *  the whole diagnostic, and it is meant to be visible: the host holding the
   *  record passes it (objectui#7165 for the grid's inline column,
   *  objectui#7190 for the detail page). ⛔ Do not re-add a context leg here
   *  — objectui#7165 and objectui#7190 were both first read as independent host
   *  bugs precisely because this note claimed a host could supply the record
   *  through the context. */
  const resolvedDependentValues: Record<string, any> = useMemo(
    () => dependentValuesProp ?? {},
    [dependentValuesProp],
  );

  /** The host's statement that one record is being edited here, or `undefined`. */
  const recordBeingEdited = readRecordBeingEdited(fieldMeta);

  /** True when at least one dependency is missing (empty). The picker is gated
   *  in that state so we never issue an unfiltered query that ignores the
   *  user's earlier choices. */
  const dependenciesMissing = useMemo(() => {
    if (dependsOn.length === 0) return false;
    return dependsOn.some(({ field }) => {
      const v = dependsOnValue(resolvedDependentValues, field, recordBeingEdited);
      return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
    });
  }, [dependsOn, resolvedDependentValues, recordBeingEdited]);

  /**
   * `lookupFilters` as the candidate queries send them: every `{ $record }`
   * value replaced by the value it names on the record being edited — the
   * same host record `dependsOn` reads — and every entry whose value is empty
   * left out (`resolveLookupFilters`). A one-hop path (`account.cb_market`)
   * reads the lookup's target row once per id, unless the record already
   * holds it expanded or the host holds that row itself (a line's header,
   * `withLineHeader`); the queries wait for that read and go out once, with
   * the value in them.
   *
   * The referenced fields are not `dependsOn` parents and gate nothing. A
   * change to one changes the resolved values, and the queries key on those
   * values, so the candidates re-query; a change to any other field of the
   * record leaves the resolved list, and so every query, as it was.
   *
   * Opt-in by the host: only a field a record form stamped
   * (`withRecordBeingEdited`), or a line grid's column stamped the same way,
   * resolves against the values it is handed. On any other host — a bulk
   * action over selected rows, an action's parameter dialog — those values are
   * not the record the path names, so every
   * `{ $record }` entry is left out, as on a picker given no record at all.
   * An action param's OWN entries never arrive here as `{ $record }`: the
   * dialog's resolver (`actionParamLookupFilters`) has already put the value
   * of the row the dialog was opened on in their place.
   *
   * Filters that read no record pass through as authored, the same array.
   *
   * A `compact` picker reads its hop when it is first opened, not at mount: a
   * grid of twenty lines asks for no row until somebody opens a picker
   * (objectstack#44929). `compact` is a layout prop, not the mark of a line
   * grid: inline edit on a record page passes it too, but stamps no field, so
   * it reads no hop either way.
   */
  const filtersReadRecord = readsRecord(lookupFilters);
  const editedRecord = recordBeingEdited ? resolvedDependentValues : NO_EDITED_RECORD;
  const [hopsWanted, setHopsWanted] = useState(!props.compact);
  if (!hopsWanted && filtersReadRecord && (isOpen || isPickerOpen)) setHopsWanted(true);
  const recordHops = useRecordHopRows(
    filtersReadRecord && hopsWanted ? lookupFilters : undefined,
    editedRecord,
    recordBeingEdited?.hopObjects,
    dataSource,
    recordBeingEdited?.hopRows,
  );
  const recordReadsPending = recordHops.pending;
  const resolvedFiltersKey = filtersReadRecord && lookupFilters
    ? JSON.stringify(resolveLookupFilters(lookupFilters, editedRecord, recordHops.rows))
    : '';
  const resolvedRecordFilters = useMemo<LookupFilterEntry[] | undefined>(
    () => (resolvedFiltersKey ? (JSON.parse(resolvedFiltersKey) as LookupFilterEntry[]) : undefined),
    [resolvedFiltersKey],
  );
  const queryLookupFilters = filtersReadRecord ? resolvedRecordFilters : lookupFilters;

  const hasDataSource = dataSource != null && typeof dataSource.find === 'function' && !!referenceTo;

  // Fetch the referenced object's schema so option labels resolve through its
  // declarations (`nameField`, then the deprecated `titleFormat` template —
  // `recordToOption`, ADR-0079). Without this the label fell back to a
  // non-existent `name` field and ultimately to the raw record id.
  const [refObjectSchema, setRefObjectSchema] = useState<any>(null);
  // Whether that read has answered (or failed): the opening fill waits for it
  // when it would copy an amount, since the amount's currency is its field's
  // on the referenced object (objectstack#36249). A host that cannot read the
  // schema has nothing to wait for.
  const refSchemaReadable = !!dataSource && !!referenceTo && typeof (dataSource as any).getObjectSchema === 'function';
  const [refSchemaAnswered, setRefSchemaAnswered] = useState(false);
  useEffect(() => {
    if (!dataSource || !referenceTo) return;
    const getSchema = (dataSource as any).getObjectSchema;
    if (typeof getSchema !== 'function') return;
    let alive = true;
    Promise.resolve(getSchema.call(dataSource, referenceTo))
      .then((s: any) => { if (alive) setRefObjectSchema(s); })
      .catch(() => { /* fall back to displayField chain */ })
      .finally(() => { if (alive) setRefSchemaAnswered(true); });
    return () => { alive = false; };
  }, [dataSource, referenceTo]);
  const refSchemaSettled = !refSchemaReadable || refSchemaAnswered;

  /**
   * Picker columns. Honour explicit `lookupColumns` when authored; otherwise
   * derive a multi-column, disambiguating set from the referenced object's
   * schema so every lookup gets a useful picker with zero field-level config.
   */
  const pickerColumns = useMemo<Array<string | LookupColumnDef> | undefined>(() => {
    if (lookupColumns && lookupColumns.length > 0) return lookupColumns;
    const derived = deriveLookupColumns(refObjectSchema, { displayField });
    return derived.length > 0 ? derived : undefined;
  }, [lookupColumns, refObjectSchema, displayField]);

  /**
   * Secondary line under each quick-select option. Honour explicit
   * `descriptionField`; otherwise reuse the first derived non-display column so
   * the inline popover also benefits from the richer schema.
   */
  const effectiveDescriptionField = useMemo<string | undefined>(() => {
    if (descriptionField) return descriptionField;
    const extra = pickerColumns?.find((c) => (typeof c === 'string' ? c : c.field) !== displayField);
    if (!extra) return undefined;
    return typeof extra === 'string' ? extra : extra.field;
  }, [descriptionField, pickerColumns, displayField]);

  /**
   * The fields a candidate row may show after the record's name
   * (objectstack#40008, ruling A), in the order they are tried. One list feeds
   * one renderer (objectui#5492): every value goes through the picker's own
   * column renderer, so the row and the browse-all table agree.
   *
   * Overrides first (`lookupRowFieldCandidates`): the field's own
   * `descriptionField`, alone; else its authored `lookupColumns`; else the
   * referenced object's own `highlightFields` (what `pickerColumns` derives).
   * A row then shows the first one or two of these the record holds a value
   * for (`pickLookupPreviewFields`) and that fit beside the name.
   *
   * The fields the row's NAME already shows are skipped. A declared
   * `displayField` is that field. Without one, `displayField` is only the
   * `'name'` guess, and the title comes from `getRecordDisplayName`'s object
   * ladder (`recordToOption`): the declared name field, else a `titleFormat`
   * template, else the derived title field. So the referenced object's
   * resolved name field is skipped too, unless a template rather than a field
   * titles the record. Without this an object whose name field is not
   * literally `name` (`title`, `customer_name`, every AI-built object) spent
   * the row's first slot repeating the title.
   */
  const previewColumns = useMemo<LookupColumnDef[]>(() => {
    const titleFields = new Set<string>([displayField]);
    if (!declaredDisplayField && refObjectSchema) {
      const titledByTemplate = !!refObjectSchema.titleFormat && !declaredNameField(refObjectSchema);
      const nameField = titledByTemplate ? undefined : resolveNameField(refObjectSchema);
      if (nameField) titleFields.add(nameField);
    }
    const names = lookupRowFieldCandidates({ descriptionField, columns: pickerColumns, titleFields });
    return names.map((name) => {
      const authored = pickerColumns?.find((c) => (typeof c === 'string' ? c : c.field) === name);
      return authored ? normalizeColumn(authored) : { field: name };
    });
  }, [descriptionField, pickerColumns, displayField, declaredDisplayField, refObjectSchema]);

  /**
   * Field descriptors for the previewed columns — the SAME builder the picker
   * calls, fed the same referenced-object schema, so a `select` column resolves
   * its authored option label and a `lookup` column carries its `reference`
   * through to the cell renderer that resolves the id to a name.
   */
  const previewDescriptors = useMemo(
    () => buildLookupColumnDescriptors(previewColumns, refObjectSchema?.fields, referenceTo ?? '', translateOptions),
    [previewColumns, refObjectSchema, referenceTo, translateOptions],
  );

  /**
   * `$expand` for the candidate queries (objectui#10223): the reference columns
   * among the ones this dropdown PREVIEWS, by `buildExpandFields`' rule — the
   * same one the list views use for their visible columns.
   *
   * Without it every previewed `lookup` / `master_detail` column arrived as a
   * bare foreign key, and the lookup cell renderer resolved each one with its
   * own `findOne` — one request per candidate per such column, on every open.
   * An expanded value is rendered by that same cell renderer with no fetch, so
   * the preview reads the same and the per-row requests go.
   *
   * Expansion is a DISPLAY concern here and stays one: options are built from
   * the row with its relations collapsed back to ids (`toPredicateRecord`), so
   * the label, the committed value and the record `onSelectRecord` hands a host
   * are what they were before any column was expanded. Only the preview reads
   * the expanded row (`previewRows` below). A backend that ignores `$expand`
   * returns bare ids, and the cell renderer's per-id resolution takes over as
   * before.
   *
   * Field-level security gates the OUTPUT, in the shape the objectui#7429 sweep
   * applied at every other `buildExpandFields` call site: once the policy has
   * loaded, a relation the user may not read on the referenced object is not
   * asked for; before it loads, nothing is filtered and `perms` in the deps
   * rebuilds the list when the answer arrives. Every name judged here is one
   * the referenced object declares, so the "`checkField` answers false for an
   * undeclared key" trap cannot be reached.
   *
   * No previewed column ⇒ no `$expand`. `buildExpandFields` reads an EMPTY
   * column list as "no column restriction" and returns every relation the
   * object declares; a dropdown that previews only its display field (a
   * `highlightFields` naming just that field, or every other field
   * system-managed) would then ask for `created_by`, `owner_id`, … — none of
   * which it renders.
   */
  const perms = usePermissions();
  const candidateExpand = useMemo<string[]>(() => {
    if (previewColumns.length === 0) return [];
    const expandable = buildExpandFields(refObjectSchema?.fields, previewColumns);
    if (!perms.isLoaded || !referenceTo) return expandable;
    return expandable.filter((f) => perms.checkField(referenceTo, f, 'read'));
  }, [refObjectSchema, previewColumns, perms, referenceTo]);

  /**
   * The previewed columns the user may READ — the ones `previewOf` renders
   * (objectui#10373). Field-level security gates the displayed OUTPUT, in the
   * shape `RelatedList`'s `keepReadableColumns` applies under the
   * objectui#7215 / objectui#7230 rulings: once the policy has loaded, a column
   * the user may not read on the referenced object is not previewed; before it
   * loads nothing is filtered, and `perms` in the deps re-derives the list when
   * the answer arrives. The object judged is `referenceTo`, the one
   * `candidateExpand` above judges.
   *
   * Gating `$expand` alone left a denied column on screen: a denied relation
   * arrived as a bare key, and the lookup cell renderer resolved it with a read
   * of its own.
   *
   * The id column is never filtered: it holds the value being committed. The
   * option's label is not one of these columns; `recordToOption` builds it
   * from the row with the denied fields removed (`withoutDeniedFields`), so the
   * display field and a `titleFormat` obey the same policy without dropping
   * the option. `candidateExpand` keeps
   * reading the unfiltered list and gating its own output, as every
   * `buildExpandFields` call site does; both ask `checkField` about the same
   * names on the same object, so the two lists cannot disagree.
   */
  const readablePreviewColumns = useMemo<LookupColumnDef[]>(
    () =>
      previewColumns.filter(
        (c) =>
          !perms.isLoaded ||
          !referenceTo ||
          c.field === idField ||
          perms.checkField(referenceTo, c.field, 'read'),
      ),
    [previewColumns, perms, referenceTo, idField],
  );

  // Derive filter-bar columns from any typed picker columns.
  const filterColumns = useMemo<RecordPickerFilterColumn[] | undefined>(() => {
    const cols = deriveFilterColumns(pickerColumns);
    return cols.length > 0 ? cols : undefined;
  }, [pickerColumns]);

  // Optional create-new callback
  const onCreateNew: ((searchQuery: string) => void) | undefined =
    props.onCreateNew ?? lookupField?.onCreateNew;

  // The search a scanned code opens the search-first picker with; cleared when
  // that picker closes, so the next ordinary open starts with an empty box.
  const [pickerInitialSearch, setPickerInitialSearch] = useState<string | undefined>(undefined);

  // Dependent-lookup chain as a hard QueryParams.$filter record. Shared by
  // EVERY candidate surface — quick-select popover, Level-2 table picker and
  // the search-first PeoplePicker — so no picker can bypass the cascade
  // (#2215: the table picker used to list the full unfiltered set).
  const dependentFilter = useMemo<Record<string, any> | undefined>(() => {
    const f: Record<string, any> = {};
    for (const { field, param } of dependsOn) {
      // A record page hands over the record as the server returned it, so a
      // lookup parent can arrive populated — its id is what the filter compares.
      const v = collapseReference(dependsOnValue(resolvedDependentValues, field, recordBeingEdited));
      if (v === undefined || v === null || v === '') continue;
      f[param] = typeof v === 'number' ? v : String(v);
    }
    return Object.keys(f).length > 0 ? f : undefined;
  }, [dependsOn, resolvedDependentValues, recordBeingEdited]);

  // Determine which options to display
  // Quick-select popover fetch — the shared record-query kernel (same one the
  // Record Picker dialog and PeoplePicker use). Filter = dependent-lookup chain
  // + base lookupFilters, so the popover matches the full picker.
  const popoverFilter = useMemo<Record<string, any> | undefined>(() => {
    const f: Record<string, any> = {
      ...(queryLookupFilters && queryLookupFilters.length > 0 ? lookupFiltersToRecord(queryLookupFilters) : {}),
      ...(dependentFilter ?? {}),
    };
    return Object.keys(f).length > 0 ? f : undefined;
  }, [dependentFilter, queryLookupFilters]);

  // The values a record made through "+ New" opens with, so it is one this
  // picker lists: every `eq` entry of `lookupFilters` whose comparand is a
  // `{ $record }` reference, at the value it resolved to on the record being
  // edited (`plant: { $record: 'plant' }` seeds the new row's `plant`), then
  // the `dependsOn` values (objectstack#35050). An entry that resolved to
  // nothing seeds nothing. Held as JSON so the create path keys on the
  // values, never on a memo's identity (AGENTS.md #10).
  const createSeedKey = (() => {
    const seed: Record<string, unknown> = {};
    if (filtersReadRecord && lookupFilters) {
      for (const entry of lookupFilters) {
        if (entry?.operator !== 'eq' || !isRecordReference(entry.value)) continue;
        const [resolved] = resolveLookupFilters([entry], editedRecord, recordHops.rows);
        if (resolved) seed[entry.field] = resolved.value;
      }
    }
    Object.assign(seed, dependentFilter ?? {});
    return Object.keys(seed).length > 0 ? JSON.stringify(seed) : '';
  })();

  const popoverQuery = useRecordQuery({
    dataSource,
    objectName: referenceTo,
    enabled: isOpen && hasDataSource && !dependenciesMissing && !recordReadsPending,
    pageSize: LOOKUP_PAGE_SIZE,
    filter: popoverFilter,
    expand: candidateExpand,
  });

  // Re-source the popover's fetch state from the kernel; all existing read sites
  // (searchQuery / loading / error / totalCount / fetchedOptions) stay unchanged.
  const searchQuery = popoverQuery.search;
  // The candidate query waits for a `{ $record }` hop, so that wait is a load
  // too: without it a line grid's cell, whose hop is read when it is opened,
  // would say "no options" before it had asked (objectstack#44929).
  const loading = popoverQuery.loading || (isOpen && recordReadsPending);
  const totalCount = popoverQuery.total;
  // The fetch error alone gates the list. A create error — a failed inline
  // create, or a quick-created record this picker will not take
  // (objectstack#36865) — is a notice drawn above the list instead: the
  // candidates stay listed and selectable, so the user can pick an existing
  // record right after reading why the new one was not chosen.
  const error = popoverQuery.error;
  // The notice belongs to the panel it was raised in: closing the picker
  // clears it, so a later open starts clean.
  useEffect(() => {
    if (!isOpen) setCreateError(null);
  }, [isOpen]);
  // Built from the row with its relations collapsed to ids — see
  // `candidateExpand` for why the option never sees the expanded form.
  const fetchedOptions = useMemo(
    () =>
      popoverQuery.records.map(r =>
        recordToOption(
          toPredicateRecord(r, refObjectSchema?.fields),
          declaredDisplayField, idField, effectiveDescriptionField, refObjectSchema,
          perms, referenceTo,
        ),
      ),
    [popoverQuery.records, declaredDisplayField, idField, effectiveDescriptionField, refObjectSchema, perms, referenceTo],
  );

  const allOptions = hasDataSource ? fetchedOptions : staticOptions;

  // For static options, filter locally based on search
  const filteredOptions = useMemo(() => {
    if (hasDataSource) return allOptions;
    if (!searchQuery) return allOptions;
    const q = searchQuery.toLowerCase();
    return allOptions.filter(opt =>
      opt.label.toLowerCase().includes(q) ||
      (opt.description && opt.description.toLowerCase().includes(q))
    );
  }, [hasDataSource, allOptions, searchQuery]);

  // An Enter was pressed on the text in the box before its answer landed
  // (objectstack#46778, see `soleFit`). Anything the user does next drops it:
  // another text, another key, leaving the box, closing the list.
  const earlyEnter = useRef(false);

  // Reset the keyboard cursor when the popover closes. Fetch state (records,
  // search, error, total) is owned by `popoverQuery` and resets automatically
  // when it becomes disabled (via `enabled`), including its debounced search.
  useEffect(() => {
    if (!isOpen) {
      setActiveIndex(-1);
      earlyEnter.current = false;
    }
  }, [isOpen]);

  // objectui#12966 — no type-ahead on a target whose search resolves to no
  // field: the server refuses that search with `400 INVALID_FIELD`. The
  // dropdown still lists the target's records. The target schema is read at
  // mount (`refObjectSchema`); until it is known the box is kept, as before.
  const searchOffered = objectResolvesSearch(refObjectSchema) !== false;

  // Search is the kernel's debounced setter. A keystroke also clears the
  // active row: the rows on screen answer the previous term until the new
  // answer lands, and the row Enter takes is chosen again from that answer
  // (objectui#13162, see `defaultActiveIndex`).
  const handleSearchChange = useCallback(
    (query: string) => {
      earlyEnter.current = false;
      setActiveIndex(-1);
      popoverQuery.setSearch(query);
    },
    [popoverQuery.setSearch],
  );

  // A scanned code searches the lookup's target: the search-first variant
  // opens its picker seeded with the code; the classic and static-option
  // variants open the dropdown with the code in its search box.
  const handleScanned = useCallback(
    (code: string) => {
      if (pickerVariant === 'search' && hasDataSource) {
        setPickerInitialSearch(code);
        setIsPickerOpen(true);
        return;
      }
      setIsOpen(true);
      handleSearchChange(code);
    },
    [pickerVariant, hasDataSource, handleSearchChange],
  );

  /**
   * Hydrate the picker's display when the field already has a value (e.g.
   * edit-mode load, prefill via query-string from a related-list "+ New")
   * but no option resolves it yet. Fetches the referenced record(s) via
   * the DataSource and keeps the rows in `hydratedRecords` so the chip
   * shows a friendly label instead of an empty placeholder. An id whose read
   * settles without a record is drawn as held and unavailable
   * (`heldUnavailableOption`).
   *
   * It fetches rows and builds no label (objectui#10487). The referenced
   * object's schema is requested at mount too, and nothing orders the two: a
   * label built here, in whichever render the fetch returned to, was built on
   * the no-schema path whenever the record won, and nothing rebuilt it when the
   * schema arrived. `hydratedOptions` derives the label on every render
   * instead. So the dependency list names only what the FETCH reads. The
   * display and description fields are not in it: a change to either relabels
   * through `hydratedOptions`, and never cancels an in-flight fetch to issue a
   * second one.
   *
   * Deliberately UNFILTERED, unlike the recents rail below (#5195). These ids
   * are what the record already holds, not candidates being offered: the value
   * is committed, so hiding it cannot prevent a bad pick — it can only replace
   * a readable label with a raw id and hide the mismatch from the user who
   * needs to see it. A record that was admissible when chosen and is not any
   * more (a product deactivated last week) must still render its name. The
   * narrowing belongs on every surface that OFFERS a choice; this one reports
   * one already made.
   */
  useEffect(() => {
    if (!hasDataSource || !dataSource || !referenceTo) return;
    const raw: any[] = multiple
      ? Array.isArray(value) ? value : []
      : value != null && value !== '' ? [value] : [];
    // Expanded-reference values (server `$expand`, or their JSON-encoded string
    // form) already carry their display fields and resolve directly in
    // `resolveSelectedOption` — only bare ids need a fetch. Passing an object (or
    // a JSON string) to `findOne` would query for a bogus id and leave the
    // trigger stuck on the placeholder.
    const ids = raw.filter(
      (v) => v != null && v !== '' && typeof v !== 'object' && !parseReferenceObjectString(v),
    );
    if (!ids.length) return;
    // Only fetch records we haven't resolved yet.
    const unresolved = ids.filter((v) => !findOption(v));
    if (!unresolved.length) return;

    let cancelled = false;
    (async () => {
      let outcome: 'answered' | 'failed' = 'answered';
      try {
        const fetched: Record<string, unknown>[] = [];
        // Single id: the pre-existing cheap paths — a primary-id `findOne`
        // GET, or an equality filter when the field commits a different
        // column (`idField: 'name'` — e.g. position machine names,
        // objectstack-ai/objectstack#3508).
        if (unresolved.length === 1) {
          const id = unresolved[0];
          if (typeof (dataSource as any).findOne === 'function' && idField === 'id') {
            const rec = await (dataSource as any).findOne(referenceTo, id);
            if (rec) fetched.push(rec);
          } else {
            const res = await dataSource.find(referenceTo, {
              $filter: { [idField]: id },
              $top: 1,
            } as QueryParams);
            const rows = (res as any)?.data ?? res ?? [];
            if (rows[0]) fetched.push(rows[0]);
          }
        } else {
          // SEVERAL unresolved ids: one `$in` query per chunk. A multi-value
          // field can hold dozens of ids, and the old serial findOne-per-id
          // took seconds while the trigger sat on the empty "Select…"
          // placeholder (#3108).
          // Chunked to LOOKUP_PAGE_SIZE so no request exceeds the page size
          // a server may cap `$top` at; chunks run in parallel.
          const chunks: any[][] = [];
          for (let i = 0; i < unresolved.length; i += LOOKUP_PAGE_SIZE) {
            chunks.push(unresolved.slice(i, i + LOOKUP_PAGE_SIZE));
          }
          const results = await Promise.all(
            chunks.map((chunk) =>
              dataSource.find(referenceTo, {
                $filter: { [idField]: { $in: chunk } },
                $top: chunk.length,
              } as QueryParams),
            ),
          );
          for (const res of results) {
            const rows = (res as any)?.data ?? res ?? [];
            if (!Array.isArray(rows)) continue;
            for (const row of rows) fetched.push(row);
          }
        }
        if (!cancelled && fetched.length) {
          setHydratedRecords((prev) => mergeRowsByValue(prev, fetched, idField));
        }
      } catch (err) {
        // The value is drawn as held and unavailable (`heldUnavailableOption`).
        // A refusal is a settled answer, as the read cell reads it.
        if (classifyLoadError(err) !== 'forbidden') outcome = 'failed';
      } finally {
        // Mark the attempt settled — found or not — so `hydrating` below
        // clears even for ids that no longer resolve (deleted records,
        // fetch failures) instead of spinning forever.
        if (!cancelled) {
          setHydrationSettled((prev) => {
            const next = new Map(prev);
            for (const id of unresolved) next.set(String(id), outcome);
            return next;
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, hasDataSource, referenceTo, idField, multiple]);

  // The picked and the hydrated rows as options, derived exactly as the
  // dropdown derives its own (`fetchedOptions`): the same `recordToOption`, the
  // same inputs, read on every render. The label therefore follows the
  // referenced object's schema when it arrives after the record, and the
  // field-read gate of the policy loaded now — the row as the user may read it
  // (objectui#10373) — rather than whatever either was in the render the fetch
  // returned to (objectui#10487) or the pick was made in (objectui#10559).
  const [pickedOptions, hydratedOptions] = useMemo<[LookupOption[], LookupOption[]]>(() => {
    const toOption = (r: Record<string, unknown>) =>
      recordToOption(r, declaredDisplayField, idField, effectiveDescriptionField, refObjectSchema, perms, referenceTo);
    return [pickedRecords.map(toOption), hydratedRecords.map(toOption)];
  }, [pickedRecords, hydratedRecords, declaredDisplayField, idField, effectiveDescriptionField, refObjectSchema, perms, referenceTo]);

  // Get selected option(s) — check static, fetched, picked, then hydrated
  // options. A pick outranks the hydrated row for the same value, as it did
  // when both shared one cache and the later write won.
  const findOption = useCallback(
    (v: any): LookupOption | undefined => {
      return (
        staticOptions.find(opt => opt.value === v) ??
        fetchedOptions.find(opt => opt.value === v) ??
        pickedOptions.find(opt => opt.value === v) ??
        hydratedOptions.find(opt => opt.value === v)
      );
    },
    [staticOptions, fetchedOptions, pickedOptions, hydratedOptions],
  );

  // String-coerced fallback for `findOption` — matches the read cell's tolerant
  // `String(a) === String(b)` comparison so a numeric cell value still resolves
  // against a string-keyed option (and vice versa). Only consulted when the
  // strict match misses, so homogeneous option lists are unaffected.
  const findOptionLoose = useCallback(
    (v: any): LookupOption | undefined => {
      const key = String(v);
      return (
        staticOptions.find(opt => String(opt.value) === key) ??
        fetchedOptions.find(opt => String(opt.value) === key) ??
        pickedOptions.find(opt => String(opt.value) === key) ??
        hydratedOptions.find(opt => String(opt.value) === key)
      );
    },
    [staticOptions, fetchedOptions, pickedOptions, hydratedOptions],
  );

  // Collapse an expanded-reference value (the related record object returned by
  // server `$expand`) to its bare id — used for option matching / highlighting.
  const normalizeId = useCallback(
    (raw: any): any => {
      const obj = raw != null && typeof raw === 'object' ? raw : parseReferenceObjectString(raw);
      return obj ? (obj[idField] ?? obj.id ?? obj._id ?? obj.externalId) : raw;
    },
    [idField],
  );

  // Level-2 pickers (PeoplePicker / RecordPickerDialog) operate on bare ids —
  // their seed queries and selected-row matching compare against `idField`
  // values. Collapse any `$expand`-ed record objects (passed through
  // uncollapsed by the inline editor, objectui#2572) before handing the value
  // down, or the seed fetch would query for a bogus object-shaped id.
  const pickerValue = useMemo(
    () => (multiple ? (Array.isArray(value) ? value.map(normalizeId) : []) : normalizeId(value)),
    [multiple, value, normalizeId],
  );

  // Resolve a raw field value into its display option. An expanded-reference
  // object is mapped directly (mirroring the read cell's display-name path) so
  // the inline editor shows the record's name instead of the placeholder; a bare
  // id resolves through the static / fetched / picker-hydrated option lists.
  const resolveSelectedOption = useCallback(
    (raw: any): LookupOption | undefined => {
      if (raw == null || raw === '') return undefined;
      // An expanded-reference object (server `$expand`) — or its JSON-encoded
      // string form, e.g. an external-id reference `'{"externalId":"…"}'` — is
      // mapped directly, mirroring the read cell (`LookupCellRenderer`).
      const asObject = typeof raw === 'object' ? raw : parseReferenceObjectString(raw);
      if (asObject) {
        return recordToOption(asObject, declaredDisplayField, idField, effectiveDescriptionField, refObjectSchema, perms, referenceTo);
      }
      // Bare id: strict match first, then a String()-coerced fallback so a
      // numeric cell value still resolves against a string-keyed option (and
      // vice versa) — matching the read cell's tolerant comparison.
      return findOption(raw) ?? findOptionLoose(raw);
    },
    [findOption, findOptionLoose, declaredDisplayField, idField, effectiveDescriptionField, refObjectSchema, perms, referenceTo],
  );

  // A value can hold bare ids that no option list resolves YET — the batch
  // hydration above is still in flight. While any such id is pending, the
  // trigger must not present the field as empty: a 41-value lookup rendered
  // the bare "Select…" placeholder for seconds, indistinguishable from
  // having no value at all (#3108).
  const hydrating = useMemo(() => {
    if (!hasDataSource) return false;
    const raw: any[] = multiple
      ? Array.isArray(value) ? value : []
      : value != null && value !== '' ? [value] : [];
    return raw.some(
      (v) =>
        v != null && v !== '' && typeof v !== 'object' && !parseReferenceObjectString(v) &&
        !findOption(v) && !findOptionLoose(v) &&
        !hydrationSettled.has(String(v)),
    );
  }, [hasDataSource, multiple, value, findOption, findOptionLoose, hydrationSettled]);

  // Committed-value count. During hydration the resolved-option count
  // undercounts (unresolved ids are filtered out below), so the trigger
  // shows this raw count instead.
  const rawSelectedCount = multiple
    ? (Array.isArray(value) ? value : []).filter((v) => v != null && v !== '').length
    : value != null && value !== '' ? 1 : 0;

  /**
   * A held id whose read settled without a record (objectstack#42936): the
   * user may not read the record, it is gone, or the read failed. It used to
   * resolve to nothing, so the field read "Select…" while the id was still
   * submitted and a required check passed on it. It is drawn as a held value
   * instead, which the user can clear or replace.
   *
   * ⛔ The words never carry the id. An answered read says what the list cell
   * says for the same record ("Restricted record", objectui#13335); a failed
   * read claims nothing about access.
   */
  const heldUnavailableOption = (raw: any): LookupOption | undefined => {
    if (raw == null || raw === '' || typeof raw === 'object') return undefined;
    const outcome = hydrationSettled.get(String(raw));
    if (!outcome || !hasDataSource) return undefined;
    const label = outcome === 'answered'
      ? t('detail.restrictedLookupReference')
      : t('grid.recordUnavailable', {
          object: refObjectSchema?.label || objectLabel({ name: referenceTo!, label: referenceTo! }),
        });
    return { value: raw, label, [HELD_UNAVAILABLE]: outcome } as LookupOption;
  };
  const drawnOption = (raw: any) => resolveSelectedOption(raw) ?? heldUnavailableOption(raw);

  const selectedOptions = multiple
    ? (Array.isArray(value) ? value : []).map(drawnOption).filter(Boolean)
    : value ? [drawnOption(value)].filter(Boolean) : [];

  // Optional: receive the FULL selected record (not just its id) so a host can
  // auto-fill sibling fields from it — e.g. a line-item grid copying a product's
  // unit_price/description when the item is chosen. When provided (single
  // select), it drives the update and the host owns the resulting value change.
  const onSelectRecord = props.onSelectRecord;

  /**
   * The field's declared `lookupAutofill` pairs (`@objectstack/spec`), read
   * where a record form draws this widget: a single-value pick whose host owns
   * no `onSelectRecord` and supplies `onAutofill`, the writer for the sibling
   * fields of the record being edited. A host that owns the pick (the line-item
   * grid) applies the pairs itself.
   *
   * The pairs are an object fact, honoured where the object is read: a record
   * form says so by the stamp it puts on every lookup declaring them
   * (`withLookupAutofillTargets`, read by `readLookupAutofillTargets`). A
   * lookup without that stamp — a standalone `form` node whose field carries
   * the key written by hand — fills nothing, and a development build names
   * the field once.
   */
  const declaredPairs: readonly LookupAutofillPair[] | undefined =
    !multiple && !onSelectRecord && props.onAutofill ? fieldMeta?.lookupAutofill : undefined;
  const autofillTargets = declaredPairs?.length ? readLookupAutofillTargets(fieldMeta) : undefined;
  const autofillPairs: readonly LookupAutofillPair[] | undefined = autofillTargets ? declaredPairs : undefined;
  const refusedAutofillField = declaredPairs?.length && !autofillTargets
    ? String(props.name || lookupField?.name || '')
    : undefined;
  useEffect(() => {
    if (refusedAutofillField !== undefined) warnAutofillRefused(refusedAutofillField);
  }, [refusedAutofillField]);
  // Set in a line's full form alone: the pick then fills what the line grid's
  // fills, going on from the picks made there (objectstack#46308).
  const linePick = autofillPairs && linePickOf(fieldMeta);
  const onAutofill = props.onAutofill;
  const isPickTargetLocked = props.isPickTargetLocked;

  /**
   * The cross-currency rule of a pick in a record form (objectstack#36249):
   * an amount is copied only into a target in the same currency
   * (`crossCurrencyRefusal`). The picked amount's currency is its field's on
   * the referenced object (`refObjectSchema`), read on the picked row; the
   * target's is its definition's, which the record form stamps on this field
   * (`withLookupAutofillTargets`), read on the record being edited. A target
   * that follows its parent's currency reads the parent's code, read once
   * for the parent the record holds, as the amount box itself does. A line's
   * form is told the code by its document, which may not be saved yet.
   */
  const { currency: homeCurrency } = useLocalization();
  // A stamp that names no target (the schema had not loaded, or no target is
  // a field of the object) judges no currency: every value copies as before.
  const currencyTargets = autofillTargets && Object.keys(autofillTargets).length > 0 ? autofillTargets : undefined;
  const followingTarget = useMemo(
    () => (currencyTargets ? Object.entries(currencyTargets).find(([target, d]) => recordCurrencyPath(d as never) && !linePick?.followedCurrency(target))?.[1] : undefined),
    [currencyTargets, linePick],
  );
  const { record: editedRecordForCurrency, state: followedParentState } = useFollowedParentRead(
    followingTarget as never,
    resolvedDependentValues,
    dataSource,
  );
  // The opening fill waits only while the parent read is out. A read that
  // failed or cannot run ends the wait: what does not depend on the parent's
  // code fills, and an amount that does is withheld with a note
  // (`targetCurrencyUnread`).
  const followedParentPending = followedParentState === 'pending';
  const followedParentUnread = followedParentState === 'unread';
  const autofillCurrency = !!currencyTargets;
  /** The currency context of a pick of `row` (`crossCurrencyRefusal`), or none without stamped targets. */
  const currencyFor = useCallback(
    (row: Record<string, unknown>): AutofillCurrencyContext | undefined => {
      if (!currencyTargets) return undefined;
      const sourceFields = (refObjectSchema as { fields?: Record<string, unknown> } | null)?.fields;
      return {
        home: homeCurrency,
        sourceCurrency: (source, v) => pickedAmountCurrencyOf(sourceFields?.[source] as never, v, row),
        targetCurrency: (target, writes) => {
          const ofDocument = linePick?.followedCurrency(target);
          if (ofDocument) return ofDocument;
          const def = currencyTargets[target];
          if (followedParentUnread && recordCurrencyPath(def as never)) {
            return amountCurrencyOf(def as never) ? { kind: 'unread' } : undefined;
          }
          return amountCurrencyOf(def as never, editedRecordForCurrency, writes);
        },
      };
    },
    [currencyTargets, linePick, refObjectSchema, homeCurrency, editedRecordForCurrency, followedParentUnread],
  );
  /**
   * What the last fill left unwritten and the amounts it copied (with the
   * code each was copied under), for the record it picked; said under the
   * field, judged against the record's currency as it is now.
   */
  const [withheldFill, setWithheldFill] = useState<{
    picked: string;
    items: readonly WithheldAutofill[];
    copied: readonly CopiedAutofill[];
  } | null>(null);
  const noteWithheld = useCallback((picked: unknown, items: readonly WithheldAutofill[], copied: readonly CopiedAutofill[]) => {
    setWithheldFill(items.length + copied.length > 0 && picked != null ? { picked: String(picked), items, copied } : null);
  }, []);

  /**
   * Fill the declared targets from the picked `row`. The current values are
   * the host's live record (`dependentValues`). "An earlier pick filled it" is
   * read from `pickFillsRef`: what the picks in this form filled into which
   * target (`fillsAfterPick`), while the field still holds the last pick or was
   * emptied since. So a clear, or a pick that writes nothing into a target,
   * leaves the target an earlier pick's fill (objectstack#43687), as in the
   * line grid. A value the field held from the stored record was never picked
   * here, so its targets stay. On a line the memory is the line's own.
   */
  const pickFillsRef = useRef<LastPick | null>(null);
  const rememberPick = useCallback((pick: LastPick, written: Record<string, unknown>) => {
    pickFillsRef.current = pick;
    linePick?.picked(pick, written);
  }, [linePick]);
  const fillDeclaredTargets = useCallback(
    (row: Record<string, unknown> | undefined) => {
      if (!autofillPairs?.length || !onAutofill || !row) return;
      const heldId = normalizeId(value);
      const last = linePick ? linePick.last() : pickFillsRef.current;
      const filled = last && (heldId == null || heldId === '' || String(heldId) === String(last.id)) ? last.filled : {};
      const current = resolvedDependentValues ?? {};
      const writes = autofillPairs.flatMap((pair) => {
        const earlier = { [pair.source]: filled[pair.target] };
        return linePick?.copies.has(pair.target)
          ? sameNamedPickWrites(pair.target, row, current, earlier, linePick.startedOn())
          : declaredPickWrites([pair], row, current, earlier);
      });
      const picked = recordValue(row, idField);
      const kept = writesPastLocks(writes, linePick ? linePick.lockAt(current, picked) : isPickTargetLocked && ((target, values) =>
        isPickTargetLocked(target, { picked, values, definition: autofillTargets?.[target] })));
      const { patch, withheld, copied } = judgePickWrites(kept, currencyFor(row));
      rememberPick({ id: recordValue(row, idField), filled: fillsAfterPick(filled, current, patch) }, patch);
      noteWithheld(recordValue(row, idField), withheld, copied ?? []);
      if (Object.keys(patch).length > 0) onAutofill(patch);
    },
    [autofillPairs, autofillTargets, linePick, rememberPick, onAutofill, isPickTargetLocked, normalizeId, value, idField, resolvedDependentValues, currencyFor, noteWithheld],
  );

  /**
   * The opening fill (objectstack#35050): a create form that opened with this
   * lookup already holding a record — a related list's New pre-linking its
   * parent, a URL prefill, a form view default — fills the declared targets
   * from that record, as a pick of it would have. Nobody picked it, so the
   * form's other values are all ones it opened with or the user typed: the
   * pick rule runs with no earlier pick and without `overwrite`, and only an
   * empty target fills.
   *
   * The record is the one hydration reads for the chip's label (an expanded
   * reference value is its own record), so the fill costs no second read. It
   * runs once per opening value, and not at all once the field holds anything
   * else: from then on a pick fills, by the pick rule. What it filled is
   * kept as an earlier pick's (`pickFillsRef`), so the next pick replaces it
   * exactly as it replaces what a pick filled.
   *
   * On a line it fills the declared targets alone: a line grid copies by name
   * on a pick only, so a cell somebody emptied there stays empty here.
   */
  const openingValue = props.openingValue;
  const openingFilledRef = useRef<string | null>(null);
  useEffect(() => {
    if (!autofillPairs?.length || !onAutofill) return;
    const opening = normalizeId(openingValue);
    if (opening == null || opening === '' || typeof opening === 'object') return;
    const key = String(opening);
    if (openingFilledRef.current === key) return;
    const held = normalizeId(value);
    if (held == null || String(held) !== key) {
      openingFilledRef.current = key;
      return;
    }
    const expanded = value != null && typeof value === 'object' ? value : parseReferenceObjectString(value);
    const row: Record<string, unknown> | undefined =
      expanded ?? hydratedRecords.find((r) => String(recordValue(r, idField)) === key);
    if (!row) return;
    // objectstack#36249 — an amount's currency is read off the referenced
    // object's schema and the parent the record follows: the opening fill
    // waits for both reads, so it judges the copy once, on the answer.
    if (autofillCurrency && (!refSchemaSettled || followedParentPending)) return;
    openingFilledRef.current = key;
    setPickedRecords((prev) => mergeRowsByValue(prev, [row], idField));
    const { patch, withheld, copied } = planDeclaredLookupAutofill(
      autofillPairs.filter(({ target }) => !linePick?.copies.has(target)).map(({ target, source }) => ({ target, source })),
      row,
      resolvedDependentValues,
      null,
      currencyFor(row),
    );
    const last = linePick?.last();
    const earlier = last && String(last.id) === key ? last.filled : {};
    rememberPick({ id: recordValue(row, idField), filled: fillsAfterPick(earlier, resolvedDependentValues ?? {}, patch) }, patch);
    noteWithheld(key, withheld, copied ?? []);
    if (Object.keys(patch).length > 0) onAutofill(patch, { opening: true });
  }, [autofillPairs, linePick, rememberPick, onAutofill, openingValue, value, normalizeId, hydratedRecords, idField, resolvedDependentValues, autofillCurrency, refSchemaSettled, followedParentPending, currencyFor, noteWithheld]);

  /**
   * Commit a pick. `row` is the record `option` was built from.
   *
   * The row is kept so the pick's label resolves synchronously and durably,
   * independent of the popover's `fetchedOptions` (which the editor may have
   * remounted away, or which a slow/contended re-render hasn't surfaced yet —
   * the intermittent CI failure where a just-picked lookup showed no label,
   * #2150). `selectedOptions` consults `pickedOptions` in `findOption`. The
   * row is kept, not `option`: an option built before the referenced object's
   * schema loaded carries a label frozen on the no-schema path, and it cannot
   * be rebuilt from itself, because its `value` and `label` stand where the
   * row's fields of those names were (objectui#10559).
   *
   * An authored static option has no row and keeps nothing: `findOption` reads
   * the authored list first, on every render.
   */
  const handleSelect = useCallback(
    (option: LookupOption, row?: Record<string, unknown>) => {
      if (row && option && option.value != null) {
        setPickedRecords((prev) => mergeRowsByValue(prev, [row], idField));
        // objectstack#36046 — the cell that stores the id draws the record from here.
        rememberPickedRecords(referenceTo, [row], idField, refObjectSchema ?? undefined);
      }
      if (multiple) {
        // Normalise any expanded-reference objects to bare ids so toggling
        // compares like-for-like and always persists ids (never mixed shapes).
        const currentValues = (Array.isArray(value) ? value : []).map(normalizeId);
        const isSelected = currentValues.includes(option.value);

        if (isSelected) {
          onChange(currentValues.filter((v: any) => v !== option.value));
        } else {
          if (referenceTo) pushRecentLookupId(referenceTo, option.value, perms.userId);
          onChange([...currentValues, option.value]);
        }
      } else {
        if (referenceTo) pushRecentLookupId(referenceTo, option.value, perms.userId);
        if (onSelectRecord) {
          onSelectRecord(option, { sourceFields: refObjectSchema?.fields ?? null, record: optionRecord(option) ?? null });
        }
        else {
          onChange(option.value);
          fillDeclaredTargets(row);
          // objectstack#35688 — in a list cell a pick is the whole edit.
          if (inCell) onCommit?.();
        }
        setIsOpen(false);
      }
    },
    [multiple, value, onChange, onSelectRecord, referenceTo, normalizeId, idField, fillDeclaredTargets, inCell, onCommit, perms.userId, refObjectSchema],
  );

  const handleRemove = (optionValue: any) => {
    if (multiple) {
      const currentValues = (Array.isArray(value) ? value : []).map(normalizeId);
      onChange(currentValues.filter((v: any) => v !== optionValue));
    } else {
      onChange(null);
    }
  };

  // Callback from the Level-2 pickers (RecordPickerDialog / PeoplePicker) —
  // keeps the selected rows so that findOption can resolve display labels
  // after the picker closes. The selection replaces the kept picks, as it
  // always has.
  const handlePickerSelectRecords = useCallback(
    (records: Record<string, unknown>[]) => {
      if (referenceTo) {
        records.forEach((r) => pushRecentLookupId(referenceTo, recordValue(r, idField) as string | number | undefined, perms.userId));
      }
      // A single pick from a Level-2 picker commits its id through `onSelect`
      // (`onChange`) just before this, so the declared targets fill here, from
      // the picked row.
      if (!multiple && records.length === 1) fillDeclaredTargets(records[0]);
      setPickedRecords(records);
      // objectstack#36046 — the picked records are what the committed ids
      // name: a list cell storing them draws each name and face from here at
      // once, not the raw id until the list is read again.
      rememberPickedRecords(referenceTo, records, idField, refObjectSchema ?? undefined);
    },
    [idField, referenceTo, multiple, fillDeclaredTargets, perms.userId, refObjectSchema],
  );

  /**
   * The browse-all dialog's single pick, for a host that owns the pick
   * (`onSelectRecord`, the line-item grid): the dialog's bare-id `onSelect`
   * is held back and the pick reaches the host once, with its record, exactly
   * as a popover pick does, so the host's autofill runs on either path. A
   * cleared value and a multi-value pick commit through `onChange` as before.
   */
  const handleDialogSelect = useCallback(
    (next: any) => {
      if (!multiple && onSelectRecord && next != null && next !== '') return;
      onChange(next);
    },
    [multiple, onSelectRecord, onChange],
  );
  const handleDialogSelectRecords = useCallback(
    (records: Record<string, unknown>[]) => {
      // In a list cell a single pick from Browse all is the whole edit, as a
      // pick from the in-cell list is (objectstack#35688): the dialog hands
      // the id to `onSelect` first, the row here, and the cell commits last,
      // after the declared targets filled. A multiple pick stays staged.
      const commitsCell = inCell && !multiple && records.length === 1;
      if (multiple || !onSelectRecord || records.length !== 1) {
        handlePickerSelectRecords(records);
        if (commitsCell) onCommit?.();
        return;
      }
      const row = records[0];
      if (referenceTo) pushRecentLookupId(referenceTo, recordValue(row, idField) as string | number | undefined, perms.userId);
      setPickedRecords(records);
      rememberPickedRecords(referenceTo, records, idField, refObjectSchema ?? undefined);
      onSelectRecord(
        recordToOption(row, declaredDisplayField, idField, effectiveDescriptionField, refObjectSchema, perms, referenceTo),
        { sourceFields: refObjectSchema?.fields ?? null, record: row },
      );
      if (commitsCell) onCommit?.();
    },
    [multiple, onSelectRecord, handlePickerSelectRecords, referenceTo, idField, declaredDisplayField, effectiveDescriptionField, refObjectSchema, perms, inCell, onCommit],
  );

  // ── Recently-used, quick-create, combined option list ────────────────────
  //
  // The recents rail lists CANDIDATES, so its re-fetch must answer the same
  // question the main popover query answers: "which records may this field
  // take right now?" (#5195). It used to answer a different one — it re-read
  // each remembered id with `dataSource.findOne(referenceTo, id)`, which
  // carries no filter at all, so a record the author's `lookupFilters`
  // exclude, or one belonging to the PREVIOUS value of a `dependsOn` parent,
  // stayed visible and selectable. Reported from a deployed project: pick a
  // product under project A, switch to project B, and the rail still offered
  // project A's product — the declared filter was enforced on every surface
  // except this one, leaving a server-side hook as the app's only defence.
  //
  // The fix is one filtered query, not a client-side prune: `popoverFilter`
  // (base `lookupFilters` + the `dependsOn` chain) is merged with the id
  // restriction through `mergeFilterNodes`, the repo's single filter sink, so
  // the SERVER decides admissibility exactly as it does for the main query.
  // Merging as a conjunction rather than spreading matters — a spread would
  // let the `$in` overwrite a declared filter that happens to key on the same
  // field, widening the accept set at the one place we are narrowing it.
  //
  // Two bypasses close with it: the per-id `findOption` cache could return a
  // record resolved under the old parent (the cache has no idea a filter
  // moved), and a gated cascade (`dependenciesMissing`) disabled the main
  // query while leaving this one running. Membership now comes only from the
  // filtered response; ids it does not return are dropped, whether they fail
  // the filters or no longer exist. It is also one request instead of up to
  // MAX_RECENT serial round-trips.
  //
  // The rail previews the same columns as the main list, so it asks for the
  // same `$expand` (objectui#10223). It keeps the rows it was served — the
  // preview reads them — and derives its options from them exactly as the main
  // list does, relations collapsed to ids.
  const [recentRows, setRecentRows] = useState<Record<string, unknown>[]>([]);
  // The expansion as a primitive, for the effect below: a memoised array's
  // identity is not a dependency to key a fetch on (AGENTS.md #10).
  const candidateExpandKey = candidateExpand.join(',');
  useEffect(() => {
    if (!isOpen || !hasDataSource || !dataSource || !referenceTo || searchQuery) return;
    if (dependenciesMissing) { setRecentRows([]); return; }
    if (recordReadsPending) return;
    const ids = getRecentLookupIds(referenceTo, perms.userId);
    if (!ids.length) { setRecentRows([]); return; }
    let cancelled = false;
    (async () => {
      try {
        const idRestriction = { [idField]: { $in: ids } };
        const res = await dataSource.find(referenceTo, {
          $filter: popoverFilter
            ? mergeFilterNodes(popoverFilter, idRestriction)
            : idRestriction,
          $top: ids.length,
          ...(candidateExpand.length > 0 ? { $expand: candidateExpand } : {}),
        } as QueryParams);
        const rows = (res as any)?.data ?? res ?? [];
        const byId = new Map<string, any>();
        if (Array.isArray(rows)) {
          for (const row of rows) {
            const plain = toPredicateRecord(row, refObjectSchema?.fields);
            const rid = plain?.[idField] ?? plain?.id ?? plain?._id;
            if (rid !== undefined && rid !== null) byId.set(String(rid), row);
          }
        }
        // Most-recent-first order is preserved; the response only decides
        // WHICH ids survive, never their order.
        const kept = ids.map((id) => byId.get(String(id))).filter(Boolean);
        if (!cancelled) setRecentRows(kept);
      } catch { if (!cancelled) setRecentRows([]); }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, hasDataSource, referenceTo, searchQuery, dependenciesMissing, recordReadsPending, popoverFilter, idField, candidateExpandKey, perms.userId]);
  const recentOptions = useMemo(
    () =>
      recentRows.map((r) =>
        recordToOption(
          toPredicateRecord(r, refObjectSchema?.fields),
          declaredDisplayField, idField, effectiveDescriptionField, refObjectSchema,
          perms, referenceTo,
        ),
      ),
    [recentRows, declaredDisplayField, idField, effectiveDescriptionField, refObjectSchema, perms, referenceTo],
  );

  /**
   * The rows previews render from (objectui#10223): each as the server returned
   * it, with any `$expand`-ed relation still expanded, so the lookup cell
   * renderer names it without a fetch. Keyed by the option's value (a
   * primitive, never an option object's identity). An option with no served
   * row — a static option, a just-created record — previews from itself. A
   * dropdown pick takes the row it keeps from here too
   * (`handleSelectCandidate`).
   */
  const previewRows = useMemo(() => {
    const byValue = new Map<string, Record<string, unknown>>();
    for (const raw of [...recentRows, ...popoverQuery.records]) {
      const plain = toPredicateRecord(raw, refObjectSchema?.fields);
      const v = plain?.[idField] ?? plain?.id ?? plain?._id ?? plain?.externalId;
      if (v !== undefined && v !== null && !byValue.has(String(v))) byValue.set(String(v), raw);
    }
    return byValue;
  }, [recentRows, popoverQuery.records, refObjectSchema, idField]);

  // Pick a dropdown option, keeping the row it was built from: its candidate
  // as served, with relations collapsed to ids, as `fetchedOptions` and
  // `recentOptions` collapse it (objectui#10559). A static option has no
  // served row, so it keeps none (see `handleSelect`).
  const handleSelectCandidate = useCallback(
    (option: LookupOption) => {
      const served = previewRows.get(String(option.value));
      handleSelect(option, served ? toPredicateRecord(served, refObjectSchema?.fields) : undefined);
    },
    [previewRows, refObjectSchema, handleSelect],
  );

  // Recently-used first (only before the user types), then live results — one
  // de-duped list that drives BOTH rendering and arrow-key navigation.
  //
  // objectstack#40008 — before the user types, the value the field holds is
  // pinned first (and checked): the values held when the list opened, frozen
  // for that open, so toggling a multi-select row moves no row until reopened.
  const [pinnedAtOpen, setPinnedAtOpen] = useState<string>('[]');
  const heldValuesKey = JSON.stringify(
    (multiple ? (Array.isArray(value) ? value : []) : value != null && value !== '' ? [value] : []).map((v: any) =>
      String(normalizeId(v)),
    ),
  );
  useEffect(() => {
    if (isOpen) setPinnedAtOpen(heldValuesKey);
    // Read when the list opens only: a pick made while it is open moves no row.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);
  const pinnedOptions = useMemo<LookupOption[]>(() => {
    if (searchQuery) return [];
    const ids: string[] = JSON.parse(pinnedAtOpen);
    if (ids.length === 0) return [];
    // A held value with no readable record is no candidate: the list never offers it.
    const pool = [...selectedOptions.filter((o) => !isHeldUnavailable(o)), ...recentOptions, ...filteredOptions] as LookupOption[];
    const out: LookupOption[] = [];
    for (const id of ids) {
      const hit = pool.find((o) => String(o.value) === id);
      if (hit && !out.some((o) => String(o.value) === id)) out.push(hit);
    }
    return out;
    // `selectedOptions` is rebuilt every render; its payload is keyed by the value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, pinnedAtOpen, heldValuesKey, recentOptions, filteredOptions]);
  const pinnedIds = useMemo(() => new Set(pinnedOptions.map((o) => String(o.value))), [pinnedOptions]);
  const pinnedCount = pinnedOptions.length;
  const unpinnedRecent = useMemo(
    () => recentOptions.filter((o) => !pinnedIds.has(String(o.value))),
    [recentOptions, pinnedIds],
  );
  const recentCount = (!searchQuery && hasDataSource) ? unpinnedRecent.length : 0;
  const visibleOptions = useMemo(() => {
    const rest = filteredOptions.filter((o) => !pinnedIds.has(String(o.value)));
    if (searchQuery || !hasDataSource || unpinnedRecent.length === 0) return [...pinnedOptions, ...rest];
    const recentIds = new Set(unpinnedRecent.map((o) => o.value));
    return [...pinnedOptions, ...unpinnedRecent, ...rest.filter((o) => !recentIds.has(o.value))];
  }, [searchQuery, hasDataSource, unpinnedRecent, filteredOptions, pinnedOptions, pinnedIds]);

  /**
   * The row Enter takes after a search (objectui#13162).
   *
   * No row used to be active until an arrow key moved to one, and the active
   * row was dropped whenever the list changed. So typing a term and pressing
   * Enter took nothing, and an arrow key pressed before the debounced answer
   * landed was undone by it: after a search, Enter set no value.
   *
   * Now, once the rows on screen answer the typed term, the first one is
   * active (`aria-activedescendant` names it), and Enter takes the match the
   * user can see. Until then the rows answer an EARLIER term — the query for
   * this one is debounced or in flight, which `answeredSearch` tells apart —
   * and no row is made active, so Enter cannot take a row the term did not ask
   * for. An authored option list filters here, at once, so its rows always
   * answer the term. Without a term nothing is made active, as before.
   *
   * Keyed on primitives (AGENTS.md #10): the values the list shows, and the
   * index itself. A row the user moved to with the arrow keys stays active
   * until either changes.
   */
  const searchAnswered = !hasDataSource || popoverQuery.answeredSearch === searchQuery;
  const defaultActiveIndex = searchQuery && searchAnswered && visibleOptions.length > 0 ? 0 : -1;
  const visibleValuesKey = JSON.stringify(visibleOptions.map((o) => o.value));
  useEffect(() => {
    setActiveIndex(defaultActiveIndex);
  }, [visibleValuesKey, defaultActiveIndex]);

  // objectstack#46778 — a scanner sends its Enter a few milliseconds after the
  // last letter, ahead of the answer. The answer to that very text takes the one
  // record that fits it; in every other case the list stays open for the user.
  // It is dropped where a choice by hand has become impossible: the field takes
  // no value any more, or its search was switched off and cleared. It waits for
  // the target's definition, which names the codes.
  useEffect(() => {
    if (!earlyEnter.current) return;
    if (readonly || props.disabled || !searchQuery) {
      earlyEnter.current = false;
      return;
    }
    if (!searchAnswered || !refSchemaSettled) return;
    earlyEnter.current = false;
    const fit = soleFit(
      searchQuery,
      visibleOptions,
      (o) => previewRows.get(String(o.value)),
      refObjectSchema?.fields,
      totalCount <= popoverQuery.records.length && popoverQuery.records.length < LOOKUP_PAGE_SIZE,
    );
    if (!fit) return;
    if (multiple) {
      // The list stays open, and Enter on a held record takes it out. So no row
      // is left active for a second Enter pressed out of habit, and a record
      // the field already holds is not chosen again.
      setActiveIndex(-1);
      if (Array.isArray(value) && value.map(normalizeId).includes(fit.value)) return;
    }
    handleSelectCandidate(fit);
  }, [readonly, props.disabled, refSchemaSettled, searchAnswered, searchQuery, visibleOptions, previewRows, refObjectSchema, totalCount, popoverQuery.records, multiple, value, normalizeId, handleSelectCandidate]);

  const [creating, setCreating] = useState(false);
  // Open the referenced object's create form through the ActionProvider's modal
  // handler (when a form host wired one). Safe outside a provider — useAction
  // returns a local runner and useHasActionProvider is false.
  const { execute } = useAction();
  const hasActionProvider = useHasActionProvider();
  // objectui#12082 (objectui#12081 item 6) — the built-in quick-create writes a
  // record of the TARGET object, so it reads that object's `lookupCreateNew`
  // row of the affordance-to-grant map: its managed-object policy, the
  // server's effective API operation set for it, and the caller's create grant
  // on it. `allowCreate` above says the field OFFERS quick-create; it was never
  // a grant, and nothing here used to ask for one, so a requester who cannot
  // create contract types was offered "Create new" for one. The schema is the
  // target's once fetched (`null` until then reads as the default bucket); with
  // no permission provider the grant reads open. A host-supplied
  // `onCreateNew` is the host's own affordance and is not gated here.
  const createGranted = resolveAffordance('lookupCreateNew', {
    objectSchema: refObjectSchema,
    objectName: referenceTo,
    perms,
  }).allowed;
  const canCreate = !!onCreateNew || (allowCreate && createGranted && (hasActionProvider || hasDataSource));
  // objectstack#36865 — a record made through quick-create is selected only
  // when this picker could have offered it. The create form takes whatever the
  // user enters, so the new record can fail the field's `lookupFilters` (a
  // `draft` where the field asks for `approved`); selected anyway, it sat in
  // the field until the server refused the save or the action. So the new id
  // is re-read through the picker's own filter — `popoverFilter` merged with
  // the id through `mergeFilterNodes`, the recents rail's query — and the
  // SERVER decides, exactly as it does for every listed candidate. Absent
  // from the answer: not selected, and the picker reopens saying why. A
  // picker with no filter, or no data source to ask, selects as before.
  // A failed re-read is reported as unchecked, never read as a pass.
  const admitCreated = useCallback(
    async (created: Record<string, unknown>): Promise<boolean> => {
      if (!popoverFilter || !hasDataSource || !dataSource || !referenceTo) return true;
      const rid = recordValue(created, idField);
      if (rid === undefined || rid === null) return true;
      let admitted = false;
      try {
        const res = await dataSource.find(referenceTo, {
          $filter: mergeFilterNodes(popoverFilter, { [idField]: rid }),
          $top: 1,
        } as QueryParams);
        const rows = (res as any)?.data ?? res ?? [];
        admitted = Array.isArray(rows) && rows.length > 0;
        if (!admitted) setCreateError(t('lookup.createdOutsideFilters'));
      } catch {
        // Fail closed, and say the record EXISTS: a bare transport error read
        // as "the create failed" invites a second, duplicate create.
        setCreateError(t('lookup.createdUnchecked'));
      }
      if (!admitted) setIsOpen(true);
      return admitted;
    },
    [popoverFilter, hasDataSource, dataSource, referenceTo, idField, t],
  );
  const handleCreateNew = useCallback(
    async (q: string) => {
      const label = (q || '').trim();
      if (onCreateNew) { onCreateNew(label); setIsOpen(false); return; }
      if (!allowCreate || !createGranted || !referenceTo) return;
      setCreateError(null);
      const createSeed: Record<string, unknown> | undefined = createSeedKey ? JSON.parse(createSeedKey) : undefined;

      // Preferred path — open the referenced object's FULL create form so the
      // user fills every required field themselves, then select the record they
      // created. This is the standard "create related record" behaviour: it
      // works for ANY object (not only ones whose sole required field is the
      // title) and turns an empty required picker from a dead end into a way to
      // author the first related record.
      if (hasActionProvider) {
        setIsOpen(false); // close the picker popover first
        // Defer opening the create dialog until the popover has fully closed and
        // returned focus to the field trigger. Two nested-modal bugs come from
        // opening it in the same tick as the triggering click:
        //  1) the just-mounted Dialog treats this click's release (and the
        //     popover's own dismiss) as an outside-interaction and flashes shut
        //     on the FIRST click (works on the second);
        //  2) with the popover already gone, the "+ create" button that Radix
        //     would return focus to is unmounted, so when the nested modal later
        //     closes focus leaks to <body> and dismisses the PARENT form's dialog
        //     too ("Cancel closes both").
        // A macrotask runs after Radix's focus-return layout effects, so focus is
        // safely back on the still-mounted field trigger before the Dialog opens.
        await new Promise((r) => setTimeout(r, 0));
        // The new record is seeded with the values this picker filters by
        // (`createSeedKey`: its `{ $record }` equalities, objectstack#41086,
        // and its `dependsOn` values, objectstack#35050), so the record the
        // user makes is one the scoped picker lists. The text the person
        // searched for, which the entry names (`Create new "ACME"`), opens as
        // the record's name where the name is a text they may type and the
        // form shows it: a name off the form (`hidden`, `showOnCreate: false`)
        // or shown on a condition (`visibleWhen`) would be saved unseen
        // (objectstack#46632). A value the picker filters by wins over it.
        const titledByTemplate = !!refObjectSchema?.titleFormat && !declaredNameField(refObjectSchema);
        const nameField = declaredDisplayField ?? (titledByTemplate ? undefined : resolveNameField(refObjectSchema));
        const nameDef = nameField ? refObjectSchema?.fields?.[nameField] : undefined;
        const nameIsTyped = TYPED_NAME_TYPES.has(nameDef?.type) && !nameDef.readonly && !nameDef.uiReadonly
          && !nameDef.hidden && nameDef.showOnCreate !== false && !nameDef.visibleWhen;
        const namedSeed = nameField && label && nameIsTyped
          ? { [nameField]: label }
          : undefined;
        const result: any = await execute({
          type: 'modal',
          modal: {
            objectName: referenceTo,
            mode: 'create',
            ...(createSeed || namedSeed ? { initialValues: { ...namedSeed, ...createSeed } } : {}),
          },
        } as any);
        if (result?.success && result.data) {
          if (!(await admitCreated(result.data))) return;
          const opt = recordToOption(result.data, declaredDisplayField, idField, effectiveDescriptionField, refObjectSchema, perms, referenceTo);
          handleSelect(opt, result.data);
          return;
        }
        // `success` + an echoed `modal` schema means no modal handler was wired
        // in this tree → fall through to the legacy inline create. Anything else
        // (cancel / no data) means the user backed out → stop.
        if (!(result?.success && result.modal)) return;
      }

      // Fallback (no modal handler in scope): the legacy one-field inline create
      // from the typed text. Best-effort; surfaces any validation error inline.
      if (!dataSource || !label) return;
      setCreating(true);
      try {
        const created = await (dataSource as any).create(referenceTo, { ...(createSeed ?? {}), [displayField]: label });
        if (!(await admitCreated(created))) return;
        const opt = recordToOption(created, declaredDisplayField, idField, effectiveDescriptionField, refObjectSchema, perms, referenceTo);
        handleSelect(opt, created);
      } catch (err) {
        setCreateError(err instanceof Error ? err.message : String(err));
      } finally {
        setCreating(false);
      }
    },
    [onCreateNew, allowCreate, createGranted, referenceTo, hasActionProvider, execute, dataSource, displayField, declaredDisplayField, idField, effectiveDescriptionField, refObjectSchema, handleSelect, perms, createSeedKey, admitCreated],
  );

  /**
   * The read text after a candidate's name (objectstack#40008, ruling A): the
   * first one or two of the row's fields (`previewColumns`) the record holds a
   * value for, as plain read text joined by "·" — never a badge, a checkbox
   * or a link inside a row the user clicks to pick.
   *
   *  - a `boolean` shows its field label, and only when true
   *    (`lookupRowFieldHeld`): `sys_user`'s `email_verified` reads
   *    "Email verified" on a verified person and nothing otherwise;
   *  - a value whose cell draws an option badge (`select`, `status`, `radio`,
   *    `multiselect`, … asked of the renderer map itself, so no second list of
   *    those types can drift from it) shows its option labels as text;
   *  - every other value is the picker's own column renderer under its text
   *    face (`renderLookupColumnValue`): money and dates formatted, a
   *    referenced record by its name, an address as text.
   *
   * A value shows whole or not at all: `fitOptionRow` hides the last one shown
   * for as long as the name is cut short, so the name is what the row keeps.
   * Read only from fields the user may read (`readablePreviewColumns`,
   * objectui#10373).
   */
  const previewOf = useCallback(
    (option: LookupOption): React.ReactNode => {
      // The option with its relations as the server served them — every other
      // key reads exactly as it did before `$expand` (objectui#10223).
      const served = previewRows.get(String(option.value));
      const row = { ...option, ...(served ?? optionRecord(option)) };
      const byField = new Map(readablePreviewColumns.map((c) => [c.field, c]));
      const shown = pickLookupPreviewFields(
        row as Record<string, unknown>,
        readablePreviewColumns.map((c) => c.field),
        (f) => previewDescriptors[f] ?? byField.get(f),
      );
      if (shown.length === 0) return null;
      const cellRenderer = getCellRendererResolver();
      const badgeRenderer = cellRenderer?.('select');
      return shown.map((field) => {
        const col = byField.get(field) ?? { field };
        const descriptor = previewDescriptors[field];
        const type: string | undefined = descriptor?.type ?? col.type;
        const raw = (row as any)[field];
        let value: React.ReactNode;
        if (type === 'boolean' || typeof raw === 'boolean') {
          value = referenceTo
            ? fieldLabel(referenceTo, field, col.label || descriptor?.label || fieldToLabel(field))
            : col.label || descriptor?.label || fieldToLabel(field);
        } else if (badgeRenderer && type && cellRenderer?.(type) === badgeRenderer) {
          const options: Array<{ value: unknown; label?: string }> = Array.isArray(descriptor?.options) ? descriptor.options : [];
          value = (Array.isArray(raw) ? raw : [raw])
            .map((v) => {
              const hit = options.find((o) => String(o?.value) === String(v));
              return hit?.label ?? String(v);
            })
            .join(', ');
        } else {
          value = renderLookupColumnValue(row, col, {
            descriptors: previewDescriptors,
            cellRenderer,
            displayLocale,
          });
        }
        return (
          <span key={field} className="flex shrink-0 items-center gap-1 whitespace-nowrap" data-lookup-preview-segment={field}>
            <span aria-hidden="true" className="opacity-60">·</span>
            <span data-lookup-preview={field}>{value}</span>
          </span>
        );
      });
    },
    [previewRows, readablePreviewColumns, previewDescriptors, displayLocale, fieldLabel, referenceTo],
  );

  /**
   * A candidate's picture (objectstack#40008, ruling A): the referenced
   * object's declared `imageField`, else the lookup's own avatar field when it
   * declares one (a `user` field does, by default), read only when the user
   * may read it; with neither, the object's icon tile. Decorative: the name
   * follows.
   */
  const declaredAvatarField: string | undefined =
    typeof refObjectSchema?.imageField === 'string' && refObjectSchema.imageField
      ? refObjectSchema.imageField
      : fieldMeta?.avatar_field ?? fieldMeta?.avatarField;
  const pictureOf = (option: LookupOption): React.ReactNode => {
    if (declaredAvatarField) {
      const readable = !perms.isLoaded || !referenceTo || perms.checkField(referenceTo, declaredAvatarField, 'read');
      const served = previewRows.get(String(option.value));
      const raw = readable ? (served ?? option)[declaredAvatarField] : undefined;
      const url = raw != null && raw !== '' ? readFileValue(raw, '').url : undefined;
      return (
        <Avatar className="size-5 shrink-0" data-lookup-option-picture="avatar">
          {url && <AvatarImage src={url} alt="" />}
          <AvatarFallback className="text-[9px]">{getPersonInitials(String(option.label ?? ''))}</AvatarFallback>
        </Avatar>
      );
    }
    if (!refObjectSchema) return null;
    return (
      <span className="shrink-0" data-lookup-option-picture="icon">
        <ObjectIconTile
          icon={typeof refObjectSchema.icon === 'string' ? refObjectSchema.icon : undefined}
          color={typeof refObjectSchema.color === 'string' ? refObjectSchema.color : undefined}
          size="sm"
        />
      </span>
    );
  };

  // Keyboard handler for the search input — arrow keys + Enter
  const handleSearchKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      // The input method owns a key pressed while it composes: Enter picks a
      // candidate there, and the arrows move between candidates, not rows.
      if (isImeKey(e)) return;
      earlyEnter.current = false;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex(prev =>
          prev < visibleOptions.length - 1 ? prev + 1 : prev,
        );
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex(prev => (prev > 0 ? prev - 1 : 0));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (activeIndex >= 0 && activeIndex < visibleOptions.length) {
          // In a list cell the grid's editor would otherwise commit again
          // with the value it held before this pick (objectstack#35688).
          if (inCell) e.stopPropagation();
          handleSelectCandidate(visibleOptions[activeIndex]);
        } else if (searchQuery.trim() && !searchAnswered) {
          // Kept for the answer. A list cell would otherwise commit its old
          // value and close on this key.
          if (inCell) e.stopPropagation();
          earlyEnter.current = true;
        }
      }
    },
    [visibleOptions, activeIndex, handleSelectCandidate, inCell, searchQuery, searchAnswered],
  );

  // Scroll active item into view
  useEffect(() => {
    if (activeIndex >= 0 && listRef.current) {
      const el = listRef.current.querySelector(`[data-lookup-index="${activeIndex}"]`);
      el?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  // The fades follow the list after every commit (options arrive, rows
  // re-fit), and on a resize, which no commit announces: the list's box
  // follows the room the popover is given, not React state.
  React.useLayoutEffect(() => {
    readListMore();
  });
  const attachList = useCallback(
    (list: HTMLDivElement | null) => {
      listRef.current = list;
      if (!list || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => readListMore());
      observer.observe(list);
      return () => {
        observer.disconnect();
        if (listRef.current === list) listRef.current = null;
      };
    },
    [readListMore],
  );

  if (readonly) {
    if (!selectedOptions.length) {
      if (hydrating) {
        return (
          <span
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground"
            data-testid="lookup-hydrating"
          >
            <Loader2 className="size-3.5 animate-spin" />
            {multiple ? t('table.selected', { count: rawSelectedCount }) : t('lookup.loading')}
          </span>
        );
      }
      return <EmptyValue />;
    }

    if (multiple) {
      return (
        <div className="flex flex-wrap gap-1">
          {selectedOptions.map((opt, idx) => (
            <Badge key={idx} variant="outline" className={isHeldUnavailable(opt) ? 'gap-1 text-muted-foreground' : undefined}>
              {isHeldUnavailable(opt) && <HeldUnavailableIcon option={opt} />}
              {opt?.label || opt?.[displayField]}
            </Badge>
          ))}
        </div>
      );
    }

    if (isHeldUnavailable(selectedOptions[0])) {
      return (
        <span className="inline-flex min-w-0 max-w-full items-center gap-1 text-sm text-muted-foreground">
          <HeldUnavailableIcon option={selectedOptions[0]} />
          <span className="truncate">{selectedOptions[0]?.label}</span>
        </span>
      );
    }

    return (
      <span className="text-sm">
        {selectedOptions[0]?.label || selectedOptions[0]?.[displayField]}
      </span>
    );
  }

  // A single-select field draws its value INSIDE the trigger, in every mode
  // (objectui#13162). Compact mode (e.g. a line-item grid cell) always did:
  // a borderless trigger on one line, no chip stacked above it. The full-size
  // field drew the value as a chip ABOVE a trigger that went on reading
  // "Select…", so a field holding a value read as one still asking for it.
  // A multi-select field keeps its chips and its "N selected" trigger.
  const compact = !!props.compact;
  const singleSelectedLabel = selectedOptions[0]?.label || selectedOptions[0]?.[displayField];
  const showsSingleValue = !multiple && selectedOptions.length > 0;
  const showsUnavailable = showsSingleValue && isHeldUnavailable(selectedOptions[0]);

  /**
   * A search-first chip's avatar, read only from a field the user may read on
   * `referenceTo` (objectui#10433). The option carries the row as served (see
   * `recordToOption`), so the chip used to draw a denied avatar on a backend
   * that does not strip it. Both keys the chip reads come from the option as
   * the user may read it (`withoutDeniedFields`, objectui#10594), so each is
   * judged by its own name: the configured avatar field, and `image`, the
   * fallback, which is a field of the same row. Before a policy loads nothing
   * is withheld, as at every other gate in this file. A single-select
   * search-first field draws the same avatar in its trigger (objectui#13162).
   */
  const chipAvatarUrl = (opt: LookupOption | undefined): string | undefined => {
    const shown = withoutDeniedFields(opt, perms, referenceTo, [idField]);
    const url = shown?.[avatarField] || shown?.image;
    return url ? String(url) : undefined;
  };
  const singleAvatarUrl = pickerVariant === 'search' && showsSingleValue ? chipAvatarUrl(selectedOptions[0]) : undefined;

  // Shared field trigger — the anchor for either the inline PeoplePicker
  // (search fields) or the classic quick-select popover. No onClick: the Radix
  // trigger it is slotted into (PopoverTrigger / SheetTrigger) owns open/close.
  //
  // DOM pass-through onto this button — the widget's real focusable control —
  // per objectui#3318. `name` is withheld: no native control here takes part
  // in form submission, and a stray `name` on a button invites exactly the
  // accidental-submitter semantics #3306 kept it off the SelectTrigger for.
  const { name: _domName, ...triggerDomProps } = toDomProps(props);
  // Edited in place there is no trigger: the list's search box is the control.
  const cellSearchProps = inCell && !props.disabled ? inCellSearchProps(triggerDomProps, fieldError) : undefined;
  const triggerButton = (
    <Button
      {...triggerDomProps}
      variant="outline"
      className={cn(
        // max-w-full: in a BLOCK parent (detail-section inline edit) the
        // inline-flex button is content-sized — a long selected label pushed
        // it past the card edge; bounding it lets the inner `truncate` span
        // clip instead (objectui#3466). flex-1/min-w-0 keep handling the
        // flex-parent (form row) case.
        'min-w-0 max-w-full flex-1 justify-start text-start font-normal',
        PHONE_TOUCH_HEIGHT,
        compact && 'h-8 rounded-none border-0 bg-transparent px-2 shadow-none focus-visible:ring-1 focus-visible:ring-ring/60',
      )}
      type="button"
      disabled={dependenciesMissing || props.disabled}
      data-testid={dependenciesMissing ? 'lookup-trigger-gated' : ((props.name || lookupField?.name) ? `lookup-trigger-${props.name || lookupField.name}` : 'lookup-trigger')}
      title={dependenciesMissing
        ? t('lookup.selectFirst', { fields: dependsOnFieldsText })
        : undefined}
      // AFTER the spread so this widget's own computation wins (#3222):
      // `fieldError` is the published validation slot — NOT the popover's
      // fetch error, which is a widget-internal state named `error` below.
      aria-invalid={!!fieldError}
    >
      {hydrating ? (
        <Loader2
          className={cn('size-4 shrink-0 animate-spin text-muted-foreground', compact ? 'me-1.5' : 'me-2')}
          data-testid="lookup-hydrating"
        />
      ) : showsUnavailable && !dependenciesMissing ? (
        <HeldUnavailableIcon
          option={selectedOptions[0]}
          className={cn('size-4 text-muted-foreground', compact ? 'me-1.5' : 'me-2')}
        />
      ) : pickerVariant === 'search' && showsSingleValue && !dependenciesMissing ? (
        // The avatar the single-select chip used to draw (objectui#10433's
        // read gate, via `chipAvatarUrl`). Decorative: the name follows.
        <Avatar className={cn('size-5 shrink-0', compact ? 'me-1.5' : 'me-2')}>
          {singleAvatarUrl && <AvatarImage src={singleAvatarUrl} alt="" />}
          <AvatarFallback className="text-[9px]">
            {getPersonInitials(String(singleSelectedLabel || ''))}
          </AvatarFallback>
        </Avatar>
      ) : (
        <Search className={cn('size-4 shrink-0 text-muted-foreground', compact ? 'me-1.5' : 'me-2')} />
      )}
      <span
        className={cn('truncate', selectedOptions.length === 0 && !hydrating && 'text-muted-foreground')}
        // A long name is cut by `truncate`; the whole of it stays on hover.
        title={!dependenciesMissing && !hydrating && showsSingleValue ? String(singleSelectedLabel ?? '') : undefined}
      >
        {dependenciesMissing
          ? t('lookup.selectFirst', { fields: dependsOnFieldsText })
          : hydrating
            // The value EXISTS but its labels are still loading — say so
            // instead of the empty placeholder (#3108).
            ? multiple
              ? t('table.selected', { count: rawSelectedCount })
              : t('lookup.loading')
            : selectedOptions.length === 0
              ? lookupField?.placeholder || t('common.select')
              : multiple
                ? t('table.selected', { count: selectedOptions.length })
                : singleSelectedLabel}
      </span>
    </Button>
  );

  /**
   * Whether the selected-value chips offer their remove control.
   *
   * `readonly` already returned a display-only rendering far above, so the case
   * this answers is the DISABLED one — and it is not a rare one: a field the
   * object declares `readonly` arrives here as `disabled` (the form's section
   * builder folds `field.readonly` into `disabled`), and so does a field the
   * caller's field-level security marks `editable: false`. Both disabled the
   * picker trigger and the browse button while leaving the chip's ✕ live, so
   * the one control that could still CHANGE the value was the one control the
   * gate had missed — a reporter could clear a master-detail parent the server
   * would then refuse to unset (`80c54122e`). ⭐ A refusal the UI invites is
   * worse than a refusal it prevents: the chips stay, the affordance goes.
   */
  const chipsRemovable = !props.disabled;

  /**
   * The single-select field's clear control (objectui#13162). The value moved
   * from a chip into the trigger, and the chip's ✕ moves beside it: the same
   * accessible name, the same `handleRemove`, gated by `chipsRemovable` like
   * the chip's (objectui#10120). Compact mode never had one, and still has none.
   */
  const singleClear = showsSingleValue && !compact && chipsRemovable ? (
    <Button
      variant="ghost"
      size="icon"
      className={cn('shrink-0 text-muted-foreground hover:text-destructive', PHONE_TOUCH_SQUARE)}
      type="button"
      onClick={() => handleRemove(selectedOptions[0]?.value)}
      aria-label={t('lookup.remove', { label: singleSelectedLabel })}
      data-testid="lookup-clear"
    >
      <X className="size-4" />
    </Button>
  ) : null;

  /**
   * The scan button (inside the mobile shell only, `useFieldScanOffered`).
   * Gated like the trigger and the browse button: a disabled field or one
   * whose `dependsOn` is unmet offers no scan, and a classic lookup whose
   * target has no search (`searchOffered`) has nothing to search with.
   */
  const searchVariant = pickerVariant === 'search' && hasDataSource && !!dataSource && !!referenceTo;
  const lookupScan =
    scanOffered && !compact && !props.disabled && !dependenciesMissing && (searchVariant || searchOffered) ? (
      <ScanFieldButton onScan={handleScanned} />
    ) : null;

  // The candidate panel: the popover's body, the phone drawer's body, or the
  // list cell's editor itself.
  //
  // In the popover and the drawer the search row is pinned at the top, the
  // options scroll in the middle, and "show all results" and quick-create sit
  // in a footer pinned under the list (objectstack#36825). Inside the room Radix reports the list
  // is what gives way, so they stay whole and clickable whatever its length,
  // on either side the popover opens to. The footer reads the same `canCreate`
  // as the empty state's create button, and is not drawn when it would hold
  // nothing. The list cell's editor keeps both at the end of its list, above
  // its own pinned rows.
  const panelFace: 'popover' | 'drawer' | 'cell' = inCell && !props.disabled ? 'cell' : isMobile ? 'drawer' : 'popover';
  const offersShowAll = hasDataSource && totalCount > filteredOptions.length;
  const showAllButton = offersShowAll ? (
    <button
      type="button"
      className={cn('w-full shrink-0 whitespace-nowrap text-center px-3 py-2 rounded-md text-sm font-medium text-primary hover:bg-accent flex items-center justify-center gap-1.5', PHONE_TOUCH_HEIGHT)}
      onClick={() => {
        setIsOpen(false);
        setIsPickerOpen(true);
      }}
      data-testid="show-all-results"
    >
      <TableProperties className="size-3.5" />
      {t('lookup.showAllResults', { count: totalCount })}
    </button>
  ) : null;
  const createButton = canCreate ? (
    <button
      type="button"
      className={cn('w-full min-w-0 flex-1 text-start px-3 py-2 rounded-md text-sm hover:bg-accent flex items-center gap-1.5 text-muted-foreground', PHONE_TOUCH_HEIGHT)}
      disabled={creating}
      onClick={() => handleCreateNew(searchQuery)}
      data-testid="lookup-create-new"
    >
      {creating ? <Loader2 className="size-3.5 shrink-0 animate-spin" /> : <Plus className="size-3.5 shrink-0" />}
      <span className="truncate">{searchQuery ? t('lookup.createNamed', { name: searchQuery }) : t('lookup.createNew')}</span>
    </button>
  ) : null;
  const listShowsOptions = !error && !(loading && filteredOptions.length === 0) && visibleOptions.length > 0;
  // objectstack#40008 — the popover's and the drawer's pinned footer: Create,
  // Browse all and Clear, whatever the list's length. Browse all opens the
  // full record picker, as the button beside the trigger does (classic
  // lookups only); with more records than the list shows it names their count.
  // Clear empties the field, as the trigger's own clear control does.
  const footerBrowse = showAllButton ?? (hasDataSource && pickerVariant !== 'search' && !dependenciesMissing ? (
    <button
      type="button"
      className={cn('w-full shrink-0 whitespace-nowrap text-center px-3 py-2 rounded-md text-sm font-medium text-primary hover:bg-accent flex items-center justify-center gap-1.5', PHONE_TOUCH_HEIGHT)}
      onClick={() => {
        setIsOpen(false);
        setIsPickerOpen(true);
      }}
      data-testid="lookup-footer-browse-all"
    >
      <TableProperties className="size-3.5" />
      {t('lookup.browseAll')}
    </button>
  ) : null);
  const holdsAnyValue = multiple ? Array.isArray(value) && value.length > 0 : value != null && value !== '';
  const footerClear = holdsAnyValue && !props.disabled && !readonly ? (
    <button
      type="button"
      className={cn('w-full shrink-0 whitespace-nowrap px-3 py-2 rounded-md text-sm text-muted-foreground hover:bg-accent hover:text-destructive flex items-center justify-center gap-1.5', PHONE_TOUCH_HEIGHT)}
      onClick={() => {
        onChange(multiple ? [] : null);
        setIsOpen(false);
      }}
      data-testid="lookup-footer-clear"
    >
      <X className="size-3.5" />
      {t('lookup.clear')}
    </button>
  ) : null;
  // One row under the list: quick-create on the left (its typed name cut
  // short when long), then Browse all and Clear on the right.
  const pinnedFooter = panelFace !== 'cell' && listShowsOptions && (footerBrowse || createButton || footerClear) ? (
    <div
      className={cn(
        'flex shrink-0 items-center gap-1 border-t p-1 [&>button]:w-auto',
        panelFace === 'drawer' && 'pb-[max(0.25rem,env(safe-area-inset-bottom))]',
      )}
      data-testid="lookup-panel-footer"
    >
      {createButton ?? <span className="flex-1" aria-hidden="true" />}
      {footerBrowse}
      {footerClear}
    </div>
  ) : null;
  const fadeFrom = panelFace === 'drawer' ? 'from-background' : 'from-popover';
  const lookupPanelBody = (
    <>
          {/* Search input — not offered on a target whose search resolves to
              no field (objectui#12966, see `searchOffered`); the options below
              are buttons, so the list stays reachable without it. */}
          {searchOffered && (
            <div className="shrink-0 p-2">
              <div className="relative">
                <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                <Input
                  {...cellSearchProps}
                  placeholder={t('table.search')}
                  value={searchQuery}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  onBlur={() => { earlyEnter.current = false; }}
                  className={cn('w-full ps-9 h-8 text-sm', PHONE_TOUCH_HEIGHT)}
                  role="combobox"
                  aria-autocomplete="list"
                  aria-controls={listboxId}
                  aria-expanded={isOpen}
                  aria-activedescendant={activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined}
                />
                {loading && (
                  <Loader2
                    className="absolute end-3 top-1/2 -translate-y-1/2 size-4 animate-spin text-muted-foreground"
                    data-testid="lookup-loading"
                  />
                )}
              </div>
            </div>
          )}

          {/* Create notice — above the list, never in place of it. */}
          {createError && (
            <div className="flex shrink-0 items-start gap-2 px-3 pb-2 text-sm text-destructive" role="alert" data-testid="lookup-create-error">
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <p>{createError}</p>
            </div>
          )}

          {/* Error state */}
          {error && (
            <div className="flex shrink-0 flex-col items-center gap-2 py-4 px-2" role="alert">
              <AlertCircle className="size-5 text-destructive" />
              <p className="text-sm text-destructive">{error}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => popoverQuery.refetch()}
                type="button"
              >
                {t('lookup.retry')}
              </Button>
            </div>
          )}

          {/* Loading state (initial load only, not search refinement) */}
          {loading && filteredOptions.length === 0 && !error && (
            <div className="flex shrink-0 flex-col items-center gap-2 py-6" role="status" aria-live="polite">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
              <p className="text-sm text-muted-foreground">{t('lookup.loading')}</p>
            </div>
          )}

          {/* Options list */}
          {!error && !(loading && filteredOptions.length === 0) && (
            <div className={cn('relative flex min-h-0 flex-col', panelFace === 'drawer' && 'flex-1')}>
            <div
              ref={attachList}
              // The drawer's list takes the height left between the search row
              // and the footer, and scrolls natively there; the popover's keeps
              // its cap and shrinks into the room Radix reports.
              className={cn(
                'min-h-0 scroll-py-6 overflow-y-auto px-1 pb-1',
                panelFace === 'drawer' ? 'flex-1 overscroll-contain' : 'max-h-64',
              )}
              role="listbox"
              id={listboxId}
              onScroll={readListMore}
            >
              {visibleOptions.length === 0 ? (
                <div className="py-4 text-center">
                  <p className="text-sm text-muted-foreground">
                    {t('lookup.noOptions')}
                  </p>
                  {/* Quick-create entry */}
                  {canCreate && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className={cn('mt-2 gap-1', PHONE_TOUCH_HEIGHT)}
                      type="button"
                      disabled={creating}
                      onClick={() => handleCreateNew(searchQuery)}
                    >
                      {creating ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                      {searchQuery ? t('lookup.createNamed', { name: searchQuery }) : t('lookup.createNew')}
                    </Button>
                  )}
                </div>
              ) : (
                <>
                  {visibleOptions.map((option, idx) => {
                    const isSelected = multiple
                      ? (Array.isArray(value) ? value : []).map(normalizeId).includes(option.value)
                      : normalizeId(value) === option.value;
                    const isActive = idx === activeIndex;
                    const showRecentHeader = recentCount > 0 && idx === pinnedCount;
                    const showResultsHeader = recentCount > 0 && idx === pinnedCount + recentCount;
                    // The pinned current value stands apart from the rows after it.
                    const afterPinned = pinnedCount > 0 && idx === pinnedCount;
                    const preview = previewOf(option);

                    return (
                      <React.Fragment key={option.value}>
                        {afterPinned && !showRecentHeader && !showResultsHeader && (
                          <div role="presentation" aria-hidden="true" className="my-1 border-t" data-testid="lookup-pinned-separator" />
                        )}
                        {showRecentHeader && (
                          <div className={cn('px-3 pt-2 pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground', afterPinned && 'mt-1 border-t')}>
                            {t('lookup.recentlyUsed')}
                          </div>
                        )}
                        {showResultsHeader && (
                          <div className="mt-1 border-t px-3 pt-2 pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                            {t('lookup.allResults')}
                          </div>
                        )}
                        <button
                          id={`${listboxId}-opt-${idx}`}
                          data-lookup-index={idx}
                          data-lookup-pinned={idx < pinnedCount ? '' : undefined}
                          role="option"
                          aria-selected={isSelected}
                          // The full label stays reachable on hover now that the
                          // extra columns are rendered into the row itself
                          // instead of concatenated raw into this attribute
                          // (objectui#5492).
                          title={String(option.label ?? '')}
                          onClick={() => handleSelectCandidate(option)}
                          // One line per candidate, at the in-place option
                          // list's row measures (objectstack#40007): picture,
                          // name · one or two read values, the check on the right.
                          className={cn(
                            'flex h-8 w-full items-center gap-2 rounded-sm px-2 text-start text-sm hover:bg-accent',
                            PHONE_TOUCH_HEIGHT,
                            isActive && 'bg-accent text-accent-foreground',
                          )}
                          type="button"
                        >
                          {pictureOf(option)}
                          <OptionRowLine name={option.label}>{preview}</OptionRowLine>
                          {/* Kept in the row's width when unselected (invisible),
                              so every row's text ends at the same edge. */}
                          <Check
                            data-testid="lookup-option-check"
                            className={cn('ms-auto size-4 shrink-0 text-muted-foreground', !isSelected && 'invisible')}
                            aria-hidden="true"
                          />
                        </button>
                      </React.Fragment>
                    );
                  })}
                  {/* Show total count when fetched from DataSource */}
                  {offersShowAll && (
                    <p className="text-xs text-muted-foreground text-center py-2">
                      {t('lookup.showingResults', { shown: filteredOptions.length, total: totalCount })}
                    </p>
                  )}
                  {/* The list cell's editor keeps "show all" (opens the full
                      Record Picker, Level 2) and quick-create at the end of its
                      list; the popover and the drawer pin them below it. */}
                  {panelFace === 'cell' && showAllButton}
                  {panelFace === 'cell' && createButton}
                </>
              )}
            </div>
            {listMore.above && (
              <div
                aria-hidden="true"
                className={cn('pointer-events-none absolute inset-x-0 top-0 h-6 bg-gradient-to-b to-transparent', fadeFrom)}
                data-testid="lookup-list-more-above"
              />
            )}
            {listMore.below && (
              <div
                aria-hidden="true"
                className={cn('pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t to-transparent', !pinnedFooter && 'rounded-b-md', fadeFrom)}
                data-testid="lookup-list-more-below"
              />
            )}
            </div>
          )}
          {pinnedFooter}
    </>
  );

  // Level 2: classic table picker — search fields use the inline combobox above.
  const recordPickerDialog = (
    hasDataSource && dataSource && referenceTo && pickerVariant !== 'search' && (
        <RecordPickerDialog
          // Held shut while a `{ $record }` hop is read, so its first query carries the value.
          open={isPickerOpen && !recordReadsPending}
          onOpenChange={setIsPickerOpen}
          title={lookupField?.label || t('common.select')}
          multiple={multiple}
          dataSource={dataSource}
          objectName={referenceTo}
          columns={pickerColumns}
          // The declared display field, never the `name` default, and the whole
          // schema, never a template cut out of it: the picker's display column
          // then makes `recordToOption`'s exact resolver call (objectui#10486).
          displayField={declaredDisplayField}
          objectSchema={refObjectSchema}
          idField={idField}
          pageSize={lookupPageSize}
          value={pickerValue}
          onSelect={handleDialogSelect}
          onSelectRecords={handleDialogSelectRecords}
          lookupFilters={queryLookupFilters}
          baseFilter={dependentFilter}
          cellRenderer={getCellRendererResolver()}
          fieldsMeta={refObjectSchema?.fields}
          filterColumns={filterColumns}
        />
      )
  );

  // objectstack#35688 — the list cell's editor is the candidate list itself
  // (recently used first, then results; a pick is the whole edit), with Clear
  // while the cell holds a value.
  if (inCell && !props.disabled) {
    const holdsValue = multiple ? Array.isArray(value) && value.length > 0 : value != null && value !== '';
    const clear = holdsValue ? (
      <button
        type="button"
        className="flex w-full shrink-0 items-center gap-1.5 border-t px-3 py-2 text-start text-sm text-muted-foreground hover:bg-accent"
        // The search box keeps the caret until the click lands.
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => {
          onChange(multiple ? [] : null);
          onCommit?.();
        }}
        data-testid="lookup-in-cell-clear"
      >
        <X className="size-3.5" />
        {t('lookup.clear')}
      </button>
    ) : null;
    // The full record picker, as the "Browse All" button beside the form's
    // trigger opens it — classic lookups only, gated like the list (#2215).
    const browseAll = hasDataSource && pickerVariant !== 'search' ? (
      <button
        type="button"
        className="flex w-full shrink-0 items-center gap-1.5 border-t px-3 py-2 text-start text-sm text-muted-foreground hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
        onPointerDown={(e) => e.preventDefault()}
        disabled={dependenciesMissing}
        onClick={() => setIsPickerOpen(true)}
        data-testid="browse-all-records"
      >
        <TableProperties className="size-3.5" />
        {t('lookup.browseAll')}
      </button>
    ) : null;
    return (
      <div data-in-cell-face="panel" className="flex max-h-80 w-full flex-col" data-testid="lookup-in-cell">
        {dependenciesMissing ? (
          <p className="px-3 py-2 text-sm text-muted-foreground" data-testid="lookup-in-cell-gated">
            {t('lookup.selectFirst', { fields: dependsOnFieldsText })}
          </p>
        ) : searchVariant ? (
          <PeoplePicker
            inline
            embedded
            searchInputProps={cellSearchProps}
            open
            onOpenChange={() => {}}
            title={lookupField?.label || t('common.select')}
            multiple={multiple}
            dataSource={dataSource!}
            objectName={referenceTo!}
            displayField={displayField}
            idField={idField}
            subtitleFields={subtitleFields}
            avatarField={avatarField}
            pageSize={lookupPageSize}
            value={pickerValue}
            onSelect={(next: any) => {
              onChange(next);
              if (!multiple) onCommit?.();
            }}
            onSelectRecords={handlePickerSelectRecords}
            lookupFilters={queryLookupFilters}
            baseFilter={dependentFilter}
          />
        ) : (
          lookupPanelBody
        )}
        {browseAll}
        {clear}
        {recordPickerDialog}
      </div>
    );
  }

  // objectstack#36249 — what the last fill did not copy because the picked
  // amount is in another currency, while the field still holds that pick and
  // the target still holds what it held at the pick (empty, or the earlier
  // value a re-pick left in place). objectstack#36412 (ruling 「保留金额并提示」)
  // — each note is judged against the record's currency now, so a currency
  // change in the same edit refreshes it; an amount the pick copied, still
  // held, is named with the code it was copied under once the record's
  // differs. A currency change writes no amount.
  const heldNow = normalizeId(value);
  const pickStands = !!withheldFill && heldNow != null && String(heldNow) === withheldFill.picked;
  const currencyNow = currencyFor({});
  const withheldShown = pickStands
    ? withheldFill.items
        .filter((w) => withheldStillStands(w, resolvedDependentValues?.[w.target]))
        .map((w) => withheldAutofillNow(w, currencyNow?.targetCurrency(w.target), homeCurrency))
    : [];
  const copiedShown = pickStands
    ? withheldFill.copied.flatMap((c) => {
        const now = copiedAutofillNow(c, resolvedDependentValues?.[c.target], currencyNow?.targetCurrency(c.target), homeCurrency);
        return now ? [{ item: c, now }] : [];
      })
    : [];
  const withheldLabel = (target: string): string => {
    const label = (autofillTargets?.[target] as { label?: unknown } | undefined)?.label;
    return typeof label === 'string' && label !== '' ? label : target;
  };

  return (
    <div className={compact ? '' : 'space-y-2'}>
      {/* Selected values display — a multi-select field's chips (full mode
          only; compact and single-select show the value in the trigger) */}
      {multiple && selectedOptions.length > 0 && !compact && (
        <div className="flex flex-wrap gap-1">
          {selectedOptions.map((opt, idx) => {
            const chipLabel = opt?.label || opt?.[displayField];
            // Search-first (people) fields show avatar chips; classic lookups
            // keep the plain text Badge.
            if (pickerVariant === 'search' && !isHeldUnavailable(opt)) {
              const avatarUrl = chipAvatarUrl(opt);
              return (
                <span
                  key={idx}
                  data-testid="people-field-chip"
                  className="inline-flex items-center gap-1.5 rounded-md border bg-background py-0.5 ps-0.5 pe-1.5 text-sm"
                >
                  <Avatar className="size-6 shrink-0">
                    {avatarUrl && <AvatarImage src={avatarUrl} alt={String(chipLabel || '')} />}
                    <AvatarFallback className="text-[10px]">
                      {getPersonInitials(String(chipLabel || ''))}
                    </AvatarFallback>
                  </Avatar>
                  <span className="max-w-[10rem] truncate">{chipLabel}</span>
                  {chipsRemovable && (
                    <button
                      onClick={() => handleRemove(opt?.value)}
                      className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      type="button"
                      aria-label={t('lookup.remove', { label: chipLabel })}
                    >
                      <X className="size-3" />
                    </button>
                  )}
                </span>
              );
            }
            return (
              <Badge key={idx} variant="outline" className="gap-1">
                {isHeldUnavailable(opt) && <HeldUnavailableIcon option={opt} />}
                {chipLabel}
                {chipsRemovable && (
                  <button
                    onClick={() => handleRemove(opt?.value)}
                    className="ms-1 hover:text-destructive"
                    type="button"
                    aria-label={t('lookup.remove', { label: chipLabel })}
                  >
                    <X className="size-3" />
                  </button>
                )}
              </Badge>
            );
          })}
        </div>
      )}

      {/* Field control: search-first inline combobox (anchored dropdown / mobile
          sheet), else the classic quick-select popover. */}
      {searchVariant && dataSource && referenceTo ? (
        // A single-select field's row holds the trigger and its clear control,
        // as the classic row below does; a multi-select field is unchanged.
        <div className={multiple ? 'contents' : 'flex items-center gap-1.5'}>
        <PeoplePicker
          inline
          trigger={triggerButton}
          // Held shut while a `{ $record }` hop is read, so its first query carries the value.
          open={isPickerOpen && !recordReadsPending}
          onOpenChange={(o) => {
            setIsPickerOpen(o);
            if (!o) setPickerInitialSearch(undefined);
          }}
          initialSearch={pickerInitialSearch}
          title={lookupField?.label || t('common.select')}
          multiple={multiple}
          dataSource={dataSource}
          objectName={referenceTo}
          displayField={displayField}
          idField={idField}
          subtitleFields={subtitleFields}
          avatarField={avatarField}
          pageSize={lookupPageSize}
          value={pickerValue}
          onSelect={onChange}
          onSelectRecords={handlePickerSelectRecords}
          lookupFilters={queryLookupFilters}
          baseFilter={dependentFilter}
        />
        {lookupScan}
        {singleClear}
        </div>
      ) : (
      <div className="flex items-center gap-1.5">
      {panelFace === 'drawer' ? (
        // The phone face (objectstack#36832): a bottom drawer, its own modal
        // layer, so the list scrolls by touch even when the field sits in a
        // modal form. The search row stays at the top, the list takes the
        // height between it and the pinned footer, and the drawer follows the
        // on-screen keyboard (vaul's `repositionInputs`). The drawer takes the
        // focus itself, not its search box, so the keyboard does not cover the
        // list until the user asks to type.
        <Drawer
          open={isOpen}
          onOpenChange={(o) => {
            if (!dependenciesMissing) setIsOpen(o);
          }}
          shouldScaleBackground={false}
        >
          <DrawerTrigger asChild>
            {triggerButton}
          </DrawerTrigger>
          <FocusedDrawerContent
            className="h-[85dvh] max-h-[85dvh]"
            aria-describedby={undefined}
            data-testid="lookup-drawer"
          >
            <DrawerTitle className="shrink-0 truncate px-4 pt-3 text-base font-semibold">
              {lookupField?.label || t('common.select')}
            </DrawerTitle>
            <div className="flex min-h-0 flex-1 flex-col">
              {lookupPanelBody}
            </div>
          </FocusedDrawerContent>
        </Drawer>
      ) : (
      // `modal`: the popover is its own scroll-lock layer. Portalled out of
      // a modal form's DOM, a non-modal popover's list sits outside that
      // dialog's scroll lock, which cancels every wheel and touch move on
      // it; as the topmost lock its list scrolls (objectstack#36825).
      <Popover
        modal
        open={isOpen}
        onOpenChange={(o) => {
          if (!dependenciesMissing) setIsOpen(o);
        }}
      >
        <PopoverTrigger asChild>
          {triggerButton}
        </PopoverTrigger>
        {/* The popover never runs past the room Radix reports on the side it
            opens to, and goes to the side with more room when its whole list
            does not fit (Radix's default flip, kept): the search row keeps its
            height and the list takes what is left (objectstack#34362).
            Across, it is as wide as its trigger but never narrower than 18rem,
            so an option name stays readable when the trigger is a narrow
            line-item grid cell; and never wider than the room Radix reports,
            so on a narrow screen it stays inside the viewport. The floor is
            itself capped by that room (`min()`), because a min-width larger
            than the max-width would win over it. Radix's default shift keeps
            a widened panel on screen when the trigger sits at the right edge
            (objectstack#34601). */}
        <PopoverContent
          className="flex max-h-(--radix-popover-content-available-height) w-[var(--radix-popover-trigger-width)] min-w-[min(18rem,var(--radix-popover-content-available-width,100vw))] max-w-(--radix-popover-content-available-width) flex-col p-0"
          align="start"
          data-testid="lookup-popover"
        >
          {lookupPanelBody}
        </PopoverContent>
      </Popover>
      )}

      {lookupScan}
      {singleClear}

      {/* "Browse All" button — classic lookups only; search fields open the
          PeoplePicker from the trigger itself, so this would be redundant. */}
      {hasDataSource && pickerVariant !== 'search' && (
        <Button
          variant="outline"
          size="icon"
          className={cn('shrink-0', PHONE_TOUCH_SQUARE)}
          type="button"
          // Gated exactly like the main trigger (#2215) — pre-fix this button
          // opened the full unscoped table while the dependency was missing.
          disabled={dependenciesMissing || props.disabled}
          onClick={() => setIsPickerOpen(true)}
          aria-label={t('lookup.browseAll')}
          title={dependenciesMissing
            ? t('lookup.selectFirst', { fields: dependsOnFieldsText })
            : t('lookup.browseAll')}
          data-testid="browse-all-records"
        >
          <TableProperties className="size-4" />
        </Button>
      )}
      </div>
      )}

      {withheldShown.length > 0 && (
        <div className="text-xs text-muted-foreground" role="status" data-testid="lookup-autofill-withheld">
          {withheldShown.map((w) => (
            <p key={w.target} data-withheld-target={w.target}>
              {withheldAutofillMessage(w, withheldLabel(w.target), t, displayLocale)}
            </p>
          ))}
        </div>
      )}
      {copiedShown.length > 0 && (
        <div className="text-xs text-muted-foreground" role="status" data-testid="lookup-autofill-copied">
          {copiedShown.map(({ item, now }) => (
            <p key={item.target} data-copied-target={item.target}>
              {copiedAutofillMessage(item, now, withheldLabel(item.target), t, displayLocale)}
            </p>
          ))}
        </div>
      )}

      {recordPickerDialog}
    </div>
  );
}
