---
'@objectstack/service-automation': minor
'@objectstack/trigger-record-change': minor
---

fix(service-automation,trigger-record-change)!: at the record-change chain limit, the write is refused, not only the run

Clause-②: yes (narrowing)
Metadata-protocol: semantic
Skills-docs: none — no skill teaches the record-change chain limit; the flows docs page does, and it is updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key is added, removed or re-shaped, every flow still parses and no stored row is converted; what moves is that a write which would start a record-change run past the chain limit is refused at run time, and which start condition ends the chain is the author's choice, made by hand -->

**BREAKING** inside a chain of record-change runs that is at its limit, a write that would start one more run is refused before anything is stored.

- **What is refused.** A create, an update or a delete made by the last run the limit allows, or by a script or a hook inside it, when a record-change flow is armed on that object for that event, before-save and after-save alike. Also a write whose roll-up updates a parent that such a flow starts on. That is decided by object: every write of such a child counts, also one that changes no summed field, and so does a restore from the recycle bin, which may bring such records back. A record is never saved without the flow that should have run for it.
- **The start condition is not considered.** A flow whose condition would have been false counts too, because the record can still change before it is stored.
- **What the author sees.** The step that made the write fails with the limit's text, so the `failed` run is in the history of the flow that wrote. The text names the flow that did not start, its object and the newest flows of the chain. The flow that did not start has no run. The server log has a `warn` line for the refused write and an `error` line for the failed run.
- **What stands.** A row the platform writes itself (a run's history, an audit row, a delivery's status) is always stored, and so is the roll-up it causes. Only the run it would start is refused, and recorded as before.
- **Who moves, and the fix.** Only a chain of 16 runs or more within the hour. Give one of the flows the error names a start condition that is false once its work is done, or raise the limit with `maxRecordChangeChainDepth`.
- **For a custom trigger.** The `record_change` binding a trigger is started with carries `refuseWrite`, a function to ask ahead of a write. A returned text means the write must be refused with it. A trigger that does not ask lets the write stand, and the engine refuses the run alone.
