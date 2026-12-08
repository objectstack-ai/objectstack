// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// An equality between two different types no longer hides the type verdict of
// what follows it in the same expression (#38959): record.due_date ==
// record.title && record.due_date < record.notes is now refused or warned as
// record.due_date < record.notes alone is. A structured TODO, not a D2
// conversion: what the author meant by the comparison is not recorded.
export const entry: SemanticMigration = {
  id: 'cel-equality-ahead-of-a-mismatch-refused',
  surface:
    'A CEL expression the type check reads against the fields of the object it is typed with: a flow condition (a '
    + 'start node config.condition, edges[].condition, a decision node\'s config.conditions[].expression), a '
    + 'validation rule condition, a hook condition, a formula field expression, a field visibleWhen / settledWhen / '
    + 'uiReadonlyWhen, a '
    + 'field conditionalFormatting[].condition, a field group visibleWhen, an action visible / disabled / pressed, a '
    + 'sharing rule condition, the object uiReadonlyWhen. The shape: an equality (== or !=) between two different '
    + 'types (a date field and a text field, a text field and a number, a boolean field and a text literal, a date '
    + 'field and a number), also inside a macro ([record.title].exists(x, record.due_date == x)), and in the same '
    + 'expression, before or after it, a comparison or arithmetic the type check judges, or, as the condition of a '
    + 'ternary in a formula field, a branch that computes a duration: record.due_date == '
    + 'record.title && record.due_date < record.notes, record.title == 5 && record.due_date < record.notes, '
    + 'record.title == 5 && record.title > 5, record.due_date == record.title && record.due_date + 1 > 3, '
    + 'record.title != 5 && record.due_date - record.borrow_date > duration("1h"), record.title == 5 ? today() - '
    + 'record.due_date : today() - record.borrow_date. Before, the expression validated '
    + 'clean; now it takes the finding the second part takes alone (date-text-ordering, type-mismatch and its graded '
    + 'codes, date-number-ordering, date-arithmetic, date-text-arithmetic, date-duration-value), at the grade the '
    + 'site gives it. '
    + 'Not the shape: the equality alone, which stays clean; an equality beside a shape the run answers '
    + '(record.due_date == record.title && record.due_date < "2026-01-01"), which keeps its answer; a flow value '
    + 'envelope (an assignment value, a create_record / update_record fields.* value), whose verdict is unchanged',
  replacement:
    'Write the second part as it would pass alone: parse a date field\'s text before ordering it against text '
    + '(record.due_date < date(record.notes)), compare text with text and numbers with numbers, and use '
    + 'daysBetween(a, b) / addDays(d, n) for date arithmetic',
  reason:
    'The type check reported one finding per expression, the first fault it met, and an equality between two '
    + 'different types was a fault it does not report, because the run answers such an equality. So whatever '
    + 'followed the equality went unjudged and the expression published, and an ordering of a date field against a '
    + 'text field, a text field ordered against a number, date arithmetic against a number, or a formula branch '
    + 'computing a duration (which a field cannot hold) after it was not refused, though each is refused on its own. The check now reaches past such an equality, and the equality '
    + 'itself is still never judged. ADR-0032 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no date-text-ordering, type-mismatch, date-number-ordering, date-arithmetic, '
    + 'date-text-arithmetic or date-duration-value error on an expression carrying the shape, and POST /api/v1/packages/PKG/publish-drafts publishes it. A stored '
    + 'flow carrying the shape in a condition still registers (registerFlow logs it as an advisory) until it is '
    + 'rewritten and published; no flow value envelope verdict changes.',
  relevantWhen: {
    kind: 'stack-declares',
    keys: ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'sharingRules', 'permissions', 'flows'],
  },
};
