---
'@objectstack/service-automation': patch
---

fix(automation): restoring a stranded run puts the pause it consumed back at most once

Clause-②: no
Metadata-protocol: none

A run whose resume failed after the pause was consumed keeps that pause as a snapshot on its history row in `sys_automation_run`, and `restoreConsumedSuspension` puts the pause back from it. The snapshot used to stay on the row until the run's next terminal write replaced the row. That write is not awaited and can fail, so a restore issued later could find the snapshot and park a run again that had gone on since.

The restore now takes the snapshot off the row in the same decision as it parks the pause, and only while the row is still the record it read. The row keeps its status `failed` and its error. A restore that does not get the snapshot refuses with one of the existing codes (`NO_CONSUMED_SUSPENSION`, `RUN_SUSPENDED`, `RUN_COMPLETED` or `RUN_CANCELLED`) and leaves no pause behind. Every run of a nested chain follows the rule on its own row. When the store fails while the pause is being put back, the restore now refuses with `STORE_UNAVAILABLE` and can be issued again, where it used to keep the pause in the memory of one process.

A run that was restored, and whose process stops in the middle of the resume that follows, has no snapshot any more: `restoreConsumedSuspension` and `inspectConsumedSuspension` answer `NO_CONSUMED_SUSPENSION` for it, as they do for a run that never stranded and whose process stops in the middle of a resume.

The history row of a run that was started without an organization now takes the run's later ends too. The row is given an organization when it is inserted, and the next write, for a run that was restored and ended again, tried to clear it and was refused, so the row went on telling the earlier end.

Suspended-run stores of your own need no change. A store without the new optional member is used as before.
