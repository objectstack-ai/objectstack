---
'@objectstack/spec': patch
'@objectstack/service-automation': patch
'@objectstack/runtime': patch
'@objectstack/mcp': patch
'@objectstack/client': patch
'@object-ui/app-shell': patch
---

A form answer that is sent twice is no longer taken as the answer to the next form of the flow.

Clause-②: yes (widening)
Metadata-protocol: none

A repeated click, a retry after a lost response or a second browser tab can send one answer twice. The first moved the run on, and the second was taken by whatever form the run showed next: a field of the same name got the earlier form's value, and a confirmation with no fields was confirmed by nobody when the answer carried no values. An answer can now name the form it is for, and it is refused once the run has left that form.

- **REST.** `POST /api/v1/automation/:name/runs/:runId/resume` takes an optional `screenNodeId`, the `nodeId` of the `screen` the run was answered with. When the run shows another screen, or none, the answer is `409 RESUME_IN_PROGRESS`, nothing is stored and the run stays where it is. A batch whose item is still paused answers `409 RESUME_CHILD_PENDING`, as before. An empty string, `null` or a value that is not text is `400 VALIDATION_FAILED`.
- **Console.** It sends the id with every step. A tab still on an old step shows the current one, empty, with a notice that the earlier submission went through.
- **`@objectstack/client`.** `automation.resume` takes `screenNodeId` beside `inputs`. Pass `screen.nodeId` with every answer: the client keeps no screen between calls, so it does not add the id itself.
- **MCP `resume_run`** takes `screenNodeId` and asks the agent for it on every call. A bridge of your own receives it in the second argument of `McpActionBridge.resumeRun`.
- **In process.** `ResumeSignal.screenNodeId`, for code that calls `resume` on the automation service.

A resume without the id is accepted as before, so clients of your own keep working, and keep the old behaviour until they send it.

A server older than this release refuses the new key as unknown (`400 VALIDATION_FAILED`) and leaves the run paused. Update the server before a client that sends it. While two releases of the server run side by side, a console page of the new one can meet that answer from the old one: it shows the refusal and keeps what was typed, and trying again works once the old one is gone.

**The protection needs different node ids in a flow and in the flows it calls.** The id names a form by its node id alone, so a late answer is still taken by the next form where that form has the same id. Studio names the nodes of every flow `node_1`, `node_2` and so on, so two flows drawn there share ids until the author changes one: give such forms ids of their own. Also not covered: a flow that comes back to the same form, and the same flow called a second time.

Not judged: a run whose pause was restored and which keeps the result of the flow it called. It goes on with that result as before, and stores nothing of the answer.
