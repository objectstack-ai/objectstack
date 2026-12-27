---
'@objectstack/plugin-sharing': patch
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
---

feat(plugin-sharing)!: on MySQL too, a sharing rule for a business unit stores one grant for the unit

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — the words of a sharing rule do not change, and no published skill says how its grants are stored

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or export is removed or re-shaped: every sharing rule parses and names its unit as before. The stored grants are moved by the server itself at its first start. What narrows is one save, of a rule whose object is stored where it could share nothing, and the message of the refusal names the way out -->

**BREAKING** On MySQL 8.0.1 or later, a sharing rule for a business unit (`business_unit` or `unit_and_subordinates`) stores one `sys_record_share` row for each record it matches, as it does on PostgreSQL and SQLite since this same release. The row names the unit, and who is in the unit is read with each request. What changes for code that reads `sys_record_share`, for a rule on an object that cannot match a person to a unit, and while the first start moves the stored grants is said in the entry for those two databases, and holds here word for word.

The supported setup is one where a single member takes the writes: one primary, alone or with asynchronous replicas behind it.

MariaDB, TiDB, other servers that speak MySQL's protocol, and MySQL before 8.0.1 keep one row for each person. They share a client and a dialect name with MySQL, so `driver-sql` now asks the server which one it is. That is one short statement more at each `connect()` of a MySQL client:

- `SqlDriver.serverProduct` answers `mysql`, `mariadb` or `other` once connected, and `undefined` before and on every other database, `driver-turso` included.
- `supports.skipLockedRows` answers for the server from then on. A MySQL before 8.0.1, a MariaDB before 10.6, TiDB, and a server that refuses the question now declare `false`. Until now every MySQL client declared `true`, and the server was refused at the first such read.

Measured on MySQL 8.0 with 2 GB of buffer pool: a member of a unit counts 100,000 shared records among a million in 1.5 s, with two million grants for people beside the unit's or without. The first start removes the grants for people in transactions of at most 10,000 records, 890,000 grants in a minute. A save that switches off, deletes or changes a rule for a unit removes the rule's rows itself, and takes about a minute for a rule that matches 900,000 records.
