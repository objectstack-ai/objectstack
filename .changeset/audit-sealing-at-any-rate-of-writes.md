---
'@objectstack/plugin-audit': patch
'@objectstack/cli': patch
---

fix(plugin-audit): audit sealing goes on at any rate of writes, on every supported store

Clause-②: yes (widening)
Metadata-protocol: none

GHSA-2747-cqx6-pgxr. A checkpoint part now holds at most 10,000 rows and at most what a text column of the checkpoints' store holds. On MySQL, whose `TEXT` column holds 65,535 bytes, that is up to 978 rows a part, fewer where row ids are long. A busier hour is sealed as more consecutive parts of one unbroken chain. PostgreSQL and SQLite seal as before. No column and no checkpoint format changes, and there is nothing to migrate or to set.

A chain that is behind catches up by itself on the next passes, and one info line names the chains and the hours that were sealed late. If the database still refuses a chain's checkpoint row, only that chain waits: an error line names the chain, the hour and what to do, and the other chains are sealed. When three chains in a row are refused, the fault is the store's: the pass stops there, an error line says so, and the next pass tries again.

`os audit verify` now also counts the rows past their sealing time that no checkpoint covers yet, per chain and with their oldest hour: a warning in the text output, and the new `uncovered` field of the JSON report (`null` for `--bundle`). They do not change the verdict or the exit code. If the count cannot finish, the report says where it stopped and why (`uncovered_incomplete`), and the verdict on the sealed hours stands.

The sealer and `os audit verify` step through a ledger's hours forward only and leave out no hour between two steps, whatever text form a stored `created_at` has. In that check a row is judged in the hour it is stored in, up to the last sealed one and from before the first one a checkpoint names: one that no trusted checkpoint lists reads `late` and unsealed, live and with `--bundle`. A checkpoint answers only for the row it is judged against.
