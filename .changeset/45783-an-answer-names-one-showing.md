---
'@objectstack/spec': patch
'@objectstack/service-automation': patch
'@objectstack/runtime': patch
'@objectstack/mcp': patch
'@objectstack/client': patch
'@objectstack/verify': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

A form answer that is sent twice is no longer taken by the next form where both forms have the same node id.

Clause-②: yes (widening)
Metadata-protocol: none

An answer could already name its form by node id. Studio names the nodes of every flow `node_1`, `node_2` and so on, so a flow and a flow it calls share ids, and a repeated answer still filled the called form. The same happened where a flow came back to one form in a loop. Each time a run shows a form, the form now has an id of its own, and an answer that names it is refused once the run has moved on.

- **REST.** The `screen` a paused run answers with carries `visitId`. `POST /api/v1/automation/:name/runs/:runId/resume` takes it back as the optional `screenVisitId`, beside `screenNodeId`. When the run shows the form for another answer, or shows another form, the answer is `409 RESUME_IN_PROGRESS`, nothing is stored and the run stays where it is. An empty string, `null` or a value that is not text is `400 VALIDATION_FAILED`.
- **Console.** It sends the id with every step. A tab still on an old step shows the current one, empty, with a notice that the earlier submission went through.
- **`@objectstack/client`.** `automation.resume` takes `screenVisitId`. Pass `screen.visitId` with every answer: the client keeps no screen between calls, so it does not add the id itself.
- **MCP `resume_run`** takes `screenVisitId` and asks the agent for it on every call. A bridge of your own receives it in the second argument of `McpActionBridge.resumeRun`.
- **`@objectstack/verify`.** `flows.resume` takes `screenVisitId` in its options.
- **In process.** `ScreenSpec.visitId` and `ResumeSignal.screenVisitId`.

The id is random and says nothing about the run. Read it from the screen and send it back as it is.

An answer without `screenVisitId` is accepted as before, so clients of your own keep working, and keep the old behaviour until they send it. A run that was already waiting on a form when the server was updated has no id for that form; its next form has one.

A server older than this release refuses the new key as unknown (`400 VALIDATION_FAILED`) and leaves the run paused. Update the server before a client that sends it. A console page only sends the id it was given, so it meets that answer only while two releases of the server run side by side.

Not covered: an approval a person gives in the app for an AI agent's answer still names the form by its node id alone.
