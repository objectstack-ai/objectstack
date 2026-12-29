---
'@objectstack/cli': patch
'@objectstack/objectql': patch
---

fix(cli)!: `os migrate owning-companies` amends a sealed row before it writes the company, and refuses one it cannot amend

Clause-②: yes (narrowing) — narrowed: `os migrate owning-companies` now refuses what it completed before. (a) `--apply` on SQLite or Turso, when it would write a company into a row of an object declaring `lifecycle.seal`, unless `--sealer-stopped` is passed. (b) On every database, a sealed row whose amendment cannot be written: above all every row whose company column was sealed empty, and also one whose write changes another column sealed in clear, one that no longer matches its checkpoint, and every sealed row when the run cannot open the deployment's seals. The row is left and the run exits 1, a dry run too. Widened: the `--sealer-stopped` flag, `report.sealed` in `--json`, and the optional `handOver` option of `backfillOwningCompanies` in `@objectstack/objectql`.
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed or renamed: what moves is whether an os migrate run may rewrite a sealed row. The fix for each refused run is in the body. -->

**BREAKING** for a deployment where an app declares `lifecycle.seal` on an object whose records belong to a company. No object declares it by default, and a run that would write no sealed row is as before.

- **`--apply` on SQLite or Turso** stops before any row is written, exit 1, and names the flag. Stop every server that seals the database, then run it again with `--sealer-stopped`.
- **`--apply` on PostgreSQL or MySQL** needs no flag. The run holds the audit seal lock: it waits up to ten minutes for a sealer pass in flight, then refuses with nothing changed. Run it again once that pass has finished.
- **A row that was sealed while its company column stood empty** is left as it is, counted and named, and every run exits 1 while there is one, a dry run too. The company stands in clear in the checkpoint, and an amendment covers value columns only, so no run can fill it. The other records are still filled, and a record made from such a row takes the company that row belongs to.
- **A row that is not sealed yet** gets its company as before. So does **a row sealed before the column existed**, if the run can open the deployment's seals and the row still matches its checkpoint, and `os audit verify` still accepts it. Otherwise it is refused, named with the reason.

**What changes.** Before, the command filled a sealed row with no amendment, exited 0, and `os audit verify` then read it `modified`. Now, where the write also changes a sealed value column, such as a computed value that reads the company, a signed amendment is stored first and `os audit verify` reads the row `redacted`. The dry run decides the same way, says which rows, and says who signs.

- A row this command filled before this release still reads `modified`: no amendment can be written for it afterwards.
