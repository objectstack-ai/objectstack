// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A whole number written first with a decimal is typed by its value since 19.1.0
// (#46986), so the check also accepted it where no number fits (#47061). A structured
// TODO, not a D2 conversion: string(...) changes what the formula gives.
export const entry: SemanticMigration = {
  id: 'cel-decimal-beside-text-refused',
  surface:
    'A CEL expression at every site that takes CEL (formula field, stored computed field, default value, validation '
    + 'rule, field and option conditions, action visible / disabled / pressed, hook condition, flow condition, '
    + 'a value a flow step sets) that computes a whole number first with a decimal and then uses the result where no number '
    + 'fits: joined to a text (\'N-\' + 3 * 1.5), in arithmetic with or ordered against a text, a yes/no, a date, a '
    + 'length of time or a list '
    + '(today() + 3 * 1.5), as the condition of ? : (1 + 2.5 ? 2 : 1) or under !. The decimal is a literal, or a call '
    + 'that gives one (double(record.n), abs(record.n)). Not the shape: the same in a branch of ? :, in a side of && '
    + 'or ||, or in a macro, where some record does not read it; a list of such numbers joined to another list '
    + '([3 * 1.5] + [2]); an expression with no whole number first with a decimal (3 * record.n). A sharing rule '
    + 'condition and a row rule were refused with it in 19.1.0 too, for a query filter has no arithmetic',
  replacement:
    'Write the number as text, \'N-\' + string(3 * 1.5), or compare it to get a condition, 1 + 2.5 > 0 ? 2 : 1',
  reason:
    'The expression faults on every record. A formula field reads null, a fail-closed rule refuses every write and a '
    + 'flow fails at the step that reads it. 19.0 refused it. 19.1.0 began to read such a result by its value, and accepted '
    + 'this shape with it. With the decimal first (\'N-\' + 1.5 * 3) it was refused throughout. It is refused again, '
    + 'as invalid-cel. A stored flow with it in a condition or in a value is not registered at the next start, so '
    + 'none of its runs start, also a run that never reached that step and ended well in 19.1.0. A stored hook still '
    + 'refuses each operation it guards, now answered 500 in place of 400, and the start logs the hook by name. Every '
    + 'other stored item loads and answers as in 19.1.0. ADR-0032 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no invalid-cel finding on the expression; POST '
    + '/api/v1/packages/PKG/publish-drafts publishes the item that carries it; a rewritten formula field reads a '
    + 'value on GET /api/v1/data/OBJECT/ID where it read null. For stored flows, os migrate meta --stored lists no '
    + 'registerFlow TODO (it exits 0 also with one, so read the list), and the boot log has no "[Automation] failed '
    + 'to register flow". For stored hooks, the boot log has no "condition formula failed to compile".',
  relevantWhen: {
    kind: 'stack-declares',
    keys: ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'sharingRules', 'permissions', 'flows'],
  },
};
