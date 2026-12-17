---
'@objectstack/spec': patch
---

docs(spec): the approval-service contract tells a host's own send-back door to mark the context, and says what a send-back passes on

Clause-②: no
Metadata-protocol: none

The `APPROVAL_DECIDER_CREDENTIAL` and `IApprovalService.sendBack` doc comments now say what the platform's own doors already do:

- **The mark is read on a send-back too.** The REST revise route marks the context it hands `sendBack` with the credential that admitted the caller, as the approve and reject routes do for `decide`. A host that writes its own decision or send-back door marks the context the same way. A door that does not mark it ends no agent chain, so a person who sends a draft back through it does not free the run to start the agent that wrote the draft.
- **What a send-back passes on.** From a signed-in session or an action link, by a person acting for nobody else, a send-back ends the run's agent chain: the resume names the credential as `ResumeSignal.chainEndedBy` and no decider, so the revise segment keeps the run's identity. From an API key, an unmarked context or an AI service account, the chain is kept and the resume names neither.
- **The revision-limit auto-reject.** Past the node's `maxRevisions`, a session or action-link sender is named as the reject's decider, with that credential and the impersonating administrator if any, so the reject segment runs as the sender whether or not the run carries an agent chain. Any other sender names no decider, and the segment runs as the run's own user.

Doc comments only: no type, value or behaviour changes.
