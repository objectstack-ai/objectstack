---
'@objectstack/cli': patch
'@objectstack/service-storage': patch
'@objectstack/plugin-audit': patch
---

fix(cli)!: nine more `os migrate` commands amend a sealed row before they rewrite it, and refuse a run that cannot

Clause-②: yes (narrowing) — narrowed: `os migrate stored-expressions`, `summary-nulls`, `option-codes`, `text-scalars`, `unit-codes`, `record-currency-codes`, `recompute-home-amounts`, `recompute-base-quantities` and `files-to-references` now refuse what they completed before. (a) `--apply` on SQLite or Turso, when it would change a row of an object declaring `lifecycle.seal`, unless `--sealer-stopped` is passed. (b) On every database, a sealed row whose amendment cannot be written: the row is left and the run exits 1, a dry run too. (c) `files-to-references` does not record its flag while one such row is left. Widened: the `--sealer-stopped` flag on the nine commands, `report.sealed` in `--json` (`sealed` for `files-to-references`), and the `leaveRecords` option of `runFilesToReferencesMigration` and `backfillFileReferences` in `@objectstack/service-storage`.
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed or renamed: what moves is whether an os migrate run may rewrite a sealed row. The fix for each refused run is in the body. -->

**BREAKING** for a deployment where an app declares `lifecycle.seal` on an object these nine commands rewrite. No object declares it by default, and a run that would change no sealed row is as before.

- **`--apply` on SQLite or Turso** stops before any row is rewritten, exit 1, and names the flag. Stop every server that seals the database, then run it again with `--sealer-stopped`.
- **`--apply` on PostgreSQL or MySQL** needs no flag. The run holds the audit seal lock: it waits up to ten minutes for a sealer pass in flight, then refuses with nothing changed. Run it again once that pass has finished.
- **A sealed row whose amendment cannot be written** is left as it is, counted and named, and the run exits 1. A dry run that finds one exits 1 as well, and so does one where a field's own check refuses the write of a sealed row. A sealed row that a validation rule, a linked record or a unique index refuses is found by `--apply` only: the row stays as it is and the run exits 1, with its amendment already stored. That changes no verdict, and a later run uses it. The line says why. If no crypto provider or signer was available, give the run the one `os serve` uses. A value that stands in a column sealed in clear cannot be amended, so that row stays as it is.
- **A field whose type changed after its rows were sealed** makes those rows read `modified`, and they are refused on every run. While `files-to-references` finds one, it does not record its flag: released files are not collected, a malformed file value is not refused, and the media columns are not moved. No data is lost. The way out is to give the field back the type it was sealed with, add a new file field beside it, and copy the values into the new field in the database, without touching `updated_at`. The command then converts the new field and records its flag, and the rows verify again.

**What changes.** Before, these commands rewrote a sealed row with no amendment, exited 0, and `os audit verify` then read it `modified`. Now a signed amendment is stored first, for every sealed value column the write changes (a rate, a factor or a stored expression included), and `os audit verify` reads the row `redacted`. The dry run decides the same way, says which rows, and says who signs.

- The app's own hooks do not run on these writes to sealed rows; they did before. What a hook adds is not part of the rewrite the amendment names. `updated_at` keeps the value that was sealed. Rows of an object without a seal are written as before, hooks included.
- When a write leaves another row than its amendment names, the run stops there with an error. What it wrote to that row is put back where it still stands; a value another session wrote meanwhile stays. The error says how the row was left.
- A row one of these commands rewrote before this release still reads `modified`: no amendment can be written for it afterwards.
