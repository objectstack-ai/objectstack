// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #38630 — the v19 step of the identity-assignment save refusal that
// `18.hook-action-body-system-identity-assignment-write-refused` records for
// v18. Through v18 a sandboxed body had no `ctx.api.object(X).updateById`
// leaf, so calling it threw `TypeError: not a function` and wrote nothing, and
// the v18 entry rightly does not name it. This release installs the leaf, so
// an elevated body's `updateById` write to one of the four objects would now
// reach the run-time security middleware; `HookSchema` and `ActionSchema`
// refuse it at save, as they refuse the other write calls. It narrows the
// accept set of both schemas; no key is added, removed or re-shaped, so no
// tombstone, and no D2 conversion: the move is an authoring choice no rewrite
// can make for the author. No relevance question: the surface includes the
// metadata save door, a runtime write no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'hook-action-body-system-identity-assignment-update-by-id-refused',
  surface:
    'a hook declaring runAs system, or an action of type script, whose sandboxed js body source calls '
    + 'updateById on ctx.api.object of sys_user_position, sys_user_permission_set, sys_invitation or '
    + 'sys_member',
  replacement:
    'Make the write the way the v18 entry `hook-action-body-system-identity-assignment-write-refused` '
    + 'prescribes for every other write call. For position holdings and permission-set grants, set the '
    + 'hook\'s `runAs` to `\'user\'`, or, for an action, make the grant from a flow whose `runAs` is '
    + '`\'user\'` (an action of `type: \'flow\'` runs it as the invoking user). For invitations and '
    + 'memberships, call the organization endpoints (`POST /api/v1/auth/organization/invite-member`, '
    + '`cancel-invitation`, `update-member-role`, `remove-member`).',
  reason:
    'Through protocol 18 the QuickJS sandbox installed no `updateById` leaf on `ctx.api.object(...)`, so a '
    + 'body that called it threw `TypeError: not a function` at every run and wrote nothing; the protocol 18 '
    + 'save refusal of an elevated identity-assignment write judged `insert`, `update`, `delete`, '
    + '`updateMany`, `deleteMany` and `upsert` only. This release installs `updateById` behind `api.write`, '
    + 'so the save refusal judges it too: `HookSchema` refuses a hook that declares `runAs: \'system\'`, and '
    + '`ActionSchema` a `type: \'script\'` action, whose sandboxed JS (`language: \'js\'`) `body.source` calls '
    + '`updateById` on `ctx.api.object(...)` named with one of the four objects as a literal, on the handle '
    + 'or on a name the body bound it to, with one issue per object at `body.source`, at `objectstack '
    + 'validate`, at `defineStack` and at the metadata save door (a 422). At run time the data middleware '
    + 'refuses the write with `PERMISSION_DENIED` (403), as it refuses every elevated write to the four. Such '
    + 'a body never worked: before this release it threw, and from it on it is refused. Unchanged: '
    + '`updateById` on every other object, a hook under `runAs: \'user\'` or `\'inherit\'`, an expression (L1) '
    + 'body and a code `handler`. ⛔ NOT convertible, for the reasons the v18 entry gives.',
  acceptanceCriteria:
    '`objectstack validate` reports no issue at `body.source` of a hook or an action: no hook that declares '
    + '`runAs: \'system\'` and no `type: \'script\'` action has a sandboxed JS body that calls `updateById` on '
    + '`sys_user_position`, `sys_user_permission_set`, `sys_invitation` or `sys_member`. Saving each formerly '
    + 'affected hook or action through the metadata API succeeds instead of answering a 422 that names '
    + '`body.source`.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks', 'actions', 'objects'] },
};
