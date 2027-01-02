// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of a write the reference check now refuses
// (objectstack#48372): one that hands a record to a person who may not read
// its object. No conversion: whether that person should be able to read it,
// or somebody else should own it, is the author's to say.
export const entry: SemanticMigration = {
  id: 'owner-who-cannot-read-refused',
  surface:
    'A write of `owner_id` that runs with a user\'s rights, in app automation: a hook or action body '
    + '(`ctx.api.object(NAME).insert / update`), and a `create_record` or `update_record` node of a flow with '
    + '`runAs: \'user\'`, where the owner it names is somebody other than that user',
  replacement:
    'Give the person a permission set that reads the object, or name an owner who holds one. Where the app assigns the '
    + 'owner whatever that person may read, which is the system\'s own assignment, write it with system rights: a flow '
    + 'with `runAs: \'system\'`, a hook with `runAs: \'system\'`, or `ctx.api.sudo()`. A `before` hook that sets another '
    + '`owner_id` on the record being saved needs no change',
  reason:
    'The write was accepted, and the record waited with a person who was answered 403 when they opened it; nobody was '
    + 'told. It now answers `400 VALIDATION_FAILED` with the field code `reference_owner_cannot_read` on `owner_id`, on '
    + 'every object and at every door. The question is the right to read the object, never whether the person sees that '
    + 'one record today. Stored records are not judged, also when their owner loses the right later',
  acceptanceCriteria:
    'For each hook, action and user-run flow that names an owner: run it with an owner who holds no read on the object '
    + 'and see the refusal handled, or the system-rights form store that owner; run it with an owner who may read the '
    + 'object and see the record change hands.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks', 'actions', 'objects', 'flows'] },
};
