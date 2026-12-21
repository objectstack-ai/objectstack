// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The calendar feed's wire format: an RFC 5545 `text/calendar` document, one
 * `VEVENT` per record. Pure: it receives events already read and decided, and
 * writes text. See `calendar-feed-source.ts` for what becomes an event.
 *
 * The choices that make a subscription behave, each on purpose:
 *  - **A stable `UID` per record** (`<record id>.<object>@<host>`), so an edit
 *    in the platform updates the event in the calendar app instead of adding a
 *    second one, and a removed record disappears at the next refresh.
 *  - **Timed events in UTC** (`…Z`). Every calendar app shows a UTC instant in
 *    the reader's own time zone, which is what the maintainer's scope asks for
 *    ("带时间的字段按查看者所在时区显示"), and no `VTIMEZONE` block is needed.
 *  - **All-day events as `VALUE=DATE`**, with the exclusive end date RFC 5545
 *    §3.6.1 defines (a one-day event ends the next day).
 *  - **Text escaped and lines folded** at 75 octets (§3.3.11, §3.1), with
 *    `CRLF` line ends, so a title with a comma, a semicolon or a newline, or a
 *    long URL, cannot break the document.
 */

/** A calendar date with no time: `YYYY-MM-DD`. */
export interface CalendarFeedDate {
  readonly kind: 'date';
  readonly date: string;
}

/** An instant. */
export interface CalendarFeedInstant {
  readonly kind: 'instant';
  readonly at: Date;
}

export type CalendarFeedTime = CalendarFeedDate | CalendarFeedInstant;

/** One event of the feed. */
export interface CalendarFeedEvent {
  /** The record id; with the object it makes the event's stable `UID`. */
  readonly recordId: string;
  readonly start: CalendarFeedTime;
  /** Omitted: a one-day event for a date, a zero-length event for an instant. */
  readonly end?: CalendarFeedTime;
  readonly title: string;
  /** The record's page in the platform, put in `URL` and in the description. */
  readonly url?: string;
  /** The record's last change, as `LAST-MODIFIED`. */
  readonly lastModified?: Date;
}

/** The document around the events. */
export interface CalendarFeedDocument {
  /** The calendar's name in the calendar app (`X-WR-CALNAME`). */
  readonly name: string;
  /** The object the events are records of; part of each `UID`. */
  readonly objectName: string;
  /** The host part of each `UID`. */
  readonly uidHost: string;
  /** The sentence put before the record's link in each description. */
  readonly openLabel: string;
  /** `DTSTAMP` of every event: when this document was produced. */
  readonly generatedAt: Date;
  readonly events: readonly CalendarFeedEvent[];
}

/** The media type the feed door answers with. */
export const CALENDAR_FEED_CONTENT_TYPE = 'text/calendar; charset=utf-8';

/** How often a calendar app is asked to refresh, when it honours the hint. */
const REFRESH_INTERVAL = 'PT1H';

/** Escape a TEXT value (RFC 5545 §3.3.11). */
export function escapeCalendarText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/**
 * Fold one content line at 75 octets (RFC 5545 §3.1): each continuation starts
 * with one space. Folds never split a UTF-8 character.
 */
export function foldCalendarLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  let limit = 75;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (currentBytes + size > limit) {
      parts.push(current);
      current = '';
      currentBytes = 0;
      limit = 74; // the leading space of a continuation line counts
    }
    current += ch;
    currentBytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

/** `YYYYMMDDTHHMMSSZ` of an instant. */
export function formatCalendarInstant(at: Date): string {
  return `${pad(at.getUTCFullYear(), 4)}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}`
    + `T${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}Z`;
}

/** `YYYYMMDD` of a `YYYY-MM-DD` date. */
function formatCalendarDate(date: string): string {
  return date.replace(/-/g, '');
}

/** The day after a `YYYY-MM-DD` date, as `YYYY-MM-DD`. */
export function nextCalendarDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return `${pad(next.getUTCFullYear(), 4)}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

function timeProperty(name: 'DTSTART' | 'DTEND', time: CalendarFeedTime): string {
  return time.kind === 'date'
    ? `${name};VALUE=DATE:${formatCalendarDate(time.date)}`
    : `${name}:${formatCalendarInstant(time.at)}`;
}

/**
 * The end an event is written with. A date event ends on the day after its
 * last day (the end is exclusive); an end before the start is dropped, as a
 * calendar app would refuse the event otherwise.
 */
function eventEnd(event: CalendarFeedEvent): CalendarFeedTime | undefined {
  const { start, end } = event;
  if (start.kind === 'date') {
    const last = end?.kind === 'date' ? end.date : end?.kind === 'instant' ? end.at.toISOString().slice(0, 10) : start.date;
    return { kind: 'date', date: nextCalendarDate(last < start.date ? start.date : last) };
  }
  if (end?.kind === 'instant' && end.at.getTime() >= start.at.getTime()) return end;
  return undefined;
}

/** Write the feed. */
export function renderCalendarFeed(doc: CalendarFeedDocument): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ObjectStack//Calendar Feed//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeCalendarText(doc.name)}`,
    `X-PUBLISHED-TTL:${REFRESH_INTERVAL}`,
    `REFRESH-INTERVAL;VALUE=DURATION:${REFRESH_INTERVAL}`,
  ];
  const stamp = formatCalendarInstant(doc.generatedAt);
  for (const event of doc.events) {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${escapeCalendarText(`${event.recordId}.${doc.objectName}@${doc.uidHost}`)}`);
    lines.push(`DTSTAMP:${stamp}`);
    if (event.lastModified) lines.push(`LAST-MODIFIED:${formatCalendarInstant(event.lastModified)}`);
    lines.push(timeProperty('DTSTART', event.start));
    const end = eventEnd(event);
    if (end) lines.push(timeProperty('DTEND', end));
    lines.push(`SUMMARY:${escapeCalendarText(event.title)}`);
    if (event.url) {
      lines.push(`DESCRIPTION:${escapeCalendarText(`${doc.openLabel} ${event.url}`)}`);
      lines.push(`URL:${event.url}`);
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldCalendarLine).join('\r\n') + '\r\n';
}
