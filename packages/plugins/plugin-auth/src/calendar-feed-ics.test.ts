// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [#39920] The RFC 5545 renderer of the calendar feed. */

import { describe, it, expect } from 'vitest';

import {
  escapeCalendarText,
  foldCalendarLine,
  formatCalendarInstant,
  nextCalendarDate,
  renderCalendarFeed,
} from './calendar-feed-ics.js';

const GENERATED = new Date('2026-12-15T09:00:00.000Z');

describe('calendar feed text', () => {
  it('escapes backslash, semicolon, comma and newlines', () => {
    expect(escapeCalendarText('a\\b;c,d\r\ne\nf')).toBe('a\\\\b\\;c\\,d\\ne\\nf');
  });

  it('folds a line at 75 octets without splitting a UTF-8 character', () => {
    const line = `SUMMARY:${'日'.repeat(40)}`;
    const folded = foldCalendarLine(line);
    for (const part of folded.split('\r\n')) expect(Buffer.byteLength(part, 'utf8')).toBeLessThanOrEqual(75);
    expect(folded.split('\r\n').map((p, i) => (i === 0 ? p : p.slice(1))).join('')).toBe(line);
    expect(foldCalendarLine('SHORT:x')).toBe('SHORT:x');
  });

  it('writes instants in UTC and steps dates across month and year ends', () => {
    expect(formatCalendarInstant(new Date('2026-03-04T05:06:07.890Z'))).toBe('20260304T050607Z');
    expect(nextCalendarDate('2026-12-31')).toBe('2027-01-01');
    expect(nextCalendarDate('2028-02-28')).toBe('2028-02-29');
  });
});

describe('renderCalendarFeed', () => {
  const render = (events: Parameters<typeof renderCalendarFeed>[0]['events']) => renderCalendarFeed({
    name: 'Team, calendar',
    objectName: 'task',
    uidHost: 'objectstack',
    openLabel: 'Open in the platform:',
    generatedAt: GENERATED,
    events,
  });

  it('wraps the events in a published calendar named after the view, CRLF throughout', () => {
    const body = render([]);
    expect(body.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(body).toContain('METHOD:PUBLISH\r\n');
    expect(body).toContain('X-WR-CALNAME:Team\\, calendar\r\n');
    expect(body.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(body.replace(/\r\n/g, '')).not.toMatch(/\n/);
  });

  it('a date event is all-day with an exclusive end; the UID is the record\'s, so a refresh updates it', () => {
    const body = render([{ recordId: 'r1', start: { kind: 'date', date: '2026-12-20' }, title: 'Launch' }]);
    expect(body).toContain('UID:r1.task@objectstack\r\n');
    expect(body).toContain('DTSTART;VALUE=DATE:20261220\r\n');
    expect(body).toContain('DTEND;VALUE=DATE:20261221\r\n');
    expect(body).toContain('SUMMARY:Launch\r\n');
    expect(render([{ recordId: 'r1', start: { kind: 'date', date: '2026-12-21' }, title: 'Launch' }])).toContain('UID:r1.task@objectstack\r\n');
  });

  it('a timed event is written in UTC, and an end before its start is dropped', () => {
    const body = render([{
      recordId: 'r2',
      start: { kind: 'instant', at: new Date('2026-12-20T10:00:00Z') },
      end: { kind: 'instant', at: new Date('2026-12-20T09:00:00Z') },
      title: 'Review',
      url: 'https://os.example/apps/crm/task/record/r2',
    }]);
    expect(body).toContain('DTSTART:20261220T100000Z\r\n');
    expect(body).not.toContain('DTEND');
    expect(body).toContain('URL:https://os.example/apps/crm/task/record/r2\r\n');
    expect(body.replace(/\r\n /g, '')).toContain('DESCRIPTION:Open in the platform: https://os.example/apps/crm/task/record/r2');
  });
});
