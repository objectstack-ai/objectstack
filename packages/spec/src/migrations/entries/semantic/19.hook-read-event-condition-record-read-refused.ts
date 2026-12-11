// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the read-event hook condition refusal (#33529):
// a hook whose `events` include `beforeFind` or `afterFind` and whose
// `condition` reads `record.<field>`, `previous.<field>` or a bare field of
// its object. Notice only: no key is removed and no D2 conversion exists,
// because moving the decision into the hook body is a choice only the author
// can make.
export const entry: SemanticMigration = {
  id: 'hook-read-event-condition-record-read-refused',
  surface:
    'One author-time error, run by `os validate` / `lint` / `compile` / `build` (`expression-invalid` at '
    + '`hooks[N].condition`, also refused by the runtime publish gate on a `hook` write): a hook whose `events` '
    + 'include `beforeFind` or `afterFind` and whose `condition` reads `record.<field>`, `previous.<field>` or a bare '
    + 'name its object declares as a field. A condition on a write event, or a read-event condition that reads no '
    + 'record, is not judged',
  replacement:
    'Drop the condition and decide inside the hook body, which reads the request (`ctx.input`) and the reader '
    + '(`ctx.user`); for a hook on a read event and a write event, move the read event into a hook of its own and '
    + 'keep the condition on the write event',
  reason:
    'A read event carries no record: the condition gate binds no row as `record` and no `previous` there, so such a '
    + 'condition rejected every read it gated at run time (and a `has(record.<field>)` test was always false, so the '
    + 'hook never ran), while validation and publish accepted it. Stored metadata is not rewritten or refused at '
    + 'boot. The next publish of a hook carrying such a condition is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error at a read-event hook condition; a publish of every hook the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks'] },
};
