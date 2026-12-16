---
'@objectstack/spec': patch
'@objectstack/core': patch
'@objectstack/service-automation': patch
'@objectstack/plugin-approvals': patch
'@objectstack/rest': patch
---

feat(approvals): a manager who sends an AI-drafted record back can have the drafting agent redraft it

Clause-②: yes
Metadata-protocol: none

ADR-0165 D6 says a person who sends a draft back may start the agent that wrote it. Before, a send-back (revise) kept the run's agent chain, so an agent that drafted a record and is started by the `returned` status was refused `same_agent`.

Now a send-back made in a signed-in session ends the chain, as an approve or reject decision does (the engine also honours an action-link credential, but no send-back door marks one today):

- The `returned` status write carries no agent chain, so the drafting agent starts as the first run of a new chain.
- The revise window's segment carries none either: the writes the run makes after the resubmission, and the resubmitted step's `pending` write, start agents afresh.
- The run keeps its identity: the segment still runs as the submitter, with the same grants.
- At the revision limit, such a send-back's automatic reject is read as the reject it records: the sender is its decider, and the chain ends.

A send-back made with an API key, or by a caller no door marked, keeps the chain, as before. A recall is unchanged.

`ResumeSignal` (`@objectstack/spec/contracts`) gains one optional member, `chainEndedBy` (a `DeciderCredential`): the credential of a person whose act ends the chain without naming a decider. The owning service sets it; it is read only on a signal that carries `RESUME_AUTHORITY_SERVICE` and names no `resumedBy`, so a value a caller supplies changes nothing. `decisionEndsAgentChain` (`@objectstack/core`) reads it the same way. The REST send-back route (`POST /api/v1/approvals/requests/ID/revise`) now marks the credential that admitted the caller, as the approve and reject routes do.

The `HookContext.provenance.agentChain` description now says that a hook body run in the sandbox is handed a well-formed chain or none, never a malformed one.
