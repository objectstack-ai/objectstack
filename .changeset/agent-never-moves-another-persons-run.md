---
'@objectstack/plugin-approvals': patch
'@objectstack/service-automation': patch
---

feat(approvals): an agent never moves another person's run

Clause-②: no
Metadata-protocol: none

Rule: an agent acting for a person never moves a nested run that belongs to another person. A person is the one a run acts for when it runs as an agent's delegation, else its own user.

- **Decide and recall:** when an OAuth-delegated agent decides or recalls an approval request inside a `subflow` child or a `map` item, and the parent run that the child would wake belongs to someone other than the person the agent acts for, the request answers `403 PERMISSION_DENIED`. Nothing is written: the request stays pending, its run stays parked and the parent is not woken. An approver who decides in person is unchanged. An approver's agent on a run the approver started is unchanged too.
- **Record delete:** a delete has already landed when it voids a pending `map` item, so it cannot be refused. When another person's agent made the delete, the batch above the item now continues as its own person on an empty ceiling. Before, it continued as the deleting agent.
- **Engine:** when a child's ending act is for another person than the one its parent belongs to, the parent now continues as its own person on an empty ceiling. `AutomationEngine.suspensionOf(runId)` now also returns `parentRunId` (the parent a parked nested run wakes) and `person` (the person the run belongs to).
