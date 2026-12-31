// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#25235] The due times a silence swallowed — the instants the schedule owed a
// fire strictly after the previous kernel's last-alive instant and up to now.

import { Cron } from 'croner';
import { describe, it, expect, vi } from 'vitest';
import { dueTimesInSilence, DROPPED_DUE_TIME_COUNT_CEILING } from './missed-due-times.js';
import { computeTickWindow } from './schedule-trigger.js';

const previousRuns = Cron.prototype.previousRuns;
const iso = (dates: readonly Date[]) => dates.map((d) => d.toISOString());

/** The run history's default per-flow cap — what the engine answers for `limit`. */
const LIMIT = 100;

describe('dueTimesInSilence', () => {
    it('cron: the occurrences inside the silence, chronological, and none outside it', () => {
        const got = dueTimesInSilence(
            { type: 'cron', expression: '0 * * * *' },
            new Date('2026-10-22T08:00:05Z'), // the 08:00 fire settled, then the kernel stopped
            new Date('2026-10-22T10:30:00Z'),
            LIMIT,
        );
        expect(iso(got.dueTimes)).toEqual(['2026-10-22T09:00:00.000Z', '2026-10-22T10:00:00.000Z']);
        expect(got.dropped).toBeNull();
    });

    it('cron: a silence that ends exactly on a due time includes it; one that starts on it does not', () => {
        const got = dueTimesInSilence(
            { type: 'cron', expression: '0 9 * * *' },
            new Date('2026-10-21T09:00:00Z'),
            new Date('2026-10-22T09:00:00Z'),
            LIMIT,
        );
        expect(iso(got.dueTimes)).toEqual(['2026-10-22T09:00:00.000Z']);
    });

    it('cron: honours the schedule timezone', () => {
        const got = dueTimesInSilence(
            { type: 'cron', expression: '0 9 * * *', timezone: 'Asia/Shanghai' },
            new Date('2026-10-21T02:00:00Z'),
            new Date('2026-10-22T02:00:00Z'),
            LIMIT,
        );
        expect(iso(got.dueTimes)).toEqual(['2026-10-22T01:00:00.000Z']);
    });

    it('a silence with no due time inside it answers none (the kernel ticked through)', () => {
        const got = dueTimesInSilence(
            { type: 'cron', expression: '0 9 * * *' },
            new Date('2026-10-22T09:00:03Z'),
            new Date('2026-10-22T18:00:00Z'),
            LIMIT,
        );
        expect(got.dueTimes).toEqual([]);
        expect(got.dropped).toBeNull();
    });

    it('[#47412] interval: every interval counted from the last fire, not the clock marks', () => {
        const schedule = { type: 'interval', intervalMs: 60_000 } as const;
        const after = new Date('2026-10-22T10:00:30Z');
        expect(iso(dueTimesInSilence(schedule, after, new Date('2026-10-22T10:03:10Z'), LIMIT).dueTimes)).toEqual([
            '2026-10-22T10:01:30.000Z',
            '2026-10-22T10:02:30.000Z',
        ]);
        // 10:01:00 passed, and nothing was due before 10:01:30, which is itself included.
        expect(dueTimesInSilence(schedule, after, new Date('2026-10-22T10:01:29.999Z'), LIMIT)).toEqual({ dueTimes: [], dropped: null });
        expect(iso(dueTimesInSilence(schedule, after, new Date('2026-10-22T10:01:30Z'), LIMIT).dueTimes)).toEqual(['2026-10-22T10:01:30.000Z']);
    });

    it('[#47454] interval: counted from the start it is given, only those inside the silence', () => {
        const schedule = { type: 'interval', intervalMs: 60_000 } as const;
        const start = new Date('2026-10-22T09:00:20Z');
        const got = dueTimesInSilence(schedule, new Date('2026-10-22T10:00:30Z'), new Date('2026-10-22T10:05:19Z'), 2, start);
        expect(iso(got.dueTimes)).toEqual(['2026-10-22T10:03:20.000Z', '2026-10-22T10:04:20.000Z']);
        expect(got.dropped).toEqual({ count: 2, earliest: new Date('2026-10-22T10:01:20.000Z'), atLeast: false });
        // The start itself is no due time, also where the silence begins before it.
        expect(iso(dueTimesInSilence(schedule, new Date('2026-10-22T08:59:00Z'), new Date('2026-10-22T09:01:20Z'), LIMIT, start).dueTimes))
            .toEqual(['2026-10-22T09:01:20.000Z']);
    });

    it('once: the instant when it fell inside, nothing when it did not', () => {
        const at = '2026-10-22T12:00:00.000Z';
        expect(iso(dueTimesInSilence({ type: 'once', at }, new Date('2026-10-22T11:00:00Z'), new Date('2026-10-22T13:00:00Z'), LIMIT).dueTimes))
            .toEqual([at]);
        expect(dueTimesInSilence({ type: 'once', at }, new Date('2026-10-22T12:30:00Z'), new Date('2026-10-22T13:00:00Z'), LIMIT).dueTimes)
            .toEqual([]);
        expect(dueTimesInSilence({ type: 'once', at }, new Date('2026-10-22T10:00:00Z'), new Date('2026-10-22T11:00:00Z'), LIMIT).dueTimes)
            .toEqual([]);
    });

    it('records the newest `limit`, and counts what it dropped — exactly, with the earliest — cron and interval alike', () => {
        // 06:00 back to 00:01 is 360 minute marks; 20 kept, 340 dropped, the earliest 00:01.
        const cron = dueTimesInSilence(
            { type: 'cron', expression: '* * * * *' },
            new Date('2026-10-22T00:00:30Z'),
            new Date('2026-10-22T06:00:00Z'),
            20,
        );
        expect(cron.dueTimes).toHaveLength(20);
        expect(cron.dueTimes[0].toISOString()).toBe('2026-10-22T05:41:00.000Z');
        expect(cron.dueTimes[19].toISOString()).toBe('2026-10-22T06:00:00.000Z');
        expect(cron.dropped).toEqual({ count: 340, earliest: new Date('2026-10-22T00:01:00.000Z'), atLeast: false });

        const interval = dueTimesInSilence(
            { type: 'interval', intervalMs: 60_000 },
            new Date('2026-10-22T00:00:00Z'),
            new Date('2026-10-22T06:00:00Z'),
            20,
        );
        expect(iso(interval.dueTimes)).toEqual(iso(cron.dueTimes));
        expect(interval.dropped).toEqual(cron.dropped);

        // Exactly `limit` inside: nothing dropped.
        for (const schedule of [{ type: 'cron', expression: '* * * * *' }, { type: 'interval', intervalMs: 60_000 }] as const) {
            const exact = dueTimesInSilence(schedule, new Date('2026-10-22T05:40:00Z'), new Date('2026-10-22T06:00:00Z'), 20);
            expect(exact.dueTimes).toHaveLength(20);
            expect(exact.dropped).toBeNull();
        }
    });

    it('a cron count past the walk ceiling says "at least", never walks on', () => {
        // Every second for an hour is 3 600 marks — past the ceiling.
        const got = dueTimesInSilence(
            { type: 'cron', expression: '* * * * * *' },
            new Date('2026-10-22T00:00:00Z'),
            new Date('2026-10-22T01:00:00Z'),
            5,
        );
        expect(got.dueTimes).toHaveLength(5);
        expect(got.dropped).toEqual({ count: DROPPED_DUE_TIME_COUNT_CEILING, earliest: new Date('2026-10-22T00:00:01.000Z'), atLeast: true });
    });

    it('every due time it answers has a tick window of its own — the dispatch-ledger key', () => {
        for (const schedule of [
            { type: 'cron', expression: '*/15 * * * *', timezone: 'Europe/Berlin' },
            { type: 'interval', intervalMs: 300_000 },
        ] as const) {
            const { dueTimes } = dueTimesInSilence(schedule, new Date('2026-10-22T07:01:00Z'), new Date('2026-10-22T09:00:00Z'), LIMIT);
            expect(dueTimes.length).toBeGreaterThan(0);
            const windows = dueTimes.map((due) => computeTickWindow(schedule, due)!.startedAt);
            expect(new Set(windows).size).toBe(dueTimes.length);
            // A cron fires at its window's start; an interval anywhere inside its window.
            if (schedule.type === 'cron') expect(windows).toEqual(iso(dueTimes));
        }
    });

    it('[#46223] a short silence costs a short walk, at a daylight-saving change too', () => {
        const asks: number[] = [];
        const walk = vi.spyOn(Cron.prototype, 'previousRuns').mockImplementation(function (this: Cron, n: number, reference?: Date | string) {
            asks.push(n);
            return previousRuns.call(this, n, reference);
        });
        try {
            const silent = dueTimesInSilence(
                { type: 'cron', expression: '0 9 * * 1', timezone: 'UTC' },
                new Date('2026-10-22T07:00:00Z'), new Date('2026-10-22T09:00:00Z'), 100,
            );
            expect(silent).toEqual({ dueTimes: [], dropped: null });
            expect(asks).toEqual([2]);

            // 02:30 does not exist on 2026-03-08 in New York; that day's fire is answered once.
            const { dueTimes } = dueTimesInSilence(
                { type: 'cron', expression: '30 2 * * *', timezone: 'America/New_York' },
                new Date('2026-02-20T00:00:00Z'), new Date('2026-03-10T12:00:00Z'), 100,
            );
            expect(new Set(dueTimes.map((due) => due.getTime())).size).toBe(dueTimes.length);
            expect(dueTimes).toHaveLength(19);
        } finally {
            walk.mockRestore();
        }
    });
});
