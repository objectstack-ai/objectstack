---
'@objectstack/core': patch
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
'@objectstack/objectql': patch
'@objectstack/service-analytics': patch
---

A sum or an average of amounts answers the exact number: 0.10 and 0.20 are 0.3, no longer 0.30000000000000004

Clause-②: yes (widening)
Metadata-protocol: none

`sum` and `avg` over a `number`, `currency`, `percent` or `summary` field added binary fractions on every
database, so a report, an export, a `having` and the total stored on a parent record carried digits that no
amount had. They now answer the number nearest to the exact result, the same one on SQLite, PostgreSQL and
MySQL, through a dataset, `POST /api/v1/data/:object/query`, `engine.aggregate` and a roll-up field:

- PostgreSQL and MySQL add the decimals they store.
- SQLite stores binary fractions. Its sum is rounded to the most decimal places any of the amounts has, so
  an amount with more places than its currency keeps them.
- Where the amounts need more digits than a number holds (about 15), the last of them may still differ
  between SQLite and the other two.

A remote Turso database answers as SQLite does. A rule that reads a parent's total while many lines are saved
at once reads the exact total too. A dataset measure computed from other measures (`difference`, `sum`,
`product`) is still computed in binary fractions and can carry such digits.

What you may notice: `having: { total: { $eq: 0.3 } }` now keeps the group of 0.1 and 0.2. A roll-up stored
before keeps its digits until one of its lines changes; that save then stores the exact total once, as any
change of a total does.

`@objectstack/core` gains `aggregateCallSql`, the SQL of an aggregate per dialect, and `decimalTotal`, the same
sum for what is added in JavaScript. `aggregandOperandSql` now hands PostgreSQL and MySQL a decimal where it
handed a double.
