---
'@objectstack/runtime': patch
---

fix(runtime): a screen answer a flow start carries is read as the caller even when a later `loop` or `map` reuses its name

Clause-②: no
Metadata-protocol: none

Every door that starts a flow by name reads the record id under a screen's `lookup` field as the caller before the run exists, when the start answers that screen. This now holds also for a field whose name a later `loop` or `map` node binds as its item or index variable (a `map`'s default `item` included): the screen is answered with the value the caller started the flow with, so that value is read like any other screen answer. An id the caller cannot read, or one that names no record, answers `404 RECORD_NOT_FOUND` and no run is created; a readable id starts the flow as before. A flow whose screen fields share no name with such a variable is unchanged, and a declared action param with `checkAsCaller: false` keeps its exemption.
