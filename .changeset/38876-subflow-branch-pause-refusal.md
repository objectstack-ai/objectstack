---
'@objectstack/service-automation': patch
---

fix(automation): a branch whose subflow or map child parks, where the run cannot park, fails the run instead of silently dropping work

Clause-②: no
Metadata-protocol: none

A run parks at one place, and a resumed run continues from the step that parked, never back at the node whose out-edges led there. The flow schema already refuses the two shapes that lose work for the steps that always pause (`approval`, `approval_revise`, `screen`, `wait`): two of them on concurrent branches of one node, and a branch that pauses before the node's other out-edges. It cannot see a `subflow` or `map`, whose pause is decided by the child flow it names, so those shapes registered and ran, and lost work without an error:

- **Concurrent.** A node fanning out to an `approval` and to a `subflow` whose child parks on its own approval opened both requests. Decided parent first, the parent completed and the work after the `subflow` never ran. Decided child first, the child's completion consumed the parent's approval pause, the parent completed, and the parent's own request stayed `pending` with a decision answering `RESUME_TARGET_LOST`.
- **Sequential.** A node whose earlier true conditioned edge led into such a `subflow`, beside a later true conditioned edge to another step: the child's request opened and was decided, the run completed, and the later step never ran.

The engine now fails such a run the first time the shape happens, with a named error, and cancels every child run a refused `subflow` / `map` started, so nothing is left parked:

- `durable pause on concurrent branches: node '<node>' runs its unconditional out-edges together, and more than one of those branches suspended — …`, naming each step that paused and the child flow it called;
- `durable pause before a later branch: node '<node>' took edge '<edge>', and node '<step>' (sub-flow '<child>') suspended on that branch while the same traversal still had to take edge '<edge>' …`, naming the edges left untaken.

Each message ends with the fix: chain the pausing steps onto one branch, make the branch that pauses the last one the node takes, or republish the child flow without a step that pauses. The error is a guard refusal, so a `fault` edge does not route it, and it keeps the `EXECUTION_ERROR` step code every thrown failure carries. Inside a `loop`, `parallel` or `try_catch` body the region error is raised instead, as for any pause there.

What still runs as before: a fan-out whose one pausing branch sits beside branches that do not pause; a branch that pauses with nothing left for the node to take after it; a later conditioned edge whose condition does not hold when the earlier branch pauses. A fan-out answers as soon as its first branch pauses, as before, unless another branch still running may pause too (it reaches a step that pauses, or a `subflow` / `map` whose child flow can): only then does it wait for its branches to settle, to see whether a second one pauses.

Not changed: what an author can write, and every door a flow passes before it runs (`objectstack validate`, the metadata save and publish, `registerFlow`, trigger arming). A request an `approval` opened before the run was refused stays `pending`; deciding it answers `409 RESUME_TARGET_LOST`, and an administrator recalls it to release the record.
