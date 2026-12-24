// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #44290 — this release installs `ctx.api.object(X).updateEach` for a sandboxed
// body, so the two authoring rules that judge a body's write calls judge it
// too, as they judge `updateById`
// (`hook-action-body-system-identity-assignment-update-by-id-refused`). It
// narrows the accept set of `HookSchema`, `ActionSchema` and `JobSchema` and of
// the capability rules of `@objectstack/lint`; no key is removed, so there is no
// tombstone. Not converted: which grant or which door the author meant is not
// in the body.
export const entry: SemanticMigration = {
  id: 'body-update-each-write-refused',
  surface:
    'a sandboxed js body whose source calls updateEach on ctx.api.object(…), in two cases: a hook, or an action of '
    + 'type script (an object\'s inline actions[] included), whose body.capabilities does not list api.write; and a '
    + 'hook declaring runAs system, an action of type script, or a job (jobs[]), that calls it on '
    + 'sys_user_position, sys_user_permission_set, sys_invitation or sys_member',
  replacement:
    'For the missing grant, add `api.write` to the `body.capabilities` of the action or hook. For the four identity '
    + 'objects, make the write the way `hook-action-body-system-identity-assignment-write-refused` and '
    + '`job-system-identity-assignment-and-ledger-write-refused` prescribe for every other write call: for position '
    + 'holdings and permission-set grants, set the hook\'s `runAs` to `\'user\'`, or, for an action or a job, have a '
    + 'person make the grant from a flow whose `runAs` is `\'user\'`; for invitations and memberships, call the '
    + 'organization endpoints (`POST /api/v1/auth/organization/invite-member`, `cancel-invitation`, '
    + '`update-member-role`, `remove-member`).',
  reason:
    'Before this release the sandbox had no `updateEach`, so a body that called it threw `TypeError: not a function` '
    + 'at every run and wrote nothing, while every authoring door accepted it. This release installs the call behind '
    + '`api.write`. An action body without that grant is refused at error as `action-body-write-capability-undeclared` '
    + 'and a hook body as `hook-body-capability-undeclared`; a system-elevated body that names one of the four objects '
    + 'is refused at `body.source` by `HookSchema`, `ActionSchema` or `JobSchema`: both as for `insert`, '
    + '`update`, `updateById` and `delete`. At run time the first is refused for its grant and the second by the data middleware with `PERMISSION_DENIED` (403). None of these bodies ever '
    + 'worked. Stored metadata still loads; the next save or publish of such an action, object or hook, and the next '
    + '`os validate`, build, `defineStack` or `defineJob` of such a job, is refused.',
  acceptanceCriteria:
    'Load every action, hook and job (`os validate` or `os build`): no `action-body-write-capability-undeclared` or '
    + '`hook-body-capability-undeclared` finding, and no issue at the `body.source` of an action, hook or job that '
    + 'names one of the four objects. Saving each formerly affected hook or action through the metadata API succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks', 'actions', 'objects', 'jobs'] },
};
