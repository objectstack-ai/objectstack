---
'@objectstack/plugin-approvals': patch
---

fix(approvals): a returned request beside a parallel branch can be resubmitted or recalled, and is closed when its run ends

Clause-②: no
Metadata-protocol: none

The first two cases need a flow stored before one node leading to two approval steps was refused. Such a flow still runs, with a warning; a new one is refused when it is saved.

- **Two branches that lead to the same approval step.** When the step's request was sent back before the slower branch arrived, the branch opened a second request on that step and the engine closed it at once. The returned request then answered `INVALID_STATE: a newer approval request supersedes this one` to both Resubmit and Recall, and the run stayed paused. A request the engine closed as it opened is not a later round, so both work now, and `viewer.superseded` says the same. A later round, or a later step, still supersedes.
- **A run that ends while a returned request waits for its submitter.** Where a parallel branch had opened a newer request on the run, the returned one was left `returned` for good. It is now closed as `recalled`, as it is without the other branch: when the run is cancelled or fails, and by the periodic sweep, which also closes the requests such runs left behind before this change.
- **Approvals that overlap on one record.** An approval with any request that holds no recorded prior values keeps its own changes when it ends without approving, as it does where it is alone.
