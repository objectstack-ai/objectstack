---
'@objectstack/plugin-approvals': patch
---

fix(approvals)!: an approval does not open a further request once a newer approval was decided on the record

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed, renamed or re-shaped, and no stored row changes shape: what is narrowed is when an approval that is under way opens its next request, so there is nothing for a migration to rewrite. -->

**BREAKING** for an app whose object declares `closedStates` on its approval status field with `approved` or `rejected` among them, where more than one approval runs on the same record. An approval does not open a further request once a newer approval ended on the record in a decision the object closes on and the status field reads a closed value. A resubmission is refused `409 INVALID_STATE` with nothing recorded, and the error's `userMessage` says so in the reader's language: recall the request instead, and send the record for a new approval if it needs one. A later step opens no request and follows none of its out-edges: its flow run is cancelled with the runs that wait on it, a batch sign-off goes on to its next item, a line on the request's timeline says why, and the submitter and the organization's administrators are told. What the flow already did stays done and the status field is not written; the values the older approval changed are put back as where any approval ends without approving, so beside a newer approval that was approved its values stay, and beside one that was rejected the record goes back to what stood before. To let the older approval go on, move the record to an open value with an action of the app before its next request opens. Nothing changes where the object closes on neither `approved` nor `rejected`, where the newer approval ended with no decision, for an approval whose steps name another status field or none, or for the first request of an approval.
