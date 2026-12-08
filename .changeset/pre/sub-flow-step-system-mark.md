---
'@objectstack/spec': minor
'@objectstack/service-automation': minor
'@objectstack/runtime': minor
'@objectstack/trigger-record-change': minor
'@objectstack/trigger-schedule': minor
'@objectstack/rest': minor
'@objectstack/platform-objects': minor
'@objectstack/verify': patch
---

fix(automation)!: a flow run counts as a system start at a sub-flow step only with the system mark

Clause-②: yes (narrowing) — widened: the optional `AutomationContext.startedBySystem` key
Metadata-protocol: semantic

<!-- adr-0087: not-required (no-migration-prescription) no authorable key of any metadata schema is added, removed or re-shaped and no stored row is converted: the new key lives on the server-set run context, and what moves is who a subflow or map step starts a gated or elevated child for; each fix is an author's choice made by hand -->

**BREAKING** for an app whose flow starts, from a `subflow` or `map` step, a child flow that declares `requiredPermissions` or `runAs: 'system'`, when the parent run names no user. No switch restores the old behaviour.

- **The rule: a user is judged as that user.** A run that names a user is judged at the step as that user, whatever else its context carries: an elevated write or an action body on that user's behalf does not stand in for the user's grants.
- **The rule: the system only with the system mark.** A run that names no user starts a gated child as the system principal only when it carries the system mark, the new optional `AutomationContext.startedBySystem` key, and did not begin for a guest. Only the server sets it, and it is never read from a request body, query, params or flow input. It is set by a schedule, a time-relative sweep, and the trigger, action and declared-endpoint doors when the system principal itself calls them (no user, no principal kind, no guest position, no flow run and no app-automation elevation). A record-change run never carries it, whatever wrote the record. It is carried to child runs and through a pause and resume. Every other run that names no user holds no capability at the step: a child that names any capability fails the step with `PERMISSION_DENIED`.
- **The rule: an elevated child.** A child declared `runAs: 'system'` started from a `subflow` or `map` step is refused with `PERMISSION_DENIED` for a run that began for a guest, for a run that names no user and carries no system mark, and for a run acting for an AI service account. Where the run names a user whose principal kind cannot be read (no grants resolver wired, a resolver that throws, or one that answers nothing), the step refuses too. A run for a signed-in person, or one carrying the system mark, starts it.
- **The public form door.** A public form submission's write context now names the guest principal kind (`principalKind: 'guest'`). The submission's own write carries no hook session; the kind reaches every context an app-authored hook or action body elevates from it. So an elevated hook or action body run under a public form submission is now judged by the organization wall as the guest entry: on a walled tenancy posture it reads nothing from walled objects and its other writes are refused. The fix: keep that body non-elevated, or do the elevated work in a record-change flow declared `runAs: 'system'`.
- **The flow form.** The flow form's `requiredPermissions` help text states the rule, in every locale bundle.
- **Who moves, and the fix.**
  - A record-change flow whose run names no user no longer starts a gated or elevated child, whatever wrote the record. Put the elevated steps in the record-change flow itself, declared `runAs: 'system'`, or start the work from a schedule; for a gated child, drop `requiredPermissions` from the child and gate the entry.
  - A flow behind a signed inbound hook (`type: 'api'`) that starts a gated child: move the gate to the entry, by declaring the `requiredPermissions` list on the parent and none on the child. One that starts an elevated child: do the elevated work in the hook's own flow, declared `runAs: 'system'`.
  - Server code that starts a flow in process for the system principal: set `startedBySystem: true` on the context it hands the engine.
  - A run that names a user who lacks a capability: grant the capability through a permission set's `systemPermissions`.
  - A run paused before this release that names no user and resumes at such a step is refused there: start it again from its trigger.
