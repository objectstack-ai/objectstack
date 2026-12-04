---
'@object-ui/i18n': patch
---

fix(app-shell): an approver who may read none of the submitted record's fields is told so instead of seeing an empty pane

Clause-②: no
Metadata-protocol: none

Who sees it: an approver who opens an approval request on an object they may not read, or whose fields they may not read.

- **The submitted-record card now says "You don't have access to this object's fields; ask an administrator."** where it used to draw nothing. The approver can tell an access gap from an empty submission.
- **Nothing more is shown than before.** The snapshot is still redacted for the reader, and the notice names no field and shows no value.
- New locale key `approvalsInbox.snapshotNoFieldAccess`.
