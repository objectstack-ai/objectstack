---
'@objectstack/plugin-approvals': patch
---

feat(approvals): a reassigned approval now shows on the record's activity stream

Clause-②: no
Metadata-protocol: none

When a pending approval step is handed to someone else, the record's activity stream (动态) now gets an entry, as it already did for a submission or a decision: "Approval reassigned from A to B", 「审批已由 A 转给 B」, with the step's label when the request has one. The parties are named by display name, never by id: a person by their account's name, a position by its name, and, for a reader with a locale, by its label in that locale. When the slot was moved by someone other than its holder (an administrator, or an approver moving a position's slot), the line names them too: "Approval reassigned from A to B by C". An administrator's reassignment that names no slot to hand over records no earlier holder, so its line reads "Approval reassigned to B".

The entry is shown in all eleven locales the approvals catalog carries, and only to the users who can read the record's approvals, as the other approval entries are.
