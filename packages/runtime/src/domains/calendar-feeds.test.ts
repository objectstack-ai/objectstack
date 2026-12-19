// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39920] The one path the dispatcher's membership gate skips for the
 * calendar doors: the feed a calendar app polls, in either spelling. The
 * management doors beside it stay checked.
 */

import { describe, it, expect } from 'vitest';
import { isCalendarFeedReadPath } from './calendar-feeds.js';

describe('isCalendarFeedReadPath', () => {
  it('is the feed path, bare and environment-scoped', () => {
    expect(isCalendarFeedReadPath('/calendar-feeds/osc_abc/calendar.ics')).toBe(true);
    expect(isCalendarFeedReadPath('/environments/env_1/calendar-feeds/osc_abc/calendar.ics')).toBe(true);
  });

  it('is no other path under /calendar-feeds', () => {
    for (const path of [
      '/calendar-feeds',
      '/calendar-feeds/f_1',
      '/calendar-feeds/f_1/reset',
      '/calendar-feeds//calendar.ics',
      '/calendar-feeds/osc_abc/calendar.ics/x',
      '/calendar-feeds/osc_abc/calendar.icsx',
      '/calendar-feedsx/osc_abc/calendar.ics',
      '/data/calendar-feeds/osc_abc/calendar.ics',
      '/environments/env_1/data/calendar-feeds/osc_abc/calendar.ics',
    ]) {
      expect(isCalendarFeedReadPath(path), path).toBe(false);
    }
  });
});
