---
'@objectstack/plugin-approvals': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(approvals): a request no one can approve offers no reminder, and says what to do next

Clause-②: yes (widening)
Metadata-protocol: none

When an approval step is left with no approver (its one approver is the submitter the step excludes, and the organization has no other administrator), the record header still offered the submitter **Send reminder**, which reached no one, and named no way forward.

- **Send reminder** is drawn only while the request waits on at least one person. The declared `approval_remind` action's `visible` gate now also reads `pending_approvers`: an empty list, or one of `position:` / `team:` slots alone, hides it, because a reminder is sent to people only. A row served without `pending_approvers` keeps the button. The record's Approvals tab follows the same rule.
- **The record header** says that the request has no approver, with the next step for the person looking: the submitter reads to ask an administrator, and an administrator reads to reassign it.
- **Reassign** stands in the header as its own button for that administrator, still marked as an administrator override, instead of inside the override menu.
- **The Approvals tab** says the same in a notice, in every shipped language.

`@object-ui/i18n` gains six keys: `detail.approvalNoApprover`, `detail.approvalNoApproverAsk`, `detail.approvalNoApproverHandOn`, `approvalsInbox.noApproverNotice`, `approvalsInbox.noApproverAsk` and `approvalsInbox.noApproverHandOn`. What the server accepts is unchanged: the remind route still answers the submitter as before.
