---
'@objectstack/spec': patch
'@objectstack/service-automation': patch
'@objectstack/plugin-approvals': patch
---

docs(spec,automation): the restore outcome, the resume refusals and the screen of a calling run say what holds

Clause-②: no
Metadata-protocol: none

Text only: no type, no export and no behaviour changes.

- `ApprovalRestoreOutcome` (`@objectstack/spec/contracts`): where approvals overlap on one record, the one that ends last carries `restore` for the fields of all of them, also when it has nothing of its own to put back.
- `AutomationResult.code`: `RESUME_IN_PROGRESS` names its three cases and what the caller does in each; `RESUME_CHILD_PENDING` and `STORE_UNAVAILABLE` are told apart from them.
- `ResumeSignal`: `output`, `variables` and `branchLabel` are not taken where the run waits for a called run or a `map` item that ended without a result.
- `IAutomationService.getSuspendedScreen`: a run that waits for a run it called answers the screen that run is paused at, and `null` while that run waits on anything else.
- The `STORE_UNAVAILABLE` message of a resume whose claim did not answer says that a retry can answer `RESUME_IN_PROGRESS` where the result of a called run was not taken.
- The refusal of a resubmit whose run has no flow to resume on says that a recall ends the request.
