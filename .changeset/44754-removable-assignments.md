---
'@objectstack/spec': patch
'@objectstack/plugin-security': patch
'@objectstack/rest': patch
'@objectstack/client': patch
'@object-ui/app-shell': patch
---

feat(security): a delegated administrator is offered Remove wherever the server admits it

Clause-②: yes (widening)
Metadata-protocol: none

`GET /api/v1/security/my-delegable-scope` answers one more list, `removableAssignments`: which position assignments the caller may take away, by business unit and position. It names the units of a scope that are switched off too, where the caller may remove but not give. A position's members and holders lists in the console offer Remove from it, so a delegated administrator can clear up a business unit after it was switched off. The other lists keep their meaning, and what the server admits is unchanged.
