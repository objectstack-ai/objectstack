---
'@objectstack/spec': patch
'@objectstack/service-automation': patch
'@objectstack/plugin-approvals': patch
---

feat(automation)!: a resume signal can name the pause it answers

Clause-②: yes (narrowing) — `ResumeSignal` takes one more optional key, `correlation`; a resubmit is taken only at a revise window of its step, and is refused `409 INVALID_STATE` at any other pause, or where its flow cannot be read or is not there
Metadata-protocol: none
Skills-docs: updated here

<!-- adr-0087: not-required (no-migration-prescription) no key, stored shape or authored value changes: what moves is the answer to a resubmit whose run waits at another pause, so there is nothing for a migration to rewrite -->

- **`ResumeSignal.correlation`** (`@objectstack/spec/contracts`), optional: the `correlation` of the pause the signal answers. The engine takes only that pause. At any other pause of the run, or one with no `correlation`, the resume is refused `RESUME_IN_PROGRESS`, nothing is applied and the run stays paused. The empty string names a pause that has no `correlation`. A signal without the member is judged as before.
- **The approval service names it on every resume it asks for**: the request an approve, a reject, a send-back or a recall answers; the revise window a resubmit answers; and the item whose run a recall or a record delete cancelled, to the batch that waits for it.
- **BREAKING** for a caller of a resubmit. **A resubmit is taken only at a revise window of its step**, where the flow has an `approval_revise` step: at any other pause it is refused `409 INVALID_STATE` and nothing is recorded. To upgrade: send a resubmit that is answered `409 INVALID_STATE` again once the run waits at the request's revise window. Where the flow has an `approval_revise` step but none for this request's approval step, there is no such window: recall the request. Nothing is converted.
- **A stored flow without an `approval_revise` step is resumed as before** while its run waits at the step its `revise` edge leads to directly, and never at an approval step, a revise window or a step that waits for another run: at any other pause the resubmit is refused the same way. The log names such a flow once. To upgrade: resubmit or recall the requests already returned there, and only then make that step an `approval_revise` node; for a request still returned at the step you replaced, a recall may be the only way to end it.
- **A resubmit whose revise window cannot be read is not resumed.** Where the flow of its run cannot be read, or is not there, it is refused `409 INVALID_STATE` and nothing is recorded; where the pause cannot be read it is answered `RESUME_FAILED`, the request stays `returned`, and the resubmit can be sent again.
- **A recall says nothing of a batch that no longer waits for the item**: when the batch is paused elsewhere or has ended, the answer has no `resumeError` for it. While it still waits for the item, or where that cannot be read, the recall says so.
- A `SuspendedRunStore` of your own must return `correlation` as it was saved: the approval service's resumes depend on it.
- `POST /automation/:name/runs/:runId/resume` does not take it: a body that names one is refused as every undeclared key is.
