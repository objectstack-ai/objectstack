---
'@objectstack/plugin-approvals': patch
---

fix(approvals)!: a decision is taken only when the approval step has a branch for it

Clause-②: yes (narrowing) — an approve, reject, send-back past the revision limit or resubmit is accepted only when the step has a branch for it, and is refused `400 VALIDATION_FAILED` otherwise; a recall of a pending request is refused `409 INVALID_STATE` while the flow of its waiting run cannot be read, and goes on only down an out-edge labelled `reject`: a step that has out-edges and none with that label has its run cancelled. Nothing widens on the wire: no wire key, error code or stored shape is added. The package's TypeScript surface gains two members: the exported type `ApprovalResumeSurface` an optional `listFlows`, and the exported class `ApprovalService` the method `noticeRegisteredFlows()`.
Metadata-protocol: none
Skills-docs: follow-up #43054

<!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed, renamed or re-shaped, and no stored row changes shape: what moves is the answer to an action whose approval step has no branch for it, so there is nothing for a migration to rewrite. -->

**BREAKING** for a flow whose approval step has labelled out-edges and none for an action people take on it. A decision is taken only when the approval step has a branch for it. Otherwise it is refused `400 VALIDATION_FAILED` before anything is recorded, and the request stays open for another action. The error's `userMessage` says so in the reader's language. It is **BREAKING** too for a caller that recalls a pending request: while the flow of the waiting run cannot be read, the recall is refused `409 INVALID_STATE` with nothing recorded, and the same recall can be sent again. And it is **BREAKING** for a flow with steps that run after a recall and no out-edge labelled `reject` on the approval step, a step whose out-edges carry no label included: a recall goes on only down an out-edge labelled `reject`, and with none the run is cancelled and those steps do not run.

- An `approve` needs an out-edge labelled `approve`, a `reject` one labelled `reject`, and so does a send-back past the step's `maxRevisions`, which rejects. A `resubmit` needs one labelled `resubmit` on the revise window: label the edge that leads from the window back to the approval step `resubmit`. It can go without a label only while no other out-edge of the window carries one.
- An SLA `auto_approve` or `auto_reject` with no branch is not applied: the request stays pending, its approvers are kept and notified, and the timeline says so.
- A `recall` needs no branch. Where the step has out-edges and none is labelled `reject`, it is recorded, the record unlocks, and the waiting run is cancelled with the runs that wait on it: it follows no other branch, and the run log gives the missing branch as the reason. A batch sign-off goes on to its next item.
- A step whose out-edges carry no label takes every decision. An approval step needs an out-edge labelled `reject` for a rejection to take its own path. The server log names each flow and step without one, and each request whose rejection went on along an edge with no label.

The fix: give the approval step an out-edge for each decision people can take on it, and put the steps that should run after a recall behind an out-edge labelled `reject`. The step is judged on the flow the request's own run goes on in: the version the run started on while that version can still be found, the registered flow otherwise. When that flow cannot be read, the resume step judges the branch of a decision or a resubmit. A caller that gets `409 INVALID_STATE` on a recall reloads the request and, if it is still pending, sends the recall again.
