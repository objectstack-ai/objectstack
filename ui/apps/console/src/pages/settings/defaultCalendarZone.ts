/**
 * The default working calendar's time zone beside the organization's, for the
 * Language & Region page (`localization`).
 *
 * A calendar carries its own IANA zone, and its periods are local to it
 * (ADR-0157 D7): one organization may run plants in different zones, so a
 * calendar whose zone differs from the organization's is legitimate. The page
 * therefore only NAMES the two zones when they differ, under the time zone
 * row; it refuses nothing and changes nothing. Business-hours and SLA due
 * dates that name no calendar take the default one (ADR-0157 D2), so this is
 * the clock they run on.
 *
 * The calendar is read through the console's data adapter, the read any
 * record list makes. A read that fails, or no default calendar, draws no note:
 * the note is a hint, never a verdict the page could get wrong.
 *
 * @module
 */

import { useEffect, useState } from 'react';
import { useAdapter } from '@object-ui/app-shell';
import { LOCALIZATION_NAMESPACE } from './firstRunChecklistLogic';

/** The object a working calendar is stored on. */
export const WORK_CALENDAR_OBJECT = 'sys_work_calendar';

/** The default working calendar, as the note names it. */
export interface DefaultCalendar {
  /** The calendar's display name, else its code. */
  name: string;
  /** Its IANA time zone. */
  timezone: string;
}

/** The slice of the data adapter the read uses. */
export interface CalendarSource {
  find(object: string, query: Record<string, unknown>): Promise<{ data?: unknown } | unknown[] | null | undefined>;
}

const nonEmpty = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim().length > 0 ? v : undefined;

/**
 * The organization's default working calendar (`is_default`), or null when it
 * has none or the row carries no time zone. A read that fails rejects.
 */
export async function readDefaultCalendar(source: CalendarSource): Promise<DefaultCalendar | null> {
  const res = await source.find(WORK_CALENDAR_OBJECT, {
    $filter: { is_default: true },
    $top: 1,
  });
  const rows = Array.isArray(res) ? res : (res as { data?: unknown } | null | undefined)?.data;
  const row = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
  const timezone = nonEmpty(row?.timezone);
  if (!row || !timezone) return null;
  return { name: nonEmpty(row.name) ?? nonEmpty(row.code) ?? '', timezone };
}

/** What the note names, or null when there is nothing to say. */
export interface CalendarZoneMismatch {
  calendar: string;
  calendarZone: string;
  orgZone: string;
}

/**
 * The mismatch between the organization's stored time zone and the default
 * calendar's, or null: no default calendar, no organization zone, or the two
 * are the same zone name.
 */
export function calendarZoneMismatch(
  orgZone: unknown,
  calendar: DefaultCalendar | null,
): CalendarZoneMismatch | null {
  const org = nonEmpty(orgZone);
  if (!calendar || !org || calendar.timezone === org) return null;
  return { calendar: calendar.name, calendarZone: calendar.timezone, orgZone: org };
}

/**
 * The default calendar, read once per visit to the localization page, or null
 * on any other page, before the read answers, or when it fails. Tagged with
 * the namespace it was read on, so another page never draws it.
 */
export function useDefaultCalendar(namespace: string | undefined): DefaultCalendar | null {
  const dataSource = useAdapter() as unknown as CalendarSource | null;
  const [read, setRead] = useState<{ namespace: string; calendar: DefaultCalendar | null } | null>(null);
  const reads = namespace === LOCALIZATION_NAMESPACE;
  useEffect(() => {
    if (!reads || !namespace || !dataSource) return;
    let live = true;
    readDefaultCalendar(dataSource).then(
      (calendar) => {
        if (live) setRead({ namespace, calendar });
      },
      () => {
        // Unreadable: no note.
      },
    );
    return () => {
      live = false;
    };
  }, [reads, namespace, dataSource]);
  return read && read.namespace === namespace ? read.calendar : null;
}
