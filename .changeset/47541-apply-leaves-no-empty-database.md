---
"@objectstack/cli": patch
---

fix(cli): `os migrate apply` leaves no empty database file when it stops without writing

Beside an `objectstack.config.ts` that does not load, `os migrate apply` refused and wrote no table, but the SQLite file was there afterwards, empty: the default `.objectstack/data/objectstack.db`, the file named in `--database-url`, or the `OS_TELEMETRY_DB` one. It could be taken for the real database. The same happened on a new database without `--yes`, where the run stops for the confirmation (`--json`, or no terminal). Now a file that was missing stays missing. The report, the `--json` document and exit code 1 are as before, and a confirmed run over a config that loads still creates its database.

Clause-②: no
Metadata-protocol: none
