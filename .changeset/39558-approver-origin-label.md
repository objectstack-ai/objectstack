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
- **Now**: each person's chip says where they came from, `Zhang Wei · Billing Desk`. A queue's label is the one the server resolved for the queue the step addressed in its own flow's package; a position's is its declared item's label; else the machine name made readable.

The approvals read (`GET /approvals/requests` and `GET /approvals/requests/:id`) serves a new optional field on each request, `pending_approver_origins`: each still-pending slot that a `queue` or `position` approver expanded to, mapped to the approver reference(s) it came from (`{ "u7": ["queue:billing_desk"] }`). It is declared on `ApprovalRequestRow` (`@objectstack/spec/contracts`). The answer is the membership when the step opened, recorded as the request opens; it is never re-read. A person named outright, a literal `position:NAME` slot (an unstaffed position, which already names itself), and a request opened before this release carry no entry.

Beside it the same reads serve a second new optional field, `pending_approver_origin_labels`: each `queue:NAME` origin mapped to the label of the queue the step resolved, at the step's flow package and directory organization (`{ "queue:billing_desk": "Billing Desk" }`), also declared on `ApprovalRequestRow` and recorded when the step opened. Two packages may each ship a queue of the same name; this label is the one the step actually used. A reference with no entry (no queue resolver, a failed read) reads as its name.

Where the console must label a queue by its bare name itself and the registry lists that name more than once, it shows the name made readable rather than either package's label.

A legacy stored `queue:NAME` slot, which no current release writes, now reads as the queue's label instead of a truncated raw reference; the reference stays on hover.
