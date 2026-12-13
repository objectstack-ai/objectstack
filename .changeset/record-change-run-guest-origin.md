---
'@objectstack/service-automation': minor
'@objectstack/trigger-record-change': minor
'@objectstack/spec': minor
'@objectstack/core': minor
'@objectstack/objectql': minor
'@objectstack/plugin-security': minor
---

fix(automation)!: a record-change run keeps the guest origin of the write that fired it

Clause-②: yes (narrowing) — widened: the `'guest'` value of `RunIdentityContext.principalKind`, the optional `RunRecord.triggerOrigin` and `ExecutionLogEntry.trigger.metadata` members, and the read-only `sys_automation_run.trigger_origin` column; the guest value of the run-caller mark (`RunCallerGuest`, `RunCaller`, `runCallerGuest`, `isRunCallerGuest`, `@objectstack/core`)
Metadata-protocol: semantic
Skills-docs: follow-up owed — skills/objectstack-automation/SKILL.md (its `runAs` section: a `runAs: 'system'` record-change flow a guest's write fires stays inside that guest's organization before and after a human decision, and starts no `runAs: 'system'` child after one either); this change edits no `skills/**`

<!-- adr-0087: not-required (no-migration-prescription) no authorable key of any metadata schema is added, removed or re-shaped and no stored row is converted: the new members live on the server-set run context, the run record and the run log, and what moves is the organization boundary a runAs system record-change run fired by a guest's write is judged at, before and after a human decision; each fix is an author's choice made by hand -->

**BREAKING** for an app whose record-change flow declared `runAs: 'system'` is fired by a guest's write (a public form submission, or a write through an anonymous door) and reads or writes records outside that guest's organization. No switch restores the old behaviour.

- **The rule.** A record-change run started by a guest's write keeps the guest origin of that write, with the guest's organization facts, and keeps it through a pause and the resume after it. The run's own elevated steps are judged at the same organization boundary an elevated hook is judged at for that same write, before and after a human decision: after an approval or screen decision the decider is the run's attribution user and never widens that boundary. A run that a write of the run's elevated (`runAs: 'system'`) segments starts keeps the same guest origin and boundary; a segment that runs as its decider (`runAs: 'user'`) writes as the decider. On a walled tenancy posture a read returns only the guest's organization's records (none, for a guest with no organization), and a write naming another organization is refused with `PERMISSION_DENIED` (403). Elevation still lifts the guest's other business rules for those steps. The rule binds runs started on this version: a run already in flight at upgrade keeps the judgment it started with (operators may drain or cancel long-paused runs before upgrading).
- **Sub-flow and map steps.** Such a run is a guest-origin run at a `subflow` or `map` step: it starts no child declared `runAs: 'system'`, and the system mark never admits it, as before; it starts none after a human decision either, whoever decided.
- **The run shows its origin.** Run history carries `trigger.metadata.origin: 'guest'`, and the stored run row carries the new read-only `sys_automation_run.trigger_origin` column (`'guest'`, otherwise empty).
- **Reading the run-caller mark.** `runCallerOf` (`@objectstack/core`) can now answer the guest value, and a mark it cannot read answers as the guest with no organization facts.
- **Unchanged.** A member's write and a system write start their runs exactly as before.
- **Who moves, and the fix.** A guest-fired `runAs: 'system'` record-change flow that reads or writes another organization's records, before or after an approval or screen decision (including a record-change flow a write of its decided elevated segment fires): keep that work inside the guest's organization, or start it from a schedule. One that starts a sub-flow declared `runAs: 'system'` after an approval or screen decision: declare that sub-flow `runAs: 'user'`, so it runs as the decider.
