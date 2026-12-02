---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): an approval whose flow fans out and one branch fails is abandoned, never approved

Clause-②: no
Metadata-protocol: none

When a flow's node fans out to branches that run together and one branch fails, or reaches an `end` that refuses, the run ends while the other branches keep going. The approval plugin could judge such an approval approved. The judgement after the decision ran as the run ended, while a branch that could still lead to the next approval step had not finished. It placed the run at the failed branch, which leads to no later step, so the record took `approved` and the next approver was never asked. The reconciler, reading the stored log later, could put the record back to `recalled`, so the two judgements could disagree.

The maintainer ruled that when the run ends, an approval step on another branch that has not finished counts as not done, and the approval is abandoned. The judgement after the decision and the reconciler now read every case pinned here the same way. The record is put back (`recalled`, or the value at submit where the object closes on `recalled`), and the request's timeline names the node where the unfinished branch stood.

How a branch is read as unfinished:

- The judge reads the flow's out-edges that run together, and the steps the run logged by its end. It follows each branch of a fan-out past the nodes it had already logged, to the first node it had not reached. A branch counts where a step can still follow that node.
- An approval step's branch is the one its request's decision took (`approve`, `reject` or `revise`), so the branch a decision did not take is not read as open, even where two labels share a target. Where the label a node took is not recorded (a `decision` that declares `conditions`, or an approval step with no request row), every branch of it counts, whatever the run logged: which targets logged cannot tell the label, and a label no edge carries makes the engine run every edge. This can put a record back after a branch the flow did not take, also in a flow with no parallel branches. The seat accepted that cost in writing, the direction ADR-0162 tolerates as a resubmission. It never reads as finished a branch the engine ran. A node that chooses no label runs all its out-edges, even where they carry labels, so every branch of it counts.
- On a branch, a target of a conditional or default edge counts as decided only once the run logged a step for it, or a `skipped` step that passed it over. Otherwise it is undecided or still running, and counts as unfinished.
- A step logged as `skipped` (a gate that did not open) does not count as the node having run.
- Where the flow's body cannot be read when the run is judged, a branch that has logged nothing cannot be seen. The approval is then not judged until the reconciler's age bound has passed. After that it is put back where a step can follow the step last decided, the same rule as for a run that cannot be read.

A run that ends `refused` after the approval's latest request was rejected keeps `rejected`, even with another branch still open. The ruling concerns a record marked approved with an approver missing, and a rejection is an approver's decision. This applies to a refused run only. A run that failed, was cancelled or timed out was already put back before this change when it stopped between two steps, whatever the latest decision, and it still is.

A failure another branch logged after the run ended is also no longer read as a failure the flow went on from. The outcome was abandoned before as well; the timeline now names the branch that was still open instead.
