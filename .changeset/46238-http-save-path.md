---
'@objectstack/service-automation': patch
---

fix(automation): saving a record no longer waits for the outside service that its flow calls when no outbox is wired

Clause-②: no
Metadata-protocol: none

- A flow that starts after a record is created, changed or deleted, and calls an outside service with a durable `http` step, held the save until that service answered on a deployment that has no messaging HTTP outbox. The step now sends the request once, in the background, as the documentation already said: the save does not wait, the run does not see the outcome, and a request that fails is logged as an error. A flow that such a run calls with `subflow` or `map` does the same.
- Unchanged: with an outbox wired, the request is queued and retried. A run before the save, on a schedule or started by hand sends the request inline and gets its outcome, and so does a run that goes on after a pause, such as an approval or a wait.
