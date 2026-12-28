// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry for #44797 (ruling 8033782226): a delete empties a `set_null`
// link without asking the person for a right on the record that holds it. No D2
// conversion: the key is spelled as before, and only its author can say whether
// a reference was meant to stop the delete.
export const entry: SemanticMigration = {
  id: 'set-null-clear-asks-no-right-on-the-holder',
  surface:
    'A lookup, tree or user field whose deleteBehavior is set_null, written or left out: set_null is the default of an '
    + 'optional lookup and tree field',
  replacement:
    'Nothing to rewrite where an emptied link is right. Where a reference must stop the delete, write '
    + 'deleteBehavior: \'restrict\' on the field: the delete is then refused for everyone while a record points at it '
    + '(409 DELETE_RESTRICTED). Where a stored record may lose its link only in some states, write a validation '
    + 'rule on it: it judges every writer and still refuses the delete. A row-level check does so only when the '
    + 'person who deletes is one it applies to',
  reason:
    'Deleting a record empties the set_null links that point at it. That asked the deleting person for their own rights '
    + 'on each record that held such a link, so whether a delete went through depended on records the person could not '
    + 'see. The delete is now the only right asked: object and field permissions, a required capability, record '
    + 'sharing, edit access to the parent document and the row scope of a policy\'s using are not asked for the emptied '
    + 'link. A required link, a validation rule, an app hook, an approval that locks the record, the organization '
    + 'wall and a declared check that applies to the person who deletes still refuse it. cascade is unchanged.',
  acceptanceCriteria:
    'List the lookup, tree and user fields with set_null or with no deleteBehavior. For each, confirm that a person who '
    + 'may delete the referenced record may leave the record that points at it without its link. Write restrict on those '
    + 'that must keep it, and look first at links from another department\'s documents, such as an order line that a '
    + 'purchase order names. Then delete such a record as a person with no right on the holder: it goes through with '
    + 'set_null and answers 409 with restrict.',
};
