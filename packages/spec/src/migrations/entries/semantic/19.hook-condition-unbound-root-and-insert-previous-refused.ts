// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the hook condition binding refusal (#33529): a
// hook `condition` that reads a root the condition gate does not bind (the
// acting user under any spelling, `vars`, `input`, …), or that reads
// `previous` unguarded on a hook whose events include an insert event, where
// the gate binds `previous` to `null`. Notice only: no key is removed and no
// D2 conversion exists, because where the decision moves (a guard, the hook
// body, an update-only hook) is a choice only the author can make.
export const entry: SemanticMigration = {
  id: 'hook-condition-unbound-root-and-insert-previous-refused',
  surface:
    'Two author-time errors, run by `os validate` / `lint` / `compile` / `build` (`expression-invalid` at '
    + '`hooks[N].condition`, also refused by the runtime publish gate on a `hook` write), on any target, '
    + '`object: \'*\'` included. (1) A hook `condition`, on any event, that reads a root other than `record` and '
    + '`previous`: `current_user`, `user`, `ctx`, `os`, `vars`, `input` or any other platform scope root; a name a '
    + 'comprehension macro or `cel.bind` binds is not judged inside its binding. (2) A hook whose `events` include '
    + '`beforeInsert` or `afterInsert` (and no read event, which the read-event rule judges) and whose `condition` '
    + 'reads `previous.<field>` or `previous[<key>]` outside a guard proving `previous` a row: `previous != null` '
    + 'or `has(previous.<field>)` as either operand of `&&`, `previous == null` as either operand of `||`, or the '
    + 'matching branch of `?:`. Not judged: `has(previous.<field>)` itself, an optional read (`previous.?<field>`, '
    + '`previous[?<key>]`), a test of `previous` itself, the same read on update and delete events, and a read that '
    + 'is an operand of an ordering, arithmetic or unary-minus operator (the null-guard rule judges it, for a column '
    + 'the object leaves nullable). `previous.<field> != null` is not a guard',
  replacement:
    'For the acting user: drop the condition and decide inside the hook body, which reads the user as `ctx.user`, '
    + 'or gate on a column the record carries (`record.owner_id`). For `previous` on a hook that also runs on update: '
    + 'guard it (`previous != null && previous.<field> …`, or `previous == null || …` to let inserts through); on a '
    + 'hook that runs on insert alone: drop the `previous` read and test `record`',
  reason:
    'The condition gate binds `record` and `previous` and nothing else, and binds `previous` to `null` on an insert. '
    + 'Any other root faulted with `Unknown variable`, and a `previous.<field>` read on an insert with `No such key`, '
    + 'and a hook condition that cannot be evaluated aborts the operation it gates, while validation and publish '
    + 'accepted both. Stored metadata is not rewritten or refused at boot. The next publish of a hook carrying such '
    + 'a condition is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error at a hook condition; a publish of every hook the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks'] },
};
