---
'@objectstack/plugin-approvals': patch
'@objectstack/spec': patch
---

fix(approvals)!: a continuation a delegated agent asks for runs as that delegation, or is refused

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key, value or metadata type changes and no published interface gains a member; the approvals doors answer an OAuth-delegated agent's flow-moving request on that delegation's bounds -->

**BREAKING** for an approval request an OAuth-delegated agent recalls, resubmits or sends back: a recall or a resubmit the agent asks for runs the rest of the request's own run on the agent's consented scope intersected with the person's own grants (a parent flow or batch that run wakes is carried by the parent-wake rule), and a send-back the agent asks for is refused `403 PERMISSION_DENIED` before anything is recorded. To admit a step that is now refused, grant it to the person and have the agent consent to the scope, or have the person recall, resubmit or send back in person.

- **The rule.** A continuation a delegated agent asks for runs as that delegation, or is refused (ADR-0090 D10), as a decision it makes does. `recall` and `resubmit` carry the requester and the delegation on the resume the approvals service owns, so the segment runs as the agent principal on its ceiling, intersected with the person's grants; a stranded recall's replay is bounded the same way. `revise` (send back) cannot be bound to the approver the agent acts for, so it is refused. A decision, recall, resubmit or send-back whose delegation link names no person, or a decision that names no acting user beside its delegation, is refused the same way, never read as made in person.
- **The contract.** `ResumeSignal.resumedBy` (`@objectstack/spec/contracts`) now also names the requester of a recall or a resubmit an OAuth-delegated agent asked for, beside the delegation members; its shape is unchanged.
- **Unchanged.** A recall, resubmit or send-back the person asks for in person, an AI service account's, a system context's that carries no delegation, and the SLA sweep's; a token action link decides as the slot's person.
