---
'@objectstack/plugin-approvals': patch
---

fix(approvals)!: the flow after an approval does not go on from a pause once a newer approval opened on the record

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed, renamed or re-shaped, and no stored row changes shape: what is narrowed is when the flow run of a finished approval goes on from a pause, so there is nothing for a migration to rewrite. -->

**BREAKING** for an app whose object declares `closedStates` on its approval status field with `approved` or `rejected` among them, where more than one approval runs on the same record and the flow of one pauses after its approval. Once the outcome of an approval was written on the record as a closed value, its flow goes no further from a pause where a newer approval has opened a request on the same status field since, whether that one is pending, decided or recalled. Where the object closes on `rejected` and not on `approved`, the flow after an approval that was approved goes no further once a newer approval was rejected and the status field reads a closed value. The run is cancelled with the `subflow` runs that wait on it, a batch records the item as cancelled and goes on to its next item, no `reject` and no `fault` edge is followed, a line on the request's timeline says why, and the submitter and the organization's administrators are told. What was already done stays done, and the record is not written. A resume of that run is answered `RUN_NOT_FOUND` with the reason. What to do: let the flow of the newer approval do what follows an approval, or do it before the pause. Nothing changes where no newer approval opened, whatever the record's status reads by then, where the newer approval is on another record or another status field, or where the object closes on neither `approved` nor `rejected`.

The exported `ApprovalAutomationSurface` gains an optional member for it: the executor passed to `registerNodeExecutor` can carry `judgeResume`, the engine's question before a run goes on from a pause. A host that passes an engine which never asks it sees no change.
