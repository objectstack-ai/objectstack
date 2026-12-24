// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry for the days a flow's CEL names (#44135, ADR-0053 D-D1 item
// 16): today(), daysFromNow() and daysAgo() read the organization's calendar.
// An AI agent's record trigger reads it too (#44509): its condition is a
// record-change flow's start condition in all but the run. So does a screen
// field's visibleWhen (#44540), in the zone the paused screen is served with.
// Nothing stored is rewritten and there is no D2 conversion: whether an
// expression meant the UTC day or the organization's is the author's to say.
export const entry: SemanticMigration = {
  id: 'flow-cel-days-in-the-organization-zone',
  surface:
    'today(), daysFromNow() and daysAgo() in the CEL of a flow: a start condition, an edge condition, a decision '
    + 'branch, and every CEL value envelope (record field values, assignment values, filter operands, and the inputs '
    + 'handed to a subflow, map, script, notify or http node), an approval step\'s expression approver, and a '
    + 'screen field\'s visibleWhen. Also in the condition of an agent\'s record trigger',
  replacement:
    'Nothing to rewrite where the expression means the organization\'s own calendar day: that is what it now names. To '
    + 'keep the UTC day, read it off the instant: isoDate(now()) in place of isoDate(today()), isoDate(addDays(now(), 7)) '
    + 'in place of isoDate(daysFromNow(7)), and date(isoDate(now())) where a timestamp is compared. now(), isoDate(now()) '
    + 'and isoDatetime(now()) are unchanged',
  reason:
    'The three functions are documented as days of the business time zone, and in a flow they read the UTC calendar. East '
    + 'of UTC a flow that ran in the first hours of the day took yesterday for today: a start condition skipped the run, '
    + 'and a due date was written a day early. A filter\'s {today} in the same flow already named the organization\'s day. '
    + 'Both now name one day: the zone is the organization\'s own setting, else the deployment\'s default (for a run that '
    + 'names no organization, under the single tenancy posture with exactly one organization, that organization\'s). It '
    + 'holds for a run with no user too, and is read again when a paused run resumes. An expression approver that '
    + 'chooses by the day could name the neighbouring day\'s person, and an agent\'s condition on the day could start it on '
    + 'the neighbouring day; both now read the day a flow reads. A screen field shown by the day appeared or hid on '
    + 'the neighbouring day, in the browser and at the submit; both now read the zone the screen is served with. '
    + 'Where the zone is UTC every expression answers as before. ADR-0053 D-D1 item 16.',
  acceptanceCriteria:
    'Read the effective time zone first; if it is UTC, nothing to check. Otherwise search the flows and the '
    + 'agents\' trigger conditions for today(), daysFromNow( and daysAgo(. Each result changes only while the '
    + 'organization\'s day is not the UTC day: the first '
    + 'hours of the local day ahead of UTC, the last hours behind it. Confirm that each expression means the '
    + 'organization\'s day, first where a flow was rewritten from a {TODAY()} macro, which named the UTC day, and where '
    + 'it writes the day into a record or sends it to another system that expects the UTC day. A flow that runs daily in '
    + 'those hours shows the change once, at its first run after the upgrade: ahead of UTC no run names one of the days, '
    + 'and behind UTC two runs name the same day, so check those records by hand. A later change of the organization\'s '
    + 'time zone has the same one-time effect.',
  relevantWhen: { kind: 'stack-declares', keys: ['flows', 'agents'] },
};
