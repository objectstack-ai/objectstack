---
'@objectstack/service-automation': patch
---

fix(automation)!: a batch goes on only past an item it could read

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes and nothing is rewritten; what narrows is when a resume request is accepted, and a refused one can be sent again -->

**BREAKING** accept-set narrowing of the run resume.

- A batch goes on only past an item it could read. While the suspended-run store cannot be read, `AutomationEngine.resume` of a run paused at a `map` step is refused, no run changes, and the same resume can be sent again. The same holds for a resume of the run that called the batch: both stay paused.
- The answer is `STORE_UNAVAILABLE` or, for some reads, one of two other codes. `POST /automation/:name/runs/:runId/resume` answers `STORE_UNAVAILABLE` as `503`. It can answer `RESUME_CHILD_PENDING` (`409`) when only what the store holds of the item could not be read, and `RESUME_IN_PROGRESS` (`409`) when the calling run could not read the batch.

Migration, for callers: on `STORE_UNAVAILABLE`, send the same resume again once the store answers. After a store outage, send it again on the two `409` codes too, before acting on what their message asks.
