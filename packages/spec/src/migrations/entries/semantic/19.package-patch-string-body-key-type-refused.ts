// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #39700 — the package edit door's string keys judged by type. A REST request
// body, never stored in stack metadata: there is no source for the chain to
// rewrite. The sibling of `package-patch-unread-body-key-refused`, whose
// surface is the unread keys; this one is the read keys' values.
export const entry: SemanticMigration = {
  id: 'package-patch-string-body-key-type-refused',
  surface:
    'the PATCH /api/v1/packages/:id request body — `name`, `description` or `version` (flat, or under '
    + 'the `manifest` wrapper) present with a value that is not a string (a number, null, an object, an '
    + 'array, a boolean)',
  replacement:
    'send `name`, `description` and `version` as strings, or leave the key out; an empty `description` '
    + 'string still clears the description',
  reason:
    'The door read those three keys only when they were strings and answered 200 for a body carrying '
    + 'any of them with another type, saving the keys beside it and dropping the rest without a word, so '
    + 'a caller that sent `{ "version": 2 }` beside a description believed the version was stored. It is '
    + 'now refused 400 VALIDATION_ERROR naming each such key and the type it got, and nothing is written. '
    + 'Nothing that was dropped was ever stored, so no stored row changes; what a caller owes is its request.',
  acceptanceCriteria:
    'Every PATCH /api/v1/packages/:id call the deployment\'s clients and scripts make sends `name`, '
    + '`description` and `version` as strings or not at all, and answers 200; none answers 400 '
    + 'VALIDATION_ERROR naming a body key that must be a string.',
};
