---
'@objectstack/spec': patch
'@objectstack/service-automation': patch
---

fix(automation)!: a restored run keeps the result its called run gave it

Clause-②: yes (narrowing) — a resume of a run parked on a `subflow` step whose called run completed with a result that is not kept is refused `409 RESUME_CHILD_PENDING`; `SuspendedRun` takes one more optional key, `handedOver`
Metadata-protocol: none
Skills-docs: updated here

<!-- adr-0087: not-required (no-migration-prescription) no key, stored row or authored value is converted: what moves is which result a restored run goes on with, so there is nothing for a migration to rewrite -->

- **A restored run goes on with the result it was given.** When a called flow or the last item of a batch completes and a later step fails, `restore-suspension` puts the run back with that result. Resume it with nothing: `inputs`, `output` and `branchLabel` of that resume are not taken, and not judged: a branch the step does not have or an incomplete form is set aside with the rest. A name reserved to the engine is still refused `INVALID_SIGNAL`.
- **BREAKING** for whoever resumes a run that waits for a called one. **When the platform reads that the called run completed, the calling run goes on only with the result that was kept.** If that result is not there (a pause kept before this version, a `SuspendedRunStore` of your own that does not return `handedOver` as it was saved, or a called run that ended before the calling run's pause was stored), the resume is refused `409 RESUME_CHILD_PENDING` and the run stays parked. To upgrade: cancel such a run (`POST /automation/:name/runs/:runId/cancel`) and start the flow again.
- **A `subflow` step with no `outputVariable` leaves every variable of its flow as it was**, also when that flow was itself called. Its result is at `<step id>.output`, as before. A run that was already waiting at such a step ends it as before.
