// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The record-scoped half of flow-condition-date-number-ordering-refused (#40542,
// ruling 7592589433): the sites that entry left unjudged now refuse a date
// ordered against a number, and every site refuses date arithmetic against a
// number field. A structured TODO, not a D2 conversion: which span or shifted
// date the author meant is not recorded, and the platform does not guess.
export const entry: SemanticMigration = {
  id: 'record-site-date-number-ordering-refused',
  surface:
    'Record-scoped CEL expressions judged with the object\'s field types: data.Field.expression of a formula '
    + 'field, objects[].validations / objectExtensions[].validations conditions (error, warning and info '
    + 'severity), a field\'s requiredWhen / readonlyWhen / visibleWhen / uiReadonlyWhen / settledWhen, an option '
    + 'visibleWhen, a '
    + 'field conditionalFormatting[].condition, a field group visibleWhen, the object uiReadonlyWhen, an action '
    + 'visible / disabled / pressed and its notice visible (on an object, standalone or on a page), a hook condition, '
    + 'and a sharing rule condition (which compiles to a query filter). The shape: '
    + 'a date or datetime field ordered (<, <=, >, >=) against a number, a number literal '
    + '(record.due_date > 5) or a number field of the object (record.due_date > record.amount, '
    + 'record.amount < record.due_date, or an expression over one, record.due_date > record.amount * 2), read '
    + 'as record.FIELD or record[\'FIELD\']; and, at those sites and in automation.Flow conditions, a date or '
    + 'datetime field in arithmetic (+, -) with a number field (record.due_date + record.amount > 0, '
    + 'record.due_date - record.amount). Also today() or now() ordered against a number field. Not the shape: an '
    + 'ordering against a date or a date text (record.due_date > today(), record.due_date > \'2026-01-01\'), '
    + 'equality, daysBetween / addDays / daysFromNow over the field, or dyn(...) on either side',
  replacement:
    'daysBetween(a, b) for the whole days from one date to another (daysBetween(record.due_date, today()) > '
    + 'record.amount for more than that many days past due), or compare the date with a date: daysFromNow(n) / '
    + 'addDays(d, n) shift one (record.due_date < addDays(today(), int(record.amount)) for a date earlier than '
    + 'that many days from now)',
  reason:
    'The evaluator holds a date field as its YYYY-MM-DD text and a datetime field as its ISO-8601 instant text '
    + 'at every record-scoped site, as a flow run does, and no overload orders that text, a Timestamp or a '
    + 'Duration against a number or adds a number to it, so record.due_date > 5 and record.due_date + '
    + 'record.amount fault on every row (no such overload). A formula field reads null, a display condition (a '
    + 'visibleWhen, uiReadonlyWhen or conditionalFormatting condition, an action visible / disabled / pressed) '
    + 'answers the fixed direction its kind takes on a fault whatever the record holds (a field visibleWhen shows '
    + 'the field, a field group visibleWhen hides the group, a uiReadonlyWhen locks the field, an action visible '
    + 'hides the action and disabled disables it, and the console form can refuse to submit), with no server '
    + 'refusal, a fail-closed rule '
    + '(an error validation, requiredWhen / readonlyWhen, an option visibleWhen, a hook condition) refuses '
    + 'every write, and an advisory rule is skipped on every write. A sharing rule condition never runs as CEL: '
    + 'it compiles to a query filter, and the driver reads a number compared with a date column as epoch '
    + 'milliseconds: a small number such as 5 is read as 1 January 1970, so > matches every row dated after it and '
    + '< every row dated before it; a number field there compiles to a comparison of two columns stored as different classes, which the SQL '
    + 'driver refuses when the rule runs. The authoring type check asked for the '
    + 'ordering only at flow conditions and left a number field untyped, so these passed os validate and the '
    + 'publish door (at a sharing rule, the ordering against a number literal; one against a number field was '
    + 'already refused by os validate as a cross-class comparison, a check the publish door does not run for a sharing '
    + 'rule). They are now refused under date-number-ordering (a formula field or a display condition), '
    + 'date-number-ordering-fail-closed and date-number-ordering-fail-open, and the arithmetic under the '
    + 'date-arithmetic codes of each site; a flow condition\'s record.due_date + record.amount > 0 now names '
    + 'the + it faults on. There is no mechanical rewrite: whether the author meant a span in days or a '
    + 'shifted date is a judgement about the expression; at a sharing rule, which lowers no function call, the '
    + 'rewrite is a date written as text (record.due_date > \'2026-01-01\'). ADR-0032 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no date-number-ordering, date-number-ordering-fail-closed or '
    + 'date-number-ordering-fail-open finding, and no date-arithmetic finding over a number field; POST '
    + '/api/v1/packages/PKG/publish-drafts publishes the object, hook or flow; each rewritten formula field '
    + 'reads a value on GET /api/v1/data/OBJECT/ID where it read null, and a write the rewritten rule should '
    + 'let through is no longer refused.',
  relevantWhen: {
    kind: 'stack-declares',
    keys: ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'sharingRules', 'permissions', 'flows'],
  },
};
