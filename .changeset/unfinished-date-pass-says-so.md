---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a background pass that did not finish says so in its run history

Clause-②: no
Metadata-protocol: none

The background job `sharing_passed_dates_recompute` brings sharing-rule access in step when a unit membership or position assignment date passes. A run that could not finish, or that could not recompute some people, is now stored in the job run history (`sys_job_run`, and `last_status` on `sys_job`) as `degraded` with a reason, where it read `success` before. The reason gives counts and names no person and no rule; the server log names them, as before. The next run repeats what is left, and a run that does all of its work reads `success`.
