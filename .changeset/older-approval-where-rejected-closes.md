---
'@objectstack/plugin-approvals': patch
---

fix(approvals)!: an older approval goes no further beside a newer one on an object that closes on `rejected` alone either

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed, renamed or re-shaped, and no stored row changes shape: what is narrowed is when an approval that is under way, or the flow of one that is over, goes on, so there is nothing for a migration to rewrite. -->

**BREAKING** for an app whose object declares `closedStates` on its approval status field with `rejected` and without `approved` among them, where more than one approval runs on the same record. An older approval goes no further there beside a newer one either:

- An approval does not open a further request once a newer approval was rejected on the record and the status field reads a closed value. A resubmission is refused `409 INVALID_STATE` with nothing recorded, and the request can still be recalled. A later step opens no request: its flow run is cancelled, and the submitter and the organization's administrators are told.
- The flow after an approval that was rejected goes no further from a pause once a newer approval opened a request on the same status field. The run is cancelled, and the same people are told.
- The flow after an approval that was approved goes no further from a pause once a newer approval was rejected on the record and the status field reads a closed value. It ends the same way.

What to do: to let an older approval go on beside a newer one that was rejected, move the record to an open value with an action of the app first. After an approval that was rejected that does not help: let the flow of the newer approval do what follows an approval, or do it before the pause. Nothing changes where the object closes on `approved`, on neither of the two, or on no value. An older approval still opens its next request beside a newer one that was approved, and the flow after an approval that was approved goes on beside one that is pending, approved or recalled, because the object does not close on that.
