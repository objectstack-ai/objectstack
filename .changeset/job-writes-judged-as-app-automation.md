---
'@objectstack/core': minor
'@objectstack/plugin-security': minor
'@objectstack/runtime': minor
'@objectstack/spec': minor
'@objectstack/objectql': patch
---

feat(core,runtime,plugin-security,spec)!: what an app's job writes is judged as app automation

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no published skill teaches what a job may write; `content/docs/automation/jobs.mdx` and `content/docs/permissions/system-context.mdx` carry the rule and are updated here

**BREAKING** A scheduled job follows the same write rules as the app's other code: an action body, a hook that runs as system and a flow that runs as system. The rules hold for a `body`, a `handler` and a `pull`, run by the clock or started by hand. These writes from a job answer `403 PERMISSION_DENIED`, and the run is recorded `failed` with the reason:

- an insert, update, delete, transfer, restore or purge of `sys_user_position`, `sys_user_permission_set`, `sys_invitation` or `sys_member`;
- an update, delete, transfer, restore or purge of an object declared `managedBy: 'append-only'`, and a delete of a record that a row of one references.

`JobSchema` also refuses a job whose sandboxed `body` names a write to one of those four objects, with one issue per object at `body.source`: at `os validate`, `defineStack`, `defineJob` and wherever an artifact is parsed. An app already built with such a job is refused there too, as one with such an action or hook body is, so fix the job and rebuild before you upgrade.

What to do instead:

- **Position holdings and permission-set grants**: a job acts for no user, so have a person make the grant. For example, use a flow with `runAs: 'user'` that an action of `type: 'flow'` runs as the invoking user. The delegated-administration check judges that user and records them as `granted_by`.
- **Invitations and memberships**: use the organization endpoints (`POST /api/v1/auth/organization/invite-member`, `cancel-invitation`, `update-member-role`, `remove-member`).
- **An append-only object**: keep a value the job has to change on an object of your own, and retire a referenced record instead of deleting it. From a job `body`, send mail with `ctx.email.send` (capability `email.send`) and add a timeline entry with `ctx.activity.append` (capability `activity.append`).

Unchanged: reads, a job's writes to every other object, and the job service's own run history. An insert into an append-only object still lands, and is told once at `warn` to use those two doors, as it is for the app's other code.

In a `handler`, pass the `executionContext` you are given as each `ql` call's `context`.

`@objectstack/core` exports `appAuthoredSystemContext`, the one constructor of the system context app-authored code runs under, and `APP_AUTOMATION_ELEVATIONS`, the list of its kinds (`hook`, `action`, `job`).

<!-- adr-0087: registered job-system-identity-assignment-and-ledger-write-refused -->
