---
'@objectstack/objectql': patch
---

perf(objectql): the `async: true` hooks a commit releases start one a turn of the event loop

Clause-②: no
Metadata-protocol: none

An `async: true` hook on `afterInsert`, `afterUpdate` or `afterDelete` waits for the commit of its unit of work. A quote saved with ten lines released twenty runs of one hook at that commit, and all twenty started in one stretch. Each computes in the sandbox before its first database call, so the process answered nobody for about 0.4 seconds, on one core: neither the person who saved nor anyone else.

The runs now start one after the other, and the server takes up other work between two of them. Measured with a ten-line HotCRM quote on one core, the slowest other request during the save went from 0.43 seconds to 0.02–0.14, and with five people who save a five-line quote at the same time the last one waited 7.5–8.1 seconds in place of 9.5–9.6.

A run after the first can now start after the write has answered, and after the record-change flows that the write waits for. A test that saves and then checks what such a hook did has to wait for that result.

Nothing changes in what runs: the order is the order of the writes, a rollback still drops every run, a run does not wait for the one before it to finish, and a hook dispatched outside a unit of work starts at once.
