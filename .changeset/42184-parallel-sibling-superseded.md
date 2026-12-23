---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): a returned approval request is no longer refused as superseded because a parallel step opened on the same run

Clause-②: no
Metadata-protocol: none

A flow stored before one node leading to two approval steps was refused still runs, with a warning. When its first step was sent back before the slower branch reached the second one, the second step's request opened on the same run and the engine closed it. The returned request then answered `INVALID_STATE: a newer approval request supersedes this one` to both Recall and Resubmit, and served `viewer.superseded: true`, so its page offered neither. The run stayed paused with nobody able to move it.

Recall and Resubmit now refuse a returned request only when the approval went on past it: a later round of the same step, or a request opened after this one was resubmitted. A request a parallel step opened is not that, so both work, and `viewer.superseded` answers the same. A request that was resubmitted is refused as before.

Two requests of one run stamped at the same instant are now ordered by `id` as well, so every read of the newest one agrees on any driver.
