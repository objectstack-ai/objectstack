/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42896 — the calendar places, moves, resizes, creates and marks
 * "today" on the display zone's clock, the one the list cell and the detail
 * page show the same record on. It used to read every one of those off the
 * browser's.
 *
 * The one rule these cases hold: with a display zone declared, NOTHING here
 * depends on the browser's zone. So one table of cases runs with the same
 * expected values in the suite's zone (UTC) and, driven, in two browser zones
 * on either side of it.
 *
 * ── ⚠️ The driven zones run ONLY in a FORKS child ───────────────────────────
 * `process.env.TZ` written inside a test of the normal run does not move the
 * zone (the root config runs `pool: 'threads'`), so those zones are skipped
 * there and `scripts/__tests__/date-only-zone-pins-10183.test.ts` runs them and
 * fails unless every case ran and passed. Each opens with a rig case.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { setDisplayTimeZone, toDisplayDate } from '@object-ui/core';
import { LocalizationProvider } from '@object-ui/i18n';
import { CalendarView, type CalendarViewEvent, type CalendarViewProps } from '../CalendarView';
import { ObjectCalendar } from '../ObjectCalendar';

const DRIVEN = process.env.OBJECTUI_DATE_ZONE_CHILD === '1';

/** The workspace's zone: UTC+8, no DST. */
const EAST = 'Asia/Shanghai';
/** A workspace zone with DST: back on 2026-11-01. */
const WEST = 'America/Los_Angeles';
/** Its clocks go forward at MIDNIGHT on 2026-09-06: that day starts at 01:00. */
const SANTIAGO = 'America/Santiago';

/** 00:30 on Sunday December 6th in Shanghai; the 5th in UTC and west of it. */
const NOW = '2026-12-05T16:30:00.000Z';
const TITLE = 'Night release';

function enter(displayZone: string | undefined, browserZone?: string, clock = NOW): void {
  if (browserZone) process.env.TZ = browserZone;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(clock));
  setDisplayTimeZone(displayZone);
}

afterEach(() => {
  cleanup();
  setDisplayTimeZone(undefined);
  vi.useRealTimers();
});

// ── The month grid ─────────────────────────────────────────────────────────

/** `December 6, 2026` out of a month cell's accessible name. */
const dayOf = (cell: Element) => (cell.getAttribute('aria-label') ?? '').match(/[A-Z][a-z]+ \d{1,2}, \d{4}/)?.[0] ?? '';
const cells = () => screen.getAllByRole('gridcell');
function cellFor(day: string): HTMLElement {
  const cell = cells().find((c) => dayOf(c) === day);
  expect(cell, `no month cell for ${day}`).toBeDefined();
  return cell as HTMLElement;
}
const daysHolding = (title = TITLE) => cells().filter((c) => within(c).queryAllByLabelText(title).length > 0).map(dayOf);
const markedToday = () => cells().filter((c) => c.querySelector('[aria-current="date"]')).map(dayOf);

/** jsdom has no DataTransfer round-trip; carry the payload in a synthetic one. */
function dnd(source: Element, target: Element): void {
  const store: Record<string, string> = {};
  const dataTransfer = {
    effectAllowed: '', dropEffect: '', types: ['text/plain'], setDragImage: () => {},
    setData: (k: string, v: string) => { store[k] = v; },
    getData: (k: string) => store[k] ?? '',
  };
  fireEvent.dragStart(source, { dataTransfer });
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer });
}

// ── The time grid ──────────────────────────────────────────────────────────

const PX_PER_HOUR = 48;
const COLUMN_WIDTH = 100;
const yOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h + m / 60) * PX_PER_HOUR;
};
/** jsdom measures nothing: lay the columns out side by side, 24 hours tall. */
function layOutColumns(): void {
  document.querySelectorAll<HTMLElement>('.select-none[aria-label]').forEach((column, i) => {
    const left = COLUMN_WIDTH * (i + 1);
    column.getBoundingClientRect = () =>
      ({ top: 0, left, right: left + COLUMN_WIDTH, bottom: 24 * PX_PER_HOUR, width: COLUMN_WIDTH, height: 24 * PX_PER_HOUR, x: left, y: 0, toJSON() {} }) as DOMRect;
  });
}
function columnFor(day: string): HTMLElement {
  const column = screen.getAllByLabelText(new RegExp(day)).find((el) => el.classList.contains('select-none'));
  expect(column, `no time-grid column for ${day}`).toBeDefined();
  return column as HTMLElement;
}
const xOf = (day: string) => columnFor(day).getBoundingClientRect().left + COLUMN_WIDTH / 2;
function gesture(target: Element, from: [day: string, at: string], to: [day: string, at: string]): void {
  fireEvent.pointerDown(target, { clientX: xOf(from[0]), clientY: yOf(from[1]), button: 0 });
  fireEvent.pointerMove(window, { clientX: xOf(to[0]), clientY: yOf(to[1]) });
  fireEvent.pointerUp(window, { clientX: xOf(to[0]), clientY: yOf(to[1]) });
}

const event = (start: Date | string, end?: Date | string, more: Partial<CalendarViewEvent> = {}): CalendarViewEvent => ({
  id: 'e1',
  title: TITLE,
  start: typeof start === 'string' ? new Date(start) : start,
  ...(end ? { end: typeof end === 'string' ? new Date(end) : end } : {}),
  ...more,
});
function grid(view: 'month' | 'week' | 'day', events: CalendarViewEvent[], props: CalendarViewProps = {}) {
  const onEventDrop = vi.fn();
  const onTimeRangeSelect = vi.fn();
  render(
    <CalendarView events={events} view={view} currentDate={SIXTH()} locale="en-US" onEventDrop={onEventDrop} onTimeRangeSelect={onTimeRangeSelect} {...props} />,
  );
  if (view !== 'month') layOutColumns();
  const iso = (v: Date | undefined) => v?.toISOString();
  return {
    dropped: () => {
      expect(onEventDrop).toHaveBeenCalledTimes(1);
      return onEventDrop.mock.calls[0].slice(1).map(iso) as [string, string | undefined];
    },
    selected: () => {
      expect(onTimeRangeSelect).toHaveBeenCalledTimes(1);
      return onTimeRangeSelect.mock.calls[0].map(iso) as [string, string];
    },
  };
}
const piece = (day: string) => within(columnFor(day)).getByTitle(TITLE);
/** The label under a piece's title, its spaces plain. */
const timesOf = (el: Element) => (el.children[1]?.textContent ?? '').replace(/\s/g, ' ');

/** The grid's own default is the day the module was loaded; open it on the frozen one. */
const SIXTH = () => new Date(2026, 11, 6);

/** 00:30 to 01:30 on the 6th in Shanghai. */
const START = '2026-12-05T16:30:00.000Z';
const END = '2026-12-05T17:30:00.000Z';

// ── The record calendar ────────────────────────────────────────────────────

const OBJECT_SCHEMA = {
  name: 'task',
  fields: {
    name: { type: 'text' },
    due_on: { type: 'date' },
    starts_at: { type: 'datetime' },
    ends_at: { type: 'datetime' },
  },
};
function records(
  rows: Record<string, unknown>[],
  calendar: Record<string, unknown> = {},
  props: Record<string, unknown> = {},
  fields: Record<string, unknown> = {},
) {
  const ds = {
    getObjectSchema: vi.fn(async () => ({ ...OBJECT_SCHEMA, fields: { ...OBJECT_SCHEMA.fields, ...fields } })),
    find: vi.fn(async (..._args: unknown[]) => ({ value: rows })),
    update: vi.fn(async () => ({})),
    create: vi.fn(async () => ({ id: 't2' })),
  };
  render(
    <LocalizationProvider value={{ locale: 'en-US' }}>
      <ObjectCalendar
        schema={{ type: 'object-calendar', objectName: 'task', calendar: { startDateField: 'starts_at', titleField: 'name', ...calendar } } as never}
        dataSource={ds as never}
        {...props}
      />
    </LocalizationProvider>,
  );
  return ds;
}
async function submitTitle(): Promise<void> {
  await screen.findByRole('dialog');
  const input = document.getElementById('quick-create-title') as HTMLInputElement;
  fireEvent.change(input, { target: { value: 'Retro' } });
  fireEvent.keyDown(input, { key: 'Enter' });
}
const created = async (ds: ReturnType<typeof records>) => {
  await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
  return (ds.create.mock.calls[0] as unknown[])[1];
};
const patched = async (ds: ReturnType<typeof records>) => {
  await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
  return (ds.update.mock.calls[0] as unknown[])[2];
};

/** `LocalizationProvider` clears the zone on mount, so it is declared after. */
const declare = (zone: string) => act(() => setDisplayTimeZone(zone));

const BROWSERS: Array<[label: string, zone: string | undefined]> = [
  ['the suite zone, UTC', undefined],
  ['UTC-8', 'America/Los_Angeles'],
  ['UTC+13', 'Pacific/Auckland'],
];

describe.each(BROWSERS.filter(([, zone]) => !zone || DRIVEN))(
  'the calendar on the display zone\'s clock, in a browser at %s (objectstack#42896)',
  (_label, browser) => {
    it('rig: the browser zone is the one named, and is not the display zone', () => {
      enter(EAST, browser);
      expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(browser ?? 'UTC');
      expect(new Date(NOW).getHours()).not.toBe(0);
    });

    it('month: an event sits on the day its cell and detail page name, and today is marked on that day', () => {
      enter(EAST, browser);
      grid('month', [event(START, END)]);
      expect(daysHolding()).toEqual(['December 6, 2026']);
      expect(markedToday()).toEqual(['December 6, 2026']);
    });

    it('month: a move keeps the time of day it is shown at', () => {
      enter(EAST, browser);
      const g = grid('month', [event(START, END)]);
      dnd(within(cellFor('December 6, 2026')).getByLabelText(TITLE), cellFor('December 9, 2026'));
      expect(g.dropped()).toEqual(['2026-12-08T16:30:00.000Z', '2026-12-08T17:30:00.000Z']);
    });

    it('month: the end handle moves the end by days and leaves the start', () => {
      enter(EAST, browser);
      const g = grid('month', [event(START, END)]);
      dnd(within(cellFor('December 6, 2026')).getByRole('separator'), cellFor('December 8, 2026'));
      expect(g.dropped()).toEqual([START, '2026-12-07T17:30:00.000Z']);
    });

    it('month: a move across the workspace\'s own daylight-saving change keeps 10:00', () => {
      enter(WEST, browser, '2026-10-29T18:00:00.000Z');
      const g = grid('month', [event('2026-10-30T17:00:00.000Z')], { currentDate: new Date(2026, 9, 30) });
      expect(daysHolding()).toEqual(['October 30, 2026']);
      dnd(within(cellFor('October 30, 2026')).getByLabelText(TITLE), cellFor('November 3, 2026'));
      // 10:00 PDT, then 10:00 PST.
      expect(g.dropped()[0]).toBe('2026-11-03T18:00:00.000Z');
    });

    it('week: a piece is drawn and labelled at its own time, today is that day\'s head', () => {
      enter(EAST, browser);
      grid('week', [event(START, END)]);
      const drawn = piece('December 6, 2026');
      expect(drawn.style.top).toBe(`${yOf('00:30')}px`);
      expect(timesOf(drawn)).toBe('12:30 AM – 1:30 AM');
      const head = screen.getAllByRole('columnheader').find((h) => h.className.includes('bg-primary/5'));
      expect(head?.textContent).toBe('Sun6');
    });

    it('week: a move writes the row dropped on', () => {
      enter(EAST, browser);
      const g = grid('week', [event(START, END)]);
      gesture(piece('December 6, 2026'), ['December 6, 2026', '00:30'], ['December 8, 2026', '10:00']);
      expect(g.dropped()).toEqual(['2026-12-08T02:00:00.000Z', '2026-12-08T03:00:00.000Z']);
    });

    it('week: a resize writes the row dropped on and keeps the other edge', () => {
      enter(EAST, browser);
      const g = grid('week', [event(START, END)]);
      gesture(within(piece('December 6, 2026')).getByLabelText('Resize end'), ['December 6, 2026', '01:30'], ['December 6, 2026', '03:00']);
      expect(g.dropped()).toEqual([START, '2026-12-05T19:00:00.000Z']);
    });

    it('week: rows dragged over are the times created', () => {
      enter(EAST, browser);
      const g = grid('week', []);
      gesture(columnFor('December 8, 2026'), ['December 8, 2026', '09:00'], ['December 8, 2026', '11:30']);
      expect(g.selected()).toEqual(['2026-12-08T01:00:00.000Z', '2026-12-08T03:30:00.000Z']);
    });

    it('week: midnight to midnight on the display clock is all day', () => {
      enter(EAST, browser);
      grid('week', [event('2026-12-06T16:00:00.000Z', '2026-12-07T16:00:00.000Z')]);
      expect(within(columnFor('December 7, 2026')).queryByTitle(TITLE)).toBeNull();
      expect(screen.getAllByTitle(TITLE)).toHaveLength(1);
    });

    it('a stored calendar day takes no zone: it stays on its day and moves as a day', () => {
      enter(WEST, browser, '2026-12-05T20:00:00.000Z');
      const onEventDrop = vi.fn();
      grid('month', [event(toDisplayDate('2026-12-10'), toDisplayDate('2026-12-11'))], { onEventDrop });
      expect(daysHolding()).toEqual(['December 10, 2026', 'December 11, 2026']);
      dnd(within(cellFor('December 10, 2026')).getByLabelText(TITLE), cellFor('December 14, 2026'));
      const local = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()];
      expect(onEventDrop.mock.calls[0].slice(1).map(local)).toEqual([[2026, 12, 14, 0], [2026, 12, 15, 0]]);
    });

    it('records: opens on the display zone\'s month, and moves there when the zone arrives late', async () => {
      // December 1st in Shanghai, still November in every browser west of it.
      enter(undefined, browser, '2026-11-30T16:30:00.000Z');
      records([{ id: 't1', name: TITLE, starts_at: '2026-12-05T16:30:00.000Z' }]);
      await waitFor(() => expect(cells().length).toBe(42));
      declare(EAST);
      expect(markedToday()).toEqual(['December 1, 2026']);
      expect(daysHolding()).toEqual(['December 6, 2026']);
      expect(cellFor('December 15, 2026').className).not.toContain('opacity-50');
    });

    it('records: a day clicked is created at that day\'s midnight on the display clock', async () => {
      enter(undefined, browser);
      const ds = records([{ id: 't1', name: TITLE, starts_at: START }], { endDateField: 'ends_at' });
      await screen.findAllByLabelText(TITLE);
      declare(EAST);
      fireEvent.click(cellFor('December 12, 2026'));
      expect((await screen.findByRole('dialog')).textContent).toContain('December 12, 2026');
      await submitTitle();
      expect(await created(ds)).toEqual({
        name: 'Retro',
        starts_at: '2026-12-11T16:00:00.000Z',
        ends_at: '2026-12-11T16:00:00.000Z',
      });
    });

    it('records: a day whose midnight the clocks skip is created on that day, not the one before', async () => {
      enter(undefined, browser, '2026-09-05T18:00:00.000Z');
      const ds = records([{ id: 't1', name: TITLE, starts_at: '2026-09-08T18:00:00.000Z' }]);
      await screen.findAllByLabelText(TITLE);
      declare(SANTIAGO);
      fireEvent.click(cellFor('September 6, 2026'));
      await submitTitle();
      // 01:00 on the 6th in Santiago, that day's first instant.
      expect(await created(ds)).toEqual({ name: 'Retro', starts_at: '2026-09-06T04:00:00.000Z' });
    });

    it('records: rows dragged over name their times in the dialog and are created at them', async () => {
      enter(undefined, browser);
      const ds = records([], { endDateField: 'ends_at' });
      await waitFor(() => expect(cells().length).toBe(42));
      declare(EAST);
      fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });
      fireEvent.click(await screen.findByRole('option', { name: 'Week' }));
      layOutColumns();
      gesture(columnFor('December 8, 2026'), ['December 8, 2026', '09:00'], ['December 8, 2026', '11:30']);
      const said = (await screen.findByRole('dialog')).textContent!.replace(/\s/g, ' ');
      expect(said).toContain('December 8, 2026 · 9:00 AM – 11:30 AM');
      await submitTitle();
      expect(await created(ds)).toEqual({
        name: 'Retro',
        starts_at: '2026-12-08T01:00:00.000Z',
        ends_at: '2026-12-08T03:30:00.000Z',
      });
    });

    it('records: a move writes the shown time on the new day, and a `date` field its day', async () => {
      enter(undefined, browser);
      const timed = records([{ id: 't1', name: TITLE, starts_at: START }]);
      await screen.findAllByLabelText(TITLE);
      declare(EAST);
      dnd(within(cellFor('December 6, 2026')).getByLabelText(TITLE), cellFor('December 9, 2026'));
      expect(await patched(timed)).toEqual({ starts_at: '2026-12-08T16:30:00.000Z' });
      cleanup();

      const dayed = records([{ id: 't1', name: TITLE, due_on: '2026-12-06' }], { startDateField: 'due_on' });
      await screen.findAllByLabelText(TITLE);
      declare(EAST);
      dnd(within(cellFor('December 6, 2026')).getByLabelText(TITLE), cellFor('December 9, 2026'));
      expect(await patched(dayed)).toEqual({ due_on: '2026-12-09' });
    });

    it('records: the full form is handed the same instant', async () => {
      enter(undefined, browser);
      const onEdit = vi.fn();
      // A required field the dialog cannot fill sends the click to the full form.
      records([{ id: 't1', name: TITLE, starts_at: START }], {}, { onEdit }, {
        project: { type: 'lookup', reference: 'project', required: true },
      });
      await screen.findAllByLabelText(TITLE);
      declare(EAST);
      fireEvent.click(cellFor('December 12, 2026'));
      expect(onEdit).toHaveBeenCalledWith({ starts_at: '2026-12-11T16:00:00.000Z' });
    });

    it('records: `next_record` starts at the display zone\'s today', async () => {
      enter(undefined, browser);
      setDisplayTimeZone(EAST);
      const ds = {
        getObjectSchema: vi.fn(async () => OBJECT_SCHEMA),
        find: vi.fn(async (..._args: unknown[]) => ({ value: [] })),
      };
      render(
        <ObjectCalendar
          schema={{ type: 'object-calendar', objectName: 'task', calendar: { startDateField: 'starts_at', titleField: 'name', initialDate: 'next_record' } } as never}
          dataSource={ds as never}
        />,
      );
      await waitFor(() => expect(JSON.stringify(ds.find.mock.calls)).toContain('2026-12-05T16:00:00.000Z'));
    });
  },
);

describe('the calendar with no display zone declared is on the viewer\'s clock, as before (objectstack#42896)', () => {
  it('month and today', () => {
    // The driven zones before this leave their own behind.
    enter(undefined, DRIVEN ? 'UTC' : undefined);
    grid('month', [event(START, END)]);
    expect(daysHolding()).toEqual(['December 5, 2026']);
    expect(markedToday()).toEqual(['December 5, 2026']);
  });
});
