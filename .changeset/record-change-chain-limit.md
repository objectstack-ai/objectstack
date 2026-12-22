---
'@objectstack/service-automation': minor
---

fix(service-automation)!: a chain of record-change flows is limited to 16 runs

Clause-②: no (narrowing)
Metadata-protocol: semantic
Skills-docs: none — no skill teaches how many record-change runs may follow from one write; the flows docs page does, and it is updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key is added, removed or re-shaped, every flow still parses and no stored row is converted; what moves is that a record-change run past the chain limit is refused at run time, and which start condition ends the chain is the author's choice, made by hand -->

**BREAKING** a record-change run past the limit is refused; it ran before. No value turns the limit off.

- **What is refused.** When a record-change flow writes a record that starts another record-change flow, the two runs belong to one chain. A chain can hold 16 runs. The next one is refused before its start condition is evaluated. The records already written stay, and the write that would start it is refused before anything is stored.
- **What the author sees.** A `failed` run in the history of the flow that made the write, whose error names the newest flows of the chain. The server log has a `warn` line for the refused write and an `error` line for the failed run.
- **What is not limited.** How many records one run writes: the limit counts the length of a chain, not its breadth. A write a person or an integration makes starts a new chain, a `subflow` or `map` child adds nothing to it, and once the newest run in the chain started an hour ago or more, the next run starts a new one.
- **Who moves, and the fix.** A flow that relied on more than 16 runs following one another within the hour: give one of the flows the error names a start condition that is false once its work is done. If the longer chain is intended, the host raises the limit with `maxRecordChangeChainDepth`, a new option of `AutomationServicePlugin` and `AutomationEngineOptions`: a whole number of at least 1. Any other value fails at construction.
- **New export:** `DEFAULT_MAX_RECORD_CHANGE_CHAIN_DEPTH`.
