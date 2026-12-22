// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// `zonedDateStartToUtcMs` turns a bucket's first calendar day (in the reference
// timezone) into the UTC instant that day BEGINS — used to scope a `datetime`
// date-bucket drill (#1752). It must be DST-safe: the offset comes from the tz
// database, and midnight must land exactly on the day boundary in that zone.

import { describe, it, expect } from 'vitest';
import {
  zonedDateStartToUtcMs,
  zonedWallClockToUtcMs,
  calendarPartsInTz,
  nextUtcCalendarDay,
  bucketDateKey,
  BUCKET_GRANULARITIES,
  isBucketGranularity,
} from './datetime.js';

const iso = (s: string) => Date.parse(s);

describe('zonedDateStartToUtcMs — exact boundaries', () => {
  it('UTC / unset / unknown zone → plain UTC midnight', () => {
    expect(zonedDateStartToUtcMs('2026-06-01', 'UTC')).toBe(iso('2026-06-01T00:00:00Z'));
    expect(zonedDateStartToUtcMs('2026-06-01')).toBe(iso('2026-06-01T00:00:00Z'));
    expect(zonedDateStartToUtcMs('2026-06-01', 'Not/AZone')).toBe(iso('2026-06-01T00:00:00Z'));
  });

  it('fixed positive offset (Asia/Shanghai, +08, no DST)', () => {
    // Shanghai June 1 00:00 (+08) === May 31 16:00 UTC.
    expect(zonedDateStartToUtcMs('2026-06-01', 'Asia/Shanghai')).toBe(iso('2026-05-31T16:00:00Z'));
  });

  it('DST zone — summer vs winter offset (America/New_York)', () => {
    // June → EDT (−04): midnight === 04:00 UTC.
    expect(zonedDateStartToUtcMs('2026-06-01', 'America/New_York')).toBe(iso('2026-06-01T04:00:00Z'));
    // January → EST (−05): midnight === 05:00 UTC.
    expect(zonedDateStartToUtcMs('2026-01-01', 'America/New_York')).toBe(iso('2026-01-01T05:00:00Z'));
  });

  it('DST transition days — midnight is before the 2am switch, so uses the pre-switch offset', () => {
    // Spring-forward day (2026-03-08): midnight still EST (−05).
    expect(zonedDateStartToUtcMs('2026-03-08', 'America/New_York')).toBe(iso('2026-03-08T05:00:00Z'));
    // Fall-back day (2026-11-01): midnight still EDT (−04).
    expect(zonedDateStartToUtcMs('2026-11-01', 'America/New_York')).toBe(iso('2026-11-01T04:00:00Z'));
  });

  it('unparseable input → NaN', () => {
    expect(Number.isNaN(zonedDateStartToUtcMs('2026-06', 'UTC'))).toBe(true);
    expect(Number.isNaN(zonedDateStartToUtcMs('nope', 'America/New_York'))).toBe(true);
  });
});

describe('zonedDateStartToUtcMs — a day whose midnight the zone skips starts at its first instant (#43000)', () => {
  it.each([
    // East of UTC.
    ['Africa/Cairo', '2026-04-24', '2026-04-23T22:00:00Z'],
    ['Asia/Beirut', '2026-03-29', '2026-03-28T22:00:00Z'],
    // West of UTC. These used to answer 23:00 of the day before.
    ['America/Santiago', '2026-09-06', '2026-09-06T04:00:00Z'],
    ['America/Havana', '2026-03-08', '2026-03-08T05:00:00Z'],
    ['Atlantic/Azores', '2026-03-29', '2026-03-29T01:00:00Z'],
    // The gap opens BEFORE midnight (23:30 to 00:30), so the day starts at 00:30.
    ['America/Toronto', '1919-03-31', '1919-03-31T04:30:00Z'],
    // The whole day is skipped: the first instant past it, the 31st's midnight.
    ['Pacific/Apia', '2011-12-30', '2011-12-30T10:00:00Z'],
  ])('%s %s begins at %s', (tz, ymd, at) => {
    const ms = zonedDateStartToUtcMs(ymd, tz);
    expect(new Date(ms).toISOString()).toBe(new Date(at).toISOString());
    const before = calendarPartsInTz(new Date(ms - 1), tz);
    expect(Date.UTC(before.year, before.month - 1, before.day)).toBeLessThan(iso(ymd));
  });
});

describe('zonedDateStartToUtcMs — round-trips to the day boundary in the zone', () => {
  const cases: Array<[string, string]> = [
    ['2026-06-01', 'Asia/Shanghai'],
    ['2026-06-01', 'America/New_York'],
    ['2026-01-01', 'America/New_York'],
    ['2026-02-15', 'UTC'],
  ];
  for (const [ymd, tz] of cases) {
    it(`${ymd} @ ${tz}: the instant is that calendar day, and 1ms earlier is the previous day`, () => {
      const ms = zonedDateStartToUtcMs(ymd, tz);
      const [y, m, d] = ymd.split('-').map(Number);
      // The instant falls on the target calendar day in `tz`…
      expect(calendarPartsInTz(new Date(ms), tz)).toEqual({ year: y, month: m, day: d });
      // …and one millisecond earlier is the day before → it is exactly midnight.
      expect(calendarPartsInTz(new Date(ms - 1), tz)).not.toEqual({ year: y, month: m, day: d });
    });
  }
});

// ---------------------------------------------------------------------------
// [#8485] The general wall-clock → instant direction. `zonedDateStartToUtcMs`
// is now its midnight special case, so everything above is also coverage of
// this function's date-only path.
//
// Every fixture below straddles a **month** boundary or a DST edge on purpose:
// a mid-day, mid-month wall clock converts correctly under a surprising number
// of wrong implementations (including the process-`TZ` read this exists to
// replace), so it proves nothing.
// ---------------------------------------------------------------------------

const SHANGHAI = 'Asia/Shanghai';
const NEW_YORK = 'America/New_York';

describe('zonedWallClockToUtcMs — a wall clock is not an instant until a zone says so', () => {
  it('the reported cell: 2026-08-01 06:00 in +08 is the previous MONTH in UTC', () => {
    expect(zonedWallClockToUtcMs({ year: 2026, month: 8, day: 1, hour: 6 }, SHANGHAI)).toBe(
      iso('2026-07-31T22:00:00Z'),
    );
  });

  it('cross-month at the other end: 2026-09-01 00:30 +08 is 2026-08-31 in UTC', () => {
    expect(
      zonedWallClockToUtcMs({ year: 2026, month: 9, day: 1, hour: 0, minute: 30 }, SHANGHAI),
    ).toBe(iso('2026-08-31T16:30:00Z'));
  });

  it('the same wall clock is a different instant in summer and in winter (DST zone)', () => {
    // EDT (−04) in June, EST (−05) in January — one hand-rolled fixed offset
    // would get exactly one of these two right.
    expect(zonedWallClockToUtcMs({ year: 2026, month: 6, day: 15, hour: 12 }, NEW_YORK)).toBe(
      iso('2026-06-15T16:00:00Z'),
    );
    expect(zonedWallClockToUtcMs({ year: 2026, month: 1, day: 15, hour: 12 }, NEW_YORK)).toBe(
      iso('2026-01-15T17:00:00Z'),
    );
  });

  it('a sub-minute offset zone (Asia/Kathmandu, +05:45)', () => {
    expect(zonedWallClockToUtcMs({ year: 2026, month: 8, day: 1, hour: 6 }, 'Asia/Kathmandu')).toBe(
      iso('2026-08-01T00:15:00Z'),
    );
  });

  it('milliseconds survive the conversion', () => {
    // `formatToParts` resolves to whole seconds, so an offset read at the
    // untruncated instant carried the milliseconds INTO the offset and shifted
    // the answer by them — measured while generalising the date-only form,
    // where ms was always 0 and the bug could not appear.
    expect(
      zonedWallClockToUtcMs(
        { year: 2026, month: 8, day: 1, hour: 6, minute: 0, second: 0, millisecond: 123 },
        SHANGHAI,
      ),
    ).toBe(iso('2026-07-31T22:00:00.123Z'));
  });

  it('both degenerate DST readings resolve to the earlier candidate instant', () => {
    // The local clock reading an instant shows in NEW_YORK, e.g. '01:30 EST'.
    const localAt = (ms: number) =>
      new Intl.DateTimeFormat('en-US', {
        timeZone: NEW_YORK, hourCycle: 'h23',
        hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
      }).format(new Date(ms));

    // Spring forward: 02:30 never happens on 2026-03-08 in New York. The
    // two-pass settles on the POST-transition offset (EDT, −04), which places
    // the answer just BEFORE the gap — 01:30 EST, not 03:30 EDT. (The opposite
    // of Temporal's 'compatible' disambiguation; pinned here because it is the
    // deterministic, host-independent answer, which is what an import needs.)
    const gap = zonedWallClockToUtcMs({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, NEW_YORK);
    expect(gap).toBe(iso('2026-03-08T06:30:00Z'));
    expect(calendarPartsInTz(new Date(gap), NEW_YORK)).toEqual({ year: 2026, month: 3, day: 8 });
    expect(localAt(gap)).toBe('01:30 EST');
    // …and it is the EARLIER of the two candidates: reading 02:30 through the
    // pre-transition offset (EST, −05) instead would have given 07:30Z.
    expect(gap).toBeLessThan(iso('2026-03-08T07:30:00Z'));

    // Fall back: 01:30 happens TWICE on 2026-11-01. The first (EDT, −04) wins.
    const ambiguous = zonedWallClockToUtcMs(
      { year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, NEW_YORK,
    );
    expect(ambiguous).toBe(iso('2026-11-01T05:30:00Z'));
    expect(localAt(ambiguous)).toBe('01:30 EDT');
    // The second occurrence (EST, −05) is 06:30Z — the later candidate.
    expect(ambiguous).toBeLessThan(iso('2026-11-01T06:30:00Z'));
  });

  it('the same rule east of UTC (#43000)', () => {
    const BERLIN = 'Europe/Berlin';
    // Skipped 02:30: just before the gap (01:30 CET), not 03:30 CEST.
    expect(zonedWallClockToUtcMs({ year: 2026, month: 3, day: 29, hour: 2, minute: 30 }, BERLIN))
      .toBe(iso('2026-03-29T00:30:00Z'));
    // Repeated 02:30: the first occurrence (CEST), not the second.
    expect(zonedWallClockToUtcMs({ year: 2026, month: 10, day: 25, hour: 2, minute: 30 }, BERLIN))
      .toBe(iso('2026-10-25T00:30:00Z'));
    // A half-hour gap: skipped 02:15 is 15 minutes before it (01:45 at +10:30).
    expect(zonedWallClockToUtcMs({ year: 2026, month: 10, day: 4, hour: 2, minute: 15 }, 'Australia/Lord_Howe'))
      .toBe(iso('2026-10-03T15:15:00Z'));
  });

  it('the rule on every hour around a transition, against a search of the zone\'s own clock', () => {
    const HOUR = 3_600_000;
    const HALF = HOUR / 2;
    // [zone, an instant within a day of a transition]: skipped and repeated, both sides of UTC.
    for (const [tz, near] of [
      ['Europe/Berlin', '2026-03-29T01:00:00Z'], ['Europe/Berlin', '2026-10-25T01:00:00Z'],
      ['Africa/Cairo', '2026-04-23T22:00:00Z'], ['Africa/Cairo', '2026-10-29T21:00:00Z'],
      ['Australia/Lord_Howe', '2026-04-04T15:00:00Z'], ['Australia/Lord_Howe', '2026-10-03T15:30:00Z'],
      ['Pacific/Chatham', '2026-04-04T14:00:00Z'], ['Pacific/Chatham', '2026-09-26T14:00:00Z'],
      ['America/New_York', '2026-03-08T07:00:00Z'], ['America/New_York', '2026-11-01T06:00:00Z'],
      ['America/St_Johns', '2026-03-08T05:30:00Z'], ['America/St_Johns', '2026-11-01T04:30:00Z'],
    ] as Array<[string, string]>) {
      const clock = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit',
      });
      // Every quarter hour two days around, in order, with the reading it shows.
      const shown: Array<{ at: number; reads: number }> = [];
      for (let at = iso(near) - 48 * HOUR; at <= iso(near) + 48 * HOUR; at += HALF / 2) {
        const g = (k: string) => Number(clock.formatToParts(new Date(at)).find((p) => p.type === k)?.value);
        shown.push({ at, reads: Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute')) });
      }
      for (let wall = shown[0].reads + 24 * HOUR; wall <= shown[0].reads + 72 * HOUR; wall += HALF / 2) {
        const w = new Date(wall);
        const answer = zonedWallClockToUtcMs({
          year: w.getUTCFullYear(), month: w.getUTCMonth() + 1, day: w.getUTCDate(),
          hour: w.getUTCHours(), minute: w.getUTCMinutes(),
        }, tz);
        const first = shown.find((s) => s.reads === wall);
        // Shown once or twice: its first showing. Never shown: before the gap,
        // i.e. an instant the clock reads EARLIER than the skipped reading.
        if (first) expect(answer, `${tz} ${w.toISOString()}`).toBe(first.at);
        else expect(shown.find((s) => s.at === answer)?.reads, `${tz} ${w.toISOString()}`).toBeLessThan(wall);
      }
    }
  });

  it('no zone / UTC / an unknown zone reads the wall clock as UTC — never the process clock', () => {
    // The pinned fallback (#8485): the export renderer writes UTC when no
    // business timezone resolves, so import must read UTC to stay its inverse.
    const noon = { year: 2026, month: 8, day: 1, hour: 6, minute: 0 };
    expect(zonedWallClockToUtcMs(noon)).toBe(iso('2026-08-01T06:00:00Z'));
    expect(zonedWallClockToUtcMs(noon, 'UTC')).toBe(iso('2026-08-01T06:00:00Z'));
    expect(zonedWallClockToUtcMs(noon, 'Not/AZone')).toBe(iso('2026-08-01T06:00:00Z'));
  });

  it('an impossible parts object is NaN, as Date.UTC gives', () => {
    expect(Number.isNaN(zonedWallClockToUtcMs({ year: NaN, month: 1, day: 1 }, SHANGHAI))).toBe(true);
  });

  it('is the exact generalisation: midnight parts === zonedDateStartToUtcMs', () => {
    for (const [ymd, tz] of [
      ['2026-06-01', SHANGHAI],
      ['2026-06-01', NEW_YORK],
      ['2026-01-01', NEW_YORK],
      ['2026-03-08', NEW_YORK],
      ['2026-11-01', NEW_YORK],
      ['2026-02-15', 'UTC'],
      ['2026-02-15', 'Not/AZone'],
    ] as Array<[string, string]>) {
      const [year, month, day] = ymd.split('-').map(Number);
      expect(zonedWallClockToUtcMs({ year, month, day }, tz)).toBe(zonedDateStartToUtcMs(ymd, tz));
    }
  });

  it('does NOT widen zonedDateStartToUtcMs — that one is still date-only', () => {
    // The generalisation is a NEW entry point, not a loosened old one: the
    // bucket-drill callers pass canonical `YYYY-MM-DD` keys and a datetime
    // slipping through would silently scope a drill range to a mid-day instant.
    expect(Number.isNaN(zonedDateStartToUtcMs('2026-06-01 12:00:00', SHANGHAI))).toBe(true);
    expect(Number.isNaN(zonedDateStartToUtcMs('2026-06-01T12:00:00Z', SHANGHAI))).toBe(true);
  });

  it('round-trips: the instant shows exactly that wall clock in the zone', () => {
    for (const [tz, parts] of [
      [SHANGHAI, { year: 2026, month: 8, day: 1, hour: 6, minute: 0, second: 0 }],
      [NEW_YORK, { year: 2026, month: 6, day: 15, hour: 23, minute: 59, second: 59 }],
      [NEW_YORK, { year: 2026, month: 12, day: 31, hour: 23, minute: 30, second: 0 }],
      ['Pacific/Kiritimati', { year: 2026, month: 1, day: 1, hour: 0, minute: 0, second: 0 }],
    ] as Array<[string, Required<Omit<Parameters<typeof zonedWallClockToUtcMs>[0], 'millisecond'>>]>) {
      const d = new Date(zonedWallClockToUtcMs(parts, tz));
      const back = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      }).formatToParts(d);
      const g = (k: string) => Number(back.find((p) => p.type === k)?.value);
      expect({
        year: g('year'), month: g('month'), day: g('day'),
        hour: g('hour'), minute: g('minute'), second: g('second'),
      }).toEqual(parts);
    }
  });
});

describe('nextUtcCalendarDay — re-exported from @objectstack/spec (ADR-0053 D-D)', () => {
  it('is still reachable from this package, with the same semantics', () => {
    // The rule itself now lives in spec (six backends share it, and
    // `@objectstack/formula` cannot depend on core) — its thorough coverage is
    // `packages/spec/src/data/calendar-day.test.ts`. What this asserts is the
    // re-export the drivers and analytics strategies import from HERE, so
    // dropping it would break them loudly rather than at their call sites.
    expect(nextUtcCalendarDay('2026-07-28')).toBe('2026-07-29');
    expect(nextUtcCalendarDay('2026-07-28T12:00:00Z')).toBeNull();
  });
});

// ── [#16178] `bucketDateKey` — the forward labeller ──────────────────────────
//
// Hoisted here so `driver-memory`'s analytics face and `@objectstack/objectql`'s
// `bucketDateValue` label one instant identically without a driver depending on
// objectql and without a third hand copy of the rule. These cells pin the OUTPUT
// CONTRACT (`DriverCapabilitiesSchema.queryDateGranularity` calls it that), not
// a display preference: a driver that pushes the bucket down into SQL has to
// emit these exact strings.

describe('bucketDateKey — canonical labels', () => {
  it('labels each of the five granularities in its canonical vocabulary', () => {
    expect(bucketDateKey('2024-05-15T00:00:00Z', 'year')).toBe('2024');
    expect(bucketDateKey('2024-05-15T00:00:00Z', 'quarter')).toBe('2024-Q2');
    expect(bucketDateKey('2024-05-15T00:00:00Z', 'month')).toBe('2024-05');
    expect(bucketDateKey('2024-05-15T00:00:00Z', 'day')).toBe('2024-05-15');
    expect(bucketDateKey('2024-05-15T00:00:00Z', 'week')).toBe('2024-W20');
  });

  it('numbers ISO weeks by the first-Thursday rule, across the year boundary', () => {
    expect(bucketDateKey('2024-01-01T00:00:00Z', 'week')).toBe('2024-W01');
    // 2024-12-30 is a Monday whose week's Thursday falls in 2025.
    expect(bucketDateKey('2024-12-30T00:00:00Z', 'week')).toBe('2025-W01');
  });

  it('reads a finite number as epoch milliseconds (#3773)', () => {
    const ms = Date.parse('2026-01-10T08:30:00Z');
    expect(bucketDateKey(ms, 'day')).toBe('2026-01-10');
    for (const g of BUCKET_GRANULARITIES) {
      // The three input spellings a driver can hand back must agree.
      expect(bucketDateKey(ms, g)).toBe(bucketDateKey(new Date(ms), g));
      expect(bucketDateKey(ms, g)).toBe(bucketDateKey(new Date(ms).toISOString(), g));
    }
  });

  it('answers null for an absent or unparseable instant (#3839)', () => {
    expect(bucketDateKey(null, 'month')).toBeNull();
    expect(bucketDateKey(undefined, 'month')).toBeNull();
    expect(bucketDateKey('not-a-date', 'month')).toBeNull();
  });

  it('resolves the calendar day in the reference timezone (ADR-0053 Phase 2)', () => {
    // 23:30 UTC on Feb 29 is still Feb 29 in UTC and already Mar 1 in Tokyo.
    const nearMidnight = '2024-02-29T23:30:00Z';
    expect(bucketDateKey(nearMidnight, 'day', 'UTC')).toBe('2024-02-29');
    expect(bucketDateKey(nearMidnight, 'day', 'Asia/Tokyo')).toBe('2024-03-01');
    expect(bucketDateKey(nearMidnight, 'month', 'Asia/Tokyo')).toBe('2024-03');
    // The week math runs on the parts ALREADY shifted into the zone, so the
    // week boundary moves with the day rather than re-applying the offset.
    const mondayUtc = '2024-03-04T02:00:00Z'; // Monday 03-04 UTC, Sunday 03-03 in NY
    expect(bucketDateKey(mondayUtc, 'week', 'UTC')).toBe('2024-W10');
    expect(bucketDateKey(mondayUtc, 'week', 'America/New_York')).toBe('2024-W09');
  });
});

describe('BUCKET_GRANULARITIES / isBucketGranularity', () => {
  it('is exactly the set bucketDateKey can label', () => {
    expect([...BUCKET_GRANULARITIES]).toEqual(['day', 'week', 'month', 'quarter', 'year']);
    for (const g of BUCKET_GRANULARITIES) {
      expect(isBucketGranularity(g)).toBe(true);
      // Every accepted member really produces a label — the guard and the
      // labeller cannot disagree about the set without this failing.
      expect(bucketDateKey('2024-05-15T00:00:00Z', g)).toMatch(/^\d{4}/);
    }
  });

  it('rejects the three sub-day intervals TimeUpdateInterval also declares', () => {
    // These have no canonical key anywhere in the contract, which is why a face
    // that receives one refuses rather than bucketing it (#16178).
    for (const g of ['second', 'minute', 'hour']) expect(isBucketGranularity(g)).toBe(false);
    expect(isBucketGranularity('decade')).toBe(false);
    expect(isBucketGranularity(undefined)).toBe(false);
  });
});
