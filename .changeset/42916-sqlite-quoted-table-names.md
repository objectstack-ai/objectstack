---
"@objectstack/driver-sql": patch
---

fix(driver-sql): introspect SQLite tables whose names need quoting

Clause-②: no
Metadata-protocol: none

A SQLite table named with a space, a dot or a quote is now read with its primary key, unique columns, foreign keys and indexes. They all came back empty before, with no error, so importing such a table lost its key. When another table had the name that was left after the special characters were dropped (`orderitems` beside `order items`), its key was given for the wrong table.

Two names no longer fail the introspection of the whole database: a table name with no ASCII letter, digit or underscore in it (`订单`), and a unique index name that needs quoting (`plain-idx`).
