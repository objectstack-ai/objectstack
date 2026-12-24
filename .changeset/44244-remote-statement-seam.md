---
'@objectstack/driver-turso': patch
---

refactor(driver-turso): one place decides which connection a remote statement is sent on

Clause-②: no
Metadata-protocol: none

On a remote Turso database every data door of `TursoDriver`, and every statement the driver sends on a door's behalf (key column types, the record-number counter and its collision check), now asks one internal method for its connection. The answer is the same connection as before, so nothing changes for an app: the same statements are sent, and a transaction handle is still refused with `NOT_IMPLEMENTED`. It prepares short transactions on a remote database.
