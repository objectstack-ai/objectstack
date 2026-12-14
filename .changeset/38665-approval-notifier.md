---
'@objectstack/plugin-approvals': patch
---

refactor(plugin-approvals): the approval service sends its notifications through one internal notifier module

Clause-②: no
Metadata-protocol: none

No behaviour change. The one notification fan-out every approval door sends through, the submitter's notice of how their approval ended, and the action-link pages' link to the Console's inbox now live in an internal notifier module that each `ApprovalService` builds once. The module reads the service's messaging slot when it sends, so a messaging service attached after the service is built is the one used, and it names records through the service's one display module. The package exports the same names, and `ApprovalService` keeps the same public members and types.
