---
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
---

fix(driver-sql): a `rating` field changed to a number type stores decimals

Clause-②: yes (widening) — a new `widen_integer_to_numeric` drift op
Metadata-protocol: none

Changing a published field from `rating` to `number`, `currency`, `percent`, `slider` or `progress` left its database column an integer. On MySQL, 3.5 was then stored as 4 and the save answered success. On PostgreSQL the save was refused, and a report filtered by "greater than 3.5" answered a server error. `os migrate plan` said the schema was in sync.

Publishing the change now widens the column on PostgreSQL and MySQL, and keeps every stored value, the NOT NULL and the default. The publish waits at most 5 seconds for the table. If the table is busy for longer, or the database refuses the change, the publish still succeeds and its answer lists the column as not applied. Once it has the table, the database rewrites it and keeps it locked until that is done, about 1 to 2 seconds per million rows.

A database that is already in this state is now listed by `os migrate plan` and repaired by `os migrate apply`, or by the next publish of the object, whatever that publish changes. The check reads the column and the field's type as they are now, so an integer column made by hand under one of these types, or under a `summary`, is widened too. For an object that a package provides, `os migrate apply` is the way to widen the column. You choose when to run it, so a large table can be locked at a quiet time. Decimals that MySQL has already rounded cannot be restored.
