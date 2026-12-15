---
'@object-ui/app-shell': patch
---

fix(console): an out-of-office substitution on the approval timeline names both people

Clause-②: no
Metadata-protocol: none

When an approver is out of office and the approval goes to their cover, the approval timeline's row for it now names both people, "from Amy Lee to Bob Chen", with the reason below it as the row's note. Before, the row showed the stored note as written: two user ids and the reason.

The names come from the same directory read of users that names approvers elsewhere on the record page and the approval request page. The stored note is unchanged and still shows on hover. When the note is not in the shape the approvals service writes, or a person cannot be read (no user row, or the read is refused), the row keeps the stored note, as before. No prop or metadata changed. Nothing to migrate.
