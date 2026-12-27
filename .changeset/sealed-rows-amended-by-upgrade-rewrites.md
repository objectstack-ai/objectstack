---
'@objectstack/cli': patch
'@objectstack/service-storage': patch
'@objectstack/plugin-audit': patch
---

fix(cli): nine more `os migrate` commands amend a sealed row before they rewrite it

Clause-②: yes (widening)
Metadata-protocol: none

- `os migrate stored-expressions`, `summary-nulls`, `option-codes`, `text-scalars`, `unit-codes`, `record-currency-codes`, `recompute-home-amounts`, `recompute-base-quantities` and `files-to-references` now treat a row of an object that declares `lifecycle.seal` as `blank-single-values` does. Before, they rewrote it with no amendment, exited 0, and `os audit verify` then read it `modified`. Now a signed amendment is stored first, for every sealed value column the write changes (a rate, a factor or a stored expression included), and `os audit verify` reads the row `redacted`.
- **A sealed row whose amendment cannot be written now ends the run with exit 1.** It is left as it is, counted and named, in text and in `--json` (`report.sealed`; `sealed` for `files-to-references`). That is a row whose value stands in a column sealed in clear, or that no longer matches what was sealed. The dry run decides the same way, says which rows, and says who signs.
- **On SQLite and Turso, `--apply` needs the new flag `--sealer-stopped` when a sealed row would change**: stop the servers that seal the database first. A run that would change none needs no flag.
- The app's own hooks do not run on these writes to sealed rows; they did before. What a hook adds is not part of the rewrite the amendment names. `updated_at` keeps the value that was sealed. Rows of an object without a seal are written as before, hooks included.
- `text-scalars` and `files-to-references`: a field that became a text or a file field after its rows were sealed makes those rows read `modified` whatever is run. They are refused on every run. While `files-to-references` finds one, it does not record its flag, so released files are not collected, a malformed file value is not refused, and the media columns are not moved. No data is lost.
- When a write would leave another value than its amendment names, the row is put back and the run ends with an error.
- `runFilesToReferencesMigration` and `backfillFileReferences` (`@objectstack/service-storage`) take `leaveRecords`: records to read and not convert.
- A row one of these commands rewrote before this release still reads `modified`: no amendment can be written for it afterwards.
