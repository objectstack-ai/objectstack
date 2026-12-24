---
'@objectstack/driver-sql': patch
---

fix(driver-sql): on MySQL a list filter over a decimal column reaches only the rows it names

Clause-②: no
Metadata-protocol: none

On MySQL a `$in` / `$nin` list of two or more values with a long number in it (16 or more significant digits, such as `['9007199254740993', '77']`) was compared as floating-point numbers against a `decimal` column. It also matched the neighbouring value, 9007199254740992, so `find`, `count`, `updateMany` and `deleteMany` read, changed or deleted that row too, and `$nin` left it out. Such a list is now compiled as one equality per value (`$nin` as its negation), which MySQL compares exactly over `decimal`, `bigint` and text columns. Every other list, and every list on another database, compiles to `IN (...)` as before.
