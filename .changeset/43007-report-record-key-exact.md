---
'@objectstack/core': patch
'@objectstack/driver-sql': patch
'@objectstack/service-analytics': patch
---

fix(service-analytics): a report grouped by the record id answers each record's own id, and its drill-down opens that record

Clause-②: yes (widening)
Metadata-protocol: none

A dataset query grouped by `id` on the native SQL path could answer an id that belongs to another record, or to none. Both cases were measured on SQLite, PostgreSQL 16 and MySQL 8.0, over objects whose tables the platform owns:

- Where the object declares `id` a number, ids past 2^53 were rounded: the groups of `9007199254740992` and `9007199254740993` both answered `9007199254740992`, and the drill-down filter on that number was refused with `400 INVALID_FILTER`. Each group now answers what the record's own read answers: a number while a number holds the id exactly, else its digits as a string (`"9007199254740993"`). The `id` of a joined object, and `min` / `max` over `id`, follow the same rule.
- Where the object declares no `id`, a dimension over it with `type: 'number'` turned the ids `"0010"` and `"10"` both into `10`. A dimension over a named column with no declaration now answers the value as the database returns it. The dimension's own `type: 'number'` still decides for a SQL expression.

The second rule holds for every undeclared column, not `id` alone: on PostgreSQL and MySQL a `decimal` column that the object does not declare answers its text again. Declare the field with a numeric type to read it as a number.

Reports over an external object are unchanged. They run on the engine path, which already answered the exact id.

`@objectstack/core` exports `presentRecordKey`, the rule the SQL driver already applied to `id` and now shares with analytics.
