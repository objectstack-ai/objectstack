// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// An accept-set narrowing of the metadata door: creating a position or a
// permission set under a name that stored assignments still carry. No D2
// conversion: which leftover rows to remove is an administrator's call. No
// `relevantWhen`: the rows are a deployment's data, which no question over the
// stack can prove absent.
export const entry: SemanticMigration = {
  id: 'new-position-or-set-under-a-held-name-refused',
  surface:
    'the metadata door, where it creates a position or a permission set (a live save, a publish, a version rollback '
    + 'or commit revert that brings a deleted item back, and the import of the organization customization package) under '
    + 'a name that sys_user_position or sys_user_permission_set rows, or a pending invitation, still carry',
  replacement:
    'Remove the assignments that still name the position or permission set (each person\'s Positions or Permission '
    + 'Sets tab in Setup) and cancel the pending invitations that would assign it, then create the item; or create it '
    + 'under another name. The refusal, 409 RESOURCE_CONFLICT, names the holders the caller '
    + 'may read. A commit revert answers its result instead: the refused item is in failed[] with the same sentence, and '
    + 'the commit\'s other items are reverted. The import of the organization customization package answers one 422 '
    + 'INVALID_METADATA instead: the refused item is in details.refused[] with the code RESOURCE_CONFLICT and the same '
    + 'sentence, beside every other item the import refuses, and none of the file\'s items is written.',
  reason:
    'An assignment names its position, and a grant its permission set, by name. A new position or permission set '
    + 'starts with no holders, so its name must be free of assignments first. Editing an existing '
    + 'item, installing (managed or as an editable copy), upgrading or uninstalling an app, moving an item into a package and the '
    + 'organization-ownership migration are unchanged. Not convertible: which rows to remove is an administrator\'s '
    + 'call. ADR-0087.',
  acceptanceCriteria:
    'Any script or automation that deletes a position or permission set and creates it again under the same name '
    + 'removes its assignments in between; no such create answers 409 RESOURCE_CONFLICT, no commit revert lists one in '
    + 'failed[], and no import of the organization customization package lists one, with that code, in details.refused[].',
};
