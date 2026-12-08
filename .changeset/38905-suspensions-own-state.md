---
'@objectstack/service-automation': patch
---

refactor(automation): suspensions and resume own their state

Clause-②: no
Metadata-protocol: none

Internal refactor. The runs parked at a node and the durable store behind them, the runs that store never accepted, the in-process resume and restore guards, the failed descendants waiting for an ancestor's pause, the consumed-suspension journal, the stranded subflow parents and the once-per-engine advance-claim warning now live in one suspension module with the bodies that persist, claim, load, resume, fail, restore and list suspended runs; each engine still keeps its own. Every public `AutomationEngine` member keeps its signature and answers as before. The published declaration of `AutomationEngine` changes only in its private members.
