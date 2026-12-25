// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44540] `evalFieldPredicate` names a day on the calendar of the zone its
 * caller hands it, and on the UTC day for every caller that hands none. The
 * rest of the evaluator is pinned from `@object-ui/core`, which re-exports it.
 *
 * The clock stands at 2026-10-01T17:00Z: 10-02 01:00 in Shanghai.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { evalFieldPredicate } from './field-predicate';

/** Which of the two days `call`, moved back by `shift`, names. */
const dayOf = (call: string, shift: number, timezone?: string, scope: Record<string, unknown> = {}) =>
  ['2026-10-01', '2026-10-02'].filter((day) =>
    evalFieldPredicate(`addDays(${call}, ${-shift}) == date("${day}")`, {}, false, undefined, scope, undefined, timezone));

describe('evalFieldPredicate: the zone a day is named in', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-01T17:00:00.000Z') }); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([['today()', 0], ['daysFromNow(3)', 3], ['daysAgo(3)', -3]])('%s', (call, shift) => {
    expect({
      shanghai: dayOf(call, shift, 'Asia/Shanghai'),
      honolulu: dayOf(call, shift, 'Pacific/Honolulu'),
      none: dayOf(call, shift),
      empty: dayOf(call, shift, ''),
      unknown: dayOf(call, shift, 'Mars/Phobos'),
    }).toEqual({
      shanghai: ['2026-10-02'], honolulu: ['2026-10-01'],
      none: ['2026-10-01'], empty: ['2026-10-01'], unknown: ['2026-10-01'],
    });
  });

  it('a scope variable named `timezone` is only a variable', () => {
    expect(dayOf('today()', 0, undefined, { timezone: 'Asia/Shanghai' })).toEqual(['2026-10-01']);
    expect(evalFieldPredicate('timezone == "x"', {}, false, undefined, { timezone: 'x' }, undefined, 'Asia/Shanghai')).toBe(true);
  });
});
