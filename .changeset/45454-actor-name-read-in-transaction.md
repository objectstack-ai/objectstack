---
'@objectstack/plugin-audit': patch
'@objectstack/objectql': patch
---

fix(plugin-audit,objectql): saves no longer hang when many requests of one user fill the connection pool

Clause-②: yes (widening)
Metadata-protocol: none

A save inside a transaction could wait for the read of its user's name that another save had started, while that read waited for the connection the first save held. With every connection held this way nothing went on until the pool gave up, 60 seconds later. A save inside a transaction now uses a name that is already read, or reads it on its own connection. The name of an OAuth application in the audit log and the working calendar of a date calculation follow the same rule.
