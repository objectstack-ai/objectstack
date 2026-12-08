---
'@objectstack/plugin-approvals': patch
'@objectstack/service-automation': patch
---

fix(approvals)!: an agent never moves another person's run

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches delegated-agent approval or parent-run identity; content/docs/automation/flows.mdx and approvals.mdx teach the rule

<!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key, value or metadata type changes and no stored row is converted; the exported AutomationEngine.suspensionOf and ApprovalResumeSurface.suspensionOf answers gain four optional members, and what moves is which agent act on a nested run is admitted and what a parent continues as, so the fix (the person acts in person) is a choice made by hand, not a mechanical conversion -->

**BREAKING** for an OAuth-delegated agent acting on an approval inside a `subflow` child or a `map` item whose parent chain belongs to another person than the one the agent acts for: its decision or recall answers `403 PERMISSION_DENIED`, and a parent such an agent's act still ends continues as its own person on an empty ceiling. To move that run, the person it belongs to acts in person.

- **The rule.** An agent never moves another person's run. A run belongs to the person it acts for when it runs as an agent's delegation, else to its own user.
- **Decide and recall.** When an OAuth-delegated agent decides (a vote that does not end the request included) or recalls an approval request inside a `subflow` child or a `map` item, and any parent run above the child belongs to another person than the one the agent acts for, the request answers `403 PERMISSION_DENIED`. Nothing is written: the request stays pending, its run stays parked and no parent is woken. The whole parent chain is read, up to 32 parents; a chain that cannot be read to its end (more than 32 parents, one that loops back on a run already read, or one that names a parent that is not parked) is refused, so a person's own agent is refused on a nested run whose parent is not parked, and the person acts in person.
- **Record delete.** A delete has already landed when it voids a pending `map` item, so it is not refused. When another person's agent made it, the batch above the item continues as its own person on an empty ceiling, keeping its own agent client when it runs as its person's delegation and its own impersonating administrator when it names one. When the engine cannot say who the batch belongs to, a delete an agent made leaves the batch parked.
- **Engine.** When a child's ending act is for another person than the one its parent belongs to, the parent continues as its own person on an empty ceiling, at every hop up the chain; a re-sent continuation after a repair included. `AutomationEngine.suspensionOf(runId)` now also returns `parentRunId` (the parent a parked nested run wakes), `person` (the person the run belongs to), `clientId` (the agent client a run that runs as its person's delegation acts through) and `impersonatedBy` (the administrator the run's own context names as impersonating its user). That is the widening half of this change.
- **Unchanged.** An approver who decides or recalls in person; a person's own agent on a chain that person started; a parent that names no person.
