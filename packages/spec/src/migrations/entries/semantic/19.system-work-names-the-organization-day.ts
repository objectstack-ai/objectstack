// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry for the day a system operation names (#44419, ADR-0053 D-D1
// item 16): a record saved by a job, by a hook under a system write or by host
// code takes today() from the organization's calendar, as a member's save does.
// There is no D2 conversion: nothing stored is wrong, and whether code that
// made up for the UTC reading still should is the author's to say.
export const entry: SemanticMigration = {
  id: 'system-work-names-the-organization-day',
  surface:
    'today(), daysFromNow() and daysAgo() in an object\'s defaults, formulas, validation rules and field conditions, in a '
    + 'hook\'s condition and in the criteria of an assignment rule, and the date in an autonumber format, when the record '
    + 'is written or read by the system: a job, a hook under a system write, a flow that runs as the system, or host code '
    + 'with a system context',
  replacement:
    'Nothing to rewrite where the expression means the organization\'s own calendar day: that is what it now names, as it '
    + 'already did for a signed-in user. A job or a hook that added or took away a day to make up for the UTC reading '
    + 'drops that step. To keep the UTC day in an expression, read it off the instant: isoDate(now()) in place of '
    + 'isoDate(today()). A context that carries a time zone keeps it, so host code can name another one',
  reason:
    'A record saved by a signed-in user already took its day from the organization\'s effective time zone. The same '
    + 'record saved by the system took the UTC day, so for some hours of every day a default, a formula, a dated number '
    + 'and the rule that judged them disagreed with what a member\'s save gave. Both now name one day: the zone is the '
    + 'organization\'s own setting, else the deployment\'s default. A system operation that names no organization uses the '
    + 'deployment\'s default, or, under the single tenancy posture with exactly one organization, that organization\'s; an '
    + 'organization named only by the row being written is not read for its zone. Where the zone is UTC '
    + 'nothing changes, and an anonymous request stays on UTC. ADR-0053 D-D1 item 16.',
  acceptanceCriteria:
    'Read the effective time zone of each organization, and the deployment\'s default for work that names no organization; '
    + 'where all of them are UTC, nothing to check. Otherwise find the jobs, hooks and system flows '
    + 'that write or read objects whose definition calls today(), daysFromNow( or daysAgo(, or whose autonumber format '
    + 'has a date, and remove any day they add or take away to make up for the UTC reading. Each result changes only '
    + 'while the organization\'s day is not the UTC day. At the first run after the upgrade in those hours, a default can '
    + 'carry the day before or after the one the UTC calendar gave, and an autonumber whose counter restarts each day can '
    + 'number into another day, so check those records by hand.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions', 'picklists', 'picklistExtensions', 'hooks', 'assignmentRules', 'jobs', 'flows', 'actions', 'data'] },
};
