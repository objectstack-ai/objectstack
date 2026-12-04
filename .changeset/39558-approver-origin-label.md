---
'@objectstack/plugin-approvals': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
---

fix(approvals): a queue or position approver's members are shown with the queue or position they stand for

Clause-②: yes
Metadata-protocol: none

Who sees it: anyone reading a record's approvals panel while its step waits on a `queue` or `position` approver.

- **Before**: the step opens one slot per member of the queue or position, and the panel named each person with nothing saying which queue or position they came from. Five names read as five separate approvers.
- **Now**: each person's chip says where they came from, `Zhang Wei · Billing Desk`. The label is the queue's or position's own: its declared item's label, a queue's `sys_queue` row label when no item declares it, else its machine name made readable.

The approvals read (`GET /approvals/requests` and `GET /approvals/requests/:id`) serves a new optional field on each request, `pending_approver_origins`: each still-pending slot that a `queue` or `position` approver expanded to, mapped to the approver reference(s) it came from (`{ "u7": ["queue:billing_desk"] }`). It is declared on `ApprovalRequestRow` (`@objectstack/spec/contracts`). The answer is the membership when the step opened, recorded as the request opens; it is never re-read. A person named outright, a literal `position:NAME` slot (an unstaffed position, which already names itself), and a request opened before this release carry no entry.

A legacy stored `queue:NAME` slot, which no current release writes, now reads as the queue's label instead of a truncated raw reference; the reference stays on hover.
