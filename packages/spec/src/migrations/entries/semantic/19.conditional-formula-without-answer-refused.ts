// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Two kinds of formula were accepted beside `null` (and behind the engine's
// other rewrites) only because the engine lost their brackets, and answered
// another formula's value (#46989). A structured TODO, not a D2 conversion:
// what the author meant, or where a deep formula is best divided, is not recorded.
export const entry: SemanticMigration = {
  id: 'conditional-formula-without-answer-refused',
  surface:
    'A CEL expression the engine rewrites before it reads it: one with a condition that has null on one side '
    + '(record.ok ? VALUE : null, record.ok ? null : VALUE), or with has() over an indexed value '
    + '(has(record.rows[0].n)); at run time also one that compares a date field with today() or another date. At '
    + 'every site that takes CEL (formula field, stored computed field, default value, validation rule, field and '
    + 'option conditions, action visible / disabled / pressed, hook condition, sharing rule condition, flow '
    + 'condition). Two shapes. (1) A part that has no answer as written, which the check without field types '
    + 'refuses alone: a minus sign on a yes/no (-(record.a > record.b)), a length of time minus a moment (now() - '
    + '(duration("1h") - now())). (2) Brackets nested so deep that the formula fits the parser limit maxDepth (32) '
    + 'alone but not beside null, about 29 levels of record.t - (record.t - (...)). Not the shape: a formula with '
    + 'fewer levels, or one whose parts each have an answer',
  replacement:
    'For (1), write what the formula was meant to say: the comparison without the minus sign, !(record.a > '
    + 'record.b), or a number for each answer, record.a > record.b ? -1 : 0; for a moment, now() - duration("1h"). '
    + 'For (2), shorten the formula, or put a part of it into a formula field of its own and read that field '
    + '(record.ok ? record.t - record.part : null)',
  reason:
    'The engine printed the rewritten expression without some of its brackets, so shape (1) was read as another '
    + 'formula (-(record.a > record.b) as -record.a > record.b), and shape (2) as a sum without its brackets, and '
    + 'each answered a value the author did not write, with one warning in the log. The expression is now read '
    + 'with its brackets: shape (1) is refused in the words it gets without the condition, and shape (2) with '
    + 'cel-too-large. A stored formula field of either shape reads null and logs the fault, and a stored '
    + 'validation rule or condition of either shape faults on every record it is asked about. ADR-0032 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no invalid-cel and no cel-too-large finding on the expression; POST '
    + '/api/v1/packages/PKG/publish-drafts publishes the item that carries it; a rewritten formula field reads a '
    + 'value on GET /api/v1/data/OBJECT/ID where it read null.',
  relevantWhen: {
    kind: 'stack-declares',
    keys: ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'sharingRules', 'permissions', 'flows'],
  },
};
