---
'@objectstack/driver-sql': patch
---

fix(driver-sql)!: an id that is no number, over a number key of an external table, answers the same client error on PostgreSQL, MySQL, SQL Server and Oracle

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says what an external table refuses; `content/docs/data-modeling/external-datasources.mdx` does and is updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a request that sends an id that is no number for a number key of an external PostgreSQL, SQL Server or Oracle table, and the caller sends the id as the record answers it instead -->

**BREAKING** for a caller that sends an id that is no number, beside another condition or for a table with no row to compare, for a number key (`id`, or the column of a lookup) of an external SQL Server or Oracle table. PostgreSQL and MySQL answered no such request before.

- FROM an answer that depended on whether the server came to compare the id, TO `400`, with nothing read, changed or deleted, wherever the id stands in the filter. An answer goes away in three cases, for a read and for an update or a delete by a filter alike:
  - luck of the rows, on Oracle: the table is empty, or the rest of the filter decided every row first, as `title = 'none' AND id = 'abc'` where no title matches. It answered no record, or the rows of the other side of an `$or`, and an update or a delete by it was carried out on those;
  - on SQL Server and Oracle a filter that is never true whatever the rows are, as an empty `$in` list beside the id. It answered no record;
  - on SQL Server and Oracle a filter that is always true beside the id, as `$or` of a required column that is not empty and `id = 'abc'`. It answered every record, and an update or a delete by it reached every record.
- On SQL Server the same holds for a number out of the range of the key: `"99999999999"` over an `int`, `"1000"` over a `decimal(5,2)`.
- The fix is to send the id as the record answers it, and to leave a condition out of the filter where there is no id to compare.

Everywhere else such an id answered `500 DATABASE_ERROR`, also as the id of a read,
an update or a delete. It answers `400 INVALID_FILTER`, or `400 VALIDATION_FAILED`
with the field `id` where a door takes the id itself, as over MySQL. A true or a false that is
sent as an id does too on PostgreSQL; SQL Server, Oracle and MySQL read it as 1 or 0.

What the server reads as a number is still taken. A spelling that only some versions
or sessions of a server read, a number of Oracle from 1e126 up, and a value in a filter
the platform adds keep the answer the server gives. So does every value while
the remote catalog cannot be read. A cast inside a view, and what a trigger of the
remote table does, stay a `500`.

On PostgreSQL and Oracle the column types of an external table are read once per
table and connection pool, before the first comparison of a key with a text that is no
plain whole number, as they are on SQL Server and MySQL. They are read again before a value is refused by
a reading ten seconds old, so the refusal ends without a new connection pool once a key
column is changed to text.
