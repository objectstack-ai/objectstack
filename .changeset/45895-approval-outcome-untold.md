---
'@objectstack/lint': patch
'@objectstack/spec': patch
---

feat(lint): a warning when an approval leaves the outcome notice to the flow and the flow sends none

Clause-②: yes
Metadata-protocol: none

An approval step with `outcomeNotice: 'flow'`, `'flow_on_approve'` or `'flow_on_reject'` tells the platform to send the submitter nothing for that outcome, because the flow does. Nothing said so when the flow did not. `os validate`, `os build`, `os lint` and the save of a flow now warn with `flow-approval-outcome-untold`, which names the step and the outcome (approve or reject) for which no `notify` step can be reached from that edge.

It is a warning and refuses nothing. To clear it, add a `notify` step to the submitter after that edge, or set `outcomeNotice` so that the platform tells that outcome.

No warning is given where the flow may tell people in a way that cannot be seen: a `script`, an `http` request, a `connector_action`, a step type of a plugin, or a `subflow` or `map` step that calls a flow which cannot be read. A decision that opens another approval is not reported either: that later step says who tells the outcome. `os explain flow-approval-outcome-untold` prints the full reasoning.

In `@objectstack/spec` only the source comment on `outcomeNotice` changed.
