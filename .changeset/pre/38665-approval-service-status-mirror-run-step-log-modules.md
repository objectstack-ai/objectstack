---
'@objectstack/plugin-approvals': patch
---

**Shipped in 19.0.0-next.6**, whose CHANGELOG missed this entry; listed here one prerelease late.

refactor(plugin-approvals): the approval service's status-mirror vocabulary and run step-log readers move to their own modules

Clause-②: no
Metadata-protocol: none

No behaviour change. The status mirror's markers, notice topics and snapshot keys, and the readers of a run's step log (where a terminal run stopped, which steps it logged after its end, whether its log was cut, the child runs it names) together with the bounds on what one judgement of an approval reads (`MAX_RUNS_READ_PER_APPROVAL`, `RECONCILER_AGE_BOUND_MS`, `HISTORY_STEPS_KEPT`) now live in modules of their own inside the package; the package exports the same names with the same values and types.
