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

**BREAKING** A scheduled job follows the same write rules as the app's other code: an action body, a hook that runs as system and a flow that runs as system. The rules hold for every write of a `body` and of a `pull`, and for every write a `handler` makes with the `executionContext` it is handed, run by the clock or started by hand. These writes from a job answer `403 PERMISSION_DENIED`:

- an insert, update, delete, transfer, restore or purge of `sys_user_position`, `sys_user_permission_set`, `sys_invitation` or `sys_member`;
- an update, delete, transfer, restore or purge of an object declared `managedBy: 'append-only'`, and a delete of a record that a row of one references.

In a `body` or a `handler` the refused write throws, so the run is recorded `failed` with the reason and the job's `retryPolicy` applies. A `pull` writes only an object declared `managedBy: 'synced'`: a mapping that targets one of the objects above is refused before the source is read, and the run is recorded `failed`. When a pulled row sets off a refused write (in a hook on the target, for example), that row is refused and the pull goes on: the run is recorded `degraded` with the counts, and is not retried. When the pull's mark on a row the source deleted, or the clearing of that mark, sets one off, the pull stops there: the run is recorded `failed`, and the `retryPolicy` applies to a scheduled run.

`JobSchema` also refuses a job whose sandboxed `body` names a write to one of those four objects, with one issue per object at `body.source`: at `os validate`, `defineStack`, `defineJob` and wherever an artifact is parsed. An app already built with such a job is refused there too, as one with such an action or hook body is, so fix the job and rebuild before you upgrade.

What to do instead:

- **Position holdings and permission-set grants**: a job acts for no user, so have a person make the grant. For example, use a flow with `runAs: 'user'` that an action of `type: 'flow'` runs as the invoking user. The delegated-administration check judges that user and records them as `granted_by`.
- **Invitations and memberships**: use the organization endpoints (`POST /api/v1/auth/organization/invite-member`, `cancel-invitation`, `update-member-role`, `remove-member`).
- **An append-only object**: keep a value the job has to change on an object of your own, and retire a referenced record instead of deleting it. From a job `body`, send mail with `ctx.email.send` (capability `email.send`) and add a timeline entry with `ctx.activity.append` (capability `activity.append`).

Unchanged: reads, a job's writes to every other object, and the job service's own run history. An insert into an append-only object still lands, and is told once at `warn` to use those two doors, as it is for the app's other code.

A `handler` is handed the raw engine as `ql`, with its `executionContext` beside it, where an action's handler is handed an api already bound to its context. Pass that `executionContext` as each `ql` call's `context`.

A flow started under a job's own context is not marked as started by the system, as one started under a hook's or an action body's is not. No door the platform hands a job starts a flow that way.

`@objectstack/core` exports `appAuthoredSystemContext`, the one constructor of the system context app-authored code runs under, and `APP_AUTOMATION_ELEVATIONS`, the list of its kinds (`hook`, `action`, `job`).

<!-- adr-0087: registered job-system-identity-assignment-and-ledger-write-refused -->
