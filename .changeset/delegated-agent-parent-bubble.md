---
'@objectstack/service-automation': patch
'@objectstack/plugin-approvals': patch
---

fix(automation)!: a child run ended through a delegation wakes its parent bounded as that delegation

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key, value or metadata type changes and no published interface gains a member; the parent run a delegated act wakes is bounded as that delegation -->

**BREAKING** for a flow whose approval sits in a `subflow` child or a `map` item and is decided, recalled or resubmitted through an OAuth-delegated agent: when that act ends the child, the parent run's next steps are bounded by the agent's consented scope and by the person's own grants, up the chain. To admit a step that is now refused, grant it to the person and have the agent consent to the scope, or have the person act in person.

- **The rule.** A child run ended through a delegation wakes its parent bounded as that delegation (ADR-0090 D10), as the child's own segment is: the engine-built parent resume carries the same decider and delegation, so the parent's next segment runs as the agent principal on its ceiling, intersected with the person's grants, and so does every ancestor above it. It holds whether the child is resumed by its own id or through its parent's, and for a recall that cancels a returned `map` item and wakes its batch.
- **Unchanged.** A child ended in person, by the system, by an SLA or by the run itself; a parent the same agent started for the same person, which keeps its own delegation.
