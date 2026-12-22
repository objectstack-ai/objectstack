/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43017 — a gantt with no `timeZone` of its own places a datetime
 * on the day the record page shows it on, the display zone's, and a drag writes
 * back the moment the chart shows. It used to read every one of those off the
 * browser's clock.
 *
 * The one rule these cases hold: with a display zone declared, NOTHING here
 * depends on the browser's zone. So one table of cases runs with the same
 * expected values in the suite's zone (UTC) and, driven, in browser zones on
 * either side of it.
 *
 * ── ⚠️ The driven zones run ONLY in a FORKS child ───────────────────────────
 * `process.env.TZ` written inside a test of the normal run does not move the
 * zone (the root config runs `pool: 'threads'`), so those zones are skipped
 * there and `scripts/__tests__/date-only-zone-pins-10183.test.ts` runs them and
 * fails unless every case ran and passed. Each opens with a rig case.
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DataSource } from '@object-ui/types';
import { setDisplayTimeZone } from '@object-ui/core';
import { LocalizationProvider } from '@object-ui/i18n';
import { ObjectGantt } from '../ObjectGantt';
import { makeTzShift } from '../tzShift';

const DRIVEN = process.env.OBJECTUI_DATE_ZONE_CHILD === '1';

/** The workspace's zone: UTC+8, no DST. */
const EAST = 'Asia/Shanghai';
/** A workspace zone with DST: forward on 2026-03-08, back on 2026-11-01. */
const WEST = 'America/Los_Angeles';
/** Its clocks go forward at MIDNIGHT on 2026-09-06: that day starts at 01:00. */
const SANTIAGO = 'America/Santiago';

/** 01:00 on December 6th in Shanghai; the 5th in UTC and west of it. */
const NOW = '2026-12-05T17:00:00.000Z';

const OBJECT_SCHEMA = {
  fields: {
    name: { type: 'text' },
    owner: { type: 'text' },
    begins_at: { type: 'datetime' },
    ends_at: { type: 'datetime' },
    start_date: { type: 'date' },
    end_date: { type: 'date' },
  },
};

function enter(displayZone: string | undefined, browserZone?: string): void {
  if (browserZone) process.env.TZ = browserZone;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  setDisplayTimeZone(displayZone);
}

// A width of 1024 or more keeps a day column 110px wide.
beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
});

afterEach(() => {
  cleanup();
  setDisplayTimeZone(undefined);
  vi.useRealTimers();
});

const DATETIMES = { startDateField: 'begins_at', endDateField: 'ends_at' };
const DAYS = { startDateField: 'start_date', endDateField: 'end_date' };

/** Mount one record on the real chart; hands back the data source's `update`. */
async function chart(row: Record<string, unknown>, gantt: Record<string, unknown> = DATETIMES) {
  const ds = {
    find: vi.fn().mockResolvedValue({ data: [{ id: 't1', name: 'Release', ...row }] }),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn().mockResolvedValue({}),
    delete: vi.fn(),
    getObjectSchema: vi.fn().mockResolvedValue(OBJECT_SCHEMA),
  };
  const schema = {
    type: 'gantt',
    gantt: { titleField: 'name', ...gantt },
    data: { provider: 'object', object: 'task' },
  } as unknown as React.ComponentProps<typeof ObjectGantt>['schema'];
  render(
    <LocalizationProvider value={{ locale: 'en-US', timezone: displayZoneOnEntry() }}>
      <div style={{ width: 1280, height: 600 }}>
        <ObjectGantt schema={schema} dataSource={ds as unknown as DataSource} />
      </div>
    </LocalizationProvider>,
  );
  return ds.update;
}

/** `LocalizationProvider` is what declares the zone in the app, so it is handed the one `enter` declared. */
let entered: string | undefined;
const displayZoneOnEntry = () => entered;
function open(displayZone: string | undefined, browserZone?: string): void {
  entered = displayZone;
  enter(displayZone, browserZone);
}

const startCell = () => screen.findByTestId('gantt-row-start-t1');
const endCell = () => screen.findByTestId('gantt-row-end-t1');
const text = (el: HTMLElement) => el.textContent?.trim();

/** The type of each date field has been read once the object schema landed and the rows settled. */
const settled = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

function pointer(type: string, clientX: number): PointerEvent {
  return new PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 100, pointerType: 'mouse', button: 0, isPrimary: true });
}
const COLUMN = 110;
/** Drag the element with this test id by whole day columns. */
async function dragDays(testId: string, days: number): Promise<void> {
  const el = await screen.findByTestId(testId);
  await settled();
  act(() => { el.dispatchEvent(pointer('pointerdown', 500)); });
  act(() => { window.dispatchEvent(pointer('pointermove', 500 + days * COLUMN)); });
  act(() => { window.dispatchEvent(pointer('pointerup', 500 + days * COLUMN)); });
}
async function patched(update: ReturnType<typeof vi.fn>): Promise<unknown> {
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  return update.mock.calls[0][2];
}

/** 00:30 on December 6th to 10:00 on the 8th, in Shanghai. */
const NIGHT = { begins_at: '2026-12-05T16:30:00.000Z', ends_at: '2026-12-08T02:00:00.000Z' };

describe.each([
  ['the suite zone', undefined],
  ...(DRIVEN ? [['America/Los_Angeles', 'America/Los_Angeles'], ['Pacific/Auckland', 'Pacific/Auckland']] : []),
] as Array<[string, string | undefined]>)('a gantt on the display zone, in a browser in %s (objectstack#43017)', (_name, browser) => {
  it('rig: the browser zone is the one named', () => {
    enter(EAST, browser);
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(browser ?? 'UTC');
  });

  it('a datetime sits on the day the record page shows', async () => {
    open(EAST, browser);
    await chart(NIGHT);
    expect(text(await startCell())).toBe('12/6');
    expect(text(await endCell())).toBe('12/8');
  });

  it('a zone that arrives after the chart is drawn moves it to that day', async () => {
    open(undefined, browser);
    await chart({ begins_at: '2026-07-01T16:30:00.000Z', ends_at: '2026-07-03T02:00:00.000Z' });
    await startCell();
    act(() => setDisplayTimeZone(EAST));
    expect(text(await startCell())).toBe('7/2');
  });

  it('a `date` is its own day, and a drag writes the day', async () => {
    open(EAST, browser);
    const update = await chart({ start_date: '2026-12-06', end_date: '2026-12-08' }, DAYS);
    expect(text(await startCell())).toBe('12/6');
    expect(text(await endCell())).toBe('12/8');
    await dragDays('gantt-task-bar-t1', 2);
    expect(await patched(update)).toEqual({ start_date: '2026-12-08', end_date: '2026-12-10' });
  });

  it('a move writes the shown time on the new day', async () => {
    open(EAST, browser);
    const update = await chart(NIGHT);
    await dragDays('gantt-task-bar-t1', 2);
    expect(await patched(update)).toEqual({ begins_at: '2026-12-07T16:30:00.000Z', ends_at: '2026-12-10T02:00:00.000Z' });
  });

  it('a move over the day the clocks go back keeps the shown time', async () => {
    open(WEST, browser);
    // 10:00 to 16:00 on October 31st, PDT; 10:00 to 16:00 on November 2nd is PST.
    const update = await chart({ begins_at: '2026-10-31T17:00:00.000Z', ends_at: '2026-10-31T23:00:00.000Z' });
    await dragDays('gantt-task-bar-t1', 2);
    expect(await patched(update)).toEqual({ begins_at: '2026-11-02T18:00:00.000Z', ends_at: '2026-11-03T00:00:00.000Z' });
  });

  it('a resize over the day the clocks go forward keeps the shown time', async () => {
    open(WEST, browser);
    // Ends at 17:00 on March 7th, PST; 17:00 on March 8th is PDT.
    const update = await chart({ begins_at: '2026-03-06T18:00:00.000Z', ends_at: '2026-03-08T01:00:00.000Z' });
    await dragDays('gantt-task-resize-right-t1', 1);
    expect(await patched(update)).toEqual({ begins_at: '2026-03-06T18:00:00.000Z', ends_at: '2026-03-09T00:00:00.000Z' });
  });

  it('a chart whose zone reads the same as the browser today still differs in summer', async () => {
    // London and UTC agree in December, when this chart is opened.
    open('Europe/London', browser);
    await chart({ begins_at: '2026-07-01T23:30:00.000Z', ends_at: '2026-07-03T09:00:00.000Z' });
    expect(text(await startCell())).toBe('7/2');
  });

  it('an authored `timeZone` is the chart\'s own calendar and wins', async () => {
    open(EAST, browser);
    await chart(NIGHT, { ...DATETIMES, timeZone: 'America/New_York' });
    expect(text(await startCell())).toBe('12/5');
    expect(text(await endCell())).toBe('12/7');
  });

  it('the resource view counts load on the same days', async () => {
    open(EAST, browser);
    await chart({ ...NIGHT, owner: 'Ada' }, { ...DATETIMES, resourceView: true, assigneeField: 'owner' });
    const first = await screen.findByTestId('resource-cell-Ada-0');
    expect(first.getAttribute('data-load')).toBe('1');
    expect(first.getAttribute('title')).toContain('12/6/2026');
  });

  it('the shim reads the zone\'s clock at every hour round a clock change of either zone, and undoes itself', () => {
    enter(undefined, browser);
    for (const zone of [EAST, WEST, SANTIAGO, 'Europe/Berlin']) {
      const shift = makeTzShift(zone);
      const clock = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
      const local = new Intl.DateTimeFormat('en-US', { hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
      for (const day of ['2026-03-08', '2026-03-29', '2026-04-05', '2026-09-06', '2026-09-27', '2026-10-25', '2026-11-01']) {
        for (let h = -30; h <= 30; h++) {
          const at = new Date(Date.parse(`${day}T00:00:00.000Z`) + h * 3_600_000);
          const drawn = shift.to(at);
          // A clock reading the browser's own clock skips cannot be drawn on it: it is drawn an hour on.
          if (local.format(drawn) !== clock.format(at)) {
            expect(drawn.getTime() - new Date(drawn.getTime() - 3_600_000).getTime()).toBe(3_600_000);
            expect(new Date(drawn.getTime() - 3_600_000).getHours()).toBe((drawn.getHours() + 22) % 24);
            continue;
          }
          // An hour the zone's clock repeats names two instants an hour apart.
          expect([0, 3_600_000], `${zone} ${at.toISOString()}`).toContain(Math.abs(shift.from(drawn).getTime() - at.getTime()));
          expect(clock.format(shift.from(drawn)), `${zone} ${at.toISOString()}`).toBe(clock.format(at));
        }
      }
    }
  });

  it('a day whose midnight the clocks skip is written as that day', () => {
    enter(undefined, browser);
    // September 6th starts at 01:00 in Santiago, 04:00Z.
    expect(makeTzShift(SANTIAGO).from(new Date(2026, 8, 6)).toISOString()).toBe('2026-09-06T04:00:00.000Z');
  });
});

describe('a gantt with no display zone declared is on the viewer\'s clock, as before (objectstack#43017)', () => {
  it('a datetime sits on the viewer\'s day', async () => {
    // The driven zones before this leave their own behind.
    open(undefined, DRIVEN ? 'UTC' : undefined);
    await chart(NIGHT);
    expect(text(await startCell())).toBe('12/5');
    expect(text(await endCell())).toBe('12/8');
  });
});
