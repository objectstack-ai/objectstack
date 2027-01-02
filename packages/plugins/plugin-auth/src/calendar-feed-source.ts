// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a calendar feed shows: its calendar view, resolved afresh on every
 * read, and the records of that view the link's owner may read, as events.
 *
 * ## The view
 *
 * A link serves one calendar view, named when the link was made:
 *  - a **package view** of the object (`view_source: 'package'`), read as the
 *    `view` item `<object>.<name>`, or, where no such item exists, the
 *    object's own `listViews.<name>`. Both are what `GET /meta` serves: the
 *    `protocol` service's by-name read, so an installed package's view serves
 *    and a disabled or uninstalled one's does not. The metadata service, which
 *    holds what the booted artifact shipped, answers only on a kernel with no
 *    `protocol` service;
 *  - one of the owner's **own views** (`view_source: 'personal'`), the
 *    `sys_personal_view` row, read AS THE OWNER, so a view the owner deleted
 *    or no longer reaches serves nothing.
 *
 * The view must still be a calendar view (`type: 'calendar'` with a
 * `calendar.startDateField`), on the link's object, whose audience
 * (`requiredPermissions`) the owner still holds. The view's filter is read
 * every time, so a changed filter changes the feed. Field bindings come from
 * `CalendarConfigSchema` alone (start, end, title, all-day): no mapping of the
 * feed's own exists.
 *
 * ## The records
 *
 * Read through the data engine AS THE OWNER (`resolveUserSecurityContext`),
 * so every row and field rule the owner is held to holds here; a field the
 * owner cannot read is withheld by the engine and never reaches an event. The
 * view's filter is ANDed with a window, the last 3 months to the next 12, on
 * the start field, and at most {@link CALENDAR_FEED_MAX_EVENTS} records are
 * served, earliest first. A record with no start is skipped.
 *
 * A condition on a field of a related record (`account.industry`) is asked of
 * the engine in the nested form the calendar on screen asks it in, so the
 * related record is read as the owner too ({@link comparisonReader}).
 *
 * An event is titled by the view's title field, else by the record's own name
 * field. Where that field points at another record, the title is that record's
 * name, read by the engine's own `expand` as the owner, in one read for the
 * whole feed. The link is read with no sign-in, so a record whose name the
 * owner may not be shown leaves neither its name nor its id in the title
 * ({@link titleReader}). Where the field is a single choice, the title is the
 * label of the option the record holds, translated by the door that reads the
 * feed (`translateObject`); a value that is none of the options is the title as
 * stored.
 *
 * The object's field types and name field shape every event, so a read of the
 * object's metadata that FAILED rejects, and the feed door answers its fault;
 * an object the metadata service does not hold is read without them.
 */

import {
  canServeApiOperation,
  isMultiValueField,
  parseFilterAST,
  referenceTargetOf,
  REFERENCE_VALUE_TYPES,
  resolveDisplayField,
  SINGLE_OPTION_TYPES,
  type EnableLike,
  type ValueShapeFieldDef,
} from '@objectstack/spec/data';
import { SystemObjectName } from '@objectstack/spec/system';
import { resolveThrownHttpError } from '@objectstack/types';

import type { CalendarFeedEvent, CalendarFeedTime } from './calendar-feed-ics.js';
import { isPlaceholderEmail } from './placeholder-email.js';

/** The most records one feed answers with. */
export const CALENDAR_FEED_MAX_EVENTS = 1000;

/** The window, in months before and after the read. */
export const CALENDAR_FEED_WINDOW_MONTHS_BEFORE = 3;
export const CALENDAR_FEED_WINDOW_MONTHS_AFTER = 12;

/** Where a link's view comes from. */
export type CalendarFeedViewSource = 'package' | 'personal';

/** The slice of the data engine the feed reads through. */
export interface CalendarFeedEngine {
  find(object: string, query: Record<string, unknown>): Promise<unknown>;
  findOne(object: string, query: Record<string, unknown>): Promise<unknown>;
  /**
   * The objects as the engine serves them, which is what it reads a filter
   * by. Optional, because an engine double may have none: every comparison is
   * then asked as it is written.
   */
  readonly registry?: {
    getObject?(name: string): unknown;
    isObjectPackageDisabled?(name: string): boolean;
  };
}

/** The slice of the metadata service the feed reads views and objects through. */
export interface CalendarFeedMetadata {
  get(type: string, name: string): Promise<unknown>;
  getObject?(name: string): Promise<unknown>;
  /**
   * `get`, plus whether a loader that could hold the item failed
   * (`IMetadataService.getDiagnosed`). Optional there, so optional here.
   */
  getDiagnosed?(type: string, name: string): Promise<{ data?: unknown; degraded: boolean; errors: string[] }>;
}

/**
 * The slice of the `protocol` service the feed reads views through: the served
 * by-name read behind `GET /meta/:type/:name`. It answers no `item` for a name
 * nothing serves, and rejects for a name whose holders it cannot tell apart
 * (`409`) and for a store it could not read.
 */
export interface CalendarFeedServedRead {
  getMetaItem(ref: { type: string; name: string }): Promise<{ item?: unknown } | undefined>;
}

/**
 * What a calendar view is named from: its label as the read answered it, and
 * the document the console's translation of that label is made on.
 * `calendarViewName` (`calendar-feed-words.ts`) reads the name out of it.
 */
export interface CalendarViewNaming {
  /** The label: a string, an inline locale map, or nothing. */
  readonly label: unknown;
  /** The name of a view that has no label. */
  readonly fallback: string;
  /** Where the label is translated; absent for a personal view, whose label is its owner's own words. */
  readonly translatedOn?: {
    readonly type: 'view' | 'object';
    readonly document: Record<string, any>;
    /** The view's label on the document, once translated. */
    labelOf(document: Record<string, any>): unknown;
  };
}

/** A calendar view, as the feed reads it. */
export interface ResolvedCalendarView {
  readonly naming: CalendarViewNaming;
  readonly objectName: string;
  readonly startDateField: string;
  readonly endDateField?: string;
  readonly titleField?: string;
  readonly allDayField?: string;
  readonly filter?: unknown;
}

function asRecord(value: unknown): Record<string, any> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : undefined;
}

function rowsOf(result: unknown): Record<string, any>[] {
  if (Array.isArray(result)) return result as Record<string, any>[];
  const value = asRecord(result)?.value;
  return Array.isArray(value) ? (value as Record<string, any>[]) : [];
}

function labelText(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.trim()) return value.trim();
  const map = asRecord(value);
  if (map) {
    for (const v of Object.values(map)) if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return fallback;
}

/** Does the owner hold every capability a view's audience names? */
function holdsAudience(required: unknown, context: Record<string, any>): boolean {
  if (!Array.isArray(required) || required.length === 0) return true;
  const held = new Set<string>([
    ...((context.systemPermissions as string[] | undefined) ?? []),
    ...((context.permissions as string[] | undefined) ?? []),
  ]);
  return required.every((name) => typeof name === 'string' && held.has(name));
}

/**
 * Read a list view body into the calendar view the feed serves, or
 * `undefined` when it is not one: no calendar type, no start binding, another
 * object, or an audience the owner does not hold.
 */
export function calendarViewOf(
  config: unknown,
  objectName: string,
  naming: CalendarViewNaming,
  context: Record<string, any>,
): ResolvedCalendarView | undefined {
  const body = asRecord(config);
  if (!body || body.type !== 'calendar') return undefined;
  const calendar = asRecord(body.calendar);
  const startDateField = calendar?.startDateField;
  if (typeof startDateField !== 'string' || !startDateField) return undefined;
  const dataObject = asRecord(body.data)?.object;
  if (typeof dataObject === 'string' && dataObject && dataObject !== objectName) return undefined;
  if (!holdsAudience(body.requiredPermissions, context)) return undefined;
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
  return {
    naming,
    objectName,
    startDateField,
    endDateField: str(calendar?.endDateField),
    titleField: str(calendar?.titleField),
    allDayField: str(calendar?.allDayField),
    filter: Array.isArray(body.filter) && body.filter.length > 0 ? body.filter : undefined,
  };
}

/**
 * The view item and the object a package view is looked up in, as the kernel
 * serves them ({@link CalendarFeedServedRead}); the metadata service's answers
 * where no `protocol` service exists.
 */
function packageViewReads(served: CalendarFeedServedRead | undefined, metadata: CalendarFeedMetadata | undefined): {
  view(name: string): Promise<unknown>;
  object(name: string): Promise<unknown>;
} | undefined {
  if (served) {
    const read = async (type: string, name: string) => (await served.getMetaItem({ type, name }))?.item;
    return { view: (name) => read('view', name), object: (name) => read('object', name) };
  }
  if (!metadata) return undefined;
  return {
    view: (name) => metadata.get('view', name),
    object: (name) => (typeof metadata.getObject === 'function' ? metadata.getObject(name) : metadata.get('object', name)),
  };
}

/** Whether a read that rejected refused what it was asked (a 4xx), and did not fail. */
function refusesName(err: unknown): boolean {
  return resolveThrownHttpError(err, 500).status < 500;
}

/**
 * Resolve the calendar view a link names, as its owner reaches it now, or
 * `undefined` when it no longer serves a calendar.
 *
 * A read that refuses the name (a 4xx: two packages hold it) answers no view.
 * A read that FAILS rejects, as the feed's other reads do, so the door answers
 * a fault and not a link that is gone. After either, the object's own list
 * views are not looked at in the view's place: one of that name could state
 * another audience than the view that could not be read.
 */
export async function resolveCalendarView(input: {
  source: CalendarFeedViewSource;
  viewName: string;
  objectName: string;
  engine: CalendarFeedEngine;
  /** The `protocol` service; `undefined` only where the kernel has none. */
  served: CalendarFeedServedRead | undefined;
  metadata: CalendarFeedMetadata | undefined;
  ownerContext: Record<string, any>;
}): Promise<ResolvedCalendarView | undefined> {
  const { source, viewName, objectName, engine, served, metadata, ownerContext } = input;
  if (source === 'personal') {
    const row = asRecord(await engine.findOne('sys_personal_view', {
      where: { id: viewName, user_id: ownerContext.userId },
      context: ownerContext,
    }));
    if (!row || row.object_name !== objectName) return undefined;
    let config: unknown = row.config;
    if (typeof config === 'string') {
      try { config = JSON.parse(config); } catch { return undefined; }
    }
    return calendarViewOf(config, objectName, { label: row.label, fallback: viewName }, ownerContext);
  }
  const reads = packageViewReads(served, metadata);
  if (!reads) return undefined;
  // A view item is named `<object>.<key>`; the Console may hand either spelling.
  const itemName = viewName.startsWith(`${objectName}.`) ? viewName : `${objectName}.${viewName}`;
  let item: Record<string, any> | undefined;
  try {
    item = asRecord(await reads.view(itemName));
  } catch (err) {
    if (refusesName(err)) return undefined;
    throw err;
  }
  if (item) {
    // The audience is asked at both positions a view item can state it, as the
    // `/meta` read gate asks it (`filterViewForUser`): here on the item, and
    // in `calendarViewOf` on its body.
    if (!holdsAudience(item.requiredPermissions, ownerContext)) return undefined;
    const config = asRecord(item.config) ?? item;
    // The item's own label names it, then its body's, as the console draws it.
    const labelOf = (document: Record<string, any>): unknown => document.label ?? config.label;
    return calendarViewOf(config, objectName, {
      label: labelOf(item),
      fallback: viewName,
      // Under the name it was read by: the metadata service may hold it with none.
      translatedOn: { type: 'view', document: { ...item, name: itemName, object: objectName }, labelOf },
    }, ownerContext);
  }
  let object: Record<string, any> | undefined;
  try {
    object = asRecord(await reads.object(objectName));
  } catch (err) {
    if (refusesName(err)) return undefined;
    throw err;
  }
  const listView = asRecord(asRecord(object?.listViews)?.[viewName]);
  if (!object || !listView) return undefined;
  const labelOf = (document: Record<string, any>): unknown => asRecord(asRecord(document.listViews)?.[viewName])?.label;
  return calendarViewOf(listView, objectName, {
    label: listView.label,
    fallback: viewName,
    translatedOn: { type: 'object', document: { ...object, name: objectName }, labelOf },
  }, ownerContext);
}

/** The reference types a condition may follow to a related record, as the list reads one. */
const RELATED_HEAD_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail']);

/** What the data door judges the related object of a condition as: the condition is read over all its records. */
const RELATED_CONDITION_OPERATION = 'list';

/** One comparison of a view's rule, as the filter AST holds it. */
type Comparison = [field: string, operator: string, value: unknown];

/** A comparison as the engine is asked it, or `undefined` when it cannot be served. */
type ComparisonReader = (comparison: Comparison) => unknown[] | undefined;

/** The object a reference field points at; `undefined` when it names none that can be read. */
function targetOf(def: unknown): string | undefined {
  try {
    return referenceTargetOf(def);
  } catch {
    return undefined; // a `reference` that is not a name: no condition can follow the field
  }
}

/**
 * A comparison on the field `def` declares, each part of it put by `leaf`. "Is
 * any of" on a field that holds several values is membership: the engine
 * refuses `in` there, and the list asks one `contains` per value.
 */
function askOf(def: unknown, operator: string, value: unknown, leaf: (operator: string, value: unknown) => unknown[]): unknown[] {
  if (operator === 'in' && Array.isArray(value) && value.length > 0 && holdsSeveral(def)) {
    return ['or', ...value.map((member) => leaf('contains', member))];
  }
  return leaf(operator, value);
}

function holdsSeveral(def: unknown): boolean {
  return typeof asRecord(def)?.type === 'string' && isMultiValueField(def as ValueShapeFieldDef);
}

/**
 * How the feed asks the engine a comparison on `objectName`: in the form the
 * calendar on screen sends it.
 *
 * A saved view names a field of a related record by its path,
 * `account.industry`, and the engine reads no path. The list sends such a
 * condition in the nested form, `{ account: { industry: ... } }`, and so does
 * the feed: the engine then reads the related object as the link's owner, whose
 * row and field rules hold there as on a direct read. The form is the list's:
 * one single-valued `lookup` or `master_detail` that does not point at a user,
 * then one field. The list's own reader (`lowerRelatedConditions`) is in
 * `@object-ui/core`, which no server package imports.
 *
 * `undefined`, so that the whole view is unservable, for a related object the
 * data door does not list: its package is disabled, or its `enable` block
 * closes it. The data door refuses the condition then; the engine does not.
 *
 * Every other name is asked as written, a dotted one included: it is a key of
 * the object's own JSON field, or the engine refuses it.
 */
function comparisonReader(registry: CalendarFeedEngine['registry'], objectName: string): ComparisonReader {
  const objectOf = (name: string) => asRecord(registry?.getObject?.(name));
  const fieldOf = (object: Record<string, any> | undefined, name: string) => {
    const fields = asRecord(object?.fields);
    return fields && Object.prototype.hasOwnProperty.call(fields, name) ? asRecord(fields[name]) : undefined;
  };
  const listed = objectOf(objectName);
  return ([name, operator, value]) => {
    const own = fieldOf(listed, name);
    const asWritten = () => askOf(own, operator, value, (op, comparand) => [name, op, comparand]);
    const [lookup, field, ...deeper] = name.split('.');
    if (own || !lookup || !field || deeper.length > 0) return asWritten();
    const head = fieldOf(listed, lookup);
    if (!head || !RELATED_HEAD_TYPES.has(head.type) || holdsSeveral(head)) return asWritten();
    const target = targetOf(head);
    if (target === undefined || target === SystemObjectName.USER) return asWritten();

    const related = objectOf(target);
    if (registry?.isObjectPackageDisabled?.(target) === true) return undefined;
    if (!canServeApiOperation(related?.enable as EnableLike | undefined, RELATED_CONDITION_OPERATION)) return undefined;
    return askOf(fieldOf(related, field), operator, value, (op, comparand) => [lookup, '=', parseFilterAST([field, op, comparand])]);
  };
}

/** What the data door judges the object of a referenced record as, before it expands the reference. */
const TITLE_TARGET_OPERATION = 'get';

/**
 * How the fields an event may be titled by are read: what the records' read
 * must expand, and a row's value of one of them.
 *
 * A field that points at another record is titled by that record's name, never
 * by what the row stores, which is its id. The engine expands the reference as
 * the link's owner, and leaves the id where the owner may not read the record
 * or its name, or where the record is gone; the value is then none, and the
 * event is titled by the next field it has. So it is, with nothing expanded,
 * for a field that holds several records, which the calendar on screen names by
 * none of them, and for a record of an object the data door does not expand
 * (its package is disabled, or its `enable` block closes it; the engine asks
 * neither) or one that is itself named by a reference.
 */
function titleReader(
  registry: CalendarFeedEngine['registry'],
  fields: Record<string, any>,
  titleFields: readonly (string | undefined)[],
): { expand: Record<string, unknown>; valueOf(row: Record<string, any>, field: string): unknown } {
  const expand: Record<string, unknown> = {};
  /** The reference fields, each with the field that names its record; `undefined` where none may be shown. */
  const references = new Map<string, string | undefined>();
  for (const field of titleFields) {
    const def = field === undefined ? undefined : asRecord(fields[field]);
    if (!field || !REFERENCE_VALUE_TYPES.has(def?.type)) continue;
    references.set(field, undefined);
    const target = holdsSeveral(def) ? undefined : targetOf(def);
    const object = target === undefined ? undefined : asRecord(registry?.getObject?.(target));
    if (!target || !object || registry?.isObjectPackageDisabled?.(target) === true) continue;
    if (!canServeApiOperation(object.enable as EnableLike | undefined, TITLE_TARGET_OPERATION)) continue;
    const name = resolveDisplayField(object);
    if (!name || REFERENCE_VALUE_TYPES.has(asRecord(asRecord(object.fields)?.[name])?.type)) continue;
    references.set(field, name);
    expand[field] = { object: target, fields: ['id', name] };
  }
  return {
    expand,
    valueOf: (row, field) => (references.has(field) ? referencedName(row[field], references.get(field)) : row[field]),
  };
}

/** The options of a field that holds one choice (`select`, `radio`); `undefined` for any other field. */
function singleChoiceOptions(def: unknown): unknown[] | undefined {
  const field = asRecord(def);
  return SINGLE_OPTION_TYPES.has(field?.type) && !holdsSeveral(field) && Array.isArray(field?.options) ? field.options : undefined;
}

/**
 * The label of each option of those of `titleFields` that are a single choice,
 * by field and then by the value a record stores. The labels are the object's
 * as `translateObject` answers it, which is asked only when there is such a
 * field. The console titles its calendar by the same rule (`recordTitleResolver`
 * in `@object-ui/core`, which no server package imports).
 */
async function choiceLabels(
  object: Record<string, any>,
  titleFields: readonly (string | undefined)[],
  translateObject: ((object: Record<string, any>) => Promise<Record<string, any>>) | undefined,
): Promise<ReadonlyMap<string, ReadonlyMap<string, string>>> {
  const choices = titleFields.filter((field): field is string => field !== undefined && singleChoiceOptions(object.fields[field]) !== undefined);
  const byField = new Map<string, Map<string, string>>();
  if (choices.length === 0) return byField;
  const fields = asRecord((await translateObject?.(object))?.fields) ?? object.fields;
  for (const field of choices) {
    const labels = new Map<string, string>();
    for (const option of singleChoiceOptions(fields[field]) ?? []) {
      const { value, label } = asRecord(option) ?? {};
      if (value !== undefined && value !== null && typeof label === 'string' && label.trim()) labels.set(String(value), label.trim());
    }
    byField.set(field, labels);
  }
  return byField;
}

/**
 * The name of an expanded record, or `undefined` for one the owner was not
 * given. A record served by name alone (`referenceNameVisible`) has it under
 * `name`, where the floor `Record #<id>` stands for a name that is withheld.
 * An object with no text field of its own may be named by its `id`: no name.
 * An address minted for a user who has none is no name, as on screen.
 */
function referencedName(value: unknown, nameField: string | undefined): string | undefined {
  const record = asRecord(value);
  if (!record || nameField === undefined) return undefined;
  const name = record.readRefused === true ? record.name : record[nameField];
  if (typeof name !== 'string' && typeof name !== 'number') return undefined;
  const text = String(name).trim();
  const id = String(record.id);
  return text === '' || text === id || text === `Record #${id}` || isPlaceholderEmail(text) ? undefined : text;
}

/**
 * A view filter (the rule array a `ListView.filter` holds: rules ANDed, an
 * `{ or: [...] }` element matching when any of its rules does) as the AST the
 * data engine reads, each rule's comparison as `ask` puts it. `undefined` for
 * an element the feed cannot read, which makes the whole view unservable rather
 * than wider than its author wrote.
 */
export function viewFilterToAst(filter: unknown, ask: ComparisonReader): unknown[] | undefined {
  if (!Array.isArray(filter)) return undefined;
  const rule = (r: unknown): unknown[] | undefined => {
    const rec = asRecord(r);
    if (!rec || typeof rec.field !== 'string' || typeof rec.operator !== 'string') return undefined;
    return ask([rec.field, rec.operator, rec.value ?? null]);
  };
  const out: unknown[] = ['and'];
  for (const element of filter) {
    if (Array.isArray(element)) {
      out.push(element);
      continue;
    }
    const group = asRecord(element)?.or;
    if (Array.isArray(group)) {
      const members = group.map(rule);
      if (members.some((m) => m === undefined) || members.length === 0) return undefined;
      out.push(['or', ...members]);
      continue;
    }
    const one = rule(element);
    if (!one) return undefined;
    out.push(one);
  }
  return out;
}

function addMonths(at: Date, months: number): Date {
  const d = new Date(at.getTime());
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** A stored field value as a calendar time, by the field's type. */
export function calendarTimeOf(value: unknown, fieldType: string | undefined): CalendarFeedTime | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (fieldType === 'date' || (typeof value === 'string' && DATE_ONLY.test(value))) {
    if (typeof value === 'string' && DATE_ONLY.test(value.slice(0, 10))) return { kind: 'date', date: value.slice(0, 10) };
    const d = value instanceof Date ? value : new Date(value as string | number);
    return Number.isNaN(d.getTime()) ? undefined : { kind: 'date', date: d.toISOString().slice(0, 10) };
  }
  const d = value instanceof Date ? value : new Date(value as string | number);
  return Number.isNaN(d.getTime()) ? undefined : { kind: 'instant', at: d };
}

function asDate(time: CalendarFeedTime): CalendarFeedTime & { kind: 'date' } {
  return time.kind === 'date' ? time : { kind: 'date', date: time.at.toISOString().slice(0, 10) };
}

/**
 * The object's definition, or `undefined` when the metadata service does not
 * hold it. Rejects when it could not be read: `get` and `getObject` answer the
 * same `undefined` for an unreachable store as for an object nobody declared,
 * so a service that can tell the two apart is asked for its verdict.
 *
 * The rejection carries no status of its own, whatever the service threw: a
 * 4xx here would be read as the owner's access being refused.
 */
async function readObjectDefinition(metadata: CalendarFeedMetadata, objectName: string): Promise<Record<string, any> | undefined> {
  const failed = (why: string, cause?: unknown): Error => {
    const err = new Error(`the metadata of object '${objectName}' could not be read: ${why}`);
    if (cause !== undefined) (err as { cause?: unknown }).cause = cause;
    return err;
  };
  let read: { data?: unknown; degraded: boolean; errors: string[] };
  try {
    read = typeof metadata.getDiagnosed === 'function'
      ? await metadata.getDiagnosed('object', objectName)
      : {
          data: typeof metadata.getObject === 'function'
            ? await metadata.getObject(objectName)
            : await metadata.get('object', objectName),
          degraded: false,
          errors: [],
        };
  } catch (err) {
    throw failed(String((err as Error)?.message ?? err), err);
  }
  if (read.degraded) throw failed(read.errors.join('; '));
  return asRecord(read.data);
}

/** Read the events of `view` as the owner reads them. */
export async function readCalendarFeedEvents(input: {
  view: ResolvedCalendarView;
  engine: CalendarFeedEngine;
  metadata: CalendarFeedMetadata | undefined;
  ownerContext: Record<string, any>;
  now: Date;
  recordUrl?: (recordId: string) => string | undefined;
  /** The object in the feed's language, as the console is served it; absent, a choice is named as it is declared. */
  translateObject?: (object: Record<string, any>) => Promise<Record<string, any>>;
}): Promise<CalendarFeedEvent[] | undefined> {
  const { view, engine, metadata, ownerContext, now } = input;
  const object = metadata ? await readObjectDefinition(metadata, view.objectName) : undefined;
  const fields: Record<string, any> = asRecord(object?.fields) ?? {};
  // The metadata service may hold no object of an installed package, or not a
  // field another package adds to it. What a title points at is read from the
  // engine's definition too, or the stored id would be the title.
  const served = asRecord(engine.registry?.getObject?.(view.objectName));
  const named = object ?? served;
  const n = named?.nameField ?? named?.displayNameField;
  const nameField: string | undefined = typeof n === 'string' ? n : undefined;
  const titleFields = [view.titleField, nameField ?? 'name'];
  const allFields = { ...fields, ...asRecord(served?.fields) };
  const titles = titleReader(engine.registry, allFields, titleFields);
  const labels = await choiceLabels({ ...object, ...served, name: view.objectName, fields: allFields }, titleFields, input.translateObject);
  const titleOf = (row: Record<string, any>, field: string): unknown => {
    const value = titles.valueOf(row, field);
    return labels.get(field)?.get(String(value)) ?? value;
  };
  const startType: string | undefined = asRecord(fields[view.startDateField])?.type;
  const from = addMonths(now, -CALENDAR_FEED_WINDOW_MONTHS_BEFORE);
  const to = addMonths(now, CALENDAR_FEED_WINDOW_MONTHS_AFTER);
  const bound = (d: Date) => (startType === 'date' ? d.toISOString().slice(0, 10) : d.toISOString());
  const windowAst = ['and', [view.startDateField, '>=', bound(from)], [view.startDateField, '<=', bound(to)]];

  let ast: unknown[] = windowAst;
  if (view.filter !== undefined) {
    const filterAst = viewFilterToAst(view.filter, comparisonReader(engine.registry, view.objectName));
    if (!filterAst) return undefined;
    ast = ['and', filterAst, windowAst];
  }
  // The engine names a `{today}` in the view's filter, in the owner's
  // organization's zone, as it does for the list. ⛔ Not here: this context
  // carries no zone, so the day would be named on the UTC calendar.
  const where = parseFilterAST(ast, `calendar feed (${view.objectName})`);

  const rows = rowsOf(await engine.find(view.objectName, {
    where,
    orderBy: [{ field: view.startDateField, order: 'asc' }],
    limit: CALENDAR_FEED_MAX_EVENTS,
    ...(Object.keys(titles.expand).length > 0 ? { expand: titles.expand } : {}),
    context: ownerContext,
  }));

  const endType: string | undefined = view.endDateField ? asRecord(fields[view.endDateField])?.type : undefined;
  const events: CalendarFeedEvent[] = [];
  for (const row of rows) {
    const id = row.id ?? row._id;
    if (id === undefined || id === null) continue;
    const rawStart = calendarTimeOf(row[view.startDateField], startType);
    if (!rawStart) continue;
    let start: CalendarFeedTime = rawStart;
    let end = view.endDateField ? calendarTimeOf(row[view.endDateField], endType) : undefined;
    if (view.allDayField) {
      const flag = row[view.allDayField];
      if (flag === true || flag === 1 || flag === 'true') {
        start = asDate(start);
        end = end ? asDate(end) : undefined;
      }
    }
    const titleField = view.titleField ?? nameField;
    const titleValue = titleField ? titleOf(row, titleField) : undefined;
    const title = titleValue === null || titleValue === undefined || titleValue === ''
      ? String(titleOf(row, nameField ?? 'name') ?? id)
      : typeof titleValue === 'object' ? labelText(titleValue, String(id)) : String(titleValue);
    const updated = row.updated_at ? new Date(row.updated_at) : undefined;
    events.push({
      recordId: String(id),
      start,
      ...(end ? { end } : {}),
      title,
      ...(input.recordUrl?.(String(id)) ? { url: input.recordUrl(String(id)) } : {}),
      ...(updated && !Number.isNaN(updated.getTime()) ? { lastModified: updated } : {}),
    });
  }
  return events;
}
