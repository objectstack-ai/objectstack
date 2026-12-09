---
'@objectstack/plugin-security': patch
---

feat(plugin-security): every member reads, creates and edits their own out-of-office approval delegations, and nobody else's

Clause-②: yes
Metadata-protocol: none

Who sees it: every signed-in member of an organization, and any app that relies on the platform's member baseline (`member_default`).

- **Before:** the member baseline did not name `sys_approval_delegation`, so a member (or a delegated administrator) who tried to declare their own out-of-office delegation was refused `403 PERMISSION_DENIED`. Only an organization owner or administrator (and the platform administrator) could reach the object, each for themselves.
- **Now:** `member_default` grants read, create and edit on `sys_approval_delegation`, with no delete, and two row policies decide which rows:
  - `sys_approval_delegation_self` (no `positions`): a holder reads and writes only the rows that name them as delegator (`delegator_id == current_user.id`, on read and as a write check). A colleague's delegation is not listed, not counted and not found by id (`404 RECORD_NOT_FOUND`), and cannot be edited; a member's own row cannot be moved to another delegator (`403 PERMISSION_DENIED`). A delegated administrator is narrowed the same way.
  - `sys_approval_delegation_org_admin`: organization owners and administrators keep every row of their organization, as before.
- **Unchanged:** who may be named as delegator. A write naming someone else is still refused `403 FORBIDDEN` by the approvals plugin's write guard, for administrators too; an omitted delegator is still stamped to the caller. Delete stays out of the member baseline: a member ends a delegation early by editing its end time (`403 PERMISSION_DENIED` on delete). An external member gets nothing. Routing still reads delegations as the system, and the delegate does not read the row that names them.
- **Narrowed for some readers:** a holder of another set that reads this object (for example the shipped read-only viewer set) who is not an organization owner or administrator now reads only the rows naming them as delegator, because the own-row policy binds every holder of the member grant.
