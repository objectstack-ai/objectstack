// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the read-event hook condition refusal (#33529):
// a hook whose `events` include `beforeFind` or `afterFind` and whose
// `condition` reads `previous` or a member of `record` other than the read's
// request (`record.ast`, `record.options`), which the condition gate binds as
// `record` on a read event. Notice only: no key is removed and no D2
// conversion exists, because moving the decision into the hook body is a
// choice only the author can make.
export const entry: SemanticMigration = {
  id: 'hook-read-event-condition-record-read-refused',
  surface:
    'One author-time error, run by `os validate` / `lint` / `compile` / `build` (`expression-invalid` at '
    + '`hooks[N].condition`, also refused by the runtime publish gate on a `hook` write): a hook whose `events` '
    + 'include `beforeFind` or `afterFind` and whose `condition` reads `record.<field>` or `previous` (a member or '
    + 'the bare root), on any target, `object: \'*\'` included. Exempt: `record.ast` and `record.options`, the '
    + 'read\'s request the condition gate binds as `record` on a read event. A bare name was already refused; on a '
    + 'read event its finding no longer prescribes the `record.<field>` spelling, except for a bare `ast` or '
    + '`options`, where it prescribes `record.ast` / `record.options`. On a hook whose every event is a read event '
    + 'the null-guard finding no longer joins this refusal. A condition on a write event, or a read-event condition '
    + 'that reads neither a record field nor `previous`, is not judged',
  replacement:
    'Drop the condition and decide inside the hook body, which reads the request (`ctx.input`) and the reader '
    + '(`ctx.user`); for a hook on a read event and a write event, move the read event into a hook of its own and '
    + 'keep the condition on the write event',
  reason:
    'A read event carries no row: the condition gate binds the read\'s request (`{ ast, options }`) as `record` and '
    + 'leaves `previous` unbound, so a `record.<field>` or `previous` read faulted and rejected every read it gated at '
    + 'run time (and a `has(record.<field>)` test was always false, so the hook never ran), while validation and '
    + 'publish accepted it. A read of `record.ast` or `record.options` evaluates against the request, and this rule '
    + 'leaves it to the field-existence check, unchanged: that check accepts it on `object: \'*\'` and reads it as an '
    + 'unknown field on a named target. Stored metadata is not rewritten or refused at boot. The next publish of a hook carrying such a '
    + 'condition is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error at a read-event hook condition; a publish of every hook the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks'] },
};
