---
"@objectstack/service-automation": minor
---

fix(automation): a called flow that fails after its pause fails the node that called it, not every run above it

Clause-②: no
Metadata-protocol: none

A `subflow` or `map` node whose child paused (an approval, a screen, a wait) and failed after it was resumed now takes that failure as it takes one met inside the call. Before, every run above the child failed, whatever the node said.

- **A `fault` edge on the node is followed**, under every strategy. A flow that drew one and never saw it run after a pause now runs it, so read what it does.
- **`strategy: 'continue_on_error'` goes on.** The caller continues past the node, and a `map` starts its next item. The failed item's result is `{ $status: 'failed', $itemRunId }`.
- **A flow with neither is unchanged.** It fails where it waited, and the run above it is asked the same.
- **The answer to whoever resumed the child** is still the child's failure.
- **Who the caller continues as** is what the child's ending step ran as, as after a child that completed: bounded when an agent's delegation ended it.
- **Repair.** Restoring a child whose failure was taken re-arms the child alone. The caller has gone on, and takes no result from it.
