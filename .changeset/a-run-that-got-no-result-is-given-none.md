---
'@objectstack/service-automation': minor
---

fix(automation)!: a run whose called run or batch item ended with no result is given none

Clause-②: no (narrowing)
Metadata-protocol: semantic
Skills-docs: updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key is added, removed or re-shaped, every flow still parses and no stored row is converted; what moves at run time is which values of a resume request a waiting run takes, and that the output variable of a `subflow` step whose called run gave no result goes back to its declared default; which default a flow wants is the author's choice, made by hand -->

**BREAKING** a run that waits for a called flow or a batch item that ended with no result is given none.

- **A batch item.** A `map` step whose item run was cancelled goes on with the run's own values. The `variables`, `output` and `branchLabel` of the resume that moves it on (`inputs`, `output` and `branchLabel` of `POST /automation/:name/runs/:runId/resume`) are not taken. The item's slot holds the cancelled marker, as before.
- **A called flow.** A run paused at a `subflow` step whose called run ended with no result goes on along the way the flow has for no result. The same three are not taken. The step's output variable goes back to the `defaultValue` the flow declares for it, whatever it held: the result of an earlier call, also of the same step in a cycle, or a value an earlier step set. With no `defaultValue` it has no value.
- **How a flow tests for it.** For a called flow: declare a `defaultValue` for the output variable that no real result equals, and compare with it (for a flow whose output `decision` is `approved` or `rejected`: the output variable `signoff` with the default `{ decision: 'none' }`, tested as `signoff.decision == 'none'`). For a batch: `results[i]['$status'] == 'cancelled'`, where `results` is the step's `outputVariable`; its `count` leaves the item out.
- **After a recall.** A recall that goes on down the step's `reject` branch leaves a result, as any rejection does. A recall that cancels the run instead (from the revise window, or at a step with no `reject` branch) leaves no result: the `subflow` runs waiting on it end as cancelled with it, and a batch goes on to its next item with the cancelled marker in the slot. The person who recalled has nothing more to send. If a run that waits is still paused, whoever resumes it moves it on for no result, and the answer is the run's own: it does not list the values that were not taken.
- **What is still checked.** Before a called flow's caller goes on, an undeclared form key, a missing required form field, a branch the step does not have or a reserved name in the resume is refused, and the run stays paused.

Migration, for callers: a resume that moves such a run on needs no values of its own, except the required fields of a form the call first paused at; what it sends is not taken.

Migration, for flow authors: declare a `defaultValue` for the output variable of every `subflow` step whose result a later condition reads. A value an earlier step assigns as a fallback is not enough. With no `defaultValue`, a condition that reads the variable ends the run as failed. For a batch, read the cancelled marker in its results.
