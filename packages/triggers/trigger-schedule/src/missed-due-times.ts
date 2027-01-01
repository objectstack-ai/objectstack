// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Cron } from 'croner';
import type { JobSchedule } from '@objectstack/spec/contracts';

/**
 * [#25235] How far the count of DROPPED due times is walked before the trigger
 * says "at least" instead. A walk bound, not a record bound: what is recorded is
 * capped by the caller's `limit` (the run history's own per-flow cap), and this
 * only keeps the count from costing the bind real time — `croner` steps a
 * pattern at roughly a quarter millisecond per occurrence, so a cron firing
 * every minute across a week-long outage would otherwise hold the event loop
 * for seconds to say how many it did not record. The earliest dropped due time
 * is exact either way: it is the first step of the walk.
 */
export const DROPPED_DUE_TIME_COUNT_CEILING = 1_000;

/** The due times of a silence that were NOT recorded, past the caller's limit. */
export interface DroppedDueTimes {
    /** How many — exact unless {@link atLeast}. */
    readonly count: number;
    /** The earliest due time of the silence: the first one not recorded. */
    readonly earliest: Date;
    /** The count stopped at {@link DROPPED_DUE_TIME_COUNT_CEILING}; more passed. */
    readonly atLeast: boolean;
}

/** The due times of a schedule that fell inside a silence. */
export interface DueTimesInSilence {
    /** Chronological; at most the `limit` most recent. */
    readonly dueTimes: readonly Date[];
    /** The older due times past `limit`, oldest first dropped; `null` when none was. */
    readonly dropped: DroppedDueTimes | null;
}

/**
 * The due times of `schedule` strictly after `after` and at or before `upTo` —
 * the instants a fire was owed while nothing was ticking — capped at the
 * `limit` most recent, with what the cap dropped counted beside them.
 *
 * "Due time" means an instant the previous kernel's own timer would have fired
 * at. Each one falls in one tick window (`computeTickWindow`), no two in the
 * same, so the caller can ask the dispatch ledger whether it was delivered:
 *
 *  - **cron** — each occurrence of the expression in its timezone (`UTC` when
 *    absent, the window math's own default), by the same library.
 *  - **interval** — `countsFrom` plus one interval, plus two, and so on, those
 *    inside the silence. [#47454] The timer counts from the same start, the
 *    job's first registration, so no restart, no run started by hand and no
 *    second server moves a due time. Absent, for a job service that keeps no
 *    such start, they count from `after`.
 *    [#47412] Never the epoch-anchored bucket starts: those are the ledger's
 *    KEY, and no timer fires at them. A restart between two fires passes a
 *    bucket start with no run owed.
 *  - **once** — the one instant, when it fell inside.
 */
export function dueTimesInSilence(
    schedule: JobSchedule,
    after: Date,
    upTo: Date,
    limit: number,
    countsFrom: Date = after,
): DueTimesInSilence {
    const afterMs = after.getTime();
    const upToMs = upTo.getTime();
    const none: DueTimesInSilence = { dueTimes: [], dropped: null };
    if (!Number.isFinite(afterMs) || !Number.isFinite(upToMs) || upToMs <= afterMs || limit <= 0) return none;

    if (schedule.type === 'cron') {
        if (!schedule.expression) return none;
        // Same at-or-before adjustment as `computeTickWindow`: croner answers
        // strictly before the reference second.
        const reference = new Date(Math.floor(upToMs / 1000) * 1000 + 1000);
        let pattern: Cron;
        try {
            pattern = new Cron(schedule.expression, { timezone: schedule.timezone ?? 'UTC' });
        } catch {
            return none; // unparseable — the job could not have been armed with it
        }
        try {
            const inside = latestRunsInside(pattern, afterMs, reference, limit + 1);
            if (inside.length <= limit) return { dueTimes: inside.reverse(), dropped: null };
            const dueTimes = inside.slice(0, limit).reverse();
            return { dueTimes, dropped: countCronDropped(pattern, after, dueTimes[0].getTime()) };
        } finally {
            pattern.stop();
        }
    }

    if (schedule.type === 'interval') {
        const intervalMs = schedule.intervalMs;
        if (!intervalMs || intervalMs <= 0) return none;
        const startMs = countsFrom.getTime();
        if (!Number.isFinite(startMs)) return none;
        const first = Math.max(1, Math.floor((afterMs - startMs) / intervalMs) + 1);
        const last = Math.floor((upToMs - startMs) / intervalMs);
        if (last < first) return none;
        const from = Math.max(first, last - limit + 1);
        const dueTimes: Date[] = [];
        for (let k = from; k <= last; k++) dueTimes.push(new Date(startMs + k * intervalMs));
        return {
            dueTimes,
            dropped: from > first ? { count: from - first, earliest: new Date(startMs + first * intervalMs), atLeast: false } : null,
        };
    }

    if (schedule.type === 'once') {
        if (!schedule.at) return none;
        const atMs = new Date(schedule.at).getTime();
        if (!Number.isFinite(atMs) || atMs <= afterMs || atMs > upToMs) return none;
        return { dueTimes: [new Date(atMs)], dropped: null };
    }

    return none;
}

/**
 * The occurrences after `afterMs` and before `reference`, newest first, at most `max`.
 *
 * [#46223] Asked for a few first, and for more only while every one of them falls inside
 * the silence. A start asks this of every scheduled flow, and after an ordinary silence
 * the answer is none or a few: stepping `max` occurrences back each time held the event
 * loop for tens of milliseconds a flow. Each ask starts at `reference` again, never at
 * the last occurrence found: at a daylight-saving change the library can answer
 * one occurrence twice when a walk is resumed there.
 */
function latestRunsInside(pattern: Cron, afterMs: number, reference: Date, max: number): Date[] {
    for (let ask = Math.min(2, max); ; ask = Math.min(ask * 8, max)) {
        const inside = pattern.previousRuns(ask, reference).filter((d) => d.getTime() > afterMs);
        if (inside.length < ask || ask === max) return inside;
    }
}

/**
 * The cron occurrences strictly after `after` and before `beforeMs` — the ones
 * a capped silence did not record — walked forward from the silence's start,
 * up to {@link DROPPED_DUE_TIME_COUNT_CEILING}.
 */
function countCronDropped(pattern: Cron, after: Date, beforeMs: number): DroppedDueTimes | null {
    const page = 250;
    let earliest: Date | null = null;
    let count = 0;
    let cursor: Date = after;
    while (count < DROPPED_DUE_TIME_COUNT_CEILING) {
        const next = pattern.nextRuns(Math.min(page, DROPPED_DUE_TIME_COUNT_CEILING - count), cursor);
        for (const due of next) {
            if (due.getTime() >= beforeMs) return earliest ? { count, earliest, atLeast: false } : null;
            earliest ??= due;
            count++;
        }
        if (next.length === 0) break;
        cursor = next[next.length - 1];
    }
    return earliest ? { count, earliest, atLeast: count >= DROPPED_DUE_TIME_COUNT_CEILING } : null;
}
