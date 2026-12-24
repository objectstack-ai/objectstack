// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry for a time-relative sweep's window (#44135, ADR-0053 D-D1
// item 16): the days it names are counted from the organization's day. No
// stored flow is rewritten and there is no D2 conversion: the descriptor is
// unchanged, and it never could name the day it counts from.
export const entry: SemanticMigration = {
  id: 'time-relative-window-counts-from-the-organization-day',
  surface:
    'The window of a time-relative flow (config.timeRelative on the start node, with withinDays or offsetDays): which '
    + 'records a sweep launches a run for, and the day in the sys_flow_dispatch key that keeps one record from being '
    + 'launched twice',
  replacement:
    'Nothing to rewrite where the flow means the organization\'s own day: that is what it now counts from. There is no '
    + 'setting that keeps the UTC day for one flow. Where a sweep has to run after a given local hour, set the cron '
    + 'and timezone of config.schedule; they decide when it runs and never which day it counts from',
  reason:
    'The window was counted from the UTC day and bounded at UTC midnight, while every other filter an organization '
    + 'writes reads a day in its own time zone. In a zone ahead of UTC a sweep in the first hours of the local day '
    + 'still worked on yesterday, and on a datetime field each day of the window was off by the zone\'s offset. It now '
    + 'counts from the day in the effective zone: the organization\'s own setting, else the deployment\'s default; a '
    + 'sweep that names no organization uses the deployment\'s default (under the single tenancy posture with exactly '
    + 'one organization, that organization\'s). Where that zone is UTC every sweep selects what it did. ADR-0053 D-D1 '
    + 'item 16.',
  acceptanceCriteria:
    'Read the effective time zone first; if it is UTC, nothing to check. Otherwise list the flows whose start node has '
    + 'config.timeRelative and compare the hour each sweep runs with the local calendar. Where the local day at that '
    + 'hour is the UTC day, a date field selects the same records, and a datetime field moves by the zone\'s offset at '
    + 'the edges of the window: at the first sweep after the upgrade, an offsetDays flow ahead of UTC launches a second '
    + 'run for a record in the last hours of the previous window (as many hours as the offset), and one behind UTC '
    + 'launches none for a record in the first such hours after it, so check those records by hand. Where it is '
    + 'another day, the change shows once, at the first sweep after the upgrade: '
    + 'ahead of UTC, an offsetDays flow passes over the one day between the two counts, so check those records by '
    + 'hand; behind UTC, a withinDays flow launches nothing for a record it already launched for that day, and goes '
    + 'on daily from the next sweep. A later change of the organization\'s time zone has the same one-time effects.',
  relevantWhen: { kind: 'stack-declares', keys: ['flows'] },
};
