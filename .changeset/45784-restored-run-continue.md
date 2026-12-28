---
'@objectstack/spec': minor
'@objectstack/service-automation': patch
'@objectstack/runtime': patch
'@objectstack/client': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
---

A restored flow run no longer shows a form it will not read, and a resume says when the values sent were not used.

Clause-②: yes (widening)
Metadata-protocol: added

When a flow calls another flow with a form, and a step after that call fails, an operator can restore the run. It then holds the answers given before. It used to show the called flow's first form again, empty. A person who changed an answer there was told that all went well, and the change was lost.

- **Screen read.** `GET /api/v1/automation/:name/runs/:runId/screen` shows no form for such a run. It answers `404` with `details.readyToContinue: true`: resume the run with an empty body. A caller who may not see the run's form gets the plain `404`, as for any run without one.
- **Resume.** It goes on with the answers kept, as before. When the request carried values, the answer lists the names of those that were not used in `unusedAnswer` (`variables`, `output`, `branchLabel`). The same is said when a run goes on past a called flow or a batch item that was cancelled. `unusedAnswer` is absent in every other case.
- **Console.** The form dialog says when what was entered was not used. "Continue run" on the Flow Runs page asks the server what the run waits for now: it opens that form, or continues the run when nothing is asked.
- **MCP `resume_run`** continues a restored batch too, under the same access checks as before. It used to refuse one with `409`.
- **An approval given on the called flow's form, for a run restored before the approval arrived,** continues the run as before when it is the form the call first showed, and the answer now names the approved values that were not used. An approval given on any other screen is refused with `409`, as before, and a restored batch refuses every resume that names a screen, approved or not.
- **In process.** `IAutomationService.getSuspendedScreen` answers `null` for such a run, and the new optional `isSuspendedRunReadyToContinue(runId, screenNodeId?)` tells it from a run that waits on something else, and with a screen's id also whether the called flow first showed that screen. The check a door hands along with a resume (`RESUME_SUPPLIED_ADMISSION`) is now asked when the resume carries no value too; it then gets empty `variables` and `output`.

A run that waits for a real answer, restored or not, shows its form and takes the answer as before.

To give another answer than the one kept, start the flow again.
