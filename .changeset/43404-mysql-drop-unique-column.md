---
'@objectstack/driver-sql': patch
---

fix(driver-sql): `os migrate apply --allow-destructive` on MySQL finishes when a removed field sits under a UNIQUE index

Clause-②: no
Metadata-protocol: none

On MySQL, removing an app whose field carried a UNIQUE index too wide for a MySQL key left the clean-up half done. The command exited 1 with "has a generated column dependency", and no removed field of that table was dropped. For an index declared with its own `name`, running it again stopped at the same place.

- The driver's own hash column over a dropped field, and the index it carries, now go in the same statement as the field.
- A multi-column UNIQUE index over a dropped field now goes with it, as on PostgreSQL. MySQL used to keep it over the remaining columns, which refused rows that were valid before. The log line names each index removed this way.
- An index the plan already lists for removal is reported as applied. It used to be reported as skipped when its column went first.
- A generated column the driver did not make is never dropped as a side effect. The entry is skipped and the log names that column.
- One refused column no longer stops the other changes on the same table. This applies to PostgreSQL too.
