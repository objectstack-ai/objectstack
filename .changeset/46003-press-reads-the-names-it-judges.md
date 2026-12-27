---
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
---

perf(runtime): pressing a button no longer lists every object and action of the environment

Clause-②: yes (widening)
Metadata-protocol: none

Before an action runs, the server checks whether two packages hold the action's name and whether another action owns its handler. For that it listed every object once and every action twice, so each object and action added to an app made every button slower. It now asks for the names it judges. Measured on an app of one object and one action, and on the same app with 200 more objects of two actions each: a press takes 4 ms and 6 ms, in place of 4 ms and about 140 ms. Who may press what is unchanged. An environment that keeps its objects and actions as stored rows gains less, because each press still reads every stored action once.

`getMetaItems` of the protocol takes one more option from a reader in the same process, `namesOf`: a function that is handed the merged items and answers the names to keep. Each kept item is the item the whole list serves. The option is not part of the request, so no HTTP or MCP call can set it, and the lists served over both are unchanged.
