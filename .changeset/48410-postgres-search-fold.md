---
'@objectstack/core': patch
'@objectstack/driver-sql': patch
'@objectstack/service-analytics': patch
---

fix(driver-sql): a search of a large list on PostgreSQL answers in a fraction of the time

Clause-②: yes (widening)
Metadata-protocol: none

- Searching a list, and the filters `$icontains` and `$ilike`, ignore upper and lower case for the letters A to Z only. On PostgreSQL that was written as `translate(column, 'ABC…', 'abc…')`, which is slow on a long text. It is now `lower((column) COLLATE "C")`. With 50,000 records, three searched fields and a text of 330 characters, the query for a page went from about 2.7 seconds to about 0.07, and so did the count. The same records are found: `É` and `é` stay different letters.
- Filters of dashboards and reports on PostgreSQL use the same expression.
- If you created an index of your own on the old `translate(…)` expression, create it again on the new one; the old one is no longer used. ObjectStack creates no such index.
- Oracle, SQL Server, MySQL and SQLite are unchanged.
- `@objectstack/core` exports `postgresAsciiLowerSql` and `oracleAsciiLowerSql`, the two expressions.
