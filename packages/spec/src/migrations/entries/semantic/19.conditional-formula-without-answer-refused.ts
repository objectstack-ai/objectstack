// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A formula with no answer as written was accepted beside `null` (and behind the
// engine's other rewrites) only because the engine lost its brackets, and answered
// another formula's value (#46989). A structured TODO, not a D2 conversion: what
// the author meant is not recorded.
export const entry: SemanticMigration = {
  id: 'conditional-formula-without-answer-refused',
  surface:
    'A CEL expression the engine rewrites before it reads it: one with a condition that has null on one side '
    + '(record.ok ? VALUE : null, record.ok ? null : VALUE), or with has() over an indexed value '
    + '(has(record.rows[0].n)); at run time also one that compares a date field with today() or another date. At '
    + 'every site that takes CEL (formula field, stored computed field, default value, validation rule, field and '
    + 'option conditions, action visible / disabled / pressed, hook condition, sharing rule condition, flow '
    + 'condition). The shape is a part that has no answer as written, which the check without field types refuses '
    + 'alone: a minus sign on a yes/no (-(record.a > record.b)), a length of time minus a moment (now() - '
    + '(duration("1h") - now())). Not the shape: a formula whose parts each have an answer',
  replacement:
    'Write what the formula was meant to say: the comparison without the minus sign, !(record.a > '
    + 'record.b), or a number for each answer, record.a > record.b ? -1 : 0; for a moment, now() - duration("1h")',
  reason:
    'The engine printed the rewritten expression without some of its brackets, so this shape was read as another '
    + 'formula (-(record.a > record.b) as -record.a > record.b) and answered a value the author did not write, with '
    + 'one warning in the log. The expression is now read with its brackets, and this shape is refused in the words '
    + 'it gets without the condition. A stored formula field of this shape reads null and logs the fault, a stored '
    + 'validation rule faults on every record it is asked about, and a flow with such a condition is not '
    + 'registered. ADR-0032 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no invalid-cel finding on the expression; POST '
    + '/api/v1/packages/PKG/publish-drafts publishes the item that carries it; a rewritten formula field reads a '
    + 'value on GET /api/v1/data/OBJECT/ID where it read null.',
  relevantWhen: {
    kind: 'stack-declares',
    keys: ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'sharingRules', 'permissions', 'flows'],
  },
};
