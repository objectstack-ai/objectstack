---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/trigger-record-change': patch
'@objectstack/service-automation': patch
---

feat(automation): the flows of a bulk write no longer wait for each other's outside calls

Clause-②: yes (widening)
Metadata-protocol: none

A bulk create, update or delete starts one flow run per row and waits for all of them. They ran one after another, so 55 rows whose flow calls a service that takes a second held the save for about a minute.

- The runs now take turns. One works at a time, and while it waits for the answer of an `http` or `connector_action` step the next row's run goes on. At most 10 rows have a run under way. The save still answers when every run has returned.
- The time a run waits for its turn does not count against a step's `timeoutMs`.
- Flows without an outside call run as before: one row after another, in row order.
- After an outside call the order is the order of the answers. A value that a flow read before the call may have been changed by another row's run when it goes on, so read it after the call.
- Outside a transaction, the after-save flows of a bulk write now run after the hooks of its last row, as they already did inside one. Before, each ran between the hooks of its row and those of the next.
- `@objectstack/core` exports `runInTurns`, `waitOutside`, `forkTurn`, `keepTurn` and `withTimeLimit`. A plugin's own flow step that calls an outside service can wrap the call in `waitOutside`. The action of a connector is called that way as a whole: one that reads and writes records itself is not kept apart from the runs of the other rows. Neither is a step that was given up at its `timeoutMs` and goes on in the background.
- `ObjectQL.runAwaitedAfterOpenUnitsCommit` takes the hook context as an optional second argument. With it, the work takes turns with the like work of the write's other rows; without it, nothing changes.
