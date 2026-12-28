---
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
---

fix(metadata-protocol,runtime): moving a loose position into a package answers on SQLite, and the server keeps answering

Clause-②: no
Metadata-protocol: none

`POST /packages/:id/move-in` of a position never answered on a database with one connection (SQLite, the default), and no later request that needs the database was answered until a restart. The move saves inside one transaction, and the save announced the position from inside it and waited: the schema sync that answers the announcement waited for the connection the transaction held.

The move now announces the positions it moved once, after its transaction has committed, so the holders of a renamed position are still carried before the door answers. A refused move announces nothing. Moves on PostgreSQL answer as before, with one announcement for the whole move instead of one per position.
