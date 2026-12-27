---
'@objectstack/driver-turso': patch
---

perf(driver-turso): on a remote Turso database a batch of rows is inserted in one request

Clause-②: no
Metadata-protocol: none

`bulkCreate()` on the remote connection sent one request per row, so a batch of 100 rows waited for 100 round trips. All its rows now go in one. The rows and their record numbers come back in the order given, as before.

- **A document saved with ten lines, with auditing on, now takes 43 requests where it took 63** (57 and 77 for the first save after a start), counted with the check that refuses transactions on this connection lifted in the test. `POST /batch` still answers 501 on a remote Turso database.
- **A batch that is refused stores nothing.** A row the driver itself refuses did that already. A row the database refused, such as a duplicate, left the rows before it stored; now none are. A caller that sent the rest again after such a refusal sends the whole batch.
- **More than 500 rows, or more than 4 MB of row data, goes as several requests**, because a libSQL server refuses an answer above 10 MB by default. Each request is stored whole or not at all. When a later one is refused, the rows of the ones before it stay. Send at most 500 rows and 4 MB per call where that matters.
- **Record numbers** (`autonumber`) are still issued one request each, before the rows are sent. When the counter was behind the table, the counter is set again and the batch is sent again with new numbers.
