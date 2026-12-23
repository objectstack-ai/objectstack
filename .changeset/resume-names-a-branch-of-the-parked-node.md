---
'@objectstack/service-automation': patch
'@objectstack/spec': patch
---

fix(automation)!: a resume names a branch the parked node has

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes and nothing is rewritten; what narrows is the branch a resume request may name, which a caller corrects in its next request -->

**BREAKING** accept-set narrowing of the run resume. A resume that names a branch the parked node does not have is refused; name one of its branches, or none.

When the out-edges of the node a run is parked on carry labels and none of them is the `branchLabel` the resume names, `AutomationEngine.resume` answers `INVALID_SIGNAL` and lists the node's branches. No node runs and the run stays parked, so a corrected resume continues it. `POST /automation/:name/runs/:runId/resume` answers it as `400`. A node whose out-edges carry no label, or that has none, declares no branches: a resume of it goes on whatever it names.

The contract text of `ResumeSignal.branchLabel`, of the `INVALID_SIGNAL` code and of `APPROVAL_BRANCH_LABELS.resubmit` states the rule; no type or schema changes.

Migration, for callers: a caller that sends `branchLabel` sends one of the labels on the parked node's out-edges, or leaves it out.

Migration, for flow authors: the decision on an approval step is such a resume and names `approve` or `reject`. Give an approval step one out-edge labelled `approve` and one labelled `reject`. A resubmit is one too and names `resubmit`: label the edge that leads from the revise window (the `approval_revise` step) back to the approval step `resubmit`, or leave it without a label.
