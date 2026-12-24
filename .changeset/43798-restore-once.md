---
'@objectstack/service-automation': patch
---

fix(automation): a run restored twice at the same moment is restored once, across processes too

Clause-②: yes (widening)
Metadata-protocol: none

`restoreConsumedSuspension` guarded a second restore of one run only inside one engine, so two replicas over one database that restored the same stranded run at the same moment both put it back and both answered `restored: true`. The pause is now written only if none is stored for the run yet, and the store decides between the two: one restore answers `restored: true`, the other answers the existing `RUN_SUSPENDED` refusal naming the run, and it writes nothing (no run-log entry, no restore trace). A single restore answers as before: the run is parked under the flow key it is filed under now, and the restoring process lists it among its suspended runs.

The published surface widens by one method and the two type names that describe it: both exported stores, `ObjectStoreSuspendedRunStore` and `InMemorySuspendedRunStore`, gain a public `parkIfAbsent(run)`, which does this. The guarantee comes from the table's primary key. A host's own `SuspendedRunStore` that implements `parkIfAbsent` with this contract (`ParksSuspensionIfAbsent`, answering a `SuspensionParkOutcome`, both now exported by name) gets the same one-restore exclusion, because the engine calls it whenever it is present; one without it re-arms through `save` as before. Nothing an author or an API caller writes changes.
