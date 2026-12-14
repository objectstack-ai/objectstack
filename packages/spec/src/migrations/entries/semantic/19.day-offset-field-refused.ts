// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// daysFromNow / daysAgo handed a field (#40826, maintainer ruling 7623573371):
// both are declared (int), the run hands no field over as an int (a
// number-valued one arrives as a double), and the call faulted on every row
// while the build passed it. A structured TODO, not a D2 conversion: the two
// rewrites both drop a fraction, which one the author keeps is theirs to pick,
// and a non-number field has no rewrite at all.
export const entry: SemanticMigration = {
  id: 'day-offset-field-refused',
  surface:
    'A CEL expression judged with the object\'s field types, at the record-scoped sites (formula field, '
    + 'validation rule, field requiredWhen / readonlyWhen / visibleWhen / uiReadonlyWhen / settledWhen, option '
    + 'visibleWhen, conditionalFormatting, field group visibleWhen, object uiReadonlyWhen, action visible / disabled '
    + '/ pressed and its notice visible, hook condition) and in the conditions of an automation.Flow that runs on a '
    + 'row of the object (a record trigger, or a time-relative sweep of it). The shape: daysFromNow or daysAgo '
    + 'whose one argument is a read of a declared field of the object: a number-valued one (number, currency, '
    + 'percent, rating, slider, progress, summary: daysFromNow(record.amount), daysAgo(previous.price), and in a '
    + 'flow condition the bare daysFromNow(amount)), or any other (daysFromNow(record.title), '
    + 'daysAgo(record.due_date), or a formula field, whose declared type does not say what it returns). Not the '
    + 'shape: an int literal (daysFromNow(30)), the field read through int() '
    + '(daysFromNow(int(record.amount))), addDays over the field, an expression over the field '
    + '(daysFromNow(record.amount + 1)), or a sharing rule condition, which compiles to a query filter',
  replacement:
    'For a number-valued field: daysFromNow(int(record.amount)) / daysAgo(int(record.amount)), or '
    + 'addDays(today(), record.amount) / addDays(today(), -record.amount); both drop any fraction of a day. For '
    + 'any other field: a whole number of days, an int literal (daysFromNow(30)) or a number read through int()',
  reason:
    'daysFromNow and daysAgo are declared (int), and the published contract says they take a whole number, so a '
    + 'fraction is refused at build; the literal spelling (daysFromNow(1.5)) already was. There is no integer '
    + 'field type: the run hands a number-valued field to the evaluator as a double, a whole value included, and '
    + 'any other field as its text, a boolean, a list, or (a formula field) whatever it computes, a number as a '
    + 'double, so the call found no overload and faulted on every row it '
    + 'was evaluated for: a formula field '
    + 'read null, a fail-closed rule refused every write, an advisory rule was skipped and a flow condition '
    + 'failed the run. The authoring type check leaves a number field untyped, so the call passed os validate '
    + 'and the publish door. It is now refused under the day-offset-number-field code, whose sentence names both '
    + 'rewrites, and for any other field under day-offset-field, the same at every site. '
    + 'ADR-0032 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no day-offset-number-field or day-offset-field finding; POST '
    + '/api/v1/packages/PKG/publish-drafts publishes the object, hook, action, page or flow; a rewritten formula '
    + 'field reads a date on GET /api/v1/data/OBJECT/ID where it read null.',
  relevantWhen: {
    kind: 'stack-declares',
    keys: ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'permissions', 'flows'],
  },
};
