---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a numeric id on a text key is stored as its text on SQLite, as on PostgreSQL and MySQL

Clause-②: no
Metadata-protocol: none

A record created with a JSON number as its id (`{ "id": 12 }`) on SQLite was stored as `'12.0'`: the SQLite client binds a number as a floating-point value, and a text key column keeps it in that form. Reading the record back by the id a REST path sends (`'12'`) then found nothing. PostgreSQL and MySQL already stored `'12'`.

`create`, `bulkCreate` and `upsert` now write a finite numeric id as the number's text (`12` becomes `'12'`, `12.5` becomes `'12.5'`) on every object whose key column holds text: every object the platform creates, and an imported table whose key column is text or uuid. An imported table whose key the database makes (an identity, `AUTO_INCREMENT`, SQLite's `INTEGER PRIMARY KEY`) still takes the number as given. String ids are written unchanged, and nothing that was accepted before is refused.
