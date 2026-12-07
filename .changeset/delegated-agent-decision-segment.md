---
'@objectstack/spec': minor
'@objectstack/service-automation': minor
'@objectstack/plugin-approvals': minor
---

fix(automation)!: a decision a delegated agent makes moves the run to a segment bounded as that delegation

Clause-②: yes (narrowing)
Metadata-protocol: semantic

<!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key, value or metadata type changes and no stored row is converted; three published runtime interfaces gain optional members, and what moves is what `runAs: 'user'` bounds after a decision a delegated agent makes, so the fix (grant the write to the decider and the scope to the agent, or decide in person) is a choice made by hand, not a mechanical conversion -->

**BREAKING** for an approval decided by an OAuth-delegated agent: the flow nodes after that decision are bounded by the agent's consented scope and by the decider's own grants. To admit a write the segment is refused, grant it to the decider and have the agent consent to the scope, or have the decider decide in person.

- **The rule.** A decision a delegated agent makes moves the run to a segment bounded as that delegation (ADR-0090 D10): the agent principal, on its scope ceiling, intersected with the decider's own grants, exactly as the same agent's own request is. It holds for `runAs: 'user'` flows and for the hooks a `runAs: 'system'` segment's writes fire, and for a stranded decision's replay.
- **The contract.** `ResumeSignal` (`@objectstack/spec/contracts`) gains three optional members a service that owns the suspension sets beside `resumedBy`: `onBehalfOf`, `performedBy` and `permissions`; `@objectstack/plugin-approvals`' exported `ApprovalResumeSurface` and `StrandedContinuationSignal` gain the same three. Honoured only with the in-process service marker and only for the delegator the signal names as its decider (any other delegation runs the decider's segment on an empty ceiling); they only narrow.
- **Unchanged.** A decision the decider makes in person and an AI service account's decision.
- **Outside this rule.** A send-back, a resubmit, a recall and an SLA auto-decision name no decider, so this rule does not bound them; what a recall, resubmit or send-back an OAuth-delegated agent asks for runs as is the continuation rule's.
