---
'@objectstack/cli': patch
'create-objectstack': patch
'@objectstack/plugin-audit': patch
---

fix(cli): `os dev` and `os start` keep audit, activity and notifications in the project database

Clause-②: no (a behaviour change of the dev default, stated FROM/TO in the changeset; whether it is a declared narrowing is the contract review's call, as ruling 7535247132 says)
Metadata-protocol: none

**FROM:** `os dev` on a file-backed SQLite database wrote the audit log, the activity feed, notifications and the other lifecycle-classed system objects into a second file, `<db>.telemetry.<ext>`, while `os serve` and `os start` wrote them into the database itself. A project moved from `os dev` to `os start` on one database file stopped showing the history written under dev, and `os audit verify` read the rows sealed under dev as `missing`.

**TO:** every boot writes them into the database itself. No boot creates `<db>.telemetry.<ext>`.

- An existing `<db>.telemetry.<ext>` is merged back once. A boot (`os dev`, `os serve`, `os start`) with no `OS_TELEMETRY_DB` copies its rows into the database before the server starts, prints one line that names the file, and no longer reads it. A row the database already holds is skipped; a later boot copies nothing twice and does not restore a row retention has deleted since. The file is left on disk, never deleted or renamed: delete it when you no longer need it.
- If the merge cannot complete, nothing is written and the boot stops with one sentence that names the file. `OS_TELEMETRY_DB=<that file>` keeps using the file as it is.
- `OS_TELEMETRY_DB` is unchanged. `OS_TELEMETRY_DB=<path>` keeps those objects in a separate SQLite file at that path, in every mode; `0`, `false` or `off` never does. A boot with it set merges nothing.
- `os db clean` still reclaims an existing `<db>.telemetry.<ext>`, and the development ownership upgrade still copies it into its backup directory.
- `os migrate plan` / `apply` and `os migrate organization-ownership` open a `telemetry` database only under `OS_TELEMETRY_DB=<path>`; `--dev` no longer adds one.
- Audit seal (ADR-0154): a merged row keeps its id and columns, so rows sealed under `os dev` verify `unmodified` after the merge. A row the old file held unsealed, in a window the database's own sealer has already passed, is a late row: within seven days the sealer seals it as `late`; an older one reads `late` and unsealed, and `os audit verify` exits 1 on it.

What to do: nothing for a new project. For a project that has a `<db>.telemetry.<ext>` file, start it once and read the boot line. To keep the two-file layout instead, set `OS_TELEMETRY_DB` to that file before that boot.

The scaffold README and the audit plugin README now say where these rows live. ADR-0057 §3.6 carries the amendment.
