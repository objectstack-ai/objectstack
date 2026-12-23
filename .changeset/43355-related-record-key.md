---
'@objectstack/service-analytics': patch
---

fix(service-analytics): a report over an external table finds the related record when the database client answers the lookup as text

Clause-②: no
Metadata-protocol: none

A lookup column of an external table can come back as text (`"7"`) while the related record's numeric `id` comes back as the number `7`: on PostgreSQL for `bigint` and `decimal` columns, on MySQL for `decimal`. A dataset query compared the two by type and missed the record. Measured on live PostgreSQL 16 and MySQL 8.0:

- Grouped by a field of the related record (`parent.title`), such records all fell into one `"(restricted)"` group, as if the reader lacked access. Each now answers its own value.
- Grouped by the lookup itself (`parent`), the group showed the stored id instead of the record's name, and sorting by it sorted by the id. Both now use the name.

A related record hidden by a read rule still answers `"(restricted)"` and is still counted. Text keys such as `"0010"` and `"10"` stay two records. What the record API answers for a lookup is unchanged.
