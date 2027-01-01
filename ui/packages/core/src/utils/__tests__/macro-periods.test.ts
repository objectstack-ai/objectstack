/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect } from 'vitest';
import { resolveDateMacros } from '../date-macros.js';
import { withEmptyMacroPeriodsAsWritten } from '../macro-periods.js';

const FIRST_OF_MONTH = new Date(2026, 11, 1, 12);
const MID_MONTH = new Date(2026, 11, 15, 12);
const sent = (written: unknown, now: Date) => withEmptyMacroPeriodsAsWritten(resolveDateMacros(written, now), written);

describe('withEmptyMacroPeriodsAsWritten (objectstack#47078)', () => {
  const monthToYesterday = { $gte: '{current_month_start}', $lte: '{yesterday}' };

  it('puts back a period that is empty today, and keeps the rest resolved', () => {
    expect(sent({ day: monthToYesterday, due: { $gte: '{today}' } }, FIRST_OF_MONTH))
      .toEqual({ day: monthToYesterday, due: { $gte: '2026-12-01' } });
  });

  it('finds it under $and, as $between, with exclusive bounds and in a rule array', () => {
    for (const written of [
      { $and: [{ stage: 'won' }, { day: monthToYesterday }] },
      { day: { $between: ['{current_month_start}', '{yesterday}'] } },
      { day: { $gt: '{current_month_start}', $lt: '{yesterday}' } },
      [['day', 'between', ['{current_month_start}', '{yesterday}']]],
      { day: { $gte: '{today}', $lte: '2020-01-01' } },
    ]) expect(sent(written, FIRST_OF_MONTH)).toEqual(written);
  });

  it('leaves a period that holds a day resolved, as the same object', () => {
    const written = { day: monthToYesterday };
    const resolved = resolveDateMacros(written, MID_MONTH);
    expect(withEmptyMacroPeriodsAsWritten(resolved, written)).toBe(resolved);
    expect(resolved).toEqual({ day: { $gte: '2026-12-01', $lte: '2026-12-14' } });
  });

  it('leaves what nobody wrote with a macro', () => {
    for (const written of [{ day: { $gte: '2026-03-31', $lte: '2026-03-01' } }, { amount: { $gte: 9, $lte: 1 } }, undefined, null]) {
      expect(sent(written, FIRST_OF_MONTH)).toEqual(written);
    }
  });
});
