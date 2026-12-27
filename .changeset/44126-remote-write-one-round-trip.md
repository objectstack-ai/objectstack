---
'@objectstack/driver-turso': patch
---

perf(driver-turso): a row write on a remote Turso database takes half the round trips

Clause-②: no
Metadata-protocol: none

On a remote database (`libsql://`, `https://`, `wss://`) each `create`, `update` and `upsert` sent the write, waited, and then sent a second statement to read the stored row back. The two now go out together as one libSQL `write` batch: one round trip for each stored row, and one transaction on the server. `bulkCreate` and `bulkUpdate` write row by row, so they gain the same for every row.

The statements are the same ones, so the answer is still the stored row, with its defaults, its generated columns and what a trigger wrote, and a refused write still gives the error it gave before. One answer is now right where it could be wrong: when two callers update the same row at the same moment, each gets the row as its own write left it. Before, the second trip could read what the other caller had just written.

If you pass your own `client` to `TursoDriver`, it must serve `batch()` for row writes too. Every `@libsql/client` client does; a hand-written stand-in that only has `execute()` needs it added.

Local databases and embedded replicas are not affected.
