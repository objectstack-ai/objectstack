---
"@objectstack/driver-sqlite-wasm": patch
---

A save on a sqlite-wasm file database now reaches the file when a transaction was open at the moment its background file write ran (#46217).

Clause-②: no
Metadata-protocol: none

With `persist: 'on-write'`, that file write was skipped and not remembered. If the transaction wrote nothing itself, the save stayed in memory until the next save or a clean stop, and a killed process lost it. The write now runs as soon as the transaction ends, by commit or by rollback. It also runs when SQLite ended the transaction itself on an error (`INSERT OR ROLLBACK`, a full disk); before, later saves were held back as well until another transaction had finished. As before, the file is never written while a transaction is open.
