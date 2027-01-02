/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ObjectCalendar Component
 * 
 * A specialized calendar component that works with ObjectQL data sources.
 * Displays records as calendar events based on date field configuration.
 * Implements the calendar view type from @objectstack/spec view.zod ListView schema.
 * 
 * Features:
 * - Month/week/day calendar views
 * - Auto-mapping of records to calendar events
 * - Date range filtering
 * - Event click handling
 * - Color coding support
 * - Works with object/value data providers
 */

import React, { useEffect, useState, useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import type { ObjectCalendarSchema, DataSource, CalendarConfig } from '@object-ui/types';
import { errorCodeIs } from '@object-ui/types';
import { CalendarView, type CalendarViewEvent } from './CalendarView';
import { isTailwindColorToken } from './eventColorToken';
import { getVisibleDateRange, gridDayWall, instantOnGrid, wallDayText } from './visibleDays';
import { canFlagAllDay, daySpan, quickCreateDateLine, quickCreateEnd, type QuickCreateSpan } from './quickCreateSpan';
import {
  anchorDateFromResult,
  isCalendarRecordAnchor,
  recordAnchorQuery,
  resolveInitialDateMacro,
} from './initialDate';
import { usePullToRefresh } from '@object-ui/mobile';
import { firstDayOfWeek, useDisplayLocale } from '@object-ui/i18n';
import {
  useNavigationOverlay,
  useSafeTranslate,
  useObjectTranslation,
  useSafeFieldLabel,
  extractWriteErrorMessage,
  serverFaultMessage,
  isPermissionError,
  isExternalWriteRefusal,
  declaredUserMessage,
  useSettledSchema,
  NonGridRowCeilingNote,
  useDataInvalidation,
  useFilterScope,
  useResolvedFilter,
  classifyLoadError,
  usePredicateScope,
  notifyDataChanged,
} from '@object-ui/react';
import {
  RECORD_OVERLAY_DEFAULT_WIDTH,
  RecordDetailPanel,
  currentValuesOf,
  deriveRecordPageHref,
  isConcurrentUpdateError,
  updateAsSeen,
} from '@object-ui/plugin-detail';
import { usePermissions } from '@object-ui/permissions';
import { ChevronRight, Lock } from 'lucide-react';
import {
  cn,
  useIsMobile,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Button,
  Input,
  Label,
  NavigationOverlay,
  DataEmptyState,
  legacyRecordDrawerWidthKey,
  recordOverlayWidthStorageKey,
  toast,
  WithheldFieldsNotice,
} from '@object-ui/components';
import {
  fieldReadOnlyByHand,
  fieldStaticallyReadOnlyByHand,
  buildExpandFields,
  convertSortToQueryParams,
  declaredNameField,
  getRecordDisplayName,
  isExpandableFieldType,
  parentRelationshipFieldDef,
  recordDisplayValueAt,
  resolveNameField,
  createFieldColorResolver,
  resolveRecordSourceConfig,
  resolveRecordSourceObjectName,
  ValueDataSource,
  applyNonGridRowCeiling,
  nonGridRowCeilingQuery,
  type NonGridCeilingResult,
  getDisplayTimeZone,
  isCalendarDay,
  isRealCalendarDate,
  subscribeDisplayTimeZone,
  toDisplayDate,
  toDisplayDay,
  toDisplayWallClock,
  resolveAffordance,
  resolveFieldAffordance,
  readWithheldFieldNames,
  refersToWithheldField,
  withoutWithheldFilterFields,
  withoutWithheldSort,
  withheldNamesLeftOut,
  NO_WITHHELD_NAMES_LEFT_OUT,
  viewBindingFieldRefs,
  type SchemaLike,
} from '@object-ui/core';

/**
 * ⛔ RETIRED (objectui#8651) — a plugin-local `CalendarSchema` used to sit here,
 * and `ObjectCalendarComponentProps.schema` below was the union of it with
 * `ObjectGridSchema`. Both arms are gone; the prop is now the published schema
 * of the element this file is registered as (`index.tsx`, both tags).
 *
 * What the union cost, measured with the TypeScript checker on the merge-base
 * (`getPropertyOfType`, never a grep — objectui#8410). Of the fifteen keys this
 * renderer reads off the node, FOUR were declared on neither arm and EIGHT on
 * exactly one, while `ObjectCalendarSchema` already declared ELEVEN of the
 * fifteen.
 *
 * ⚠️ But the cast count is NOT twelve, and an earlier cut of this comment said
 * it was. `ObjectGridSchema` carried `BaseSchema`'s `[key: string]: any` (until
 * objectui#8347), so on the UNION the five `CalendarSchema`-only keys resolved through that index
 * signature and compiled with no cast at all. The checker on the union itself:
 * DECLARED 8 of 15 (`colorField` `dateField` `defaultView` `endField` `filter`
 * `objectName` `sort` `titleField`), NOT declared 7 (`allDayField` `calendar`
 * `data` `endDateField` `navigation` `startDateField` `staticData`), nonsense
 * control `false`. ⇒ SEVEN reads needed a cast, not twelve.
 *
 * ⭐ That reading is worse for the old shape, not better: those five compiled
 * silently as `any` — admitted through an index signature, never examined —
 * which is the objectui#6914 defect itself rather than an absence of one. A
 * cast at least announces the gap. The union's own index signature is `false`,
 * which is why the other seven had to be cast.
 *
 * The two arms failed differently and neither was salvageable:
 *
 *   - `ObjectGridSchema` is `type: 'object-grid'`. No producer hands this
 *     component one: the single call site is this package's `index.tsx`, whose
 *     two registrations both publish `OBJECT_CALENDAR_INPUTS`.
 *   - the local interface was absent from this package's barrel, so no importer
 *     could name it, and it SHADOWED `@object-ui/types`' own published
 *     `CalendarSchema` — the date-picker primitive reachable at `ui:calendar`
 *     only (objectui#8499). Its two distinctive members were the alias spellings
 *     `dateField` / `endField`, which objectui#8355 has since RETIRED at both
 *     faces — `getCalendarConfig` below reads the declared spellings only, and
 *     `@object-ui/types` refuses the two by name.
 *
 * The shape this leaves is the family's: `ObjectKanban` takes
 * `ObjectKanbanSchema`, `ObjectGantt` takes `ObjectGanttSchema`, `ObjectMap`
 * takes `ObjectMapSchema` — and `plugin-map` is registered under two tags with
 * one published props type, exactly as this package is.
 *
 * Pinned in `__tests__/calendarUnionReads-8651.test.tsx`.
 */

/**
 * Props of the `ObjectCalendar` React component.
 *
 * Renamed off the bare `ObjectCalendarProps` (objectui#4650): from 17.0.0
 * `@objectstack/spec/ui` owns that name, where it is the AUTHORED props
 * document of the `object-calendar` element — `z.input<typeof
 * ObjectCalendarPropsSchema>`, i.e. serialisable authoring keys only. This is
 * the RENDERER's props: a live `dataSource`, records pre-fetched by a parent,
 * and the host callbacks below, none of which can exist in authored metadata.
 * Two layers under one word, resolved the way this repo already resolved it for
 * `PageHeaderProps` -> `PageHeaderComponentProps` (app-shell) and the
 * `Record*ComponentProps` family in `@object-ui/types`.
 *
 * The barrel keeps `ObjectCalendarProps` as a deprecated alias of this type, so
 * no importer breaks. Tripwire: `__tests__/spec-symbol-4650.test.ts`.
 */
export interface ObjectCalendarComponentProps {
  schema: ObjectCalendarSchema;
  dataSource?: DataSource;
  className?: string;
  /** Pre-fetched records passed by a parent (e.g. ObjectView). When provided, skips internal data fetching. */
  data?: any[];
  /** Loading state propagated from a parent. Respected only when `data` is also provided. */
  loading?: boolean;
  onEventClick?: (record: any) => void;
  /**
   * TWO parameters since objectui#9357, and the second is not decoration: this
   * prop reaches `useNavigationOverlay` as its `onRowClick`, and `handleClick`
   * invokes it as `onRowClick(record, event)` — the modifier payload a host
   * needs to implement Cmd/Ctrl/middle-click for itself. Declaring one
   * parameter hid the second on the ONE line a host reads. Spelled `any` and
   * not `HandleClickModifiers` for the reason objectui#9341 measured on
   * `ObjectKanbanSchema.onCardClick`: that interface lives in
   * `@object-ui/react`, the published twins in `@object-ui/types` may not name
   * it, and a host that discovered the payload from the implementation
   * annotated it `React.MouseEvent` — which a narrower declaration refuses
   * contravariantly. `BaseSchema`'s own `onClick` / `onChange` / `onSubmit`
   * already use this spelling for exactly this situation.
   */
  onRowClick?: (record: any, event?: any) => void;
  onDateClick?: (date: Date) => void;
  /**
   * The host's record form, opened on `record`. This component calls it for
   * one gesture (objectui#12291): an empty-day click, or a range drag in the
   * week / day grid, on an object with a required field quick-create cannot
   * fill (`requiredFieldsQuickCreateCannotFill`). Quick-create could not
   * succeed there, so the gesture hands the day to the host's full create
   * form instead of offering the dialog: `record` is then a NEW record — it
   * carries no `id` — whose keys are the date fields the click sets, written
   * in their stored form, and the host pre-fills its create form with them.
   * The console's handler already reads a record without an id as a new one.
   * With no `onEdit`, that gesture offers nothing on such an object.
   */
  onEdit?: (record: any) => void;
  onDelete?: (record: any) => void;
  onNavigate?: (date: Date) => void;
  onViewChange?: (view: 'month' | 'week' | 'day') => void;
  /**
   * The days the calendar draws, reported to a host that fetches its records
   * for it (objectui#12081): on mount, and again whenever navigation or a view
   * change moves them. `start` is local midnight of the first day on screen and
   * `end` local midnight of the day after the last, so the range is half-open.
   *
   * This is the channel `ListView` windows its calendar fetch through: the
   * calendar alone knows which days it draws (the month grid's leading and
   * trailing days, the locale's first day of the week, the phone's day view),
   * so the host is told rather than left to infer them from `onNavigate` and
   * `onViewChange`, neither of which fires for the state the calendar opens
   * on.
   */
  onVisibleRangeChange?: (range: { start: Date; end: Date }) => void;
  onEventDrop?: (record: any, newStart: Date, newEnd?: Date) => void;
  locale?: string;
}

/**
 * Helper to get calendar configuration from schema.
 *
 * `filter` is the query filter and nothing else (objectui#7711) — the calendar
 * twin of the `filter.map` retirement `ObjectMap` took in objectui#4034.
 *
 * This function used to read the calendar's configuration out of
 * `schema.filter.calendar`, in an arm ABOVE the canonical read below, and the
 * comment on that canonical read called IT the "backward compatibility" one.
 * The contract was inverted there: `@objectstack/spec`'s
 * `ComponentPropsMap['object-calendar']` declares `calendar` as the
 * configuration container and `filter` as the base query filter, and admits no
 * `filter.calendar` spelling at all. Both the arm and that comment are gone —
 * this block consumes only what the spec declares.
 *
 * What the retired arm did: it made ONE authored key mean two incompatible
 * things at once. `filter: { calendar: 'team' }` — a legitimate condition on a
 * field literally named `calendar` — was read here as a `CalendarConfig`,
 * while the very same object still went to `$filter` on the wire below.
 *
 * ⚠️ Measured difference from the map twin, and the reason this retirement
 * needs no dev-time diagnostic rider like plugin-map's
 * `warnOnLegacyFilterMapConfig`:
 * - There is no `Array.prototype.calendar`, so `'calendar' in schema.filter`
 *   never fired on an array-shaped filter — where `'map' in schema.filter`
 *   fired on every single one of them, inherited method and merged `and` node
 *   included. Only an object-shaped filter carrying an own `calendar` key ever
 *   reached the retired arm.
 * - A schema whose only configuration lived under the retired spelling now
 *   returns null from here, and the early return answers null with the
 *   existing "Calendar configuration required" refusal screen. The map fell
 *   back to DEFAULT field names, which looks like bad data and is why it had
 *   to warn; the calendar names what is missing on screen. Nothing is dropped
 *   without a trace. (That screen's SECOND clause was reworded by
 *   objectui#8170 — it names `startDateField` and the view's `calendar` block
 *   now, and no longer demands the optional `titleField`. This citation is
 *   deliberately clipped to the clause that did not move.)
 *
 * ⛔ No compatibility rung and no deprecation window, per AGENTS.md #0.1: a
 * tolerant fallback fossilizes the wrong convention into a second de-facto
 * contract. Pinned in `__tests__/ObjectCalendar.filterIsNotAConfigSlot-7711.test.tsx`.
 */
/**
 * The config this component reads: the spec's `CalendarConfig` plus the ONE
 * objectui-local key it also honours.
 *
 * ⭐ Measured, objectui#8026 — `allDayField` is NOT a spec key, and the card
 * that named it "declared by the spec" was reading a different type.
 * `@objectstack/spec`'s `CalendarConfigSchema` is a `strictObject` of exactly
 * four keys (`startDateField`, `endDateField`, `titleField`, `colorField`) and
 * refuses `allDayField` BY NAME with an `unrecognized_keys` diagnostic — on the
 * pinned 17.3.0 and on objectstack `main`. The `@default 'allDay'` doc comment
 * lives on `@object-ui/types`' `CalendarViewSchema`, which is the SIBLING
 * `calendar-view` element's own type, not this one.
 *
 * The lane `allDayField` really rides is objectui's own, and it is deliberate:
 * `@object-ui/types`' `CalendarConfig` mirror derives from the spec schema and
 * keeps `.passthrough()` explicitly for this, naming this key — "the renderers
 * grow config knobs ahead of the protocol (calendar's `allDayField`, for one),
 * and stripping them here would silently disable a shipped capability"
 * (`packages/types/src/zod/objectql.zod.ts`). That is the same class objectui's
 * sanctioned `defaultView` occupies: the spec refuses `defaultView` on this
 * object in exactly the same shape, and this component has honoured it for
 * releases. So honouring `allDayField` widens no accept set — objectui's
 * published validator already admits it, `ListView` already collects it into
 * the fetch, and `ObjectView` already forwards it verbatim.
 */
type ObjectCalendarConfig = CalendarConfig & {
  /** Record field carrying the all-day flag. objectui-local — see above. */
  allDayField?: string;
};

/**
 * ⛔ RETIRED — THE TWO PRE-#2231 ALIAS RUNGS ARE GONE (objectui#8355, director
 * seat, 2026-09-16, class-1 self-adjudication: "retire the aliases at both
 * faces, now"). `dateField` and `endField` were read here as a cast on the node
 * — `startDateField || dateField`, `endDateField || endField` — and this
 * function now reads the declared spellings only.
 *
 * ## THE OTHER HALF, and why it is not optional
 *
 * ⚠️ An earlier attempt removed exactly this ladder and BROKE A LIVE AUTHORING
 * PATH (recorded on objectui#8651). The census behind it was false in two ways
 * worth keeping: the producer does not write the key literally, it SPREADS the
 * authored block, so a word-boundary text census is structurally blind to it;
 * and the regex it used could not have matched a TypeScript optional member
 * either. What made the breakage SILENT, though, was neither of those — it was
 * that nothing refused the key. The node still validated, the alias still
 * arrived, nothing read it, and the author met this file's generic "Calendar
 * configuration required" screen, which names the canonical keys and says
 * nothing about the key they actually wrote.
 *
 * ⇒ the ruling lands the removal TOGETHER WITH the refusal that makes the same
 * document fail loudly instead: `@object-ui/types` declares both spellings as
 * `aliasKeyRefusal()` arms on the view-level calendar block, on this element's
 * own `calendar` container, and on the FLAT node face — so
 * an author writing `dateField` is refused BY NAME at the key path, pointed at
 * `startDateField`, on every surface. `ListView`'s calendar branch stops
 * flattening the two onto the node in the same change. ⛔ Never remove one half
 * without the other: ladder-without-tombstone is the known-bad state, and it is
 * the state that shipped once already.
 *
 * ⚠️ Option A — normalise at the producer, i.e. keep translating `dateField` to
 * `startDateField` in `ListView` — was put to the director seat and REFUSED as
 * the end state, on the ground that it keeps a second spelling alive at the
 * producer, which is the lenient alias AGENTS.md #0.1 names. ⛔ Do not reopen it
 * by adding a fold anywhere on this path.
 *
 * Pinned in `__tests__/calendarUnionReads-8651.test.tsx` (the read census and
 * the render legs) and, for the refusal itself, in `@object-ui/types`'
 * `calendar-date-alias-refusal-8355.test.ts` and `plugin-list`'s
 * `ListView.calendarAliasRefused-8355.test.tsx`.
 */
function getCalendarConfig(schema: ObjectCalendarSchema): ObjectCalendarConfig | null {
  // The declared configuration container — the one place the binding is read,
  // as the spec declares it.
  //
  // ⛔ No flat fallback (objectstack#25923). The five field-name keys written
  // FLAT on the node (`startDateField`, `endDateField`, `titleField`,
  // `colorField`, `allDayField`) are not read: `@objectstack/spec` refuses all
  // five on `object-calendar` and prescribes this block, `@object-ui/types`
  // declares none of them, and both producers in this tree (`ListView`, and
  // `ObjectView`'s `generateViewSchema`) hand the view's block on as
  // `calendar`. A node that carries them and no block reaches the "Calendar
  // configuration required" refusal screen, whose hint names the block. The
  // stored-row census taken before the read retired found no stored flat row.
  return schema.calendar ? (schema.calendar as ObjectCalendarConfig) : null;
}

/**
 * The value a moved or quick-created event writes into one of its date fields
 * (objectui#10866).
 *
 * A field declared `date` holds a calendar day, the spec's `YYYY-MM-DD`
 * storage form, so it is written as the day the calendar shows for `date`: the
 * display zone's day of an instant, and the day itself for a stored one.
 * ⛔ Never `toISOString()` for it: a stored day was read at local midnight
 * (`toDisplayDate`), and the UTC spelling of a local midnight names the
 * PREVIOUS day everywhere east of UTC. Any other declared type (`datetime`) is
 * written as the instant.
 *
 * With no declared type to ask (the adapter exposes no object schema), the
 * stored value's own shape answers: the same split `toDisplayDate` made when it
 * read the value, so a write never disagrees with the read that placed the
 * event. A quick-create has no stored value, so it keeps the instant there.
 */
function toStoredDateValue(date: Date, declaredType: unknown, stored: unknown, timeZone: string | undefined): string {
  return isDateOnlyField(declaredType, stored) || isCalendarDay(date)
    ? toStoredWallClock(toDisplayWallClock(date, timeZone), declaredType, stored, timeZone)
    : date.toISOString();
}

/**
 * {@link toStoredDateValue} for a time that is still a reading of the page's
 * clock (`toDisplayWallClock`), such as the start of today.
 */
function toStoredWallClock(
  wallClock: number,
  declaredType: unknown,
  stored: unknown,
  timeZone: string | undefined,
): string {
  return isDateOnlyField(declaredType, stored)
    ? wallDayText(wallClock)
    : instantOnGrid(wallClock, timeZone).toISOString();
}

/**
 * Does `stored` name the time `date` is? Read the way the grid read it to place
 * the event (`toDisplayDate`, on the page's clock, so a stored day matches the
 * midnight the time grid draws it at); an empty or unparseable value never
 * matches, so a drop onto a record with no value there still writes.
 */
function sameTime(date: Date, stored: unknown, timeZone: string | undefined): boolean {
  if (typeof stored !== 'string' && typeof stored !== 'number' && !(stored instanceof Date)) return false;
  if (stored === '') return false;
  const read = toDisplayDate(stored);
  return !isNaN(read.getTime()) && toDisplayWallClock(read, timeZone) === toDisplayWallClock(date, timeZone);
}

/** Does this date field hold a calendar day? {@link toStoredDateValue}'s split. */
function isDateOnlyField(declaredType: unknown, stored: unknown): boolean {
  return typeof declaredType === 'string'
    ? declaredType === 'date'
    : typeof stored === 'string' && isRealCalendarDate(stored);
}

/** The end field a quick-create writes; one field bound as start and end holds the start. */
function quickCreateEndField({ startDateField, endDateField }: ObjectCalendarConfig): string | undefined {
  return endDateField === startDateField ? undefined : endDateField;
}

/**
 * The values a quick-create writes for its span, and the ones its hand-off to
 * the host's full create form pre-fills (objectui#12291): the start field, the
 * end field when the calendar binds one, each in its stored form
 * ({@link toStoredDateValue}), and the all-day flag of a whole-day span.
 */
function quickCreateSpanValues(
  config: ObjectCalendarConfig,
  fieldDefs: Record<string, { type?: unknown } | undefined> | undefined,
  span: QuickCreateSpan,
  timeZone: string | undefined,
): Record<string, string | boolean> {
  const { startDateField, allDayField } = config;
  const endField = quickCreateEndField(config);
  const typeOf = (field: string) => fieldDefs?.[field]?.type;
  const stored = (field: string, at: Date) => toStoredDateValue(at, typeOf(field), undefined, timeZone);
  return {
    [startDateField]: stored(startDateField, span.start),
    ...(endField ? { [endField]: stored(endField, quickCreateEnd(span, isDateOnlyField(typeOf(endField), undefined))) } : {}),
    ...(span.allDay && allDayField ? { [allDayField]: true } : {}),
  };
}

/** A field definition, as much of it as quick-create reads. */
interface QuickCreateFieldDef {
  type?: unknown;
  required?: unknown;
  readonly?: unknown;
  uiReadonly?: unknown;
  system?: unknown;
  defaultValue?: unknown;
  options?: unknown;
  choices?: unknown;
  name?: string;
  apiName?: string;
}

/** The object schema's fields as `[name, definition]` pairs, keyed map or array. */
function quickCreateFieldEntries(fieldsMeta: unknown): [string, QuickCreateFieldDef | undefined][] {
  if (!fieldsMeta || typeof fieldsMeta !== 'object') return [];
  return Array.isArray(fieldsMeta)
    ? (fieldsMeta as QuickCreateFieldDef[]).map((f) => [f.name ?? f.apiName ?? '', f])
    : Object.entries(fieldsMeta as Record<string, QuickCreateFieldDef | undefined>);
}

/**
 * What quick-create writes for a required field its dialog does not ask for,
 * or `undefined` when it has nothing to write.
 *
 * ⭐ This is THE statement of the set quick-create can fill (objectui#12291),
 * and both halves of quick-create read it: `submitQuickCreate` writes these
 * values, and {@link requiredFieldsQuickCreateCannotFill} asks the same
 * question before the dialog is offered. So the dialog appears exactly when
 * the write it sends carries every required field. ⛔ Never a second copy of
 * the set beside the check: two copies drift, and the drift is a dialog that
 * cannot succeed.
 *
 * ⛔ Not widened to guess. A required lookup has no value this component
 * could know; an object that has one gets the host's full create form, which
 * asks for it.
 */
function quickCreateFill(def: QuickCreateFieldDef): { value: unknown } | undefined {
  if (def.defaultValue !== undefined && def.defaultValue !== null) {
    return { value: def.defaultValue };
  }
  const t = def.type;
  if (t === 'select' || t === 'picklist' || t === 'status') {
    const opts = (def.options || def.choices || []) as unknown[];
    const first = opts[0];
    if (first === undefined) return undefined;
    if (typeof first !== 'object' || first === null) return { value: first };
    const option = first as { value?: unknown; id?: unknown };
    return { value: option.value ?? option.id };
  }
  if (t === 'boolean' || t === 'checkbox') return { value: false };
  if (t === 'number' || t === 'integer' || t === 'decimal' || t === 'currency' || t === 'percent') {
    return { value: 0 };
  }
  // A required text, date, lookup or any other type has nothing to write
  // here: the write leaves it empty and the server refuses it.
  return undefined;
}

/**
 * The required fields a quick-create write would leave empty (objectui#12291):
 * required, not among the keys the dialog writes itself (`provided` — the
 * title field and the date fields), and outside {@link quickCreateFill}'s set.
 * Read from the field definitions this component already holds, never from a
 * server round trip.
 *
 * A required field the server fills on insert needs no input and is not
 * counted: one declared `readonly` or `system`, or of type `autonumber`. Those
 * are the three exemptions objectql's insert walk (`validateRecordInScope`,
 * with `isCallerWritableField`) makes before its required check, so a write
 * that leaves them empty is not refused for them.
 */
function requiredFieldsQuickCreateCannotFill(fieldsMeta: unknown, provided: ReadonlySet<string>): string[] {
  const unfillable: string[] = [];
  for (const [name, def] of quickCreateFieldEntries(fieldsMeta)) {
    if (!name || provided.has(name) || !def?.required) continue;
    if (def.readonly === true || def.system === true || def.type === 'autonumber') continue;
    // A field read-only by hand (`uiReadonly`) is left out of the write, as
    // the create dialog leaves it out (objectstack#37448): the server applies
    // its `defaultValue`, and without one the write would be refused for it.
    if (fieldStaticallyReadOnlyByHand(def)) {
      if (def.defaultValue === undefined || def.defaultValue === null) unfillable.push(name);
      continue;
    }
    if (!quickCreateFill(def)) unfillable.push(name);
  }
  return unfillable;
}

/**
 * The fields the quick-create dialog writes itself — the title field and the
 * date fields — that are read-only by hand on every record (`readonly` or
 * `uiReadonly`, the static half of `fieldStaticallyReadOnlyByHand`; a create
 * is judged by the static half only, objectstack#37448). The dialog cannot
 * leave them out of its own write, so where one is locked the gesture goes to
 * the host's full create form, which leaves it off.
 */
function quickCreateLockedOwnFields(config: ObjectCalendarConfig, fieldsMeta: unknown): string[] {
  const defs = new Map(quickCreateFieldEntries(fieldsMeta));
  return [config.titleField || 'name', config.startDateField, config.endDateField]
    .filter((key): key is string => !!key)
    .filter((key) => fieldStaticallyReadOnlyByHand(defs.get(key)));
}

/**
 * A record the calendar cannot place: the field declared as `startDateField`
 * carries no value on it, so there is no date to draw and none is invented
 * (`bc5870c9f`). Deliberately just an id and a display title — the ruled
 * affordance is a count and a list, so nothing here feeds a scheduling gesture.
 */
interface UnscheduledRecord {
  id: string | number;
  title: string;
}

/**
 * What the page calls one record of the object: the label the server serves,
 * already translated (objectstack#30390), else the app's translation of it,
 * else nothing. A machine name is never the fallback.
 */
function objectNoun(
  objectSchema: { label?: unknown } | null | undefined,
  objectName: string | undefined,
  labels: ReturnType<typeof useSafeFieldLabel>,
): string {
  const served = typeof objectSchema?.label === 'string' ? objectSchema.label.trim() : '';
  return served || (objectName && 'objectLabel' in labels ? labels.objectLabel({ name: objectName, label: '' }) : '');
}

/**
 * A write the server refused because the record is not there for this
 * session: `404 RECORD_NOT_FOUND`, which a deleted row and a row row-level
 * security no longer shows this user both answer. Read from the error and its
 * `details`, the pair the adapter boundary parks the envelope in.
 */
function isRecordNotFound(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { httpStatus?: unknown; status?: unknown; statusCode?: unknown; details?: unknown };
  if (errorCodeIs(e, 'RECORD_NOT_FOUND') || errorCodeIs(e.details, 'RECORD_NOT_FOUND')) return true;
  return (e.httpStatus ?? e.status ?? e.statusCode) === 404;
}

/**
 * The object the field `name` points at, or `''` when it points at none. A
 * person field's object is fixed by its type.
 */
function titleTargetOf(fields: any, name: unknown): string {
  if (typeof name !== 'string') return '';
  const def = parentRelationshipFieldDef(fields, name) as { type?: string; reference?: unknown } | undefined;
  if (!isExpandableFieldType(def)) return '';
  if (typeof def?.reference === 'string' && def.reference) return def.reference;
  return def?.type === 'user' ? 'sys_user' : '';
}

/**
 * The name of the record a reference field holds, or `undefined` for one the
 * reader was not given: the server leaves the bare id of a record they may not
 * read, or that is deleted. The record is named by its own name field. Its
 * stored id is no name, whether that field is the id, is a reference that holds
 * another record's id, or `Record #<id>` stands for a name that is withheld.
 * `targetDef` is absent while the record's object is unknown; the record is
 * then named by the usual name fields.
 */
function referencedRecordName(value: unknown, targetDef: any): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  let name: string | undefined;
  if (record.readRefused === true) {
    name = recordDisplayValueAt(record, 'name');
  } else if (targetDef) {
    const nameField = resolveNameField(targetDef);
    if (isExpandableFieldType(parentRelationshipFieldDef(targetDef.fields, nameField))) return undefined;
    name = recordDisplayValueAt(record, nameField);
  } else {
    name = recordDisplayValueAt({ record }, 'record');
  }
  const id = String(record.id ?? record._id);
  return name === id || name === `Record #${id}` ? undefined : name;
}

/** A record served by name alone whose name is withheld too: all it says is its id. */
function isUnnamedRefusal(value: any): boolean {
  return value?.readRefused === true && referencedRecordName(value, undefined) === undefined;
}

export const ObjectCalendar: React.FC<ObjectCalendarComponentProps> = ({
  schema,
  dataSource,
  className,
  data: externalData,
  loading: externalLoading,
  onEventClick,
  onRowClick,
  onDateClick,
  onEdit,
  onNavigate,
  onViewChange,
  onVisibleRangeChange,
  onEventDrop,
  locale,
}) => {
  const tt = useSafeTranslate();
  // `useSafeTranslate` takes a plain English fallback and passes NO options to
  // i18next, so it cannot fill a `{{count}}` hole — the unscheduled label needs
  // one, and reads its key through `useObjectTranslation` instead. Both spell
  // the provider-less fallback the same way (objectui#6219), so the label is
  // correct whether or not an `I18nProvider` is mounted.
  const { t } = useObjectTranslation();
  // The app's translation of the object label, for a refusal toast that names
  // the object when the served schema carries no label of its own.
  const labels = useSafeFieldLabel();
  // The locale the quick-create dialog formats its date and time with: the
  // month grid's own rule (`CalendarView`'s `effectiveLocale`), so the dialog
  // never disagrees with the cell it opened from. A set `locale` prop is the
  // host's choice and still wins; unset (or the grid's `"default"` spelling),
  // it is the DISPLAY locale, never the machine's (objectui#10668).
  const displayLocale = useDisplayLocale();
  const dialogLocale = locale !== undefined && locale !== 'default' ? locale : displayLocale;
  // When the parent (e.g. ObjectView) pre-fetches data and passes it via the `data` prop,
  // we must not trigger a second fetch. Detect external data by checking for an array.
  const hasExternalData = Array.isArray(externalData);

  const [data, setData] = useState<any[]>(hasExternalData ? externalData! : []);
  const [loading, setLoading] = useState(hasExternalData ? (externalLoading ?? false) : true);
  const [error, setError] = useState<Error | null>(null);
  /**
   * Did the platform row ceiling bite, and how large was the whole filtered
   * result set (objectui#7210)? Carried from the response that knew it —
   * `data.length === NON_GRID_ROW_CEILING` cannot tell a capped result set
   * apart from one that is exactly that size.
   */
  const [rowCeiling, setRowCeiling] = useState<NonGridCeilingResult | null>(null);
  // `calendar.initialDate` seeds the date ONCE, on mount (`./initialDate`): a
  // date-macro token here, synchronously, so the first visible range reported
  // is already the seeded one; a record anchor by the one-row read below. Absent
  // or unresolvable ⇒ today. After the seed, user navigation owns the date.
  //
  // The seed is an instant or a stored day, and the day it opens on is that
  // value's day in the display zone, read again if the zone arrives after the
  // mount: "today" is the workspace's, not the browser's (objectstack#42896).
  const timeZone = useSyncExternalStore(subscribeDisplayTimeZone, getDisplayTimeZone, getDisplayTimeZone);
  const [mounted] = useState(() => ({ at: new Date(), initialDate: schema.calendar?.initialDate }));
  const [anchorDate, setAnchorDate] = useState<Date | null>(null);
  const [navigatedDate, setNavigatedDate] = useState<Date | null>(null);
  const openedOnMs = toDisplayDay(
    anchorDate ?? resolveInitialDateMacro(mounted.initialDate, mounted.at) ?? mounted.at,
    timeZone,
  ).getTime();
  const currentDate = useMemo(() => navigatedDate ?? new Date(openedOnMs), [navigatedDate, openedOnMs]);
  // Set by the first user navigation, so a record-anchor answer that arrives
  // later never moves a calendar the user has already moved.
  const userNavigatedRef = useRef(false);
  // Disclosure state of the "unscheduled" area (`bc5870c9f`). Collapsed by
  // default, as ruled: the count is always on screen, the list is opt-in.
  // Component state is the right home per AGENTS.md §5 #8 — nobody would share
  // or bookmark it — and it survives a data refresh because a refetch re-renders
  // this component rather than remounting it.
  const [unscheduledOpen, setUnscheduledOpen] = useState(false);
  const isMobile = useIsMobile();
  const schemaDefaultView = schema.defaultView;
  // Lazy initializer: read window.innerWidth synchronously so SSR-friendly
  // useIsMobile (which returns false on first render) doesn't lock us into
  // a 24-hour day grid on phones.
  const [view, setView] = useState<'month' | 'week' | 'day'>(() => {
    const wantsDay = schemaDefaultView === 'day' || !schemaDefaultView;
    const isMobileSync = typeof window !== 'undefined' && window.innerWidth < 768;
    if (isMobileSync && wantsDay) return 'month';
    return schemaDefaultView || 'month';
  });
  // If the viewport later transitions into mobile (rotation, resize) while
  // sitting on day view, downgrade to month.
  useEffect(() => {
    if (isMobile && view === 'day' && (schemaDefaultView === 'day' || !schemaDefaultView)) {
      setView('month');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMobile]);

  // objectui#12081 — the days on screen, for a host that fetches for this
  // calendar. Under the locale's first day of the week, read by the rule
  // `CalendarView` reads it with (`dialogLocale` is that rule, above), and
  // through the helper the grids draw with, so the reported range is the drawn
  // one. Keyed on the two instants, never on an identity (AGENTS.md #10): an
  // unchanged range reports nothing. The host callback is read through a ref,
  // refreshed after every commit and before the report runs, so a host that
  // hands a fresh function each render does not re-report.
  const visibleRange = getVisibleDateRange(currentDate, view, firstDayOfWeek(dialogLocale));
  const visibleStartMs = visibleRange.start.getTime();
  const visibleEndMs = visibleRange.end.getTime();
  const onVisibleRangeChangeRef = useRef(onVisibleRangeChange);
  useEffect(() => {
    onVisibleRangeChangeRef.current = onVisibleRangeChange;
  });
  useEffect(() => {
    onVisibleRangeChangeRef.current?.({ start: new Date(visibleStartMs), end: new Date(visibleEndMs) });
  }, [visibleStartMs, visibleEndMs]);
  const [refreshKey, setRefreshKey] = useState(0);

  // P2: Auto-subscribe to DataSource mutation events (standalone mode only).
  // When rendered as a child of ObjectView with external data, parent handles refresh.
  useEffect(() => {
    if (hasExternalData) return; // Parent handles refresh
    if (!dataSource?.onMutation || !schema.objectName) return;
    const unsub = dataSource.onMutation((event: any) => {
      if (event.resource === schema.objectName) {
        setRefreshKey(k => k + 1);
      }
    });
    return unsub;
  }, [dataSource, schema.objectName, hasExternalData]);

  const handlePullRefresh = useCallback(async () => {
    setRefreshKey(k => k + 1);
  }, []);

  const { ref: pullRef, isRefreshing, pullDistance } = usePullToRefresh<HTMLDivElement>({
    onRefresh: handlePullRefresh,
    enabled: !!dataSource && !!schema.objectName,
  });

  // `'array'` — the arm `object-calendar`'s published `data` row declares
  // (objectui#8348, decision batch #83, 「8348 以协议为准」). MEASURED on
  // `@objectstack/spec` 17.4.0: `ComponentPropsMap['object-calendar'].data` is
  // `z.array(z.unknown()).optional()`, *"Pre-fetched records — skips the
  // internal fetch"*, and this package's own registration publishes the same
  // arm (`{ name: 'data', type: 'array' }` in `index.tsx`). So the
  // `{ provider, items }` config object — which that row refuses by KIND, and
  // which `os validate` and the save gate therefore refuse — is no longer a
  // record source here either. An authored ARRAY is unchanged: it still reaches
  // this ladder verbatim (so `staticData` and `objectName` stay unreached, as
  // the registration's description promises) AND reaches the component as the
  // `data` PROP through `index.tsx`'s `resolveExternalData`, which is what
  // actually draws it.
  //
  // ⚠️ The three members are passed one by one instead of handing the whole
  // node over (objectui#8651): they are exactly what the resolver documents
  // itself as reading, so the call site cannot come to depend on a key the
  // ladder does not read.
  //
  // ⭐ THE CAST HERE IS GONE (`ab856ed30`), and its absence is the assertion.
  // `data` used to be spelled `schema.data as ViewData | undefined` because the
  // shared resolver's PARAMETER declared a flat `data?: ViewData` while its own
  // `dataArm` contract — and its `authoredDataIsOnTheDeclaredArm` predicate,
  // which takes `unknown` — admit an ARRAY on the `'array'` arm, the arm this
  // block declares (`ObjectCalendarSchema.data`, objectui#9239/#8348). The
  // signature contradicted the function's own documented contract, and the
  // retired props union had hidden it: `ObjectGridSchema.data` is `ViewData`,
  // so the call type-checked while saying something this block does not mean.
  // That parameter is now arm-indexed (`AuthoredRecordSourceData<'array'>` is
  // `unknown[]`), so the compiler reads the arm this site already passes and a
  // cast is no longer load-bearing — ⛔ do not reintroduce one here, where it
  // would silence the next such disagreement instead of reporting it.
  const dataConfig = useMemo(() => resolveRecordSourceConfig(
    {
      objectName: schema.objectName,
      data: schema.data,
      staticData: schema.staticData,
    },
    'array',
  ), [
    schema.data,
    schema.staticData,
    schema.objectName,
  ]);
  // Every key `getCalendarConfig` reads, and nothing it does not: since
  // objectstack#25923 that is the `calendar` block alone.
  //
  // `schema.filter` used to head this list, because the function used to read
  // `schema.filter.calendar` (objectui#7711). With that arm retired, keeping
  // `filter` here would say the calendar's CONFIGURATION depends on the query
  // filter — the very claim that card removed — and would recompute on every
  // filter change for nothing. Pinned in
  // `__tests__/ObjectCalendar.filterIsNotAConfigSlot-7711.test.tsx`.
  //
  // ⚠️ The direction matters: this list is exactly what `getCalendarConfig`
  // reads, in BOTH directions, so an entry for a key that function no longer
  // reads would be as wrong as a missing one. The two pre-#2231 alias rungs
  // left it with objectui#8355, and the five flat field-name keys left it with
  // the flat fallback read (objectstack#25923). A key inside the block — the
  // load-bearing `allDayField` of objectui#8026 among them — reaches the
  // memo through the block's identity. The behaviour rows live in
  // `__tests__/ObjectCalendar.allDayFieldIsHonoured-8026.test.tsx`.
  const calendarConfig = useMemo(() => getCalendarConfig(schema), [schema.calendar]);
  const hasInlineData = dataConfig?.provider === 'value';
  /**
   * The record-fetch effect below used to key on `dataConfig` itself — the
   * whole memoised object identity. `useMemo` carries no semantic
   * guarantee (React may discard its cache and recompute), and
   * `resolveRecordSourceConfig(schema)` builds a fresh wrapper object on every call
   * even when its own deps haven't changed, so a discard alone was enough
   * to re-run the effect and refetch. `dataProvider` and `dataItems` are
   * the remaining primitive fields that effect reads off `dataConfig` —
   * `schemaObjectName` below already covers the `object` field for the
   * same purpose. Keying on all three instead of the container object
   * makes a cache discard a no-op (objectui#6592).
   */
  const dataProvider = dataConfig?.provider;
  const dataItems = dataConfig?.provider === 'value' ? dataConfig.items : undefined;

  // ⭐ objectui#6453 — this replaces a `useRef` written in the render body
  // (`objectSchemaRef.current = objectSchema`), which existed so the fetch
  // effect below could read the schema without listing it as a dependency.
  // That bought the effect one run per mount and paid for it with the
  // expansion, permanently: on that one run the ref was still `null`,
  // `buildExpandFields` saw no fields, and the standalone calendar's query went
  // out with no `$expand` at all — so every lookup / master_detail / user /
  // tree field rendered from its raw foreign-key id, forever.
  //
  // The KEY is the object the record query will use, which on this component is
  // NOT simply `schema.objectName`: an authored `data` block can name a
  // different object. Comparing it during render means switching objects closes
  // the gate in the same commit that changes it, not one commit later, so no
  // query can carry the previous object's expand set.
  const schemaObjectName = resolveRecordSourceObjectName(schema, dataConfig);
  const schemaKey = schemaObjectName ?? '';
  /**
   * Has the object schema for THIS object finished resolving? Note what this is
   * NOT: "`objectSchema` is truthy". A calendar whose adapter exposes no
   * `getObjectSchema`, or whose schema read failed, must still fetch its
   * records — gating on a truthy schema would leave those calendars empty
   * forever. "Settled with nothing" and "not yet settled" are different states
   * and only the second may hold the query.
   */
  //
  // Since objectui#7225 (maintainer ruling B, 2026-09-02) this is the SHARED
  // `useSettledSchema`. `ObjectCalendar` was #6482's named obstacle to that
  // convergence, and the obstacle turned out to be about the GATE half, which
  // the hook deliberately leaves local (the record effect below still gates
  // only its `object`-provider branch). The RESOLUTION half fits via the
  // recipe the hook's own doc comment prescribes for this component by name:
  // an inline `value` data set issues no metadata read, so it is expressed as
  // "there is no source to read from" — `dataSource: undefined` — rather than
  // as a second "should fetch" flag. The hook settles-with-`null` on that
  // path, which is exactly what the hand copy's `hasInlineData` exit did.
  const { ready: objectSchemaReady, def: objectSchema } = useSettledSchema<any>(
    schemaKey,
    hasInlineData ? undefined : dataSource,
  );

  // The fields an event may be titled by, where they point at another record,
  // and the objects those records are named by.
  const titleField = calendarConfig?.titleField;
  const ownNameField = declaredNameField(objectSchema);
  const { ready: titleTargetReady, def: titleTargetDef } = useSettledSchema<any>(titleTargetOf(objectSchema?.fields, titleField), dataSource);
  const { ready: nameTargetReady, def: nameTargetDef } = useSettledSchema<any>(titleTargetOf(objectSchema?.fields, ownNameField), dataSource);
  // Events a host hands over can arrive before these definitions. Until then a
  // stored id cannot be told from a name, so no event is drawn. The grid is:
  // the view a phone opens in depends on when `CalendarView` mounts.
  const titlesReady = hasInlineData || typeof dataSource?.getObjectSchema !== 'function'
    || (objectSchemaReady && titleTargetReady && nameTargetReady);

  /**
   * What an event is called, in the grid and at the head of the opened record:
   * the view's title field, then the ladder of `getRecordDisplayName`. Before
   * any rung reads a record, each reference in it is replaced by the name of
   * what it points at, or by nothing, so a stored id is never a title. The
   * calendar subscription of the same view answers the same.
   */
  const resolveTitle = useCallback((record: Record<string, any>): string => {
    const shown = { ...record };
    for (const field of buildExpandFields(objectSchema?.fields)) {
      if (field === titleField) shown[field] = referencedRecordName(record[field], titleTargetDef);
      else if (field === ownNameField) shown[field] = referencedRecordName(record[field], nameTargetDef);
      else if (typeof record[field] !== 'object' || isUnnamedRefusal(record[field])) delete shown[field];
    }
    return getRecordDisplayName(objectSchema, shown, { titleField });
  }, [objectSchema, titleField, ownNameField, titleTargetDef, nameTargetDef]);

  // Permissions context, read here rather than inside the fetch effect below:
  // an effect's DEPENDENCY ARRAY is evaluated during render, so `perms` has to
  // be a binding that already exists by the time this component's render
  // reaches that effect (objectui#7230, same structural note PR #7229 recorded
  // for `ListView`'s memo).
  const perms = usePermissions();

  // Sync external data/loading changes from parent (e.g. ObjectView re-fetches after filter change)
  useEffect(() => {
    if (hasExternalData) {
      setData(externalData!);
      // ...and drop any ceiling this component's OWN fetch had reported
      // (objectui#7210). A parent that hands over `data` owns the query, so it
      // owns whether that query was capped; a `truncated` left over from a
      // fetch whose rows are no longer on screen is a footnote about a result
      // set that is not being drawn. Every other `setData` path here already
      // resets it — this was the one that did not.
      setRowCeiling(null);
      // ...and an error from that fetch, for the same reason (objectui#10663):
      // the rows now on screen are not the query that failed.
      setError(null);
    }
  }, [externalData, hasExternalData]);

  useEffect(() => {
    if (hasExternalData && externalLoading !== undefined) {
      setLoading(externalLoading);
    }
  }, [externalLoading, hasExternalData]);

  // objectui#10572 — the data-invalidation bus (`notifyDataChanged` from
  // `@object-ui/react`), read the objectui#10494 way: the nonce moves when a
  // write to the object this calendar QUERIES is declared, and the fetch
  // effect below names it, so the events are re-read. The `onMutation`
  // subscription above cannot see a write that bypasses the data source (a
  // page action over raw HTTP); the bus can. Subscribed only on the `object`
  // provider without external data — inline and external events are not this
  // effect's query.
  const invalidationNonce = useDataInvalidation(
    !hasExternalData && dataProvider === 'object' ? schemaObjectName || undefined : undefined,
  );

  // objectui#10666 — the node's own `filter`, with every context token
  // (`{current_user_id}`, `{current_org_id}`, the date macros) resolved ONCE
  // through `@object-ui/core`'s shared `resolveFilterPlaceholders`, against the
  // session scope the host provides, and HELD by structure (`useResolvedFilter`
  // in `@object-ui/react`). A directly authored calendar sent the literal token
  // on `$filter` before. Both query paths below (the `object` fetch and the
  // inline `ValueDataSource`) and the effect's dependency list read THIS, never
  // the raw `schema.filter`, so a re-render that rebuilds an equal filter does
  // not re-query.
  const filterScope = useFilterScope();
  const queryFilter = useResolvedFilter(schema.filter, filterScope);

  // objectstack#40991 — the withheld names this calendar's own read leaves out
  // (its filter's comparisons, its sort entries), drawn as the list view's
  // notice line. A calendar whose events come from a host draws none: the host
  // prunes its own request and says so itself.
  const withheldLeftOut = useMemo(
    () => (!hasExternalData && dataProvider === 'object'
      ? withheldNamesLeftOut(readWithheldFieldNames(objectSchema), {
          filter: queryFilter,
          sort: schema.sort,
          // objectstack#41020 — and its own `calendar` block bindings (a
          // withheld start date places no event), as the list view names them.
          refs: viewBindingFieldRefs(calendarConfig),
        })
      : NO_WITHHELD_NAMES_LEFT_OUT),
    [hasExternalData, dataProvider, objectSchema, queryFilter, schema.sort, calendarConfig],
  );

  // Fetch data based on provider
  useEffect(() => {
    // Skip internal fetch when data is managed by a parent component
    if (hasExternalData) return;

    // ⭐ objectui#6453 — the object schema GATES this query; it does not refine
    // it afterwards. Measured on THIS component (instrumented adapter, three
    // latency profiles), the alternative — putting `objectSchema` in the
    // dependency list below — costs two queries and, when the schema read is
    // the slower of the two, a THREE-step paint: raw ids, back to the
    // "Loading calendar..." placeholder (this effect calls `setLoading(true)`
    // on re-run, and `loading` is an early return above), then the expanded
    // rows. When the schema read is the faster one the first response is
    // instead discarded on arrival — a round trip bought and thrown away.
    // Gating is the only shape that is right in every profile.
    //
    // Scoped to the `object` provider deliberately: an inline (`value`) data
    // set has no expand set to derive and issues no metadata read at all, so
    // gating it would hold a query open on a resolution nothing was going to
    // produce.
    if (dataProvider === 'object' && !objectSchemaReady) return;

    let isMounted = true;
    const fetchData = async () => {
      try {
        if (!isMounted) return;
        setLoading(true);

        if (hasInlineData && dataProvider === 'value') {
          // THE INLINE PROVIDER NO LONGER EXITS BEFORE THE QUERY
          // (objectui#9061, porting objectui#8769's repair off `ObjectGantt`).
          //
          // This branch used to be `setData(dataItems); return;` — taken
          // BEFORE the `find` below, which is the ONE site in this file that
          // lowers `schema.filter` onto `$filter`, `schema.sort` onto
          // `$orderby` (via `convertSortToQueryParams`) and the objectui#7210
          // ceiling onto `$top`. So an authored `filter` reached nothing and
          // the grid drew EVERY authored row: the fail-OPEN direction, because
          // the key that was dropped is the key that NARROWS. Accepting a
          // declared key one cannot honour is the defect, and `ValueDataSource`
          // honours all three over its own array, so they are honoured here.
          //
          // ⚠️ NOT a literal transplant of the gantt's diff, and the difference
          // is structural rather than cosmetic. `ObjectGantt` resolves ONE
          // `effectiveDataSource` for every provider, so its repair was to
          // delete the branch and let the inline case fall through to the
          // shared query. This effect's `find` sits INSIDE the
          // `dataProvider === 'object'` arm, behind an `$expand` projection an
          // inline set has no metadata to build and behind the
          // `objectSchemaReady` gate deliberately scoped to that same arm.
          // Falling through here would therefore throw
          // `DataSource required for the object provider` on a calendar that
          // needs no DataSource at all. So the adapter is resolved for the
          // inline provider ONLY, and the same three keys are lowered onto the same query shape.
          //
          // Built here rather than memoised at render scope so this effect goes
          // on reading only the primitive fields objectui#6592 named
          // (`dataProvider`, `dataItems`): no dependency is added or removed,
          // so nothing about WHEN this effect re-runs changes with this repair.
          //
          // `ValueDataSource` ignores the resource name — it queries its own
          // array — so this branch needs none of the object-name ladder the
          // `object` arm below resolves.
          const inlineSource = new ValueDataSource<any>({ items: (dataItems as any[]) ?? [] });
          const result = await inlineSource.find('', {
            $filter: queryFilter,
            $orderby: convertSortToQueryParams(schema.sort),
            // The same platform ceiling the `object` arm sends, on the same
            // probe-row convention (objectui#7210, ruling a′). The ruling's
            // budget is measured in DOM elements PER RECORD and its own
            // measurement table was taken over the inline `value` provider, so
            // an inline event costs the browser exactly what a fetched one
            // costs and the ruling text carves out no provider.
            // ⛔ Still not authorable: no view key reaches this `$top`.
            ...nonGridRowCeilingQuery(),
          });
          // Filter first, ceiling second — `ValueDataSource` applies `$filter`
          // before `$top`, which is what the fetching path gets for free from
          // every backend. A large inline array that an authored `filter` cuts
          // below the ceiling therefore draws every matching row and stays
          // quiet.
          const capped = applyNonGridRowCeiling(result);
          if (isMounted) {
            setData(capped.rows);
            setRowCeiling(capped);
            // Committed rows clear an earlier failure (objectui#10663); the
            // reasoning sits on the `object` arm's commit below.
            setError(null);
            setLoading(false);
          }
          return;
        }

        if (!dataSource || typeof dataSource.find !== 'function') {
          throw new Error('DataSource required for the object provider');
        }

        if (dataProvider === 'object') {
          // `schemaObjectName` already resolves this same 'object' branch's
          // `dataConfig.object` (required on that discriminated-union
          // variant), computed once above for the schema-fetch gate too.
          const objectName = schemaObjectName as string;
          // Auto-inject $expand for lookup/master_detail fields
          // Reached only with the schema resolved (the gate above), so a
          // calendar whose object declares relations queries WITH its
          // expansion the first time. `objectSchema` is `null` here only
          // when there was nothing to resolve it from.
          //
          // [objectui#7230] FIELD-LEVEL SECURITY ON `$expand` — the same gate
          // objectui#7215 / PR #7229 put on the two projection sites in its
          // scope, brought to this one. `$select` on a denied lookup asks the
          // server for a bare foreign key; `$expand` asks it to RESOLVE the
          // relation and return the related record, which is the larger of the
          // two requests.
          //
          // ⚠️ THIS SITE PASSES NO COLUMN LIST, which makes it the sharp one:
          // `buildExpandFields` reads an absent column list as "no column
          // restriction" and falls back to EVERY declared relation on the
          // object, denied ones included. A standalone calendar therefore asks
          // for the maximum possible set by default, not by configuration.
          //
          // Graded as objectui#7215 graded it, by measurement rather than
          // assumption: against ObjectStack this is defence-in-depth, because
          // `plugin-security`'s `FieldMasker.maskRecord` does
          // `delete result[field]` on every unreadable key and objectql's
          // expand path writes the resolved record back under THAT SAME KEY, so
          // one statement removes the expanded object and the bare id alike;
          // the expansion sub-read itself takes the referenced object's full
          // CRUD + RLS + FLS treatment (objectstack#7626). It is load-bearing
          // for a backend that does not strip.
          //
          // ⭐ THE GATE IS ON THE HELPER'S OUTPUT, and on this site the
          // alternative is not merely unsound but unreachable — the call passes
          // `undefined`, so there is no input to gate. Gating the output also
          // gives the required ordering structurally: `buildExpandFields`
          // returns a subset of the object's DECLARED reference-bearing fields,
          // so every name judged here is declared by construction and the
          // "`checkField` answers false for an undeclared key" trap cannot be
          // reached. Pinned in `__tests__/ObjectCalendar.expandFls-7230.test.tsx`.
          //
          // Deferral matches every other gate on this path: an unanswered
          // policy filters nothing, and `perms` is in this effect's dependency
          // list, so the expansion is rebuilt the moment the answer arrives.
          const expandable = buildExpandFields(objectSchema?.fields);
          const expand = !perms?.isLoaded
            ? expandable
            : expandable.filter((f) => perms.checkField(objectName, f, 'read'));
          // objectstack#34989 — a comparison or sort entry on a field a disabled
          // package withholds is left out: the data door refuses the name
          // (`400 INVALID_FIELD` / `INVALID_SORT`) and with it the calendar.
          const withheld = readWithheldFieldNames(objectSchema);
          const result = await dataSource.find(objectName, {
            $filter: withoutWithheldFilterFields(queryFilter, withheld),
            $orderby: convertSortToQueryParams(withoutWithheldSort(schema.sort, withheld)),
            // The platform ceiling (objectui#7210, ruling a′). A calendar
            // still fetches the whole FILTERED set — it cannot lay out a month
            // from a page whose rows all fall in one week — but the fetch now
            // stops at a number. The one probe row past the ceiling is what
            // makes the cut detectable; `applyNonGridRowCeiling` slices it off.
            // ⛔ Not authorable: no view key reaches this `$top`.
            ...nonGridRowCeilingQuery(),
            ...(expand.length > 0 ? { $expand: expand } : {}),
          });

          const capped = applyNonGridRowCeiling(result);

          if (isMounted) {
            setData(capped.rows);
            setRowCeiling(capped);
            // objectui#10663 — `error` is an early return in the render, so a
            // report nothing clears kept the calendar off screen until a
            // remount, and since objectui#10572 one failed data-invalidation
            // re-read was enough to get there. It is cleared HERE, when the
            // current run commits rows: those rows answer the current query,
            // so no earlier failure describes the screen any more
            // (objectui#10578's rule on `ObjectGantt`). `isMounted` is this
            // run's own flag, false once a newer run has started, so a
            // superseded run's clear is discarded with its answer. ⛔ Not when
            // a run starts: until rows land, the report stays.
            setError(null);
          }
        }
        // No `api` arm: the view-level `api` data source is retired in
        // `@objectstack/spec` (objectstack#23082) and read by nothing here
        // (objectui#12325).
        
        if (isMounted) setLoading(false);
      } catch (err) {
        console.error('[ObjectCalendar] Error fetching data:', err);
        if (isMounted) {
          setError(err as Error);
          setLoading(false);
        }
      }
    };

    fetchData();
    return () => { isMounted = false; };
  }, [hasExternalData, dataProvider, schemaObjectName, dataItems, dataSource, hasInlineData,
      queryFilter, schema.sort, refreshKey, objectSchemaReady, objectSchema, perms, invalidationNonce]);

  // `calendar.initialDate` as a record anchor (`first_record` / `next_record`):
  // the period holding the earliest start date among the records the view's
  // filter selects — its whole filter scope, not the drawn window, which is why
  // it is its own one-row read rather than a scan of `data`. Read from the same
  // source the record fetch above reads (a host that hands `data` down still
  // hands this calendar its `dataSource` and `objectName`), behind the same
  // object-schema gate, because the `next_record` bound is spelled by the start
  // field's declared type: a `date` field compares as a calendar day.
  //
  // Seeds once: `anchorSeededRef` is set when an answer (or a failure) lands,
  // not when the read starts, so a re-run that discards an in-flight answer
  // asks again. No source to read, no qualifying record or a failed read ⇒ the
  // calendar stays on today.
  const declaredInitialDate = schema.calendar?.initialDate;
  const initialDateAnchor = isCalendarRecordAnchor(declaredInitialDate) ? declaredInitialDate : undefined;
  const anchorStartField = initialDateAnchor ? calendarConfig?.startDateField : undefined;
  const anchorSeededRef = useRef(false);
  useEffect(() => {
    if (anchorSeededRef.current || !initialDateAnchor || !anchorStartField) return;
    if (dataProvider === 'object' && !objectSchemaReady) return;
    const source = dataProvider === 'value'
      ? new ValueDataSource<any>({ items: (dataItems as any[]) ?? [] })
      : dataProvider === 'object' && schemaObjectName && typeof dataSource?.find === 'function'
        ? dataSource
        : undefined;
    if (!source) {
      anchorSeededRef.current = true;
      return;
    }
    // objectstack#34989 — a start field a disabled package withholds cannot be
    // read, ordered or bounded (`400 INVALID_FIELD`): there is no record to
    // anchor on, so the calendar opens on today, as it does for no answer. The
    // view's filter goes without its comparisons on a withheld field.
    const withheld = readWithheldFieldNames(objectSchema);
    if (refersToWithheldField(anchorStartField, withheld)) {
      anchorSeededRef.current = true;
      return;
    }
    const declaredType = (objectSchema?.fields as Record<string, any> | undefined)?.[anchorStartField]?.type;
    const params = recordAnchorQuery(
      initialDateAnchor,
      anchorStartField,
      withoutWithheldFilterFields(queryFilter, withheld),
      toStoredWallClock(gridDayWall(toDisplayDay(new Date(), timeZone)), declaredType, undefined, timeZone),
    );
    let live = true;
    source.find(dataProvider === 'value' ? '' : (schemaObjectName as string), params).then(
      (result) => {
        if (!live) return;
        anchorSeededRef.current = true;
        if (userNavigatedRef.current) return;
        const anchored = anchorDateFromResult(result, anchorStartField);
        if (anchored) setAnchorDate(anchored);
      },
      (err) => {
        if (!live) return;
        anchorSeededRef.current = true;
        console.warn(`[ObjectCalendar] Could not read the ${initialDateAnchor} the calendar opens on; it opens on today:`, err);
      },
    );
    return () => { live = false; };
  }, [initialDateAnchor, anchorStartField, dataProvider, dataItems, dataSource, schemaObjectName,
      objectSchemaReady, objectSchema, queryFilter, timeZone]);

  // Transform data to calendar events, and separate out the records that have
  // no date to be placed on at all (`bc5870c9f` — see the early return in the
  // loop below). ONE pass, so the two lists are always answers about the same
  // dataset and the count under the calendar can never disagree with the grid.
  const { events, unscheduledRecords } = useMemo(() => {
    if (!calendarConfig || !data.length || !titlesReady) {
      return { events: [] as CalendarViewEvent[], unscheduledRecords: [] as UnscheduledRecord[] };
    }

    const { startDateField, endDateField, colorField, allDayField } = calendarConfig;
    // `colorField` NAMES A FIELD to derive a colour from (objectui#7243). The
    // shared ladder answers the two rungs that depend only on the field's own
    // metadata — the option `color` the author declared for this value, then
    // the value itself when it already IS a colour literal. Built once for the
    // whole dataset, not per record.
    const resolveColorFieldValue = createFieldColorResolver(
      (objectSchema?.fields as Record<string, any> | undefined)?.[colorField ?? ''],
    );
    const scheduled: CalendarViewEvent[] = [];
    const unscheduled: UnscheduledRecord[] = [];

    data.forEach((record, index) => {
      const startDate = record[startDateField];
      const endDate = endDateField ? record[endDateField] : null;
      const title = resolveTitle(record);
      // Only a declared colour paints (objectstack#36882): the option colour
      // or a colour literal (the shared ladder), else a value that already is
      // a Tailwind colour utility. Any other value, a category label or a
      // palette family name stored as data alike, hands on nothing, and
      // `CalendarView` paints its default event colour. A family name an
      // author DECLARES on an option arrives through rung 1 and paints that
      // family's tint there.
      const colorRaw = colorField ? record[colorField] : undefined;
      const color = resolveColorFieldValue(colorRaw)
        ?? (isTailwindColorToken(colorRaw) ? colorRaw : undefined);
      const id = record.id || record._id || `event-${index}`;

      // NO VALUE in the declared start field means the record has no date —
      // full stop (`bc5870c9f`, ruled 2026-09-01, re-confirmed 2026-09-02).
      // This line used to read `startDate ? new Date(startDate) : new Date()`,
      // so a record missing its date was handed THE CURRENT MOMENT and drawn on
      // today's cell as an ordinary event. The `isNaN` guard below could not
      // catch that by construction: a no-argument `new Date()` is always valid,
      // so the absent-value case was converted into a well-formed lie *before*
      // the check that would have caught it. `end`, three lines down, has
      // always been honest about the same absence (`undefined`); this is
      // `start` catching up. The record leaves the grid entirely and is counted
      // in the "unscheduled" area below the calendar instead: nothing is
      // invented, and nothing disappears without a count.
      if (!startDate) {
        unscheduled.push({ id, title });
        return;
      }

      // A date-only value names a calendar day: `toDisplayDate` reads it at
      // LOCAL midnight of that day, where the engine's own parse read UTC
      // midnight and put the event in the previous day's cell west of UTC
      // (objectui#10866). A value with a time keeps its instant.
      const start = toDisplayDate(startDate);
      // The guard keeps its ORIGINAL job, on a DIFFERENT fact from the one
      // above: a value that is PRESENT but unparseable ('not a date') is
      // dropped here, never bucketed as unscheduled. Absent and malformed are
      // two distinct defects and the two paths stay distinguishable.
      if (isNaN(start.getTime())) return; // Filter out invalid dates

      scheduled.push({
        id,
        title,
        start,
        end: endDate ? toDisplayDate(endDate) : undefined,
        color,
        // ⭐ objectui#8026 — the DECLARED key is the answer when there is one.
        // `allDayField` was resolved into the config above and named in the
        // memo dependency list, and then read by nothing: a record with a real
        // end date that IS flagged all-day drew as an ordinary timed event,
        // with no diagnostic. The value was arriving, too — `ListView`'s
        // `collectViewFields` already puts this field into the fetch and
        // `ObjectView`'s `calendarViewOptions` forwards the authored `calendar`
        // block verbatim — so the flag was fetched and dropped right here.
        //
        // ⛔ NO `|| 'allDay'` DEFAULT. That is the one deliberate divergence
        // from the `calendar-view` sibling, which spells `schema.allDayField ||
        // 'allDay'`, and it is measured rather than stylistic: this component
        // honours NONE of that sibling's five field-name defaults. `titleField`
        // / `endDateField` / `colorField` all read the authored name or nothing,
        // and an absent `startDateField` reaches the refusal screen rather than
        // a guess — objectui#7029, ruled objectstack#13748 batch #19 option A,
        // whose whole content was deleting fabricated field bindings upstream.
        // The sibling's defaults describe the canonical AUTHORED EVENT shape
        // `{ title, start, end, allDay, color }`, which is what a `calendar-view`
        // node literally carries in its `data`; this component's records are
        // ObjectQL records of a business object, where nothing makes `allDay` a
        // field name. Importing one of five defaults would put the last guess
        // back into the one file whose refusal screen exists to refuse guessing.
        //
        // ⇒ DECLARED means that field is the answer, absolutely: a record whose
        // flag is absent or false is NOT all-day. Letting the inference run
        // behind a declared key would silently overrule the author, which is
        // this card's own defect inverted. UNDECLARED means nothing changes —
        // every calendar that never authored the key renders as it did before.
        //
        // The `!endDate` arm keeps its `bc5870c9f` reading unchanged: only a
        // record that HAS a start reaches this line, so one absent field can no
        // longer set two rendered properties. A record without a start is
        // unscheduled, not all-day.
        allDay: allDayField ? Boolean(record[allDayField]) : !endDate,
        data: record,
      });
    });

    return { events: scheduled, unscheduledRecords: unscheduled };
  }, [data, calendarConfig, objectSchema, resolveTitle, titlesReady]);

  // Get days in current month view - REMOVED (Handled by CalendarView)
  
  const handleCreate = useCallback(() => {
    // Standard "Create" action trigger
    onDateClick?.(toDisplayDay());
  }, [onDateClick]);

  // --- NavigationConfig support ---
  // Must be called before any early returns to satisfy React hooks rules
  // No width is spelled here on purpose (objectui#6303, converging the calendar
  // on the shape #6305 gave ObjectGantt). `width` is `@deprecated [objectstack-ai/objectstack#2578 ->
  // size]` in the spec that owns this shape, and `resolveOverlayWidth` gives an
  // explicit `width` priority OVER `size` — so spelling it kept the deprecated
  // branch load-bearing on the path most calendars take (no declared
  // `navigation`), and made the size buckets unreachable there. Omitting both
  // leaves `resolveOverlayWidth` returning `undefined`, which is what
  // RecordDetailDrawer's own `width` default is for; that default is the
  // identical `min(960px, 60vw)`, so this is a zero-pixel change on every
  // viewport. The absent width is deliberate, not an oversight — do not
  // "restore" it. Pinned by `ObjectCalendar.navWidthDefault.test.tsx`, both
  // halves, because the equivalence now depends on the drawer's default too.
  //
  // Deliberately NOT converged on `size: 'lg'` either: that bucket is
  // `min(92vw, 960px)`, which agrees with the above only at viewport >= 1600px
  // and is up to 53% wider below it. That move is a real behaviour change, and
  // it was RULED AGAINST: objectui#6584, 2026-08-27 — stays on the CSS
  // literal; no bucket convergence. All four surfaces (gantt, kanban,
  // calendar, RecordDetailDrawer) keep today's pixels. The question is
  // CLOSED, not open — do not re-open it as a cleanup. If bucket-vocabulary
  // unification ever becomes a product direction that is a fresh ruling,
  // with visual-regression evidence across all four surfaces in one stroke.
  // `navigation` is DECLARED on `ObjectCalendarSchema` since objectui#8652 —
  // the maintainer ruled B there (declare it on the platform element schema
  // first, then mirror), and `@objectstack/spec` 17.5.0's `object-calendar`
  // element entry is that first half. So the `as any` objectui#8651 left
  // standing on this one read is gone: the value is the spec's
  // `NavigationConfig`, judged at authoring time on both published faces. The
  // `{ mode: 'drawer' }` fallback is this renderer's own default for an ABSENT
  // key, documented on the declaration rather than declared, so a parsed
  // calendar carries the key only when the author wrote it. The members this
  // read honours are pinned in `__tests__/calendarNavigationMembers-8652.test.tsx`.
  const navConfig = schema.navigation ?? { mode: 'drawer' };
  // A host's `onRowClick` takes the click, as on the kanban, the grid and
  // every other view (objectstack#27057). The console hands one down through
  // `ListView` and opens the record there, in the one record page
  // (`RecordDetailView`, embedded in the drawer stack), so this calendar's
  // own drawer is the fallback for a host that routes no click: a standalone
  // block, or a `ListView` with no host handler. It used to be the other way
  // round — the local drawer outranked the host, so that a parent which page-
  // navigated on a row click could not take a calendar's drawer away. The
  // console's handler opens the drawer itself now and pages only for an
  // object or view that declares `page`, so the guard kept nothing but a
  // second, smaller rendering of the same record.
  //
  // `drawer` is the one overlay mode the spec keeps (objectstack#26677), and
  // the hook's own default for a block written without `mode`.
  const navIsOverlay = !onRowClick && (navConfig.mode ?? 'drawer') === 'drawer';
  const navigation = useNavigationOverlay({
    navigation: navConfig,
    // The record-page URL follows the RECORD SOURCE (`2ce2612df`): the very
    // `schemaObjectName` resolved above, which already keys this calendar's
    // record query and which the detail drawer at the bottom of this file
    // resolves the same way. Before this it read the bare `schema.objectName`,
    // so ONE click resolved the drawer through the record-source ladder (`77cb489b4`) and the
    // navigation URL through the top-level key — two receivers, one gesture,
    // two different objects.
    //
    // The `?? schema.objectName` tail is NOT the shared rung repeated: it is
    // this site's own coercion of the OFF-CONTRACT `data: { provider: 'object' }`
    // that carries no `object` (`ViewDataSchema` declares it required), and it
    // is here so this conversion changes nothing this component navigates to
    // today EXCEPT the divergence it closes. `ObjectTree`'s converted site and
    // `headerObjectName` both keep the same tail for the same reason.
    objectName: schemaObjectName ?? schema.objectName,
    onRowClick,
  });

  // objectui#12082 — the calendar's two default writes are rows of the
  // affordance-to-grant map (`resolveAffordance` in `@object-ui/core`):
  // quick-create is `calendarQuickCreate`, drag-to-reschedule is
  // `calendarReschedule`, each the object's policy, the effective operation set
  // and the caller's grant on the object the write goes to (`schema.objectName`,
  // the object both handlers below write). `CalendarView` draws an affordance
  // only when it is handed its handler, so a closed row is a handler withheld
  // in the JSX below: no draggable event, no range drag, no dialog on a day
  // click. They used to read no grant at all, so a read-only caller could drag
  // an event or submit the dialog and the server refused the write. With no
  // permission provider mounted both grants read open, as before. The policy
  // half reads this object's schema only when it IS the written object (an
  // authored `data` block can point the read elsewhere).
  const writeAffordanceSource = {
    objectSchema: schemaObjectName === schema.objectName ? (objectSchema as SchemaLike | null) : null,
    objectName: schema.objectName,
    perms,
  };
  const quickCreateGranted = resolveAffordance('calendarQuickCreate', writeAffordanceSource).allowed;
  const rescheduleGranted = resolveAffordance('calendarReschedule', writeAffordanceSource).allowed;
  // The static half of the one hand-lock verdict on the date fields a drag
  // writes (`readonly` / `uiReadonly`): a locked start field closes the drag, a
  // locked end field the resize handle. The conditional half is judged per
  // record at the drop (`handleEventDropDefault`).
  const lockFieldDefs = objectSchema?.fields as Record<string, Record<string, unknown> | undefined> | undefined;
  const startFieldLocked = !!calendarConfig && fieldStaticallyReadOnlyByHand(lockFieldDefs?.[calendarConfig.startDateField]);
  const endFieldLocked = !!calendarConfig?.endDateField && fieldStaticallyReadOnlyByHand(lockFieldDefs?.[calendarConfig.endDateField]);

  // Default drag-to-reschedule handler. When the caller hasn't provided an
  // `onEventDrop`, persist the new dates back to the data source so dragging
  // an event in the month view actually changes the record. Optimistic
  // update local state first for snappy feedback; revert on failure.
  // NOTE: This hook (and the quick-create hooks below) MUST be declared
  // before the early returns for `loading` / `error` / `!calendarConfig`,
  // otherwise React detects a hook-order change when those conditions
  // flip across re-renders (e.g. tab switching between board → calendar).
  // The host's predicate scope, as the edit dialog binds it (objectstack#36806).
  const predicateScope = usePredicateScope();
  const handleEventDropDefault = useCallback(async (record: any, newStart: Date, newEnd?: Date) => {
    if (!calendarConfig) return;
    const { startDateField, endDateField } = calendarConfig;
    const id = record?.id ?? record?._id;
    if (!id || !schema.objectName || !dataSource?.update) return;

    // A drop that leaves every date it would write where the record already
    // has it writes nothing: a write of unchanged values still moves
    // `updated_at` and runs every after-update trigger and flow. Compared as
    // the times the grid placed the event at (`toDisplayDate`), so a stored
    // spelling that differs from the one written back is still "unchanged".
    const writesEnd = Boolean(endDateField && newEnd);
    if (
      sameTime(newStart, record?.[startDateField], timeZone) &&
      (!writesEnd || sameTime(newEnd as Date, record?.[endDateField as string], timeZone))
    ) {
      return;
    }

    // A drag is an edit by hand: a date field locked over THIS record — the
    // one hand-lock verdict (`readonlyWhen`, the hand lock `uiReadonlyWhen`;
    // the static half closed the gesture below) — takes no write, and a fresh
    // array identity puts the event back where the record has it.
    const lockDefs = objectSchema?.fields as Record<string, Record<string, unknown> | undefined> | undefined;
    const lockedOver = (over: Record<string, unknown>) =>
      fieldReadOnlyByHand(lockDefs?.[startDateField], over, { object: objectSchema, scope: predicateScope }) ||
      (writesEnd && fieldReadOnlyByHand(lockDefs?.[endDateField as string], over, { object: objectSchema, scope: predicateScope }));
    if (lockedOver(record)) {
      setData((prev) => prev.slice());
      return;
    }

    // A `date` field is written as the calendar day, a `datetime` as the
    // instant (objectui#10866, `toStoredDateValue`). The month grid moves a
    // value by calendar days and keeps its time of day (objectui#11005), so a
    // stored day comes back as the day it was dropped on, whatever DST change
    // lies between.
    const fieldDefs = objectSchema?.fields as Record<string, { type?: unknown } | undefined> | undefined;
    const patch: Record<string, string> = {
      [startDateField]: toStoredDateValue(newStart, fieldDefs?.[startDateField]?.type, record?.[startDateField], timeZone),
    };
    if (endDateField && newEnd) {
      patch[endDateField] = toStoredDateValue(newEnd, fieldDefs?.[endDateField]?.type, record?.[endDateField], timeZone);
    }

    // Optimistic UI update
    const prevData = data;
    setData(prev =>
      prev.map(r => ((r?.id ?? r?._id) === id ? { ...r, ...patch } : r))
    );

    try {
      // The dates the event was dragged from are what the person saw.
      const written = await updateAsSeen({ dataSource, objectName: schema.objectName, recordId: id, patch, seen: record, lockedOver });
      if (written === 'locked') setData(prevData);
      // Parent (e.g. ObjectView) listens on onMutation and will refetch.
      // In standalone mode the mutation subscription bumps refreshKey.
    } catch (err) {
      // Roll back optimistic state
      setData(prevData);
      const overtaken = isConcurrentUpdateError(err);
      if (overtaken) {
        // Their dates are what the event shows now; whoever owns the records
        // (this calendar or its list) reads them again.
        const now = currentValuesOf(err, patch);
        setData((prev) => prev.map((r) => ((r?.id ?? r?._id) === id ? { ...r, ...now } : r)));
        notifyDataChanged({ objectName: schema.objectName, recordId: String(id) });
      }
      console.error('[ObjectCalendar] Failed to persist drag-and-drop reschedule:', err);
      // Surface the failure — never silently snap the event back. A row-level
      // security denial (403) is the common case: the user lacks permission to
      // reschedule this record. (cloud#864)
      // …unless the AUTHOR opted in. `userMessage` (objectstack `79c46da90`) is the
      // producer-side marking: a field set at throw time to say "this text is
      // for the end user". It is a SEPARATE field from `message`, so nothing
      // unmarked can reach here — the substitution below still governs every
      // platform diagnostic and objectstack-ai/objectstack#3821 holds by construction rather than by us
      // guessing what a body contains. Status-agnostic on purpose: 403 is
      // where this was reported (objectui#5210/#5902), not a fence the
      // contract draws — a marked 409 or 400 renders identically.
      toast.error(
        declaredUserMessage(err) ??
          (overtaken
            ? tt('detail.concurrentUpdateTitle', 'This record was modified by someone else')
            // A write the object's external datasource does not admit is not a
            // missing permission: say the table is read-only (ADR-0015).
            : isExternalWriteRefusal(err)
            ? tt('form.readOnlyExternalSource', 'This table is read-only. Its records come from an external data source that does not accept changes.')
            : isPermissionError(err)
            ? tt('errors.unauthorized', 'You are not authorized to perform this action.')
            // The row is gone for this session: deleted, or no longer visible
            // to it. The server's sentence carries the record id and the
            // object's machine name, so it is never shown; the object is named
            // by its label (objectstack#31494).
            : isRecordNotFound(err)
            ? rescheduleNotFoundMessage()
            : serverFaultMessage(err, t) ?? extractWriteErrorMessage(err) ?? tt('table.saveFailed', 'Save failed')),
      );
    }

    function rescheduleNotFoundMessage(): string {
      const object = objectNoun(objectSchema, schema.objectName, labels);
      return object
        ? t('calendar.rescheduleNotFound', {
            object,
            defaultValue: 'This {{object}} record no longer exists, or you no longer have access to it.',
          })
        : tt('form.recordNotFoundOrHidden', "This record doesn't exist, or you don't have access to it.");
    }
  }, [calendarConfig, schema.objectName, dataSource, data, tt, t, labels, objectSchema, predicateScope, timeZone]);

  // Quick-create state: clicking an empty day cell, or dragging over rows of
  // the week / day grid, opens a small dialog for the span it will write. On
  // submit, dataSource.create() inserts a record and the mutation event
  // triggers a refetch.
  const [quickCreate, setQuickCreate] = useState<{ span: QuickCreateSpan; title: string; submitting: boolean; error?: string } | null>(null);

  // What the dialog says it creates; empty when nothing names the object.
  const createdNoun = objectNoun(objectSchema, schema.objectName, labels);
  const createdEndField = calendarConfig && quickCreateEndField(calendarConfig);

  // Read at render rather than inside the callback below: `tt` is a fresh
  // closure on every render, so taking IT as a dependency would rebuild
  // `submitQuickCreate` every time. A string is stable by value and moves only
  // when the language does.
  const titleRequiredMessage = tt('calendar.titleRequired', 'Title is required');

  // A day clicked names no time, so it takes the default span (`daySpan`). It is
  // flagged all-day only where the caller may write that field on a create: the
  // server refuses the whole insert for one field the caller may not write.
  const allDayField = calendarConfig?.allDayField;
  const flagsAllDay = !!allDayField
    && canFlagAllDay(allDayField, new Map(quickCreateFieldEntries(objectSchema?.fields)))
    && (!schema.objectName || resolveFieldAffordance('createFormFields', perms, schema.objectName, allDayField));

  const openQuickCreate = useCallback((span: QuickCreateSpan) => {
    if (!calendarConfig || !schema.objectName || !dataSource?.create) return;
    setQuickCreate({ span, title: '', submitting: false });
  }, [calendarConfig, schema.objectName, dataSource]);

  // objectui#12291 — can the dialog's write succeed on this object? It writes
  // the title field and the date fields, plus what `quickCreateFill` fills, so
  // any other required field is one it would leave empty, and the server would
  // refuse the create for it (a required lookup on the stock `showcase_task`:
  // 400 "Project is required", with no Project input to offer). Recomputed
  // each render from the field definitions; read as a count, never as an
  // identity (AGENTS.md #10).
  const quickCreateUnfillable = calendarConfig
    ? requiredFieldsQuickCreateCannotFill(
        objectSchema?.fields,
        new Set(
          [calendarConfig.titleField || 'name', calendarConfig.startDateField, calendarConfig.endDateField]
            .filter((key): key is string => !!key),
        ),
      )
    : [];
  const quickCreateLockedOwn = calendarConfig ? quickCreateLockedOwnFields(calendarConfig, objectSchema?.fields) : [];
  const quickCreateCanSucceed = quickCreateUnfillable.length === 0 && quickCreateLockedOwn.length === 0;

  // …and where it cannot, the same gesture opens the host's FULL create form
  // with the day it was made on (the triage direction on objectui#12291): a
  // new record, no id, carrying the date values the dialog would have written.
  // ⛔ No lookup picker in the dialog and no guessed value in its write — the
  // full form is the one that asks for the lookup.
  const handOffToCreateForm = useCallback((span: QuickCreateSpan) => {
    if (!calendarConfig || !schema.objectName || !onEdit) return;
    const fieldDefs = objectSchema?.fields as Record<string, { type?: unknown } | undefined> | undefined;
    // A date field read-only by hand is not prefilled: the form leaves it off.
    const locked = new Set(quickCreateLockedOwnFields(calendarConfig, objectSchema?.fields));
    const values = quickCreateSpanValues(calendarConfig, fieldDefs, span, timeZone);
    onEdit(Object.fromEntries(Object.entries(values).filter(([key]) => !locked.has(key))));
  }, [calendarConfig, schema.objectName, onEdit, objectSchema, timeZone]);

  // The two quick-create gestures (an empty-day click, a week / day range
  // drag), as handed to `CalendarView`, which draws an affordance only when it
  // holds its handler: closed by the `calendarQuickCreate` row
  // (objectui#12082); the dialog when its write can succeed; otherwise the
  // hand-off; and NOTHING when there is no host form to hand off to — a dialog
  // that cannot succeed is never offered.
  const createSpan = !quickCreateGranted
    ? undefined
    : quickCreateCanSucceed
      ? openQuickCreate
      : onEdit
        ? handOffToCreateForm
        : undefined;
  const dayClickCreate = createSpan && ((day: Date) => createSpan(daySpan(day, flagsAllDay, timeZone)));
  const rangeSelectCreate = createSpan && ((start: Date, end: Date) => createSpan({ start, end }));

  const submitQuickCreate = useCallback(async () => {
    if (!quickCreate || !calendarConfig) return;
    const title = quickCreate.title.trim();
    if (!title) {
      setQuickCreate(qc => qc ? { ...qc, error: titleRequiredMessage } : qc);
      return;
    }
    if (!schema.objectName || !dataSource?.create) return;

    setQuickCreate(qc => qc ? { ...qc, submitting: true, error: undefined } : qc);
    const { titleField } = calendarConfig;
    // A `date` field is written as the calendar day, a `datetime` as the
    // instant (objectui#10866, `toStoredDateValue`).
    const dateFieldDefs = objectSchema?.fields as Record<string, { type?: unknown } | undefined> | undefined;
    const payload: Record<string, any> = {
      [titleField || 'name']: title,
      ...quickCreateSpanValues(calendarConfig, dateFieldDefs, quickCreate.span, timeZone),
    };
    // Auto-fill the required fields the dialog does not ask for, from the one
    // statement of what quick-create can fill (`quickCreateFill`) — the set
    // the check before the dialog read. The only required fields left empty
    // here are the ones the server fills on insert (that check's exemptions);
    // an object with any other one hands the gesture to the host's full form.
    for (const [name, def] of quickCreateFieldEntries(objectSchema?.fields)) {
      if (!name || name in payload || !def?.required) continue;
      // Read-only by hand: left out, so the server applies its default.
      if (fieldStaticallyReadOnlyByHand(def)) continue;
      const fill = quickCreateFill(def);
      if (fill) payload[name] = fill.value;
    }
    try {
      const created = await dataSource.create(schema.objectName, payload);
      // Optimistically insert into local state so the new event appears
      // immediately. Different DataSource implementations may return the
      // record directly, wrapped in `{record}`, or wrapped in `{data}`.
      const c: any = created;
      const newRecord = (c && (c.record || c.data || c)) ?? null;
      if (newRecord && (newRecord.id !== undefined || newRecord._id !== undefined)) {
        setData(prev => [...prev, newRecord]);
      }
      setQuickCreate(null);
    } catch (err: any) {
      const msg = err?.message || String(err);
      setQuickCreate(qc => qc ? { ...qc, submitting: false, error: msg } : qc);
      console.error('[ObjectCalendar] Quick-create failed:', err);
    }
  }, [quickCreate, calendarConfig, schema.objectName, dataSource, objectSchema, titleRequiredMessage, timeZone]);

  if (loading) {
    return (
      <div className={className}>
        <div className="flex items-center justify-center h-96">
          <div className="text-muted-foreground">{tt('calendar.loading', 'Loading calendar…')}</div>
        </div>
      </div>
    );
  }

  // A refused read (403 / PERMISSION_DENIED, by the shared `classifyLoadError`
  // verdict the list page, the related list and the gantt use) is not a
  // failure of anything the reader did: they may open the page without being
  // granted the records this calendar reads. It is drawn as the calm no-access
  // state (`role="status"`, the shared `list.loadErrorForbidden*` sentence in
  // the reader's language), never the server's text. Every other failure
  // keeps the error screen below.
  // This package has no default-translation table: the `defaultValue`s are the
  // provider-less fallback and say exactly what the `en` pack says.
  if (error && classifyLoadError(error) === 'forbidden') {
    return (
      <div className={className}>
        <DataEmptyState
          data-testid="calendar-no-access"
          className="h-96"
          icon={<Lock className="size-5 text-muted-foreground" aria-hidden />}
          title={t('list.loadErrorForbiddenTitle', { defaultValue: 'You don’t have access' })}
          description={t('list.loadErrorForbiddenMessage', {
            defaultValue: 'You don’t have permission to view these records. Contact your administrator if you think you should have access.',
          })}
        />
      </div>
    );
  }

  if (error) {
    return (
      <div className={className}>
        <div className="flex items-center justify-center h-96">
          <div className="text-destructive">
            {/* `t`, not `tt`: the prefix carries a hole, and `useSafeTranslate`
                passes no options. The MESSAGE itself stays untranslated on
                purpose — it is the thrower's own text, not this component's
                copy. */}
            {t('calendar.loadError', {
              message: error.message,
              defaultValue: 'Error: {{message}}',
            })}
          </div>
        </div>
      </div>
    );
  }

  /**
   * THE REFUSAL SCREEN — honest about the binding, and now honest about the
   * REMEDY too (objectui#8170).
   *
   * It used to read "Calendar configuration required. Please specify
   * startDateField and titleField." Two independent halves of that were wrong,
   * and the measurements are recorded here because the sentence is quoted in
   * several other files and a future reader has to be able to tell a
   * deliberate wording from a drifted one.
   *
   * ## ① `titleField` is not required, and this file is why
   *
   * `@objectstack/spec`'s `CalendarConfigSchema` is a `strictObject` whose ONE
   * required key is `startDateField`; `titleField` is optional. Re-measured on
   * the installed 18.1.0 (objectui#12030, objectui#12370, objectui#12626, objectui#12873, objectui#12971, objectui#13261, objectui#13440), three legs: `{}` and `{ titleField: 't' }` both fail
   * `invalid_type` at `startDateField`, and `{ startDateField: 'd' }` parses
   * CLEAN. The spec's own note on that schema names THIS renderer as the
   * reason — `resolveTitle` above takes an explicit `titleField` when present
   * and otherwise resolves through the ADR-0079 record display-name chain, so
   * demanding the key here asked the author for something the component does
   * not need and already handles.
   *
   * ## ② The remedy has to hold on BOTH doors, because this screen cannot see
   * which one it was reached through
   *
   * Measured, and it is the reason this is a WORDING change rather than a
   * door-aware one. Two producers emit an `object-calendar` node — the
   * calendar branch of `plugin-list`'s `ListView` and the one in
   * `plugin-view`'s `ObjectView` — and app-shell reaches the first from two
   * faces, `ObjectView` (the object-view door) and `InterfaceListPage` (the
   * interface-page door). Every one of them hands this component the same
   * shape: the shared `baseProps` bag plus a `calendar` block carrying whichever
   * of `startDateField` / `endDateField` / `titleField` the author declared
   * (flat on the node until objectstack#25923). NOTHING on the node
   * names the door, so there is nothing to infer from, and a door PROP would
   * have to be declared on the node's published schema and threaded through
   * four packages.
   *
   * ⛔ And it must not be guessed from the object either. The temptation is to
   * ask whether `objectSchema` carries a date field, since
   * `InterfaceListPage.defaultCalendarFromObject` derives a binding from the
   * first one it finds and this screen is therefore only reachable on that
   * door when the derivation came back empty. That correlation is not an
   * identity — the deriver only runs when `calendar` is whitelisted in
   * `appearance.allowedVisualizations` — and pinning the copy to a predicate
   * living in another package is the "the gate and the seam must answer one
   * question" hazard this repo has now recorded on `map`, `chart` and `kanban`.
   *
   * ⇒ so the screen names the one place BOTH doors read the binding from — the
   * view's `calendar` block — and then states the page door's indirection
   * plainly, because that door genuinely has no slot of its own:
   * `InterfaceListPage` reads `columns`, `sort`, `filterBy`, `userFilters`,
   * `appearance`, `addRecord`, `userActions`, `showRecordCount`, `source`,
   * `sourceView`, `buttons` and `recordAction` off `interfaceConfig`, and NO
   * calendar key at all.
   *
   * ⛔ The first clause is unchanged ON PURPOSE. Five suites pin this screen
   * with `/Calendar configuration required/i` and `@object-ui/types`' alias
   * tombstones assert on the same phrase; the clause that was wrong is the
   * second one, and only the second one moves.
   */
  if (!calendarConfig) {
    return (
      <div className={className}>
        <div className="flex items-center justify-center h-96">
          <div className="text-muted-foreground max-w-md text-center space-y-2">
            <p>
              {tt(
                'calendar.configRequired',
                'Calendar configuration required. Please specify startDateField, the calendar\'s one required key; the event title resolves without titleField.',
              )}
            </p>
            <p className="text-sm">
              {tt(
                'calendar.configRequiredHint',
                'It belongs on the view\'s calendar block. An interface page has no calendar slot of its own: point its sourceView at a view that declares one.',
              )}
            </p>
          </div>
        </div>
      </div>
    );
  }

  /**
   * The record overlay — the drawer.
   *
   * ⭐ objectui#9299. This used to be `<RecordDetailDrawer>`, which brought its
   * own `Sheet`; the payload mounts through the shared `NavigationOverlay` — the
   * same shell `ObjectGrid` and `ObjectTree` use. The `modal`, `split` and
   * `popover` shells it also drew here were retired with their spec values
   * (objectstack#26677): the drawer, which expands to the full page, is the
   * one overlay an authored `navigation` opens.
   */
  const renderRecordOverlay = (): React.ReactNode => {
    if (!navigation.isOverlay || !navigation.isOpen || !navigation.selectedRecord) return null;
    const objectName = resolveRecordSourceObjectName(schema, dataConfig);
    const rec = navigation.selectedRecord as Record<string, any>;
    const recordId = rec.id ?? rec._id;
    if (!objectName || recordId == null) return null;
    const titleText = titleField ? resolveTitle(rec) : tt('calendar.eventDetails', 'Event Details');
    return (
      <NavigationOverlay
        {...navigation}
        title={titleText}
        // One drag-resize implementation, one key, and a width the user had
        // already chosen under the retired `objectui.drawerWidth.OBJECT`
        // carries over rather than resetting (item 4).
        storageKey={recordOverlayWidthStorageKey(objectName)}
        legacyStorageKey={legacyRecordDrawerWidthKey(objectName)}
        // ⛔ Not `navigation.width` alone: an unauthored width has to land on
        // the ruled default (objectui#6584 / #6303) rather than on the shell's
        // own `42rem` floor, which would narrow this surface.
        width={navigation.width ?? RECORD_OVERLAY_DEFAULT_WIDTH}
      >
        {() => (
          <div className="px-6 pt-6 pb-6">
            <RecordDetailPanel
              record={rec}
              objectName={objectName}
              recordId={recordId}
              dataSource={dataSource}
              objectSchema={objectSchema as any}
              onClose={navigation.close}
              fullPageHref={deriveRecordPageHref(objectName, recordId) ?? undefined}
              onFieldSave={async (field, value) => {
                if (!dataSource?.update) return;
                await dataSource.update(objectName, String(recordId), { [field]: value });
                setData((prev) => prev.map((r) =>
                  String(r.id ?? r._id) === String(recordId)
                    ? { ...r, [field]: value }
                    : r,
                ));
              }}
              onDelete={async () => {
                if (!dataSource?.delete) return;
                await dataSource.delete(objectName, String(recordId));
                setData((prev) => prev.filter((r) =>
                  String(r.id ?? r._id) !== String(recordId),
                ));
              }}
            />
          </div>
        )}
      </NavigationOverlay>
    );
  };

  const calendarView = (
    <div ref={pullRef} className={className}>
      <WithheldFieldsNotice fields={withheldLeftOut} />
      {pullDistance > 0 && (
        <div
          className="flex items-center justify-center text-xs text-muted-foreground"
          style={{ height: pullDistance }}
        >
          {isRefreshing
            ? tt('calendar.refreshing', 'Refreshing…')
            : tt('calendar.pullToRefresh', 'Pull to refresh')}
        </div>
      )}
      <div className="bg-background h-[calc(100vh-120px)] sm:h-[calc(100vh-160px)] md:h-[calc(100vh-200px)] min-h-[400px] sm:min-h-[600px]">
        <CalendarView
          events={events}
          currentDate={currentDate}
          view={view}
          locale={locale}
          onEventClick={(event) => {
            navigation.handleClick(event.data);
            // When the local navigation is an overlay, the drawer wins —
            // don't also fire parent's onEventClick (which would page-navigate).
            if (!navIsOverlay) {
              onEventClick?.(event.data);
            }
          }}
          // Quick-create on empty-day click. Caller-supplied onDateClick
          // wins; otherwise `dayClickCreate` — the dialog, or the hand-off to
          // the host's full create form where the dialog's write cannot
          // succeed (objectui#12291), when the `calendarQuickCreate` row
          // allows it (objectui#12082).
          onDateClick={onDateClick ?? dayClickCreate}
          onNavigate={(date) => {
            userNavigatedRef.current = true;
            setNavigatedDate(date);
            onNavigate?.(date);
          }}
          onViewChange={(v) => {
            setView(v);
            onViewChange?.(v);
          }}
          onAddClick={undefined}
          // Wire drag-to-reschedule: caller-supplied handler wins, otherwise
          // fall back to persisting via dataSource.update() — when the
          // `calendarReschedule` row allows it (objectui#12082).
          onEventDrop={
            onEventDrop
              ? (event, newStart, newEnd) => onEventDrop(event.data, newStart, newEnd)
              : rescheduleGranted && !startFieldLocked
                ? (event, newStart, newEnd) => {
                    void handleEventDropDefault(event.data, newStart, newEnd);
                  }
                : undefined
          }
          onTimeRangeSelect={rangeSelectCreate}
          // With no `endDateField` the end is not stored, so no gesture may
          // move it on its own: no resize-end handle is drawn.
          endEditable={Boolean(calendarConfig.endDateField) && !endFieldLocked}
        />
      </div>
      {/* objectui#7210 — a month drawn from the first N rows of a larger set
          still reads as a complete month; the note is the only thing that says
          otherwise. Placement follows objectui#7148's chart footnote. */}
      {rowCeiling && <NonGridRowCeilingNote result={rowCeiling} />}

      {/* The "unscheduled" containment area (`bc5870c9f`, ruled 2026-09-01 and
          re-confirmed 2026-09-02). Records with no value in the declared start
          field are no longer given a fabricated date, so they are not on the
          grid above — they are counted here and listed on demand, which is what
          makes their absence from the grid honest rather than silent.

          Rendered only when there is something to report: a calendar whose
          records all carry a date looks exactly as it did before.

          ⛔ Deliberately inert, and that is the ruling, not an omission: no
          drag-to-schedule, no date picker, no way to assign a date from here.
          The ruled affordance is a visible count and an expandable list, and
          nothing more. Do not grow this into a scheduling surface without a
          fresh ruling. */}
      {unscheduledRecords.length > 0 && (
        <div className="mt-2 border-t pt-2" data-calendar-unscheduled="">
          <button
            type="button"
            className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            aria-expanded={unscheduledOpen}
            onClick={() => setUnscheduledOpen((open) => !open)}
          >
            <ChevronRight
              aria-hidden="true"
              className={cn('h-4 w-4 transition-transform', unscheduledOpen && 'rotate-90')}
            />
            {t('calendar.unscheduled', {
              count: unscheduledRecords.length,
              defaultValue: 'Unscheduled ({{count}})',
            })}
          </button>
          {unscheduledOpen && (
            <ul className="mt-1 space-y-1 ps-6" data-calendar-unscheduled-list="">
              {unscheduledRecords.map((record) => (
                <li key={record.id} className="truncate text-sm">
                  {record.title}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Quick-create dialog: opens when the user clicks an empty day cell.
          Its date line names the span it will write; only the title is asked
          for. Offered only on an object whose required fields
          its write can carry (objectui#12291); the full record can be edited
          afterward via the standard detail page. */}
      <Dialog open={!!quickCreate} onOpenChange={(open) => {
        if (!open) setQuickCreate(null);
      }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {createdNoun
                ? t('form.createTitle', { object: createdNoun, defaultValue: 'Create {{object}}' })
                : tt('calendar.newEvent', 'New event')}
            </DialogTitle>
            <DialogDescription>
              {quickCreate && calendarConfig && quickCreateDateLine(
                quickCreate.span,
                {
                  startIsDay: isDateOnlyField(objectSchema?.fields?.[calendarConfig.startDateField]?.type, undefined),
                  endIsDay: createdEndField
                    ? isDateOnlyField(objectSchema?.fields?.[createdEndField]?.type, undefined)
                    : undefined,
                },
                dialogLocale,
                timeZone,
                {
                  allDay: tt('calendar.allDay', 'All Day'),
                  onDay: (date) => t('calendar.onDate', { date, defaultValue: 'On {{date}}' }),
                },
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="quick-create-title">{tt('calendar.eventTitle', 'Title')}</Label>
            <Input
              id="quick-create-title"
              autoFocus
              value={quickCreate?.title ?? ''}
              onChange={(e) => setQuickCreate(qc => qc ? { ...qc, title: e.target.value, error: undefined } : qc)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !quickCreate?.submitting) {
                  e.preventDefault();
                  void submitQuickCreate();
                }
              }}
              placeholder={tt('calendar.eventTitlePlaceholder', "What's this event about?")}
              disabled={quickCreate?.submitting}
            />
            {quickCreate?.error && (
              <p className="text-sm text-destructive">{quickCreate.error}</p>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setQuickCreate(null)}
              disabled={quickCreate?.submitting}
            >
              {tt('common.cancel', 'Cancel')}
            </Button>
            <Button
              onClick={() => void submitQuickCreate()}
              disabled={quickCreate?.submitting || !quickCreate?.title.trim()}
            >
              {quickCreate?.submitting
                ? tt('calendar.creating', 'Creating…')
                : tt('common.create', 'Create')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );

  return (
    <>
      {calendarView}
      {renderRecordOverlay()}
    </>
  );
};
