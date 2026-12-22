---
'@objectstack/driver-sql': patch
'@objectstack/metadata-protocol': patch
---

fix(driver-sql): a value PostgreSQL or MySQL refuses answers a 400 that names the field, not a bare 500

Clause-②: no
Metadata-protocol: none

A record write with a value the database column cannot hold answered `500 DATABASE_ERROR` and did not say which field was wrong. It now answers `400 VALIDATION_FAILED`, with the field in `fields[]`:

- text longer than the column (a long text over 65,535 bytes on MySQL, an email, URL, phone or option value over 255 characters on both);
- an empty string, a boolean or unreadable text on a date, date-time or time field;
- a number outside the range of the column, such as a very large rating;
- the NUL character in any text on PostgreSQL.

On PostgreSQL, a NUL character in a filter, a search, a record id or a query now answers `400 INVALID_FILTER` instead of 500, and in the name of a metadata item 400 instead of a retryable 503. On MySQL, an upsert with an unreadable date answered `409 UNIQUE_VIOLATION`; it now answers the same 400.

The database accepts and refuses the same values as before. A refusal that cannot be traced to one of the written fields stays a 500. A caller that treated these 500 answers as "try again" now sees a 400 and should correct the value.
