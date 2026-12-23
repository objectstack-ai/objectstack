---
'@objectstack/service-automation': patch
---

fix(automation): a run restored twice at the same moment is restored once, across processes too

Clause-②: no
Metadata-protocol: none

`restoreConsumedSuspension` guarded a second restore of one run only inside one engine, so two replicas over one database that restored the same stranded run at the same moment both put it back and both answered `restored: true`. The pause is now written only if none is stored for the run yet, and the store decides between the two: one restore answers `restored: true`, the other answers the existing `RUN_SUSPENDED` refusal naming the run, and it writes nothing (no run-log entry, no restore trace). A single restore answers exactly as before.

Both shipped stores, `ObjectStoreSuspendedRunStore` and `InMemorySuspendedRunStore`, gain `parkIfAbsent`, which does this. The guarantee comes from the table's primary key; a third-party `SuspendedRunStore` without `parkIfAbsent` re-arms through `save` as before. Nothing an author or an API caller writes changes.
