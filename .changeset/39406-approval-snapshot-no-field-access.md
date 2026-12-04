---
'@object-ui/i18n': patch
---

fix(app-shell): an approver who may not read the object now sees the submitted record on the approval request page

Clause-②: no
Metadata-protocol: none

Who sees it: an approver who opens an approval request on an object their permission sets do not let them read, which is the usual case when the approver is the submitter's manager.

- **The submitted record is drawn instead of an empty area.** The server already sends the submission to the approver, without the fields an administrator hid from them; the page used to drop it because the object's definition is not served to that approver. It now draws the served fields under the labels the server sends, with linked records by name.
- **When the server sends no field at all**, the card says "You don't have access to this object's fields; ask an administrator." instead of staying empty.
- **Nothing more is shown than the server sends.** Field-level redaction is unchanged, and opening the live record still needs read on the object.
- New locale key `approvalsInbox.snapshotNoFieldAccess`, in every locale pack.
