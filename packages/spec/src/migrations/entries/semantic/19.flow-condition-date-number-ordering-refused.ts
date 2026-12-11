// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A flow condition that orders a date or datetime field against a number is
// now refused, in every spelling the condition reads the field by (#39099). A
// structured TODO, not a D2 conversion: which span or shifted date the author
// meant is not recorded, and the platform does not guess.
export const entry: SemanticMigration = {
  id: 'flow-condition-date-number-ordering-refused',
  surface:
    'automation.Flow conditions (a start node config.condition, edges[].condition, a decision node\'s '
    + 'config.conditions[].expression): a date or datetime field of the object the flow is typed against ordered '
    + '(<, <=, >, >=) against a number, read by its bare name (due_date > 5), through record.FIELD or previous.FIELD '
    + '(record.due_date > 5), by index (record[\'due_date\'] > 5) or as a macro variable ranging over the field '
    + '([due_date].exists(d, d > 5)). Not the shape: an ordering against a date or a date text '
    + '(due_date > today(), due_date > \'2026-01-01\'), equality, daysBetween / addDays / daysFromNow over the field, '
    + 'a bare name a flow variable holds, or a field record-scoped sites (formula fields, validation rules, '
    + 'visibleWhen / requiredWhen) read, which this change does not judge',
  replacement:
    'daysBetween(a, b) for the whole days from one date to another (daysBetween(due_date, today()) > 5 for more '
    + 'than five days past due), or compare the date with a date: daysFromNow(n) / addDays(d, n) shift one '
    + '(due_date < daysFromNow(5) for a date earlier than five days from now)',
  reason:
    'A flow run binds the trigger record\'s fields as bare names and the row as record, with the row before the '
    + 'write as previous. A date field reaches the run as its YYYY-MM-DD text and a datetime field as its ISO-8601 '
    + 'instant text, and no overload orders that text, a Timestamp or a Duration against a number, so due_date > 5 '
    + 'faults the evaluator on every run (no such overload), and a flow condition that faults fails the run '
    + '(ADR-0032 section 1c): the flow stops there and the work it exists to do is not done. The authoring type '
    + 'check matched the fault and dropped it, so the condition passed os validate and the publish door in every '
    + 'spelling. It now refuses it under date-number-ordering-run-fails on a record-triggered flow or a sweep of the '
    + 'typed object and date-number-ordering-run-may-fail elsewhere, as date arithmetic is refused; a bare name in a '
    + 'flow whose run can bind names no reader sees (a script, connector_action, wait, subflow or map node, or a '
    + 'screen with no input contract) takes date-number-ordering-run-may-fail on a record-triggered flow too, while '
    + 'its record.FIELD read keeps run-fails. There is no '
    + 'mechanical rewrite: whether the author meant a span in days or a shifted date is a judgement about the '
    + 'condition. ADR-0032 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no date-number-ordering-run-fails or date-number-ordering-run-may-fail '
    + 'finding on a flow condition; POST /api/v1/packages/PKG/publish-drafts publishes the flow; a write that '
    + 'should start it runs past the condition instead of failing there. A stored flow carrying the shape still '
    + 'registers (registerFlow logs it as an advisory) and keeps failing at that condition on every run until it '
    + 'is rewritten and published.',
  relevantWhen: { kind: 'stack-declares', keys: ['flows'] },
};
