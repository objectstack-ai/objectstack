// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Maintainer ruling of 2026-12-30, record 8225076449, on objectstack#47162:
// application code does not change a roll-up. No key is added or removed, so
// there is no tombstone and no D2 conversion: only the author can name the
// field of its own that the other number belongs in. The citations live here,
// not in the printed guidance, which carries no tracker number.
export const entry: SemanticMigration = {
  id: 'application-code-roll-up-update-not-stored',
  surface:
    'An update by a hook, a flow, an action or a job that sends a value for a field declared `type: \'summary\'` (a '
    + 'roll-up): an `update_record` step, an update through `ctx.api` or an action\'s `ctx.engine`, and what a '
    + '`beforeUpdate` hook assigns to the field on `ctx.input`. It holds with `runAs: \'system\'` and with `sudo()` too',
  replacement:
    'Take the roll-up out of the write. For another number, such as a total with tax, declare a field of its own with an '
    + '`expression` that reads the roll-up: `with_tax: Field.number({ expression: \'record.total * 1.1\' })`. The engine '
    + 'computes it each time the total moves',
  reason:
    'A roll-up is computed by the engine from its child rows. A person\'s update never stored one, but application code '
    + 'with a system context did, and so did a `beforeUpdate` hook: the total stayed different from the sum of the '
    + 'children, and every total above it was wrong too, until the next change of a child. The value is now dropped, the '
    + 'other fields of the write are stored, and a write with `strictReadonlyWrites` is refused. A value sent through an '
    + 'update is reported in `droppedFields` and in the log; one that a `beforeUpdate` hook assigns to `ctx.input` is '
    + 'not. A create, the engine\'s own recompute and a historical import that the platform runs still store a value. '
    + 'There is no mechanical rewrite: only the author knows which number was meant',
  acceptanceCriteria:
    '`os validate` reports no `flow-update-summary-field`, `hook-api-update-summary-field` or '
    + '`action-api-update-summary-field` warning. No `beforeUpdate` hook assigns a roll-up field on `ctx.input`: no '
    + 'build check reads that one, so search the hooks for the names of the roll-up fields. The log carries no line that '
    + 'says a roll-up was dropped from a hook, a flow, an action or a job.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks', 'flows', 'actions', 'objects', 'jobs'] },
};
