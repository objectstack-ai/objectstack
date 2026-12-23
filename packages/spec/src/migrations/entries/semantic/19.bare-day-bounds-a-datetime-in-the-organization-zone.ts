// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry for ADR-0053 D-D1 items 11 to 20 (#42999): a bare day that
// bounds a date-time field is the organization's calendar day. Nothing stored
// is rewritten and there is no D2 conversion: the spelling is unchanged, and
// whether a stored filter meant the UTC day or the organization's day is the
// author's to say. The reads, writes and row access land first; the analytics
// seams extend this entry when they follow.
export const entry: SemanticMigration = {
  id: 'bare-day-bounds-a-datetime-in-the-organization-zone',
  surface:
    'A bare YYYY-MM-DD, or a date macro that resolves to one, compared with a declared datetime field by $gte, $gt, '
    + '$lt, $lte or $between (and the operators that lower to them): in the filter of a read, an update, a delete or '
    + 'an aggregation, in having, in a nested relation condition, in the using and check of a row-level security '
    + 'policy, in the when of a field permission, in the filter of a membership key, in the criteria of a sharing rule and '
    + 'in the filter of a flow node',
  replacement:
    'Nothing to rewrite where the filter means the organization\'s own calendar day: that is what it now says. To keep '
    + 'the UTC day, write the instant instead of the day: 2026-10-01T00:00:00Z in place of 2026-10-01, and for an '
    + 'upper bound that kept the whole of a UTC day, less than the next day\'s instant. Equality with a bare day, a '
    + 'date field, and a comparand that is already an instant are unchanged',
  reason:
    'The day a date macro names was always taken on the calendar of the organization\'s time zone, and the bound was '
    + 'then placed at midnight UTC, so one period had two answers: in a zone ahead of UTC a list of records created '
    + 'today was empty for the first hours of the day, while a preset range over the same field was not. One reading '
    + 'now serves both. It applies where the effective time zone (the organization\'s own setting, else the deployment\'s '
    + 'default) is not UTC, so an organization that set nothing moves too when its deployment\'s default is another '
    + 'zone. Each such bound moves by the zone\'s offset, in reads, in update and delete filters and in row access '
    + 'alike. Where neither names a zone, or the effective zone is UTC, every filter answers as before. It is one '
    + 'day for a request, a flow, a calendar feed and a sharing rule alike; work that names no organization reads the '
    + 'deployment\'s day, and an anonymous request stays on UTC. ADR-0053 D-D1, amended 2026-12-23.',
  acceptanceCriteria:
    'Read the effective time zone first: the organization\'s localization setting, else the deployment\'s default. An '
    + 'organization with no setting of its own still has one when the deployment\'s default is not UTC. If the effective '
    + 'zone is UTC, nothing to check. Otherwise find the filters, bulk updates, '
    + 'bulk deletes, row-level security policies, sharing rule criteria and flow filters that compare a datetime field '
    + 'with a bare day, and confirm that each means the organization\'s day; check first the policies and the bulk deletes, where a moved bound changes '
    + 'who sees a record or which records go. Evaluate each sharing rule that has such criteria once, since the shares '
    + 'it already granted are not recomputed. A list filtered to one day shows the records whose displayed date is '
    + 'that day.',
};
