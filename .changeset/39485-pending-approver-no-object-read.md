---
'@objectstack/plugin-security': patch
---

fix(security): the pending approver reads the record under review, its attachments and its comments even when no permission set grants them the object

Clause-②: no
Metadata-protocol: none

Who sees it: an approver whose permission sets do not grant read on the object they are asked to approve (the usual case when the approver is the submitter's manager).

- **While their step is pending**, that approver opens the one record the request is about: by id, in the list (that record alone), its attachments and field-owned files (download), and its comment and activity thread. `security/explain` answers the read as allowed and names the approval request.
- **Nothing wider.** Every other row of the object stays refused, by id, in the list, in a count and on its files, also on an object whose rows are readable org-wide. Read only: an edit stays refused, and export stays refused. An agent acting on the approver's behalf, a caller from another organization and anyone not on the slate get nothing.
- **It closes with the step.** Once the step is approved, rejected or reassigned, the next read is refused again.
- Correction to an earlier release note: the pending-approver read added in an earlier release said "the approver still needs read on the object itself". That is no longer true: being on the pending step's slate (or holding the approval override) is enough, for that one record.

No metadata key is added and nothing needs configuring.
