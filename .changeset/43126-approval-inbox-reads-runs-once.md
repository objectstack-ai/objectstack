---
'@objectstack/plugin-approvals': patch
'@objectstack/service-automation': patch
---

perf(approvals): an approver's inbox reads the flow runs behind its requests once per page, not once per request

Clause-②: yes (widening)
Metadata-protocol: none

An inbox page answers `viewer.can_send_back` for every request the caller can decide, and that answer depends on the flow version the request's own run continues on. The service read that run from the run store once per request, so the page got slower as the inbox grew. It now reads all runs of the page in one query, and each stored flow version once. No answer changes. The single-request page and the approval actions read their one run as before.

- **When the runs or a flow version cannot be read**, send-back is not offered on those requests, as before. The log now has one line for the page, with the number of runs, instead of one line per request.
- **`AutomationEngine`** (`@objectstack/service-automation`) has a new method, `suspendedRunFlows(runIds)`: `suspendedRunFlow` for many waiting runs in one read. Its answer type, `SuspendedRunFlowRead`, is exported.
- **`SuspendedRunStore`** has a new optional method, `loadMany(runIds)`, which both built-in stores have. A custom store without it keeps working and is asked run by run.
