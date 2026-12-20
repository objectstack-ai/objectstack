// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The timestamp() spelling of record-site-date-number-ordering-refused (#40705):
// a datetime field read through timestamp() and ordered against a number field
// validated clean at every site, because the type check stopped at the call.
// A structured TODO, not a D2 conversion: which span or shifted date the author
// meant is not recorded, and the platform does not guess.
export const entry: SemanticMigration = {
  id: 'timestamp-call-number-field-ordering-refused',
  surface:
    'A CEL expression the type check reads against the fields of the object it is typed with, at every site '
    + 'record-site-date-number-ordering-refused names (formula field, validation rule, field requiredWhen / '
    + 'readonlyWhen / visibleWhen / uiReadonlyWhen / settledWhen, option visibleWhen, conditionalFormatting, field '
    + 'group visibleWhen, object uiReadonlyWhen, action visible / disabled / pressed and its notice visible, hook '
    + 'condition, sharing rule condition) and in automation.Flow conditions. The shape: timestamp() over a datetime '
    + 'field, or over text computed from one (timestamp(record.picked_up_at), timestamp(string(record.picked_up_at))), '
    + 'ordered (<, <=, >, >=) against a number field of the object (timestamp(record.picked_up_at) > record.amount, '
    + 'record.amount < timestamp(record.picked_up_at)), alone or beside a conjunct that draws a type-mismatch '
    + 'warning (record.title > 5 && timestamp(record.picked_up_at) > record.amount) or a date-text-ordering finding '
    + '(record.due_date > record.title && timestamp(record.picked_up_at) > record.amount). Not the shape: timestamp() against a timestamp, a date or '
    + 'now() (timestamp(record.picked_up_at) > timestamp(record.start_at)), equality, or timestamp() over a date-only '
    + 'field, which keeps its date-text-call refusal',
  replacement:
    'Compare the instant with an instant: timestamp(record.picked_up_at) > timestamp(record.start_at), or '
    + 'daysBetween(record.picked_up_at, today()) > record.amount for a span in whole days; at a sharing rule, which '
    + 'lowers no function call, compare the field itself with a date written as text '
    + '(record.picked_up_at > \'2026-01-01T00:00:00Z\')',
  reason:
    'The evaluator hands timestamp() the field\'s ISO-8601 text and gets a Timestamp, and no overload orders a '
    + 'Timestamp against a number, so timestamp(record.picked_up_at) > record.amount faults on every row (no such '
    + 'overload). A formula field reads null, a fail-closed rule refuses every write, an advisory rule is skipped, '
    + 'and a flow condition fails the run; a sharing rule condition never runs as CEL and cannot lower the call to '
    + 'a query filter at all. The authoring type check declares a datetime field a Timestamp, and timestamp() has '
    + 'no Timestamp overload, so the check stopped at the call before the ordering and the source passed os '
    + 'validate and the publish door; the literal spelling (timestamp(record.picked_up_at) > 5) was already '
    + 'refused as invalid CEL. Beside a conjunct that draws a type-mismatch warning or a date-text-ordering '
    + 'finding, the check answered that finding alone, where the field spelling (record.title > 5 && '
    + 'record.due_date > record.amount) is refused under date-number-ordering. It is now refused under the date-number-ordering code of each site '
    + '(date-number-ordering, -fail-closed, -fail-open, -run-fails, -run-may-fail). ADR-0032 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no date-number-ordering finding on an expression carrying the shape; POST '
    + '/api/v1/packages/PKG/publish-drafts publishes the object, hook, action, page, sharing rule or flow; a '
    + 'rewritten formula field reads a value on GET /api/v1/data/OBJECT/ID where it read null.',
  relevantWhen: {
    kind: 'stack-declares',
    keys: ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'sharingRules', 'permissions', 'flows'],
  },
};
