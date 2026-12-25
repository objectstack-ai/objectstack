---
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
---

perf(runtime): an action call no longer computes the diagnosis of every object and action it checks against

Clause-②: yes (widening)
Metadata-protocol: none

Before an action runs, the server reads the environment's objects and actions to see whether two packages hold the action's name and whether another action owns its handler. Each of those reads also computed `_diagnostics`, a check of every whole document, and nothing on that path reads it. Measured on an app with 51 objects of its own, 30 people at once: confirming an order takes 148 ms of server time in place of 207 ms.

`getMetaItems` of the protocol takes a second argument for such a reader in the same process: `{ diagnostics: false }` answers the same list, with the same items hidden and the same credentials redacted, without `_diagnostics`. The metadata lists served over HTTP and MCP are unchanged, their `_diagnostics` and `ETag` included.
