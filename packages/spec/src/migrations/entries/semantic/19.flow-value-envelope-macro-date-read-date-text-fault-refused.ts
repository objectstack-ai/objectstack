// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A flow value envelope that joins a macro over a date read to a date-text
// fault is now refused at the write door (#39107, ruling 7340768551 option B):
// `os validate` and the publish gate refuse it, and a stored flow carrying it
// still loads, with the verdict logged at registration. A structured TODO, not
// a D2 conversion: the date() parse the refusal names changes what the value
// computes on the rows where it faulted, which is the author's call.
export const entry: SemanticMigration = {
  id: 'flow-value-envelope-macro-date-read-date-text-fault-refused',
  surface:
    'automation.Flow value envelopes typed with the object the run binds as record (a record-triggered flow, or a '
    + 'time-relative sweep of that object, that rebinds neither record nor previous): an assignment node\'s '
    + 'assignments.* value and a create_record / update_record node\'s fields.* value, whose source orders a macro '
    + 'variable ranging over a date read against a text literal ([record.due_date].exists(d, d > "2026-01-01")) '
    + 'and also hands a date field to a call no overload takes on its text, or does arithmetic on that text: '
    + '[record.due_date].exists(d, d > "2026-01-01") ? isoDate(record.picked_up_at) : "x", '
    + '[record.due_date].exists(d, d > "2026-01-01") && record.due_date - record.borrow_date > duration("1h"). '
    + 'Not the shape: the macro alone, the same fault with the date field parsed by date(...) first, a value on a '
    + 'flow whose run is not handed the typed row, a value that reads the input root, and a text or boolean field '
    + 'ordered against a number in the same source, which the value check does not judge',
  replacement:
    'Parse the date field before the call or the arithmetic, as the refusal names it: isoDate(date(record.picked_up_at)); '
    + 'daysBetween(a, b) for a span in whole days, addDays(d, n) / addMonths(d, n) to shift a date, and for a span in '
    + 'hours (datetime(b) - datetime(a)).getHours()',
  reason:
    'The value check of a flow value envelope serves the date-text verdicts and stands down where the type-mismatch '
    + 'check finds a mismatch. It asked that check with a macro variable typed as nothing, so a macro over a date '
    + 'read kept a mismatch the run never meets, the check stood down on the whole value, and the date-text fault '
    + 'beside the macro published: it faults on every row where the macro answers true and fails the run at that '
    + 'step. os validate, os build and the metadata publish door now type the macro variable as an element of its '
    + 'list and refuse the value as date-text-call-value-run-may-fail or date-text-arithmetic-value-run-may-fail. '
    + 'Flow registration keeps the typing it had, so a flow stored with the value still loads, and it logs the '
    + 'verdict as a warning. No conversion is registered: the parse changes what the value computes. ADR-0032 / '
    + 'ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no date-text-call-value-run-may-fail or date-text-arithmetic-value-run-may-fail '
    + 'error on a flow value envelope. A stored flow carrying the shape still registers, logs the verdict as a '
    + 'warning, and keeps failing at that step on every row where the macro answers true until it is rewritten and '
    + 'published.',
  relevantWhen: { kind: 'stack-declares', keys: ['flows'] },
};
