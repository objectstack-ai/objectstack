---
'@objectstack/spec': minor
'@objectstack/service-automation': minor
'@objectstack/runtime': minor
'@objectstack/trigger-record-change': minor
'@objectstack/trigger-schedule': minor
'@objectstack/rest': minor
'@objectstack/verify': patch
---

fix(automation)!: a flow run counts as a system start at a sub-flow step only with the system mark

Clause-②: yes (narrowing) — widened: the optional `AutomationContext.startedBySystem` key and the `systemStartMark` export of `@objectstack/runtime`
Metadata-protocol: semantic

<!-- adr-0087: not-required (no-migration-prescription) no authorable key of any metadata schema is added, removed or re-shaped and no stored row is converted: the new key lives on the server-set run context, and what moves is who a subflow or map step starts a gated or elevated child for; each fix is an author's choice made by hand -->

**BREAKING** for an app whose flow starts, from a `subflow` or `map` step, a child flow that declares `requiredPermissions` or `runAs: 'system'`, when the parent run names no user. No switch restores the old behaviour.

- **The rule: a user is judged as that user.** A run that names a user is judged at the step as that user, whatever else its context carries: an elevated write or an action body on that user's behalf does not stand in for the user's grants.
- **The rule: the system only with the system mark.** A run that names no user starts a gated child as the system principal only when it carries the system mark, the new optional `AutomationContext.startedBySystem` key. Only the server sets it, and it is never read from a request body, query, params or flow input. It is set by a schedule, a time-relative sweep, a write the system principal made in its own name (no user, no principal kind, no guest position and no provenance), and the trigger, action and declared-endpoint doors when the system principal itself calls them. It is carried to child runs and through a pause and resume. Every other run that names no user holds no capability at the step: a child that names any capability fails the step with `PERMISSION_DENIED`.
- **The rule: an elevated child.** A child declared `runAs: 'system'` started from a `subflow` or `map` step is refused with `PERMISSION_DENIED` for a run that began for a guest, for a run that names no user and carries no system mark, and for a run acting for an AI service account. Where the run names a user and the principal kind of that user cannot be read, the step refuses too. A run for a signed-in person, or one carrying the system mark, starts it.
- **The public form door.** A public form submission's write context now names the guest principal kind (`principalKind: 'guest'`), so every write it causes reads as the guest's.
- **Who moves, and the fix.**
  - A flow behind a signed inbound hook (`type: 'api'`) that starts a gated or elevated child: move the gate to the entry, by declaring the `requiredPermissions` list on the parent and none on the child; or declare the child `runAs: 'user'`.
  - A system chain that crosses a flow hop, where a system run's own write fires a record-change flow that starts a gated or elevated child: move the gated or elevated work into the first run, or start it from a schedule.
  - Server code that starts a flow in process for the system principal: set `startedBySystem: true` on the context it hands the engine.
  - A run that names a user who lacks a capability: grant the capability through a permission set's `systemPermissions`.
  - A run paused before this release that names no user and resumes at such a step is refused there: start it again from its trigger.
