// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A flow condition's date-text verdicts now reach two spellings the consistent
// ones already took (#35295): date arithmetic whose operands mix a bare field
// name with a record.FIELD / previous.FIELD read, and the index read
// record['FIELD'] / previous['FIELD']. A structured TODO, not a D2 conversion:
// which span or shift the author meant is not recorded, and the platform does
// not guess.
export const entry: SemanticMigration = {
  id: 'flow-condition-mixed-or-index-spelling-date-text-refused',
  surface:
    'automation.Flow conditions (a start node config.condition, edges[].condition, a decision node\'s '
    + 'config.conditions[].expression) over the object the flow is typed against, in two spellings. (1) Arithmetic '
    + 'between two date or datetime fields where one operand is read by its bare name and the other through '
    + 'record.FIELD or previous.FIELD (due_date - record.borrow_date > duration("24h"), '
    + 'previous.due_date - due_date > duration("24h")); the all-bare and all-root spellings were refused already. '
    + '(2) A date or datetime field read by index, record[\'FIELD\'] or previous["FIELD"]: it now takes the '
    + 'date-text verdicts the member read takes, and those only: a timestamp-only call '
    + '(timestamp(record[\'borrow_date\']) < now(), isoDate(record[\'picked_up_at\'])), a subtraction of two date '
    + 'texts (record[\'due_date\'] - record[\'borrow_date\'] > duration("24h")) and arithmetic on the text against a '
    + 'number (record[\'due_date\'] + 1 > 5, as date-text-arithmetic). Not the shape: an operand the field table '
    + 'does not type, a flow variable, a node output, or a bare name a flow variable shadows '
    + '(cutoff - record.due_date > duration("24h")), which still passes; a concatenation of the date text '
    + '(prefix + record.due_date); and, through an index read, the text or boolean mismatch, an ordering against a '
    + 'text field or literal (record[\'due_date\'] > record[\'title\']) and equality, which are judged exactly as '
    + 'before',
  replacement:
    'daysBetween(a, b) for the span in whole days (daysBetween(record.borrow_date, due_date) > 1), addDays(d, n) / '
    + 'addMonths(d, n) / daysFromNow(n) to shift a date, and date(...) to parse the text before a timestamp-only call '
    + '(date(record[\'borrow_date\']) < now()). For a span in hours, wrap each side in datetime(...) and read the '
    + 'Duration: (datetime(due_date) - datetime(record.borrow_date)).getHours()',
  reason:
    'A flow run binds the trigger record twice: its fields flattened to bare names, and the row itself as record, '
    + 'with the row before the write as previous. A date field reaches the run as its YYYY-MM-DD text and a datetime '
    + 'field as its ISO-8601 instant text, so a subtraction of two of them faults the evaluator on every run, and a '
    + 'flow condition that faults fails the run (ADR-0032 section 1c). The authoring type check typed the bare names '
    + 'and the root reads in two separate passes, each leaving the other spelling untyped, so a mixed subtraction '
    + 'faulted neither; and its record-root date-text pass was gated on the member spelling, so an index read '
    + 'reached none of it. The bare names and the root reads are now typed against the field table in one pass, and '
    + 'the date-text pass has a gate of its own that admits the index read: both spellings take the code, outcome '
    + 'arm and words their consistent spellings take (date-text-arithmetic-run-fails / -run-may-fail, '
    + 'date-text-call-*). The text and boolean mismatch keeps its member-only gate, so no verdict an index read had '
    + 'before changes and no refusal is stood down to a warning. '
    + 'A mixed verdict that rests on a bare name takes the bare name\'s weaker run-may-fail arm where a node can '
    + 'rebind it. There is no mechanical rewrite: whether the author meant a span in days, in hours or a shifted '
    + 'date is a judgement about the condition. ADR-0032 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no date-text-arithmetic or date-text-call '
    + 'finding on a flow condition that mixes a bare date field with a record or previous read in arithmetic, or '
    + 'reads a field by index; POST /api/v1/packages/PKG/publish-drafts publishes the flow; a write that should '
    + 'start it runs past the condition instead of failing there. A stored flow carrying the shape still registers '
    + '(registerFlow logs it as an advisory) and keeps failing at that condition on every run until it is '
    + 'rewritten and published.',
  relevantWhen: { kind: 'stack-declares', keys: ['flows'] },
};
