---
'@objectstack/driver-sql': patch
---

Date charts and date grouping work in every time zone on the PostgreSQL 17 image

Clause-②: no
Metadata-protocol: none

On the `postgres:17` image, and every other PostgreSQL on Debian 13, grouping
records by a date answered `500 DATABASE_ERROR` for an organization in India,
Vietnam, Ukraine, Argentina and a few other zones (`Asia/Kolkata`,
`Asia/Ho_Chi_Minh`, `Europe/Kyiv`, `America/Argentina/Buenos_Aires`,
`Asia/Kathmandu`, `Asia/Yangon` …). Node calls such a zone by its old name
(`Asia/Calcutta`), and that server has only the new one.

The driver now asks the PostgreSQL server for its time zone names when it
connects, and names the zone the way that server does. A setting stored under
the old name works too, and so does an older PostgreSQL that has only the old
name. Nothing to change in settings or metadata. The buckets are the same as on
SQLite and MySQL, which group these zones in memory and were never affected.
