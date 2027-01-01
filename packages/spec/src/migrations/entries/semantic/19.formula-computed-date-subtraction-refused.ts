// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The computed spellings of formula-date-subtraction-refused (#47562). A structured
// TODO, not a D2 conversion: whether the author meant the days between, or hours, is
// not recorded, and the platform does not guess.
export const entry: SemanticMigration = {
  id: 'formula-computed-date-subtraction-refused',
  surface:
    'The expression of a formula field or of a stored computed field (data.Field.expression) whose whole value is one '
    + 'date minus another, where the formula computes one of the dates: with coalesce (today() - '
    + 'coalesce(record.due, record.start)), a ? : (today() - (record.open ? record.due : null)), a list and an index, '
    + 'the row of a macro or cel.bind. Both orders, and two computed date fields (coalesce(record.due, record.start) - '
    + 'coalesce(record.end, record.start)). Also a ? : of which each branch is such a subtraction or null, the '
    + 'subtraction of a plain field included (record.due == null ? null : today() - record.due). Not the shape: a '
    + 'condition that compares the difference (today() - coalesce(record.due, record.start) > duration("72h")), the '
    + 'difference under .getHours() and the like, or a formula with a branch that has a value',
  replacement:
    'daysBetween(a, b) for whole days: daysBetween(coalesce(record.due, record.start), today()) for the days since a '
    + 'date. For hours, parse the date and read the length of time: (now() - datetime(coalesce(record.due, '
    + 'record.start))).getHours()',
  reason:
    'No field holds a length of time. A date minus a date gives one, which a field reads as {} or as empty, and the '
    + 'runtime holds a date field as its text, so two of them fault. So the field was empty on every record, and only '
    + 'the server log said why. The same subtraction of a plain field was refused already; the check had no type for '
    + 'a date that the formula computes and accepted it. It is refused now under the same codes, date-duration-value '
    + 'and date-text-arithmetic. A stored row of this shape still loads and is served, and its field stays empty. '
    + 'ADR-0032 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no date-duration-value or date-text-arithmetic finding; POST '
    + '/api/v1/packages/PKG/publish-drafts publishes the object; the rewritten field reads a number on GET '
    + '/api/v1/data/OBJECT/ID where it read empty. To find the formulas already stored, read the records and then '
    + 'the server log: no line "formula field \'FIELD\' on \'OBJECT\' could not be evaluated" says that the whole value '
    + 'is a length of time. For a stored computed field, run os migrate stored-expressions '
    + '--changed --apply to fill the records that exist.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
