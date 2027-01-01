---
"@objectstack/cli": patch
---

fix(cli): every data command can be previewed on a remote libSQL database, and its write mode no longer changes tables it did not name

Clause-②: no
Metadata-protocol: none

On a remote libSQL (Turso) database these commands stopped with `Deferred schema DDL is not supported by the Turso REMOTE transport` before they read a row, so there was no way to see what a run would change: `os migrate activity-changed-fields`, `comment-parent-pair`, `comment-participants`, `comment-reactions`, `meta --stored`, `packageless-overlays`, `recorded-by`, `security-catalog-overlays`, `list-preferences`, `resume`, `protocol`, `multi-value-columns`, `stored-forms`, `record-depth`, `stored-references`, `duplicates`, `account-issuer` and `unmapped-columns`, `os db orphans`, `os secret orphans`, `os secret rewrap`, `os storage orphans` and `os plugin trust list`. Each of them now answers there and writes nothing.

- The dry run counts what the write mode then writes, also where a table or a column of this release does not exist yet. It names what `--apply` (or `--delete`) creates first, on stderr beside a `--json` document.
- `--apply` and `--delete` create the missing tables and columns that the dry run named and bring only those tables up to date. They used to bring every table of the app up to date, which rewrote stored dates in tables the command has nothing to do with.
- `os migrate recorded-by --apply` and `os migrate resume --run` still cannot run on a remote libSQL database: they convert in transactions, and that connection offers none that can be rolled back. They used to create tables and columns before they failed. They now refuse before anything is changed, and the dry run says so too. For `recorded-by`, run this statement on the database instead: `UPDATE sys_metadata_history SET recorded_by = NULL WHERE recorded_by = 'system';`. An interrupted run that `resume` lists there was copied with the data of another database: resume it in that database, then copy the data again.

Nothing changes on SQLite, PostgreSQL or MySQL.
