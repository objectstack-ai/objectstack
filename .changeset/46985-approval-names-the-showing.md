---
'@objectstack/spec': patch
'@objectstack/runtime': patch
'@objectstack/service-automation': patch
---

fix(runtime): approving an AI agent's form answer a second time, or late, no longer fills the next form of the flow when both forms have the same node id

Two forms of one run often share a node id: a flow and the flow it calls, both drawn in Studio, or a flow that comes back to its form. An approval of a handed-off `resume_run` was held to the node id alone, so the same approval sent again put the same values into the next form and moved the run on.

- `ActionConfirmationHandOff.run` carries the optional `screenVisitId`: the one showing of the screen the run was on when the call was handed off (`ScreenSpec.visitId`), whether the agent's call named it or not.
- `dispatchActionResume` takes it back as `screenVisitId`, beside `screenNodeId`. When that showing is over the call is refused `409 RESOURCE_CONFLICT`, nothing resumes and the run stays where it is. That holds as well for a run that was restored after the flow it called had ended and only needs to be continued: an approval of the called flow's first form still continues it, one of an earlier form with the same node id does not. A run stored before forms had such an id is judged by the node id there.
- `IAutomationService.isSuspendedRunReadyToContinue` takes an optional third argument, `screenVisitId`. An automation service of your own that does not read it keeps judging such a run by the node id. MCP `resume_run` asks it too, so a late answer of the agent is refused there in the same way.

**What a host does.** A host that serves in-app approvals (`IActionConfirmationService`) stores `run.screenVisitId` with the item and passes it back: `dispatchActionResume(kernel, { …, screenNodeId: run.screenNodeId, screenVisitId: run.screenVisitId })`. Until it does, and for an item stored without the id, the approval is held to `screenNodeId` alone, as before. Omit the key where the item has none: `null` and the empty string are refused `400`.

Clause-②: yes (widening)
Metadata-protocol: none
