---
'@objectstack/runtime': patch
---

fix(runtime): resuming a paused run while its store is down answers 503, not "you are not the run's starter"

Clause-②: no
Metadata-protocol: none
Skills-docs: none — no published skill states these doors' answer in an outage

While the store that holds paused runs could not be read, the resume route and the screen route answered `403 PERMISSION_DENIED` or `404`, and the MCP `resume_run` tool answered that the run is not one you can resume, to the person who started the run as well. All three now answer `503 STORE_UNAVAILABLE` to every caller, with a message that says the store is unavailable and to try again, and nothing of the run. The run stays paused, and the same request works once the store is back. On the resume and screen routes this includes a bare flow name that two packages hold, which answered `409`.

Answers while the store can be read are unchanged, as are those of an automation service that does not implement `IAutomationService.suspendedRunOrganization`.
