---
'@objectstack/service-automation': patch
---

fix(automation): a branch whose subflow or map child parks, where the run cannot park, fails the run instead of silently dropping work

Clause-②: no
Metadata-protocol: none

A run parks at one place, and a resumed run continues from the step that parked, never back at the node whose out-edges led there. The flow schema already refuses the two shapes that lose work for the steps that always pause (`approval`, `approval_revise`, `screen`, `wait`): two of them on concurrent branches of one node, and a branch that pauses before the node's other out-edges. It cannot see a `subflow` or `map`, whose pause is decided by the child flow it names, so those shapes registered and ran, and lost work without an error:

- **Concurrent.** A node fanning out to an `approval` and to a `subflow` whose child parks on its own approval opened both requests. Decided parent first, the parent completed and the work after the `subflow` never ran. Decided child first, the child's completion consumed the parent's approval pause, the parent completed, and the parent's own request stayed `pending` with a decision answering `RESUME_TARGET_LOST`.
- **Sequential.** A node whose earlier true conditioned edge led into such a `subflow`, beside a later true conditioned edge to another step: the child's request opened and was decided, the run completed, and the later step never ran.

The engine now fails such a run with a named error on the pauses that actually happen, a child flow's pause included whatever step raises it, and cancels every child run a refused `subflow` / `map` started, so nothing is left parked:

- `durable pause on concurrent branches: node '<node>' runs its unconditional out-edges together, and more than one of those branches suspended — …`, naming each step that paused and the child flow it called;
- `durable pause before a later branch: node '<node>' took edge '<edge>', and node '<step>' (sub-flow '<child>') suspended on that branch while the same traversal still had to take edge '<edge>' …`, naming the edges left untaken.

Each message ends with the fix: chain the pausing steps onto one branch, make the branch that pauses the last one the node takes, or republish the child flow without a step that pauses. The error is a guard refusal, so a `fault` edge does not route it. It is the failed run's `error`; no failure step is logged for it (it is raised by the traversal, not by a node), so the run's step log ends where its branches stopped. Inside a `loop`, `parallel` or `try_catch` body the region error is raised instead, as for any pause there.

When it fires. A fan-out still answers at its first rejection, as it always has: when that is a pause, the run parks and the pause is stored at once, with the step log ending at the node it parked on; nothing waits on the other branches, so a branch that never settles holds nothing up. At the first branch that pauses too afterwards, or ends in this error or the region error, the run that had answered `paused` is failed, provided it still waits at the pause it answered with: that pause is withdrawn the way a resume claims it (the same node and correlation, inside the same in-process gate a resume takes), its record turns `failed` with the error (said once at `error` in the log), a parent flow waiting on it as a `subflow` fails with it, even when the parent's own pause is still being stored, and the child runs are cancelled. A run a decision has moved on by then, finished or parked again at another step, is left as it is, its new pause and that pause's child run untouched; the lost branch is logged at `error` and its child run cancelled. When the store cannot be read or claimed at that moment the run is not failed, and the `error` line says so and how to cancel it. When the two arrive before the node has answered, the run fails at once and nothing is stored. When a fan-out's first rejection is a failure, the run fails as before, and a branch that pauses after it has its child run cancelled. The after-the-answer check lives in the engine's process memory: an engine restarted between storing the pause and the late branch settling keeps the old behaviour, the run parked and the late branch's work lost without a word.

What still runs as before: a fan-out whose one pausing branch sits beside branches that do not pause; a branch that pauses with nothing left for the node to take after it; a later conditioned edge whose condition does not hold when the earlier branch pauses; a sibling that fails (with any other error) after another branch paused, which is dropped as before.

Not changed: what an author can write, and every door a flow passes before it runs (`objectstack validate`, the metadata save and publish, `registerFlow`, trigger arming). A request an `approval` opened before the run was refused stays `pending`; deciding it answers `409 RESUME_TARGET_LOST`; the approvals' sweep of requests whose run has ended releases it where the deployment schedules that sweep, and an administrator can recall it sooner.
