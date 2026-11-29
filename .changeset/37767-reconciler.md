---
'@objectstack/plugin-approvals': patch
---

feat(approvals): the reconciler, and the door reads every run of an approval (ADR-0162 Execution item 8)

Clause-②: yes (widening)
Metadata-protocol: none

Widened: `ApprovalService` gains `reconcileMarkedApprovals(options?)`, which the plugin runs on the sweep clock beside the escalation, dead-run and stranded-request sweeps; the `getRun` member of the automation surface the plugin declares types the step log's `childRunIds`.

Only for an approval the check stamped when it opened (one with a step that can act on an object that declares `closedStates`):

- **The door reads every run of the approval.** Where it read the run that carries the record and the latest request's own run, it now walks the tree from the run that carries the record, following the child runs each delegating step records: every `subflow` child, and a `map` item run where it is the run of one of the approval's own requests. One run decides for the whole approval: one that cannot be read or that another process is advancing makes it cannot tell; one parked at a node a step can follow, in progress; one that ended between two steps, abandoned. So a sibling child whose failure the flow routed, a middle run two levels down that failed, and a run between two others that is being advanced are no longer read as finished. A tree of more than 200 runs is cannot tell.
- **The reconciler.** It scans the marked requests (`unjudged_since`), oldest first, at most 200 a pass, and judges each approval among them once, as the door would have: it writes the outcome in the name of the request's recorded decider, abandons the approval, or, where nothing was held back, clears the mark and writes nothing. It ends what no door saw: a run that was cancelled, a parent run cancelled while its child's request was pending, a process that died after a decision. Once every mark of an approval has stood for an hour (the age bound), it also reads as stopped where it stood a run that reports paused while its pause is gone, and a run parked at a `subflow` or a `map` whose child run has ended.
- **A refused write is tried again.** A refused outcome or put-back leaves the marks, and the next pass tries it again. The timeline line and the administrators' notice (keyed per request and status) are left once for one refusal; the same holds for the line an abandoned approval leaves.
- **A deleted record.** Where the approval's record was deleted, the reconciler clears the marks of its requests and writes nothing: no retry and no notice.
- **The stranded-request report** (`inspectStrandedRequests`) leaves a request the check stamped to the reconciler.

- **A refusing end is an end.** The door reads a run that reached an end of the flow as having ended there, a refusing end (`outcome: 'refused'`) included, as it already did for a completed run.

Unchanged: an object that declares no `closedStates`; an approval that opened before its object declared the key.
