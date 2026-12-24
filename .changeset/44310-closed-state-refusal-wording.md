---
'@objectstack/spec': patch
'@objectstack/service-storage': patch
'@objectstack/setup': patch
---

fix(spec, service-storage, setup): a record locked by its status is no longer called "closed" in the refusal

Clause-②: no
Metadata-protocol: none

An object that declares `closedStates` can lock a document in any status, such as a confirmed order. The refusal said "This Sales Order is closed", so people looked for a way to reopen an order that was never closed. It now says that the record cannot be changed or deleted in its current status, and neither can its lines. The refusal of a delete that would also remove such a record, and the upload link's refusal, say the same reason, and so does the Setup help page on access. All languages those texts ship in are changed. The code and status (`409 RECORD_LOCKED`), the message keys and their placeholders are unchanged, and a deployment's own translation of a key still wins.
