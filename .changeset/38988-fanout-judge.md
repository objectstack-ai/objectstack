---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): an approval whose flow fans out and one branch fails is abandoned, never approved

Clause-②: no
Metadata-protocol: none

When a flow's node fans out to branches that run together and one branch fails, or reaches an `end` that refuses, the run ends while the other branches keep going. The approval plugin could judge such an approval approved: the judgement after the decision ran as the run ended, while a branch that could still lead to the next approval step had logged nothing yet, and it placed the run at the failed branch, which leads to no later step. The record took `approved` with the next approver never asked. The reconciler, reading the stored log later, put the record back to `recalled`, so the two judgements could disagree.

Both now read it the same way, as the maintainer ruled: when the run ends, an approval step on another branch that has not finished counts as not done, and the approval is abandoned. The record is put back (`recalled`, or the value at submit where the object closes on `recalled`), and the request's timeline names the branch that had not finished. The judge reads the flow's out-edges that run together, and the steps the run logged by its end. A node that routes by its decision (an approval's `approve` and `reject` edges) is not a fan-out, so the branch it did not take is not read as open.

A failure another branch logged after the run ended is also no longer read as a failure the flow went on from. The outcome was abandoned before as well; the timeline now names the branch that was still open instead.
