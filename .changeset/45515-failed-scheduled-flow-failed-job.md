---
"@objectstack/service-automation": patch
"@objectstack/trigger-schedule": patch
---

Metadata-protocol: none
Clause-②: yes (widening)

A scheduled flow whose run fails is now recorded as a failed job.

Before, a scheduled flow could fail every night while the list of background jobs (`sys_job`) and the job run history (`sys_job_run`) said `success`, and running the failed run again was refused because it counted as delivered. Now:

- the job run is `failed` and carries the flow's own error, the job's last status is `failed`, and its failure count goes up;
- for a flow with a `schedule`, `replay()` on the job service runs the failed window again without `force`, until the next tick begins a new window; once a run of that window succeeds, a further plain `replay()` is refused, as before;
- a flow that acts on records by date (a `timeRelative` start) still tries every matched record. If any of them failed, the job run is `failed` and says how many failed and why the first one did. A sweep whose query failed is a failed job run too. A later sweep of the same window does not try a failed record again; a plain `replay()` of the job in that window does, and runs no record that succeeded. The failed records are in the flow's run history (`sys_automation_run`, `status` `failed`, `trigger_record_id`).

A run that completes or pauses is recorded as before, and so is a flow that is switched off. A run that is refused before it starts, for example because the flow's own definition is not valid, is a failed job run. These packages retry nothing by themselves, and the schedule goes on to its next tick. **Expect jobs that were failing unseen to show as failed after this upgrade.**

For code that embeds these packages:

- The callback the engine hands a `FlowTrigger` now answers a `FlowTriggerRunFailure` (`{ outcome: 'failed', error }`) when the run it fired failed, and nothing otherwise. It still does not throw, and a trigger that ignores the answer behaves as before. The type is exported from both packages. TypeScript code that takes the callback's type from `FlowTrigger` and then keeps, returns or hands on its answer as a `Promise<void>` or a `JobHandler` no longer compiles: type a kept callback `Parameters<FlowTrigger['start']>[1]`, and `await` the answer instead of returning it. A trigger that writes the old type on the parameter of its own `start` still compiles.
- The job handler these triggers register now rejects when the run failed, which is how the `JobHandler` contract says `failed`. The job services in `@objectstack/service-job` record it and keep the schedule; their `trigger()` and `replay()` still resolve, and the failure is in the run they record. A job service of your own gets a rejecting handler from a flow for the first time: it must catch it, as the contract has always asked. If it retries by its own default, the retry finds the window already claimed and runs nothing. For a flow with a `schedule` it reads as a success; for a date-based flow it is `degraded` and names the failed records.
