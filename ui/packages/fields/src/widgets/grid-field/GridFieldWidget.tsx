import React, { useCallback, useRef } from 'react';
import { flushSync } from 'react-dom';
import { FieldWidgetComponentProps } from '../types.js';
import {
  cn,
  Button,
  HorizontalOverflowBox,
  Input,
  PINNED_RIGHT_SEAM_SHADOW_CLASSES,
  Popover,
  PopoverTrigger,
  PopoverContent,
  Checkbox,
  Label,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@object-ui/components';
import { Plus, Trash2, SlidersHorizontal, Maximize2, Copy, GripVertical, Info } from 'lucide-react';
import { formatDate, formatDateTime, getDisplayTimeZone, isOptionWithdrawn, nullLabelOf, resolveFieldRuleState, subscribeDisplayTimeZone, toDisplayDate, type FieldRulePredicate } from '@object-ui/core';
import { useDisplayLocale, useLocalization, formatDisplayNumber } from '@object-ui/i18n';
import { currencySymbol } from '../../currency.js';
import { lineAmountRefusals } from '../../currencyPlaces.js';
import { LookupField } from '../LookupField.js';
import {
  amountCurrencyOf,
  pickedAmountCurrencyOf,
  type AmountCurrency,
  type AutofillCurrencyContext,
  type CopiedAutofill,
  type LookupAutofillByField,
  type WithheldAutofill,
  copiedAutofillMessage,
  copiedAutofillNow,
  withheldAutofillMessage,
  withheldAutofillNow,
  withheldStillStands,
} from '../lookupAutofill.js';
import { cellNotesOf, untouchedDefaults, withCellNotes } from '../linePicks.js';
import { fillsAfterPick, sameValue } from '../pickOverwriteRule.js';
import { FileCell } from '../FileField.js';
import { withUploadedFiles } from '../uploadedFiles.js';
import { toDateInputValue, toDateTimeInputValue, fromDateTimeInputValue, isImpossibleStoredDay } from '../nativeDateValue.js';
import { useFieldTranslation } from '../useFieldTranslation.js';
import { toDomProps } from '../toDomProps.js';
import { PHONE_TOUCH_HEIGHT, PHONE_TOUCH_SQUARE } from '../touchTarget.js';
import { toHostGroupProps } from '../toHostGroupProps.js';
import { GRID_CELL_CONTROL_CLASS, GridDateCell, GridPanelCell, GridSelectCell, GrowingCellInput } from '../gridCellPanels.js';
import { MultiSelectField } from '../MultiSelectField.js';
import { OptionsEmptyState } from '../OptionsEmptyState.js';
import { TagsField } from '../TagsField.js';
import { UserField } from '../UserField.js';
import { RatingField } from '../RatingField.js';
import { UnitCodeField } from '../UnitCodeField.js';
import { useBooleanValueLabel } from '../booleanValueLabel.js';
import { isImeKey } from '../imeKey.js';
import { GRID_FIELD_RETIRED_KEYS, type AddressFieldMetadata, type GridFieldMetadata, type GridFieldRetiredKey } from '@object-ui/types';
import { SchemaRendererContext, usePredicateScope, usePrintPage } from '@object-ui/react';
import { GridUnitCell, unitCodeFieldOf } from './GridUnitCell.js';
import { gridNumberStored, gridNumberText, gridNumberTyped, withoutResidue } from './gridNumber.js';
import { GridAddressCell, missingAddressParts } from './GridAddressCell.js';
import { GridObjectValue, objectPaperText, objectTypeOf } from './GridObjectValue.js';
import { PAPER_FRAME_ATTRIBUTE, paperSheet, staysWhole } from './gridPaper.js';
import { usePaperFace } from './paperFace.js';
import { dependentsEmptied, dependsOnLabelsOf, pickerKeysOf } from './lineDependents.js';
import { LineKeys } from './lineKeys.js';
import { positionOfAdded, positionOfCopy, positionsAfterMove } from './linePositions.js';
import { optionRecordOf, optionsOffered } from './lineOptions.js';
import { lineReferenceSource } from './lineReferenceReads.js';
import { isRefusedCell, RefusedColumnsNote } from './refusedColumns.js';
import { useAdornmentInset } from '../adornmentInset.js';
import { columnIsAway } from '../columnsInView.js';
import { useShownColumns, type LineGridOf } from './shownColumnsStore.js';
// The grid's pure half: the column type, the computed-cell evaluator, the
// lookup-pick patch and the row marks. They live beside the public face in
// `../GridField.ts`, in the eager chunk, because `@object-ui/fields` exports
// them by name and they import nothing heavy (objectstack#36102).
import {
  computeRow,
  currencyOfCell,
  currencyWidth,
  isUntouchedNewRow,
  cellsNotCopied,
  lineCurrencies,
  BOOLEAN_READINGS,
  booleanColumnsOf,
  isShownByDefault,
  lineIdOf,
  lineLockAtPick,
  planLookupAutofill,
  ruleRecordOf,
  sumColumn,
  sumColumnByCurrency,
  totalAwaitsSave,
  UNTOUCHED_NEW_ROW,
  HOST_FILLED_CELLS,
  hostFilledCells,
  type ColumnCurrencies,
  type ColumnHelp,
  type GridColumn,
  type LineFieldAccess,
} from '../GridField.js';

/**
 * GridField / LineItemsField — editable child-grid ("line items") widget.
 *
 * ## Where this module sits (objectstack#36102)
 *
 * This is the widget BODY, and it is reached only through `import()`: the
 * `GridField` / `LineItemsField` that `@object-ui/fields` exports by name are
 * the small lazy face in `../GridField.ts`, and the `grid` form-field loader
 * imports this file through that face's one loader. ⛔ Do not import it
 * statically from anything outside this directory and its tests: one static
 * importer in the eager graph puts these bytes back on every console page
 * load (`fields-grid` in `apps/console/vite.config.ts`, held to the module by
 * `PER_CHUNK_MEMBERSHIP_CARVE_OUTS` in `scripts/check-eager-closure-budget.mjs`).
 *
 * ## Where the host's label and help text land, and why (objectui#4857)
 *
 * This widget forwarded nothing a host handed it, so the field's visible label
 * pointed `for` at an id no element carried and the help text had zero
 * consumers. Measured on `origin/main` at `e71c854ce`, a real form, editable
 * state, `description` set:
 *
 * ```
 * bare (no columns)   for=DANGLING hostIdEl=NONE consumers=0  focusables=[button]
 * columns + one row   for=DANGLING hostIdEl=NONE consumers=0  focusables=[drag,
 *                       input(Item), input(Qty), button(Duplicate row),
 *                       button(Remove row), input(Item), input(Qty), button(Add)]
 * ```
 *
 * The bare row's single focusable is the auxiliary "Add line" BUTTON — labelable,
 * but routing the host id (and so the label's `for`) onto it would make the
 * field's label NAME the add-row action and make a click on the label insert a
 * row. Every realistic config is a composite: many cell inputs, each with its
 * own `aria-label`, under one container. So this widget declares
 * `labelling: 'group'` (see `FIELD_WIDGET_LABELLING` in `../index`) — the
 * objectui#3961 composite shape, like `address` — and the CONTAINER consumes the
 * host's keys:
 *
 *  - editable / list mode: the root div takes the DOM pass-through minus `name`
 *    (DOM-legal on form controls only — the objectui#3291 leak) and minus
 *    `aria-invalid` (control-channel state; this grid reports validity per CELL,
 *    with its own inline marks), answering `role="group"` only when a host
 *    actually named it — `CheckboxesField`'s split, key for key.
 *
 *    That strip STANDS (objectui#3318 upheld it rather than overturning it):
 *    the container is not a control, so the host's state is not re-routed onto
 *    it. What #3318 added is the other half the strip implied but nobody had
 *    built — the host's failure now DRIVES the per-cell channel this comment
 *    already claimed as the reporting path. See `hostFailedEmpty`.
 *  - readonly: the table replaces the inputs entirely, so that surface takes the
 *    name AND the description via `toHostGroupProps` — `'instead-of-the-inputs'`.
 *
 * A controlled component: `value` is an array of row objects, `onChange`
 * receives the next array. It renders one editable cell per configured
 * column, supports add / delete row, and shows a running total of a numeric
 * column. This is the renderer for the `field:grid` widget and the cell
 * engine behind the master-detail subform (see ADR-0001).
 *
 * Column config: `@objectstack/spec`'s inline grid column, by reference —
 * see {@link GridColumn}.
 *
 * Field-level config: the keys `GridFieldMetadata` (`@object-ui/types`)
 * declares, each read under that one spelling (objectui#11070 round 8), and
 * no other key: `sortField`, the last key read before any face declared it,
 * is declared there too (objectui#11070 round 9). objectui#11610 renamed all
 * eight from snake_case to camelCase; a field still carrying a snake_case
 * spelling is refused by name instead of drawn (`RetiredGridFieldKeys`).
 */


type Row = Record<string, any>;

const isNumeric = (t?: string) => t === 'number' || t === 'currency';

/** A cell holding nothing: no value, an empty string, or an empty list (multi-select, tags, people). */
const isEmptyCell = (value: unknown) =>
  value == null || value === '' || (Array.isArray(value) && value.length === 0);

/** The star count of a `rating` column: its `max`, else `Field.rating`'s own 5 (objectstack#36043). */
const ratingMax = (c: GridColumn) => c.max ?? 5;
/** A list cell emptied by the user writes `null`, not `[]` (objectstack#36043;
 *  the multi-record lookup cell too since objectstack#36552):
 *  the field contract stores a cleared multi-value field as `null`, and the
 *  save path's blank-line check (`isBlankRow`) reads only `null` / `''` as
 *  empty, so a `[]` would send a line the user emptied as a child record. */
const emptyListAsNull = <V,>(next: V): V | null => (Array.isArray(next) && next.length === 0 ? null : next);

/** Comfortable minimum widths per column type so cells never get crushed; the
 *  grid scrolls horizontally instead. Authors can still pin a `width`. */
const MIN_WIDTH_BY_TYPE: Record<string, number> = {
  text: 160,
  select: 132,
  lookup: 168,
  number: 104,
  currency: 116,
  date: 150,
  // `<input type="datetime-local">` renders a day AND a wall clock, so it needs
  // materially more room than a date cell before the browser starts eliding.
  datetime: 200,
  time: 116,
  file: 168,
  // objectstack#36043 — the five cells that edit as in the main list.
  user: 168,
  multiselect: 168,
  tags: 168,
  boolean: 72,
  rating: 120,
};
/** The room one more character of a currency sign (`text-xs`) takes in its cell. */
const SIGN_CHARACTER_PX = 9;
const minWidthFor = (c: GridColumn): number => c.width ?? MIN_WIDTH_BY_TYPE[c.type ?? 'text'] ?? 132;

/**
 * Per-column sizing. Text columns flex to absorb slack (so the description
 * never gets crushed), while numeric / select / date / lookup columns get a
 * fixed sensible width — the role-based sizing every enterprise line grid uses
 * (Qty stays narrow, Description stays wide). Authors can still pin `width`.
 * `signRoom` is what a wide currency sign takes beside the number typed.
 */
function widthStyle(c: GridColumn, signRoom = 0): React.CSSProperties {
  if (c.width) return { width: c.width, minWidth: c.width };
  if ((c.type ?? 'text') === 'text') return { minWidth: 180 }; // flex, no fixed width
  const w = (MIN_WIDTH_BY_TYPE[c.type ?? 'text'] ?? 132) + signRoom;
  return { width: w, minWidth: w };
}
/**
 * The buttons of a line stand at the grid's end edge whatever part of a wide
 * grid is scrolled to (objectstack#46173): the columns pass beneath them, a text
 * cell grown over its neighbours (`z-20`) too. So the cell is opaque, its box has
 * the same fill on any surface, and it repeats the tint its row, head or foot
 * has. While columns remain past the edge a rule and the shared seam shadow mark
 * it; a grid that fits draws neither.
 */
const LINE_ACTIONS_CELL = cn(
  'sticky end-0 z-30 bg-background bg-linear-to-r',
  'after:pointer-events-none after:absolute after:inset-y-0 after:start-0 after:w-px after:bg-border after:opacity-0 group-data-[overflow-right=true]/hscroll:after:opacity-100',
  PINNED_RIGHT_SEAM_SHADOW_CLASSES,
);
/**
 * The room those buttons cover, by how many a line has, as the margin a control
 * in the columns is scrolled into view with. A browser reads it by itself only
 * where the focus puts a caret; `onGridKeyUp` asks for every other control.
 * Wider on a phone, where each button is 44 px. Not a padding of the box: the buttons themselves would then count as
 * out of view, and each focus put on one would scroll the grid to its end.
 */
const LINE_ACTIONS_ROOM = [
  '',
  '[&_:not([data-line-actions]_*)]:scroll-me-14 sm:[&_:not([data-line-actions]_*)]:scroll-me-12',
  '[&_:not([data-line-actions]_*)]:scroll-me-26 sm:[&_:not([data-line-actions]_*)]:scroll-me-20',
  '[&_:not([data-line-actions]_*)]:scroll-me-38 sm:[&_:not([data-line-actions]_*)]:scroll-me-29',
];
/** While the grid is wider than its box its scrollbar is drawn at rest, as a list's is (objectstack#35446). */
const LINES_SCROLLBAR = '[scrollbar-width:thin]! [scrollbar-color:var(--color-muted-foreground)_transparent]!';

/** True for the three temporal column types, which all need a formatter on the
 *  read-only surfaces rather than the raw stored string (objectui#3569). */
const isTemporal = (t?: string) => t === 'date' || t === 'datetime' || t === 'time';

/**
 * Read-only display text for a temporal cell (objectui#3569).
 *
 * The stored shapes differ per type and so must the rendering — which is only
 * decidable now that `datetime`/`time` are no longer collapsed onto `date`:
 *
 * - `date` — a calendar day. Its VERBATIM `YYYY-MM-DD` (`toDateInputValue`
 *   keeps a stored string's leading day as written) goes through the
 *   shared parse step `toDisplayDate`, which builds local midnight of that day,
 *   never the UTC midnight `new Date('2026-06-17')` would give, so the 17th
 *   stays the 17th west of Greenwich. It used to build that `Date` here, by
 *   hand, with `new Date(y, m - 1, d)`, which rolls `2026-02-30` into March
 *   2nd: the step's refusal of a nonexistent day (objectui#10026) never
 *   reached this cell (objectui#10301).
 * - `datetime` — an instant, rendered on `formatDateTime`'s `'compact'` face:
 *   the display zone's day and time, the same clock `toDateTimeInputValue`
 *   reads for the editor, so the two never disagree about a real instant. ⚠️ It no longer
 *   matches `DateTimeField`'s readonly rendering, and that is the RULING on
 *   objectui#8209 rather than a drift: both sites went to the one home
 *   `formatDateTime`, each on the face of its register — a dense grid cell is
 *   `'compact'`, a readonly form / detail field is the verbose default.
 * - `time` — a zone-less wall clock (`HH:mm[:ss]`); it is already display-ready.
 *
 * An unparseable value falls through to its raw string rather than rendering
 * "Invalid Date" — showing the user what is actually stored beats hiding it.
 * On both the `date` and `datetime` arms "unparseable" is whatever
 * `toDisplayDate` refuses, a day its month does not have included, so this
 * cell shows `2026-02-30` as stored instead of a real day nobody wrote.
 *
 * `locale` is threaded rather than left to `Intl`'s default (objectui#4468):
 * the default is the MACHINE's locale, which has nothing to do with the
 * session, so a Chinese form rendered `6/17/2026` in its line items.
 */
function temporalText(type: string | undefined, value: any, locale: string): string {
  const raw = String(value);
  if (type === 'time') return raw;
  if (type === 'date') {
    const ymd = toDateInputValue(value);
    if (!ymd) return raw;
    const day = toDisplayDate(ymd);
    if (Number.isNaN(day.getTime())) return raw;
    // `formatDate`'s DEFAULT style — the one home for the `date` display
    // convention (objectui#8194, following the maintainer's ruling A behind
    // `c15d7eca6`). This branch used to call `toLocaleDateString(locale)`
    // with NO options bag, i.e. `Intl`'s numeric default (`7/4/2026`), so a
    // sub-grid cell and a `date` field cell on the same screen rendered the
    // same value two ways — the split ruling A settled, one surface over.
    // Current-year values lose the year here now (`Jul 4`); past- and
    // future-year values are byte-identical.
    //
    // The two guards above still own the unparseable case, so this branch
    // never reaches `formatDate`'s `—`: an unreadable stored value keeps
    // showing what is actually stored (objectui#3569). `day` is handed over
    // as a `Date`, which the shared function uses verbatim.
    return formatDate(day, undefined, { locale });
  }
  // Validity is the shared parse step's answer, so a date-time written on a
  // nonexistent day is refused here too (objectui#10301). The formatter still
  // takes the engine's `new Date(raw)`: this arm renders an INSTANT, exactly as
  // `DateTimeCellRenderer` does with the same split.
  if (Number.isNaN(toDisplayDate(value instanceof Date ? value : raw).getTime())) return raw;
  const dt = value instanceof Date ? value : new Date(raw);
  // `formatDateTime`'s `'compact'` face — the one home for the `datetime`
  // display convention (objectui#7443), on the face the maintainer ruled for
  // THIS register on objectui#8209. A sub-grid cell sits beside `datetime`
  // cells, and `DateTimeCellRenderer`'s own default face is `'compact'`, so
  // that is the register's face here. This branch used to compose
  // `toLocaleDateString(locale)` and `toLocaleTimeString(locale)` with NO
  // options bag, which put seconds in a dense cell that the `datetime` cell
  // one component over never showed.
  //
  // ⛔ The style is a LITERAL, not an authored read, and that departs from the
  // call shape the ruling wrote (`field.format ?? 'compact'`). It has to:
  // `temporalText` is handed a column `type`, and the `GridColumn` its caller
  // holds — the spec's inline grid column, by reference — declares no
  // `format` key at all, so there is nothing here to reuse the way
  // `DateTimeCellRenderer` reuses `DateTimeFieldMetadata.format`. Spelling the
  // read anyway would mean DECLARING that key, which the same ruling forbids
  // in the same breath ("reuse, not a new declaration"). The ruled FACE is
  // delivered; only the read that would have selected it is absent, because
  // the vocabulary it would read does not exist on this surface.
  //
  // The `Number.isNaN` guard above still owns the unparseable case, so this
  // branch never reaches `formatDateTime`'s `—`: an unreadable stored value
  // keeps showing what is actually stored (objectui#3569), exactly as the
  // `date` branch's guards do.
  return formatDateTime(dt, { style: 'compact', locale });
}

/**
 * The symbol a `currency` cell shows: the column's authored `prefix`, else the
 * resolved currency's own symbol through `currencySymbol` (the one channel
 * `CurrencyField` uses too), else nothing. ⛔ No default symbol
 * (objectui#10355): both currency faces of this grid used to fall back to a
 * literal `¥`, so a USD tenant's line items read `¥1,234.57`.
 */
function currencyAdornment(c: GridColumn, currency: string | undefined, locale: string): string {
  if (c.prefix) return c.prefix;
  return currency ? currencySymbol(currency, locale) : '';
}

/**
 * A cell control with its adornment drawn over the control's start. The
 * control's left inset follows the adornment's rendered width, so a wide
 * symbol (`US$` under zh-CN, `CHF`) never sits on the typed amount
 * (objectstack#36678); `$` keeps the inset it always had.
 */
function CellAdornment({
  adornment,
  children,
}: {
  adornment: string;
  children: (insetClass: string) => React.ReactNode;
}): React.ReactElement {
  const inset = useAdornmentInset(adornment, { floor: 'ps-6', startRem: 0.5, gapRem: 0.25 });
  return (
    <div className="relative">
      {adornment && (
        // `<bdi>`: the symbol's own order inside, the page's side for the span.
        <span ref={inset.ref} className="pointer-events-none absolute start-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground"><bdi>{adornment}</bdi></span>
      )}
      {children(inset.insetClass)}
    </div>
  );
}

/**
 * Display text for a finite amount in a `currency` cell (objectui#10355).
 *
 * The width is {@link currencyWidth} — the same decision that rounds the
 * stored value — so a yen amount shows no decimals and a dinar amount three,
 * whatever `scale` the column carries (objectui#10783). With no resolved
 * currency there is no width to take, and the amount keeps the plain locale
 * format this branch always had.
 *
 * With no authored `prefix`, the amount is `Intl`'s own currency format, so
 * the symbol sits where the locale puts it (`¥3,704`, `3.704 ¥` in de-DE). An
 * authored `prefix` replaces the symbol, not the width.
 */
function currencyText(c: GridColumn, n: number, currency: string | undefined, locale: string): string {
  const digits = currencyWidth(currency);
  const width = digits === undefined ? {} : { minimumFractionDigits: digits, maximumFractionDigits: digits };
  if (c.prefix || !currency) {
    return `${currencyAdornment(c, currency, locale)}${formatDisplayNumber(n, { locale, ...width })}`;
  }
  try {
    return formatDisplayNumber(n, { locale, currency, ...width });
  } catch {
    // A malformed currency code: `Intl` refuses it. Show the code beside the
    // amount rather than take the cell down — `formatCurrency`'s fallback.
    return `${currency} ${n.toFixed(digits)}`;
  }
}

/**
 * The session-language words a cell's text is made of (objectui#12924), read
 * by the component from the packs and handed to {@link cellDisplayText}: the
 * count a cell holding several files states (`detail.fileCount`, the count
 * family `FileCellRenderer` states a file count with), the name a file whose
 * value carries none is shown by (`fields.file.fileFallback`, the name
 * `FileField` and `FileCellRenderer` give it), and a check cell's word for its
 * value. The first two used to be the English literals `N files` / `File`
 * here, on every locale.
 */
interface CellText {
  count: (count: number) => string;
  nameless: string;
  /** The session's word for a check cell's value (objectstack#36043). */
  booleanWord: (value: boolean) => string;
}

/** The {@link CellText} of a session: `t` and the two words of a check cell. */
function cellTextOf(t: ReturnType<typeof useFieldTranslation>['t'], booleanWord: CellText['booleanWord']): CellText {
  return {
    count: (count) => t('detail.fileCount', { count, defaultValue: '{{count}} files' }),
    nameless: t('fields.file.fileFallback', { defaultValue: 'File' }),
    booleanWord,
  };
}

/** Read-only display text for a cell in list mode (select → option label,
 *  currency/number → formatted, date/datetime/time → localized, file → its
 *  name or a count of its files, empty → em dash). Lookups render separately.
 *  `currency` is the column's resolved currency, read only by the currency
 *  branch. The component binds `fileText` once, as its `displayText`. */
function cellDisplayText(c: GridColumn, value: any, locale: string, fileText: CellText, currency?: string): string {
  // An emptied multi-value cell (a tags list) reads as empty too, like multi-select.
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) return '—';
  if (isTemporal(c.type)) return temporalText(c.type, value, locale);
  if (c.type === 'file') {
    const files = Array.isArray(value) ? value : [value];
    if (files.length === 0) return '—';
    if (files.length > 1) return fileText.count(files.length);
    const f = files[0];
    return typeof f === 'string' ? f : f?.name || f?.original_name || fileText.nameless;
  }
  if (c.type === 'select' && Array.isArray(c.options)) {
    const opt = c.options.find((o) => String(o.value) === String(value));
    return opt ? opt.label : String(value);
  }
  // A multi-select cell names each value by its option's label (objectstack#36043).
  if (c.type === 'multiselect' && Array.isArray(value)) {
    return value.map((v) => c.options?.find((o) => String(o.value) === String(v))?.label ?? String(v)).join(', ');
  }
  // A check cell reads as its option's word (the session's, from the derive),
  // else the session's word itself (objectstack#36043).
  if (c.type === 'boolean') {
    const on = value === true || BOOLEAN_READINGS.get(value) === true;
    return c.options?.find((o) => o.value === String(on))?.label ?? fileText.booleanWord(on);
  }
  if (isNumeric(c.type)) {
    const n = Number(value);
    // The numeric branch formats in the SAME declared locale the temporal
    // branch above is handed. It used to drop it, so one grid row read a date
    // in the session's convention beside an amount grouped and decimal-marked
    // the machine's way (objectui#9909).
    if (Number.isFinite(n)) return c.type === 'currency' ? currencyText(c, n, currency, locale) : gridNumberText(c, c.computed ? withoutResidue(n) : n, locale);
  }
  if (Array.isArray(value)) return value.join(', ');
  return String(value);
}

/**
 * The word a stored line's `null` reads in a cell that is not typed in: the
 * child field's `nullLabel`, which the host carries onto the column in memory
 * as it does `numberField` (objectstack#46047). `undefined` on a line not saved
 * yet: nobody has said its value is empty.
 */
function cellNullWord(c: GridColumn, row: Row): string | undefined {
  return rowHasId(row) ? nullLabelOf(row[c.name], c) : undefined;
}

/** What a copied line starts without: the options removed from the field since, which a new line may not hold (objectstack#45521). */
function removedChoicesNotCopied(line: Row, columns: readonly GridColumn[]): Row {
  const left: Row = {};
  for (const { name, options } of columns) {
    const removed = new Set((options ?? []).filter((o) => isOptionWithdrawn(o as { visibleWhen?: unknown })).map((o) => String(o.value)));
    const held = line[name];
    if (Array.isArray(held) ? held.some((v) => removed.has(String(v))) : removed.has(String(held))) {
      left[name] = Array.isArray(held) ? held.filter((v) => !removed.has(String(v))) : null;
    }
  }
  return left;
}

/** Has the column a rule {@link cellRulesOf} judges against the header? */
const hasCellRule = (c: GridColumn): boolean =>
  !!(c.readonlyWhen || c.requiredWhen || (c as { uiReadonlyWhen?: FieldRulePredicate }).uiReadonlyWhen);

/**
 * Per-cell CEL rule state (B2 in grids). A column with no readonlyWhen/
 * requiredWhen resolves to its static flags (cheap fast-path — no engine
 * call). Otherwise evaluate against the row (`record`) + header (`parent`),
 * the row's boolean cells read as booleans (`ruleRecordOf`). Every column,
 * shown or not, since a predicate may read any cell of the row.
 */
function cellRulesOf(
  c: GridColumn,
  row: Row,
  booleanColumns: readonly string[],
  contextRecord: Record<string, unknown> | undefined,
  fieldAccess: LineFieldAccess | undefined,
): { readonly: boolean; required: boolean } {
  // The child FIELD's hand-lock predicate, carried onto the column in memory
  // by `@object-ui/plugin-form`'s column derivation (never an authored
  // `formColumns` key), folds into the same per-row verdict.
  // A child field's static `uiReadonly` rides the same in-memory carry
  // when an AUTHORED column names it (objectstack#36806): locked on every
  // row, no predicate to judge.
  const uiReadonly = (c as { uiReadonly?: boolean }).uiReadonly === true;
  if (uiReadonly) return { readonly: true, required: !!c.required };
  const stored = rowHasId(row);
  // A field this person may not write on this line is locked: the save leaves
  // it out. `requiredWhen` is still judged.
  const refused = fieldAccess?.mayWrite(c.name, stored ? 'stored' : 'new') === false;
  // The two predicates below judge a STORED line only. The server exempts an insert from
  // `readonlyWhen`, which is what makes a TRUE predicate "set on create, then
  // fixed", and the record form does not judge it on a create either
  // (objectstack#45082). The hand lock's predicate is the same (#36806, S5):
  // a new line seeds only the grid's columns, so an operand that is not a
  // column is an absent key the fail-closed verdict would lock on.
  const readonlyWhen = stored ? c.readonlyWhen : undefined;
  const uiReadonlyWhen = stored
    ? (c as { uiReadonlyWhen?: FieldRulePredicate }).uiReadonlyWhen
    : undefined;
  if (!readonlyWhen && !uiReadonlyWhen && !c.requiredWhen) {
    return { readonly: refused, required: !!c.required };
  }
  const s = resolveFieldRuleState(
    { readonlyWhen, uiReadonlyWhen, requiredWhen: c.requiredWhen },
    ruleRecordOf(booleanColumns, row),
    { required: !!c.required },
    undefined,
    contextRecord ? { parent: contextRecord } : undefined,
  );
  return { readonly: refused || s.readonly, required: s.required };
}

function coerce(type: string | undefined, raw: string): any {
  if (isNumeric(type)) {
    if (raw === '' || raw == null) return null;
    const n = Number(raw);
    return Number.isNaN(n) ? raw : n;
  }
  // `<input type="datetime-local">` hands back a ZONE-LESS wall clock;
  // storing that verbatim would put the write on a different basis from the
  // read (`toDateTimeInputValue`), so in a UTC+8 workspace a picked 08:33 would
  // be stored as 08:33Z and read 16:33 back. The pair must be used as a pair — this is
  // the same contract `DateTimeField` follows (objectui#3127 / #3569).
  // `date` and `time` need no conversion: their controls already emit exactly
  // the stored shape (`YYYY-MM-DD`, `HH:mm`).
  if (type === 'datetime') return fromDateTimeInputValue(raw);
  return raw;
}
/**
 * The cross-currency context of a pick in this grid (`crossCurrencyRefusal`).
 *
 * - A picked value's currency is its field's on the referenced object
 *   (`sourceFields`, the schema the lookup cell read for its labels), read on
 *   the picked record. A value whose field the cell does not know is a value
 *   of unknown currency when it is a number.
 * - A cell's currency is its column's: a `currency` column the host resolved
 *   (`columnCurrencies`, a line amount following its header's currency) is in
 *   that code, or in none while the header holds no code. Any other `currency`
 *   column whose child field definition the host handed over (`columnFields`)
 *   is in that definition's currency, read on the line as the record form
 *   reads it (`amountCurrencyOf`): a `fixed` code, the code a sibling field on
 *   the line holds (with this pick's own write to that code applied), or the
 *   home currency. A `currency` column the host named
 *   nothing for is in the home currency. A column of any other type holds no
 *   amount of money. A declared target that is not a drawn column is judged
 *   by its child field the same way, and holds no amount when the host names
 *   none.
 */
function gridAutofillCurrency(
  columns: readonly GridColumn[],
  sourceFields: Readonly<Record<string, unknown>> | null | undefined,
  picked: Row | null | undefined,
  columnCurrencies: ColumnCurrencies | undefined,
  home: string | undefined,
  columnFields?: Readonly<Record<string, unknown>>,
  line?: Row,
): AutofillCurrencyContext {
  return {
    home,
    sourceCurrency: (source, value) =>
      pickedAmountCurrencyOf(sourceFields?.[source] as never, value, picked),
    targetCurrency: (target, writes): AmountCurrency | undefined => {
      // A declared target need not be a drawn column: one that is not is
      // judged by its child field all the same, as the record form judges it.
      const c = columns.find((x) => x.name === target);
      if (c && c.type !== 'currency') return undefined;
      if (columnCurrencies && Object.prototype.hasOwnProperty.call(columnCurrencies, target)) {
        const code = columnCurrencies[target];
        return code ? { kind: 'code', code } : { kind: 'unset' };
      }
      const def = columnFields?.[target];
      if (def && typeof def === 'object') return amountCurrencyOf(def as never, line, writes) ?? (c ? { kind: 'home' } : undefined);
      return c ? { kind: 'home' } : undefined;
    },
  };
}

/** What a lookup cell hands over beside the option it picked: the referenced object's fields and the picked record. */
type LookupPick = Parameters<NonNullable<FieldWidgetComponentProps['onSelectRecord']>>[1];

/**
 * What the last pick on one line did not copy (objectstack#36249): the lookup
 * column picked, the value it committed, and each withheld value. The note
 * stands while the line still holds that pick and the withheld cell still
 * holds what it held at the pick (`withheldStillStands`): empty, or the
 * earlier value a re-pick left in place. `copied` is each amount the pick
 * wrote, with the code it was written under (objectstack#36412): both are
 * judged against the line's currency as it is when drawn.
 */
interface WithheldPick {
  lookup: string;
  picked: unknown;
  items: readonly WithheldAutofill[];
  copied: readonly CopiedAutofill[];
}

export type GridFieldWidgetProps = FieldWidgetComponentProps<Row[]> & {
  /** When provided, each row shows an "expand" button that opens the row in a
   *  full form (the host — e.g. MasterDetailForm — renders the drawer/modal and
   *  writes the edited values back). Lets a "fat" child be edited in a real form
   *  while the grid stays a quick at-a-glance editor. */
  onRowExpand?: (rowIndex: number) => void;
  /** 'grid' (default) = editable cells; 'list' = read-only rows whose primary
   *  action is per-row edit (via `onRowExpand`) and whose Add opens a new row
   *  in the full form (via `onAdd`). The form-factor for "fat" children. */
  displayMode?: 'grid' | 'list';
  /** In 'list' mode, "Add" calls this (host opens the full form for a new row)
   *  instead of inserting a blank inline row. */
  onAdd?: () => void;
  /** The header/parent record, bound as `parent` when evaluating a column's
   *  `readonlyWhen` / `requiredWhen` CEL predicate — so a line cell can react to
   *  the header (`parent.status == 'paid'`). Supplied by MasterDetailForm. */
  contextRecord?: Record<string, unknown>;
  /** The child object's declared `lookupAutofill` pairs, by lookup column
   *  name (`lookupAutofillByField` over the child's fields). A grid column
   *  carries no field definition, so the host that knows the child object
   *  hands them over. Supplied by MasterDetailForm and LineItemsPanel. */
  lookupAutofill?: LookupAutofillByField;
  /** The currency of each `currency` column whose host knows it
   *  ({@link ColumnCurrencies}): a grid column carries no field definition,
   *  so the master-detail host that holds the header and the child schema
   *  hands it over. A column it does not name is in the tenant currency. */
  columnCurrencies?: ColumnCurrencies;
  /** The child field definition behind each `currency` column, and each column
   *  over a field that stores an object (objectstack#45162, `GridObjectValue`),
   *  by column name (objectstack#36249): a grid column carries no
   *  `currencyConfig` and no type for an address, so the host that holds the
   *  child schema hands the definitions over. A pick
   *  copies an amount into a column only in the same currency, and a column
   *  named here is in its definition's currency (a `fixed` code, or the code
   *  a sibling field on the line holds), read as the record form reads it. The
   *  sign and the decimals each line's amount is drawn and worked out with are
   *  that currency's too (objectstack#45940).
   *  {@link columnCurrencies} still decides a column it names. Absent: such a
   *  column counts as being in the tenant currency, as before. */
  columnFields?: Readonly<Record<string, unknown>>;
  /** The values a new line starts with (objectstack#35816): the child
   *  object's static field defaults, by field name. A grid column carries no
   *  default (the spec's inline column refuses `defaultValue`), so the host
   *  that holds the child schema hands them over. Every new line takes them:
   *  "Add", Enter on the last line, and a line typed into the entry line an
   *  empty grid draws after the form refused it (`hostFailedEmpty`). A line
   *  already in the value keeps what it holds. Absent: a new line starts
   *  blank, as before. */
  newRowValues?: Row;
  /** When the host sets it, an empty required cell on a NEW line (one with
   *  no id) is flagged only while it is `true` (objectstack#35816): a line
   *  the user just added does not read red before the host has tried to save
   *  it, and does once a save was refused. A stored line is flagged as
   *  before. Absent: every line is flagged at once, as before. A line still
   *  marked {@link UNTOUCHED_NEW_ROW} is never flagged (objectstack#35940):
   *  the host skips it at save. */
  newRowRequiredShown?: boolean;
  /** The help text of each column's child field, by column name
   *  ({@link ColumnHelp}, objectstack#35804): drawn as an info button beside
   *  the column's header label. A grid column carries no field definition (the
   *  spec's inline column declares no help key), so the host that holds the
   *  child object's served definition hands it over through
   *  {@link columnHelpByField}. A column it does not name draws no button. */
  columnHelp?: ColumnHelp;
  /** Which child fields the save writes for the person who edits
   *  ({@link LineFieldAccess}, objectstack#45309). A field they may not write
   *  is locked, no pick or copy fills it, and a computed column over it keeps
   *  the stored value. Pass the same object on every render: a new one draws
   *  every line again. Absent: every field is written. */
  fieldAccess?: LineFieldAccess;
  /** Columns of the child object the grid works out on every edit but does not
   *  draw (objectstack#45096): the field `totalField` names when `columns`
   *  leaves it out, and the computed fields it reads. The host that holds the
   *  child schema hands them over, so the total follows the lines; its label
   *  names what the total adds. No cell, header or chooser entry is drawn for
   *  one. Absent: an amount that is not a column stays as the row holds it.
   *  Also the lookups, persons and selects of the line's full form that hang on
   *  another field (objectstack#46040): an edit empties them as it does a column. */
  offGridColumns?: readonly GridColumn[];
  /** The lines as the server stores them, matched to `value` by id. A pick on a
   *  stored line leaves a field alone while its `readonlyWhen` holds on that
   *  stored line (objectstack#45719), whatever edits have made of it since.
   *  Absent, or for a line it does not hold: the line is judged as it stands. */
  storedRows?: readonly Row[];
  /** The document lines this grid draws: what the column chooser's choice is
   *  remembered for in this browser (objectstack#46578, `shownColumnsStore.ts`).
   *  Absent: the choice lasts until the grid is closed. */
  linesOf?: LineGridOf;
};

/**
 * The info button beside a column's header label (objectstack#35804): the
 * column's help on hover and on keyboard focus.
 *
 * The button sits inside the `<th>`, so its accessible name joins the column
 * header's, which a screen reader announces with every cell of the column
 * (objectstack#36004). The help is therefore NOT the button's name: the button
 * is named by a short Help word from the pack (`fields.grid.columnHelp`), and
 * the help is its DESCRIPTION, through `aria-describedby` on a `hidden` copy
 * beside it. A hidden node takes no part in the header's name from content,
 * and a description reads a node it references even when it is hidden, so a
 * screen reader hears "Help" and then the help on reaching the button, while
 * the column stays named by its label. The text is the host's, already in the
 * reader's language. Its own provider, so the grid draws it under any host.
 * Paper has nothing to reach it with, so there it is not drawn and takes no
 * width from the heading (objectstack#45786).
 */
function ColumnHeaderHelp({ help }: { help: string | undefined }) {
  const { t } = useFieldTranslation();
  const descriptionId = React.useId();
  if (!help) return null;
  return (
    <>
      <TooltipProvider delayDuration={200}>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={t('fields.grid.columnHelp', { defaultValue: 'Help' })}
              aria-describedby={descriptionId}
              className="ms-1 inline-flex print:hidden h-4 w-4 items-center justify-center rounded-sm align-middle text-muted-foreground/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              data-testid="line-items-column-help"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs whitespace-normal text-xs font-normal">{help}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <span id={descriptionId} hidden>
        {help}
      </span>
    </>
  );
}

/**
 * The retired snake_case field-level keys a grid field's metadata carries, in
 * {@link GRID_FIELD_RETIRED_KEYS} order (objectui#11610). A key holding
 * `undefined` is not counted: no JSON document can carry one, and the TS and
 * zod faces accept it too, so all three faces draw the line in one place.
 */
function retiredGridFieldKeysOf(field: unknown): GridFieldRetiredKey[] {
  if (field == null || typeof field !== 'object') return [];
  const carrier = field as Record<string, unknown>;
  return (Object.keys(GRID_FIELD_RETIRED_KEYS) as GridFieldRetiredKey[]).filter(
    (key) => carrier[key] !== undefined,
  );
}

/**
 * The prescription a grid field carrying retired keys answers with: names the
 * field when it has a name, then each retired key beside the camelCase key to
 * write. One sentence, read by the alert and by the console line.
 */
function retiredGridFieldKeysMessage(fieldName: unknown, keys: readonly GridFieldRetiredKey[]): string {
  const which = typeof fieldName === 'string' && fieldName ? `Grid field \`${fieldName}\`` : 'This grid field';
  const renames = keys.map((key) => `\`${key}\` → \`${GRID_FIELD_RETIRED_KEYS[key]}\``).join(', ');
  return (
    `[object-ui] ${which} carries retired snake_case key(s): ${renames}. ` +
    "The grid's field-level keys are camelCase since objectui#11610 and it reads no snake_case spelling, " +
    'so the grid is not drawn until each key is renamed; the values stay the same.'
  );
}

/**
 * Messages already logged this session, so a refused grid inside a rendered
 * list logs once, not once per mount (the `reportRetiredFieldType` discipline).
 */
const reportedRetiredGridFieldKeys = new Set<string>();

/**
 * The widget-path face of the objectui#11610 retirement: what a grid field
 * carrying a retired snake_case key renders INSTEAD of the grid. The shape is
 * `RetiredFieldTombstone`'s (`../index`), this package's settled answer to an
 * entry the renderer cannot honour: an inline alert naming the keys and the
 * replacements, plus a `console.error` with the same text. Nothing is thrown,
 * so the rest of the form still draws, and nothing is silently dropped: a grid
 * drawn without the author's `allow_add: false` would look like it worked.
 * The rows are untouched, since the alert never calls `onChange`.
 */
function RetiredGridFieldKeys({ message, keys }: { message: string; keys: readonly GridFieldRetiredKey[] }) {
  React.useEffect(() => {
    if (reportedRetiredGridFieldKeys.has(message)) return;
    reportedRetiredGridFieldKeys.add(message);
    console.error(message);
  }, [message]);
  return (
    <div
      role="alert"
      data-testid="grid-field-retired-keys"
      data-retired-keys={keys.join(' ')}
      className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      {message}
    </div>
  );
}

/** The row without its {@link UNTOUCHED_NEW_ROW} mark: an edit makes it input. */
function touched(row: Row): Row {
  if (!isUntouchedNewRow(row)) return row;
  const { [UNTOUCHED_NEW_ROW]: _untouched, ...rest } = row as Row & { [UNTOUCHED_NEW_ROW]?: true };
  return rest;
}

/** A line the server already stores carries its id. */
function rowHasId(row: Row): boolean {
  return lineIdOf(row) !== undefined;
}

/**
 * The read-only face of a cell that is not text (objectstack#36043): people
 * by name, a rating as its stars, a unit code by its unit's name
 * (objectstack#44333; `row` picks the organization's own unit), an object as a
 * list draws it (objectstack#45162; `defs` is the grid's `columnFields`);
 * `null` for every other cell, which reads through `displayText`. Shared by the
 * read-only table and list mode.
 */
function readOnlyFace(
  c: GridColumn,
  value: any,
  row: Row,
  cellSource: unknown,
  defs: GridFieldWidgetProps['columnFields'],
): React.ReactNode | null {
  if (isEmptyCell(value)) return null;
  const unitField = unitCodeFieldOf(c);
  if (unitField) return <UnitCodeField value={value} onChange={() => {}} readonly field={unitField as any} dependentValues={row} />;
  if (c.type === 'user') {
    return <UserField value={value} onChange={() => {}} readonly field={{ type: 'user', multiple: c.multiple } as any} dataSource={cellSource} />;
  }
  if (c.type === 'rating') {
    return <RatingField value={Number(value)} onChange={() => {}} readonly field={{ type: 'rating', max: ratingMax(c) } as any} />;
  }
  const objectType = objectTypeOf(c, value, defs);
  return objectType ? <GridObjectValue c={c} type={objectType} value={value} defs={defs} /> : null;
}

/**
 * The `grid` field widget. A field whose metadata carries one of the retired
 * snake_case keys is refused by name ({@link RetiredGridFieldKeys}); any other
 * field draws the grid.
 */
export function GridFieldWidget(props: GridFieldWidgetProps) {
  const retired = retiredGridFieldKeysOf(props.field);
  if (retired.length > 0) {
    const message = retiredGridFieldKeysMessage((props.field as { name?: unknown } | undefined)?.name, retired);
    return <RetiredGridFieldKeys message={message} keys={retired} />;
  }
  return <GridFieldBody {...props} />;
}

function GridFieldBody({
  value,
  onChange,
  field,
  readonly,
  disabled,
  className,
  error,
  onRowExpand,
  displayMode,
  onAdd,
  lookupAutofill,
  columnCurrencies,
  columnFields,
  newRowValues,
  newRowRequiredShown,
  columnHelp,
  offGridColumns,
  fieldAccess,
  storedRows,
  linesOf,
  ...props
}: GridFieldWidgetProps) {
  // The field-level keys, read as `GridFieldMetadata` declares them and as
  // nothing else, so a read of a key the type does not declare is a compile
  // error here rather than a second, unpublished contract (objectui#11070
  // rounds 8 and 9).
  const cfg = (field || {}) as Partial<GridFieldMetadata>;
  const allColumns: GridColumn[] = cfg.columns || [];
  const rows: Row[] = Array.isArray(value) ? value : [];
  const contextRecord = props.contextRecord;
  // The one locale channel every field renderer resolves through: tenant
  // regional default → active UI language → 'en' (objectui#4468). Read here
  // and passed down, since `displayText` is a pure helper.
  const displayLocale = useDisplayLocale();
  // A `datetime` cell is drawn on the display zone's clock, so the grid draws
  // again when the host declares another zone (objectstack#42896).
  const timeZone = React.useSyncExternalStore(subscribeDisplayTimeZone, getDisplayTimeZone, getDisplayTimeZone);
  // The editable `date` / `datetime` cell's notice for a stored nonexistent
  // day (objectui#10474, objectui#10567) — the sentences `DateField` and
  // `DateTimeField` show for it too. Since objectui#11131 also the grid's own
  // default chrome: the Add button and the two empty states, English literals
  // until then. Each `defaultValue` is the `en` pack's value (held to it by
  // `pnpm check:i18n-keys`), which is what a provider-less host renders.
  // Since objectui#11145 the rest of the chrome too: the column chooser, the
  // footer total, the computed cell's tooltip and the row actions.
  const { t } = useFieldTranslation();
  const totalLabel = t('form.masterDetail.total', { defaultValue: 'Total' });
  // A file cell's text in the session language (objectui#12924): the count of
  // several files and the name of a nameless one. Bound into `displayText`
  // here, so every cell that draws its text through it — the list-mode cell,
  // the computed cell and the read-only table — takes the same words.
  const booleanWord = useBooleanValueLabel();
  const fileText = cellTextOf(t, booleanWord);
  const displayText = (c: GridColumn, value: any, locale: string, cellCurrency?: string) =>
    cellDisplayText(c, value, locale, fileText, cellCurrency);
  // The data source every people and lookup cell reads its records through
  // (objectstack#36552): the page's, with the by-id read each cell makes to
  // draw a name gathered into one `$in` read per referenced object, so a grid
  // draws its names with one read per column instead of one per line.
  // `undefined` without a page data source: the cells then resolve their own,
  // as before. The same object on every render (`lineReferenceSource` keeps
  // one per page source), so no cell sees a new source it would re-read for.
  const cellSource = lineReferenceSource(React.useContext(SchemaRendererContext)?.dataSource);
  const cellIdBase = React.useId();
  const onPaper = usePrintPage() !== null;
  // An option's condition may read the person (objectstack#46040), as on the record form.
  const predicateScope = usePredicateScope();
  const { ref: paperFrame, face: paperFace } = usePaperFace(onPaper && !!readonly);
  // The tenant default currency (ADR-0053) — the resolver's last step
  // (objectui#10355, see `columnCurrency`).
  const { currency: tenantCurrency } = useLocalization();
  // Per column AND line (objectstack#45940): it decides the stored width of a
  // computed currency cell (`computeRow`), the currency face `displayText`
  // renders, and the editable currency cell's symbol.
  const currencyOf = (c: GridColumn, line: Row) => currencyOfCell(c, line, tenantCurrency, columnCurrencies, columnFields);
  // A currency column is sized for a sign of one character. Its lines may hold
  // wider ones (`KWD`, `CHF`), which push the number's last digits out of its
  // box, so the column grows by the widest.
  const signRoomOf = (c: GridColumn): number => {
    if (c.type !== 'currency' || c.computed) return 0;
    const codes = new Set(rows.map((line) => currencyOf(c, line)));
    return Math.max(0, ...[...codes].map((code) => (currencyAdornment(c, code, displayLocale).length - 1) * SIGN_CHARACTER_PX));
  };
  const workedOut = useCallback(
    (cols: GridColumn[], line: Row, before?: Row) =>
      computeRow(cols, line, tenantCurrency, lineCurrencies(cols, line, tenantCurrency, columnCurrencies, columnFields), fieldAccess, before),
    [tenantCurrency, columnCurrencies, columnFields, fieldAccess],
  );

  const booleanColumns = React.useMemo(
    () => booleanColumnsOf(allColumns),
    [allColumns],
  );
  // List mode: rows are read-only at-a-glance; editing happens in the full form.
  const isList = displayMode === 'list' && !readonly;

  // Column visibility — a curated default-visible set with the rest revealable
  // via the column chooser (mainstream "personalize columns" pattern). Required
  // columns are always visible; nothing is ever silently dropped. The choice is
  // remembered for these lines, but not on a print page: what one person likes
  // to see on screen must not add a column to the paper others receive.
  const [extraShown, toggleColumn] = useShownColumns(onPaper ? undefined : linesOf);
  // A column whose `visibleWhen` is FALSE is not in the grid at all, so the
  // chooser does not offer it either. The one the person is in stays until they
  // leave the cell: emptying its last value must not take the cell from under
  // them (objectstack#46538).
  const [visitedColumn, setVisitedColumn] = React.useState<string | null>(null);
  const columnsHere = allColumns.filter((c) => c.name === visitedColumn || !columnIsAway(c, rows, contextRecord));
  const optionalColumns = columnsHere.filter((c) => c.defaultHidden && !c.required);
  const columns: GridColumn[] = columnsHere.filter(
    (c) => isShownByDefault(c) || extraShown.has(c.name),
  );
  const optionalShown = optionalColumns.filter((c) => extraShown.has(c.name)).length;
  // Every column an edit works out, drawn or not (objectstack#45096).
  const workedOutColumns: GridColumn[] = [
    ...columns,
    ...[...allColumns, ...(offGridColumns ?? [])].filter((c) => !columns.includes(c) && !!c.expr),
  ];

  const allowAdd = cfg.allowAdd !== false && !readonly && !disabled;
  const allowDelete = cfg.allowDelete !== false && !readonly && !disabled;
  // A duplicate IS an add, so it is offered exactly when adding is. There is
  // no key of its own: `allow_duplicate` was read here while no face declared
  // it and round 8's census of both repositories found no producer of it, so
  // it was retired under ADR-0049 (objectui#11070 round 8), keeping the
  // behaviour its default gave.
  const allowDuplicate = allowAdd;
  // Per-row "expand to full form" (mainstream hybrid: quick grid + rich form).
  const showExpand = typeof onRowExpand === 'function' && !readonly;
  // Enterprise line grids (NetSuite/SAP/Salesforce) show a line-number column,
  // always: the `show_line_numbers` switch was retired with `allow_duplicate`,
  // for the same reason (objectui#11070 round 8).
  const minRows: number = cfg.minRows ?? 0;
  const maxRows: number | undefined = cfg.maxRows;
  // The CHILD column summed into the footer: the spec's `amountField` (a placing
  // field group's `amountField` / `subforms[].amountField`), which both adapters in
  // `@object-ui/plugin-form` write here. ⚠️ Same name as the spec's
  // `totalField` on those surfaces, which is the PARENT field that receives
  // the rollup on save; the grid's key names the child column. One spelling:
  // the `amount_field` / `amountField` reads beside it are retired, round 8's
  // census having found no producer of either (objectui#11070 round 8).
  const totalField: string | undefined = cfg.totalField;
  // When set, the row's order is persisted by stamping `row[sortField] = index`
  // on every change that adds, removes or moves a row — so drag-reorder
  // survives a reload (the app adds a numeric position field and lists sort by
  // it). Without it, reorder is order-of-entry. A cell edit moves no row, so it
  // leaves every row's position as it was read (objectui#12286): renumbering
  // there wrote a position onto lines the user never touched whenever the
  // stored positions were not already 0, 1, 2, … in the order drawn (tied,
  // empty, or gapped). Where the field is a column people type in, no change
  // stamps an index: `linePositions.ts` has the rule (objectstack#46853).
  // Declared on `GridFieldMetadata`; its producer is `deriveDetail`
  // (`@object-ui/plugin-form`, through `MasterDetailForm`), which picks the
  // child object's `position` / `sort_order` / … field (objectui#11070 round 9).
  const sortField: string | undefined = cfg.sortField;
  // Drag-to-reorder is on for editable grids (off in read-only / list mode),
  // and `allowReorder: false` turns it off: the key `GridFieldMetadata`
  // declares. The undeclared `reorderable` this used to read is retired
  // (objectui#11070 round 8).
  const allowReorder = cfg.allowReorder !== false && !readonly && !disabled;

  /** The lines as last drawn. */
  const rowsRef = useRef(rows);
  /** Which line each row object is: each is drawn by it, and a late value finds its line by it (`setLateCellValue`). */
  const [lineKeys] = React.useState(() => new LineKeys());
  lineKeys.follow(rowsRef.current, rows);

  /** Hand the next rows out; `renumber: false` is a cell edit, which moves no row. */
  const emit = useCallback(
    (next: Row[], renumber = true) => {
      onChange?.(sortField && renumber
        ? next.map((r, i) => lineKeys.carry(r, { ...r, [sortField]: i }))
        : next);
    },
    [onChange, sortField, lineKeys],
  );

  /**
   * The position field when it is a column this person can type in, on a line
   * that is there or on a new one; `undefined` when the grid numbers the lines
   * itself. A column behind the chooser counts: whether somebody has it open
   * does not decide what happens to the numbers typed in it.
   */
  const typedPosition = useCallback((): string | undefined => {
    const c = allColumns.find((column) => column.name === sortField);
    if (!c || c.computed) return undefined;
    return [{}, ...rows].some((line) => !cellRulesOf(c, line, booleanColumns, contextRecord, fieldAccess).readonly) ? c.name : undefined;
  }, [allColumns, sortField, rows, booleanColumns, contextRecord, fieldAccess]);

  const blankRow = useCallback((): Row => {
    const blank: Row = {};
    for (const c of columns) blank[c.name] = null;
    // objectstack#35816 — a new line starts on the defaults the host knows,
    // so a required column with a default is filled, not flagged empty.
    return newRowValues ? { ...blank, ...newRowValues } : blank;
  }, [columns, newRowValues]);

  /**
   * Merge a field patch into a row. `rowIdx === rows.length` targets the
   * entry line an empty grid draws once the form refused it (`hasGhost`) —
   * editing it materialises a new real row. Computed columns are recomputed
   * for the touched row on every change, and a lookup or person picked under
   * another parent, or an option the line no longer offers, is emptied
   * (`dependentsEmptied`), save one this line locks
   * or one the host filled with a computed default, which follows by itself.
   */
  const applyPatch = useCallback(
    (rowIdx: number, written: Row) => {
      const isGhost = rowIdx >= rows.length;
      const held = isGhost ? blankRow() : rows[rowIdx];
      const edited = { ...held, ...written };
      const hostFilled = hostFilledCells(held);
      const patch = { ...written, ...dependentsEmptied([...allColumns, ...(offGridColumns ?? [])], held, written, (c) =>
        c.name in hostFilled || cellRulesOf(c, edited, booleanColumns, contextRecord, fieldAccess).readonly,
      { scope: predicateScope, ruled: (line) => ruleRecordOf(booleanColumns, line) }) };
      if (isGhost) {
        if (maxRows != null && rows.length >= maxRows) return;
        const position = typedPosition();
        const line = workedOut(workedOutColumns, {
          ...held,
          ...(position && { [position]: positionOfAdded(rows.map((r) => r[position]), held[position]) }),
          ...patch,
        });
        lineKeys.set(line, lineKeys.entry);
        emit([...rows, line], !position);
        return;
      }
      emit(rows.map((r, i) => (i === rowIdx ? lineKeys.carry(r, workedOut(workedOutColumns, { ...touched(r), ...patch }, r)) : r)), false);
    },
    [rows, allColumns, offGridColumns, workedOutColumns, maxRows, blankRow, emit, workedOut, booleanColumns, contextRecord, fieldAccess, lineKeys, predicateScope, typedPosition],
  );

  const applyCell = useCallback(
    (rowIdx: number, columnName: string, value: any) => {
      const row = rows[rowIdx] ?? {};
      const patch: Row = { [columnName]: value };
      if (!rowHasId(row) && newRowValues && columnName in newRowValues && sameValue(value, newRowValues[columnName])) {
        const notes = cellNotesOf(row);
        withCellNotes(patch, { ...notes, keptDefaults: [...new Set([...(notes.keptDefaults ?? []), columnName])] });
      }
      applyPatch(rowIdx, patch);
    },
    [applyPatch, rows, newRowValues],
  );

  /**
   * A lookup cell selection — set the FK id and auto-fill any sibling cells
   * whose column name matches a field on the chosen record (and isn't itself a
   * lookup/computed column). The catalog-typeahead behaviour every invoicing
   * tool has: pick a product → its unit_price / description drop into the row.
   * Opt out per column with `autofill: false`. The id comes from the lookup's
   * option and every copied field from the record handed beside it
   * (`picked.record`), so neither the text the picker built nor a record field
   * named `value` or `label` can stand for the other (objectstack#42897,
   * objectstack#43251). An authored option is no record: it copies nothing.
   *
   * The column's declared `lookupAutofill` pairs fill their targets too. Both
   * copies follow one overwrite rule (`pickMayFill`, objectstack#43252): a pick
   * fills an empty cell, or one an earlier pick filled. "An earlier pick filled
   * it" is read from the line itself (`CELL_NOTES`): what the picks on this line
   * filled in, while the lookup still holds the last pick or was emptied since.
   *
   * On a line that is not saved yet, the same-named copy also fills a cell
   * still holding the default the line started on: nobody wrote it.
   */
  // The values the last pick on each line did not copy, because the picked
  // amount is in another currency than the cell (objectstack#36249): said
  // under the line while that pick still stands and the cell still holds
  // what it held at the pick. By line key, so the note stays with its line.
  const [withheldFills, setWithheldFills] = React.useState<ReadonlyMap<string, WithheldPick>>(() => new Map());
  const applyLookupSelection = useCallback(
    (rowIdx: number, col: GridColumn, option: any, picked?: LookupPick) => {
      const line = rows[rowIdx] ?? blankRow();
      const lineKey = lineKeys.keyOf(line) ?? lineKeys.entry;
      // A cell the host filled with a computed default is nobody's input.
      const hostFilled = hostFilledCells(line);
      const row: Row = { ...line, ...Object.fromEntries(Object.keys(hostFilled).map((name) => [name, null])) };
      const record: Row = picked?.record ?? {};
      const heldId = row[col.name];
      const notes = cellNotesOf(row);
      const lastPick = notes.picks?.[col.name];
      const filled = lastPick && (heldId == null || heldId === '' || sameValue(heldId, lastPick.id)) ? lastPick.filled : {};
      const startedOn = untouchedDefaults(row, newRowValues);
      const currency = gridAutofillCurrency(columns, picked?.sourceFields, record, columnCurrencies, tenantCurrency, columnFields, row);
      const mayWrite = (name: string) => fieldAccess?.mayWrite(name, rowHasId(row) ? 'stored' : 'new') ?? true;
      const isLocked = lineLockAtPick({ columns: allColumns, columnFields, booleanColumns, storedRows, parent: contextRecord }, line, col.name, option?.value);
      const { patch: fills, withheld, copied = [] } = planLookupAutofill(columns, col, record, { pairs: lookupAutofill?.[col.name], row, filled, startedOn, mayWrite, isLocked }, currency);
      const patch: Row = { ...fills, [col.name]: option?.value };
      const { [col.name]: _reference, ...written } = fills;
      if (Object.keys(hostFilled).length > 0) {
        Object.assign(patch, { [HOST_FILLED_CELLS]: Object.fromEntries(Object.entries(hostFilled).filter(([name]) => !(name in patch))) });
      }
      withCellNotes(patch, { ...notes, picks: { ...notes.picks, [col.name]: { id: patch[col.name], filled: fillsAfterPick(filled, row, written) } } });
      setWithheldFills((prev) => {
        const said = withheld.length + copied.length > 0;
        if (!said && !prev.has(lineKey)) return prev;
        const next = new Map(prev);
        if (!said) next.delete(lineKey);
        else next.set(lineKey, { lookup: col.name, picked: patch[col.name], items: withheld, copied });
        return next;
      });
      applyPatch(rowIdx, patch);
    },
    [columns, rows, blankRow, newRowValues, lookupAutofill, applyPatch, columnCurrencies, tenantCurrency, columnFields, fieldAccess, lineKeys, allColumns, booleanColumns, contextRecord, storedRows],
  );

  /** Set a cell to an already-typed value (lookup ids, etc.) without coercion. */
  const setCellValue = useCallback(
    (rowIdx: number, columnName: string, value: any) => applyCell(rowIdx, columnName, value),
    [applyCell],
  );

  const setCell = useCallback(
    (rowIdx: number, col: GridColumn, raw: string) => {
      applyCell(rowIdx, col.name, coerce(col.type, raw));
    },
    [applyCell],
  );

  // Keyboard navigation across cells (spreadsheet-style): the table is a focus
  // grid. Enter / ArrowUp / ArrowDown move between rows in the same column;
  // Tab / Shift-Tab fall through to the browser's natural row-major order.
  // Cells carry data-cell="row-col" so we can target neighbours.
  //
  // objectstack#35507 — the grid no longer draws an empty entry line under
  // its lines, so the two keyboard paths that line carried are kept here: Add
  // moves focus into the line it appends (Tab reaches Add after the last
  // line), and Enter on the last line appends a line and moves to the same
  // column in it. The line exists only once the host hands it back in
  // `value`, so the focus waits for it (`pendingFocus`).
  const gridRef = useRef<HTMLTableElement>(null);
  const focusCell = useCallback((rowIdx: number, colIdx: number): boolean => {
    const el = gridRef.current?.querySelector<HTMLElement>(`[data-cell="${rowIdx}-${colIdx}"]`);
    if (!el) return false;
    el.focus();
    if (el instanceof HTMLInputElement) el.select();
    return true;
  }, []);
  /** The line and column to focus once the host hands an appended line back; `null` column = its first focusable cell. */
  const pendingFocus = useRef<{ rowIdx: number; colIdx: number | null } | null>(null);
  React.useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending || rows.length <= pending.rowIdx) return;
    pendingFocus.current = null;
    if (pending.colIdx != null && focusCell(pending.rowIdx, pending.colIdx)) return;
    const first = gridRef.current?.querySelector<HTMLElement>(`[data-cell^="${pending.rowIdx}-"]`);
    if (first) {
      first.focus();
      if (first instanceof HTMLInputElement) first.select();
    }
  }, [rows.length, focusCell]);

  /**
   * A removed line takes its Remove button with it, and the focus that stood
   * there: it goes to the button of the line now in that place (else the last
   * line's), or to Add when none can be removed, so the keyboard keeps its
   * place in the grid (objectstack#45503).
   */
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const removedWithFocus = useRef<number | null>(null);
  const removeButton = (rowIdx: number) =>
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-remove-line="${rowIdx}"]`);
  React.useLayoutEffect(() => {
    const removed = removedWithFocus.current;
    removedWithFocus.current = null;
    if (removed === null || document.activeElement !== document.body) return;
    const button = removeButton(Math.min(removed, rows.length - 1));
    (button && !button.disabled ? button : addButtonRef.current)?.focus();
  }, [rows.length]);

  /** The Esc snapshot of the cell being visited; see the Esc block below. */
  const cellVisit = useRef<{ key: string; rowIdx: number; row: Row; count: number } | null>(null);

  const addRow = useCallback((focusColIdx: number | null = null) => {
    if (maxRows != null && rows.length >= maxRows) return;
    pendingFocus.current = { rowIdx: rows.length, colIdx: focusColIdx };
    cellVisit.current = null;
    // objectstack#35816 — a line Add starts on the host's defaults is marked
    // untouched until its first edit (`UNTOUCHED_NEW_ROW`).
    const line: Row = newRowValues ? { ...blankRow(), [UNTOUCHED_NEW_ROW]: true } : blankRow();
    const position = typedPosition();
    if (position) line[position] = positionOfAdded(rows.map((r) => r[position]), line[position]);
    emit([...rows, line], !position);
  }, [rows, blankRow, maxRows, emit, newRowValues, typedPosition]);

  const onCellKeyDown = useCallback(
    (e: React.KeyboardEvent, rowIdx: number, colIdx: number) => {
      // objectstack#35996 — Enter and the arrows pressed while an input
      // method composes pick or move its candidate: the grid neither moves
      // nor appends a line on them.
      if (isImeKey(e)) return;
      if (e.key === 'Enter' && rowIdx === rows.length - 1 && allowAdd && !isList) {
        e.preventDefault();
        addRow(colIdx);
      } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault();
        focusCell(rowIdx + 1, colIdx);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (rowIdx > 0) focusCell(rowIdx - 1, colIdx);
      }
    },
    [focusCell, rows.length, allowAdd, isList, addRow],
  );

  /**
   * Esc in a cell takes back what this visit to the cell changed
   * (objectstack#36023): the line returns to what it held when the cell was
   * entered, its other cells included (a lookup pick's autofill), and the
   * untouched mark of a new line with it. The key stops at the grid, so a
   * form open in a dialog keeps its dialog and every other line: Esc in a
   * cell never closes it. A cell whose panel is open hands Esc to the panel,
   * which closes and writes nothing.
   *
   * Read on the window's capture phase, ahead of the dialog's own document
   * listener, which would close the dialog before any handler in the table
   * ran.
   *
   * The snapshot is held by line index, so a change to the lines themselves
   * (add, remove, duplicate, move) ends the visit: after it the same index
   * can draw another line, and putting the snapshot back would overwrite
   * that line with a removed or moved one. The line count is kept with the
   * snapshot as a second guard, for a host that replaces the lines itself.
   * (`cellVisit` is declared above `addRow`, which ends the visit too.)
   */
  const emitRef = useRef(emit);
  React.useLayoutEffect(() => {
    rowsRef.current = rows;
    emitRef.current = emit;
  });
  const cellKeyOf = (el: EventTarget | null): { key: string; rowIdx: number } | null => {
    const cell = el instanceof Element ? el.closest('[data-grid-cell]') : null;
    const key = cell?.getAttribute('data-grid-cell');
    if (!cell || !key || !gridRef.current?.contains(cell)) return null;
    return { key, rowIdx: Number(key.slice(0, key.indexOf(':'))) };
  };
  /** The column of the cell `key`, when a `visibleWhen` may take it out of the grid. */
  const conditionalColumnAt = (key: string | undefined): string | null => {
    const name = key?.slice(key.indexOf(':') + 1);
    return allColumns.some((c) => c.name === name && c.visibleWhen != null) ? name! : null;
  };
  const onGridFocus = (e: React.FocusEvent) => {
    const at = cellKeyOf(e.target);
    if (gridRef.current?.contains(e.target)) setVisitedColumn(conditionalColumnAt(at?.key));
    if (!at || cellVisit.current?.key === at.key) return;
    const row = rowsRef.current[at.rowIdx];
    cellVisit.current = row ? { key: at.key, rowIdx: at.rowIdx, row, count: rowsRef.current.length } : null;
  };
  const onGridBlur = (e: React.FocusEvent) => {
    const to = e.relatedTarget as Element | null;
    // Into a cell's own panel (portaled out of the table) is still the visit.
    if (to && (gridRef.current?.contains(to) || to.closest('[data-radix-popper-content-wrapper]'))) return;
    cellVisit.current = null;
    // The person is still in the cell when the window loses the focus, and in a
    // dialog the cell opened, as a lookup's on a phone. A dialog the grid itself
    // stands in is not that.
    const dialog = to?.closest('[role="dialog"]');
    if (e.target === document.activeElement || (dialog && !dialog.contains(gridRef.current))) return;
    setVisitedColumn(null);
  };
  // Tab has landed on `target`. A browser counts a control under the pinned
  // buttons as in view, so it is brought clear of them here ({@link LINE_ACTIONS_ROOM}).
  // ⛔ Tab only: any other key would undo a scroll the person made, and so would
  // the Tab of Ctrl+Tab or Alt+Tab, let go as the person comes back to the page.
  const onGridKeyUp = (e: React.KeyboardEvent) => {
    const el = e.target as Element;
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey || !gridRef.current?.contains(el) || el.closest('[data-line-actions]')) return;
    el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };
  const editable = !readonly && !isList;
  React.useEffect(() => {
    if (!editable) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isImeKey({ nativeEvent: e, keyCode: e.keyCode })) return;
      const at = cellKeyOf(e.target);
      if (!at) return;
      const cell = (e.target as Element).closest('[data-grid-cell]');
      if (cell?.querySelector('[aria-expanded="true"]')) return;
      e.stopPropagation();
      e.preventDefault();
      const visit = cellVisit.current;
      const current = rowsRef.current;
      if (!visit || visit.key !== at.key || visit.count !== current.length || current[visit.rowIdx] === visit.row) return;
      emitRef.current(current.map((r, i) => (i === visit.rowIdx ? visit.row : r)), false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editable]);

  /**
   * Write a value that arrives long after it was asked for: a file, once its
   * upload has ended (objectstack#45351). `line` is the row the cell was drawn
   * with when the file was picked. The value goes to that line among today's
   * lines, wherever it stands now; when the line is gone, so is its value.
   *
   * `added` holds new files for a cell that takes several. They join the files
   * the line holds now, and `value` is not read: the cell made it from what it
   * was drawn with last (objectstack#45500).
   */
  const setLateCellValue = (line: Row, isGhost: boolean, columnName: string, value: any, added?: string[]) => {
    const id = lineIdOf(line);
    const key = lineKeys.keyOf(line);
    let rowIdx = id !== undefined
      ? rows.findIndex((r) => lineIdOf(r) === id)
      : rows.findIndex((r) => key !== undefined && lineKeys.keyOf(r) === key);
    // The entry line is no row until a value makes it one.
    if (rowIdx < 0 && isGhost && key === lineKeys.entry) rowIdx = rows.length;
    if (rowIdx < 0) return;
    if (added) value = withUploadedFiles(rows[rowIdx]?.[columnName], added);
    // Esc takes back what the person did in the cell they are in, and this
    // value is not that: the snapshot takes it too.
    const visit = cellVisit.current;
    if (visit?.rowIdx === rowIdx && visit.key !== `${rowIdx}:${columnName}`) {
      visit.row = { ...touched(visit.row), [columnName]: value };
    }
    // Drawn before anything else runs: a second upload that ends, or a key
    // pressed, right after this one must find the value in the lines.
    flushSync(() => applyCell(rowIdx, columnName, value));
  };

  const removeRow = useCallback(
    (rowIdx: number) => {
      if (rows.length <= minRows) return;
      cellVisit.current = null;
      if (removeButton(rowIdx) === document.activeElement) removedWithFocus.current = rowIdx;
      emit(rows.filter((_, i) => i !== rowIdx), !typedPosition());
    },
    [rows, minRows, emit, typedPosition],
  );

  /** Duplicate a row (id stripped so the copy persists as a new record),
   *  inserted directly below the original — handy for near-identical lines. */
  const duplicateRow = useCallback(
    (rowIdx: number) => {
      if (maxRows != null && rows.length >= maxRows) return;
      const src = rows[rowIdx];
      if (!src) return;
      const { id: _i, _id: _i2, recordId: _i3, ...copy } = src as any;
      const position = typedPosition();
      if (position) copy[position] = positionOfCopy(rows.map((r) => r[position]), rowIdx);
      const next = [...rows];
      const left = { ...removedChoicesNotCopied(copy, allColumns), ...cellsNotCopied(copy, fieldAccess, newRowValues) };
      // The number that keeps the copy's place is its own, never the source's.
      if (position && fieldAccess?.leftOutOfCopy?.(position)) delete left[position];
      // A copy is a line the user made, so it is not an untouched one.
      const line = touched({ ...copy, ...left });
      next.splice(rowIdx + 1, 0, Object.keys(left).length > 0 ? workedOut([...allColumns, ...(offGridColumns ?? [])], line, src) : line);
      cellVisit.current = null;
      emit(next, !position);
    },
    [rows, maxRows, emit, allColumns, offGridColumns, newRowValues, workedOut, fieldAccess, typedPosition],
  );

  /** Move a row from one position to another (drag-to-reorder). */
  const moveRow = useCallback(
    (from: number, to: number) => {
      if (from === to || from < 0 || to < 0 || from >= rows.length || to >= rows.length) return;
      const next = [...rows];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      cellVisit.current = null;
      const position = typedPosition();
      const places = position ? positionsAfterMove(rows.map((r) => r[position]), from, to) : [];
      emit(position
        ? next.map((r, i) => (Object.is(r[position], places[i]) ? r : lineKeys.carry(r, { ...r, [position]: places[i] })))
        : next, !position);
    },
    [rows, emit, typedPosition, lineKeys],
  );
  const dragRef = useRef<number | null>(null);

  // The handlers of the grid as last drawn, behind functions that never
  // change: a line that was not drawn again still writes over today's rows.
  const handlers: LineActions = {
    setCell, setCellValue, setLateCellValue, applyLookupSelection, onCellKeyDown, duplicateRow, removeRow, moveRow,
    openRow: (rowIdx) => onRowExpand?.(rowIdx),
  };
  const handlersRef = useRef(handlers);
  React.useLayoutEffect(() => { handlersRef.current = handlers; });
  const [act] = React.useState<LineActions>(() => ({
    setCell: (...args) => handlersRef.current.setCell(...args),
    setCellValue: (...args) => handlersRef.current.setCellValue(...args),
    setLateCellValue: (...args) => handlersRef.current.setLateCellValue(...args),
    applyLookupSelection: (...args) => handlersRef.current.applyLookupSelection(...args),
    onCellKeyDown: (...args) => handlersRef.current.onCellKeyDown(...args),
    duplicateRow: (...args) => handlersRef.current.duplicateRow(...args),
    removeRow: (...args) => handlersRef.current.removeRow(...args),
    moveRow: (...args) => handlersRef.current.moveRow(...args),
    openRow: (...args) => handlersRef.current.openRow(...args),
  }));

  const hasRowActions = showExpand || allowDelete || allowDuplicate;
  const lineButtons = (showExpand ? 1 : 0) + (allowDuplicate ? 1 : 0) + (allowDelete ? 1 : 0);
  const actionColWidth = lineButtons * 34 + 12;

  const showTotal = !!totalField;
  const total = showTotal ? sumColumn(rows, totalField!) : 0;
  // The total of a number column reads with that column's decimals
  // (objectstack#44864); an amount of money keeps its plain total. The sum is
  // exact, so only computed amounts bring a residue of their own into it.
  const totalColumn = [...allColumns, ...(offGridColumns ?? [])].find((c) => c.name === totalField);
  const totalText = totalColumn?.type === 'number'
    ? gridNumberText(totalColumn, totalColumn.computed ? withoutResidue(total) : total, displayLocale)
    : total.toLocaleString(displayLocale);
  // Lines in several currencies have no one sum: each currency has its own, as
  // its lines read it (objectstack#45940).
  const sums = totalColumn?.type === 'currency'
    ? sumColumnByCurrency(rows, totalColumn.name, (line) => currencyOf(totalColumn, line))
    : undefined;
  const totalTexts = totalColumn && sums && sums.size > 1
    ? [...sums].map(([currency, sum]) => currencyText(totalColumn, sum, currency, displayLocale))
    : [totalText];
  const totalFace = totalTexts.length > 1
    ? totalTexts.map((text, i) => <span key={i} className="block whitespace-nowrap">{text}</span>)
    : totalText;
  // Align the running total under the column it sums (not blindly under the
  // last column). The label sits right-aligned immediately to its left.
  const totalColIndex = showTotal ? columns.findIndex((c) => c.name === totalField) : -1;
  // A total whose column is not drawn stands under none (objectstack#45096):
  // one cell across the table, where the label names the amount it adds.
  const totalOf = totalColumn?.label && totalColumn.label !== totalLabel ? `${totalLabel} · ${totalColumn.label}` : totalLabel;
  /** The footer total. `actionCells`: the cells a line has after its last column. */
  const totalFoot = (actionCells: number) => (
    <tfoot className="border-t border-border bg-muted/40">
      {totalColIndex < 0 ? (
        <tr>
          <td colSpan={1 + columns.length + actionCells} className="px-3 py-2 text-end">
            {/* Under no column, so it stays in view while a wide grid scrolls. */}
            <div className="sticky end-3 inline-block">
              <span className="text-xs font-medium text-muted-foreground">{totalOf}</span>
              <span className="ms-3 inline-block align-top font-medium text-foreground tabular-nums" data-testid="line-items-total">{totalFace}</span>
            </div>
          </td>
        </tr>
      ) : (
        <tr>
          <td colSpan={1 + totalColIndex} className="px-3 py-2 text-right text-xs font-medium text-muted-foreground">
            {totalLabel}
          </td>
          <td className="px-3 py-2 text-right font-medium text-foreground tabular-nums" data-testid="line-items-total">
            {totalFace}
          </td>
          {columns.length - totalColIndex - 1 > 0 && <td colSpan={columns.length - totalColIndex - 1} />}
          {actionCells > 0 && <td className={cn(LINE_ACTIONS_CELL, 'from-muted/40 to-muted/40')} />}
        </tr>
      )}
      {totalAwaitsSave(rows, totalField!) && (
        <tr>
          <td colSpan={1 + columns.length + actionCells} className="px-3 pb-2 text-end">
            <div className="sticky end-3 inline-block text-xs text-muted-foreground" data-testid="line-items-total-awaits-save">
              {t('fields.grid.totalAwaitsSave', { defaultValue: 'Lines without an amount are added to the total when you save' })}
            </div>
          </td>
        </tr>
      )}
    </tfoot>
  );

  // Column chooser — reveal/hide the optional (default-hidden) columns. Only
  // rendered when there are optional columns to manage.
  const columnChooser = optionalColumns.length > 0 ? (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1.5 text-xs text-muted-foreground"
          data-testid="line-items-columns"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          {t('table.columns', { defaultValue: 'Columns' })}
          {optionalShown > 0 && (
            <span className="rounded-full bg-primary/10 px-1.5 text-xs font-medium text-primary">
              +{optionalShown}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-2">
        <div className="px-1 pb-1.5 text-xs font-medium text-muted-foreground">
          {t('fields.grid.optionalColumns', { defaultValue: 'Optional columns' })}
        </div>
        <div className="max-h-64 space-y-0.5 overflow-y-auto">
          {optionalColumns.map((c) => {
            const id = `col-toggle-${c.name}`;
            return (
              <Label
                key={c.name}
                htmlFor={id}
                className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1.5 text-sm font-normal hover:bg-muted"
              >
                <Checkbox
                  id={id}
                  checked={extraShown.has(c.name)}
                  onCheckedChange={() => toggleColumn(c.name)}
                />
                <span className="truncate">{c.label || c.name}</span>
              </Label>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  ) : null;

  const drawnKeys = lineKeys.drawn(rows);

  // ── Read-only / view rendering ────────────────────────────────────────────
  if (readonly) {
    const cellText = (c: GridColumn, row: Row) => cellNullWord(c, row) ?? displayText(c, row[c.name], displayLocale, currencyOf(c, row));
    // On a print page a heading and a short value stay in one piece while the
    // table fits its frame (objectstack#44908, `gridPaper.ts`).
    const paper = onPaper
      ? paperSheet(cellIdBase, columns.map((c, i) => ({
          whole: staysWhole(c) || objectTypeOf(c, null, columnFields) === 'location',
          heading: c.label || c.name,
          cells: [
            ...rows.map((row, r) => {
              const objectType = objectTypeOf(c, row[c.name], columnFields);
              if (objectType && !isEmptyCell(row[c.name])) return objectPaperText(objectType, row[c.name], displayLocale);
              return c.type === 'lookup' || c.type === 'user' || unitCodeFieldOf(c)
                ? isEmptyCell(row[c.name]) ? '' : paperFace?.texts[r]?.[i] || null
                : cellText(c, row);
            }),
            ...(showTotal && i === totalColIndex ? totalTexts : []),
          ],
        })), paperFace?.sizes)
      : null;
    return (
      <div
        // No input of the field's own renders here, so this surface is the only
        // candidate for the host's name AND description (objectui#4857; the
        // objectui#3990/#4005 route). Standalone rendering hands down none of
        // the keys, so nothing is emitted and the markup is unchanged.
        {...toHostGroupProps(props, 'instead-of-the-inputs')}
        className={cn('space-y-2', className)}
      >
        {columnChooser && <div className="flex justify-end">{columnChooser}</div>}
        <div className="border border-border rounded-lg overflow-x-auto" data-testid="line-items-readonly" ref={paperFrame} {...(paper ? { [PAPER_FRAME_ATTRIBUTE]: cellIdBase } : undefined)}>
        {paper && <style>{paper}</style>}
        <table className="w-full text-sm">
          <thead className="bg-muted border-b border-border">
            <tr>
              <th className="w-10 px-2 py-2 text-right text-xs font-medium text-muted-foreground">#</th>
              {columns.map((c) => (
                <th
                  key={c.name}
                  style={{ minWidth: minWidthFor(c) }}
                  className={cn(
                    'px-3 py-2 text-xs font-medium text-muted-foreground whitespace-nowrap',
                    isNumeric(c.type) ? 'text-right' : 'text-start',
                  )}
                >
                  {c.label || c.name}
                  <ColumnHeaderHelp help={columnHelp?.[c.name]} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length + 1}
                  className="px-3 py-6 text-center text-muted-foreground"
                >
                  {t('fields.grid.noItems', { defaultValue: 'No items' })}
                </td>
              </tr>
            ) : (
              rows.map((row, rowIdx) => (
                <tr key={drawnKeys[rowIdx]}>
                  <td className="px-2 py-2 text-right text-muted-foreground tabular-nums">{rowIdx + 1}</td>
                  {columns.map((c) => (
                    <td
                      key={c.name}
                      className={cn('px-3 py-2 text-foreground', isNumeric(c.type) && 'text-right tabular-nums')}
                    >
                      {c.type === 'lookup' && row[c.name] != null && row[c.name] !== '' ? (
                        <LookupField
                          value={row[c.name]}
                          onChange={() => {}}
                          readonly
                          // `multiple` from the column, as the editable cell passes it:
                          // without it a multi-record cell's id list reads as one id
                          // and draws "undefined" (objectstack#36618).
                          field={{ reference: c.reference, displayField: c.displayField, idField: c.idField, multiple: c.multiple } as any}
                          dataSource={cellSource}
                        />
                      ) : (
                        // Every other cell reads through `displayText`, as the
                        // list-mode cell does. `String(value)` put the stored
                        // shape on screen: a raw ISO for a temporal column
                        // (objectui#3569), a select's stored value instead of
                        // its option label, and an amount ungrouped and in no
                        // locale (objectui#12915).
                        readOnlyFace(c, row[c.name], row, cellSource, columnFields) ?? cellText(c, row)
                      )}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
          {showTotal && totalFoot(0)}
        </table>
        </div>
      </div>
    );
  }

  // ── Editable rendering ──────────────────────────────────────────────────────
  // objectstack#35507 — no empty entry line is drawn under the lines. It used
  // to be, always ("start-with-one + auto-append"), directly above the Add
  // button, which does the same job: it had no actions, produced no write, and
  // users read it as a broken line they could not delete. Both followed
  // `allowAdd`, so no grid loses its way to add a line; Add and Enter on the
  // last line carry its keyboard path (see `pendingFocus`). An empty grid says
  // so and names the Add button instead.
  //
  // One state still draws the entry line: a REQUIRED grid the form refused
  // while EMPTY (`hostFailedEmpty`, below). There the line is what the
  // failure is about: its required cells carry the field's failure to
  // assistive tech on the controls a user types into to fix it (objectui#3318),
  // and the Add button, the only other control, is an action, not what is
  // invalid. Typing into it materialises a real line, as before.
  const hostFailedEmpty = !!error && rows.length === 0;
  const hasGhost = !isList && allowAdd && hostFailedEmpty && (maxRows == null || maxRows > 0);
  const entryLine = hasGhost ? blankRow() : null;
  if (entryLine) lineKeys.set(entryLine, lineKeys.entry);
  const displayRows: Row[] = entryLine ? [...rows, entryLine] : rows;
  // objectstack#41552 — the one-line hint under the grid, while any line is
  // still drawn muted as untouched.
  const hasUntouchedLine = !isList && rows.some(isUntouchedNewRow);
  const addLabel = cfg.addLabel || t('fields.grid.addLine', { defaultValue: 'Add line' });

  /**
   * FORM-level failure driving the per-CELL channel (objectui#3318).
   *
   * This widget reports validity per cell, and the container deliberately does
   * NOT take the host's `aria-invalid` (objectui#4857 — it is control-channel
   * state and the container is not a control). That left one real gap: a
   * REQUIRED grid submitted while still EMPTY fails at the form level, renders
   * its "is required" message, and marked nothing — every row was a ghost, and
   * ghosts were skipped, so assistive tech was told nothing at all. A sighted
   * user saw the red message; a screen-reader user saw no field state.
   *
   * So when the host reports a failure on an empty grid, the ghost row — the
   * entry line the user would actually type into to fix it — stops being
   * skipped and its required cells flag like any other. Deliberately narrow:
   * a POPULATED grid already marks its own empty required cells inline, so
   * this changes nothing there, and an empty grid that has NOT failed stays
   * unmarked (no premature alarm before validation runs).
   *
   * Since objectstack#35507 that entry line is drawn ONLY in this state: an
   * empty grid that has not failed draws its empty-state hint instead.
   * (`hostFailedEmpty` itself is computed above, beside `hasGhost`.)
   */

  // A line reads the header for its cells' rules alone, so without a rule an
  // edit of the header draws no line again (objectstack#46538).
  const lineHeader = columns.some(hasCellRule) ? contextRecord : undefined;
  const storedById = new Map((storedRows ?? []).map((r) => [lineIdOf(r), r] as const));
  const face: LineFace = {
    columns, booleanColumns, contextRecord: lineHeader, fieldAccess, columnCurrencies, columnFields, tenantCurrency, displayLocale, timeZone, t,
    cellSource, cellIdBase, disabled, isList, allowReorder, allowDelete, allowDuplicate, showExpand,
    canDuplicate: maxRows == null || rows.length < maxRows,
    canRemove: rows.length > minRows,
    judgesAmounts: storedRows !== undefined, hostFailedEmpty, newRowRequiredShown, dragRef, act,
  };

  // DOM pass-through (objectui#4857): the container carries the form renderer's
  // id / aria-labelledby / aria-describedby, but NOT its `name` (DOM-legal on
  // form controls only — the objectui#3291 leak) and NOT its `aria-invalid`
  // (control-channel state; this grid reports validity per CELL with its own
  // inline marks). `CheckboxesField`'s split, key for key.
  const {
    'aria-invalid': _hostAriaInvalid,
    name: _domName,
    ...groupDomProps
  } = toDomProps(props);
  // The container answers `role="group"` only when a host actually NAMED it by
  // IDREF (objectui#3961) — standalone rendering (a bare SDUI node) hands down
  // no `aria-labelledby`, emits no role, and keeps its markup unchanged.
  const isLabelledGroup = groupDomProps['aria-labelledby'] != null;

  return (
    <div
      {...groupDomProps}
      role={isLabelledGroup ? 'group' : undefined}
      className={cn('space-y-2', className)}
      data-testid="line-items"
    >
      {columnChooser && <div className="flex justify-end">{columnChooser}</div>}
      <HorizontalOverflowBox
        seam="pinned"
        className={cn('isolate border border-border rounded-lg', lineButtons > 0 && 'bg-background', LINES_SCROLLBAR, LINE_ACTIONS_ROOM[lineButtons])}
        data-line-items-scroll=""
      >
        <table ref={gridRef} className="w-full text-sm" onFocus={onGridFocus} onBlur={onGridBlur} onKeyUp={onGridKeyUp}>
          <thead className="bg-muted/60 border-b border-border">
            <tr>
              <th className={cn('px-2 py-2 text-right text-xs font-medium text-muted-foreground', allowReorder ? 'w-14' : 'w-10')}>#</th>
              {columns.map((c) => (
                <th
                  key={c.name}
                  className={cn(
                    'px-2 py-2 text-xs font-medium text-muted-foreground whitespace-nowrap',
                    isNumeric(c.type) ? 'text-right' : 'text-start',
                  )}
                  style={widthStyle(c, signRoomOf(c))}
                >
                  {c.label || c.name}
                  {c.required && !c.computed && <span className="text-destructive"> *</span>}
                  <ColumnHeaderHelp help={columnHelp?.[c.name]} />
                </th>
              ))}
              {hasRowActions && <th className={cn(LINE_ACTIONS_CELL, 'from-muted/60 to-muted/60')} style={{ width: actionColWidth }} />}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {!isList && displayRows.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length + (hasRowActions ? 1 : 0) + 1}
                  className="px-3 py-6 text-center text-muted-foreground"
                  data-testid="line-items-empty"
                >
                  {allowAdd
                    ? t('fields.grid.noItemsAddHint', {
                        label: addLabel,
                        defaultValue: 'No items yet — click “{{label}}” to begin.',
                      })
                    : t('fields.grid.noItems', { defaultValue: 'No items' })}
                </td>
              </tr>
            ) : isList && rows.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length + (hasRowActions ? 1 : 0) + 1}
                  className="px-3 py-6 text-center text-muted-foreground"
                >
                  {t('fields.grid.noItemsAddHint', {
                    label: cfg.addLabel || t('detail.add', { defaultValue: 'Add' }),
                    defaultValue: 'No items yet — click “{{label}}” to begin.',
                  })}
                </td>
              </tr>
            ) : (
              displayRows.map((row, rowIdx) => (
                <GridLine
                  key={drawnKeys[rowIdx] ?? lineKeys.entry}
                  row={row}
                  rowIdx={rowIdx}
                  isGhost={hasGhost && rowIdx === rows.length}
                  withheldPick={withheldFills.get(lineKeys.keyOf(row) ?? '')}
                  storedRow={storedById.get(lineIdOf(row))}
                  face={face}
                />
              ))
            )}
          </tbody>
          {showTotal && totalFoot(hasRowActions ? 1 : 0)}
        </table>
      </HorizontalOverflowBox>

      {!isList && (
        <RefusedColumnsNote columns={columns} lines={displayRows} context={{ fieldAccess, columnFields, isStored: rowHasId }} />
      )}

      {hasUntouchedLine && (
        <p className="px-1 text-xs text-muted-foreground" data-testid="line-items-untouched-hint">
          {t('fields.grid.untouchedHint', {
            defaultValue: 'Dimmed lines aren’t counted or saved until you edit them.',
          })}
        </p>
      )}

      {allowAdd && (
        <Button
          ref={addButtonRef}
          type="button"
          variant="outline"
          size="sm"
          className={PHONE_TOUCH_HEIGHT}
          onClick={isList && onAdd ? onAdd : () => addRow()}
          disabled={maxRows != null && rows.length >= maxRows}
          data-testid="line-items-add"
        >
          <Plus className="me-1.5 h-4 w-4" />
          {addLabel}
        </Button>
      )}
    </div>
  );
}

/** What a drawn line asks of the grid. Its members never change; each runs the grid's handler as last drawn. */
interface LineActions {
  setCell: (rowIdx: number, col: GridColumn, raw: string) => void;
  setCellValue: (rowIdx: number, columnName: string, value: any) => void;
  setLateCellValue: (line: Row, isGhost: boolean, columnName: string, value: any, added?: string[]) => void;
  applyLookupSelection: (rowIdx: number, col: GridColumn, option: any, picked?: LookupPick) => void;
  onCellKeyDown: (e: React.KeyboardEvent, rowIdx: number, colIdx: number) => void;
  duplicateRow: (rowIdx: number) => void;
  removeRow: (rowIdx: number) => void;
  moveRow: (from: number, to: number) => void;
  openRow: (rowIdx: number) => void;
}

/** What every drawn line reads beside its own row: the grid's columns, words, currencies and switches. */
interface LineFace {
  columns: GridColumn[];
  booleanColumns: readonly string[];
  /** The header, when a drawn column has a rule that may read it ({@link hasCellRule}). */
  contextRecord: Record<string, unknown> | undefined;
  fieldAccess: LineFieldAccess | undefined;
  columnCurrencies: ColumnCurrencies | undefined;
  columnFields: Readonly<Record<string, unknown>> | undefined;
  tenantCurrency: string | undefined;
  displayLocale: string;
  /** Read by the date formatters rather than by the line: another zone draws every line again. */
  timeZone: string | undefined;
  t: ReturnType<typeof useFieldTranslation>['t'];
  cellSource: unknown;
  cellIdBase: string;
  disabled: boolean | undefined;
  isList: boolean;
  allowReorder: boolean;
  allowDelete: boolean;
  allowDuplicate: boolean;
  showExpand: boolean;
  canDuplicate: boolean;
  canRemove: boolean;
  /** The host says what is stored, so a typed amount can be told from a stored one. */
  judgesAmounts: boolean;
  hostFailedEmpty: boolean;
  newRowRequiredShown: boolean | undefined;
  dragRef: React.RefObject<number | null>;
  act: LineActions;
}

interface GridLineProps {
  row: Row;
  rowIdx: number;
  /** The entry line of an empty grid the form refused (`hasGhost`). */
  isGhost: boolean;
  withheldPick: WithheldPick | undefined;
  /** The line as it is stored; `undefined` for a new one. */
  storedRow: Row | undefined;
  face: LineFace;
}

/** Equal, or arrays / plain objects whose members are, down to `depth`: a host may build its columns again on every render. */
function sameContent(a: unknown, b: unknown, depth: number): boolean {
  if (Object.is(a, b)) return true;
  if (depth === 0 || a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return false;
  const proto = Object.getPrototypeOf(a);
  if (proto !== Object.getPrototypeOf(b) || (proto !== Object.prototype && proto !== Array.prototype)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every((k) => Object.prototype.hasOwnProperty.call(b, k)
      && sameContent((a as Row)[k], (b as Row)[k], depth - 1));
}

/** The face, its columns, one column, and what that column holds. */
const FACE_DEPTH = 4;

const sameLine = (a: GridLineProps, b: GridLineProps): boolean =>
  a.row === b.row && a.rowIdx === b.rowIdx && a.isGhost === b.isGhost && a.withheldPick === b.withheldPick
  && a.storedRow === b.storedRow && sameContent(a.face, b.face, FACE_DEPTH);

/**
 * One line of the editable grid (list mode too). A key typed in one line draws
 * that line alone, however many lines the grid holds (objectstack#44856): an
 * edit hands every other line back as the same row object, and a line whose
 * row and {@link LineFace} are unchanged is not drawn again.
 *
 * It stands outside the grid's body so that all it can read is its props:
 * whatever a cell's drawing comes to depend on has to be in {@link LineFace},
 * or it does not compile. ⛔ A handler from the grid goes through
 * {@link LineActions}, never as a function closed over `rows`: a line not drawn
 * again would write over the lines as they were when it was.
 */
const GridLine = React.memo(function GridLine({ row, rowIdx, isGhost, withheldPick, storedRow, face }: GridLineProps) {
  const {
    columns, booleanColumns, contextRecord, fieldAccess, columnCurrencies, columnFields, tenantCurrency, displayLocale, t,
    cellSource, cellIdBase, disabled, isList, allowReorder, allowDelete, allowDuplicate, showExpand,
    canDuplicate, canRemove, judgesAmounts, hostFailedEmpty, newRowRequiredShown, dragRef, act,
  } = face;
  const booleanWord = useBooleanValueLabel();
  const predicateScope = usePredicateScope();
  const fileText = cellTextOf(t, booleanWord);
  const displayText = (c: GridColumn, value: any, locale: string, cellCurrency?: string) =>
    cellDisplayText(c, value, locale, fileText, cellCurrency);
  /** The sentence of a list that waits for its parent, which names the parents' columns; the form's own. */
  const chooseFirst = (c: GridColumn): string | undefined => {
    const labels = Object.values(dependsOnLabelsOf(c, columns) ?? {});
    return labels.length > 0
      ? t('fields.options.selectFirst', { fields: labels.join(t('validation.formInvalidJoiner', { defaultValue: ', ' })) })
      : undefined;
  };
  const currencyOf = (c: GridColumn, line: Row) => currencyOfCell(c, line, tenantCurrency, columnCurrencies, columnFields);
  const cellRules = (c: GridColumn, line: Row) => cellRulesOf(c, line, booleanColumns, contextRecord, fieldAccess);
  const hasRowActions = showExpand || allowDelete || allowDuplicate;
  // One key per row action, read by both its `aria-label` and its `title`
  // (objectui#11145). The two used to disagree for two of them (`Open row` /
  // `Open full form`, `Duplicate row` / `Duplicate line`); the accessible
  // name is the text kept.
  const dragLabel = t('view.dragToReorder', { defaultValue: 'Drag to reorder' });
  const openRowLabel = t('fields.grid.openRow', { defaultValue: 'Open row' });
  const duplicateRowLabel = t('fields.grid.duplicateRow', { defaultValue: 'Duplicate row' });
  const removeRowLabel = t('fields.grid.removeRow', { defaultValue: 'Remove row' });
  // A required, empty cell's text (objectui#11160): the plain cell's `title`,
  // and the `error` the lookup and file cells take. One expression for all
  // three, reading the pack's `validation.required` with the column's label
  // in `{{field}}`: the sentence the form renderer shows for a required field.
  // An address that lacks required parts names them, as the form's field does.
  const requiredCellText = (c: GridColumn, val?: unknown) => {
    const field = c.label || c.name;
    const parts = missingAddressParts(columnFields?.[c.name] as AddressFieldMetadata | undefined, val);
    if (parts.length === 0) return t('validation.required', { field, defaultValue: '{{field}} is required' });
    const partLabels: Record<string, string> = {
      street: t('fields.address.street'),
      city: t('fields.address.city'),
      state: t('fields.address.state'),
      postalCode: t('fields.address.postalCode'),
      country: t('fields.address.country'),
    };
    return t('validation.requiredParts', {
      field,
      parts: parts.map((part) => partLabels[part] ?? part).join(t('validation.formInvalidJoiner', { defaultValue: ', ' })),
      defaultValue: '{{field}} must include {{parts}}',
    });
  };

  /** Cell content: read-only display (list mode / computed columns) or an
   *  editable borderless control (spreadsheet feel).
   *
   *  `invalid` is the cell's validity, and it lands on the CONTROL this
   *  renders — the focusable element a keyboard user edits and the only one
   *  assistive tech reads a control state from (objectui#3318). The read-only
   *  branches below ignore it: list-mode and computed cells cannot be invalid
   *  (the caller's `invalid` is false for both), and a text span is exactly
   *  the wrapper the sweep forbids marking. */
  const renderCellInput = (
    c: GridColumn,
    colIdx: number,
    rowIdx: number,
    row: Row,
    invalid = false,
    refusedAmountTextId?: string,
  ) => {
    const val = row?.[c.name];
    // A readonlyWhen-TRUE cell is locked: treat like the form-wide `disabled`.
    const locked = disabled || cellRules(c, row).readonly;
    // List (form-factor) mode → read-only at-a-glance display.
    if (isList) {
      if (c.type === 'lookup' && val != null && val !== '') {
        return (
          <LookupField value={val} onChange={() => {}} readonly
            // `multiple` from the column, as in the read-only table (objectstack#36618).
            field={{ reference: c.reference, displayField: c.displayField, idField: c.idField, multiple: c.multiple } as any}
            dataSource={cellSource} />
        );
      }
      const face = readOnlyFace(c, val, row, cellSource, columnFields);
      if (face) return face;
      return (
        // Muted exactly when the text is the em dash an empty cell reads as,
        // a stored empty list included (objectstack#36552).
        <span className={cn('px-2 text-sm text-foreground', isNumeric(c.type) && 'tabular-nums', isEmptyCell(val) && 'text-muted-foreground')}>
          {cellNullWord(c, row) ?? displayText(c, val, displayLocale, currencyOf(c, row))}
        </span>
      );
    }
    // Computed column → read-only, recomputed live, formatted.
    if (c.computed) {
      return (
        <span
          className={cn('block px-2 text-sm tabular-nums', isNumeric(c.type) ? 'text-right' : 'text-start', (val == null || val === '') ? 'text-muted-foreground' : 'text-foreground')}
          title={t('fields.grid.computed', { defaultValue: 'Computed' })}
          data-computed={c.name}
        >
          {cellNullWord(c, row) ?? displayText(c, val, displayLocale, currencyOf(c, row))}
        </span>
      );
    }
    // An address is edited part by part, in a panel under the cell. A value that
    // is not an object is left to the read-only face below, which shows it.
    const objectType = objectTypeOf(c, val, columnFields);
    if (objectType === 'address' && !locked && (isEmptyCell(val) || typeof val === 'object')) {
      return (
        <GridAddressCell
          field={columnFields?.[c.name] as AddressFieldMetadata}
          value={isEmptyCell(val) ? null : val}
          onWrite={(next) => act.setCellValue(rowIdx, c.name, next)}
          error={invalid ? requiredCellText(c, val) : undefined}
          label={c.label || c.name}
          onNavKeyDown={(e) => act.onCellKeyDown(e, rowIdx, colIdx)}
          data-cell={`${rowIdx}-${colIdx}`}
        />
      );
    }
    // No other editor of the grid takes an object apart, and a text box over one
    // stores what is typed over the whole object (objectstack#45162).
    if (objectType) {
      return (
        <div className={cn('px-2 text-sm', isEmptyCell(val) ? 'text-muted-foreground' : 'text-foreground')} data-object-value={c.name}>
          {readOnlyFace(c, val, row, cellSource, columnFields) ?? '—'}
        </div>
      );
    }
    if (c.type === 'lookup') {
      return (
        <LookupField
          value={val}
          // A multi-record lookup emptied by the user writes `null`, as the
          // multi-select, tags and people cells do (objectstack#36552).
          onChange={(v: any) => act.setCellValue(rowIdx, c.name, emptyListAsNull(v))}
          dataSource={cellSource}
          onSelectRecord={(option, picked) => act.applyLookupSelection(rowIdx, c, option, picked)}
          compact
          field={{
            reference: c.reference, displayField: c.displayField, idField: c.idField, multiple: c.multiple, options: c.options, placeholder: '—',
            ...pickerKeysOf(c),
          } as any}
          dependentValues={ruleRecordOf(booleanColumns, row)}
          dependsOnLabels={dependsOnLabelsOf(c, columns)}
          disabled={locked}
          // The published `error` slot, not a hand-rolled attribute: LookupField
          // already puts `aria-invalid` on its own focusable trigger from it.
          error={invalid ? requiredCellText(c) : undefined}
        />
      );
    }
    // File / image column → a real upload control in the cell (objectui#2360),
    // not a text input: chips for uploaded files + a compact picker button.
    if (c.type === 'file') {
      return (
        <FileCell
          value={val}
          // By line, not by position: the upload ends after any number of draws.
          onChange={(v, added) => act.setLateCellValue(row, isGhost, c.name, v, added)}
          multiple={c.multiple}
          accept={Array.isArray(c.accept) && c.accept.length > 0 ? c.accept.join(',') : undefined}
          disabled={locked}
          aria-label={c.label || c.name}
          data-cell={`${rowIdx}-${colIdx}`}
          // The published `error` slot, not a hand-rolled attribute — same
          // wiring as the lookup branch above: FileCell puts `aria-invalid` on
          // its own focusable picker button from it (objectui#5431, closing
          // the one cell type #3318 left out).
          error={invalid ? requiredCellText(c) : undefined}
        />
      );
    }
    // objectstack#36023 — the option list opens under the cell, searchable,
    // and a pick writes the value; the cell keeps showing the label meanwhile.
    if (c.type === 'select') {
      const ruled = ruleRecordOf(booleanColumns, row);
      const { options: offered, gated, dependsOnFields } = optionsOffered(c, ruled, predicateScope);
      const listed = (c.options || []).filter((o) => offered.some((other) => other === o)
        // A removed option stays on the line that holds it (objectstack#45521).
        || (!gated && isOptionWithdrawn(o as { visibleWhen?: unknown }) && String(o.value) === String(val)));
      return (
        <GridSelectCell
          options={listed.map((o) => ({ value: String(o.value), label: o.label }))}
          valueLabel={isEmptyCell(val) ? undefined : displayText(c, val, displayLocale)}
          empty={gated
            ? <OptionsEmptyState gated emptyHint={chooseFirst(c)} dependsOnFields={dependsOnFields} testId="line-items-select-empty" className="border-0 bg-transparent" />
            : undefined}
          value={val}
          onPick={(v) => act.setCell(rowIdx, c, v)}
          disabled={locked}
          invalid={invalid}
          label={c.label || c.name}
          onNavKeyDown={(e) => act.onCellKeyDown(e, rowIdx, colIdx)}
          data-cell={`${rowIdx}-${colIdx}`}
        />
      );
    }
    // objectstack#36043 — multi-select, tags and people open the face the
    // main list's cell editor draws, in a panel under the cell; the cell keeps
    // drawing its value meanwhile.
    if (c.type === 'multiselect' || c.type === 'tags') {
      const held: string[] = Array.isArray(val) ? val.map(String) : isEmptyCell(val) ? [] : [String(val)];
      const Face = c.type === 'multiselect' ? MultiSelectField : TagsField;
      return (
        <GridPanelCell<string[]>
          value={held}
          onWrite={(next) => act.setCellValue(rowIdx, c.name, emptyListAsNull(next))}
          display={
            <span className={cn('truncate', held.length === 0 && 'text-muted-foreground')}>
              {displayText(c, held, displayLocale)}
            </span>
          }
          disabled={locked}
          invalid={invalid}
          label={c.label || c.name}
          onNavKeyDown={(e) => act.onCellKeyDown(e, rowIdx, colIdx)}
          data-cell={`${rowIdx}-${colIdx}`}
          panelTestId={`line-items-${c.type}-panel`}
        >
          {({ draft, setDraft }) => (
            <Face
              inCell
              value={draft}
              onChange={(next: string[]) => setDraft(next)}
              field={{ name: c.name, type: c.type, options: c.options, dependsOn: pickerKeysOf(c).dependsOn } as any}
              {...(c.type === 'multiselect' ? { dependentValues: optionRecordOf(c, ruleRecordOf(booleanColumns, row)), emptyHint: chooseFirst(c) } : {})}
            />
          )}
        </GridPanelCell>
      );
    }
    if (c.type === 'user') {
      const field = { name: c.name, type: 'user', label: c.label, multiple: c.multiple, ...pickerKeysOf(c) } as any;
      return (
        <GridPanelCell<any>
          value={val ?? null}
          onWrite={(next) => act.setCellValue(rowIdx, c.name, emptyListAsNull(next))}
          display={readOnlyFace(c, val, row, cellSource, columnFields) ?? <span className="text-muted-foreground">—</span>}
          disabled={locked}
          invalid={invalid}
          label={c.label || c.name}
          onNavKeyDown={(e) => act.onCellKeyDown(e, rowIdx, colIdx)}
          data-cell={`${rowIdx}-${colIdx}`}
          panelTestId="line-items-user-panel"
        >
          {({ draft, setDraft, commit }) => (
            <UserField inCell value={draft} onChange={(next: any) => setDraft(next)} onCommit={commit} field={field} dataSource={cellSource}
              dependentValues={ruleRecordOf(booleanColumns, row)} dependsOnLabels={dependsOnLabelsOf(c, columns)} />
          )}
        </GridPanelCell>
      );
    }
    // A unit code is chosen, not typed: the record form's unit list, in a panel
    // under the cell (objectstack#44333).
    const unitField = unitCodeFieldOf(c);
    if (unitField) {
      return (
        <GridUnitCell
          field={unitField}
          value={val}
          row={row}
          onWrite={(code) => act.setCellValue(rowIdx, c.name, code)}
          disabled={locked}
          invalid={invalid}
          label={c.label || c.name}
          onNavKeyDown={(e) => act.onCellKeyDown(e, rowIdx, colIdx)}
          data-cell={`${rowIdx}-${colIdx}`}
        />
      );
    }
    // A check cell is a checkbox: a click or Space toggles it (objectstack#36043).
    if (c.type === 'boolean') {
      return (
        <div className="flex h-8 items-center justify-center">
          <Checkbox
            data-cell={`${rowIdx}-${colIdx}`}
            aria-label={c.label || c.name}
            aria-invalid={invalid || undefined}
            checked={val === true || BOOLEAN_READINGS.get(val) === true}
            onCheckedChange={(checked) => act.setCellValue(rowIdx, c.name, checked === true)}
            onKeyDown={(e) => act.onCellKeyDown(e, rowIdx, colIdx)}
            disabled={locked}
          />
        </div>
      );
    }
    // A rating is set in place: a click on a star, or a digit key on the
    // cell (0 clears), as in the main list (objectstack#36023, #36043).
    if (c.type === 'rating') {
      const max = ratingMax(c);
      return (
        <div
          data-cell={`${rowIdx}-${colIdx}`}
          tabIndex={-1}
          aria-label={c.label || c.name}
          aria-invalid={invalid || undefined}
          className="flex h-8 items-center outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
          onKeyDown={(e) => {
            if (!locked && /^[0-9]$/.test(e.key) && Number(e.key) <= max) {
              e.preventDefault();
              act.setCellValue(rowIdx, c.name, e.key === '0' ? null : Number(e.key));
              return;
            }
            act.onCellKeyDown(e, rowIdx, colIdx);
          }}
        >
          <RatingField
            inCell
            value={isEmptyCell(val) ? 0 : Number(val)}
            onChange={(next: number) => act.setCellValue(rowIdx, c.name, next)}
            field={{ type: 'rating', max } as any}
            disabled={locked}
            error={invalid ? requiredCellText(c) : undefined}
          />
        </div>
      );
    }
    // The editable currency cell shows the SAME symbol its display face does
    // (objectui#10355) — `currencyAdornment`, never a default `¥`.
    // A locked amount nobody set reads its word in the box, without a
    // currency sign beside it. A cell that takes typing stays blank.
    const nullWord = locked && isNumeric(c.type) ? cellNullWord(c, row) : undefined;
    const adornment = c.type === 'currency' && nullWord === undefined ? currencyAdornment(c, currencyOf(c, row), displayLocale) : '';
    // A `date` or `datetime` cell holding a value written on a day that does
    // not exist (objectui#10474, objectui#10567): its control can paint that
    // only blank — the `date` control sanitises the verbatim day
    // `toDateInputValue` keeps, so it is handed `""` below, as the `datetime`
    // adapter already does — so the
    // control is marked invalid, its description naming the stored string.
    // Nothing is written until the user picks a new value — the same face
    // `DateField` / `DateTimeField` give it.
    const impossibleDay = (c.type === 'date' || c.type === 'datetime') && isImpossibleStoredDay(val);
    const noticeId = impossibleDay ? `${cellIdBase}-impossible-${rowIdx}-${colIdx}` : undefined;
    const impossibleText = impossibleDay
      ? t(c.type === 'date' ? 'fields.date.impossibleDay' : 'fields.dateTime.impossibleDay', { value: String(val) })
      : null;
    // objectstack#36023 — a date or date-time cell is still typed into, and
    // its calendar opens under the cell on arrival. The stored-day notice
    // reads at the top of that calendar, and stays the control's description
    // (out of sight in the cell, so the row keeps its height).
    if (c.type === 'date' || c.type === 'datetime') {
      return (
        <>
          <GridDateCell
            kind={c.type}
            data-cell={`${rowIdx}-${colIdx}`}
            aria-label={c.label || c.name}
            aria-invalid={invalid || impossibleDay || undefined}
            aria-describedby={noticeId}
            title={impossibleText ?? undefined}
            onKeyDown={(e) => act.onCellKeyDown(e, rowIdx, colIdx)}
            className={cn(GRID_CELL_CONTROL_CLASS, PHONE_TOUCH_HEIGHT)}
            nativeValue={c.type === 'date' ? (impossibleDay ? '' : toDateInputValue(val)) : toDateTimeInputValue(val)}
            onNativeChange={(next) => act.setCell(rowIdx, c, next)}
            notice={impossibleText}
            disabled={locked}
          />
          {impossibleDay && (
            <span id={noticeId} className="sr-only" data-testid={`line-items-impossible-day-${rowIdx}-${c.name}`}>
              {impossibleText}
            </span>
          )}
        </>
      );
    }
    // A text cell floats right over its neighbours while its text is longer
    // than the column (objectstack#36023); numbers and times keep their box.
    const CellInput = !c.type || c.type === 'text' ? GrowingCellInput : Input;
    // objectstack#44864: while a number is not typed in, its cell shows the
    // text every read-only face shows, drawn over the box. The box keeps the
    // number itself, which is what is typed over and what assistive
    // technology reads; a share of 1 is typed in points, as in the record form.
    const typed = isNumeric(c.type) ? gridNumberTyped(c, val) : val != null ? String(val) : '';
    const restText = c.type === 'number' && typeof typed === 'number' ? displayText(c, val, displayLocale) : null;
    return (
      <CellAdornment adornment={adornment}>
        {(insetClass) => (<>
          <CellInput
            data-cell={`${rowIdx}-${colIdx}`}
            aria-invalid={invalid || undefined}
            aria-describedby={refusedAmountTextId}
            onKeyDown={(e) => act.onCellKeyDown(e, rowIdx, colIdx)}
            className={cn(
              GRID_CELL_CONTROL_CLASS,
              PHONE_TOUCH_HEIGHT,
              insetClass,
              isNumeric(c.type) && 'text-right tabular-nums',
              // No spinner, as in a list's cell: it would lie on the number, or
              // take the room of the word (objectstack#46047).
              (c.type === 'number' || nullWord !== undefined) && '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
              restText !== null && 'peer [&:not(:focus)]:text-transparent',
              nullWord !== undefined && 'text-ellipsis',
            )}
            type={c.type === 'time' ? 'time' : isNumeric(c.type) ? 'number' : 'text'}
            step={isNumeric(c.type) ? c.step ?? 'any' : undefined}
            aria-label={c.label || c.name}
            // `time` reads and writes `HH:mm[:ss]`, the stored shape, both ways;
            // the date types read through their adapters above (objectui#3566).
            value={typed}
            placeholder={nullWord}
            title={nullWord}
            onChange={(e) => act.setCell(rowIdx, c, c.type === 'number' ? gridNumberStored(c, e.target.value) : e.target.value)}
            disabled={locked}
          />
          {restText !== null && (
            <span
              aria-hidden="true"
              data-testid={`line-items-number-${rowIdx}-${c.name}`}
              className="pointer-events-none absolute inset-0 flex items-center justify-end truncate px-2 pt-0.5 text-sm tabular-nums peer-focus:hidden peer-disabled:opacity-50"
            >
              {restText}
            </span>
          )}
        </>)}
      </CellAdornment>
    );
  };

  const reorderable = allowReorder && !isGhost && !isList;
  // objectstack#36249 — the values this line's pick did not copy,
  // while the pick stands and the cell still holds what it held.
  // objectstack#36412 (ruling 「保留金额并提示」) — each judged
  // against the line's currency now, and each amount the pick
  // copied, still held, named with the code it was copied under
  // once the line's differs. A currency change writes no amount.
  // objectstack#41552 — a line started on its defaults and not
  // edited yet is left out of the total and the save
  // (`isUntouchedNewRow`), so its cells read muted until its
  // first edit takes the mark off; the hint under the grid
  // says why. What is counted or stored does not change here.
  const untouched = !isGhost && !isList && isUntouchedNewRow(row);
  const pickStands =
    !!withheldPick && !isList && String(row[withheldPick.lookup] ?? '') === String(withheldPick.picked ?? '');
  const lineCurrencyNow = pickStands
    ? gridAutofillCurrency(columns, undefined, undefined, columnCurrencies, tenantCurrency, columnFields, row)
    : undefined;
  // objectstack#48064 — the amounts of this line with more decimal places than
  // its currency has: marked on their cells, said under the line, and what the
  // host's save waits for.
  const refusedAmounts = judgesAmounts && !isGhost
    ? lineAmountRefusals({
        columns, rows: [row], storedRows: storedRow && [storedRow], tenantCurrency, columnCurrencies, columnFields, fieldAccess, t,
      })
    : [];
  const refusedAmountId = (field: string) => `${cellIdBase}-amount-${rowIdx}-${field}`;
  const withheldShown = pickStands
    ? withheldPick.items
        .filter((w) => withheldStillStands(w, row[w.target]))
        .map((w) => withheldAutofillNow(w, lineCurrencyNow?.targetCurrency(w.target), tenantCurrency))
    : [];
  const copiedShown = pickStands
    ? withheldPick.copied.flatMap((c) => {
        const now = copiedAutofillNow(c, row[c.target], lineCurrencyNow?.targetCurrency(c.target), tenantCurrency);
        return now ? [{ item: c, now }] : [];
      })
    : [];
  return (
    <>
    <tr
      className={cn('group', !isGhost && 'hover:bg-muted/30')}
      data-untouched={untouched ? '' : undefined}
      {...(allowReorder && !isGhost
        ? {
            onDragOver: (e: React.DragEvent) => { if (dragRef.current != null) e.preventDefault(); },
            onDrop: (e: React.DragEvent) => {
              e.preventDefault();
              if (dragRef.current != null) { act.moveRow(dragRef.current, rowIdx); dragRef.current = null; }
            },
          }
        : {})}
    >
      <td className="px-1 py-1 text-right align-middle text-xs text-muted-foreground tabular-nums">
        <span className="inline-flex items-center justify-end gap-0.5">
          {reorderable && (
            <span
              draggable
              onDragStart={() => { dragRef.current = rowIdx; }}
              onDragEnd={() => { dragRef.current = null; }}
              className="cursor-grab text-muted-foreground/40 opacity-0 transition-opacity group-hover:opacity-100"
              title={dragLabel}
              aria-label={dragLabel}
              data-testid={`line-items-drag-${rowIdx}`}
            >
              <GripVertical className="h-3.5 w-3.5" />
            </span>
          )}
          <span className={cn(isGhost && 'opacity-30', untouched && 'opacity-60')}>{rowIdx + 1}</span>
        </span>
      </td>
      {columns.map((c, colIdx) => {
        // Inline validation: a required, non-computed cell that's
        // empty flags red in place. The "required" verdict honors
        // a column's `requiredWhen` CEL rule (B2), evaluated
        // against the row + parent header.
        //
        // The ghost row joins in only when the FORM said this
        // grid failed while empty (objectui#3318) — see
        // `hostFailedEmpty`.
        const required = cellRules(c, row).required;
        // objectstack#35816 — a new line waits for the host's
        // word before it reads red; a stored line does not.
        // objectstack#35940 — a line Add started on its defaults
        // and nobody edited never reads red: the save skips it
        // and says so, so there is nothing in it to fix.
        const newRowWaits =
          (newRowRequiredShown === false && !isGhost && !rowHasId(row)) ||
          isUntouchedNewRow(row);
        // An address someone started is judged by its parts, on a new line
        // too: what it lacks is a part left out, not a cell not reached yet.
        const lacksParts =
          objectTypeOf(c, row[c.name], columnFields) === 'address' &&
          missingAddressParts(columnFields?.[c.name] as AddressFieldMetadata, row[c.name]).length > 0;
        const refusedAmount = isList ? undefined : refusedAmounts.find((r) => r.field === c.name);
        const invalid = !!refusedAmount ||
          (!isGhost || hostFailedEmpty) &&
          !isList &&
          !c.computed &&
          (lacksParts ? !isUntouchedNewRow(row) : !newRowWaits && required && isEmptyCell(row[c.name]));
        // objectstack#45310 — why the cell is grey. It outranks "is required":
        // this person cannot fill it either way.
        const refusedText = !isList && isRefusedCell(c, row, { fieldAccess, columnFields, isStored: rowHasId })
          ? t('grid.readOnlyReason.noFieldPermission', { defaultValue: 'You don\'t have permission to edit this field.' })
          : undefined;
        return (
          <td
            key={c.name}
            // NOTE: `aria-invalid` belongs on the cell's CONTROL,
            // not here. A `td` is not focusable, and assistive
            // tech reads a control's validity from the control —
            // marking the wrapper is the move the registry sweep
            // exists to forbid (objectui#3318 / #5223). The td
            // keeps the VISUAL ring and the test hook; the state
            // travels with `invalid` into `renderCellInput`.
            title={refusedText ?? refusedAmount?.message ?? (invalid ? requiredCellText(c, row[c.name]) : undefined)}
            data-testid={invalid ? `line-items-invalid-${rowIdx}-${c.name}` : undefined}
            data-grid-cell={`${rowIdx}:${c.name}`}
            className={cn(
              'border-e border-border/40 px-1 py-0.5 align-middle last:border-e-0',
              isList && 'px-2 py-1.5',
              invalid && 'bg-destructive/5 ring-1 ring-inset ring-destructive/50',
              untouched && 'opacity-60',
            )}
          >
            {renderCellInput(c, colIdx, rowIdx, row, invalid, refusedAmount && refusedAmountId(c.name))}
            {refusedText && <span className="sr-only">{refusedText}</span>}
          </td>
        );
      })}
      {hasRowActions && (
        <td
          className={cn(LINE_ACTIONS_CELL, 'px-1 py-0.5 align-middle whitespace-nowrap', !isGhost && 'group-hover:from-muted/30 group-hover:to-muted/30')}
          data-line-actions=""
        >
          <div className="flex items-center justify-center gap-0.5">
            {!isGhost && showExpand && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn('h-8 w-8 text-muted-foreground hover:text-foreground', PHONE_TOUCH_SQUARE)}
                aria-label={openRowLabel}
                title={openRowLabel}
                data-testid={`line-items-expand-${rowIdx}`}
                onClick={() => act.openRow(rowIdx)}
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </Button>
            )}
            {!isGhost && allowDuplicate && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                // Always visible (not hover-revealed): row actions must be
                // discoverable and reachable on touch/coarse-pointer devices,
                // which have no hover. The action column width is reserved
                // regardless, so this adds no layout shift.
                className={cn('h-8 w-8 text-muted-foreground hover:text-foreground', PHONE_TOUCH_SQUARE)}
                aria-label={duplicateRowLabel}
                title={duplicateRowLabel}
                data-testid={`line-items-duplicate-${rowIdx}`}
                onClick={() => act.duplicateRow(rowIdx)}
                disabled={disabled || !canDuplicate}
              >
                <Copy className="h-3.5 w-3.5" />
              </Button>
            )}
            {!isGhost && allowDelete && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                // Always visible — see the duplicate button above.
                className={cn('h-8 w-8 text-muted-foreground hover:text-destructive', PHONE_TOUCH_SQUARE)}
                aria-label={removeRowLabel}
                data-testid={`line-items-remove-${rowIdx}`}
                data-remove-line={rowIdx}
                onClick={() => act.removeRow(rowIdx)}
                disabled={disabled || !canRemove}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        </td>
      )}
    </tr>
    {refusedAmounts.length > 0 && (
      <tr data-testid={`line-items-amount-refused-${rowIdx}`}>
        <td />
        <td
          colSpan={columns.length + (hasRowActions ? 1 : 0)}
          className="px-2 pb-1.5 pt-0 text-xs text-destructive"
          role="status"
        >
          {/* Stays in sight where a phone scrolls the table sideways to the amount. */}
          <div className="sticky start-2 w-fit max-w-[70vw]">
            {refusedAmounts.map(({ field, message }) => <p key={field} id={refusedAmountId(field)}>{message}</p>)}
          </div>
        </td>
      </tr>
    )}
    {withheldShown.length > 0 && (
      <tr data-testid={`line-items-autofill-withheld-${rowIdx}`}>
        <td />
        <td
          colSpan={columns.length + (hasRowActions ? 1 : 0)}
          className="px-2 pb-1.5 pt-0 text-xs text-muted-foreground"
          role="status"
        >
          {withheldShown.map((w) => {
            const target = columns.find((x) => x.name === w.target);
            return (
              <p key={w.target} data-withheld-target={w.target}>
                {withheldAutofillMessage(w, target?.label || w.target, t, displayLocale)}
              </p>
            );
          })}
        </td>
      </tr>
    )}
    {copiedShown.length > 0 && (
      <tr data-testid={`line-items-autofill-copied-${rowIdx}`}>
        <td />
        <td
          colSpan={columns.length + (hasRowActions ? 1 : 0)}
          className="px-2 pb-1.5 pt-0 text-xs text-muted-foreground"
          role="status"
        >
          {copiedShown.map(({ item, now }) => (
            <p key={item.target} data-copied-target={item.target}>
              {copiedAutofillMessage(item, now, columns.find((x) => x.name === item.target)?.label || item.target, t, displayLocale)}
            </p>
          ))}
        </td>
      </tr>
    )}
    </>
  );
}, sameLine);
