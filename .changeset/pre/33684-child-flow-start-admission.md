---
'@objectstack/service-automation': minor
'@objectstack/spec': minor
'@objectstack/platform-objects': minor
---

fix(automation)!: a child flow started from a subflow or map step admits the acting user against the child's requiredPermissions

Clause-②: yes (narrowing) — widened: the public `AutomationEngine.childFlowStartRefusal(flowName, context)` method
Metadata-protocol: semantic

<!-- adr-0087: not-required (no-migration-prescription) no key of any schema is added, removed or re-shaped and no stored row is converted: what moves is who a subflow or map step may start a gated child flow for, and the fix (grant the capability, or restructure the flows) is an author's choice made by hand, not a mechanical conversion -->

**BREAKING** for an app whose flow starts a child flow that declares `requiredPermissions` from a `subflow` step or a `map` step, for a user who does not hold every capability the child names. No switch restores the old behaviour.

- **The rule.** A flow's `requiredPermissions` says who may start it, and a wrapper is no way around it: a child flow started from a parent's `subflow` step, or from a `map` step for one of its items, admits the acting user against the child's `requiredPermissions` with the same capability check every door that starts a flow by name asks of it. The user the run acts for (the trigger's user, or after a human decision the decider) must hold every capability the child names, whatever the parent's `runAs`: a parent that runs as the system lifts its data operations past that user's grants, not the child's admission.
- **The answer.** The step fails and the child never starts, so it has no run. The run's `innerRefusal` carries the door's own refusal, `PERMISSION_DENIED` with the message that names the declared and the missing capabilities, so a door that answers the parent's failure (`400 FLOW_FAILED`) names it in `details.innerRefusal`. The failure is a runtime one: a `fault` edge routes it like any other failed step. A `map` asks once per entry, before the entry starts its first item.
- **A run that names no user.** It starts a gated child as the system principal only when it carries the server-set system mark, as stated in the note "a flow run counts as a system start at a sub-flow step only with the system mark" of this release (a schedule, a time-relative sweep, a door the system principal itself calls; never a record-change run). Every other run that names no user, one that carries the positions or permission sets a door forwarded for its caller included, holds no capability here: a child that names any capability fails the step with the same refusal.
- **Unchanged.** A child that declares no `requiredPermissions` (or an empty list) starts for every user as before, with nothing read. A run's capabilities are read through the grants resolver run setup already uses; grants that cannot be read admit no declared capability.
- **Who moves, and the fix.** For each flow that a `subflow` or `map` step starts and that declares `requiredPermissions`: grant every capability it names, through a permission set's `systemPermissions`, to each user who runs the parent; or restructure, by declaring the same `requiredPermissions` on the parent so the start door refuses the user before the parent runs, or by moving the gated work out of the child the parent calls.
- **A run with no user and no system mark.** Granting a capability does not move this run: it names no user whose grants the step could read, so a gated child refuses it whatever its caller holds. The fix is to move the gate to the entry: the parent declares the `requiredPermissions` list, so the start door judges the caller before the parent runs, and the child declares none.
