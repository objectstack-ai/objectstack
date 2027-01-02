---
'@objectstack/plugin-approvals': patch
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

feat(approvals,auth)!: a banned person is no longer asked to approve

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says who a banned approver's slot goes to

**BREAKING** for a caller that hands a request to a banned person, and for a step that counts on one: see below. An approval step that opens leaves out anyone whose ban is in force, whichever entry names them: a user, a record field, an expression, the submitter's manager, a team, a department, a position, a queue or a membership level. They cannot sign in, so their slot waited for good. When nobody is left, the step's `onEmptyApprovers` decides, and the administrators it may open on are read the same way. A delegate the banned person set is still asked. A ban changes no request that is already open; a later renewed look-up of its approvers leaves the person out.

**A step that asks everybody then asks one person fewer**, and a `minApprovals` larger than the number of slots left is lowered to that number. One case waits instead: a team, a department, a position or a membership level whose people are all banned, beside other approvers, keeps its slot as one nobody is in does, and a step that needs it waits until an administrator reassigns it or the position gets another holder. To keep a second signature, name somebody else before or after the ban.

**Reassign now refuses a banned person** with `VALIDATION_FAILED` and says so; before, it accepted them and the request waited on somebody who cannot sign in. A decision output that names a banned member of the request's organization is refused too, and an escalation that leads only to banned people keeps the approvers and tells them. To hand a request to that person, end the ban first.

**Set Manager** still accepts a banned person. `POST /api/v1/auth/admin/set-user-manager` then answers `data.outcome: 'manager_banned'`, and the console shows a warning instead of "Manager updated".

<!-- adr-0087: not-required (no-migration-prescription) No metadata spelling changes: every approver entry stays valid as written, and who is asked depends on which people are banned when a step opens, which no rewrite of the source can answer. -->
