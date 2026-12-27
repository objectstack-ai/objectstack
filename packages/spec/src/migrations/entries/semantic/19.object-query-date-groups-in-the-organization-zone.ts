// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry for the date groups of the data query door (#45463). No stored
// page is rewritten and there is no D2 conversion: `dateGranularity` keeps its
// spelling, and it never could name the zone its groups are cut in.
export const entry: SemanticMigration = {
  id: 'object-query-date-groups-in-the-organization-zone',
  surface:
    'A groupBy entry with a dateGranularity over a datetime field, sent to POST /data/:object/query: by a page chart '
    + 'over an object (aggregate.groupBy), by the client SDK, or by any program that calls the door. The figure of '
    + 'each day, week, month, quarter and year',
  replacement:
    'Nothing to rewrite where a group means the organization\'s own day, week or month: that is what it now holds. '
    + 'The door has no setting that keeps UTC groups. Server code that needs them calls engine.aggregate, which groups '
    + 'in the timezone its query names and in UTC when it names none; a report that needs a zone of its own names it '
    + 'on its dataset query',
  reason:
    'The door read the days of a query\'s filter in the organization\'s time zone and cut its groups on UTC days, so '
    + 'one answer mixed two calendars: in a zone ahead of UTC, a query for December put a record of the first hours of '
    + 'December 1 in November, and a page chart disagreed with a dashboard chart over the same records. The groups '
    + 'now follow the effective zone: the organization\'s own setting, else the deployment\'s default. A record near '
    + 'the edge of a period moves to the neighbouring group. The total over all groups stays the same; a query that cuts '
    + 'its groups with having or limit can keep other groups than before. Where the effective zone is '
    + 'UTC, for an anonymous request, and for a date field, every group holds what it did.',
  acceptanceCriteria:
    'Read the effective time zone first; if it is UTC, nothing to check. Otherwise find the page charts over an object '
    + 'whose aggregate.groupBy has a dateGranularity on a datetime field, and the programs that send such a query. '
    + 'Compare one period with a list of the same records filtered to its first and last day: the figure equals the '
    + 'number of records listed. A program that stored earlier figures, or that adds the zone\'s offset itself, reads '
    + 'them again without the offset.',
};
