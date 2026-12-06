---
'@objectstack/runtime': patch
'@objectstack/service-automation': patch
---

fix(automation)!: a flow run started by an OAuth-delegated agent runs as that delegation

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no metadata key, value, type or export changes: the rule is enforced on the run an agent starts, and nothing an author writes is read differently -->

**BREAKING** for a flow an OAuth-delegated agent starts: each data operation of the run is bounded by the agent's consented scope and by the person's own grants. To admit a write the run is refused, grant it to the person or have the agent consent to the scope.

- **The rule.** A flow an OAuth-delegated agent starts on a person's behalf runs as that delegation (ADR-0090 D10): every data operation inside the run is bounded by the agent's scope ceiling AND by the delegating person's own grants, exactly as the same agent's direct request is. It holds for `runAs: 'user'` and `runAs: 'system'` flows, through a pause and its resume, and in `subflow` and `map` child runs.
- **Both launch doors.** The trigger door (`POST /api/v1/automation/:flow/trigger`, also reached by an `api` action forwarding to it) and the flow action door (REST `/actions` and MCP `run_action`) hand the run the agent kind, the delegator and the agent's ceiling, with no positions. Run setup never resolves the person's own grants in the ceiling's place; a delegated run that carries no ceiling runs on an empty one.
- **`runAs: 'system'`.** The elevated run's writes name the delegation, and a `runAs: 'user'` hook those writes fire is bounded by the ceiling and the delegator, as the agent is.
- **A decision.** A human decision that moves a run to its decider drops the delegation with the rest of the trigger's facts: the decider acts for themselves.
- **Unchanged.** A person starting a flow, and an AI service account starting one, run as before.
