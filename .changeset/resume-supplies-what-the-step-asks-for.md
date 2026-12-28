---
'@objectstack/service-automation': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
'@objectstack/client': patch
---

feat(service-automation,runtime)!: a resume supplies what the waiting step asks for

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches the resume body; `content/docs/automation/flows.mdx` carries the rule and is updated here

**BREAKING** A caller that continues a paused flow run supplies what the waiting step asks for, in data and in route. It binds every caller of `POST /automation/:name/runs/:runId/resume` and of the MCP `resume_run` tool, and host code that calls `resume` on the automation service in process. The engine's own continuations and a decision of the approvals service are not a caller's resume. A run that waits on a flow it called hands the resume to that flow's own step.

- `inputs`: a screen takes its declared fields, an object-form screen its `idVariable`, and every other step (a `wait`, a screen with only a title or text, a plugin's pausing node that shows no screen) takes none. Any other name answers `400`, `INVALID_SCREEN_INPUT` at a screen and `INVALID_SIGNAL` elsewhere. `{}` and an empty `inputs` are fine everywhere.
- `branchLabel`: where any out-edge of the step carries a condition, the conditions decide the branch, and a label answers `400` `INVALID_SIGNAL`. A step whose labelled out-edges carry no condition takes one of its labels, as before.
- Record ids: the id sent for any field the flow reads as a record id is loaded in the caller's own scope, as a start's record ids are and as an object form's id and a `lookup` field's are. One out of reach answers `404` `RECORD_NOT_FOUND`. The same holds for a value in `output` that the flow reads as a record id under the step's id (`filter.id` as `wait_payment.order_id`, also where it is handed on to a called flow); other output is taken as it is.

A refused resume applies nothing and leaves the run paused.

Fix: a producer that sends data to a `wait` step moves it from `inputs` to `output`, and the flow reads it under the step's id.

- FROM `{ "inputs": { "amount": 120 } }`, read as `amount`
- TO `{ "output": { "amount": 120 } }`, read as `wait_payment.amount` for a step `wait_payment`

A producer that named a branch beside conditions sends the value the conditions read, in `output`, and leaves `branchLabel` out.

A producer that sends the id of a record the flow then reads or writes needs read access to that record: grant its user or API key read on the object.

A start input declared under a dotted name (`order.id`) and read as a record id is judged by that name at a start as well.

`@objectstack/spec/contracts` exports `RESUME_SUPPLIED_ADMISSION` and `ResumeSuppliedStep`: the check a door that serves a caller puts on the `ResumeSignal`, which the engine asks at the step the resume takes.

<!-- adr-0087: registered resume-supplies-what-the-step-asks-for -->
