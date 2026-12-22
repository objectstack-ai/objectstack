// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// An accept-set narrowing of the metadata door: deleting a position or a
// permission set that stored assignments still name. No D2 conversion: which
// assignments to remove is an administrator's call. No `relevantWhen`: the rows
// are a deployment's data, which no question over the stack can prove absent.
export const entry: SemanticMigration = {
  id: 'delete-of-a-held-position-or-set-refused',
  surface:
    'the metadata door, where it removes the last definition of a position or a permission set (a delete, and a commit '
    + 'revert that removes the item) while sys_user_position or sys_user_permission_set rows, a pending invitation, or '
    + 'for a permission set a position that hands it out, still carry the name',
  replacement:
    'Remove the assignments first (Setup\'s delete dialog offers to do both), cancel the pending invitations, and take a '
    + 'permission set out of the positions that hand it out; then delete. Or deactivate the item instead: it then grants '
    + 'nothing and keeps its holders. To rename a held position, publish the new one with the old name in renamedFrom '
    + 'first, then delete the old one: the delete moves its holders. The refusal is 409 RESOURCE_CONFLICT with nothing deleted. A commit revert answers '
    + 'its result instead: the refused item is in failed[] and the commit\'s other items are reverted.',
  reason:
    'An assignment names its position, and a grant its permission set, by name, so a definition is removed only once no '
    + 'assignment carries its name. Resetting a customized item to the version its app ships, discarding a draft, '
    + 'uninstalling or upgrading an app and moving an item into a package are unchanged. Not convertible: which rows to '
    + 'remove is an administrator\'s call. ADR-0087.',
  acceptanceCriteria:
    'Any script or automation that deletes a position or permission set removes its assignments first, and one that '
    + 'renames a position publishes the new one before it deletes the old one; no such delete '
    + 'answers 409 RESOURCE_CONFLICT, and no commit revert lists one in failed[].',
};
