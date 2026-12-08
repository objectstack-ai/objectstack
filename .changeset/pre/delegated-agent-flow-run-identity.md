---
'@objectstack/runtime': patch
'@objectstack/service-automation': patch
---

fix(automation)!: a flow run an OAuth-delegated agent starts at a launch door runs as that delegation

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no metadata key, value, type or export changes: the rule is enforced on the run an agent starts, and nothing an author writes is read differently -->

**BREAKING** for a `runAs: 'user'` flow an OAuth-delegated agent starts at a launch door: each data operation of the run is bounded by the agent's consented scope and by the person's own grants. To admit a write the run is refused, grant it to the person, have the agent consent to the scope, or declare the flow `runAs: 'system'` (its own operations are then elevated by that declaration, as below).

- **The rule.** A flow an OAuth-delegated agent starts on a person's behalf at a launch door runs as that delegation (ADR-0090 D10), through a pause and its resume and in its `subflow` and `map` child runs:
  - `runAs: 'user'`: every data operation inside the run is bounded by the agent's scope ceiling AND by the delegating person's own grants, exactly as the same agent's direct request is.
  - `runAs: 'system'`: the run's own operations are elevated by the author's declaration; its writes carry the delegation, the organization wall intersects with the delegator's, and a `runAs: 'user'` hook those writes fire is bounded by the ceiling and the delegator, as the agent is.
- **Reach: the launch doors.** The trigger door (`POST /api/v1/automation/:flow/trigger`, also reached by an `api` action forwarding to it) and the flow action door (REST `/actions` and MCP `run_action`) hand the run the agent kind, the delegator and the agent's ceiling, with no positions. Run setup never resolves the person's own grants in the ceiling's place; a delegated run that carries no ceiling runs on an empty one. A run a record change starts is outside this rule.
- **A decision.** A human decision that moves a run to its decider drops the delegation with the rest of the trigger's facts: the decider acts for themselves.
- **Runs paused before this release.** Such a run stored no delegation and resumes on its stored context as before.
- **Unchanged.** A person starting a flow, and an AI service account starting one, run as before.
