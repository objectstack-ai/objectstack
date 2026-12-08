---
'@objectstack/service-automation': patch
---

refactor(automation): running a flow and the run log own their state

Clause-②: no
Metadata-protocol: none

Internal refactor. The in-memory run log and its bound, the per-run summary level, the re-entrancy guard's set of running flow and record pairs, and the body checksum kept beside each finished run now live in one run module with the bodies that run a flow and read runs back; each engine still keeps its own. Every public `AutomationEngine` member keeps its signature and answers as before. The published declaration of `AutomationEngine` changes only in its private members.

One fix rides with it: when a second package takes a flow name and the first package's runs move to its qualified key, a finished run the in-memory log still holds kept its run history but `getRunFlowChecksum` answered `undefined` for it. It now answers the checksum of the body the run ran, as it did before the move.
