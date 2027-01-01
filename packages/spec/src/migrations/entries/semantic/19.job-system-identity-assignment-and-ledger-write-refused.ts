// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A scheduled job follows the same write rules as the app's other code: the
// job's row beside `18.hook-action-body-system-identity-assignment-write-refused`
// and `18.flow-run-as-system-identity-assignment-write-refused`. `JobSchema`
// refuses a job whose sandboxed JS body names a write to one of the four
// identity-assignment objects, and the data middleware refuses the write of
// every run form (a `handler`'s where it passes the `executionContext` it is
// handed). It narrows an accept set; no key is removed, so there is no
// tombstone, and no D2 conversion either: who makes the grant is an authoring
// choice no rewrite can make for the author.
export const entry: SemanticMigration = {
  id: 'job-system-identity-assignment-and-ledger-write-refused',
  surface:
    'a job (jobs[], in any run form: body, handler or pull) that writes sys_user_position, '
    + 'sys_user_permission_set, sys_invitation or sys_member, or that updates, transfers, deletes, purges or '
    + 'restores a record of an object declared managedBy append-only, or deletes a record that a row of one '
    + 'references; for a handler, the writes made with the `executionContext` it is handed; at parse, a job whose sandboxed js '
    + 'body.source calls insert, update, updateById, delete, updateMany, deleteMany or upsert on ctx.api.object of '
    + 'one of those four objects',
  replacement:
    'For position holdings and permission-set grants, have a person make the grant, for example from a flow whose '
    + '`runAs` is `\'user\'` that an action of `type: \'flow\'` runs as the invoking user: the ADR-0090 D12 '
    + 'delegated-administration gate then judges that user and records them as the grant\'s `granted_by`. For '
    + 'invitations and memberships, call the organization endpoints (`POST /api/v1/auth/organization/invite-member`, '
    + '`cancel-invitation`, `update-member-role`, `remove-member`), which apply the invitation\'s placement and '
    + 'role-cap checks. For an append-only object, keep a value the job must change on an object of the app\'s own, '
    + 'and retire a referenced record (mark it inactive) instead of deleting it; in a job `body`, send mail with `ctx.email.send` (capability `email.send`) and add a timeline entry with '
    + '`ctx.activity.append` (capability `activity.append`). In a `handler`, whose `ql` is the raw engine, pass the '
    + '`executionContext` it is handed as each `ql` call\'s `context`.',
  reason:
    'What an app\'s job writes is judged as app automation. A job runs as system and acts for no user, and '
    + 'app-authored automation does not use elevation to write the four identity-assignment objects or to change or '
    + 'delete the rows of an append-only object. The data middleware refuses those writes from a `body`, from a '
    + '`pull`, and from a `handler` that writes with the `executionContext` it is handed, with '
    + '`PERMISSION_DENIED` (403), the answer a flow that runs as system, a hook that runs as system and an action '
    + 'body get, and the parse refuses a job whose sandboxed JS (`language: \'js\'`) `body.source` names such an '
    + 'identity write as a literal, on the handle or on a name the body bound it to, with one issue per object at '
    + '`body.source`, at `objectstack validate`, at `defineStack`, at `defineJob` and where an artifact is parsed. '
    + 'Not judged by this entry: reads, and a write to every other object. An insert into an append-only object '
    + 'that the job\'s app does not own is refused too: see `app-automation-append-only-insert-refused`. ⛔ NOT '
    + 'convertible: moving a grant to a person, or an invitation or membership change to an endpoint, is a new '
    + 'call, not a rewrite of the job. A census at the change found no job in this repository that writes '
    + 'those objects.',
  acceptanceCriteria:
    '`objectstack validate` reports no issue at `jobs.N.body.source`: no job has a sandboxed JS body that writes '
    + '`sys_user_position`, `sys_user_permission_set`, `sys_invitation` or `sys_member`. Each `handler` '
    + 'passes its `executionContext` as the `context` of every `ql` call. Trigger each job once: the run of a `body` '
    + 'or a `handler` is recorded `success` in the job run history, with no `PERMISSION_DENIED` for one of those '
    + 'objects or for an append-only object, and the run of a `pull` is recorded `success`, not `failed` (its '
    + 'mapping targets an object no pull may write) and not `degraded` (rows were refused; the reason counts them). Each grant a job made is made by a person and carries that person\'s '
    + '`granted_by`.',
  relevantWhen: { kind: 'stack-declares', keys: ['jobs'] },
};
