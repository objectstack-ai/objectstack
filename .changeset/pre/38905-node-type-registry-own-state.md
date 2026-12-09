---
'@objectstack/service-automation': patch
---

**Shipped in 19.0.0-next.6**, whose CHANGELOG missed this entry; listed here one prerelease late.

refactor(automation): the engine's node-type registry owns its state

Clause-②: no
Metadata-protocol: none

Internal refactor, no behaviour change. The registered node executors and their published action descriptors, the node-type vocabulary seal, and the two once-per-engine warnings about it (a vocabulary never sealed, a pausing node type that declares no resume authority) now live in one module that owns their state; every public `AutomationEngine` member keeps its signature and answers as before. The published declaration of `AutomationEngine` changes only in its private members.
