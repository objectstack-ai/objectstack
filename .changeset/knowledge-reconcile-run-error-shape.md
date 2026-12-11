---
'@objectstack/service-knowledge': patch
---

fix(knowledge): a knowledge reconcile run's stored reason names each source and its status, never the provider's message

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator reading the `knowledge:reconcile` job's run history (`sys_job_run`).

- A reconcile run that could not finish a source is `degraded`, and its stored reason names each such source and its status (`failed`, `lease-lost`, `timed-out`), never the walk's own text. That text, which may quote the embedding provider or the store, is logged on the node that ran the reconcile, as before.
- A reconcile run that throws hands the job service the error's class, `code` and HTTP status, never the error's own text, which is logged at `warn` on that node. The run's status and retries are unchanged.
- Upgrading: the shape applies to runs after the upgrade. A run stored before the upgrade keeps its earlier stored reason until the run history's retention (the `sys_job_run` lifecycle) removes it.
