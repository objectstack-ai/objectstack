---
'@objectstack/runtime': patch
'@objectstack/cli': patch
---

fix(runtime, cli): a boot refused for the protocol-19 switch writes nothing to the database, and prints `FORM_TYPE_SWITCH_REQUIRED`

Clause-②: no
Metadata-protocol: none

`os dev`, `os serve` and `os start` on 19 refuse a database that has not had `os migrate protocol --to 19 --apply`, and name that command. On a database the previous major left, they now refuse before they write anything to it.

Before, the refusal came only after the boot had already changed the database. The schema sync created the tables 19 adds, a development boot reconciled indexes and column defaults away, and the legacy telemetry file beside a SQLite database was merged into it. The guard now reads the switch record at the engine's first moment, after the drivers connect and before the first schema sync, and refuses there. It refuses at that point when the organization-ownership act is done and the switch is not. A database that still owes the organization-ownership act still hears of that act first, as before. When a stack's `datasourceMapping` could still move the migration ledger to another store (a declared datasource, or a second driver), the guard judges after the sync, as it did before. The legacy telemetry merge, which runs before the kernel, now waits for the first boot after the switch. That boot prints one line naming the file.

The printed refusal now starts with its code, `FORM_TYPE_SWITCH_REQUIRED`, on the line that names the command, as the upgrade guide says. The refusal is unchanged otherwise. No flag, variable or metadata changed. Nothing to migrate.
