// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// `required` on the `id` of an external object was accepted and never held. A
// semantic entry and not a conversion: whether the callers of such an object
// send a key, or rely on the one the platform made, is not in the stack.
export const entry: SemanticMigration = {
  id: 'external-id-required-held-on-create',
  surface:
    'An object with an `external` block whose field `id` declares `required: true` and is not `readonly`. Such a '
    + 'declaration was accepted before and had no effect.',
  replacement:
    'Send the key of the remote table as `id` on every create, and bring it in every row of a file import that makes '
    + 'records. Where the platform\'s own id or a number the database makes is the right key, remove `required` from `id`.',
  reason:
    'A create without an `id` in such an object stored a key the platform made up, for example a random text as an '
    + 'order number in a table that is not the platform\'s, or failed in the database. It is now refused with 400 '
    + 'VALIDATION_FAILED, code `required` on the field `id`, before anything is sent to the database; `null` and an '
    + 'empty text count as none. An import makes no id for such a row and reports the same reason. An update is not '
    + 'asked for it, and an object the platform stores is not affected.',
  acceptanceCriteria:
    'Every flow, hook, action, form and integration that creates a record of such an object sends an `id`: one create '
    + 'through each of them answers 201 and the remote table holds the key that was sent. A create without one answers '
    + '400 and names `id`.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
