---
'@objectstack/plugin-approvals': minor
'@objectstack/plugin-auth': minor
'@objectstack/platform-objects': minor
---

feat(approvals,auth)!: a banned person is no longer asked to approve

Clause-②: yes (narrowing)
Metadata-protocol: none

An approval step that opens leaves out anyone whose ban is in force, whichever entry names them: a user, a record field, an expression, the submitter's manager, a team, a department, a position, a queue or a membership level. They cannot sign in, so their slot waited for good. When nobody is left, the step's `onEmptyApprovers` decides, and the administrators it may open on are read the same way. A delegate the banned person set is still asked. Requests that are already open keep their approvers.

**A step that asks everybody then asks one person fewer**, and a `minApprovals` larger than the number of people left is lowered to that number. To keep a second signature, name somebody else before or after the ban.

**Reassign now refuses a banned person** with `VALIDATION_FAILED` and says so; before, it accepted them and the request waited on somebody who cannot sign in. A decision output that names a banned person is refused too, and an escalation that leads only to banned people keeps the approvers and tells them. To hand a request to that person, end the ban first.

**Set Manager** still accepts a banned person. `POST /api/v1/auth/admin/set-user-manager` then answers `data.outcome: 'manager_banned'`, and the console shows a warning instead of "Manager updated".
