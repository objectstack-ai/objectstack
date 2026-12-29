/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43017 — the timeline buckets, sorts, prints and places a datetime
 * on the day the record page shows it on, the display zone's. It used to count
 * every one of those days on the browser's clock.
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
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { setDisplayTimeZone } from '@object-ui/core';
import { LocalizationProvider } from '@object-ui/i18n';
import { ObjectTimeline } from '../ObjectTimeline';
import { TimelineRenderer } from '../renderer';

const DRIVEN = process.env.OBJECTUI_DATE_ZONE_CHILD === '1';

/** The workspace's zone: UTC+8, no DST. */
const EAST = 'Asia/Shanghai';
/** A workspace zone with DST: back on 2026-11-01. */
const WEST = 'America/Los_Angeles';

/** 01:00 on Tuesday October 6th in Shanghai; the 5th in UTC and west of it. */
const NOW = '2026-10-05T17:00:00.000Z';
/** 02:00 on October 6th in Shanghai: today there, yesterday's date in UTC. */
const TONIGHT = '2026-10-05T18:00:00.000Z';
/** 00:30 on October 7th in Shanghai. */
const NEXT_NIGHT = '2026-10-06T16:30:00.000Z';

/** `LocalizationProvider` is what declares the zone in the app, so the cases hand it theirs. */
let zone: string | undefined;
function enter(displayZone: string | undefined, browserZone?: string, clock = NOW): void {
  if (browserZone) process.env.TZ = browserZone;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(clock));
  zone = displayZone;
}

afterEach(() => {
  cleanup();
  setDisplayTimeZone(undefined);
  vi.useRealTimers();
});

const inApp = (node: React.ReactNode) =>
  render(<LocalizationProvider value={{ locale: 'en-US', timezone: zone }}>{node}</LocalizationProvider>);

type Row = { id: string; name: string; when: string };

/** Each bucket on screen as `Bucket: title (date face), …`, in render order. */
const buckets = () =>
  Array.from(document.querySelectorAll('section')).map((section) => {
    const items = Array.from(section.querySelectorAll('h3')).map(
      (h3) => `${h3.textContent} (${h3.parentElement?.querySelector('time')?.textContent ?? ''})`,
    );
    return `${section.querySelector('header > span:first-child')?.textContent}: ${items.join(', ')}`;
  });

/** Mount the object timeline over `rows`, bound to `when`. */
function feed(rows: Row[], dateFormat?: string): void {
  const props = {
    schema: {
      type: 'object-timeline',
      objectName: 'task',
      titleField: 'name',
      timeline: { startDateField: 'when', titleField: 'name' },
      ...(dateFormat ? { dateFormat } : {}),
    },
    data: rows,
  } as unknown as React.ComponentProps<typeof ObjectTimeline>;
  inApp(<ObjectTimeline {...props} />);
  screen.getByText(rows[0].name);
}

/** The timeline's own gantt: its header cells and each bar's box and tooltip. */
function plan(schema: Record<string, unknown>) {
  const { container } = inApp(
    <TimelineRenderer schema={{ type: 'timeline', variant: 'gantt', scale: 'day', ...schema } as never} />,
  );
  const bars = Array.from(container.querySelectorAll<HTMLElement>('.absolute.h-8.rounded-md'));
  return {
    axis: Array.from(container.querySelectorAll('.border-e.text-xs.font-medium.text-center')).map((n) => n.textContent),
    left: bars.map((b) => Number.parseFloat(b.style.insetInlineStart)),
    width: bars.map((b) => Number.parseFloat(b.style.width)),
    titles: bars.map((b) => b.getAttribute('title')),
  };
}
const row = (startDate: unknown, endDate: unknown) => ({ label: 'R', items: [{ title: 'B', startDate, endDate }] });

describe.each([
  ['the suite zone', undefined],
  ...(DRIVEN ? [['America/Los_Angeles', 'America/Los_Angeles'], ['Pacific/Auckland', 'Pacific/Auckland']] : []),
] as Array<[string, string | undefined]>)('a timeline on the display zone, in a browser in %s (objectstack#43017)', (_name, browser) => {
  it('rig: the browser zone is the one named', () => {
    enter(EAST, browser);
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(browser ?? 'UTC');
  });

  it('a datetime is bucketed and printed on the day the record page shows', () => {
    enter(EAST, browser);
    feed([
      { id: '1', name: 'Deploy', when: TONIGHT },
      { id: '2', name: 'Review', when: NEXT_NIGHT },
    ]);
    expect(buckets()).toEqual(['Today: Deploy (10/6/2026)', 'Tomorrow: Review (10/7/2026)']);
  });

  it('the ISO face prints that day too', () => {
    enter(EAST, browser);
    feed([{ id: '1', name: 'Deploy', when: TONIGHT }], 'iso');
    expect(buckets()).toEqual(['Today: Deploy (2026-10-06)']);
  });

  it('a zone that arrives after the feed is drawn moves its days', () => {
    enter(undefined, browser);
    feed([{ id: '1', name: 'Deploy', when: TONIGHT }]);
    act(() => setDisplayTimeZone(EAST));
    expect(buckets()).toEqual(['Today: Deploy (10/6/2026)']);
  });

  it('a date-only value keeps its day, and sorts from that day\'s midnight in the display zone', () => {
    enter(EAST, browser);
    feed([
      { id: '1', name: 'Deploy', when: TONIGHT },
      { id: '2', name: 'Ship', when: '2026-10-06' },
      { id: '3', name: 'Late on the 5th', when: '2026-10-05T15:59:00.000Z' },
    ]);
    expect(buckets()).toEqual([
      'Earlier: Late on the 5th (10/5/2026)',
      'Today: Ship (10/6/2026), Deploy (10/6/2026)',
    ]);
  });

  it('the day after the clocks go back is tomorrow, and that day itself today', () => {
    // 12:00 on November 1st in Los Angeles, a 25-hour day.
    enter(WEST, browser, '2026-11-01T20:00:00.000Z');
    feed([
      { id: '1', name: 'Before', when: '2026-11-01T07:30:00.000Z' }, // 00:30 PDT
      { id: '2', name: 'After', when: '2026-11-02T07:30:00.000Z' }, // 23:30 PST
      { id: '3', name: 'Next', when: '2026-11-02T08:30:00.000Z' }, // 00:30 PST on the 2nd
    ]);
    expect(buckets()).toEqual([
      'Today: Before (11/1/2026), After (11/1/2026)',
      'Tomorrow: Next (11/2/2026)',
    ]);
  });

  it('the gantt variant draws an instant at its hour on the display zone\'s days', () => {
    enter(EAST, browser);
    // 06:00 on October 6th to 12:00 on the 7th, over two day columns.
    const drawn = plan({ items: [row('2026-10-05T22:00:00.000Z', '2026-10-07T04:00:00.000Z')] });
    expect(drawn.axis).toEqual(['Oct 6', 'Oct 7']);
    expect(drawn.left[0]).toBeCloseTo((6 / 48) * 100, 6);
    expect(drawn.width[0]).toBeCloseTo((30 / 48) * 100, 6);
    expect(drawn.titles).toEqual(['B\n10/6/2026 - 10/7/2026']);
  });

  it('the gantt variant reads epoch milliseconds and a `Date` as the same instant', () => {
    enter(EAST, browser);
    const start = Date.parse('2026-10-05T22:00:00.000Z');
    const drawn = plan({ items: [row(start, new Date('2026-10-07T04:00:00.000Z'))] });
    expect(drawn.axis).toEqual(['Oct 6', 'Oct 7']);
    expect(drawn.left[0]).toBeCloseTo((6 / 48) * 100, 6);
  });

  it('a date-only bar still fills its own days', () => {
    enter(EAST, browser);
    const drawn = plan({ items: [row('2026-10-06', '2026-10-06'), row('2026-10-07', '2026-10-07')] });
    expect(drawn.axis).toEqual(['Oct 6', 'Oct 7']);
    expect(drawn.left).toEqual([0, 50]);
    expect(drawn.width).toEqual([50, 50]);
  });

  it('an empty plan shows the display zone\'s today', () => {
    enter(EAST, browser);
    expect(plan({ items: [] }).axis).toEqual(['Oct 6']);
  });
});

describe('a timeline with no display zone declared is on the viewer\'s clock, as before (objectstack#43017)', () => {
  it('buckets and prints the viewer\'s day', () => {
    // The driven zones before this leave their own behind.
    enter(undefined, DRIVEN ? 'UTC' : undefined);
    feed([{ id: '1', name: 'Deploy', when: TONIGHT }]);
    expect(buckets()).toEqual(['Today: Deploy (10/5/2026)']);
  });
});
