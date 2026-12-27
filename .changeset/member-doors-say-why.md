---
'@objectstack/spec': patch
'@objectstack/runtime': patch
'@objectstack/plugin-approvals': patch
---

fix(runtime): the server log names why a paused run was refused to everyone

Clause-②: no
Metadata-protocol: none
Skills-docs: none — no published skill names the member or the log line

With an automation service that does not implement `IAutomationService.suspendedRunOrganization`, or whose read of a run's organization fails, the resume and screen doors refuse every person but a platform administrator. The answer does not say why; the server log now does: once per service for the missing member, and on each request for a failed read.

The contract's documentation says exactly who is admitted without the member, and the approvals guide says how the slate of a request that names no organization is judged. A membership read by the approvals service applies the ADR-0091 validity bounds as the authorization resolver does. `sys_member` declares none today, so no answer changes.
