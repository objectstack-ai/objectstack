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
 * The object's field types and name field shape every event, so a read of the
 * object's metadata that FAILED rejects, and the feed door answers its fault;
 * an object the metadata service does not hold is read without them.
 */

import { parseFilterAST } from '@objectstack/spec/data';
import { resolveThrownHttpError } from '@objectstack/types';

import type { CalendarFeedEvent, CalendarFeedTime } from './calendar-feed-ics.js';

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

/**
 * A view filter (the rule array a `ListView.filter` holds: rules ANDed, an
 * `{ or: [...] }` element matching when any of its rules does) as the AST the
 * data engine reads. `undefined` for an element the feed cannot read, which
 * makes the whole view unservable rather than wider than its author wrote.
 */
export function viewFilterToAst(filter: unknown): unknown[] | undefined {
  if (!Array.isArray(filter)) return undefined;
  const rule = (r: unknown): unknown[] | undefined => {
    const rec = asRecord(r);
    if (!rec || typeof rec.field !== 'string' || typeof rec.operator !== 'string') return undefined;
    return [rec.field, rec.operator, rec.value ?? null];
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
}): Promise<CalendarFeedEvent[] | undefined> {
  const { view, engine, metadata, ownerContext, now } = input;
  let fields: Record<string, any> = {};
  let nameField: string | undefined;
  if (metadata) {
    const object = await readObjectDefinition(metadata, view.objectName);
    fields = asRecord(object?.fields) ?? {};
    const n = object?.nameField ?? object?.displayNameField;
    nameField = typeof n === 'string' ? n : undefined;
  }
  const startType: string | undefined = asRecord(fields[view.startDateField])?.type;
  const from = addMonths(now, -CALENDAR_FEED_WINDOW_MONTHS_BEFORE);
  const to = addMonths(now, CALENDAR_FEED_WINDOW_MONTHS_AFTER);
  const bound = (d: Date) => (startType === 'date' ? d.toISOString().slice(0, 10) : d.toISOString());
  const windowAst = ['and', [view.startDateField, '>=', bound(from)], [view.startDateField, '<=', bound(to)]];

  let ast: unknown[] = windowAst;
  if (view.filter !== undefined) {
    const filterAst = viewFilterToAst(view.filter);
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
    const titleValue = view.titleField ? row[view.titleField] : nameField ? row[nameField] : undefined;
    const title = titleValue === null || titleValue === undefined || titleValue === ''
      ? String(row[nameField ?? 'name'] ?? id)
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
