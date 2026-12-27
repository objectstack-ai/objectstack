// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the unguarded request read refusal (#43494): a
// hook whose `events` include `beforeFind` or `afterFind` and whose
// `condition` reads an optional member of the read's request with no presence
// test. Notice only: no key is removed and no D2 conversion exists, because
// whether the hook skips or runs on a read that left the member out is the
// author's choice.
export const entry: SemanticMigration = {
  id: 'hook-read-event-condition-optional-request-member-unguarded-refused',
  surface:
    'One author-time error, run by `os validate` / `lint` / `compile` / `build` (`expression-invalid` at '
    + '`hooks[N].condition`, also refused by the runtime publish gate on a `hook` write): a hook whose `events` '
    + 'include `beforeFind` or `afterFind` and whose `condition` reads an optional member of the read\'s request '
    + '(`record.ast.<member>`, `record.options`, `record.options.<member>`, or anything nested in one) with no test '
    + 'that it is set, on any target, `object: \'*\'` included. A `!= null` test is not one. `has(...)` proves the '
    + 'member it names and no step before it, so `has(record.options.limit)` alone is refused too. Exempt: '
    + '`record.ast` and `record.ast.object`, which every read has, and an optional read (`record.ast.?limit`)',
  replacement:
    '`has(record.ast.limit) && record.ast.limit > 1000`, one `has(...)` for each optional step: '
    + '`has(record.options) && has(record.options.limit) && record.options.limit > 1000`',
  reason:
    'The request is sparse: a member the read did not set is absent, not null, and `record.options` itself is absent '
    + 'on a read made with no options. Reading an absent member faults with `No such key`, a `!= null` test included, '
    + 'and a condition that faults rejects the read it gates, so such a hook made ordinary reads of its object fail '
    + 'at run time while validation and publish accepted it. Stored metadata is not rewritten or refused at boot. '
    + 'The next publish of a hook carrying such a condition is refused with the guard named.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error at a read-event hook condition; a publish of every hook the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks'] },
};
