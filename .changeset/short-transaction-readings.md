---
'@objectstack/driver-turso': patch
'@objectstack/service-datasource': patch
---

feat(driver-turso): the host is told how long each short transaction waited for the database, held its write lock, and how it ended

Clause-②: yes (widening)
Metadata-protocol: none

`new TursoDriver({ …, shortTransactions: true, onShortTransaction: (reading) => … })` calls back once per short transaction with `waitedMs`, `heldMs`, `requests` and `outcome`, and no data of the save. Host code sets it; the `config` of a datasource does not take the key.
