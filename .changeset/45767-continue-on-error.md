---
"@objectstack/spec": minor
"@objectstack/service-automation": minor
"@objectstack/metadata-protocol": minor
"@objectstack/platform-objects": minor
"@object-ui/app-shell": minor
"@object-ui/i18n": minor
"@object-ui/console": minor
---

feat(automation)!: a flow can go on after a failed step

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered flow-error-strategy-continue-removed, flow-error-strategy-continue-retired -->

`errorHandling: { strategy: 'continue_on_error' }` records a failed node and goes on down its ordinary out-edges, instead of ending the run.

**BREAKING** accept-set narrowing: `flow.errorHandling.strategy: 'continue'` is refused in new metadata. It was accepted and never read, so such a flow stopped at the failed node.

- **FROM → TO.** `strategy: 'continue'` → `strategy: 'continue_on_error'` for a flow that should go on, or `strategy: 'fail'` for one that should stop, which is what it did.
- **The one-line fix.** Write one of the two. `os migrate meta --from 19.0` lists the affected flows, and `--write` writes `'fail'`, so nothing a flow does changes.
- **A stored flow keeps running, and keeps stopping.** The conversion `flow-error-strategy-continue-removed` (protocol 19, retired from the load path) reads the old word as `'fail'`, and its notice names the flow. The flow's settings in Studio say that the setting never took effect and ask for a choice. Saving another change to the flow does not switch it over and does not answer for its owner: the old word stays stored until someone chooses. `os migrate meta --stored --apply` writes `'fail'` and names each flow in its report. A package duplicate copies such a flow with `'fail'`, so Studio does not ask on the copy.
- **Before you choose to go on**, read the nodes that follow a possible failure. They have never run in that case, and they may write records or send messages.
- **Loops, branches and batches.** The other items of a `loop` or a `map` go on. In a `loop` or `parallel` body the failed item's remaining nodes run too. A failed `map` item's result is `{ $status: 'failed', $itemRunId }`, and the node's `count` leaves it out. A failure in the `try` region of a `try_catch` still goes to its `catch`.
- **What later nodes read.** `$error` and `{{ <nodeId>.error }}`, as on a `fault` path. The variable the failed node should have set is unset, also one with a declared `defaultValue`, so in a loop it never holds the previous item's record and no decision takes a default for an answer. A node whose formula or text needs that value fails too, so nothing is sent with a blank. The flow's own `successMessage` or `errorMessage`, and the message of an `end` that refuses, is left out when it names such a value.
- **What still ends the run.** A `decision` or an edge condition that cannot be evaluated; an approval, a screen, a wait or another pausing node that could not open; a failed node of any type with a `label` on an out-edge, since it picks the way; a guard refusal; an `end` that refuses; a node type no installed plugin provides; and a failure inside an open transaction. A `fault` edge is followed first in every case where it was before.
- **The run's status.** It is `completed`, and `summary.failed` counts the failed nodes. Studio's run list and the Flow Runs page now show "Completed, failed steps: 2" in amber. That applies to every completed run with failed nodes, those a `fault` edge or a `try_catch` handled included.
- **Not covered yet.** A called flow or a `map` item that paused and fails after it was resumed fails the runs above it whatever their strategy.
- **Unchanged.** `'fail'` (the default) and `'retry'`.
