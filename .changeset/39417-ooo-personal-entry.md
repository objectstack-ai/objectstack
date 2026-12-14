---
'@objectstack/plugin-approvals': patch
'@objectstack/platform-objects': patch
---

feat(approvals): members set their own out-of-office delegation from Account → Inbox → Out of Office

Clause-②: yes
Metadata-protocol: none

Every member already reads, creates and edits their own `sys_approval_delegation` rows (no delete). They can now reach them: `@objectstack/plugin-approvals` contributes an **Out of Office** entry into the Account app's Inbox group (`nav_account_approval_delegations`), shown only where the object is registered. It opens a new `mine` list view of `sys_approval_delegation`, the caller's own rows (`delegator_id` is the caller).

Setup → Routing & Approvals → *Delegations (OOO)* is unchanged for administrators and now names its `active` view explicitly, so it keeps opening every delegation; `mine` is declared after `active`, so a link that names no view also still opens the full list. The object's description, shown on both pages, gains one sentence saying each person sets up their own under Account → Inbox → Out of Office.

New translation keys in every shipped locale: `apps.account.navigation.nav_account_approval_delegations` (`@objectstack/platform-objects`) and `objects.sys_approval_delegation._views.mine` (`@objectstack/plugin-approvals`); the description is re-translated.
