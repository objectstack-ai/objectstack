/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43017 — a date-time filter saved with no zone is compared as UTC
 * by the server, so its chip names that moment in the display zone, in a
 * browser of any zone. It used to read the text on the browser's clock, a third
 * time that neither the rows nor the record page showed.
 *
 * The browser's zone is the input here, so this runs on the forks pool only,
 * driven by `scripts/__tests__/date-only-zone-pins-10183.test.ts`, which
 * explains why a `TZ` written in the normal run does not move the zone.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setDisplayTimeZone } from '@object-ui/core';
import { formatConditionDate } from '../conditionDates';

const DRIVEN = process.env.OBJECTUI_DATE_ZONE_CHILD === '1';
const SUITE_TZ = process.env.TZ;

const EAST = 'Asia/Shanghai';
const WEST = 'America/Los_Angeles';
const SAVED = '2026-12-23T00:30';

describe.skipIf(!DRIVEN).each([EAST, WEST])('in a %s browser (objectstack#43017)', (browser) => {
  beforeEach(() => {
    process.env.TZ = browser;
  });
  afterEach(() => {
    setDisplayTimeZone(undefined);
    process.env.TZ = SUITE_TZ;
  });

  it('rig: the browser zone moved', () => {
    expect(new Intl.DateTimeFormat('en-US').resolvedOptions().timeZone).toBe(browser);
    expect(new Date('2026-12-23T00:30:00Z').getHours()).toBe(browser === EAST ? 8 : 16);
  });

  it.each([
    [EAST, /Dec 23, 2026.*08:30 AM/],
    [WEST, /Dec 22, 2026.*04:30 PM/],
  ])('a filter saved with no zone names its UTC moment on the %s clock', (zone, face) => {
    setDisplayTimeZone(zone);
    expect(formatConditionDate(SAVED, 'datetime', 'en-US')).toMatch(face);
    expect(formatConditionDate(`${SAVED}:00.000Z`, 'datetime', 'en-US')).toMatch(face);
  });
});
