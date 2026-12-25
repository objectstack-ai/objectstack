---
'@objectstack/driver-sql': patch
---

fix(driver-sql)!: a MySQL server with `binlog_format=STATEMENT` refuses a save in a transaction before anything is written

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted metadata value or stored row changes. What changes is what a MySQL server setting allows, and only the operator of that server can change it. -->

**BREAKING** for a deployment on MySQL with `binlog_format=STATEMENT`. The platform now opens its transactions at read committed, and there MySQL refuses every row write under that setting. Such a save is refused with `NOT_IMPLEMENTED` (501) before anything is written, and the message in the server log names the setting.

What to do: set `binlog_format` to `ROW`, the default since MySQL 5.7, or to `MIXED`, and restart the platform. Nothing changes on a server with either of those, on one without a binary log, or for a datasource that is only read. Nor does it where `binlog-do-db` or `binlog-ignore-db` keeps the database out of the binary log, provided the database user has the `REPLICATION CLIENT` privilege: without it the platform cannot see that setting, and refuses.
