---
'@objectstack/plugin-approvals': patch
---

fix(approvals): recalling a sent-back request inside a subflow also ends the flows that wait on it

Clause-②: no
Metadata-protocol: none

When an approval step sits in a flow that another flow calls through a `subflow` node, and the submitter recalls the request after it was sent back for revision, the calling flow used to stay paused for good: only the approval's own run was cancelled. The recall now cancels every run that waits on it, at any depth, each with the recall as its reason. A batch sign-off (`map`) above them still goes on to its next item.

When one of these runs cannot be cancelled, the recall stands and its `resumeError` names each run that may stay parked.

Runs that such a recall left paused before this release are not ended by it. Cancel each with the automation engine's `cancelRun(runId)`.
