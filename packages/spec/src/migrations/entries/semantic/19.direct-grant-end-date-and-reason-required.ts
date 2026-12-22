// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of the grant table's write doors, not of any key: a permission
// set given to a person directly must say when it ends and why. The columns
// stay optional, because the platform's own writers and the set a new account
// starts with may leave them empty, and no stored row changes shape, so no
// tombstone and no D2 conversion. No relevance question: the move turns on the
// integrations, flows and scripts that write grants, which no question over one
// stack can name.
export const entry: SemanticMigration = {
  id: 'direct-grant-end-date-and-reason-required',
  surface:
    'A write to sys_user_permission_set by anyone but the platform itself (POST or PATCH '
    + '/api/v1/data/sys_user_permission_set, createMany, updateMany, import, POST /api/v1/batch, a flow that runs '
    + 'as a user, an MCP tool, a hook or script in a user\'s context) that creates a grant with no valid_until or '
    + 'no reason, clears either one, or moves a grant that lacks one to another user or permission set',
  replacement:
    'Send valid_until (a time still ahead) and reason with every grant you create this way. To give access with no '
    + 'end date, give the person a position whose permissionSets name the set, or choose the set when the account is '
    + 'created (Create User, Add SSO users). To end a grant early, set valid_until to the current time instead of '
    + 'clearing it.',
  reason:
    'A permission set given to a person directly is an exception to what their positions give. Setup\'s dialog '
    + 'already asked for an end date and a reason, but the server accepted a grant with neither, so a script or an '
    + 'integration could leave access nobody had explained and that never ended.',
  acceptanceCriteria:
    'Such a write answers 400 VALIDATION_FAILED with a required error at valid_until, at reason, or at both, and '
    + 'stores nothing. A grant with both lands as before. Create User and Add SSO users give a new account its '
    + 'permission sets without either. A grant stored earlier with no end date or no reason keeps working, takes '
    + 'unrelated edits, and can be ended early.',
};
