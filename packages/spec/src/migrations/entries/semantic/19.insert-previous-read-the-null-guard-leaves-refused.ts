// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the insert-time `previous` read the null-guard
// rule leaves unjudged (#41996, #42000): on a hook condition, an ordering,
// arithmetic or unary-minus operand `previous.<field>` the null guard does not
// report (a required or defaulted column, or a hook on `object: '*'` or an
// undeclared object, where it has no column index); on a validation rule that
// runs on insert, every unguarded `previous` read. The sequel of
// `hook-condition-unbound-root-and-insert-previous-refused`. Notice only: no
// key is removed and no D2 conversion exists, because where the read moves (a
// guard, an update-only rule or hook, a `record` test) is the author's choice.
export const entry: SemanticMigration = {
  id: 'insert-previous-read-the-null-guard-leaves-refused',
  surface:
    'Two author-time errors, run by `os validate` / `lint` / `compile` / `build` (`expression-invalid`), and by the '
    + 'runtime publish gate. (1) At `hooks[N].condition`, on a hook whose `events` include `beforeInsert` or '
    + '`afterInsert` and no read event, on any target (`object: \'*\'` and an object the stack does not declare '
    + 'included): a `previous.<field>` or `previous[<key>]` read that is an operand of an ordering, arithmetic or '
    + 'unary-minus operator, outside a guard proving `previous` a row, where the null-guard rule does not refuse it '
    + '(a `required` or defaulted column, a column it has no index for). Before, only the other reads were judged. '
    + '(2) At `objects[N].validations[M]` (and an `objectExtensions` entry\'s), on a rule whose `events` include '
    + '`insert` (the default): a `previous.<field>` or `previous[<key>]` read in its `condition`, a conditional '
    + 'rule\'s `when` or a nested branch, outside a guard proving `previous` a row (`previous != null` or '
    + '`has(previous.<field>)` as either operand of `&&`, `previous == null` as either operand of `||`, the matching '
    + 'branch of `?:`, or an enclosing conditional whose `when` proves it on the branch taken). Not judged: an '
    + 'optional read, a test of `previous` itself, a rule on `update` alone, and an ordering operand the null-guard '
    + 'rule already refuses (one finding per read). `previous.<field> != null` is not a guard',
  replacement:
    'On a hook or rule that also runs on update: guard the read (`previous != null && previous.<field> …`, or '
    + '`previous == null || …` to let inserts through). On one that runs on insert alone: drop the `previous` read '
    + 'and test `record`, or move the rule to `events: [\'update\']` and the hook to `beforeUpdate` / `afterUpdate`',
  reason:
    'The hook condition gate and the rule validator both bind `previous` to `null` on an insert, so the read faults '
    + 'with `No such key`: a hook condition that cannot be evaluated aborts the insert, an `error` rule rejects it as '
    + 'unevaluable, an advisory rule is skipped. Validation and publish accepted both, because the null-guard rule '
    + 'judges only a column the object leaves nullable. Stored metadata is not rewritten or refused at boot. The '
    + 'next publish of a hook or object carrying such a read is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error naming a `previous` read on an insert; a publish of every hook '
    + 'and object the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks', 'objects', 'objectExtensions'] },
};
