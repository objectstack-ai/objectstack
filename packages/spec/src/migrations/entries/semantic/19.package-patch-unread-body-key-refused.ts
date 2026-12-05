// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #39576 — the package edit door's closed body-key set. A REST request body,
// never stored in stack metadata: there is no source for the chain to rewrite.
export const entry: SemanticMigration = {
  id: 'package-patch-unread-body-key-refused',
  surface:
    'the PATCH /api/v1/packages/:id request body — any key other than name, description, version and '
    + 'dependencies (flat, or all under the `manifest` wrapper)',
  replacement:
    'send only name, description, version and dependencies; a package\'s metadata (a picklist '
    + 'extension, an object extension, any item) is saved as an item through '
    + 'PUT /api/v1/meta/<type>/<name>?package=<id>',
  reason:
    'The door read four keys and answered 200 for a body carrying any other, saving the four and '
    + 'dropping the rest without a word, so a caller that sent a key such as `picklistExtensions` '
    + 'believed it was stored. It is now refused 400 VALIDATION_ERROR naming every unread key. Nothing '
    + 'that was dropped was ever stored, so no stored row changes; what a caller owes is its request.',
  acceptanceCriteria:
    'Every PATCH /api/v1/packages/:id call the deployment\'s clients and scripts make sends only the four '
    + 'keys and answers 200; none answers 400 VALIDATION_ERROR naming an unread body key.',
};
