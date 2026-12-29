/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { 
  cn, 
  Card, 
  CardHeader, 
  CardTitle, 
  CardContent, 
  Collapsible, 
  CollapsibleTrigger, 
  CollapsibleContent,
  Button,
  EmptyValue,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  useIsMobile,
  LazyIcon,
  Skeleton,
} from '@object-ui/components';
import { ChevronDown, ChevronRight, ChevronUp, Copy, Check, Eye, EyeOff, Pencil, SquarePen } from 'lucide-react';
import {
  SchemaRenderer,
  toRenderableSchema,
  useInlineEdit,
  usePrintPage,
  usePredicateScope,
  useRecordContext,
  useRecordPagePreferences,
} from '@object-ui/react';
import { fieldReadOnlyByHand, resolveFieldAffordance, isDeadlineSettled, nullLabelOf, withObjectUnitCode } from '@object-ui/core';
import { withHomeAmountSource } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import {
  BooleanCellRenderer,
  getCellRenderer,
  resolveCellRendererType,
  useBooleanValueLabel,
  resolveRecordPointer,
  RECORD_POINTER_CARD_TYPE,
  coerceToSafeValue,
  FormulaCellRenderer,
  FormulaField,
  SummaryField,
  TextAreaField,
  CodeField,
  ObjectField,
  TextCellRenderer,
  TextField,
  ReferenceChipContext,
} from '@object-ui/fields';
import type { DetailViewSection as DetailViewSectionType, DetailViewField, FieldMetadata } from '@object-ui/types';
import { applyDetailAutoLayout, inferDetailColumns, isWideDetailField, isWideFieldType } from './autoLayout';
import { RecordFormOpenerContext } from './recordFormOpener';
import { useDetailTranslation } from './useDetailTranslation';
import { useSafeFieldLabel } from '@object-ui/react';
import { NON_EDITABLE_SYSTEM_FIELDS } from './systemFields';
import { fieldRowPartId, InlineFieldInput } from './InlineFieldInput';
import { FieldInPlaceEditor, isToggleFieldType, type FieldInPlaceWriter } from './FieldInPlaceEditor';
import { FieldHistoryButton, fieldHistoryOffered } from './FieldHistory';
import { headerColorClass } from './headerColor';
import { holdsLargeImages, LargeImages } from './LargeImages';
import { DetailsColumnCapContext, framelessSectionColumns, useDefaultRecordPage } from './defaultRecordPage';
import { fieldRowHasContent, hasCellValue, recordFieldValue } from './emptiness';
import { ProvisionalRecordContext, provisionalPending } from './provisionalRecord';
import { RecordPageProvenanceContext } from './recordPageProvenance';
import { useReportBodyFields } from './recordBodyFields';
import { useRecordFieldList, useReportEmptyFields } from './recordFieldList';
import {
  enrichDetailField,
  isComputedDetailField,
  isEditInFormDetailFieldType,
  isInlineExcludedDetailFieldType,
  isMaskedDetailFieldType,
} from './fieldEnrichment';

/**
 * Section-header icon. `fieldGroups[].icon` declares a Lucide name (spec),
 * so ASCII-identifier-ish values render as the real icon; anything else
 * (emoji / CJK text from hand-authored sections that predate the spec key)
 * keeps the historical text rendering instead of degrading to the generic
 * fallback icon.
 */
const SectionIcon: React.FC<{ name: string }> = ({ name }) => {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(name)) {
    return <span className="text-muted-foreground">{name}</span>;
  }
  return <LazyIcon name={name} className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />;
};

/**
 * Compute responsive col-span classes so that col-span never exceeds the
 * visible column count at each Tailwind breakpoint.
 *
 * For columns=1: no span class (always single column)
 * For columns=2: md:col-span-{min(span,2)}
 * For columns=3: md:col-span-{min(span,2)} lg:col-span-{min(span,3)}
 * For columns>=4: …lg:col-span-{min(span,3)} xl:col-span-{min(span,4)}
 *
 * Mirrors the grid's breakpoint ladder (md→2, lg→3, xl→4) so a wide field
 * never spans more cells than exist at any breakpoint (objectui#2578).
 */
export function getResponsiveSpanClass(span: number | undefined, columns: number): string {
  if (!span || span <= 1 || columns <= 1) return '';

  if (columns === 2) {
    return span >= 2 ? 'md:col-span-2' : '';
  }

  if (columns === 3) {
    if (span === 2) return 'md:col-span-2';
    if (span >= 3) return 'md:col-span-2 lg:col-span-3';
    return '';
  }

  // columns >= 4: grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4
  if (span === 2) return 'md:col-span-2';
  if (span === 3) return 'md:col-span-2 lg:col-span-3';
  if (span >= 4) return 'md:col-span-2 lg:col-span-3 xl:col-span-4';

  return '';
}

/** The frameless grid's columns by its column count, opened by container width. */
const FRAMELESS_GRID_COLUMNS: Record<1 | 2 | 3, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 @xl:grid-cols-2',
  3: 'grid-cols-1 @xl:grid-cols-2 @4xl:grid-cols-3',
};

/**
 * A wide field's span on the frameless grid: the same container widths the
 * grid opens its columns at, never more cells than the grid draws.
 */
export function framelessSpanClass(span: number | undefined, columns: 1 | 2 | 3): string {
  if (!span || span <= 1 || columns <= 1) return '';
  if (columns === 2 || span === 2) return '@xl:col-span-2';
  return '@xl:col-span-2 @4xl:col-span-3';
}

/**
 * The `onChange` a read display is handed. The `readonly` branches of
 * `TextAreaField` and `TextField`, and the read-only `FormulaField` and
 * `SummaryField`, render no control and never call it; the widget contract
 * requires the slot.
 */
const ignoreReadOnlyChange = (): void => {};

/**
 * The inline-edit pencil beside a field. A real Tab stop, revealed on keyboard
 * focus as well as on hover (objectstack#25883); a touch screen has no hover,
 * so there it is always drawn, and below `sm` it is a 44 px target
 * (objectstack#29071).
 */
const PENCIL_CLASS =
  'h-6 w-6 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 transition-opacity shrink-0';

/**
 * The field list draws no pencil (objectstack#36147): a click or a tap on the
 * value is the way in, and the button stays only as the keyboard's way in,
 * drawn while it has focus.
 */
const FIELD_LIST_PENCIL_CLASS = 'sr-only h-px w-px focus-visible:not-sr-only focus-visible:h-6 focus-visible:w-6 shrink-0';

/** What a section reports while it draws no row of the page's record. */
const NO_REPORTED_FIELDS: readonly string[] = [];

/**
 * Whether a key pressed on a copy-on-activate row is the ROW's own activation
 * (objectui#12569): Enter or Space, aimed at the row itself.
 *
 * The row is a `role="button"` with its own tab stop, but its value cell can
 * draw focusable content of its own: a lookup's link to the referenced record,
 * the record-pointer card's links, the row's hover copy button. A key pressed
 * on any of those bubbles to the row's handler, and a `preventDefault` there
 * cancels the descendant's own activation, so Enter on a link inside the row
 * copied the row's raw value instead of following the link.
 *
 * So the row acts only when the event's target IS the row. A key aimed at
 * anything inside it is left to that element: no `preventDefault`, no copy. A
 * link opens; the hover copy button still copies, through its own click.
 *
 * Both row shapes (the mobile grouped-inset row and the default row) read this
 * one predicate. ⛔ Not a `stopPropagation` on each link instead: that fixes
 * one descendant kind at a time and leaves the next one cancelled.
 */
/**
 * Whether a click on a field row belongs to something inside the value — a
 * link, a button, a control — or ends a text selection the reader is making,
 * rather than to the row (objectstack#36147: the row's click enters edit).
 */
function clickBelongsElsewhere(e: React.MouseEvent<HTMLElement>): boolean {
  const target = e.target instanceof Element ? e.target : null;
  const control = target?.closest('a, button, input, textarea, select, [role="button"], [role="link"], [role="checkbox"]');
  if (control && control !== e.currentTarget && e.currentTarget.contains(control)) return true;
  const selection = typeof window !== 'undefined' ? window.getSelection?.() : null;
  return !!selection && !selection.isCollapsed && !!selection.anchorNode && e.currentTarget.contains(selection.anchorNode);
}

function isRowActivationKey(e: React.KeyboardEvent<HTMLElement>): boolean {
  if (e.target !== e.currentTarget) return false;
  return e.key === 'Enter' || e.key === ' ';
}

export interface VirtualScrollOptions {
  /** Enable virtual scrolling for large field sets */
  enabled?: boolean;
  /** Height of each field row in px (default: 60) */
  itemHeight?: number;
  /** Number of fields to render in the initial batch before revealing all (default: 20) */
  batchSize?: number;
}

export interface DetailSectionProps {
  section: DetailViewSectionType;
  data?: any;
  className?: string;
  /** Object schema from DataSource for field type enrichment */
  objectSchema?: any;
  /** Object name for i18n field label resolution */
  objectName?: string;
  /** Whether inline editing is active */
  isEditing?: boolean;
  /** Callback when a field value changes during inline editing */
  onFieldChange?: (field: string, value: any) => void;
  /**
   * Enter inline-edit mode focused on a specific field — wired to the per-field
   * double-click / hover-pencil affordances. Supplied ONLY when the record is
   * inline-editable (object lifecycle + permission gated upstream), so its
   * presence is what surfaces those affordances.
   */
  onEnterInlineEdit?: (fieldName: string) => void;
  /** Field to auto-focus when inline edit is entered from a field. */
  autoFocusField?: string | null;
  /** DataSource used by reference (lookup/master_detail/user) widgets during inline editing */
  dataSource?: any;
  /** Virtual scrolling configuration for sections with many fields */
  virtualScroll?: VirtualScrollOptions;
}

export const DetailSection: React.FC<DetailSectionProps> = ({
  section,
  data,
  className,
  objectSchema,
  objectName,
  isEditing = false,
  onFieldChange,
  onEnterInlineEdit,
  autoFocusField,
  dataSource,
  virtualScroll,
}) => {
  const [collapsedState, setIsCollapsed] = React.useState(section.defaultCollapsed ?? false);
  // objectui#11958 — on a page that declares `print`, a collapsible section
  // draws open: Radix unmounts a closed section's content, so a section
  // collapsed on screen never reaches paper, and `record:details` is in the
  // printable block subset because it prints every field it declares. Off a
  // print page the toggle is unchanged. Read once, above every early return:
  // the empty-field heuristic below reads the same answer (objectui#12717).
  const isPrintPage = usePrintPage() !== null;
  const isCollapsed = !isPrintPage && collapsedState;
  // objectstack#27055 — on the synthesized default record page a section is
  // drawn frameless: a title, a hairline and the field grid, no card. Paper
  // keeps the card face (objectui#12732), so a print page never takes it.
  const frameless = useDefaultRecordPage() && !isPrintPage;
  // The record page's layout caps the grid (objectstack#27524); at 1 the
  // section is a row of the record's one field list (objectstack#36147).
  const framelessColumnCap = React.useContext(DetailsColumnCapContext);
  const listFace = frameless && framelessColumnCap === 1;
  // objectstack#36147 — on the laid-out record page every group folds its
  // empty rows into the field list's one last row, not a toggle of its own.
  const fieldList = useRecordFieldList();
  const foldsIntoList = frameless && fieldList !== null;
  const [copiedField, setCopiedField] = React.useState<string | null>(null);
  const [visibleCount, setVisibleCount] = React.useState<number | undefined>(undefined);
  // objectstack#25883 — "Show N empty fields" is the reader's choice for the
  // whole object, not for this one section: under a host's record-page
  // preference store it is read from, and written to, that store's entry for
  // `objectName`, so it holds for every section of the page, for the next
  // record of the object and after a reload. With no store (no host, no
  // signed-in user) or no object name, it stays this section's own state,
  // forgotten on unmount, as before.
  const recordPagePreferences = useRecordPagePreferences();
  const [localShowEmpty, setLocalShowEmpty] = React.useState(false);
  const rememberedShowEmpty =
    recordPagePreferences && objectName
      ? {
          shown: recordPagePreferences.get(objectName).showEmptyFields === true,
          set: (shown: boolean) => recordPagePreferences.update(objectName, { showEmptyFields: shown }),
        }
      : null;
  const showEmptyOverride = rememberedShowEmpty ? rememberedShowEmpty.shown : localShowEmpty;
  const toggleShowEmpty = () => {
    if (rememberedShowEmpty) rememberedShowEmpty.set(!rememberedShowEmpty.shown);
    else setLocalShowEmpty((s) => !s);
  };
  const { t } = useDetailTranslation();
  // The word a read-only boolean row is drawn with (objectui#12933): the same
  // `common.yes` / `common.no` pair every read-only boolean face reads
  // (objectui#11689), not a second word pair. Read once, above every early
  // return, so the hook count does not move with the section's contents.
  const booleanLabel = useBooleanValueLabel();
  const { fieldLabel, translateOptions } = useSafeFieldLabel();
  /**
   * The SERVER's per-field refusals from the last rejected inline save
   * (objectui#6868), read straight off the shared edit session so the reason
   * lands beside the input the server named. `null` outside an
   * `<InlineEditProvider>` — a bare / read-only `DetailSection` simply has no
   * session to read, exactly as it has no draft.
   */
  const inlineSession = useInlineEdit();
  const serverFieldErrors = inlineSession?.fieldErrors ?? null;
  /**
   * The caller's permissions, for the field question in-place edit asks of each
   * field (objectui#12103). With no provider mounted `isLoaded` is false and
   * the question is not asked, so a bare `DetailSection` behaves as before.
   */
  const perms = usePermissions();
  /**
   * The host predicate scope a declared deadline's `settledWhen` is judged in
   * beside this record (objectui#11815) — the scope the grid reads too.
   */
  const predicateScope = usePredicateScope();
  // The ids that tie a row's input to its label and its refusal text.
  const rowIds = React.useId();
  /**
   * The fields of this section being edited in place (objectstack#36475): on
   * the record page's field face a click on an editable value edits that
   * value alone and saves it on its own (`FieldInPlaceEditor`), where the
   * record the page shows can be written. The whole-record session (the
   * header's Edit) draws every field as an input and closes these.
   */
  const [fieldsInPlace, setFieldsInPlace] = React.useState<string[]>([]);
  const recordCtx = useRecordContext();
  /**
   * The record form, opened at one field, for the rows the page cannot edit
   * in place (objectstack#40011). Read only for this section's record: the
   * host names the record its form opens for.
   */
  const formOpener = React.useContext(RecordFormOpenerContext);
  const openFormAt =
    formOpener &&
    objectName === formOpener.objectName &&
    recordCtx?.recordId != null &&
    String(recordCtx.recordId) === formOpener.recordId
      ? formOpener.open
      : null;
  const inPlaceWriter = React.useMemo<FieldInPlaceWriter | null>(() => {
    if (!recordCtx?.dataSource || recordCtx.recordId == null) return null;
    if (objectName && recordCtx.objectName !== objectName) return null;
    return {
      dataSource: recordCtx.dataSource,
      objectName: recordCtx.objectName,
      recordId: recordCtx.recordId,
      refresh: recordCtx.reread ?? recordCtx.refresh,
    };
  }, [recordCtx?.dataSource, recordCtx?.recordId, recordCtx?.objectName, recordCtx?.reread, recordCtx?.refresh, objectName]);
  React.useEffect(() => {
    if (isEditing) setFieldsInPlace([]);
  }, [isEditing]);
  /**
   * objectstack#36290 — the record a field's change history is read for: the
   * page's own record, as `inPlaceWriter` reads it, so a section drawing
   * another record (or none) offers no history button.
   */
  const historyRecord =
    recordCtx?.dataSource && recordCtx.recordId != null && recordCtx.recordId !== ''
      && objectName && recordCtx.objectName === objectName
      ? { dataSource: recordCtx.dataSource, objectName, recordId: recordCtx.recordId }
      : null;
  const closeInPlace = React.useCallback((name: string) => {
    setFieldsInPlace((open) => open.filter((n) => n !== name));
  }, []);

  /**
   * What the copy affordance WRITES (objectui#8395).
   *
   * `String(value)` on an object is the literal text `[object Object]`, so
   * every object-valued cell — address, geolocation, JSON, file, expanded
   * lookup, repeater — silently put a placeholder on the clipboard, while the
   * cell BESIDE the button rendered that same value correctly. Objects are
   * serialized as JSON here instead: lossless, parseable, never
   * `[object Object]`.
   *
   * ## The JSON blob is a DEFENSIBLE DEFAULT, NOT A SETTLED CONTRACT
   *
   * What an object cell *should* put on the clipboard is a product question
   * with several defensible answers per kind — the formatted postal address
   * the reader can see, `lat, lng` for a geolocation, a filename for a file,
   * the option labels or the stored values for a multiselect. That contract is
   * objectui#8395's OPTION B (a shared value-to-text formatter that REUSES the
   * cell renderers' own formatters — `formatAddress`, objectui#4037 — rather
   * than re-spelling them), and it is a SEPARATE, still-unspecified card.
   * ⛔ Do not read this line as the answer to it.
   *
   * ## Two shapes were measured and REJECTED — do not reach for them
   *
   * Copying the cell's RENDERED text is the worse contract for 9 of 17 field
   * types and loses data silently: `date` renders `Mar 4` (the year is gone),
   * `percent` renders `12%` against a stored `0.123` (a different quantity),
   * `datetime` concatenates to an unparseable `3/4/20265:06 am`, and `image`
   * and `boolean` render no text at all — so it would copy the empty string,
   * which is strictly worse than the defect it set out to fix. And withdrawing
   * the affordance from text-less cells would narrow `canCopy` away from
   * `hasCellValue`, whose three readers MUST agree (see its docblock above).
   *
   * ## The non-regression half
   *
   * Non-objects keep `String(value)` BYTE-FOR-BYTE: a number still copies
   * `16`, never the rendered `16.00`; a select still copies its stored `won`,
   * never the rendered `Closed Won`. Pinned per kind — both halves — in
   * `__tests__/DetailSection.copyObjectValues-8395.test.tsx`.
   */
  const handleCopyField = React.useCallback((fieldName: string, value: any) => {
    let textValue: string;
    if (value === null || value === undefined) {
      textValue = '';
    } else if (typeof value === 'object') {
      // The same guard `JsonCellRenderer` already applies to this exact
      // operation on this exact value: a structure `JSON.stringify` cannot
      // represent (a cycle) keeps today's string form rather than throwing out
      // of a click handler, and the row stays consistent with its own cell.
      try {
        textValue = JSON.stringify(value);
      } catch {
        textValue = String(value);
      }
    } else {
      textValue = String(value);
    }
    // The browser may offer no clipboard (an insecure origin) or refuse the
    // write (permission, an unfocused document): the copy then does nothing,
    // and nothing is thrown or left rejected out of the row's click
    // (objectstack#32667). The copied mark is drawn only for a write that landed.
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (typeof clipboard?.writeText !== 'function') return;
    let write: Promise<void>;
    try {
      write = clipboard.writeText(textValue);
    } catch {
      return;
    }
    Promise.resolve(write).then(
      () => {
        setCopiedField(fieldName);
        setTimeout(() => setCopiedField(null), 2000);
      },
      () => {},
    );
  }, []);

  // Identify empty fields once for both filtering and the toggle counter —
  // through `hasCellValue` in `./emptiness`, the ONE definition this file
  // shares with the em-dash affordance, the copy affordance (objectui#8376)
  // and, since objectui#8394, every other band of the record page.
  // objectstack#42428 — a field a provisional row does not carry is loading,
  // never empty (`./provisionalRecord`): no empty-row rule hides it.
  const provisionalRow = React.useContext(ProvisionalRecordContext);
  const isEmptyValue = React.useCallback((field: DetailViewField) => {
    if (provisionalPending(provisionalRow, field.name)) return false;
    return !fieldRowHasContent(data, field, objectSchema?.fields);
  }, [data, provisionalRow, objectSchema]);

  const emptyCount = React.useMemo(
    () => section.fields.filter(isEmptyValue).length,
    [section.fields, isEmptyValue]
  );

  // Auto-hide-empty heuristic — the whole contract for the empty ROWS of a
  // section that still has a filled one (objectui#7129 Q2-C, maintainer
  // 2026-09-01, untouched by objectui#8603). When a section has empty rows AND
  // at least one filled row, hide the empties so the page does not become a
  // label-graveyard. The user can still reveal them with the toggle. An
  // authored `hideEmpty` does NOT override this branch in either polarity —
  // it never could: the read was `!section.hideEmpty`, so a written `false`
  // was indistinguishable from unauthored, which is the paradox Q2-C settled.
  //
  // The ALL-EMPTY case is the other domain, and it is `hideEmpty`'s — see
  // `allFieldsEmpty` below. The two are disjoint by construction: this
  // heuristic requires `filledCount > 0`, that one requires `filledCount === 0`.
  //
  // Thresholds were tightened in Phase N (2026-05): smaller sections (≥4
  // fields) and a lower empty ratio (≥25%) now trigger auto-hide so pages
  // start dense by default rather than sparse. Mobile remains the most
  // aggressive variant since vertical real estate is scarce.
  //
  // objectui#12717 — off on a page that declares `print`. The heuristic is a
  // SCREEN density call nobody authored (it reads the viewport and a ratio),
  // and its "Show N empty fields" toggle is a control that reached paper while
  // the empty rows it hid did not. `record:details` is in the printable block
  // subset because it prints every field it declares (objectui#11958), so on
  // paper every declared row prints and, with nothing hidden, there is no
  // toggle. ⛔ Not a `print:hidden` on the button: the rows would still be
  // missing. The AUTHORED all-empty hide below is not gated: it is what the
  // section declares, and it leaves no control behind.
  const isMobile = useIsMobile();
  const AUTO_HIDE_MIN_FIELDS = isMobile ? 3 : 4;
  const AUTO_HIDE_RATIO = isMobile ? 0.2 : 0.25;
  const filledCount = section.fields.length - emptyCount;
  const autoHidesEmpty = (empty: number) =>
    !foldsIntoList &&
    !isPrintPage &&
    section.fields.length >= AUTO_HIDE_MIN_FIELDS &&
    empty / section.fields.length >= AUTO_HIDE_RATIO &&
    empty < section.fields.length;
  const shouldAutoHideEmpty = !isEditing && autoHidesEmpty(emptyCount);

  // The authored `record:details` section key, restored under objectui#8603
  // (director seat batch #137 item 3, maintainer 2026-09-15) after
  // objectui#7129 retired it on the premise that `@objectstack/spec` refused
  // the key — a premise the 17.3.0 pin move made false. The spec declares it
  // on `RecordDetailsProps.sections[]` and its describe() promises exactly
  // this: hiding is the renderer default, an all-empty section then renders
  // nothing at all (no heading, no skeleton), and `false` keeps the section
  // on an all-empty record — in read-only mode as its heading plus one fold
  // row (objectui#13386, `foldAllEmptySection` below).
  //
  // ⚠️ `=== true`, and the DEFAULT IS NOT HERE. `RecordDetailsRenderer`
  // resolves it (`hideEmpty: s.hideEmpty ?? true` on the authored section),
  // because "the renderer default" in that describe() is the default of the
  // renderer the key is DECLARED on. This component also receives sections
  // that default must not reach. The `record:details` direct-`fields`
  // fallback body synthesizes one nobody could write the key on, and hiding
  // it would be a hide with no declarable spelling to ask the skeleton back,
  // which is the exact defect upstream declared the key to fix. The
  // `detail-section` node declares `hideEmpty` (objectui#10485) but resolves
  // no default of its own, so an omitted key keeps the skeleton there too and
  // only an authored `true` hides. A truthiness test
  // (`!section.hideEmpty`) is banned for the mirror-image reason: it is what
  // made an authored `false` indistinguishable from unauthored before #7129.
  //
  // ⚠️ `!isEditing` is this renderer's boundary on the contract, and it is
  // deliberate: inline-edit mode is the surface where those empty rows are the
  // INPUTS. Hiding an all-empty section there would put its fields out of the
  // author's and the user's reach entirely, which no describe() asks for and
  // which would be a new defect rather than a restored behaviour. What the
  // contract governs is what a READER sees, and that is what this leaves
  // unchanged.
  //
  // objectstack#36593 — the hide holds only WHILE THE READER HIDES EMPTY
  // FIELDS. Once they show them (the field list's one 「显示 N 个空字段」 row,
  // or the per-object choice a section's own toggle writes), the section draws
  // like any kept all-empty one, and in the field list its rows are counted by
  // that row before it is pressed. Authored `true` and the renderer default
  // read the same here: nothing tells them apart, and the default page's
  // declared groups carry the default. A print page has no toggle, so paper
  // keeps the hide.
  const allFieldsEmpty = section.fields.length > 0 && filledCount === 0;
  const readerShowsEmpty = !isPrintPage && (foldsIntoList ? fieldList?.showEmpty === true : showEmptyOverride);
  const hideAllEmptySection = section.hideEmpty === true && allFieldsEmpty && !isEditing && !readerShowsEmpty;

  // objectui#13386 (ruling C, batch #7 item 4, maintainer 2026-10-23) — what a
  // KEPT all-empty section draws for a reader: its heading plus ONE fold row,
  // the same "Show N empty fields" toggle a partly-filled section uses, instead
  // of a column of em-dashes. `@objectstack/spec`'s `hideEmpty` describe() now
  // states exactly this (objectstack#25511). No key, shape or default moved:
  // the hide above still decides WHETHER the section draws, this decides only
  // HOW a section that draws looks.
  //
  // "Kept" is every all-empty section the hide does not take — an authored
  // `false`, and an omitted key wherever no default resolves it (`detail-view`,
  // the `detail-section` node, the `record:details` direct-`fields` fallback).
  // Omitted and `false` already meant the same on those surfaces, and the fold
  // keeps them meaning the same, so `!hideAllEmptySection` and not
  // `=== false`.
  //
  // Same two boundaries as the heuristic above, for the same reasons: edit mode
  // renders every row as an input (the ruling leaves it unchanged), and a print
  // page prints every declared row with no toggle (objectui#12717).
  const foldAllEmptySection =
    !foldsIntoList && allFieldsEmpty && !hideAllEmptySection && !isEditing && !isPrintPage;

  // The all-empty hide yields to the reader's "show empty fields" choice
  // (objectstack#36593, above); that choice is one per object and reaches
  // sections that never drew the toggle (objectstack#25883).
  const hideEmptyEffective =
    hideAllEmptySection ||
    (foldsIntoList
      ? fieldList?.showEmpty !== true && !isEditing
      : !showEmptyOverride && (shouldAutoHideEmpty || foldAllEmptySection));
  // In a field list the group's empty rows are the list's to count, hidden
  // or shown: an all-empty group then draws nothing until they are shown,
  // `hideEmpty` on or off (objectstack#36593).
  useReportEmptyFields(foldsIntoList && !isEditing ? emptyCount : 0);

  // objectstack#42944 — the edit state draws every field, the read state only
  // the filled ones, so authored order alone would push each filled field to
  // another cell the moment Edit is pressed. The edit state therefore draws
  // the fields the read state drew first, in their order and in the read
  // state's column count, and the empty ones it did not draw after them, in
  // authored order. The DOM is in that order too, so Tab follows the page.
  //
  // Which fields those are is taken once, when the edit starts, and held until
  // it ends: a value typed or cleared moves nothing. It is read from the SAVED
  // row, so a section mounted again mid-edit, with a draft in `data`, answers
  // the same. `null` when the read state drew every field: authored order.
  const [heldFields, setHeldFields] = React.useState<{ drawn: ReadonlySet<string> | null } | null>(null);
  if (isEditing && heldFields === null) {
    const savedRow = recordCtx?.data && recordCtx.objectName === objectName ? recordCtx.data : data;
    const filled = section.fields.filter(
      (field) => provisionalPending(provisionalRow, field.name) || fieldRowHasContent(savedRow, field, objectSchema?.fields),
    );
    const empty = section.fields.length - filled.length;
    const readHidesEmpty =
      empty > 0 && !isPrintPage && !readerShowsEmpty && (foldsIntoList || filled.length === 0 || autoHidesEmpty(empty));
    setHeldFields({ drawn: readHidesEmpty ? new Set(filled.map((field) => field.name)) : null });
  } else if (!isEditing && heldFields !== null) {
    setHeldFields(null);
  }
  const drawnInRead = isEditing ? heldFields?.drawn ?? null : null;

  // Filter out empty fields when the auto-hide heuristic kicked in, when an
  // all-empty section is folded, or when one is hiding itself (its early
  // return is below every hook).
  const visibleFields = hideEmptyEffective
    ? section.fields.filter((field) => !isEmptyValue(field))
    : drawnInRead
      ? [
          ...section.fields.filter((field) => drawnInRead.has(field.name)),
          ...section.fields
            .filter((field) => !drawnInRead.has(field.name))
            // Laid out by the held rows' column count, so their width is set
            // here: a long text the whole row (4 is the widest grid), an empty
            // multi-file field, which has no names to list, one cell.
            .map((field) =>
              field.span === undefined && isWideDetailField(field, objectSchema?.fields)
                ? { ...field, span: isWideFieldType(field.type ?? '') ? 4 : 1 }
                : field,
            ),
        ]
      : section.fields;
  // The count the columns are chosen by: the read state's, so its rows keep
  // their cells. A lone read row is the first cell at any count, and does not
  // hold the empty fields after it to one column.
  const heldFieldCount = drawnInRead
    ? section.fields.filter((field) => drawnInRead.has(field.name)).length
    : 0;
  const layoutFieldCount = heldFieldCount > 1 ? heldFieldCount : visibleFields.length;

  // Pictures the section draws large take the whole row (objectstack#45681).
  const drawsLargeImages = (field: DetailViewField): boolean =>
    section.imageSize === 'large'
    && !isEditing
    && holdsLargeImages(field.type ?? objectSchema?.fields?.[field.name]?.type, data?.[field.name] ?? field.value);

  // Apply auto-layout: infer columns and auto-span wide fields
  const { fields: layoutFields, columns: rawColumns } = applyDetailAutoLayout(
    section.imageSize === 'large'
      ? visibleFields.map((field) => (drawsLargeImages(field) ? { ...field, span: 4 } : field))
      : visibleFields,
    section.columns ?? (heldFieldCount > 1 ? inferDetailColumns(heldFieldCount) : undefined),
    undefined,
    objectSchema?.fields,
  );
  // objectstack#35941 — the page's meta line leaves the owner out when the
  // body draws `owner_id`, so the body says which rows it draws: the rows of
  // the grid below, none while its content is collapsed away (the faces
  // below mount it only open: the frameless face and the card disclosure;
  // the card that cannot collapse always draws it), and only for the page's
  // own record.
  const drawsPageRecord = React.useContext(RecordPageProvenanceContext);
  const drawsContent = !isCollapsed || (!frameless && !section.collapsible);
  useReportBodyFields(
    drawsPageRecord && drawsContent ? layoutFields.map((field) => field.name) : NO_REPORTED_FIELDS,
  );
  // Never render more columns than there are visible fields — the object-wide
  // column count (objectui#2578) can exceed a section's visible count when
  // empty fields are hidden; a lone field shouldn't sit at 1/N width.
  // A frameless section (objectstack#27055) takes 1–3 columns by the fields it
  // shows, never the object-wide count, and at most two beside the right
  // column of the two-column tier (objectstack#27524).
  // #39711 — a field group's declared count (`fieldGroups[].columns`) decides
  // in place of the cap and the field count.
  const framelessColumns = framelessSectionColumns(layoutFieldCount, framelessColumnCap, section.fieldGroupColumns);
  const effectiveColumns = frameless
    ? framelessColumns
    : Math.min(rawColumns, Math.max(1, layoutFieldCount));

  const renderField = (field: DetailViewField) => {
    const value = data?.[field.name] ?? field.value;
    
    // If custom renderer provided
    if (field.render) {
      return <SchemaRenderer schema={toRenderableSchema(field.render)} data={{ ...data, value }} />;
    }

    // Calculate responsive span class so col-span never exceeds the visible
    // column count at each breakpoint, preventing implicit columns on mobile.
    const spanClass = getResponsiveSpanClass(field.span, effectiveColumns);

    // Enrich field with objectSchema metadata once — used by both the
    // read-only cell renderer and the inline-edit widget so that things
    // like select options, currency code, lookup target, etc. are
    // available in either mode.
    const objectDefField = objectSchema?.fields?.[field.name];
    // A home field (ADR-0144 D5) also carries the amount, rate and document
    // date that produced it, so its read face says which rate it was converted at.
    const enrichedField = withHomeAmountSource(
      enrichDetailField(field as Record<string, any>, objectDefField),
      objectSchema?.fields,
      field.name,
    );
    if (objectName && Array.isArray(enrichedField.options) && enrichedField.options.length > 0) {
      enrichedField.options = translateOptions(objectName, field.name, enrichedField.options as any);
    }
    // The field as its object makes it: a text field a quantity points at reads
    // by its unit's name and edits in the unit picker, as in the form.
    const unitCodeField = withObjectUnitCode(enrichedField, field.name, objectSchema?.fields);

    // Inline-edit eligibility for THIS field. Mirrors the input-branch gate so
    // the pencil / double-click affordance appears iff the field can actually
    // become an input: computed types (formula/summary/rollup/auto_number) and
    // fields explicitly flagged `readonly` are never editable. `onEnterInlineEdit`
    // is only threaded when the record itself is inline-editable, so its presence
    // carries the object-lifecycle + permission gate.
    // Read the authored view type and the object type SEPARATELY — the gate is
    // the UNION of the two, so an authored display `type` (which still drives
    // renderer/editor selection through `enrichedField.type`) can narrow
    // editability but never widen it (objectui#3355). Shared with
    // HeaderHighlight via `isComputedDetailField` so the two can't drift.
    // A stored field carrying an `expression` is computed too (objectstack#31759).
    const isComputedField = isComputedDetailField(field.type, objectDefField);
    // Honor the OBJECT metadata's read-only flag too — the enrichment above
    // intentionally doesn't copy `readonly` into enrichedField, so read it
    // straight off objectDefField (covers formula / non-updateable fields the
    // framework flags `readonly:true` even when the view schema doesn't). And
    // never offer inline edit on immutable audit/identity fields by name
    // (created_at / id / …), in case a schema surfaces one as a section row.
    // The object field's lock goes through the one hand-lock verdict — `readonly`,
    // `readonlyWhen`, `uiReadonly`, `uiReadonlyWhen` over this record
    // (`fieldReadOnlyByHand`, `@object-ui/core`) — never `readonly` alone.
    const isReadonly = field.readonly === true || fieldReadOnlyByHand(objectDefField, data, { object: objectSchema, scope: predicateScope });
    const isSystemField = NON_EDITABLE_SYSTEM_FIELDS.has(field.name);
    // Types the fields package excludes from in-place editing — the SAME
    // alias-aware contract the grid consults, not a second list (objectui#4221).
    // `password` / `secret` are masked on read, so the row has no real value to
    // seed an editor with and the fallback below is a PLAIN TEXT input: it
    // rendered the mask as the value and wrote it back over the credential.
    // The container family rode the same fallback with an object-shaped value.
    // Read as the same narrow-only UNION as `isComputedFieldType` (#3355).
    const isInlineExcluded = isInlineExcludedDetailFieldType(field.type, objectDefField?.type);
    // Types whose CELL is drawn as a mask (`password` / `secret`). Read the two
    // types SEPARATELY for the same narrow-only union as the gates above
    // (objectui#3355). Consumed by the copy affordance below — the mask and the
    // clipboard are the READ direction of the same refusal, and `isInlineExcluded`
    // (objectui#4221) already holds the WRITE direction of it.
    const isMaskedField = isMaskedDetailFieldType(field.type, objectDefField?.type);
    // The CALLER's write grant on this field (objectui#12103): the field
    // question of the `recordEdit` row of the affordance-to-grant map, the same
    // `write` question an edit form asks (`fieldWriteGate`). A field the
    // permission set marks `editable: false` — or the owner field without the
    // transfer grant — stays a read display, so in-place edit never offers a
    // write the server refuses with 403. The flags above are the object's; this
    // one is the principal's, and it only narrows.
    const isWriteGranted = !objectName || resolveFieldAffordance('recordEdit', perms, objectName, field.name);
    const fieldEditable =
      !isReadonly && !isComputedField && !isSystemField && !isInlineExcluded && isWriteGranted;
    const canInlineEditField = fieldEditable && !!onEnterInlineEdit;
    // A credential or a container the reader may change but the page cannot
    // edit in place (objectstack#40011): every gate of `fieldEditable` but the
    // type's. Its row offers the record form at this field, never an editor
    // here; the edit state draws no input for it either. Not while an inline
    // draft is live: the form is not stacked on it, as the header's Edit is not.
    const editInForm =
      !isEditing && !inlineSession?.editing && !!openFormAt &&
      !isReadonly && !isComputedField && !isSystemField && isWriteGranted &&
      isEditInFormDetailFieldType(field.type, objectDefField?.type);
    // On the field face a value is edited alone and saved on its own
    // (objectstack#36475); elsewhere, and where the page's record cannot be
    // written from here, the gesture enters the whole-record session.
    const editsInPlace = frameless && canInlineEditField && !!inPlaceWriter;
    const inPlace = editsInPlace && !isEditing && fieldsInPlace.includes(field.name);
    const enterEdit = () => {
      if (!editsInPlace) {
        onEnterInlineEdit?.(field.name);
        return;
      }
      setFieldsInPlace((open) => (open.includes(field.name) ? open : [...open, field.name]));
    };
    const fieldLabelText = fieldLabel(objectName || '', field.name, field.label || field.name);

    const displayValue = (() => {
      // objectstack#42428 — still loading: the row the page was opened from
      // does not carry this field, so its value is drawn when the record
      // answers. Never "Set <label>" or the empty dash, which say it is empty.
      if (provisionalPending(provisionalRow, field.name)) {
        return <Skeleton className="h-4 w-24 max-w-full" data-detail-field-pending="" aria-hidden="true" />;
      }
      const isEmpty = !hasCellValue(value);
      // objectstack#45528 — a `null` the field's author gave a word reads that
      // word, before "Set <label>" and before the dash. The row's click still
      // opens the editor where the field takes one.
      const nullLabel = nullLabelOf(recordFieldValue(data, field), enrichedField);
      if (nullLabel !== undefined) return <EmptyValue nullLabel={nullLabel} />;
      // On the record page's field face an empty value the reader can fill in
      // reads "Set <label>", light, and the row's one click opens its editor.
      // Only where a click edits: a read-only field, a field without the
      // write grant and a record that is not inline-editable keep the shared
      // placeholder below, and so does every face that edits on a double-click.
      if (isEmpty && frameless && canInlineEditField) {
        return (
          <span className="text-muted-foreground/70" data-detail-set-field="">
            {t('detail.setField', { field: fieldLabelText, defaultValue: 'Set {{field}}' })}
          </span>
        );
      }
      if (isEmpty) {
        // The SHARED placeholder (objectui#8506). The span that stood here
        // spelled its own em-dash and resolved its own `aria-label` from
        // `detail.noValue`; `EmptyValue` resolves EXACTLY that key, with the
        // same `"No value"` English fallback, through a provider-safe hook — so
        // the accessible name survives byte-for-byte in every locale and the
        // duplicate resolution goes away. Two deliberate props:
        //
        //  - `title` — the sighted-mouse counterpart of the accessible name,
        //    added alongside it in the same commit. It rides through
        //    `EmptyValue`'s `...props`. `pointer-events-auto` is what keeps it
        //    a real tooltip: the shared component sets `pointer-events-none`,
        //    which stops the placeholder being a hit target, and a `title` on
        //    an element that can never be hovered is a dead attribute — the
        //    hover would fall through to this row's own
        //    `title={t('detail.editInlineHint')}` instead. It is also the only
        //    instrument that tells THIS placeholder apart from the one a cell
        //    renderer draws one row over (`DetailSection.emptinessAuthority-8376`,
        //    `record-details.emptySectionDefault`), which read it by title.
        //  - no `className` typography — the retired `text-muted-foreground/60
        //    text-sm` is a deliberate change, not an oversight: it made this
        //    row's dash a different grey and a different size from the dash
        //    `DateTimeCellRenderer` draws for an unparseable value in the very
        //    next row of the same section. They now draw identically.
        return (
          <EmptyValue
            className="pointer-events-auto"
            title={t('detail.noValue', { defaultValue: 'No value' })}
          />
        );
      }
      // A polymorphic pointer pair (`referenceVia`, objectui#12045): the field's
      // value is a record id of the object the SIBLING column names on this
      // row, so it is resolved here, where the row is in hand, by the one rule
      // `@object-ui/fields` owns. The pair is the renderer's `value`; the
      // default face draws the record id as text, and a host that can read
      // records registers its own under the same key. `referenceVia` is read
      // off the OBJECT field (the spec declares it there), and `type` off the
      // enriched field, so a view that re-types the field keeps its own face.
      // `referenceDeletedWhen` rides beside it (objectui#12489): the rule
      // decides whether this row asserts the target deleted, and takes the
      // option's label from the sibling's options translated exactly as this
      // grid translates a `select` field's options above, so the tombstone
      // reads as that option reads in its own cell.
      const pointer = resolveRecordPointer(
        {
          name: field.name,
          type: enrichedField.type,
          referenceVia: objectDefField?.referenceVia,
          referenceDeletedWhen: objectDefField?.referenceDeletedWhen,
        },
        data,
        (siblingName) => {
          const options = objectSchema?.fields?.[siblingName]?.options;
          return objectName && Array.isArray(options) && options.length > 0
            ? translateOptions(objectName, siblingName, options)
            : options;
        },
      );
      if (pointer) {
        const PointerRenderer = getCellRenderer(RECORD_POINTER_CARD_TYPE);
        return <PointerRenderer value={pointer} field={enrichedField as unknown as FieldMetadata} />;
      }
      // Use type-aware cell renderer; respect format hints (e.g.
      // text + format: 'phone' → PhoneCellRenderer with tel: link).
      const resolvedType = resolveCellRendererType(enrichedField as { type?: string; format?: string }) || field.type;
      // `textarea` reads through `TextAreaField`'s own read display, the
      // `readonly` branch the record form shows it with (objectui#11577) — the
      // read half of what `InlineFieldInput` does for edit mode (objectui#11562).
      // The cell renderer table maps `textarea` to `TextCellRenderer`, the
      // GRID's one-line cell (`truncate`: no wrap, an ellipsis), which folded a
      // multi-line note onto one line here. That mapping is right for a grid
      // row and stays; this row is not one. ⛔ No second hand-written
      // `whitespace-pre-wrap` copy here: the widget owns its read display.
      // The value goes through `coerceToSafeValue` and `String`, exactly what
      // `TextCellRenderer` drew from, so a string passes byte for byte and a
      // non-string value reads as it did instead of reaching React as an object.
      if (resolvedType === 'textarea') {
        return (
          <TextAreaField
            field={enrichedField as unknown as FieldMetadata}
            value={String(coerceToSafeValue(value))}
            onChange={ignoreReadOnlyChange}
            readonly
          />
        );
      }
      // `code` and `json` read through their widgets' own read face too, the
      // coloured code box sized to the value (objectstack#40010), rather than
      // the grid's one-line cells, which wrapped code as prose and folded a
      // JSON value onto one compact line. Same move as `textarea` above.
      if (resolvedType === 'code') {
        return (
          <CodeField
            // `language` is the code field's own key, which the detail
            // enrichment does not copy; read it from the object definition.
            field={{ ...enrichedField, language: (objectDefField as { language?: unknown } | undefined)?.language ?? (enrichedField as { language?: unknown }).language } as unknown as FieldMetadata}
            value={String(coerceToSafeValue(value))}
            onChange={ignoreReadOnlyChange}
            readonly
          />
        );
      }
      if (resolvedType === 'json') {
        return (
          <ObjectField
            field={enrichedField as unknown as FieldMetadata}
            value={value}
            onChange={ignoreReadOnlyChange}
            readonly
          />
        );
      }
      // `imageSize: 'large'` (objectstack#45681): every picture, whole.
      if (drawsLargeImages(field)) {
        return <LargeImages field={enrichedField as unknown as FieldMetadata} value={value} />;
      }
      if (resolvedType) {
        const CellRenderer = getCellRenderer(resolvedType);
        // A boolean the viewer cannot edit reads as a WORD, not as the grid's
        // checkbox (objectui#12933). `BooleanCellRenderer` draws a disabled
        // checkbox, which on a record page reads as a setting that cannot be
        // clicked. "Cannot edit" is `fieldEditable`, the per-field answer this
        // row already computes for its own edit affordance: the field's and
        // the object definition's `readonly`, the computed / system / excluded
        // types, and the caller's write grant. An editable boolean keeps the
        // checkbox, and so does a value that is not a boolean: the renderer's
        // own guard (objectui#8582) draws the shared "No value" affordance for
        // it, so `false` is never invented here. Matched by renderer identity,
        // so `toggle` reads the same and a host's own boolean face is kept.
        if (CellRenderer === BooleanCellRenderer && !fieldEditable && typeof value === 'boolean') {
          return booleanLabel(value);
        }
        // A value the table draws with the GRID's one-line text cell reads
        // through `TextField`'s own read display instead (objectstack#25897),
        // the same move the `textarea` branch above makes. `TextCellRenderer`
        // is `TruncatedText` — `truncate`, one line and an ellipsis — which
        // cut a case subject to "Data export timing out for large…" in a
        // two-column section with room to spare. Read mode wraps a text-like
        // value; truncation belongs to layouts that declare it, the grid row
        // and the highlights strip, and both keep it. Matched by renderer
        // identity, as the boolean above is, so every type the table maps to
        // the text cell (`text`, `code`, `time`, `auto_number`, …) wraps and a
        // host that registered its own face for one of them keeps that face.
        // The value is coerced exactly as `TextCellRenderer` coerced it.
        // A unit code field, declared or pointed at by a quantity, reads by its
        // unit's name (ADR-0158); the record says which organization's unit it
        // is.
        if (CellRenderer === TextCellRenderer) {
          return (
            <TextField
              field={unitCodeField as unknown as FieldMetadata}
              value={String(coerceToSafeValue(value))}
              onChange={ignoreReadOnlyChange}
              dependentValues={data}
              readonly
            />
          );
        }
        // A formula reads through `FormulaField`, its own field widget's read
        // display, the face the record form draws (objectstack#34148): the
        // same move the two branches above make. The formula cell's text face
        // is `TextCellRenderer`, one line and an ellipsis with the whole value
        // only in a hover `title`, which is right for a grid row and stays
        // there. `FormulaField` reads the value by the rule the cell reads it
        // by, and `formulaFaces.*` in the fields package compare the two
        // faces' text for every return type, so a number, money, date or
        // boolean result reads the same words here; its text face wraps.
        // A `summary` (which the table also maps to this cell) reads through
        // `SummaryField`, its own read display, by the same move
        // (objectstack#34182): a long text roll-up wraps, and
        // `summaryFaces.*` in the fields package compare that face's text
        // with the cell's. Matched by renderer identity and the type, so a
        // host that registered its own `formula` or `summary` face keeps it.
        // The raw value goes in: each widget coerces it as the cell does and
        // reads a JS number as a number. The row is the widget's record, as
        // it is the cell's below, for a `record`-mode currency that a sibling
        // field names.
        if (CellRenderer === FormulaCellRenderer && resolvedType === 'formula') {
          return (
            <FormulaField
              field={enrichedField as unknown as FieldMetadata}
              value={value}
              onChange={ignoreReadOnlyChange}
              dependentValues={data}
              readonly
            />
          );
        }
        if (CellRenderer === FormulaCellRenderer && resolvedType === 'summary') {
          return (
            <SummaryField
              field={enrichedField as unknown as FieldMetadata}
              value={value}
              onChange={ignoreReadOnlyChange}
              dependentValues={data}
              readonly
            />
          );
        }
        if (CellRenderer) {
          return (
            <CellRenderer
              value={value}
              field={enrichedField as unknown as FieldMetadata}
              // The record, as a grid cell gets its row (see the highlights
              // strip): a sibling-scoped face reads its sibling from it.
              dependentValues={data}
              deadlineSettled={isDeadlineSettled(enrichedField, data, { scope: predicateScope, fields: objectSchema?.fields })}
              // A record page writes every date one way. The highlights strip
              // above writes the year on a current-year date (objectui#13331),
              // so a section row does too: "Dec 31, 2026" in the strip beside
              // "Oct 2" in a section was two formats on one page. Grid cells
              // keep the shared face that drops it.
              alwaysShowYear
              // A business date reads as the date, as the list writes it, with
              // the relative phrase as its tooltip (objectstack#35745).
              absoluteDate
            />
          );
        }
      }
      return String(value);
    })();
    // Same definition as the affordance above, deliberately: a row that says
    // `No value` must not also offer to copy it. Before objectui#8376 both
    // tests were raw and agreed by coincidence; fixing only the affordance
    // would have put a copy button next to an em-dash that copies spaces.
    const canCopy = hasCellValue(value);
    // ⭐ A MASKED row offers no copy affordance at all (objectui#8440, maintainer
    // ruling 2026-09-08 option A). The cell deliberately refuses to render the
    // value; the affordance on the same row handed the RAW credential to the
    // clipboard — silently, with no error and no visible sign, which is worse
    // than not masking at all because the reader believes the value is
    // protected. ⛔ The refusal is NOT spelled into `canCopy`: that name is one
    // of the readers of `hasCellValue` (objectui#8376) that MUST agree on which
    // rows are EMPTY, and a masked row is not an empty one — it is a row whose
    // value this surface declines to hand over. Narrowing there would move the
    // emptiness answer for every reader of it.
    //
    // ⛔ Nor is it spelled into `handleCopyField`: option B — copying the
    // bullets — was considered and refused as a second silent wrong answer, so
    // there is nothing for the handler to write. Withdrawing the affordance is
    // the whole fix, and it is withdrawn at EVERY site that reaches the handler
    // (the desktop row, its Enter/Space, its hover button, and the mobile
    // grouped-inset row's click and Enter/Space).
    const copyOffered = canCopy && !isMaskedField;
    // An editable field surfaces the pencil (edit) affordance, and its click
    // is never a copy — so click-to-copy only applies to non-editable fields.
    // Off the field face the pencil stands instead of the copy button; on it
    // the copy button stands beside the keyboard-only pencil.
    // The frameless face (the record page's field list, objectstack#36147)
    // takes no click on a read-only row: a click there selects text, and the
    // value is copied from its hover / focus button. An editable row's click
    // enters edit instead.
    const copyInteractive = copyOffered && !canInlineEditField && !frameless;
    // The edit hint names the gesture the face takes: a click on the field
    // list (objectstack#36147), a double-click elsewhere. The pencil, its
    // tooltip and the value's title read it, so a screen reader hears the
    // gesture that works.
    const editHintLabel = frameless
      ? t('detail.clickToEdit', { defaultValue: 'Click to edit' })
      : t('detail.editInlineHint');
    const isCopied = copiedField === field.name;

    // iOS-style grouped-inset row (mobile, read mode): label left, value right,
    // hairline-separated rows inside the section card. The native-feeling
    // settings/detail form for the mobile target. The edit state takes the
    // stacked layout below for every row, so inputs have room.
    if (isMobile && !frameless && !isEditing && !drawsLargeImages(field)) {
      return (
        <div
          key={field.name}
          className={cn(
            "flex items-baseline justify-between gap-4 py-2.5 min-h-[44px] group",
            copyOffered && "cursor-pointer active:bg-muted/40 transition-colors",
          )}
          onClick={copyOffered ? () => handleCopyField(field.name, value) : undefined}
          onKeyDown={copyOffered ? (e: React.KeyboardEvent<HTMLElement>) => {
            if (isRowActivationKey(e)) { e.preventDefault(); handleCopyField(field.name, value); }
          } : undefined}
          role={copyOffered ? 'button' : undefined}
          tabIndex={copyOffered ? 0 : undefined}
          data-detail-field={field.name}
        >
          <span className="text-[15px] text-muted-foreground shrink-0">{fieldLabelText}</span>
          <span className="text-[15px] text-foreground text-end break-words min-w-0 leading-snug">{displayValue}</span>
        </div>
      );
    }

    // Default field rendering with copy button and touch-friendly targets
    // min-w-0: a grid item defaults to min-width:auto, so a long unbreakable
    // value (raw JSON, a GPS pair, a URL) sets the track's min width and
    // overflows into the neighbouring cell — visible once columns narrow
    // (objectui#2578). Allowing the item to shrink lets the value wrap.
    // The frameless face (the default record page) draws a dense row: the
    // label left in a fixed-width 12 px muted column, the value right at
    // 13 px, one 32 px line for a one-line value.
    // objectstack#37801 — a WIDE field (long text, markdown, html, rich text,
    // a multi-file list: the one `isWideDetailField` predicate the auto layout
    // spans by, never a second type list) draws its label ABOVE the value
    // instead, and the value takes the column's whole width rather than what a
    // 112 px label column leaves of it. The row keeps its attributes and its
    // click target; only its direction moves.
    // objectstack#42944 — in the edit state every row draws its label above,
    // the read-only ones too: an input takes the column's whole width, with
    // the record form's gap between a label and its input.
    const labelOnTop =
      frameless && (isEditing || drawsLargeImages(field) || isWideDetailField(enrichedField as DetailViewField, objectSchema?.fields));
    const drawsInput = isEditing && fieldEditable;
    const labelId = fieldRowPartId(rowIds, field.name, 'label');
    const refusalId = fieldRowPartId(rowIds, field.name, 'refusal');
    return (
      <div
        key={field.name}
        className={cn(
          frameless
            ? labelOnTop
              ? cn('group flex min-w-0 flex-col', isEditing && 'gap-2')
              : 'group flex min-w-0 items-start gap-3'
            : 'space-y-1.5 group min-w-0',
          frameless ? framelessSpanClass(field.span, framelessColumns) : spanClass,
          // The field list (objectstack#36147): one row under the other, a
          // hairline between them. The edit state separates rows by the
          // grid's gap instead.
          listFace && !isEditing && 'border-b border-border/50 py-1.5 last:border-b-0',
          // #39711 — a two-column field list (a group declaring `columns: 2`)
          // ends on a row of two cells: the left one drops its hairline too,
          // where the container is wide enough to draw two.
          listFace && !isEditing && framelessColumns === 2 && '@xl:[&:nth-last-child(2):nth-child(odd)]:border-b-0',
        )}
        data-detail-field-row={frameless ? '' : undefined}
        // The field this row draws: how a page finds a field's place, e.g. to
        // open a record at a cited section of its body (ADR-0160 D9).
        data-detail-field={field.name}
      >
        {/* The label as authored, in the header highlights' style: no case
            transform, which only Latin text takes, so a translated label and
            an untranslated one beside it read in one style. */}
        <div
          id={drawsInput || inPlace ? labelId : undefined}
          className={
            frameless
              ? labelOnTop
                ? cn('truncate text-xs text-muted-foreground', !isEditing && 'pt-1 leading-6')
                : 'w-28 shrink-0 truncate py-1 text-xs leading-6 text-muted-foreground'
              : 'text-xs font-medium text-muted-foreground'
          }
          title={frameless ? fieldLabelText : undefined}
          data-detail-field-label={frameless ? '' : undefined}
        >
          {fieldLabelText}
        </div>
        {drawsInput ? (
          <div className={cn('min-h-[44px] sm:min-h-0', frameless && 'min-w-0 flex-1')}>
            <InlineFieldInput
              field={unitCodeField}
              value={value}
              onChange={(v) => onFieldChange?.(field.name, v)}
              dataSource={dataSource}
              autoFocus={autoFocusField === field.name}
              error={serverFieldErrors?.[field.name]}
              // The record a `dependsOn` field scopes itself by — the only
              // channel it has (objectui#7190, objectui#7206). `DetailView`
              // hands this section the saved record already merged with the
              // inline draft, so a parent edited in this session re-scopes the
              // child before anything is saved.
              dependentValues={data}
              compact
              aria-labelledby={labelId}
              aria-describedby={serverFieldErrors?.[field.name] ? refusalId : undefined}
              aria-required={objectDefField?.required === true}
            />
            {/* The SERVER's reason for refusing this field, in place
                (objectui#6868). Published by `<InlineEditSaveBar>` onto the
                shared session after a rejected save; the widget's #3222 slot
                only marks `aria-invalid`, so the visible text is drawn here —
                exactly as `form.tsx` draws it on the form surface rather than
                leaving it to the widget. Nothing on this path evaluates a
                rule: the server is the validation authority on this surface. */}
            {serverFieldErrors?.[field.name] && (
              <p
                id={refusalId}
                role="alert"
                data-inline-field-hint={field.name}
                className="mt-1 text-xs text-destructive"
              >
                {serverFieldErrors[field.name]}
              </p>
            )}
          </div>
        ) : (
        <div
          className={cn(
            "flex items-start justify-between gap-2 min-h-[44px] sm:min-h-0 rounded-md",
            frameless && "min-w-0 flex-1",
            copyInteractive && "cursor-pointer active:bg-muted/60 transition-colors",
            // Editable fields hint interactivity on hover and enter edit on
            // double-click (Salesforce/Airtable pattern), on the frameless
            // face on a click (objectstack#36147). The negative margin keeps
            // the hover highlight flush with the label above.
            canInlineEditField && "cursor-pointer hover:bg-muted/40 transition-colors -mx-1.5 px-1.5"
          )}
          onClick={
            copyInteractive
              ? () => handleCopyField(field.name, value)
              : frameless && canInlineEditField
                ? (e: React.MouseEvent<HTMLElement>) => {
                    if (inPlace || clickBelongsElsewhere(e)) return;
                    enterEdit();
                  }
                : undefined
          }
          onDoubleClick={canInlineEditField && !frameless ? () => onEnterInlineEdit?.(field.name) : undefined}
          onKeyDown={copyInteractive ? (e: React.KeyboardEvent<HTMLElement>) => {
            if (isRowActivationKey(e)) {
              e.preventDefault();
              handleCopyField(field.name, value);
            }
          } : undefined}
          role={copyInteractive ? "button" : undefined}
          tabIndex={copyInteractive ? 0 : undefined}
          title={canInlineEditField ? editHintLabel : undefined}
        >
          <div
            className={cn(
              'flex-1 min-w-0 break-words',
              frameless ? 'relative py-1 text-sm leading-6' : 'text-sm py-1',
            )}
          >
            {displayValue}
            {inPlace && inPlaceWriter && (
              <FieldInPlaceEditor
                name={field.name}
                field={unitCodeField}
                record={data}
                writer={inPlaceWriter}
                toggle={isToggleFieldType(enrichedField.type)}
                label={fieldLabelText}
                aria-labelledby={labelId}
                aria-required={objectDefField?.required === true}
                onClose={() => closeInPlace(field.name)}
              />
            )}
          </div>
          {editInForm && openFormAt && (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    // Drawn on hover and focus at every face: the value's own
                    // click does nothing on this row, so this is the only way
                    // in for a pointer too.
                    className={PENCIL_CLASS}
                    data-detail-edit-in-form=""
                    aria-label={t('detail.editInForm')}
                    onClick={(e) => {
                      e.stopPropagation();
                      openFormAt(field.name);
                    }}
                  >
                    <SquarePen className="h-3 w-3" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t('detail.editInForm')}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
          {canInlineEditField && (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    // The Button's own ring marks it on focus.
                    className={frameless ? FIELD_LIST_PENCIL_CLASS : PENCIL_CLASS}
                    aria-label={editHintLabel}
                    onClick={(e) => {
                      e.stopPropagation();
                      enterEdit();
                    }}
                  >
                    <Pencil className="h-3 w-3" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {editHintLabel}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
          {/* objectstack#36290 — the field's change history, opened in place,
              for a field of the object whose changes are recorded with their
              values and that the reader may read. */}
          {historyRecord && objectDefField && fieldHistoryOffered(perms, objectName, field.name, objectSchema) && (
            <FieldHistoryButton
              dataSource={historyRecord.dataSource}
              objectName={historyRecord.objectName}
              recordId={historyRecord.recordId}
              field={field.name}
              objectSchema={objectSchema}
              className={frameless ? 'pointer-coarse:hidden' : undefined}
            />
          )}
          {/* On the field face an editable value is copied from the same
              hover / focus button a read-only one is: its click is the
              way into edit, so the button is the way to copy. Elsewhere
              an editable row keeps the pencil alone. */}
          {copyOffered && (!canInlineEditField || frameless) && (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    // A real Tab stop, so it is revealed on keyboard focus as
                    // well as on hover, like the pencil above (objectstack#26329).
                    // On the field list a touch screen draws no copy icon
                    // (objectstack#36147, ruling 1): a tap sets `:hover`, which
                    // would reveal it; the reader long-presses the value instead.
                    className={cn(
                      "h-6 w-6 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity shrink-0",
                      frameless && "pointer-coarse:hidden",
                    )}
                    data-detail-copy=""
                    // objectui#12625 — an icon-only button; the tooltip is
                    // closed at rest, so without this it has no name.
                    aria-label={t('detail.copyToClipboard')}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCopyField(field.name, value);
                    }}
                  >
                    {isCopied ? (
                      <Check className="h-3 w-3 text-green-600" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {isCopied ? t('detail.copied') : t('detail.copyToClipboard')}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
        </div>
        )}
      </div>
    );
  };

  // Virtual scroll: progressive batch rendering for large field sets
  const vsEnabled = virtualScroll?.enabled === true;
  const vsBatchSize = virtualScroll?.batchSize ?? 20;
  /** Delay (ms) before revealing remaining fields after the initial batch */
  const VS_REVEAL_DELAY = 100;

  React.useEffect(() => {
    if (!vsEnabled) {
      setVisibleCount(undefined);
      return;
    }
    // Start with a batch, then progressively reveal more
    if (layoutFields.length <= vsBatchSize) {
      setVisibleCount(undefined);
      return;
    }
    setVisibleCount(vsBatchSize);
    const timer = setTimeout(() => setVisibleCount(undefined), VS_REVEAL_DELAY);
    return () => clearTimeout(timer);
  }, [vsEnabled, layoutFields.length, vsBatchSize]);

  // Hide entire section when all fields are empty AND the user has not asked to
  // reveal them. Who decides this is the authored `hideEmpty` (`hideEmptyEffective`
  // above, default on, `false` to keep the section); this line is the mechanism
  // it reaches, which is why restoring the read there needed no new exit here.
  // This early return MUST come AFTER every hook above (including
  // the virtual-scroll useEffect) — never before. When a section is all-empty
  // on one render (early return, N hooks) but has data on the next render (the
  // useEffect runs, N+1 hooks) of the SAME reconciled fiber, the hook count
  // changes between renders and React throws error #300 ("rendered more hooks
  // than during the previous render"). This is the master-detail drill-in
  // crash: navigating account → project reuses this DetailSection fiber, and
  // its sections flip from empty to populated. Keeping the guard below all
  // hooks makes the hook count invariant. A FOLDED all-empty section is not
  // hidden: it draws its heading and the fold row (objectui#13386).
  if (visibleFields.length === 0 && emptyCount === section.fields.length && !foldAllEmptySection) return null;

  const renderedFields = visibleCount !== undefined
    ? layoutFields.slice(0, visibleCount)
    : layoutFields;

  const showEmptyToggle = emptyCount > 0 && (shouldAutoHideEmpty || foldAllEmptySection);

  const content = (
    <>
      {renderedFields.length === 0 ? null : isMobile && !frameless && !isEditing ? (
        <div className="flex flex-col divide-y divide-border/60">
          {renderedFields.map(renderField)}
        </div>
      ) : (
        <div
          className={frameless ? cn(
            // Container queries, not viewport breakpoints: the details column
            // is narrow on a wide screen (objectstack#27055). A column holds a
            // label-left row, so it opens at 36rem (two) and 56rem (three):
            // two beside the right column, three without it, one in a narrow
            // drawer.
            // The edit state spaces its rows as the record form does
            // (objectstack#42944).
            isEditing ? 'grid gap-x-6 gap-y-4' : 'grid gap-x-6 gap-y-0',
            FRAMELESS_GRID_COLUMNS[framelessColumns]
          ) : cn(
            "grid gap-3 sm:gap-4",
            effectiveColumns === 1 ? "grid-cols-1" :
            effectiveColumns === 2 ? "grid-cols-1 md:grid-cols-2" :
            effectiveColumns === 3 ? "grid-cols-1 md:grid-cols-2 lg:grid-cols-3" :
            "grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
          )}
        >
          {renderedFields.map(renderField)}
        </div>
      )}
      {showEmptyToggle && (
        <div className={cn('-ms-2', renderedFields.length > 0 && 'mt-3')}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={toggleShowEmpty}
            className="h-11 sm:h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
          >
            {showEmptyOverride ? (
              <EyeOff className="h-3.5 w-3.5 me-1.5" />
            ) : (
              <Eye className="h-3.5 w-3.5 me-1.5" />
            )}
            {showEmptyOverride
              ? t('detail.hideEmptyFields', { defaultValue: 'Hide empty fields' })
              : t('detail.showEmptyFields', { count: emptyCount, defaultValue: 'Show {{count}} empty fields' })}
          </Button>
        </div>
      )}
    </>
  );

  // objectstack#27055 — the frameless face of the default record page: the
  // section's title row over a hairline, then the field grid. No card border,
  // no shadow. Every titled section folds from its title row (a native
  // button carrying `aria-expanded`, as the card face's disclosure does,
  // objectui#12625), whatever its group's `collapse`: on this page folding a
  // group is the reader's action, and `collapse` only picks the first state
  // (`defaultCollapsed`), so `'none'` and `'expanded'` both start open
  // (objectstack#36269). Forms, the designer preview and every other face
  // keep reading `collapsible`. An untitled section is the grid alone.
  if (frameless) {
    const titleRow = 'flex min-h-11 sm:min-h-9 w-full items-center justify-between gap-2 py-1.5 text-start text-sm font-medium text-foreground';
    return (
      <ReferenceChipContext.Provider value>
      <section
        className={cn('@container min-w-0', className)}
        data-detail-section-face="frameless"
        data-detail-section-list={listFace ? '' : undefined}
      >
        {section.title && (
          // The disclosure sits inside the group's heading, so heading
          // navigation still finds every titled group.
          <h3 className={cn('border-b border-border', headerColorClass(section.headerColor))}>
            <button
              type="button"
              aria-expanded={!isCollapsed}
              onClick={() => setIsCollapsed(!collapsedState)}
              className={cn(titleRow, 'rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}
            >
              <span className="flex min-w-0 items-center gap-2">
                {section.icon && <SectionIcon name={section.icon} />}
                <span className="truncate">{section.title}</span>
              </span>
              {/* At the row's right end, pointing down while the group is
                  folded and up while it is open (objectstack#36147). */}
              {isCollapsed ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              ) : (
                <ChevronUp className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              )}
            </button>
          </h3>
        )}
        {section.description && !isCollapsed && (
          <p className="mt-1 text-xs text-muted-foreground">{section.description}</p>
        )}
        {!isCollapsed && <div className={cn(section.title ? 'pt-2.5 pb-1' : '')}>{content}</div>}
      </section>
      </ReferenceChipContext.Provider>
    );
  }

  // Flat render: when section has no title, no border, and is not collapsible,
  // skip the Card chrome entirely. This is the universal case for an
  // auto-generated single section (no need for a "Details" wrapper around
  // a single block of fields).
  const isFlat = !section.title && !section.collapsible && section.showBorder === false;
  if (isFlat) {
    return <div className={cn(className)}>{content}</div>;
  }

  // objectui#12732 — on a print page a collapsible section takes this branch
  // too: it is always open there (objectui#11958), and paper cannot toggle,
  // so its header prints as this plain heading (title, icon, header colour,
  // description) instead of the disclosure button, chevron and hover chrome.
  if (!section.collapsible || isPrintPage) {
    return (
      <Card className={cn(section.showBorder === false ? 'border-none shadow-none' : '', className)}>
        {section.title && (
          <CardHeader className={cn('py-3 px-4 sm:py-4 sm:px-6', headerColorClass(section.headerColor))}>
            <CardTitle className="flex items-center justify-between text-base font-medium tracking-tight">
              <div className="flex items-center gap-2">
                {section.icon && <SectionIcon name={section.icon} />}
                <span>{section.title}</span>
              </div>
            </CardTitle>
            {section.description && (
              <p className="text-xs text-muted-foreground mt-1">{section.description}</p>
            )}
          </CardHeader>
        )}
        <CardContent className="pt-3 sm:pt-4 px-3 sm:px-6 pb-4 sm:pb-5">
          {content}
        </CardContent>
      </Card>
    );
  }

  return (
    <Collapsible
      open={!isCollapsed}
      onOpenChange={(open) => setIsCollapsed(!open)}
      className={className}
    >
      {/*
        objectui#9218 — the SAME decision branch 2 above makes, and only that
        one. `className` stays on the outer `Collapsible`: relocating it is a
        different behaviour, unmeasured by that card.
      */}
      <Card className={cn(section.showBorder === false ? 'border-none shadow-none' : '')}>
        {/*
          objectui#12625 — the disclosure is a NATIVE button inside the
          header, not the header itself. `CollapsibleTrigger asChild` on the
          `CardHeader` div used to hand the div `aria-expanded` and a click
          handler but no role and no tabindex: the section title was not a
          button in the accessibility tree and a keyboard user could not reach
          or toggle it. The button takes its name from the section title,
          carries `aria-expanded`, and Enter / Space toggle it natively. Its
          `after:` overlay spans the (now `relative`) header, so a click
          anywhere on the header still toggles, as before.
        */}
        <CardHeader className={cn(
          "relative py-3 px-4 sm:py-4 sm:px-6 cursor-pointer hover:bg-muted/50 transition-colors",
          headerColorClass(section.headerColor)
        )}>
          <CardTitle className="text-base font-medium tracking-tight">
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="flex w-full items-center justify-between text-start rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 after:absolute after:inset-0"
              >
                <span className="flex items-center gap-2">
                  {section.icon && <SectionIcon name={section.icon} />}
                  <span>{section.title}</span>
                </span>
                <span className="flex items-center gap-2">
                  {isCollapsed ? (
                    <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden />
                  )}
                </span>
              </button>
            </CollapsibleTrigger>
          </CardTitle>
          {section.description && !isCollapsed && (
            <p className="text-xs text-muted-foreground mt-1">{section.description}</p>
          )}
        </CardHeader>
        <CollapsibleContent>
          <CardContent className="pt-3 sm:pt-4 px-3 sm:px-6 pb-4 sm:pb-5">
            {content}
          </CardContent>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
};
