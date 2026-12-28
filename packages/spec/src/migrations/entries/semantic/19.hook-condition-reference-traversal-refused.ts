// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The authoring half of the hook condition gate's fail-loud rule (#4775) for one
// shape: a hook `condition` that reads THROUGH a reference field. The runtime
// already refuses every write such a condition reaches with the reference set;
// what moved is that `os validate` and the publish doors now say so first.
// Notice only: no key is removed and no D2 conversion exists — see `reason`.
export const entry: SemanticMigration = {
  id: 'hook-condition-reference-traversal-refused',
  surface:
    'One author-time error, run by `os validate` / `lint` / `compile` / `build` (`expression-invalid` at '
    + '`hooks[N].condition`, located `hook \'H\' (O) condition`), also refused by the runtime publish gate on a '
    + '`hook` write and in a `publish-drafts` batch: a hook with a write event whose `condition` reads THROUGH a '
    + 'reference field of a named target — a declared `lookup`, `master_detail`, `user` or `tree` field, or an '
    + 'injected one (`owner_id`, `created_by`, `updated_by`, `organization_id`, `owning_business_unit_id`) — on '
    + 'the `record` or `previous` root, in any spelling (`record.parent.name`, `record.parent.?name`, '
    + '`record.parent[\'name\']`, `has(record.parent.name)`). A read of the reference as a value '
    + '(`record.parent == \'acc_1\'`, `record.parent != null`) is not judged, nor is a hook on read events '
    + 'only. A hook on `object: \'*\'` (alone or listed beside named targets) is judged against the injected '
    + 'reference columns every object carries (located `hook \'H\' (*) condition`); its read through a reference '
    + 'only some object declares is not judged. The publish gate also refuses the `object` write that makes a '
    + 'field a reference while a live hook of the same package reads through it, with this finding located on '
    + 'the hook (`hooks.H.condition`)',
  replacement:
    'Gate on a column the hook\'s object declares (copy the related value onto it), or compare the reference '
    + 'itself (`record.parent == \'acc_1\'`, it holds the id). To decide on the related record, drop the '
    + 'condition and read that record in the hook\'s handler (a sandboxed body reads it through '
    + '`ctx.api.object(\'TARGET\')` with the `api.read` capability), returning early when it does not match. '
    + 'A check that refuses the write belongs in a `validations[]` `script` rule, which reads one hop '
    + 'through a reference',
  reason:
    'The hook condition gate binds the record as written and `previous`, and loads no related record: only a '
    + '`validations[]` rule\'s `condition` / `when` and a formula field read one hop through a reference. A '
    + 'reference field there holds the related record\'s bare id, so the read faulted with `No such key` and, '
    + 'since a condition that cannot be evaluated aborts the operation, the engine refused every create and '
    + 'update that set the reference — a declared lookup and the injected `owner_id` alike — while '
    + '`os validate` and both publish doors accepted the hook. Hydrating hook conditions would be a capability '
    + 'of its own and is not done here. ⚠️ No D2 conversion: whether the decision moves into a stored column, '
    + 'the handler or a validation rule depends on what the author meant. Stored metadata is not rewritten or '
    + 'refused at boot; the next publish of a hook carrying such a condition is refused with the fix named. An '
    + '`object` write is refused only for a hook it newly breaks: a hook already broken before it stays its own '
    + 'to fix, and a hook repaired in the same package publish is judged as repaired.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error naming `a hook condition never reads the related record`; '
    + 'a publish of every hook the package carries succeeds; a write that sets the reference runs the hook '
    + 'instead of being refused with `HookConditionError`.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks'] },
};
