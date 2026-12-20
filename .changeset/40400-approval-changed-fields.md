---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@objectstack/spec': patch
---

feat(app-shell): the approval request page shows each changed field as before → requested, and an inbox row shows the first one

Clause-②: no
Metadata-protocol: none

An approver can now see what a request changed. Before this, the request page drew the record as submitted, and its "Changed" marker compared that record with the record as it is now, so it never showed what the submitter changed.

- **Request page.** A "Changed in this request" card above "As submitted" lists each field the save that started the approval changed. Each row shows the value before that save and the value this request asks for. Values are drawn through the record page's own cell for their type, so a percent reads as a percent, an amount carries its currency, and an option shows its label. The values come from what the request itself holds (`prior_values`, and `opening_reading`, else `payload`), never from the record as it reads now. A field the reader may not read is not listed. A request that holds no prior values (a manual submit, a create, or one opened before requests recorded them) draws no card.
- **Inbox.** On the full-page inbox's approvals tab and on the bell's approval item, a request's row adds one line: its first changed field, before → requested, and how many more fields it changed.
- **Language packs.** The new strings are in all eleven built-in packs. The "N more changes" label is a count family.
- **Liveness ledger.** `field/settledWhen`'s evidence now cites `submittedFieldFace.tsx#FieldFace`, where the approval page's field cell moved; what it records is unchanged.
