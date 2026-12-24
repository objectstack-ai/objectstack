---
'@objectstack/plugin-approvals': patch
---

fix(approvals)!: an approval does not open a further request once a newer approval was decided on the record

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed, renamed or re-shaped, and no stored row changes shape: what is narrowed is when an approval that is under way opens its next request, so there is nothing for a migration to rewrite. -->

**BREAKING** for an app whose object declares `closedStates` on its approval status field with `approved` among them, where more than one approval runs on the same record. An approval does not open a further request once a newer approval was decided on the record and the status field reads a closed value. A resubmission is refused `409 INVALID_STATE` with nothing recorded, and the error's `userMessage` says so in the reader's language: recall the request instead, and send the record for a new approval if it needs one. A later step opens no request and follows none of its out-edges: its flow run is cancelled with the runs that wait on it, a batch sign-off goes on to its next item, a line on the request's timeline says why, and the submitter and the organization's administrators are told. What was already done stays done, and the record keeps the status of the newer approval. To let the older approval go on, move the record to an open value with an action of the app before its next request opens. Nothing changes where the object does not close on `approved`, where the newer approval ended with no decision, or for the first request of an approval.
