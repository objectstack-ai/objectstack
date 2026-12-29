// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The rest of the date shapes that fault on every row (#46195): an operator
// handed a moment, a length of time or a date's text beside an operand it has
// no overload for. A structured TODO, not a D2 conversion: which span or date
// the author meant is not recorded, and the platform does not guess.
export const entry: SemanticMigration = {
  id: 'datetime-arithmetic-without-overload-refused',
  surface:
    'A CEL expression the type check reads against the fields of the object it is typed with, at every site '
    + 'record-site-date-number-ordering-refused names (formula field, validation rule, field requiredWhen / '
    + 'readonlyWhen / visibleWhen / uiReadonlyWhen / settledWhen, option visibleWhen, conditionalFormatting, field '
    + 'group visibleWhen, object uiReadonlyWhen, action visible / disabled / pressed and its notice visible, hook '
    + 'condition, sharing rule condition) and in automation.Flow conditions. The shape: an arithmetic operator (+, -, '
    + '*, /, %) or an ordering (<, <=, >, >=) whose two operands are a date or datetime field, a moment (now(), '
    + 'today(), datetime(...)), a length of time (duration(...), one moment minus another), a sum of date fields or a '
    + 'number, in a pairing CEL has no operation for: a length of time ordered against a moment (now() - '
    + 'record.start_at < now()), a sum of two date fields ordered against a number, a moment or a length of time '
    + '(record.start_at + record.end_at > 5), a date field ordered against a length of time (record.start_at > '
    + 'duration(\'1h\')). It is the shape behind a guard or in a branch too (record.done && now() - record.start_at < '
    + 'now()): no row that reaches the operator gets an answer, but a condition where &&, || or ? : decided '
    + 'without that operator answered on those rows until now. So is a label that reads a date field, joined to a number (\'Due \' + record.due '
    + '+ \' \' + record.amount). One shape is refused though some rows answered it: a ? : whose branches are '
    + 'both dates, one of them a sum, plus or minus a length of time ((record.done ? record.start_at + '
    + 'record.end_at : record.start_at) + duration(\'1h\')); a row that holds the date as an instant answered in the '
    + 'other branch. Not the shape: a length of time against a length of time (now() - record.start_at > '
    + 'duration(\'24h\')), a date against a date, equality and in, or an operand whose type is not known (dyn(...), '
    + 'a flow variable, a lookup)',
  replacement:
    'Compare a length of time with a length of time: now() - record.start_at > duration(\'24h\'); count whole days: '
    + 'daysBetween(record.start_at, record.end_at) > 5; or compare a date with a date: record.start_at < '
    + 'addDays(now(), -1). In a label, write the number as text: string(record.amount). At a sharing rule, which lowers no function call, compare the field itself with a date '
    + 'written as text (record.start_at > \'2026-01-01T00:00:00Z\')',
  reason:
    'CEL has no operation for the pairing, so the expression faults on every row that reaches it (no such overload; '
    + 'the one exception is named above), '
    + 'whether the row holds the date as text, as an instant or as null. A formula field reads null, a fail-closed '
    + 'rule refuses every write, an advisory rule is skipped, and a flow condition fails the run. The type check '
    + 'refused a date against a number and arithmetic on a date\'s text, and stopped there, so these passed os '
    + 'validate, os build and the publish door. They are now refused under the date-operand-mismatch code of each '
    + 'site (date-operand-mismatch, -fail-closed, -fail-open, -run-fails, -run-may-fail), whose message names the '
    + 'operand types. ADR-0032 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no date-operand-mismatch finding on an expression carrying the shape; POST '
    + '/api/v1/packages/PKG/publish-drafts publishes the object, hook, action, page, sharing rule or flow; a '
    + 'rewritten formula field reads a value on GET /api/v1/data/OBJECT/ID where it read null.',
  relevantWhen: {
    kind: 'stack-declares',
    keys: ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'sharingRules', 'permissions', 'flows'],
  },
};
