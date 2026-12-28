---
"@objectstack/objectql": patch
---

Clause-②: no
Metadata-protocol: none

fix(objectql): the transaction that holds the records a save names asks for read committed, like every other one

A save locks the records its links name in a transaction of its own when none is open. That transaction took the default level of the server. It now asks for read committed, as the engine's other transactions do. On PostgreSQL and SQLite as they are set up by default nothing changes, and no other database opens it.
