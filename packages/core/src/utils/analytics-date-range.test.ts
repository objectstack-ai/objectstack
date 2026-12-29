// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #16322 — the ONE lowering of `timeDimensions[].dateRange`'s closed preset
 * vocabulary, and the ONE refusal for a string outside it.
 *
 * ## What this file is guarding against, stated as the measurement
 *
 * Before this module existed, `driver-memory` was the only face that resolved
 * a `dateRange` string at all, and it understood exactly one preset. Driving
 * its BUILT dist over five probe rows (2020, 2026-08-31, 2026-09-05, now,
 * 2099) on `b834b48e7a`: `today` selected 1/5 and **the other twelve declared
 * presets selected 5/5 — 2020 and 2099 included** — because each fell to a
 * `[range, range]` fallback whose two bounds were the preset's own NAME. The
 * two SQL strategies lowered the same names to the point window
 * `col >= 'last_30_days' AND col <= 'last_30_days'` (measured on the dataset
 * door in the same run). So a VALID preset was accepted by the schema and then
 * answered with all of history on one backend and a nonsense comparison on the
 * other.
 *
 * ⇒ every assertion below is about a property that measurement violated:
 * every declared name resolves, the windows are distinct and tile, they move
 * with the reference timezone, and a name outside the vocabulary is a REFUSAL
 * rather than a window.
 *
 * ## ⛔ The list is never restated here either
 *
 * The cases iterate `DATE_RANGE_PRESETS` itself, so a name added to that module
 * without a window here fails at this file rather than at a dashboard.
 */

import { describe, it, expect } from 'vitest';
import {
  DATE_RANGE_PRESETS,
  DATE_RANGE_PRESET_MACRO_WINDOWS,
  analyticsDateRangeRefusalMessage,
  type DateRangePreset,
} from '@objectstack/spec/data';
import { resolveFilterToken } from './filter-tokens.js';
import { zonedDateStartToUtcMs, nextUtcCalendarDay } from './datetime.js';
import {
  resolveAnalyticsDateRangePreset,
  resolveAnalyticsDateRangeString,
  analyticsDateRangeUnrecognizedError,
  assertDateRangeOrder,
  dateRangeWindowBounds,
} from './analytics-date-range.js';

/** A frozen reference instant, deliberately mid-week, mid-month, mid-quarter. */
const NOW = new Date('2026-09-09T12:34:56.789Z');

/** The rolling family — closed on today, like every calendar preset. */
const ROLLING: readonly DateRangePreset[] = ['last_7_days', 'last_30_days', 'last_90_days'];

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * Reference instants the END pin sweeps, chosen so a wrong shift cannot hide in
 * a tidy month: two DST transition days (a 23- and a 25-hour calendar day in
 * the zones below), both year boundaries, a quarter/month boundary, and a
 * February.
 */
const SWEEP_INSTANTS = [
    '2026-09-09T12:34:56.789Z',
    '2026-01-01T00:30:00.000Z',
    '2026-02-28T10:00:00.000Z',
    '2026-03-08T08:00:00.000Z',   // America/New_York starts DST — a 23-hour day
    '2026-03-31T23:00:00.000Z',   // Pacific/Chatham's DST-end week, and a quarter edge
    '2026-04-05T02:00:00.000Z',   // Pacific/Chatham ends DST — a 25-hour day
    '2026-11-01T05:30:00.000Z',   // America/New_York ends DST — a 25-hour day
    '2026-12-31T23:59:00.000Z',
].map((iso) => new Date(iso));

const SWEEP_ZONES: ReadonlyArray<string | undefined> = [
    undefined,
    'Asia/Shanghai',
    'America/New_York',
    'Pacific/Chatham',
];

describe('#16322 — every declared preset resolves to a real window', () => {
    it('resolves every declared preset, and none of them is the name of the preset', () => {
        for (const preset of DATE_RANGE_PRESETS) {
            const w = resolveAnalyticsDateRangePreset(preset, { now: NOW });
            expect(w.start, preset).toMatch(ISO_INSTANT);
            expect(w.end, preset).toMatch(ISO_INSTANT);
            // The defect this replaces, stated directly: the fallback returned
            // the preset's own name as BOTH bounds.
            expect(w.start, preset).not.toBe(preset);
            expect(w.end, preset).not.toBe(preset);
            expect(Date.parse(w.start), preset).toBeLessThan(Date.parse(w.end));
        }
    });

    it('⛔ never emits a bare `YYYY-MM-DD` — the road that would re-cut the window at UTC midnight', () => {
        // Measured on #16042/#16179: `boundary()` renders a zone's midnight
        // INSTANT, and a bare day handed downstream is widened by
        // `nextUtcCalendarDay` and cut at `T00:00:00Z`, i.e. UTC midnight —
        // eight hours late for `Asia/Shanghai`, silently.
        for (const preset of DATE_RANGE_PRESETS) {
            for (const tz of [undefined, 'Asia/Shanghai', 'America/New_York']) {
                const w = resolveAnalyticsDateRangePreset(preset, { now: NOW, timezone: tz });
                expect(w.start, `${preset} @ ${tz}`).toMatch(ISO_INSTANT);
                expect(w.end, `${preset} @ ${tz}`).toMatch(ISO_INSTANT);
            }
        }
    });

    it('the declared windows are DISTINCT — the fallback made twelve of thirteen identical', () => {
        const seen = new Set(
            DATE_RANGE_PRESETS.map((p) => {
                const w = resolveAnalyticsDateRangePreset(p, { now: NOW });
                return `${w.start}..${w.end}`;
            }),
        );
        expect(seen.size).toBe(DATE_RANGE_PRESETS.length);
    });
});

describe('#16322 — the START of every window is the token the spec already prescribes', () => {
    // The single-sourcing that matters: `DATE_RANGE_PRESET_MACRO_WINDOWS` is
    // what the REFUSAL message tells an author to write instead of a preset
    // name, so a resolver that opened its window somewhere else would hand out
    // a prescription that does not reproduce the answer.
    it.each([...DATE_RANGE_PRESETS])('%s opens where the prescription says', (preset) => {
        for (const tz of [undefined, 'Asia/Shanghai']) {
            const prescribedStartToken = DATE_RANGE_PRESET_MACRO_WINDOWS[preset][0]
                .replace(/^\{|\}$/g, '');
            const day = String(resolveFilterToken(prescribedStartToken, { now: NOW, timezone: tz }));
            const expected = new Date(zonedDateStartToUtcMs(day, tz)).toISOString();
            expect(resolveAnalyticsDateRangePreset(preset, { now: NOW, timezone: tz }).start)
                .toBe(expected);
        }
    });
});

describe('#16322 — the upper bound is half-open for every preset, the rolling ones included', () => {
    it('every declared preset is endExclusive', () => {
        for (const preset of DATE_RANGE_PRESETS) {
            const w = resolveAnalyticsDateRangePreset(preset, { now: NOW });
            expect(w.endExclusive, preset).toBe(true);
        }
    });

    it("a rolling window stops where `today` stops — before tomorrow begins, never at the reference instant", () => {
        // The spec closes the rolling windows on `{today}`, the same last day
        // `today` names, so the two must share one end instant in every zone.
        for (const tz of SWEEP_ZONES) {
            const today = resolveAnalyticsDateRangePreset('today', { now: NOW, timezone: tz });
            for (const preset of ROLLING) {
                const w = resolveAnalyticsDateRangePreset(preset, { now: NOW, timezone: tz });
                expect(w.end, `${preset} @ ${tz ?? 'UTC'}`).toBe(today.end);
                expect(w.end, `${preset} @ ${tz ?? 'UTC'}`).not.toBe(NOW.toISOString());
            }
        }
        expect(resolveAnalyticsDateRangePreset('last_30_days', { now: NOW })).toEqual({
            start: '2026-08-10T00:00:00.000Z',
            end: '2026-09-10T00:00:00.000Z',
            endExclusive: true,
        });
    });

    it('a rolling window counts a row five days ago and NOT a row five days ahead', () => {
        // The measurement that found the open arm, at this face: one row dated
        // today−5 and one dated today+5. Counted the way each face compares a
        // preset window — `>= start` and `< end` for an exclusive end.
        const rows = ['2026-09-04T00:00:00.000Z', '2026-09-14T00:00:00.000Z']; // NOW's day − 5, + 5
        for (const preset of ROLLING) {
            const w = resolveAnalyticsDateRangePreset(preset, { now: NOW });
            const counted = rows.filter((r) => Date.parse(r) >= Date.parse(w.start) && Date.parse(r) < Date.parse(w.end));
            expect(counted, preset).toEqual(['2026-09-04T00:00:00.000Z']);
        }
    });

    it("a rolling window keeps the rest of today — a row later today than the reference instant is inside", () => {
        // The extent the spec's `{today}` end means: the whole of today. An end
        // at the reference instant dropped this row.
        const laterToday = '2026-09-09T20:00:00.000Z';
        expect(Date.parse(laterToday)).toBeGreaterThan(NOW.getTime());
        for (const preset of ROLLING) {
            const w = resolveAnalyticsDateRangePreset(preset, { now: NOW });
            expect(Date.parse(laterToday), preset).toBeLessThan(Date.parse(w.end));
        }
    });

    it('adjacent calendar windows TILE — no instant belongs to both, none falls between', () => {
        // The #16179 defect as a property: an inclusive upper bound made two
        // adjacent day windows overlap at midnight and counted a row stamped
        // there TWICE. Tiling is the shape that cannot do that.
        const pairs: Array<[DateRangePreset, DateRangePreset]> = [
            ['yesterday', 'today'],
            ['last_week', 'this_week'],
            ['last_month', 'this_month'],
            ['last_quarter', 'this_quarter'],
            ['last_year', 'this_year'],
            // [#30076] The forward calendar presets continue the tiling.
            ['this_month', 'next_month'],
            ['this_quarter', 'next_quarter'],
        ];
        for (const [earlier, later] of pairs) {
            const a = resolveAnalyticsDateRangePreset(earlier, { now: NOW });
            const b = resolveAnalyticsDateRangePreset(later, { now: NOW });
            expect(a.end, `${earlier} → ${later}`).toBe(b.start);
            expect(a.endExclusive, earlier).toBe(true);
        }
    });

    it("`today`'s window is the one #16179 pinned — it stops before tomorrow begins", () => {
        const w = resolveAnalyticsDateRangePreset('today', { now: NOW });
        expect(w).toEqual({
            start: '2026-09-09T00:00:00.000Z',
            end: '2026-09-10T00:00:00.000Z',
            endExclusive: true,
        });
    });
});

describe('#30076 — the forward presets: next_month, next_quarter, next_30_days', () => {
    // `next_month` and `next_quarter` stop before the month / quarter AFTER
    // next, which no token names: the end is `next_*_start` re-anchored on the
    // day `next_*_start` names. Each row below is a concrete window, so the
    // re-anchoring is measured against hand-stated instants, not against the
    // code that computes it. The sweep in the #17341 block holds all three to
    // the spec's inclusive last day as well, across every SWEEP zone and
    // instant.
    const at = (iso: string) => new Date(iso);
    const ROWS: ReadonlyArray<{
        preset: DateRangePreset; now: string; tz?: string; start: string; end: string; why: string;
    }> = [
        { preset: 'next_month', now: '2026-09-09T12:34:56.789Z', start: '2026-10-01T00:00:00.000Z', end: '2026-11-01T00:00:00.000Z', why: 'UTC, mid-month' },
        { preset: 'next_quarter', now: '2026-09-09T12:34:56.789Z', start: '2026-10-01T00:00:00.000Z', end: '2027-01-01T00:00:00.000Z', why: 'UTC, crosses the year' },
        { preset: 'next_30_days', now: '2026-09-09T12:34:56.789Z', start: '2026-09-09T00:00:00.000Z', end: '2026-10-10T00:00:00.000Z', why: 'UTC, today plus 30 days' },
        // Timezone: 20:00Z on Jan 31 is already Feb 1 in Shanghai, so "next
        // month" is MARCH there and February in UTC.
        { preset: 'next_month', now: '2026-01-31T20:00:00.000Z', tz: 'Asia/Shanghai', start: '2026-02-28T16:00:00.000Z', end: '2026-03-31T16:00:00.000Z', why: 'Shanghai day is already February' },
        { preset: 'next_month', now: '2026-01-31T20:00:00.000Z', start: '2026-02-01T00:00:00.000Z', end: '2026-03-01T00:00:00.000Z', why: 'UTC control, from Jan 31' },
        // DST: November opens in EDT and December in EST, an hour apart.
        { preset: 'next_month', now: '2026-10-15T12:00:00.000Z', tz: 'America/New_York', start: '2026-11-01T04:00:00.000Z', end: '2026-12-01T05:00:00.000Z', why: 'New York DST ends Nov 1' },
        { preset: 'next_quarter', now: '2026-12-10T12:00:00.000Z', tz: 'America/New_York', start: '2027-01-01T05:00:00.000Z', end: '2027-04-01T04:00:00.000Z', why: 'New York, EST start, EDT end' },
        { preset: 'next_30_days', now: '2026-10-20T12:00:00.000Z', tz: 'America/New_York', start: '2026-10-20T04:00:00.000Z', end: '2026-11-20T05:00:00.000Z', why: 'New York, window crosses DST end' },
        // A non-whole-hour zone on both sides of its DST end (Apr 5 2026).
        { preset: 'next_month', now: '2026-03-15T00:00:00.000Z', tz: 'Pacific/Chatham', start: '2026-03-31T10:15:00.000Z', end: '2026-04-30T11:15:00.000Z', why: 'Chatham +13:45 then +12:45' },
        // A zone that springs forward AT 00:00 on the period's first day:
        // 2023-10-01 has no midnight in Asuncion, so it starts at its first
        // instant, 01:00 -03 (04:00Z). [#43000] These rows used to pin 03:00Z,
        // which reads 23:00 on Sep 30 and counted that day's last hour.
        { preset: 'next_month', now: '2023-09-15T12:00:00.000Z', tz: 'America/Asuncion', start: '2023-10-01T04:00:00.000Z', end: '2023-11-01T03:00:00.000Z', why: 'Asuncion springs forward at 00:00 on Oct 1' },
        { preset: 'next_quarter', now: '2023-08-15T12:00:00.000Z', tz: 'America/Asuncion', start: '2023-10-01T04:00:00.000Z', end: '2024-01-01T03:00:00.000Z', why: 'Asuncion, quarter opens on the gap day' },
    ];

    it.each(ROWS)('$preset @ $now ($why)', ({ preset, now, tz, start, end }) => {
        expect(resolveAnalyticsDateRangePreset(preset, { now: at(now), timezone: tz }))
            .toEqual({ start, end, endExclusive: true });
    });

    it("next_month's and next_quarter's ends are where the month / quarter after next opens", () => {
        // The re-anchoring, stated as the property it stands for: the end of
        // `next_X` is the start of `next_X` as seen from inside next X.
        for (const now of SWEEP_INSTANTS) {
            for (const tz of SWEEP_ZONES) {
                for (const preset of ['next_month', 'next_quarter'] as const) {
                    const w = resolveAnalyticsDateRangePreset(preset, { now, timezone: tz });
                    const inside = new Date(w.start);
                    expect(resolveAnalyticsDateRangePreset(preset, { now: inside, timezone: tz }).start,
                        `${preset} @ ${tz ?? 'UTC'} @ ${now.toISOString()}`).toBe(w.end);
                }
            }
        }
    });

    it('next_30_days counts a row five days ahead, and neither a row five days ago nor one 31 days ahead', () => {
        const rows = ['2026-09-04T00:00:00.000Z', '2026-09-14T00:00:00.000Z', '2026-10-10T00:00:00.000Z'];
        const w = resolveAnalyticsDateRangePreset('next_30_days', { now: NOW });
        const counted = rows.filter((r) => Date.parse(r) >= Date.parse(w.start) && Date.parse(r) < Date.parse(w.end));
        expect(counted).toEqual(['2026-09-14T00:00:00.000Z']);
    });
});

describe('#16322 — the window is anchored on the SUPPLIED timezone, both halves', () => {
    // The two halves fail independently and each failure is silent (#16042):
    // WHICH calendar day the window is on, and WHERE that day begins.
    it("`today` in Asia/Shanghai is the Shanghai day, opening at Shanghai's midnight", () => {
        // Instant taken from `memory-analytics-date-range-timezone.test.ts`'s
        // measured cell: 20:00Z is already the NEXT calendar day in Shanghai.
        const at = new Date('2026-09-06T20:00:00Z');
        expect(resolveAnalyticsDateRangePreset('today', { now: at, timezone: 'Asia/Shanghai' }))
            .toEqual({
                start: '2026-09-06T16:00:00.000Z',
                end: '2026-09-07T16:00:00.000Z',
                endExclusive: true,
            });
        expect(resolveAnalyticsDateRangePreset('today', { now: at })).toEqual({
            start: '2026-09-06T00:00:00.000Z',
            end: '2026-09-07T00:00:00.000Z',
            endExclusive: true,
        });
    });

    it("`last_7_days` opens seven days before the ZONE's day, at that zone's midnight", () => {
        // The reinstated #16042 reading, in preset spelling: the retired pin
        // measured Asia/Shanghai opening at 2026-08-30T16:00:00.000Z against
        // UTC's 2026-08-30T00:00:00.000Z.
        const at = new Date('2026-09-06T20:00:00Z');
        expect(resolveAnalyticsDateRangePreset('last_7_days', { now: at, timezone: 'Asia/Shanghai' }).start)
            .toBe('2026-08-30T16:00:00.000Z');
        expect(resolveAnalyticsDateRangePreset('last_7_days', { now: at }).start)
            .toBe('2026-08-30T00:00:00.000Z');
    });

    it('an unknown zone degrades to UTC rather than throwing', () => {
        expect(resolveAnalyticsDateRangePreset('today', { now: NOW, timezone: 'Mars/Olympus' }))
            .toEqual(resolveAnalyticsDateRangePreset('today', { now: NOW }));
    });

    it("a zone whose offset is not a whole hour still opens at that zone's midnight", () => {
        // Pacific/Chatham is +12:45 — a whole-hour assumption in the lowering
        // would land 15 minutes off and nothing else would notice.
        const w = resolveAnalyticsDateRangePreset('today', {
            now: new Date('2026-06-15T12:00:00Z'),
            timezone: 'Pacific/Chatham',
        });
        expect(w.start).toBe('2026-06-15T11:15:00.000Z');
    });
});

describe('#16322 — a string outside the vocabulary is REFUSED, not widened', () => {
    const OUTSIDE = [
        'not a range at all',
        'Last 7 Days',    // case — the vocabulary is case-sensitive
        'last 7 days',    // the relative dialect #16041 closed
        'last_60_days',   // a plausible near-miss that was never declared
        '',
        '2026-09-09',     // a single ISO day is an explicit window's JOB, not a preset
    ];

    it.each(OUTSIDE)('refuses %j with the ADR-0112 envelope', (bad) => {
        let thrown: (Error & { code?: string; status?: number }) | null = null;
        try {
            resolveAnalyticsDateRangeString(bad);
        } catch (e) {
            thrown = e as Error & { code?: string; status?: number };
        }
        expect(thrown, 'an unresolvable window must be a refusal, never a window').not.toBeNull();
        expect(thrown!.code).toBe('ANALYTICS_DATE_RANGE_UNRECOGNIZED');
        expect(thrown!.status).toBe(400);
    });

    it('speaks the SPEC\'s wording for its OWN origin — one condition, one sentence (#5240)', () => {
        // ⛔ Not a second convention: the schema door answers this same text,
        // so an author correcting the value reads the same prescription
        // wherever the refusal reached them. [#17598 ②] What differs between
        // the two doors is the one clause neither the input nor the wording
        // can supply — WHERE it was refused — so the origin is asked for by
        // name here. Passing `'schema'` instead would reproduce the defect this
        // pins against: a refusal raised past the schema claiming it was the
        // schema's.
        for (const bad of OUTSIDE) {
            expect(analyticsDateRangeUnrecognizedError(bad).message)
                .toBe(analyticsDateRangeRefusalMessage(bad, 'runtime'));
            expect(analyticsDateRangeUnrecognizedError(bad).message)
                .not.toBe(analyticsDateRangeRefusalMessage(bad, 'schema'));
        }
    });

    it('every DECLARED name is accepted by the same door that refuses those', () => {
        // The control. Without it a refusal that rejected EVERYTHING would pass
        // every assertion above.
        for (const preset of DATE_RANGE_PRESETS) {
            expect(() => resolveAnalyticsDateRangeString(preset, { now: NOW })).not.toThrow();
        }
        expect(resolveAnalyticsDateRangeString('today', { now: NOW }))
            .toEqual(resolveAnalyticsDateRangePreset('today', { now: NOW }));
    });
});

describe('#17341 — the END of every window is one CALENDAR day after the prescription', () => {
    // The docblock above `PRESET_WINDOW_TOKENS` records WHY this table states
    // its own ends instead of reading `DATE_RANGE_PRESET_MACRO_WINDOWS`: that
    // table is written for `$between`, whose bare-day upper bound covers the
    // whole day, so its end names the day BEFORE the one this table stops at.
    //
    // ⛔ That sentence once carried a hand-typed count ("the eight period
    // presets") and went false the moment the spec corrected `today` and
    // `yesterday` to close on their own last day — a count is a census and a
    // census goes stale silently. Nothing here counts: the cases iterate the
    // prescription itself, so a fourteenth preset reds this file instead of
    // rotting that sentence.

    it('the spec closes every window, and every window here is endExclusive', () => {
        // The spec retired its open arm: the rolling windows close on
        // `{today}`. So no preset here may fall back to an inclusive end at the
        // reference instant — every one names a day it stops before.
        for (const preset of DATE_RANGE_PRESETS) {
            const prescribedEnd: unknown = DATE_RANGE_PRESET_MACRO_WINDOWS[preset][1];
            expect(typeof prescribedEnd, preset).toBe('string');
            expect(resolveAnalyticsDateRangePreset(preset, { now: NOW }).endExclusive, preset).toBe(true);
        }
        // The control: the sweep below must reach the rolling family, the
        // windows this card closed.
        for (const preset of ROLLING) expect(DATE_RANGE_PRESETS, preset).toContain(preset);
    });

    it.each([...DATE_RANGE_PRESETS])(
        "%s stops before the day AFTER the prescription's inclusive last day",
        (preset) => {
            const prescribedEnd = DATE_RANGE_PRESET_MACRO_WINDOWS[preset][1].replace(/^\{|\}$/g, '');
            for (const now of SWEEP_INSTANTS) {
                for (const tz of SWEEP_ZONES) {
                    const where = `${preset} @ ${tz ?? 'UTC'} @ ${now.toISOString()}`;
                    const lastDay = String(resolveFilterToken(prescribedEnd, { now, timezone: tz }));
                    const stopsBefore = nextUtcCalendarDay(lastDay);
                    // A day: never `null`, and never `UNBOUNDED_ABOVE` — the
                    // sweep's instants sit nowhere near 9999-12-31 (#20600).
                    expect(typeof stopsBefore, where).toBe('string');
                    const expected = new Date(zonedDateStartToUtcMs(stopsBefore as string, tz)).toISOString();
                    expect(resolveAnalyticsDateRangePreset(preset, { now, timezone: tz }).end, where)
                        .toBe(expected);
                }
            }
        },
    );

    it('a CALENDAR day, not 86_400_000 ms — the DST cell that tells the two apart', () => {
        // Pacific/Chatham leaves DST on the first Sunday of April, so
        // 2026-04-05 is 25 hours long there — and it is exactly the day
        // `this_week`'s prescription names as its last. A "+ one day" written
        // in milliseconds lands an hour inside the window, silently, and every
        // other assertion in this file still passes.
        const now = new Date('2026-04-05T02:00:00.000Z');
        const tz = 'Pacific/Chatham';
        const lastDay = String(resolveFilterToken('week_end', { now, timezone: tz }));
        const lastDayStart = zonedDateStartToUtcMs(lastDay, tz);
        const end = Date.parse(resolveAnalyticsDateRangePreset('this_week', { now, timezone: tz }).end);
        expect(end - lastDayStart).toBe(25 * 60 * 60 * 1000);
        expect(end - lastDayStart).not.toBe(24 * 60 * 60 * 1000);
    });
});

describe('dateRangeWindowBounds — ADR-0053\'s one window rule (#27172, #27272)', () => {
    const now = new Date('2026-09-09T12:00:00Z');

    for (const timezone of ['America/Los_Angeles', 'UTC', 'Asia/Shanghai']) {
        it(`${timezone}: this_quarter on a date column is Jul 1 through Sep 30`, () => {
            const window = resolveAnalyticsDateRangePreset('this_quarter', { now, timezone });
            expect(dateRangeWindowBounds(window, timezone, true)).toEqual({ $gte: '2026-07-01', $lte: '2026-09-30' });
        });
    }

    it('a preset on any other column keeps its instants and stops before its end', () => {
        const window = resolveAnalyticsDateRangePreset('this_quarter', { now, timezone: 'America/Los_Angeles' });
        expect(dateRangeWindowBounds(window, 'America/Los_Angeles', false)).toEqual({
            $gte: '2026-07-01T07:00:00.000Z',
            $lt: '2026-10-01T07:00:00.000Z',
        });
    });

    it('a caller\'s explicit window is handed back bound for bound, inclusive', () => {
        const window = { start: '2026-07-01', end: '2026-09-30', endExclusive: false };
        expect(dateRangeWindowBounds(window, 'America/Los_Angeles', true)).toEqual({ $gte: '2026-07-01', $lte: '2026-09-30' });
    });
});

describe('assertDateRangeOrder: a first bound after the last is refused (#47076)', () => {
    const refusal = (start: string, end: string): (Error & { code?: string; status?: number }) | undefined => {
        try {
            assertDateRangeOrder(start, end);
            return undefined;
        } catch (e) {
            return e as Error & { code?: string; status?: number };
        }
    };

    it('answers 400 and names both days as they were asked', () => {
        const err = refusal('2026-12-31', '2026-12-01');
        expect(err?.code).toBe('ANALYTICS_DATE_RANGE_UNRECOGNIZED');
        expect(err?.status).toBe(400);
        expect(err?.message).toBe(
            'The date range is the wrong way round: it starts on 2026-12-31 and ends on 2026-12-01. '
            + 'Put the earlier date first. For a single day, use that day as both the start and the end.',
        );
    });

    const REFUSED: Array<[string, string, string]> = [
        ['two instants', '2026-12-31T00:00:00Z', '2026-12-01T00:00:00Z'],
        ['one millisecond', '2026-12-01T00:00:00.001Z', '2026-12-01T00:00:00.000Z'],
        ['offsets whose texts sort the other way', '2026-12-01T00:00:00-05:00', '2026-12-01T04:00:00Z'],
        ['a day after an instant', '2026-12-31', '2026-12-01T00:00:00Z'],
        ['an instant after a day', '2026-12-31T00:00:00Z', '2026-12-01'],
        // Midnight of 31 December comes first at UTC+14: 10:00Z of the 30th.
        ['a day that has begun in no zone', '2026-12-31', '2026-12-30T09:59:59Z'],
        ['a day that is over in every zone', '2026-12-31T12:00:00Z', '2026-12-30'],
    ];
    for (const [name, start, end] of REFUSED) {
        it(`refuses ${name}: ${start} to ${end}`, () => {
            expect(refusal(start, end)?.status).toBe(400);
        });
    }

    const ANSWERED: Array<[string, string, string]> = [
        ['a single day', '2026-12-01', '2026-12-01'],
        ['a single instant, written with two offsets', '2026-12-01T00:00:00-05:00', '2026-12-01T05:00:00Z'],
        ['offsets whose texts sort the wrong way', '2026-12-02T00:00:00+14:00', '2026-12-01T11:00:00Z'],
        ['an instant inside the last day', '2026-12-31T18:00:00Z', '2026-12-31'],
        ['an instant that some zone still reads as the last day', '2026-12-31T11:59:59Z', '2026-12-30'],
        ['a first day that has begun in some zone', '2026-12-31', '2026-12-30T10:00:00Z'],
        ['no upper end', '2026-12-31', '9999-12-31'],
        ['a macro token that is not read yet', '{today}', '2020-01-01'],
        ['a text that is no date', '2026-12-31', 'garbage'],
        ['a day that does not exist', '2026-12-31', '2026-02-30'],
    ];
    for (const [name, start, end] of ANSWERED) {
        it(`lets ${name} pass: ${start} to ${end}`, () => {
            expect(refusal(start, end)).toBeUndefined();
        });
    }
});
