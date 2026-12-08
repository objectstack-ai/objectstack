---
'@objectstack/service-automation': patch
'@objectstack/plugin-approvals': patch
---

fix(automation)!: a child run ended through a delegation wakes its parent bounded as that delegation

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key, value or metadata type changes and no published interface gains a member; the exported ApprovalService's cancelForDeletedRecord gains one optional context parameter, and the parent run a delegated act wakes is bounded as that delegation -->

**BREAKING** for a flow whose approval sits in a `subflow` child or a `map` item and is decided, recalled or resubmitted through an OAuth-delegated agent, or whose record that agent deletes: when that act ends the child, the parent run's next steps are bounded by the agent's consented scope and by the person's own grants, up the chain. To admit a step that is now refused, grant it to the person and have the agent consent to the scope, or have the person act in person.

- **The rule.** A child run ended through a delegation wakes its parent bounded as that delegation (ADR-0090 D10), as the child's own segment is: the engine-built parent resume carries the same decider and delegation, so the parent's next segment runs as the agent principal on its ceiling, intersected with the person's grants, and so does every ancestor above it. It holds whether the child is resumed by its own id or through an ancestor's, at any depth, and for a recall that cancels a returned `map` item and wakes its batch. The parent is bounded when the child's ending segment runs as a delegation, whoever resumed that segment; an ending delegation that names no acting user bounds the parent on an empty ceiling. A parent woken bounded whose next steps fail and that is restored stays bounded when its continuation is re-sent. A record delete an OAuth-delegated agent makes that voids a pending `map` item wakes its batch bounded as that delegation too; a delete whose delegation names no person leaves the batch parked. That delete is the widening half of this change: the exported `ApprovalService.cancelForDeletedRecord` accepts an optional execution context, which carries the deleting writer's delegation.
- **Another person's run.** An agent never moves another person's run: a parent that belongs to another person than the one the ending delegation acts for continues as its own person on an empty ceiling, not as that delegation.
- **Unchanged.** A child whose ending segment runs for its own user, however it was ended; a parent already running as a delegation for the same person, which keeps its own delegation.
- **Never wider.** A parent already running as a delegation for the same person keeps its own delegation on the narrower of its own ceiling and the ending act's, whichever agent client ended the child.
